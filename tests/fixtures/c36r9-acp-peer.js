import assert from 'node:assert/strict';
import { appendFile, readFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';

const [trace, scenario] = process.argv.slice(2);
const {agent: native, client: host} = methods;
const seen = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const record = (method, fields = {}) => appendFile(trace, JSON.stringify({method, ...fields}) + '\n');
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
    currentValue: model, options: choices(scenario === 'old-model' && sessionId === 'A' ? ['first'] : ['first', 'second'])},
  ...scenario === 'no-effort' ? [] : [{id: 'effort', name: 'Effort', category: 'thought_level', type: 'select',
    currentValue: effort, options: choices(['low', 'high'])}],
  ...['settings', 'reroute-approval'].includes(scenario) ? [
    {id: 'collaboration', name: 'Collaboration', type: 'select', currentValue: collaboration, options: choices(['direct', 'plan'])},
    {id: 'approval', name: 'Approval', type: 'boolean', currentValue: approval},
  ] : []];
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

agent()
  .onRequest(native.initialize, async ({params}) => {
    await record('initialize');
    if (['settings', 'reroute-approval'].includes(scenario)) {
      assert.deepEqual(params.clientCapabilities.session?.configOptions?.boolean, {});
    }
    return {protocolVersion: 1, agentCapabilities: {
      promptCapabilities: {image: true, audio: true, embeddedContext: true},
      loadSession: ['only-load', 'unavailable-load', 'regained-resume', 'hold-load'].includes(scenario),
      sessionCapabilities: {
        ...(!['none', 'no-close', 'only-load', 'hold-load'].includes(scenario) && {resume: {}}),
        ...scenario !== 'no-close' && {close: {}},
      },
      ...scenario === 'isolate' && {mcpCapabilities: {http: true}},
    }};
  })
  .onRequest(native.session.new, async ({params}) => {
    const starts = (await seen()).filter(row => row.method === 'new').length;
    sessionId = starts === 0 ? 'A' : 'B';
    sessionInput(params);
    await record('new', {sessionId});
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
    if (scenario === 'hold-resume') return new Promise(() => {});
    if (scenario === 'disconnect-resume') process.exit(3);
    if (['unavailable-load', 'unavailable'].includes(scenario) || (scenario === 'regained-resume' && id === 'A')) throw RequestError.methodNotFound(native.session.resume);
    if (id === 'A' && ['missing', 'new-fails', 'hold-new', 'isolate', 'store-switch'].includes(scenario)) {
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
    if (['scoped-unknown', 'hold-close', 'close-refused', 'close-missing', 'close-resource', 'close-wrong-session', 'close-unscoped'].includes(scenario)) {
      throw new RequestError(-32145, 'unstructured', {sessionId: id});
    }
    return {configOptions: options()};
  })
  .onRequest(native.session.load, async ({params, client}) => {
    sessionId = params.sessionId;
    await record('load', {sessionId});
    await client.notify(host.session.update, {sessionId, update: tool('same-id', 'historical tool')});
    const permission = await client.request(host.session.requestPermission, {sessionId,
      toolCall: {toolCallId: 'same-id'}, options: [{optionId: 'yes', name: 'Allow', kind: 'allow_once'}]});
    assert.equal(permission.outcome.outcome, 'cancelled');
    if (scenario === 'hold-load') return new Promise(() => {});
    if (scenario === 'regained-resume' && sessionId === 'A') throw RequestError.sessionNotFound(sessionId);
    return {configOptions: options()};
  })
  .onRequest(native.session.setConfigOption, async ({params}) => {
    await record('set', {sessionId, configId: params.configId, value: params.value});
    if (scenario === 'hold-model') return new Promise(() => {});
    if (params.configId === 'selection') {
      if (scenario === 'reject-model') throw new RequestError(-32602, 'selection rejected');
      if (scenario !== 'ignore-model') model = params.value;
    } else if (params.configId === 'collaboration') collaboration = params.value;
    else if (params.configId === 'approval') approval = params.value;
    else {
      effort = params.value;
      if (scenario === 'reroute-model') model = 'first';
      if (scenario === 'reroute-approval') approval = false;
    }
    return {configOptions: options()};
  })
  .onRequest(native.session.close, async ({params}) => {
    await record('close', {sessionId: params.sessionId});
    if (scenario === 'hold-close' && params.sessionId === 'A') return new Promise(() => {});
    if (scenario === 'close-refused' && params.sessionId === 'A') throw new RequestError(-32603, 'closure rejected');
    if (params.sessionId === 'A') {
      if (scenario === 'close-missing') throw RequestError.sessionNotFound(params.sessionId);
      if (scenario === 'close-resource') throw RequestError.resourceNotFound('file:///missing-resource');
      if (scenario === 'close-wrong-session') throw RequestError.sessionNotFound('different');
      if (scenario === 'close-unscoped') throw new RequestError(-32002, 'unknown scope');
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
      ...scenario === 'settings' && {collaboration, approval}});
    if (scenario === 'disconnect-prompt') process.exit(3);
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
    const text = ['store-switch', 'cli-switch'].includes(scenario)
      ? JSON.stringify({finalAssessment: {overall: 'complete', answer: 'completed ' + sessionId}})
      : 'current turn';
    await client.notify(host.session.update, {sessionId, update: {sessionUpdate: 'agent_message_chunk',
      content: {type: 'text', text}}});
    return {stopReason: hold ? 'cancelled' : 'end_turn'};
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));

let release;
let restored = false;
