import assert from 'node:assert/strict';
import {appendFile, readFile} from 'node:fs/promises';
import {Readable, Writable} from 'node:stream';
import {agent, methods, ndJsonStream, RequestError} from '@agentclientprotocol/sdk';

const [trace, capability, scenario, originalRef] = process.argv.slice(2);
const {agent: native, client: host} = methods;
const record = (method, fields = {}) => appendFile(trace, JSON.stringify({method, ...fields}) + '\n');
const choices = ['first', 'second'].map(value => ({name:value, value}));
const config = model => ({
  configOptions:[{id:'model', name:'Model', type:'select', category:'model', currentValue:model, options:choices}],
});
let sessionId;
let model = 'first';
let bridge;
const stderrText = 'R15 setter diagnostic: проверка\n';
const exitAfterReply = /new-(?:other|auth)-eof$/u.test(scenario);
const malformedAuth = scenario.endsWith('new-malformed-auth');
const stdout = Writable.toWeb(process.stdout);
const output = exitAfterReply || malformedAuth ? new WritableStream({
  async write(bytes) {
    const reply = JSON.parse(new TextDecoder().decode(bytes));
    if (malformedAuth && reply.error?.code === -32000) {
      bytes = new TextEncoder().encode(JSON.stringify({...reply, result:{sessionId:''}}) + '\n');
    }
    const writer = stdout.getWriter();
    try { await writer.write(bytes); } finally { writer.releaseLock(); }
    if (exitAfterReply && [-32123, -32000].includes(reply.error?.code)) {
      await record('error-reply-written', {code:reply.error.code});
      process.exit(0);
    }
  },
}) : stdout;

async function restore(method, params) {
  await record(method, {sessionId:params.sessionId});
  if (scenario.startsWith('missing-')) throw RequestError.sessionNotFound(params.sessionId);
  sessionId = params.sessionId;
  bridge = params.mcpServers[0]?.url;
  return config(model);
}

async function fetchOriginal() {
  assert.ok(bridge);
  const response = await fetch(bridge, {
    method:'POST',
    headers:{'Content-Type':'application/json', Accept:'application/json, text/event-stream',
      'MCP-Protocol-Version':'2025-06-18'},
    body:JSON.stringify({jsonrpc:'2.0', id:1, method:'tools/call',
      params:{name:'context_fetch', arguments:{ref:originalRef}}}),
  });
  assert.equal(response.status, 200);
  const {result} = await response.json();
  const fetched = JSON.parse(result.content[0].text);
  const {ref, source, value} = fetched.item ?? {};
  await record('fetch', {ref, source, value});
}

agent()
  .onRequest(native.initialize, async () => {
    await record('initialize');
    if (scenario === 'initialize-eof') process.exit(0);
    if (scenario === 'initialize-stop') return new Promise(() => {});
    return {protocolVersion:1, agentCapabilities:{
      ...(originalRef && {mcpCapabilities:{http:true}}),
      loadSession:capability === 'load',
      sessionCapabilities:{
        ...(capability !== 'fresh' && {close:{}}),
        ...(capability === 'resume' && {resume:{}}),
      },
    }};
  })
  .onRequest(native.session.new, async ({params}) => {
    await record('new');
    const result = scenario.replace(/^missing-/, '');
    if (result === 'new-auth' || result === 'new-auth-eof') {
      await record('new-refused');
      throw RequestError.authRequired();
    }
    const rows = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
    sessionId = 'S' + (1 + rows.filter(row => row.method === 'allocated').length);
    if (result === 'new-oversized') sessionId += '§'.repeat(2050);
    await record('allocated', {sessionId});
    bridge = params.mcpServers[0]?.url;
    if (result === 'new-eof') process.exit(0);
    if (result === 'new-stop' || result === 'new-timeout') return new Promise(() => {});
    if (malformedAuth) throw RequestError.authRequired();
    if (result === 'new-other' || exitAfterReply) throw new RequestError(-32123, 'acquisition result unavailable');
    if (result === 'new-empty') return {sessionId:'', ...config(model)};
    if (result === 'new-malformed') return {sessionId:17, ...config(model)};
    if (result === 'new-excluded') return {sessionId:'S1', ...config(model)};
    return {sessionId, ...config(model)};
  })
  .onRequest(native.session.resume, ({params}) => restore('resume', params))
  .onRequest(native.session.load, ({params}) => restore('load', params))
  .onRequest(native.session.setConfigOption, async ({params}) => {
    await record('set', {sessionId:params.sessionId, value:params.value});
    if (scenario.endsWith('stop-set')) {
      await new Promise((resolve, reject) => {
        process.stderr.write(stderrText, error => error ? reject(error) : resolve());
      });
      await record('setter-held', {sessionId:params.sessionId});
      // Keep the request pending while the Host processes addressed Stop.
      return new Promise(() => {});
    }
    if (scenario === 'deny-set') throw RequestError.authRequired();
    model = params.value;
    return config(model);
  })
  .onRequest(native.session.close, async ({params}) => {
    await record('close', {sessionId:params.sessionId});
    if (scenario.endsWith('stop-set') || scenario === 'deny-set') {
      await record('close-refused', {sessionId:params.sessionId});
      throw RequestError.internalError();
    }
    return {};
  })
  .onRequest(native.session.prompt, async ({params, client}) => {
    const text = params.prompt.filter(block => block.type === 'text').map(block => block.text).join('\n');
    await record('prompt', {sessionId:params.sessionId, model, text});
    if (originalRef) await fetchOriginal();
    await client.notify(host.session.update, {
      sessionId:params.sessionId, update:{sessionUpdate:'agent_message_chunk', content:{type:'text',
        text:JSON.stringify({finalAssessment:{overall:'complete', answer:'completed ' + params.sessionId}})}},
    });
    return {stopReason:'end_turn'};
  })
  .connect(ndJsonStream(output, Readable.toWeb(process.stdin)));
