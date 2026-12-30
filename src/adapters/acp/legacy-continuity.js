import { providerEvidenceRef } from '../../application/evidence-identity.js';
import { constants } from 'node:os';

/** @import {LegacyControllerEvidenceReader} from '../../core/operation.js' */
/** @import {Outcome} from '../../core/contracts.js' */
/** @import {Observation} from '../../core/observation.js' */

/** The old ACP process record comes from the local process owner's close event.
 * It says nothing about the provider's native session or the ability to replace it.
 * @param {Parameters<LegacyControllerEvidenceReader>[0]} event
 * @param {Outcome['outputRefs'][number]} pointer @param {Observation} body */
function confirmsLocalProcessFinality(event, pointer, body) {
  const providerRef = 'acp-process';
  if (body.providerRef !== providerRef || body.ref !== providerEvidenceRef(event.operationId, event.outcome.attemptId, providerRef) ||
      pointer.ref !== body.ref || (pointer.providerRef !== undefined && pointer.providerRef !== providerRef) ||
      body.completeness !== 'complete' || body.captureState || body.artifact || body.summary || body.reportedContext || body.native) return false;
  const value = body.value;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !('reason' in value) || !['exited', 'cancelled'].some(reason => value.reason === reason) ||
      !('cancelRequested' in value) || value.cancelRequested !== true ||
      !('errors' in value) || !value.errors || typeof value.errors !== 'object' || Array.isArray(value.errors) ||
      Object.entries(value.errors).some(([key, code]) => !['stdin', 'stdout', 'stderr'].includes(key) || typeof code !== 'string') ||
      !('exitCode' in value) || !('signal' in value) || Object.keys(value).length !== ('teardown' in value ? 6 : 5) ||
      ('teardown' in value && value.teardown !== 'after_exchange' && value.teardown !== 'cancellation_deadline')) return false;
  return value.exitCode === null
    ? pointer.kind === 'output' && !body.provenance?.exit && typeof value.signal === 'string' &&
      Object.hasOwn(constants.signals, value.signal)
    : pointer.kind === 'agent_exit' && value.signal === null && Number.isSafeInteger(value.exitCode) &&
      body.provenance?.exit?.kind === 'agent_exit' && body.provenance.exit.code === value.exitCode;
}

/** Interpret the structured evidence earlier ACP writers actually saved.
 * Core separately determines whether the receipt concerns a compatible
 * inherited attachment. The diagnostic message is never interpreted.
 * @type {LegacyControllerEvidenceReader}
 */
export function legacyAcpControllerEvidence(event, pointer, body) {
  if (pointer && body) return confirmsLocalProcessFinality(event, pointer, body) ? 'process_finality' : undefined;
  if (!event.controllerStop || event.late || event.statusLookup ||
      event.controllerUntransferredFrom || event.controllerRestoreUnresolvedFrom ||
      event.controllerRecoveryBinding !== undefined || event.controllerSetupReleased || event.controllerPriorRetired ||
      event.dispatchCertainty !== 'not_sent' || event.outcome.effect !== 'none' ||
      event.outcome.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED')) return;
  const bodies = event.observations ?? [];
  const pointers = new Map(event.outcome.outputRefs.map(pointer => [pointer.ref, pointer]));
  if (pointers.size !== event.outcome.outputRefs.length) return;
  const attemptId = event.outcome.attemptId;
  /** @param {typeof bodies[number]} body @param {'host_observed'|'provider_reported'} source */
  function correlated(body, source) {
    const pointer = pointers.get(body.ref);
    return body.source === source && body.provenance?.sourceId === attemptId &&
      !body.provenance.exit && !body.artifact && !body.summary && !body.native && !body.reportedContext && !body.captureState &&
      body.providerRef !== undefined && body.ref === providerEvidenceRef(event.operationId, attemptId, body.providerRef) &&
      pointer?.source === source && pointer.kind === 'output' &&
      (pointer.providerRef === undefined || pointer.providerRef === body.providerRef);
  }
  let retired = false;
  const methods = new Set();
  for (const body of bodies.filter(item => item.providerRef?.startsWith('acp-controller-continuity-'))) {
    const value = body.value;
    if (!correlated(body, 'host_observed') || body.provenance?.kind !== 'host_transport' || body.completeness !== 'complete' ||
        !value || typeof value !== 'object' || Array.isArray(value) ||
        !('method' in value) || !('reason' in value) || !('isolation' in value) ||
        (value.method !== 'resume' && value.method !== 'load') ||
        body.providerRef !== 'acp-controller-continuity-' + value.method || methods.has(value.method) || retired) return;
    methods.add(value.method);
    const fields = Object.keys(value).length;
    const absence = fields === 3 && value.reason === 'session_missing' && value.isolation === 'session_inactive';
    const abandoned = fields === 4 && value.reason === 'restored_configuration_unavailable' &&
      (value.isolation === 'close_confirmed' || value.isolation === 'session_inactive') &&
      'cause' in value && typeof value.cause === 'string' &&
      ['native_selector_missing', 'native_option_unavailable', 'native_mode_unavailable',
        'legacy_mode_readback_unavailable'].includes(value.cause);
    if (absence || abandoned) retired = true;
    else if (fields !== 3 || value.reason !== 'method_unavailable' || value.isolation !== 'method_not_run') return;
  }
  const phases = bodies.filter(body => body.providerRef === 'acp-setup-phase');
  const phase = phases[0];
  if (phases.length === 1 && correlated(phase, 'host_observed') && phase.provenance?.kind === 'host_transport' &&
      phase.completeness === 'complete' && !retired && phase.value && typeof phase.value === 'object' &&
      Object.keys(phase.value).length === 1 && 'phase' in phase.value && phase.value.phase === 'before_acquisition') return;

  // The old catch did not record the method that rejected the request or the
  // cleanup result. Match its exact RPC observation, even when stderr is the
  // primary diagnostic or the bounded message text was truncated.
  const [diagnostic] = event.outcome.diagnostics;
  const rpcCode = event.outcome.terminal === 'cancelled' && diagnostic?.code === 'CANCELLED' ? -32800 :
    event.outcome.terminal === 'failed' && diagnostic?.code === 'PERMISSION_DENIED' ? -32000 :
    event.outcome.terminal === 'failed' && diagnostic?.code === 'PROVIDER_START_FAILED' ? -32603 : undefined;
  const reports = bodies.filter(body => body.source === 'provider_reported');
  const errors = reports.filter(body => body.providerRef === 'acp-error');
  const stderr = reports.filter(body => body.providerRef === 'acp-stderr');
  const [error] = errors;
  const [log] = stderr;
  const value = error?.value;
  const auxiliaryDiagnostic = log?.value;
  const errorPointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, 'acp-error'));
  if (rpcCode !== undefined && event.outcome.diagnostics.length === 1 && errorPointer?.kind === 'output' &&
      errorPointer.source === 'provider_reported' && (errorPointer.providerRef === undefined || errorPointer.providerRef === 'acp-error')) {
    // A missing body cannot prove the acquisition phase. The canonical RPC
    // pointer can still carry a restriction, without authorizing any probe.
    if (!error && diagnostic?.ref === errorPointer.ref) return 'disputed_setup';
    if (errors.length !== 1 || !correlated(error, 'provider_reported') || error.provenance?.kind !== 'provider_report') {
      return 'disputed_setup';
    }
    if (error.completeness === 'unavailable' && value === undefined) return 'disputed_setup';
    // R13 used this older marker for authorization before acquisition on a
    // previously attached route. The structured phase survives a clipped message.
    if (!retired && rpcCode === -32000 && value && typeof value === 'object' &&
        Object.keys(value).length === 3 && 'phase' in value && value.phase === 'before_acquisition' &&
        'message' in value && typeof value.message === 'string' && 'code' in value && value.code === rpcCode) return;
    if (!(error.completeness !== 'unavailable' &&
      value && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === 2 && 'message' in value && typeof value.message === 'string' &&
      'code' in value && value.code === rpcCode)) return 'disputed_setup';
    if (stderr.length > 1 || reports.length !== errors.length + stderr.length || (log && !(correlated(log, 'provider_reported') &&
        log.provenance?.kind === 'provider_report' && log.completeness !== 'unavailable' &&
        auxiliaryDiagnostic && typeof auxiliaryDiagnostic === 'object' && Object.keys(auxiliaryDiagnostic).length === 2 &&
        'text' in auxiliaryDiagnostic && typeof auxiliaryDiagnostic.text === 'string' &&
        'receivedBytes' in auxiliaryDiagnostic && Number.isSafeInteger(auxiliaryDiagnostic.receivedBytes))) ||
      (error.ref !== diagnostic?.ref && log?.ref !== diagnostic?.ref)) return 'disputed_setup';
    return retired || event.controllerRestoreResolvedFrom !== undefined
      ? 'ambiguous_replacement' : 'ambiguous_setup';
  }
  return retired ? 'retired' : undefined;
}

// Keep the historical entry point used by standalone snapshot diagnostics.
export {legacyAcpControllerEvidence as legacyAcpControllerRetirement};
