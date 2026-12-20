import { record, integer } from './codex-execution.js';
import { parseDecisionText } from '../invocation-prompt.js';

/** @import {ProviderPort, ProviderResult} from '../../core/ports.js' */
/** @import {Outcome, ReasonCode} from '../../core/contracts.js' */
/** @import {AdapterObservation} from '../../core/observation.js' */
/** @typedef {Awaited<ReturnType<typeof import('./codex-output.js').startCodexProcess>['finished']>} CodexResult */

/** @param {string} attemptId @param {ReasonCode} code @returns {ProviderResult} */
export function unstartedCodexResult(attemptId, code) {
  return {
    dispatchCertainty: 'not_sent',
    outcome: {
      schemaVersion: 1, attemptId, terminal: code === 'CANCELLED' ? 'cancelled' : 'failed', effect: 'none',
      diagnostics: [{ code, ref: undefined }], outputRefs: [],
      usage: { inputTokens: null, outputTokens: null, cost: null },
    },
  };
}

/**
 * Interpret only the documented transport facts. The coordinator validates
 * the Decision itself and owns both correction and semantic assessment.
 * @param {CodexResult} result
 * @param {{attemptId: string, kind: 'controller' | 'delegate', signal?: AbortSignal}} request
 * @param {Parameters<ProviderPort['invoke']>[2]} observe
 * @returns {ProviderResult}
 */
export function receiveCodexResult(result, { attemptId, kind, signal }, observe) {
  const { process, stdout, stderr, execution, diagnostics } = result;
  const {frames,sent,terminal,usage,invalidSequence}=execution;
  /** @type {Outcome['outputRefs']} */
  const outputRefs = [];
  /** @type {Outcome['diagnostics']} */
  const permissionDiagnostics = [];
  /** @param {AdapterObservation} item */
  function publish(item) {
    const ref = observe(item);
    if (ref === undefined) return undefined;
    const kind = item.kind === 'agent_exit' ? 'agent_exit' :
      item.kind === 'provider_tool' && item.exitCode !== undefined ? 'tool_exit' : 'output';
    const source = item.kind === 'model' ? 'model_claim' :
      item.kind === 'agent_exit' || item.kind === 'host_transport' ? 'host_observed' : 'provider_reported';
    outputRefs.push({ ref, kind, source, providerRef: undefined });
    return ref;
  }

  /** @type {string|undefined} */
  let message;
  /** @type {string|undefined} */
  let messageRef;
  /** @type {string|undefined} */
  let providerErrorRef;
  for(const {line,event} of frames) {
    const ref='codex-line-'+line;
    if (event.type === 'error' || event.type === 'turn.failed') {
      const report = event.type === 'error' ? event.message : record(event.error)?.message;
      providerErrorRef = publish({ ref, kind: 'provider_report', sourceId: attemptId, completeness: 'complete',
        value: { type: event.type, message: typeof report === 'string' ? report : undefined } }) ?? providerErrorRef;
    }
    if (event.type !== 'item.completed') continue;
    const item = record(event.item);
    if (typeof item?.id !== 'string' || typeof item.type !== 'string') continue;
    if (item.type === 'agent_message') {
      if (typeof item.text !== 'string') continue;
      const refValue=publish({ref,kind:'model',sourceId:item.id,completeness:'complete',value:item.text});
      if(line===execution.message?.line) { message=item.text;messageRef=refValue; }
    } else if (item.type === 'error' && typeof item.message === 'string') {
      publish({ ref, kind: 'provider_report', sourceId: item.id, completeness: 'complete',
        value: { type: item.type, message: item.message } });
    } else if (item.type === 'command_execution') {
      const declined = item.status === 'declined';
      const exitCode = declined ? undefined : integer(item.exit_code);
      const evidence = publish({
        ref, kind: 'provider_tool', sourceId: item.id, completeness: 'complete', exitCode,
        native: {eventKind: event.type, nativeToolCallId: item.id, kind: item.type,
          ...(execution.threadId&&execution.threadId.length<256&&{namespace:execution.threadId}),
          ...(typeof item.status === 'string' && {status: item.status})},
        value: {
          command: typeof item.command === 'string' ? item.command : undefined,
          output: typeof item.aggregated_output === 'string' ? item.aggregated_output : undefined,
          status: typeof item.status === 'string' ? item.status : undefined,
        },
      });
      if (declined) permissionDiagnostics.push({ code: 'PERMISSION_DENIED', ref: evidence });
    }
  }

  const frameLimit = diagnostics.find(item => item.reason === 'FRAME_LIMIT');
  const frameLimitRef = frameLimit && publish({ref:'codex-frame-limit',kind:'host_transport',
    sourceId:attemptId,completeness:'complete',value:{reason:frameLimit.reason,
      limitBytes:frameLimit.limitBytes,count:frameLimit.count,firstLine:frameLimit.firstLine}});
  /** @type {ReasonCode | undefined} */
  let code;
  if (!process.started) code = process.reason === 'cancelled' ? 'CANCELLED' : 'PROVIDER_START_FAILED';
  else if (process.reason === 'cancelled') code = signal?.reason === 'deadline' ? 'DEADLINE_EXCEEDED' : 'CANCELLED';
  else if (process.reason === 'timed_out') code = 'DEADLINE_EXCEEDED';
  else if (process.exitCode !== 0 || Object.keys(process.errors).length || terminal === 'turn.failed') code = 'PROVIDER_DISCONNECTED';
  else if (invalidSequence || diagnostics.some(item => item.code === 'PROTOCOL_ERROR')) code = 'PROTOCOL_ERROR';
  else if (frameLimit) code = 'RESOURCE_LIMIT';
  else if (terminal !== 'turn.completed' || message === undefined) code = 'PROTOCOL_ERROR';

  if (code || diagnostics.length) {
    for (const [stream, output] of /** @type {const} */ ([['stdout', stdout], ['stderr', stderr]])) {
      if (output.bytes.length === 0 || (stream === 'stdout' && !code)) continue;
      const partial = output.truncated || process.errors[stream] !== undefined ||
        (stream === 'stdout' && diagnostics.some(item => item.reason === 'INCOMPLETE_FRAME'));
      publish({ ref: 'codex-' + stream, kind: 'provider_report', sourceId: attemptId,
        completeness: partial ? 'truncated' : 'complete',
        value: { text: output.bytes.toString('utf8'), receivedBytes: output.receivedBytes } });
    }
  }

  if(execution.omitted) {
    const omission=publish({ref:'codex-evidence-limit',kind:'host_transport',sourceId:attemptId,completeness:'truncated',
    value:{reason:'EVIDENCE_LIMIT',omittedFrames:execution.omitted,firstOmittedLine:execution.firstOmittedLine,retainedBytes:execution.retainedBytes,omittedDeclinedCommands:execution.omittedDeclines}});
    if(execution.omittedDeclines) permissionDiagnostics.push({code:'PERMISSION_DENIED',ref:omission});
  }
  const processRef = publish({
    ref: 'codex-process', sourceId: attemptId, completeness: 'complete',
    ...(process.exitCode === null ? { kind: 'host_transport' } : { kind: 'agent_exit', exitCode: process.exitCode }),
    value: {
      started: process.started, reason: process.reason, signal: process.signal, errors: process.errors,
      diagnostics, invalidSequence, turn: terminal ?? null,
      ...(stdout.truncated && {stdoutCapture:{receivedBytes:stdout.receivedBytes,retainedBytes:stdout.bytes.length,truncated:true}}),
    },
  });

  if (!process.started && code) {
    const unstarted = unstartedCodexResult(attemptId, code);
    return { ...unstarted, outcome: { ...unstarted.outcome, outputRefs,
      diagnostics: [{ code, ref: processRef }] } };
  }
  const outcomeStatus = !code ? 'completed' : terminal === 'turn.failed' && !invalidSequence ? 'failed' : 'unknown';
  return {
    dispatchCertainty: sent ? 'sent' : 'unknown',
    outcome: {
      schemaVersion: 1, attemptId, terminal: outcomeStatus, effect: 'unknown',
      diagnostics: code ? [{ code, ref: code === 'RESOURCE_LIMIT' ? frameLimitRef ?? processRef : providerErrorRef ?? processRef }, ...permissionDiagnostics] : permissionDiagnostics,
      outputRefs, usage,
    },
    ...(code || message === undefined ? { output: undefined } : kind === 'controller' ? parseDecisionText(message) : { output: message }),
    ...(!code && messageRef ? { outputObservationRef: messageRef,
      ...(kind === 'controller' && {outputObservationParsed: /** @type {const} */ (true)}) } : {}),
  };
}
