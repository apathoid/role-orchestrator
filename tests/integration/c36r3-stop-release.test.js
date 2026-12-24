import test from 'node:test';
import assert from 'node:assert/strict';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';

for (const stopWaiting of [false, true]) {
  test('C36R3-T38/T40 late Controller release, waiting follow-up cancelled=' + stopWaiting, {timeout: 6000}, async () => {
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
            return stopped.promise;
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
      await f.api.cancel(first.operation.operationId);
      await closing.promise;
      expireGrace();
      const cancelled = await first.completion;
      assert.equal(cancelled.status,'cancelled');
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
