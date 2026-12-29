import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { client, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { serveAcp } from '../../src/hosts/acp.js';
import { openRuntime } from '../../src/main/runtime.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

const a = methods.agent, c = methods.client;

for (const mode of ['acquired-late', 'acquired-unused', 'acquired-throws']) {
  test('C36R12 F04 subscriber sees readiness before first activity: ' + mode, async () => {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const observed = [];
    let latePublish;
    const provider = {
      defersControllerContext: true,
      async describe() { return { providerId: 'readiness-fixture', maxConcurrency: 1, capabilities: {} }; },
      async open() { return { sessionId: 'readiness-fixture' }; },
      async close() {},
      async cancel() {},
      async invoke(_handle, invocation, _observe, activity) {
        invocation.prepareContext();
        latePublish = invocation.controllerReady('unknown');
        entered.resolve();
        await release.promise;
        activity({ kind: 'reasoning', payload: 'first progress' });
        await new Promise(resolve => setImmediate(resolve));
        observed.push('provider-returned-from-first-activity');
        if (mode === 'acquired-late') latePublish();
        if (mode === 'acquired-throws') throw new Error('provider failed after progress');
        return final(invocation);
      },
    };
    const app = setup({ provider, emit(event) {
      if (event.eventName === 'controller.ready') observed.push('ready:' + event.attemptId);
    } });
    let unsubscribe;
    try {
      const submitted = await app.api.submit(request());
      await entered.promise;
      unsubscribe = app.api.subscribeActivity({ operationId: submitted.operation.operationId }, event => {
        if (event.kind === 'reasoning') observed.push('activity:' + event.attemptId);
      });
      release.resolve();
      const state = await submitted.completion;
      await unsubscribe.finish();
      unsubscribe = undefined;
      const attemptId = state.attempts[0].attemptId;
      assert.ok(observed.indexOf('ready:' + attemptId) >= 0);
      assert.ok(observed.indexOf('ready:' + attemptId) < observed.indexOf('activity:' + attemptId));
      assert.equal(observed[0], 'ready:' + attemptId);
      assert.equal(observed.filter(value => value === 'ready:' + attemptId).length, 1);
      if (mode === 'acquired-throws') assert.equal(state.status, 'waiting');
      else assert.equal(state.status, 'finished');
    } finally {
      release.resolve();
      await unsubscribe?.finish();
      await app.api.close();
    }
  });
}

const readyPlugin = new URL('../fixtures/c36r11-ready-plugin.js', import.meta.url).pathname;
for (const [profile, display] of [['late', 'inline'], ['unused', 'inline'], ['late', 'notices'], ['unused', 'notices']]) {
  test('C36R12 F04 pinned ACP SDK preserves start-before-activity for ' + profile + ' in ' + display, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'c36r12-readiness-sdk-'));
    const messages = [];
    const configuration = JSON.stringify({ schemaVersion: 1, controllerProfile: profile,
      profiles: { [profile]: { provider: profile, model: 'fixture-model' } },
      providers: { [profile]: { adapter: 'ready-fixture' } },
      plugins: [{ id: 'ready-fixture', module: readyPlugin }],
      storage: { directory: 'state' } });
    const runtime = await openRuntime({ configuration, configurationDirectory: directory });
    const toClient = new TransformStream(), toAgent = new TransformStream();
    const host = serveAcp(runtime.api, directory,
      ndJsonStream(toClient.writable, toAgent.readable), 'compact', display);
    const remote = client().onNotification(c.session.update, ({ params }) => messages.push(params))
      .connect(ndJsonStream(toAgent.writable, toClient.readable));
    try {
      await remote.agent.request(a.initialize, { protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: display === 'notices' ? { session: { notices: {} } } : {} });
      const { sessionId } = await remote.agent.request(a.session.new, { cwd: directory, mcpServers: [] });
      const response = await remote.agent.request(a.session.prompt, { sessionId,
        prompt: [{ type: 'text', text: 'readiness SDK check' }] });
      assert.equal(response.stopReason, 'end_turn');
      const updates = messages.filter(message => message.sessionId === sessionId).map(message => message.update);
      const starts = updates.filter(update => update._meta?.roleOrchestratorSource?.eventName === 'controller.ready');
      assert.equal(starts.length, 1, JSON.stringify(updates));
      const startIndex = updates.indexOf(starts[0]);
      const activityIndex = updates.findIndex(update => update.content?.text === 'Fixture active');
      assert.ok(activityIndex >= 0, JSON.stringify(updates));
      assert.ok(startIndex < activityIndex, JSON.stringify(updates));
      const label = (starts[0].content?.text ?? starts[0].title).trim();
      assert.match(label, /Controller .*— started$/u);
      assert.doesNotMatch(label, /new native session|resumed native session/u);
    } finally {
      remote.close(); host.connection.close();
      await Promise.allSettled([remote.closed, host.connection.closed]);
      await host.drain();
      await runtime.api.close();
      await rm(directory, { recursive: true, force: true });
    }
  });
}
