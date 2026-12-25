import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { test } from 'node:test';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { observation } from '../../src/core/observation.js';
import { applyEvent, createOperation, sameRecord } from '../../src/core/operation.js';
import { decodeSnapshot } from '../../src/core/snapshot.js';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

function faultStore(directory, fault) {
  let armed = false;
  let renamed = false;
  let count = 0;
  function fail() {
    armed = false;
    count++;
    throw new Error('Injected snapshot write failure ' + fault);
  }
  const store = createLocalStateStore(directory, {
    ...fs,
    async rename(from, to) {
      if (armed && fault === 'before rename') fail();
      await fs.rename(from, to);
      if (armed) renamed = true;
    },
    async open(path, ...args) {
      const handle = await fs.open(path, ...args);
      if (path === directory) {
        const sync = handle.sync.bind(handle);
        handle.sync = async () => {
          if (armed && renamed) fail();
          await sync();
        };
      }
      return handle;
    },
  });
  return { store, arm() { armed = true; }, failures: () => count };
}

for (const fault of ['before rename', 'after rename']) {
  test('C36R5-T23 LocalStateStore receipt retry ' + fault, () => withOwnedRun('c36r5-core-receipt', async directory => {
    const { store, arm, failures } = faultStore(directory, fault);
    const operationId = 'op';
    let state = createOperation(operationId, request(), 'A', { maxInvocations: 3, maxConcurrentInvocations: 1 });
    const at = (event, index = state.revision + 1) => ({ ...event, operationId, eventId: 'e-' + index, receivedAt: index });
    await store.open();
    try {
      assert.deepEqual(await store.commit(operationId, null, state), { kind: 'committed' });
      for (const step of [
        { kind: 'attempt.reserved', actionId: 'c', attemptId: 'c' },
        { kind: 'attempt.dispatched', attemptId: 'c', route: { authorityRef: 'A', configurationRef: 'test-config',
          profileId: 'primary', providerId: 'fixture', model: 'fake' } },
        { kind: 'operation.cancelled', source: 'client', preserveControllerSession: true },
      ]) {
        const applied = applyEvent(state, at(step));
        assert.equal(applied.kind, 'applied');
        assert.deepEqual(await store.commit(operationId, state.revision, applied.state), { kind: 'committed' });
        state = applied.state;
      }
      const first = at({ kind: 'attempt.outcome', outcome: outcome('c'), dispatchCertainty: 'sent',
        controllerBinding: 'session-A', observations: [observation({ ref: 'first', value: 'body', completeness: 'complete' },
          { kind: 'host_transport', sourceId: 'c', receivedAt: 4 })] });
      const admitted = applyEvent(state, first);
      assert.equal(admitted.kind, 'applied');
      arm();
      assert.deepEqual(await store.commit(operationId, state.revision, admitted.state), { kind: 'unavailable' });
      assert.equal(failures(), 1);
      const visible = await store.load(operationId);
      assert.ok(sameRecord(visible, fault === 'before rename' ? state : admitted.state));
      const retry = applyEvent(visible, first);
      assert.equal(retry.kind, fault === 'before rename' ? 'applied' : 'duplicate');
      assert.deepEqual(await store.commit(operationId, visible.revision, retry.state), { kind: 'committed' });
      assert.ok(sameRecord(retry.state, admitted.state));

      await store.close();
      await store.open();
      const reopened = await store.load(operationId);
      assert.ok(sameRecord(reopened, admitted.state));
      assert.deepEqual(applyEvent(reopened, first), { kind: 'duplicate', state: reopened });
      assert.deepEqual(applyEvent(reopened, at(first, 5)), { kind: 'duplicate', state: reopened });

      const duplicateBody = at({ ...first, controllerBinding: undefined, late: true }, 5);
      const corrupt = { ...reopened, revision: 5, events: [...reopened.events, duplicateBody] };
      assert.match(decodeSnapshot(JSON.stringify(corrupt)).reason.path, /observations\[0\]\.ref$/u);
      assert.deepEqual(await store.commit(operationId, 4, corrupt), { kind: 'unavailable' });
      assert.ok(sameRecord(await store.load(operationId), reopened));
    } finally {
      await store.close();
    }
  }));
}

test('C36R5-T23 Application confirms a visible outcome without a second dispatch or diagnostic', () =>
  withOwnedRun('c36r5-core-app-ack', async directory => {
    const fault = faultStore(directory, 'after rename');
    const store = fault.store;
    await store.open();
    const receiptWrites = [];
    const sent = [];
    let bodyRef;
    const fixture = setup({
      store: { ...store, async commit(id, revision, next, ...rest) {
        const last = next.events.at(-1);
        if (last?.kind !== 'attempt.outcome') return store.commit(id, revision, next, ...rest);
        if (!receiptWrites.length) fault.arm();
        const result = await store.commit(id, revision, next, ...rest);
        receiptWrites.push({ revision, next, result });
        return result;
      } },
      provider: {
        async describe() { return { providerId: 'fixture', maxConcurrency: 1, capabilities: {} }; },
        async open() { return {}; },
        async invoke(_handle, invocation, observe) {
          sent.push(invocation.attemptId);
          bodyRef = observe({ ref: 'first', kind: 'provider_tool', sourceId: 'fixture', completeness: 'complete', value: 'body' });
          assert.deepEqual(await invocation.publishFindings({ findings: [{
            findingId: 'saved', subject: 'Task', claim: 'Observed a body', supports: [bodyRef],
          }] }), { kind: 'committed', refs: ['finding:saved'] });
          return final(invocation);
        },
        async cancel() {},
        async close() { return { controllerBinding: 'session-A' }; },
      },
    });
    try {
      const first = await fixture.api.submit(request());
      const completed = await first.completion;
      assert.equal(completed.status, 'finished');
      assert.equal(sent.length, 1);
      assert.equal(fault.failures(), 1);
      assert.deepEqual(receiptWrites.map(entry => entry.result.kind), ['unavailable', 'committed']);
      const [unconfirmed, acknowledged] = receiptWrites;
      const receipt = acknowledged.next.events.at(-1);
      assert.equal(unconfirmed.revision + 1, acknowledged.revision);
      assert.ok(sameRecord(acknowledged.next, unconfirmed.next));
      assert.equal(receipt.controllerBinding, 'session-A');
      assert.ok(bodyRef);
      assert.deepEqual(receipt.registeredObservationRefs, [bodyRef]);
      assert.ok(receipt.resultRef);
      assert.equal(fixture.events.filter(event => event.eventName === 'attempt.outcome').length, 0);

      await fixture.api.close();
      await store.close();
      await store.open();
      const reopened = await store.load(completed.operationId);
      assert.ok(sameRecord(reopened, completed));
      assert.deepEqual(reopened.events.filter(event => event.kind === 'attempt.outcome'), [receipt]);
      assert.equal(reopened.events.flatMap(event => event.observations ?? []).filter(body => body.ref === bodyRef).length, 1);
      assert.deepEqual(applyEvent(reopened, { ...receipt, eventId: 'reissued', receivedAt: 101 }),
        { kind: 'duplicate', state: reopened });
    } finally {
      await fixture.api.close();
      await store.close();
    }
  }));
