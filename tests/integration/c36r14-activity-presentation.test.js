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

const entry = fileURLToPath(new URL('../../src/main/cli.js', import.meta.url));
const plugin = fileURLToPath(new URL('../fixtures/c36r14-activity-peer.js', import.meta.url));
const run = promisify(execFile);
const a = methods.agent, c = methods.client;
const label = (round, native) => `Controller #${round} · principal · модель 🌍 — started · ${native} native session`;
const labels = [label(1, 'new'), label(4, 'resumed'), label(5, 'resumed')];

async function configure(cwd) {
  const config = join(cwd, 'config.json');
  await writeFile(config, JSON.stringify({schemaVersion:1, controllerProfile:'principal',
    profiles:{principal:{provider:'peer', model:'модель 🌍'}, worker:{provider:'peer', model:'worker-model'}},
    providers:{peer:{adapter:'r14-activity-peer'}},
    roles:{review:{instructions:'Review the fixture', preferredProfiles:['worker']}},
    resources:{maxConcurrentInvocations:3},
    plugins:[{id:'r14-activity-peer', module:plugin}], storage:{directory:'state'}}));
  return config;
}

test('C36R14 T24 CLI renders confirmed starts in order with a concurrent Worker', {timeout:15000}, () =>
  withOwnedRun('c36r14-activity-cli', async cwd => {
    const config = await configure(cwd);
    const {stdout, stderr} = await run(process.execPath, [entry, 'run', 'live', '--config', config,
      '--presentation', 'detailed', '--format', 'json'], {cwd, timeout:8000});
    const starts = stderr.split('\n').filter(line => line.includes('— started'));
    assert.equal(JSON.parse(stdout).assessment.answer, 'Direct answer');
    assert.deepEqual(starts, labels.map(start => '● ' + start));
    for (const [index, start] of starts.entries()) {
      assert.ok(stderr.indexOf(start) < stderr.indexOf(`controller progress ${index + 1} on модель 🌍`), stderr);
    }
    assert.ok(stderr.indexOf('worker started') < stderr.indexOf(starts[1]), stderr);
    assert.ok(stderr.indexOf(starts[1]) < stderr.indexOf('worker finished'), stderr);
  }));

test('C36R14 T24 external ACP attributes live starts with a concurrent Worker and omits replay starts', {timeout:15000}, () =>
  withOwnedRun('c36r14-activity-acp', async cwd => {
    const config = await configure(cwd);
    const child = spawn(process.execPath, [entry, 'acp', '--config', config, '--progress-display', 'inline',
      '--presentation', 'detailed'], {cwd, stdio:['pipe', 'pipe', 'pipe']});
    const closed = once(child, 'close'), messages = [];
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    const {agent} = client().onNotification(c.session.update, ({params}) => messages.push(params))
      .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
    const origin = update => update._meta?.roleOrchestratorSource;
    try {
      await agent.request(a.initialize, {protocolVersion:PROTOCOL_VERSION});
      const {sessionId} = await agent.request(a.session.new, {cwd, mcpServers:[]});
      const prompt = text => agent.request(a.session.prompt, {sessionId, prompt:[{type:'text', text}]});
      assert.equal((await prompt('live')).stopReason, 'end_turn');
      const updates = messages.filter(message => message.sessionId === sessionId).map(message => message.update);
      const starts = updates.filter(update => origin(update)?.eventName === 'controller.ready');
      assert.deepEqual(starts.map(update => update.content.text.trim()),
        labels.map(start => start.replace('#', '\\#')));
      const progress = text => updates.find(update => update.content?.text === text);
      for (const [index, start] of starts.entries()) {
        const live = progress(`controller progress ${index + 1} on модель 🌍`);
        assert.ok(updates.indexOf(start) < updates.indexOf(live), JSON.stringify(updates));
        assert.equal(origin(live).attemptId, origin(start).attemptId);
      }
      const workerStart = progress('worker started'), workerFinish = progress('worker finished');
      assert.ok(updates.indexOf(workerStart) < updates.indexOf(starts[1]));
      assert.ok(updates.indexOf(starts[1]) < updates.indexOf(workerFinish));
      assert.equal(origin(workerStart).invocationKind, 'delegate');
      assert.equal(origin(workerStart).attemptId, origin(workerFinish).attemptId);
      assert.ok(starts.every(start => origin(start).attemptId !== origin(workerStart).attemptId));
      const before = messages.length;
      await agent.request(a.session.load, {sessionId, cwd, mcpServers:[]});
      assert.ok(messages.slice(before).every(({update}) => origin(update)?.eventName !== 'controller.ready'));
      const refusedChat = await agent.request(a.session.new, {cwd, mcpServers:[]});
      await agent.request(a.session.prompt, {sessionId:refusedChat.sessionId, prompt:[{type:'text', text:'refuse'}]});
      assert.ok(messages.filter(message => message.sessionId === refusedChat.sessionId)
        .every(({update}) => origin(update)?.eventName !== 'controller.ready'));
    } finally {
      child.stdin.end();
      const [code] = await closed;
      assert.equal(code, 0, stderr);
    }
  }));
