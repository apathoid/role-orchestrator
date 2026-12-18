import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { client, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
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
async function createLink({ directory, cwd, kind, idPrefix, mode, sessionId, accepted, later }) {
  const store = createOperationStateStore(directory);
  await store.open();
  let fail = mode !== 'normal';
  let injected = false;
  const wrapped = mode === 'normal' ? store : {
    ...store,
    async commit(id, revision, next, payloads) {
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
      return store.commit(id, revision, next, payloads);
    },
  };
  let calls = 0;
  const fx = setup({
    store: wrapped, idPrefix, maxInvocations: 4, invocationTimeoutMs: 10000,
    respond(invocation) {
      return reply(kind, calls++ === 0 ? accepted : later)(invocation);
    },
  });
  const api = { ...fx.api, configurationRef: 'test-config', settings };
  const out = new TransformStream();
  const input = new TransformStream();
  const messages = [];
  const host = serveAcp(api, directory, ndJsonStream(out.writable, input.readable), 'compact', 'inline');
  const remote = client()
    .onNotification(c.session.update, ({ params }) => messages.push(params))
    .connect(ndJsonStream(input.writable, out.readable));
  let closing;
  const link = {
    fx, messages, remote,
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
  assert.deepEqual(await readJournal(sessionId), journal);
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
  const { first, sessionId, readJournal, open, kind } = context;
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
