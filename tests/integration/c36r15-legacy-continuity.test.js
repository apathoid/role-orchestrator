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
  assert.equal(readLegacy(event), 'ambiguous_setup');
  error.provenance.sourceId = 'different-attempt';
  assert.equal(readLegacy(event), 'disputed_setup');
  event.outcome.diagnostics[0].ref = 'unrelated-diagnostic';
  assert.equal(readLegacy(event), undefined);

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
  assert.equal(readLegacy({...cancelled, statusLookup: true}), undefined);
  assert.equal(readLegacy({...cancelled, controllerRecoveryBinding: 'known-scoped-target'}), undefined);
  record(cancelled, 'acp-setup-phase', {phase: 'before_acquisition'});
  assert.equal(readLegacy(cancelled), undefined);
});
