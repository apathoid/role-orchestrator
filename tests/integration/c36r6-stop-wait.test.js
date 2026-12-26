import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

for (const slots of [1, 2]) {
  for (const [timeout, elapsed] of [[1000, 999], [1000, 1000], [1000, 1001], [1000, 'timer-first'], [1000, 'early-timer'], [1000, 'reservation-write'],
    [null, 1999], [2500, 1999]]) {
    test(`C36R6-T03–T07 cleanup wait with ${slots} slots, budget ${timeout}, at ${elapsed}`, {timeout: 5000}, async () => {
      const directory = await mkdtemp(join(tmpdir(), 'ro-r6-wait-'));
      const store = createLocalStateStore(directory);
      const startedClose = Promise.withResolvers();
      const close = Promise.withResolvers();
      const waiting = Promise.withResolvers();
      const acknowledged = Promise.withResolvers();
      const schedules = [];
      const opened = [];
      const sent = [];
      let now = 0;
      const provider = {
        async describe() { return {providerId: 'fixture', maxConcurrency: slots, capabilities: {}}; },
        async open() {
          const handle = {openedAt: now};
          opened.push(handle);
          return handle;
        },
        async invoke(handle, invocation) {
          handle.first = sent.length === 0;
          sent.push(invocation);
          return final(invocation);
        },
        async cancel() {},
        async close(handle) {
          if (!handle.first) return;
          startedClose.resolve();
          await close.promise;
          return {controllerBinding: 'session-A'};
        },
      };
      await store.open();
      const f = setup({
        provider, maxInvocations: 8, maxConcurrentInvocations: slots, invocationTimeoutMs: timeout,
        store: {...store, async commit(id, revision, snapshot, ...args) {
          const result = await store.commit(id, revision, snapshot, ...args);
          if (result.kind === 'committed' && snapshot.events.at(-1)?.kind === 'controller.released') acknowledged.resolve();
          if (elapsed === 'reservation-write' && snapshot.attempts.length === 2 &&
              snapshot.events.at(-1)?.kind === 'attempt.reserved') now += 2;
          return result;
        }},
        now: () => now,
        schedule(ms, expire) {
          const timer = {ms, expire, active: true};
          schedules.push(timer);
          if (schedules.length === (timeout === null ? 2 : 3)) waiting.resolve(timer);
          return () => { timer.active = false; };
        },
      });
      try {
        const first = await f.api.submit(request());
        await startedClose.promise;
        const id = first.operation.operationId;
        await f.api.cancel(id);
        const grace = schedules[timeout === null ? 0 : 1];
        assert.equal(grace.ms, 2000);
        now = 2000;
        grace.expire();
        assert.equal((await first.completion).status, 'cancelled');
        const follow = await f.api.resume(id, {requestId: 'second', text: 'Second input'});
        const timer = await waiting.promise;
        assert.equal(timer.ms, Math.min(timeout ?? 2000, 2000));
        const timerFirst = elapsed === 'timer-first' || elapsed === 'early-timer';
        if (elapsed === 'early-timer') {
          now += 999;
          timer.active = false;
          timer.expire();
          assert.equal(schedules[3].ms, 1);
          now++;
          schedules[3].expire();
        } else {
          now += elapsed === 'timer-first' ? 1000 : elapsed === 'reservation-write' ? 999 : elapsed;
          if (timerFirst) timer.expire();
          else close.resolve();
        }

        const result = await follow.completion;
        assert.equal(timer.active, false);
        if (timeout === null || (typeof elapsed === 'number' && elapsed < timeout)) {
          assert.equal(result.status, 'finished');
          assert.equal(opened.length, 2);
          assert.equal(sent.length, 2);
          assert.equal(sent[1].controllerBinding, 'session-A');
          if (timeout === null) assert.deepEqual(schedules.map(timer => timer.ms), [2000, 2000, 2000]);
          else assert.equal(schedules[3].ms, timeout - elapsed);
          return;
        }

        assert.equal(result.status, 'waiting');
        if (elapsed === 'reservation-write') {
          assert.equal(result.waiting.reason.code, 'DEADLINE_EXCEEDED');
          assert.equal(opened.length, 1);
          assert.equal(sent.length, 1);
          assert.equal(result.attempts.length, 2);
          assert.equal(result.attempts[1].dispatchCertainty, 'not_sent');
          assert.equal(result.events.filter(event => event.kind === 'attempt.dispatched').length, 1);
        } else {
          assert.deepEqual(result.waiting.reason, slots === 1 && timerFirst
            ? {code: 'RESOURCE_LIMIT', operationId: id, resource: 'provider_cleanup_pending'}
            : {code: 'DEADLINE_EXCEEDED', operationId: id});
          assert.equal(opened.length, 1);
          assert.equal(sent.length, 1);
          assert.equal(result.attempts.length, 1);
          for (const kind of ['attempt.reserved', 'attempt.dispatched']) {
            assert.equal(result.events.filter(event => event.kind === kind).length, 1, kind);
          }
          assert.ok(result.events.every(event => event.kind !== 'attempt.outcome' ||
            event.outcome.attemptId === result.attempts[0].attemptId));
        }
        close.resolve();
        await acknowledged.promise;
        await f.api.close();
        await store.close();

        const reopened = createLocalStateStore(directory);
        await reopened.open();
        const g = setup({store: reopened, provider, maxConcurrentInvocations: slots, idPrefix: 'reopened-'});
        try {
          const third = await g.api.resume(id, {requestId: 'third', text: 'Third input'});
          const finished = await third.completion;
          assert.equal(finished.status, 'finished');
          assert.equal(opened.length, 2);
          assert.equal(sent.length, 2);
          assert.equal(sent[1].controllerBinding, 'session-A');
          assert.equal(finished.attempts.length, elapsed === 'reservation-write' ? 3 : 2);
          assert.equal(finished.events.filter(event => event.kind === 'operation.continued' &&
            event.input?.requestId === 'second').length, 1);
        } finally {
          await g.api.close();
          await reopened.close();
        }
      } finally {
        close.resolve();
        await f.api.close();
        await store.close();
        await rm(directory, {recursive: true, force: true});
      }
    });
  }
}

test('C36R6-T07 real cleanup deadline with a spare slot', {timeout: 8000}, async () => {
  const closing = Promise.withResolvers();
  const close = Promise.withResolvers();
  const released = Promise.withResolvers();
  const sent = [];
  let opened = 0;
  const f = setup({
    maxInvocations: 5, maxConcurrentInvocations: 2, invocationTimeoutMs: 160,
    now: () => performance.now(),
    committedDiagnostic(event) {
      if (event.eventName === 'controller.released') released.resolve();
    },
    provider: {
      async describe() { return {providerId: 'fixture', maxConcurrency: 2, capabilities: {}}; },
      async open() { opened++; return {first: opened === 1}; },
      async invoke(_handle, invocation) { sent.push(invocation); return final(invocation); },
      async cancel() {},
      async close(handle) {
        if (!handle.first) return;
        closing.resolve();
        await close.promise;
        return {controllerBinding: 'session-A'};
      },
    },
  });
  try {
    const first = await f.api.submit(request());
    await closing.promise;
    const id = first.operation.operationId;
    await f.api.cancel(id);
    assert.equal((await first.completion).status, 'cancelled');
    const follow = await (await f.api.resume(id, {requestId: 'second', text: 'Second input'})).completion;
    assert.equal(follow.status, 'waiting');
    assert.deepEqual(follow.waiting.reason, {code: 'DEADLINE_EXCEEDED', operationId: id});
    assert.equal(follow.attempts.length, 1);
    assert.equal(opened, 1);
    assert.equal(sent.length, 1);

    close.resolve();
    await released.promise;
    const third = await (await f.api.resume(id, {requestId: 'third', text: 'Third input'})).completion;
    assert.equal(third.status, 'finished');
    assert.equal(opened, 2);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].controllerBinding, 'session-A');
  } finally {
    close.resolve();
    await f.api.close();
  }
});
