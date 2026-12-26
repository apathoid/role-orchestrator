import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, watch } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';
import { applyEvent } from '../../src/core/operation.js';

const peer = fileURLToPath(new URL('../fixtures/c36r7-controller-ownership-peer.js', import.meta.url));
const input = (requestId, text) => ({requestId, content: [{kind: 'text', text}]});
async function readTrace(path) {
  const text = await readFile(path, 'utf8');
  return text.split('\n').slice(0, -1).map(JSON.parse);
}

async function waitForPrompt(directory, trace, signal) {
  const changes = watch(directory, {signal});
  try {
    for (;;) {
      const rows = await readTrace(trace).catch(error => { if (error.code !== 'ENOENT') throw error; return []; });
      if (rows.some(row => row.event === 'prompt')) return;
      await changes.next();
    }
  } finally {
    await changes.return();
  }
}

for (const mode of ['resume', 'load', 'fallback', 'conflict']) {
  const title = mode === 'conflict' ? 'C36R8-T27 SDK starts a new session after a contradictory receipt and reopen' :
    'C36R7-T13 ACP SDK receives only due input after reopen, negotiated ' + mode;
  test(title, {timeout: 10000}, async t => {
    const root = await mkdtemp(join(tmpdir(), 'ro-r7-session-sdk-'));
    t.after(() => rm(root, {recursive: true, force: true}));
    const trace = join(root, 'trace');
    const directory = join(root, 'store');
    await mkdir(directory);
    const store = createLocalStateStore(directory);
    await store.open();
    let now = 0;
    const provider = createAcpProvider({providerId: 'fixture', configuration: {
      controllerIntent: 'text', launch: {command: process.execPath, args: [peer, trace, mode]},
    }});
    const {api} = setup({provider, maxInvocations: 5, invocationTimeoutMs: 1000, now: () => now,
      schedule: () => () => {},
      store: {...store, async commit(id, revision, state, ...args) {
        const result = await store.commit(id, revision, state, ...args);
        if (state.attempts.length === 2 && state.events.at(-1)?.kind === 'attempt.dispatched') now += 1001;
        return result;
      }},
    });
    const watchStop = new AbortController();
    try {
      const stopped = await api.submit(request({...input('request-1', 'first-input-r7-marker'), text: undefined}));
      await Promise.race([
        waitForPrompt(root, trace, AbortSignal.any([watchStop.signal, AbortSignal.timeout(5000)])),
        stopped.completion.then(state => assert.fail('Initial prompt ended before Stop: ' + JSON.stringify(state.waiting))),
      ]);
      const id = stopped.operation.operationId;
      await api.cancel(id);
      const cancelled = await stopped.completion;
      assert.equal(cancelled.status, 'cancelled');
      assert.equal(cancelled.events.some(event => event.kind === 'controller.responded'), false);
      const first = await readTrace(trace);
      const sessionId = first[0].sessionId;
      assert.deepEqual(first, [
        {event: 'new', sessionId}, {event: 'prompt', sessionId, markers: [1, 0, 0]},
        {event: 'cancel', sessionId}, {event: 'close', sessionId},
      ]);
      const skipped = await (await api.resume(id, input('second', 'second-input-r7-marker'))).completion;
      assert.equal(skipped.status, 'waiting');
      assert.equal(skipped.waiting.reason.code, 'DEADLINE_EXCEEDED');
      assert.equal(skipped.attempts[1].dispatchCertainty, 'not_sent');
      assert.equal(skipped.events.filter(event => event.kind === 'attempt.dispatched').length, 2);
      assert.deepEqual(await readTrace(trace), first);
      if (mode === 'conflict') {
        // A controlled late report tests recovery of an accepted discrepancy.
        const report = applyEvent(skipped, {kind: 'attempt.outcome', eventId: 'injected-conflict',
          operationId: id, receivedAt: now, dispatchCertainty: 'sent', late: true,
          outcome: outcome(skipped.attempts[1].attemptId, {effect: 'confirmed'})});
        assert.equal(report.kind, 'applied');
        assert.equal(report.diagnostic.eventName, 'attempt.outcome_discrepancy');
        assert.equal((await store.commit(id, skipped.revision, report.state)).kind, 'committed');
      }
      await api.close();
      await store.close();

      const reopened = createLocalStateStore(directory);
      await reopened.open();
      const after = setup({store: reopened, provider, idPrefix: 'reopened-', maxInvocations: 5});
      try {
        const continued = await (await after.api.resume(id, input('third', 'third-input-r7-marker'))).completion;
        assert.equal(continued.status, 'finished', JSON.stringify(continued.waiting));
        assert.equal(continued.assessment.answer, 'continued');
        const later = (await readTrace(trace)).slice(first.length);
        if (mode === 'conflict') {
          assert.deepEqual(later.map(row => row.event), ['new', 'prompt', 'close']);
          assert.notEqual(later[0].sessionId, sessionId);
          assert.ok(later.every(row => row.sessionId === later[0].sessionId));
        } else if (mode === 'fallback') {
          const fresh = later[1]?.sessionId;
          assert.notEqual(fresh, sessionId);
          assert.deepEqual(later, [
            {event: 'resume', sessionId}, {event: 'new', sessionId: fresh},
            {event: 'prompt', sessionId: fresh, markers: [0, 1, 1]}, {event: 'close', sessionId: fresh},
          ]);
        } else {
          assert.deepEqual(later, [
            {event: mode, sessionId}, {event: 'prompt', sessionId, markers: [0, 1, 1]}, {event: 'close', sessionId},
          ]);
        }
      } finally {
        await after.api.close();
        await reopened.close();
      }
    } finally {
      watchStop.abort();
      await api.close();
      await store.close();
    }
  });
}
