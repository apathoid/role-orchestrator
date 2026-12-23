import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { client, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { operationRequestId } from '../../src/hosts/acp-history.js';
import { serveAcp } from '../../src/hosts/acp.js';
import { setup, final } from '../fixtures/application.js';
import { assessment } from '../fixtures/core.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';

const a = methods.agent;
const c = methods.client;
const prompt = (agent, sessionId, text, _meta) =>
  agent.request(a.session.prompt, { sessionId, prompt: [{ type: 'text', text }], ...(_meta && { _meta }) });
const texts = messages => messages.map(message => message.update)
  .filter(update => update.sessionUpdate === 'agent_message_chunk' || update.sessionUpdate === 'user_message_chunk')
  .map(update => update.content?.text ?? '').join('');

const kinds = [
  { kind: 'final', boundary: 'operation.finished', accepted: 'Accepted final answer 🧪', later: 'Later continuation answer' },
  { kind: 'question', boundary: 'operation.waiting', accepted: 'Which option should be used?', later: 'Later clarifying question?' },
];

const reply = (kind, text) => invocation => kind.kind === 'final'
  ? final(invocation, { finalAssessment: assessment({ author: 'primary', overall: 'complete', answer: text }) })
  : final(invocation, { finalAssessment: undefined, clarification: { question: text } });

const settings = async () => ({
  controllerProfile: { current: 'primary', options: [{ id: 'primary', name: 'Primary' }] },
  overrides: {},
});

/**
 * Real ACP Host over the real scoped Store. Fault modes stop only at a
 * successful-write boundary without sleep or fabricated states:
 *   a - controller.responded commit refused before publication
 *   b - operation.finished/operation.waiting commit refused before publication
 *   c - operation.finished/operation.waiting commit published, ACK withheld
 *   normal - no injection
 */
async function createLink({ directory, cwd, kind, idPrefix, mode, sessionId, accepted, later, beforeReply, afterBoundary, configureApi, outgoing }) {
  const store = createOperationStateStore(directory);
  await store.open();
  let fail = mode !== 'normal';
  let injected = false;
  const counters={loads:0,lists:0,commits:0,providerCalls:0};
  const wrapped = {
    ...store,
    async load(...args){counters.loads++;return store.load(...args);},
    async list(...args){counters.lists++;return store.list(...args);},
    async commit(id, revision, next, payloads) {
      counters.commits++;
      if (fail) {
        const last = next.events.at(-1)?.kind;
        if (mode === 'a' && last === 'controller.responded') return { kind: 'unavailable' };
        if ((mode === 'b' || mode === 'c') && last === kind.boundary) {
          if (mode === 'c' && !injected) {
            injected = true;
            const written = await store.commit(id, revision, next, payloads);
            if (written.kind !== 'committed') return written;
            return { kind: 'unavailable' };
          }
          return { kind: 'unavailable' };
        }
      }
      const result=await store.commit(id, revision, next, payloads);
      if(result.kind==='committed'&&next.events.at(-1)?.kind===kind.boundary)await afterBoundary?.(next);
      return result;
    },
  };
  let calls = 0;
  const fx = setup({
    store: wrapped, idPrefix, maxInvocations: 4, invocationTimeoutMs: 10000,
    async respond(invocation) {
      counters.providerCalls++;
      const answer = calls++ === 0 ? accepted : later;
      await beforeReply?.(invocation);
      return reply(kind, answer)(invocation);
    },
  });
  const api = { ...fx.api, configurationRef: 'test-config', settings };
  configureApi?.(api);
  const out = new TransformStream(outgoing);
  const input = new TransformStream();
  const messages = [];
  const host = serveAcp(api, directory, ndJsonStream(out.writable, input.readable), 'compact', 'inline');
  const remote = client()
    .onNotification(c.session.update, ({ params }) => messages.push(params))
    .connect(ndJsonStream(input.writable, out.readable));
  let closing;
  const link = {
    fx, messages, remote, counters,
    setFail(value) { fail = value; },
    close() {
      if (closing) return closing;
      remote.close();
      host.connection.close();
      closing = (async () => {
        await Promise.all([fx.api.close(), host.drain()]);
        await Promise.allSettled([remote.closed, host.connection.closed]);
        await store.close();
      })();
      return closing;
    },
  };
  await remote.agent.request(a.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
  if (sessionId) await remote.agent.request(a.session.load, { sessionId, cwd, mcpServers: [] });
  return link;
}

async function withScenario(checkpoint, kind, entry, run) {
  return withOwnedRun('C35R6-' + checkpoint + '-' + kind.kind + '-' + entry, async cwd => {
    const directory = join(cwd, 'state');
    const links = [];
    const open = async options => {
      const link = await createLink({
        directory, cwd, kind, accepted: kind.accepted, later: kind.later, ...options,
      });
      links.push(link);
      return link;
    };
    const readJournal = async sessionId =>
      JSON.parse(await readFile(join(directory, 'sessions-v2', sessionId, 'journal.json'), 'utf8'));
    const loadState = async operationId => {
      const reader = createOperationStateStore(directory);
      await reader.open();
      try { return await reader.load(operationId); } finally { await reader.close(); }
    };
    try {
      const first = await open({ idPrefix: 'seed-', mode: checkpoint === 'd' ? 'normal' : checkpoint });
      const { sessionId } = await first.remote.agent.request(a.session.new, { cwd, mcpServers: [] });
      const outcome = await prompt(first.remote.agent, sessionId, 'initial input',
        { roleOrchestrator: { requestId: 'old' } }).then(value => ({ value }), error => ({ error }));
      if (checkpoint === 'd') {
        assert.equal(outcome.error, undefined, String(outcome.error));
        assert.equal(outcome.value.stopReason, 'end_turn');
        assert.ok(texts(first.messages).includes(kind.accepted), texts(first.messages));
      } else {
        assert.ok(outcome.error, 'Expected the injected Store refusal');
        assert.equal(outcome.error.data?.code, 'STORE_UNAVAILABLE', String(outcome.error));
      }
      const journal = await readJournal(sessionId);
      assert.equal(journal.requests.length, 1);
      assert.equal(journal.requests[0].requestId, 'old');
      if (checkpoint !== 'd') assert.equal(journal.requests[0].responseEventId, undefined);
      const operationId = journal.requests[0].operationId;
      assert.equal(typeof operationId, 'string');
      const prefix = await loadState(operationId);
      assert.equal(prefix.request.requestId,operationRequestId(sessionId,'old'));
      const responded = prefix.events.filter(event => event.kind === 'controller.responded');
      const boundaryEvent = prefix.events.find(event => event.kind === kind.boundary);
      if (checkpoint === 'a') {
        assert.equal(prefix.status, 'active');
        assert.equal(responded.length, 0);
        assert.equal(prefix.events.some(event => event.kind === 'operation.finished' || event.kind === 'operation.waiting'), false);
      } else if (checkpoint === 'b') {
        assert.equal(prefix.status, 'active');
        assert.equal(responded.length, 1);
        assert.equal(prefix.events.some(event => event.kind === 'operation.finished' || event.kind === 'operation.waiting'), false);
      } else {
        assert.equal(prefix.status, kind.kind === 'final' ? 'finished' : 'waiting');
        assert.equal(responded.length, 1);
        assert.equal(prefix.events.filter(event => event.kind === kind.boundary).length, 1);
        assert.ok(boundaryEvent);
        if (kind.kind === 'final') assert.equal(prefix.assessment.answer, kind.accepted);
        else {
          assert.equal(prefix.waiting.kind, 'question');
          assert.equal(prefix.waiting.question, kind.accepted);
          assert.equal(typeof prefix.waiting.questionId, 'string');
          assert.ok(prefix.waiting.questionId.length > 0);
        }
        if (checkpoint === 'c') assert.equal(journal.requests[0].responseEventId, undefined);
        else assert.equal(journal.requests[0].responseEventId, boundaryEvent.eventId);
      }
      if (responded.length) {
        if (kind.kind === 'final') assert.equal(responded[0].decision.finalAssessment.answer, kind.accepted);
        else assert.equal(responded[0].decision.clarification.question, kind.accepted);
      }
      const context = {
        first, sessionId, operationId, journal, prefix, responded, boundaryEvent,
        acceptedDecision: responded[0]?.decision, readJournal, loadState, cwd, directory, open, kind, checkpoint,
      };
      if (checkpoint !== 'd') first.setFail(false);
      await run(context);
    } finally {
      await Promise.allSettled(links.map(link => link.close()));
    }
  });
}

async function loadBranch({ first, open, sessionId, operationId, journal, prefix, readJournal, loadState, kind, checkpoint }) {
  await first.close();
  const loaded = await open({ idPrefix: 'load-', mode: 'normal', sessionId });
  const replay = texts(loaded.messages);
  assert.equal(loaded.fx.invocations.length, 0);
  assert.ok(replay.includes('initial input'), replay);
  if (checkpoint === 'a' || checkpoint === 'b') {
    assert.ok(replay.includes('Historical response boundary unavailable; no answer inferred for this request'), replay);
    assert.equal(replay.includes(kind.accepted), false);
  } else {
    assert.ok(replay.includes(kind.accepted), replay);
    assert.equal(replay.includes('Historical response boundary unavailable; no answer inferred for this request'), false);
  }
  assert.deepEqual(await loadState(operationId), prefix);
  assert.deepEqual(await readJournal(sessionId), journal);
  assert.equal(loaded.fx.invocations.length, 0);
}

async function redeliveryBranch({ first, open, sessionId, operationId, journal, prefix, readJournal, loadState, kind, checkpoint }) {
  await first.close();
  const loaded = await open({ idPrefix: 'redeliver-', mode: 'normal', sessionId });
  assert.equal(loaded.fx.invocations.length, 0);
  const mark = loaded.messages.length;
  const response = await prompt(loaded.remote.agent, sessionId, 'initial input',
    { roleOrchestrator: { requestId: 'old' } });
  const emitted = texts(loaded.messages.slice(mark));
  if (checkpoint === 'a' || checkpoint === 'b') {
    assert.equal(response.stopReason, 'refusal');
    assert.ok(emitted.includes('Historical response boundary unavailable; original work was not replayed'), emitted);
    assert.equal(emitted.includes(kind.accepted), false);
  } else {
    assert.equal(response.stopReason, 'end_turn');
    assert.ok(emitted.includes(kind.accepted), emitted);
  }
  assert.equal(loaded.fx.invocations.length, 0);
  assert.deepEqual(await loadState(operationId), prefix);
  const expected = structuredClone(journal);
  if (checkpoint === 'c') {
    expected.requests[0].responseEventId = prefix.events.find(event => event.kind === kind.boundary).eventId;
    assert.equal((await prompt(loaded.remote.agent, sessionId, 'initial input', exact)).stopReason, 'end_turn');
  }
  assert.deepEqual(await readJournal(sessionId), expected);
}

async function promptBranch({ first, sessionId, operationId, journal, prefix, readJournal, loadState, kind, checkpoint, acceptedDecision }) {
  const mark = first.messages.length;
  // Ordinary Zed prompt: no Role Orchestrator service metadata, so the
  // unstable transport id cannot participate in request identity.
  const response = await prompt(first.remote.agent, sessionId, 'next user input');
  assert.equal(response.stopReason, 'end_turn');
  const emitted = texts(first.messages.slice(mark));
  assert.ok(emitted.includes(kind.later), emitted);
  assert.equal(emitted.includes(kind.accepted), false);
  assert.equal(first.fx.invocations.length, 2);
  const journalAfter = await readJournal(sessionId);
  assert.equal(journalAfter.requests.length, 2);
  assert.equal(journalAfter.requests[0].requestId, 'old');
  assert.notEqual(journalAfter.requests[1].requestId, 'old');
  assert.equal(journalAfter.requests[0].operationId, operationId);
  assert.equal(journalAfter.requests[0].responseEventId, journal.requests[0].responseEventId);
  assert.equal(journalAfter.requests[1].operationId, operationId);
  assert.equal(journalAfter.requests[1].targetOperationId, operationId);
  const state = await loadState(operationId);
  const lastBoundary = state.events.findLast(event => event.kind === kind.boundary);
  assert.ok(lastBoundary);
  assert.equal(journalAfter.requests[1].responseEventId, lastBoundary.eventId);
  assert.equal(state.generation, prefix.generation + 1);
  assert.equal(state.events.filter(event => event.kind === 'operation.continued').length, 1);
  const responded = state.events.filter(event => event.kind === 'controller.responded');
  if (checkpoint === 'a') {
    assert.equal(responded.length, 1);
    assert.equal(hasAcceptedOutcome(state, kind), false);
  } else {
    assert.equal(responded.length, 2);
    assert.deepEqual(responded[0].decision, acceptedDecision);
  }
  if (kind.kind === 'final') {
    assert.equal(state.status, 'finished');
    assert.equal(state.assessment.answer, kind.later);
    const finished = state.events.filter(event => event.kind === 'operation.finished');
    assert.equal(finished.length, checkpoint === 'c' || checkpoint === 'd' ? 2 : 1);
  } else {
    assert.equal(state.status, 'waiting');
    assert.equal(state.waiting.kind, 'question');
    assert.equal(state.waiting.question, kind.later);
    assert.equal(typeof state.waiting.questionId, 'string');
    assert.ok(state.waiting.questionId.length > 0);
    const waiting = state.events.filter(event => event.kind === 'operation.waiting');
    assert.equal(waiting.length, checkpoint === 'c' || checkpoint === 'd' ? 2 : 1);
    if (checkpoint === 'c' || checkpoint === 'd') assert.notEqual(state.waiting.questionId, prefix.waiting.questionId);
  }
  const cancelled = state.events.find(event => event.kind === 'operation.cancelled');
  if (checkpoint === 'a' || checkpoint === 'b') {
    assert.equal(cancelled?.source, 'orphaned');
    assert.ok(state.events.findIndex(event => event.kind === 'operation.continued') > state.events.indexOf(cancelled));
  } else {
    assert.equal(cancelled, undefined);
  }
}

async function resumeBranch({ first, operationId, prefix, directory, kind, checkpoint, acceptedDecision }) {
  await first.close();
  const store = createOperationStateStore(directory);
  await store.open();
  const fx = setup({
    store, idPrefix: 'resume-', maxInvocations: 4, invocationTimeoutMs: 10000,
    respond(invocation) { return reply(kind, kind.later)(invocation); },
  });
  try {
    const submission = await fx.api.resume(operationId);
    const resumed = await submission.completion;
    if (checkpoint === 'a') {
      assert.equal(fx.invocations.length, 1);
      assert.equal(resumed.status, kind.kind === 'final' ? 'finished' : 'waiting');
      assert.equal(resumed.events.filter(event => event.kind === 'operation.recovered').length, 1);
      assert.equal(resumed.generation, prefix.generation + 1);
      assert.equal(resumed.events.filter(event => event.kind === 'controller.responded').length, 1);
      assert.equal(hasAcceptedOutcome(resumed, kind), false);
      if (kind.kind === 'final') assert.equal(resumed.assessment.answer, kind.later);
      else {
        assert.equal(resumed.waiting.kind, 'question');
        assert.equal(resumed.waiting.question, kind.later);
      }
    } else if (checkpoint === 'b') {
      assert.equal(fx.invocations.length, 0);
      assert.equal(resumed.generation, prefix.generation);
      assert.deepEqual(resumed.events.slice(0, prefix.events.length), prefix.events);
      assert.equal(resumed.events.length, prefix.events.length + 1);
      assert.equal(resumed.events.filter(event => event.kind === 'controller.responded').length, 1);
      if (kind.kind === 'final') {
        assert.equal(resumed.status, 'finished');
        assert.deepEqual(resumed.assessment, acceptedDecision.finalAssessment);
        const finished = resumed.events.find(event => event.kind === 'operation.finished');
        assert.equal(finished.sourceDecisionId, acceptedDecision.decisionId);
        assert.equal(resumed.events.some(event => event.kind === 'operation.waiting'), false);
      } else {
        assert.equal(resumed.status, 'waiting');
        assert.equal(resumed.waiting.kind, 'question');
        assert.equal(resumed.waiting.question, kind.accepted);
        assert.equal(typeof resumed.waiting.questionId, 'string');
        assert.ok(resumed.waiting.questionId.length > 0);
        assert.equal(resumed.events.some(event => event.kind === 'operation.finished'), false);
        const waiting = resumed.events.find(event => event.kind === 'operation.waiting');
        assert.equal(waiting.waiting.questionId, resumed.waiting.questionId);
      }
    } else {
      assert.equal(fx.invocations.length, 0);
      assert.deepEqual(resumed, prefix);
      assert.equal(resumed.generation, prefix.generation);
      if (kind.kind === 'question') assert.equal(resumed.waiting.questionId, prefix.waiting.questionId);
    }
  } finally {
    await fx.api.close();
    await store.close();
  }
}

// Raw provider attempt observations may retain rendered model output; only
// an accepted Decision, Assessment or question is authoritative.
const hasAcceptedOutcome = (state, kind) =>
  state.assessment?.answer === kind.accepted ||
  state.waiting?.question === kind.accepted ||
  state.events.some(event =>
    (event.kind === 'controller.responded' &&
      (event.decision.finalAssessment?.answer === kind.accepted ||
        event.decision.clarification?.question === kind.accepted)) ||
    (event.kind === 'operation.finished' && event.assessment?.answer === kind.accepted) ||
    (event.kind === 'operation.waiting' && event.waiting?.question === kind.accepted));

async function multiTurnAttributionBranch(context) {
  const { first, sessionId, readJournal, open, kind, checkpoint, boundaryEvent } = context;
  await promptBranch(context);
  const afterContinuation = await readJournal(sessionId);
  assert.equal(afterContinuation.requests.length, 2);
  const secondId = afterContinuation.requests[1].requestId;
  await first.close();
  const loaded = await open({ idPrefix: 'later-', mode: 'normal', sessionId });
  const replay = texts(loaded.messages);
  assert.ok(replay.includes(kind.accepted), replay);
  assert.ok(replay.includes(kind.later), replay);
  assert.equal(loaded.fx.invocations.length, 0);
  const firstMark = loaded.messages.length;
  const firstReply = await prompt(loaded.remote.agent, sessionId, 'initial input',
    { roleOrchestrator: { requestId: 'old' } });
  assert.equal(firstReply.stopReason, 'end_turn');
  const firstEmitted = texts(loaded.messages.slice(firstMark));
  assert.ok(firstEmitted.includes(kind.accepted), firstEmitted);
  assert.equal(firstEmitted.includes(kind.later), false);
  const secondMark = loaded.messages.length;
  const secondReply = await prompt(loaded.remote.agent, sessionId, 'next user input',
    { roleOrchestrator: { requestId: secondId } });
  assert.equal(secondReply.stopReason, 'end_turn');
  const secondEmitted = texts(loaded.messages.slice(secondMark));
  assert.ok(secondEmitted.includes(kind.later), secondEmitted);
  assert.equal(secondEmitted.includes(kind.accepted), false);
  assert.equal(loaded.fx.invocations.length, 0);
  if (checkpoint === 'c') afterContinuation.requests[0].responseEventId = boundaryEvent.eventId;
  assert.deepEqual(await readJournal(sessionId), afterContinuation);
}

for (const checkpoint of ['a', 'b', 'c', 'd']) {
  for (const kind of kinds) {
    test('C35-R6.3 checkpoint ' + checkpoint + ' ' + kind.kind + ' session/load is passive and bounded', { timeout: 30000 }, () =>
      withScenario(checkpoint, kind, 'load', loadBranch));
    test('C35-R6.3 checkpoint ' + checkpoint + ' ' + kind.kind + ' exact redelivery preserves request identity', { timeout: 30000 }, () =>
      withScenario(checkpoint, kind, 'redelivery', redeliveryBranch));
    test('C35-R6.3 checkpoint ' + checkpoint + ' ' + kind.kind + ' ordinary Zed prompt has no invented answer or replay', { timeout: 30000 }, () =>
      withScenario(checkpoint, kind, 'prompt', promptBranch));
    test('C35-R6.3 checkpoint ' + checkpoint + ' ' + kind.kind + ' technical resume observes the accepted boundary', { timeout: 30000 }, () =>
      withScenario(checkpoint, kind, 'resume', resumeBranch));
  }
}

for (const kind of kinds) {
  test('C35-R6.3 fixed boundary ' + kind.kind + ' keeps exact attribution after a later continuation', { timeout: 30000 }, () =>
    withScenario('d', kind, 'multi-turn', multiTurnAttributionBranch));
}

const exact = { roleOrchestrator: { requestId: 'old' } };

for (const checkpoint of ['b', 'c', 'd']) {
  test('C35-R7.1 ' + checkpoint + ' redelivery survives administrative cancellation and reopen', { timeout: 30000 }, () =>
    withScenario(checkpoint, kinds[1], 'cancel-after-reply', async context => {
      const { first, open, sessionId, operationId, journal, readJournal, loadState, kind } = context;
      if (checkpoint === 'b') await resumeBranch(context);
      await first.close();
      const receiver = await open({ idPrefix: 'receiver-', mode: 'normal', sessionId });
      assert.ok(texts(receiver.messages).includes(kind.accepted));
      assert.deepEqual(await readJournal(sessionId), journal);
      const waiting = await loadState(operationId);
      const eventId = waiting.events.find(event => event.kind === 'operation.waiting').eventId;
      const mark = receiver.messages.length;
      assert.equal((await prompt(receiver.remote.agent, sessionId, 'initial input', exact)).stopReason, 'end_turn');
      assert.ok(texts(receiver.messages.slice(mark)).includes(kind.accepted));
      assert.deepEqual(await loadState(operationId), waiting);

      const cancelled = await receiver.fx.api.cancel(operationId);
      assert.equal(cancelled.status, 'cancelled');
      assert.equal(cancelled.events.at(-1).kind, 'operation.cancelled');
      await receiver.close();
      const reopened = await open({ idPrefix: 'reopened-', mode: 'normal', sessionId });
      assert.ok(texts(reopened.messages).includes(kind.accepted));
      const afterLoad = reopened.messages.length;
      assert.equal((await prompt(reopened.remote.agent, sessionId, 'initial input', exact)).stopReason, 'end_turn');
      assert.ok(texts(reopened.messages.slice(afterLoad)).includes(kind.accepted));
      const expected = structuredClone(journal);
      expected.requests[0].responseEventId = eventId;
      assert.deepEqual(await readJournal(sessionId), expected);
      assert.deepEqual(await loadState(operationId), cancelled);
      assert.equal(receiver.fx.invocations.length + reopened.fx.invocations.length, 0);
    }));
}

for (const kind of kinds) {
  for (const order of ['owner first', 'reader first', 'newer turn', 'stop during refresh', 'disconnect during refresh', 'failed refresh']) {
    const ownerFirst = order !== 'reader first';
    const baseline=process.env.RO_C35R7_MEASURE==='baseline';
    test('C35-R7.2 stale authorized read (' + kind.kind + ', ' + order + ')', { timeout: 30000 }, () =>
      withOwnedRun('C35R7-stale-read', async cwd => {
        const directory = join(cwd, 'state');
        const ownerEntered = Promise.withResolvers(), ownerRelease = Promise.withResolvers();
        const readerEntered = Promise.withResolvers(), readerRelease = Promise.withResolvers();
        const refreshing = Promise.withResolvers(), refreshRelease = Promise.withResolvers();
        let armed = false, reads = 0, pending, duplicate;
        const common = { directory, cwd, kind, accepted: kind.accepted, later: kind.later, mode: 'normal' };
        const owner = await createLink({ ...common, idPrefix: 'owner-', async beforeReply() {
          ownerEntered.resolve();
          await ownerRelease.promise;
        } });
        let reader;
        try {
          const { sessionId } = await owner.remote.agent.request(a.session.new, { cwd, mcpServers: [] });
          pending = prompt(owner.remote.agent, sessionId, 'initial input', exact);
          void pending.catch(() => {});
          await ownerEntered.promise;
          // Provider entry can precede the outer session membership write.
          // Start the stale-read race after that association is visible,
          // while ownerRelease still holds the Operation before its reply.
          const journalPath = join(directory, 'sessions-v2', sessionId, 'journal.json');
          const membershipDeadline = AbortSignal.timeout(5000);
          while (!JSON.parse(await readFile(journalPath, 'utf8')).requests[0]?.operationId)
            await delay(5, undefined, { signal: membershipDeadline });
          reader = await createLink({ ...common, idPrefix: 'reader-', sessionId, configureApi(api) {
            const findRequest = api.findRequest;
            api.findRequest = async (...args) => {
              const reading=armed?++reads:0;
              if (reading === 2) {
                refreshing.resolve();
                await refreshRelease.promise;
                if (order === 'failed refresh')
                  throw Object.assign(new Error('synthetic unavailable refresh'), { code: 'STORE_UNAVAILABLE' });
              }
              const snapshot = await findRequest(...args);
              if (reading === 1) {
                try {
                  assert.equal(snapshot.status, 'active');
                  assert.equal(snapshot.events.some(event => event.kind === kind.boundary), false);
                } finally { readerEntered.resolve(); }
                await readerRelease.promise;
              }
              return snapshot;
            };
          } });
          const mark = reader.messages.length;
          armed = true;
          duplicate = prompt(reader.remote.agent, sessionId, 'initial input', exact);
          void duplicate.catch(() => {});
          await readerEntered.promise;
          if (ownerFirst) {
            ownerRelease.resolve();
            assert.equal((await pending).stopReason, 'end_turn');
            const journal = JSON.parse(await readFile(join(directory, 'sessions-v2', sessionId, 'journal.json'), 'utf8'));
            assert.equal(typeof journal.requests[0].responseEventId, 'string');
          }
          readerRelease.resolve();
          if (ownerFirst && !baseline) {
            await refreshing.promise;
            if (order === 'newer turn')
              assert.equal((await prompt(owner.remote.agent,sessionId,'later input')).stopReason,'end_turn');
            if (order === 'disconnect during refresh')void reader.close();
            if (order === 'stop during refresh') {
              await reader.remote.agent.notify(a.session.cancel,{sessionId});
              await reader.remote.agent.request(a.session.setConfigOption,
                {sessionId,configId:'controllerProfile',value:'primary'});
            }
          }
          refreshRelease.resolve();
          const delivers = ownerFirst && !baseline && !['stop during refresh','disconnect during refresh','failed refresh'].includes(order);
          if(order==='failed refresh')await assert.rejects(duplicate,error=>error.data?.code==='STORE_UNAVAILABLE');
          else if(order==='disconnect during refresh')await assert.rejects(duplicate);
          else{
            const response=await duplicate;
            if(process.env.RO_C35R7_MEASURE&&order==='owner first')
              console.log('C35R7_COST '+JSON.stringify({case:'race '+kind.kind,stopReason:response.stopReason,readings:reads,
                providerCalls:reader.fx.invocations.length,commits:reader.counters.commits}));
            assert.equal(response.stopReason, delivers?'end_turn':baseline||order==='reader first'?'refusal':'cancelled');
          }
          assert.equal(reads, ownerFirst&&!baseline ? 2 : 1);
          const emitted=texts(reader.messages.slice(mark));
          assert.equal(emitted.includes(kind.accepted), delivers);
          assert.equal(emitted.includes(kind.later), false);
          ownerRelease.resolve();
          assert.equal((await pending).stopReason, 'end_turn');
          assert.equal(owner.fx.invocations.length, order==='newer turn'?2:1);
          assert.equal(reader.fx.invocations.length, 0);
        } finally {
          readerRelease.resolve();
          ownerRelease.resolve();
          refreshRelease.resolve();
          await Promise.allSettled([pending, duplicate]);
          await Promise.allSettled([reader?.close(), owner.close()]);
        }
      }));
  }
}

test('C35-R7.1 recovered Assessment is attributed to the old generation after a new answer', { timeout: 30000 }, () =>
  withScenario('c', kinds[0], 'multi-turn', multiTurnAttributionBranch));

test('C35-R7.1 cancellation before the first replay leaves the question boundary ambiguous', { timeout: 30000 }, () =>
  withScenario('c', kinds[1], 'cancel-before-reply', async ({ first, sessionId, operationId, journal, readJournal, loadState }) => {
    const cancelled = await first.fx.api.cancel(operationId);
    const mark = first.messages.length;
    const result = await prompt(first.remote.agent, sessionId, 'initial input', exact);
    assert.equal(result.stopReason, 'refusal');
    assert.match(texts(first.messages.slice(mark)), /Historical response boundary unavailable/);
    assert.deepEqual(await readJournal(sessionId), journal);
    assert.deepEqual(await loadState(operationId), cancelled);
    assert.equal(first.fx.invocations.length, 1);
  }));

for (const path of ['same connection', 'load', 'redelivery']) {
  test('C35-R7.3 question correlation follows durable waiting after ' + path, { timeout: 30000 }, () =>
    withScenario('c', kinds[1], path, async ({ first, open, sessionId, operationId, prefix, readJournal, loadState, kind }) => {
      let link = first;
      assert.equal(texts(first.messages).includes(kind.accepted), false);
      if (path === 'load') {
        await first.close();
        link = await open({ idPrefix: 'visibility-', mode: 'normal', sessionId, accepted: kind.later });
      } else if (path === 'redelivery') {
        const response = await prompt(first.remote.agent, sessionId, 'initial input', exact);
        assert.equal(response.stopReason, 'end_turn');
        assert.equal(first.fx.invocations.length, 1);
      }
      assert.equal(texts(link.messages).includes(kind.accepted), path !== 'same connection');
      const count = link.fx.invocations.length;
      assert.equal((await prompt(link.remote.agent, sessionId, 'да')).stopReason, 'end_turn');
      assert.equal(link.fx.invocations.length, count + 1);
      const journal = await readJournal(sessionId);
      assert.equal(journal.requests.length, 2);
      assert.equal(journal.requests[1].questionId, prefix.waiting.questionId);
      const state = await loadState(operationId);
      const continuations = state.events.filter(event => event.kind === 'operation.continued');
      assert.equal(continuations.length, 1);
      assert.equal(continuations[0].input.questionId, prefix.waiting.questionId);
      assert.equal(continuations[0].input.text, 'да');
      assert.equal(state.authorityRef, prefix.authorityRef);
      assert.equal(state.generation, prefix.generation + 1);
    }));
}

for (const fault of ['before rename', 'after rename', 'disconnect after rename']) {
  test('C35-R7.1 boundary publication ' + fault, { timeout: 30000 }, () =>
    withScenario('c', kinds[1], fault, async ({ first, open, sessionId, operationId, directory, journal, prefix, readJournal, loadState, kind }) => {
      const {default:fs}=await import('node:fs');
      const {syncBuiltinESMExports}=await import('node:module');
      const originalRename=fs.promises.rename, originalOpen=fs.promises.open;
      const file=join(directory,'sessions-v2',sessionId,'journal.json');
      const boundary=prefix.events.find(event=>event.kind===kind.boundary);
      let injected=false, failSync=false, close;
      fs.promises.rename=async(from,to)=>{
        if(String(to)===file&&!injected){
          const next=JSON.parse(await readFile(from,'utf8'));
          if(next.requests[0].responseEventId===boundary.eventId){
            injected=true;
            if(fault==='before rename')throw Object.assign(new Error('synthetic rename failure'),{code:'EIO'});
            await originalRename(from,to);
            if(fault==='disconnect after rename')close=first.close();
            else failSync=true;
            return;
          }
        }
        return originalRename(from,to);
      };
      fs.promises.open=async(path,...args)=>{
        const handle=await originalOpen(path,...args);
        if(String(path)===join(directory,'sessions-v2',sessionId)&&failSync){
          handle.sync=async()=>{
            failSync=false;
            throw Object.assign(new Error('synthetic directory sync failure'),{code:'EIO'});
          };
        }
        return handle;
      };
      syncBuiltinESMExports();
      try{
        const pending=prompt(first.remote.agent,sessionId,'initial input',exact);
        if(fault==='disconnect after rename')await assert.rejects(pending);
        else await assert.rejects(pending,error=>error.data?.code==='STORE_UNAVAILABLE');
        assert.equal(injected,true);
        assert.equal(texts(first.messages).includes(kind.accepted),false);
      }finally{
        fs.promises.rename=originalRename;
        fs.promises.open=originalOpen;
        syncBuiltinESMExports();
        await close;
      }
      const expected=structuredClone(journal);
      if(fault!=='before rename')expected.requests[0].responseEventId=boundary.eventId;
      assert.deepEqual(await readJournal(sessionId),expected);
      const receiver=await open({idPrefix:'fault-retry-',mode:'normal',sessionId});
      const mark=receiver.messages.length;
      assert.equal((await prompt(receiver.remote.agent,sessionId,'initial input',exact)).stopReason,'end_turn');
      assert.ok(texts(receiver.messages.slice(mark)).includes(kind.accepted));
      expected.requests[0].responseEventId=boundary.eventId;
      assert.deepEqual(await readJournal(sessionId),expected);
      assert.deepEqual(await loadState(operationId),prefix);
      assert.equal(receiver.fx.invocations.length,0);
    }));
}

test('C35-R7.2 raced submit returns the existing boundary without local admission', {timeout:30000}, () =>
  withOwnedRun('C35R7-raced-submit',async cwd=>{
    const directory=join(cwd,'state'), kind=kinds[0];
    const common={directory,cwd,kind,accepted:kind.accepted,later:kind.later,mode:'normal'};
    const entered=Promise.withResolvers(), release=Promise.withResolvers();
    const owner=await createLink({...common,idPrefix:'raced-owner-'});
    let reader, duplicate;
    try{
      const {sessionId}=await owner.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
      reader=await createLink({...common,idPrefix:'raced-reader-',sessionId,configureApi(api){
        const submit=api.submit;
        api.submit=async(...args)=>{
          entered.resolve();
          await release.promise;
          return submit(...args);
        };
      }});
      duplicate=prompt(reader.remote.agent,sessionId,'initial input',exact);
      void duplicate.catch(()=>{});
      await entered.promise;
      assert.equal((await prompt(owner.remote.agent,sessionId,'initial input',exact)).stopReason,'end_turn');
      release.resolve();
      assert.equal((await duplicate).stopReason,'end_turn');
      assert.ok(texts(reader.messages).includes(kind.accepted));
      assert.equal(owner.fx.invocations.length,1);
      assert.equal(reader.fx.invocations.length,0);
    }finally{
      release.resolve();
      await Promise.allSettled([duplicate]);
      await Promise.allSettled([reader?.close(),owner.close()]);
    }
  }));

for(const corruption of ['foreign turn','non-response event','missing event']){
  test('C35-R7.1 refuses a recorded ID for '+corruption,{timeout:30000},()=>
    withScenario('d',kinds[0],corruption,async context=>{
      const {first,sessionId,operationId,readJournal,loadState,directory,kind}=context;
      await promptBranch(context);
      const state=await loadState(operationId);
      const journal=await readJournal(sessionId);
      journal.requests[0].responseEventId=corruption==='foreign turn'?journal.requests[1].responseEventId:
        corruption==='non-response event'?state.events[0].eventId:'missing-id';
      await writeFile(join(directory,'sessions-v2',sessionId,'journal.json'),JSON.stringify(journal));
      const mark=first.messages.length;
      assert.equal((await prompt(first.remote.agent,sessionId,'initial input',exact)).stopReason,'refusal');
      const emitted=texts(first.messages.slice(mark));
      assert.equal(emitted.includes(kind.accepted)||emitted.includes(kind.later),false);
      await assert.rejects(prompt(first.remote.agent,sessionId,'different fingerprint',exact),/Request id reused/);
      assert.deepEqual(await readJournal(sessionId),journal);
      assert.deepEqual(await loadState(operationId),state);
      assert.equal(first.fx.invocations.length,2);
    }));
}

test('C35-R7.3 explicit new input and addressed continuation keep independent Operations',{timeout:30000},()=>
  withScenario('c',kinds[1],'addressed',async({first,sessionId,operationId,prefix,readJournal,loadState})=>{
    const newer={roleOrchestrator:{requestId:'new',newOperation:true}};
    const addressed={roleOrchestrator:{requestId:'addressed',continueOperationId:operationId}};
    assert.equal((await prompt(first.remote.agent,sessionId,'да',newer)).stopReason,'end_turn');
    const before=await readJournal(sessionId);
    assert.deepEqual(await loadState(operationId),prefix);
    assert.equal(before.requests[1].questionId,null);
    assert.notEqual(before.requests[1].operationId,operationId);
    const independent=await loadState(before.requests[1].operationId);
    assert.equal((await prompt(first.remote.agent,sessionId,'addressed input',addressed)).stopReason,'end_turn');
    const after=await readJournal(sessionId);
    assert.equal(after.requests[2].questionId,prefix.waiting.questionId);
    const addressedState=await loadState(operationId);
    assert.equal(addressedState.events.find(event=>event.kind==='operation.continued').input.requestId,
      operationRequestId(sessionId,'addressed'));
    assert.deepEqual(await loadState(independent.operationId),independent);
    assert.equal(first.fx.invocations.length,3);
  }));

for(const checkpoint of ['c','d']){
  test('C35-R7.6 recovery cost inventory '+checkpoint,{timeout:30000},()=>
    withScenario(checkpoint,kinds[0],'cost',async({first,open,sessionId,operationId,directory,readJournal,loadState})=>{
      const {default:fs}=await import('node:fs');
      const {syncBuiltinESMExports}=await import('node:module');
      const original=fs.promises.open;
      let journalConfirmations=0;
      const path=join(directory,'sessions-v2',sessionId);
      fs.promises.open=async(file,...args)=>{
        const handle=await original(file,...args);
        if(String(file)===path&&args[0]==='r'){
          const sync=handle.sync.bind(handle);
          handle.sync=async()=>{await sync();journalConfirmations++;};
        }
        return handle;
      };
      syncBuiltinESMExports();
      try{
        await first.close();
        const unchanged=await readJournal(sessionId);
        const snapshot=await loadState(operationId);
        const reader=await open({idPrefix:'cost-',mode:'normal',sessionId});
        const emit=note=>{if(process.env.RO_C35R7_MEASURE)console.log('C35R7_COST '+JSON.stringify({checkpoint,...note}));};
        emit({case:'load',...reader.counters,journalConfirmations,bindingsChanged:0});
        assert.deepEqual(await readJournal(sessionId),unchanged);
        assert.equal(journalConfirmations,0);
        const measure=async(label,work)=>{
          const before={...reader.counters,journalConfirmations};
          const beforeJournal=await readJournal(sessionId);
          const outcome=await work();
          const after={...reader.counters,journalConfirmations};
          const numbers=Object.fromEntries(Object.keys(after).map(key=>[key,after[key]-before[key]]));
          const afterJournal=await readJournal(sessionId);
          const bindingsChanged=afterJournal.requests.filter((item,index)=>
            item.responseEventId!==beforeJournal.requests[index]?.responseEventId).length;
          emit({case:label,...numbers,bindingsChanged,stopReason:outcome.stopReason});
          return {afterJournal,numbers,bindingsChanged,stopReason:outcome.stopReason};
        };
        const deliver=()=>prompt(reader.remote.agent,sessionId,'initial input',exact);
        const recovered=await measure('first exact',deliver);
        assert.equal(recovered.stopReason,'end_turn');
        const repeated=await measure('three repeats',async()=>{
          let outcome;
          for(let index=0;index<3;index++)outcome=await deliver();
          return outcome;
        });
        assert.deepEqual(repeated.afterJournal,recovered.afterJournal);
        assert.equal(repeated.numbers.providerCalls+repeated.numbers.commits,0);
        assert.deepEqual(await loadState(operationId),snapshot);
        const ordinary=await measure('ordinary new prompt',()=>prompt(reader.remote.agent,sessionId,'next input'));
        assert.equal(ordinary.numbers.providerCalls,1);
      }finally{
        fs.promises.open=original;
        syncBuiltinESMExports();
      }
    }));
}

test('C35-R7.1 an unfinished producer prevents pinning its visible interim response',{timeout:30000},()=>
  withOwnedRun('C35R7-unfinished-owner',async cwd=>{
    const directory=join(cwd,'state'), kind=kinds[1];
    const visible=Promise.withResolvers(), release=Promise.withResolvers();
    const common={directory,cwd,kind,accepted:kind.accepted,later:kind.later,mode:'normal'};
    const owner=await createLink({...common,idPrefix:'pin-owner-',async afterBoundary(next){
      visible.resolve(next);
      await release.promise;
    }});
    let reader, original;
    try{
      const {sessionId}=await owner.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
      original=prompt(owner.remote.agent,sessionId,'initial input',exact);
      void original.catch(()=>{});
      const waiting=await visible.promise;
      reader=await createLink({...common,idPrefix:'pin-reader-',sessionId});
      const journal=async()=>JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
      const before=await journal();
      assert.equal(before.requests[0].responseEventId,undefined);
      const mark=reader.messages.length;
      await assert.rejects(prompt(reader.remote.agent,sessionId,'initial input',exact),
        error=>error.data?.code==='STATE_STORE_IN_USE');
      assert.equal(texts(reader.messages.slice(mark)).includes(kind.accepted),false);
      assert.deepEqual(await journal(),before);
      release.resolve();
      assert.equal((await original).stopReason,'end_turn');
      const confirmed=await journal();
      assert.equal(confirmed.requests[0].responseEventId,waiting.events.at(-1).eventId);
      assert.equal((await prompt(reader.remote.agent,sessionId,'initial input',exact)).stopReason,'end_turn');
      assert.deepEqual(await journal(),confirmed);
      assert.equal(reader.fx.invocations.length,0);
    }finally{
      release.resolve();
      await Promise.allSettled([original]);
      await Promise.allSettled([reader?.close(),owner.close()]);
    }
  }));

test('C35-R7.1 two callers competing to pin the same unbound reply converge',{timeout:30000},()=>
  withScenario('c',kinds[1],'competing-redeliveries',async({first,open,sessionId,operationId,prefix,readJournal,loadState,kind})=>{
    await first.close();
    const holding=Promise.withResolvers(), release=Promise.withResolvers();
    const left=await open({idPrefix:'pin-left-',mode:'normal',sessionId,configureApi(api){
      const bind=api.bindHistoricalResponse;
      api.bindHistoricalResponse=(operation,request,commit)=>bind(operation,request,async fresh=>{
        holding.resolve();
        await release.promise;
        return commit(fresh);
      });
    }});
    const right=await open({idPrefix:'pin-right-',mode:'normal',sessionId});
    const leftMark=left.messages.length, rightMark=right.messages.length;
    const pending=prompt(left.remote.agent,sessionId,'initial input',exact);
    void pending.catch(()=>{});
    try{
      await holding.promise;
      await assert.rejects(prompt(right.remote.agent,sessionId,'initial input',exact),
        error=>error.data?.code==='STATE_STORE_IN_USE');
      assert.equal(texts(right.messages.slice(rightMark)).includes(kind.accepted),false);
    }finally{
      release.resolve();
      await pending.catch(()=>{});
    }
    assert.equal((await pending).stopReason,'end_turn');
    assert.ok(texts(left.messages.slice(leftMark)).includes(kind.accepted));
    const pinned=await readJournal(sessionId);
    assert.equal(pinned.requests[0].responseEventId,prefix.events.find(event=>event.kind===kind.boundary).eventId);
    assert.equal((await prompt(right.remote.agent,sessionId,'initial input',exact)).stopReason,'end_turn');
    assert.deepEqual(await readJournal(sessionId),pinned);
    assert.deepEqual(await loadState(operationId),prefix);
    assert.equal(left.fx.invocations.length+right.fx.invocations.length,0);
  }));

for(const variant of ['initial','continuation','busy','stop']){
test('C35-R8 late response ID during '+variant,{timeout:30000},()=>
  withOwnedRun('C35R8-late-id',async cwd=>{
    const directory=join(cwd,'state'), kind=kinds[1], links=[];
    const open=async options=>{
      const link=await createLink({directory,cwd,kind,accepted:kind.accepted,later:kind.later,mode:'normal',...options});
      links.push(link);
      return link;
    };
    const committed=Promise.withResolvers(), publish=Promise.withResolvers();
    const binding=Promise.withResolvers(), verify=Promise.withResolvers();
    let original, repeat, writer, journalConfirmations=0;
    const {default:fs}=await import('node:fs');
    const {syncBuiltinESMExports}=await import('node:module');
    const originalOpen=fs.promises.open;
    const continuation=variant==='continuation';
    const input=continuation?'next input':'initial input';
    try{
      const first=await open({idPrefix:'first-',configureApi(api){
        const method=continuation?'resume':'submit';
        const invoke=api[method];
        api[method]=async(...args)=>{
          const submission=await invoke(...args);
          return {...submission,completion:submission.completion.then(async state=>{
            committed.resolve(state);
            await publish.promise;
            return state;
          })};
        };
      }});
      const {sessionId}=await first.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
      const journal=async()=>JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
      if(continuation)assert.equal((await prompt(first.remote.agent,sessionId,'prior question')).stopReason,'end_turn');
      original=prompt(first.remote.agent,sessionId,input,exact);
      void original.catch(()=>{});
      const waiting=await committed.promise;
      const {operationId}=waiting;
      assert.equal(waiting.status,'waiting');
      const eventId=waiting.events.findLast(event=>event.kind===kind.boundary).eventId;
      assert.equal((await journal()).requests.at(-1).responseEventId,undefined);
      const second=await open({idPrefix:'second-',sessionId,configureApi(api){
        const bind=api.bindHistoricalResponse;
        api.bindHistoricalResponse=async(...args)=>{
          binding.resolve();
          await verify.promise;
          return bind(...args);
        };
      }});
      const mark=second.messages.length;
      if(process.env.RO_C35R8_MEASURE&&variant==='initial'){
        fs.promises.open=async(file,...args)=>{
          const handle=await originalOpen(file,...args);
          if(String(file)===join(directory,'sessions-v2',sessionId)&&args[0]==='r'){
            const sync=handle.sync.bind(handle);
            handle.sync=async()=>{await sync();journalConfirmations++;};
          }
          return handle;
        };
        syncBuiltinESMExports();
      }
      const counters={...second.counters};
      repeat=prompt(second.remote.agent,sessionId,input,exact);
      void repeat.catch(()=>{});
      await binding.promise;
      assert.equal((await journal()).requests.at(-1).responseEventId,undefined);
      publish.resolve();
      assert.equal((await original).stopReason,'end_turn');
      assert.ok(texts(first.messages).includes(continuation?kind.later:kind.accepted));
      const pinned=await journal();
      assert.equal(pinned.requests.at(-1).responseEventId,eventId);
      await first.fx.api.cancel(operationId);
      const cancelled=await first.fx.api.inspect(operationId);
      assert.equal(cancelled.status,'cancelled');
      assert.ok(cancelled.events.some(event=>event.eventId===eventId));
      if(variant==='busy'){
        writer=createOperationStateStore(directory);
        await writer.open();
        await writer.acquireOperation(operationId,false,false);
      }
      if(variant==='stop')await second.remote.agent.notify(a.session.cancel,{sessionId});
      verify.resolve();
      const result=await repeat;
      const delivered=texts(second.messages.slice(mark));
      // The fixture includes one producer confirmation between the two reads.
      if(process.env.RO_C35R8_MEASURE&&variant==='initial'){
        console.log('C35R8_ACP '+JSON.stringify({
          stopReason:result.stopReason,loads:second.counters.loads-counters.loads,
          lists:second.counters.lists-counters.lists,commits:second.counters.commits-counters.commits,
          providerCalls:second.counters.providerCalls,invocations:second.fx.invocations.length,
          journalConfirmations,journalChanges:Number(JSON.stringify(await journal())!==JSON.stringify(pinned)),
          replyBytes:Buffer.byteLength(delivered),
        }));
      }
      // The fixed-ID control must work even when the first repeat fails.
      assert.equal((await prompt(second.remote.agent,sessionId,input,exact)).stopReason,'end_turn');
      assert.equal(result.stopReason,variant==='stop'?'cancelled':'end_turn');
      assert.equal(delivered,variant==='stop'?'':continuation?kind.later:kind.accepted);
      assert.equal(texts(second.messages.slice(mark)),delivered+(continuation?kind.later:kind.accepted));
      assert.equal(second.counters.commits,counters.commits);
      assert.equal(second.counters.providerCalls,0);
      assert.equal(first.counters.providerCalls,continuation?2:1);
      assert.deepEqual(await journal(),pinned);
      await second.close();
      const reopened=await open({idPrefix:'reopen-',sessionId});
      const reopenMark=reopened.messages.length;
      assert.equal((await prompt(reopened.remote.agent,sessionId,input,exact)).stopReason,'end_turn');
      assert.equal(texts(reopened.messages.slice(reopenMark)),continuation?kind.later:kind.accepted);
      assert.deepEqual(await reopened.fx.api.inspect(operationId),cancelled);
      assert.deepEqual(await journal(),pinned);
      assert.equal(reopened.counters.providerCalls,0);
    }finally{
      fs.promises.open=originalOpen;
      syncBuiltinESMExports();
      publish.resolve();
      verify.resolve();
      await Promise.allSettled([original,repeat]);
      await writer?.close();
      await Promise.all(links.map(link=>link.close()));
    }
  }));
}


test('C35-R8 Stop during SDK publication preserves an already accepted historical send',{timeout:30000},()=>
  withOwnedRun('C35R8-stop-at-publication',async cwd=>{
    const directory=join(cwd,'state'), kind=kinds[1];
    const first=await createLink({directory,cwd,kind,idPrefix:'first-',accepted:kind.accepted,mode:'normal'});
    const entered=Promise.withResolvers(), proceed=Promise.withResolvers();
    let reader, pending, armed=false;
    try{
      const {sessionId}=await first.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await prompt(first.remote.agent,sessionId,'initial input',exact)).stopReason,'end_turn');
      const journalPath=join(directory,'sessions-v2',sessionId,'journal.json');
      const journal=await readFile(journalPath,'utf8');
      const id=JSON.parse(journal).requests[0].operationId;
      const before=await first.fx.api.inspect(id);
      reader=await createLink({directory,cwd,kind,idPrefix:'reader-',mode:'normal',sessionId,outgoing:{
        async transform(bytes,controller){
          if(armed&&Buffer.from(bytes).toString().includes(kind.accepted)){
            armed=false;
            entered.resolve();
            await proceed.promise;
          }
          controller.enqueue(bytes);
        },
      }});
      const mark=reader.messages.length;
      armed=true;
      pending=prompt(reader.remote.agent,sessionId,'initial input',exact);
      void pending.catch(()=>{});
      await Promise.race([entered.promise,pending.then(()=>assert.fail('Expected final update to enter transport'))]);
      assert.equal(texts(reader.messages.slice(mark)),'');
      await reader.remote.agent.notify(a.session.cancel,{sessionId});
      proceed.resolve();
      assert.equal((await pending).stopReason,'end_turn');
      assert.equal(texts(reader.messages.slice(mark)),kind.accepted);
      assert.deepEqual(await reader.fx.api.inspect(id),before);
      assert.equal(await readFile(journalPath,'utf8'),journal);
      assert.equal(reader.counters.providerCalls+reader.counters.commits,0);
    }finally{
      proceed.resolve();
      await Promise.allSettled([pending]);
      await Promise.all([first.close(),reader?.close()]);
    }
  }));
