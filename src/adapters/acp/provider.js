import {acquiredObligation,nativeRoute,permitsNewReuse,recoveryClaim} from '../../core/controller-lifecycle.js';
import { createCurrentResult } from './current-result.js';
import { randomUUID } from 'node:crypto';
import { addAbortListener } from 'node:events';
import { resolve } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { transientToolRefPrefix } from '../../core/observation.js';
import { capturePrefix } from '../capture-prefix.js';
import { startCliProcess } from '../cli/owned-process.js';
import { launchEnvironment } from '../launch-environment.js';
import { bridgeName, retrievalDetail, startMcpBridge } from '../mcp-bridge.js';
import { reportPrompt } from '../prompt-diagnostics.js';
import { parseDecisionText, renderInvocationPrompt } from '../invocation-prompt.js';
import { attachmentBlocks, configureReasoning, configureSession, modelOption, supportsBinding, boundOption, configureBoundOption, thoughtOption } from './input.js';
import { maxStderrBytes } from './setup-diagnostic.js';

/** @import {ClientConnection, ClientRequestParamsByMethod, ClientRequestResponsesByMethod, InitializeResponse, NewSessionRequest, NewSessionResponse, SessionUpdate, Stream, ToolCallUpdate} from '@agentclientprotocol/sdk' */
/** @import {Invocation, Profile, ProviderPort, ProviderResult, ProviderSession} from '../../core/ports.js' */
/** @import {Outcome, ReasonCode} from '../../core/contracts.js' */
/** @import {ResolveAttachment} from './input.js' */
/** @import {ProviderConfig} from '../../application/configuration/decode-config.js' */
/** @typedef {{attemptId: string, operationId: string, authorityRef: string, signal: AbortSignal, lifecycleSignal: AbortSignal}} ToolScope */
/** @typedef {Partial<{[M in keyof ClientRequestParamsByMethod]: (params: ClientRequestParamsByMethod[M], scope: ToolScope) => Promise<ClientRequestResponsesByMethod[M]>}>} Bridge */
/** @typedef {{capabilities: (operationId: string) => {requests: string[], notifications: string[]},
 * request: (method: string, params: Record<string, unknown>, scope: ToolScope) => Promise<unknown>,
 * notify: (method: string, params: Record<string, unknown>, scope: ToolScope) => Promise<void>}} ExtensionRelay */
/** @typedef {{attemptId: string, stop: AbortController, result: Promise<ProviderResult>, finished?: Promise<ProviderResult>, completed?: boolean, cleanup?: Promise<unknown>, reportSetupOnClose?: () => void, controllerBinding?: string, completedReplacement?: {attemptId:string,priorBinding:string,closedBinding:string,absent?:true}}} Call */
/** @typedef {{profile: Profile, call?: Call, closing?: ReturnType<ProviderPort['close']>}} Session */

const maxOutputBytes = 1024 * 1024;

const closeGraceMs = 300;
const maxErrorBytes = 4 * 1024;

/** @param {Invocation} invocation @param {ReasonCode} [code] @param {Outcome['terminal']} [terminal] @param {ProviderResult['dispatchCertainty']} [certainty] */
function resultFor(invocation, code, terminal = 'failed', certainty = 'not_sent') {
  /** @type {ProviderResult} */
  const result = { dispatchCertainty: certainty, outcome: {
    schemaVersion: 1, attemptId: invocation.attemptId, terminal, effect: certainty === 'not_sent' ? 'none' : 'unknown',
    diagnostics: code ? [{ code, ref: undefined }] : [], outputRefs: [], usage: { inputTokens: null, outputTokens: null, cost: null },
  } };
  return result;
}

/**
 * One owned process per invocation. The local handle is allocated
 * before dispatch, but the agent is started only when invocation cwd is available.
 * @param {{providerId: string, configuration: ProviderConfig, defaultCwd?: string, environment?: NodeJS.ProcessEnv,
 *   resolveAttachment?: ResolveAttachment, orderedContent?:true, bridge?: Bridge, extensionRelay?: ExtensionRelay,
 *   promptReporter?: import('../prompt-diagnostics.js').PromptReporter,
 *   bridgeCapabilities?: (operationId: string) => {terminal?: boolean, fs?: {readTextFile?: boolean, writeTextFile?: boolean}}}} options
 * @returns {ProviderPort}
 */
export function createAcpProvider({ providerId, configuration, defaultCwd = process.cwd(), environment = process.env,
  resolveAttachment, orderedContent, bridge: suppliedBridge, bridgeCapabilities, extensionRelay, promptReporter }) {
  const bridge = { ...suppliedBridge };
  const configuredFs = { readTextFile: !!bridge['fs/read_text_file'], writeTextFile: !!bridge['fs/write_text_file'] };
  const terminalMethods = /** @type {const} */ (['terminal/create', 'terminal/output', 'terminal/release', 'terminal/wait_for_exit', 'terminal/kill']);
  const configuredTerminal = terminalMethods.every(method => !!bridge[method]);
  const mcpEnabled = configuration.mcpBridge === true;
  const toolBridge = configuredTerminal || configuredFs.readTextFile || configuredFs.writeTextFile;
  /** @type {Map<ProviderSession, Session>} */
  const sessions = new Map();

  return {
    defersControllerContext: true,
    ...(orderedContent&&{supportsOrderedContent: /** @type {const} */ (true)}),
    ...(!configuration.featureBindings?.reasoningEffort || supportsBinding(configuration.featureBindings.reasoningEffort) ? {supportsReasoningSelection: /** @type {const} */ (true)} : {}),
    ...(supportsBinding(configuration.featureBindings?.collaborationMode) ? {supportsCollaborationMode: /** @type {const} */ (true)} : {}),
    ...(supportsBinding(configuration.featureBindings?.approvalMode) ? {supportsApprovalMode: /** @type {const} */ (true)} : {}),
    ...(mcpEnabled || bridgeCapabilities ? {
      negotiatesCapabilities: mcpEnabled ? ['context.retrieval', 'tools.bridge'] : ['tools.bridge'],
    } : {}),
    async describe() {
      return { providerId, maxConcurrency: null, capabilities: {
        'input.text': { support: 'supported', source: 'configured' },
        // Local prerequisites are configured; optional input also needs live negotiation.
        'input.image': { support: resolveAttachment||orderedContent ? 'supported' : 'unsupported', source: 'configured' },
        ...(orderedContent&&{'input.audio':{support:/** @type {const} */('supported'),source:/** @type {const} */('configured')},'input.attachments':{support:/** @type {const} */('supported'),source:/** @type {const} */('configured')}}),
        'output.decision': { support: 'supported', source: 'configured' },
        'tools.bridge': { support: toolBridge && !bridgeCapabilities ? 'supported' : toolBridge || mcpEnabled ? 'unknown' : 'unsupported', source: 'configured' },
        'permissions.interactive': { support: 'supported', source: 'configured', detail: 'Requires a bound Host permission broker.' },
        'context.retrieval': { support: mcpEnabled ? 'unknown' : 'unsupported', source: 'configured',
          detail: mcpEnabled ? 'Requires ACP HTTP MCP negotiation.' : 'No MCP bridge is configured.' },
        'session.resume': { support: 'unknown', source: 'configured', detail: 'Requires Controller resume or load support and confirmed close.' },
        'attempt.status': { support: 'unsupported', source: 'configured' },
        cancel: { support: 'supported', source: 'configured' },
      } };
    },
    async open(profile, signal) {
      signal.throwIfAborted();
      if (profile.providerId !== providerId) throw new Error('ACP profile belongs to another provider');
      const handle = Object.freeze({ sessionId: randomUUID() });
      sessions.set(handle, { profile: { ...profile } });
      return handle;
    },
    async invoke(handle, invocation, observe, activity) {
      const state = sessions.get(handle);
      const selected = invocation.profile;
      if (!state || state.closing || state.call || selected.providerId !== providerId ||
          state.profile.profileId !== selected.profileId || state.profile.model !== selected.model) {
        return resultFor(invocation, 'PROTOCOL_ERROR');
      }
      const stop = new AbortController();
      const signal = AbortSignal.any([stop.signal, invocation.signal]);
      /** @type {PromiseWithResolvers<ProviderResult>} */
      const ready = Promise.withResolvers();
      /** @type {Call} */
      const call = { attemptId: invocation.attemptId, stop, result: ready.promise };
      call.finished = Promise.resolve().then(() => run(invocation, signal, observe, activity,
        cleanup => { call.cleanup = cleanup; }, result => {
          call.completed = true;
          ready.resolve(result);
        }, (binding,prior,absent) => {
          if (!absent) call.controllerBinding = binding;
          if (prior) call.completedReplacement = {attemptId:call.attemptId,priorBinding:prior,closedBinding:binding,...(absent&&{absent})};
        }));
      // A final pre-prompt restriction is a correlated setup fact, not a
      // reusable close receipt. Deliver it before returning local ownership:
      // a wrapper may settle invoke() after close() settles.
      void call.finished.then(result => {
        if (result.dispatchCertainty === 'not_sent' &&
            (result.controllerRecoveryBinding !== undefined || result.controllerRestoreUnresolved || result.controllerSetupDeliveryOnly ||
             result.controllerSetupReleased || result.controllerRestoreResolved)) {
          const report = () => {
            try {
              invocation.reportControllerSetupReceipt?.({
                outcome: result.outcome, dispatchCertainty: result.dispatchCertainty,
                controllerRecoveryBinding: result.controllerRecoveryBinding,
                controllerRestoreResolved: result.controllerRestoreResolved,
                controllerSetupReleased: result.controllerSetupReleased,
                controllerRestoreUnresolved: result.controllerRestoreUnresolved,
                controllerSetupDeliveryOnly: result.controllerSetupDeliveryOnly,
              });
            } catch { /* Ordinary result remains available to invoke(). */ }
          };
          if (signal.aborted) report();
          // The adapter can finish before an outer executor returns invoke().
          // If the owner cancels in that interval, deliver the existing fact
          // before its close acknowledgment. Normal close creates no report.
          else call.reportSetupOnClose = () => { if (invocation.signal.aborted) report(); };
        }
        ready.resolve(result);
      }, ready.reject);
      state.call = call;
      return call.result;
    },
    async cancel(handle, attemptId) {
      const call = sessions.get(handle)?.call;
      if (call?.attemptId === attemptId) call.stop.abort();
    },
    async close(handle) {
      const state = sessions.get(handle);
      if (!state) return;
      state.closing ??= (async () => {
        const call = state.call;
        if (call) {
          if (!call.completed) call.stop.abort();
          await call.finished;
          call.reportSetupOnClose?.();
          // Invocation finality and confirmation of process detachment are separate.
          await call.cleanup;
        }
        sessions.delete(handle);
        return call?.controllerBinding || call?.completedReplacement ? {controllerBinding:call.controllerBinding,
          ...(call.completedReplacement && {completedReplacement:call.completedReplacement})} : undefined;
      })();
      return state.closing;
    },
  };

  /** @param {Invocation} invocation @param {AbortSignal} signal @param {Parameters<ProviderPort['invoke']>[2]} observe @param {Parameters<ProviderPort['invoke']>[3]} activity @param {(cleanup: Promise<unknown>) => void} registerCleanup @param {(result: ProviderResult) => void} complete @param {(binding:string,completedReplacementOf?:string,absent?:true) => void} saveBinding
   * @param {{excludedSession: string, refs: Outcome['outputRefs'], unavailableMethods: ReadonlySet<string>}} [replacement] @returns {Promise<ProviderResult>} */
  async function run(invocation, signal, observe, activity, registerCleanup, complete, saveBinding, replacement) {
    const cwd = resolve(defaultCwd, invocation.workspaceContext?.cwd ?? '.');
    const previousBinding = !replacement && invocation.kind === 'controller' ? invocation.controllerBinding : undefined;
    const previousSession = readBinding(previousBinding, cwd);
    const restoreRequired = Boolean(previousBinding && invocation.controllerRestoreRequired);
    let untouchedBindingPreserved = false;
    /** A local refusal before *any* native session request supports delivery
     * only. It cannot confer ownership, even if a process previously existed.
     * @param {ProviderResult} result */
    function initialRefusalReceipt(result) {
      const diagnostic=result.outcome.diagnostics[0];
      // An addressed Stop of an untouched, already reusable attachment
      // has its own confirmed binding path; delivery-only evidence cannot
      // coexist with that positive receipt. The cancelled user request has
      // been withdrawn. Do not apply this exception to a native cancellation
      // reply preceding a later local Stop or to a recovery-only attachment.
      if (untouchedBindingPreserved || invocation.kind!=='controller' || replacement || result.dispatchCertainty!=='not_sent' ||
          !['failed','cancelled'].includes(result.outcome.terminal) || !diagnostic || result.outcome.diagnostics.length!==1 ||
          result.controllerRestoreUnresolved || result.controllerRestoreResolved || result.controllerRecoveryBinding!==undefined || result.controllerSetupReleased) return result;
      const ref=observe({ref:'acp-initial-setup',sourceId:invocation.attemptId,kind:'host_transport',completeness:'complete',
        value:{phase:'before_session_request',code:diagnostic.code,diagnosticRef:diagnostic.ref ?? null}});
      if (ref!==undefined) {
        const pointers=result.outcome.outputRefs;
        // A pre-launch setting failure published its own host diagnosis via
        // observe() but had no exchange-level refs collection yet.
        if (diagnostic.ref && !pointers.some(item=>item.ref===diagnostic.ref))
          pointers.push({ref:diagnostic.ref,kind:'output',source:'host_observed',providerRef:undefined});
        pointers.push({ref,kind:'output',source:'host_observed',providerRef:undefined});
        diagnostic.ref ??= ref;
        result.controllerSetupDeliveryOnly=true;
      }
      return result;
    }
    let sessionRequestStarted = false;
    let newMayHaveReachedPeer = false;
    // Only the transport handoff, a conclusive refusal, or a confirmed
    // response changes acquisition knowledge. Prompt dispatch is separate.
    /** @type {{acquisition:'none'|'possible'|'confirmed', resolved:boolean}} */
    const priorRestore = {acquisition:'none', resolved:false};
    /** @type {number | undefined} */
    let newRejection;
    let acquiredSession;
    let acquiredReleaseConfirmed = false;
    function preserveUntouchedBinding() {
      if (previousSession && previousBinding && !sessionRequestStarted && !restoreRequired &&
          invocation.userStopped?.() && dispatchRefusal() === 'CANCELLED') {
        saveBinding(previousBinding);
        untouchedBindingPreserved = true;
      }
    }
    const dispatchRefusal = () => invocation.dispatchRefusal?.() ??
      (signal.reason === 'deadline' ? 'DEADLINE_EXCEEDED' :
        (signal.aborted || invocation.isActive?.() === false) ? 'CANCELLED' : undefined);
    /** @param {NonNullable<ReturnType<typeof dispatchRefusal>>} reason */
    function refusedDispatch(reason) {
      const result = resultFor(invocation, reason, reason === 'CANCELLED' ? 'cancelled' : 'failed');
      if (restoreRequired && !sessionRequestStarted && (reason === 'CANCELLED' || reason === 'DEADLINE_EXCEEDED')) {
        result.outcome.diagnostics.push({code:'CONTROLLER_RESTORE_UNCONFIRMED', ref:undefined});
        if (previousSession) result.controllerRestoreUnresolved = true;
      }
      return result;
    }
    if (signal.aborted) {
      preserveUntouchedBinding();
      return refusedDispatch(dispatchRefusal() ?? 'CANCELLED');
    }
    const required = invocation.requiredCapabilities ?? [];
    const { client, methods, ndJsonStream, PROTOCOL_VERSION, RequestError, MessageTooLargeError, CreateElicitationRequest, CreateElicitationResponse } = await import('@agentclientprotocol/sdk');
    const initialRefusal = dispatchRefusal();
    if (initialRefusal) {
      preserveUntouchedBinding();
      return refusedDispatch(initialRefusal);
    }
    const supported = new Set(['input.text', 'output.decision', 'cancel']);
    if (resolveAttachment||orderedContent) supported.add('input.image');
    if(orderedContent){supported.add('input.audio');supported.add('input.attachments');}
    const clientCapabilities = bridgeCapabilities?.(invocation.operationId);
    const form = invocation.interactions?.supports('input') === true;
    const extensions = extensionRelay?.capabilities(invocation.operationId);
    const extensionMethods = { requests: new Set(extensions?.requests ?? []), notifications: new Set(extensions?.notifications ?? []) };
    const terminal = configuredTerminal && (!bridgeCapabilities || clientCapabilities?.terminal === true);
    const fsCapabilities = {
      readTextFile: configuredFs.readTextFile && (!bridgeCapabilities || clientCapabilities?.fs?.readTextFile === true),
      writeTextFile: configuredFs.writeTextFile && (!bridgeCapabilities || clientCapabilities?.fs?.writeTextFile === true),
    };
    const clientToolBridge = terminal || fsCapabilities.readTextFile || fsCapabilities.writeTextFile;
    if (clientToolBridge || (mcpEnabled && invocation.externalTools)) supported.add('tools.bridge');
    if (mcpEnabled && invocation.contextAccess) supported.add('context.retrieval');
    if (invocation.permissions) supported.add('permissions.interactive');
    if (required.some(key => !supported.has(key))) return initialRefusalReceipt(resultFor(invocation, 'CAPABILITY_UNAVAILABLE'));
    const { launch, nativeSettings = {} } = configuration;
    let mode = nativeSettings.mode;
    const bindings=configuration.featureBindings??{};
    const selected=[{kind:'collaborationMode',value:invocation.collaborationMode?.nativeValue,binding:bindings.collaborationMode},
      {kind:'approvalMode',value:invocation.approvalMode?.nativeValue,binding:bindings.approvalMode},
      {kind:'reasoningEffort',value:invocation.reasoning?.mode==='selectable'?invocation.reasoning.nativeValue:undefined,binding:bindings.reasoningEffort}].filter(item=>item.value!==undefined);
    const explicit=selected.filter(item=>item.binding!==undefined||item.kind!=='reasoningEffort');
    /** @param {string} kind @param {string} cause @param {'restored'|'new'} [phase] @returns {ProviderResult} */
    function settingFailure(kind,cause,phase){
      const option=kind==='collaborationMode'?invocation.collaborationMode?.id:kind==='approvalMode'?invocation.approvalMode?.id:
        kind==='reasoningEffort'?invocation.reasoning?.level:undefined;
      const failure=resultFor(invocation,'CAPABILITY_UNAVAILABLE');
      failure.outcome.diagnostics[0].ref=(phase ? publish : observe)({ref:phase ? 'acp-setting-failure-' + phase : 'acp-setting-failure',
        sourceId:invocation.attemptId,kind:'host_transport',completeness:'complete',
        value:{profileId:invocation.profile.profileId,feature:kind,option,cause,phase}});
      if((kind==='collaborationMode'||kind==='approvalMode')&&option)failure.settingUnavailable={feature:kind,option,cause};
      if(kind==='reasoningEffort')failure.reasoningUnavailable=cause==='native_request_rejected'?'session_option_rejected':'session_option_unavailable';
      return failure;
    }
    const unsupported=explicit.find(item=>!supportsBinding(item.binding));
    if(unsupported)return initialRefusalReceipt(settingFailure(unsupported.kind,'unsupported_binding'));
    const invalidValue = explicit.find(item => typeof item.value !==
      (item.binding?.kind === 'configOption' && item.binding.optionType === 'boolean' ? 'boolean' : 'string'));
    if (invalidValue) return initialRefusalReceipt(settingFailure(invalidValue.kind, 'native_value_type'));
    const targets=explicit.map(item=>item.binding?.kind==='sessionMode'?'mode':'config:'+item.binding?.id);
    if(new Set(targets).size!==targets.length)return initialRefusalReceipt(settingFailure(explicit.find((item,index)=>targets.indexOf(targets[index])!==index)?.kind??explicit[0].kind,'conflicting_active_bindings'));
    const legacy=explicit.find(item=>item.binding?.kind==='sessionMode');
    if(legacy){if(typeof legacy.value!=='string')return initialRefusalReceipt(settingFailure(legacy.kind,'native_value_type'));mode=legacy.value;}
    if (!launch || !launch.command.trim() || Object.keys(nativeSettings).some(key => key !== 'mode') ||
        (mode !== undefined && (typeof mode !== 'string' || !mode.trim()))) return initialRefusalReceipt(resultFor(invocation, 'PROVIDER_START_FAILED'));
    let env;
    try { env = launchEnvironment(launch.env, environment); }
    catch { return initialRefusalReceipt(resultFor(invocation, 'PROVIDER_START_FAILED')); }
    const stderr = capturePrefix(maxStderrBytes);
    // SDK close(error) cancels the Node stdout reader with this exact reason.
    // A distinct transport error, even with the same text, remains a failure.
    const intentionalClose = new Error('ACP connection closed');
    const owner = startCliProcess({
      command: launch.command, args: launch.args ?? [], options: { cwd, env, shell: false },
    }, {
      timeoutMs: null,
      signal: new AbortController().signal,
      expectedStdoutCloseError: intentionalClose,
      onOutput(stream, chunk) { if (stream === 'stderr') stderr.append(chunk); },
    });
    /** @type {ClientConnection | undefined} */
    let connection;
    /** @type {'after_exchange' | 'cancellation_deadline' | undefined} */
    let teardown;
    /** @param {'after_exchange' | 'cancellation_deadline'} cause */
    function closeConnection(cause) {
      if (!connection || connection.signal.aborted || teardown !== undefined) return;
      teardown = cause;
      connection.close(intentionalClose);
    }
    /** @type {string | undefined} */
    let sessionId;
    let closeConfirmed = false;
    let resumable = false;
    /** @type {string | undefined} */
    let safeReplacement;
    const unavailableMethods = new Set(replacement?.unavailableMethods);
    /** @type {'resume'|'load'|undefined} */
    let restoredBy;
    /** @type {NewSessionResponse | undefined} */
    let session;
    /** @type {string|undefined} */ let observedMode;
    /** @type {Awaited<ReturnType<typeof startMcpBridge>> | undefined} */
    let mcp;
    let sent = false;
    let completedPrompt=false;
    let active = false;
    const currentResult = createCurrentResult({
      attemptId:invocation.attemptId, limit:maxOutputBytes,
      fallbackSourceId:()=>sessionId ?? invocation.attemptId,
      nextMessageRef:()=> 'acp-message-' + ++line, publish,
    });
    // History capture and current native result have independent byte bounds.
    // Both retain the existing 1 MiB ceiling; neither is a duration/count limit.
    const captureObservation = invocation.captureObservation;
    const evictDescriptor = invocation.evictObservationDescriptor;
    const evictPayload = captureObservation && evictDescriptor && invocation.evictObservationPayload;
    const metadataLimit = 192 * 1024;
    const identityLimit = 32 * 1024;
    const permissionMetadataLimit = 32 * 1024;
    const payloadLimit = evictPayload ? maxOutputBytes - metadataLimit - identityLimit - permissionMetadataLimit : maxOutputBytes;
    let metadataBytes = 0;
    let retainedPayloadBytes = 0;
    let captureEntries = 0;
    let evictedDescriptors = 0;
    /** @type {Map<string,{bytes:number,id:string}>} */
    const descriptors = new Map();
    /** @param {string} id */
    function hasCapturedIdentity(id) {
      for (const entry of descriptors.values()) if (entry.id === id) return true;
      return false;
    }
    let evictedUpdates = 0;
    let uncapturedPayloads = 0;
    let omittedDescriptors = 0;
    let observedToolUpdates = 0;
    let observedTerminalUpdates = 0;
    /** @type {Map<string,number>} */
    const evictable = new Map();

    /** @param {number} bytes @param {boolean} metadataOnly */
    function planDescriptors(bytes, metadataOnly) {
      if (bytes > metadataLimit) return;
      let neededBytes = metadataBytes + bytes - metadataLimit;
      let neededEntries = captureEntries + 1 - 512;
      const selected = new Set();
      if (neededBytes <= 0 && neededEntries <= 0) return selected;
      if (signal.aborted) return;
      for (const [ref, {bytes:size}] of descriptors) {
        if ((metadataOnly && evictable.has(ref)) || !evictDescriptor?.(ref, true)) continue;
        selected.add(ref);
        neededBytes -= size;
        neededEntries--;
        if (neededBytes <= 0 && neededEntries <= 0) return selected;
      }
    }

    /** @param {number} bytes @param {ReadonlySet<string>} removedDescriptors */
    function planPayloads(bytes, removedDescriptors) {
      if (bytes > payloadLimit - outputBytes) return;
      let needed = outputBytes + retainedPayloadBytes + bytes - payloadLimit;
      for (const ref of removedDescriptors) needed -= evictable.get(ref) ?? 0;
      /** @type {string[]} */
      const selected = [];
      if (needed <= 0) return selected;
      if (signal.aborted) return;
      for (const [ref, size] of evictable) {
        if (removedDescriptors.has(ref) || !evictPayload?.(ref, true)) continue;
        selected.push(ref);
        needed -= size;
        if (needed <= 0) return selected;
      }
    }

    /** @param {string} ref */
    function accountPayloadRemoval(ref) {
      const bytes = evictable.get(ref);
      if (bytes === undefined) return;
      retainedPayloadBytes -= bytes;
      evictable.delete(ref);
      evictedUpdates++;
    }

    /** @param {ReadonlySet<string>} selected */
    function accountDescriptorRemovals(selected) {
      for (const ref of selected) {
        metadataBytes -= descriptors.get(ref)?.bytes ?? 0;
        descriptors.delete(ref);
        captureEntries--;
        evictedDescriptors++;
        accountPayloadRemoval(ref);
        const outputIndex = refs.findIndex(item => item.ref === ref);
        if (outputIndex !== -1) refs.splice(outputIndex,1);
      }
    }
    let outputBytes = 0;
    let truncated = false;
    let omittedEvents = 0;
    // Keep boundary identity independent of metadata used for permissions.
    // The value records whether capture accepted a report for this exact ID.
    /** @type {Map<string, boolean>} */
    const toolIds = new Map();
    let permissionMetadataBytes = 0;
    let toolIdentityBytes = 0;
    let toolIdentityIncomplete = false;
    let line = 0;
    const updates = new Set();
    /** @type {Map<string, {update:ToolCallUpdate,bytes:number}>} */
    const tools = new Map();
    // ACP IDs are session-scoped, but this bounded map sees only the live prompt.
    // null: a restored session's chunk without an explicit current status.
    /** @type {Map<string, boolean|null>} true only for known in-progress IDs */
    const compactions = new Map();
    let compactionIdentityBytes = 0;
    let forgottenCompactionIds = false;
    let compactionBytes = 0;
    let omittedCompactionUpdates = 0;
    let incompleteCompactionTracking = false;
    /** @type {Outcome['outputRefs']} */
    const refs = replacement?.refs ?? [];
    const permissionStop = new AbortController();
    const toolSignal = AbortSignal.any([signal, permissionStop.signal]);

    /** @param {import('../../core/observation.js').AdapterObservation} item
     * @param {import('../../core/ports.js').ObservationRotation} [rotation] */
    function publish(item, rotation) {
      const ref = rotation && captureObservation
        ? captureObservation(item, rotation) : observe(item);
      if (ref !== undefined) refs.push({ ref, providerRef: undefined,
        ...('coordinationOnly' in item && item.coordinationOnly && {coordinationOnly: /** @type {const} */(true)}),
        kind: item.kind === 'agent_exit' ? 'agent_exit' : 'output',
        source: item.kind === 'model' ? 'model_claim' :
          item.kind === 'host_transport' || item.kind === 'agent_exit' ? 'host_observed' : 'provider_reported' });
      return ref;
    }
    /** @param {string} id @param {number} bytes @param {boolean|null} inProgress */
    function rememberCompaction(id, bytes, inProgress) {
      if (!compactions.has(id)) {
        const fits = () => compactions.size < 32 && compactionIdentityBytes + bytes <= 4096;
        if (!fits()) {
          incompleteCompactionTracking = true;
          forgottenCompactionIds = true;
          // Prefer definite live IDs. Once any identity is forgotten an
          // unrecognized chunk alone is no proof of a new compaction.
          if (inProgress) {
            for (const [other, live] of compactions) {
              if (live) continue;
              compactions.delete(other);
              compactionIdentityBytes -= Buffer.byteLength(other);
              if (fits()) break;
            }
          }
          if (!fits()) return;
        }
        compactionIdentityBytes += bytes;
      }
      compactions.set(id,inProgress);
    }
    /** @param {Extract<SessionUpdate,{sessionUpdate:'compaction_update'|'compaction_summary_chunk'}>} update */
    function receiveCompaction(update) {
      const {compactionId} = update;
      const idBytes = Buffer.byteLength(compactionId);
      if (idBytes === 0 || idBytes > 256) {
        omittedCompactionUpdates++;
        incompleteCompactionTracking = true;
        return;
      }
      if (update.sessionUpdate === 'compaction_update') {
        const live = update.status === 'in_progress';
        if (!live && !['completed','failed','cancelled'].includes(update.status)) incompleteCompactionTracking = true;
        rememberCompaction(compactionId,idBytes,live);
      } else if (!forgottenCompactionIds && !compactions.has(compactionId)) {
        rememberCompaction(compactionId,idBytes,restoredBy ? null : true);
      }
      // Journal the native patches in arrival order, with no second assembled
      // summary. Absence means no patch; null and an empty summary are clears.
      const {sessionUpdate, ...patch} = update;
      const value = {kind:sessionUpdate, ...patch};
      // Wire delivery and a known lifecycle do not prove observation capture.
      // Charge only a receipted patch; capture failure must not discard the
      // independent current result or spend the budget of a later patch.
      try {
        const bytes = Buffer.byteLength(JSON.stringify(value));
        if (bytes <= Math.min(64 * 1024 - compactionBytes, payloadLimit - outputBytes - retainedPayloadBytes) &&
            publish({ref:'acp-compaction-'+ ++line,sourceId:invocation.attemptId,kind:'provider_report',
              completeness:'complete',value}) !== undefined) {
          outputBytes += bytes;
          compactionBytes += bytes;
          return;
        }
      } catch { /* A legal native patch can exceed the capture receiver's JSON stack. */ }
      omittedCompactionUpdates++;
    }
    function finishCompactions() {
      const interrupted = [...compactions].filter(([,live]) => live).map(([id]) => id);
      const unknown = incompleteCompactionTracking || [...compactions.values()].includes(null);
      if (interrupted.length || omittedCompactionUpdates || unknown) {
        publish({ref:'acp-compaction-coverage',sourceId:invocation.attemptId,kind:'host_transport',
          completeness:'complete',value:{kind:'native_compaction_coverage',
            interrupted,omittedUpdates:omittedCompactionUpdates,
            interruptionCoverage:unknown ? 'unknown' : 'tracked'}});
      }
      compactions.clear();
    }
    let captureCoverageReported = false;
    function reportCaptureCoverage() {
      if (captureCoverageReported || !evictPayload || !(omittedEvents || evictedUpdates || uncapturedPayloads ||
          omittedDescriptors || evictedDescriptors || toolIdentityIncomplete)) return;
      captureCoverageReported = true;
      publish({ref:'acp-capture-coverage',sourceId:invocation.attemptId,kind:'host_transport',completeness:'complete',
        value:{kind:'native_capture_coverage', observedToolUpdates, observedTerminalUpdates,
          ...(toolIdentityIncomplete ? {distinctCalls:'unknown'} : {distinctCalls:toolIds.size}),
          omittedMessageUpdates:omittedEvents, evictedUpdates, uncapturedPayloads, omittedDescriptors, evictedDescriptors,
          metadataBytes, retainedPayloadBytes}});
    }
    /** @param {SessionUpdate} update */
    function receive(update) {
      if (update.sessionUpdate === 'compaction_update' || update.sessionUpdate === 'compaction_summary_chunk') {
        receiveCompaction(update);
        return;
      }
      // Activity is independent of the accumulated execution output budget.
      // Preserve the original native event, never classify result chunks as public messages.
      if (activity && !signal.aborted) {
        try {
          const nativeKind = update.sessionUpdate;
          if (nativeKind === 'agent_thought_chunk') activity({ kind: 'reasoning', nativeKind,
            nativeId: update.messageId ?? undefined, payload: activity.acceptsBorrowedPayload ? update : structuredClone(update) });
          else if (nativeKind === 'plan') activity({ kind: 'plan', nativeKind, payload: activity.acceptsBorrowedPayload ? update : structuredClone(update) });
          else if (nativeKind === 'tool_call' || nativeKind === 'tool_call_update') activity({ kind: 'tool', nativeKind,
            nativeId: update.toolCallId, payload: activity.acceptsBorrowedPayload ? update : structuredClone(update) });
        } catch { /* Activity delivery is not execution. */ }
      }
      if (update.sessionUpdate !== 'agent_message_chunk' &&
          update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return;
      if (signal.aborted && update.sessionUpdate !== 'agent_message_chunk' &&
          (!invocation.userStopped?.() || update.sessionUpdate !== 'tool_call_update' ||
            (update.status !== 'completed' && update.status !== 'failed') ||
            !update.toolCallId || !(evictPayload
              ? toolIds.get(update.toolCallId) === true || hasCapturedIdentity(update.toolCallId)
              : tools.has(update.toolCallId)))) return;
      // Once history is full, only protocol identity and current text are
      // consumed; do not serialize or retain further tool payloads.
      const hybridTool = Boolean(evictPayload && update.sessionUpdate !== 'agent_message_chunk');
      // An accepted native notification may not be encodable by the local
      // history serializer. Missing history never erases a message/tool
      // boundary or makes superseded permission fields current again.
      let encoded;
      if (hybridTool || !truncated) {
        try { encoded = JSON.stringify(update); } catch { /* Treat the body as uncaptured. */ }
      }
      let retained = false;
      if (!hybridTool && encoded !== undefined) {
        const bytes = Buffer.byteLength(encoded);
        if (outputBytes + bytes <= payloadLimit - retainedPayloadBytes) {
          outputBytes += bytes;
          retained = true;
        } else {
          truncated = true;
          publish({ref:'acp-output-limit',sourceId:invocation.attemptId,kind:'host_transport',
            completeness:'complete',value:{reason:'accumulated_output_limit',limitBytes:payloadLimit,acceptedBytes:outputBytes+retainedPayloadBytes}});
        }
      }
      if (!hybridTool && !retained) omittedEvents++;
      if (update.sessionUpdate === 'agent_message_chunk') {
        currentResult.receive(update.content.type === 'text' ? update.content.text : '', update.messageId ?? null, retained);
        return;
      }
      const duplicate = !hybridTool && encoded !== undefined && updates.has(encoded);
      if (retained && encoded !== undefined) updates.add(encoded);
      if (!duplicate) currentResult.flush();
      const known = hybridTool ? toolIds.has(update.toolCallId) || toolIdentityIncomplete && hasCapturedIdentity(update.toolCallId) : tools.has(update.toolCallId);
      observedToolUpdates++;
      if (update.status === 'completed' || update.status === 'failed') observedTerminalUpdates++;
      if (!duplicate && invocation.kind === 'controller' && update.sessionUpdate === 'tool_call' && !known) {
        currentResult.newAnonymousTool(!toolIdentityIncomplete);
      }
      const identity = update.sessionUpdate === 'tool_call_update' && update.toolCallId
        ? tools.get(update.toolCallId)?.update : undefined;
      if (hybridTool) {
        if (!known && !toolIdentityIncomplete) {
          const bytes = Buffer.byteLength(JSON.stringify(update.toolCallId)) + 24;
          if (toolIdentityBytes + bytes <= identityLimit) {
            toolIds.set(update.toolCallId,false);
            toolIdentityBytes += bytes;
          } else toolIdentityIncomplete = true;
        }
      } else if (retained) {
        // Previously accepted metadata remains available for permission requests.
        if (!known) toolIdentityBytes += Buffer.byteLength(JSON.stringify(update.toolCallId)) + 16;
        tools.set(update.toolCallId, {update:mergeToolCall(identity,update),bytes:0});
      } else if (known) {
        // Capture omission is not proof that previously retained fields are
        // still current. Invalidate only fields actually superseded; never
        // retain an uncaptured nonempty payload in the identity map.
        tools.set(update.toolCallId, {update:omittedToolCall(identity,update),bytes:0});
      } else if (!toolIdentityIncomplete) {
        const bytes = Buffer.byteLength(JSON.stringify(update.toolCallId)) + 16;
        if (toolIdentityBytes + bytes <= maxOutputBytes) {
          toolIdentityBytes += bytes;
          tools.set(update.toolCallId, {update:{toolCallId:update.toolCallId},bytes:0});
        } else toolIdentityIncomplete = true;
      }
      if (duplicate || (!hybridTool && !retained)) return;
      // Snapshot only identification from the existing same-call state. A
      // missing update field may inherit; an explicit clear may not. Never
      // inherit status or content, and do not enrich a new call or empty ID.
      /** @type {import('../../core/observation.js').InheritedNativeField[]} */
      const inheritedFields = [];
      const title = update.title === undefined ? identity?.title : update.title;
      const kind = update.kind === undefined ? identity?.kind : update.kind;
      if (update.title === undefined && typeof title === 'string') inheritedFields.push('title');
      if (update.kind === undefined && typeof kind === 'string') inheritedFields.push('kind');
      // Keep opaque native payload as text to avoid recursive decoding of unbounded shapes.
      const contentKinds = extractedContentKinds(update.content);
      /** @type {import('../../core/observation.js').AdapterObservation} */
      const descriptor = { ref: (hybridTool ? transientToolRefPrefix : 'acp-update-') + ++line,
        sourceId: update.toolCallId, kind: 'provider_tool', completeness: 'complete',
        native: { eventKind: update.sessionUpdate, nativeToolCallId: update.toolCallId,
          ...(sessionId&&{namespace:sessionId}),
          ...(contentKinds!==undefined&&{contentKinds}),
          ...(typeof title === 'string' && {title}),
          ...(typeof kind === 'string' && {kind}),
          ...(typeof update.status === 'string' && {status: update.status}),
          ...(inheritedFields.length && {inheritedFields}) },
      };
      const value = encoded === undefined ? undefined : {status:update.status, type:update.sessionUpdate, json:encoded};
      if (!hybridTool) {
        publish({...descriptor,value});
        return;
      }
      const descriptorBytes = Buffer.byteLength(JSON.stringify(descriptor)) + 384;
      const bytes = value === undefined ? undefined : Buffer.byteLength(JSON.stringify(value));
      const plannedDescriptors = planDescriptors(descriptorBytes, false);
      const plannedPayloads = bytes === undefined || !plannedDescriptors ? undefined : planPayloads(bytes, plannedDescriptors);
      const selectedDescriptors = plannedPayloads === undefined
        ? planDescriptors(descriptorBytes, true) : plannedDescriptors;
      // An impossible body may use metadata-only space, never older bodies.
      // The receiver admits the observation and applies its FIFO plan together.
      if (!selectedDescriptors) {
        retainPermissionMetadata(unrecordedPermissionMetadata(identity, update));
        omittedDescriptors++;
        return;
      }
      const hasPayload = plannedPayloads !== undefined;
      let ref;
      try {
        ref = publish(hasPayload ? {...descriptor,value} :
          {...descriptor,completeness:'unavailable',captureState:'never_captured'},
        {descriptors:[...selectedDescriptors],payloads:plannedPayloads ?? []});
      } catch { /* No capture receipt. Never charge the speculative rotation. */ }
      if (!ref) {
        omittedDescriptors++;
        retainPermissionMetadata(unrecordedPermissionMetadata(identity, update));
        return;
      }
      if (toolIds.has(update.toolCallId)) toolIds.set(update.toolCallId,true);
      accountDescriptorRemovals(selectedDescriptors);
      for (const ref of plannedPayloads ?? []) {
        accountPayloadRemoval(ref);
      }
      if (!hasPayload) uncapturedPayloads++;
      metadataBytes += descriptorBytes;
      captureEntries++;
      if (evictDescriptor) descriptors.set(ref,{bytes:descriptorBytes,id:update.toolCallId});
      if (hasPayload && bytes !== undefined) {
        retainedPayloadBytes += bytes;
        evictable.set(ref,bytes);
      }
      // Account for the accepted rotation before optional permission memoization.
      retainPermissionMetadata(hasPayload ? mergeToolCall(identity,update) : unrecordedPermissionMetadata(identity,update));
    }
    /** @param {ToolCallUpdate} candidate */
    function retainPermissionMetadata(candidate) {
      const id = candidate.toolCallId;
      const previous = tools.get(id);
      // Never remeasure the previous entry: the serializer's available
      // stack can differ across callbacks. Remove its exact original charge.
      if (previous) { tools.delete(id); permissionMetadataBytes -= previous.bytes; }
      const available = permissionMetadataLimit - permissionMetadataBytes;
      const {rawInput,content,locations,...identity} = candidate;
      let retained = identity;
      let bytes = permissionMetadataSize(identity);
      if (bytes > available) return;
      for (const [key,field] of /** @type {const} */ ([['locations',locations],['rawInput',rawInput],['content',content]])) {
        if (field == null) continue;
        const next = {...retained,[key]:field};
        const size = permissionMetadataSize(next);
        if (size <= available) { retained = next; bytes = size; }
      }
      tools.set(id,{update:retained,bytes});
      permissionMetadataBytes += bytes;
    }
    /** @template {keyof ClientRequestParamsByMethod} M @param {M} method @param {boolean} enabled */
    function forward(method, enabled) {
      /** @param {{params: ClientRequestParamsByMethod[M], signal: AbortSignal}} context @returns {Promise<ClientRequestResponsesByMethod[M]>} */
      return async ({ params, signal: requestSignal }) => {
        const handler = /** @type {Bridge[M]} */ (bridge[method]);
        if (!enabled || !handler) throw RequestError.methodNotFound(method);
        if (!active || toolSignal.aborted || (/** @type {{sessionId?: string}} */ (/** @type {unknown} */ (params))).sessionId !== sessionId) throw RequestError.requestCancelled();
        const scopeSignal = AbortSignal.any([toolSignal, requestSignal]);
        scopeSignal.throwIfAborted();
        if (invocation.isActive?.() === false) throw RequestError.requestCancelled();
        const value = await handler(params, { attemptId: invocation.attemptId, operationId: invocation.operationId,
          authorityRef: invocation.authorityRef, signal: scopeSignal, lifecycleSignal: toolSignal });
        scopeSignal.throwIfAborted();
        if (invocation.isActive?.() === false) throw RequestError.requestCancelled();
        return value;
      };
    }

    /** @param {unknown} params @param {AbortSignal} requestSignal */
    function extensionScope(params, requestSignal) {
      if (!active || toolSignal.aborted || !sessionId || !params || typeof params !== 'object' || Array.isArray(params) ||
          !('sessionId' in params) || params.sessionId !== sessionId || invocation.isActive?.() === false) {
        throw RequestError.requestCancelled();
      }
      const scopeSignal = AbortSignal.any([toolSignal, requestSignal]);
      scopeSignal.throwIfAborted();
      return { input: /** @type {Record<string, unknown>} */ (params), scope: {
        attemptId: invocation.attemptId, operationId: invocation.operationId, authorityRef: invocation.authorityRef,
        signal: scopeSignal, lifecycleSignal: toolSignal,
      } };
    }

    const m = methods.client;
    const a = methods.agent;
    /** @type {NodeJS.Timeout | undefined} */
    let cancelDeadline;
    let promptEnded = false;
    // The pinned SDK returns this RequestError by identity when setup stops
    // waiting. A provider reply with the same code is a different object.
    const setupInterrupted = new RequestError(-32800, 'Request cancelled');
    const setupStop = new AbortController();
    const cancellation = addAbortListener(signal, () => {
      setupStop.abort(setupInterrupted);
      if (invocation.kind === 'controller' && invocation.userStopped?.() && (promptEnded || (sessionId && !sent))) return;
      if (!active || !sessionId) {
        // Setup and post-end-turn finalization may have an owned process but
        // no active native prompt. Do not rely on a child execution timer.
        closeConnection('cancellation_deadline');
        owner.cancel();
        return;
      }
      void connection?.agent.notify(a.session.cancel, { sessionId }).catch(() => {});
      cancelDeadline = setTimeout(() => { closeConnection('cancellation_deadline'); owner.cancel(); }, closeGraceMs);
    });
    async function exchange() {
      signal.throwIfAborted();
      if (!owner.pipes) return resultFor(invocation, 'PROVIDER_START_FAILED');
      const app = client()
        .onNotification(m.session.update, ({ params }) => {
          if (!sessionId || params.sessionId !== sessionId) return;
          if (session && params.update.sessionUpdate === 'config_option_update') {
            session.configOptions = params.update.configOptions;
          } else if (session && !active && params.update.sessionUpdate === 'current_mode_update') {
            observedMode=params.update.currentModeId;
          } else if (active) receive(params.update);
        })
        .onRequest(m.session.requestPermission, async ({ params, requestId, signal: requestSignal }) => {
          const cancelled = /** @type {const} */ ({ outcome: { outcome: 'cancelled' } });
          if (!active || params.sessionId !== sessionId || !invocation.permissions || toolSignal.aborted) return cancelled;
          const options = params.options.map(option => ({
            id: option.optionId, label: option.name,
            kind: /** @type {'allow' | 'deny'} */ (option.kind.startsWith('allow_') ? 'allow' : 'deny'),
            scope: /** @type {'once' | 'always'} */ (option.kind.endsWith('_always') ? 'always' : 'once'),
          }));
          const permissionSignal = AbortSignal.any([toolSignal, requestSignal]);
          if (permissionSignal.aborted) return cancelled;
          /** @type {PromiseWithResolvers<import('../../core/ports.js').PermissionResult>} */
          const interrupted = Promise.withResolvers();
          const listener = addAbortListener(permissionSignal, () => interrupted.resolve({ kind: 'cancelled' }));
          try {
            const previous = tools.get(params.toolCall.toolCallId)?.update;
            const tool = mergeToolCall(previous, params.toolCall);
            // A permission request is itself a ToolCallUpdate. It must not
            // make a subsequent sparse request fall back to superseded data.
            if (evictPayload) retainPermissionMetadata(tool);
            else if (previous) tools.set(params.toolCall.toolCallId, {update:omittedToolCall(previous,params.toolCall),bytes:0});
            const { title, kind, locations, rawInput, content } = tool;
            const reply = await Promise.race([interrupted.promise, invocation.permissions.request({
              providerRequestId: JSON.stringify([sessionId, requestId]),
              resource: 'acp-tool:' + JSON.stringify([sessionId, tool.toolCallId]), options,
              action: { source: 'provider_reported', title: title ?? undefined, kind: kind ?? undefined, nativeToolCallId: tool.toolCallId,
                locations: locations?.map(({ path, line }) => ({ path, line: line ?? undefined })),
                details: rawInput != null || content != null ? { ...(rawInput != null && {rawInput}), ...(content != null && {content}) } : undefined },
            })]);
            if (!permissionSignal.aborted && reply.kind === 'selected' && options.some(option => option.id === reply.option)) {
              return { outcome: { outcome: 'selected', optionId: reply.option } };
            }
            return cancelled;
          } catch {
            return cancelled;
          } finally { listener[Symbol.dispose](); }
        })
        .onRequest(m.elicitation.create, async ({ params, requestId, signal: requestSignal }) => {
          if (!form || !invocation.interactions || !CreateElicitationRequest.isForm(params) || !('sessionId' in params)) {
            throw RequestError.methodNotFound(m.elicitation.create);
          }
          if (!active || params.sessionId !== sessionId || toolSignal.aborted) return { action: 'cancel' };
          const result = await invocation.interactions.request({ kind: 'input', nativeKind: m.elicitation.create,
            providerRequestId: JSON.stringify([sessionId, requestId]), payload: params }, AbortSignal.any([toolSignal, requestSignal]));
          if (result.kind === 'answered') {
            const reply = /** @type {import('@agentclientprotocol/sdk').CreateElicitationResponse} */ (result.payload);
            if (CreateElicitationResponse.isAccept(reply) || CreateElicitationResponse.isDecline(reply) || CreateElicitationResponse.isCancel(reply)) return reply;
            throw new RequestError(-32602, 'Invalid elicitation reply');
          }
          if (result.kind === 'cancelled') return { action: 'cancel' };
          if (result.kind === 'timed_out') throw new RequestError(-32001, 'Interaction deadline exceeded');
          if (result.kind === 'error') throw new RequestError(result.code, result.message, result.data);
          if (result.kind === 'invalid') throw new RequestError(-32602, 'Invalid interaction');
          throw RequestError.methodNotFound(m.elicitation.create);
        })
        .onRequest(m.fs.readTextFile, forward(m.fs.readTextFile, fsCapabilities.readTextFile))
        .onRequest(m.fs.writeTextFile, forward(m.fs.writeTextFile, fsCapabilities.writeTextFile))
        .onRequest(m.terminal.create, forward(m.terminal.create, terminal))
        .onRequest(m.terminal.output, forward(m.terminal.output, terminal))
        .onRequest(m.terminal.release, forward(m.terminal.release, terminal))
        .onRequest(m.terminal.waitForExit, forward(m.terminal.waitForExit, terminal))
        .onRequest(m.terminal.kill, forward(m.terminal.kill, terminal));
      if (extensionRelay) {
        app.onRequest('*', async ({ method, params, signal: requestSignal }) => {
          if (!method.startsWith('_') || !extensionMethods.requests.has(method)) throw RequestError.methodNotFound(method);
          const { input, scope } = extensionScope(params, requestSignal);
          const response = await extensionRelay.request(method, input, scope);
          if (scope.signal.aborted || invocation.isActive?.() === false) throw RequestError.requestCancelled();
          return response;
        });
        app.onNotification('*', async ({ method, params }) => {
          // SDK wildcard notifications can also see known session/update events.
          if (!method.startsWith('_') || !extensionMethods.notifications.has(method)) return;
          try {
            const { input, scope } = extensionScope(params, toolSignal);
            await extensionRelay.notify(method, input, scope);
          } catch { /* Notifications have no response. No retry or false ACK. */ }
        });
      }
      // Native receive framing belongs to the pinned SDK. Independent RO
      // history, result and tool identity capture bounds do not limit it.
      const stream = ndJsonStream(Writable.toWeb(owner.pipes.stdin), Readable.toWeb(owner.pipes.stdout));
      /** @typedef {{sessionId:string, requestId?:string|number|null, resourceError?:'missing'|'unrelated'}} PendingClose */
      /** @type {PendingClose | undefined} */
      let pendingClose;
      // The SDK normalizes every -32002 close response to success. Preserve
      // scope for the one in-flight close before the SDK normalizes it.
      /** @typedef {Stream extends {readable:ReadableStream<infer Message>} ? Message : never} WireMessage */
      /** @type {TransformStream<WireMessage, WireMessage>} */
      const incoming = new TransformStream({transform(message, controller) {
        if (pendingClose && pendingClose.requestId !== undefined && 'error' in message &&
          message.id === pendingClose.requestId && message.error.code === -32002) {
          pendingClose.resourceError = isMissingSession(message.error, pendingClose.sessionId) ? 'missing' : 'unrelated';
        }
        controller.enqueue(message);
      }});
      // Forward backpressure and failures to SDK request handling.
      const outgoing = stream && new WritableStream({
        async write(/** @type {WireMessage} */ message) {
          if (pendingClose && 'method' in message && message.method === a.session.close && 'id' in message) {
            pendingClose.requestId = message.id;
          }
          const writer = stream.writable.getWriter();
          try {
            if ('method' in message && message.method === a.session.new && 'id' in message) {
              // The SDK queues writes. Stop can close setup while new is still
              // queued. A failed write after handoff can have sent a prefix.
              checkSetup();
              sessionRequestStarted = newMayHaveReachedPeer = true;
            } else if ('method' in message && 'id' in message &&
                (message.method === a.session.resume || message.method === a.session.load)) {
              checkSetup();
              priorRestore.acquisition = 'possible';
            }
            await writer.write(message);
          }
          finally { writer.releaseLock(); }
        },
        close: () => stream.writable.close(),
        abort: reason => stream.writable.abort(reason),
      });
      // In-process ACP fixtures can supply a direct connection without a wire.
      connection = app.connect(stream && outgoing ? {writable: outgoing, readable: stream.readable.pipeThrough(incoming)} : stream);
      const agent = connection.agent;
      // Recheck admission between setup RPCs, including after waiting in the
      // SDK's write queue and between a legacy mode change and model set.
      function checkSetup() {
        setupStop.signal.throwIfAborted();
        if (dispatchRefusal()) throw new Error('ACP setup admission closed');
        connection?.signal.throwIfAborted();
      }
      /** @type {InitializeResponse} */
      const initialized = await agent.request(a.initialize, {
        protocolVersion: PROTOCOL_VERSION, clientCapabilities: { fs: fsCapabilities, terminal,
          session:{compaction:{}, ...(explicit.some(item => item.binding?.optionType === 'boolean') && {
            configOptions: {boolean: {}},
          })},
          ...(form && { elicitation: { form: {} } }),
          ...(extensions && (extensions.requests.length || extensions.notifications.length) && {
            _meta: { roleOrchestratorExtensions: extensions },
          }),
        },
      }, { cancellationSignal: setupStop.signal, stopWaitingOnCancel: true });
      const setupRefusal = dispatchRefusal();
      if (setupRefusal) {
        reportBeforeAcquisition();
        return refusedDispatch(setupRefusal);
      }
      if (initialized.protocolVersion !== PROTOCOL_VERSION) {
        reportBeforeAcquisition();
        return resultFor(invocation, 'PROTOCOL_ERROR');
      }
      const sessionCapabilities = initialized.agentCapabilities?.sessionCapabilities;
      /** @type {('resume'|'load')[]} */
      const restorationMethods = [];
      if (invocation.kind === 'controller' && sessionCapabilities?.close) {
        if (sessionCapabilities.resume) restorationMethods.push('resume');
        if (initialized.agentCapabilities?.loadSession === true) restorationMethods.push('load');
      }
      const initialRoute=nativeRoute(restoreRequired?'known':'none',Boolean(previousSession),restorationMethods.length>0,true);
      const restore=initialRoute==='PROBE'||initialRoute==='REUSE'?previousSession:undefined;
      /** @type {{requestId:string,ref:string,reason:string}[]} */ const omittedContent=[];
      /** @type {{requestId:string,startBlock:number,count:number,literalText:boolean,refs:{ref:string,block:number}[]}[]} */ const deliveredTurns=[];
      /** @type {{ref:string,block:number}[]} */ const deliveredAttachments=[];
      /** @type {ProviderResult['contentUnavailable']} */ let contentFailure;
      const blocks = await attachmentBlocks(invocation, initialized.agentCapabilities??{}, resolveAttachment, AbortSignal.any([signal, connection.signal]),(requestId,ref,reason)=>omittedContent.push({requestId,ref,reason:reason??'user_content_not_deliverable'}),
        (turn,startBlock,count,refs)=>deliveredTurns.push({requestId:turn.requestId,startBlock,count,literalText:turn.content.some(item=>item.kind==='text'),refs}),issue=>{contentFailure=issue;},(ref,block)=>deliveredAttachments.push({ref,block}));
      const attachmentRefusal = dispatchRefusal();
      if (attachmentRefusal) {
        reportBeforeAcquisition();
        return refusedDispatch(attachmentRefusal);
      }
      if (!blocks || (required.includes('input.image') && (!initialized.agentCapabilities?.promptCapabilities?.image))) {
        const refused=resultFor(invocation,'CAPABILITY_UNAVAILABLE');
        refused.outcome.diagnostics[0].ref=publish({ref:'acp-user-content',kind:'host_transport',sourceId:invocation.attemptId,completeness:'complete',
          value:{reason:contentFailure?.cause??(!blocks?'user_content_not_deliverable':'native_modality_unavailable'),ref:contentFailure?.ref,profileId:invocation.profile.profileId}});
        refused.contentUnavailable=contentFailure??{cause:!blocks?'user_content_not_deliverable':'native_modality_unavailable'};
        return refused;
      }
      signal.throwIfAborted();
      const httpMcp = mcpEnabled && initialized.agentCapabilities?.mcpCapabilities?.http === true;
      if (!httpMcp && (required.includes('context.retrieval') || (!clientToolBridge && required.includes('tools.bridge')))) {
        const ref = publish({ ref: 'acp-mcp-unavailable', sourceId: invocation.attemptId, kind: 'host_transport',
          completeness: 'complete', value: { reason: 'Agent did not negotiate HTTP MCP.' } });
        const refused = resultFor(invocation, 'CAPABILITY_UNAVAILABLE');
        refused.outcome.diagnostics[0].ref = ref;
        return refused;
      }
      // Transport choice is made from trusted configuration and the actual
      // native HTTP MCP negotiation, before the first Controller prompt.
      // Unsupported optional MCP falls back to the same intent via native text.
      const controllerDelivery = invocation.kind === 'controller' && configuration.controllerIntent
        ? (configuration.controllerIntent === 'prefer_mcp' && httpMcp ? 'intent_mcp' : 'intent_text') : undefined;
      const needsBridge = httpMcp && Boolean(invocation.contextAccess || invocation.evidenceAccess ||
        invocation.publishFindings || invocation.externalTools || controllerDelivery === 'intent_mcp');
      async function openBridge() {
        if (!needsBridge) return;
        // Give each negotiated session a separate endpoint and discovery state.
        mcp = await startMcpBridge({ ...invocation, controllerDelivery, signal, nativeToolCallIdsScoped: true,
          callsActive: () => active });
      }
      function retireBridge() {
        mcp?.close();
        mcp = undefined;
      }
      /** @returns {NewSessionRequest} */
      const sessionInput = () => ({cwd, mcpServers: mcp
        ? [{type: 'http', name: bridgeName, url: mcp.url, headers: []}] : []});
      const setup = { cancellationSignal: setupStop.signal, stopWaitingOnCancel: true };
      /** @param {string} id */
      async function closeNative(id) {
        if (!sessionCapabilities?.close || connection?.signal.aborted) return;
        /** @type {PendingClose} */
        const close = {sessionId: id};
        pendingClose = close;
        try {
          await agent.request(a.session.close, {sessionId: id},
            {cancellationSignal: AbortSignal.timeout(closeGraceMs), stopWaitingOnCancel: true});
          if (close.resourceError !== 'unrelated') return close.resourceError ?? 'closed';
        } catch {
          // The native attachment remains unconfirmed.
        } finally {
          pendingClose = undefined;
        }
      }
      /** @param {{code:number,data?:unknown}} error @param {string} id */
      function isMissingSession(error, id) {
        const data = error.data;
        // SDK sessionNotFound is the resource error with only data.sessionId.
        // Additional fields can describe a different resource or active work.
        return error.code === -32002 && Boolean(data && typeof data === 'object' && !Array.isArray(data) &&
          Object.hasOwn(data, 'sessionId') && 'sessionId' in data && data.sessionId === id && Object.keys(data).length === 1);
      }
      /** @param {{code:number,data?:unknown}} error @param {string} method */
      function isMissingMethod(error,method){
        const data=error.data;
        return error.code===-32601 && data!==null && typeof data==='object' &&
          !Array.isArray(data) && Object.keys(data).length===1 && 'method' in data && data.method===method;
      }
      /** @param {unknown} error */
      function requestRefusal(error) {
        if (!(error instanceof RequestError)) return;
        if (error.code === -32000) return /** @type {const} */ ('PERMISSION_DENIED');
        if (error.code === -32800) return /** @type {const} */ ('CANCELLED');
      }
      /** @param {string} method @param {string} reason @param {string} isolation @param {string} [cause] */
      function continuity(method, reason, isolation, cause) {
        return publish({ref:'acp-controller-continuity-' + method,kind:'host_transport',sourceId:invocation.attemptId,
          completeness:'complete',value:{method,reason,isolation,cause,
            ...(reason==='cancelled'&&isolation==='not_established'&&{assertion:'attachment_unresolved'})}});
      }
      /** @param {string} method @param {string} cause @param {'CANCELLED'|'DEADLINE_EXCEEDED'} [interruption] */
      function restoreUnconfirmed(method, cause, interruption) {
        const ref = continuity(method, cause, 'not_established');
        const result = interruption ? refusedDispatch(interruption) : resultFor(invocation, 'CONTROLLER_RESTORE_UNCONFIRMED');
        if (!interruption && (cause === 'restore_method_unavailable' || cause === 'restore_scope_unavailable')) {
          result.controllerRecoveryUnavailable = cause;
          if (cause === 'restore_method_unavailable') result.controllerSetupDeliveryOnly = true;
        }
        if (interruption) {
          result.outcome.diagnostics.push({code:'CONTROLLER_RESTORE_UNCONFIRMED', ref});
        }
        else result.outcome.diagnostics[0].ref = ref;
        return result;
      }
      async function abandon() {
        // No native update or old endpoint can become live under the next
        // session. A failed close still forbids opening a replacement.
        const id = sessionId;
        retireBridge();
        sessionId = undefined;
        session = undefined;
        observedMode = undefined;
        resumable = false;
        if (id) return closeNative(id);
      }

      /** @param {string} feature @param {string} cause */
      function configurationFailure(feature, cause) {
        return {
          result: settingFailure(feature, cause, restoredBy ? 'restored' : 'new'), cause,
          replace: cause === 'native_selector_missing' || cause === 'native_option_unavailable' ||
            cause === 'native_mode_unavailable' || cause === 'legacy_mode_readback_unavailable',
        };
      }

      /** @param {NewSessionResponse} session */
      function checkConfigurationReadback(session) {
        if (modelOption(session.configOptions)?.currentValue !== invocation.profile.model) {
          return configurationFailure('model', 'native_value_changed');
        }
        if (mode !== undefined && observedMode !== undefined && observedMode !== mode) {
          return configurationFailure(legacy?.kind ?? 'sessionMode', 'native_mode_changed');
        }
        if (restoredBy && mode !== undefined && mode !== session.modes?.currentModeId && observedMode !== mode) {
          return configurationFailure(legacy?.kind ?? 'sessionMode', 'legacy_mode_readback_unavailable');
        }
        for (const item of explicit) {
          if (item.binding?.kind === 'configOption' && boundOption(session,item.binding)?.currentValue !== item.value) {
            return configurationFailure(item.kind, 'native_value_changed');
          }
        }
        if (invocation.reasoning?.mode === 'selectable' && !bindings.reasoningEffort &&
            thoughtOption(session.configOptions)?.currentValue !== invocation.reasoning.nativeValue) {
          return configurationFailure('reasoningEffort', 'native_value_changed');
        }
      }

      /** @param {NewSessionResponse} session */
      async function confirmConfiguration(session) {
        checkSetup();
        const initialMode = session.modes?.currentModeId;
        const modelIssue = await configureSession(agent, a.session, session, invocation.profile.model,
          typeof mode === 'string' ? mode : undefined, setupStop.signal,
          error => error instanceof RequestError && !requestRefusal(error) && !connection?.signal.aborted,
          checkSetup);
        checkSetup();
        if (modelIssue) {
          const feature = modelIssue === 'native_mode_unavailable' || modelIssue === 'native_request_rejected'
            ? legacy?.kind ?? 'sessionMode' : 'model';
          return configurationFailure(feature, modelIssue);
        }
        for (const item of explicit) {
          if (item.kind === 'reasoningEffort' || item.binding?.kind === 'sessionMode') continue;
          if (!item.binding || item.value === undefined) return configurationFailure(item.kind, 'unsupported_binding');
          if (!bindings.reasoningEffort && invocation.reasoning?.mode === 'selectable' &&
              item.binding.id === thoughtOption(session.configOptions)?.id) return configurationFailure(item.kind, 'conflicting_active_bindings');
          try {
            const issue = await configureBoundOption(agent, a.session, session, item.binding, item.value, setupStop.signal);
            checkSetup();
            if (issue) return configurationFailure(item.kind, issue);
          } catch (error) {
            checkSetup();
            if (!(error instanceof RequestError) || requestRefusal(error)) throw error;
            return configurationFailure(item.kind, 'native_request_rejected');
          }
        }
        if (invocation.reasoning?.mode === 'selectable' && legacy?.kind !== 'reasoningEffort') {
          try {
            const issue = await configureReasoning(agent, a.session, session, invocation.reasoning, setupStop.signal, bindings.reasoningEffort);
            checkSetup();
            if (issue) return configurationFailure('reasoningEffort', issue);
          } catch (error) {
            checkSetup();
            if (!(error instanceof RequestError) || requestRefusal(error)) throw error;
            return configurationFailure('reasoningEffort', 'native_request_rejected');
          }
        }

        // Each acknowledged setter can also change earlier selections.
        const changed = checkConfigurationReadback(session);
        if (changed) return changed;
        for(const item of explicit) {
          if(item.kind!=='reasoningEffort')publish({ref:'acp-setting-'+item.kind,kind:'host_transport',sourceId:invocation.attemptId,completeness:'complete',value:{kind:item.kind,
            option:item.kind==='collaborationMode'?invocation.collaborationMode?.id:invocation.approvalMode?.id,
            status:item.binding?.kind==='sessionMode'?(observedMode===item.value||initialMode===item.value?'mode_confirmed':'mode_submitted'):'config_option_confirmed'}});
        }
        if (invocation.reasoning?.mode === 'selectable') {
          publish({ref:'acp-reasoning-ack',kind:'host_transport',sourceId:invocation.attemptId,
            completeness:'complete',value:{
              status:legacy?.kind==='reasoningEffort'?'mode_submitted':'config_option_confirmed',level:invocation.reasoning.level,profileId:invocation.profile.profileId,
              // The nativeValue stays in the trusted route, never the model context.
            }});
        }
      }

      await openBridge();
      try {
        checkSetup();
        if (required.includes('tools.bridge') && !clientToolBridge && !mcp?.hasExternalTools) {
          const ref = publish({ref:'acp-mcp-tools-unavailable', sourceId:invocation.attemptId, kind:'host_transport',
            completeness:'complete', value:{reason:'No external tools are available through the negotiated bridge.'}});
          const refused = resultFor(invocation, 'CAPABILITY_UNAVAILABLE');
          refused.outcome.diagnostics[0].ref = ref;
          return refused;
        }
        if (restore) {
          // Keep session identity unset until the response so historical load
          // notifications and old permission requests cannot reach live state.
          for (const method of restorationMethods) {
            checkSetup();
            try {
              sessionRequestStarted = true;
              priorRestore.acquisition = outgoing ? 'none' : 'possible';
              const restored = /** @type {(Omit<NewSessionResponse, 'sessionId'> & {sessionId?:string}) | undefined} */ (
                /** @type {unknown} */ (await agent.request(a.session[method], {...sessionInput(),sessionId:restore}, setup)));
              if (!restored || typeof restored !== 'object' || Array.isArray(restored) ||
                  (restored.sessionId !== undefined && restored.sessionId !== restore)) {
                return restoreUnconfirmed(method, 'invalid_restoration_response');
              }
              session = {...restored,sessionId:restore};
              sessionId = restore;
              acquiredSession = restore;
              priorRestore.acquisition = 'confirmed';
              restoredBy = method;
              resumable = true;
              break;
            } catch (error) {
              // A correlated response can arrive just before EOF. Only
              // that response, never EOF itself, can establish release.
              const interrupted = dispatchRefusal();
              if (interrupted === 'CANCELLED' || interrupted === 'DEADLINE_EXCEEDED') {
                return restoreUnconfirmed(method, 'restore_interrupted', interrupted);
              }
              if (interrupted || error instanceof MessageTooLargeError) throw error;
              if (!(error instanceof RequestError) || error === connection.signal.reason) {
                return restoreUnconfirmed(method, 'restore_reply_unavailable');
              }
              const refused = requestRefusal(error);
              if (refused) {
                const result = refusedDispatch(refused);
                result.outcome.diagnostics[0].ref = continuity(method, refused === 'CANCELLED' ? 'cancelled' : 'authorization_required', 'not_established');
                // Authentication refused acquisition; cancellation acknowledges
                // only the RPC and cannot rule out an earlier attachment.
                if (refused === 'PERMISSION_DENIED') {
                  priorRestore.acquisition = 'none';
                  result.controllerSetupDeliveryOnly = true;
                }
                return result;
              }
              if (error.code === -32601) {
                priorRestore.acquisition = 'none';
                unavailableMethods.add(method);
                continuity(method, 'method_unavailable', 'method_not_run');
                retireBridge();
                await openBridge();
                continue;
              }
              if (!isMissingSession(error, restore)) {
                // An error can identify an attachment without granting its
                // ownership. ACP v1 offers no release signal for that case.
                return restoreUnconfirmed(method, 'restoration_rejected');
              }
              continuity(method, 'session_missing', 'session_inactive');
              priorRestore.resolved = true;
              safeReplacement = restore;
              retireBridge();
              checkSetup();
              await openBridge();
              break;
            }
          }
        }

        if (session) {
          const failure = await confirmConfiguration(session);
          checkSetup();
          if (failure) {
            if (!failure.replace || !restoredBy || !restore) return failure.result;
            const detached = await abandon();
            if (detached) acquiredReleaseConfirmed = true;
            continuity(restoredBy, 'restored_configuration_unavailable',
              detached === 'missing' ? 'session_inactive' : detached ? 'close_confirmed' : 'close_unconfirmed', failure.cause);
            if (!detached) {
              checkSetup();
              return failure.result;
            }
            const setupRef=failure.result.outcome.diagnostics[0].ref;
            if(setupRef&&!refs.some(pointer=>pointer.ref===setupRef))
              refs.push({ref:setupRef,kind:'output',source:'host_observed',providerRef:undefined});
            priorRestore.resolved = true;
            safeReplacement = restore;
            restoredBy = undefined;
            checkSetup();
            await openBridge();
          }
        }
        if (!session) {
          checkSetup();
          if (restoreRequired && !safeReplacement) {
            return restoreUnconfirmed('restore', previousSession ? 'restore_method_unavailable' : 'restore_scope_unavailable');
          }
          const excludedSession = safeReplacement ?? replacement?.excludedSession ?? previousSession;
          const input = sessionInput();
          checkSetup();
          // Sending new consumes the sole fallback. If its effect is unknown,
          // never issue a second new in this Invocation.
          safeReplacement = undefined;
          // Release of a restored session belongs to the retired predecessor.
          // It cannot attest to release of the replacement being requested.
          acquiredSession = undefined;
          acquiredReleaseConfirmed = false;
          // An in-process connection has no separate transport callback.
          if (!outgoing) sessionRequestStarted = newMayHaveReachedPeer = true;
          const created = await agent.request(a.session.new, input, setup).catch(error => {
            // The SDK validates and correlates the response before producing a
            // RequestError. A simultaneous EOF does not change its identity.
            if (newMayHaveReachedPeer && error instanceof RequestError && error !== setupInterrupted && error !== connection?.signal.reason &&
                ([-32000, -32603, -32800].includes(error.code) || isMissingMethod(error,a.session.new))) newRejection = error.code;
            throw error;
          });
          const id = created?.sessionId;
          if (typeof id !== 'string' || !id.trim() || id === excludedSession) {
            return resultFor(invocation, 'PROTOCOL_ERROR');
          }
          sessionId = id;
          acquiredSession = id;
          // The native acquisition already happened. Keep its ID for the
          // scoped close even when it cannot become a durable binding.
          if (invocation.kind === 'controller') {
            const bindingBytes=Buffer.byteLength(JSON.stringify([cwd,id]));
            if(bindingBytes>4096){
              // A valid acquisition with an unrepresentable address is
              // distinct from a malformed reply, and must still be closed.
              // Persist only the size refusal, never the oversized ID.
              const refused=resultFor(invocation,'PROTOCOL_ERROR');
              refused.outcome.diagnostics[0].ref=publish({ref:'acp-setup-binding-limit',sourceId:invocation.attemptId,
                kind:'host_transport',completeness:'complete',value:{phase:'new_acquired',bindingBytes,limit:4096}});
              return refused;
            }
          }
          session = created;
          resumable = restorationMethods.some(method => !unavailableMethods.has(method));
          const failure = await confirmConfiguration(created);
          checkSetup();
          if (failure) return failure.result;
        }
        if (!sessionId) return resultFor(invocation, 'PROTOCOL_ERROR');
        const preparedReadback = checkConfigurationReadback(session);
        if (preparedReadback) return preparedReadback.result;
        const promptSessionId = sessionId;
        const nativeSession = restoredBy ? 'resumed' : 'new';
        const preparationStarted=performance.now();
        /** @type {Record<string,number>} */
        let componentSizes={};
        // Native blocks are the sole literal representation of delivered
        // ordered user text. Keep its original identity in orchestration JSON.
        const literal=new Map(deliveredTurns.filter(turn=>turn.literalText).map(turn=>[turn.requestId,turn]));
        const discovery = mcp?.toolsDiscovered() ? mcp.catalogToolName : undefined;
        const preparedContext = (invocation.kind === 'controller'
          ? invocation.prepareContext?.(discovery, nativeSession) : invocation.prepareContext?.(discovery)) ?? invocation.context;
        const initial=preparedContext.find(item=>item.provenance?.kind==='user'&&item.receivedSequence?.revision===0&&item.receivedSequence.index===0);
        const objective=initial&&literal.has(initial.ref)?'Original user objective is in native ordered turn '+initial.ref:invocation.objective;
        const context=preparedContext.map(item=>{
          const turn=literal.get(item.ref);
          // A partial/non-delivered native initial turn still has its full
          // literal objective in the orchestration prompt. Reference that
          // representation instead of copying the same user text again.
          const initialInObjective=invocation.kind==='controller'&&invocation.userContentMaxBytes!==undefined&&
            item===initial&&item.completeness==='complete'&&item.value===invocation.objective;
          if(!turn&&!initialInObjective)return item;
          const {value:_value,excerpt:_excerpt,...identity}=item;
          return {...identity,value:turn?{nativeOrderedTurn:turn.requestId}:{literalTextAt:'Invocation.objective'}};
        });
        // Standalone attachments (including Worker handoff) share the exact
        // native prompt-index contract. They are not literal user turns.
        if(deliveredTurns.length||deliveredAttachments.length)context.push({ref:'host:ordered-input',source:'host_observed',completeness:'complete',
          value:[...deliveredTurns,...(deliveredAttachments.length?[{kind:'attachments',startBlock:deliveredAttachments[0].block,
            count:deliveredAttachments.length,literalText:false,refs:deliveredAttachments}]:[])]});
        if(omittedContent.length)context.push({ref:'host:user-content-delivery',source:'host_observed',completeness:'complete',value:omittedContent});
        const prompt = renderInvocationPrompt({...invocation,objective,context,controllerDelivery, controllerDecisionToolName:mcp?.decisionToolName}, retrievalDetail(Boolean(mcp?.contextListToolName), mcp, invocation.kind),
          promptReporter?sizes=>{componentSizes=sizes;}:undefined);
        reportPrompt(promptReporter,invocation,'prepared',{transport:'acp',preparationMs:performance.now()-preparationStarted,attachmentBlocks:blocks.length,...componentSizes},prompt);
        // The SDK maxMessageBytes bounds reception, not outbound writes.
        // Decoded acceptance/projection limits are not a provider frame limit.
        // Send the assembled prompt through the actual native transport.
        /** @type {import('@agentclientprotocol/sdk').PromptRequest} */
        const promptRequest = {sessionId: promptSessionId, prompt: [{type: 'text', text: prompt}, ...blocks]};
        const beforeSend = dispatchRefusal();
        if (beforeSend) return refusedDispatch(beforeSend);
        // Preserve the synchronous observer boundary used by embedded clients.
        // The built-in reporter records the actual SDK call separately.
        reportPrompt(promptReporter,invocation,'send_attempted',{transport:'acp',nativeSessionId:promptSessionId,boundary:'pre_admission'});
        const refusal = dispatchRefusal();
        if (refusal) return refusedDispatch(refusal);
        connection.signal.throwIfAborted();
        const publishReady = invocation.kind === 'controller' ? invocation.controllerReady?.(nativeSession) : undefined;
        const finalRefusal = dispatchRefusal();
        if (finalRefusal) return refusedDispatch(finalRefusal);
        connection.signal.throwIfAborted();
        const finalReadback = checkConfigurationReadback(session);
        if (finalReadback) return finalReadback.result;
        const sendStarted=performance.now();
        active = true;
        sent = true;
        const replyPending = agent.request(a.session.prompt, promptRequest);
        reportPrompt(promptReporter,invocation,'send_started',{transport:'acp',nativeSessionId:promptSessionId});
        try { publishReady?.(); } catch { /* Presentation cannot interrupt the pending native turn. */ }
        const reply = await replyPending;
        const stopReason = reply?.stopReason;
        promptEnded = stopReason === 'end_turn' || stopReason === 'cancelled';
        reportPrompt(promptReporter,invocation,'reply',{transport:'acp',nativeSessionId:promptSessionId,
          elapsedMs:performance.now()-sendStarted,stopReason:stopReason??null,observedToolUpdates,observedTerminalUpdates,observedToolCount:toolIdentityIncomplete?'unknown':(evictPayload?toolIds.size:tools.size)});
        clearTimeout(cancelDeadline);
        active = false;
        permissionStop.abort();
        let result;
        if (signal.aborted || stopReason === 'cancelled') result = resultFor(invocation, 'CANCELLED', stopReason === 'cancelled' ? 'cancelled' : 'unknown', 'sent');
        else if (stopReason === 'end_turn' && (!currentResult.truncated || controllerDelivery === 'intent_mcp')) {
          result = resultFor(invocation, undefined, 'completed', 'sent');
          if (invocation.kind !== 'controller') result.output = currentResult.output;
          else if (controllerDelivery === 'intent_mcp') {
            // Tool receipt is proposal-only. A trusted native end_turn closes
            // registration and waits for all pre-boundary submissions only.
            const selected = await mcp?.finalizeDecision?.();
            if (!selected || selected.kind === 'unavailable') {
              result = resultFor(invocation, selected?.reason === 'budget' ? 'RESOURCE_LIMIT' : 'PROTOCOL_ERROR', 'failed', 'sent');
            } else {
              // Ordinary capture overflow is not a defect in a separately
              // received, invocation-scoped MCP declaration. An incomplete
              // final text must never be described as complete evidence.
              if (!currentResult.truncated) result.output = currentResult.output;
              if (selected.kind === 'intent') {
                const receiptRef = publish({ref:'acp-decision-submission',sourceId:selected.proposalRef,
                  kind:'model',completeness:'complete',value:selected.value});
                result.controllerDeclaration = {kind:'intent',value:selected.value,proposalRef:selected.proposalRef,
                  observationRef:receiptRef};
              } else if (selected.kind === 'invalid') {
                result.controllerDeclaration = {kind:'invalid',reason:selected.reason};
              } else {
                result.controllerDeclaration = {kind:selected.kind};
              }
            }
          } else {
            Object.assign(result, parseDecisionText(currentResult.output));
            if (controllerDelivery === 'intent_text' && !result.decisionTextError) {
              result.controllerDeclaration = {kind:'intent',value:result.output};
            }
          }
        } else {
          const code = currentResult.truncated && stopReason === 'end_turn' || stopReason === 'max_tokens' || stopReason === 'max_turn_requests' ? 'RESOURCE_LIMIT' :
            stopReason === 'refusal' ? 'PROVIDER_REFUSED' : 'PROTOCOL_ERROR';
          result = resultFor(invocation, code, 'failed', 'sent');
          if (currentResult.truncated) result.outcome.diagnostics[0].ref=currentResult.issue;
        }
        currentResult.finish(result.outcome.terminal === 'completed');
        if (result.outcome.terminal === 'completed' && !currentResult.truncated && currentResult.ref) {
          result.outputObservationRef = currentResult.ref;
          if (invocation.kind === 'controller' && controllerDelivery !== 'intent_mcp') {
            result.outputObservationParsed = true;
            if (controllerDelivery==='intent_text' && result.controllerDeclaration?.kind==='intent')
              result.controllerDeclaration.observationRef=currentResult.ref;
          }
        } else if (result.outcome.terminal === 'completed' && !currentResult.truncated &&
            controllerDelivery === 'intent_text' && result.controllerDeclaration?.kind === 'intent') {
          // parseDecisionText above produced this declaration directly from
          // the complete assembled output. Fragmented native observations
          // need not name that whole message; reuse the Host's existing
          // synthetic output instead of publishing a second full body.
          result.controllerDeclaration.derivedFromOutput = true;
        }
        if (restoredBy) publish({ref:'acp-controller-resumed',sourceId:invocation.attemptId,
          kind:'host_transport',completeness:'complete',value:{status:'resumed',method:restoredBy,
            bridgeDiscovery:mcp ? (mcp.toolsDiscovered() ? 'list_observed' : 'unconfirmed') : 'unavailable'}});
        reportCaptureCoverage();
        const lostHistory = omittedEvents + evictedUpdates + uncapturedPayloads + omittedDescriptors + omittedCompactionUpdates;
        const stopRef=publish({ ref: 'acp-stop', sourceId: promptSessionId, kind: 'provider_report', completeness: 'complete',
          value: { stopReason: stopReason ?? null, truncated:lostHistory>0, historyTruncated:lostHistory>0,
            resultTruncated:currentResult.truncated, historyBytes:outputBytes+retainedPayloadBytes, historyOmittedEvents:lostHistory, resultBytes:currentResult.bytes,
            toolIdentityBytes, toolIdentityIncomplete, cancelRequested: signal.aborted } });
        for(const diagnostic of result.outcome.diagnostics) diagnostic.ref ??= stopRef;
        // Only a fully assembled, correlated result crosses this boundary.
        // Native end_turn alone is insufficient while proposal finalization runs.
        if (result.outcome.terminal === 'completed' && !signal.aborted) {
          result.outcome.outputRefs = refs.slice();
          completedPrompt=true;
          complete({...result,outcome:{...result.outcome,diagnostics:result.outcome.diagnostics.map(item=>({...item}))}});
        }
        return result;
      } finally {
        active = false;
        permissionStop.abort();
        if (sessionId) {
          const closeResult = await closeNative(sessionId);
          closeConfirmed = closeResult === 'closed';
          if (closeResult) acquiredReleaseConfirmed = true;
          if (priorRestore.acquisition === 'confirmed' && sessionId === previousSession && closeResult) priorRestore.resolved = true;
        }
      }
    }

    let result;
    let errorRef;
    /** @type {string|undefined} */ let setupRefusalRef;
    /** @type {{kind:'finished',process:import('../cli/owned-process.js').ProcessResult}|{kind:'cleanup_failed',code:string}|undefined} */
    let cleanupOutcome;
    let receiveLimitReported = false;
    let retiredBeforeNew = false;
    /** @type {string | undefined} */
    let replaceAfterCleanup;
    /** @param {'replacement'|'replacement_same_process'|undefined} [scope] */
    function reportBeforeAcquisition(scope = replacement ? 'replacement' : undefined) {
      if (invocation.kind === 'controller') publish({ref:'acp-setup-phase',sourceId:invocation.attemptId,kind:'host_transport',
        completeness:'complete',value:{phase:'before_acquisition', ...(scope && {scope})}});
    }
    /** @param {InstanceType<typeof MessageTooLargeError>} error @param {'exchange'|'cleanup'} phase */
    function reportReceiveLimit(error, phase) {
      receiveLimitReported = true;
      return publish({ ref: 'acp-receive-limit', sourceId: invocation.attemptId,
        kind: 'host_transport', completeness: 'complete',
        value: { reason: 'incoming_message_limit', limitBytes: error.maxMessageBytes, phase } });
    }
    try {
      result = await exchange();
    } catch (error) {
      reportCaptureCoverage();
      // A correlated missing/abandoned restore can establish A's retirement
      // before a local failure prevents B's queued new from crossing the wire.
      // A final close of A after a setter failure is a different disposition.
      retiredBeforeNew = !replacement && priorRestore.resolved && restoredBy === undefined && !newMayHaveReachedPeer;
      // Record the phase independently of the primary diagnostic. RPC errors
      // can have the same code and message during initialize and after a
      // setter, and stderr can become the primary diagnostic in either case.
      if (invocation.kind === 'controller' && newRejection !== undefined) {
        const ref=publish({ref:'acp-setup-phase',sourceId:invocation.attemptId,kind:'host_transport',
          completeness:'complete',value:{phase:'new_rejected',rpcCode:newRejection,...(newRejection===-32601&&{method:'session/new',assertion:'method_not_run'})}});
        if (newRejection===-32000) setupRefusalRef=ref;
      } else if (!sessionRequestStarted) reportBeforeAcquisition();
      // The SDK rejects pending RPCs with the actual connection close reason.
      // A provider RequestError containing similar text is not this failure.
      const resourceFailure = error instanceof MessageTooLargeError;
      const refusal = sent ? undefined : dispatchRefusal();
      const interruptedRestore = restoreRequired && !sessionRequestStarted &&
        (refusal === 'CANCELLED' || refusal === 'DEADLINE_EXCEEDED');
      if (resourceFailure) errorRef = reportReceiveLimit(error, 'exchange');
      else if (!refusal && safeReplacement && connection?.signal.aborted) replaceAfterCleanup = safeReplacement;
      else if (restoreRequired && !sessionRequestStarted && !refusal) {
        // Record the correlated setup failure separately from provider output.
        // No native session request crossed this invocation's transport.
        errorRef = publish({ref:'acp-restore-setup',sourceId:invocation.attemptId,
          kind:'host_transport',completeness:'complete',
          value:{reason:'restore_setup_failed', rpcCode:error instanceof RequestError ? error.code : null}});
      }
      else if (error instanceof Error && error !== setupInterrupted) {
        const text = Buffer.from(error.message);
        errorRef = publish({ ref: 'acp-error', sourceId: invocation.attemptId,
          kind: error instanceof RequestError && !connection?.signal.aborted ? 'provider_report' : 'host_transport',
          completeness: text.length > maxErrorBytes ? 'truncated' : 'complete',
          value: { message: new TextDecoder('utf-8',{ignoreBOM:true}).decode(text.subarray(0,maxErrorBytes),{stream:text.length>maxErrorBytes}), code: error instanceof RequestError ? error.code : null,
            ...(!newMayHaveReachedPeer && !acquiredSession && priorRestore.acquisition !== 'confirmed' && (previousSession || replacement) && error instanceof RequestError &&
              newRejection === undefined && error.code === -32000 && {phase:'before_acquisition'}) } });
      }
      const code = refusal ?? (signal.aborted || (error instanceof RequestError && error.code === -32800) ? 'CANCELLED' :
        !sent && error instanceof RequestError && error.code === -32000 ? 'PERMISSION_DENIED' :
        resourceFailure ? 'RESOURCE_LIMIT' :
        error instanceof RequestError && !connection?.signal.aborted && sent ? 'PROTOCOL_ERROR' :
          sent ? 'PROVIDER_DISCONNECTED' : 'PROVIDER_START_FAILED');
      if (interruptedRestore) result = refusedDispatch(refusal);
      else {
        result = resultFor(invocation, code, sent ? 'unknown' : code === 'CANCELLED' ? 'cancelled' : 'failed', sent ? 'unknown' : 'not_sent');
        if (code === 'RESOURCE_LIMIT') result.outcome.diagnostics[0].ref = errorRef;
      }
    } finally {
      // A receive failure during native session.close must not revoke a
      // result already established by the trusted prompt response.
      if (!receiveLimitReported && connection?.signal.reason instanceof MessageTooLargeError) {
        reportReceiveLimit(connection.signal.reason, 'cleanup');
      }
      active = false;
      finishCompactions();
      permissionStop.abort();
      cancellation[Symbol.dispose]();
      clearTimeout(cancelDeadline);
      mcp?.close();
      closeConnection('after_exchange');
      // Keep process/stdio finality independent from a known native outcome.
      // Normally preserve the existing process observation before returning.
      // On an observed signalling failure, return the actual invocation
      // result without waiting for a still-live process. The existing
      // ProviderPort.close and Application grace still own detachment.
      const cleanup = owner.close({confirmAfterSignalFailure:true});
      registerCleanup(cleanup);
      void cleanup.catch(() => {}); // close() will expose the same rejection.
      cleanupOutcome = await Promise.race([
        owner.finished.then(process => ({kind: /** @type {const} */ ('finished'),process})),
        owner.cleanupFailure.then(code => ({kind: /** @type {const} */ ('cleanup_failed'),code})),
      ]);
    }
    const processResult = cleanupOutcome?.kind === 'finished' ? cleanupOutcome.process : undefined;
    const cleanupCode = cleanupOutcome?.kind === 'cleanup_failed' ? cleanupOutcome.code : processResult?.errors.cleanup;
    if (signal.reason === 'deadline' && result.dispatchCertainty !== 'not_sent' && result.outcome.terminal !== 'completed') {
      result.outcome.diagnostics = [{ code: 'DEADLINE_EXCEEDED', ref: undefined }];
    }
    currentResult.finish(false);
    const captured = stderr.result();
    const stderrRef = result.outcome.diagnostics.length && captured.bytes.length &&
      !(restoreRequired && result.dispatchCertainty === 'not_sent') &&
      !result.outcome.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED') ? publish({
      ref: 'acp-stderr', sourceId: invocation.attemptId, kind: 'provider_report',
      completeness: captured.truncated || !processResult || processResult.errors.stderr ? 'truncated' : 'complete',
      value: { text: captured.bytes.toString('utf8'), receivedBytes: captured.receivedBytes },
    }) : undefined;
    const cleanupRef = cleanupCode === undefined ? undefined : publish({
      ref:'acp-cleanup-signal', sourceId:invocation.attemptId, kind:'host_transport', completeness:'complete',
      value:{reason:'group_signal_failed',code:cleanupCode,processResultAvailable:processResult !== undefined},
    });
    const processRef = processResult && publish({ ref: replaceAfterCleanup ? 'acp-process-before-fallback' : 'acp-process',
      sourceId: invocation.attemptId, completeness: 'complete',
      ...(processResult.exitCode === null ? { kind: 'host_transport' } : { kind: 'agent_exit', exitCode: processResult.exitCode }),
      ...(signal.aborted && !replaceAfterCleanup && !sent && processResult.started && !cleanupCode &&
        !processResult.errors.cleanup && (processResult.exitCode !== null || processResult.signal !== null) &&
        (processResult.reason === 'exited' || processResult.reason === 'cancelled') ? {processFinality: /** @type {const} */ (true)} : {}),
      value: { reason: processResult.reason, exitCode: processResult.exitCode, signal: processResult.signal,
        errors: processResult.errors, cancelRequested: signal.aborted, ...(teardown === undefined ? {} : { teardown }) } });
    if (replaceAfterCleanup && processResult && !cleanupCode) {
      const refusal = dispatchRefusal();
      if (!refusal) {
        const fallback = await run(invocation, signal, observe, activity, registerCleanup, complete,
          (binding, replaced, absent) => saveBinding(binding,replaced && priorRestore.resolved ? previousBinding : undefined,absent),
          {excludedSession: replaceAfterCleanup, refs, unavailableMethods});
        if (priorRestore.resolved && fallback.dispatchCertainty === 'not_sent') fallback.controllerRestoreResolved = true;
        return fallback;
      }
      result = refusedDispatch(refusal);
    }
    // If a second process is launched, it owns the phase of its new request.
    // Append the same-process witness only on the final return, never before
    // recursively initiating a fallback whose acquisition is still unknown.
    if (retiredBeforeNew) reportBeforeAcquisition('replacement_same_process');
    const localTerminal=invocation.userStopped?.()&&dispatchRefusal()==='CANCELLED'?'stop':signal.aborted?(signal.reason==='deadline'?'deadline':'shutdown'):'ordinary';
    // The eligibility decision is independent of the existence of an exact
    // bounded closed target, which is checked below. A completed replacement
    // can still report retirement without granting reuse on interruption.
    const closedCandidate=Boolean(resumable&&closeConfirmed&&processResult&&!cleanupCode&&sessionId);
    const grantReuse=permitsNewReuse(closedCandidate,localTerminal,result.dispatchCertainty,result.outcome.terminal==='completed',promptEnded);
    let bindingSaved = false;
    if (resumable && closeConfirmed && processResult && !cleanupCode && sessionId && (grantReuse || completedPrompt && acquiredSession===sessionId &&
        (restoreRequired && previousSession===sessionId || priorRestore.resolved && previousSession!==sessionId || replacement && replacement.excludedSession!==sessionId))) {
      const binding = JSON.stringify([cwd, sessionId]);
      if (Buffer.byteLength(binding) <= 4096) {
        const replaced = (restoreRequired && previousSession===sessionId || priorRestore.resolved && previousSession !== sessionId) ? previousBinding :
          replacement?.excludedSession && replacement.excludedSession!==sessionId ? invocation.controllerBinding : undefined;
        saveBinding(binding, completedPrompt && acquiredSession===sessionId ? replaced : undefined);
        bindingSaved = true;
      }
    }
    // A conclusively absent completed successor retires the prior line but
    // must not be published as a reusable binding (or as an unsent prompt).
    if (!bindingSaved && completedPrompt && acquiredReleaseConfirmed && !closeConfirmed && processResult && !cleanupCode &&
        acquiredSession && acquiredSession===sessionId) {
      const prior=(restoreRequired && previousSession===sessionId || priorRestore.resolved && previousSession!==sessionId) ? previousBinding :
        replacement?.excludedSession && replacement.excludedSession!==sessionId ? invocation.controllerBinding : undefined;
      const binding=JSON.stringify([cwd,sessionId]);
      if(prior && Buffer.byteLength(binding)<=4096) saveBinding(binding,prior,true);
    }
    if (processResult && !cleanupCode) preserveUntouchedBinding();
    for (const diagnostic of result.outcome.diagnostics) diagnostic.ref ??= stderrRef || errorRef || (diagnostic.code==='PERMISSION_DENIED' ? setupRefusalRef : undefined) || processRef || cleanupRef;
    result.outcome.outputRefs = refs;
    // Exact close of the restored target resolves its own obligation too.
    if (!sent && previousSession && acquiredSession===previousSession && acquiredReleaseConfirmed) priorRestore.resolved=true;
    if (priorRestore.resolved && result.dispatchCertainty === 'not_sent') result.controllerRestoreResolved = true;
    if (priorRestore.acquisition !== 'none' && !priorRestore.resolved && result.dispatchCertainty === 'not_sent') result.controllerRestoreUnresolved = true;
    if (invocation.kind === 'controller' && result.dispatchCertainty === 'not_sent') {
      const acquisition=acquiredSession?(Buffer.byteLength(JSON.stringify([cwd,acquiredSession]))<=4096?'acquired':'unaddressable'):
        newMayHaveReachedPeer&&newRejection!==-32000&&newRejection!==-32601?'possible_unknown':'none';
      const currentObligation=acquiredObligation(acquisition,acquiredReleaseConfirmed?'closed':'unproved');
      if (currentObligation==='unknown' && !acquiredSession) {
        // A lost, malformed or ambiguous reply supplies neither an address
        // nor proof that the request left no resource behind.
        result.controllerRecoveryBinding = false;
      } else if (acquiredSession && acquiredReleaseConfirmed) {
        if (!bindingSaved) result.controllerSetupReleased = true;
      } else if (currentObligation!=='none' && acquiredSession && acquiredSession !== previousSession) {
        const binding = JSON.stringify([cwd, acquiredSession]);
        result.controllerRecoveryBinding = Buffer.byteLength(binding) <= 4096 ? binding : false;
      }
    }
    if(invocation.kind==='controller' && result.dispatchCertainty==='not_sent' && result.controllerRecoveryBinding!==undefined)
      publish({ref:'acp-recovery-disposition',sourceId:invocation.attemptId,kind:'host_transport',completeness:'complete',coordinationOnly:true,
        value:recoveryClaim(result.controllerRecoveryBinding,result.controllerRestoreResolved===true)});
    // Keep an explicit, attempt-scoped disposition independent of the primary
    // diagnostic. A setter and initialize can return the exact same RPC error.
    // Neither stderr nor the child exiting says which resource was released.
    if (invocation.kind === 'controller' && !sent && processResult && !cleanupCode &&
        result.dispatchCertainty === 'not_sent' && result.outcome.diagnostics.length===1 &&
        !result.controllerRestoreUnresolved && result.controllerRecoveryBinding === undefined) {
      if (result.controllerSetupReleased || result.controllerRestoreResolved && (newRejection===-32000 || newRejection===-32601)) {
        publish({ref:'acp-setup-disposition',sourceId:invocation.attemptId,kind:'host_transport',completeness:'complete',
          value:{priorRetired:result.controllerRestoreResolved === true,acquiredReleased:result.controllerSetupReleased === true,
            phase:result.controllerSetupReleased?'acquired_released':'new_refused',
            targetRelation:acquiredSession && acquiredSession===previousSession?'same':previousBinding||replacement?'distinct':'initial',
            code:result.outcome.diagnostics[0].code,diagnosticRef:result.outcome.diagnostics[0].ref,processRef}});
      } else if (!acquiredSession && (newRejection===-32601 ||
          result.outcome.diagnostics[0].code==='PERMISSION_DENIED' &&
          (newRejection===-32000 || !previousBinding && !replacement && !sessionRequestStarted))) {
        // A correlated new refusal says nothing about an unrelated prior
        // reusable attachment. It proves only that this input was not sent.
        result.controllerSetupDeliveryOnly = true;
      }
    }
    return !sessionRequestStarted ? initialRefusalReceipt(result) : result;
  }
}

/**
 * Structural content tags of one native update, or undefined when the source
 * is not reliably readable. Only an array of at most eight own data
 * properties, each holding an object with an own data-property string `type`,
 * is read: no getter is invoked, nothing is thrown for null, primitive,
 * non-object or array elements, and no partial list is fabricated. Anything
 * else stays absent, exactly like an oversized array. Bounded nonempty string
 * rules for the accepted metadata remain owned by the observation receiver.
 * @param {unknown} content @returns {string[] | undefined}
 */
export function extractedContentKinds(content) {
  if (!Array.isArray(content) || content.length > 8) return undefined;
  /** @type {string[]} */
  const kinds = [];
  for (let index = 0; index < content.length; index++) {
    const element = Object.getOwnPropertyDescriptor(content, String(index));
    if (!element || !('value' in element)) return undefined;
    const item = element.value;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const type = Object.getOwnPropertyDescriptor(item, 'type');
    if (!type || !('value' in type) || typeof type.value !== 'string') return undefined;
    kinds.push(type.value);
  }
  return [...new Set(kinds)];
}

/** @param {ToolCallUpdate} update */
function permissionMetadataSize(update) {
  try { return Buffer.byteLength(JSON.stringify(update)) + 32; }
  catch { return Infinity; } // Optional opaque fields need not be locally encodable.
}

/** @param {ToolCallUpdate | undefined} previous @param {ToolCallUpdate} update @returns {ToolCallUpdate} */
function mergeToolCall(previous, update) {
  return {
    toolCallId: update.toolCallId,
    title: update.title === undefined ? previous?.title : update.title,
    kind: update.kind === undefined ? previous?.kind : update.kind,
    locations: update.locations ?? previous?.locations,
    rawInput: update.rawInput ?? previous?.rawInput,
    content: update.content ?? previous?.content,
  };
}

/** Retain unchanged metadata without spending any additional payload budget.
 * ACP v1 rawInput null/omission leave the existing value unchanged; the
 * collection merge follows the existing nullable-update contract, while an
 * explicit empty collection replaces it. Title/kind preserve explicit clears.
 * @param {ToolCallUpdate | undefined} previous @param {ToolCallUpdate} update @returns {ToolCallUpdate}
 */
function omittedToolCall(previous, update) {
  return {
    toolCallId: update.toolCallId,
    title: update.title === undefined || update.title === previous?.title ? previous?.title : update.title === null ? null : undefined,
    kind: update.kind === undefined || update.kind === previous?.kind ? previous?.kind : update.kind === null ? null : undefined,
    locations: update.locations == null ? previous?.locations : update.locations.length === 0 ? [] : undefined,
    rawInput: update.rawInput == null || update.rawInput === previous?.rawInput ? previous?.rawInput : undefined,
    content: update.content == null ? previous?.content : update.content.length === 0 ? [] : undefined,
  };
}

/** @param {ToolCallUpdate | undefined} previous
 * @param {ToolCallUpdate & {sessionUpdate:string}} update */
function unrecordedPermissionMetadata(previous, update) {
  const retained = omittedToolCall(previous, update);
  // A new call can contribute its short identity independently. A sparse
  // request following an unrecorded patch must not pick up superseded details.
  return update.sessionUpdate === 'tool_call'
    ? {...retained, title:update.title, kind:update.kind} : retained;
}

/** @param {string | undefined} binding @param {string} cwd @returns {string | undefined} */
function readBinding(binding, cwd) {
  if (!binding || Buffer.byteLength(binding) > 4096) return;
  try {
    const value = JSON.parse(binding);
    if (Array.isArray(value) && value.length === 2 && value[0] === cwd &&
        typeof value[1] === 'string' && value[1].trim()) return value[1];
  } catch {
    // A binding from an incompatible adapter revision has no reusable scope.
  }
}
