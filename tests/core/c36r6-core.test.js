import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observation } from '../../src/core/observation.js';
import { applyEvent, createOperation } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { assessment, decision, outcome, request } from '../fixtures/core.js';

const route = { authorityRef: 'A', configurationRef: 'test-config', profileId: 'primary', providerId: 'fixture', model: 'fake' };
const limits = { maxInvocations: 8, maxConcurrentInvocations: 2 };
const create = () => createOperation('op', request(), 'A', limits);
const reserve = attemptId => ({ kind: 'attempt.reserved', attemptId, actionId: attemptId });
const dispatch = attemptId => ({ kind: 'attempt.dispatched', attemptId, route });
const stop = { kind: 'operation.cancelled', source: 'client', preserveControllerSession: true };
const wait = { kind: 'operation.waiting', waiting: { kind: 'question', questionId: 'question-1', question: 'Continue?' } };
const follow = { kind: 'operation.continued', input: { requestId: 'reply-1', text: 'Continue.' },
  trusted: { authorityRef: 'A', configurationRef: route.configurationRef, limits } };
const respond = overrides => ({ kind: 'controller.responded', attemptId: 'a',
  decision: decision({ operationId: 'op', ...overrides }) });
const finish = { kind: 'operation.finished', assessment: assessment(), eventId: 'finish' };
const pointer = ref => ({ ref, source: 'provider_reported', kind: 'output' });
const body = (ref, attemptId) => observation({ ref, value: 'body', completeness: 'complete' },
  { kind: 'host_transport', sourceId: attemptId, receivedAt: 1 });
const finding = (findingId, ...supports) => ({ findingId, author: route.profileId, subject: 'Task',
  claim: 'A fact', supports, uncertainties: [] });
const report = (attemptId, refs = [], fields) => ({ kind: 'attempt.outcome', dispatchCertainty: 'sent',
  outcome: outcome(attemptId, { outputRefs: refs.map(pointer) }), ...fields });
const at = (state, event) => ({ eventId: 'e-' + (state.revision + 1), receivedAt: state.revision + 1,
  operationId: state.operationId, ...event });
const routed = (...attempts) => append(create(), ...attempts.flatMap(id => [reserve(id), dispatch(id)]));

function append(state, ...events) {
  for (const event of events) {
    const result = applyEvent(state, at(state, event));
    assert.equal(result.kind, 'applied', JSON.stringify(result.reason));
    state = result.state;
    const decoded = decodeSnapshot(encodeSnapshot(state));
    assert.equal(decoded.kind, 'accepted', JSON.stringify(decoded.reason));
    assert.deepEqual(encodeSnapshot(decoded.value), encodeSnapshot(state));
  }
  return state;
}

function reject(state, event, attemptId) {
  const before = encodeSnapshot(state);
  const result = applyEvent(state, at(state, event));
  assert.equal(result.kind, 'rejected');
  assert.equal(result.reason.code, 'IDENTITY_CONFLICT');
  if (attemptId !== undefined) assert.equal(result.reason.attemptId, attemptId);
  assert.equal(result.state, state);
  assert.equal(encodeSnapshot(state), before);
  assert.equal(result.intents, undefined);
  assert.equal(result.diagnostic, undefined);
}

for (const owner of ['body', 'pointer', 'publication']) {
  test('C36R6-T18 a second Attempt on the same profile cannot claim a ' + owner, () => {
    let state = routed('a', 'b');
    if (owner === 'publication') {
      state = append(state, { kind: 'findings.published', attemptId: 'a', findings: [finding('saved', 'first')],
        observations: [body('first', 'a')] });
      // Publication and later outcome can point to the same original body.
      state = append(state, report('a', ['first'], { registeredObservationRefs: ['first'] }));
    } else {
      state = append(state, owner === 'pointer' ? report('a', ['first'])
        : report('a', [], { observations: [body('first', 'a')] }));
    }

    reject(state, report('b', ['first']), 'b');
    reject(state, report('b', [], { observations: [body('first', 'b')] }), 'b');
    const next = append(state, report('b', ['independent']));
    if (owner === 'pointer') {
      // A pointer may precede the first body of its own Attempt.
      append(next, report('a', ['first'], { late: true, observations: [body('first', 'a')] }));
    }
  });
}

for (const [ref, eventBefore, eventAfter] of [
  ['reply-1', [wait, follow], [wait, follow]],
  ['question-1', [wait], [wait]],
  ['decision:decision-1', [report('a'), respond()], [respond()]],
  ['assessment:finish', [report('a'), finish], [finish]],
]) {
  test('C36R6-T18/T19 both registration orders for standalone ' + ref, () => {
    const settled = ref.startsWith('decision:') || ref.startsWith('assessment:');
    const state = append(routed('a'), ...eventBefore);
    reject(state, report('a', [ref], settled ? { late: true } : {}), 'a');

    const prior = append(routed('a'), report('a', [ref]), ...eventAfter.slice(0, -1));
    reject(prior, eventAfter.at(-1));
  });
}

test('C36R6-T19 rejects mixed receipts and Finding collisions atomically', () => {
  const state = append(routed('a'), stop, report('a', [], { controllerBinding: 'session-A' }));
  const mixed = refs => report('a', refs, { late: true, observations: [body('first', 'a')],
    findings: [finding('f1', 'first')], outcome: outcome('a', { outputRefs: refs.map(pointer),
      usage: { inputTokens: 10, outputTokens: 20, cost: null } }) });
  reject(state, mixed(['first', 'finding:f1']), 'a');
  reject(state, mixed(['first', 'request-1']), 'a');
  const next = append(state, mixed(['first', 'bodyless']));
  assert.deepEqual(next.attempts[0].outcome.outputRefs, ['first', 'bodyless'].map(pointer));
  assert.equal(next.attempts[0].outcome.usage.inputTokens, 10);
  assert.equal(next.events.at(-1).findings[0].findingId, 'f1');

  const pointerFirst = append(state, report('a', ['finding:f1'], { late: true }));
  reject(pointerFirst, report('a', [], { late: true, findings: [finding('f1')] }), 'a');
});

test('C36R6-T18/T19 later publication and Decision cannot claim a pointer address', () => {
  const state = append(routed('a', 'b'), report('a', ['first', 'finding:f1']));
  reject(state, { kind: 'findings.published', attemptId: 'b', findings: [finding('published', 'first')],
    observations: [body('first', 'b')] }, 'b');
  reject(state, { kind: 'findings.published', attemptId: 'b', findings: [finding('f1', 'first')] }, 'b');
  reject(state, respond({ findings: [finding('f1', 'first')] }), 'a');
  const next = append(state, { kind: 'findings.published', attemptId: 'b',
    findings: [finding('different', 'first')] }, respond({ findings: [finding('second', 'first')] }));
  assert.equal(next.revision, state.revision + 2);
});

test('C36R6-T20 exact and reissued reports remain idempotent, then accept release and new facts', () => {
  const initial = report('a', ['first'], { observations: [body('first', 'a')] });
  const state = append(routed('a'), stop, initial);
  const originalEvent = state.events.at(-1);
  assert.deepEqual(applyEvent(state, structuredClone(originalEvent)), { kind: 'duplicate', state });
  assert.deepEqual(applyEvent(state, at(state, initial)), { kind: 'duplicate', state });
  reject(state, { ...originalEvent, outcome: outcome('a', { outputRefs: [pointer('different')] }) });
  reject(state, { ...initial, observations: [{ ...body('first', 'a'), value: 'changed' }] }, 'a');

  const release = { kind: 'controller.released', attemptId: 'a', controllerBinding: 'session-A' };
  const next = append(state, release, report('a', ['first', 'finding:unused'], { late: true }));
  assert.equal(next.events.filter(event => event.controllerBinding === 'session-A').length, 1);
  assert.deepEqual(applyEvent(next, at(next, release)), { kind: 'duplicate', state: next });
  assert.deepEqual(next.attempts[0].outcome.outputRefs, ['first', 'finding:unused'].map(pointer));
});
