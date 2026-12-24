import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyEvent, createOperation } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { assessment, outcome, request } from '../fixtures/core.js';

const limits = { maxInvocations: 8, maxConcurrentInvocations: 2 };
const create = () => createOperation('op', request(), 'A', limits);
const trusted = authorityRef => ({ authorityRef, configurationRef: 'test-config', limits });
const continuation = (authorityRef, requestId) => ({
  kind: 'operation.continued', trusted: trusted(authorityRef), input: { requestId, text: 'Follow-up' },
});
const reserved = (attemptId = 'controller', actionId = attemptId) => ({ kind: 'attempt.reserved', attemptId, actionId });
const dispatch = (authorityRef, attemptId = 'controller') => ({
  kind: 'attempt.dispatched', attemptId, route: { authorityRef, configurationRef: 'test-config', profileId: 'primary', providerId: 'fixture', model: 'fake' },
});
const stop = { kind: 'operation.cancelled', source: 'client', preserveControllerSession: true };
const finish = { kind: 'operation.finished', assessment: assessment() };
const release = (controllerBinding, attemptId = 'controller') => ({ kind: 'controller.released', attemptId, controllerBinding });
const receipt = (controllerBinding, overrides) => ({
  kind: 'attempt.outcome', dispatchCertainty: 'sent', controllerBinding, outcome: outcome('controller', overrides),
});
const at = (state, step, eventId = 'event-' + (state.revision + 1)) => ({
  ...step, eventId, operationId: state.operationId, receivedAt: state.revision + 1,
});
function append(state, ...steps) {
  for (const step of steps) {
    const result = applyEvent(state, at(state, step));
    assert.equal(result.kind, 'applied', JSON.stringify(result.reason));
    state = result.state;
  }
  return state;
}
const stopped = () => append(create(), reserved(), dispatch('A'), stop);
const decode = (state, mutate = () => {}) => {
  const wire = JSON.parse(JSON.stringify(state));
  mutate(wire);
  return decodeSnapshot(JSON.stringify(wire));
};
function corruptionWithReceipt(state, event) {
  return decode(state, wire => {
    wire.events.push(event);
    wire.revision++;
  });
}
function assertRejection(state, event, code) {
  const result = applyEvent(state, event);
  assert.equal(result.kind, 'rejected');
  assert.equal(result.reason.code, code);
  assert.equal(result.state, state);
}

for (const first of ['outcome', 'release']) {
  test('C36R4 T10 rejects conflicting binding in ' + first + ' order', () => {
    const state = append(stopped(), first === 'outcome' ? receipt('session-A') : release('session-A'));
    const conflict = at(state, first === 'outcome' ? release('session-B') : receipt('session-B'));
    assert.equal(decode(state).kind, 'accepted');
    assertRejection(state, conflict, 'IDENTITY_CONFLICT');
    const broken = corruptionWithReceipt(state, conflict);
    assert.equal(broken.kind, 'corrupt');
    assert.match(broken.reason.expected, /binding.*already recorded/u);
  });
}

test('C36R4 T11 outcome-first confirmation is idempotent with either event identity', () => {
  const state = append(stopped(), receipt('session-A'));
  const original = state.events.at(-1);
  for (const event of [original, at(state, receipt('session-A')), at(state, release('session-A'))]) {
    assert.deepEqual(applyEvent(state, event), { kind: 'duplicate', state });
  }
});

test('C36R4 T11 release-first confirmation preserves the completed outcome exactly once', () => {
  const state = append(stopped(), release('session-A'));
  const event = at(state, receipt('session-A', { effect: 'confirmed' }));
  const applied = applyEvent(state, event);
  assert.equal(applied.kind, 'applied');
  const next = applied.state;
  assert.equal(next.attempts[0].outcome.effect, 'confirmed');
  assert.equal(next.events.filter(item => item.controllerBinding === 'session-A').length, 1);
  for (const retry of [event, at(next, receipt('session-A', { effect: 'confirmed' })), at(next, release('session-A'))]) {
    assert.deepEqual(applyEvent(next, retry), { kind: 'duplicate', state: next });
  }
  assert.equal(decodeSnapshot(encodeSnapshot(next)).kind, 'accepted');
  assert.equal(decode(next, wire => { wire.events.at(-1).controllerBinding = 'session-A'; }).kind, 'accepted');
});

test('C36R4 T11 late outcome adds facts after release and an uncertain terminal report', () => {
  const state = append(stopped(), {
    ...receipt(undefined, { terminal: 'unknown', effect: 'unknown' }),
    dispatchCertainty: 'unknown',
  }, release('session-A'), continuation('A', 'new-input'));
  const incoming = { ...receipt('session-A', { effect: 'confirmed' }), late: true };
  const next = append(state, incoming);
  assert.equal(next.attempts[0].dispatchCertainty, 'sent');
  assert.equal(next.attempts[0].outcome.effect, 'confirmed');
  assert.equal(next.events.filter(event => event.controllerBinding === 'session-A').length, 1);
  assert.deepEqual(applyEvent(next, at(next, incoming)), { kind: 'duplicate', state: next });
  assert.equal(decode(next).kind, 'accepted');
});

test('C36R4 T12 checks stop provenance, dispatch and UTF-8 binding size in reducer and replay', () => {
  for (const bytes of [4095, 4096, 4097, 0, 3]) {
    const valid = bytes === 4095 || bytes === 4096;
    const binding = bytes === 3 ? '   ' : 'é'.repeat(Math.floor(bytes / 2)) + 'x'.repeat(bytes % 2);
    for (const event of [receipt(binding), release(binding)]) {
      const state = stopped();
      const transition = applyEvent(state, at(state, event));
      assert.equal(transition.kind, valid ? 'applied' : 'rejected', String(bytes));
      if (valid) assert.equal(decode(transition.state).kind, 'accepted');
      else assert.match(corruptionWithReceipt(state, at(state, event)).reason.path, /controllerBinding$/u);
    }
  }
  for (const [state, event] of [
    [append(create(), reserved(), stop), release('session-A')],
    [append(create(), reserved(), stop), receipt('session-A')],
    [append(create(), reserved('worker', 'action'), dispatch('A', 'worker'), stop), release('session-A', 'worker')],
    [append(create(), reserved('worker', 'action'), dispatch('A', 'worker'), stop), receipt('session-A', { attemptId: 'worker' })],
    [append(create(), reserved(), dispatch('A'), { kind: 'operation.cancelled', source: 'shutdown' }), release('session-A')],
    [stopped(), release('session-A', 'missing')],
    [stopped(), { ...release('session-A'), operationId: 'elsewhere' }],
  ]) {
    const incoming = { ...at(state, event), operationId: event.operationId ?? state.operationId };
    assertRejection(state, incoming, 'INVALID_PROPOSAL');
    assert.equal(corruptionWithReceipt(state, incoming).kind, 'corrupt');
  }
});

test('C36R4 T22 and T24 enforce historical grants and validate the final authority', () => {
  const state = append(stopped(), receipt('session-A'));
  assertRejection(state, at(state, continuation('B', 'refused')), 'CANCELLED');
  const continued = append(state, continuation('A', 'resume-A'), finish, continuation('B', 'resume-B'));
  assert.equal(decode(continued).kind, 'accepted');
  assert.equal(decode(continued, wire => { wire.authorityRef = 'C'; }).reason.path, '$.authorityRef');
  assert.equal(decode(continued, wire => { wire.events[4].trusted.authorityRef = 'C'; }).reason.path, '$.events[4].trusted');
  assert.equal(decode(continued, wire => { wire.events[6].trusted.authorityRef = 'C'; }).reason.path, '$.authorityRef');
  assert.equal(decode(continued, wire => {
    wire.events[1].route.authorityRef = wire.attempts[0].route.authorityRef = 'C';
  }).reason.path, '$.events[1].route.authorityRef');
  assert.equal(decode(continued, wire => {
    wire.events[4] = { ...wire.events[4], ...finish };
    delete wire.events[4].trusted;
    delete wire.events[4].input;
  }).reason.path, '$.events[4].kind');
});

test('C36R4 T24 reads legacy grants with and without a dispatch witness or early Stop', () => {
  for (const initial of [append(stopped(), receipt('session-A')),
    append(create(), reserved(), dispatch(undefined), stop, receipt(undefined)), append(create(), stop)]) {
    const continued = append(initial, continuation('A', 'resume-A'), finish, continuation('B', 'resume-B'));
    assert.equal(decode(continued, wire => { delete wire.initialAuthorityRef; }).kind, 'accepted');
  }
  const early = append(create(), stop, continuation('A', 'resume-A'), finish, continuation('B', 'resume-B'));
  assert.equal(decode(early, wire => { wire.events[1].trusted.authorityRef = 'C'; }).reason.path, '$.events[1].trusted');
});

test('C36R4 T24 recovery adopts a grant for an active generation and cannot leave cancelled', () => {
  const recovery = authorityRef => ({ kind: 'operation.recovered', trusted: trusted(authorityRef) });
  const active = append(create(), recovery('B'), stop, continuation('B', 'resume-B'), finish, continuation('A', 'resume-A'));
  assert.equal(decode(active).kind, 'accepted');
  const cancelled = append(create(), stop);
  assertRejection(cancelled, at(cancelled, recovery('B')), 'INVALID_PROPOSAL');
  assert.match(decode(cancelled, wire => {
    wire.events.push(at(cancelled, recovery('B')));
    wire.revision++;
    wire.generation++;
    wire.authorityRef = 'B';
  }).reason.path, /events\[1\]\.kind/u);
});
