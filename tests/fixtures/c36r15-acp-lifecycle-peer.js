import assert from 'node:assert/strict';
import {writeSync} from 'node:fs';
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
    if (exitAfterReply && [-32123, -32000].includes(reply.error?.code)) {
      // Record the intended frame before making it visible: RO may terminate
      // the child as soon as it consumes the reply. The Host's correlated
      // error in the Store independently proves delivery of the actual code.
      await record('returning-error-and-eof', {code:reply.error.code});
      assert.equal(writeSync(1, bytes), bytes.byteLength);
      process.exit(0);
    }
    const writer = stdout.getWriter();
    try { await writer.write(bytes); } finally { writer.releaseLock(); }
  },
}) : stdout;

async function restore(method, params) {
  await record(method, {sessionId:params.sessionId});
  if (scenario.startsWith('unsupported-')) throw RequestError.methodNotFound('session/'+method);
  if (scenario === 'restore-cancelled' || scenario === 'restore-cancelled-stderr') {
    if (scenario.endsWith('-stderr')) writeSync(2,stderrText);
    // The attachment survives this fixture process; cancelling the setup
    // request does not retract the side effect already recorded on disk.
    await record('attached-before-cancel', {sessionId:params.sessionId});
    throw RequestError.requestCancelled();
  }
  if (scenario.startsWith('ambiguous-')) {
    // Durable fixture-side state outlives this ACP process. Error and EOF
    // are both possible *after* attaching to the existing native session.
    await record('attached-before-reply', {sessionId:params.sessionId});
    switch (scenario) {
      case 'ambiguous-busy': throw new RequestError(-32145, 'busy', {sessionId:params.sessionId});
      case 'ambiguous-internal': throw RequestError.internalError();
      case 'ambiguous-disconnect': process.exit(0);
      case 'ambiguous-mismatch': return {...config(model), sessionId:'different'};
      case 'ambiguous-oversized': return {...config(model), _meta:{padding:'x'.repeat(33 * 1024 * 1024)}};
      default: assert.fail('Unexpected restore fixture');
    }
  }
  if (scenario === 'restore-auth-stderr') { writeSync(2,stderrText); throw RequestError.authRequired(); }
  if (scenario === 'restore-auth') throw RequestError.authRequired();
  if (scenario === 'restore-busy') throw new RequestError(-32145,'busy',{sessionId:params.sessionId,reason:'session_busy',active:true});
  if (scenario === 'restore-held') { await record('restore-held', {sessionId:params.sessionId}); return new Promise(() => {}); }
  if (scenario.startsWith('missing-')) throw RequestError.sessionNotFound(params.sessionId);
  sessionId = params.sessionId;
  if(scenario.startsWith('abandon-'))return {configOptions:[]};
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

// Read the known internal addresses first, before any listing. Preserve the
// real MCP response in the synthetic trace, including positional aliases.
async function probePrivateHistory(){
  const addresses=JSON.parse(originalRef);
  let id=100;
  async function call(name,args){
    const response=await fetch(bridge,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-06-18'},
      body:JSON.stringify({jsonrpc:'2.0',id:id++,method:'tools/call',params:{name,arguments:args}})});
    assert.equal(response.status,200);
    return JSON.parse((await response.json()).result.content[0].text);
  }
  const direct=await call('context_fetch',{ref:addresses.hidden});
  const positional=await call('context_fetch',{ref:addresses.position});
  const ranged=await call('context_fetch',{ref:addresses.hidden,offset:0,maxBytes:64});
  const visible=await call('context_fetch',{ref:addresses.visible});
  const pages=[];let cursor=0;
  for(let i=0;i<32;i++){
    const page=await call('context_list',{cursor});pages.push(page);
    if(page.nextCursor===undefined)break;
    cursor=page.nextCursor;
  }
  await record('private-history',{direct,positional,ranged,visible,pages});
}

// Preserve the SDK's real missing-handler dispatch. Record the incoming
// envelope before dispatch, so a missing handler cannot hide a request.
const stream=ndJsonStream(output,Readable.toWeb(process.stdin));
if(scenario.includes('r22-')){
  stream.readable=stream.readable.pipeThrough(new TransformStream({
    async transform(message,controller){
      if(message.method && message.id!==undefined)await record('rpc',{name:message.method,id:message.id,target:message.params?.sessionId});
      controller.enqueue(message);
    },
  }));
}
const peer=agent()
  .onRequest(native.initialize, async () => {
    await record('initialize');
    if (scenario === 'r22-initialize-cancelled') throw RequestError.requestCancelled();
    if (scenario === 'initialize-auth') throw RequestError.authRequired();
    if (scenario === 'initialize-eof') process.exit(0);
    if (scenario.startsWith('missing-then-initialize-')) {
      const rows = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
      // The first process saw A missing; only the second process in this
      // attempt fails initialize, before any session/new for B.
      if (rows.some(row => row.method === 'resume')) {
        if (scenario.endsWith('-eof')) process.exit(0);
        if (scenario.endsWith('-auth')) throw RequestError.authRequired();
        if (scenario.endsWith('-internal')) throw RequestError.internalError();
      }
    }
    if (scenario === 'initialize-stop') return new Promise(() => {});
    return {protocolVersion:scenario==='initialize-unsupported'?7:1, agentCapabilities:{
      ...(originalRef && {mcpCapabilities:{http:true}}),
      loadSession:capability === 'load',
      sessionCapabilities:{
        ...(capability !== 'fresh' && {close:{}}),
        ...(capability === 'resume' && {resume:{}}),
      },
    }};
  });
if(!scenario.endsWith('new-no-handler'))peer.onRequest(native.session.new, async ({params}) => {
    await record('new');
    const result = scenario.replace(/^(missing-|unsupported-)/, '');
    if (result==='new-long-auth') throw new RequestError(-32000,'я'.repeat(3000));
    if (result === 'new-auth' || result === 'new-auth-eof') {
      await record('new-refused');
      throw RequestError.authRequired();
    }
    const rows = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
    sessionId = 'S' + (1 + rows.filter(row => row.method === 'allocated').length);
    if (result.startsWith('new-oversized')) sessionId += '§'.repeat(2050);
    await record('allocated', {sessionId});
    bridge = params.mcpServers[0]?.url;
    if (result === 'new-eof') process.exit(0);
    if (result === 'new-stop' || result === 'new-timeout') return new Promise(() => {});
    if (malformedAuth) throw RequestError.authRequired();
    if (result === 'new-internal') throw RequestError.internalError();
    if (result === 'new-wrong-method') throw new RequestError(-32601,'method not found',{method:'session/other'});
    if (result === 'new-cancelled') throw RequestError.requestCancelled();
    if (result === 'new-other' || exitAfterReply) throw new RequestError(-32123, 'acquisition result unavailable');
    if (result === 'new-empty') return {sessionId:'', ...config(model)};
    if (result === 'new-malformed') return {sessionId:17, ...config(model)};
    if (result === 'new-excluded') return {sessionId:'S1', ...config(model)};
    return {sessionId, ...config(model)};
  });
peer.onRequest(native.session.resume, ({params}) => restore('resume', params))
  .onRequest(native.session.load, ({params}) => restore('load', params))
  .onRequest(native.session.setConfigOption, async ({params}) => {
    await record('set', {sessionId:params.sessionId, value:params.value});
    if(scenario.endsWith('setter-old'))return config(model);
    if(scenario.endsWith('setter-cancelled'))throw RequestError.requestCancelled();
    if(scenario.endsWith('setter-long'))throw new RequestError(-32603,'x'.repeat(8192));
    if(scenario.endsWith('setter-internal'))throw RequestError.internalError();
    if (scenario.endsWith('stop-set')) {
      await new Promise((resolve, reject) => {
        process.stderr.write(stderrText, error => error ? reject(error) : resolve());
      });
      await record('setter-held', {sessionId:params.sessionId});
      // Keep the request pending while the Host processes addressed Stop.
      return new Promise(() => {});
    }
    if (scenario.endsWith('allow-close-deny-set') || scenario === 'deny-set') throw RequestError.authRequired();
    model = params.value;
    return config(model);
  })
  .onRequest(native.session.close, async ({params}) => {
    await record('close', {sessionId:params.sessionId});
    if(scenario==='missing-close-gone'||scenario==='same-close-gone')throw RequestError.sessionNotFound(params.sessionId);
    if(scenario==='missing-close-other')throw RequestError.sessionNotFound('S777');
    if(scenario==='missing-close-ambiguous')throw new RequestError(-32002,'missing',{sessionId:params.sessionId,active:true});
    if (scenario.endsWith('stop-set') || scenario.endsWith('stop-after-id') ||
        scenario.endsWith('new-oversized-close-refused') || scenario === 'deny-set' || scenario==='r24-refuse-close-setter-old') {
      await record('close-refused', {sessionId:params.sessionId});
      throw RequestError.internalError();
    }
    return {};
  })
  .onRequest(native.session.prompt, async ({params, client}) => {
    const text = params.prompt.filter(block => block.type === 'text').map(block => block.text).join('\n');
    await record('prompt', {sessionId:params.sessionId, model, text});
    if(scenario==='r24-private-history')await probePrivateHistory();
    else if (originalRef) await fetchOriginal();
    await client.notify(host.session.update, {
      sessionId:params.sessionId, update:{sessionUpdate:'agent_message_chunk', content:{type:'text',
        text:JSON.stringify({finalAssessment:{overall:'complete', answer:'completed ' + params.sessionId}})}},
    });
    return {stopReason:'end_turn'};
  })
  .connect(stream);
