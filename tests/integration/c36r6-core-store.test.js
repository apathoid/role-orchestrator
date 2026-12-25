import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { observation } from '../../src/core/observation.js';
import { applyEvent, createOperation, sameRecord } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

const route = { authorityRef: 'A', configurationRef: 'test-config', profileId: 'primary', providerId: 'fixture', model: 'fake' };
const first = observation({ ref: 'first', completeness: 'complete', value: 'body' },
  { kind: 'host_transport', sourceId: 'c', receivedAt: 4 });
const finding = { findingId: 'f1', author: route.profileId, subject: 'Task', claim: 'One fact',
  supports: [first.ref], uncertainties: [] };
const report = overrides => ({ kind: 'attempt.outcome', dispatchCertainty: 'sent', outcome: outcome('c'), ...overrides });
const pointer = ref => ({ ref, source: 'provider_reported', kind: 'output', providerRef: undefined });
const late = ref => report({ late: true, outcome: outcome('c', { outputRefs: [pointer(ref)] }) });

for (const [ref, conflict] of [['request-1', true], ['finding:f1', true], ['fresh', false], ['first', false]]) {
  test('C36R6-' + (conflict ? 'T16' : 'T17') + '/T21 LocalStateStore prefixes and reopen for ' + ref, () =>
    withOwnedRun('c36r6-core-output', async directory => {
      const store = createLocalStateStore(directory);
      const operationId = 'op';
      let state = createOperation(operationId, request(), 'A', { maxInvocations: 3, maxConcurrentInvocations: 1 });
      const at = event => ({ ...event, operationId, eventId: 'e-' + (state.revision + 1), receivedAt: state.revision + 1 });
      async function persist(next, expectedRevision) {
        const decoded = decodeSnapshot(encodeSnapshot(next));
        assert.equal(decoded.kind, 'accepted');
        assert.ok(sameRecord(decoded.value, next));
        assert.deepEqual(await store.commit(operationId, expectedRevision, next), { kind: 'committed' });
        await store.close();
        await store.open();
        const loaded = await store.load(operationId);
        assert.ok(sameRecord(loaded, next));
        state = loaded;
      }
      async function append(event) {
        const result = applyEvent(state, at(event));
        assert.equal(result.kind, 'applied', JSON.stringify(result.reason));
        await persist(result.state, state.revision);
      }
      await store.open();
      try {
        await persist(state, null);
        await append({ kind: 'attempt.reserved', actionId: 'c', attemptId: 'c' });
        await append({ kind: 'attempt.dispatched', attemptId: 'c', route });
        await append({ kind: 'operation.cancelled', source: 'client', preserveControllerSession: true });
        await append(report({ controllerBinding: 'session-A', observations: [first], findings: [finding] }));
        assert.equal(state.revision, 4);

        if (conflict) {
          const bad = at(late(ref));
          const before = encodeSnapshot(state);
          const rejected = applyEvent(state, bad);
          assert.equal(rejected.kind, 'rejected');
          assert.equal(rejected.reason.code, 'IDENTITY_CONFLICT');
          assert.equal(rejected.state, state);
          assert.equal(encodeSnapshot(state), before);
          assert.equal(rejected.intents, undefined);

          const corrupt = { ...state, revision: 5, events: [...state.events, bad] };
          const decoded = decodeSnapshot(JSON.stringify(corrupt));
          assert.equal(decoded.kind, 'corrupt');
          assert.equal(decoded.reason.path, '$.events[4].outcome.outputRefs[0].ref');
          assert.deepEqual(await store.commit(operationId, 4, corrupt), { kind: 'unavailable' });
          await store.close();
          await store.open();
          assert.ok(sameRecord(await store.load(operationId), state));
        }
        const acceptedRef = conflict ? 'recovery' : ref;
        await append(late(acceptedRef));
        assert.equal(state.revision, 5);
        assert.deepEqual(state.attempts[0].outcome.outputRefs, [pointer(acceptedRef)]);
        assert.deepEqual(state.events.at(-1).outcome.outputRefs, [pointer(acceptedRef)]);
        assert.equal(state.events.at(-1).observations, undefined);
        assert.equal(state.events[3].controllerBinding, 'session-A');
        assert.deepEqual(applyEvent(state, at(late(acceptedRef))), { kind: 'duplicate', state });
      } finally {
        await store.close();
      }
    }));
}

test('C36R6-T18 the ProviderPort route scopes raw request and Finding names to the Attempt', async () => {
  const refs = ['request-1', 'finding:f1'];
  const fixture = setup({
    respond(invocation, count, observe) {
      assert.equal(count, 1);
      observe({ ref: refs[0], kind: 'provider_tool', sourceId: 'fixture', completeness: 'complete', value: 'observed' });
      return { ...final(invocation, { findings: [{ ...finding, supports: [] }] }),
        outcome: outcome(invocation.attemptId, { outputRefs: refs.map(pointer) }) };
    },
  });
  try {
    const state = await (await fixture.api.submit(request())).completion;
    assert.equal(state.status, 'finished');
    assert.deepEqual(fixture.respondErrors, []);
    const receipt = state.events.find(event => event.kind === 'attempt.outcome');
    const outputs = receipt.outcome.outputRefs;
    assert.deepEqual(outputs.map(output => output.providerRef), refs);
    assert.ok(outputs.every(output => output.ref.startsWith('evidence:')));
    assert.ok(receipt.observations.some(item => item.ref === outputs[0].ref));
    assert.ok(!receipt.observations.some(item => item.ref === outputs[1].ref));
    assert.equal(state.events.find(event => event.kind === 'controller.responded').decision.findings[0].findingId, 'f1');
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind, 'accepted');
  } finally {
    await fixture.api.close();
  }
});

test('C36R6-T18 ACP stores an adapter receipt under its canonical address even if its raw name matches the request',
  { skip: process.platform !== 'linux', timeout: 10000 }, () => withOwnedRun('c36r6-core-acp-output', async cwd => {
    const profile = { profileId: 'primary', providerId: 'acp', model: 'fixture' };
    const peer = fileURLToPath(new URL('../fixtures/acp-contract-agent.js', import.meta.url));
    const provider = createAcpProvider({ providerId: profile.providerId, defaultCwd: cwd,
      configuration: { adapter: 'acp', launch: { command: process.execPath, args: [peer, 'basic'] } } });
    const { api } = setup({ provider, profile, maxInvocations: 1 });
    const rawName = 'acp-stop';
    try {
      const state = await (await api.submit(request({ requestId: rawName, workspaceContext: { cwd } }))).completion;
      assert.equal(state.status, 'finished', JSON.stringify(state.waiting));
      const receipt = state.events.find(event => event.kind === 'attempt.outcome');
      const body = receipt.observations.find(item => item.providerRef === rawName);
      assert.ok(body);
      assert.match(body.ref, /^evidence:/u);
      assert.ok(receipt.outcome.outputRefs.some(pointer => pointer.ref === body.ref));
      assert.ok(!receipt.outcome.outputRefs.some(pointer => pointer.ref === rawName));
      assert.equal(decodeSnapshot(encodeSnapshot(state)).kind, 'accepted');
    } finally {
      await api.close();
    }
  }));
