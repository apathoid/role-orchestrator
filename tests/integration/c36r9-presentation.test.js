import assert from 'node:assert/strict';
import {execFile, spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable, Writable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import test from 'node:test';
import {client, methods, ndJsonStream, PROTOCOL_VERSION} from '@agentclientprotocol/sdk';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {readScopedOperation} from '../../src/adapters/state/operation-store.js';

const cli = fileURLToPath(new URL('../../src/main/cli.js', import.meta.url));
const peer = fileURLToPath(new URL('../fixtures/c36r9-acp-peer.js', import.meta.url));
const a = methods.agent, c = methods.client;
const run = promisify(execFile);

function launch(cwd, config, display) {
  const child = spawn(process.execPath, [cli, 'acp', '--config', config, '--presentation', 'compact',
    '--progress-display', display], {cwd, stdio: ['pipe', 'pipe', 'pipe']});
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  const closed = once(child, 'close');
  const messages = [];
  const connection = client().onNotification(c.session.update, ({params}) => messages.push(params))
    .connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));
  return {agent: connection.agent, messages, async close() {
    child.stdin.end();
    const [code] = await closed;
    assert.equal(code, 0, stderr);
  }};
}

test('R9 CLI with an ACP backend reports one confirmed start on stderr and preserves JSON', {timeout: 15000}, () =>
  withOwnedRun('R9-cli-presentation', async cwd => {
    const trace = join(cwd, 'wire.jsonl'), config = join(cwd, 'config.json');
    const alias = 'астра-длинный-профиль';
    await writeFile(trace, '');
    await writeFile(config, JSON.stringify({schemaVersion: 1, controllerProfile: 'first',
      profiles: {first: {provider: 'test', model: 'first'}, [alias]: {provider: 'test', model: 'second'}},
      providers: {test: {adapter: 'acp', controllerIntent: 'text', launch: {command: process.execPath,
        args: [peer, trace, 'cli-switch']}}}, storage: {directory: 'state'}}));
    const command = (...args) => run(process.execPath, [cli, ...args, '--config', config, '--format', 'json'], {cwd, timeout: 5000});
    const first = await command('run', '--presentation', 'compact', 'Start');
    const {operationId, assessment} = JSON.parse(first.stdout);
    assert.equal(assessment.answer, 'completed A');
    assert.equal((first.stderr.match(/started · new native session/g) ?? []).length, 1);
    const second = await command('resume', operationId, '--profile', alias, '--presentation', 'detailed', 'Switch');
    assert.equal(JSON.parse(second.stdout).operationId, operationId);
    const starts = second.stderr.split('\n').filter(line => line.includes('started · resumed native session'));
    assert.equal(starts.length, 1);
    assert.ok(starts[0].includes(alias));
    assert.ok(starts[0].includes('second'));
    assert.doesNotMatch(starts[0], /RO ·/);
    const third = await command('resume', operationId, 'Silent');
    assert.equal(JSON.parse(third.stdout).assessment.answer, 'completed A');
    assert.doesNotMatch(third.stderr, /started/);
    const rows = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(rows.filter(row => row.method === 'prompt').map(row => [row.sessionId, row.model]),
      [['A', 'first'], ['A', 'second'], ['A', 'second']]);
  }));

for (const display of ['inline', 'notices']) {
  test(`R9 outer ACP ${display}: fallback Stop, reopen and cross-profile resume`, {timeout: 20000}, () =>
    withOwnedRun('R9-outer-presentation', async cwd => {
      const trace = join(cwd, 'wire.jsonl'), config = join(cwd, 'config.json');
      await writeFile(trace, '');
      await writeFile(config, JSON.stringify({schemaVersion: 1, controllerProfile: 'first',
        profiles: {first: {provider: 'test', model: 'first'}, second: {provider: 'test', model: 'second'}},
        providers: {test: {adapter: 'acp', controllerIntent: 'text', launch: {command: process.execPath,
          args: [peer, trace, 'store-switch']}}}, storage: {directory: 'state'}}));
      const rows = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
      const init = agent => agent.request(a.initialize, {protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: display === 'notices' ? {session: {notices: {}}} : {}});
      const send = (agent, sessionId, text) => agent.request(a.session.prompt, {sessionId, prompt: [{type: 'text', text}]});
      const starts = (host, from = 0) => host.messages.slice(from).map(x => x.update)
        .filter(x => x._meta?.roleOrchestratorSource?.eventName === 'controller.ready');
      const label = update => display === 'inline' ? update.content.text : update.title;
      const blocks = [{type: 'text', text: 'First'},
        {type: 'image', mimeType: 'image/png', data: 'AAEC/w=='},
        {type: 'audio', mimeType: 'audio/wav', data: 'AQIDBA=='},
        {type: 'resource', resource: {uri: 'file:///embedded', mimeType: 'text/plain', text: 'привет'}},
        {type: 'resource_link', name: 'link', uri: 'file:///not-read'}];
      let sessionId, operationId;
      const first = launch(cwd, config, display);
      try {
        await init(first.agent);
        ({sessionId} = await first.agent.request(a.session.new, {cwd, mcpServers: []}));
        assert.equal((await first.agent.request(a.session.prompt, {sessionId, prompt: blocks})).stopReason, 'end_turn');
        assert.equal(starts(first).length, 1);
        assert.match(label(starts(first)[0]), /first.*started · new native session/);
        operationId = starts(first)[0]._meta.roleOrchestratorSource.operationId;
        const before = first.messages.length;
        const held = send(first.agent, sessionId, 'Fallback');
        const deadline = Date.now() + 5000;
        while (!(await rows()).some(row => row.method === 'prompt' && row.sessionId === 'B')) {
          assert.ok(Date.now() < deadline, 'fallback prompt did not reach B');
          await delay(10);
        }
        await first.agent.notify(a.session.cancel, {sessionId});
        assert.equal((await held).stopReason, 'cancelled');
        assert.equal(starts(first, before).length, 1);
        assert.match(label(starts(first, before)[0]), /started · new native session/);
      } finally { await first.close(); }
      const second = launch(cwd, config, display);
      try {
        await init(second.agent);
        const beforeLoad = (await rows()).length;
        const snapshotBeforeLoad = await readScopedOperation(join(cwd, 'state'), operationId);
        assert.equal(snapshotBeforeLoad?.operationId, operationId);
        assert.ok(snapshotBeforeLoad.events.length > 0);
        await second.agent.request(a.session.load, {sessionId, cwd, mcpServers: []});
        assert.deepEqual(await readScopedOperation(join(cwd, 'state'), operationId), snapshotBeforeLoad);
        assert.equal((await rows()).length, beforeLoad, 'external replay must not invoke native peer');
        assert.equal(starts(second).length, 0);
        const replay = second.messages.filter(x => x.update.sessionUpdate === 'user_message_chunk').map(x => x.update.content);
        assert.deepEqual(replay, [...blocks, {type: 'text', text: 'Fallback'}]);
        await second.agent.request(a.session.setConfigOption, {sessionId, configId: 'controllerProfile', value: 'second'});
        const before = second.messages.length;
        assert.equal((await send(second.agent, sessionId, 'Continue')).stopReason, 'end_turn');
        const ready = starts(second, before);
        assert.equal(ready.length, 1);
        assert.equal(ready[0]._meta.roleOrchestratorSource.operationId, operationId);
        assert.equal(ready[0]._meta.roleOrchestratorSource.profileId, 'second');
        assert.match(label(ready[0]), /second.*started · resumed native session/);
        assert.doesNotMatch(label(ready[0]), /RO ·/);
        const wire = (await rows()).filter(row => ['new', 'resume', 'prompt', 'cancel', 'close'].includes(row.method));
        assert.deepEqual(wire.map(row => [row.method, row.sessionId]), [
          ['new', 'A'], ['prompt', 'A'], ['close', 'A'],
          ['resume', 'A'], ['new', 'B'], ['prompt', 'B'], ['cancel', 'B'], ['close', 'B'],
          ['resume', 'B'], ['prompt', 'B'], ['close', 'B'],
        ]);
        assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => row.model), ['first', 'first', 'second']);
      } finally { await second.close(); }
    }));
}
