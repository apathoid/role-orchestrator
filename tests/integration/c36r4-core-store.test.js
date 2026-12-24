import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { test } from 'node:test';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { applyEvent, sameRecord } from '../../src/core/operation.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

const grant = reference => createAuthorityGrant({ reference, origin: 'user', profileIds: ['primary'] });
const follow = requestId => ({ requestId, text: 'Follow ' + requestId });

function stoppingProvider(binding) {
  const entered = Promise.withResolvers(), stopped = Promise.withResolvers();
  const sent = [];
  const provider = {
    async describe() { return { providerId: 'fixture', maxConcurrency: 1, capabilities: {} }; },
    async open() { return {}; },
    async invoke(_handle, invocation) {
      sent.push(invocation);
      if (sent.length !== 1) return final(invocation);
      entered.resolve();
      await stopped.promise;
      return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId, {
        terminal: 'cancelled', effect: 'unknown', diagnostics: [{ code: 'CANCELLED' }],
      }) };
    },
    async cancel() { stopped.resolve(); },
    async close() { return { controllerBinding: binding }; },
  };
  return { provider, sent, entered };
}

for (const nextGrant of ['A', 'B']) {
  test('C36R4 T21–T23 LocalStateStore continuation and reopen under ' + nextGrant, { timeout: 10000 }, () =>
    withOwnedRun('c36r4-authority', async directory => {
      let store, api, stoppedA;
      async function open(authority, provider, prefix) {
        await api?.close();
        await store?.close();
        store = createLocalStateStore(directory);
        await store.open();
        const fixture = setup({ store, authority: grant(authority), provider, idPrefix: prefix + '-', maxInvocations: 12 });
        api = fixture.api;
        return fixture;
      }
      try {
        const a = stoppingProvider('session-A');
        await open('A', a.provider, 'initial-A');
        const first = await api.submit(request());
        const id = first.operation.operationId;
        await a.entered.promise;
        await api.cancel(id);
        stoppedA = await first.completion;
        const scope = await open('B', undefined, 'denied-B');
        await assert.rejects(api.resume(id, follow('denied-B')), { code: 'PERMISSION_DENIED' });
        assert.equal(scope.invocations.length, 0);
        assert.ok(sameRecord(await store.load(id), stoppedA));

        const same = await open('A', undefined, 'finish-A');
        assert.equal((await (await api.resume(id, follow('finish-A'))).completion).status, 'finished');
        assert.equal(same.invocations[0].controllerBinding, 'session-A');

        const next = stoppingProvider('session-' + nextGrant + '-new');
        await open(nextGrant, next.provider, 'changed');
        const submission = await api.resume(id, follow('new-turn'));
        await next.entered.promise;
        // The preceding fixture's ordinary close did not produce a binding.
        assert.equal(next.sent[0].controllerBinding, undefined);
        await api.cancel(id);
        const stoppedNext = await submission.completion;
        const current = await open(nextGrant, undefined, 'finish-next');
        assert.ok(sameRecord(await store.load(id), stoppedNext));
        const finished = await (await api.resume(id, follow('finish-next'))).completion;
        assert.equal(finished.status, 'finished');
        assert.equal(current.invocations[0].controllerBinding, 'session-' + nextGrant + '-new');

        const back = await open('A', undefined, 'back-A');
        assert.ok(sameRecord(await store.load(id), finished));
        const last = await (await api.resume(id, follow('back-A'))).completion;
        assert.equal(last.authorityRef, 'A');
        assert.equal(back.invocations[0].controllerBinding, undefined);
        await open('A', undefined, 'last-read');
        assert.ok(sameRecord(await store.load(id), last));
      } finally {
        await api?.close();
        await store?.close();
      }
    }));
}

test('C36R4 T21 a finished binding survives the same grant and is withheld from a new grant', { timeout: 10000 }, () =>
  withOwnedRun('c36r4-retained-binding', async directory => {
    let store = createLocalStateStore(directory);
    await store.open();
    const a = stoppingProvider('session-A');
    let fixture = setup({ store, authority: grant('A'), provider: a.provider, maxInvocations: 8 });
    try {
      const submitted = await fixture.api.submit(request());
      const id = submitted.operation.operationId;
      await a.entered.promise;
      await fixture.api.cancel(id);
      await submitted.completion;
      assert.equal((await (await fixture.api.resume(id, follow('same-A'))).completion).status, 'finished');
      assert.equal(a.sent[1].controllerBinding, 'session-A');
      await fixture.api.close();
      await store.close();
      store = createLocalStateStore(directory);
      await store.open();
      fixture = setup({ store, authority: grant('B'), idPrefix: 'grant-B-', maxInvocations: 8 });
      const next = await (await fixture.api.resume(id, follow('new-grant'))).completion;
      assert.equal(next.status, 'finished');
      assert.equal(fixture.invocations[0].controllerBinding, undefined);
      assert.ok(sameRecord(await store.load(id), next));
    } finally {
      await fixture.api.close();
      await store.close();
    }
  }));

for (const faultAt of ['before rename', 'after rename']) {
  test('C36R4 T10/T13/T25 late old receipt and new grant with a fault ' + faultAt, { timeout: 10000 }, () =>
    withOwnedRun('c36r4-late-receipt', async directory => {
      let armed = false, renamed = false, faults = 0;
      let faultDirectory = directory;
      const io = {
        ...fs,
        async rename(from, to) {
          if (armed && faultAt === 'before rename') {
            armed = false;
            faults++;
            throw new Error('injected snapshot rename failure');
          }
          await fs.rename(from, to);
          if (armed) renamed = true;
        },
        async open(path, ...args) {
          const handle = await fs.open(path, ...args);
          if (path === faultDirectory) {
            const sync = handle.sync.bind(handle);
            handle.sync = async () => {
              if (armed && renamed) {
                armed = false;
                faults++;
                throw new Error('injected post-rename directory sync failure');
              }
              await sync();
            };
          }
          return handle;
        },
      };
      let store = createLocalStateStore(directory, io);
      await store.open();
      const a = stoppingProvider('session-A');
      const fixture = setup({ store, authority: grant('A'), provider: a.provider, maxInvocations: 8 });
      try {
        const first = await fixture.api.submit(request());
        const id = first.operation.operationId;
        await a.entered.promise;
        await fixture.api.cancel(id);
        const stopped = await first.completion;
        const finished = await (await fixture.api.resume(id, follow('next-A'))).completion;
        const oldId = stopped.attempts[0].attemptId;
        const newId = finished.attempts[1].attemptId;
        // Produce a valid prefix in which close for the original owner had
        // timed out, but the newer invocation has its own binding.
        const oldOutcome = finished.events.find(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === oldId);
        const prefix = { ...finished, events: finished.events.map(event => {
          if (event !== oldOutcome) return event;
          const { controllerBinding: _binding, ...receipt } = event;
          return receipt;
        }) };
        await fixture.api.close();
        // Preserve the original snapshot as a control. Use a second Store for
        // the alternate journal so its exact event revisions remain intact.
        const other = await fs.mkdtemp(directory + '/alternate-');
        await store.close();
        faultDirectory = other;
        store = createLocalStateStore(other, io);
        await store.open();
        const initial = { ...first.operation };
        assert.deepEqual(await store.commit(id, null, initial), { kind: 'committed' });
        for (let revision = 1; revision <= prefix.revision; revision++) {
          const previous = await store.load(id);
          const result = applyEvent(previous, prefix.events[revision - 1]);
          assert.equal(result.kind, 'applied');
          assert.deepEqual(await store.commit(id, revision - 1, result.state), { kind: 'committed' });
        }

        const older = { kind: 'controller.released', operationId: id, eventId: 'late-release',
          attemptId: oldId, controllerBinding: 'session-A-old', receivedAt: 101 };
        const before = await store.load(id);
        const admitted = applyEvent(before, older);
        assert.equal(admitted.kind, 'applied');
        assert.deepEqual(await store.commit(id, before.revision, { ...admitted.state, authorityRef: 'broken' }), { kind: 'unavailable' });
        assert.ok(sameRecord(await store.load(id), before));
        armed = true;
        assert.deepEqual(await store.commit(id, before.revision, admitted.state), { kind: 'unavailable' });
        assert.equal(faults, 1);
        const observed = await store.load(id);
        assert.ok(sameRecord(observed, faultAt === 'before rename' ? before : admitted.state));
        const retry = applyEvent(observed, older);
        assert.equal(retry.kind, faultAt === 'before rename' ? 'applied' : 'duplicate');
        assert.deepEqual(await store.commit(id, observed.revision, retry.state), { kind: 'committed' });
        assert.deepEqual(await store.commit(id, before.revision, admitted.state), { kind: 'conflict' });
        await store.close();
        store = createLocalStateStore(other);
        await store.open();
        const reopened = await store.load(id);
        assert.equal(reopened.events.filter(event => event.kind === 'controller.released').length, 1);
        const conflict = { ...older, eventId: 'contradictory-release', controllerBinding: 'session-conflict' };
        const corrupted = { ...reopened, revision: reopened.revision + 1, events: [...reopened.events, conflict] };
        assert.deepEqual(await store.commit(id, reopened.revision, corrupted), { kind: 'unavailable' });
        assert.ok(sameRecord(await store.load(id), reopened));
        const latest = reopened.events.find(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === newId);
        assert.equal(latest.controllerBinding, 'session-A');
        const next = setup({ store, authority: grant('A'), idPrefix: 'post-fault-', maxInvocations: 8 });
        try {
          await (await next.api.resume(id, follow('after-fault'))).completion;
          assert.equal(next.invocations.length, 1);
          assert.equal(next.invocations[0].controllerBinding, 'session-A');
        } finally {
          await next.api.close();
        }

        // A subsequent grant switch must reach the injected Store boundary.
        // A visible but unacknowledged continuation cannot authorize a send.
        await store.close();
        store = createLocalStateStore(other, io);
        await store.open();
        const priorGrant = await store.load(id);
        const b = setup({ store, authority: grant('B'), idPrefix: 'faulted-B-', maxInvocations: 8 });
        try {
          armed = true;
          renamed = false;
          await assert.rejects(b.api.resume(id, follow('faulted-B')), { code: 'STORE_UNAVAILABLE' });
          assert.equal(faults, 2);
          assert.equal(b.invocations.length, 0);
          const visible = await store.load(id);
          if (faultAt === 'before rename') {
            assert.ok(sameRecord(visible, priorGrant));
          } else {
            assert.equal(visible.authorityRef, 'B');
            assert.equal(visible.revision, priorGrant.revision + 1);
            assert.equal(visible.attempts.length, priorGrant.attempts.length);
            assert.equal(visible.events.at(-1).input.requestId, 'faulted-B');
          }
          assert.deepEqual(await store.commit(id, visible.revision, visible), { kind: 'committed' });
          await b.api.close();
          await store.close();
          store = createLocalStateStore(other);
          await store.open();
          assert.ok(sameRecord(await store.load(id), visible));
        } finally {
          await b.api.close();
        }
      } finally {
        await fixture.api.close();
        await store.close();
      }
    }));
}
