import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observation } from '../../src/core/observation.js';
import { applyEvent, createOperation, noEffectRetryAllowed, registerObservations } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { assessment, outcome, request } from '../fixtures/core.js';

const limits = { maxInvocations: 8, maxConcurrentInvocations: 2 };
const route = { authorityRef: 'A', configurationRef: 'test-config', profileId: 'primary', providerId: 'fixture', model: 'fake' };
const reserve = { kind: 'attempt.reserved', attemptId: 'c', actionId: 'c' };
const dispatch = { kind: 'attempt.dispatched', attemptId: 'c', route };
const stop = { kind: 'operation.cancelled', source: 'client', preserveControllerSession: true };
const receipt = { kind: 'attempt.outcome', dispatchCertainty: 'sent', controllerBinding: 'session-A', outcome: outcome('c') };
const sample = (ref, value = 'ok') => observation({ ref, completeness: 'complete', value },
  { kind: 'host_transport', sourceId: 'c', receivedAt: 4 });
const at = (state, event) => ({ ...event, eventId: 'e-' + (state.revision + 1),
  receivedAt: state.revision + 1, operationId: state.operationId });
const create = () => createOperation('op', request(), 'A', limits);
const reopen = state => {
  const decoded = decodeSnapshot(encodeSnapshot(state));
  assert.equal(decoded.kind, 'accepted', JSON.stringify(decoded.reason));
  return decoded.value;
};
function append(state, ...events) {
  for (const event of events) {
    const result = applyEvent(state, at(state, event));
    assert.equal(result.kind, 'applied', JSON.stringify(result.reason));
    state = result.state;
  }
  reopen(state);
  return state;
}
const refs = state => state.events.flatMap(event => event.observations?.map(item => item.ref) ?? []);
const release = (binding = 'session-A') => ({ kind: 'controller.released', attemptId: 'c', controllerBinding: binding });
const follow = { kind: 'operation.continued', input: { requestId: 'follow', text: 'Continue' },
  trusted: { authorityRef: 'A', configurationRef: 'test-config', limits } };
const finding = (findingId, ...supports) => ({ findingId, supports, author: 'primary', claim: 'A fact',
  subject: 'Task', uncertainties: [], supersedes: undefined });
function reject(state, event, code = 'IDENTITY_CONFLICT') {
  const result = applyEvent(state, event);
  assert.equal(result.kind, 'rejected');
  assert.equal(result.reason.code, code);
  assert.equal(result.state, state);
}

for (const mode of ['no-body', 'same-id', 'new-id', 'new-fact']) {
  test('C36R5-T18 stopped receipt ' + mode, () => {
    const report = mode === 'no-body' ? receipt : { ...receipt, observations: [sample('first')] };
    const state = reopen(append(create(), reserve, dispatch, stop, report));
    const retry = mode === 'same-id' ? state.events.at(-1) : at(state, mode === 'new-fact'
      ? { ...receipt, observations: [sample('second')], late: true } : report);
    const result = applyEvent(state, structuredClone(retry));
    if (mode === 'new-fact') {
      assert.equal(result.kind, 'applied');
      assert.equal(result.state.revision, 5);
      assert.equal(result.diagnostic.eventName, 'attempt.late_outcome');
      assert.deepEqual(refs(reopen(result.state)), ['first', 'second']);
    } else {
      assert.deepEqual({ kind: result.kind, revision: result.state.revision, refs: refs(result.state) },
        { kind: 'duplicate', revision: 4, refs: mode === 'no-body' ? [] : ['first'] });
      assert.equal(result.state, state);
    }
  });
}

for (const stopped of [false, true]) {
  test('C36R5-T19 report envelope, result and registered refs after ' + (stopped ? 'Stop' : 'completion'), () => {
    const model = observation({ ref: 'controller-output:c', completeness: 'complete', value: 'answer' },
      { kind: 'model', sourceId: 'c', receivedAt: 3 });
    const report = { ...receipt, observations: [sample('first')], resultRef: model.ref,
      registeredObservationRefs: [model.ref] };
    const terminal = append(create(), reserve, dispatch, {
      kind: 'findings.published', attemptId: 'c', observations: [model], findings: [finding('published', model.ref)],
    }, ...(stopped ? [stop] : []), report);
    const state = reopen(stopped ? terminal : append(terminal, { kind: 'operation.finished', assessment: assessment() }));
    const exact = state.events.find(event => event.kind === 'attempt.outcome');
    for (const retry of [exact, at(state, report), at(state, { ...report, controllerBinding: undefined })]) {
      assert.deepEqual(applyEvent(state, retry), { kind: 'duplicate', state });
    }
    reject(state, { ...exact, receivedAt: exact.receivedAt + 100 });
    reject(state, { ...exact, registeredObservationRefs: [] });
    reject(state, { ...exact, resultRef: undefined });
    reject(state, at(state, { ...report, registeredObservationRefs: [], observations: undefined }), 'INVALID_PROPOSAL');
    reject(state, at(state, { ...report, observations: report.observations.map(body => ({
      ...body, provenance: { ...body.provenance, receivedAt: body.provenance.receivedAt + 1 },
    })) }));
    assert.deepEqual(refs(state), [model.ref, 'first']);
  });
}

for (const releaseFirst of [false, true]) {
  test('C36R5-T20 receipt and release identity, ' + (releaseFirst ? 'release first' : 'outcome first'), () => {
    const report = { ...receipt, observations: [sample('first')] };
    const prefix = append(create(), reserve, dispatch, stop, ...(releaseFirst ? [release()] : []));
    const outcomeEvent = at(prefix, report);
    const state = reopen(append(prefix, report));
    for (const retry of [outcomeEvent, at(state, report), at(state, release())]) {
      assert.deepEqual(applyEvent(state, retry), { kind: 'duplicate', state });
    }
    assert.equal(state.events.filter(event => event.controllerBinding === 'session-A').length, 1);
    reject(state, at(state, release('session-B')));
    reject(state, at(state, { ...report, controllerBinding: 'session-B' }));
    reject(state, { ...outcomeEvent, observations: [sample('other')] });
    reject(state, { ...outcomeEvent, outcome: outcome('c', { effect: 'confirmed' }) });
    reject(state, at(state, { ...report, observations: [sample('first', 'changed')] }));
    reject(state, at(state, { ...report, observations: [sample('second'), sample('second')] }));
  });
}

test('C36R5-T21 new late evidence resolves an unknown report and retains prior facts', () => {
  const first = sample('first');
  const model = observation({ ref: 'controller-output:c', completeness: 'complete', value: 'answer' },
    { kind: 'model', sourceId: 'c', receivedAt: 3 });
  const summary = observation({ ref: 'summary', completeness: 'complete', value: 'summary',
    summary: { author: 'primary', coveredObservationRefs: ['first', 'second'] } },
    { kind: 'model', sourceId: 'primary', receivedAt: 6 });
  const initial = { kind: 'attempt.outcome', outcome: outcome('c', { terminal: 'unknown', effect: 'unknown' }),
    dispatchCertainty: 'unknown', observations: [first, model] };
  const state = append(create(), reserve, dispatch, stop, initial, release());
  const late = { ...receipt, late: true, outcome: outcome('c', { effect: 'confirmed' }),
    resultRef: model.ref, findings: [finding('late', 'first', summary.ref)] };
  const mixed = [first, sample('second'), summary];
  reject(state, at(state, { ...late, observations: mixed }));
  reject(state, at(state, { ...late, registeredObservationRefs: [first.ref] }), 'INVALID_PROPOSAL');
  const registration = registerObservations(initial.observations, mixed);
  assert.deepEqual(registration.conflicts, []);
  assert.deepEqual(registration.registeredObservationRefs, ['first']);
  const admitted = { ...late, observations: registration.observations };
  const next = reopen(append(state, admitted));
  assert.deepEqual(refs(next), ['first', model.ref, 'second', summary.ref]);
  assert.equal(next.attempts[0].outcome.effect, 'confirmed');
  assert.equal(next.attempts[0].dispatchCertainty, 'sent');
  assert.equal(next.events.filter(event => event.kind === 'attempt.dispatched').length, 1);
  assert.deepEqual(next.events.at(-1).findings, late.findings);
  assert.equal(next.events.at(-1).resultRef, model.ref);
  assert.deepEqual(applyEvent(next, at(next, admitted)), { kind: 'duplicate', state: next });
  reject(next, at(next, { ...late, resultRef: undefined,
    findings: [{ ...late.findings[0], claim: 'Changed finding' }] }));

  const discrepancy = applyEvent(next, at(next, { ...receipt, late: true }));
  assert.equal(discrepancy.kind, 'applied');
  assert.equal(discrepancy.diagnostic.eventName, 'attempt.outcome_discrepancy');
  const final = reopen(discrepancy.state);
  assert.equal(final.attempts[0].outcome.effect, 'confirmed');
  assert.equal(noEffectRetryAllowed(final, 'c'), false);
  assert.deepEqual(refs(final), refs(next));
});

test('C36R5-T22 release belongs to the addressed dispatch generation', () => {
  const routed = append(create(), reserve, dispatch);
  const stopped = append(routed, stop);
  const continued = append(stopped, follow);
  const lateRelease = append(continued, release());
  assert.equal(lateRelease.generation, 1);
  assert.equal(lateRelease.attempts[0].generation, 0);
  assert.deepEqual(applyEvent(lateRelease, at(lateRelease, release())), { kind: 'duplicate', state: lateRelease });
  reject(continued, at(continued, receipt), 'INVALID_PROPOSAL');

  const wrongGeneration = append(routed, {
    kind: 'operation.waiting', waiting: { kind: 'question', questionId: 'q', question: 'Continue?' },
  }, follow, stop);
  const worker = append(create(), { ...reserve, actionId: 'worker-action' }, dispatch, stop);
  const withoutDispatch = append(create(), reserve, stop);
  const ordinary = append(routed, receipt, stop);
  for (const state of [wrongGeneration, worker, withoutDispatch, ordinary,
    append(routed, { kind: 'operation.cancelled', source: 'shutdown' })]) {
    reject(state, at(state, release()), 'INVALID_PROPOSAL');
  }
  reject(stopped, { ...at(stopped, release()), operationId: 'another-operation' }, 'INVALID_PROPOSAL');
  for (const size of [0, 4095, 4096, 4097]) {
    const binding = 'é'.repeat(Math.floor(size / 2)) + 'x'.repeat(size % 2);
    for (const event of [release(binding), { ...receipt, controllerBinding: binding }]) {
      if (size === 4095 || size === 4096) append(stopped, event);
      else reject(stopped, at(stopped, event), 'INVALID_PROPOSAL');
    }
  }
});

test('C36R5-T21 late body cannot reuse a reference owned by the original request or a Finding', () => {
  const state = reopen(append(create(), reserve, dispatch, stop, {
    ...receipt, observations: [sample('first')], findings: [finding('published', 'first')],
  }));
  for (const ref of [state.request.requestId, 'finding:published']) {
    reject(state, at(state, { ...receipt, late: true, observations: [sample(ref)] }));
  }
  const next = reopen(append(state, { ...receipt, late: true, observations: [sample('second')] }));
  assert.equal(next.revision, state.revision + 1);
  assert.deepEqual(refs(next), ['first', 'second']);
});
