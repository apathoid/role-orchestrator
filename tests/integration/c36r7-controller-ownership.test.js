import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { previousUserDispatch } from '../../src/application/controller-context.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

const turn = id => ({requestId: id, text: id + ' input'});
const orderedTurn = id => ({requestId: id, content: [{kind: 'text', text: id + ' input'}]});
const count = (state, kind) => state.events.filter(event => event.kind === kind).length;

async function localStore(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ro-r7-ownership-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const open = async () => {
    const store = createLocalStateStore(directory);
    await store.open();
    return store;
  };
  return {open, store: await open()};
}

function controlledClock() {
  const timers = [];
  let time = 0;
  return {
    timers, now: () => time, advance: ms => { time += ms; },
    schedule(ms, expire) {
      const timer = {ms, expire() { timer.active = false; expire(); }, active: true};
      timers.push(timer);
      return () => { timer.active = false; };
    },
  };
}

for (const slots of [1, 2]) {
  for (const mode of ['dispatch-write', 'dispatch-timer', 'dispatch-exact', 'remaining', 'fractional', 'early', 'unlimited', 'past-grace']) {
    test('C36R7-T04–T05/T28 stopped Controller, ' + slots + ' slots, ' + mode, {timeout: 8000}, async t => {
      const {store, open} = await localStore(t);
      const time = controlledClock();
      const closeStarted = Promise.withResolvers();
      const release = Promise.withResolvers();
      const waiting = Promise.withResolvers();
      const sent = [], opened = [], closed = [];
      const blocked = mode.startsWith('dispatch-');
      const budget = mode === 'unlimited' ? null : mode === 'past-grace' ? 2500 : 1000;
      const fake = {
        supportsOrderedContent: true,
        async describe() { return {providerId: 'fixture', maxConcurrency: slots, capabilities: {}}; },
        async open() {
          const handle = {number: opened.length + 1};
          opened.push(handle);
          if (handle.number === 2 && mode === 'fractional') time.advance(0.75);
          return handle;
        },
        async invoke(handle, invocation) {
          sent.push({handle, invocation, at: time.now(), aborted: invocation.signal.aborted});
          return final(invocation);
        },
        async cancel() {},
        async close(handle) {
          closed.push(handle.number);
          if (handle.number !== 1) return;
          closeStarted.resolve();
          await release.promise;
          return {controllerBinding: 'session-A'};
        },
      };
      const {api} = setup({
        ...time, provider: fake, maxConcurrentInvocations: slots, maxInvocations: 8, invocationTimeoutMs: budget,
        schedule(ms, expire) {
          const clear = time.schedule(ms, expire);
          if (time.timers.length === (budget === null ? 2 : 3)) waiting.resolve(time.timers.at(-1));
          return clear;
        },
        store: {...store, async commit(id, revision, next, ...args) {
          const result = await store.commit(id, revision, next, ...args);
          if (next.attempts.length === 2 && next.events.at(-1)?.kind === 'attempt.reserved' && mode === 'fractional') {
            time.advance(0.75);
          }
          if (next.attempts.length === 2 && next.events.at(-1)?.kind === 'attempt.dispatched') {
            if (blocked) time.advance(mode === 'dispatch-exact' ? 1 : 2);
            if (mode === 'dispatch-timer') time.timers.at(-1).expire();
          }
          return result;
        }},
      });
      try {
        const first = await api.submit(request({text: 'Stopped original input'}));
        const id = first.operation.operationId;
        await closeStarted.promise;
        await api.cancel(id);
        assert.equal(time.timers.at(-1).ms, 2000);
        time.advance(2000);
        time.timers.at(-1).expire();
        assert.equal((await first.completion).status, 'cancelled');
        const next = await api.resume(id, orderedTurn('second'));
        const timer = await waiting.promise;
        assert.equal(timer.ms, Math.min(budget ?? 2000, 2000));
        time.advance(mode === 'past-grace' || mode === 'unlimited' ? 1999 : mode === 'fractional' ? 998 : 999);
        if (mode === 'early') {
          timer.expire();
          assert.equal(time.timers.at(-1).ms, 1);
        }
        release.resolve();
        const second = await next.completion;
        assert.equal(second.status, blocked ? 'waiting' : 'finished');
        assert.equal(count(second, 'attempt.reserved'), 2);
        assert.equal(count(second, 'attempt.dispatched'), 2);
        assert.equal(opened.length, 2);
        assert.deepEqual(closed, [1, 2]);
        assert.equal(sent.length, blocked ? 1 : 2);
        assert.ok(time.timers.every(timer => !timer.active));
        if (!blocked) {
          assert.equal(sent[1].invocation.controllerBinding, 'session-A');
          assert.equal(sent[1].invocation.timeoutMs, budget === null ? null : Math.ceil(2000 + budget - sent[1].at));
          assert.equal(sent[1].aborted, false);
          return;
        }
        assert.equal(second.waiting.reason.code, 'DEADLINE_EXCEEDED');
        assert.equal(second.attempts[1].dispatchCertainty, 'not_sent');
        await api.close();
        await store.close();
        const reopened = await open();
        const follow = setup({store: reopened, provider: fake, idPrefix: 'reopened-', maxConcurrentInvocations: slots});
        try {
          const durable = await reopened.load(id);
          assert.equal(previousUserDispatch(durable, 'future'), durable.events.findIndex(event => event.kind === 'attempt.dispatched') + 1);
          const third = await (await follow.api.resume(id, orderedTurn('third'))).completion;
          assert.equal(third.status, 'finished');
          assert.equal(sent[1].invocation.controllerBinding, 'session-A');
          assert.equal(sent[1].invocation.objective.includes('Stopped original input'), false);
          const turns = sent[1].invocation.orderedTurns;
          assert.deepEqual(turns.map(turn => turn.requestId), ['second', 'third']);
          assert.equal(third.events.filter(event => event.controllerBinding === 'session-A').length, 1);
          assert.equal(count(third, 'attempt.reserved'), 3);
          assert.equal(count(third, 'attempt.dispatched'), 3);
        } finally {
          await follow.api.close();
          await reopened.close();
        }
      } finally {
        release.resolve();
        await api.close();
        await store.close();
      }
    });
  }
}

for (const mode of ['two-omissions', 'clarification', 'store-visible', 'store-visible-unconfirmed', 'store-cas', 'deadline-then-stop',
  'no-outcome', 'revoked', 'adapter-not-sent', 'adapter-throws', 'adapter-unknown', 'new-binding']) {
  test('C36R7-T07–T10 ordinary Controller, ' + mode, {timeout: 8000}, async t => {
    const {store, open} = await localStore(t);
    const time = controlledClock();
    const sent = [];
    const authority = createAuthorityGrant({reference: 'fixture-authority', origin: 'user', profileIds: ['primary']});
    let missedAck = false, retryAck = false;
    let opens = 0;
    const closeStarted = Promise.withResolvers();
    const closeReleased = Promise.withResolvers();
    const fake = {
      async describe() { return {providerId: 'fixture', maxConcurrency: 1, capabilities: {}}; },
      async open() { return {opened: ++opens}; },
      invoke(handle, invocation) {
        handle.number = sent.push(invocation);
        if (handle.number === 1 && mode === 'clarification') {
          return Promise.resolve(final(invocation, {finalAssessment: undefined, clarification: {question: 'Which target?'}}));
        }
        if (handle.number !== 2) return Promise.resolve(final(invocation));
        if (mode === 'adapter-throws') throw new Error('Entered the ProviderPort');
        if (mode === 'adapter-not-sent') {
          return Promise.resolve({controllerUntransferredFrom: sent[0].attemptId, dispatchCertainty: 'not_sent', outcome: outcome(invocation.attemptId, {
            terminal: 'failed', diagnostics: [{code: 'DEADLINE_EXCEEDED'}],
          })});
        }
        if (mode === 'adapter-unknown') {
          return Promise.resolve({dispatchCertainty: 'unknown', outcome: outcome(invocation.attemptId, {
            terminal: 'unknown', effect: 'unknown', diagnostics: [{code: 'PROVIDER_DISCONNECTED'}],
          })});
        }
        return Promise.resolve(final(invocation));
      },
      async cancel() {},
      async close(handle) {
        if (handle.opened === 2 && mode === 'deadline-then-stop') {
          closeStarted.resolve();
          await closeReleased.promise;
        }
        if (handle.number === 1 || (handle.number === 2 && mode === 'new-binding')) {
          return {controllerBinding: handle.number === 1 ? 'session-A' : 'session-B'};
        }
      },
    };
    const local = ['two-omissions', 'clarification', 'store-visible', 'store-visible-unconfirmed', 'store-cas', 'deadline-then-stop'].includes(mode);
    const {api} = setup({...time, authority, provider: fake, maxInvocations: 8, invocationTimeoutMs: 1000,
      store: {...store, async commit(id, revision, next, ...args) {
        const event = next.events.at(-1);
        if (next.attempts.length === 2 && event.kind === 'attempt.outcome' && mode === 'store-cas') {
          if (!missedAck) { missedAck = true; return {kind: 'conflict'}; }
          retryAck = true;
        }
        const result = await store.commit(id, revision, next, ...args);
        if (next.attempts.length === 2 && event.kind === 'attempt.dispatched' && mode === 'no-outcome') {
          return {kind: 'unavailable'};
        }
        if (next.attempts.length === 2 && event.kind === 'attempt.dispatched' && mode === 'revoked') authority.revoke();
        if (event?.kind === 'attempt.dispatched' && local && next.attempts.length > 1) time.advance(1001);
        if (next.attempts.length === 2 && event.kind === 'attempt.outcome' &&
            (mode === 'store-visible' || mode === 'store-visible-unconfirmed')) {
          if (!missedAck) { missedAck = true; return {kind: 'unavailable'}; }
          retryAck = true;
          if (mode === 'store-visible-unconfirmed') return {kind: 'unavailable'};
        }
        return result;
      }},
    });
    try {
      const first = await (await api.submit(request())).completion;
      const id = first.operationId;
      if (mode === 'clarification') assert.equal(first.waiting?.kind, 'question');
      const second = await api.resume(id, {...turn('second'),
        ...(mode === 'clarification' && {questionId: first.waiting.questionId})});
      if (mode === 'deadline-then-stop') {
        await closeStarted.promise;
        await api.cancel(id);
        closeReleased.resolve();
      }
      if (mode === 'no-outcome') {
        await assert.rejects(second.completion, {code: 'STORE_UNAVAILABLE'});
        const visible = await store.load(id);
        assert.equal(visible.attempts[1].status, 'dispatched');
        assert.equal(sent.length, 1);
      } else if (mode === 'store-visible-unconfirmed') {
        await assert.rejects(second.completion, {code: 'STORE_UNAVAILABLE'});
        assert.ok(missedAck && retryAck);
        const visible = await store.load(id);
        assert.equal(visible.status, 'active');
        assert.equal(count(visible, 'attempt.outcome'), 2);
        assert.equal(visible.attempts[1].dispatchCertainty, 'not_sent');
        assert.equal(sent.length, 1);
      } else {
        const ended = await second.completion;
        assert.equal(ended.status, mode === 'deadline-then-stop' ? 'cancelled' : mode === 'new-binding' ? 'finished' : 'waiting');
        assert.equal(sent.length, local || mode === 'revoked' ? 1 : 2);
        if (mode === 'revoked') {
          assert.equal(ended.waiting.reason.code, 'REVOKED');
          assert.equal(ended.attempts[1].dispatchCertainty, 'not_sent');
        }
        if (local) {
          assert.equal(ended.attempts[1].dispatchCertainty, 'not_sent');
          const receipt = ended.events.findLast(event => event.kind === 'attempt.outcome');
          assert.equal(receipt.outcome.diagnostics[0].code, 'DEADLINE_EXCEEDED');
          assert.equal(receipt.controllerUntransferredFrom, first.attempts[0].attemptId);
        }
        if (mode === 'store-visible' || mode === 'store-cas') {
          assert.ok(missedAck && retryAck);
          assert.equal(count(ended, 'attempt.outcome'), 2);
        }
      }
      if (mode === 'two-omissions') {
        const third = await (await api.resume(id, turn('third'))).completion;
        assert.equal(third.attempts[2].dispatchCertainty, 'not_sent');
        assert.equal(sent.length, 1);
      }
      await api.close();
      await store.close();
      const reopened = await open();
      const f = setup({store: reopened, provider: fake, idPrefix: 'reopened-', maxInvocations: 8});
      try {
        if (mode === 'store-visible-unconfirmed') {
          const waiting = await (await f.api.resume(id)).completion;
          assert.equal(waiting.waiting.reason.code, 'DEADLINE_EXCEEDED');
          assert.equal(sent.length, 1);
        }
        const result = await (await f.api.resume(id, mode === 'no-outcome' ? undefined : turn('last'))).completion;
        assert.equal(result.status, 'finished');
        assert.equal(sent.at(-1).controllerBinding, local ? 'session-A' : mode === 'new-binding' ? 'session-B' : undefined);
        assert.equal(sent[0].timeoutMs, 1000);
        if (mode === 'clarification') {
          const latest = sent.at(-1);
          for (const ref of ['second', 'last']) {
            const item = latest.context.find(item => item.ref === ref);
            assert.equal(item.value, ref + ' input');
          }
          assert.equal(latest.context.find(item => item.ref === 'request-1').value, undefined);
        }
      } finally {
        await f.api.close();
        await reopened.close();
      }
    } finally {
      await api.close();
      await store.close();
    }
  });
}

for (const holdDispatch of [false, true]) {
  test('C36R7-T06 real 230 ms timer with dispatch ACK ' + (holdDispatch ? 'held' : 'immediate'), {timeout: 8000}, async t => {
    const {store} = await localStore(t);
    const closeStarted = Promise.withResolvers();
    const release = Promise.withResolvers();
    const dispatches = [];
    const sent = [];
    let followWait;
    const provider = {
      async describe() { return {providerId: 'fixture', maxConcurrency: 2, capabilities: {}}; },
      async open() { return {}; },
      async invoke(handle, invocation) {
        handle.first = sent.push(invocation) === 1;
        return final(invocation);
      },
      async cancel() {},
      async close(handle) {
        if (!handle.first) return;
        closeStarted.resolve();
        await release.promise;
        return {controllerBinding: 'session-A'};
      },
    };
    const {api} = setup({
      provider, maxConcurrentInvocations: 2, maxInvocations: 8, invocationTimeoutMs: 230, now: () => performance.now(),
      schedule(ms, expire) {
        if (followWait) {
          followWait = false;
          void delay(40).then(release.resolve);
        }
        const timer = setTimeout(expire, ms);
        return () => clearTimeout(timer);
      },
      store: {...store, async commit(id, revision, next, ...args) {
        const result = await store.commit(id, revision, next, ...args);
        if (next.events.at(-1)?.kind === 'attempt.dispatched') {
          assert.equal(result.kind, 'committed');
          dispatches.push(next.attempts.length);
          if (holdDispatch && next.attempts.length === 2) await delay(300);
        }
        return result;
      }},
    });
    try {
      const first = await api.submit(request());
      const id = first.operation.operationId;
      await closeStarted.promise;
      await api.cancel(id);
      assert.equal((await first.completion).status, 'cancelled');
      followWait = true;
      const second = await (await api.resume(id, turn('second'))).completion;
      assert.deepEqual(dispatches, [1, 2]);
      assert.equal(sent.length, holdDispatch ? 1 : 2);
      if (holdDispatch) {
        assert.equal(second.status, 'waiting');
        assert.equal(second.waiting.reason.code, 'DEADLINE_EXCEEDED');
        assert.equal(second.attempts[1].dispatchCertainty, 'not_sent');
        const third = await (await api.resume(id, turn('third'))).completion;
        assert.equal(third.status, 'finished');
      } else {
        assert.equal(second.status, 'finished');
      }
      assert.equal(sent[1].controllerBinding, 'session-A');
    } finally {
      release.resolve();
      await api.close();
      await store.close();
    }
  });
}

test('C36R10 T08 an unconfirmed restore stays on the original binding after waiting and Store reopen', async t => {
  const {store, open} = await localStore(t);
  let calls = 0;
  const first = setup({
    store, maxInvocations: 6,
    provider: {
      async describe() { return {providerId: 'fixture', maxConcurrency: 1, capabilities: {}}; },
      async open() { return {number: ++calls}; },
      async cancel() {},
      async invoke(handle, invocation, observe) {
        if (handle.number === 1) return final(invocation);
        assert.equal(invocation.controllerBinding, 'session-A');
        const ref = observe({kind: 'host_transport', sourceId: invocation.attemptId, ref: 'restore-refused',
          completeness: 'complete', value: {reason: 'restoration_rejected'}});
        return {dispatchCertainty: 'not_sent', outcome: outcome(invocation.attemptId, {
          terminal: 'failed',
          diagnostics: [{code: 'CONTROLLER_RESTORE_UNCONFIRMED', ref}],
          outputRefs: [{ref, kind: 'output', source: 'host_observed'}],
        })};
      },
      async close(handle) {
        if (handle.number === 1) return {controllerBinding: 'session-A'};
      },
    },
  });
  let id;
  try {
    const started = await (await first.api.submit(request())).completion;
    id = started.operationId;
    const waiting = await (await first.api.resume(id, turn('refused'))).completion;
    assert.equal(waiting.waiting?.reason?.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
    const refusal = waiting.events.findLast(event => event.kind === 'attempt.outcome');
    assert.equal(refusal.controllerUntransferredFrom, started.attempts[0].attemptId);
  } finally {
    await first.api.close();
    await store.close();
  }
  const reopenedStore = await open();
  const reopened = setup({store: reopenedStore, idPrefix: 'reopened-', maxInvocations: 6});
  try {
    const resumed = await (await reopened.api.resume(id, turn('after-release'))).completion;
    assert.equal(resumed.status, 'finished');
    assert.deepEqual(reopened.invocations.map(invocation => invocation.controllerBinding), ['session-A']);
  } finally {
    await reopened.api.close();
    await reopenedStore.close();
  }
});
