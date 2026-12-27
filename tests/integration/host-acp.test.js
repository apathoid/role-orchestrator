import assert from 'node:assert/strict';
import { spawn, fork } from 'node:child_process';
import { getEventListeners, once } from 'node:events';
import { mkdir, readdir, readFile, writeFile, rm, watch } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readDescriptor } from '../../src/hosts/local-control.js';
import { createOperationStateStore, operationDirectory } from '../../src/adapters/state/operation-store.js';
import { snapshotFiles } from '../fixtures/state-layout.js';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { client, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { createOperation, applyEvent } from '../../src/core/operation.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { request as coreRequest, outcome as coreOutcome } from '../fixtures/core.js';
import { createAcpRelay } from '../../src/hosts/acp-relay.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';

const entry = fileURLToPath(new URL('../../src/main/cli.js', import.meta.url));
const a = methods.agent;
const c = methods.client;

async function fixture(cwd, overrides = {}) {
  const config = join(cwd, 'config.json');
  await writeFile(config, JSON.stringify({
    schemaVersion: 1, controllerProfile: 'primary', profiles: { primary: { provider: 'test', model: 'fixture' } },
    providers: { test: { adapter: 'host-fixture' } }, storage: { directory: 'state' },
    plugins: [{ id: 'host-fixture', module: fileURLToPath(new URL('../fixtures/host-plugin.js', import.meta.url)) }],
    roles: {'fixture-worker': {instructions: 'Fixture Worker', preferredProfiles: Object.keys(overrides.profiles ?? {primary: true})}},
    ...overrides,
  }));
  return config;
}

function launch(cwd, config, setup = app => app, flags = [], env = process.env) {
  const child = spawn(process.execPath, [entry, 'acp', '--config', config, ...flags], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const messages = [];
  const progress = Promise.withResolvers();
  let wire = '';
  let stderr = '';
  child.stdout.on('data', bytes => { wire += bytes; });
  child.stderr.on('data', bytes => { stderr += bytes; });
  const closed = once(child, 'close');
  const app = setup(client().onNotification(c.session.update, ({ params }) => {
    messages.push(params);
    if (params.update.sessionUpdate === 'agent_thought_chunk') progress.resolve(params);
  }));
  const connection = app.connect(ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout),{maxMessageBytes:24*1024*1024}));
  return {
    agent: connection.agent, messages, progress: progress.promise, child,
    frames:()=>wire.split('\n').slice(0,-1).filter(Boolean).map(JSON.parse),
    async close() {
      child.stdin.end();
      const [code] = await closed;
      assert.equal(code, 0, stderr);
      for (const line of wire.trim().split('\n').filter(Boolean)) assert.equal(JSON.parse(line).jsonrpc, '2.0');
    },
  };
}

const initialize = agent => agent.request(a.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
const prompt = (agent, sessionId, text, _meta) => agent.request(a.session.prompt, {
  sessionId, prompt: [{ type: 'text', text }], ...(_meta && { _meta }),
});

test('C36 A351/E16 one outer ACP chat restores independent sessions and can Stop during restore', {timeout: 20_000}, () =>
  withOwnedRun('C36-outer-multiplex', async cwd => {
    const config = await fixture(cwd, {
      providers:{test:{adapter:'acp',controllerIntent:'text',launch:{command:process.execPath,args:[
        fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)), 'c36-continuity-multiplex',
      ]}}}, plugins:[],
    });
    const host = launch(cwd,config);
    try {
      await initialize(host.agent);
      const {sessionId} = await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      const lastText = () => host.messages.filter(item => item.sessionId === sessionId &&
        item.update.sessionUpdate === 'agent_message_chunk' && !item.update._meta?.roleOrchestratorSource).at(-1)?.update.content.text;
      assert.equal((await prompt(host.agent,sessionId,'First operation')).stopReason,'end_turn');
      const first = lastText()?.slice('Continue '.length);
      assert.match(first,/^[\da-f-]{36}$/u);
      assert.equal((await prompt(host.agent,sessionId,'Second operation',{roleOrchestrator:{newOperation:true}})).stopReason,'end_turn');
      const second = lastText()?.slice('Continue '.length);
      assert.match(second,/^[\da-f-]{36}$/u);
      assert.notEqual(first,second);
      const snapshot = async operationId => {
        const directory = join(cwd,'state');
        const snapshots = await Promise.all((await snapshotFiles(directory)).map(async name =>
          JSON.parse(await readFile(join(directory,name),'utf8'))));
        return snapshots.find(item => item.operationId === operationId);
      };
      for (const id of [first,second]) {
        const operationId = await readFile(join(cwd,'native-' + id),'utf8');
        assert.equal((await prompt(host.agent,sessionId,'Continue',{roleOrchestrator:{continueOperationId:operationId}})).stopReason,'end_turn');
        assert.equal(lastText(),'Restored ' + id);
        const saved = await snapshot(operationId);
        const patches = saved.events.flatMap(event => event.observations ?? [])
          .filter(item => /^acp-compaction-\d+$/u.test(item.providerRef)).map(item => item.value);
        assert.deepEqual(patches,[{kind:'compaction_update',compactionId:'same-compaction-id',status:'completed',
          summary:[{type:'text',text:'Summary for ' + id}]}]);
      }
      assert.equal((await prompt(host.agent,sessionId,'Interrupt restore',{roleOrchestrator:{newOperation:true}})).stopReason,'end_turn');
      const third = lastText()?.slice('Continue '.length);
      assert.match(third,/^[\da-f-]{36}$/u);
      const operationId = await readFile(join(cwd,'native-' + third),'utf8');
      await writeFile(join(cwd,'c36-hold-native'),third);
      const held = prompt(host.agent,sessionId,'Stop this turn');
      held.catch(() => {});
      let entered;
      for (let i=0; i<200 && !entered; i++) {
        entered = await readFile(join(cwd,'c36-multiplex-restore-held'),'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (!entered) await delay(20);
      }
      assert.equal(entered,third);
      await host.agent.notify(a.session.cancel,{sessionId});
      assert.equal((await held).stopReason,'cancelled');
      const saved = await snapshot(operationId);
      const receipt = saved.events.filter(event => event.kind === 'attempt.outcome').at(-1);
      assert.equal(receipt.dispatchCertainty,'not_sent');
      assert.equal(receipt.outcome.effect,'none');
      assert.ok(host.messages.every(item => item.sessionId === sessionId));
      assert.doesNotMatch(JSON.stringify(host.messages),/Historical replay must remain quarantined/u);
    } finally { await host.close(); }
  }));

test('external ACP v1 serves separate non-Git sessions, progress, cancellation and reload', { timeout: 12_000 }, () =>
  withOwnedRun('C10-acp', async cwd => {
    const config = await fixture(cwd);
    const first = launch(cwd, config);
    let sessionId;
    try {
      await assert.rejects(first.agent.request(a.initialize, { protocolVersion: 99 }), /Unsupported ACP/);
      const initialized=await initialize(first.agent);
      assert.equal(initialized.agentCapabilities.loadSession, true);
      assert.deepEqual(initialized.agentCapabilities.promptCapabilities,{image:false,audio:false,embeddedContext:false});
      ({ sessionId } = await first.agent.request(a.session.new, { cwd, mcpServers: [] }));
      const second = await first.agent.request(a.session.new, { cwd, mcpServers: [] });
      assert.notEqual(sessionId, second.sessionId);
      const unsupported=await first.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await first.agent.request(a.session.prompt,{
        sessionId:unsupported.sessionId,prompt:[{type:'image',data:'AA==',mimeType:'image/png'}],
      })).stopReason,'refusal');
      assert.ok(first.messages.some(message=>message.sessionId===unsupported.sessionId&&message.update.content?.text?.includes('CAPABILITY_UNAVAILABLE')));
      assert.equal((await prompt(first.agent, sessionId, 'Привет')).stopReason, 'end_turn');
      assert.ok(first.messages.some(message => message.sessionId === sessionId && message.update.content?.text === 'Ответ: Привет'));
      assert.ok(!first.messages.some(message=>message.sessionId===sessionId&&message.update.sessionUpdate==='agent_thought_chunk'));
      const held = prompt(first.agent, second.sessionId, 'hold');
      await first.agent.notify(a.session.cancel, { sessionId: second.sessionId });
      assert.equal((await held).stopReason, 'cancelled');
    } finally { await first.close(); }
    const reopened = launch(cwd, config);
    try {
      await initialize(reopened.agent);
      await reopened.agent.request(a.session.load, { sessionId, cwd, mcpServers: [] });
      assert.deepEqual(reopened.messages.filter(message=>message.update.sessionUpdate!=='available_commands_update'&&!message.update._meta?.roleOrchestratorSource).map(message => message.update.content?.text), ['Привет', 'Ответ: Привет']);
    } finally { await reopened.close(); }
  }));

test('external ACP correlates parallel permission replies and relays only advertised client tools', { timeout: 12_000 }, () =>
  withOwnedRun('C10-acp-relay', async cwd => {
    const config = await fixture(cwd, {
      providers: { test: { adapter: 'acp', launch: { command: process.execPath,
        args: [fileURLToPath(new URL('../fixtures/acp-contract-agent.js', import.meta.url)), 'host-relay'] } } },
      plugins: [],
    });
    const both = Promise.withResolvers();
    const seen = [];
    const reads = [];
    const host = launch(cwd, config, app => app
      .onRequest(c.session.requestPermission, async ({ params }) => {
        seen.push(params);
        if (seen.length === 2) both.resolve();
        await both.promise;
        return { outcome: { outcome: 'selected', optionId: params.sessionId === one ? 'allow' : 'deny' } };
      })
      .onRequest(c.fs.readTextFile, ({ params }) => {
        reads.push(params);
        return { content: 'client bytes' };
      }), ['--relay-client-tools']);
    let one;
    try {
      await host.agent.request(a.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: true } } });
      ({ sessionId: one } = await host.agent.request(a.session.new, { cwd, mcpServers: [] }));
      const { sessionId: two } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
      await Promise.all([prompt(host.agent, one, 'one'), prompt(host.agent, two, 'two')]);
      assert.deepEqual(new Set(seen.map(request => request.sessionId)), new Set([one, two]));
      assert.notEqual(seen[0].toolCall.toolCallId, seen[1].toolCall.toolCallId);
      assert.deepEqual(reads.map(request => [request.sessionId, request.path]), [[one, '/example']]);
      const final = id => host.messages.filter(item => item.sessionId === id && item.update.sessionUpdate === 'agent_message_chunk').at(-1).update.content.text;
      assert.equal(final(one), 'allow:client bytes');
      assert.equal(final(two), 'deny');
    } finally { await host.close(); }
  }));

test('ACP disconnect cancels native interaction or preserves an already completed result and deduplicates a lost acknowledgement', { timeout: 12_000 }, () =>
  withOwnedRun('C10-acp-disconnect', async cwd => {
    const config = await fixture(cwd, {
      providers: { test: { adapter: 'acp', launch: { command: process.execPath,
        args: [fileURLToPath(new URL('../fixtures/acp-contract-agent.js', import.meta.url)), 'host-relay'] } } },
      plugins: [],
    });
    const permission = Promise.withResolvers();
    const first = launch(cwd, config, app => app.onRequest(c.session.requestPermission, ({ params, signal }) => {
      permission.resolve(params);
      return new Promise(resolve => signal.addEventListener('abort', () =>
        resolve({ outcome: { outcome: 'cancelled' } }), { once: true }));
    }));
    await initialize(first.agent);
    const { sessionId } = await first.agent.request(a.session.new, { cwd, mcpServers: [] });
    const meta = { roleOrchestrator: { requestId: 'retry' } };
    const lost = prompt(first.agent, sessionId, 'disconnect test', meta);
    void lost.catch(() => {});
    assert.equal((await permission.promise).sessionId, sessionId);
    await first.close();
    const directory=join(cwd,'state'),reader=createOperationStateStore(directory);
    const journal=JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
    await reader.open();
    let saved;
    try{saved=await reader.load(journal.operations[0]);}finally{await reader.close();}
    assert.ok(['cancelled','finished'].includes(saved.status));
    if(saved.status==='cancelled')assert.equal(saved.cancellation,'shutdown');
    else assert.equal(saved.assessment.answer,'cancelled');

    let repeatedPermission = 0;
    const second = launch(cwd, config, app => app.onRequest(c.session.requestPermission, () => {
      repeatedPermission++;
      return { outcome: { outcome: 'selected', optionId: 'allow' } };
    }));
    try {
      await initialize(second.agent);
      await second.agent.request(a.session.load, { sessionId, cwd, mcpServers: [] });
      assert.equal((await prompt(second.agent, sessionId, 'disconnect test', meta)).stopReason, saved.status==='cancelled'?'cancelled':'end_turn');
      assert.equal(repeatedPermission, 0);
      const answers=second.messages.filter(message => message.update.sessionUpdate === 'agent_message_chunk'&&!message.update._meta?.roleOrchestratorSource);
      if(saved.status==='finished')assert.equal(answers.at(-1).update.content.text,'cancelled');
      else assert.equal(answers.length,0);
      await assert.rejects(prompt(second.agent, sessionId, 'different prompt', meta), /Request id reused/);
    } finally { await second.close(); }
  }));

test('ACP continues in changed cwd and supersedes only the named operation', { timeout: 12_000 }, () =>
  withOwnedRun('C10-acp-supersede', async cwd => {
    const config = await fixture(cwd);
    const next = join(cwd, 'new-directory');
    await mkdir(next);
    const first = launch(cwd, config);
    await initialize(first.agent);
    const { sessionId } = await first.agent.request(a.session.new, { cwd, mcpServers: [] });
    await prompt(first.agent, sessionId, 'initial');
    await first.close();
    const second = launch(cwd, config);
    try {
      await initialize(second.agent);
      await second.agent.request(a.session.load, { sessionId, cwd: next, mcpServers: [] });
      await prompt(second.agent, sessionId, 'cwd');
      assert.equal(second.messages.at(-1).update.content.text, next);
      const hold = prompt(second.agent, sessionId, 'hold', { roleOrchestrator: { newOperation: true } });
      void hold.catch(() => {});
      const path = join(cwd, 'state','sessions-v2',sessionId,'journal.json');
      let current;
      for (let attempt = 0; attempt < 100; attempt++) {
        const saved = JSON.parse(await readFile(path, 'utf8'));
        if (saved.operations.length === 2) { current = saved.operations[1]; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.ok(current, (await readdir(join(cwd, 'state'))).join(','));
      await assert.rejects(prompt(second.agent, sessionId, 'no', {
        roleOrchestrator: { supersedeOperationId: 'wrong' },
      }), /active prompt/);
      const replacement = prompt(second.agent, sessionId, 'replacement', {
        roleOrchestrator: { supersedeOperationId: current },
      });
      assert.equal((await hold).stopReason, 'cancelled');
      assert.equal((await replacement).stopReason, 'end_turn');
      assert.equal(second.messages.at(-1).update.content.text, 'Ответ: replacement');
    } finally { await second.close(); }
  }));

test('API, CLI and ACP share direct, delegated, partial, permission and continuation behavior', { timeout: 20_000 }, () =>
  withOwnedRun('C10-surfaces', async (cwd, spawnSync) => {
    const { openOrchestrator } = await import('../../src/main/index.js');
    const config = await fixture(cwd);
    const api = await openOrchestrator({
      configuration: await readFile(config, 'utf8'), stateDirectory: join(cwd, 'api-state'),
      permissions: { handleRequest: async () => ({ kind: 'selected', option: 'deny' }) },
    });
    const create = (requestId, text) => ({
      schemaVersion: 1, configurationRef: api.configurationRef, requestId, text,
      workspaceContext: { cwd }, attachments: [], userConstraints: [],
    });
    const cli = (...args) => {
      const result = spawnSync(process.execPath, [entry, ...args, '--config', config, '--format', 'json'], { cwd, input: '' });
      assert.equal(result.status, 0, result.stderr);
      return JSON.parse(result.stdout);
    };
    const cases = [['direct', 'Ответ: direct'], ['delegate', 'Delegated result'], ['partial', 'Ответ: partial']];
    try {
      for (const [input, answer] of cases) {
        const result = await (await api.submit(create(input, input))).completion;
        assert.equal(result.assessment.answer, answer);
        assert.equal(result.assessment.overall, input === 'partial' ? 'partial' : 'complete');
        if (input === 'delegate') assert.ok(result.attempts.some(attempt => attempt.actionId === 'delegated'));
        const fromCli = cli('run', input);
        assert.deepEqual(fromCli.assessment, result.assessment);
      }
      const waiting = await (await api.submit(create('clarify', 'clarify'))).completion;
      assert.equal(waiting.waiting.question, 'What scope?');
      const continued = await (await api.resume(waiting.operationId, { requestId: 'answer', text: 'scope',
        questionId: waiting.waiting.questionId })).completion;
      assert.equal(continued.assessment.answer, 'Ответ: scope');
      assert.equal(continued.attempts.length, 2);
      assert.equal((await (await api.resume(waiting.operationId)).completion).revision, continued.revision);
      const cliWaiting = cli('run', 'clarify');
      assert.equal(cliWaiting.waiting.question, waiting.waiting.question);
      const cliContinued = cli('resume', cliWaiting.operationId, '--question', cliWaiting.waiting.questionId, 'scope');
      assert.deepEqual(cliContinued.assessment, continued.assessment);
      assert.equal(cli('resume', cliWaiting.operationId).revision, cliContinued.revision);
      assert.equal(cli('run', 'permission').assessment.answer, 'unavailable');
      assert.equal((await (await api.submit(create('permission', 'permission'))).completion).assessment.answer, 'deny');
      const requested = Promise.withResolvers();
      const unsubscribe = api.subscribe(event => {
        if (event.eventName === 'controller.requested') requested.resolve();
      });
      const held = await api.submit(create('held', 'hold'));
      await requested.promise;
      await api.cancel(held.operation.operationId);
      assert.equal((await held.completion).status, 'cancelled');
      unsubscribe();
    } finally { await api.close(); }

    const host = launch(cwd, config, app => app.onRequest(c.session.requestPermission, () =>
      ({ outcome: { outcome: 'selected', optionId: 'deny' } })));
    try {
      await initialize(host.agent);
      const { sessionId } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
      for (const [input, answer] of [...cases, ['permission', 'deny'], ['clarify', 'What scope?']]) {
        await prompt(host.agent, sessionId, input, { roleOrchestrator: { newOperation: true } });
        assert.equal(host.messages.at(-1).update.content.text, answer);
      }
      await prompt(host.agent, sessionId, 'scope');
      assert.equal(host.messages.at(-1).update.content.text, 'Ответ: scope');
    } finally { await host.close(); }
  }));

test('external ACP keeps a background worker permission and client read after clarification', { timeout: 12_000 }, () =>
  withOwnedRun('C10-acp-background-relay', async cwd => {
    const config = await fixture(cwd, {
      profiles: { primary: { provider: 'test', model: 'fixture' }, relay: { provider: 'nested', model: 'fixture' } },
      providers: {
        test: { adapter: 'host-fixture' },
        nested: { adapter: 'acp', launch: { command: process.execPath,
          args: [fileURLToPath(new URL('../fixtures/acp-contract-agent.js', import.meta.url)), 'host-relay'] } },
      },
      resources: { invocationTimeoutMs: 4000 },
    });
    const permissions = [];
    const reads = [];
    const host = launch(cwd, config, app => app
      .onRequest(c.session.requestPermission, ({ params }) => {
        permissions.push(params.sessionId);
        return { outcome: { outcome: 'selected', optionId: 'allow' } };
      })
      .onRequest(c.fs.readTextFile, ({ params }) => {
        reads.push(params.sessionId);
        return { content: 'late client bytes' };
      }), ['--relay-client-tools']);
    try {
      await host.agent.request(a.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: true } } });
      const { sessionId } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
      assert.equal((await prompt(host.agent, sessionId, 'relay-clarify')).stopReason, 'end_turn');
      assert.equal(host.messages.at(-1).update.content.text, 'While the worker runs?');
      assert.deepEqual(permissions, []);
      const directory=join(cwd,'state');
      const journal=JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
      const operationId=journal.operations[0];
      const peer=createOperationStateStore(directory);await peer.open();
      try{await assert.rejects(peer.acquireOperation(operationId),{code:'STATE_STORE_IN_USE'});}finally{await peer.close();}
      await writeFile(join(cwd, 'relay-go'), '');
      let result;
      for (let i = 0; i < 200 && result === undefined; i++) {
        result = await readFile(join(cwd, 'relay-result'), 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        // The fixture publishes via writeFile; existence may precede the first
        // bytes under full-suite load. An empty in-flight read is not completion.
        if(result==='')result=undefined;
        if (result === undefined) await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(result, 'allow:late client bytes');
      assert.deepEqual(permissions, [sessionId]);
      assert.deepEqual(reads, [sessionId]);
      // The result marker precedes the provider outcome. Wait for the actual
      // durable Worker terminal receipt and release of its ownership.
      const reader=createOperationStateStore(directory);await reader.open();
      try{
        let persisted;
        for(let i=0;i<200;i++){
          persisted=await reader.load(operationId);
          if(persisted.attempts.every(attempt=>attempt.status==='terminal'))break;
          await delay(10);
        }
        assert.ok(persisted.attempts.some(attempt=>attempt.actionId!==attempt.attemptId&&attempt.status==='terminal'));
        assert.ok(persisted.attempts.every(attempt=>attempt.status==='terminal'));
      }finally{await reader.close();}
    } finally { await host.close(); }
  }));

test('external ACP resolves project profile and resources in the session cwd on each operation', { timeout: 12_000 }, () =>
  withOwnedRun('C10-acp-project', async cwd => {
    const config = await fixture(cwd, {
      profiles: Object.fromEntries(['primary', 'a', 'b'].map(id => [id, { provider: 'test', model: 'fixture' }])),
    });
    const workspaces = await Promise.all(['a', 'b'].map(async (id, index) => {
      const project = join(cwd, id);
      await mkdir(project);
      await writeFile(join(project, '.role-orchestrator.json'), JSON.stringify({
        schemaVersion: 1, controllerProfile: id, resources: { invocationTimeoutMs: 3000 + index, maxInvocationsPerOperation: 3 - index },
      }));
      return project;
    }));
    const host = launch(cwd, config);
    try {
      await initialize(host.agent);
      const sessions = [];
      for (const [index, project] of workspaces.entries()) {
        const { sessionId } = await host.agent.request(a.session.new, { cwd: project, mcpServers: [] });
        sessions.push(sessionId);
        await prompt(host.agent, sessionId, 'settings');
        assert.deepEqual(JSON.parse(host.messages.at(-1).update.content.text), [index === 0 ? 'a' : 'b', 3000 + index]);
      }
      const directory = join(cwd, 'state');
      const files = await snapshotFiles(directory);
      const limits = await Promise.all(files.map(async file => JSON.parse(await readFile(join(directory, file), 'utf8')).limits.maxInvocations));
      assert.deepEqual(limits.sort(), [2, 3]);
      await host.agent.request(a.session.load, { sessionId: sessions[0], cwd: workspaces[1], mcpServers: [] });
      await prompt(host.agent, sessions[0], 'settings');
      assert.deepEqual(JSON.parse(host.messages.at(-1).update.content.text), ['b', 3001]);
    } finally { await host.close(); }
  }));

test('CLI can inspect and cancel live ACP work while new prompts stay with ACP',
  { timeout: 12_000, skip: process.env.C10_SOCKET_UNAVAILABLE === '1' }, () =>
    withOwnedRun('C10-acp-local-control', async (cwd, spawnSync) => {
      const config = await fixture(cwd);
      const host = launch(cwd, config);
      try {
        await initialize(host.agent);
        const { sessionId } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
        const held = prompt(host.agent, sessionId, 'hold');
        void held.catch(() => {});
        assert.equal((await host.progress).update.content.text,'Fixture native hold');
        const state = join(cwd, 'state');
        const file = (await snapshotFiles(state))[0];
        const { operationId } = JSON.parse(await readFile(join(state, file), 'utf8'));
        const cli = (...args) => spawnSync(process.execPath, [entry, ...args, '--config', config, '--format', 'json'], { cwd });
        const inspected = cli('inspect', operationId);
        assert.equal(inspected.status, 0, inspected.stderr);
        assert.equal(JSON.parse(inspected.stdout).status, 'active');
        assert.equal(cli('run', 'new').status,0);
        assert.match(cli('resume',operationId).stderr, /CONTROL_ACP_SESSION_REQUIRED/);
        const cancelled = cli('cancel', operationId);
        assert.equal(cancelled.status, 0, cancelled.stderr);
        assert.equal(JSON.parse(cancelled.stdout).status, 'cancelled');
        assert.equal((await held).stopReason, 'cancelled');
      } finally { await host.close(); }
    }));

test('explicit ACP terminal release detaches ownership and its abort listener', async () => {
  const stop = new AbortController();
  const lifecycle = new AbortController();
  const calls = [];
  const relay = createAcpRelay(() => ({
    sessionId: 'external', signal: stop.signal, capabilities: { terminal: true },
    client: { async request(method, params) {
      calls.push([method, params.sessionId]);
      return method === c.terminal.create ? { terminalId: 'terminal' } : {};
    } },
  }));
  const scope = { operationId: 'operation', attemptId: 'attempt', signal: stop.signal, lifecycleSignal: lifecycle.signal };
  await relay.bridge[c.terminal.create]({ sessionId: 'inner', command: 'fixture' }, scope);
  assert.equal(getEventListeners(lifecycle.signal, 'abort').length, 1);
  await relay.bridge[c.terminal.release]({ sessionId: 'inner', terminalId: 'terminal' }, scope);
  assert.equal(getEventListeners(lifecycle.signal, 'abort').length, 0);
  lifecycle.abort();
  assert.deepEqual(calls, [[c.terminal.create, 'external'], [c.terminal.release, 'external']]);
  await assert.rejects(relay.bridge[c.terminal.output]({ sessionId: 'inner', terminalId: 'terminal' }, scope), /Unknown terminal/);
});


test('C13 ACP extension routing is explicitly enabled, session scoped and preserves opaque payload', { timeout: 12_000 }, () =>
  withOwnedRun('C13-acp-extension', async cwd => {
    const config = await fixture(cwd, {
      providers: { test: { adapter: 'acp', launch: { command: process.execPath,
        args: [fileURLToPath(new URL('../fixtures/acp-contract-agent.js', import.meta.url)), 'host-extension'] } } }, plugins: [],
    });
    const capabilities = { fs: { readTextFile: true }, terminal: true, _meta: {
      roleOrchestratorExtensions: { requests: ['_ro/echo', '_ro/unknown', 'session/new'], notifications: ['_ro/notice'] },
      unrelated: { opaque: [1, false] },
    } };
    for (const enabled of [false, true]) {
      const notices = [], requests = [];
      const host = launch(cwd, config, app => app.onRequest('*', ({ method, params }) => {
        assert.equal(method, '_ro/echo');
        requests.push(params);
        return { answer: params.objective };
      }).onNotification('*', ({ method, params }) => {
        if (method === '_ro/notice') notices.push(params);
      }), enabled ? ['--relay-client-extension', '_ro/echo', '--relay-client-extension', '_ro/notice'] : []);
      try {
        await host.agent.request(a.initialize, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: capabilities });
        const { sessionId: one } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
        const { sessionId: two } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
        await Promise.all([prompt(host.agent, one, 'one'), prompt(host.agent, two, 'two')]);
        const answer = id => host.messages.filter(x => x.sessionId === id && x.update.sessionUpdate === 'agent_message_chunk').at(-1).update.content.text;
        assert.equal(answer(one), enabled ? 'one' : 'unavailable');
        assert.equal(answer(two), enabled ? 'two' : 'unavailable');
        assert.equal(requests.length, enabled ? 2 : 0);
        assert.equal(notices.length, enabled ? 2 : 0);
        if (enabled) {
          assert.deepEqual(new Set(requests.map(x => x.sessionId)), new Set([one, two]));
          for (const request of requests) {
            assert.deepEqual(request.nested, { sessionId: 'opaque', arbitrary: [1, null] });
            assert.deepEqual(notices.find(x => x.sessionId === request.sessionId), request);
          }
        }
      } finally { await host.close(); }
    }
  }));


test('C13 ACP native form interaction negotiates actual client capability and keeps replies session scoped', { timeout: 12_000 }, () =>
  withOwnedRun('C13-acp-form', async cwd => {
    const config = await fixture(cwd, { providers: { test: { adapter: 'acp', launch: { command: process.execPath,
      args: [fileURLToPath(new URL('../fixtures/acp-contract-agent.js', import.meta.url)), 'host-elicitation'] } } }, plugins: [] });
    for (const enabled of [false, true]) {
      const seen = [];
      const host = launch(cwd, config, app => app.onRequest(c.elicitation.create, ({ params }) => {
        seen.push(params);
        assert.equal(params.message, 'Which value?');
        assert.deepEqual(params.requestedSchema.required, ['value']);
        return { action: 'accept', content: { value: params.sessionId } };
      }));
      try {
        await host.agent.request(a.initialize, { protocolVersion: PROTOCOL_VERSION,
          clientCapabilities: enabled ? { elicitation: { form: {}, url: {} } } : {} });
        const { sessionId: one } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
        const { sessionId: two } = await host.agent.request(a.session.new, { cwd, mcpServers: [] });
        await Promise.all([prompt(host.agent, one, 'one'), prompt(host.agent, two, 'two')]);
        const answer = id => host.messages.filter(x => x.sessionId === id && x.update.sessionUpdate === 'agent_message_chunk').at(-1).update.content.text;
        assert.equal(answer(one), enabled ? one : 'unavailable');
        assert.equal(answer(two), enabled ? two : 'unavailable');
        assert.equal(seen.length, enabled ? 2 : 0);
      } finally { await host.close(); }
    }
  }));

test('C14 standard ACP maps only actual native thinking, tools, Controller plan and final once', {timeout:20000}, () =>
  withOwnedRun('C14-acp-ux', async cwd => {
    const config = await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[
      fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)), 'host-native-ux']}}},plugins:[]});
    const host=launch(cwd,config,app=>app,['--presentation','detailed']);
    try {
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await prompt(host.agent,sessionId,'native UX')).stopReason,'end_turn');
      const updates=host.messages.filter(item=>item.sessionId===sessionId).map(item=>item.update);
      const thoughts=updates.filter(x=>x.sessionUpdate==='agent_thought_chunk');
      assert.ok(thoughts.length>=3);
      assert.ok(thoughts.every(x=>x.content.text.startsWith('Native thought ')));
      assert.ok(thoughts.every(x=>x.messageId==null&&x._meta.roleOrchestratorSource.operationId));
      assert.ok(new Set(thoughts.map(x=>x._meta.roleOrchestratorSource.attemptId)).size>=3);
      const calls=updates.filter(x=>x.sessionUpdate==='tool_call');
      const changed=updates.filter(x=>x.sessionUpdate==='tool_call_update');
      assert.ok(calls.length>=3);
      assert.equal(new Set(calls.map(x=>x.toolCallId)).size,calls.length);
      assert.deepEqual(new Set(changed.map(x=>x.toolCallId)),new Set(calls.map(x=>x.toolCallId)));
      const plans=updates.filter(x=>x.sessionUpdate==='plan');
      assert.ok(plans.length>=1);
      assert.ok(plans.every(x=>x.entries.every(e=>!e.content.includes('worker-'))));
      assert.deepEqual(updates.filter(x=>x.sessionUpdate==='agent_message_chunk'&&!x._meta?.roleOrchestratorSource).map(x=>x.content.text),['Native final once']);
    } finally {await host.close();}
  }));

test('C14R.2 background old operation requests during new prompt stay correlated and return to A', {timeout:15000},()=>withOwnedRun('C14R-old-new',async cwd=>{
  const config=await fixture(cwd,{profiles:{primary:{provider:'test',model:'fixture'},relay:{provider:'nested',model:'fixture'}},
    providers:{test:{adapter:'host-fixture'},nested:{adapter:'acp',launch:{command:process.execPath,args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'host-relay-concurrent']}}},
    resources:{invocationTimeoutMs:8000}});
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),permissions=[],forms=[],extensions=[],notices=[],reads=[];
  const host=launch(cwd,config,app=>app.onRequest(c.session.requestPermission,async({params})=>{
    permissions.push(params);
    if(params.toolCall.title==='fixture:read'){entered.resolve();await release.promise;return {outcome:{outcome:'selected',optionId:'deny'}};}
    assert.equal(params.toolCall.title,'slow-relay');return {outcome:{outcome:'selected',optionId:'allow'}};
  }).onRequest(c.elicitation.create,({params})=>{forms.push(params);return {action:'accept',content:{value:'old-form'}};})
  .onRequest(c.fs.readTextFile,({params})=>{reads.push(params);return {content:'old-file'};})
  .onRequest('*',({method,params})=>{assert.equal(method,'_ro/echo');extensions.push(params);return {answer:'old-extension'};})
  .onNotification('*',({method,params})=>{if(method==='_ro/notice')notices.push(params);}),
  ['--relay-client-tools','--relay-client-extension','_ro/echo','--relay-client-extension','_ro/notice']);
  try{
    await host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:{fs:{readTextFile:true},elicitation:{form:{}},
      _meta:{roleOrchestratorExtensions:{requests:['_ro/echo'],notifications:['_ro/notice']}}}});
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    await prompt(host.agent,sessionId,'relay-clarify');assert.equal(host.messages.at(-1).update.content.text,'While the worker runs?');
    const b=prompt(host.agent,sessionId,'permission',{roleOrchestrator:{newOperation:true}});
    await entered.promise;await writeFile(join(cwd,'relay-go'),'');
    let result;
    for(let i=0;i<400&&result===undefined;i++){
      result=await readFile(join(cwd,'relay-result'),'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;});
      if(result===undefined)await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(result,'allow:old-file:old-form:old-extension');
    assert.equal(permissions.length,2);const [newer,older]=permissions.map(x=>x._meta.roleOrchestratorSource);
    assert.notEqual(newer.operationId,older.operationId);
    assert.equal(forms[0]._meta.roleOrchestratorSource.operationId,older.operationId);
    assert.equal(forms[0]._meta.roleOrchestratorSource.attemptId,older.attemptId);
    assert.equal(forms[0].toolCallId,permissions[1].toolCall.toolCallId);
    assert.deepEqual(extensions,notices);assert.equal(extensions[0].sessionId,sessionId);assert.equal(reads[0].sessionId,sessionId);
    assert.deepEqual(extensions[0].nested,{sessionId:'opaque'});
    release.resolve();await b;assert.equal(host.messages.at(-1).update.content.text,'deny');
    await prompt(host.agent,sessionId,'resume A',{roleOrchestrator:{continueOperationId:older.operationId}});
    assert.equal(host.messages.at(-1).update.content.text,'Ответ: resume A');
  }finally{release.resolve();await host.close();}
}));

test('C14R.6 negotiated standard notices show committed findings and lifecycle without history replay', {timeout:20000},()=>withOwnedRun('C14R-notices',async cwd=>{
  const config=await fixture(cwd);
  for(const enabled of [false,true]){
    const host=launch(cwd,config,app=>app,['--presentation','detailed','--progress-display','notices']);
    try{
      await host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:enabled?{session:{notices:{}}}:{}});
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      await prompt(host.agent,sessionId,'notice-delegate');
      const updates=host.messages.map(x=>x.update);
      const notices=updates.filter(x=>x.sessionUpdate==='notice');
      assert.deepEqual(updates.filter(x=>x.sessionUpdate==='agent_message_chunk').map(x=>x.content.text),['Notice final']);
      if(enabled){
        assert.ok(notices.some(x=>x._meta.roleOrchestratorSource.eventName==='controller.ready'));
        assert.ok(notices.some(x=>x._meta.roleOrchestratorSource.eventName==='attempt.outcome'));
        const finding=notices.find(x=>x._meta.roleOrchestratorSource.findingId==='notice-finding');
        assert.ok(finding);assert.match(finding.description,/Model-authored notice/);assert.match(finding.description,/fixture uncertainty/);
        assert.equal(finding._meta.roleOrchestratorSource.source,'recorded_finding');
        assert.ok(finding._meta.roleOrchestratorSource.operationId);
      }else assert.equal(notices.length,0);
      const before=host.messages.length;
      await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      assert.ok(host.messages.slice(before).every(x=>x.update.sessionUpdate!=='notice'));
      const next=host.messages.length;
      await prompt(host.agent,sessionId,'another',{roleOrchestrator:{newOperation:true}});
      assert.ok(host.messages.slice(next).every(x=>x.update._meta?.roleOrchestratorSource?.findingId!=='notice-finding'));
      assert.equal(host.messages.at(-1).update.content.text,'Ответ: another');
    }finally{await host.close();}
  }
}));

test('C15.4 standard ACP inline default emits compact attributed facts, native final once and no notices', {timeout:20000},()=>withOwnedRun('C15-inline',async cwd=>{
  const config=await fixture(cwd);
  for(const enabled of [false,true]){
    const host=launch(cwd,config);
    try{
      await host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:enabled?{session:{notices:{}}}:{}});
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      await prompt(host.agent,sessionId,'notice-delegate');
      const updates=host.messages.map(x=>x.update);
      const own=updates.filter(x=>x.sessionUpdate==='agent_message_chunk'&&x.messageId?.startsWith('ro:'));
      assert.ok(own.length>=2);
      assert.ok(own.every(x=>x._meta.roleOrchestratorSource.operationId&&
        x.content.text.includes('RO ·')===(x._meta.roleOrchestratorSource.eventName!=='controller.ready')));
      assert.equal(own.filter(x=>x._meta.roleOrchestratorSource.eventName==='operation.accepted').length,0);
      assert.ok(own.some(x=>x._meta.roleOrchestratorSource.eventName==='controller.ready'));
      assert.ok(own.some(x=>x._meta.roleOrchestratorSource.findingId==='notice-finding'));
      assert.equal(new Set(own.map(x=>x.messageId)).size,own.length);
      assert.equal(updates.filter(x=>x.sessionUpdate==='notice').length,0);
      assert.equal(updates.at(-1).content.text,'Notice final');
      assert.equal(updates.filter(x=>x.content?.text==='Notice final').length,1);
    }finally{await host.close();}
  }
}));

test('C15.5 ACP history preserves A B A user order and exact historical retry after continuation', {timeout:20000},()=>withOwnedRun('C15-history',async cwd=>{
  const config=await fixture(cwd);
  const host=launch(cwd,config);
  let sessionId,operationA;
  try{
    await initialize(host.agent);
    ({sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]}));
    const first={roleOrchestrator:{requestId:'r1'}};
    await prompt(host.agent,sessionId,'clarify',first);
    operationA=host.messages.find(x=>x.update._meta?.roleOrchestratorSource?.eventName==='controller.ready').update._meta.roleOrchestratorSource.operationId;
    assert.equal(host.messages.at(-1).update.content.text,'What scope?');
    await prompt(host.agent,sessionId,'B',{roleOrchestrator:{requestId:'b',newOperation:true}});
    await prompt(host.agent,sessionId,'scope',{roleOrchestrator:{requestId:'r2',continueOperationId:operationA}});
    assert.equal(host.messages.at(-1).update.content.text,'Ответ: scope');
    await prompt(host.agent,sessionId,'clarify',first);
    assert.equal(host.messages.at(-1).update.content.text,'What scope?');
  }finally{await host.close();}
  const reopened=launch(cwd,config);
  try{
    await initialize(reopened.agent);
    await reopened.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const plain=messages=>messages.filter(x=>x.update.sessionUpdate!=='available_commands_update'&&!x.update._meta?.roleOrchestratorSource).map(x=>x.update.content?.text);
    assert.deepEqual(plain(reopened.messages),['clarify','What scope?','B','Ответ: B','scope','Ответ: scope']);
    const own=reopened.messages.filter(x=>x.update.messageId?.startsWith('ro:')).map(x=>x.update.messageId);
    assert.ok(own.length>3);
    const before=reopened.messages.length;
    await reopened.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.deepEqual(plain(reopened.messages.slice(before)),plain(reopened.messages.slice(0,before)));
    assert.deepEqual(reopened.messages.slice(before).filter(x=>x.update.messageId?.startsWith('ro:')).map(x=>x.update.messageId),own);
  }finally{await reopened.close();}
}));


test('C15R ACP native sparse updates remain unfiltered by CLI projection',{timeout:20000},()=>withOwnedRun('C15R-native-stream',async cwd=>{
  const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,
    args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'c15r-transcript']}}},plugins:[]});
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    await prompt(host.agent,sessionId,'transcript');
    const updates=host.messages.map(m=>m.update);
    const tools=updates.filter(u=>u.sessionUpdate==='tool_call'||u.sessionUpdate==='tool_call_update');
    assert.equal(tools.length,6);
    assert.equal(tools[0].toolCallId,tools[3].toolCallId);
    assert.equal(tools[1].title,'git show HEAD');assert.equal(tools[2].title,'git show HEAD');
    assert.equal(tools[3].title??undefined,undefined);
    assert.equal(tools[3].status,'completed');assert.equal(tools[5].status,'failed');
    assert.deepEqual(updates.filter(u=>u.sessionUpdate==='agent_thought_chunk').map(u=>u.content.text),['Inspect',' the commit.\nRead the diff.','Version only.']);
    assert.equal(updates.filter(u=>u.content?.text==='Version updated.').length,1);
    assert.ok(updates.some(u=>u.messageId?.startsWith('ro:')));
    assert.equal(updates.filter(u=>u.sessionUpdate==='notice').length,0);
  }finally{await host.close();}
}));

test('C15R SDK session.load preserves actual reducer report classifications and stable IDs',{timeout:20000},()=>withOwnedRun('C15R-history-sdk',async cwd=>{
  const config=await fixture(cwd),directory=join(cwd,'state');
  const sessionId='12345678-1234-1234-1234-123456789abc',operationId='history-op';
  let state=createOperation(operationId,coreRequest({requestId:'acp:'+sessionId+':r'}),'authority',{maxInvocations:3,maxConcurrentInvocations:2},0);
  const store=createLocalStateStore(directory),diagnostics=[];
  await mkdir(directory);await store.open();
  try{
    assert.equal((await store.commit(operationId,null,state)).kind,'committed');
    async function commit(eventId,kind,fields){
      const transition=applyEvent(state,{eventId,kind,operationId,receivedAt:state.revision+1,...fields});
      assert.equal(transition.kind,'applied',eventId);
      assert.equal((await store.commit(operationId,state.revision,transition.state)).kind,'committed');
      state=transition.state;diagnostics.push(transition.diagnostic);
    }
    for(const attemptId of ['a','b']){
      await commit('reserve-'+attemptId,'attempt.reserved',{attemptId,actionId:attemptId});
      await commit('dispatch-'+attemptId,'attempt.dispatched',{attemptId,route:{profileId:'primary',providerId:'test',model:'fixture',configurationRef:'test-config'}});
    }
    await commit('ordinary','attempt.outcome',{outcome:coreOutcome('a'),dispatchCertainty:'sent'});
    await commit('cancel','operation.cancelled',{source:'client'});
    await commit('late','attempt.outcome',{outcome:coreOutcome('b',{terminal:'unknown',effect:'unknown'}),dispatchCertainty:'unknown'});
    await commit('enrich','attempt.outcome',{outcome:coreOutcome('b',{terminal:'completed',effect:'confirmed'}),dispatchCertainty:'sent',late:true});
    await commit('conflict','attempt.outcome',{outcome:coreOutcome('b',{terminal:'failed',effect:'none'}),dispatchCertainty:'sent',late:true});
  }finally{await store.close();}
  await writeFile(join(directory,'client-session-'+sessionId+'.json'),JSON.stringify({sessionId,cwd,operations:[operationId],
    requests:[{requestId:'r',fingerprint:'fixture',operationId,responseEventId:'cancel',progressDisplay:'inline'}]}));
  const host=launch(cwd,config,app=>app,['--presentation','detailed']);
  try{
    await initialize(host.agent);
    const load=()=>host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const loaded=await load();assert.deepEqual(loaded.configOptions,[]);
    await assert.rejects(host.agent.request(a.session.setConfigOption,{sessionId,configId:'controllerProfile',value:'primary'}),/read-only/);
    const first=host.messages.map(x=>x.update);
    for(const eventId of ['ordinary','late','enrich','conflict']){
      const actual=diagnostics.find(d=>d.eventId===eventId);
      const update=first.find(u=>u._meta?.roleOrchestratorSource?.eventId===eventId);
      assert.equal(update._meta.roleOrchestratorSource.eventName,actual.eventName);
      assert.equal(update._meta.roleOrchestratorSource.reasonCode,actual.reasonCode);
      assert.equal(update._meta.roleOrchestratorSource.recovered,true);
      assert.ok(update.messageId.startsWith('ro:'));
    }
    assert.match(first.find(u=>u._meta?.roleOrchestratorSource?.eventId==='conflict').content.text,/Outcome discrepancy/);
    const before=host.messages.length;await load();
    assert.deepEqual(host.messages.slice(before).map(x=>x.update),first);
    // R9: closing a legacy read-only attachment does not mutate its history.
    const historicalPath=join(directory,'client-session-'+sessionId+'.json');
    const historicalBytes=await readFile(historicalPath);
    assert.deepEqual(await host.agent.request(a.session.close,{sessionId}),{});
    assert.deepEqual(await host.agent.request(a.session.close,{sessionId}),{});
    assert.deepEqual(await readFile(historicalPath),historicalBytes);
    await assert.rejects(prompt(host.agent,sessionId,'closed'),/Create or load|closed/);
    const reloaded=host.messages.length;await load();
    assert.deepEqual(host.messages.slice(reloaded).map(x=>x.update),first);
  }finally{await host.close();}
}));


test('C15R.6 external ACP SDK retains native form and permission schema without CLI rewriting',{timeout:20000},()=>
 withOwnedRun('C15R6-acp-native',async cwd=>{
  const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,
    args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'c15r6-interaction']}}},plugins:[]});
  const forms=[],permissions=[];
  const host=launch(cwd,config,app=>app
    .onRequest(c.session.requestPermission,({params})=>{permissions.push(params);
      return {outcome:{outcome:'selected',optionId:'deny'}};})
    .onRequest(c.elicitation.create,({params})=>{forms.push(params);
      return {action:'accept',content:{choice:'stop'}};}));
  try{
    await host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:{elicitation:{form:{}}}});
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    await prompt(host.agent,sessionId,'native');
    assert.equal(permissions.length,1);assert.equal(permissions[0].options[1].optionId,'option 1');
    assert.equal(forms.length,1);
    assert.equal(forms[0].requestedSchema.properties.choice.oneOf[1].const,'stop');
    assert.equal(forms[0].requestedSchema.properties.note.title,'Optional context');
    assert.deepEqual(forms[0].requestedSchema.required,['choice']);
    const updates=host.messages.map(x=>x.update);
    assert.ok(updates.filter(u=>u.sessionUpdate==='agent_thought_chunk').length>=30);
    assert.equal(updates.filter(u=>u.sessionUpdate==='tool_call_update').length,2);
    const final=updates.filter(u=>u.sessionUpdate==='agent_message_chunk'&&
      !u._meta?.roleOrchestratorSource&&u.content?.text?.startsWith('### Native answer'));
    assert.equal(final.length,1);assert.match(final[0].content.text,/Choice: stop/);
  }finally{await host.close();}
}));

test('A116/A120 standard ACP SDK delivers real Controller plan in every mode without Worker plans or history synthesis',
  {timeout:30000},()=>withOwnedRun('C15R-GUI-native-plan',async cwd=>{
  const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,
    args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'host-native-ux']}}},plugins:[]});
  for(const mode of ['compact','detailed','debug']){
    const host=launch(cwd,config,app=>app,['--presentation',mode]);
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await prompt(host.agent,sessionId,'native plan')).stopReason,'end_turn');
      const updates=host.messages.map(x=>x.update);
      const plans=updates.filter(x=>x.sessionUpdate==='plan');
      assert.ok(plans.length>=1,mode);
      assert.ok(plans.every(x=>x.entries.length===1&&x.entries[0].content.startsWith('Native plan ')),mode);
      assert.ok(plans.every(x=>x._meta.roleOrchestratorSource.invocationKind==='controller'),mode);
      assert.ok(plans.every(x=>!x.entries.some(row=>row.content.includes('worker-'))),mode);
      assert.equal(updates.filter(x=>x.sessionUpdate==='agent_message_chunk'&&!x._meta?.roleOrchestratorSource).map(x=>x.content.text).join(''),'Native final once');
      assert.ok(updates.filter(x=>x.sessionUpdate==='agent_thought_chunk').length>=3,mode);
      assert.ok(updates.filter(x=>x.sessionUpdate==='tool_call').length>=3,mode);
      const before=host.messages.length;
      await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      const replay=host.messages.slice(before).map(x=>x.update);
      assert.equal(replay.filter(x=>x.sessionUpdate==='plan').length,0,mode);
      assert.equal(replay.filter(x=>x.sessionUpdate==='agent_thought_chunk').length,0,mode);
      assert.equal(replay.filter(x=>x.sessionUpdate==='tool_call').length,0,mode);
      assert.equal(replay.filter(x=>x.sessionUpdate==='agent_message_chunk'&&!x._meta?.roleOrchestratorSource).map(x=>x.content.text).join(''),'Native final once');
    }finally{await host.close();}
  }
}));

test('A118/A121 client SDK receives original Markdown answer after RO-owned progress and repeated load',
  {timeout:12000},()=>withOwnedRun('C15R-GUI-markdown',async cwd=>{
  const config=await fixture(cwd);
  const input='### markdown\\n**bold** \`code\` [link](https://example.test) 🌍';
  const expected='Ответ: '+input;
  const host=launch(cwd,config);
  let sessionId;
  try{
    await initialize(host.agent);
    ({sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]}));
    assert.equal((await prompt(host.agent,sessionId,input)).stopReason,'end_turn');
    const plain=host.messages.filter(x=>x.update.sessionUpdate==='agent_message_chunk'&&!x.update._meta?.roleOrchestratorSource);
    assert.deepEqual(plain.map(x=>x.update.content.text),[expected]);
    assert.ok(host.messages.some(x=>x.update.messageId?.startsWith('ro:')));
    const before=host.messages.length;
    await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const replay=host.messages.slice(before).map(x=>x.update);
    assert.deepEqual(replay.filter(x=>x.sessionUpdate==='agent_message_chunk'&&!x._meta?.roleOrchestratorSource).map(x=>x.content.text),[expected]);
    assert.deepEqual(replay.filter(x=>x.sessionUpdate==='user_message_chunk').map(x=>x.content.text),[input]);
  }finally{await host.close();}
}));

test('R2 real ACP SDK compact omits accepted/assessment decoration and keeps native Controller/Workers',
  {timeout:30000},()=>withOwnedRun('C15R-GUI-R2-native-compact',async cwd=>{
  const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,
    args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'host-native-ux']}}},plugins:[]});
  for(const mode of ['compact','detailed','debug']){
    const host=launch(cwd,config,app=>app,['--presentation',mode]);
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      const reply=await prompt(host.agent,sessionId,'Check sources');
      assert.equal(reply.stopReason,'end_turn');
      const updates=host.messages.map(x=>x.update);
      const owned=updates.filter(x=>x._meta?.roleOrchestratorSource?.eventName);
      const names=owned.map(x=>x._meta.roleOrchestratorSource.eventName);
      assert.equal(names.includes('operation.accepted'),mode!=='compact',mode);
      assert.equal(names.includes('operation.finished'),mode!=='compact',mode);
      const starts=owned.filter(x=>x._meta.roleOrchestratorSource.eventName==='controller.ready');
      assert.ok(starts.length>=1,mode);
      assert.equal(starts.length,new Set(starts.map(x=>x._meta.roleOrchestratorSource.attemptId)).size);
      for(const start of starts){
        assert.match(start.content.text,/— started · new native session/);
        assert.doesNotMatch(start.content.text,/RO ·/);
        assert.equal(start._meta.roleOrchestratorSource.source,'execution');
      }
      assert.ok(updates.indexOf(starts[0])<updates.findIndex(x=>x.sessionUpdate==='agent_thought_chunk'));
      assert.equal(updates.filter(x=>x.sessionUpdate==='plan').length>=1,true,mode);
      assert.ok(updates.some(x=>x.sessionUpdate==='agent_thought_chunk'),mode);
      assert.ok(updates.some(x=>x.sessionUpdate==='tool_call_update'),mode);
      assert.deepEqual(updates.filter(x=>x.sessionUpdate==='agent_message_chunk'&&!x._meta?.roleOrchestratorSource)
        .map(x=>x.content.text),['Native final once']);
      if(mode==='compact'){
        const dispatch=owned.filter(x=>x._meta.roleOrchestratorSource.eventName==='attempt.dispatched');
        assert.ok(dispatch.length>=1);
        assert.ok(starts[0].content.text.includes('Controller · primary'));
        assert.ok(dispatch.every(x=>x._meta.roleOrchestratorSource.invocationKind==='delegate'));
        assert.ok(dispatch.some(x=>x._meta.roleOrchestratorSource.invocationKind==='delegate'&&
          x._meta.roleOrchestratorSource.profileId==='primary'));
        assert.ok(dispatch.every(x=>!x.content.text.includes('Attempt outcome reported')));
        assert.ok(dispatch.every(x=>!x.content.text.includes('Dispatched ·')));
      }
      const before=host.messages.length;
      await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      const replay=host.messages.slice(before).map(x=>x.update);
      const recovered=replay.filter(x=>x._meta?.roleOrchestratorSource?.eventName);
      assert.equal(recovered.some(x=>x._meta.roleOrchestratorSource.eventName==='controller.ready'),false);
      assert.equal(recovered.some(x=>x._meta.roleOrchestratorSource.eventName==='operation.accepted'),
        mode!=='compact',mode);
      assert.equal(recovered.some(x=>x._meta.roleOrchestratorSource.eventName==='operation.finished'),
        mode!=='compact',mode);
      assert.equal(replay.filter(x=>x.sessionUpdate==='plan'||x.sessionUpdate==='agent_thought_chunk'||
        x.sessionUpdate==='tool_call').length,0,mode);
      assert.deepEqual(replay.filter(x=>x.sessionUpdate==='agent_message_chunk'&&!x._meta?.roleOrchestratorSource)
        .map(x=>x.content.text).filter(x=>x==='Native final once'),['Native final once'],mode);
    }finally{await host.close();}
  }
}));

test('R2 ACP notices use same compact visibility with negotiated capability and no Markdown transformations',
  {timeout:20000},()=>withOwnedRun('C15R-GUI-R2-notices',async cwd=>{
  const config=await fixture(cwd);
  for(const enabled of [true,false]){
    const host=launch(cwd,config,app=>app,['--presentation','compact','--progress-display','notices']);
    try{
      await host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,
        clientCapabilities:enabled?{session:{notices:{}}}:{}});
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      await prompt(host.agent,sessionId,'notice-delegate');
      const notices=host.messages.map(x=>x.update).filter(x=>x.sessionUpdate==='notice');
      assert.equal(notices.length>0,enabled);
      assert.ok(notices.every(x=>x._meta?.roleOrchestratorSource?.eventName!=='operation.accepted'));
      assert.ok(notices.every(x=>x._meta?.roleOrchestratorSource?.eventName!=='operation.finished'));
      if(enabled){
        assert.ok(notices.some(x=>x._meta.roleOrchestratorSource.findingId==='notice-finding'));
        assert.ok(notices.some(x=>x._meta.roleOrchestratorSource.eventName==='controller.ready'));
      }
      assert.equal(host.messages.filter(x=>x.update.content?.text==='Notice final').length,1);
    }finally{await host.close();}
  }
}));

test('R2F live ACP SDK preserves non-complete assessments and original model answers across load',
  {timeout:30000},()=>withOwnedRun('C15R-GUI-R2F-partial-live',async cwd=>{
  const config=await fixture(cwd);
  for(const display of ['inline','notices']){
    const host=launch(cwd,config,app=>app,['--presentation','compact','--progress-display',display]);
    try{
      await host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,
        clientCapabilities:display==='notices'?{session:{notices:{}}}:{}});
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      const cases=[
        {input:'ordinary',status:'complete',answer:'Ответ: ordinary'},
        {input:'partial-markdown',status:'partial',answer:'### Partial answer\n**original** [link](https://example.test) 🌍'},
        {input:'unresolved',status:'unresolved',answer:'Ответ: unresolved'},
      ];
      for(const item of cases){
        const before=host.messages.length;
        assert.equal((await prompt(host.agent,sessionId,item.input,{roleOrchestrator:{newOperation:true}})).stopReason,'end_turn');
        const updates=host.messages.slice(before).map(msg=>msg.update);
        const originals=updates.filter(update=>update.sessionUpdate==='agent_message_chunk'&&!update._meta?.roleOrchestratorSource);
        assert.deepEqual(originals.map(update=>update.content.text),[item.answer]);
        const progress=updates.filter(update=>update._meta?.roleOrchestratorSource?.eventName==='operation.finished');
        assert.equal(progress.length,item.status==='complete'?0:1,display+' '+item.status);
        if(progress.length){
          const text=progress[0].sessionUpdate==='notice'?progress[0].title:progress[0].content.text;
          assert.match(text,new RegExp('Model assessment recorded.*overall='+item.status));
          assert.equal(progress[0]._meta.roleOrchestratorSource.source,display==='notices'?'execution':'journal');
        }
      }
      const before=host.messages.length;
      await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      const history=host.messages.slice(before).map(message=>message.update).filter(update=>update.sessionUpdate!=='available_commands_update');
      assert.deepEqual(history.filter(update=>update.sessionUpdate==='agent_message_chunk'&&!update._meta?.roleOrchestratorSource)
        .map(update=>update.content.text),cases.map(item=>item.answer));
      if(display==='inline'){
        const status=history.filter(update=>update._meta?.roleOrchestratorSource?.eventName==='operation.finished');
        assert.deepEqual(status.map(update=>update.content.text.match(/overall=(partial|unresolved)/)?.[1]),
          ['partial','unresolved']);
        assert.ok(status.every(update=>update._meta.roleOrchestratorSource.recovered===true));
      }else assert.equal(history.some(update=>update.sessionUpdate==='notice'),false);
      const next=host.messages.length;
      await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      assert.deepEqual(host.messages.slice(next).map(msg=>msg.update).filter(update=>update.sessionUpdate!=='available_commands_update'),history);
    }finally{await host.close();}
  }
}));

test('C17R external ACP never forwards private configured Controller capture',{timeout:12000},()=>withOwnedRun('C17R-acp-private',async cwd=>{
  const config=await fixture(cwd,{
    providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'controller-contract']}}},
    plugins:[],diagnostics:{captureBodies:true,promptCaptureMaxBytes:262144}});
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const session=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    assert.equal((await prompt(host.agent,session.sessionId,'fixture task')).stopReason,'end_turn');
    assert.ok(host.messages.some(m=>m.update.content?.text?.includes('Проверка')));
    assert.doesNotMatch(JSON.stringify(host.messages),/adapter\.prompt\.capture|Controller Invocation \(sectioned JSON\)/);
  }finally{await host.close();}
  const diagnosticDirectory=join(cwd,'state','diagnostics');
  const files=(await readdir(diagnosticDirectory)).filter(name=>/^diagnostics-[a-f0-9-]+\.ndjson(?:\.\d+)?$/u.test(name));
  assert.ok(files.length>0);
  const events=(await Promise.all(files.map(name=>readFile(join(diagnosticDirectory,name),'utf8')))).flatMap(body=>body.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)));
  const capture=events.find(e=>e.eventName==='adapter.prompt.capture');
  assert.match(capture.details.prompt,/Controller Invocation \(sectioned JSON\)/);
  assert.equal(capture.details.captureLimitBytes,262144);
}));


test('C30 A180/A186/A189 two ACP processes and one CLI share a Store; restart and crash preserve independent session and other owners',
  { timeout: 30_000, skip: process.env.C10_SOCKET_UNAVAILABLE === '1' }, () =>
  withOwnedRun('C23-acp-concurrent', async (cwd,sync) => {
    const config=await fixture(cwd,{storage:undefined});
    const configured=JSON.parse(await readFile(config,'utf8'));configured.profiles.secondary={provider:'test',model:'fixture'};await writeFile(config,JSON.stringify(configured));
    const other=join(cwd,'other.json'), cliConfig=join(cwd,'cli.json');
    const original=await readFile(config,'utf8');
    await writeFile(other,original); await writeFile(cliConfig,original);
    const env={...process.env,XDG_CONFIG_HOME:join(cwd,'config-home'),XDG_STATE_HOME:join(cwd,'state-home')};
    function call(args) {
      return sync(process.execPath,[entry,...args,'--format','json'],{cwd,env});
    }
    function result(args) {
      const response=call(args); assert.equal(response.status,0,response.stderr);
      return JSON.parse(response.stdout);
    }
    const storeA=result(['diagnose','--config',config]).stateDirectory;
    const storeB=result(['diagnose','--config',other]).stateDirectory;
    const storeC=storeA;
    assert.notEqual(storeA,storeB);
    const shared=storeA;
    async function active(directory,text) {
      for (let poll=0;poll<200;poll++) {
        const names=await snapshotFiles(directory);
        for (const name of names) {
          const operation=JSON.parse(await readFile(join(directory,name),'utf8'));
          if(operation.request.text===text && operation.attempts.some(attempt=>attempt.status==='dispatched'))return operation;
        }
        await delay(25);
      }
      assert.fail('No dispatched attempt for '+text);
    }
    const first=launch(cwd,config,undefined,[],env);
    const second=launch(cwd,config,undefined,['--state-dir',shared],env);
    let firstClosed=false, secondClosed=false, reopened, reopenedClosed=false, cli, cliClosed;
    const turns=[];
    try {
      await Promise.all([initialize(first.agent),initialize(second.agent)]);
      const {sessionId:history}=await first.agent.request(a.session.new,{cwd,mcpServers:[]});
      await prompt(first.agent,history,'settings');
      await second.agent.request(a.session.load,{sessionId:history,cwd,mcpServers:[]});
      const {sessionId:one}=await first.agent.request(a.session.new,{cwd,mcpServers:[]});
      const {sessionId:two}=await second.agent.request(a.session.new,{cwd,mcpServers:[]});
      await second.agent.request(a.session.setConfigOption,{sessionId:two,configId:'controllerProfile',value:'secondary'});
      const heldA=prompt(first.agent,one,'hold ACP A');
      const heldB=prompt(second.agent,two,'hold ACP B');
      for (const turn of [heldA,heldB]) {turn.catch(()=>{});turns.push(turn);}
      cli=spawn(process.execPath,[entry,'run','hold CLI C','--config',cliConfig,'--state-dir',storeC,'--format','json'],
        {cwd,env,stdio:['ignore','pipe','pipe']});
      let stdout='',stderr='';
      cli.stdout.on('data',bytes=>{stdout+=bytes;}); cli.stderr.on('data',bytes=>{stderr+=bytes;});
      cliClosed=once(cli,'close').then(([code])=>({code,stdout,stderr}));
      const [opA,opB,opC]=await Promise.all([active(storeA,'hold ACP A'),active(shared,'hold ACP B'),active(storeC,'hold CLI C')]);
      assert.equal(opA.acceptedSettings.profileId,'primary');
      assert.equal(opB.acceptedSettings.profileId,'secondary');
      await first.agent.request(a.session.setConfigOption,{sessionId:history,configId:'controllerProfile',value:'secondary'});
      await first.agent.request(a.session.setConfigOption,{sessionId:history,configId:'controllerProfile',value:'primary'});
      assert.equal((await readDescriptor(operationDirectory(shared,opA.operationId))).pid,first.child.pid);
      assert.equal((await readDescriptor(operationDirectory(shared,opB.operationId))).pid,second.child.pid);
      assert.equal((await readDescriptor(operationDirectory(shared,opC.operationId))).pid,cli.pid);
      const attached=call(['run','not a CLI owner','--config',config,'--state-dir',storeA]);
      assert.equal(attached.status,0,attached.stderr);
      const denied=call(['resume',opA.operationId,'--config',config,'--state-dir',shared]);
      assert.notEqual(denied.status,0);assert.match(denied.stderr,/CONTROL_ACP_SESSION_REQUIRED/);
      const duplicate=sync(process.execPath,[entry,'acp','--config',config,'--state-dir',storeA],{cwd,env,input:''});
      assert.equal(duplicate.status,0,duplicate.stderr);
      assert.equal(result(['inspect',opB.operationId,'--state-dir',shared]).operationId,opB.operationId);
      assert.equal(result(['cancel',opA.operationId,'--state-dir',storeA]).status,'cancelled');
      assert.equal((await heldA).stopReason,'cancelled');
      await first.close(); firstClosed=true;
      const updated=JSON.parse(original);
      updated.controllerProfile='secondary'; updated.profiles.secondary={provider:'test',model:'fixture'};
      await writeFile(config,JSON.stringify(updated));
      assert.equal(result(['diagnose','--config',config]).stateDirectory,storeA);
      reopened=launch(cwd,config,undefined,['--state-dir',storeA],env);
      await initialize(reopened.agent);
      await reopened.agent.request(a.session.load,{sessionId:history,cwd,mcpServers:[]});
      assert.ok(reopened.messages.some(message=>message.sessionId===history&&message.update.content?.text==='settings'));
      assert.equal((await prompt(reopened.agent,history,'settings')).stopReason,'end_turn');
      const answer=reopened.messages.filter(message=>message.sessionId===history&&message.update.sessionUpdate==='agent_message_chunk').at(-1);
      assert.equal(JSON.parse(answer.update.content.text)[0],'primary');
      await reopened.agent.request(a.session.setConfigOption,{sessionId:history,configId:'controllerProfile',value:'secondary'});
      assert.equal((await prompt(reopened.agent,history,'settings')).stopReason,'end_turn');
      assert.equal(JSON.parse(reopened.messages.filter(message=>message.sessionId===history&&message.update.sessionUpdate==='agent_message_chunk').at(-1).update.content.text)[0],'secondary');
      // Actual process death must release only the crashed Operation's native
      // lock, not establish that the dispatched external effect stopped.
      const {sessionId:crashed}=await reopened.agent.request(a.session.new,{cwd,mcpServers:[]});
      const crashTurn=prompt(reopened.agent,crashed,'hold ACP crash');
      crashTurn.catch(()=>{});turns.push(crashTurn);
      const crashOperation=await active(shared,'hold ACP crash');
      const crashClosed=once(reopened.child,'close');
      reopened.child.kill('SIGKILL');
      const [crashCode,crashSignal]=await crashClosed;
      reopenedClosed=true;
      assert.equal(crashCode,null);assert.equal(crashSignal,'SIGKILL');
      const beforeOffline=result(['inspect',crashOperation.operationId,'--state-dir',shared]);
      assert.equal(beforeOffline.status,'active');
      assert.ok(beforeOffline.attempts.some(attempt=>attempt.status==='dispatched'));
      assert.equal(result(['cancel',crashOperation.operationId,'--state-dir',shared]).status,'no_live_execution');
      assert.deepEqual(result(['inspect',crashOperation.operationId,'--state-dir',shared]),beforeOffline);
      assert.equal((await active(shared,'hold ACP B')).operationId,opB.operationId);
      assert.equal((await active(storeC,'hold CLI C')).operationId,opC.operationId);
      await second.agent.notify(a.session.cancel,{sessionId:two});
      assert.equal((await heldB).stopReason,'cancelled');
      await second.close(); secondClosed=true;
      assert.equal(result(['cancel',opC.operationId,'--state-dir',storeC]).status,'cancelled');
      const completed=await cliClosed;
      assert.equal(completed.code,0,completed.stderr);
      assert.equal(JSON.parse(completed.stdout).status,'cancelled');
    } finally {
      if(!firstClosed)first.child.kill('SIGKILL');
      if(!secondClosed)second.child.kill('SIGKILL');
      if(reopened&&!reopenedClosed)reopened.child.kill('SIGKILL');
      cli?.kill('SIGKILL');
      await Promise.allSettled([...turns,...(!firstClosed?[first.close()]:[]),...(!secondClosed?[second.close()]:[]),
        ...(reopened&&!reopenedClosed?[reopened.close()]:[]),...(cliClosed?[cliClosed]:[])]);
    }
  }));

test('C24 ACP exposes and persists Controller profile selection before prompting', { timeout: 12_000 }, () =>
  withOwnedRun('C24-acp-profile', async cwd => {
    const config = await fixture(cwd, {
      profiles: {
        primary: { provider: 'test', model: 'fixture' },
        secondary: { provider: 'test', model: 'fixture' },
      },
    });
    const first = launch(cwd, config);
    let sessionId;
    const profileOption = response => {
      const option = response.configOptions?.find(item => item.id === 'controllerProfile');
      assert.ok(option, 'session must expose the Controller profile selector before prompting');
      assert.equal(option.category, 'model');
      assert.equal(option.type, 'select');
      assert.deepEqual(new Set(option.options.flatMap(item => 'options' in item ? item.options : [item]).map(item => item.value)),
        new Set(['primary', 'secondary']));
      return option;
    };
    try {
      await initialize(first.agent);
      const created = await first.agent.request(a.session.new, { cwd, mcpServers: [] });
      sessionId = created.sessionId;
      assert.equal(profileOption(created).currentValue, 'primary');
      const changed = await first.agent.request(a.session.setConfigOption, {
        sessionId, configId: 'controllerProfile', value: 'secondary',
      });
      assert.equal(profileOption(changed).currentValue, 'secondary');
      await assert.rejects(first.agent.request(a.session.setConfigOption, {
        sessionId, configId: 'controllerProfile', value: 'missing',
      }));
      const meta = { roleOrchestrator: { requestId: 'c24-profile-selected' } };
      assert.equal((await prompt(first.agent, sessionId, 'settings', meta)).stopReason, 'end_turn');
      const answer = () => JSON.parse(first.messages.filter(item => item.sessionId === sessionId &&
        item.update.sessionUpdate === 'agent_message_chunk').at(-1).update.content.text)[0];
      assert.equal(answer(), 'secondary');
      await first.agent.request(a.session.setConfigOption, { sessionId, configId: 'controllerProfile', value: 'primary' });
      assert.equal((await prompt(first.agent, sessionId, 'settings', meta)).stopReason, 'end_turn');
      assert.equal(answer(), 'secondary', 'redelivery uses the accepted selection');
      assert.equal((await prompt(first.agent, sessionId, 'settings')).stopReason, 'end_turn');
      assert.equal(answer(), 'primary', 'new continuation uses the new selection');
      await first.agent.request(a.session.setConfigOption, { sessionId, configId: 'controllerProfile', value: 'secondary' });
    } finally { await first.close(); }

    const reopened = launch(cwd, config);
    try {
      await initialize(reopened.agent);
      const loaded = await reopened.agent.request(a.session.load, { sessionId, cwd, mcpServers: [] });
      assert.equal(profileOption(loaded).currentValue, 'secondary');
      const other = await reopened.agent.request(a.session.new, { cwd, mcpServers: [] });
      assert.equal(profileOption(other).currentValue, 'primary');
    } finally { await reopened.close(); }
  }));

test('C24 mixed ACP wire blocks survive acceptance, follow-up, selected Worker and session reload', {timeout:30_000}, ()=>
  withOwnedRun('C24-ordered-content',async cwd=>{
    const agentPath=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
    const config=await fixture(cwd,{
      providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[agentPath,'controller']}},
        worker:{adapter:'acp',launch:{command:process.execPath,args:[agentPath,'worker']}}},
      profiles:{primary:{provider:'test',model:'fixture'},worker:{provider:'worker',model:'fixture'}},plugins:[],
      storage:{directory:'state',artifactRetention:{maxAgeMs:0,maxBytes:0}},
    });
    const image={type:'image',mimeType:'image/png',uri:'file:///first.png',data:Buffer.alloc(900*1024,7).toString('base64')};
    const secondImage={type:'image',mimeType:'image/png',uri:'file:///second.png',data:'AQIDBA=='};
    const firstBlocks=[{type:'text',text:'before'},image,{type:'text',text:'after'},
      {type:'resource_link',uri:'file:///not-read-by-host.txt',name:'literal-link',mimeType:'text/plain'}];
    const secondBlocks=[secondImage,{type:'audio',data:'AQID',mimeType:'audio/wav',_meta:{sourceUri:'file:///audio.wav'}},
      {type:'resource',resource:{uri:'file:///embedded.txt',mimeType:'text/plain',text:'embedded text'}},{type:'text',text:'compare'}];
    const first=launch(cwd,config);
    let sessionId;
    const wire=async()=> (await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    const send=(host,blocks,requestId)=>host.agent.request(a.session.prompt,{sessionId,prompt:blocks,_meta:{roleOrchestrator:{requestId}}});
    try{
      const init=await initialize(first.agent);
      assert.equal(init.agentCapabilities.promptCapabilities.image,true);
      assert.equal(init.agentCapabilities.promptCapabilities.audio,true);
      assert.equal(init.agentCapabilities.promptCapabilities.embeddedContext,true);
      ({sessionId}=await first.agent.request(a.session.new,{cwd,mcpServers:[]}));
      assert.equal((await send(first,firstBlocks,'ordered-a')).stopReason,'end_turn');
      const initial=(await wire()).at(-1);
      assert.deepEqual(initial.blocks.map(b=>b.type),['text','image','text','resource_link']);
      assert.deepEqual(initial.blocks.filter(b=>b.type==='text').map(b=>b.text),['before','after']);
      assert.equal(initial.blocks[1].size,900*1024);
      assert.equal(initial.blocks[1].uri,image.uri);
      assert.equal(initial.blocks[3].uri,'file:///not-read-by-host.txt');
      assert.equal((await send(first,secondBlocks,'ordered-b')).stopReason,'end_turn');
      const comparison=(await wire()).at(-1);
      assert.deepEqual(comparison.blocks.map(b=>b.type),['image','audio','resource','text']);
      assert.equal(comparison.blocks[2].text,'embedded text');
      assert.equal(comparison.blocks[0].uri,secondImage.uri);
      // ACP v1 AudioContent has no top-level URI (unlike ImageContent).
      assert.equal(comparison.blocks[1].uri,undefined);
      assert.deepEqual(comparison.blocks[1].meta,secondBlocks[1]._meta);
      const count=(await wire()).length;
      assert.equal((await send(first,secondBlocks,'ordered-b')).stopReason,'end_turn');
      assert.equal((await wire()).length,count,'redelivery does not dispatch again');
      await assert.rejects(send(first,[{type:'text',text:'changed'}],'ordered-b'));
      assert.equal((await send(first,[{type:'text',text:'delegate selected image'}],'ordered-c')).stopReason,'end_turn');
      const worker=(await wire()).find(item=>item.kind==='delegate');
      assert.ok(worker);
      assert.deepEqual(worker.blocks.map(b=>b.type),['image']);
      assert.equal(worker.blocks[0].size,4);
      assert.equal(worker.blocks[0].uri,secondImage.uri);
      const files=await readdir(join(cwd,'state'),{recursive:true});
      const journals=await Promise.all(files.filter(name=>name.endsWith('.json')).map(name=>readFile(join(cwd,'state',name),'utf8')));
      assert.ok(journals.every(body=>!body.includes(image.data)&&!body.includes(secondImage.data)));
      const saved=journals.map(JSON.parse).find(item=>item.request?.content);
      assert.equal(saved.request.content.find(item=>item.kind==='image').uri,image.uri);
      const savedAudio=saved.events.find(item=>item.kind==='operation.continued').input.content.find(item=>item.kind==='audio');
      assert.equal(savedAudio.uri,undefined);
      assert.deepEqual(savedAudio.metadata._meta,secondBlocks[1]._meta);
      assert.ok(files.filter(name=>name.split('/').at(-1).startsWith('artifact-')&&name.endsWith('.blob')).length>=3);
      const imageOnly=await first.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await first.agent.request(a.session.prompt,{sessionId:imageOnly.sessionId,prompt:[secondImage]})).stopReason,'end_turn');
    }finally{await first.close();}
    const reopened=launch(cwd,config);
    try{
      await initialize(reopened.agent);
      await reopened.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      const replay=reopened.messages.filter(item=>item.update.sessionUpdate==='user_message_chunk').map(item=>item.update.content);
      assert.deepEqual(replay.map(b=>b.type),[...firstBlocks.map(b=>b.type),...secondBlocks.map(b=>b.type),'text']);
      assert.equal(replay[1].data,image.data);
      assert.equal(replay[4].data,secondImage.data);
      assert.equal(replay[1].uri,image.uri);assert.equal(replay[4].uri,secondImage.uri);assert.equal(replay[5].uri,undefined);assert.deepEqual(replay[5]._meta,secondBlocks[1]._meta);
      assert.equal(replay[6].resource.text,'embedded text');
    }finally{await reopened.close();}
  }));

test('C24 native settings selectors apply exact opaque IDs and scope Controller and Worker settings', {timeout:30_000}, ()=>
  withOwnedRun('C24-native-settings',async cwd=>{
    const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
    const config=await fixture(cwd,{
      providers:{
        test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']},
          featureBindings:{reasoningEffort:{kind:'configOption',id:'arbitrary-thought-id'},
            collaborationMode:{kind:'configOption',id:'opaque-collaboration'},
            approvalMode:{kind:'configOption',id:'opaque-approval'}}},
        worker:{adapter:'acp',launch:{command:process.execPath,args:[native,'worker']},
          featureBindings:{approvalMode:{kind:'sessionMode'}}},
      },
      features:{
        reasoningEffort:{shared:{default:'low',options:[{id:'native'},{id:'low',nativeValue:'native-low'},{id:'high',nativeValue:'native-high'}]}},
        collaborationMode:{plans:{default:'default',options:[{id:'default',nativeValue:'native-default'},{id:'plan',nativeValue:'native-plan'}]}},
        approvalMode:{first:{default:'review',options:[{id:'native'},{id:'review',nativeValue:'native-review'},{id:'open',nativeValue:'native-open'}]},
          second:{default:'review',options:[{id:'review',nativeValue:'worker-review'},{id:'open',nativeValue:'worker-open'}]}},
      },
      profiles:{primary:{provider:'test',model:'fixture',features:{reasoningEffort:'shared',collaborationMode:'plans',approvalMode:'first'}},
        worker:{provider:'worker',model:'fixture',features:{reasoningEffort:'shared',approvalMode:'second'}},
        plain:{provider:'worker',model:'fixture'}},plugins:[],
    });
    const host=launch(cwd,config);
    try{
      await initialize(host.agent);
      const created=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      const sessionId=created.sessionId;
      const current=(result,id)=>result.configOptions?.find(item=>item.id===id)?.currentValue;
      const select=(configId,value)=>host.agent.request(a.session.setConfigOption,{sessionId,configId,value});
      assert.equal(current(created,'reasoningEffort'),'low');
      assert.equal(current(created,'collaborationMode'),'default');
      assert.equal(current(created,'approvalMode'),'review');
      await assert.rejects(readFile(join(cwd,'c24-wire.jsonl')), {code:'ENOENT'});
      await select('reasoningEffort','high');
      await select('collaborationMode','plan');
      await select('approvalMode','open');
      await assert.rejects(select('approvalMode','missing'));
      const worker=await select('controllerProfile','worker');
      assert.equal(current(worker,'reasoningEffort'),'high');
      assert.equal(current(worker,'approvalMode'),'open');
      assert.equal(current(worker,'collaborationMode'),undefined);
      const plain=await select('controllerProfile','plain');
      assert.equal(current(plain,'reasoningEffort'),undefined);
      const back=await select('controllerProfile','primary');
      assert.equal(current(back,'reasoningEffort'),'low');
      assert.equal(current(back,'approvalMode'),'review');
      await select('reasoningEffort','high');await select('collaborationMode','plan');await select('approvalMode','open');
      const input=[{type:'image',mimeType:'image/png',data:'AQID'},{type:'text',text:'delegate selected image'}];
      assert.equal((await host.agent.request(a.session.prompt,{sessionId,prompt:input})).stopReason,'end_turn');
      const records=(await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
      const controller=records.find(x=>x.kind==='controller');
      const delegated=records.find(x=>x.kind==='delegate');
      assert.equal(controller.settings['arbitrary-thought-id'],'native-high');
      assert.equal(controller.settings['opaque-collaboration'],'native-plan');
      assert.equal(controller.settings['opaque-approval'],'native-open');
      assert.equal(delegated.settings['arbitrary-thought-id'],'native-low','Controller user default must not leak to Worker');
      assert.equal(delegated.settings['opaque-collaboration'],'native-default');
      assert.equal(delegated.mode,'worker-open','Worker receives its own mapping of the logical approval option');
      assert.equal(delegated.blocks.length,1);
    }finally{await host.close();}
  }));

test('C24 ordinary continuation remains usable after an earlier image on a different profile', {timeout:20_000},()=>
  withOwnedRun('C24-history-capability',async cwd=>{
    const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
    const config=await fixture(cwd,{
      providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']}},plain:{adapter:'host-fixture'}},
      profiles:{primary:{provider:'test',model:'fixture'},plain:{provider:'plain',model:'fixture'}}
    });
    const host=launch(cwd,config);
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await host.agent.request(a.session.prompt,{sessionId,prompt:[{type:'image',mimeType:'image/png',data:'AQID'}]})).stopReason,'end_turn');
      await host.agent.request(a.session.setConfigOption,{sessionId,configId:'controllerProfile',value:'plain'});
      assert.equal((await prompt(host.agent,sessionId,'settings')).stopReason,'end_turn');
      const answer=host.messages.filter(item=>item.sessionId===sessionId&&item.update.sessionUpdate==='agent_message_chunk').at(-1).update.content.text;
      assert.equal(JSON.parse(answer)[0],'plain');
    }finally{await host.close();}
  }));

test('C24 ACP advertises project skills, preserves explicit selection and clears removed commands on reload',{timeout:20_000},()=>
  withOwnedRun('C24-acp-skills',async cwd=>{
    const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
    const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']}}},plugins:[]});
    const directory=join(cwd,'.agents','skills','c24-project');
    await mkdir(directory,{recursive:true});
    const path=join(directory,'SKILL.md');
    await writeFile(path,'---\nname: c24-project\ndescription: Example project skill\n---\nPrivate body\n');
    const host=launch(cwd,config,undefined,[],{...process.env,HOME:cwd});
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      const commands=()=>host.messages.filter(x=>x.update.sessionUpdate==='available_commands_update').at(-1)?.update.availableCommands;
      for(let i=0;i<100&&!commands();i++)await delay(10);
      assert.ok(commands().some(x=>x.name==='c24-project'));
      const checkOrder=(connection,id)=>{
        const frames=connection.frames();
        const response=frames.findIndex(x=>x.result?.sessionId===id);
        const update=frames.findIndex(x=>x.method===c.session.update&&x.params?.sessionId===id&&x.params.update.sessionUpdate==='available_commands_update');
        assert.ok(response>=0&&update>response,'command advertisement must follow the actual new response');
      };
      checkOrder(host,sessionId);
      const second=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      for(let i=0;i<100&&!host.messages.some(x=>x.sessionId===second.sessionId&&x.update.sessionUpdate==='available_commands_update');i++)await delay(10);
      checkOrder(host,second.sessionId);
      const peer=launch(cwd,config,undefined,[],{...process.env,HOME:cwd});
      try{
        await initialize(peer.agent);const fresh=await peer.agent.request(a.session.new,{cwd,mcpServers:[]});
        for(let i=0;i<100&&!peer.messages.some(x=>x.sessionId===fresh.sessionId&&x.update.sessionUpdate==='available_commands_update');i++)await delay(10);
        checkOrder(peer,fresh.sessionId);
        assert.ok(peer.messages.every(x=>x.sessionId===fresh.sessionId));
      }finally{await peer.close();}
      await assert.rejects(readFile(join(cwd,'c24-wire.jsonl')), {code:'ENOENT'});
      assert.equal((await prompt(host.agent,sessionId,'/c24-project task')).stopReason,'end_turn');
      assert.equal((await prompt(host.agent,sessionId,'/unknown-c24 ordinary')).stopReason,'end_turn');
      const records=(await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(records[0].userSelectedSkills[0].path,path);
      assert.equal(records[0].userSelectedSkills[0].source,'project');
      assert.equal(records[1].userSelectedSkills.length,1);
      assert.equal(records[1].userText,'/unknown-c24 ordinary');
      await writeFile(path,'not a skill');
      const offset=host.frames().length;
      await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      for(let i=0;i<100&&commands()?.length;i++)await delay(10);
      assert.deepEqual(commands(),[]);
      const frames=host.frames().slice(offset);
      const response=frames.findIndex(x=>Array.isArray(x.result?.configOptions));
      const history=frames.findIndex(x=>x.method===c.session.update&&x.params?.sessionId===sessionId&&x.params.update.sessionUpdate==='user_message_chunk');
      const advertisement=frames.findIndex(x=>x.method===c.session.update&&x.params?.sessionId===sessionId&&x.params.update.sessionUpdate==='available_commands_update');
      assert.ok(history>=0&&history<response&&response<advertisement,'load replays history before response, advertises commands after it');
    }finally{await host.close();}
  }));

test('C24 decoded input limit rejects oversized embedded data before native dispatch',{timeout:12_000},()=>withOwnedRun('C24-input-limit',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=await fixture(cwd,{input:{maxBytes:64},providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']}}},plugins:[]});
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    await assert.rejects(host.agent.request(a.session.prompt,{sessionId,prompt:[{type:'image',mimeType:'image/png',data:Buffer.alloc(65).toString('base64')}]}));
    await assert.rejects(readFile(join(cwd,'c24-wire.jsonl')),{code:'ENOENT'});
    assert.equal((await prompt(host.agent,sessionId,'ordinary')).stopReason,'end_turn');
  }finally{await host.close();}
}));

test('C24-R unavailable default leaves available profile selectable without silent fallback', {timeout:12000},()=>withOwnedRun('C24R-profile',async cwd=>{
  const config=await fixture(cwd,{controllerProfile:'missing',providers:{test:{adapter:'host-fixture'},missing:{adapter:'not-installed'}},
    profiles:{primary:{provider:'test',model:'fixture'},missing:{provider:'missing',model:'fixture'}}});
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const created=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const selector=created.configOptions.find(item=>item.id==='controllerProfile');
    assert.ok(selector);
    assert.equal(selector.currentValue,'missing');
    assert.ok(selector.options.some(item=>item.value==='primary'));
    await assert.rejects(prompt(host.agent,created.sessionId,'settings'));
    await host.agent.request(a.session.setConfigOption,{sessionId:created.sessionId,configId:'controllerProfile',value:'primary'});
    assert.equal((await prompt(host.agent,created.sessionId,'settings')).stopReason,'end_turn');
  }finally{await host.close();}
}));

test('C24-R unsupported feature still permits explicit native no-override', {timeout:12000},()=>withOwnedRun('C24R-native',async cwd=>{
  const config=await fixture(cwd,{profiles:{primary:{provider:'test',model:'fixture',features:{approvalMode:'review'}}},
    features:{approvalMode:{review:{default:'review',options:[{id:'native'},{id:'review',nativeValue:'ask'}]}}}});
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const created=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    assert.equal(created.configOptions.find(item=>item.id==='approvalMode').currentValue,'review');
    const result=await host.agent.request(a.session.setConfigOption,{sessionId:created.sessionId,configId:'approvalMode',value:'native'});
    assert.equal(result.configOptions.find(item=>item.id==='approvalMode').currentValue,'native');
    assert.equal((await prompt(host.agent,created.sessionId,'settings')).stopReason,'end_turn');
  }finally{await host.close();}
}));

test('C24-R Controller selects historical native image beyond automatic input budget', {timeout:30000},()=>withOwnedRun('C24R-history',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=await fixture(cwd,{input:{maxBytes:1024*1024},resources:{maxInvocationsPerOperation:4},
    providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'history-request']}}},plugins:[]});
  const host=launch(cwd,config);
  const image=byte=>({type:'image',mimeType:'image/png',data:Buffer.alloc(700*1024,byte).toString('base64')});
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const send=blocks=>host.agent.request(a.session.prompt,{sessionId,prompt:blocks});
    assert.equal((await send([{type:'text',text:'first picture'},image(7)])).stopReason,'end_turn');
    assert.equal((await send([image(8),{type:'text',text:'retrieve first image'}])).stopReason,'end_turn');
    const records=(await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(records.length,3);
    const first=records[0].blocks.find(item=>item.type==='image').hash;
    assert.notEqual(records[1].blocks.find(item=>item.type==='image').hash,first);
    assert.equal(records[2].blocks.find(item=>item.type==='image').hash,first);
    assert.equal(records[2].blocks.filter(item=>item.type==='image').length,1);
    assert.ok(records.every(item=>item.kind==='controller'));
  }finally{await host.close();}
}));


test('C24-R large mixed input retains one literal copy and optional resource MIME stays absent',{timeout:30000},()=>withOwnedRun('C24R-large',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=await fixture(cwd,{input:{maxBytes:4*1024*1024},providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'large']}}},plugins:[]});
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const text='C24-UNIQUE-LITERAL-START'+'x'.repeat(3*1024*1024);
    const blocks=[{type:'text',text},{type:'resource_link',uri:'file:///explicit-link',name:'link',_meta:{tag:'link'}},{type:'resource',resource:{uri:'file:///embedded',text:'embedded'},_meta:{tag:'resource'}}];
    assert.equal((await host.agent.request(a.session.prompt,{sessionId,prompt:blocks})).stopReason,'end_turn');
    const result=JSON.parse((await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim());
    assert.equal(result.literalCopies,1);
    assert.equal(result.blocks[0].text,text);
    assert.equal(result.blocks[1].mimeType,undefined);
    assert.equal(result.blocks[1]._meta.tag,'link');
    assert.equal(result.blocks[2].mimeType,undefined);
    assert.equal(result.blocks[2].meta.tag,'resource');
  }finally{await host.close();}
}));

test('C24-R partial historical replay survives a missing payload and reduced new input limit',{timeout:30000},()=>withOwnedRun('C24R-replay',async cwd=>{
  const {unlink}=await import('node:fs/promises');
  const {createHash}=await import('node:crypto');
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']}}},plugins:[]});
  const initial=launch(cwd,config);
  const aBytes=Buffer.alloc(700*1024,7), bBytes=Buffer.alloc(800*1024,8);
  let sessionId;
  try{
    await initialize(initial.agent);
    ({sessionId}=await initial.agent.request(a.session.new,{cwd,mcpServers:[]}));
    assert.equal((await initial.agent.request(a.session.prompt,{sessionId,prompt:[{type:'text',text:'before'},{type:'image',mimeType:'image/png',data:aBytes.toString('base64')},{type:'text',text:'between'},{type:'image',mimeType:'image/png',data:bBytes.toString('base64')}]})).stopReason,'end_turn');
  }finally{await initial.close();}
  const journal=JSON.parse(await readFile(join(cwd,'state','sessions-v2',sessionId,'journal.json'),'utf8'));
  await unlink(join(operationDirectory(join(cwd,'state'),journal.operations[0]),'artifact-'+createHash('sha256').update(aBytes).digest('hex')+'.blob'));
  const updated=JSON.parse(await readFile(config,'utf8'));updated.input={maxBytes:64};await writeFile(config,JSON.stringify(updated));
  const reopened=launch(cwd,config);
  try{
    await initialize(reopened.agent);
    await reopened.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const blocks=reopened.messages.filter(item=>item.update.sessionUpdate==='user_message_chunk').map(item=>item.update.content);
    assert.deepEqual(blocks.map(item=>item.type),['text','text','image']);
    assert.equal(blocks[0].text,'before');assert.equal(blocks[1].text,'between');assert.equal(blocks[2].data,bBytes.toString('base64'));
    assert.ok(reopened.messages.some(item=>item.update.content?.text?.includes('Historical user block unavailable: user-content:')));
  }finally{await reopened.close();}
}));

test('C24-R native feature refusal has an addressable logical cause and sends no prompt',{timeout:12000},()=>withOwnedRun('C24R-setting-cause',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']},featureBindings:{approvalMode:{kind:'configOption',id:'absent-selector'}}}},
    profiles:{primary:{provider:'test',model:'fixture',features:{approvalMode:'policy'}}},features:{approvalMode:{policy:{default:'review',options:[{id:'native'},{id:'review',nativeValue:'native-review'}]}}},plugins:[]});
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    await prompt(host.agent,sessionId,'task');
    assert.ok(host.messages.some(item=>item.update.content?.text?.includes('feature=approvalMode option=review cause=native_selector_missing')));
    await assert.rejects(readFile(join(cwd,'c24-wire.jsonl')),{code:'ENOENT'});
  }finally{await host.close();}
}));


for(const [variant,cause] of [['mode-reject','native_request_rejected'],['mode-reset-before','native_mode_changed'],['mode-change-during',undefined]]){
  test('C24-R legacy native mode '+variant,{timeout:12000},()=>withOwnedRun('C24R-mode',async cwd=>{
    const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
    const config=await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,variant]},featureBindings:{approvalMode:{kind:'sessionMode'}}}},profiles:{primary:{provider:'test',model:'fixture',features:{approvalMode:'policy'}}},features:{approvalMode:{policy:{default:'review',options:[{id:'review',nativeValue:'worker-review'}]}}},plugins:[]});
    const host=launch(cwd,config);
    try{
      await initialize(host.agent);const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      const reply=await prompt(host.agent,sessionId,'task');
      if(cause){assert.equal(reply.stopReason,'refusal');assert.ok(host.messages.some(item=>item.update.content?.text?.includes('feature=approvalMode option=review cause='+cause)));await assert.rejects(readFile(join(cwd,'c24-wire.jsonl')),{code:'ENOENT'});}
      else {assert.equal(reply.stopReason,'end_turn');const record=JSON.parse((await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim());assert.equal(record.mode,'worker-review');}
    }finally{await host.close();}
  }));
}

test('C24-R2 T01/T02 and R3 T22/T23 large historical selection keeps literal boundaries and no synthetic frame gate', {timeout:60000},()=>withOwnedRun('C24R2-large-history',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=await fixture(cwd,{input:{maxBytes:14*1024*1024},resources:{maxInvocationsPerOperation:4},
    providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'history-request-large']}}},plugins:[]});
  const host=launch(cwd,config);
  const image=byte=>({type:'image',mimeType:'image/png',data:Buffer.alloc(700*1024,byte).toString('base64')});
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const send=blocks=>host.agent.request(a.session.prompt,{sessionId,prompt:blocks});
    const text='C24-UNIQUE-LITERAL-START'+'x'.repeat(13*1024*1024);
    assert.equal((await send([{type:'text',text},image(7),{type:'text',text:'C24-END-BLOCK'}])).stopReason,'end_turn');
    const largeImage={...image(8),data:Buffer.alloc(13*1024*1024,8).toString('base64')};
    assert.equal((await send([largeImage,{type:'text',text:'retrieve first image'}])).stopReason,'end_turn');
    const records=(await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(records.length,3);
    assert.deepEqual(records.map(item=>item.literalCopies),[1,0,0]);
    assert.deepEqual(records.map(item=>item.fallbackBoundary),[false,false,false]);
    assert.ok(records[1].promptBytes>16*1024*1024);
    assert.ok(records[2].promptBytes<2*1024*1024);
    const first=records[0].blocks.find(item=>item.type==='image').hash;
    assert.notEqual(records[1].blocks.find(item=>item.type==='image').hash,first);
    assert.equal(records[2].blocks.find(item=>item.type==='image').hash,first);
  }finally{await host.close();}
}));

 test('C24-R2 T09 legacy provider receives boundaries between ACP text blocks',{timeout:12000},()=>withOwnedRun('C24R2-legacy-text',async cwd=>{
  const host=launch(cwd,await fixture(cwd));
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const result=await host.agent.request(a.session.prompt,{sessionId,prompt:[{type:'text',text:'left'},{type:'text',text:'right'}]});
    assert.equal(result.stopReason,'end_turn');
    assert.ok(host.messages.some(message=>message.sessionId===sessionId&&message.update.content?.text==='Ответ: left\nright'));
  }finally{await host.close();}
}));

test('C24-R3 T21 two individually accepted turns do not encounter a synthetic outgoing frame gate',{timeout:60000},()=>withOwnedRun('C24R3-two-turns',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const host=launch(cwd,await fixture(cwd,{providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'large']}}},plugins:[]}));
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const send=prompt=>host.agent.request(a.session.prompt,{sessionId,prompt});
    const text='C24-UNIQUE-LITERAL-START'+'x'.repeat(13*1024*1024);
    assert.equal((await send([{type:'text',text},{type:'image',mimeType:'image/png',data:'AQID'}])).stopReason,'end_turn');
    assert.equal((await send([{type:'image',mimeType:'image/png',data:Buffer.alloc(13*1024*1024,8).toString('base64')},{type:'text',text:'next'}])).stopReason,'end_turn');
    const records=(await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(records.length,2);
    assert.equal(records[1].literalCopies,0);
    assert.equal(records[1].blocks.find(b=>b.type==='image').size,13*1024*1024);
    assert.ok(records[0].promptBytes>12*1024*1024);
    assert.ok(records[1].promptBytes>16*1024*1024);
  }finally{await host.close();}
}));

test('C24-R3 T19/T20 first native Controller after a text-only continuation receives the literal input with crowded history',{timeout:30000},()=>withOwnedRun('C24R3-current-user',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const host=launch(cwd,await fixture(cwd,{context:{controllerMaxBytes:3000},providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']}}},plugins:[]}));
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const send=prompt=>host.agent.request(a.session.prompt,{sessionId,prompt});
    assert.equal((await send([{type:'text',text:'Inspect the repository'},...Array.from({length:300},(_,i)=>({type:'resource_link',name:'link-'+i,uri:'file:///a'+i}))])).stopReason,'end_turn');
    assert.equal((await send([{type:'text',text:'Do not edit the repository'}])).stopReason,'end_turn');
    const records=(await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(records.length,2);
    assert.equal(records[1].userText,'Do not edit the repository');
  }finally{await host.close();}
}));

test('C24 final T32 ACP redelivery remains read-only after reducing decoded admission limit',{timeout:30000},()=>withOwnedRun('C24-final-redelivery',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=await fixture(cwd,{input:{maxBytes:4*1024*1024},providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']}}},plugins:[]});
  const image={type:'image',mimeType:'image/png',data:Buffer.alloc(3*1024*1024,7).toString('base64')};
  const blocks=[{type:'text',text:'accepted image'},image];
  const send=(host,sessionId,requestId,promptBlocks=blocks)=>host.agent.request(a.session.prompt,{sessionId,prompt:promptBlocks,_meta:{roleOrchestrator:{requestId}}});
  const first=launch(cwd,config);let sessionId;
  try{
    await initialize(first.agent);
    ({sessionId}=await first.agent.request(a.session.new,{cwd,mcpServers:[]}));
    assert.equal((await send(first,sessionId,'accepted-initial')).stopReason,'end_turn');
    assert.equal((await send(first,sessionId,'accepted-followup')).stopReason,'end_turn');
  }finally{await first.close();}
  const wire=()=>readFile(join(cwd,'c24-wire.jsonl'),'utf8');
  const before=await wire();
  const stateDir=join(cwd,'state');
  const names=(await readdir(stateDir,{recursive:true})).filter(name=>name.endsWith('.blob')||/^[a-f0-9]{64}.*\.json$/u.test(name.split('/').at(-1))&&name.startsWith('operations-v2/'));
  const saved=await Promise.all(names.map(name=>readFile(join(stateDir,name))));
  assert.ok(names.some(name=>name.endsWith('.blob')));
  const updated=JSON.parse(await readFile(config,'utf8'));updated.input={maxBytes:64};updated.storage.artifactRetention={maxAgeMs:0,maxBytes:0};await writeFile(config,JSON.stringify(updated));
  const second=launch(cwd,config);
  try{
    await initialize(second.agent);
    await second.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.equal((await send(second,sessionId,'accepted-initial')).stopReason,'end_turn');
    assert.equal((await send(second,sessionId,'accepted-followup')).stopReason,'end_turn');
    await assert.rejects(send(second,sessionId,'accepted-initial',[blocks[0],{...image,data:Buffer.alloc(3*1024*1024,8).toString('base64')}]));
    await assert.rejects(send(second,sessionId,'new-large'));
    assert.equal(await wire(),before,'no duplicate or rejected native dispatch');
    assert.deepEqual(await Promise.all(names.map(name=>readFile(join(stateDir,name)))),saved);
    assert.equal((await send(second,sessionId,'new-small',[{type:'text',text:'new small turn'}])).stopReason,'end_turn');
    assert.equal((await wire()).trim().split('\n').length,3);
  }finally{await second.close();}
}));

test('C24 final T33/T34 unavailable known project preference exposes alternatives and permits explicit selection',{timeout:12000},()=>withOwnedRun('C24-final-project-profile',async cwd=>{
  const config=await fixture(cwd,{providers:{test:{adapter:'host-fixture'},missing:{adapter:'not-installed'}},
    profiles:{primary:{provider:'test',model:'fixture'},missing:{provider:'missing',model:'fixture'}}});
  const project=join(cwd,'.role-orchestrator.json');
  await writeFile(project,JSON.stringify({schemaVersion:1,controllerProfile:'missing'}));
  const {readUserSettings}=await import('../../src/main/index.js');
  const spec=await readFile(config,'utf8');
  const settings=await readUserSettings(spec,cwd,cwd);
  assert.equal(settings.controllerProfile.current,undefined);
  assert.equal(settings.controllerProfile.unavailable,'missing');
  assert.deepEqual(settings.controllerProfile.options.map(item=>item.id),['primary']);
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const created=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const selector=created.configOptions.find(item=>item.id==='controllerProfile');
    assert.equal(selector.currentValue,'missing');
    assert.ok(selector.options.some(item=>item.value==='primary'));
    await assert.rejects(prompt(host.agent,created.sessionId,'settings'));
    await host.agent.request(a.session.setConfigOption,{sessionId:created.sessionId,configId:'controllerProfile',value:'primary'});
    assert.equal((await prompt(host.agent,created.sessionId,'settings')).stopReason,'end_turn');
    assert.ok(host.messages.some(message=>message.update.content?.text?.includes('primary')));
    await writeFile(project,JSON.stringify({schemaVersion:1,controllerProfile:'unknown-profile'}));
    await assert.rejects(host.agent.request(a.session.new,{cwd,mcpServers:[]}));
    await assert.rejects(readUserSettings(spec,cwd,cwd),{code:'INVALID_CONFIGURATION'});
  }finally{await host.close();}
}));

test('C24 final T35 receive frame and decoded ordered admission have independent byte limits',{timeout:30000},()=>withOwnedRun('C24-final-escaped-input',async cwd=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const limit=512*1024;
  const config=await fixture(cwd,{input:{maxBytes:limit},providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']}}},plugins:[]});
  const text='\u0000'.repeat(500*1024);
  const blocks=[{type:'text',text},{type:'text',text:'end'}];
  assert.ok(Buffer.byteLength(text+'end')<limit);
  assert.ok(Buffer.byteLength(JSON.stringify(blocks))>Math.ceil(limit/3)*4+2*1024*1024);
  const host=launch(cwd,config);
  try{
    await initialize(host.agent);
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    assert.equal((await host.agent.request(a.session.prompt,{sessionId,prompt:blocks})).stopReason,'end_turn');
    const wire=JSON.parse((await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim());
    assert.equal(wire.blocks[0].text,text);
    assert.equal(wire.blocks[1].text,'end');
  }finally{await host.close();}
}));

for(const handoffMaxBytes of [64*1024,1]){
  test('C24 T37/T38 exact Worker attachment attribution with handoff budget '+handoffMaxBytes,{timeout:30000},()=>withOwnedRun('C24-worker-attribution',async cwd=>{
    const {createHash}=await import('node:crypto');
    const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
    const endpoint={adapter:'acp',launch:{command:process.execPath,args:[native,'worker-attribution']}};
    const config=await fixture(cwd,{providers:{test:endpoint,worker:endpoint},
      profiles:{primary:{provider:'test',model:'fixture'},worker:{provider:'worker',model:'fixture'}},
      plugins:[],context:{handoffMaxBytes}});
    const host=launch(cwd,config);
    const image=byte=>({type:'image',mimeType:'image/png',data:Buffer.alloc(32,byte).toString('base64')});
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      const send=blocks=>host.agent.request(a.session.prompt,{sessionId,prompt:blocks});
      assert.equal((await send([image(1)])).stopReason,'end_turn');
      assert.equal((await send([image(2),image(3)])).stopReason,'end_turn');
      assert.equal((await send([{type:'text',text:'delegate two images'}])).stopReason,'end_turn');
      const records=(await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
      const worker=records.find(item=>item.kind==='delegate');
      const files=await readdir(join(cwd,'state'),{recursive:true});
      const states=await Promise.all(files.filter(name=>name.endsWith('.json')).map(async name=>JSON.parse(await readFile(join(cwd,'state',name),'utf8'))));
      const saved=states.find(item=>item.request?.content);
      const A=saved.request.content[0].ref;
      const B=saved.events.find(event=>event.kind==='operation.continued').input.content[0].ref;
      const action=saved.events.flatMap(event=>event.kind==='controller.responded'?event.decision.additions:[]).find(item=>item.actionId==='c24-selected-worker');
      assert.deepEqual(action.contextRefs,[B,A]);
      if(handoffMaxBytes===1){
        assert.equal(worker,undefined);
        const attempt=saved.attempts.find(item=>item.actionId===action.actionId);
        assert.equal(attempt.dispatchCertainty,'not_sent');
        assert.equal(attempt.outcome.diagnostics[0].code,'RESOURCE_LIMIT');
        return;
      }
      assert.ok(worker);
      assert.deepEqual(worker.blocks.map(item=>item.hash),[1,2].map(byte=>createHash('sha256').update(Buffer.alloc(32,byte)).digest('hex')));
      const selectedContext=worker.contextRefs.filter(ref=>ref===A||ref===B);
      assert.deepEqual(selectedContext,[B,A]);
      assert.deepEqual(worker.orderedInput?.flatMap(group=>group.refs),[{ref:A,block:1},{ref:B,block:2}],
        'model-facing native block indexes must identify the actual prompt, not the handoff order');
    }finally{await host.close();}
  }));
}

test('C25 TR02/TR05 external ACP SDK receives permission and final answer after oversized activity omission',
  {timeout:30000},()=>withOwnedRun('C25-external-acp',async cwd=>{
    const config=await fixture(cwd,{providers:{test:{adapter:'acp',controllerIntent:'text',launch:{command:process.execPath,
      args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'c25-large-host']}}},plugins:[]});
    const permissions=[];
    const host=launch(cwd,config,app=>app.onRequest(c.session.requestPermission,({params})=>{
      permissions.push(params);
      return {outcome:{outcome:'selected',optionId:'deny'}};
    }),['--presentation','detailed']);
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await prompt(host.agent,sessionId,'large native output')).stopReason,'end_turn');
      assert.equal(permissions.length,2);
      assert.deepEqual(permissions.map(r=>[r.sessionId,r.toolCall.title,r.toolCall.locations[0].path,r.options[0].optionId]),
        [[sessionId,'Native permission','/project/config.json','deny'],[sessionId,'Previously retained tool','/project/known.txt','deny']]);
      assert.deepEqual(permissions[0].toolCall.rawInput.details.rawInput,{text:'enabled'});
      const updates=host.messages.map(x=>x.update);
      assert.ok(updates.some(u=>u.content?.text?.includes('Presentation gap')));
      assert.ok(!updates.some(u=>u.sessionUpdate==='tool_call'&&u.title==='Large native tool'));
      assert.equal(updates.filter(u=>u.sessionUpdate==='agent_message_chunk'&&!u._meta?.roleOrchestratorSource).map(u=>u.content.text).join(''),'native work completed');
    }finally{await host.close();}
  }));


test('C25-R actual external ACP host transfers combined escaping-heavy permission without a second wire expansion',
  {timeout:30000},()=>withOwnedRun('C25R-host-large-permission',async cwd=>{
    const config=await fixture(cwd,{providers:{test:{adapter:'acp',controllerIntent:'text',launch:{command:process.execPath,
      args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'c25-r-wire-permission-combined']}}},plugins:[]});
    const expected='\\'.repeat(5*1024*1024)+'界"';
    let count=0,matched=false;
    const host=launch(cwd,config,app=>app.onRequest(c.session.requestPermission,({params})=>{
      count++;
      const details=params.toolCall.rawInput.details;
      matched=details.rawInput.text===expected&&details.content[0].content.text===expected;
      return {outcome:{outcome:'selected',optionId:'deny'}};
    }));
    let completed=false;
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await host.agent.request(a.session.prompt,{sessionId,prompt:[{type:'text',text:'native permission'}]},
        {cancellationSignal:AbortSignal.timeout(12000),stopWaitingOnCancel:true})).stopReason,'end_turn');
      assert.equal(count,1);
      assert.equal(matched,true);
      assert.equal(host.messages.filter(x=>x.update.sessionUpdate==='agent_message_chunk'&&!x.update._meta?.roleOrchestratorSource).map(x=>x.update.content.text).join(''),'native work completed');
      completed=true;
    }finally{
      if(completed)await host.close();
      else if(host.child.exitCode===null&&host.child.signalCode===null){const closed=once(host.child,'close');host.child.kill('SIGKILL');await closed;}
    }
  }));


test('C25-R2 CP01–02 actual external ACP permission omits unknown metadata after delivery gap',
  {timeout:30000},()=>withOwnedRun('C25R2-client-gap',async cwd=>{
    const config=await fixture(cwd,{providers:{test:{adapter:'acp',controllerIntent:'text',launch:{command:process.execPath,
      args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'c25-r2-client-gap']}}},plugins:[]});
    const requests=[];
    const host=launch(cwd,config,app=>app.onRequest(c.session.requestPermission,({params})=>{
      requests.push(params);
      return {outcome:{outcome:'selected',optionId:'deny'}};
    }),['--presentation','detailed']);
    try{
      await initialize(host.agent);
      const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await prompt(host.agent,sessionId,'inspect native metadata')).stopReason,'end_turn');
      assert.equal(requests.length,2);
      const [first,second]=requests.map(r=>r.toolCall);
      assert.equal(first.toolCallId,second.toolCallId);
      assert.equal(first.locations[0].path,'/old');
      assert.equal(second.locations,undefined);
      assert.equal(second.rawInput.details,undefined);
      assert.notEqual(second.title,'Initial location');
      const updates=host.messages.map(m=>m.update);
      assert.ok(updates.some(u=>u.sessionUpdate==='tool_call'&&u.toolCallId===first.toolCallId&&u.locations?.[0]?.path==='/old'));
      assert.ok(updates.some(u=>u.content?.text?.includes('Presentation gap')));
      assert.ok(!updates.some(u=>u.sessionUpdate==='tool_call_update'&&u.locations?.some(l=>l.path==='/new')));
    }finally{await host.close();}
  }));

test('C30-R T01-T05 exact ACP initial and continuation membership recovery uses session namespace', {timeout:20000},()=>withOwnedRun('C30R-acp-recover',async(cwd,sync)=>{
  const config=await fixture(cwd),directory=join(cwd,'state');
  let sessionId,initialId;
  const meta=id=>({roleOrchestrator:{requestId:id}});
  const first=launch(cwd,config);
  try{
    await initialize(first.agent);
    ({sessionId}=await first.agent.request(a.session.new,{cwd,mcpServers:[]}));
    assert.equal((await prompt(first.agent,sessionId,'initial ACP',meta('initial'))).stopReason,'end_turn');
  }finally{await first.close();}
  const path=join(directory,'sessions-v2',sessionId,'journal.json');
  const journal=JSON.parse(await readFile(path,'utf8'));
  initialId=journal.operations[0];
  assert.equal(journal.requests[0].targetOperationId,null);
  // Exact persisted state at the acceptance-before-membership crash boundary.
  journal.operations=[];delete journal.requests[0].operationId;delete journal.requests[0].responseEventId;
  await writeFile(path,JSON.stringify(journal));
  const decoy=sync(process.execPath,[entry,'run','CLI decoy','--request-id','acp:'+sessionId+':initial','--config',config,'--format','json'],{cwd});
  assert.equal(decoy.status,0,decoy.stderr);
  assert.notEqual(JSON.parse(decoy.stdout).operationId,initialId);
  const snapshotNames=await snapshotFiles(directory);
  const before=await Promise.all(snapshotNames.map(name=>readFile(join(directory,name))));
  const second=launch(cwd,config);
  try{
    await initialize(second.agent);
    await second.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const recovered=JSON.parse(await readFile(path,'utf8'));
    assert.deepEqual(recovered.operations,[initialId]);
    assert.equal(recovered.requests[0].operationId,initialId);
    assert.ok(second.messages.some(message=>message.update.content?.text==='initial ACP'));
    assert.deepEqual(await Promise.all(snapshotNames.map(name=>readFile(join(directory,name)))),before);
    assert.equal((await prompt(second.agent,sessionId,'initial ACP',meta('initial'))).stopReason,'end_turn');
    assert.deepEqual(await snapshotFiles(directory),snapshotNames);
    await prompt(second.agent,sessionId,'follow ACP',meta('follow'));
  }finally{await second.close();}
  const continued=JSON.parse(await readFile(path,'utf8'));
  assert.equal(continued.requests[1].targetOperationId,initialId);
  delete continued.requests[1].operationId;
  await writeFile(path,JSON.stringify(continued));
  const third=launch(cwd,config);
  try{
    await initialize(third.agent);
    await third.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.equal(JSON.parse(await readFile(path,'utf8')).requests[1].operationId,initialId);
  }finally{await third.close();}
  const broken=JSON.parse(await readFile(path,'utf8'));
  broken.requests=broken.requests.slice(0,1);broken.operations=[];
  delete broken.requests[0].operationId;
  await writeFile(path,JSON.stringify(broken));
  await rm(operationDirectory(directory,initialId),{recursive:true,force:true});
  const remaining=await snapshotFiles(directory);
  const fourth=launch(cwd,config);
  try{
    await initialize(fourth.agent);
    await assert.rejects(fourth.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]}));
    assert.deepEqual(await snapshotFiles(directory),remaining);
  }finally{await fourth.close();}
}));

test('C30-R2 T13-T18 pending ACP journal failure before/after rename never permits unconfirmed dispatch', {timeout:15000},()=>withOwnedRun('C30R2-journal',async cwd=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup,final}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory);
  await store.open();
  let journal,mode,renamed=false,faults=0;
  const originalRename=fs.promises.rename,originalOpen=fs.promises.open;
  const api=setup({store,idPrefix:'journal-',async respond(invocation,count){
    const persisted=JSON.parse(await readFile(journal,'utf8'));
    const req=persisted.requests.at(-1);
    assert.equal(req.requestId,count===1?'initial':'continuation');
    assert.equal(req.targetOperationId,count===1?null:persisted.operations[0]);
    assert.ok(req.fingerprint);
    return final(invocation);
  }});
  const toClient=new TransformStream(),toAgent=new TransformStream();
  const settings=async(_workspace,selected,overrides={})=>({controllerProfile:{current:selected??'primary',options:[{id:'primary',name:'Primary'}]},reasoningEffort:{current:overrides.reasoningEffort??'low',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]},overrides});
  const host=serveAcp({...api.api,configurationRef:'test-config',settings},directory,ndJsonStream(toClient.writable,toAgent.readable));
  const remote=client().onNotification(c.session.update,()=>{}).connect(ndJsonStream(toAgent.writable,toClient.readable));
  try{
    await initialize(remote.agent);
    const {sessionId}=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    journal=join(directory,'sessions-v2',sessionId,'journal.json');
    fs.promises.rename=async(from,to)=>{
      if(to===journal&&mode==='before'){mode=undefined;faults++;throw Object.assign(Error('before journal rename'),{code:'EIO'});}
      await originalRename(from,to);
      if(to===journal&&mode==='after')renamed=true;
    };
    fs.promises.open=async(path,...args)=>{
      if(mode==='after'&&renamed&&path===join(directory,'sessions-v2',sessionId)&&args[0]==='r'){
        mode=undefined;faults++;throw Object.assign(Error('before directory sync'),{code:'EIO'});
      }
      return originalOpen(path,...args);
    };
    syncBuiltinESMExports();
    const meta=id=>({roleOrchestrator:{requestId:id}});
    const submit=(text,id)=>prompt(remote.agent,sessionId,text,meta(id));
    mode='before';
    await assert.rejects(submit('initial','initial'));
    assert.equal(faults,1);
    assert.equal(api.invocations.length,0);
    assert.equal(JSON.parse(await readFile(journal,'utf8')).requests.length,0);
    await assert.rejects(submit('changed','initial'),/Request id reused/);
    await remote.agent.request(a.session.setConfigOption,{sessionId,configId:'reasoningEffort',value:'high'});
    mode='before';
    await assert.rejects(submit('initial','initial'));
    assert.equal(faults,2);
    assert.equal(api.invocations.length,0);
    assert.equal((await submit('initial','initial')).stopReason,'end_turn');
    const before=JSON.parse(await readFile(journal,'utf8'));
    assert.equal(before.operations.length,1);
    assert.deepEqual(before.requests[0].userSettings,{});
    assert.equal(before.userSettings.reasoningEffort,'high');
    mode='after';renamed=false;
    await assert.rejects(submit('continuation','continuation'));
    assert.equal(faults,3);
    const pending=JSON.parse(await readFile(journal,'utf8')).requests.at(-1);
    assert.equal(pending.targetOperationId,before.operations[0]);
    assert.equal(pending.operationId,undefined);
    assert.equal(api.invocations.length,1);
    await assert.rejects(submit('changed','continuation'),/Request id reused/);
    await remote.agent.request(a.session.setConfigOption,{sessionId,configId:'reasoningEffort',value:'low'});
    mode='after';renamed=false;
    await assert.rejects(submit('continuation','continuation'));
    assert.equal(faults,4);
    assert.equal(api.invocations.length,1);
    assert.equal((await submit('continuation','continuation')).stopReason,'end_turn');
    assert.equal(api.invocations.length,2);
    const persisted=JSON.parse(await readFile(journal,'utf8'));
    assert.equal(persisted.requests[1].fingerprint,pending.fingerprint);
    assert.equal(persisted.requests[1].operationId,before.operations[0]);
    assert.deepEqual(persisted.requests[1].userSettings,pending.userSettings);
    assert.equal(persisted.requests[1].userSettings.reasoningEffort,'high');
    assert.equal(persisted.userSettings.reasoningEffort,'low');
    assert.equal((await submit('continuation','continuation')).stopReason,'end_turn');
    assert.equal(api.invocations.length,2);
  }finally{
    fs.promises.rename=originalRename;fs.promises.open=originalOpen;syncBuiltinESMExports();
    remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);
    await host.drain();await api.api.close();await store.close();
  }
}));

for(const published of [false,true])test('C30-R2 T10-T12 ACP cancellation commit failure is reported, not silently swallowed'+(published?' (unconfirmed published)':''),{timeout:10000},()=>withOwnedRun('C30R2-cancel',async cwd=>{
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup,final}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory);await store.open();
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let warning=Promise.withResolvers(),cancelFinished=Promise.withResolvers(),failures=2,confirmations=0,preparations=0,invocationSignal;
  const fixture=setup({store:{...store,async prepareOperation(id){preparations++;return store.prepareOperation(id);},async commit(id,revision,next,payloads){
    if(next.events.at(-1)?.kind==='operation.cancelled'){
      if(revision===next.revision)confirmations++;
      if(failures>0){failures--;if(published)assert.equal((await store.commit(id,revision,next,payloads)).kind,'committed');return {kind:'unavailable'};}
    }
    return store.commit(id,revision,next,payloads);
  }},idPrefix:'cancel-',async respond(invocation){
    if(invocation.objective==='hold'){invocationSignal=invocation.signal;entered.resolve(invocation.operationId);await release.promise;}
    return final(invocation);
  }});
  const toClient=new TransformStream(),toAgent=new TransformStream();
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  const host=serveAcp({...fixture.api,configurationRef:'test-config',settings,async cancel(...args){
    try{const state=await fixture.api.cancel(...args);cancelFinished.resolve({state});return state;}
    catch(error){cancelFinished.resolve({error});throw error;}
  }},directory,ndJsonStream(toClient.writable,toAgent.readable));
  const remote=client().onNotification(c.session.update,({params})=>{
    if(params.update._meta?.roleOrchestratorSource?.source==='cancellation'&&params.update._meta.roleOrchestratorSource.reasonCode==='STORE_UNAVAILABLE')warning.resolve(params);
  }).connect(ndJsonStream(toAgent.writable,toClient.readable));
  try{
    await initialize(remote.agent);
    const {sessionId}=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    const running=prompt(remote.agent,sessionId,'hold');running.catch(()=>{});
    const id=await entered.promise;
    await remote.agent.notify(a.session.cancel,{sessionId});
    const notice=await Promise.race([warning.promise,running.then(()=>assert.fail('Prompt settled without reporting cancellation failure'))]);
    assert.equal(notice.sessionId,sessionId);
    assert.match(notice.update.content.text,/Cancellation not confirmed/);
    assert.equal(fixture.cancellations.length,0);
    assert.equal((await store.load(id)).status,published?'cancelled':'active');
    assert.equal(invocationSignal.aborted,false);
    await cancelFinished.promise;
    const revision=(await store.load(id)).revision,prepared=preparations;
    warning=Promise.withResolvers();cancelFinished=Promise.withResolvers();
    await remote.agent.notify(a.session.cancel,{sessionId});
    const retry=await cancelFinished.promise;
    assert.equal(retry.error?.code,'STORE_UNAVAILABLE');
    await warning.promise;
    assert.equal(invocationSignal.aborted,false);
    assert.equal(fixture.cancellations.length,0);
    assert.equal((await store.load(id)).revision,revision);
    assert.equal(preparations,prepared+(published?0:1),'duplicate cancellation must not prepare the writer');
    cancelFinished=Promise.withResolvers();
    await remote.agent.notify(a.session.cancel,{sessionId});
    const confirmed=await cancelFinished.promise;
    assert.equal(confirmed.error,undefined);
    assert.equal(confirmed.state.status,'cancelled');
    assert.equal(invocationSignal.aborted,true);
    assert.equal(confirmations,published?2:0);
    const peer=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    release.resolve();
    assert.equal((await running).stopReason,'cancelled');
    const saved=await store.load(id);
    assert.equal(saved.events.filter(event=>event.kind==='operation.cancelled').length,1);
    assert.ok(saved.attempts.some(attempt=>attempt.outcome?.effect==='unknown'));
    assert.equal((await prompt(remote.agent,peer.sessionId,'independent')).stopReason,'end_turn');
  }finally{
    release.resolve();remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);
    await host.drain();await fixture.api.close();await store.close();
  }
}));

test('C30-R2 T30-T33 repeated ACP load publishes saved session before fallible history delivery',{timeout:10000},()=>withOwnedRun('C30R2-reload',async cwd=>{
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory);await store.open();
  const fixture=setup({store,idPrefix:'reload-'});
  const toClient=new TransformStream(),toAgent=new TransformStream();
  let failReplay=false,blockedCwd;
  const entered=Promise.withResolvers(),resumeLoad=Promise.withResolvers(),resumed=Promise.withResolvers();
  const settings=async(workspace,selected)=>{
    if(workspace.cwd===blockedCwd){
      entered.resolve();await resumeLoad.promise;resumed.resolve();
    }
    return {controllerProfile:{current:selected??'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}};
  };
  const host=serveAcp({...fixture.api,configurationRef:'test-config',settings},directory,ndJsonStream(toClient.writable,toAgent.readable),'compact','inline',async()=>{
    if(failReplay)throw Error('fixture history delivery failure');
    return undefined;
  });
  const remote=client().onNotification(c.session.update,()=>{}).connect(ndJsonStream(toAgent.writable,toClient.readable));
  let sessionId;
  try{
    await initialize(remote.agent);
    ({sessionId}=await remote.agent.request(a.session.new,{cwd,mcpServers:[]}));
    await remote.agent.request(a.session.prompt,{sessionId,prompt:[{type:'text',text:'first'},{type:'text',text:'second'}]});
    const next=join(cwd,'changed');await mkdir(next);
    const journal=join(directory,'sessions-v2',sessionId,'journal.json');
    failReplay=true;
    await assert.rejects(remote.agent.request(a.session.load,{sessionId,cwd:next,mcpServers:[]}));
    assert.equal(JSON.parse(await readFile(journal,'utf8')).cwd,next);
    await remote.agent.request(a.session.setConfigOption,{sessionId,configId:'controllerProfile',value:'primary'});
    assert.equal(JSON.parse(await readFile(journal,'utf8')).cwd,next);
    await prompt(remote.agent,sessionId,'continued after failed replay');
    assert.equal(fixture.invocations.at(-1).workspaceContext.cwd,next);
    failReplay=false;
    await remote.agent.request(a.session.load,{sessionId,cwd:next,mcpServers:[]});

    // Suspend a repeated load before save, then disconnect and let another
    // connection take session ownership. The old continuation cannot save.
    blockedCwd=join(cwd,'interrupted');await mkdir(blockedCwd);
    const interrupted=remote.agent.request(a.session.load,{sessionId,cwd:blockedCwd,mcpServers:[]});
    interrupted.catch(()=>{});
    await entered.promise;
    remote.close();host.connection.close();
    await Promise.allSettled([remote.closed,host.connection.closed]);
    await host.drain();
    const out=new TransformStream(),input=new TransformStream();
    const successor=serveAcp({...fixture.api,configurationRef:'test-config',settings},directory,ndJsonStream(out.writable,input.readable),'compact','inline',async()=>undefined);
    const peer=client().onNotification(c.session.update,()=>{}).connect(ndJsonStream(input.writable,out.readable));
    try{
      await initialize(peer.agent);
      const successorCwd=join(cwd,'successor');await mkdir(successorCwd);
      await peer.agent.request(a.session.load,{sessionId,cwd:successorCwd,mcpServers:[]});
      const saved=await readFile(journal);
      resumeLoad.resolve();await resumed.promise;
      await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(await readFile(journal),saved);
      assert.equal(JSON.parse(saved).cwd,successorCwd);
    }finally{
      resumeLoad.resolve();peer.close();successor.connection.close();
      await Promise.allSettled([peer.closed,successor.connection.closed]);await successor.drain();
    }
  }finally{
    resumeLoad.resolve();remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();
    await fixture.api.close();await store.close();
  }
}));

test('C30-R3 T07-T13 pending question identity is retained across journal failures and reload',{timeout:15000},()=>withOwnedRun('C30R3-question',async cwd=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup,final}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory);
  await store.open();
  const fixture=setup({store,idPrefix:'question-',maxInvocations:12,async respond(inv,count){
    return count<3||count===4?final(inv,{finalAssessment:undefined,clarification:{question:'Q'+count}}):final(inv);
  }});
  const settings=async(_workspace,selected,overrides={})=>({controllerProfile:{current:selected??'primary',options:[{id:'primary',name:'Primary'}]},reasoningEffort:{current:overrides.reasoningEffort??'low',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]},overrides});
  const connect=async()=>{
    const toClient=new TransformStream(),toAgent=new TransformStream();
    const host=serveAcp({...fixture.api,configurationRef:'test-config',settings},directory,ndJsonStream(toClient.writable,toAgent.readable));
    const remote=client().onNotification(c.session.update,()=>{}).connect(ndJsonStream(toAgent.writable,toClient.readable));
    await initialize(remote.agent);
    return {host,remote,async close(){remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();}};
  };
  let link=await connect(),journal,mode,renamed=false,faults=0;
  const rename=fs.promises.rename,open=fs.promises.open;
  try{
    const {sessionId}=await link.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    journal=join(directory,'sessions-v2',sessionId,'journal.json');
    const submit=(text,id)=>prompt(link.remote.agent,sessionId,text,{roleOrchestrator:{requestId:id}});
    const load=()=>link.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const read=async()=>JSON.parse(await readFile(journal,'utf8'));
    fs.promises.rename=async(from,to)=>{
      if(to===journal&&mode==='before'){mode=undefined;faults++;throw Object.assign(Error('before rename'),{code:'EIO'});}
      await rename(from,to);
      if(to===journal&&mode==='after')renamed=true;
    };
    fs.promises.open=async(path,...args)=>{
      if(mode==='after'&&renamed&&path===join(directory,'sessions-v2',sessionId)&&args[0]==='r'){mode=undefined;faults++;throw Object.assign(Error('before directory sync'),{code:'EIO'});}
      return open(path,...args);
    };
    syncBuiltinESMExports();
    await submit('start','initial');
    const id=(await read()).operations[0],q1=(await store.load(id)).waiting.questionId;
    mode='before';await assert.rejects(submit('A','stale'));
    mode='after';renamed=false;await assert.rejects(submit('B','good'));
    assert.equal(faults,2);assert.equal(fixture.invocations.length,1);
    // Persisted pending request must survive reconnect; the original question
    // remains open and accepted settings cannot be replaced by current UI.
    const pending=await read();
    await link.close();link=await connect();await load();
    await link.remote.agent.request(a.session.setConfigOption,{sessionId,configId:'reasoningEffort',value:'high'});
    await submit('B','good');
    const q2=(await store.load(id)).waiting.questionId;
    assert.notEqual(q2,q1);
    const before=await store.load(id);
    await assert.rejects(submit('A','stale'),e=>e.data?.code==='STORE_CONFLICT'&&e.message==='Operation generation changed; send a new request');
    assert.deepEqual(await store.load(id),before);
    assert.equal(fixture.invocations.length,2);
    assert.equal(pending.requests.find(r=>r.requestId==='good').questionId,q1);
    const accepted=(await read()).requests.find(r=>r.requestId==='good');
    assert.deepEqual(accepted.userSettings,pending.requests.find(r=>r.requestId==='good').userSettings);
    assert.equal(accepted.questionId,q1);
    assert.equal(before.events.find(e=>e.kind==='operation.continued').input.questionId,q1);
    await submit('C','finish');
    assert.equal((await store.load(id)).status,'finished');
    // Simulate a pre-R3 journal: accepted turns still replay, but unresolved
    // historical continuation cannot infer its original question.
    mode='after';renamed=false;await assert.rejects(submit('old pending','old'));
    const old=await read();
    assert.equal(old.requests.find(r=>r.requestId==='old').questionId,null);
    for(const req of old.requests)delete req.questionId;
    await link.close();
    await writeFile(journal,JSON.stringify(old));
    link=await connect();await load();
    assert.equal((await submit('B','good')).stopReason,'end_turn');
    const saved=await store.load(id);
    await assert.rejects(submit('old pending','old'),/question correlation/i);
    assert.deepEqual(await store.load(id),saved);
    assert.equal(fixture.invocations.length,3);
    // Known absence is distinct from an old record missing the field. A
    // later question must not turn a generic pending continuation into an answer.
    mode='before';await assert.rejects(submit('ordinary continuation','none'));
    await submit('create question','next');
    const next=await store.load(id);assert.equal(next.waiting.kind,'question');
    assert.equal((await read()).requests.find(r=>r.requestId==='none').questionId,null);
    await assert.rejects(submit('ordinary continuation','none'),e=>e.data?.code==='STORE_CONFLICT'&&e.message==='Operation generation changed; send a new request');
    assert.deepEqual(await store.load(id),next);
    assert.equal(fixture.invocations.length,4);
  }finally{fs.promises.rename=rename;fs.promises.open=open;syncBuiltinESMExports();await link.close();await fixture.api.close();await store.close();}
}));

test('C30-R3 T14-T18 failed session reload preserves existing Worker native route but fences mutations',{timeout:15000},()=>withOwnedRun('C30R3-route',async cwd=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup,final}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory),peerStore=createOperationStateStore(directory);await Promise.all([store.open(),peerStore.open()]);
  const both=Promise.withResolvers(),probe=Promise.withResolvers(),result=Promise.withResolvers(),release=Promise.withResolvers();
  let starts=0,turns=0,journal,fail=false,workerId,opId;
  const action=id=>({kind:'delegate',actionId:id,roleId:'fixture-worker',profileId:'primary',objective:id,expectedResult:'Worker report',contextRefs:[],dependsOn:[]});
  const fixture=setup({store,idPrefix:'routing-',maxInvocations:8,maxConcurrentInvocations:3,async respond(inv){
    if(inv.kind==='delegate'){
      if(++starts===2)both.resolve();await both.promise;
      if(inv.actionId==='quick')return {dispatchCertainty:'sent',outcome:coreOutcome(inv.attemptId),output:'quick'};
      workerId=inv.attemptId;opId=inv.operationId;
      await probe.promise;
      try{
        const answer=await relay.handleRequest({operationId:opId,attemptId:workerId,profileId:'primary',requestId:'permission',resource:'fixture',options:[{id:'allow',kind:'allow',scope:'once'}]},inv.signal);
        result.resolve(answer);
      }catch(error){result.resolve({error});}
      await release.promise;
      return {dispatchCertainty:'sent',outcome:coreOutcome(inv.attemptId),output:'slow'};
    }
    if(++turns===1)return final(inv,{finalAssessment:undefined,additions:[action('quick'),action('slow')],waitPolicy:{kind:'next_completion',targets:['quick','slow'].map(id=>({kind:'action',id}))}});
    if(turns===2)return final(inv,{finalAssessment:undefined,clarification:{question:'Proceed?'}});
    return final(inv);
  }});
  const toClient=new TransformStream(),toAgent=new TransformStream();
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  const host=serveAcp({...fixture.api,ownsOperation:store.ownsOperation,configurationRef:'test-config',settings},directory,ndJsonStream(toClient.writable,toAgent.readable));
  const relay=createAcpRelay(host.route);
  const permissions=[];
  const remote=client().onNotification(c.session.update,()=>{}).onRequest(c.session.requestPermission,({params})=>{
    permissions.push(params);return {outcome:{outcome:'selected',optionId:'allow'}};
  }).connect(ndJsonStream(toAgent.writable,toClient.readable));
  const peerFixture=setup({store:peerStore,idPrefix:'routing-peer-',maxInvocations:8,maxConcurrentInvocations:3,async respond(inv){
    assert.equal(peerHost.route(inv.operationId).sessionId,JSON.parse(await readFile(journal,'utf8')).sessionId);
    return final(inv);
  }});
  const out=new TransformStream(),input=new TransformStream(),peerPermissions=[];
  const peerHost=serveAcp({...peerFixture.api,ownsOperation:peerStore.ownsOperation,configurationRef:'test-config',settings},directory,ndJsonStream(out.writable,input.readable));
  const peer=client().onNotification(c.session.update,()=>{}).onRequest(c.session.requestPermission,({params})=>{
    peerPermissions.push(params);return {outcome:{outcome:'selected',optionId:'allow'}};
  }).connect(ndJsonStream(input.writable,out.readable));
  const rename=fs.promises.rename;
  try{
    await initialize(remote.agent);
    const {sessionId}=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    journal=join(directory,'sessions-v2',sessionId,'journal.json');
    await prompt(remote.agent,sessionId,'start');
    assert.ok(workerId);assert.equal((await store.load(opId)).status,'waiting');
    assert.equal(host.route(opId).sessionId,sessionId);
    await initialize(peer.agent);
    await peer.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.equal(peerHost.route(opId),undefined);
    await peer.agent.notify(a.session.cancel,{sessionId});
    const foreign=createAcpRelay(peerHost.route);
    assert.deepEqual(await foreign.handleRequest({operationId:opId,attemptId:workerId,profileId:'primary',requestId:'foreign',resource:'fixture',options:[{id:'allow',kind:'allow',scope:'once'}]},new AbortController().signal),{kind:'unavailable'});
    assert.equal(peerPermissions.length,0);
    const answerMeta={roleOrchestrator:{requestId:'peer-answer'}};
    await assert.rejects(prompt(peer.agent,sessionId,'answer',answerMeta),error=>error.data?.code==='STATE_STORE_IN_USE');
    assert.equal(peerFixture.invocations.length,0);
    const next=join(cwd,'next');await mkdir(next);
    fs.promises.rename=async(from,to)=>{
      if(fail&&to===journal){fail=false;throw Object.assign(Error('reload write failure'),{code:'EIO'});}
      return rename(from,to);
    };syncBuiltinESMExports();
    fail=true;
    await assert.rejects(remote.agent.request(a.session.load,{sessionId,cwd:next,mcpServers:[]}));
    assert.equal(fail,false);
    const before=await readFile(journal);
    probe.resolve();
    assert.deepEqual(await result.promise,{kind:'selected',option:'allow'});
    assert.equal(permissions.length,1);assert.equal(permissions[0].sessionId,sessionId);
    assert.equal(peerPermissions.length,0);assert.equal(peerHost.route(opId),undefined);
    assert.equal(permissions[0]._meta.roleOrchestratorSource.attemptId,workerId);
    await assert.rejects(prompt(remote.agent,sessionId,'must not dispatch'));
    await assert.rejects(remote.agent.request(a.session.setConfigOption,{sessionId,configId:'controllerProfile',value:'primary'}));
    assert.deepEqual(await readFile(journal),before);
    await remote.agent.request(a.session.load,{sessionId,cwd:next,mcpServers:[]});
    await remote.agent.request(a.session.setConfigOption,{sessionId,configId:'controllerProfile',value:'primary'});
    assert.equal(JSON.parse(await readFile(journal,'utf8')).cwd,next);
    assert.equal(host.route(opId).sessionId,sessionId);
    remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();
    assert.equal(host.route(opId),undefined);
    release.resolve();
    for(let i=0;i<200&&store.ownsOperation(opId);i++)await delay(5);
    assert.equal(store.ownsOperation(opId),false);
    await peer.agent.request(a.session.load,{sessionId,cwd:next,mcpServers:[]});
    assert.equal((await prompt(peer.agent,sessionId,'answer',answerMeta)).stopReason,'end_turn');
    assert.equal(peerFixture.invocations.length,1);
    assert.equal(peerHost.route(opId),undefined);
  }finally{
    probe.resolve();release.resolve();fs.promises.rename=rename;syncBuiltinESMExports();
    remote.close();host.connection.close();peer.close();peerHost.connection.close();
    await Promise.allSettled([remote.closed,host.connection.closed,peer.closed,peerHost.connection.closed]);await Promise.all([host.drain(),peerHost.drain()]);
    await Promise.all([fixture.api.close(),peerFixture.api.close()]);await Promise.all([store.close(),peerStore.close()]);
  }
}));


test('C30-R4 T09-T32 shared session journal permits reload, serializes addressed writes and preserves exact pending identity',{timeout:20000},()=>withOwnedRun('C30R4-session-mutations',async cwd=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {DatabaseSync}=await import('node:sqlite');
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup,final}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),aStore=createOperationStateStore(directory),bStore=createOperationStateStore(directory);
  await Promise.all([aStore.open(),bStore.open()]);
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),admitted=Promise.withResolvers(),resume=Promise.withResolvers();
  const loadEntered=Promise.withResolvers(),loadResume=Promise.withResolvers();
  let hold=false,journal,pause=false,renames=0,failMembership=0,blockedCwd;
  const first=setup({store:aStore,idPrefix:'r4-a-',maxInvocations:12,async respond(inv){
    if(hold){admitted.resolve(inv.operationId);await resume.promise;}
    return final(inv);
  }});
  const second=setup({store:bStore,idPrefix:'r4-b-',maxInvocations:12});
  const settings=async(workspace,selected,overrides={})=>{
    if(workspace.cwd===blockedCwd){loadEntered.resolve();await loadResume.promise;}
    return {controllerProfile:{current:selected??'primary',options:[{id:'primary',name:'Primary'}]},reasoningEffort:{current:overrides.reasoningEffort??'low',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]},overrides};
  };
  const connect=async(fixture,store)=>{
    const toClient=new TransformStream(),toAgent=new TransformStream(),messages=[];
    const host=serveAcp({...fixture.api,ownsOperation:store.ownsOperation,configurationRef:'test-config',settings},directory,ndJsonStream(toClient.writable,toAgent.readable));
    const remote=client().onNotification(c.session.update,({params})=>messages.push(params)).connect(ndJsonStream(toAgent.writable,toClient.readable));
    await initialize(remote.agent);
    return {host,remote,messages,async close(){remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();}};
  };
  const A=await connect(first,aStore),B=await connect(second,bStore);
  const rename=fs.promises.rename;
  let external;
  try{
    const {sessionId}=await A.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    const path=join(directory,'sessions-v2',sessionId);
    journal=join(path,'journal.json');
    const lockPath=join(path,'.writer.sqlite');
    const read=async()=>JSON.parse(await readFile(journal,'utf8'));
    const load=link=>link.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const select=(link,value)=>link.remote.agent.request(a.session.setConfigOption,{sessionId,configId:'reasoningEffort',value});
    const submit=(link,text,id,extra={})=>prompt(link.remote.agent,sessionId,text,{roleOrchestrator:{requestId:id,...extra}});
    fs.promises.rename=async(from,to)=>{
      if(to===journal){
        renames++;
        if(pause){pause=false;entered.resolve();await release.promise;}
        if(failMembership){
          const staged=JSON.parse(await readFile(from,'utf8'));
          if(staged.requests.some(req=>req.requestId==='recover'&&req.operationId)){failMembership--;throw Object.assign(Error('before membership rename'),{code:'EIO'});}
        }
      }
      return rename(from,to);
    };syncBuiltinESMExports();
    const empty=await readFile(journal);
    // No writer is held by A. Even a third party's actual short lock does not
    // prevent an unchanged journal read or history replay in B.
    external=new DatabaseSync(lockPath,{timeout:0});external.exec('BEGIN IMMEDIATE');
    await load(B);
    assert.deepEqual(await readFile(journal),empty);assert.equal(renames,0);
    await assert.rejects(select(B,'high'),error=>error.data?.code==='STATE_STORE_IN_USE');
    external.close();external=undefined;
    await select(A,'high');
    // Keep B's previously confirmed low UI selection for the pending turn.
    // Block the actual write while A holds the local session lock.
    pause=true;
    const run=submit(A,'shared','same',{newOperation:true});run.catch(()=>{});
    await entered.promise;
    await assert.rejects(submit(B,'shared','same',{newOperation:true}),error=>error.data?.code==='STATE_STORE_IN_USE');
    release.resolve();
    assert.equal((await run).stopReason,'end_turn');
    const before=await read();
    assert.equal(before.userSettings.reasoningEffort,'high');
    assert.equal(before.requests[0].userSettings.reasoningEffort,'high');
    assert.equal((await submit(B,'shared','same',{newOperation:true})).stopReason,'end_turn');
    await assert.rejects(submit(B,'changed','same',{newOperation:true}),/Request id reused/);
    assert.equal(first.invocations.length,1);assert.equal(second.invocations.length,0);
    // B's stale cache cannot remove A's request or settings when it creates
    // an independent Operation in this same historical session.
    await submit(B,'second','second',{newOperation:true});
    const saved=await read();
    assert.equal(saved.requests.length,2);assert.equal(saved.operations.length,2);
    assert.equal(saved.userSettings.reasoningEffort,'high');
    assert.deepEqual(saved.requests[0],before.requests[0]);
    assert.deepEqual(saved.requests[1].userSettings,{});
    await load(A);await load(B);
    assert.ok(A.messages.some(message=>message.update.content?.text==='second'));
    const count=renames;await load(A);assert.equal(renames,count);
    // Actual active ownership is independent of the ability to load history.
    hold=true;
    const running=submit(A,'active','active',{newOperation:true});running.catch(()=>{});
    const id=await admitted.promise;
    for(let i=0;i<200&&!(await read()).operations.includes(id);i++)await delay(5);
    assert.ok((await read()).operations.includes(id));
    await load(B);
    assert.equal(A.host.route(id).sessionId,sessionId);
    assert.equal(B.host.route(id),undefined);
    await B.remote.agent.notify(a.session.cancel,{sessionId});
    await assert.rejects(submit(B,'continue','conflict',{continueOperationId:id}));
    assert.equal(second.invocations.length,1);
    // B can mutate another turn while A owns the first Operation.
    await submit(B,'independent','independent',{newOperation:true});
    hold=false;resume.resolve();assert.equal((await running).stopReason,'end_turn');
    const merged=await read();
    assert.ok(merged.requests.find(req=>req.requestId==='active').responseEventId);
    assert.ok(merged.requests.find(req=>req.requestId==='independent').responseEventId);
    assert.equal(A.host.route(id),undefined);
    await submit(B,'continue','after',{continueOperationId:id});
    assert.equal(second.invocations.length,3);
    // A real non-contention storage error must not be reported as a busy owner.
    await rm(lockPath,{force:true});await mkdir(lockPath);
    await assert.rejects(select(A,'low'),error=>error.data?.code==='STORE_UNAVAILABLE'&&!/busy/.test(error.message));
    await rm(lockPath,{recursive:true,force:true});await select(A,'low');
    assert.equal((await read()).userSettings.reasoningEffort,'low');
    // Membership save failure after actual acceptance can be recovered by
    // another live connection without erasing concurrently saved records.
    failMembership=2;
    assert.equal((await submit(A,'recover','recover',{newOperation:true})).stopReason,'end_turn');
    assert.equal(failMembership,0);
    assert.equal((await read()).requests.find(req=>req.requestId==='recover').operationId,undefined);
    blockedCwd=join(cwd,'recovery');await mkdir(blockedCwd);
    const recovery=B.remote.agent.request(a.session.load,{sessionId,cwd:blockedCwd,mcpServers:[]});recovery.catch(()=>{});
    await loadEntered.promise;
    // While B computes its recovery from an earlier journal, A commits a
    // different pending request, membership and response boundary.
    await submit(A,'concurrent with load','during-load',{newOperation:true});
    const latest=await read();
    loadResume.resolve();await recovery;blockedCwd=undefined;
    const recovered=await read();
    assert.ok(recovered.requests.find(req=>req.requestId==='recover').operationId);
    assert.deepEqual(recovered.requests.find(req=>req.requestId==='during-load'),latest.requests.find(req=>req.requestId==='during-load'));
    assert.equal(recovered.requests.length,8); // includes the refused continuation's durable pending identity
    const expected=latest.requests.find(req=>req.requestId==='during-load').operationId;
    await A.close();
    await load(B);
    await submit(B,'default after recovered older membership','default');
    assert.equal(second.invocations.at(-1).operationId,expected);
    await submit(B,'after disconnect','last',{newOperation:true});
    assert.equal((await read()).requests.length,10);
  }finally{
    release.resolve();resume.resolve();loadResume.resolve();external?.close();
    fs.promises.rename=rename;syncBuiltinESMExports();
    await Promise.allSettled([A.close(),B.close()]);await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([aStore.close(),bStore.close()]);
  }
}));


test('C30-R4 T06-T07 skill discovery failure and disconnect after new response leave valid journal',{timeout:10000},()=>withOwnedRun('C30R4-skill-disconnect',async cwd=>{
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory);await store.open();
  const fixture=setup({store,idPrefix:'skills-'});
  const started=Promise.withResolvers(),unblock=Promise.withResolvers(),completed=Promise.withResolvers();
  let calls=0;
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  const toClient=new TransformStream(),toAgent=new TransformStream(),messages=[];
  const host=serveAcp({...fixture.api,configurationRef:'test-config',settings,async skills(){
    if(++calls===1)throw Error('fixture discovery failure');
    started.resolve();await unblock.promise;completed.resolve();
    return {commands:[{name:'fixture',description:'Fixture'}]};
  }},directory,ndJsonStream(toClient.writable,toAgent.readable));
  const remote=client().onNotification(c.session.update,({params})=>messages.push(params)).connect(ndJsonStream(toAgent.writable,toClient.readable));
  try{
    await initialize(remote.agent);
    const first=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    assert.equal((await prompt(remote.agent,first.sessionId,'ordinary prompt')).stopReason,'end_turn');
    const second=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    await started.promise;
    const journal=join(directory,'sessions-v2',second.sessionId,'journal.json'),before=await readFile(journal);
    remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();
    unblock.resolve();await completed.promise;await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(await readFile(journal),before);
    assert.ok(!messages.some(message=>message.update.sessionUpdate==='available_commands_update'));
  }finally{unblock.resolve();remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();await fixture.api.close();await store.close();}
}));


// Real scoped Store and pinned SDK, with controlled membership fault after
// acceptance (not a failed pending request).
for(const fault of ['busy-cancel','before-result','after-result','twice-result','before-peer'])test('C30-R5 T01-T06 foreground survives membership failure: '+fault,{timeout:15000},()=>withOwnedRun('C30R5-foreground',async cwd=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {DatabaseSync}=await import('node:sqlite');
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup,final}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory),peerStore=createOperationStateStore(directory);
  await Promise.all([store.open(),peerStore.open()]);
  const entered=Promise.withResolvers(),attempted=Promise.withResolvers(),release=Promise.withResolvers(),warning=Promise.withResolvers(),boundaryWarning=Promise.withResolvers(),emitProgress=Promise.withResolvers(),progressSeen=Promise.withResolvers();
  let journal,lock,failures=fault==='twice-result'?2:1,armed=false,afterRename=false,signal;
  const first=setup({store,idPrefix:'r5-owner-',invocationTimeoutMs:null,async respond(inv,_count,_observe,activity){
    signal=inv.signal;entered.resolve(inv.operationId);await emitProgress.promise;
    activity?.({kind:'reasoning',nativeKind:'agent_thought_chunk',payload:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'After membership failure'}}});
    await release.promise;return final(inv);
  }});
  const peer=setup({store:peerStore,idPrefix:'r5-peer-'});
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  const connect=async(fixture,owned,isOwner=false)=>{
    const out=new TransformStream(),input=new TransformStream(),messages=[];
    const api={...fixture.api,ownsOperation:owned.ownsOperation,configurationRef:'test-config',settings};
    if(isOwner)api.submit=(request,accepted,namespace)=>fixture.api.submit(request,id=>{
      accepted?.(id);armed=true;
      if(fault==='busy-cancel'){lock=new DatabaseSync(join(directory,'sessions-v2',sessionId,'.writer.sqlite'),{timeout:0});lock.exec('BEGIN IMMEDIATE');}
    },namespace);
    const host=serveAcp(api,directory,ndJsonStream(out.writable,input.readable));
    const remote=client().onNotification(c.session.update,({params})=>{
      messages.push(params);
      if(params.update.content?.text?.includes('Session membership')&&params.update.content.text.includes('not confirmed'))warning.resolve(params);
      if(params.update.content?.text?.includes('Historical response boundary'))boundaryWarning.resolve(params);
      if(params.update.content?.text==='After membership failure')progressSeen.resolve(params);
    }).connect(ndJsonStream(input.writable,out.readable));
    await initialize(remote.agent);
    return {host,remote,messages,async close(){remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();}};
  };
  let sessionId;
  const A=await connect(first,store,true),B=await connect(peer,peerStore);
  const rename=fs.promises.rename,open=fs.promises.open,exec=DatabaseSync.prototype.exec;
  let running;
  try{
    ({sessionId}=await A.remote.agent.request(a.session.new,{cwd,mcpServers:[]}));
    journal=join(directory,'sessions-v2',sessionId,'journal.json');
    await B.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    DatabaseSync.prototype.exec=function(...args){
      try{return exec.apply(this,args);}catch(error){
        if(armed&&fault==='busy-cancel'&&typeof error.errcode==='number'&&[5,6].includes(error.errcode&255))attempted.resolve();
        throw error;
      }
    };
    fs.promises.rename=async(from,to)=>{
      if(to===journal&&armed&&failures&&fault!=='busy-cancel'){
        if(fault==='after-result'){await rename(from,to);afterRename=true;return;}
        failures--;attempted.resolve();throw Object.assign(Error('before membership rename'),{code:'EIO'});
      }
      return rename(from,to);
    };
    fs.promises.open=async(path,...args)=>{
      if(afterRename&&path===join(directory,'sessions-v2',sessionId)&&args[0]==='r'){
        afterRename=false;failures--;attempted.resolve();throw Object.assign(Error('unconfirmed membership sync'),{code:'EIO'});
      }
      return open(path,...args);
    };syncBuiltinESMExports();
    const meta={roleOrchestrator:{requestId:'hold'}};
    running=prompt(A.remote.agent,sessionId,'hold',meta);running.catch(()=>{});
    const id=await entered.promise;
    await attempted.promise;
    // The injected storage failure, not a sleep, identifies the boundary.
    // A bounded absence observation allows the reviewed baseline to actually
    // reach cancellation/completion even though it never sends a warning.
    const observed=await Promise.race([warning.promise.then(()=> 'warning'),running.then(()=> 'completed',()=> 'rejected'),delay(750).then(()=> 'no warning')]);
    assert.equal(signal.aborted,false);
    assert.equal(A.host.route(id).sessionId,sessionId);
    assert.equal(B.host.route(id),undefined);
    assert.equal(first.invocations.length,1);
    lock?.close();lock=undefined;
    // The peer loaded before acceptance. Its ordinary prompt must see the
    // relevant accepted initial turn even if membership is still missing.
    if(fault==='before-peer'){
      await assert.rejects(prompt(B.remote.agent,sessionId,'ordinary peer continuation'),/active/);
      assert.equal(peer.invocations.length,0);
    }
    emitProgress.resolve();
    await progressSeen.promise;
    // Independent work is unaffected by the failed association.
    const other=await B.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    assert.equal((await prompt(B.remote.agent,other.sessionId,'independent')).stopReason,'end_turn');
    if(fault==='busy-cancel'){
      await A.remote.agent.notify(a.session.cancel,{sessionId});
      assert.equal((await running).stopReason,'cancelled');
      assert.equal(signal.aborted,true);
      assert.equal((await store.load(id)).status,'cancelled');
    }else{
      release.resolve();
      assert.equal((await running).stopReason,'end_turn');
      assert.ok(A.messages.some(message=>message.update.content?.text==='Direct answer'));
    }
    assert.equal(observed,'warning','membership failure must be reported before the held provider is released');
    const saved=JSON.parse(await readFile(journal,'utf8'));
    if(fault==='twice-result'){
      assert.equal(saved.requests[0].operationId,undefined);
      await boundaryWarning.promise;
      assert.ok(A.messages.some(message=>message.update.content?.text?.includes('Historical response boundary')));
      await A.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    }else{
      assert.equal(saved.requests[0].operationId,id);assert.ok(saved.requests[0].responseEventId);
    }
    assert.equal((await prompt(A.remote.agent,sessionId,'hold',meta)).stopReason,fault==='busy-cancel'?'cancelled':'end_turn');
    assert.equal(first.invocations.length,1);
  }finally{
    lock?.close();emitProgress.resolve();release.resolve();DatabaseSync.prototype.exec=exec;fs.promises.rename=rename;fs.promises.open=open;syncBuiltinESMExports();
    await Promise.allSettled([first.api.close(),peer.api.close()]);
    await Promise.allSettled([running,A.close(),B.close()]);await Promise.all([store.close(),peerStore.close()]);
  }
}));

test('C30-R5 T10-T24 default target uses accepted initial turn order, not membership publication order',{timeout:15000},()=>withOwnedRun('C30R5-target',async cwd=>{
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup,final}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory);await store.open();
  const fixture=setup({store,idPrefix:'r5-target-',maxInvocations:12,async respond(inv,count){
    return count===2?final(inv,{finalAssessment:undefined,clarification:{question:'B question'}}):final(inv);
  }});
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  const out=new TransformStream(),input=new TransformStream(),messages=[];
  const host=serveAcp({...fixture.api,configurationRef:'test-config',settings},directory,ndJsonStream(out.writable,input.readable));
  const remote=client().onNotification(c.session.update,({params})=>messages.push(params)).connect(ndJsonStream(input.writable,out.readable));
  try{
    await initialize(remote.agent);
    const {sessionId}=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    const journal=join(directory,'sessions-v2',sessionId,'journal.json');
    const read=async()=>JSON.parse(await readFile(journal,'utf8'));
    const load=()=>remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const submit=(text,id,extra={})=>prompt(remote.agent,sessionId,text,{roleOrchestrator:{requestId:id,...extra}});
    await submit('A','A',{newOperation:true});
    await submit('B','B',{newOperation:true});
    const original=await read(),[one,two]=original.operations;
    const q=(await store.load(two)).waiting.questionId;
    // Exact state after A accepted before B, but A membership was not
    // published. Recovery must not choose A instead of waiting B.
    const delayed=structuredClone(original);
    delayed.operations=[two];delete delayed.requests[0].operationId;delete delayed.requests[0].responseEventId;
    await writeFile(journal,JSON.stringify(delayed));
    await load();await load();
    await submit('B answer','answer');
    assert.equal(fixture.invocations.at(-1).operationId,two);
    assert.equal((await read()).requests.at(-1).questionId,q);
    // The latest initial now lacks membership; no load is needed to choose
    // its exact existing Operation, even when another connection is stale.
    const absent=await read();
    // Use a third initial without any continuation referencing it.
    await submit('C','C',{newOperation:true});
    const third=await read(),three=third.requests.at(-1).operationId;
    third.operations=third.operations.filter(id=>id!==three);
    delete third.requests.at(-1).operationId;delete third.requests.at(-1).responseEventId;
    // A genuinely unaccepted later initial record must not become a target.
    third.requests.push({requestId:'unaccepted',fingerprint:'fixture',targetOperationId:null,questionId:null});
    await writeFile(journal,JSON.stringify(third));
    await submit('C continuation','C-follow');
    assert.equal(fixture.invocations.at(-1).operationId,three);
    assert.equal((await read()).requests.at(-1).targetOperationId,three);
    await submit('explicit A','explicit',{continueOperationId:one});
    assert.equal(fixture.invocations.at(-1).operationId,one);
    await submit('default still C','default');
    assert.equal(fixture.invocations.at(-1).operationId,three);
    assert.equal(absent.requests.length,3);
  }finally{
    remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();await fixture.api.close();await store.close();
  }
}));

test('C30-R5 T25-T32 full skills advertisement is independent of journal contention and old flag',{timeout:10000},()=>withOwnedRun('C30R5-skills',async cwd=>{
  const {DatabaseSync}=await import('node:sqlite');
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),store=createOperationStateStore(directory);await store.open();
  const fixture=setup({store,idPrefix:'r5-skills-'});
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  let commands=[{name:'fixture',description:'Fixture'}],lock,journal;
  const discovered=Promise.withResolvers(),release=Promise.withResolvers();
  let first=true;
  const connect=async()=>{
    const out=new TransformStream(),input=new TransformStream(),updates=[];
    let next=Promise.withResolvers();
    const host=serveAcp({...fixture.api,configurationRef:'test-config',settings,async skills(){
      if(first){first=false;discovered.resolve();await release.promise;}
      return {commands};
    }},directory,ndJsonStream(out.writable,input.readable));
    const remote=client().onNotification(c.session.update,({params})=>{
      if(params.update.sessionUpdate==='available_commands_update'){updates.push(params);next.resolve(params);}
    }).connect(ndJsonStream(input.writable,out.readable));
    await initialize(remote.agent);
    return {host,remote,updates,next(){next=Promise.withResolvers();return next.promise;},async close(){remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();}};
  };
  const A=await connect(),B=await connect();
  try{
    const advertised=A.next();
    const {sessionId}=await A.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    await discovered.promise;
    journal=join(directory,'sessions-v2',sessionId,'journal.json');
    const initial=await readFile(journal);
    lock=new DatabaseSync(join(directory,'sessions-v2',sessionId,'.writer.sqlite'),{timeout:0});lock.exec('BEGIN IMMEDIATE');
    release.resolve();
    assert.equal((await advertised).update.availableCommands[0].name,'fixture');
    const peerAdvertised=B.next();
    await B.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.equal((await peerAdvertised).update.availableCommands[0].name,'fixture');
    commands=[];
    const clear=A.next();
    await A.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    // A successful load must publish even an empty list. Use a further
    // response as a bounded failure witness rather than a hanging test.
    const result=await Promise.race([clear.then(x=>x.update.availableCommands),new Promise(resolve=>setTimeout(()=>resolve('missing clearing notification'),250))]);
    assert.deepEqual(result,[]);
    const peerClear=B.next();
    await B.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.deepEqual((await peerClear).update.availableCommands,[]);
    assert.deepEqual(await readFile(journal),initial);
    lock.close();lock=undefined;
    const historical=JSON.parse(initial);historical.skillsAdvertised=true;
    await writeFile(journal,JSON.stringify(historical));
    const old=A.next();
    await A.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.deepEqual((await old).update.availableCommands,[]);
    assert.deepEqual(JSON.parse(await readFile(journal,'utf8')),historical);
  }finally{lock?.close();release.resolve();await Promise.allSettled([A.close(),B.close()]);await fixture.api.close();await store.close();}
}));


test('C30-R5 T08 actual ACP EOF after failed membership reaches existing shutdown cancellation',{timeout:20000},()=>withOwnedRun('C30R5-disconnect',async cwd=>{
  const config=await fixture(cwd);
  // Fault injection in the real subprocess, only at membership publication
  // after acceptance. No production fault flag or new subprocess framework.
  const preloader=join(cwd,'r5-membership-fault.mjs');
  await writeFile(preloader,`import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
const rename=fs.promises.rename;
let failed=false;
fs.promises.rename=async(from,to)=>{
  if(!failed&&typeof to==='string'&&to.includes('/sessions-v2/')&&to.endsWith('/journal.json')){
    const next=JSON.parse(await fs.promises.readFile(from,'utf8'));
    if(next.requests.some(req=>req.requestId==='disconnect'&&req.operationId)){
      failed=true;throw Object.assign(Error('fixture membership failure'),{code:'EIO'});
    }
  }
  return rename(from,to);
};
syncBuiltinESMExports();`);
  const {pathToFileURL}=await import('node:url');
  const env={...process.env,NODE_OPTIONS:[process.env.NODE_OPTIONS??'','--import='+pathToFileURL(preloader).href].filter(Boolean).join(' ')};
  const link=launch(cwd,config,undefined,[],env),directory=join(cwd,'state');
  let closed=false;
  try{
    await initialize(link.agent);
    const {sessionId}=await link.agent.request(a.session.new,{cwd,mcpServers:[]});
    const running=prompt(link.agent,sessionId,'hold unknown effect',{roleOrchestrator:{requestId:'disconnect'}});
    running.catch(()=>{});
    await link.progress;
    // The provider stays active until cancellation. Observe the actual
    // membership warning, rather than racing an arbitrary delay with I/O.
    for(let i=0;i<500&&!link.messages.some(m=>m.update.content?.text?.includes('Session membership not confirmed'));i++)await delay(10);
    assert.ok(link.messages.some(m=>m.update.content?.text?.includes('Session membership not confirmed')));
    const journal=JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
    assert.equal(journal.requests[0].operationId,undefined);
    const names=await snapshotFiles(directory);assert.equal(names.length,1);
    const file=join(directory,names[0]),before=JSON.parse(await readFile(file,'utf8'));
    assert.equal(before.status,'active');
    assert.ok(before.attempts.some(item=>item.status==='dispatched'));
    // EOF must initiate the original runtime shutdown even after a failed
    // membership write. The test deadline is a
    // failure witness, not a production cancellation timer.
    await Promise.race([link.close(),delay(7000).then(()=>{throw Error('ACP EOF blocked shutdown');})]);
    closed=true;
    const saved=JSON.parse(await readFile(file,'utf8'));
    assert.equal(saved.status,'cancelled');
    assert.equal(saved.cancellation,'shutdown');
    assert.ok(saved.attempts.some(item=>item.outcome?.effect==='unknown'));
    const recovered=JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
    assert.equal(recovered.requests[0].operationId,saved.operationId);
    assert.equal(recovered.requests[0].responseEventId,saved.events.find(e=>e.kind==='operation.cancelled').eventId);
    const peer=createOperationStateStore(directory);await peer.open();
    try{await peer.assertOperationIdle(saved.operationId);}finally{await peer.close();}
  }finally{
    if(!closed&&link.child.exitCode===null&&link.child.signalCode===null){const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;}
  }
}));

test('C30-R5 T07/T11 raced redelivery has no foreground authority; default follows accepted durable initial turn order',{timeout:15000},()=>withOwnedRun('C30R5-raced',async cwd=>{
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup}=await import('../fixtures/application.js');
  const directory=join(cwd,'state'),aStore=createOperationStateStore(directory),bStore=createOperationStateStore(directory);
  await Promise.all([aStore.open(),bStore.open()]);
  const first=setup({store:aStore,idPrefix:'r5-race-a-',maxInvocations:12});
  const second=setup({store:bStore,idPrefix:'r5-race-b-',maxInvocations:12});
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  let gate;
  const connect=async(fixture,owned,isFirst=false)=>{
    const out=new TransformStream(),input=new TransformStream(),messages=[];
    const api={...fixture.api,ownsOperation:owned.ownsOperation,configurationRef:'test-config',settings};
    if(isFirst)api.submit=async(request,accepted,namespace)=>{
      const held=gate;
      if(held){held.entered.resolve();await held.release.promise;}
      return fixture.api.submit(request,accepted,namespace);
    };
    const host=serveAcp(api,directory,ndJsonStream(out.writable,input.readable));
    const remote=client().onNotification(c.session.update,({params})=>messages.push(params)).connect(ndJsonStream(input.writable,out.readable));
    await initialize(remote.agent);
    return {host,remote,messages,async close(){remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();}};
  };
  const A=await connect(first,aStore,true),B=await connect(second,bStore);
  let pending;
  try{
    const {sessionId}=await A.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    await B.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const journal=join(directory,'sessions-v2',sessionId,'journal.json');
    const read=async()=>JSON.parse(await readFile(journal,'utf8'));
    const submit=(link,text,id,newOperation=true)=>prompt(link.remote.agent,sessionId,text,{roleOrchestrator:{requestId:id,...(newOperation&&{newOperation:true})}});
    gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
    pending=submit(A,'same','same');pending.catch(()=>{});
    // A has already published pending and checked that no Operation exists,
    // but has not called the Coordinator. B now accepts the same identity.
    await gate.entered.promise;
    assert.equal((await read()).requests[0].operationId,undefined);
    assert.equal((await submit(B,'same','same')).stopReason,'end_turn');
    const id=(await read()).requests[0].operationId,snapshot=await bStore.load(id);
    await A.remote.agent.notify(a.session.cancel,{sessionId});
    gate.release.resolve();assert.equal((await pending).stopReason,'end_turn');
    assert.equal(first.invocations.length,0);assert.equal(second.invocations.length,1);
    assert.deepEqual(await aStore.load(id),snapshot);
    assert.equal(A.host.route(id),undefined);
    assert.equal((await read()).requests.length,1);
    // Reverse actual acceptance order relative to durable initial turns:
    // A's first pending record is earlier, but B's later turn is accepted
    // first. The default is the later accepted *initial journal turn*,
    // not a claim about chronological Coordinator acceptance.
    gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
    pending=submit(A,'earlier durable turn','earlier');pending.catch(()=>{});
    await gate.entered.promise;
    await submit(B,'later durable turn','later');
    const later=(await read()).requests.find(req=>req.requestId==='later').operationId;
    gate.release.resolve();await pending;
    const saved=await read(),earlier=saved.requests.find(req=>req.requestId==='earlier').operationId;
    assert.deepEqual(saved.requests.map(req=>req.requestId),['same','earlier','later']);
    assert.equal(saved.operations.at(-1),earlier);
    assert.notEqual(earlier,later);
    await submit(B,'ordinary continuation','next',false);
    assert.equal(second.invocations.at(-1).operationId,later);
    assert.equal((await read()).requests.at(-1).targetOperationId,later);
    // A bound, missing latest snapshot cannot be mistaken for an
    // unaccepted pending turn. Explicit independent work stays available.
    await submit(B,'missing latest','missing');
    const damaged=await read(),missing=damaged.requests.at(-1).operationId;
    damaged.operations=damaged.operations.filter(op=>op!==missing);
    delete damaged.requests.at(-1).operationId;delete damaged.requests.at(-1).responseEventId;
    await writeFile(journal,JSON.stringify(damaged));
    await rm(operationDirectory(directory,missing),{recursive:true,force:true});
    const count=second.invocations.length;
    await assert.rejects(submit(B,'must not guess','refuse',false),error=>error.data?.code==='STORE_UNAVAILABLE');
    assert.equal(second.invocations.length,count);
    assert.equal((await submit(B,'explicit independent','independent')).stopReason,'end_turn');
    assert.equal(second.invocations.length,count+1);
  }finally{
    gate?.release.resolve();
    await Promise.allSettled([pending,A.close(),B.close()]);await Promise.all([first.api.close(),second.api.close()]);await Promise.all([aStore.close(),bStore.close()]);
  }
}));


test('C30-R7 T01 ordinary ACP EOF cancels admitted active work and preserves independent runtimes',{timeout:30000,skip:process.env.C10_SOCKET_UNAVAILABLE==='1'},()=>withOwnedRun('C30R7-eof',async cwd=>{
  const config=await fixture(cwd),directory=join(cwd,'state');
  const first=launch(cwd,config),peer=launch(cwd,config);
  const reader=createOperationStateStore(directory);
  let firstClosed=false,peerClosed=false,opened=false;
  const journal=async id=>JSON.parse(await readFile(join(directory,'sessions-v2',id,'journal.json'),'utf8'));
  async function admitted(link,id){
    for(let i=0;i<500;i++){
      const saved=await journal(id),operationId=saved.requests.at(-1)?.operationId;
      if(operationId&&link.messages.some(m=>m.sessionId===id&&m.update.sessionUpdate==='agent_thought_chunk')){
        const state=await reader.load(operationId);
        if(state?.status==='active'&&state.attempts.some(a=>a.status==='dispatched'))return state;
      }
      await delay(10);
    }
    assert.fail('No admitted, dispatched hold for '+id);
  }
  async function terminate(link){
    if(link.child.exitCode!==null||link.child.signalCode!==null)return;
    const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;
  }
  try{
    await Promise.all([initialize(first.agent),initialize(peer.agent)]);
    await reader.open();opened=true;
    const session=async link=>(await link.agent.request(a.session.new,{cwd,mcpServers:[]})).sessionId;
    const complete=await session(first),one=await session(first),two=await session(first),other=await session(peer);
    assert.equal((await prompt(first.agent,complete,'completed before EOF')).stopReason,'end_turn');
    const completed=await reader.load((await journal(complete)).operations[0]);
    const meta={roleOrchestrator:{requestId:'held'}};
    for(const [link,id] of [[first,one],[first,two],[peer,other]]){
      void prompt(link.agent,id,'hold unknown effect',meta).catch(()=>{});
    }
    const [a1,a2,b]=await Promise.all([admitted(first,one),admitted(first,two),admitted(peer,other)]);
    const beforeB=await journal(other);
    const descriptorB=await readDescriptor(operationDirectory(directory,b.operationId));
    assert.equal(descriptorB.pid,peer.child.pid);
    // Overlapping load alone must not cancel or take ownership.
    await peer.agent.request(a.session.load,{sessionId:one,cwd,mcpServers:[]});
    assert.equal((await reader.load(a1.operationId)).status,'active');
    await assert.rejects(prompt(peer.agent,one,'too early'),/Previous Operation is active/);
    // EOF only: no SIGTERM and no natural completion of the held providers.
    await Promise.race([first.close(),delay(7000,undefined,{ref:false}).then(()=>{throw Error('ordinary ACP EOF blocked shutdown');})]);
    firstClosed=true;
    for(const [id,before] of [[one,a1],[two,a2]]){
      const saved=await reader.load(before.operationId);
      assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'shutdown');
      assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
      assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
      assert.equal(saved.request.requestId,before.request.requestId);
      const accepted=(await journal(id)).requests.find(r=>r.requestId==='held');
      assert.equal(accepted.operationId,before.operationId);
      assert.equal(accepted.responseEventId,saved.events.find(e=>e.kind==='operation.cancelled').eventId);
      await reader.assertOperationIdle(before.operationId);
      assert.equal(await readDescriptor(operationDirectory(directory,before.operationId)),undefined);
    }
    assert.deepEqual(await reader.load(completed.operationId),completed);
    assert.deepEqual(await reader.load(b.operationId),b);
    assert.deepEqual(await journal(other),beforeB);
    assert.deepEqual(await readDescriptor(operationDirectory(directory,b.operationId)),descriptorB);
    // Same connection which loaded while the old owner was active can
    // submit after cancellation, without reload or takeover.
    assert.equal((await prompt(peer.agent,one,'hold unknown effect',meta)).stopReason,'cancelled');
    assert.equal((await prompt(peer.agent,one,'after disconnect')).stopReason,'end_turn');
    assert.equal((await journal(one)).operations.length,1);
    assert.equal((await reader.load(a1.operationId)).status,'finished');
    await peer.agent.notify(a.session.cancel,{sessionId:other});
    for(let i=0;i<500&&(await reader.load(b.operationId)).status!=='cancelled';i++)await delay(10);
    assert.equal((await reader.load(b.operationId)).status,'cancelled');
    await peer.close();peerClosed=true;
  }finally{
    if(!firstClosed)await terminate(first);
    if(!peerClosed)await terminate(peer);
    if(opened)await reader.close();
  }
}));


test('C30-R7 T06 background Worker after clarification is cancelled on actual EOF without losing completed knowledge',{timeout:20000},()=>withOwnedRun('C30R7-background',async cwd=>{
  const config=await fixture(cwd,{
    profiles:{primary:{provider:'test',model:'fixture'},relay:{provider:'nested',model:'fixture'}},
    providers:{test:{adapter:'host-fixture'},nested:{adapter:'acp',launch:{command:process.execPath,
      args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'host-relay']}}},
    resources:{invocationTimeoutMs:null},
  });
  const directory=join(cwd,'state'),link=launch(cwd,config,app=>app
    .onRequest(c.session.requestPermission,()=>{assert.fail('Permission must not be automatically issued');})
    .onRequest(c.fs.readTextFile,()=>{assert.fail('No automatic client read');}),['--relay-client-tools']);
  const reader=createOperationStateStore(directory);
  let closed=false,opened=false;
  try{
    await link.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:{fs:{readTextFile:true}}});
    const {sessionId}=await link.agent.request(a.session.new,{cwd,mcpServers:[]});
    assert.equal((await prompt(link.agent,sessionId,'relay-clarify')).stopReason,'end_turn');
    const journalPath=join(directory,'sessions-v2',sessionId,'journal.json');
    const journal=JSON.parse(await readFile(journalPath,'utf8'));
    const id=journal.operations[0];
    await reader.open();opened=true;
    const before=await reader.load(id);
    assert.equal(before.status,'waiting');
    assert.ok(before.attempts.some(a=>a.status==='dispatched'));
    assert.ok(before.events.some(e=>(e.observations??[]).some(o=>o.value==='Worker completed')));
    // No active foreground prompt now. The nested worker remains held
    // until cancellation; do not create its relay-go marker.
    await Promise.race([link.close(),delay(8000,undefined,{ref:false}).then(()=>{throw Error('background EOF blocked shutdown');})]);
    closed=true;
    const saved=await reader.load(id);
    assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'shutdown');
    assert.deepEqual(saved.events.slice(0,before.events.length),before.events);
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.deepEqual(JSON.parse(await readFile(journalPath,'utf8')),journal);
    await reader.assertOperationIdle(id);
  }finally{
    if(!closed&&link.child.exitCode===null&&link.child.signalCode===null){const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;}
    if(opened)await reader.close();
  }
}));

test('C30-R7 T04 concurrent EOF and SIGTERM use one shutdown',{timeout:15000},()=>withOwnedRun('C30R7-signal',async cwd=>{
  const config=await fixture(cwd),directory=join(cwd,'state'),link=launch(cwd,config);
  let closed=false;
  try{
    await initialize(link.agent);
    const {sessionId}=await link.agent.request(a.session.new,{cwd,mcpServers:[]});
    void prompt(link.agent,sessionId,'hold unknown effect').catch(()=>{});
    await link.progress;
    const closing=link.close();link.child.kill('SIGTERM');
    await Promise.race([closing,delay(8000,undefined,{ref:false}).then(()=>{throw Error('EOF plus signal blocked shutdown');})]);
    closed=true;
    const names=await snapshotFiles(directory);assert.equal(names.length,1);
    const saved=JSON.parse(await readFile(join(directory,names[0]),'utf8'));
    assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'shutdown');
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
  }finally{
    if(!closed&&link.child.exitCode===null&&link.child.signalCode===null){const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;}
  }
}));


test('C30-R8 T01 actual crashed ACP owner no longer blocks ordinary prompt after reload',{timeout:30000},()=>withOwnedRun('C30R8-crash',async cwd=>{
  const config=await fixture(cwd),directory=join(cwd,'state');
  const reader=createOperationStateStore(directory);
  const links=[];
  const launchLink=()=>{const link=launch(cwd,config);links.push(link);return link;};
  let opened=false;
  async function terminate(link){
    if(link.child.exitCode!==null||link.child.signalCode!==null)return;
    const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;
  }
  const journal=async id=>JSON.parse(await readFile(join(directory,'sessions-v2',id,'journal.json'),'utf8'));
  async function held(link,id,requestId,explicit=true){
    void prompt(link.agent,id,'hold unknown effect',{roleOrchestrator:{requestId,...(explicit&&{newOperation:true})}}).catch(()=>{});
    for(let i=0;i<500;i++){
      const saved=await journal(id),record=saved.requests.find(r=>r.requestId===requestId);
      if(record?.operationId){
        const state=await reader.load(record.operationId);
        if(state?.status==='active'&&state.attempts.some(a=>a.status==='dispatched')&&
          link.messages.some(m=>m.sessionId===id&&m.update.sessionUpdate==='agent_thought_chunk'))return state;
      }
      await delay(10);
    }
    assert.fail('No admitted provider dispatch for '+requestId);
  }
  try{
    let first=launchLink();
    const peer=launchLink();
    await Promise.all([initialize(first.agent),initialize(peer.agent)]);
    await reader.open();opened=true;
    const {sessionId}=await first.agent.request(a.session.new,{cwd,mcpServers:[]});
    const {sessionId:other}=await peer.agent.request(a.session.new,{cwd,mcpServers:[]});
    const unrelated=await held(peer,other,'peer');
    for(let round=0;round<2;round++){
      const requestId='crash-'+round;
      const explicit=round!==0;
      const before=await held(first,sessionId,requestId,explicit);
      const oldJournal=await journal(sessionId);
      const exited=once(first.child,'close');first.child.kill('SIGKILL');
      assert.deepEqual(await exited,[null,'SIGKILL']);
      assert.deepEqual(await reader.load(before.operationId),before);
      await reader.assertOperationIdle(before.operationId);
      first=launchLink();await initialize(first.agent);
      await first.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      assert.deepEqual(await reader.load(before.operationId),before,'load is not recovery');
      assert.deepEqual(await journal(sessionId),oldJournal);
      const duplicate={roleOrchestrator:{requestId,...(explicit&&{newOperation:true})}};
      await assert.rejects(prompt(first.agent,sessionId,'different',duplicate),/Request id reused/);
      await prompt(first.agent,sessionId,'hold unknown effect',duplicate).catch(()=>{});
      assert.deepEqual(await reader.load(before.operationId),before,'redelivery is not recovery');
      assert.deepEqual(await journal(sessionId),oldJournal,'redelivery does not rewrite journal');
      assert.equal((await prompt(first.agent,sessionId,'after crash '+round)).stopReason,'end_turn');
      const saved=await reader.load(before.operationId);
      assert.equal(saved.status,'finished');assert.equal(saved.cancellation,undefined);
      assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled'&&e.source==='orphaned').length,1);
      assert.equal(saved.attempts.length,before.attempts.length+1);
      assert.ok(saved.attempts.every(a=>a.status==='terminal'));
      assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
      assert.deepEqual(saved.events.slice(0,before.events.length),before.events);
      assert.equal((await journal(sessionId)).operations.length,oldJournal.operations.length);
      await reader.assertOperationIdle(before.operationId);
      assert.deepEqual(await reader.load(unrelated.operationId),unrelated);
    }
    await first.close();
    await peer.agent.notify(a.session.cancel,{sessionId:other});
    await peer.close();
  }finally{
    await Promise.allSettled(links.map(terminate));
    if(opened)await reader.close();
  }
}));


for(const signal of ['SIGINT','SIGTERM'])test('C30-R8 graceful '+signal+' persists cancellation and lifecycle diagnostics',{timeout:15000},()=>withOwnedRun('C30R8-signal',async cwd=>{
  const config=await fixture(cwd),directory=join(cwd,'state'),link=launch(cwd,config);
  let closed=false;
  try{
    await initialize(link.agent);
    const {sessionId}=await link.agent.request(a.session.new,{cwd,mcpServers:[]});
    void prompt(link.agent,sessionId,'hold unknown effect').catch(()=>{});
    await link.progress;
    // Do not close stdin: test the existing signal handler independently.
    const exited=once(link.child,'close');
    link.child.kill(signal);
    assert.deepEqual(await Promise.race([exited,delay(8000,undefined,{ref:false}).then(()=>{throw Error('Signal shutdown blocked');})]),[0,null]);
    closed=true;
    const names=await snapshotFiles(directory);assert.equal(names.length,1);
    const saved=JSON.parse(await readFile(join(directory,names[0]),'utf8'));
    assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'shutdown');
    assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
    const logDir=join(directory,'diagnostics');
    const logs=(await Promise.all((await readdir(logDir)).filter(name=>name.endsWith('.ndjson')).map(name=>readFile(join(logDir,name),'utf8'))))
      .flatMap(body=>body.trim().split('\n').filter(Boolean).map(JSON.parse));
    assert.ok(logs.some(e=>e.eventName==='acp.signal_received'&&e.reasonCode===signal));
    assert.ok(logs.some(e=>e.eventName==='acp.transport_closed'));
    assert.ok(logs.some(e=>e.eventName==='runtime.shutdown_requested'));
    assert.ok(logs.some(e=>e.eventName==='application.shutdown_started'));
    assert.ok(logs.some(e=>e.eventName==='runtime.cleanup_completed'));
    assert.equal(logs.filter(e=>e.eventName==='runtime.shutdown_requested').length,1);
  }finally{
    if(!closed&&link.child.exitCode===null&&link.child.signalCode===null){const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;}
  }
}));


// Exercise the real scoped Store, Coordinator and SDK session path. Only
// the provider and the addressed filesystem fault are test doubles.
for(const independent of [false,true])test('C30-R8.1 D02-D09 implicit admission requires actual directory-sync acknowledgement after orphan publication'+(independent?' (independent bypass)':''),{timeout:15000},()=>withOwnedRun('C30R81-durability',async cwd=>{
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup}=await import('../fixtures/application.js');
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const directory=join(cwd,'state'),links=[];
  const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
  async function connect(prefix,failReservation=false){
    const store=createOperationStateStore(directory);await store.open();
    const fx=setup({store:failReservation?{...store,async commit(id,revision,next,payloads){
      if(next.events.at(-1)?.kind==='attempt.reserved')return {kind:'unavailable'};
      return store.commit(id,revision,next,payloads);
    }}:store,idPrefix:prefix});
    const out=new TransformStream(),input=new TransformStream(),messages=[];
    const host=serveAcp({...fx.api,configurationRef:'test-config',settings},directory,ndJsonStream(out.writable,input.readable));
    const remote=client().onNotification(c.session.update,({params})=>messages.push(params)).connect(ndJsonStream(input.writable,out.readable));
    const link={store,fx,host,remote,messages,async close(){
      if(this.closed)return;this.closed=true;
      remote.close();host.connection.close();
      await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();
      await fx.api.close();await store.close();
    }};
    links.push(link);await initialize(remote.agent);return link;
  }
  const originalOpen=fs.promises.open,originalRename=fs.promises.rename;
  let target,fail=false,renamed=false,syncFailures=0,renames=0;
  try{
    const first=await connect('r81-old-',true);
    const {sessionId}=await first.remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    const send=(link,text,id,extra={})=>prompt(link.remote.agent,sessionId,text,{roleOrchestrator:{requestId:id,...extra}});
    const journal=async()=>JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
    await assert.rejects(send(first,'initial','old'),e=>e.data?.code==='STORE_UNAVAILABLE');
    const beforeJournal=await journal(),id=beforeJournal.requests[0].operationId;
    assert.ok(id);const before=await first.store.load(id);
    assert.equal(before.status,'active');
    await first.close();
    const second=await connect('r81-second-');
    await second.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    await send(second,'initial','old').catch(()=>{});
    assert.deepEqual(await second.store.load(id),before);
    assert.deepEqual(await journal(),beforeJournal);
    assert.equal(second.fx.invocations.length,0);
    target=operationDirectory(directory,id);
    fs.promises.open=async(path,...args)=>{
      const handle=await originalOpen(path,...args);
      if(String(path)===target&&typeof args[0]==='number'){
        const sync=handle.sync.bind(handle);
        handle.sync=async()=>{
          if(fail&&renamed){syncFailures++;throw Object.assign(Error('directory sync fault'),{code:'EIO'});}
          return sync();
        };
      }
      return handle;
    };
    fs.promises.rename=async(from,to)=>{
      await originalRename(from,to);
      if(String(to).startsWith(target+'/')&&String(to).endsWith('.json')){
        renames++;renamed=true;
      }
    };
    syncBuiltinESMExports();fail=true;
    await assert.rejects(send(second,'next','new'),e=>e.data?.code==='STORE_UNAVAILABLE');
    const visible=await second.store.load(id);
    assert.equal(visible.status,'cancelled');assert.equal(visible.cancellation,'orphaned');
    assert.equal(syncFailures,1);assert.equal(renames,1);
    assert.deepEqual(await journal(),beforeJournal);
    await second.close();
    const third=await connect('r81-third-');
    await third.remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    await assert.rejects(send(third,'next','new'),e=>e.data?.code==='STORE_UNAVAILABLE');
    assert.equal(syncFailures,2);assert.equal(renames,1);
    assert.equal(third.fx.invocations.length,0);
    assert.deepEqual(await journal(),beforeJournal);
    assert.deepEqual(await third.store.load(id),visible);
    // Keep the fault armed for explicit independent work; a new request
    // must not depend on durability of the previous orphan.
    if(independent){
      assert.equal((await send(third,'independent','independent',{newOperation:true})).stopReason,'end_turn');
      assert.equal(syncFailures,2);
    }else{
      fail=false;
      assert.equal((await send(third,'next','new')).stopReason,'end_turn');
    }
    if(independent){
      assert.equal(renames,1);
      assert.deepEqual(await third.store.load(id),visible);
    }else{
      const continued=await third.store.load(id);
      assert.equal(continued.status,'finished');
      assert.deepEqual(continued.events.slice(0,visible.events.length),visible.events);
      assert.equal((await journal()).requests.at(-1).targetOperationId,id);
    }
    assert.equal(third.fx.invocations.length,1);
    assert.equal((await journal()).requests.length,2);
  }finally{
    fs.promises.open=originalOpen;fs.promises.rename=originalRename;syncBuiltinESMExports();
    await Promise.allSettled(links.map(link=>link.close()));
  }
}));


// Real scoped stores and SDK connections, with test-side barriers only.
// The seed fails after initial admission, leaving an active ownerless target.
async function orphanAcpCase(name,run,{dispatched=false}={}){
  return withOwnedRun(name,async cwd=>{
    const {serveAcp}=await import('../../src/hosts/acp.js');
    const {setup,final}=await import('../fixtures/application.js');
    const directory=join(cwd,'state'),links=[],gates=[];
    const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
    const gate=()=>{const value={entered:Promise.withResolvers(),release:Promise.withResolvers()};gates.push(value);return value;};
    let sessionId;
    async function connect(prefix,options={}){
      const store=createOperationStateStore(directory);await store.open();
      const fx=setup({store:options.wrapStore?.(store)??store,idPrefix:prefix,respond:options.respond});
      const api={...fx.api,configurationRef:'test-config',settings,...options.wrapApi?.(fx.api)};
      const out=new TransformStream(),input=new TransformStream(),messages=[];
      const host=serveAcp(api,directory,ndJsonStream(out.writable,input.readable),'compact',options.notices?'notices':'inline');
      const remote=client().onNotification(c.session.update,({params})=>messages.push(params)).connect(ndJsonStream(input.writable,out.readable));
      let closing;
      const link={store,fx,api,host,remote,messages,close(){
        if(closing)return closing;
        remote.close();host.connection.close();
        closing=(async()=>{
          await Promise.all([fx.api.close(),host.drain()]);
          await Promise.allSettled([remote.closed,host.connection.closed]);
          await store.close();
        })();
        return closing;
      }};
      links.push(link);
      await remote.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:options.notices?{session:{notices:{}}}:{}});
      if(sessionId)await remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
      return link;
    }
    const send=(link,text,id,extra={})=>prompt(link.remote.agent,sessionId,text,{roleOrchestrator:{requestId:id,...extra}});
    const journal=async()=>JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
    try{
      const first=await connect('seed-',{wrapStore:store=>({...store,async commit(id,revision,next,payloads){
        if(!dispatched&&next.events.at(-1)?.kind==='attempt.reserved')return {kind:'unavailable'};
        const result=await store.commit(id,revision,next,payloads);
        if(dispatched&&next.events.at(-1)?.kind==='attempt.dispatched')return {kind:'unavailable'};
        return result;
      }})});
      ({sessionId}=await first.remote.agent.request(a.session.new,{cwd,mcpServers:[]}));
      await assert.rejects(send(first,'initial','old'),e=>e.data?.code==='STORE_UNAVAILABLE');
      const original=await journal(),id=original.requests[0].operationId;
      assert.ok(id);const before=await first.store.load(id);
      assert.equal(before.status,'active');
      assert.equal(first.fx.invocations.length,0);
      if(dispatched)assert.ok(before.attempts.some(a=>a.status==='dispatched'));
      await first.close();
      await run({connect,send,journal,gate,id,before,original,settings,final,sessionId,cwd,directory});
    }finally{
      for(const value of gates)value.release.resolve();
      await Promise.allSettled(links.map(link=>link.close()));
    }
  });
}

for(const scenario of ['canonical-before','conflict-after','contenders','default-changed'])test('C30-R8.1 C01-C04/C07 ACP orphan identity race: '+scenario,{timeout:15000},()=>orphanAcpCase('C30R81-race',async({connect,send,journal,gate,id,before,settings})=>{
  const barrier=gate(),competing=gate();let armed=false,settlements=0;
  const A=await connect('race-a-',{wrapApi:api=>({
    async settings(...args){
      if(armed&&(scenario==='canonical-before'||scenario==='default-changed')){
        barrier.entered.resolve();await barrier.release.promise;
      }
      return settings(...args);
    },
    async settleOrphan(...args){
      settlements++;
      if(scenario==='conflict-after'||scenario==='contenders'){
        barrier.entered.resolve();await barrier.release.promise;
      }
      return api.settleOrphan(...args);
    },
  })});
  const B=await connect('race-b-',scenario==='contenders'?{wrapApi:api=>({async settleOrphan(...args){
    competing.entered.resolve();await competing.release.promise;return api.settleOrphan(...args);
  }})}:{});
  armed=true;
  const pending=send(A,'ordinary','next');pending.catch(()=>{});
  await barrier.entered.promise;
  if(scenario==='canonical-before'){
    assert.equal((await send(B,'ordinary','next')).stopReason,'end_turn');
    const confirmed=await journal();
    barrier.release.resolve();
    assert.equal((await pending).stopReason,'end_turn');
    assert.equal(settlements,0);assert.equal(A.fx.invocations.length,0);assert.equal(B.fx.invocations.length,1);
    assert.deepEqual(await journal(),confirmed);
  }else if(scenario==='conflict-after'){
    assert.equal((await send(B,'different','next',{newOperation:true})).stopReason,'end_turn');
    const confirmed=await journal();
    barrier.release.resolve();
    await assert.rejects(pending,e=>e.code===-32602&&e.message==='Request id reused');
    assert.equal(settlements,1);assert.equal(A.fx.invocations.length,0);assert.equal(B.fx.invocations.length,1);
    assert.deepEqual(await journal(),confirmed);
  }else if(scenario==='default-changed'){
    assert.equal((await send(B,'other default','other',{newOperation:true})).stopReason,'end_turn');
    barrier.release.resolve();
    await assert.rejects(pending,e=>e.data?.code==='STORE_CONFLICT');
    assert.equal(settlements,0);assert.equal(A.fx.invocations.length,0);assert.deepEqual(await A.store.load(id),before);
    return;
  }else{
    // B competes while A has reached the last advisory read. Let both
    // proceed and accept a busy refusal as long as identity remains unique.
    const other=send(B,'ordinary','next');other.catch(()=>{});
    await competing.entered.promise;
    barrier.release.resolve();competing.release.resolve();
    const results=await Promise.allSettled([pending,other]);
    assert.ok(results.some(r=>r.status==='fulfilled'&&r.value.stopReason==='end_turn'));
    assert.equal(A.fx.invocations.length+B.fx.invocations.length,1);
    assert.equal((await journal()).requests.filter(r=>r.requestId==='next').length,1);
    const count=A.fx.invocations.length+B.fx.invocations.length;
    assert.equal((await send(B,'ordinary','next')).stopReason,'end_turn');
    assert.equal(A.fx.invocations.length+B.fx.invocations.length,count);
  }
  const saved=await A.store.load(id);
  assert.equal(saved.status,scenario==='conflict-after'?'cancelled':'finished');
  assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled'&&e.source==='orphaned').length,1);
  await B.store.assertOperationIdle(id);
}));

for(const mode of ['finished','waiting'])test('C30-R8.1 C08-C09 authoritative '+mode+' transition retains continuation correlation',{timeout:15000},()=>orphanAcpCase('C30R81-transition',async({connect,send,journal,gate,id,final})=>{
  const barrier=gate();
  const A=await connect('transition-a-',{wrapApi:api=>({async settleOrphan(...args){
    barrier.entered.resolve();await barrier.release.promise;return api.settleOrphan(...args);
  }})});
  const B=await connect('transition-b-',{respond:inv=>final(inv,mode==='waiting'?{finalAssessment:undefined,clarification:{question:'Scope?'}}:{})});
  const pending=send(A,'continue','next');pending.catch(()=>{});
  await barrier.entered.promise;
  const resolved=await(await B.fx.api.resume(id)).completion;
  assert.equal(resolved.status,mode);
  barrier.release.resolve();
  assert.equal((await pending).stopReason,'end_turn');
  const current=await A.store.load(id),record=(await journal()).requests.at(-1);
  assert.equal(current.status,'finished');
  assert.equal(record.targetOperationId,id);
  assert.equal(record.questionId,resolved.waiting?.questionId??null);
  assert.equal(current.events.filter(e=>e.kind==='operation.cancelled').length,0);
  assert.equal(A.fx.invocations.length,1);
}));

for(const boundary of ['outcome','settled','pending'])test('C30-R8.1 C05-C06/T36 disconnect at '+boundary+' boundary',{timeout:15000},()=>orphanAcpCase('C30R81-disconnect',async({connect,send,journal,gate,id,before,original})=>{
  const barrier=gate();let armed=true;
  const A=await connect('disconnect-a-',{
    wrapStore:store=>({...store,async commit(op,revision,next,payloads){
      const result=await store.commit(op,revision,next,payloads);
      if(armed&&boundary==='outcome'&&op===id&&next.events.at(-1)?.kind==='attempt.outcome'){
        armed=false;barrier.entered.resolve();await barrier.release.promise;
      }
      return result;
    }}),
    wrapApi:api=>({
      async settleOrphan(...args){
        const result=await api.settleOrphan(...args);
        if(armed&&boundary==='settled'){armed=false;barrier.entered.resolve();await barrier.release.promise;}
        return result;
      },
      async resume(...args){
        if(armed&&boundary==='pending'){armed=false;barrier.entered.resolve();await barrier.release.promise;}
        return api.resume(...args);
      },
    }),
  });
  const pending=send(A,'next','next');pending.catch(()=>{});
  await barrier.entered.promise;
  const atBoundary=await A.store.load(id),journalAtBoundary=await journal();
  if(boundary==='outcome'){
    assert.equal(atBoundary.status,'active');
    assert.ok(atBoundary.attempts.every(a=>a.status==='terminal'));
  }else assert.equal(atBoundary.status,'cancelled');
  assert.equal(journalAtBoundary.requests.length,boundary==='pending'?2:1);
  const closed=A.close();
  barrier.release.resolve();
  await closed;await pending.catch(()=>{});
  assert.equal(A.fx.invocations.length,0);
  const B=await connect('disconnect-b-');
  const old=await B.store.load(id);
  assert.equal(old.status,'cancelled');
  assert.ok(old.attempts.some(a=>a.outcome?.effect==='unknown'));
  assert.deepEqual(old.events.slice(0,before.events.length),before.events);
  await B.store.assertOperationIdle(id);
  assert.equal((await send(B,'next','next')).stopReason,'end_turn');
  assert.equal(B.fx.invocations.length,1);
  const accepted=await journal();
  assert.equal(accepted.requests.length,2);
  assert.equal(accepted.requests[0].operationId,original.requests[0].operationId);
  if(boundary==='pending'){
    for(const key of ['fingerprint','targetOperationId','questionId','controllerProfile','userSettings'])
      assert.deepEqual(accepted.requests[1][key],journalAtBoundary.requests[1][key]);
  }
  const continued=await B.store.load(id);
  assert.equal(continued.status,'finished');
  assert.deepEqual(continued.events.slice(0,old.events.length),old.events);
  assert.equal(accepted.requests[1].targetOperationId,id);
},{dispatched:true}));

test('C30-R8.1 unavailable selected Controller is checked before orphan mutation; durable notice uses existing capability',{timeout:15000},()=>orphanAcpCase('C30R81-settings',async({connect,send,journal,id,before,original,settings})=>{
  let available=true,settlements=0;
  const A=await connect('settings-a-',{notices:true,wrapApi:api=>({
    settings:async()=>available?settings():{controllerProfile:{options:[],unavailable:'primary'},overrides:{}},
    async settleOrphan(...args){settlements++;return api.settleOrphan(...args);}
  })});
  available=false;
  await assert.rejects(send(A,'next','next'),/Selected Controller profile is unavailable/);
  assert.equal(settlements,0);
  assert.deepEqual(await A.store.load(id),before);
  assert.deepEqual(await journal(),original);
  assert.equal(A.fx.invocations.length,0);
  available=true;
  assert.equal((await send(A,'next','next')).stopReason,'end_turn');
  const notices=A.messages.map(m=>m.update).filter(u=>u.sessionUpdate==='notice'&&u.title==='Previous interrupted operation was settled');
  assert.equal(notices.length,1);
  assert.equal(notices[0].description,'Some external effects may remain unknown.');
  assert.equal(notices[0]._meta.roleOrchestratorSource.operationId,id);
  assert.ok((await A.store.load(id)).events.some(e=>e.kind==='operation.cancelled'&&e.source==='orphaned'));
  assert.equal((await A.store.load(id)).status,'finished');
  assert.equal(A.fx.invocations.length,1);
},{dispatched:true}));


test('C30-R8.1 A01-A03/A08 actual ACP restart after retiring previous Controller profile',{timeout:15000},()=>withOwnedRun('C30R81-retired-profile',async cwd=>{
  const config=await fixture(cwd),directory=join(cwd,'state'),reader=createOperationStateStore(directory),links=[];
  try{
    await reader.open();
    const first=launch(cwd,config);links.push(first);await initialize(first.agent);
    const {sessionId}=await first.agent.request(a.session.new,{cwd,mcpServers:[]});
    const meta={roleOrchestrator:{requestId:'old'}};
    void prompt(first.agent,sessionId,'hold unknown effect',meta).catch(()=>{});
    await first.progress;
    const journal=async()=>JSON.parse(await readFile(join(directory,'sessions-v2',sessionId,'journal.json'),'utf8'));
    let id;
    for(let i=0;i<500;i++){
      id=(await journal()).requests[0]?.operationId;
      if(id)break;
      await delay(10);
    }
    assert.ok(id);
    const before=await reader.load(id);
    assert.equal(before.status,'active');
    const exited=once(first.child,'close');first.child.kill('SIGKILL');assert.deepEqual(await exited,[null,'SIGKILL']);
    await fixture(cwd,{controllerProfile:'replacement',profiles:{replacement:{provider:'new-test',model:'new'}},providers:{'new-test':{adapter:'host-fixture'}}});
    const second=launch(cwd,config);links.push(second);await initialize(second.agent);
    await second.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.deepEqual(await reader.load(id),before);
    await assert.rejects(prompt(second.agent,sessionId,'hold unknown effect',meta),e=>e.data?.code==='PERMISSION_DENIED');
    assert.equal((await prompt(second.agent,sessionId,'settings')).stopReason,'end_turn');
    const saved=await reader.load(id),current=await reader.load((await journal()).requests.at(-1).operationId);
    assert.ok(saved.events.some(e=>e.kind==='operation.cancelled'&&e.source==='orphaned'));
    assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
    assert.equal(current.operationId,id);
    assert.equal(current.attempts.at(-1).route.profileId,'replacement');
    assert.equal(current.attempts.at(-1).route.providerId,'new-test');
    assert.equal(current.status,'finished');
    await second.close();
  }finally{
    await Promise.allSettled(links.map(async link=>{
      if(link.child.exitCode!==null||link.child.signalCode!==null)return;
      const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;
    }));
    await reader.close();
  }
}));


for(const boundary of ['settled','pending'])test('C30-R8.1 C05-C06 SIGKILL after '+boundary+' preserves next prompt admission',{timeout:15000},()=>orphanAcpCase('C30R81-crash-admission',async({connect,send,journal,id,original,sessionId,cwd,directory})=>{
  const child=fork(new URL('../fixtures/orphan-acp-crash.js',import.meta.url),[directory,boundary],{cwd,silent:true});
  const exit=once(child,'close');
  const remote=client().connect(ndJsonStream(Writable.toWeb(child.stdin),Readable.toWeb(child.stdout)));
  try{
    await initialize(remote.agent);
    await remote.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const held=once(child,'message');
    void prompt(remote.agent,sessionId,'next',{roleOrchestrator:{requestId:'next'}}).catch(()=>{});
    const [message]=await Promise.race([held,exit.then(()=>assert.fail('Child exited before crash boundary'))]);
    assert.deepEqual(message,{boundary});
    const published=await journal();
    assert.equal(published.requests.length,boundary==='pending'?2:1);
    child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
    const B=await connect('crash-admission-b-');
    const saved=await B.store.load(id);
    assert.equal(saved.cancellation,'orphaned');
    assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
    await B.store.assertOperationIdle(id);
    assert.equal((await send(B,'next','next')).stopReason,'end_turn');
    const accepted=await journal();
    assert.equal(accepted.requests.length,2);
    assert.equal(accepted.requests[0].operationId,original.requests[0].operationId);
    if(boundary==='pending'){
      for(const key of ['fingerprint','targetOperationId','questionId','controllerProfile','userSettings'])
        assert.deepEqual(accepted.requests[1][key],published.requests[1][key]);
    }
    assert.equal(B.fx.invocations.length,1);
    const continued=await B.store.load(id);
    assert.equal(continued.status,'finished');
    assert.deepEqual(continued.events.slice(0,saved.events.length),saved.events);
    assert.equal(accepted.requests[1].targetOperationId,id);
  }finally{
    remote.close();
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    await exit;
  }
},{dispatched:true}));

test('C30-R8.1 D08 ordinary user-cancelled target has no orphan acknowledgement probe',{timeout:10000},()=>orphanAcpCase('C30R81-ordinary-cancel',async({connect,send,id})=>{
  let probes=0;
  const A=await connect('ordinary-cancel-',{wrapApi:api=>({async settleOrphan(...args){probes++;return api.settleOrphan(...args);}})});
  const cancelled=await A.fx.api.cancel(id,'user');
  assert.equal(cancelled.cancellation,'user');
  assert.equal((await send(A,'next','next')).stopReason,'end_turn');
  assert.equal(probes,0);
  assert.equal(A.fx.invocations.length,1);
  assert.equal((await A.store.load(id)).status,'finished');
  assert.equal(A.fx.invocations[0].operationId,id);
}));

test('C35-R5.2 ACP wire Stop then ordinary prompt continues the same Operation',{timeout:15000},()=>orphanAcpCase('C35R5-acp-stop',async({connect,send,journal,final,sessionId})=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let turns=0;
  const A=await connect('stop-wire-',{respond:async invocation=>{
    if(++turns===1){entered.resolve(invocation.operationId);await release.promise;}
    return final(invocation);
  }});
  const running=send(A,'hold','first',{newOperation:true});running.catch(()=>{});
  const firstId=await entered.promise;
  assert.equal((await A.store.load(firstId)).status,'active');
  await A.remote.agent.notify(a.session.cancel,{sessionId});
  release.resolve();
  assert.equal((await running).stopReason,'cancelled');
  const stopped=await A.store.load(firstId);
  assert.equal(stopped.operationId,firstId);
  assert.equal(stopped.status,'cancelled');
  assert.equal(stopped.cancellation,'client');
  const firstRecord=(await journal()).requests.find(item=>item.requestId==='first');
  assert.equal(firstRecord.operationId,firstId);
  assert.equal((await send(A,'next','next')).stopReason,'end_turn');
  const continued=await A.store.load(firstId);
  assert.equal(continued.operationId,firstId);
  assert.equal(continued.generation,stopped.generation+1);
  const cancelledAt=continued.events.findIndex(event=>event.kind==='operation.cancelled');
  const continuedAt=continued.events.findIndex(event=>event.kind==='operation.continued');
  assert.ok(cancelledAt>=0&&continuedAt>cancelledAt,'continuation is durable after the Stop');
  const nextRecord=(await journal()).requests.find(item=>item.requestId==='next');
  assert.equal(nextRecord.targetOperationId,firstId);
  assert.equal(nextRecord.targetGeneration,stopped.generation);
  assert.ok(nextRecord.targetCancellationId);
  assert.equal(A.fx.invocations.length,2,'the Stop turn and its continuation only');
}));

test('C30-R8.1 confirmed orphan without unknown effects does not claim uncertainty',{timeout:10000},()=>orphanAcpCase('C30R81-notice-known',async({connect,send,id})=>{
  const A=await connect('notice-known-',{notices:true});
  assert.equal((await send(A,'next','next')).stopReason,'end_turn');
  const notices=A.messages.map(m=>m.update).filter(u=>u.sessionUpdate==='notice'&&u.title==='Previous interrupted operation was settled');
  assert.equal(notices.length,1);
  assert.equal(notices[0].severity,'info');
  assert.equal(notices[0].description,undefined);
  assert.equal(notices[0]._meta.roleOrchestratorSource.operationId,id);
}));


test('C30-R9 T01-T14 close one active ACP session without stopping its shared runtime',{timeout:30000},()=>withOwnedRun('C30R9-close',async cwd=>{
  const config=await fixture(cwd),directory=join(cwd,'state'),reader=createOperationStateStore(directory),links=[];
  const launchLink=()=>{const link=launch(cwd,config);links.push(link);return link;};
  const journal=async id=>JSON.parse(await readFile(join(directory,'sessions-v2',id,'journal.json'),'utf8'));
  async function held(link,sessionId,requestId){
    const pending=prompt(link.agent,sessionId,'hold unknown effect',{roleOrchestrator:{requestId,newOperation:true}});
    pending.catch(()=>{});
    for(let i=0;i<500;i++){
      const record=(await journal(sessionId)).requests.find(r=>r.requestId===requestId);
      if(record?.operationId){
        const state=await reader.load(record.operationId);
        if(state?.status==='active'&&state.attempts.some(a=>a.status==='dispatched')&&link.messages.some(m=>m.sessionId===sessionId&&m.update.sessionUpdate==='agent_thought_chunk'))return {state,pending};
      }
      await delay(10);
    }
    assert.fail('No admitted provider dispatch for '+requestId);
  }
  try{
    await reader.open();
    const A=launchLink(),B=launchLink();
    const [init]=await Promise.all([initialize(A.agent),initialize(B.agent)]);
    const {sessionId:s1}=await A.agent.request(a.session.new,{cwd,mcpServers:[]});
    const {sessionId:s2}=await A.agent.request(a.session.new,{cwd,mcpServers:[]});
    const {sessionId:independent}=await B.agent.request(a.session.new,{cwd,mcpServers:[]});
    const [one,two,peer]=await Promise.all([held(A,s1,'one'),held(A,s2,'two'),held(B,independent,'peer')]);
    // A second runtime may detach its historical view, never cancel A.
    await B.agent.request(a.session.load,{sessionId:s1,cwd,mcpServers:[]});
    assert.deepEqual(await B.agent.request(a.session.close,{sessionId:s1}),{});
    assert.deepEqual(await reader.load(one.state.operationId),one.state);
    assert.deepEqual(await A.agent.request(a.session.close,{sessionId:s1}),{});
    assert.deepEqual(init.agentCapabilities.sessionCapabilities?.close,{});
    assert.equal((await one.pending).stopReason,'cancelled');
    const saved=await reader.load(one.state.operationId);
    assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'client');
    assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    await reader.assertOperationIdle(saved.operationId);
    assert.deepEqual(await A.agent.request(a.session.close,{sessionId:s1}),{});
    assert.deepEqual(await A.agent.request(a.session.close,{sessionId:'unknown-session'}),{});
    assert.deepEqual(await reader.load(saved.operationId),saved);
    await assert.rejects(prompt(A.agent,s1,'closed'),/Create or load|closed/);
    assert.deepEqual(await reader.load(two.state.operationId),two.state);
    assert.deepEqual(await reader.load(peer.state.operationId),peer.state);
    await B.agent.request(a.session.load,{sessionId:s1,cwd,mcpServers:[]});
    assert.equal((await prompt(B.agent,s1,'after reload')).stopReason,'end_turn');
    const finished=await reader.load((await journal(s1)).requests.at(-1).operationId);
    assert.equal(finished.status,'finished');
    assert.deepEqual(await B.agent.request(a.session.close,{sessionId:s1}),{});
    assert.deepEqual(await reader.load(finished.operationId),finished);
    await B.agent.request(a.session.load,{sessionId:s1,cwd,mcpServers:[]});
    assert.equal((await prompt(B.agent,s1,'continued')).stopReason,'end_turn');
    assert.deepEqual(await reader.load(two.state.operationId),two.state);
    await A.agent.notify(a.session.cancel,{sessionId:s2});await two.pending;
    assert.equal((await prompt(A.agent,s2,'second chat still works')).stopReason,'end_turn');
    await B.agent.notify(a.session.cancel,{sessionId:independent});await peer.pending;
    await Promise.all([A.close(),B.close()]);
    const logDir=join(directory,'diagnostics');
    const logs=(await Promise.all((await readdir(logDir)).filter(n=>n.endsWith('.ndjson')).map(n=>readFile(join(logDir,n),'utf8'))))
      .flatMap(body=>body.trim().split('\n').filter(Boolean).map(JSON.parse));
    assert.ok(logs.some(e=>e.eventName==='acp.session_close_received'&&e.details?.sessionId===s1));
    assert.ok(logs.some(e=>e.eventName==='acp.session_close_completed'&&e.details?.sessionId===s1));
  }finally{
    await Promise.allSettled(links.map(async link=>{
      if(link.child.exitCode!==null||link.child.signalCode!==null)return;
      const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;
    }));
    await reader.close();
  }
}));


test('C30-R9 T17-T19 closes actual background Worker but preserves idle waiting and history',{timeout:20000},()=>withOwnedRun('C30R9-background',async cwd=>{
  const config=await fixture(cwd,{
    profiles:{primary:{provider:'test',model:'fixture'},relay:{provider:'nested',model:'fixture'}},
    providers:{test:{adapter:'host-fixture'},nested:{adapter:'acp',launch:{command:process.execPath,
      args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'host-relay']}}},
    resources:{invocationTimeoutMs:null},
  });
  const directory=join(cwd,'state'),link=launch(cwd,config,app=>app
    .onRequest(c.session.requestPermission,()=>{assert.fail('Permission must not be automatically issued');})
    .onRequest(c.fs.readTextFile,()=>{assert.fail('No automatic client read');}),['--relay-client-tools']);
  const reader=createOperationStateStore(directory);
  try{
    await reader.open();
    await link.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:{fs:{readTextFile:true}}});
    const {sessionId}=await link.agent.request(a.session.new,{cwd,mcpServers:[]});
    const {sessionId:idle}=await link.agent.request(a.session.new,{cwd,mcpServers:[]});
    assert.equal((await prompt(link.agent,idle,'clarify')).stopReason,'end_turn');
    const read=async sid=>JSON.parse(await readFile(join(directory,'sessions-v2',sid,'journal.json'),'utf8'));
    const idleJournal=await read(idle),idleBefore=await reader.load(idleJournal.operations[0]);
    assert.equal(idleBefore.status,'waiting');
    assert.equal((await prompt(link.agent,sessionId,'relay-clarify')).stopReason,'end_turn');
    const journal=await read(sessionId),id=journal.operations[0],before=await reader.load(id);
    assert.equal(before.status,'waiting');
    assert.ok(before.attempts.some(a=>a.status==='dispatched'));
    assert.ok(before.events.some(e=>(e.observations??[]).some(o=>o.value==='Worker completed')));
    assert.deepEqual(await Promise.all([link.agent.request(a.session.close,{sessionId}),link.agent.request(a.session.close,{sessionId})]),[{},{}]);
    const saved=await reader.load(id);
    assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'client');
    assert.deepEqual(saved.events.slice(0,before.events.length),before.events);
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.deepEqual(await read(sessionId),journal);
    await reader.assertOperationIdle(id);
    assert.deepEqual(await link.agent.request(a.session.close,{sessionId:idle}),{});
    assert.deepEqual(await reader.load(idleBefore.operationId),idleBefore);
    assert.deepEqual(await read(idle),idleJournal);
    await link.agent.request(a.session.load,{sessionId:idle,cwd,mcpServers:[]});
    assert.equal((await prompt(link.agent,idle,'answer')).stopReason,'end_turn');
    assert.equal((await reader.load(idleBefore.operationId)).status,'finished');
    await link.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    assert.equal((await prompt(link.agent,sessionId,'after close')).stopReason,'end_turn');
    await link.close();
  }finally{
    if(link.child.exitCode===null&&link.child.signalCode===null){const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;}
    await reader.close();
  }
}));

// In-process SDK + real scoped Store, with deterministic test-side barriers.
// Follow the Controller's explicit latest-user reference, not the initial objective.
async function latestControllerText(inv){
  const latest=inv.context.find(item=>item.ref==='host:invocation-context')?.value?.userTurns?.latest?.ref;
  const inline=inv.context.find(item=>item.ref===latest)?.value;
  if(typeof inline==='string'||!latest)return inline;
  const result=await inv.contextAccess.fetch(latest);
  return result.kind==='available'?result.item.value:undefined;
}

async function sessionCloseCase(name,run,options={}){
  return withOwnedRun(name,async cwd=>{
    const {serveAcp}=await import('../../src/hosts/acp.js');
    const {setup,final}=await import('../fixtures/application.js');
    const directory=join(cwd,'state'),store=createOperationStateStore(directory);
    await store.open();
    const gates=[],gate=()=>{const value={entered:Promise.withResolvers(),release:Promise.withResolvers()};gates.push(value);return value;};
    const enteredClose=Promise.withResolvers(),logs=[],messages=[];
    const fx=setup({store:options.wrapStore?.(store)??store,idPrefix:'r9-',respond:options.respond,open:options.open,close:options.providerClose,lookupStatus:options.lookupStatus,capabilities:options.capabilities,maxInvocations:options.maxInvocations??3,maxConcurrentInvocations:options.maxConcurrentInvocations??3,invocationTimeoutMs:options.invocationTimeoutMs??null,schedule:options.schedule,extraCatalog:options.extraCatalog,authority:options.authority});
    const settings=async()=>({controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}});
    const api={...fx.api,configurationRef:'test-config',settings,ownsOperation:store.ownsOperation,
      lifecycle(event,reason,level,details){logs.push({event,reason,level,details});if(event==='acp.session_close_received')enteredClose.resolve(details.sessionId);},
      ...options.wrapApi?.(fx.api,settings)};
    const out=new TransformStream(),input=new TransformStream();
    const frames=[],server=ndJsonStream(out.writable,input.readable);
    const host=serveAcp(api,directory,{...server,readable:server.readable.pipeThrough(new TransformStream({transform(frame,controller){
      frames.push(frame);controller.enqueue(frame);
    }}))});
    const remote=client().onNotification(c.session.update,({params})=>{messages.push(params);options.onUpdate?.(params);}).connect(ndJsonStream(input.writable,out.readable));
    const send=(id,text,requestId,signal,extra={})=>remote.agent.request(a.session.prompt,{sessionId:id,prompt:[{type:'text',text}],_meta:{roleOrchestrator:{requestId,...extra}}},signal?{cancellationSignal:signal,stopWaitingOnCancel:false}:undefined);
    const create=async()=> (await remote.agent.request(a.session.new,{cwd,mcpServers:[]})).sessionId;
    const load=id=>remote.agent.request(a.session.load,{sessionId:id,cwd,mcpServers:[]});
    const close=id=>remote.agent.request(a.session.close,{sessionId:id});
    const journal=async id=>JSON.parse(await readFile(join(directory,'sessions-v2',id,'journal.json'),'utf8'));
    try{
      await initialize(remote.agent);
      await run({cwd,directory,store,fx,api,remote,host,send,create,load,close,journal,gate,enteredClose,logs,messages,frames,final});
    }finally{
      for(const value of gates)value.release.resolve();
      options.cleanup?.();
      remote.close();host.connection.close();
      await Promise.allSettled([fx.api.close(),host.drain(),remote.closed,host.connection.closed]);
      await store.close();
    }
  });
}

for(const boundary of ['settings','pending','accepted','dispatch'])test('C30-R9 T23-T27 close fences '+boundary+' without provider dispatch',{timeout:15000},async()=>{
  const barrier={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  let armed=false;
  async function pause(){barrier.entered.resolve();await barrier.release.promise;}
  try{
    await sessionCloseCase('C30R9-admission',async({store,fx,send,create,load,close,journal,enteredClose,remote})=>{
      const id=await create(),other=await create();
      armed=true;
      const pending=send(id,'work','old');pending.catch(()=>{});
      await barrier.entered.promise;
      const closing=close(id);closing.catch(()=>{});
      assert.equal(await enteredClose.promise,id);
      const duplicate=close(id);duplicate.catch(()=>{});
      await assert.rejects(load(id),/busy/);
      await assert.rejects(send(id,'new','other'),/Create or load|closed/);
      barrier.release.resolve();
      assert.deepEqual(await Promise.all([closing,duplicate]),[{},{}]);
      await pending.catch(()=>{});
      assert.equal(fx.invocations.length,0);
      const saved=await journal(id);
      if(boundary==='accepted'||boundary==='dispatch'){
        assert.equal(saved.requests.length,1);
        const old=await store.load(saved.requests[0].operationId);
        assert.equal(old.status,'cancelled');assert.equal(old.cancellation,'client');
        assert.equal(old.events.filter(e=>e.kind==='operation.cancelled').length,1);
        await store.assertOperationIdle(old.operationId);
      }else{
        assert.equal(saved.operations.length,0);
        assert.equal(saved.requests.length,boundary==='pending'?1:0);
      }
      assert.equal((await send(other,'independent','peer')).stopReason,'end_turn');
      await load(id);
      assert.equal((await send(id,'fresh','fresh')).stopReason,'end_turn');
      assert.equal(fx.invocations.length,2);
    },{
      cleanup:()=>barrier.release.resolve(),
      wrapApi:(api,settings)=>({
        async settings(...args){if(armed&&boundary==='settings'){armed=false;await pause();}return settings(...args);},
        async submit(...args){if(armed&&boundary==='pending'){armed=false;await pause();}return api.submit(...args);},
      }),
      wrapStore:store=>({...store,async commit(id,revision,next,payloads){
        const result=await store.commit(id,revision,next,payloads);
        if(armed&&((boundary==='accepted'&&revision===null)||(boundary==='dispatch'&&next.events.at(-1)?.kind==='attempt.dispatched'))){
          armed=false;await pause();
        }
        return result;
      }}),
    });
  }finally{barrier.release.resolve();}
});

test('C30-R9 T25 close during orphan mutation preserves settled state and fences new admission',{timeout:15000},()=>orphanAcpCase('C30R9-orphan',async({connect,send,journal,gate,id,sessionId})=>{
  const barrier=gate(),received=Promise.withResolvers();
  const A=await connect('r9-orphan-',{wrapApi:api=>({
    async settleOrphan(...args){
      const result=await api.settleOrphan(...args);barrier.entered.resolve();await barrier.release.promise;return result;
    },
    lifecycle(event){if(event==='acp.session_close_received')received.resolve();}
  })});
  const pending=send(A,'next','next');pending.catch(()=>{});
  await barrier.entered.promise;
  const closed=A.remote.agent.request(a.session.close,{sessionId});closed.catch(()=>{});
  await received.promise;
  barrier.release.resolve();
  assert.deepEqual(await closed,{});
  await pending.catch(()=>{});
  const saved=await A.store.load(id);
  assert.equal(saved.cancellation,'orphaned');
  assert.equal((await journal()).requests.length,1);
  assert.equal(A.fx.invocations.length,0);
  const B=await connect('r9-orphan-b-');
  assert.equal((await send(B,'next','next')).stopReason,'end_turn');
  assert.equal(B.fx.invocations.length,1);
  const continued=await B.store.load(id);
  assert.equal(continued.status,'finished');
  assert.deepEqual(continued.events.slice(0,saved.events.length),saved.events);
},{dispatched:true}));

for(const fault of ['before','after'])test('C30-R9 T34-T35 failed cancellation '+fault+' publication is not close ACK and explicit retry confirms',{timeout:15000},async()=>{
  const held=Promise.withResolvers();let fail=true;
  await sessionCloseCase('C30R9-close-fault',async({store,fx,send,create,close,load,journal,logs})=>{
    const id=await create();
    const pending=send(id,'hold','old');pending.catch(()=>{});
    await held.promise;
    // The durable membership may still be publishing; use the actual
    // Operation ID captured by the provider fixture.
    const op=fx.invocations[0].operationId;
    await assert.rejects(close(id),e=>e.data?.code==='STORE_UNAVAILABLE');
    const observed=await store.load(op);
    assert.equal(observed.status,fault==='after'?'cancelled':'active');
    assert.equal(store.ownsOperation(op),true);
    assert.ok(logs.some(l=>l.event==='acp.session_close_failed'));
    assert.ok(!logs.some(l=>l.event==='acp.session_close_completed'));
    await assert.rejects(load(id),/busy/);
    await assert.rejects(send(id,'must not admit','new'),/Create or load|closed/);
    fail=false;
    assert.deepEqual(await close(id),{});
    assert.equal((await pending).stopReason,'cancelled');
    const saved=await store.load(op);
    assert.equal(saved.cancellation,'client');
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
    await store.assertOperationIdle(op);
    assert.equal((await journal(id)).requests.length,1);
    assert.equal(fx.invocations.length,1);
    await load(id);assert.equal((await send(id,'next','next')).stopReason,'end_turn');
  },{
    respond:async inv=>{
      if(await latestControllerText(inv)!=='hold')return (await import('../fixtures/application.js')).final(inv);
      held.resolve();
      await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
      return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
    },
    wrapStore:store=>({...store,async commit(id,revision,next,payloads){
      if(fail&&next.events.at(-1)?.kind==='operation.cancelled'){
        if(fault==='after')assert.equal((await store.commit(id,revision,next,payloads)).kind,'committed');
        return {kind:'unavailable'};
      }
      return store.commit(id,revision,next,payloads);
    }}),
  });
});

for(const mode of ['early','active','close-race'])test('C30-R9 T41-T45 native RPC abort '+mode+' is request scoped',{timeout:15000},async()=>{
  const held=Promise.withResolvers(),gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  let armed=false;
  try{
    await sessionCloseCase('C30R9-rpc',async({store,fx,send,create,close,load,remote,journal,enteredClose})=>{
      const id=await create(),other=await create(),controller=new AbortController();
      // Keep another session active across the native abort.
      const peer=send(other,'peer','peer');peer.catch(()=>{});
      await held.promise;
      const peerOp=fx.invocations[0].operationId,peerBefore=await store.load(peerOp);
      armed=true;
      const old=send(id,mode==='early'?'ordinary':'hold','old',controller.signal);old.catch(()=>{});
      await gate.entered.promise;
      controller.abort();
      let closing;
      if(mode==='close-race'){
        closing=close(id);closing.catch(()=>{});
        await enteredClose.promise;
        await remote.agent.notify(a.session.cancel,{sessionId:id});
      }
      gate.release.resolve();
      const answer=await old.catch(error=>error);
      if(mode==='early')assert.ok(answer.code===-32800||answer.data?.code==='CANCELLED');
      else assert.equal(answer.stopReason,'cancelled');
      if(closing)assert.deepEqual(await closing,{});
      const saved=await journal(id);
      if(mode==='early'){
        assert.equal(saved.operations.length,0);
        assert.equal(fx.invocations.length,1);
      }else{
        const operation=await store.load(saved.operations[0]);
        assert.equal(operation.cancellation,'client');
        assert.equal(operation.events.filter(e=>e.kind==='operation.cancelled').length,1);
        await store.assertOperationIdle(operation.operationId);
      }
      assert.deepEqual(await store.load(peerOp),peerBefore);
      if(closing)await load(id);
      assert.equal((await send(id,'next','new')).stopReason,'end_turn');
      assert.deepEqual(await store.load(peerOp),peerBefore);
      await close(other);await peer;
    },{
      cleanup:()=>gate.release.resolve(),
      wrapApi:(api,settings)=>({async settings(...args){
        if(armed&&mode==='early'){armed=false;gate.entered.resolve();await gate.release.promise;}
        return settings(...args);
      }}),
      respond:async inv=>{
        const text=await latestControllerText(inv);
        if(text==='peer'||text==='hold'){
          if(text==='peer')held.resolve();else gate.entered.resolve();
          await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
          return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
        }
        return (await import('../fixtures/application.js')).final(inv);
      },
    });
  }finally{gate.release.resolve();}
});


for(const kind of ['permission','elicitation'])test('C30-R9 T20-T21 close cancels pending native '+kind+' on only its session',{timeout:20000},()=>withOwnedRun('C30R9-interaction',async cwd=>{
  const config=kind==='permission'?await fixture(cwd):await fixture(cwd,{providers:{test:{adapter:'acp',launch:{
    command:process.execPath,args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'host-elicitation']}}},plugins:[]});
  const received=new Map(),both=Promise.withResolvers(),cancelled=Promise.withResolvers();
  let firstId;
  const link=launch(cwd,config,app=>{
    const handler=async({params,signal})=>{
      const stopped=Promise.withResolvers();
      received.set(params.sessionId,{signal,stopped});
      if(received.size===2)both.resolve();
      if(params.sessionId===firstId){
        await new Promise(resolve=>signal.aborted?resolve():signal.addEventListener('abort',resolve,{once:true}));
        cancelled.resolve();
        return kind==='permission'?{outcome:{outcome:'cancelled'}}:{action:'cancel'};
      }
      await stopped.promise;
      return kind==='permission'?{outcome:{outcome:'selected',optionId:'deny'}}:{action:'accept',content:{value:'peer'}};
    };
    return kind==='permission'?app.onRequest(c.session.requestPermission,handler):app.onRequest(c.elicitation.create,handler);
  });
  const reader=createOperationStateStore(join(cwd,'state'));
  try{
    await reader.open();
    await link.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:kind==='elicitation'?{elicitation:{form:{}}}:{}});
    ({sessionId:firstId}=await link.agent.request(a.session.new,{cwd,mcpServers:[]}));
    const {sessionId:other}=await link.agent.request(a.session.new,{cwd,mcpServers:[]});
    const p=prompt(link.agent,firstId,kind),q=prompt(link.agent,other,kind);p.catch(()=>{});q.catch(()=>{});
    await both.promise;
    assert.deepEqual(await link.agent.request(a.session.close,{sessionId:firstId}),{});
    await cancelled.promise;
    assert.equal((await p).stopReason,'cancelled');
    assert.equal(received.get(other).signal.aborted,false);
    received.get(other).stopped.resolve();
    assert.equal((await q).stopReason,'end_turn');
    const operations=await reader.list();
    assert.equal(operations.filter(o=>o.status==='cancelled'&&o.cancellation==='client').length,1);
    assert.equal(operations.filter(o=>o.status==='finished').length,1);
    await link.close();
  }finally{
    for(const entry of received.values())entry.stopped.resolve();
    if(link.child.exitCode===null&&link.child.signalCode===null){const exited=once(link.child,'close');link.child.kill('SIGKILL');await exited;}
    await reader.close();
  }
}));


test('C30-R9 T16/T39-T40 closes active Controller and multiple Workers without losing completed artifact',{timeout:20000},async()=>{
  const ready=Promise.withResolvers();let held=0;
  await sessionCloseCase('C30R9-multi-worker',async({store,fx,send,create,close,journal})=>{
    const id=await create(),pending=send(id,'work','old');pending.catch(()=>{});
    await ready.promise;
    const op=fx.invocations[0].operationId,before=await store.load(op);
    assert.equal(before.status,'active');
    assert.equal(before.attempts.filter(a=>a.status==='dispatched').length,3);
    const observation=before.events.flatMap(e=>e.observations??[]).find(o=>o.artifact);
    assert.ok(observation,'completed artifact was published before close');
    assert.deepEqual(await close(id),{});
    assert.equal((await pending).stopReason,'cancelled');
    const saved=await store.load(op);
    assert.equal(saved.cancellation,'client');
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.equal(saved.attempts.filter(a=>a.outcome?.effect==='unknown').length,3);
    assert.deepEqual(saved.events.slice(0,before.events.length),before.events);
    assert.equal(saved.attempts.length,before.attempts.length);
    assert.equal((await journal(id)).requests[0].operationId,op);
    await store.assertOperationIdle(op);
    const artifact=await store.readArtifact(observation.artifact,observation.artifact.size,op);
    assert.equal(artifact.kind,'available');
    assert.deepEqual(Buffer.from(artifact.bytes),Buffer.from('retained close artifact'));
  },{
    maxInvocations:6,
    respond:async(inv,count)=>{
      const {final}=await import('../fixtures/application.js');
      if(inv.kind==='controller'&&count===1){
        const additions=['fast','slow-a','slow-b'].map(actionId=>({kind:'delegate',actionId,roleId:'fixture-worker',profileId:'primary',objective:actionId,expectedResult:'Result',contextRefs:[],dependsOn:[]}));
        return final(inv,{finalAssessment:undefined,additions,waitPolicy:{kind:'next_completion',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
      }
      if(inv.kind==='delegate'&&inv.objective==='fast'){
        await inv.contextAccess.captureArtifact(Buffer.from('retained close artifact'));
        return {dispatchCertainty:'sent',outcome:coreOutcome(inv.attemptId),output:'fast done'};
      }
      if(++held===3)ready.resolve();
      await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
      return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
    },
  });
});

for(const boundary of ['finished','cancelled'])test('C30-R9 T28/T31 close overlaps '+boundary+' publication and preserves provenance',{timeout:15000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()},held=Promise.withResolvers();
  await sessionCloseCase('C30R9-completion',async({store,fx,send,create,close,journal,enteredClose,host,remote})=>{
    const id=await create(),pending=send(id,boundary==='finished'?'ordinary':'hold','old');pending.catch(()=>{});
    if(boundary==='cancelled')await held.promise;else await gate.entered.promise;
    const closing=close(id);closing.catch(()=>{});
    await enteredClose.promise;
    if(boundary==='cancelled'){
      await gate.entered.promise;
      // Real SDK connection close and existing runtime shutdown, while
      // the session-close cancellation is already durably published.
      remote.close();host.connection.close();
      const shutdown=fx.api.close();
      gate.release.resolve();
      await Promise.allSettled([closing,pending,shutdown,host.drain()]);
    }else{
      gate.release.resolve();
      assert.deepEqual(await closing,{});
      assert.equal((await pending).stopReason,'end_turn');
    }
    const saved=await store.load(fx.invocations[0].operationId);
    assert.equal(saved.status,boundary);
    if(boundary==='cancelled'){
      assert.equal(saved.cancellation,'client');
      assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    }else assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,0);
    await store.assertOperationIdle(saved.operationId);
    assert.equal((await journal(id)).requests[0].operationId,saved.operationId);
  },{
    cleanup:()=>gate.release.resolve(),
    respond:async inv=>{
      if(boundary==='finished')return (await import('../fixtures/application.js')).final(inv);
      held.resolve();
      await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
      return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
    },
    wrapStore:store=>({...store,async commit(id,revision,next,payloads){
      const result=await store.commit(id,revision,next,payloads);
      if(next.events.at(-1)?.kind==='operation.'+boundary){gate.entered.resolve();await gate.release.promise;}
      return result;
    }}),
  });
});

test('C30-R9 T22/T33 late provider reply cannot mutate a reloaded attachment or new Operation',{timeout:15000},async()=>{
  const held=Promise.withResolvers(),late=Promise.withResolvers(),returned=Promise.withResolvers();
  await sessionCloseCase('C30R9-late',async({store,fx,send,create,close,load,journal,messages})=>{
    const id=await create(),pending=send(id,'hold','old');pending.catch(()=>{});
    await held.promise;
    const oldId=fx.invocations[0].operationId;
    assert.deepEqual(await close(id),{});
    assert.equal((await pending).stopReason,'cancelled');
    const oldJournal=await journal(id),cancelled=await store.load(oldId);
    assert.equal(cancelled.cancellation,'client');
    await load(id);
    assert.equal((await send(id,'fresh','new',undefined,{newOperation:true})).stopReason,'end_turn');
    const newId=fx.invocations[1].operationId,saved=await store.load(newId),accepted=await journal(id);
    late.resolve();await returned.promise;
    // Drive another ordinary SDK request after the old callback is released.
    await close(id);
    assert.deepEqual(await store.load(newId),saved);
    assert.equal((await store.load(oldId)).status,'cancelled');
    assert.deepEqual((await journal(id)).requests[0],oldJournal.requests[0]);
    assert.deepEqual(await journal(id),accepted);
    assert.ok(!messages.some(m=>m.update.content?.text==='late old answer'));
  },{
    cleanup:()=>late.resolve(),
    respond:async inv=>{
      const {final}=await import('../fixtures/application.js');
      if(await latestControllerText(inv)!=='hold')return final(inv);
      held.resolve();await late.promise;
      const {assessment}=await import('../fixtures/core.js');
      returned.resolve();
      return final(inv,{finalAssessment:assessment({author:'primary',overall:'complete',answer:'late old answer'})});
    },
  });
});

test('C30-R9 T36 SIGKILL during session close uses existing addressed orphan recovery',{timeout:20000},()=>sessionCloseCase('C30R9-crash-close',async({cwd,directory,store,fx,load,send,journal,close})=>{
  const child=fork(new URL('../fixtures/session-close-crash.js',import.meta.url),[directory],{cwd,silent:true});
  const exit=once(child,'close');
  const remote=client().connect(ndJsonStream(Writable.toWeb(child.stdin),Readable.toWeb(child.stdout)));
  try{
    await initialize(remote.agent);
    const {sessionId}=await remote.agent.request(a.session.new,{cwd,mcpServers:[]});
    const held=once(child,'message');
    void prompt(remote.agent,sessionId,'hold',{roleOrchestrator:{requestId:'old'}}).catch(()=>{});
    const [{operationId:id}]=await Promise.race([held,exit.then(()=>assert.fail('Child exited before dispatch'))]);
    const before=await store.load(id);
    assert.equal(before.status,'active');assert.ok(before.attempts.some(a=>a.status==='dispatched'));
    const closing=once(child,'message');
    void remote.agent.request(a.session.close,{sessionId}).catch(()=>{});
    assert.deepEqual((await Promise.race([closing,exit.then(()=>assert.fail('Child exited before close'))]))[0],{boundary:'cancel'});
    child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
    assert.deepEqual(await store.load(id),before);
    await store.assertOperationIdle(id);
    await load(sessionId);
    assert.equal((await send(sessionId,'next','next')).stopReason,'end_turn');
    const saved=await store.load(id);
    assert.equal(saved.status,'finished');
    assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled'&&e.source==='orphaned').length,1);
    assert.equal(fx.invocations.length,1);
    assert.equal((await journal(sessionId)).operations.length,1);
    await close(sessionId);
  }finally{
    remote.close();
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    await exit;
  }
}));


test('C30-R9 accepted input fenced before dispatch retains retryable ownership after cancellation failure',{timeout:15000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  let armed=true,fail=true,operationId;
  await sessionCloseCase('C30R9-accepted-fault',async({store,fx,send,create,close,enteredClose,journal})=>{
    const id=await create(),pending=send(id,'work','old');pending.catch(()=>{});
    await gate.entered.promise;
    const closing=close(id);closing.catch(()=>{});
    await enteredClose.promise;
    gate.release.resolve();
    await assert.rejects(closing,e=>e.data?.code==='STORE_UNAVAILABLE');
    assert.equal(fx.invocations.length,0);
    assert.equal((await store.load(operationId)).status,'active');
    assert.equal(store.ownsOperation(operationId),true);
    fail=false;
    assert.deepEqual(await close(id),{});
    assert.equal((await pending).stopReason,'cancelled');
    const saved=await store.load(operationId);
    assert.equal(saved.cancellation,'client');
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.equal(saved.attempts.length,0);
    assert.equal((await journal(id)).requests[0].operationId,operationId);
    await store.assertOperationIdle(operationId);
    assert.equal(fx.invocations.length,0);
  },{
    cleanup:()=>gate.release.resolve(),
    wrapStore:store=>({...store,async commit(id,revision,next,payloads){
      if(fail&&next.events.at(-1)?.kind==='operation.cancelled')return {kind:'unavailable'};
      const result=await store.commit(id,revision,next,payloads);
      if(armed&&revision===null){armed=false;operationId=id;gate.entered.resolve();await gate.release.promise;}
      return result;
    }}),
  });
});


for(const fault of ['error','drain','both','eof'])test('C30-R9.1 M01-M10 accepted B closes independently of A '+fault,{timeout:15000},async()=>{
  const ready=Promise.withResolvers(),accept=Promise.withResolvers(),release=Promise.withResolvers(),cleanup=Promise.withResolvers(),started=Promise.withResolvers(),cancelledB=Promise.withResolvers(),peerHeld=Promise.withResolvers(),peerRelease=Promise.withResolvers();
  let A,B,armed=false,fail=true,draining=false;
  const calls=[];
  await sessionCloseCase('C30R91-multi',async({store,fx,send,create,close,enteredClose,journal,remote,host,logs})=>{
    const id=await create(),peer=await create();
    assert.equal((await send(id,'first','a')).stopReason,'end_turn');
    await ready.promise;
    A=(await journal(id)).operations[0];
    const before=await store.load(A);
    assert.equal(before.status,'waiting');
    assert.ok(before.attempts.some(a=>a.status==='dispatched'));
    const independent=send(peer,'peer','peer');independent.catch(()=>{});
    const peerId=await peerHeld.promise;
    const peerBefore=await store.load(peerId);
    assert.equal(peerBefore.status,'active');
    armed=true;
    const pending=prompt(remote.agent,id,'second',{roleOrchestrator:{requestId:'b',newOperation:true}});
    pending.catch(()=>{});
    await accept.promise;
    const closing=close(id);closing.catch(()=>{});
    await enteredClose.promise;
    const duplicate=close(id);duplicate.catch(()=>{});
    release.resolve();
    await started.promise;
    // The timer is only a bounded failure witness, not an interleaving.
    await Promise.race([cancelledB.promise,delay(2000).then(()=>assert.fail('B cancellation blocked by A '+fault))]);
    assert.equal(fx.invocations.filter(inv=>inv.operationId===B).length,0);
    assert.deepEqual(await store.load(peerId),peerBefore);
    assert.equal(calls.filter(x=>x===B).length,1);
    if(fault==='error'||fault==='both'){
      await assert.rejects(closing,e=>e.data?.code==='STORE_UNAVAILABLE');
      await assert.rejects(duplicate,e=>e.data?.code==='STORE_UNAVAILABLE');
      assert.ok(logs.some(l=>l.event==='acp.session_close_operation_failed'&&l.details.operationId===A));
      if(fault==='both'){
        assert.ok(logs.some(l=>l.event==='acp.session_close_operation_failed'&&l.details.operationId===B));
        assert.equal((await store.load(B)).status,'active');
        assert.equal(store.ownsOperation(B),true);
      }else{
        assert.equal((await store.load(B)).cancellation,'client');
        await store.assertOperationIdle(B);
      }
      fail=false;
      assert.deepEqual(await close(id),{});
    }else if(fault==='eof'){
      remote.close();host.connection.close();
      const shutdown=fx.api.close();
      cleanup.resolve();
      await Promise.allSettled([closing,duplicate,pending,independent,shutdown,host.drain()]);
      assert.equal((await store.load(peerId)).cancellation,'shutdown');
    }else{
      cleanup.resolve();assert.deepEqual(await Promise.all([closing,duplicate]),[{},{}]);
    }
    if(fault!=='eof'){
      assert.equal((await pending).stopReason,'cancelled');
      peerRelease.resolve();assert.equal((await independent).stopReason,'end_turn');
    }
    const saved=await store.load(B);
    assert.equal(saved.cancellation,'client');
    assert.equal(saved.attempts.length,0);
    await store.assertOperationIdle(B);
    assert.equal((await store.load(A)).cancellation,'client');
    assert.equal((await store.load(A)).events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
  },{
    maxInvocations:6,
    cleanup:()=>{fail=false;release.resolve();cleanup.resolve();peerRelease.resolve();},
    wrapApi:api=>({async closeOwnedOperation(id,associated){
      calls.push(id);
      if(id===A&&fail){draining=true;started.resolve();}
      try{return await api.closeOwnedOperation(id,associated);}
      finally{if(id===B)cancelledB.resolve();}
    }}),
    providerClose:async()=>{if(draining&&fail&&(fault==='drain'||fault==='eof'))await cleanup.promise;},
    wrapStore:store=>({...store,async commit(id,revision,next,payloads){
      if(fail&&((id===A&&fault==='error')||((id===A||id===B)&&fault==='both'))&&next.events.at(-1)?.kind==='operation.cancelled')return {kind:'unavailable'};
      const result=await store.commit(id,revision,next,payloads);
      if(armed&&revision===null){armed=false;B=id;accept.resolve();await release.promise;}
      return result;
    }}),
    respond:async(inv,count)=>{
      const {final}=await import('../fixtures/application.js');
      if(inv.kind==='controller'&&count===1){
        const additions=['fast','slow'].map(actionId=>({kind:'delegate',actionId,roleId:'fixture-worker',profileId:'primary',objective:actionId,expectedResult:'Result',contextRefs:[],dependsOn:[]}));
        return final(inv,{finalAssessment:undefined,additions,waitPolicy:{kind:'next_completion',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
      }
      if(inv.kind==='delegate'&&inv.objective==='slow'){
        ready.resolve();
        await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
        return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
      }
      if(inv.kind==='delegate')return {dispatchCertainty:'sent',outcome:coreOutcome(inv.attemptId),output:'fast done'};
      if(await latestControllerText(inv)==='first')return final(inv,{finalAssessment:undefined,clarification:{question:'Scope?'}});
      if(await latestControllerText(inv)==='peer'){
        peerHeld.resolve(inv.operationId);
        await Promise.race([peerRelease.promise,new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}))]);
      }
      return final(inv);
    },
  });
});

for(const boundary of ['settings','pending','accepted','dispatch'])test('C30-R9.1 S01-S06 ordinary Stop fences '+boundary+' and leaves attachment usable',{timeout:15000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  let armed=false;
  async function pause(){gate.entered.resolve();await gate.release.promise;}
  await sessionCloseCase('C30R91-stop',async({store,fx,send,create,journal,remote})=>{
    const id=await create(),other=await create();
    armed=true;
    const pending=send(id,'work','old');pending.catch(()=>{});
    await gate.entered.promise;
    await remote.agent.notify(a.session.cancel,{sessionId:id});
    // A following request on the same stream witnesses receipt of Stop.
    await remote.agent.request(a.session.close,{sessionId:'unknown-session'});
    gate.release.resolve();
    assert.equal((await pending).stopReason,'cancelled');
    assert.equal(fx.invocations.length,0);
    const saved=await journal(id);
    if(boundary==='accepted'||boundary==='dispatch'){
      const old=await store.load(saved.operations[0]);
      assert.equal(old.cancellation,'client');
      assert.equal(old.events.filter(e=>e.kind==='operation.cancelled').length,1);
      await store.assertOperationIdle(old.operationId);
    }else assert.equal(saved.operations.length,0);
    assert.equal((await send(other,'peer','peer')).stopReason,'end_turn');
    assert.equal((await send(id,'next','next')).stopReason,'end_turn');
    assert.equal(fx.invocations.length,2);
  },{
    cleanup:()=>gate.release.resolve(),
    wrapApi:(api,settings)=>({
      async settings(...args){if(armed&&boundary==='settings'){armed=false;await pause();}return settings(...args);},
      async submit(...args){if(armed&&boundary==='pending'){armed=false;await pause();}return api.submit(...args);},
    }),
    wrapStore:store=>({...store,async commit(id,revision,next,payloads){
      const result=await store.commit(id,revision,next,payloads);
      if(armed&&((boundary==='accepted'&&revision===null)||(boundary==='dispatch'&&next.events.at(-1)?.kind==='attempt.dispatched'))){armed=false;await pause();}
      return result;
    }}),
  });
});


for(const recovery of ['newer-ack','released-unconfirmed','foreign-owner'])test('C30-R9.1 D02/D05-D09 real cancellation directory sync fault followed by '+recovery,{timeout:15000},async()=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const originalOpen=fs.promises.open,originalRename=fs.promises.rename;
  const held=Promise.withResolvers(),release=Promise.withResolvers();
  let op,target,fail=false,renamed=false,syncFailures=0,acquisitions=0;
  const restore=()=>{fail=false;fs.promises.open=originalOpen;fs.promises.rename=originalRename;syncBuiltinESMExports();release.resolve();};
  try{
    await sessionCloseCase('C30R91-durable-close',async({directory,store,fx,send,create,close,load,journal,logs})=>{
      const id=await create();
      // The Store keeps its directory handle for the writer lifetime. Wrap
      // the actual handle at acquisition, then arm the fault at cancellation.
      const root=join(directory,'operations-v2')+'/';
      fs.promises.open=async(path,...args)=>{
        const handle=await originalOpen(path,...args);
        if(String(path).startsWith(root)&&typeof args[0]==='number'){
          const sync=handle.sync.bind(handle);
          handle.sync=async()=>{
            if(String(path)===target&&fail&&renamed){syncFailures++;throw Object.assign(Error('directory sync failure'),{code:'EIO'});}
            return sync();
          };
        }
        return handle;
      };
      fs.promises.rename=async(from,to)=>{
        await originalRename(from,to);
        if(target&&String(to).startsWith(target+'/')&&String(to).endsWith('.json'))renamed=true;
      };
      syncBuiltinESMExports();
      const pending=send(id,'hold','old');pending.catch(()=>{});
      await held.promise;
      op=fx.invocations[0].operationId;target=operationDirectory(directory,op);fail=true;
      await assert.rejects(close(id),e=>e.data?.code==='STORE_UNAVAILABLE');
      const visible=await store.load(op);
      assert.equal(visible.status,'cancelled');assert.equal(visible.cancellation,'client');
      assert.equal(syncFailures,1);
      assert.equal(store.ownsOperation(op),true);
      assert.equal(fx.invocations[0].signal.aborted,false);
      assert.ok(logs.some(l=>l.event==='acp.session_close_failed'));
      if(recovery==='newer-ack')fail=false;
      release.resolve();
      if(recovery==='newer-ack')assert.equal((await pending).stopReason,'cancelled');
      else await assert.rejects(pending,e=>e.data?.code==='STORE_UNAVAILABLE');
      assert.equal(store.ownsOperation(op),false);
      await store.assertOperationIdle(op);
      const completed=await store.load(op);
      if(recovery==='newer-ack')assert.ok(completed.revision>visible.revision);
      else assert.ok(syncFailures>1);
      const count=syncFailures,acquired=acquisitions;
      let peer;
      try{
        if(recovery==='foreign-owner'){
          peer=createOperationStateStore(directory);await peer.open();
          await peer.acquireOperation(op,false,false);
          assert.equal(peer.ownsOperation(op),true);
        }
        // An explicitly retried detach acknowledges only current attachment
        // cleanup. It does not repair or retroactively confirm the failed
        // historical publication, or acquire a new writer.
        assert.deepEqual(await close(id),{});
        assert.equal(syncFailures,count);assert.equal(acquisitions,acquired);
        assert.deepEqual(await store.load(op),completed);
        if(peer)assert.equal(peer.ownsOperation(op),true);
      }finally{await peer?.close();}
      fail=false;
      assert.deepEqual(await close(id),{});
      await load(id);
      assert.deepEqual(await close(id),{});
      assert.equal(acquisitions,acquired);
      assert.equal(fx.invocations.length,1);
      assert.equal((await journal(id)).requests[0].operationId,op);
    },{
      cleanup:restore,
      wrapStore:store=>({...store,async acquireOperation(id,...args){if(id===op)acquisitions++;return store.acquireOperation(id,...args);}}),
      respond:async inv=>{held.resolve();await release.promise;return (await import('../fixtures/application.js')).final(inv);},
    });
  }finally{restore();}
});

for(const mode of ['close-pending','close-accepted','stop-pending','rpc-accepted'])test('C30-R9.1 C01-C02/C06-C10 continuation cancellation at '+mode,{timeout:15000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  let armed=false;
  await sessionCloseCase('C30R91-continuation',async({store,fx,send,create,close,load,journal,enteredClose,remote})=>{
    const id=await create();
    assert.equal((await send(id,'clarify','initial')).stopReason,'end_turn');
    const original=await journal(id),op=original.operations[0],before=await store.load(op);
    assert.equal(before.waiting.kind,'question');
    const ctrl=new AbortController();
    armed=true;
    const pending=send(id,'answer','next',mode.startsWith('rpc')?ctrl.signal:undefined);pending.catch(()=>{});
    await gate.entered.promise;
    let closing;
    if(mode.startsWith('close')){
      closing=close(id);closing.catch(()=>{});await enteredClose.promise;
    }else{
      if(mode.startsWith('stop'))await remote.agent.notify(a.session.cancel,{sessionId:id});
      else ctrl.abort();
      await remote.agent.request(a.session.close,{sessionId:'unknown-session'});
    }
    gate.release.resolve();
    if(closing)assert.deepEqual(await closing,{});
    const reply=await pending.catch(error=>error);
    if(mode==='close-pending')assert.ok(reply.code===-32800||reply.data?.code==='CANCELLED');
    else assert.equal(reply.stopReason,'cancelled');
    const saved=await journal(id),after=await store.load(op);
    assert.deepEqual(saved.requests[0],original.requests[0]);
    assert.equal(saved.requests[1].targetOperationId,op);
    assert.equal(saved.requests[1].questionId,before.waiting.questionId);
    if(mode.endsWith('accepted')){
      assert.equal(after.status,'cancelled');assert.equal(after.cancellation,'client');
      const continued=after.events.find(e=>e.kind==='operation.continued');
      assert.equal(continued.input.questionId,before.waiting.questionId);
      assert.deepEqual(after.events.slice(0,before.events.length),before.events);
      assert.equal(saved.requests[1].operationId,op);
    }else{
      assert.deepEqual(after,before);
      assert.equal(saved.requests[1].operationId,undefined);
    }
    assert.equal(fx.invocations.length,1);
    await store.assertOperationIdle(op);
    if(closing)await load(id);
    assert.equal((await send(id,'clarify','initial')).stopReason,'end_turn');
    assert.equal(fx.invocations.length,1);
    assert.equal((await send(id,'fresh','fresh')).stopReason,'end_turn');
    assert.equal(fx.invocations.length,2);
  },{
    cleanup:()=>gate.release.resolve(),
    wrapApi:api=>({async resume(...args){
      if(armed&&mode.endsWith('pending')){armed=false;gate.entered.resolve();await gate.release.promise;}
      return api.resume(...args);
    }}),
    wrapStore:store=>({...store,async commit(id,revision,next,payloads){
      const result=await store.commit(id,revision,next,payloads);
      if(armed&&mode.endsWith('accepted')&&next.events.at(-1)?.kind==='operation.continued'){
        armed=false;gate.entered.resolve();await gate.release.promise;
      }
      return result;
    }}),
    respond:async(inv,count)=>{const {final}=await import('../fixtures/application.js');return count===1?final(inv,{finalAssessment:undefined,clarification:{question:'Scope?'}}):final(inv);},
  });
});

test('C30-R9.1 C03-C04 close during negotiated read-only status lookup aborts recovery without new invocation',{timeout:15000},async()=>{
  const lookup=Promise.withResolvers(),released=Promise.withResolvers(),aborted=Promise.withResolvers();
  await sessionCloseCase('C30R91-lookup',async({store,fx,send,create,close,load,journal})=>{
    const id=await create();await send(id,'unknown','initial');
    const original=await journal(id),op=original.operations[0],before=await store.load(op);
    assert.equal(before.status,'waiting');
    assert.ok(before.attempts.some(a=>a.outcome?.terminal==='unknown'));
    const pending=send(id,'recover','next');pending.catch(()=>{});
    const request=await lookup.promise;
    assert.equal(request.operationId,op);
    const closing=close(id);
    await aborted.promise;
    assert.deepEqual(await closing,{});
    assert.equal((await pending).stopReason,'cancelled');
    released.resolve();
    const saved=await store.load(op);
    assert.equal(saved.cancellation,'client');assert.equal(fx.invocations.length,1);
    assert.deepEqual(saved.events.slice(0,before.events.length),before.events);
    assert.deepEqual((await journal(id)).requests[0],original.requests[0]);
    await store.assertOperationIdle(op);
    await load(id);assert.equal((await send(id,'fresh','fresh')).stopReason,'end_turn');
  },{
    cleanup:()=>released.resolve(),
    capabilities:{'attempt.status':{source:'negotiated',support:'supported'}},
    lookupStatus:async request=>{
      request.signal.addEventListener('abort',()=>aborted.resolve(),{once:true});
      lookup.resolve(request);await released.promise;
    },
    respond:async(inv,count)=>count===1?{dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})}:(await import('../fixtures/application.js')).final(inv),
  });
});

test('C30-R9.1 S02 Stop during skill resolution neither accepts input nor launches a provider',{timeout:15000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  await sessionCloseCase('C30R91-skill-stop',async({fx,send,create,journal,remote})=>{
    const id=await create();
    const pending=send(id,'/skill work','old');pending.catch(()=>{});
    await gate.entered.promise;
    await remote.agent.notify(a.session.cancel,{sessionId:id});
    await remote.agent.request(a.session.close,{sessionId:'unknown-session'});
    gate.release.resolve();
    assert.equal((await pending).stopReason,'cancelled');
    assert.equal((await journal(id)).requests.length,0);
    assert.equal(fx.invocations.length,0);
    assert.equal((await send(id,'fresh','fresh')).stopReason,'end_turn');
  },{
    cleanup:()=>gate.release.resolve(),
    wrapApi:()=>({async selectSkill(){gate.entered.resolve();await gate.release.promise;return undefined;}}),
  });
});

test('C30-R9.1 S03 Stop after started orphan settlement preserves mutation and fences dependent admission',{timeout:15000},()=>orphanAcpCase('C30R91-orphan-stop',async({connect,send,journal,gate,id,sessionId})=>{
  const barrier=gate();
  const A=await connect('r91-orphan-stop-',{wrapApi:api=>({async settleOrphan(...args){
    const result=await api.settleOrphan(...args);barrier.entered.resolve();await barrier.release.promise;return result;
  }})});
  const pending=send(A,'next','new');pending.catch(()=>{});
  await barrier.entered.promise;
  await A.remote.agent.notify(a.session.cancel,{sessionId});
  await A.remote.agent.request(a.session.close,{sessionId:'unknown-session'});
  barrier.release.resolve();
  assert.equal((await pending).stopReason,'cancelled');
  assert.equal((await A.store.load(id)).cancellation,'orphaned');
  assert.equal((await journal()).requests.length,1);
  assert.equal(A.fx.invocations.length,0);
  assert.equal((await send(A,'next','new')).stopReason,'end_turn');
  assert.equal(A.fx.invocations.length,1);
},{dispatched:true}));

test('C30-R9.1 stale native wire cancellation of completed RPC cannot stop later Turn',{timeout:15000},async()=>{
  const held=Promise.withResolvers(),release=Promise.withResolvers();
  await sessionCloseCase('C30R91-stale-rpc',async({store,fx,send,create,remote,frames,journal})=>{
    const id=await create();
    assert.equal((await send(id,'first','first')).stopReason,'end_turn');
    const first=frames.find(f=>f.method===a.session.prompt&&f.params._meta.roleOrchestrator.requestId==='first');
    assert.ok(first&&first.id!==undefined);
    // A native Stop for a completed Turn has no live cancellation target.
    await remote.agent.notify(a.session.cancel,{sessionId:id});
    const pending=send(id,'hold','second');pending.catch(()=>{});
    await held.promise;
    const op=fx.invocations.at(-1).operationId,before=await store.load(op);
    await remote.agent.notify(methods.protocol.cancelRequest,{requestId:first.id});
    await remote.agent.request(a.session.close,{sessionId:'unknown-session'});
    assert.equal(fx.invocations.at(-1).signal.aborted,false);
    assert.deepEqual(await store.load(op),before);
    assert.ok(frames.some(f=>f.method==='$/cancel_request'&&f.params.requestId===first.id));
    release.resolve();
    assert.equal((await pending).stopReason,'end_turn');
    assert.equal((await store.load(op)).status,'finished');
    assert.equal((await journal(id)).requests.length,2);
  },{
    cleanup:()=>release.resolve(),
    respond:async(inv,count)=>{if(count===2){held.resolve();await release.promise;}return (await import('../fixtures/application.js')).final(inv);},
  });
});

for(const scenario of ['load-discovery','settings-discovery','load-publication','settings-publication'])test('C30-R9.1 L01/L03/L05-L07/L09 close during '+scenario,{timeout:15000},async()=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};
  const originalRename=fs.promises.rename;
  let armed=false,sessionPath,alt;
  const restore=()=>{armed=false;fs.promises.rename=originalRename;syncBuiltinESMExports();gate.release.resolve();};
  try{
    await sessionCloseCase('C30R91-load-settings',async({cwd,directory,send,create,load,close,enteredClose,journal,remote})=>{
      const id=await create(),peer=await create();
      alt=join(cwd,'changed');await mkdir(alt);
      const before=await journal(id);
      sessionPath=join(directory,'sessions-v2',id,'journal.json');
      fs.promises.rename=async(from,to)=>{
        if(armed&&scenario.endsWith('publication')&&String(to)===sessionPath){armed=false;gate.entered.resolve();await gate.release.promise;}
        return originalRename(from,to);
      };syncBuiltinESMExports();
      armed=true;
      const change=scenario.startsWith('load')?remote.agent.request(a.session.load,{sessionId:id,cwd:alt,mcpServers:[]}):
        remote.agent.request(a.session.setConfigOption,{sessionId:id,configId:'controllerProfile',value:'secondary'});
      change.catch(()=>{});
      await gate.entered.promise;
      const closing=close(id);closing.catch(()=>{});
      await enteredClose.promise;
      // Other attachments can still publish settings while this one closes.
      await remote.agent.request(a.session.setConfigOption,{sessionId:peer,configId:'controllerProfile',value:'secondary'});
      gate.release.resolve();
      await change.catch(()=>{});
      assert.deepEqual(await closing,{});
      const saved=await journal(id);
      if(scenario.endsWith('discovery'))assert.deepEqual(saved,before);
      else if(scenario.startsWith('load'))assert.equal(saved.cwd,alt);
      else assert.equal(saved.controllerProfile,'secondary');
      assert.equal((await journal(peer)).controllerProfile,'secondary');
      await load(id);
      assert.equal((await send(id,'fresh','fresh')).stopReason,'end_turn');
    },{
      cleanup:restore,
      wrapApi:()=>({async settings(workspace,selected){
        if(armed&&scenario.endsWith('discovery')){armed=false;gate.entered.resolve();await gate.release.promise;}
        return {controllerProfile:{current:selected??'primary',options:[{id:'primary',name:'Primary'},{id:'secondary',name:'Secondary'}]},overrides:{}};
      }}),
    });
  }finally{restore();}
});


for(const fault of ['before','after','twice','eof'])test('C30-R9.1 J01-J04/J06-J08 membership '+fault+' during close preserves accepted identity and recovery',{timeout:20000},async()=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {serveAcp}=await import('../../src/hosts/acp.js');
  const {setup}=await import('../fixtures/application.js');
  const originalRename=fs.promises.rename,originalOpen=fs.promises.open;
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()},held=Promise.withResolvers(),cancelCommitted=Promise.withResolvers();
  let armed=false,op,afterRename=false,failures=fault==='twice'?2:1,faultCount=0;
  const restore=()=>{armed=false;fs.promises.rename=originalRename;fs.promises.open=originalOpen;syncBuiltinESMExports();gate.release.resolve();};
  try{
    await sessionCloseCase('C30R91-membership',async({cwd,directory,store,fx,api,send,create,close,enteredClose,journal,remote,host,messages})=>{
      const id=await create(),file=join(directory,'sessions-v2',id,'journal.json');
      assert.equal((await send(id,'history','history')).stopReason,'end_turn');
      const history=await journal(id),previous=await store.load(history.operations[0]);
      fs.promises.rename=async(from,to)=>{
        if(armed&&String(to)===file&&failures){
          const next=JSON.parse(await readFile(from,'utf8'));
          if(next.requests.some(r=>r.requestId==='old'&&r.operationId)){
            if(faultCount===0){gate.entered.resolve();await gate.release.promise;}
            if(fault==='after'){
              await originalRename(from,to);afterRename=true;return;
            }
            failures--;faultCount++;throw Object.assign(Error('before membership rename'),{code:'EIO'});
          }
        }
        return originalRename(from,to);
      };
      fs.promises.open=async(path,...args)=>{
        const handle=await originalOpen(path,...args);
        if(String(path)===join(directory,'sessions-v2',id)&&args[0]==='r'&&afterRename){
          const sync=handle.sync.bind(handle);
          handle.sync=async()=>{
            if(afterRename&&failures){afterRename=false;failures--;faultCount++;throw Object.assign(Error('membership directory sync fault'),{code:'EIO'});}
            return sync();
          };
        }
        return handle;
      };syncBuiltinESMExports();
      const meta={roleOrchestrator:{requestId:'old',newOperation:true}};
      const pending=prompt(remote.agent,id,'hold',meta);pending.catch(()=>{});
      await Promise.all([held.promise,gate.entered.promise]);
      const pendingJournal=await journal(id);
      assert.equal(pendingJournal.requests[1].operationId,undefined);
      const closing=close(id);closing.catch(()=>{});
      await enteredClose.promise;
      await cancelCommitted.promise;
      if(fault==='eof'){
        remote.close();host.connection.close();
        const shutdown=fx.api.close();
        gate.release.resolve();
        await Promise.allSettled([closing,pending,shutdown,host.drain()]);
      }else{
        gate.release.resolve();
        assert.deepEqual(await closing,{});
        assert.equal((await pending).stopReason,'cancelled');
        assert.ok(messages.some(m=>m.update.content?.text?.includes('Session membership not confirmed')));
        if(fault==='twice')assert.ok(messages.some(m=>m.update.content?.text?.includes('Historical response boundary could not be persisted')));
      }
      assert.equal(faultCount,fault==='twice'?2:1);
      const saved=await store.load(op);
      assert.equal(saved.cancellation,'client');
      assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
      assert.ok(saved.attempts.some(a=>a.outcome?.effect==='unknown'));
      assert.deepEqual(await store.load(previous.operationId),previous);
      assert.equal(fx.invocations.length,2);
      await store.assertOperationIdle(op);
      const detached=await journal(id);
      assert.deepEqual(detached.requests[0],history.requests[0]);
      if(fault==='twice')assert.equal(detached.requests[1].operationId,undefined);
      else assert.equal(detached.requests[1].operationId,op);
      restore();
      const peerStore=createOperationStateStore(directory);await peerStore.open();
      const peer=setup({store:peerStore,idPrefix:'r91-peer-'});
      const out=new TransformStream(),input=new TransformStream();
      const recovering=Promise.withResolvers(),continueLoad=Promise.withResolvers(),peerClose=Promise.withResolvers();
      let pauseRecovery=fault==='twice';
      const peerHost=serveAcp({...peer.api,ownsOperation:peerStore.ownsOperation,configurationRef:'test-config',settings:api.settings,
        async findRequest(...args){
          const result=await peer.api.findRequest(...args);
          if(pauseRecovery&&result?.operationId===op){pauseRecovery=false;recovering.resolve();await continueLoad.promise;}
          return result;
        },
        lifecycle(event){if(event==='acp.session_close_received')peerClose.resolve();},
      },directory,ndJsonStream(out.writable,input.readable));
      const peerRemote=client().onNotification(c.session.update,()=>{}).connect(ndJsonStream(input.writable,out.readable));
      try{
        await initialize(peerRemote.agent);
        const load=()=>peerRemote.agent.request(a.session.load,{sessionId:id,cwd,mcpServers:[]});
        if(fault==='twice'){
          // L02: close while resolving provable membership, before any
          // authoritative normalization is started. A subsequent load can
          // recover the same facts, without dispatch.
          const loading=load();loading.catch(()=>{});
          await recovering.promise;
          const closed=peerRemote.agent.request(a.session.close,{sessionId:id});
          await peerClose.promise;
          continueLoad.resolve();
          await assert.rejects(loading,/closed/);
          assert.deepEqual(await closed,{});
          assert.deepEqual(await journal(id),detached);
        }
        await load();
        const recovered=await journal(id);
        assert.equal(recovered.requests[1].operationId,op);
        assert.deepEqual(recovered.requests[0],history.requests[0]);
        for(const key of ['requestId','fingerprint','targetOperationId','questionId','controllerProfile','userSettings'])
          assert.deepEqual(recovered.requests[1][key],pendingJournal.requests[1][key]);
        assert.equal((await prompt(peerRemote.agent,id,'hold',meta)).stopReason,'cancelled');
        assert.equal(peer.invocations.length,0);
        assert.deepEqual(await peerStore.load(op),saved);
      }finally{
        continueLoad.resolve();peerRemote.close();peerHost.connection.close();
        await Promise.allSettled([peer.api.close(),peerHost.drain(),peerRemote.closed,peerHost.connection.closed]);await peerStore.close();
      }
    },{
      cleanup:restore,
      wrapApi:api=>({async submit(input,accepted,namespace,admission){
        return api.submit(input,id=>{if(input.text==='hold'){armed=true;op=id;}accepted?.(id);},namespace,admission);
      }}),
      wrapStore:store=>({...store,async commit(id,revision,next,payloads){
        const result=await store.commit(id,revision,next,payloads);
        if(id===op&&next.events.at(-1)?.kind==='operation.cancelled'&&result.kind==='committed')cancelCommitted.resolve();
        return result;
      }}),
      respond:async inv=>{
        if(await latestControllerText(inv)==='hold'){
          held.resolve();await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
          return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
        }
        return (await import('../fixtures/application.js')).final(inv);
      },
    });
  }finally{restore();}
});

test('C30-R9.1 J05 contradictory canonical membership during close fails without rewriting identity',{timeout:15000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()},held=Promise.withResolvers();
  await sessionCloseCase('C30R91-membership-conflict',async({directory,store,fx,send,create,close,enteredClose,journal})=>{
    const id=await create(),pending=send(id,'hold','old');pending.catch(()=>{});
    await Promise.all([gate.entered.promise,held.promise]);
    const op=fx.invocations[0].operationId;
    const canonical=await journal(id);canonical.requests[0].fingerprint='contradictory canonical fingerprint';
    await writeFile(join(directory,'sessions-v2',id,'journal.json'),JSON.stringify(canonical));
    const closing=close(id);closing.catch(()=>{});
    await enteredClose.promise;
    gate.release.resolve();
    await assert.rejects(closing,e=>e.code===-32602&&e.message==='Accepted request identity conflict');
    await assert.rejects(pending,e=>e.code===-32602&&e.message==='Accepted request identity conflict');
    assert.deepEqual(await journal(id),canonical);
    const saved=await store.load(op);
    assert.equal(saved.cancellation,'client');
    await store.assertOperationIdle(op);
    assert.equal(fx.invocations.length,1);
    // Retry can detach; it must not repair or erase the identity conflict.
    assert.deepEqual(await close(id),{});
    assert.deepEqual(await journal(id),canonical);
  },{
    cleanup:()=>gate.release.resolve(),
    wrapApi:api=>({async submit(...args){
      const submitted=await api.submit(...args);gate.entered.resolve();await gate.release.promise;return submitted;
    }}),
    respond:async inv=>{
      held.resolve();await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
      return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
    },
  });
});

for(const mode of ['close','eof'])test('C30-R9.1 L04/L07/L10 '+mode+' during historical replay drains only local attachment',{timeout:15000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};let armed=false;
  await sessionCloseCase('C30R91-replay',async({store,fx,send,create,load,close,enteredClose,journal,messages,remote,host})=>{
    const id=await create();assert.equal((await send(id,'history','old')).stopReason,'end_turn');
    const before=await journal(id),saved=await store.load(before.operations[0]),count=messages.length;
    armed=true;
    const loading=load(id);loading.catch(()=>{});
    await gate.entered.promise;
    const closing=close(id);closing.catch(()=>{});
    await enteredClose.promise;
    if(mode==='eof'){
      remote.close();host.connection.close();
      const shutdown=fx.api.close();
      gate.release.resolve();
      await Promise.allSettled([loading,closing,shutdown,host.drain()]);
    }else{
      gate.release.resolve();
      await assert.rejects(loading,/closed/);
      assert.deepEqual(await closing,{});
      assert.equal(messages.length,count);
      await load(id);
      assert.ok(messages.length>count);
    }
    assert.deepEqual(await journal(id),before);
    assert.deepEqual(await store.load(saved.operationId),saved);
    assert.equal(fx.invocations.length,1);
  },{
    cleanup:()=>gate.release.resolve(),
    wrapApi:api=>({async inspect(...args){
      const state=await api.inspect(...args);
      if(armed){armed=false;gate.entered.resolve();await gate.release.promise;}
      return state;
    }}),
  });
});

test('C36R9-T14 addressed load cancellation stops replay while an unrelated chat progresses',{timeout:15000},async()=>{
  let holdReplay;
  await sessionCloseCase('C36R9-cancel-replay',async({store,fx,send,create,load,journal,messages,remote,gate,cwd})=>{
    const id=await create(),peer=await create();
    assert.equal((await send(id,'history','old')).stopReason,'end_turn');
    const before=await journal(id);
    const saved=await store.load(before.operations[0]);
    const updates=()=>messages.filter(message=>message.sessionId===id).length;
    const count=updates();
    const barrier=gate();
    holdReplay=barrier;
    const controller=new AbortController();
    const pending=remote.agent.request(a.session.load,{sessionId:id,cwd,mcpServers:[]},
      {cancellationSignal:controller.signal,stopWaitingOnCancel:false});
    const cancelled=assert.rejects(pending,error=>error.code===-32800);
    cancelled.catch(()=>{});
    await barrier.entered.promise;
    controller.abort();
    assert.equal((await send(peer,'independent','peer')).stopReason,'end_turn');
    barrier.release.resolve();
    await cancelled;
    assert.equal(updates(),count);
    assert.deepEqual(await journal(id),before);
    assert.deepEqual(await store.load(saved.operationId),saved);
    assert.equal(fx.invocations.length,2);
    await load(id);
    assert.ok(updates()>count);
    assert.equal(fx.invocations.length,2);
  },{
    wrapApi:api=>({async inspect(operationId){
      const state=await api.inspect(operationId);
      if(holdReplay){
        const barrier=holdReplay;
        holdReplay=undefined;
        barrier.entered.resolve();
        await barrier.release.promise;
      }
      return state;
    }}),
  });
});

test('C30-R9.1 L08 stale skill advertisement is fenced by attachment identity',{timeout:15000},async()=>{
  const old=Promise.withResolvers(),release=Promise.withResolvers(),returned=Promise.withResolvers(),advertised=Promise.withResolvers();
  let count=0;
  await sessionCloseCase('C30R91-skills',async({create,close,load,remote,messages})=>{
    const id=await create();await old.promise;
    assert.deepEqual(await close(id),{});
    await load(id);await advertised.promise;
    release.resolve();await returned.promise;
    await remote.agent.request(a.session.close,{sessionId:'unknown-session'});
    const commands=messages.filter(m=>m.sessionId===id&&m.update.sessionUpdate==='available_commands_update').flatMap(m=>m.update.availableCommands);
    assert.deepEqual(commands.map(c=>c.name),['new-skill']);
    await close(id);
  },{
    cleanup:()=>release.resolve(),
    wrapApi:()=>({async skills(){
      if(++count===1){old.resolve();await release.promise;returned.resolve();return {commands:[{name:'old-skill',description:'old'}]};}
      return {commands:[{name:'new-skill',description:'new'}]};
    }}),
    onUpdate:params=>{if(params.update.sessionUpdate==='available_commands_update'&&params.update.availableCommands.some(c=>c.name==='new-skill'))advertised.resolve();},
  });
});


test('C30-R9.1 C05 close during recovered reserved Worker dispatch fences provider invocation',{timeout:20000},async()=>{
  const gate={entered:Promise.withResolvers(),release:Promise.withResolvers()};let reserved;
  await sessionCloseCase('C30R91-worker-recovery',async({cwd,directory,store,fx,load,send,close,enteredClose,journal})=>{
    const child=fork(new URL('../fixtures/session-close-crash.js',import.meta.url),[directory,'waiting-worker'],{cwd,silent:true});
    const exit=once(child,'close');
    const remote=client().connect(ndJsonStream(Writable.toWeb(child.stdin),Readable.toWeb(child.stdout)));
    let id,original,before;
    try{
      await initialize(remote.agent);
      ({sessionId:id}=await remote.agent.request(a.session.new,{cwd,mcpServers:[]}));
      assert.equal((await Promise.race([prompt(remote.agent,id,'initial',{roleOrchestrator:{requestId:'old'}}),exit.then(()=>assert.fail('Child exited before clarification'))])).stopReason,'end_turn');
      original=await journal(id);before=await store.load(original.operations[0]);
      assert.equal(before.status,'waiting');assert.equal(before.waiting.kind,'question');
      reserved=before.attempts.find(a=>a.status==='reserved'&&a.actionId!==a.attemptId);
      assert.ok(reserved,'Actual Worker remains reserved before dispatch');
      child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
    }finally{
      remote.close();if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await exit;
    }
    await store.assertOperationIdle(before.operationId);
    await load(id);
    const pending=send(id,'answer','next');pending.catch(()=>{});
    await gate.entered.promise;
    const count=fx.invocations.length;
    const closing=close(id);closing.catch(()=>{});
    await enteredClose.promise;
    gate.release.resolve();
    assert.deepEqual(await closing,{});
    assert.equal((await pending).stopReason,'cancelled');
    assert.equal(fx.invocations.length,count);
    assert.ok(!fx.invocations.some(inv=>inv.attemptId===reserved.attemptId));
    const saved=await store.load(before.operationId);
    assert.equal(saved.cancellation,'client');
    assert.deepEqual(saved.events.slice(0,before.events.length),before.events);
    assert.equal(saved.events.find(e=>e.kind==='operation.continued').input.questionId,before.waiting.questionId);
    assert.deepEqual((await journal(id)).requests[0],original.requests[0]);
    await store.assertOperationIdle(before.operationId);
  },{
    maxInvocations:6,
    cleanup:()=>gate.release.resolve(),
    wrapStore:store=>({...store,async commit(id,revision,next,payloads){
      const result=await store.commit(id,revision,next,payloads),event=next.events.at(-1);
      if(reserved&&event?.kind==='attempt.dispatched'&&event.attemptId===reserved.attemptId){
        gate.entered.resolve();await gate.release.promise;
      }
      return result;
    }}),
    respond:async inv=>{
      await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
      return {dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
    },
  });
});


for(const mode of ['finished','background','background-invoke','background-artifact','redelivery','failed-cancel'])test('C30-R9.2 R01-R09 final response and exact cancellation authority: '+mode,{timeout:15000},async()=>{
  const boundary=Promise.withResolvers(),release=Promise.withResolvers(),cancelled=Promise.withResolvers(),workerOpen=Promise.withResolvers(),workerRelease=Promise.withResolvers(),workerDone=Promise.withResolvers(),peerHeld=Promise.withResolvers(),peerRelease=Promise.withResolvers(),providerHeld=Promise.withResolvers(),providerRelease=Promise.withResolvers();
  const background=mode.startsWith('background');
  const {createAuthorityGrant}=await import('../../src/main/index.js');
  const slowProfile={profileId:'slow-profile',providerId:'fixture',model:'fake'};
  let armed=false,op,fail=false,controllerCount=0,slowSignal,slowInvocation,slowOutcome,artifactRef;
  const errors=[],calls=[],acquisitions=[];
  await sessionCloseCase('C30R92',async({store,fx,send,create,journal,remote,messages})=>{
    const id=await create(),peer=await create();
    const independent=send(peer,'peer','peer');independent.catch(()=>{});
    const peerId=await peerHeld.promise;
    const peerBefore=await store.load(peerId);
    if(mode==='redelivery'){
      assert.equal((await send(id,'work','old')).stopReason,'end_turn');
      op=(await journal(id)).operations[0];
    }
    armed=true;
    const start=messages.length,pending=send(id,'work','old');pending.catch(()=>{});
    if(mode==='failed-cancel'){
      await providerHeld.promise;
      op=fx.invocations.find(inv=>inv.operationId!==peerId).operationId;
      fail=true;
    }else{
      await boundary.promise;
      if(background)await workerOpen.promise;
    }
    const before=await store.load(op),identity=await journal(id),count=fx.invocations.length,acquired=acquisitions.length;
    if(background){
      const slow=before.attempts.find(a=>a.actionId==='slow');
      assert.equal(slow?.status,mode==='background'?'reserved':'dispatched');
      assert.ok(slowSignal&&!slowSignal.aborted);
      assert.equal(before.attempts.find(a=>a.actionId==='fast')?.outcome?.terminal,'completed');
      if(mode==='background')assert.ok(!slowInvocation,'slow provider must still be opening');
      else assert.equal(slowInvocation?.attemptId,slow.attemptId);
    }
    assert.equal(before.status,background?'waiting':mode==='failed-cancel'?'active':'finished');
    if(mode==='finished'||mode==='redelivery')assert.equal(store.ownsOperation(op),false);
    await remote.agent.notify(a.session.cancel,{sessionId:id});
    if(mode==='redelivery')await remote.agent.request(a.session.close,{sessionId:'unknown-session'});
    else await cancelled.promise;
    await remote.agent.notify(a.session.cancel,{sessionId:id});
    await remote.agent.request(a.session.close,{sessionId:'unknown-session'});
    assert.deepEqual(await store.load(op),before);
    assert.deepEqual(await store.load(peerId),peerBefore);
    assert.equal(fx.invocations.length,count);
    if(mode==='redelivery')assert.equal(calls.length,0);
    else assert.ok(errors.includes(mode==='failed-cancel'?'STORE_UNAVAILABLE':'STALE_CANCELLATION'));
    if(background){
      assert.equal(slowSignal.aborted,false,'stale Stop must not abort the slow provider');
      assert.deepEqual(fx.cancellations,[]);
      workerRelease.resolve();
      // Observe the authoritative committed outcome, not a late report.
      await workerDone.promise;
      const after=await store.load(op),worker=after.attempts.find(a=>a.actionId==='slow');
      assert.deepEqual(worker.outcome,slowOutcome.outcome);
      assert.equal(after.attempts.find(a=>a.actionId==='fast')?.outcome?.terminal,'completed','fast Worker must also complete');
      assert.equal(worker.outcome?.terminal,'completed','stale Stop must not suppress authorized Worker: '+JSON.stringify({outcome:worker.outcome,dispatchCertainty:worker.dispatchCertainty,signalAborted:slowSignal.aborted,signalReason:slowSignal.reason,respondErrors:fx.respondErrors.map(e=>({name:e.name,message:e.message,stack:e.stack})),calls,errors,context:slowInvocation?.context,operationId:op,revision:after.revision,attemptId:worker.attemptId}));
      assert.equal(worker.dispatchCertainty,'sent');
      assert.equal(worker.outcome.effect,'none');
      assert.equal(slowInvocation.attemptId,worker.attemptId);
      assert.deepEqual(fx.respondErrors,[]);
      assert.deepEqual(fx.cancellations,[]);
      assert.ok(slowOutcome.observations.some(o=>o.value==='slow done'));
      const captured=slowOutcome.observations.find(o=>o.ref===artifactRef);
      assert.equal(captured?.provenance?.sourceId,worker.attemptId);
      const artifact=captured?.artifact;
      assert.ok(artifact);
      const retained=await store.readArtifact(artifact,artifact.size,op);
      assert.equal(retained.kind,'available');
      assert.deepEqual(Buffer.from(retained.bytes),Buffer.from('stale stop retained artifact'));
      assert.equal(fx.invocations.filter(inv=>inv.kind==='delegate'&&inv.objective==='slow').length,1);
      assert.equal(after.events.filter(e=>e.kind==='operation.cancelled').length,0);
      assert.deepEqual(await store.load(peerId),peerBefore);
    }
    fail=false;providerRelease.resolve();release.resolve();
    const reply=await pending;
    const chunks=messages.slice(start).filter(m=>m.sessionId===id&&m.update.sessionUpdate==='agent_message_chunk').map(m=>m.update.content?.text);
    if(mode==='redelivery'){
      assert.equal(reply.stopReason,'cancelled');
      assert.ok(!chunks.includes('Direct answer'));
      assert.equal(acquisitions.length,acquired);
    }else{
      assert.equal(reply.stopReason,'end_turn');
      assert.ok(chunks.includes(background?'Scope?':'Direct answer'),'final response text was lost');
    }
    const saved=await store.load(op);
    assert.equal(saved.status,background?'waiting':'finished');
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,0);
    if(mode==='finished'||mode==='redelivery')assert.deepEqual(saved,before);
    const current=await journal(id);
    assert.equal(current.requests[0].requestId,identity.requests[0].requestId);
    assert.equal(current.requests[0].fingerprint,identity.requests[0].fingerprint);
    if(mode==='redelivery')assert.deepEqual(current,identity);
    if(mode==='failed-cancel')assert.ok(chunks.some(t=>t?.includes('Cancellation not confirmed')));
    await store.assertOperationIdle(op);
    peerRelease.resolve();assert.equal((await independent).stopReason,'end_turn');
    assert.equal((await send(id,'next','next')).stopReason,'end_turn');
  },{
    maxInvocations:8,maxConcurrentInvocations:4,
    extraCatalog:background?[{kind:'profile',value:slowProfile},{kind:'role',value:{id:'fixture-slow',instructions:'Fixture Worker',preferredProfiles:[slowProfile.profileId]}}]:undefined,
    authority:background?createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary',slowProfile.profileId]}):undefined,
    cleanup:()=>{fail=false;release.resolve();workerRelease.resolve();peerRelease.resolve();providerRelease.resolve();},
    wrapApi:api=>({
      async submit(...args){
        const result=await api.submit(...args);
        if(args[0].text==='work'&&mode!=='redelivery'){
          op=result.operation.operationId;
          return {...result,completion:result.completion.then(async state=>{
            if(mode!=='failed-cancel'){boundary.resolve();await release.promise;}
            return state;
          })};
        }
        return result;
      },
      async findRequest(...args){
        const result=await api.findRequest(...args);
        if(mode==='redelivery'&&armed&&result?.operationId===op){armed=false;boundary.resolve();await release.promise;}
        return result;
      },
      async cancel(...args){
        calls.push(args);
        try{return await api.cancel(...args);}
        catch(error){errors.push(error.code);cancelled.resolve();throw error;}
      }
    }),
    open:async(signal,profile)=>{
      if(background&&profile.profileId===slowProfile.profileId){
        slowSignal=signal;
        if(mode==='background'){workerOpen.resolve();await workerRelease.promise;}
      }
    },
    wrapStore:store=>({...store,async writeArtifact(bytes,maxBytes,id){
      if(mode==='background-artifact'&&id===op){workerOpen.resolve();await workerRelease.promise;}
      return store.writeArtifact(bytes,maxBytes,id);
    },async acquireOperation(id,...args){
      if(id===op)acquisitions.push(id);
      return store.acquireOperation(id,...args);
    },async commit(id,revision,next,payloads){
      if(fail&&id===op&&next.events.at(-1)?.kind==='operation.cancelled')return {kind:'unavailable'};
      const result=await store.commit(id,revision,next,payloads);
      const event=next.events.at(-1);
      if(background&&result.kind==='committed'&&id===op&&event?.kind==='attempt.outcome'&&next.attempts.some(a=>a.actionId==='slow'&&a.attemptId===event.outcome.attemptId)){
        slowOutcome=event;workerDone.resolve();
      }
      return result;
    }}),
    respond:async inv=>{
      const {final}=await import('../fixtures/application.js');
      if(inv.kind==='controller'&&await latestControllerText(inv)==='peer'){peerHeld.resolve(inv.operationId);await peerRelease.promise;return final(inv);}
      if(inv.kind==='controller'&&mode==='failed-cancel'&&await latestControllerText(inv)==='work'){providerHeld.resolve();await providerRelease.promise;return final(inv);}
      if(background&&inv.kind==='controller'&&await latestControllerText(inv)==='work'){
        if(++controllerCount===1){
          const additions=['fast','slow'].map(actionId=>({kind:'delegate',actionId,roleId:actionId==='slow'?'fixture-slow':'fixture-worker',profileId:actionId==='slow'?slowProfile.profileId:'primary',objective:actionId,expectedResult:'Result',contextRefs:[],dependsOn:[]}));
          return final(inv,{finalAssessment:undefined,additions,waitPolicy:{kind:'next_completion',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
        }
        return final(inv,{finalAssessment:undefined,clarification:{question:'Scope?'}});
      }
      if(inv.kind==='delegate'){
        if(background&&inv.actionId==='fast'&&mode!=='background')await workerOpen.promise;
        if(inv.actionId==='slow'){
          slowInvocation=inv;
          assert.equal(inv.profile.profileId,slowProfile.profileId);
          assert.equal(inv.signal,slowSignal);
          // In the open-boundary case all other Attempts in this Operation
          // have completed. An empty selected context is entirely legitimate.
          if(mode==='background')assert.deepEqual(inv.context,[]);
          if(mode==='background-invoke'){workerOpen.resolve();await workerRelease.promise;}
          inv.signal.throwIfAborted();
          artifactRef=await inv.contextAccess.captureArtifact(Buffer.from('stale stop retained artifact'));
          assert.ok(artifactRef,'authorized capture must return a ref');
          inv.signal.throwIfAborted();
        }
        return {dispatchCertainty:'sent',outcome:coreOutcome(inv.attemptId),output:inv.objective+' done'};
      }
      return final(inv);
    },
  });
});



// The question boundary intentionally prohibits new Worker reservations.
// Exercise a delayed Stop from the completed foreground on the next active
// continuation, when an authorized Worker genuinely waits for a slot.
test('C33-R1 stale foreground Stop preserves queued Worker on active continuation',{timeout:15000},async()=>{
  const peerHeld=Promise.withResolvers(),peerRelease=Promise.withResolvers(),firstHeld=Promise.withResolvers(),firstRelease=Promise.withResolvers(),queued=Promise.withResolvers();
  let op,controllers=0,heldAction,queuedSignal,artifactRef;
  await sessionCloseCase('C33R1-stale-queue',async({store,fx,send,create,journal,messages})=>{
    const id=await create(),peer=await create();
    const independent=send(peer,'peer','peer');independent.catch(()=>{});
    const peerId=await peerHeld.promise,peerBefore=await store.load(peerId);
    assert.equal((await send(id,'work','old')).stopReason,'end_turn');
    const old=(await journal(id)).operations[0],waiting=await store.load(old);
    assert.equal(waiting.status,'waiting');op=old;
    const pending=send(id,'answer','next');pending.catch(()=>{});
    const [runningAction,queuedAction]=await Promise.race([Promise.all([firstHeld.promise,queued.promise]),delay(4000).then(()=>assert.fail('queue barrier: '+JSON.stringify({controllers,invocations:fx.invocations.map(i=>[i.kind,i.actionId]),errors:fx.respondErrors.map(String)})))]);
    assert.notEqual(runningAction,queuedAction);
    const before=await store.load(op);
    assert.equal(before.status,'active');
    assert.ok(before.attempts.some(a=>a.actionId===runningAction&&a.status==='dispatched'));
    assert.ok(!before.attempts.some(a=>a.actionId===queuedAction));
    assert.ok(before.events.some(e=>e.kind==='action.deferred'&&e.actionId===queuedAction&&e.resource==='concurrency'));
    await assert.rejects(fx.api.cancel(op,'client',true,waiting.request.requestId),{code:'STALE_CANCELLATION'});
    assert.deepEqual(await store.load(op),before);
    assert.deepEqual(await store.load(peerId),peerBefore);
    assert.deepEqual(fx.cancellations,[]);
    firstRelease.resolve();
    assert.equal((await pending).stopReason,'end_turn');
    const after=await store.load(op),worker=after.attempts.find(a=>a.actionId===queuedAction);
    assert.equal(after.status,'finished');
    assert.equal(worker.outcome.terminal,'completed');assert.equal(worker.outcome.effect,'none');
    assert.equal(worker.dispatchCertainty,'sent');assert.ok(queuedSignal&&!queuedSignal.aborted);
    assert.equal(fx.invocations.filter(i=>i.actionId===queuedAction).length,1);
    assert.deepEqual(fx.cancellations,[]);assert.deepEqual(fx.respondErrors,[]);
    const observation=after.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===worker.attemptId).observations.find(o=>o.ref===artifactRef);
    assert.equal(observation.provenance.sourceId,worker.attemptId);
    const artifact=await store.readArtifact(observation.artifact,observation.artifact.size,op);
    assert.equal(artifact.kind,'available');assert.deepEqual(Buffer.from(artifact.bytes),Buffer.from('queued Worker artifact'));
    assert.deepEqual(await store.load(peerId),peerBefore);
    assert.ok(messages.some(m=>m.sessionId===id&&m.update.content?.text==='Direct answer'));
    await store.assertOperationIdle(op);
    peerRelease.resolve();assert.equal((await independent).stopReason,'end_turn');
  },{
    maxInvocations:8,maxConcurrentInvocations:2,
    cleanup:()=>{peerRelease.resolve();firstRelease.resolve();},
    wrapStore:store=>({...store,async commit(id,revision,next,...rest){
      const result=await store.commit(id,revision,next,...rest),e=next.events.at(-1);
      if(result.kind==='committed'&&id===op&&e?.kind==='action.deferred'&&['first','slow'].includes(e.actionId)&&e.resource==='concurrency')queued.resolve(e.actionId);
      return result;
    }}),
    async respond(inv){
      const {final}=await import('../fixtures/application.js');
      if(inv.kind==='controller'){
        if(await latestControllerText(inv)==='peer'){peerHeld.resolve(inv.operationId);await peerRelease.promise;return final(inv);}
        if(++controllers===1)return final(inv,{finalAssessment:undefined,clarification:{question:'Scope?'}});
        if(controllers===2){
          const additions=['first','slow'].map(actionId=>({kind:'delegate',actionId,roleId:'fixture-worker',profileId:'primary',
            objective:actionId,expectedResult:'Result',contextRefs:[],dependsOn:[]}));
          return final(inv,{finalAssessment:undefined,additions,waitPolicy:{kind:'all_requested',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
        }
        return final(inv);
      }
      // Both workers are equally authorized. The Store/Catalog I/O may
      // let either acquire the remaining slot first; hold that worker
      // and assert against the genuinely queued peer, not a guessed ID.
      assert.ok(['first','slow'].includes(inv.actionId));
      if(!heldAction){heldAction=inv.actionId;firstHeld.resolve(heldAction);await firstRelease.promise;}
      else{
        assert.notEqual(inv.actionId,heldAction);
        queuedSignal=inv.signal;inv.signal.throwIfAborted();
        artifactRef=await inv.contextAccess.captureArtifact(Buffer.from('queued Worker artifact'));
        assert.ok(artifactRef);inv.signal.throwIfAborted();
      }
      return {dispatchCertainty:'sent',outcome:coreOutcome(inv.attemptId),output:inv.objective+' done'};
    }
  });
});


for(const [display,enabled] of [['inline',false],['notices',true],['notices',false]])test('C33-R1 actual ACP final preserves separate uncertainty '+display+'/'+enabled,{timeout:15000},()=>withOwnedRun('C33R1-effect-'+display+'-'+enabled,async cwd=>{
  const config=await fixture(cwd);
  const host=launch(cwd,config,app=>app,['--presentation','compact','--progress-display',display]);
  const reader=createOperationStateStore(join(cwd,'state'));
  try{
    await host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:enabled?{session:{notices:{}}}:{}});
    const {sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]});
    const meta={roleOrchestrator:{requestId:'final-effect'}};
    assert.equal((await prompt(host.agent,sessionId,'c33r1-final-unknown',meta)).stopReason,'end_turn');
    const exact='Exact final 🧪\nNo Host rewrite';
    const updates=host.messages.map(m=>m.update);
    assert.deepEqual(updates.filter(u=>u.sessionUpdate==='agent_message_chunk'&&!u._meta?.roleOrchestratorSource).map(u=>u.content.text),[exact]);
    const technical=updates.filter(u=>u._meta?.roleOrchestratorSource?.actionId==='slow'&&u._meta.roleOrchestratorSource.eventName==='attempt.outcome');
    assert.equal(technical.length,display==='notices'&&!enabled?0:1);
    if(technical.length)assert.match(technical[0].title??technical[0].content.text,/effect=unknown/);
    const journal=JSON.parse(await readFile(join(cwd,'state','sessions-v2',sessionId,'journal.json'),'utf8'));
    await reader.open();
    const before=await reader.load(journal.operations[0]);
    assert.equal(before.status,'finished');assert.equal(before.assessment.answer,exact);
    assert.equal(before.attempts.length,4);
    assert.equal(before.attempts.find(a=>a.actionId==='slow').outcome.effect,'unknown');
    const start=host.messages.length;
    assert.equal((await prompt(host.agent,sessionId,'c33r1-final-unknown',meta)).stopReason,'end_turn');
    assert.deepEqual(await reader.load(before.operationId),before);
    const replay=host.messages.slice(start).map(m=>m.update);
    assert.deepEqual(replay.filter(u=>u.sessionUpdate==='agent_message_chunk'&&!u._meta?.roleOrchestratorSource).map(u=>u.content.text),[exact]);
    assert.ok(!replay.some(u=>u.sessionUpdate==='notice'&&u._meta?.roleOrchestratorSource?.actionId==='slow'));
  }finally{await reader.close();await host.close();}
}));

for(const mode of ['inline','notices','unsupported'])test('C34R3 publication is visible before native completion and replays once: '+mode,{timeout:15000},()=>withOwnedRun('C34R3-acp-'+mode,async cwd=>{
  const config=await fixture(cwd,{profiles:{primary:{provider:'test',model:'fixture'},worker:{provider:'test',model:'fixture'}}});
  const flags=mode==='inline'?[]:['--progress-display','notices'];
  const initialize=host=>host.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:mode==='notices'?{session:{notices:{}}}:{}});
  const host=launch(cwd,config,app=>app,flags);
  const notes=updates=>updates.filter(x=>['r3-controller','r3-worker'].includes(x._meta?.roleOrchestratorSource?.findingId));
  let sessionId,ended=false;
  try{
    await initialize(host);
    ({sessionId}=await host.agent.request(a.session.new,{cwd,mcpServers:[]}));
    const pending=prompt(host.agent,sessionId,'r3-publish').finally(()=>{ended=true;});
    for(const id of ['r3-controller','r3-worker']){
      const deadline=Date.now()+5000;
      while(!host.messages.some(({update})=>mode==='unsupported'
        ?update.content?.text?.includes('R3 continues '+id)
        :update._meta?.roleOrchestratorSource?.findingId===id)){
        assert.ok(!ended,'native turn ended before publication visibility');
        assert.ok(Date.now()<deadline,'publication/activity did not reach ACP');
        await delay(10);
      }
      assert.equal(ended,false);
      await writeFile(join(cwd,id+'.release'),'');
    }
    assert.equal((await pending).stopReason,'end_turn');
    const updates=host.messages.map(x=>x.update);
    const published=notes(updates);
    assert.deepEqual(published.map(x=>x._meta.roleOrchestratorSource.findingId),mode==='unsupported'?[]:['r3-controller','r3-worker']);
    for(const entry of published){
      const id=entry._meta.roleOrchestratorSource.findingId;
      assert.match(entry.content?.text??entry.description,id==='r3-controller'?/primary/:/worker/);
      assert.match(entry.content?.text??entry.description,new RegExp('R3 durable '+id));
    }
    assert.equal(updates.filter(x=>x.content?.text==='R3 final').length,1);
    assert.ok(!JSON.stringify(updates).includes('R3 rejected body'));
  }finally{for(const id of ['r3-controller','r3-worker'])await writeFile(join(cwd,id+'.release'),'');await host.close();}
  // Unsupported live presentation is not permission to lose durable knowledge.
  const reader=createOperationStateStore(join(cwd,'state'));await reader.open();
  try{
    const entries=await reader.list();
    assert.equal(entries.length,1);
    const state=entries[0];
    assert.equal(state.status,'finished');
    assert.deepEqual(state.events.filter(e=>e.kind==='findings.published').flatMap(e=>e.findings.map(f=>f.findingId)),['r3-controller','r3-worker']);
  }finally{await reader.close();}
  const reopened=launch(cwd,config,app=>app,flags);
  try{
    await initialize(reopened);
    await reopened.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
    const updates=reopened.messages.map(x=>x.update);
    assert.deepEqual(notes(updates).map(x=>x._meta.roleOrchestratorSource.findingId),mode==='inline'?['r3-controller','r3-worker']:[]);
    assert.equal(updates.filter(x=>x.content?.text==='R3 final').length,1);
  }finally{await reopened.close();}
}));

for(const technical of [false,true])test('C35-R1 pending ACP continuation cannot cross a newer cancellation event in the same generation: '+(technical?'technical':'question'),{timeout:15000},async()=>{
  const held=Promise.withResolvers(),released=Promise.withResolvers();
  let armed=false;
  await sessionCloseCase('C35R1-pending-cancellation',async({store,fx,send,create,journal})=>{
    const id=await create();
    assert.equal((await send(id,'clarify','initial')).stopReason,technical?'refusal':'end_turn');
    const op=(await journal(id)).operations[0],before=await store.load(op);
    assert.equal(before.status,'waiting');
    armed=true;
    const pending=send(id,'answer','pending');pending.catch(()=>{});
    await held.promise;
    const saved=(await journal(id)).requests.at(-1);
    assert.equal(saved.targetGeneration,before.generation);assert.equal(saved.targetCancellationId,null);
    await fx.api.cancel(op,'user');
    const stopped=await store.load(op);
    assert.equal(stopped.generation,before.generation);assert.equal(stopped.status,'cancelled');
    released.resolve();
    await assert.rejects(pending,e=>e.data?.code==='STORE_CONFLICT');
    assert.equal(fx.invocations.length,1);
    await assert.rejects(send(id,'answer','pending'),e=>e.data?.code==='STORE_CONFLICT');
    assert.equal((await send(id,'new task','fresh')).stopReason,'end_turn');
    const after=await store.load(op);assert.equal(after.status,'finished');
    assert.equal(after.events.filter(e=>e.kind==='operation.continued').length,1);
    assert.equal((await send(id,'new task','fresh')).stopReason,'end_turn');
    assert.equal(fx.invocations.length,2);
  },{
    cleanup:()=>released.resolve(),
    wrapApi:api=>({async resume(...args){if(armed){armed=false;held.resolve();await released.promise;}return api.resume(...args);}}),
    respond:(inv,count)=>import('../fixtures/application.js').then(({final})=>count===1?(technical?{dispatchCertainty:'unknown',outcome:coreOutcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})}:final(inv,{finalAssessment:undefined,clarification:{question:'Scope?'}})):final(inv)),
  });
});

for(const mode of ['legacy-valid','legacy-cancelled','missing','unavailable'])test('C35-R2 pending ACP identity: '+mode,{timeout:15000},async()=>{
  let fail=false,unavailable=false,operationId;
  await sessionCloseCase('C35R2-pending-'+mode,async({directory,store,fx,send,create,journal})=>{
    const id=await create(),path=join(directory,'sessions-v2',id,'journal.json');
    assert.equal((await send(id,'clarify','initial')).stopReason,'end_turn');
    operationId=(await journal(id)).operations[0];const waiting=await store.load(operationId);
    assert.equal(waiting.waiting.kind,'question');
    fail=true;await assert.rejects(send(id,'answer','pending'));
    const record=await journal(id),pending=record.requests.find(r=>r.requestId==='pending');
    assert.equal(pending.targetOperationId,operationId);
    if(mode.startsWith('legacy')){
      delete pending.targetGeneration;delete pending.targetCancellationId;
      await writeFile(path,JSON.stringify(record));
    }
    if(mode==='legacy-valid'){
      assert.equal((await send(id,'answer','pending')).stopReason,'end_turn');
      const accepted=await store.load(operationId);
      assert.equal(accepted.status,'finished');
      assert.equal(accepted.events.filter(e=>e.kind==='operation.continued').length,1);
      assert.equal((await send(id,'answer','pending')).stopReason,'end_turn');
      assert.deepEqual(await store.load(operationId),accepted);assert.equal(fx.invocations.length,2);
    }else{
      if(mode==='legacy-cancelled')await fx.api.cancel(operationId,'user');
      else unavailable=true;
      const before=await store.load(operationId),journalBefore=await journal(id);
      if(mode==='legacy-cancelled')await assert.rejects(send(id,'answer','pending'),e=>e.data?.code==='STORE_CONFLICT');
      else if(mode==='missing')await assert.rejects(send(id,'answer','pending'),/Pending continuation target is unavailable/);
      else await assert.rejects(send(id,'answer','pending'));
      unavailable=false;
      assert.deepEqual(await store.load(operationId),before);
      assert.deepEqual((await journal(id)).operations,journalBefore.operations);
      assert.equal(fx.invocations.length,1);
      assert.equal((await journal(id)).requests.find(r=>r.requestId==='pending').operationId,undefined);
    }
  },{
    wrapApi:api=>({
      async resume(...args){if(fail){fail=false;throw Error('fixture admission failure');}return api.resume(...args);},
      async inspect(id){if(unavailable&&id===operationId){if(mode==='missing')return undefined;throw Error('fixture unavailable target');}return api.inspect(id);},
    }),
    respond:(inv,count)=>import('../fixtures/application.js').then(({final})=>count===1?final(inv,{finalAssessment:undefined,clarification:{question:'Scope?'}}):final(inv)),
  });
});

test('C35-R2 pending ACP question survives independent Worker publication and terminal observations',{timeout:15000},async()=>{
  const background=Promise.withResolvers(),workerStarted=Promise.withResolvers(),pendingEntered=Promise.withResolvers(),pendingRelease=Promise.withResolvers(),workerCommitted=Promise.withResolvers();
  let armed=false,turn=0,workerAttempt;
  await sessionCloseCase('C35R2-pending-independent',async({store,fx,send,create,journal})=>{
    const id=await create();
    assert.equal((await send(id,'initial','initial')).stopReason,'end_turn');
    const op=(await journal(id)).operations[0],before=await store.load(op);
    assert.equal(before.waiting.kind,'question');
    armed=true;
    const answer=send(id,'answer','pending');answer.catch(()=>{});
    await pendingEntered.promise;
    const identity=(await journal(id)).requests.at(-1);
    assert.equal(identity.targetGeneration,before.generation);assert.equal(identity.targetCancellationId,null);
    background.resolve();await workerCommitted.promise;
    const after=await store.load(op);
    assert.ok(after.revision>before.revision);assert.equal(after.generation,before.generation);
    assert.ok(after.events.some(e=>e.kind==='findings.published'&&e.attemptId===workerAttempt));
    assert.ok(after.events.some(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===workerAttempt&&e.observations?.length));
    pendingRelease.resolve();
    assert.equal((await answer).stopReason,'end_turn');
    const completed=await store.load(op);assert.equal(completed.status,'finished');
    assert.equal(completed.events.filter(e=>e.kind==='operation.continued').length,1);
    assert.equal((await send(id,'answer','pending')).stopReason,'end_turn');
    assert.deepEqual(await store.load(op),completed);
    assert.equal(fx.invocations.length,5);assert.deepEqual(fx.respondErrors,[]);
  },{
    maxInvocations:8,maxConcurrentInvocations:3,
    cleanup(){background.resolve();workerStarted.resolve();pendingRelease.resolve();workerCommitted.resolve();},
    wrapApi:api=>({async resume(...args){if(armed){armed=false;pendingEntered.resolve();await pendingRelease.promise;}return api.resume(...args);}}),
    wrapStore:store=>({...store,async commit(id,revision,next,...rest){
      const result=await store.commit(id,revision,next,...rest);
      const event=next.events.at(-1);
      if(result.kind==='committed'&&event?.kind==='attempt.outcome'&&event.outcome.attemptId===workerAttempt)workerCommitted.resolve();
      return result;
    }}),
    async respond(inv,_count,observe){
      const {final}=await import('../fixtures/application.js');
      if(inv.kind==='delegate'){
        if(inv.actionId==='fast')await workerStarted.promise;
        else{
          workerAttempt=inv.attemptId;workerStarted.resolve();await background.promise;
          const ref=observe({ref:'worker-evidence',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'Observed'});
          assert.equal((await inv.publishFindings({findings:[{findingId:'independent',subject:'fixture',claim:'Worker found evidence',supports:[ref]}]})).kind,'committed');
          observe({ref:'worker-terminal',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'Terminal evidence'});
        }
        return {dispatchCertainty:'sent',outcome:coreOutcome(inv.attemptId),output:'worker'};
      }
      if(++turn===1)return final(inv,{finalAssessment:undefined,
        additions:['fast','background'].map(actionId=>({actionId,kind:'delegate',roleId:'fixture-worker',profileId:'primary',objective:actionId,expectedResult:'report',contextRefs:[],dependsOn:[]})),
        waitPolicy:{kind:'next_completion',targets:['fast','background'].map(id=>({kind:'action',id}))}});
      if(turn===2)return final(inv,{finalAssessment:undefined,clarification:{question:'Proceed?'}});
      return final(inv);
    },
  });
});

test('C35-R2 pending ACP question survives a delayed original Worker receipt and detach',{timeout:15000},async()=>{
  const ready=Promise.withResolvers(),reply=Promise.withResolvers(),closing=Promise.withResolvers(),grace=Promise.withResolvers(),
    detached=Promise.withResolvers(),pendingEntered=Promise.withResolvers(),pendingRelease=Promise.withResolvers(),lateCommitted=Promise.withResolvers();
  let deadline,holding=false,holdClose=false,original,turn=0,armed=false;
  await sessionCloseCase('C35R2-pending-late',async({store,fx,send,create,journal})=>{
    const id=await create(),initial=send(id,'start','initial');initial.catch(()=>{});
    await ready.promise;deadline();await closing.promise;(await grace.promise)();holding=false;
    assert.equal((await initial).stopReason,'end_turn');
    const op=(await journal(id)).operations[0],before=await store.load(op);
    assert.equal(before.waiting.kind,'question');
    assert.equal(before.attempts.find(a=>a.attemptId===original).outcome.effect,'unknown');
    armed=true;
    const pending=send(id,'answer','pending');pending.catch(()=>{});
    await pendingEntered.promise;
    const identity=(await journal(id)).requests.at(-1);
    assert.equal(identity.targetGeneration,before.generation);assert.equal(identity.targetCancellationId,null);
    reply.resolve();await lateCommitted.promise;detached.resolve();
    const after=await store.load(op);
    assert.ok(after.revision>before.revision);assert.equal(after.generation,before.generation);
    assert.ok(after.events.some(e=>e.kind==='attempt.outcome'&&e.late&&e.outcome.attemptId===original&&e.outcome.effect==='confirmed'));
    pendingRelease.resolve();
    assert.equal((await pending).stopReason,'end_turn');
    const completed=await store.load(op);assert.equal(completed.status,'finished');
    assert.equal(completed.events.filter(e=>e.kind==='operation.continued').length,1);
    assert.equal((await send(id,'answer','pending')).stopReason,'end_turn');
    assert.equal(fx.invocations.length,4);assert.deepEqual(fx.respondErrors,[]);
  },{
    maxInvocations:8,maxConcurrentInvocations:3,invocationTimeoutMs:10000,
    schedule(ms,callback){if(ms===2000){if(holding)grace.resolve(callback);}else deadline=callback;return()=>{};},
    providerClose(){if(holdClose){holdClose=false;closing.resolve();return detached.promise;}},
    cleanup(){ready.resolve();reply.resolve();detached.resolve();pendingRelease.resolve();lateCommitted.resolve();},
    wrapApi:api=>({async resume(...args){if(armed){armed=false;pendingEntered.resolve();await pendingRelease.promise;}return api.resume(...args);}}),
    wrapStore:store=>({...store,async commit(id,revision,next,...rest){
      const result=await store.commit(id,revision,next,...rest),e=next.events.at(-1);
      if(result.kind==='committed'&&e?.kind==='attempt.outcome'&&e.late&&e.outcome.attemptId===original&&e.outcome.effect==='confirmed')lateCommitted.resolve();
      return result;
    }}),
    async respond(inv,_n,observe){
      const {final}=await import('../fixtures/application.js');
      if(inv.kind==='delegate'){
        original=inv.attemptId;holding=true;holdClose=true;ready.resolve();await reply.promise;
        observe({ref:'late-native',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'Late evidence'});
        return {dispatchCertainty:'sent',outcome:coreOutcome(original,{effect:'confirmed'})};
      }
      if(++turn===1)return final(inv,{finalAssessment:undefined,
        additions:[{actionId:'original',kind:'delegate',roleId:'fixture-worker',profileId:'primary',objective:'Original Worker',expectedResult:'report',contextRefs:[],dependsOn:[]}],
        waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'original'}]}});
      if(turn===2)return final(inv,{finalAssessment:undefined,clarification:{question:'Proceed?'}});
      return final(inv);
    },
  });
});

test('C35-R8 session/load renders accepted user payload while its writer closes',{timeout:30000},()=>
  withOwnedRun('C35R8-user-payload-release',async cwd=>{
    const {default:fs}=await import('node:fs');
    const {syncBuiltinESMExports}=await import('node:module');
    const {openRuntime}=await import('../../src/main/runtime.js');
    const {renderOrderedTurn}=await import('../../src/adapters/acp/input.js');
    const {serveAcp}=await import('../../src/hosts/acp.js');
    const {userAttachments}=await import('../../src/application/user-content.js');
    const agentPath=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
    const config=await fixture(cwd,{
      providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[agentPath,'controller']}}},
      plugins:[],storage:{directory:'state',artifactRetention:{maxAgeMs:0,maxBytes:0}},
    });
    const directory=join(cwd,'state'), closing=Promise.withResolvers(), proceed=Promise.withResolvers();
    const runtime=await openRuntime({configuration:await readFile(config,'utf8'),stateDirectory:directory,configurationDirectory:cwd});
    const original=fs.promises.open;
    const links=[];
    async function connect(){
      const channel=new TransformStream(), input=new TransformStream(), messages=[];
      const host=serveAcp(runtime.api,directory,ndJsonStream(channel.writable,input.readable),
        'compact','inline',(id,turn,signal,onOmitted)=>
          renderOrderedTurn(turn,ref=>runtime.api.readUserPayload(id,ref),undefined,signal,onOmitted),await runtime.api.inputCapabilities());
      const remote=client().onNotification(c.session.update,({params})=>messages.push(params.update))
        .connect(ndJsonStream(input.writable,channel.readable));
      links.push({host,remote});
      await initialize(remote.agent);
      return {agent:remote.agent,messages};
    }
    let pending;
    try{
      let arm=true;
      const io={opens:0,closes:0,reads:0,bytesRead:0};
      fs.promises.open=async(file,...args)=>{
        const handle=await original(file,...args);
        const path=String(file);
        if(/^operations-v2\/[a-f0-9]{64}\/artifact-[a-f0-9]{64}\.blob$/u.test(path.slice(directory.length+1))&&args[0]==='r'){
          io.opens++;
          const read=handle.read.bind(handle),close=handle.close.bind(handle);
          handle.read=async(...parameters)=>{
            const result=await read(...parameters);
            io.reads++;
            io.bytesRead+=result.bytesRead;
            return result;
          };
          handle.close=async()=>{await close();io.closes++;};
        }
        if(arm&&/^operations-v2\/[a-f0-9]{64}$/u.test(path.slice(directory.length+1))){
          const close=handle.close.bind(handle);
          handle.close=async()=>{
            if(arm){
              arm=false;
              closing.resolve();
              await proceed.promise;
            }
            await close();
          };
        }
        return handle;
      };
      syncBuiltinESMExports();
      const first=await connect();
      const {sessionId}=await first.agent.request(a.session.new,{cwd,mcpServers:[]});
      const bytes=Buffer.from([1,2,3,4]);
      const blocks=[{type:'text',text:'before'},{type:'image',mimeType:'image/png',data:bytes.toString('base64')},{type:'text',text:'after'}];
      pending=first.agent.request(a.session.prompt,{sessionId,prompt:blocks,_meta:{roleOrchestrator:{requestId:'image'}}});
      void pending.catch(()=>{});
      await Promise.race([closing.promise,pending.then(()=>assert.fail('Expected held operation close'))]);
      const journalPath=join(directory,'sessions-v2',sessionId,'journal.json');
      const journal=await readFile(journalPath,'utf8');
      const id=JSON.parse(journal).requests[0].operationId;
      const snapshot=await runtime.api.inspect(id);
      assert.equal(snapshot.status,'finished',JSON.stringify(snapshot.waiting));
      const image=userAttachments(snapshot).find(item=>item.kind==='image');
      assert.ok(image?.payload);
      const sample=async phase=>{
        const before={...io};
        const [result]=await Promise.allSettled([runtime.api.readUserPayload(id,image.ref)]);
        const available=result.status==='fulfilled'&&Buffer.isBuffer(result.value);
        if(process.env.RO_C35R8_MEASURE)console.log('C35R8_USER_PAYLOAD '+JSON.stringify({
          phase,available,payloadBytes:available?result.value.length:0,
          opens:io.opens-before.opens,closes:io.closes-before.closes,
          reads:io.reads-before.reads,bytesRead:io.bytesRead-before.bytesRead,
        }));
        assert.equal(io.opens-before.opens,io.closes-before.closes);
        return result;
      };
      const held=await sample('user payload held release');
      const second=await connect();
      const [replay]=await Promise.allSettled([second.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]})]);
      const journalDuringRelease=await readFile(journalPath,'utf8');
      proceed.resolve();
      assert.equal((await pending).stopReason,'end_turn');
      assert.deepEqual(await sample('user payload after release'),{status:'fulfilled',value:bytes});
      assert.deepEqual(held,{status:'fulfilled',value:bytes});
      assert.equal(replay.status,'fulfilled');
      assert.deepEqual(second.messages.filter(item=>item.sessionUpdate==='user_message_chunk').map(item=>item.content),blocks);
      assert.equal(journalDuringRelease,journal);
    }finally{
      proceed.resolve();
      fs.promises.open=original;
      syncBuiltinESMExports();
      await Promise.allSettled([pending]);
      for(const {host,remote} of links){remote.close();host.connection.close();}
      await Promise.all(links.map(({host})=>host.drain()));
      await runtime.close();
    }
  }));

for (const [stop, closeMode, restart, restoreMethod = 'resume'] of [
  ['none','normal',false], ['controller','normal',false], ['worker','normal',false],
  ['controller','normal',true], ['controller','reject',true], ['close','hold',false],
  ['restored','normal',false,'resume'], ['restored','normal',true,'load'],
]) {
  test('C36R3-T31/T32/T33/T37/T41 Controller session survives an addressed Stop: ' + [stop,closeMode,restart?'restart':'same process',restoreMethod].join(', '),{timeout:15_000},() =>
    withOwnedRun('c36r3-stop',async cwd => {
      const trace = join(cwd,'inner.jsonl');
      const config = await fixture(cwd,{
        plugins:[],
        providers:{test:{adapter:'acp',controllerIntent:'text',launch:{command:process.execPath,args:[
          fileURLToPath(new URL('../fixtures/c36r3-stop-agent.js',import.meta.url)),trace,closeMode,restoreMethod,
        ]}}},
      });
      let host = launch(cwd,config);
      try {
        await initialize(host.agent);
        const {sessionId} = await host.agent.request(a.session.new,{cwd,mcpServers:[]});
        if (stop==='restored') assert.equal((await prompt(host.agent,sessionId,'Answer first')).stopReason,'end_turn');
        const first = prompt(host.agent,sessionId,
          stop==='restored'?'Stop this restored prompt':stop==='controller'?'hold-current-prompt':
            stop==='worker'?'assign-held-worker':'Answer first');
        first.catch(()=>{});
        if (stop!=='none') {
          // Observe the peer boundary rather than depend on whether the
          // outer client renders Worker progress.
          const entered = async () => {
            const changes = watch(cwd,{signal:AbortSignal.timeout(5000)});
            try {
              for (;;) {
                const log = await readFile(trace,'utf8').catch(error => {
                  if(error.code!=='ENOENT') throw error;
                  return '';
                });
                if (log.split('\n').filter(line=>line.includes('"method":"ready_to_cancel"')).length) return;
                await changes.next();
              }
            } finally { await changes.return(); }
          };
          await Promise.race([entered(),first.then(result=>{assert.fail('Turn ended before Stop: '+result.stopReason);})]);
          await host.agent.notify(a.session.cancel,{sessionId});
          if (stop==='close') {
            // The close grace is intentionally short. Synchronize release
            // with the persisted Stop so it cannot race ahead of cancellation.
            for (;;) {
              const [path] = await snapshotFiles(join(cwd,'state'));
              const saved = JSON.parse(await readFile(join(cwd,'state',path),'utf8'));
              if (saved.status==='cancelled') break;
              await delay(5);
            }
            await writeFile(trace+'.release','');
          }
        }
        assert.equal((await first).stopReason,stop==='none'?'end_turn':'cancelled');
        const before = (await snapshotFiles(join(cwd,'state')));
        assert.equal(before.length,1);
        if (restart) {
          await host.close();
          host = launch(cwd,config);
          await initialize(host.agent);
          await host.agent.request(a.session.load,{sessionId,cwd,mcpServers:[]});
        }
        assert.equal((await prompt(host.agent,sessionId,'Answer follow-up')).stopReason,'end_turn');
        assert.deepEqual(await snapshotFiles(join(cwd,'state')),before);
        const calls = (await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
        const nativeId = calls[0].sessionId;
        const openingCalls = stop==='restored' ? ['new','prompt','close',restoreMethod] : ['new'];
        assert.deepEqual(calls.filter(call=>call.sessionId===nativeId && call.method!=='ready_to_cancel').map(call=>call.method),
          [...openingCalls,'prompt',...(stop==='controller'||stop==='restored'?['cancel']:[]),
            ...(closeMode==='reject'?['close_rejected']:['close',restoreMethod,'prompt','close'])]);
        assert.deepEqual(calls.filter(call=>call.sessionId!==nativeId && call.method!=='ready_to_cancel').map(call=>call.method),
          stop==='worker'?['new','prompt','cancel','close']:closeMode==='reject'?['new','prompt','close']:[]);
        const saved = JSON.parse(await readFile(join(cwd,'state',before[0]),'utf8'));
        if (stop==='controller' || stop==='close' || stop==='restored') {
          const firstAttempt = saved.attempts[stop==='restored'?1:0];
          assert.equal(firstAttempt.outcome.terminal,stop==='close'?'completed':'cancelled');
          assert.equal(firstAttempt.outcome.effect,'unknown');
          assert.ok(!saved.events.some(event=>event.kind==='controller.responded'&&event.attemptId===firstAttempt.attemptId));
        }
      } finally { await host.close(); }
    }));
}

test('C36R3-T34 two Stops during ACP initialization retain the untouched Controller session',{timeout:15_000},() =>
  withOwnedRun('c36r3-early-stop',async cwd => {
    const trace = join(cwd,'inner.jsonl');
    const config = await fixture(cwd,{
      plugins:[],
      providers:{test:{adapter:'acp',controllerIntent:'text',launch:{command:process.execPath,args:[
        fileURLToPath(new URL('../fixtures/c36r3-stop-agent.js',import.meta.url)),trace,'early',
      ]}}},
    });
    const host = launch(cwd,config);
    try {
      await initialize(host.agent);
      const {sessionId} = await host.agent.request(a.session.new,{cwd,mcpServers:[]});
      assert.equal((await prompt(host.agent,sessionId,'Answer first')).stopReason,'end_turn');
      await writeFile(trace+'.hold-init','');
      for (const count of [1,2]) {
        const turn = prompt(host.agent,sessionId,'Stop before native attachment '+count);
        turn.catch(()=>{});
        const changes = watch(cwd,{signal:AbortSignal.timeout(5000)});
        try {
          while ((await readFile(trace,'utf8')).split('initialize_held').length <= count) {
            await Promise.race([changes.next(),turn.then(()=>assert.fail('Turn ended before initialization barrier'))]);
          }
        } finally { await changes.return(); }
        await host.agent.notify(a.session.cancel,{sessionId});
        assert.equal((await turn).stopReason,'cancelled');
      }
      await rm(trace+'.hold-init');
      assert.equal((await prompt(host.agent,sessionId,'Answer follow-up')).stopReason,'end_turn');
      const calls = (await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
      assert.deepEqual(calls.map(call=>call.method),
        ['new','prompt','close','initialize_held','initialize_held','resume','prompt','close']);
      assert.equal(calls[5].sessionId,calls[0].sessionId);
    } finally { await host.close(); }
  }));
