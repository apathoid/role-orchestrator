import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeSnapshot } from '../../src/core/snapshot.js';
import { applyEvent, releasedController } from '../../src/core/operation.js';

const clean = JSON.parse(readFileSync(new URL('../fixtures/c36r8-ownership/clean.json', import.meta.url)));
const route = clean.attempts[0].route;

test('R7 primary non-transfer receipts remain readable while evidence prevents reuse', () => {
  for (const variant of ['usage', 'provider_tool', 'provider_report', 'model']) {
    const state = structuredClone(clean);
    const event = state.events.at(-1);
    if (variant === 'usage') {
      event.outcome.usage.inputTokens = 1;
      state.attempts.at(-1).outcome.usage.inputTokens = 1;
    } else {
      event.observations = [{ ref: 'proof', source: variant === 'model' ? 'model_claim' : 'provider_reported',
        provenance: { kind: variant, sourceId: 'fixture', receivedAt: event.receivedAt }, completeness: 'complete', value: 'evidence' }];
    }
    const decoded = decodeSnapshot(JSON.stringify(state));
    assert.equal(decoded.kind, 'accepted', variant);
    assert.equal(releasedController(decoded.value.events, decoded.value.attempts, route), undefined, variant);
  }
});

test('cross-profile selection requires matching authority and a recorded dispatch proof', () => {
  const state = structuredClone(clean);
  state.events = state.events.slice(0, 6);
  state.attempts = state.attempts.slice(0, 2);
  state.revision = state.events.length;
  const target = { ...route, profileId: 'other', model: 'other-model' };
  assert.equal(releasedController(state.events, state.attempts, target)?.attemptId, 'a');
  assert.equal(releasedController(state.events, state.attempts, { ...target, authorityRef: 'other' }), undefined);
  const dispatch = state.events.find(event => event.kind === 'attempt.dispatched' && event.attemptId === 'b');
  const attempt = state.attempts.find(item => item.attemptId === 'b');
  dispatch.route = target;
  attempt.route = target;
  assert.equal(decodeSnapshot(JSON.stringify(state)).kind, 'corrupt');
  dispatch.controllerRouteFrom = 'a';
  const decoded = decodeSnapshot(JSON.stringify(state));
  assert.equal(decoded.kind, 'accepted', JSON.stringify(decoded));
  assert.equal(releasedController(decoded.value.events, decoded.value.attempts, target)?.attemptId, 'a');
  const c = structuredClone(clean);
  c.events[4].route = target;
  c.events[4].controllerRouteFrom = 'a';
  c.attempts[1].route = target;
  assert.equal(decodeSnapshot(JSON.stringify(c)).kind, 'corrupt');
  c.events[7].controllerRouteFrom = 'a';
  assert.equal(decodeSnapshot(JSON.stringify(c)).kind, 'accepted');
  dispatch.controllerRouteFrom = 'forged';
  assert.equal(decodeSnapshot(JSON.stringify(state)).kind, 'corrupt');
  const prior = structuredClone(clean);
  prior.events = prior.events.slice(0, 4);
  prior.attempts = prior.attempts.map(item => item.attemptId === 'b' ? {
    attemptId: 'b', actionId: 'b', generation: item.generation, reservedAt: item.reservedAt,
    status: 'reserved', dispatchCertainty: 'not_sent',
  } : item);
  prior.revision = prior.events.length;
  assert.equal(applyEvent(prior, { ...dispatch, eventId: 'forged', controllerRouteFrom: 'forged' }).kind, 'rejected');
});
