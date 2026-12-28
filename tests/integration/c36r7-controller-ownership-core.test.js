import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEvent, createOperation, releasedController } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { outcome, request } from '../fixtures/core.js';

const route = {authorityRef: 'test-authority', configurationRef: 'test-config', profileId: 'primary', providerId: 'fixture', model: 'fake'};
const limits = {maxInvocations: 12, maxConcurrentInvocations: 3};
const initial = () => createOperation('test-operation', request(), route.authorityRef, limits);
const at = (state, contents) => ({
  ...contents, operationId: state.operationId, eventId: 'event-' + (state.revision + 1), receivedAt: state.revision + 1,
});
const append = (state, contents) => {
  const result = applyEvent(state, at(state, contents));
  assert.equal(result.kind, 'applied', JSON.stringify(result.reason));
  return result.state;
};
const reserve = (state, attemptId, actionId = attemptId) =>
  append(state, {kind: 'attempt.reserved', attemptId, actionId});
const dispatch = (state, attemptId, selectedRoute = route) =>
  append(state, {kind: 'attempt.dispatched', attemptId, route: selectedRoute});
const confirm = (state, attemptId, controllerBinding) =>
  append(state, {kind: 'attempt.outcome', dispatchCertainty: 'sent', outcome: outcome(attemptId), controllerBinding});
const skip = (attemptId, source = 'a') => ({
  kind: 'attempt.outcome', controllerStop: true, controllerUntransferredFrom: source, dispatchCertainty: 'not_sent',
  outcome: outcome(attemptId, {terminal: 'failed', diagnostics: [{code: 'DEADLINE_EXCEEDED'}]}),
});
const stop = state => append(state, {kind: 'operation.cancelled', source: 'client', preserveControllerSession: true});
const candidate = (state, selectedRoute = route) => releasedController(state.events, state.attempts, selectedRoute);

test('C36R7-T10/T11 idempotent chained receipts with one release and legacy decoding', () => {
  let state = confirm(dispatch(reserve(initial(), 'a'), 'a'), 'a', 'session-A');
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind, 'accepted');
  state = append(dispatch(reserve(state, 'b'), 'b'), skip('b'));
  state = append(dispatch(reserve(state, 'c'), 'c'), skip('c'));
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind, 'accepted');
  assert.deepEqual(candidate(state), {attemptId: 'a', binding: 'session-A'});
  const last = state.events.at(-1);
  assert.deepEqual(applyEvent(state, last), {kind: 'duplicate', state});
  assert.deepEqual(applyEvent(state, at(state, skip('c'))), {kind: 'duplicate', state});
  assert.equal(applyEvent(state, {...last, controllerUntransferredFrom: 'b'}).kind, 'rejected');
  assert.equal(state.events.filter(event => event.controllerBinding !== undefined).length, 1);
});

test('C36R7-T09 changed trusted route invalidates a proven source even if the original route returns', () => {
  const confirmed = confirm(dispatch(reserve(initial(), 'a'), 'a'), 'a', 'session-A');
  const state = append(dispatch(reserve(confirmed, 'b'), 'b'), skip('b'));
  for (const difference of [{configurationRef: 'other'}, {providerId: 'other'}, {authorityRef: 'other'}]) {
    assert.equal(candidate(state, {...route, ...difference}), undefined);
  }
  assert.equal(candidate(state, {...route, profileId: 'other'})?.binding, 'session-A');
  const switched = append(append(state, {
    kind: 'operation.recovered', trusted: {configurationRef: 'other', authorityRef: route.authorityRef, limits},
  }), {kind: 'operation.recovered', trusted: {...route, limits}});
  assert.equal(candidate(switched), undefined);
  assert.equal(candidate(append(state, {kind: 'operation.cancelled', source: 'shutdown'})), undefined);
  assert.equal(candidate(createOperation('other-operation', request(), route.authorityRef, limits)), undefined);
});

test('C36R7-T09/T11 unacknowledged and superseded Controller releases cannot prove continuity', () => {
  const a = dispatch(reserve(initial(), 'a'), 'a');
  const released = confirm(a, 'a', 'session-A');
  const aStopped = stop(a);
  const continued = append(aStopped, {kind: 'operation.continued',
    input: {requestId: 'next', text: 'New work'}, trusted: {...route, limits}});
  const b = dispatch(reserve(continued, 'b'), 'b');
  const late = append(b, {kind: 'controller.released', attemptId: 'a', controllerBinding: 'session-A'});
  for (const state of [b, late, dispatch(reserve(released, 'b'), 'b', {...route, providerId: 'other'})]) {
    assert.equal(applyEvent(state, at(state, skip('b'))).kind, 'rejected');
  }
  assert.equal(candidate(confirm(late, 'b', 'session-B')).binding, 'session-B');
  const newer = confirm(dispatch(reserve(released, 'b'), 'b'), 'b', 'session-B');
  const c = dispatch(reserve(newer, 'c'), 'c');
  assert.equal(applyEvent(c, at(c, skip('c'))).kind, 'rejected');
  assert.equal(candidate(append(c, skip('c', 'b'))).binding, 'session-B');
  const invoked = append(dispatch(reserve(released, 'b'), 'b'), {...skip('b'), controllerUntransferredFrom: undefined});
  assert.equal(candidate(invoked), undefined);
  const afterInvoked = dispatch(reserve(invoked, 'c'), 'c');
  assert.equal(applyEvent(afterInvoked, at(afterInvoked, skip('c'))).kind, 'rejected');
});

test('C36R7-T11 Core and snapshot reject contradictory or uncorrelated proof', () => {
  const a = confirm(dispatch(reserve(initial(), 'a'), 'a'), 'a', 'session-A');
  const reserved = reserve(a, 'b');
  const b = dispatch(reserved, 'b');
  const valid = skip('b');
  const applied = append(b, valid);
  for (const invalid of [
    {...valid, controllerUntransferredFrom: 'foreign'},
    {...valid, controllerUntransferredFrom: 'b'},
    {...valid, controllerBinding: 'duplicated-opaque'},
    {...valid, dispatchCertainty: 'sent'},
    {...valid, late: true},
    {...valid, statusLookup: true},
    {...valid, outcome: {...valid.outcome, terminal: 'unknown'}},
    {...valid, outcome: {...valid.outcome, diagnostics: [{code: 'PROVIDER_START_FAILED'}]}},
  ]) {
    const bad = at(b, invalid);
    const reduced = applyEvent(b, bad);
    assert.equal(reduced.kind, 'rejected');
    assert.equal(reduced.state, b);
    const decoded = decodeSnapshot(JSON.stringify({...applied, events: [...b.events, bad]}));
    assert.equal(decoded.kind, 'corrupt');
    assert.match(decoded.reason.path, /\.(controllerUntransferredFrom|controllerBinding|kind)$/);
  }
  assert.equal(applyEvent(reserved, at(reserved, valid)).kind, 'rejected');
  const worker = dispatch(reserve(a, 'b', 'worker-action'), 'b');
  assert.equal(applyEvent(worker, at(worker, valid)).kind, 'rejected');
  const workerOutcome = append(worker, {...valid, controllerUntransferredFrom: undefined, controllerStop: undefined});
  assert.equal(candidate(workerOutcome).binding, 'session-A');
});

test('C36R7-T11 addressed Stop before crossing ProviderPort keeps original provenance', () => {
  const a = confirm(dispatch(reserve(initial(), 'a'), 'a'), 'a', 'session-A');
  const b = stop(dispatch(reserve(a, 'b'), 'b'));
  const cancelled = {
    kind: 'attempt.outcome', dispatchCertainty: 'not_sent', controllerUntransferredFrom: 'a',
    outcome: outcome('b', {terminal: 'cancelled', diagnostics: [{code: 'CANCELLED'}]}),
  };
  const state = append(b, cancelled);
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind, 'accepted');
  assert.deepEqual(candidate(state), {attemptId: 'a', binding: 'session-A'});
  const release = {kind: 'controller.released', attemptId: 'b', controllerBinding: 'session-B'};
  assert.equal(applyEvent(state, at(state, release)).kind, 'rejected');
  const bad = {...state, revision: state.revision + 1, events: [...state.events, at(state, release)]};
  assert.equal(decodeSnapshot(JSON.stringify(bad)).kind, 'corrupt');
  const released = append(b, release);
  assert.equal(applyEvent(released, at(released, cancelled)).kind, 'rejected');
});

test('C36R7-T11 published Findings contradict non-transfer of the publishing attempt', () => {
  const a = confirm(dispatch(reserve(initial(), 'a'), 'a'), 'a', 'session-A');
  const b = append(dispatch(reserve(a, 'b'), 'b'), {
    kind: 'findings.published', attemptId: 'b',
    findings: [{findingId: 'published', author: route.profileId, subject: 'Test', claim: 'Observed', supports: [], uncertainties: []}],
  });
  const local = skip('b');
  assert.equal(decodeSnapshot(encodeSnapshot(b)).kind, 'accepted');
  assert.equal(applyEvent(b, at(b, local)).kind, 'rejected');
  const ordinary = append(b, {...local, controllerUntransferredFrom: undefined});
  const contradiction = {...ordinary, events: [...b.events, at(b, local)]};
  assert.equal(decodeSnapshot(JSON.stringify(contradiction)).kind, 'corrupt');
});

test('C36R10 T08 a restore refusal carries host facts but cannot mask execution evidence', () => {
  const a = confirm(dispatch(reserve(initial(), 'a'), 'a'), 'a', 'session-A');
  const b = dispatch(reserve(a, 'b'), 'b');
  const refused = skip('b');
  refused.outcome.diagnostics = [{code: 'CONTROLLER_RESTORE_UNCONFIRMED'}];
  refused.outcome.outputRefs = [{ref: 'restore-fact', kind: 'output', source: 'host_observed'}];
  const forwarded = append(b, refused);
  assert.equal(decodeSnapshot(encodeSnapshot(forwarded)).kind, 'accepted');
  assert.deepEqual(candidate(forwarded), {attemptId: 'a', binding: 'session-A', restoreRequired: true});
  const contradictory = [
    {...refused, controllerStop: undefined},
    {...refused, dispatchCertainty: 'unknown'},
    {...refused, outcome: {...refused.outcome, outputRefs: [{ref: 'tool-result', kind: 'tool_exit', source: 'provider_reported'}]}},
    {...refused, outcome: {...refused.outcome, usage: {...refused.outcome.usage, outputTokens: 1}}},
  ];
  for (const receipt of contradictory) {
    const invalid = at(b, receipt);
    assert.equal(applyEvent(b, invalid).kind, 'rejected');
    assert.equal(decodeSnapshot(JSON.stringify({...forwarded, events: [...b.events, invalid]})).kind, 'corrupt');
  }
});
