import { providerEvidenceRef } from '../../application/evidence-identity.js';

/** @import {Event} from '../../core/operation.js' */

/** R10 could record a correlated absence or confirmed abandonment before
 * attempting replacement without a durable receipt field. Read the adapter's structured observation only at
 * the legacy format boundary. Core still checks which binding was inherited.
 * @param {Extract<Event,{kind:'attempt.outcome'}>} event
 */
export function legacyAcpControllerRetirement(event) {
  if (!event.controllerStop || event.late || event.statusLookup ||
      event.controllerUntransferredFrom || event.controllerRestoreResolvedFrom ||
      event.controllerRestoreUnresolvedFrom || event.dispatchCertainty !== 'not_sent') return false;
  const bodies = (event.observations ?? []).filter(body =>
    body.providerRef?.startsWith('acp-controller-continuity-'));
  const pointers = new Map(event.outcome.outputRefs.map(pointer => [pointer.ref, pointer]));
  if (pointers.size !== event.outcome.outputRefs.length) return false;
  const attemptId = event.outcome.attemptId;
  let retired = false;
  const methods = new Set();
  for (const body of bodies) {
    const value = body.value;
    const pointer = pointers.get(body.ref);
    if (body.source !== 'host_observed' || body.provenance?.kind !== 'host_transport' ||
        body.provenance.sourceId !== attemptId || body.provenance.exit || body.completeness !== 'complete' ||
        body.artifact || body.summary || body.native || !body.providerRef ||
        body.ref !== providerEvidenceRef(event.operationId, attemptId, body.providerRef) ||
        pointer?.source !== 'host_observed' || pointer.kind !== 'output' ||
        !value || typeof value !== 'object' || Array.isArray(value) ||
        !('method' in value) || !('reason' in value) || !('isolation' in value) ||
        (value.method !== 'resume' && value.method !== 'load') ||
        body.providerRef !== 'acp-controller-continuity-' + value.method || methods.has(value.method) || retired) return false;
    methods.add(value.method);
    const fields = Object.keys(value).length;
    const absence = fields === 3 && value.reason === 'session_missing' && value.isolation === 'session_inactive';
    const abandoned = fields === 4 && value.reason === 'restored_configuration_unavailable' &&
      (value.isolation === 'close_confirmed' || value.isolation === 'session_inactive') &&
      'cause' in value && typeof value.cause === 'string' &&
      ['native_selector_missing', 'native_option_unavailable', 'native_mode_unavailable',
        'legacy_mode_readback_unavailable'].includes(value.cause);
    if (absence || abandoned) retired = true;
    else if (fields !== 3 || value.reason !== 'method_unavailable' || value.isolation !== 'method_not_run') return false;
  }
  return retired;
}
