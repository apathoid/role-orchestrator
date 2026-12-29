import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable, Writable} from 'node:stream';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {client, methods, ndJsonStream, PROTOCOL_VERSION} from '@agentclientprotocol/sdk';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {acpExecutionInline} from '../../src/hosts/presentation.js';
import {final, setup} from '../fixtures/application.js';
import {outcome, request} from '../fixtures/core.js';

const entry = fileURLToPath(new URL('../../src/main/cli.js', import.meta.url));
const plugin = fileURLToPath(new URL('../fixtures/c36r11-ready-plugin.js', import.meta.url));
const run = promisify(execFile);
const a = methods.agent, c = methods.client;
const ready = event => event.eventName === 'controller.ready';
const activity = {kind: 'reasoning', payload: 'first accepted activity'};

function provider(invoke, deferred = true) {
  return {async invoke(_session, invocation, _observe, report) { return invoke(invocation, report); },
    ...(deferred && {defersControllerContext: true}),
    async describe() { return {providerId: 'fixture', maxConcurrency: null, capabilities: {}}; },
    async open() { return {sessionId: 'fixture'}; }, async close() {}, async cancel() {}};
}

test('C36R11-T17 legacy prep alone is silent and the first accepted activity follows start', async () => {
  const entered = Promise.withResolvers(), finish = Promise.withResolvers(), observed = Promise.withResolvers();
  const timeline = [];
  const f = setup({provider: provider(async (invocation, report) => {
    invocation.prepareContext(undefined, 'new');
    report({kind: 'tool', payload: undefined});
    entered.resolve(report);
    await finish.promise;
    return final(invocation);
  }), emit(event) { if (ready(event)) timeline.push(event); }});
  try {
    const submission = await f.api.submit(request());
    const report = await entered.promise;
    assert.deepEqual(timeline, []);
    f.api.subscribeActivity({operationId: submission.operation.operationId}, event => {
      timeline.push(event);
      observed.resolve();
    });
    report(activity);
    await observed.promise;
    assert.deepEqual(timeline.map(event => event.eventName ?? event.payload), ['controller.ready', activity.payload]);
    assert.deepEqual(timeline[0].details, {nativeSession: 'unknown'});
    finish.resolve();
    assert.equal((await submission.completion).assessment.answer, 'Direct answer');
    assert.equal(f.events.filter(ready).length, 1);
  } finally { finish.resolve(); await f.api.close(); }
});

for (const deferred of [false, true]) {
  test(`C36R11-T17 ${deferred ? 'legacy deferred' : 'ordinary'} pre-start refusal has no ready event`, async () => {
    const f = setup({provider: provider(invocation => {
      invocation.prepareContext?.();
      return {dispatchCertainty: 'not_sent', outcome: outcome(invocation.attemptId, {
        terminal: 'failed', effect: 'none', diagnostics: [{code: 'PROVIDER_START_FAILED'}],
      })};
    }, deferred)});
    try {
      const state = await (await f.api.submit(request())).completion;
      assert.equal(state.attempts[0].outcome.diagnostics[0].code, 'PROVIDER_START_FAILED');
      assert.equal(f.events.filter(ready).length, 0);
    } finally { await f.api.close(); }
  });
}

for (const path of ['committedDiagnostic', 'emit']) {
  test(`C36R11-T21/T22 same publisher is reentrant and single use through ${path}`, async () => {
    let publish, invocations = 0, calls = 0;
    const f = setup({provider: provider(invocation => {
      invocations++;
      invocation.prepareContext();
      publish = invocation.controllerReady('unknown');
      publish();
      publish();
      return final(invocation);
    }), [path](event) {
      if (!ready(event)) return;
      if (++calls === 1) publish();
      throw Error('Subscriber failure');
    }});
    try {
      const state = await (await f.api.submit(request())).completion;
      assert.equal(state.assessment.answer, 'Direct answer');
      assert.equal(invocations, 1);
      assert.equal(calls, 1);
      assert.equal(f.events.filter(ready).length, 1);
    } finally { await f.api.close(); }
  });
}

for (const used of [false, true]) {
  test(`C36R11-T23 a ${used ? 'used' : 'previously unused'} publisher cannot return progress to the previous attempt`, async () => {
    const invocations = [], starts = [], inline = [];
    let prior;
    const f = setup({provider: provider(invocation => {
      invocations.push(invocation.attemptId);
      invocation.prepareContext();
      const publish = invocation.controllerReady('unknown');
      if (!prior) {
        prior = publish;
        if (used) publish();
        return final(invocation);
      }
      publish();
      prior();
      return final(invocation);
    }), committedDiagnostic(event, findings, fact) {
      if (!ready(event)) return;
      starts.push(event.attemptId);
      inline.push(...acpExecutionInline(event, findings, 'compact', fact()).map(update => update.content.text));
    }});
    try {
      const first = await (await f.api.submit(request())).completion;
      const second = await (await f.api.resume(first.operationId, {requestId: 'next', text: 'Next turn'})).completion;
      assert.equal(second.assessment.answer, 'Direct answer');
      assert.deepEqual(starts, invocations);
      assert.match(inline[0], /Controller · primary/);
      assert.match(inline[1], /Controller \\#2 · primary/);
    } finally { await f.api.close(); }
  });
}

test('C36R11-T24 Stop revokes the prepared publisher and suppresses late activity', async () => {
  const checked = Promise.withResolvers(), attempted = Promise.withResolvers();
  const f = setup({provider: provider(async (invocation, report) => {
    invocation.prepareContext(undefined, 'new');
    const publish = invocation.controllerReady('new');
    await new Promise(resolve => {
      invocation.signal.addEventListener('abort', resolve, {once: true});
      checked.resolve();
    });
    publish();
    report(activity);
    attempted.resolve();
    return {dispatchCertainty: 'not_sent', outcome: outcome(invocation.attemptId, {terminal: 'cancelled', effect: 'none'})};
  })});
  try {
    const submission = await f.api.submit(request());
    await checked.promise;
    const activity = [];
    const subscription = f.api.subscribeActivity({operationId: submission.operation.operationId}, event => activity.push(event));
    await f.api.cancel(submission.operation.operationId);
    await attempted.promise;
    assert.equal((await submission.completion).status, 'cancelled');
    await subscription.finish();
    assert.deepEqual(activity, []);
    assert.equal(f.events.filter(ready).length, 0);
  } finally { await f.api.close(); }
});

async function configure(cwd, profile) {
  const config = join(cwd, 'config.json');
  await writeFile(config, JSON.stringify({schemaVersion: 1, controllerProfile: profile,
    profiles: {[profile]: {provider: profile, model: 'модель 🌍'}}, providers: {[profile]: {adapter: 'ready-fixture'}},
    plugins: [{id: 'ready-fixture', module: plugin}], storage: {directory: 'state'}}));
  return config;
}

for (const profile of ['legacy', 'modern', 'ordinary', 'late', 'unused']) {
  test(`C36R11-T16/T20 actual CLI renders one ${profile} start before activity with JSON stdout`, {timeout: 10000}, () =>
    withOwnedRun('c36r11-ready-cli', async cwd => {
      const config = await configure(cwd, profile);
      const {stdout, stderr} = await run(process.execPath, [entry, 'run', 'live', '--config', config,
        '--presentation', 'detailed', '--format', 'json'], {cwd, timeout: 5000});
      assert.ok(stdout, stderr);
      assert.equal(JSON.parse(stdout).assessment.answer, 'Fixture answer 🌍');
      const starts = stderr.split('\n').filter(line => line.includes('— started'));
      assert.deepEqual(starts, [`● Controller #1 · ${profile} · модель 🌍 — started${profile === 'modern' ? ' · new native session' : ''}`]);
      assert.ok(stderr.indexOf(starts[0]) < stderr.indexOf('Fixture active'), stderr);
      assert.doesNotMatch(stderr, /private-fixture-session/);
    }));
}

for (const [profile, display] of [
  ['legacy', 'inline'], ['modern', 'inline'], ['legacy', 'notices'], ['ordinary', 'inline'],
  ['late', 'inline'], ['unused', 'inline'], ['late', 'notices'], ['unused', 'notices'],
]) {
  test(`C36R11-T16/T25 outer ACP ${display} delivers one ${profile} start in each chat and none on load`, {timeout: 12000}, () =>
    withOwnedRun('c36r11-ready-acp', async cwd => {
      const config = await configure(cwd, profile);
      const child = spawn(process.execPath, [entry, 'acp', '--config', config, '--progress-display', display],
        {cwd, stdio: ['pipe', 'pipe', 'pipe']});
      const closed = once(child, 'close'), messages = [];
      let stderr = '';
      child.stderr.on('data', chunk => { stderr += chunk; });
      const {agent} = client().onNotification(c.session.update, ({params}) => messages.push(params))
        .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
      try {
        await agent.request(a.initialize, {protocolVersion: PROTOCOL_VERSION, clientCapabilities: {session: {notices: {}}}});
        const chats = await Promise.all([0, 1].map(() => agent.request(a.session.new, {cwd, mcpServers: []})));
        await Promise.all(chats.map(async ({sessionId}, index) => {
          const response = await agent.request(a.session.prompt, {sessionId, prompt: [{type: 'text', text: index ? 'quiet' : 'live'}]});
          assert.equal(response.stopReason, 'end_turn');
        }));
        const operationIds = [];
        for (const [index, {sessionId}] of chats.entries()) {
          const updates = messages.filter(message => message.sessionId === sessionId).map(message => message.update);
          const starts = updates.filter(update => ready(update._meta?.roleOrchestratorSource ?? {}));
          assert.equal(starts.length, 1);
          const [start] = starts;
          const source = start._meta.roleOrchestratorSource;
          operationIds.push(source.operationId);
          const label = (start.content?.text ?? start.title).trim();
          assert.equal(label, `Controller · ${profile} · модель 🌍 — started${profile === 'modern' ? ' · new native session' : ''}`);
          const firstLive = updates.findIndex(update => update.content?.text === (index ? 'Fixture answer 🌍' : 'Fixture active'));
          assert.ok(updates.indexOf(start) < firstLive, JSON.stringify(updates));
          assert.equal(updates.at(-1).content.text, 'Fixture answer 🌍');
        }
        assert.notEqual(...operationIds);
        const before = messages.length;
        await agent.request(a.session.load, {sessionId: chats[0].sessionId, cwd, mcpServers: []});
        assert.ok(messages.slice(before).every(({update}) => !ready(update._meta?.roleOrchestratorSource ?? {})));
      } finally {
        child.stdin.end();
        const [code] = await closed;
        assert.equal(code, 0, stderr);
      }
    }));
}

test('C36R12-T25 Stop requested during inferred readiness suppresses queued activity', async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let publish, stopped;
  const received = [];
  const f = setup({provider: provider(async (invocation, report) => {
    invocation.prepareContext(undefined, 'resumed');
    publish = invocation.controllerReady('resumed');
    entered.resolve();
    await release.promise;
    report(activity);
    publish();
    return final(invocation);
  }), emit(event) {
    if (!ready(event)) return;
    received.push(event.details.nativeSession);
    stopped = f.api.cancel(event.operationId);
  }});
  try {
    const submission = await f.api.submit(request());
    await entered.promise;
    const subscription = f.api.subscribeActivity({operationId: submission.operation.operationId},
      item => { received.push(item.payload); });
    release.resolve();
    const state = await submission.completion;
    await stopped;
    await subscription.finish();
    assert.equal(state.status, 'cancelled');
    assert.deepEqual(received, ['resumed']);
  } finally { release.resolve(); await f.api.close(); }
});
