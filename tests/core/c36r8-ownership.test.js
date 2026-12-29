import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyEvent, controllerContinuation, createOperation, releasedController } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot, historicalOutcomeReports } from '../../src/core/snapshot.js';
import { outcome, request } from '../fixtures/core.js';

const route = { authorityRef: 'test-authority', configurationRef: 'test-config', profileId: 'primary', providerId: 'fixture', model: 'fake' };
const limits = { maxInvocations: 16, maxConcurrentInvocations: 3 };
const initial = () => createOperation('c36r8-core', request(), route.authorityRef, limits);
const receipt = (state, event) => ({
  ...event, operationId: state.operationId, eventId: 'e-' + (state.revision + 1), receivedAt: state.revision + 1,
});
const apply = (state, event) => {
  const result = applyEvent(state, receipt(state, event));
  assert.equal(result.kind, 'applied', JSON.stringify(result.reason));
  return result.state;
};
const reserve = (state, id, actionId = id) => apply(state, { kind: 'attempt.reserved', attemptId: id, actionId });
const dispatch = (state, id, actionId) =>
  apply(reserve(state, id, actionId), { kind: 'attempt.dispatched', attemptId: id, route });
const owner = state => releasedController(state.events, state.attempts, route)?.attemptId;
const finish = (state, id) => apply(state, {
  kind: 'attempt.outcome', dispatchCertainty: 'sent', outcome: outcome(id), controllerBinding: 'opaque-test-' + id,
});
const skip = (id, source = 'a') => ({
  kind: 'attempt.outcome', controllerStop: true, controllerUntransferredFrom: source, dispatchCertainty: 'not_sent',
  outcome: outcome(id, { terminal: 'failed', diagnostics: [{ code: 'DEADLINE_EXCEEDED' }] }),
});
const a = () => finish(dispatch(initial(), 'a'), 'a');
const b = () => apply(dispatch(a(), 'b'), skip('b'));
const late = (id, changes, outcomeChanges) => ({
  kind: 'attempt.outcome', late: true, dispatchCertainty: 'not_sent',
  outcome: outcome(id, { terminal: 'failed', diagnostics: [{ code: 'PROTOCOL_ERROR' }], ...outcomeChanges }), ...changes,
});
const conflict = id => late(id, { dispatchCertainty: 'sent' }, { terminal: 'completed', effect: 'confirmed' });
const observation = (kind, source, ref = 'evidence') => ({
  ref, source, provenance: { kind, sourceId: 'fixture', receivedAt: 7 }, completeness: 'complete', value: 'fixture',
});
const tool = observation('provider_tool', 'provider_reported');
const pointer = { ref: 'provider-output', source: 'provider_reported', kind: 'output' };
const usage = key => ({ ...outcome('b').usage, [key]: 1 });
const fixture = name => readFileSync(new URL('../fixtures/c36r8-ownership/' + name + '.json', import.meta.url), 'utf8');

function restore(state) {
  const decoded = decodeSnapshot(encodeSnapshot(state));
  assert.equal(decoded.kind, 'accepted', JSON.stringify(decoded.reason));
  return decoded.value;
}

test('C36R8-T19 primary local proof rejects execution evidence atomically', () => {
  const before = dispatch(a(), 'b');
  const proof = skip('b');
  const clean = apply(before, proof);
  const contradictory = [
    { observations: [tool] },
    { observations: [observation('provider_report', 'provider_reported')] },
    { observations: [observation('model', 'model_claim')] },
    ...['inputTokens', 'outputTokens', 'cost'].map(key => ({ outcome: { ...proof.outcome, usage: usage(key) } })),
    { outcome: { ...proof.outcome, terminal: 'completed' } },
    { outcome: { ...proof.outcome, outputRefs: [pointer] } },
    { resultRef: 'controller-output:b' },
    { findings: [{ findingId: 'b', author: route.profileId, subject: 's', claim: 'c', supports: [], uncertainties: [] }] },
    { controllerBinding: 'opaque-test-b' },
    { dispatchCertainty: 'unknown' },
    { outcome: { ...proof.outcome, effect: 'possible' } },
  ];
  for (const fields of contradictory) {
    const event = receipt(before, { ...proof, ...fields });
    const actual = applyEvent(before, event);
    assert.equal(actual.kind, 'rejected', JSON.stringify(fields));
    assert.equal(actual.state, before);
    const invalid = { ...clean, events: [...before.events, event],
      attempts: [clean.attempts[0], { ...clean.attempts[1], outcome: event.outcome, dispatchCertainty: event.dispatchCertainty }] };
    const restored = decodeSnapshot(JSON.stringify(invalid));
    const historicalContradiction = fields.observations ||
      Object.values(fields.outcome?.usage ?? {}).some(amount => amount > 0);
    if (historicalContradiction) {
      assert.equal(restored.kind, 'accepted', JSON.stringify(fields));
      assert.equal(owner(restored.value), undefined);
    } else assert.equal(restored.kind, 'corrupt', JSON.stringify(fields));
  }
  const published = apply(before, { kind: 'findings.published', attemptId: 'b',
    findings: [{ findingId: 'in-flight', subject: 's', claim: 'c', author: route.profileId, supports: [], uncertainties: [] }] });
  assert.equal(applyEvent(published, receipt(published, proof)).kind, 'rejected');
  const permitted = apply(before, { ...proof, observations: [observation('host_transport', 'host_observed')],
    outcome: { ...proof.outcome, usage: { inputTokens: 0, outputTokens: 0, cost: null } } });
  assert.equal(owner(restore(permitted)), 'a');
});

test('C36R8-T20 correlated late evidence commits and bars future transfer through replay', () => {
  const variants = [
    late('b', { dispatchCertainty: 'sent' }),
    conflict('b'),
    late('b', { observations: [tool] }),
    ...['inputTokens', 'outputTokens', 'cost'].map(key => late('b', {}, { usage: usage(key) })),
    late('b', {}, { outputRefs: [pointer] }),
    late('b', { dispatchCertainty: 'unknown' }),
    late('b', {}, { effect: 'possible' }),
  ];
  for (const event of variants) {
    const before = b();
    const accepted = applyEvent(before, receipt(before, event));
    assert.equal(accepted.kind, 'applied', JSON.stringify(event));
    assert.match(accepted.diagnostic.eventName, /^attempt\.(outcome_discrepancy|late_outcome)$/u);
    assert.equal(before.revision + 1, accepted.state.revision);
    assert.deepEqual(accepted.state.events.at(-2), before.events.at(-1));
    assert.equal(accepted.state.attempts[1].dispatchCertainty, 'not_sent');
    assert.equal(accepted.state.attempts[1].outcome.effect, 'none');
    assert.equal(owner(accepted.state), undefined, JSON.stringify(event));
    const reopened = restore(accepted.state);
    assert.equal(owner(reopened), undefined);
    assert.equal(historicalOutcomeReports(reopened).get(accepted.diagnostic.eventId).eventName, accepted.diagnostic.eventName);
  }
});

test('C36R8-T21 a dispatch-time proof can settle after an earlier skip loses current eligibility', () => {
  const beforeC = apply(b(), conflict('b'));
  const cIneligible = dispatch(beforeC, 'c');
  assert.equal(applyEvent(cIneligible, receipt(cIneligible, skip('c'))).kind, 'rejected');
  for (const state of [
    apply(apply(dispatch(b(), 'c'), conflict('b')), skip('c')),
    apply(apply(dispatch(b(), 'c'), skip('c')), conflict('b')),
    apply(apply(dispatch(b(), 'c'), skip('c')), conflict('c')),
  ]) {
    assert.equal(owner(state), undefined);
    const neutral = apply(state, late('b', { observations: [observation('host_transport', 'host_observed')] }));
    assert.equal(owner(restore(neutral)), undefined);
    const d = finish(dispatch(neutral, 'd'), 'd');
    const after = apply(d, late('b', { observations: [observation('provider_tool', 'provider_reported', 'after-d')], dispatchCertainty: 'sent' }));
    assert.equal(owner(restore(after)), 'd');
    assert.equal(owner(restore(apply(dispatch(after, 'e'), skip('e', 'd')))), 'd');
  }
});

test('C36R8-T22 neutral reports, independent attempts, and exact retries preserve ownership', () => {
  let state = b();
  const ordinary = late('b', { observations: [observation('host_transport', 'host_observed')] },
    { usage: { inputTokens: 0, outputTokens: null, cost: 0 } });
  state = apply(state, ordinary);
  assert.equal(owner(state), 'a');
  for (const event of [state.events.at(-1), receipt(state, ordinary)]) {
    assert.deepEqual(applyEvent(state, event), { kind: 'duplicate', state });
  }
  state = apply(state, late('a', { dispatchCertainty: 'sent', observations: [observation('provider_tool', 'provider_reported', 'independent-tool')] }));
  const worker = dispatch(state, 'worker', 'work');
  state = apply(worker, { kind: 'attempt.outcome', dispatchCertainty: 'sent', outcome: outcome('worker', { effect: 'confirmed' }) });
  assert.equal(owner(restore(state)), 'a');
  assert.equal(owner(initial()), undefined);
});

test('C36R8-T25 actual R7 journals keep their facts and reopen safely without migration', () => {
  for (const [name, expected] of [
    ['clean', 'a'], ['conflict-before-c', undefined], ['conflict-after-c', undefined], ['without-marker', undefined],
  ]) {
    const raw = fixture(name);
    const decoded = decodeSnapshot(raw);
    assert.equal(decoded.kind, 'accepted');
    assert.equal(owner(decoded.value), expected, name);
    assert.deepEqual(JSON.parse(encodeSnapshot(decoded.value)), JSON.parse(raw));
    if (name.startsWith('conflict')) {
      const report = decoded.value.events.find(event => event.late);
      assert.equal(historicalOutcomeReports(decoded.value).get(report.eventId).eventName, 'attempt.outcome_discrepancy');
    }
    assert.equal(owner(restore(reserve(decoded.value, 'new'))), expected, name);
  }
  const corrupt = JSON.parse(fixture('conflict-before-c'));
  corrupt.events.at(-1).controllerUntransferredFrom = 'foreign';
  assert.equal(decodeSnapshot(JSON.stringify(corrupt)).kind, 'corrupt');
});

test('C36R8-T30 replay ownership agrees with running selection at significant prefixes', () => {
  let state = initial();
  const check = expected => {
    assert.equal(owner(state), expected);
    assert.equal(owner(restore(state)), expected);
  };
  check(undefined);
  state = dispatch(state, 'a');
  check(undefined);
  state = finish(state, 'a');
  check('a');
  state = reserve(state, 'worker', 'work');
  check('a');
  state = dispatch(state, 'b');
  check(undefined);
  state = apply(state, skip('b'));
  check('a');
  state = dispatch(state, 'c');
  check(undefined);
  state = apply(state, conflict('b'));
  check(undefined);
  state = apply(state, skip('c'));
  check(undefined);
  state = finish(dispatch(state, 'd'), 'd');
  check('d');
  state = apply(state, late('b', { observations: [observation('provider_tool', 'provider_reported', 'independent-tool')] }));
  check('d');
});

function measureReplay(count, withProof, broken) {
  const state = JSON.parse(fixture('clean'));
  const [reserved, dispatched, refused] = state.events.slice(3, 6);
  const declined = state.attempts[1];
  state.events.length = 3;
  state.attempts.length = 1;
  state.limits.maxInvocations = null;
  for (let index = 0; index < count; index++) {
    const id = 'b-' + index;
    const next = state.events.length + 1;
    const outcome = { ...refused.outcome, attemptId: id };
    state.events.push(
      { ...reserved, attemptId: id, actionId: id, eventId: 'e-' + next, receivedAt: next },
      { ...dispatched, attemptId: id, eventId: 'e-' + (next + 1), receivedAt: next + 1 },
      { ...refused, outcome, eventId: 'e-' + (next + 2), receivedAt: next + 2, controllerUntransferredFrom: withProof ? 'a' : undefined },
    );
    state.attempts.push({ ...declined, attemptId: id, actionId: id, outcome, reservedAt: next, dispatchedAt: next + 1, endedAt: next + 2 });
    if (broken && index === 1) state.events.push(receipt({ ...state, revision: state.events.length }, conflict('b-0')));
  }
  state.revision = state.events.length;
  let visits = 0;
  state.events = new Proxy(state.events, {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^[0-9]+$/u.test(key)) visits++;
      return Reflect.get(target, key, receiver);
    },
  });
  assert.equal(historicalOutcomeReports(state).size, count + 1 + Number(broken));
  return { visits, events: state.events.length };
}

test('C36R8-T30 ownership replay makes bounded journal visits per event', t => {
  for (const [withProof, broken] of [[false, false], [true, false], [true, true]]) {
    for (const size of [160, 320]) {
      const { visits, events } = measureReplay(size, withProof, broken);
      t.diagnostic(JSON.stringify({ withProof, broken, size, visits, events }));
      assert.ok(visits <= events * 8, 'journal visits ' + visits + ' for ' + events + ' events');
    }
  }
});

function busyController() {
  const refusal = skip('busy');
  refusal.outcome.diagnostics = [{ code: 'CONTROLLER_RESTORE_UNCONFIRMED' }];
  return apply(dispatch(a(), 'busy'), refusal);
}

const localFailure = (id, code) => ({
  kind: 'attempt.outcome', controllerStop: true, dispatchCertainty: 'not_sent',
  outcome: outcome(id, { terminal: code === 'CANCELLED' ? 'cancelled' : 'failed',
    diagnostics: [{ code }], outputRefs: [{ ref: 'transport-' + id, kind: 'output', source: 'host_observed' }] }),
});

test('C36R11-T14 R10 ordinary failures preserve only an outstanding restore requirement through replay', () => {
  let state = busyController();
  const required = { attemptId: 'a', binding: 'opaque-test-a', restoreRequired: true };
  for (const code of ['PROVIDER_START_FAILED', 'PERMISSION_DENIED', 'RESOURCE_LIMIT', 'CANCELLED']) {
    const pending = restore(dispatch(state, code));
    assert.equal(owner(pending), undefined);
    const failure = localFailure(code, code);
    state = apply(pending, failure);
    assert.equal(state.events.at(-1).outcome.diagnostics[0].code, code);
    for (const prefix of [state, restore(state)]) {
      assert.deepEqual(releasedController(prefix.events, prefix.attempts, route), required);
    }
    state = restore(state);
  }
  assert.equal(owner(restore(finish(dispatch(state, 'replacement'), 'replacement'))), 'replacement');
  assert.equal(owner(restore(apply(dispatch(a(), 'ordinary'), localFailure('ordinary', 'RESOURCE_LIMIT')))), undefined);
  assert.equal(owner(restore(apply(state, conflict('PROVIDER_START_FAILED')))), undefined);
});

test('C36R11-T14 unresolved restore cannot be forwarded by orphan or contradictory receipts', () => {
  const pending = dispatch(busyController(), 'c');
  const failure = localFailure('c', 'RESOURCE_LIMIT');
  for (const fields of [
    { controllerStop: undefined, late: true },
    { dispatchCertainty: 'unknown' },
    { observations: [tool] },
    { outcome: { ...failure.outcome, usage: usage('inputTokens') } },
    { outcome: { ...failure.outcome, outputRefs: [pointer] } },
  ]) {
    const state = apply(pending, { ...failure, ...fields });
    assert.equal(owner(restore(state)), undefined);
  }
});

test('C36R11-T14 recovery invalidates pending inference but preserves settled cross-profile restrictions', () => {
  const recovery = { kind: 'operation.recovered', trusted: {
    authorityRef: route.authorityRef, configurationRef: route.configurationRef, limits,
  } };
  const reserved = reserve(busyController(), 'c');
  const start = { kind: 'attempt.dispatched', attemptId: 'c', route: { ...route, profileId: 'other' }, controllerRouteFrom: 'a' };
  const failure = localFailure('c', 'PROVIDER_START_FAILED');
  for (const pending of [apply(apply(reserved, recovery), start), apply(apply(reserved, start), recovery)]) {
    assert.equal(owner(restore(apply(pending, failure))), undefined);
  }
  const settled = restore(apply(apply(apply(reserved, start), failure), recovery));
  const next = apply(reserve(settled, 'd'), { ...start, attemptId: 'd', route });
  assert.equal(owner(restore(apply(next, localFailure('d', 'RESOURCE_LIMIT')))), 'a');
});

test('C36R11-T14 restore resolution retires only the correlated prior binding on replay', () => {
  const pending = dispatch(busyController(), 'replacement');
  const proof = { ...localFailure('replacement', 'PROVIDER_START_FAILED'), controllerRestoreResolvedFrom: 'a' };
  const resolved = apply(pending, proof);
  assert.equal(resolved.attempts.at(-1).outcome.diagnostics[0].code, 'PROVIDER_START_FAILED');
  assert.equal(owner(resolved), undefined);
  assert.equal(owner(restore(resolved)), undefined);
  for (const fields of [
    { controllerRestoreResolvedFrom: 'busy' },
    { late: true, controllerStop: undefined },
    { statusLookup: true, controllerStop: undefined },
    { dispatchCertainty: 'unknown' },
    { controllerUntransferredFrom: 'a' },
    { outcome: { ...proof.outcome, diagnostics: [{ code: 'CONTROLLER_RESTORE_UNCONFIRMED' }] } },
  ]) {
    const event = receipt(pending, { ...proof, ...fields });
    assert.equal(applyEvent(pending, event).kind, 'rejected', JSON.stringify(fields));
    assert.equal(decodeSnapshot(JSON.stringify({ ...resolved, events: [...pending.events, event] })).kind,
      'corrupt', JSON.stringify(fields));
  }
  const ordinary = dispatch(a(), 'replacement');
  assert.equal(applyEvent(ordinary, receipt(ordinary, proof)).kind, 'rejected');
});

test('C36R12-T10/T12 acquired unused Controller retains a restoration restriction without a busy predecessor', () => {
  const restricted = { attemptId: 'a', binding: 'opaque-test-a', restoreRequired: true };
  for (const prior of [a(), busyController()]) {
    let state = apply(reserve(prior, 'setter'), {
      kind: 'attempt.dispatched', attemptId: 'setter', route,
    });
    state = apply(state, { ...localFailure('setter', 'PERMISSION_DENIED'), controllerRestoreUnresolvedFrom: 'a' });
    for (const prefix of [state, restore(state)]) {
      assert.deepEqual(releasedController(prefix.events, prefix.attempts, route), restricted);
    }
    const recovery = apply(reserve(state, 'next'), {
      kind: 'attempt.dispatched', attemptId: 'next', route,
    });
    assert.equal(owner(restore(apply(recovery, {
      ...localFailure('next', 'CAPABILITY_UNAVAILABLE'), controllerRestoreResolvedFrom: 'a',
    }))), undefined);
  }
});

test('C36R12-T12/T19 addressed Stop accepts a correlated late restoration receipt and keeps the outcome', () => {
  const setter = apply(reserve(busyController(), 'setter'), {
    kind: 'attempt.dispatched', attemptId: 'setter', route,
  });
  const stopped = apply(setter, {kind:'operation.cancelled', source:'user', preserveControllerSession:true});
  const unknown = apply(stopped, {
    kind:'attempt.outcome', dispatchCertainty:'unknown',
    outcome:outcome('setter', {terminal:'unknown', effect:'unknown', diagnostics:[{code:'CANCELLED'}]}),
  });
  const continuation = state => controllerContinuation(state.events, state.attempts, route);
  assert.deepEqual(continuation(restore(unknown)), {blocked:true});
  const evidence = {...localFailure('setter', 'PERMISSION_DENIED'), controllerStop:undefined,
    late:true, controllerRestoreUnresolvedFrom:'a'};
  const reconciled = restore(apply(unknown, evidence));
  assert.equal(reconciled.status, 'cancelled');
  assert.equal(reconciled.attempts.at(-1).dispatchCertainty, 'not_sent');
  assert.equal(reconciled.attempts.at(-1).outcome.diagnostics[0].code, 'PERMISSION_DENIED');
  assert.deepEqual(continuation(reconciled), {attemptId:'a', binding:'opaque-test-a', restoreRequired:true});
  const negative = [
    {...evidence, controllerRestoreUnresolvedFrom:'foreign'},
    {...evidence, controllerRestoreResolvedFrom:'a'},
    {...evidence, statusLookup:true, late:undefined},
    {...evidence, dispatchCertainty:'sent'},
  ];
  for (const event of negative) {
    assert.equal(applyEvent(unknown, receipt(unknown, event)).kind, 'rejected');
  }
  const independentlyRetired = {...evidence, controllerRestoreResolvedFrom:'a', controllerRestoreUnresolvedFrom:undefined};
  assert.equal(continuation(restore(apply(unknown, independentlyRetired))), undefined);
  const resumed = apply(unknown, { kind:'operation.continued', input:{ requestId:'continued', text:'after Stop' },
    trusted:{authorityRef:route.authorityRef, configurationRef:route.configurationRef, limits} });
  assert.equal(applyEvent(resumed, receipt(resumed, evidence)).kind, 'rejected');
});

test('C36R12-T12 a late cleanup report can repeat the setup diagnostic without contradicting ownership', () => {
  const pending = apply(reserve(a(), 'setter'), {
    kind:'attempt.dispatched', attemptId:'setter', route,
  });
  const original = localFailure('setter', 'PERMISSION_DENIED');
  const diagnostic = observation('provider_report', 'provider_reported', 'setter-diagnostic');
  diagnostic.provenance.sourceId = 'setter';
  original.outcome.diagnostics[0].ref = diagnostic.ref;
  original.outcome.outputRefs = [{...pointer, ref:diagnostic.ref}];
  const denied = apply(pending, {...original, observations:[diagnostic], controllerRestoreUnresolvedFrom:'a'});
  const cleanup = {...original, controllerStop:undefined, late:true,
    observations:[observation('host_transport', 'host_observed', 'cleanup-note')]};
  assert.equal(owner(restore(apply(denied, cleanup))), 'a');
  const conflict = {...cleanup, dispatchCertainty:'sent', outcome:{...original.outcome, effect:'confirmed'},
    observations:[]};
  const conflicted = restore(apply(denied, conflict));
  assert.deepEqual(controllerContinuation(conflicted.events, conflicted.attempts, route), {blocked:true});
});
