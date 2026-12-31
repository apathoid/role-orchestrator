import { providerEvidenceRef } from '../../application/evidence-identity.js';
import { isClosedLocalProcess } from '../../core/observation.js';
import { isSetupStderr } from './setup-diagnostic.js';

/** @import {LegacyControllerEvidenceReader} from '../../core/operation.js' */
/** @import {Outcome} from '../../core/contracts.js' */
/** @import {Observation} from '../../core/observation.js' */

/** The old ACP process record comes from the local process owner's close event.
 * It says nothing about the provider's native session or the ability to replace it.
 * @param {Parameters<LegacyControllerEvidenceReader>[0]} event
 * @param {Outcome['outputRefs'][number]} pointer @param {Observation} body */
function confirmsLocalProcessFinality(event, pointer, body) {
  const providerRef = body.provenance?.processFinality ? pointer.providerRef : 'acp-process';
  return providerRef !== undefined && body.providerRef === providerRef && pointer.ref === body.ref &&
    pointer.source === body.source && body.provenance?.sourceId === event.outcome.attemptId &&
    (pointer.providerRef === undefined || pointer.providerRef === providerRef) &&
    pointer.kind === (body.provenance?.exit?.kind === 'agent_exit' ? 'agent_exit' : 'output') &&
    body.ref === providerEvidenceRef(event.operationId, event.outcome.attemptId, providerRef) && isClosedLocalProcess(body);
}

/** Interpret the structured evidence earlier ACP writers actually saved.
 * Core separately determines whether the receipt concerns a compatible
 * inherited attachment. The diagnostic message is never interpreted.
 * @type {LegacyControllerEvidenceReader}
 */
export function legacyAcpControllerEvidence(event, pointer, body) {
  if (pointer && body) {
    if (confirmsLocalProcessFinality(event, pointer, body)) return 'process_finality';
    return isSetupStderr(event, pointer, body) ? 'diagnostic_stderr' : undefined;
  }
  const [diagnostic] = event.outcome.diagnostics;
  const cancelled = event.outcome.terminal === 'cancelled' && diagnostic?.code === 'CANCELLED';
  const lateStop = event.late && cancelled;
  if ((!event.controllerStop && !lateStop) || event.late && !lateStop || event.statusLookup ||
      event.controllerUntransferredFrom || event.controllerRestoreUnresolvedFrom ||
      event.controllerRecoveryBinding !== undefined || event.controllerSetupReleased ||
      event.dispatchCertainty !== 'not_sent' || event.outcome.effect !== 'none' ||
      event.outcome.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED')) return;
  const bodies = event.observations ?? [];
  const pointers = new Map(event.outcome.outputRefs.map(pointer => [pointer.ref, pointer]));
  if (pointers.size !== event.outcome.outputRefs.length || new Set(bodies.map(body => body.ref)).size !== bodies.length) return;
  const attemptId = event.outcome.attemptId;
  /** @param {string} providerRef @param {Outcome['outputRefs'][number]|undefined} pointer */
  function names(providerRef, pointer) {
    return pointer && pointer.ref === providerEvidenceRef(event.operationId, attemptId, providerRef) &&
      (pointer.providerRef === undefined || pointer.providerRef === providerRef);
  }
  /** @param {typeof bodies[number]} body @param {'host_observed'|'provider_reported'} source */
  function correlated(body, source) {
    const pointer = pointers.get(body.ref);
    return body.source === source && body.provenance?.sourceId === attemptId &&
      !body.provenance.exit && !body.artifact && !body.summary && !body.native && !body.reportedContext && !body.captureState &&
      body.providerRef !== undefined && names(body.providerRef, pointer) &&
      pointer?.source === source && pointer.kind === 'output';
  }
  let retired = false;
  let conflictingContinuity = ['acp-controller-continuity-resume', 'acp-controller-continuity-load'].some(providerRef => {
    const pointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, providerRef));
    return names(providerRef, pointer) && pointer?.source === 'host_observed' && pointer.kind === 'output' &&
      !bodies.some(body => body.ref === pointer.ref);
  });
  const methods = new Set();
  for (const body of bodies.filter(item => item.providerRef?.startsWith('acp-controller-continuity-'))) {
    const value = body.value;
    if (!correlated(body, 'host_observed') || body.provenance?.kind !== 'host_transport' || body.completeness !== 'complete' ||
        !value || typeof value !== 'object' || Array.isArray(value) ||
        !('method' in value) || !('reason' in value) || !('isolation' in value) ||
        (value.method !== 'resume' && value.method !== 'load') ||
        body.providerRef !== 'acp-controller-continuity-' + value.method || methods.has(value.method) || retired) {
      conflictingContinuity = true;
      break;
    }
    methods.add(value.method);
    const fields = Object.keys(value).length;
    const absence = fields === 3 && value.reason === 'session_missing' && value.isolation === 'session_inactive';
    const abandoned = fields === 4 && value.reason === 'restored_configuration_unavailable' &&
      (value.isolation === 'close_confirmed' || value.isolation === 'session_inactive') &&
      'cause' in value && typeof value.cause === 'string' &&
      ['native_selector_missing', 'native_option_unavailable', 'native_mode_unavailable',
        'legacy_mode_readback_unavailable'].includes(value.cause);
    if (absence || abandoned) retired = true;
    else if (fields !== 3 || value.reason !== 'method_unavailable' || value.isolation !== 'method_not_run') {
      conflictingContinuity = true;
      break;
    }
  }
  const priorRetired = retired || event.controllerPriorRetired || event.controllerRestoreResolvedFrom !== undefined;
  const phases = bodies.filter(body => body.providerRef === 'acp-setup-phase');
  const [phase] = phases;
  const phaseValue = phases.length === 1 && correlated(phase, 'host_observed') &&
    phase.provenance?.kind === 'host_transport' && phase.completeness === 'complete' &&
    phase.value && typeof phase.value === 'object' ? phase.value : undefined;
  if (!conflictingContinuity && phaseValue && 'phase' in phaseValue &&
      (Object.keys(phaseValue).length === 1 && phaseValue.phase === 'before_acquisition' &&
       methods.size === 0 && !priorRetired ||
       Object.keys(phaseValue).length === 2 && phaseValue.phase === 'new_rejected' &&
       'rpcCode' in phaseValue && phaseValue.rpcCode === -32000)) return retired ? 'retired' : undefined;

  // Older catches could record the same observation during initialize and
  // after acquisition. Transport errors change provenance when the channel
  // closes. The diagnostic message and process exit cannot identify the phase.
  const denied = event.outcome.terminal === 'failed' && diagnostic?.code === 'PERMISSION_DENIED';
  const startFailed = event.outcome.terminal === 'failed' && diagnostic?.code === 'PROVIDER_START_FAILED';
  const protocolFailed = event.outcome.terminal === 'failed' && diagnostic?.code === 'PROTOCOL_ERROR';
  const reports = bodies.filter(body => body.source === 'provider_reported');
  const errors = bodies.filter(body => body.providerRef === 'acp-error');
  const stderr = reports.filter(body => body.providerRef === 'acp-stderr');
  const [error] = errors;
  const [log] = stderr;
  const value = error?.value;
  const errorPointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, 'acp-error'));
  const logPointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, 'acp-stderr'));
  const diagnosticIsStderr = names('acp-stderr', logPointer) && logPointer?.source === 'provider_reported' &&
    logPointer.kind === 'output' && logPointer.ref === diagnostic?.ref;
  const validStderr = logPointer && stderr.length === 1 && isSetupStderr(event, logPointer, log);

  // An unusable new result and a protocol mismatch at initialize could both
  // have only local process evidence. An addressed Stop's late receipt can
  // have that same gap. Core must correlate the late report to the Stop.
  if ((protocolFailed || lateStop) && event.outcome.diagnostics.length === 1 && !errorPointer &&
      reports.every(item => item === log)) {
    const processPointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, 'acp-process'));
    if (names('acp-process', processPointer) && processPointer?.source === 'host_observed' &&
        (processPointer.kind === 'output' || processPointer.kind === 'agent_exit') &&
        (processPointer.ref === diagnostic?.ref || diagnosticIsStderr && validStderr)) {
      const process = bodies.find(item => item.ref === processPointer.ref);
      if (lateStop && (!process || !confirmsLocalProcessFinality(event, processPointer, process) ||
          !process.value || typeof process.value !== 'object' ||
          !('teardown' in process.value) || process.value.teardown !== 'cancellation_deadline')) return;
      if (conflictingContinuity || !process || process.providerRef !== 'acp-process' ||
          process.source !== 'host_observed' || process.provenance?.kind !== 'host_transport' ||
          process.provenance.sourceId !== attemptId ||
          processPointer.kind !== (process.provenance.exit?.kind === 'agent_exit' ? 'agent_exit' : 'output') ||
          process.completeness !== 'complete' || process.artifact || process.summary || process.native || process.reportedContext ||
          process.captureState) return 'disputed_setup';
      return lateStop || priorRetired ? 'ambiguous_replacement' : 'ambiguous_setup';
    }
  }
  if (lateStop) return;
  if ((cancelled || denied || startFailed) && event.outcome.diagnostics.length === 1 &&
      names('acp-error', errorPointer) && errorPointer?.kind === 'output' &&
      ['host_observed', 'provider_reported'].includes(errorPointer.source) &&
      (diagnostic?.ref === errorPointer.ref || diagnosticIsStderr)) {
    const source = errorPointer.source === 'host_observed' ? 'host_observed' : 'provider_reported';
    if (conflictingContinuity || errors.length !== 1 || !correlated(error, source) ||
        error.provenance?.kind !== (source === 'host_observed' ? 'host_transport' : 'provider_report') ||
        error.completeness === 'unavailable' ||
        !(value && typeof value === 'object' && !Array.isArray(value) &&
          'message' in value && typeof value.message === 'string' && 'code' in value) ||
        stderr.length > 0 && !validStderr || reports.some(body => body !== error && body !== log) ||
        diagnosticIsStderr && !validStderr) return 'disputed_setup';

    const code = value.code;
    const matchesCode = denied ? code === -32000 : cancelled ? code === -32800 :
      code === -32603 || source === 'host_observed' && code === null;
    if (!matchesCode) return 'disputed_setup';
    // R13 put the authorization phase in the error body.
    const beforeAcquisition = Object.keys(value).length === 3 && 'phase' in value && value.phase === 'before_acquisition';
    if (denied && source === 'provider_reported' && beforeAcquisition) return retired ? 'retired' : undefined;
    if (Object.keys(value).length !== 2) return 'disputed_setup';
    return priorRetired ? 'ambiguous_replacement' : 'ambiguous_setup';
  }
  return retired && !conflictingContinuity ? 'retired' : undefined;
}

// Keep the historical entry point used by standalone snapshot diagnostics.
export {legacyAcpControllerEvidence as legacyAcpControllerRetirement};
