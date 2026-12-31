import assert from 'node:assert/strict';
import test from 'node:test';
import {legacyAcpControllerEvidence as readLegacy} from '../../src/adapters/acp/legacy-continuity.js';
import {providerEvidenceRef} from '../../src/application/evidence-identity.js';

function receipt(code = 'PROVIDER_START_FAILED', terminal = 'failed') {
  return {
    kind: 'attempt.outcome', operationId: 'legacy-operation', eventId: 'legacy-receipt',
    receivedAt: 100, controllerStop: true, dispatchCertainty: 'not_sent',
    outcome: {
      schemaVersion: 1, attemptId: 'legacy-attempt', terminal, effect: 'none',
      diagnostics: [{code}], outputRefs: [], usage: {inputTokens: null, outputTokens: null, cost: null},
    },
    observations: [],
  };
}

function record(event, providerRef, value, source = 'host_observed', completeness = 'complete') {
  const attemptId = event.outcome.attemptId;
  const ref = providerEvidenceRef(event.operationId, attemptId, providerRef);
  const body = {
    source, ref, providerRef, completeness, value,
    provenance: {sourceId: attemptId, kind: source === 'host_observed' ? 'host_transport' : 'provider_report'},
  };
  event.observations.push(body);
  event.outcome.outputRefs.push({ref, source, kind: 'output'});
  return body;
}

test('C36R15 legacy closed-channel setup preserves uncertainty, including after prior retirement', () => {
  const event = receipt();
  const error = record(event, 'acp-error', {message: 'opaque transport text', code: null});
  event.outcome.diagnostics[0].ref = error.ref;
  assert.equal(readLegacy(event), 'ambiguous_setup');

  const withStderr = structuredClone(event);
  const log = record(withStderr, 'acp-stderr', {text: 'stderr', receivedBytes: 6}, 'provider_reported', 'truncated');
  withStderr.outcome.diagnostics[0].ref = log.ref;
  assert.equal(readLegacy(withStderr), 'ambiguous_setup');
  withStderr.observations.shift();
  assert.equal(readLegacy(withStderr), 'disputed_setup');

  const afterRetirement = {...event, controllerPriorRetired: true, controllerRestoreResolvedFrom: 'acquire-A'};
  assert.equal(readLegacy(afterRetirement), 'ambiguous_replacement');
  const conflictingPhase = structuredClone(afterRetirement);
  record(conflictingPhase, 'acp-setup-phase', {phase: 'before_acquisition'});
  assert.equal(readLegacy(conflictingPhase), 'ambiguous_replacement');
  record(event, 'acp-controller-continuity-resume', {method: 'resume', reason: 'session_missing', isolation: 'session_inactive'});
  assert.equal(readLegacy(event), 'ambiguous_replacement');
  event.observations.pop();
  assert.equal(readLegacy(event), 'disputed_setup');
});

test('C36R15 legacy reader requires correlated evidence and preserves authenticated early failure', () => {
  const event = receipt();
  const error = record(event, 'acp-error', {message: 'opaque transport text', code: null});
  event.outcome.diagnostics[0].ref = error.ref;
  const phase = record(event, 'acp-setup-phase', {phase: 'before_acquisition'});
  assert.equal(readLegacy(event), undefined);
  phase.provenance.sourceId = 'different-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
  error.provenance.sourceId = 'different-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
  event.outcome.diagnostics[0].ref = 'unrelated-diagnostic';
  assert.equal(readLegacy(event), 'disputed_setup');

  const denial = receipt('PERMISSION_DENIED');
  denial.controllerPriorRetired = true;
  denial.controllerRestoreResolvedFrom = 'acquire-A';
  const rpc = record(denial, 'acp-error', {message: 'bounded', code: -32000}, 'provider_reported', 'truncated');
  denial.outcome.diagnostics[0].ref = rpc.ref;
  record(denial, 'acp-setup-phase', {phase: 'new_rejected', rpcCode: -32000});
  assert.equal(readLegacy(denial), undefined);
  assert.equal(readLegacy({...denial, statusLookup: true}), undefined);
});

test('C36R15 legacy process diagnostics preserve an unknown acquisition only at the eligible boundaries', () => {
  const event = receipt('PROTOCOL_ERROR');
  const process = record(event, 'acp-process', {
    reason: 'cancelled', exitCode: null, signal: 'SIGKILL', errors: {}, cancelRequested: false, teardown: 'after_exchange',
  });
  event.outcome.diagnostics[0].ref = process.ref;
  assert.equal(readLegacy(event), 'ambiguous_setup');
  assert.equal(readLegacy({...event, late: true}), undefined);

  const cancelled = receipt('CANCELLED', 'cancelled');
  delete cancelled.controllerStop;
  cancelled.late = true;
  const closed = record(cancelled, 'acp-process', {
    ...process.value, cancelRequested: true, teardown: 'cancellation_deadline',
  });
  cancelled.outcome.diagnostics[0].ref = closed.ref;
  assert.equal(readLegacy(cancelled), 'ambiguous_replacement');
  const missingProcess = structuredClone(cancelled);
  missingProcess.observations = [];
  assert.equal(readLegacy(missingProcess), 'disputed_setup');

  const missingStderr = structuredClone(cancelled);
  const stderr = record(missingStderr, 'acp-stderr', {text:'drained', receivedBytes:7}, 'provider_reported');
  missingStderr.outcome.diagnostics[0].ref = stderr.ref;
  missingStderr.observations.pop();
  assert.equal(readLegacy(missingStderr), 'disputed_setup');
  assert.equal(readLegacy({...cancelled, statusLookup: true}), undefined);
  assert.equal(readLegacy({...cancelled, controllerRecoveryBinding: 'known-scoped-target'}), undefined);
  record(cancelled, 'acp-setup-phase', {phase: 'before_acquisition'});
  assert.equal(readLegacy(cancelled), undefined);
});

test('C36R15 oversized exchange on legacy new cannot become a fresh grant after reopen', () => {
  const event = receipt('RESOURCE_LIMIT');
  const limit = record(event, 'acp-receive-limit', {reason:'incoming_message_limit', limitBytes:65536, phase:'exchange'});
  event.outcome.diagnostics[0].ref = limit.ref;
  assert.equal(readLegacy(event), 'ambiguous_setup');
  assert.equal(readLegacy({...event, controllerPriorRetired:true}), 'ambiguous_replacement');
  assert.equal(readLegacy({...event, controllerSetupReleased:true}), undefined);
  const early = structuredClone(event);
  record(early, 'acp-setup-phase', {phase:'before_acquisition'});
  assert.equal(readLegacy(early), undefined);
  limit.value.phase = 'cleanup';
  assert.equal(readLegacy(event), 'disputed_setup');
  event.outcome.diagnostics[0].ref = 'unrelated-resource-limit';
  assert.equal(readLegacy(event), 'disputed_setup');
  assert.equal(readLegacy(receipt('RESOURCE_LIMIT')), undefined);
});

test('C36R15 old post-acquisition configuration refusal is not a release of the new session', () => {
  const event = receipt('CAPABILITY_UNAVAILABLE');
  const setting = record(event, 'acp-setting-failure-new',
    {profileId:'primary', feature:'model', cause:'native_selector_missing', phase:'new'});
  event.outcome.outputRefs = []; // Old configuration diagnostics used observe(), not publish().
  event.outcome.diagnostics[0].ref = setting.ref;
  assert.equal(readLegacy(event), 'ambiguous_replacement');
  assert.equal(readLegacy({...event, controllerPriorRetired:true}), 'ambiguous_replacement');
  assert.equal(readLegacy({...event, controllerSetupReleased:true}), undefined);
  setting.provenance.sourceId = 'another-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
});

test('C36R15 an authorization phase never overrides a contradictory correlated RPC failure', () => {
  const event = receipt();
  const error = record(event, 'acp-error', {message:'opaque', code:null});
  event.outcome.diagnostics[0].ref = error.ref;
  record(event, 'acp-setup-phase', {phase:'new_rejected', rpcCode:-32000});
  assert.equal(readLegacy(event), 'disputed_setup');
});

test('C36R15 inconsistent scoped witnesses cannot lift the fence even after retiring A', () => {
  for (const [code, alias, data] of [
    ['RESOURCE_LIMIT', 'acp-receive-limit', {reason:'incoming_message_limit', limitBytes:100, phase:'exchange'}],
    ['CAPABILITY_UNAVAILABLE', 'acp-setting-failure-new', {profileId:'p', feature:'model', cause:'bad', phase:'new'}],
  ]) {
    const base = receipt(code);
    record(base, 'acp-controller-continuity-resume', {method:'resume', reason:'session_missing', isolation:'session_inactive'});
    const witness = record(base, alias, data);
    base.outcome.diagnostics[0].ref = witness.ref;
    for (const alter of [
      event => {event.outcome.outputRefs.at(-1).source = 'provider_reported';},
      event => {event.outcome.outputRefs.at(-1).providerRef = 'wrong-alias';},
      event => {event.outcome.diagnostics[0].ref = 'foreign-ref';},
      event => {event.observations.at(-1).ref = 'changed-body';},
      event => {event.observations.pop();},
    ]) {
      const bad = structuredClone(base);
      alter(bad);
      assert.equal(readLegacy(bad), 'disputed_setup');
    }
  }
  const contradiction = receipt();
  const error = record(contradiction, 'acp-error', {message:'eof', code:null});
  contradiction.outcome.diagnostics[0].ref = error.ref;
  record(contradiction, 'acp-setup-phase', {phase:'before_acquisition'});
  assert.equal(readLegacy(contradiction), undefined);
  record(contradiction, 'acp-setting-failure-new', {profileId:'p', feature:'model', cause:'bad', phase:'new'});
  assert.equal(readLegacy(contradiction), 'disputed_setup');
});

test('C36R15 only a scoped second-process phase attests that replacement new never started', () => {
  const event = receipt();
  const error = record(event, 'acp-error', {message:'eof', code:null});
  event.outcome.diagnostics[0].ref = error.ref;
  record(event, 'acp-controller-continuity-resume', {method:'resume', reason:'session_missing', isolation:'session_inactive'});
  const process = record(event, 'acp-process-before-fallback',
    {reason:'cancelled', exitCode:null, signal:'SIGKILL', errors:{}, cancelRequested:false, teardown:'after_exchange'});
  const phase = record(event, 'acp-setup-phase', {phase:'before_acquisition', scope:'replacement'});
  event.controllerPriorRetired = true;
  event.controllerRestoreResolvedFrom = 'acquire-A';
  assert.equal(readLegacy(event), 'retired');
  delete phase.value.scope;
  assert.equal(readLegacy(event), 'ambiguous_replacement');
  phase.value.scope = 'replacement';
  process.provenance.sourceId = 'wrong-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
});

test('C36R15 validation can attest an older predecessor retirement without authorizing another new', () => {
  const event = receipt('CAPABILITY_UNAVAILABLE');
  record(event, 'acp-controller-continuity-resume', {method:'resume', reason:'session_missing', isolation:'session_inactive'});
  const setting = record(event, 'acp-setting-failure-new',
    {profileId:'p', feature:'model', cause:'native_selector_missing', phase:'new'});
  event.outcome.diagnostics[0].ref = setting.ref;
  assert.equal(readLegacy(event), 'ambiguous_replacement');
  assert.equal(readLegacy(event, undefined, undefined, 'recorded_retirement'), 'retired');
  setting.provenance.sourceId = 'wrong-attempt';
  assert.equal(readLegacy(event, undefined, undefined, 'recorded_retirement'), 'disputed_setup');
});

test('C36R15 same-process replacement before new handoff requires current retirement and no second process', () => {
  const event = receipt();
  const error = record(event, 'acp-error', {message:'local write queue failed', code:null});
  const retired = record(event, 'acp-controller-continuity-resume', {method:'resume', reason:'session_missing', isolation:'session_inactive'});
  const phase = record(event, 'acp-setup-phase', {phase:'before_acquisition', scope:'replacement_same_process'});
  event.outcome.diagnostics[0].ref = error.ref;
  event.controllerPriorRetired = true;
  event.controllerRestoreResolvedFrom = 'acquire-A';
  assert.equal(readLegacy(event), 'retired');
  assert.equal(readLegacy({...event, controllerPriorRetired:undefined}), 'disputed_setup');
  assert.equal(readLegacy({...event, controllerRestoreResolvedFrom:undefined}), 'disputed_setup');

  // Losing or conflicting with the predecessor witness cannot turn this
  // phase into a valid attestation just because the transport failed locally.
  retired.provenance.sourceId = 'wrong-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
  retired.provenance.sourceId = event.outcome.attemptId;
  phase.provenance.sourceId = 'wrong-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
  phase.provenance.sourceId = event.outcome.attemptId;
  error.provenance.sourceId = 'wrong-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
  error.provenance.sourceId = event.outcome.attemptId;
  record(event, 'acp-process-before-fallback',
    {reason:'cancelled', exitCode:null, signal:'SIGKILL', errors:{}, cancelRequested:false, teardown:'after_exchange'});
  assert.equal(readLegacy(event), 'disputed_setup');
  assert.equal(readLegacy(event, undefined, undefined, 'recorded_retirement'), 'disputed_setup');
  event.observations.pop();
  assert.equal(readLegacy(event), 'disputed_setup');
});
