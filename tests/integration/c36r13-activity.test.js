import test from 'node:test';
import assert from 'node:assert/strict';
import {setup, final} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';

for (const condition of ['control', 'lost-owner', 'ownership-changed', 'overlapping', 'stale-request', 'accepted']) {
  test(`C36R13 F04 ${condition} cancellation preserves activity outcome`, async () => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers(), observed = [];
    let id;
    const provider = {defersControllerContext: true,
      async describe() { return {providerId: 'fixture', maxConcurrency: 1, capabilities: {}}; },
      async open() { return {sessionId: 'fixture'}; }, async cancel() {}, async close() {},
      async invoke(_handle, invocation, _observe, activity) {
        invocation.prepareContext();
        invocation.controllerReady('unknown')();
        entered.resolve(); await release.promise;
        let owner = condition !== 'lost-owner';
        const owns = () => owner;
        const pending = condition === 'control' ? Promise.resolve() :
          f.api.cancel(id, 'client', owns,
            condition === 'stale-request' ? 'wrong' : undefined)
            .then(() => observed.push('accepted'), error => observed.push(error.code));
        if (condition === 'ownership-changed') owner = false;
        const accepted = condition === 'overlapping' ? f.api.cancel(id, 'client', true) : undefined;
        if (condition === 'overlapping') owner = false;
        activity({kind: 'reasoning', payload: 'first progress'});
        await pending; await accepted; await new Promise(resolve => setImmediate(resolve));
        activity({kind: 'reasoning', payload: 'second progress'});
        return final(invocation);
      }};
    const f = setup({provider, emit(event) { if (event.eventName === 'controller.ready') observed.push('ready'); }});
    let subscription;
    try {
      const submission = await f.api.submit(request()); id = submission.operation.operationId;
      await entered.promise;
      subscription = f.api.subscribeActivity({operationId: id}, event => observed.push([event.kind, event.payload]));
      release.resolve(); const state = await submission.completion;
      await subscription.finish(); subscription = undefined;
      if (condition === 'accepted' || condition === 'overlapping') {
        assert.equal(state.status, 'cancelled');
        assert.deepEqual(observed.filter(Array.isArray), []);
      } else {
        if (condition === 'lost-owner' || condition === 'ownership-changed') assert.ok(observed.includes('STORE_UNAVAILABLE'));
        if (condition === 'stale-request') assert.ok(observed.includes('STALE_CANCELLATION'));
        assert.deepEqual(observed.filter(Array.isArray).map(item => item[1]), ['first progress', 'second progress']);
        assert.equal(state.status, 'finished');
      }
    } finally { release.resolve(); await subscription?.finish(); await f.api.close(); }
  });
}
