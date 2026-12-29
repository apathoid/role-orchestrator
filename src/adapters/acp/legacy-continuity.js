import { providerEvidenceRef } from '../../application/evidence-identity.js';

/** @import {LegacyControllerEvidenceReader} from '../../core/operation.js' */

/** Interpret the structured evidence earlier ACP writers actually saved.
 * Core separately determines whether the receipt concerns a compatible
 * inherited attachment. The diagnostic message is never interpreted.
 * @type {LegacyControllerEvidenceReader}
 */
export function legacyAcpControllerEvidence(event) {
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
      !body.provenance.exit && body.completeness === 'complete' && !body.artifact && !body.summary && !body.native &&
      body.providerRef !== undefined && body.ref === providerEvidenceRef(event.operationId, attemptId, body.providerRef) &&
      pointer?.source === source && pointer.kind === 'output';
  }
  let retired = false;
  const methods = new Set();
  for (const body of bodies.filter(item => item.providerRef?.startsWith('acp-controller-continuity-'))) {
    const value = body.value;
    if (!correlated(body, 'host_observed') || body.provenance?.kind !== 'host_transport' ||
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
  // The old catch recorded only the RPC denial and omitted both the setup
  // phase and the close result. A structured restore authorization refusal
  // or restore-setup report uses a different observation.
  const [diagnostic] = event.outcome.diagnostics;
  if (event.outcome.terminal === 'failed' && event.outcome.diagnostics.length === 1 &&
      diagnostic?.code === 'PERMISSION_DENIED') {
    const errors = bodies.filter(body => body.providerRef === 'acp-error');
    const error = errors[0];
    const value = error?.value;
    if (errors.length === 1 && error.ref === diagnostic.ref && correlated(error, 'provider_reported') &&
        error.provenance?.kind === 'provider_report' && value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).length === 2 && 'message' in value && typeof value.message === 'string' &&
        'code' in value && value.code === -32000) {
      return retired || event.controllerRestoreResolvedFrom !== undefined
        ? 'ambiguous_replacement' : 'ambiguous_setup';
    }
  }
  return retired ? 'retired' : undefined;
}

// Keep the historical entry point used by standalone snapshot diagnostics.
export {legacyAcpControllerEvidence as legacyAcpControllerRetirement};
