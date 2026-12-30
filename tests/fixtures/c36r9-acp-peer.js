import assert from 'node:assert/strict';
import { appendFile, readFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { agent, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';

const [trace, scenario, busyVariant] = process.argv.slice(2);
const {agent: native, client: host} = methods;
const seen = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const record = (method, fields = {}) => appendFile(trace, JSON.stringify({method, ...fields}) + '\n');
const hasOwner = ['owner-resume', 'owner-load'].includes(scenario);
const lostReplacement = ['lost-replacement', 'lost-replacement-no-method'].includes(busyVariant);
const contended = hasOwner || scenario === 'store-busy';
const loadOnly = ['only-load', 'hold-load', 'hold-effort-load', 'old-effort-load', 'owner-load', 'r12-load', 'r13-load'].includes(scenario);
const closeCases = ['hold-close', 'close-refused', 'close-missing', 'close-resource', 'close-wrong-session',
  'close-unscoped', 'close-disconnect', 'close-mixed'];
const settingsCases = ['settings', 'reroute-approval', 'old-approval', 'old-collaboration', 'reject-approval'];
let sessionId;
let model = 'first';
let effort = 'low';
let collaboration = 'direct';
let approval = false;
let url;
let abandonedUrl;
let abandonedSession;
const choices = values => values.map(value => ({name: value, value}));
function options() {
  return [{id: 'selection', name: 'Model', category: 'model', type: 'select',
    currentValue: model, options: choices((scenario === 'old-model' || closeCases.includes(scenario) || (scenario.startsWith('r12-') && busyVariant === 'local') || (scenario.startsWith('r13-') && busyVariant === 'local')) && sessionId === 'A'
      ? ['first'] : ['first', 'second'])},
  ...scenario === 'no-effort' || (['old-effort', 'old-effort-load'].includes(scenario) && restored && sessionId === 'A') ? [] :
    [{id: 'effort', name: 'Effort', category: 'thought_level', type: 'select',
    currentValue: effort, options: choices(scenario === 'effort-low-only' && sessionId === 'A' ? ['low'] : ['low', 'high'])}],
  ...settingsCases.includes(scenario) && !(scenario === 'old-collaboration' && sessionId === 'A')
    ? [{id: 'collaboration', name: 'Collaboration', type: 'select', currentValue: collaboration, options: choices(['direct', 'plan'])}] : [],
  ...settingsCases.includes(scenario) && !(scenario === 'old-approval' && sessionId === 'A')
    ? [{id: 'approval', name: 'Approval', type: 'boolean', currentValue: approval}] : []];
}
const tool = (toolCallId, title) => ({sessionUpdate: 'tool_call', toolCallId, title, status: 'completed'});
async function bridgeCall(endpoint, name) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: {}}}),
  });
  return (await response.json()).error?.code;
}
function sessionInput(params) {
  url = params.mcpServers[0]?.url;
}

async function rejectBusy(id) {
  if (!contended) return;
  const rows = await seen();
  if (rows.some(row => row.method === 'owner-active' && row.sessionId === id) &&
      !rows.some(row => row.method === 'owner-finished' && row.sessionId === id)) {
    if (busyVariant === 'stderr') console.error('Restore currently unavailable');
    if (rows.filter(row => row.method === 'resume').length === 2) {
      if (lostReplacement) throw RequestError.sessionNotFound(id);
      if (busyVariant === 'disconnect') process.exit(3);
      if (busyVariant === 'wrong-id') return;
      if (['stop', 'deadline'].includes(busyVariant)) {
        await record('restore-held');
        return new Promise(() => {});
      }
    }
    throw new RequestError(-32145, 'restore refused', {sessionId: id, reason: 'session_busy', active: true});
  }
}

agent()
  .onRequest(native.initialize, async ({params}) => {
    if (busyVariant === 'initialize-disconnect' && (await seen()).filter(row => row.method === 'initialize').length === 2) {
      await record('initialize');
      process.exit(3);
    }
    await record('initialize');
    const initializations = (await seen()).filter(row => row.method === 'initialize').length;
    const dropsMethod = (scenario.startsWith('r13-') && busyVariant === 'no-method-b' && initializations > 1) ||
      (busyVariant === 'method-absent' && initializations === 3) ||
      (busyVariant === 'lost-replacement-no-method' && initializations >= 4);
    if (settingsCases.includes(scenario)) {
      assert.deepEqual(params.clientCapabilities.session?.configOptions?.boolean, {});
    }
    return {protocolVersion: 1, agentCapabilities: {
      promptCapabilities: {image: true, audio: true, embeddedContext: true},
      loadSession: (loadOnly && !dropsMethod) || ['unavailable-load', 'regained-resume'].includes(scenario),
      sessionCapabilities: {
        ...(!loadOnly && !dropsMethod && !['none', 'no-close'].includes(scenario) && {resume: {}}),
        ...scenario !== 'no-close' && {close: {}},
      },
      ...scenario === 'isolate' && {mcpCapabilities: {http: true}},
    }};
  })
  .onRequest(native.session.new, async ({params}) => {
    const starts = (await seen()).filter(row => row.method === 'new').length;
    sessionId = starts === 0 ? 'A' : (lostReplacement || scenario.startsWith('r13-')) && starts > 1 ? 'C' : 'B';
    if (scenario === 'r13-oversized' && starts === (busyVariant.startsWith('first-') ? 0 : 1)) {
      sessionId = 'X'.repeat(4097 - Buffer.byteLength(JSON.stringify([params.cwd, ''])));
    }
    sessionInput(params);
    await record('new', {sessionId});
    if (lostReplacement && starts === 1) process.exit(3);
    if (scenario === 'new-fails' && sessionId === 'B') throw RequestError.authRequired();
    if (scenario === 'hold-new' && sessionId === 'B') return new Promise(() => {});
    if (scenario === 'isolate' && sessionId === 'B') {
      assert.notEqual(url, abandonedUrl);
      assert.equal(await bridgeCall(url, 'context_list'), -32000);
      await assert.rejects(bridgeCall(abandonedUrl, 'context_list'));
    }
    model = 'first';
    effort = 'low';
    restored = false;
    return {sessionId, configOptions: options()};
  })
  .onRequest(native.session.resume, async ({params}) => {
    const id = params.sessionId;
    sessionId = id;
    restored = true;
    sessionInput(params);
    await record('resume', {sessionId: id});
    if (scenario.startsWith('r13-') && id === 'A' && !['local', 'recover-a'].includes(busyVariant)) throw RequestError.sessionNotFound(id);
    if (scenario.startsWith('r13-') && id === 'B' && busyVariant === 'missing-b') throw RequestError.sessionNotFound(id);
    if (scenario.startsWith('r13-') && id === 'B' && busyVariant === 'busy-b') throw new RequestError(-32145, 'busy');
    await rejectBusy(id);
    if (scenario === 'hold-resume') return new Promise(() => {});
    if (scenario === 'disconnect-resume') process.exit(3);
    if (['unavailable-load', 'unavailable'].includes(scenario) || (scenario === 'regained-resume' && id === 'A')) throw RequestError.methodNotFound(native.session.resume);
    if (id === 'A' && ['missing', 'new-fails', 'hold-new', 'hold-new-setting', 'isolate', 'store-switch'].includes(scenario)) {
      if (scenario === 'isolate') {
        assert.equal(await bridgeCall(url, 'context_list'), -32000);
        abandonedUrl = url;
        abandonedSession = id;
      }
      throw RequestError.sessionNotFound(id);
    }
    if (scenario === 'resource') throw RequestError.resourceNotFound('file:///missing-resource');
    if (scenario === 'wrong-id') throw RequestError.sessionNotFound('different');
    if (scenario === 'auth') throw RequestError.authRequired({sessionId: id});
    if (scenario === 'global') throw new RequestError(-32603, 'unstructured');
    if (scenario === 'busy') throw new RequestError(-32002, 'unknown scope');
    if (scenario === 'scoped-invalid') throw new RequestError(-32600, 'unstructured', {sessionId: id});
    if (scenario === 'scoped-internal') throw new RequestError(-32603, 'unstructured', {sessionId: id});
    if (scenario === 'scoped-unknown') {
      throw new RequestError(-32145, 'unstructured', {sessionId: id});
    }
    if (scenario === 'other-reason') throw new RequestError(-32145, 'unstructured', {sessionId: id, reason: 'conflict'});
    if (scenario === 'other-busy-id') throw new RequestError(-32145, 'unstructured', {sessionId: 'different', reason: 'session_busy', active: true});
    if (scenario === 'unscoped-busy') throw new RequestError(-32145, 'session_busy');
    if (scenario === 'mixed-resource') throw new RequestError(-32002, 'unstructured', {sessionId: id, uri: 'file:///missing'});
    if (scenario === 'mixed-busy') throw new RequestError(-32002, 'unstructured', {sessionId: id, active: true});
    if (scenario === 'wrong-success-id' || (busyVariant === 'wrong-id' &&
        (await seen()).filter(row => row.method === 'resume').length === 2)) {
      return {sessionId: 'different', configOptions: options()};
    }
    return {configOptions: options()};
  })
  .onRequest(native.session.load, async ({params, client}) => {
    sessionId = params.sessionId;
    restored = true;
    sessionInput(params);
    await record('load', {sessionId});
    if (scenario.startsWith('r13-') && sessionId === 'A' && !['local', 'recover-a'].includes(busyVariant)) throw RequestError.sessionNotFound(sessionId);
    if (scenario.startsWith('r13-') && sessionId === 'B' && busyVariant === 'missing-b') throw RequestError.sessionNotFound(sessionId);
    if (scenario.startsWith('r13-') && sessionId === 'B' && busyVariant === 'busy-b') throw new RequestError(-32145, 'busy');
    await client.notify(host.session.update, {sessionId, update: tool('same-id', 'historical tool')});
    const permission = await client.request(host.session.requestPermission, {sessionId,
      toolCall: {toolCallId: 'same-id'}, options: [{optionId: 'yes', name: 'Allow', kind: 'allow_once'}]});
    assert.equal(permission.outcome.outcome, 'cancelled');
    await rejectBusy(sessionId);
    if (scenario === 'hold-load') return new Promise(() => {});
    if (scenario === 'regained-resume' && sessionId === 'A') throw RequestError.sessionNotFound(sessionId);
    return {configOptions: options()};
  })
  .onRequest(native.session.setConfigOption, async ({params}) => {
    await record('set', {sessionId, configId: params.configId, value: params.value});
    if (scenario.startsWith('r13-') && !restored &&
        (busyVariant === 'stop-a' && sessionId === 'A' || busyVariant === 'stop-b' && sessionId === 'B')) {
      return new Promise(() => {});
    }
    if (scenario.startsWith('r13-') && scenario !== 'r13-oversized' && sessionId === 'B' && !restored) {
      throw new RequestError(-32603, 'model setup failed');
    }
    if (['hold-model', 'hold-new-setting', 'close-missing-stop'].includes(scenario) ||
        (scenario === 'hold-effort-load' && params.configId === 'effort') ||
        (scenario === 'store-stop-setting' && restored && (await seen()).filter(row => row.method === 'resume').length === 1)) {
      return new Promise(() => {});
    }
    if (params.configId === 'selection') {
      if (scenario.startsWith('r12-')) {
        if (busyVariant === 'auth') throw RequestError.authRequired();
        if (busyVariant === 'cancel') throw new RequestError(-32800, 'cancelled');
        throw new RequestError(-32603, 'model setup failed');
      }
      if (scenario === 'reject-model') throw new RequestError(-32602, 'selection rejected');
      if (scenario !== 'ignore-model') model = params.value;
    } else if (params.configId === 'collaboration') collaboration = params.value;
    else if (params.configId === 'approval') {
      if (scenario === 'reject-approval') throw RequestError.authRequired({sessionId});
      approval = params.value;
    }
    else {
      if (scenario !== 'ignore-effort') effort = params.value;
      if (scenario === 'reroute-model') model = 'first';
      if (scenario === 'reroute-approval') approval = false;
    }
    return {configOptions: options()};
  })
  .onRequest(native.session.close, async ({params}) => {
    await record('close', {sessionId: params.sessionId});
    if (scenario.startsWith('r13-') && params.sessionId === 'A' && !restored && busyVariant === 'stop-a') {
      throw new RequestError(-32603, 'close refused');
    }
    if (scenario === 'r13-oversized' && params.sessionId.startsWith('X') && busyVariant.endsWith('-refuse')) {
      throw new RequestError(-32603, 'close refused');
    }
    if (scenario.startsWith('r13-') && params.sessionId === 'B' && !restored && busyVariant !== 'ack') throw new RequestError(-32603, 'close refused');
    if (scenario.startsWith('r12-')) {
      if (['refuse', 'local', 'auth', 'cancel'].includes(busyVariant)) throw new RequestError(-32603, 'close refused');
      if (busyVariant === 'missing') throw RequestError.sessionNotFound(params.sessionId);
      if (busyVariant === 'wrong') throw RequestError.sessionNotFound('different');
      if (busyVariant === 'disconnect') process.exit(3);
      if (busyVariant === 'timeout') return new Promise(() => {});
    }
    if (scenario === 'hold-close' && params.sessionId === 'A') return new Promise(() => {});
    if (scenario === 'close-refused' && params.sessionId === 'A') throw new RequestError(-32603, 'closure rejected');
    if (params.sessionId === 'A') {
      if (scenario === 'close-disconnect') process.exit(3);
      if (scenario === 'close-missing' || scenario === 'close-missing-stop') throw RequestError.sessionNotFound(params.sessionId);
      if (scenario === 'close-resource') throw RequestError.resourceNotFound('file:///missing-resource');
      if (scenario === 'close-wrong-session') throw RequestError.sessionNotFound('different');
      if (scenario === 'close-unscoped') throw new RequestError(-32002, 'unknown scope');
      if (scenario === 'close-mixed') throw new RequestError(-32002, 'unstructured', {sessionId, uri: 'file:///missing'});
    }
    return {};
  })
  .onNotification(native.session.cancel, async ({params}) => {
    await record('cancel', {sessionId: params.sessionId});
    release?.();
  })
  .onRequest(native.session.prompt, async ({params, client}) => {
    const hold = scenario === 'hold-prompt' || (scenario === 'store-switch' && !restored && sessionId === 'B');
    const pending = hold ? new Promise(resolve => { release = resolve; }) : undefined;
    await record('prompt', {sessionId: params.sessionId, model, effort,
      ...settingsCases.includes(scenario) && {collaboration, approval}});
    if (scenario === 'disconnect-prompt') process.exit(3);
    if (hasOwner && (busyVariant === 'hold-restored-owner' ? restored : busyVariant !== 'contender' && !restored) && sessionId === 'A') {
      await record('owner-active', {sessionId});
      while (!(await seen()).some(row => row.method === 'release-owner')) await delay(10);
      await record('owner-finished', {sessionId});
    }
    if (pending) await pending;
    if (abandonedSession) {
      await client.notify(host.session.update, {sessionId: abandonedSession, update: tool('same-id', 'abandoned tool')});
      const permission = await client.request(host.session.requestPermission, {sessionId: abandonedSession,
        toolCall: {toolCallId: 'same-id'}, options: [{optionId: 'yes', name: 'Allow', kind: 'allow_once'}]});
      assert.equal(permission.outcome.outcome, 'cancelled');
      await assert.rejects(bridgeCall(abandonedUrl, 'context_list'));
      assert.equal(await bridgeCall(url, 'context_list'), undefined);
      const livePermission = await client.request(host.session.requestPermission, {sessionId,
        toolCall: {toolCallId: 'same-id'}, options: [{optionId: 'yes', name: 'Allow', kind: 'allow_once'}]});
      assert.equal(livePermission.outcome.outcome, 'selected');
    }
    await client.notify(host.session.update, {sessionId, update: tool('same-id', 'current tool')});
    const text = ['store-switch', 'store-stop-setting', 'old-effort', 'cli-switch'].includes(scenario) || contended || scenario.startsWith('r13-')
      ? JSON.stringify({finalAssessment: {overall: 'complete', answer: 'completed ' + sessionId}})
      : 'current turn';
    await client.notify(host.session.update, {sessionId, update: {sessionUpdate: 'agent_message_chunk',
      content: {type: 'text', text}}});
    return {stopReason: hold ? 'cancelled' : 'end_turn'};
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));

let release;
let restored = false;
