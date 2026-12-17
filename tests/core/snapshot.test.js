import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEvent, createOperation, resourceSnapshot, sameRecord } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot, SnapshotFormatError } from '../../src/core/snapshot.js';
import { decision, outcome, request } from '../fixtures/core.js';

const initial = () => createOperation('op-1', request(), 'authority-ref', {
  maxInvocations: 4, maxConcurrentInvocations: 2,
});

function withHistory(observationValue = { exitCode: 0, details: ['possibly written', null] }) {
  const action = {
    actionId: 'worker', kind: 'delegate', objective: 'Execute', profileId: 'worker',
    contextRefs: ['request-1'], dependsOn: [], expectedResult: 'Report',
  };
  const unknown = outcome('worker-attempt', {
    terminal: 'unknown', effect: 'unknown', diagnostics: [{ code: 'DEADLINE_EXCEEDED' }],
    outputRefs: [{ ref: 'artifact-1', kind: 'output', source: 'provider_reported' }],
    usage: { inputTokens: 0, outputTokens: null, cost: null },
  });
  const events = [
    { kind: 'controller.responded', decision: decision({ additions: [action], finalAssessment: undefined }),
      admissions: [{ kind: 'accepted', action }] },
    { kind: 'attempt.reserved', actionId: 'worker', attemptId: 'worker-attempt' },
    { kind: 'attempt.dispatched', attemptId: 'worker-attempt' },
    { kind: 'attempt.outcome', outcome: unknown, dispatchCertainty: 'unknown',
      observations: [{ ref: 'obs-1', source: 'provider_reported', completeness: 'truncated', value: observationValue }] },
    { kind: 'attempt.reserved', actionId: 'other', attemptId: 'other-attempt' },
    { kind: 'operation.waiting', waiting: { kind: 'question', questionId: 'question-1', question: 'Continue?' } },
    { kind: 'operation.continued', input: { requestId: 'reply-1', questionId: 'question-1', text: 'Continue.' } },
  ];
  return events.reduce((state, event, index) => {
    const result = applyEvent(state, { ...event, eventId: 'event-' + index, receivedAt: index, operationId: 'op-1' });
    assert.equal(result.kind, 'applied');
    return result.state;
  }, initial());
}

test('snapshot v1 preserves pending reservations, model decisions and exact unknown outcomes', () => {
  const state = withHistory();
  const encoded = encodeSnapshot(state);
  assert.equal(JSON.parse(encoded).schemaVersion, 1);
  const restored = decodeSnapshot(encoded);
  assert.equal(restored.kind, 'accepted');
  assert.ok(sameRecord(restored.value, state));
  assert.equal(encodeSnapshot(restored.value), encoded);
  assert.equal(restored.value.attempts[0].dispatchCertainty, 'unknown');
  assert.equal(restored.value.attempts[0].outcome.terminal, 'unknown');
  assert.equal(restored.value.attempts[0].outcome.effect, 'unknown');
  assert.equal(restored.value.attempts[1].status, 'reserved');
  assert.equal(resourceSnapshot(restored.value).remaining, 2);
  assert.deepEqual(resourceSnapshot(restored.value).usage, {
    inputTokens: { known: 0, unknown: 0 },
    outputTokens: { known: 0, unknown: 1 },
    cost: { known: 0, unknown: 1 },
  });
});

test('omitted optional fields remain absent and a future major is identified before validating v1 fields', () => {
  const wire = JSON.parse(encodeSnapshot(initial()));
  assert.equal(Object.hasOwn(wire, 'waiting'), false);
  assert.equal(Object.hasOwn(wire.request, 'workspaceContext'), false);
  const restored = decodeSnapshot(JSON.stringify(wire));
  assert.equal(restored.kind, 'accepted');
  assert.equal(restored.value.assessment, undefined);
  assert.deepEqual(decodeSnapshot('{"schemaVersion":2,"future":"state"}'), { kind: 'unsupported_version', version: 2 });
  assert.equal(decodeSnapshot('{"schemaVersion":"1"}').reason.path, '$.schemaVersion');
  assert.equal(decodeSnapshot('{"schemaVersion":').kind, 'corrupt');
});

test('snapshot rejects malformed ledger records and cannot coerce unknown usage into zero', () => {
  const wire = JSON.parse(encodeSnapshot(withHistory()));
  delete wire.attempts[0].outcome.usage.cost;
  const absentUsage = decodeSnapshot(JSON.stringify(wire));
  assert.equal(absentUsage.kind, 'corrupt');
  assert.equal(absentUsage.reason.path, '$.attempts[0].outcome.usage.cost');
  wire.attempts[0].outcome.usage.cost = null;
  wire.attempts[0].outcome.attemptId = 'foreign';
  assert.equal(decodeSnapshot(JSON.stringify(wire)).reason.path, '$.attempts[0].outcome.attemptId');
});

test('snapshot rejects runtime handles instead of invoking their serializers', () => {
  const state = withHistory({ signal: new AbortController().signal });
  assert.throws(() => encodeSnapshot(state), error =>
    error instanceof SnapshotFormatError && error.reason.path === '$.events[3].observations[0].value.signal');
  const circular = {};
  circular.self = circular;
  assert.throws(() => encodeSnapshot(withHistory(circular)), SnapshotFormatError);
  assert.throws(() => encodeSnapshot({ ...initial(), permissions: { token: 'secret' } }), SnapshotFormatError);
});

test('snapshot rejects lifecycle regressions and fabricated no-effect outcomes', () => {
  const wire = () => JSON.parse(encodeSnapshot(withHistory()));
  const edits = [
    state => { state.attempts[0].status = 'reserved'; delete state.attempts[0].outcome; delete state.attempts[0].endedAt; },
    state => { delete state.attempts[0].dispatchedAt; },
    state => { state.attempts[0].route = { configurationRef: 'c', profileId: 'p', providerId: 'x', model: 'm' }; },
    state => { state.attempts[0].dispatchCertainty = 'sent'; },
    state => { state.attempts[0].outcome.effect = 'none'; state.attempts[0].outcome.terminal = 'failed'; },
    state => { [state.events[1], state.events[2]] = [state.events[2], state.events[1]]; },
  ];
  for (const edit of edits) {
    const damaged = wire();
    edit(damaged);
    assert.equal(decodeSnapshot(JSON.stringify(damaged)).kind, 'corrupt');
  }
});


test('C35-R5.1 snapshot lifecycle validation agrees with Decision/operation withdrawal and recorded status', () => {
  const route = { configurationRef: 'test-config', profileId: 'worker', providerId: 'fixture', model: 'fake' };
  const action = {
    actionId: 'worker', kind: 'delegate', profileId: 'worker', objective: 'Execute',
    contextRefs: [], dependsOn: [], expectedResult: 'Report',
  };
  const admitted = {
    kind: 'controller.responded', decision: decision({ finalAssessment: undefined, additions: [action] }),
    admissions: [{ kind: 'accepted', action }],
  };
  const cancelAction = {
    kind: 'controller.responded',
    decision: decision({ decisionId: 'decision-2', finalAssessment: undefined, cancellations: ['worker'] }),
  };
  const reserved = { kind: 'attempt.reserved', actionId: 'worker', attemptId: 'worker-attempt' };
  const dispatched = { kind: 'attempt.dispatched', attemptId: 'worker-attempt', route };
  const stopped = { kind: 'operation.cancelled', source: 'client' };
  const continued = requestId => ({
    kind: 'operation.continued', input: { requestId, text: 'Next task' },
    trusted: { authorityRef: 'authority-ref', configurationRef: 'test-config', limits: stateLimits },
  });
  const stateLimits = { maxInvocations: 4, maxConcurrentInvocations: 2 };
  const build = steps => {
    let state = initial();
    let n = 0;
    for (const step of steps) {
      const result = applyEvent(state, { ...step, operationId: 'op-1', eventId: 'ev-' + (++n), receivedAt: n });
      assert.equal(result.kind, 'applied', JSON.stringify(result.reason));
      state = result.state;
    }
    return state;
  };
  const damaged = (state, mutate) => {
    const wire = JSON.parse(encodeSnapshot(state));
    mutate(wire);
    return decodeSnapshot(JSON.stringify(wire));
  };
  const wireReservation = (wire, at) => {
    wire.events.push({ kind: 'attempt.reserved', actionId: 'worker', attemptId: 'worker-attempt',
      operationId: 'op-1', eventId: 'bad-reservation', receivedAt: 99 });
    wire.revision++;
    if (at === 'after-continuation') {
      wire.attempts.push({ attemptId: 'worker-attempt', actionId: 'worker', generation: wire.generation,
        reservedAt: 99, dispatchCertainty: 'not_sent', status: 'reserved' });
    } else {
      wire.attempts.push({ attemptId: 'worker-attempt', actionId: 'worker', generation: 0,
        reservedAt: 99, dispatchCertainty: 'not_sent', status: 'reserved' });
    }
  };
  const wireDispatch = wire => {
    wire.events.push({ kind: 'attempt.dispatched', attemptId: 'worker-attempt', route,
      operationId: 'op-1', eventId: 'bad-dispatch', receivedAt: 99 });
    wire.revision++;
    wire.attempts[0] = { ...wire.attempts[0], status: 'dispatched', dispatchCertainty: 'unknown',
      dispatchedAt: 99, route };
  };

  // S01/S02: a Decision withdrawal closes new reservation of that Action.
  assert.deepEqual(damaged(build([admitted, cancelAction]), wire => wireReservation(wire)),
    { kind: 'corrupt', reason: { code: 'INVALID_PROPOSAL', path: '$.events[2].actionId',
      expected: 'execution authority after the last Operation cancellation' } });
  // Historical B dispatched an Attempt that was reserved before the Decision
  // withdrawal and before its technical action.cancelled record. That already
  // started work remains restorable as an explicit legacy-B compatibility
  // exception; the current reducer rejects this dispatch.
  assert.equal(damaged(build([admitted, reserved, cancelAction]), wireDispatch).kind, 'accepted');
  // A technical action.cancelled record cancels the Attempt, so dispatch is closed.
  assert.equal(damaged(build([admitted, reserved, { kind: 'action.cancelled', actionId: 'worker', source: 'superseded' }]),
    wireDispatch).reason.path, '$.events[3].attemptId');
  // S03/S04: operation-level cancellation closes the same admissions.
  assert.equal(damaged(build([admitted, stopped]), wire => wireReservation(wire)).reason.path, '$.events[2].actionId');
  assert.equal(damaged(build([admitted, reserved, stopped]), wireDispatch).reason.path, '$.events[3].attemptId');
  // A previously withdrawn Action remains closed in a continuation generation.
  assert.equal(damaged(build([admitted, stopped, continued('next-1')]), wire => wireReservation(wire, 'after-continuation')).reason.path,
    '$.events[3].actionId');
  // An attempt requested for cancellation cannot still dispatch.
  assert.equal(damaged(build([admitted, reserved, { kind: 'attempt.cancel_requested', attemptId: 'worker-attempt', source: 'client' }]),
    wireDispatch).reason.path, '$.events[3].attemptId');

  // S05/S06: an already dispatched Attempt and its late unknown settlement remain valid after cancellation.
  const stoppedAfterDispatch = build([admitted, reserved, dispatched, stopped]);
  const restoredStopped = decodeSnapshot(encodeSnapshot(stoppedAfterDispatch));
  assert.equal(restoredStopped.kind, 'accepted');
  assert.equal(restoredStopped.value.status, 'cancelled');
  assert.equal(restoredStopped.value.attempts[0].status, 'dispatched');
  const late = build([admitted, reserved, dispatched, stopped, {
    kind: 'attempt.outcome', dispatchCertainty: 'unknown', late: true,
    outcome: outcome('worker-attempt', { terminal: 'unknown', effect: 'unknown' }),
  }]);
  const restoredLate = decodeSnapshot(encodeSnapshot(late));
  assert.equal(restoredLate.kind, 'accepted');
  assert.equal(restoredLate.value.attempts[0].status, 'terminal');
  assert.equal(restoredLate.value.attempts[0].outcome.effect, 'unknown');

  // S07/S08: repeated cancellation/continuation generations restore consistently.
  const once = decodeSnapshot(encodeSnapshot(build([admitted, stopped, continued('next-1')])));
  assert.equal(once.kind, 'accepted');
  assert.equal(once.value.status, 'active');
  assert.equal(once.value.generation, 1);
  assert.equal(once.value.cancellation, undefined);
  const twice = decodeSnapshot(encodeSnapshot(build([admitted, stopped, continued('next-1'), stopped, continued('next-2')])));
  assert.equal(twice.kind, 'accepted');
  assert.equal(twice.value.status, 'active');
  assert.equal(twice.value.generation, 2);

  // S09/S10: top-level lifecycle fields must agree with the durable event history.
  const activeAfterStop = damaged(build([admitted, stopped]), wire => { wire.status = 'active'; delete wire.cancellation; });
  assert.deepEqual(activeAfterStop, { kind: 'corrupt', reason: { code: 'INVALID_PROPOSAL', path: '$.status',
    expected: 'the lifecycle state recorded by the events' } });
  assert.equal(damaged(build([admitted, stopped, continued('next-1')]), wire => {
    wire.status = 'cancelled'; wire.cancellation = 'client';
  }).reason.path, '$.status');
  assert.equal(damaged(build([admitted, stopped]), wire => { wire.cancellation = 'user'; }).reason.path, '$.cancellation');
  const waiting = build([{ kind: 'operation.waiting', waiting: { kind: 'question', questionId: 'question-1', question: 'Continue?' } }]);
  assert.equal(damaged(waiting, wire => { wire.waiting.question = 'Changed?'; }).reason.path, '$.waiting');
  // A late settlement may refresh only dispatch certainty/effect of a technical wait.
  const technical = build([{ kind: 'operation.waiting', waiting: { kind: 'technical',
    reason: { code: 'PROTOCOL_ERROR', operationId: 'op-1', attemptId: 'controller-1', actionId: 'controller-1' } } }]);
  const patched = JSON.parse(encodeSnapshot(technical));
  Object.assign(patched.waiting.reason, { dispatchCertainty: 'unknown', effect: 'unknown' });
  assert.equal(decodeSnapshot(JSON.stringify(patched)).kind, 'accepted');
  assert.equal(damaged(technical, wire => { wire.waiting.reason.attemptId = 'other-controller'; }).reason.path, '$.waiting');
  // S11/S13: existing legacy waiting/continuation and unknown-effect history remains valid.
  assert.equal(decodeSnapshot(encodeSnapshot(withHistory())).kind, 'accepted');
});

test('snapshot preserves legacy observation labels and rejects contradictory typed exits', () => {
  const wire = JSON.parse(encodeSnapshot(withHistory()));
  const item = wire.events[3].observations[0];
  const legacy = decodeSnapshot(JSON.stringify(wire));
  assert.equal(legacy.kind, 'accepted');
  assert.equal(legacy.value.events[3].observations[0].provenance, undefined);

  item.provenance = {
    kind: 'host_transport', sourceId: 'process-1', receivedAt: 1, exit: { kind: 'agent_exit', code: 0 },
  };
  assert.equal(decodeSnapshot(JSON.stringify(wire)).reason.path, '$.events[3].observations[0].source');
  item.source = 'host_observed';
  assert.equal(decodeSnapshot(JSON.stringify(wire)).kind, 'accepted');
  item.provenance.exit.kind = 'tool_exit';
  assert.equal(decodeSnapshot(JSON.stringify(wire)).reason.path, '$.events[3].observations[0].provenance.exit.kind');
});
