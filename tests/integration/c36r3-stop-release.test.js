import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';

for (const {ended,stopWaiting} of [
  {ended:false,stopWaiting:false}, {ended:false,stopWaiting:true},
  {ended:true,stopWaiting:false}, {ended:true,stopWaiting:true},
]) {
  test('Late Controller release, ended=' + ended + ', waiting follow-up cancelled=' + stopWaiting, {timeout: 6000}, async () => {
    const entered = Promise.withResolvers();
    const stopped = Promise.withResolvers();
    const closing = Promise.withResolvers();
    const release = Promise.withResolvers();
    const waiting = Promise.withResolvers();
    let expireGrace;
    const sent = [];
    const f = setup({
      maxInvocations: 5,
      maxConcurrentInvocations: 2,
      schedule(ms, expire) {
        if (ms === 2000 && !expireGrace) expireGrace = expire;
        else if (ms === 2000) waiting.resolve();
        return () => {};
      },
      provider: {
        async describe() { return {providerId:'fixture',maxConcurrency:2,capabilities:{}}; },
        async open() { return {}; },
        async invoke(handle, invocation) {
          sent.push(invocation);
          if (sent.length === 1) {
            handle.first = true;
            entered.resolve();
            return ended ? final(invocation) : stopped.promise;
          }
          return final(invocation);
        },
        async cancel() {
          const first = sent[0];
          stopped.resolve({...final(first), outcome:{...final(first).outcome,
            terminal:'cancelled',effect:'unknown',diagnostics:[{code:'CANCELLED'}]}});
        },
        async close(handle) {
          if (!handle.first) return;
          closing.resolve();
          await release.promise;
          return {controllerBinding:'confirmed-native-session'};
        },
      },
    });
    try {
      const first = await f.api.submit(request());
      await entered.promise;
      if (ended) await closing.promise;
      await f.api.cancel(first.operation.operationId);
      await closing.promise;
      expireGrace();
      const cancelled = await first.completion;
      assert.equal(cancelled.status,'cancelled');
      assert.equal(cancelled.attempts[0].outcome.terminal,ended?'completed':'cancelled');
      assert.equal(cancelled.events.some(event => event.kind === 'controller.responded'),false);
      const follow = await f.api.resume(cancelled.operationId,{requestId:'follow-up',text:'Continue'});
      await waiting.promise;
      assert.equal(sent.length,1);
      const neighbor = await f.api.submit(request({requestId:'neighbor'}));
      assert.equal((await neighbor.completion).status,'finished');
      assert.equal(sent.length,2);
      if (stopWaiting) {
        await f.api.cancel(cancelled.operationId);
        assert.equal((await follow.completion).status,'cancelled');
        assert.equal(sent.length,2);
      }
      release.resolve();
      const next = stopWaiting
        ? await f.api.resume(cancelled.operationId,{requestId:'third-turn',text:'Try again'})
        : follow;
      const finished = await next.completion;
      assert.equal(finished.status,'finished');
      assert.equal(sent.length,3);
      assert.equal(sent[2].controllerBinding,'confirmed-native-session');
      const receipts = finished.events.filter(event => event.kind === 'controller.released');
      assert.equal(receipts.length,1);
      assert.equal(receipts[0].attemptId,cancelled.attempts[0].attemptId);
      assert.deepEqual(finished.attempts[0].outcome,cancelled.attempts[0].outcome);
      assert.equal(decodeSnapshot(encodeSnapshot(finished)).kind,'accepted');
    } finally {
      release.resolve();
      await f.api.close();
    }
  });
}

for (const changedAuthority of [false, true]) {
  test('C36R3-T43 Controller binding after Store reopen, changed authority=' + changedAuthority, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ro-c36r3-authority-'));
    const createFixture = async (reference, idPrefix) => {
      const store = createLocalStateStore(directory);
      await store.open();
      const fixture = setup({
        idPrefix,
        store,
        authority: createAuthorityGrant({reference, origin:'user', profileIds:['primary']}),
        provider: {
          async describe() { return {providerId:'fixture', maxConcurrency:1, capabilities:{}}; },
          async open() { return {}; },
          async invoke(_handle, invocation) {
            sent.push(invocation);
            return final(invocation);
          },
          async close() { return {controllerBinding:'detached-session'}; },
        },
      });
      return {...fixture, store};
    };
    const sent = [];
    try {
      const first = await createFixture('authority-a', 'first-');
      let finished;
      try {
        finished = await (await first.api.submit(request())).completion;
        assert.equal(finished.status, 'finished');
        assert.ok(finished.events.some(event => event.controllerBinding === 'detached-session'));
      } finally {
        await first.api.close();
        await first.store.close();
      }
      const reference = changedAuthority ? 'authority-b' : 'authority-a';
      const next = await createFixture(reference, 'next-');
      try {
        const resumed = await (await next.api.resume(finished.operationId,{requestId:'follow-up',text:'Continue'})).completion;
        assert.equal(resumed.status, 'finished');
        assert.equal(sent.length, 2);
        assert.equal(sent[1].authorityRef, reference);
        assert.equal(sent[1].controllerBinding, changedAuthority ? undefined : 'detached-session');
      } finally {
        await next.api.close();
        await next.store.close();
      }
    } finally {
      await rm(directory, {recursive:true, force:true});
    }
  });
}
