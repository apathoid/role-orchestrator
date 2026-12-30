import { opaqueDetails } from './opaque-permission.js';
import { readInvocationPrompt } from './read-invocation-prompt.js';
import assert from 'node:assert/strict';
import { retrieveContext } from './mcp-client.js';
import { decisionContract } from '../../src/application/decision-instructions.js';
import { controllerInstructions, findingUseGuidance } from '../../src/application/controller-context.js';
import {controllerIntentContract,controllerIntentMcpContract} from '../../src/application/controller-intent-instructions.js';
import { agent, RequestError, methods, ndJsonStream, DEFAULT_MAX_MESSAGE_BYTES } from '@agentclientprotocol/sdk';
import { Readable, Writable } from 'node:stream';
import { access, readFile, writeFile, appendFile, rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';

const { agent: a, client: c } = methods;
const scenario = process.argv[2];
// C25: measure the bytes actually emitted by the pinned SDK (without LF).
// Fragment the large frame at the byte boundary, not the JS string boundary.
const c25Payload = () => '界\\"'.repeat(180_000);
const c25OverLimit = () => 'x'.repeat(DEFAULT_MAX_MESSAGE_BYTES);
function fixtureOutput() {
  const output = Writable.toWeb(process.stdout);
  if (!scenario.startsWith('c25-')) return output;
  const writer = output.getWriter();
  return new WritableStream({
    async write(chunk) {
      if (chunk.byteLength > 1024 * 1024) {
        await writeFile('c25-frame-bytes', String(chunk.byteLength - 1));
        await appendFile('c25-frame-log', String(chunk.byteLength - 1) + '\n');
        const middle = scenario === 'c25-race-limit' ? DEFAULT_MAX_MESSAGE_BYTES - 1024 : Math.floor(chunk.byteLength / 2);
        await writer.write(chunk.subarray(0, middle));
        if (scenario === 'c25-cancel-receive') { await writeFile('c25-half.ready', ''); await sleep(2000); }
        if (scenario === 'c25-race-limit') {
          await writeFile('c25-half.ready','');
          for (;;) {
            try { await access('c25-half.release'); break; }
            catch (error) { if(error.code!=='ENOENT')throw error; await sleep(1); }
          }
        }
        await writer.write(chunk.subarray(middle));
      } else await writer.write(chunk);
    },
    close() { return writer.close(); },
    abort(reason) { return writer.abort(reason); },
  });
}
const stop = Promise.withResolvers();
const multiplex = scenario === 'c36-continuity-multiplex';
const switched = scenario === 'c36-continuity-switch';
let sessionId = multiplex || switched ? randomUUID() : 'native-fixture';
const configOptions = (currentValue, id = 'model') => [{
  id, name: 'Model', category: 'model', type: 'select', currentValue,
  options: [{ value: 'fixture', name: 'Fixture' }, { value: 'other', name: 'Other' }],
}];
let mcpUrl;
let resumedController = false;
async function continuityRpc(url, method, params) {
  const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  assert.equal(response.status,200);
  return response.json();
}
let effort = 'low-native';
const reasoningScenario = scenario.startsWith('reasoning-');
const configuredOptions = () => [...configOptions(model, modelSelector), ...(reasoningScenario ? [{
  id:'native-reasoning', name:'Thinking', category: scenario === 'reasoning-no-option' ? 'model_config' : 'thought_level',
  type:'select', currentValue:effort, options:[
    {value:'low-native',name:'Low'}, {value:'high-native',name:'High'},
  ],
}] : [])];
let model = 'fixture';
let mode = 'default';
let clientCapabilities;
let modelSelector = 'model';
const modeScenario = ['mode', 'mode-reroutes', 'mode-model-unavailable'].includes(scenario);
agent()
  .onRequest(a.initialize, async ({ params }) => {
    clientCapabilities = params.clientCapabilities;
    if(scenario.startsWith('c33r1-'))await writeFile('c33r1-initialize.json',JSON.stringify(clientCapabilities));
    if (scenario === 'c20-silent-initialize') {
      await writeFile('c20-setup.ready','');
      return new Promise(()=>{});
    }
    if (scenario === 'init-stderr') {
      await new Promise(resolve => process.stderr.write('Missing ACP fixture configuration\n' + 'x'.repeat(70_000), resolve));
      process.exit(9);
    }
    if (scenario === 'init-rpc-error') throw new RequestError(-32000, 'ACP fixture initialization rejected');
    if (scenario === 'init-exit') process.exit(1);
    if (scenario === 'c25-limit-before') return { protocolVersion: 1, _meta: { payload: c25OverLimit() } };
    return { protocolVersion: scenario === 'bad-version' ? 2 : 1,
      agentCapabilities: { loadSession: scenario.startsWith('c36-continuity-load-'),
        promptCapabilities: { image: scenario === 'image', embeddedContext: scenario === 'resource' }, sessionCapabilities: { close: {}, ...(scenario.startsWith('c36-continuity') && !scenario.endsWith('load-only') && {resume:{}}) }, mcpCapabilities: { http: ['c36-hybrid-capture','c36r2-protected-window'].includes(scenario) || scenario === 'c36-continuity-operation' || ['c33r1-bridge-http','c33r1-correction-mcp'].includes(scenario) || scenario === 'c27-alias' || scenario === 'c25-large-mcp' || scenario === 'mcp' || scenario === 'c34r3-held-close-mcp' || scenario === 'c18-mcp' || scenario === 'c18-large' || scenario === 'c18n-live' || scenario.startsWith('c35r6-mixed-execute') || scenario === 'c21r-compare-sparse' || scenario === 'c20-overflow-intent-mcp' || scenario.startsWith('c18-overflow-') && scenario !== 'c18-overflow-text' } } };
  })
  .onRequest(a.session.new, async ({ params }) => {
    if (scenario === 'c20-silent-session-new') {
      await writeFile('c20-setup.ready','');
      return new Promise(()=>{});
    }
    if (params.cwd !== process.cwd()) throw Error('cwd mismatch');
    if (scenario.startsWith('c36-continuity')) await writeFile('c36-new', '');
    if (scenario === 'c36-continuity-unsupported') sessionId = 'fresh-native-fixture';
    if (scenario === 'c36-continuity-operation' && params.mcpServers[0]) {
      mcpUrl = params.mcpServers[0].url;
      await writeFile('first-mcp',mcpUrl);
      const blocked = await continuityRpc(mcpUrl,'tools/call',{name:'context_list',arguments:{}});
      assert.equal(blocked.error?.code,-32000);
    }
    if(scenario.startsWith('c33r1-')){
      await writeFile('c33r1-session.json',JSON.stringify(params.mcpServers));
      mcpUrl=params.mcpServers[0]?.url;
    }
    if (scenario==='c18-text'||scenario==='c32-r1-worker') assert.deepEqual(params.mcpServers,[]);
    if (['c36-hybrid-capture','c36r2-protected-window'].includes(scenario) || scenario === 'c27-alias' || scenario === 'c25-large-mcp' || scenario === 'mcp' || scenario === 'c34r3-held-close-mcp' || scenario === 'c18-mcp' || scenario === 'c18-large' || scenario === 'c18n-live' || scenario.startsWith('c35r6-mixed-execute') || scenario === 'c21r-compare-sparse' || scenario === 'c20-overflow-intent-mcp' || scenario.startsWith('c18-overflow-') && scenario !== 'c18-overflow-text') {
      assert.equal(params.mcpServers[0]?.type, 'http');
      mcpUrl = params.mcpServers[0].url;
    }
    if (scenario === 'c25-limit-new') return { sessionId, _meta: { payload: c25OverLimit() } };
    return { sessionId, configOptions: reasoningScenario ? configuredOptions() : configOptions(model), ...(modeScenario && {
      modes: { currentModeId: mode, availableModes: [{ id: 'default', name: 'Default' }, { id: 'review', name: 'Review' }] },
    }) };
  })
  .onRequest(a.session.resume, async ({ params, client }) => {
    if (!scenario.startsWith('c36-continuity')) throw new RequestError(-32601, 'Unavailable');
    if (multiplex || switched) {
      assert.match(params.sessionId,/^[\da-f-]{36}$/u);
      sessionId = params.sessionId;
    }
    assert.equal(params.sessionId,sessionId);
    assert.equal(params.cwd,process.cwd());
    await writeFile('c36-resumed','');
    resumedController = true;
    if (scenario === 'c36-continuity-operation' && params.mcpServers[0]) {
      mcpUrl = params.mcpServers[0].url;
      const previous = await readFile('first-mcp','utf8');
      assert.notEqual(mcpUrl,previous);
      await assert.rejects(continuityRpc(previous,'tools/list',{}));
      let cursor;
      do {
        const page = await continuityRpc(mcpUrl,'tools/list',cursor === undefined ? {} : {cursor});
        assert.ok(page.result.tools.length);
        cursor = page.result.nextCursor;
      } while (cursor !== undefined);
      const blocked = await continuityRpc(mcpUrl,'tools/call',{name:'context_list',arguments:{}});
      assert.equal(blocked.error.code,-32000);
    }
    if (scenario.endsWith('unsupported') || scenario.endsWith('load-fallback')) throw new RequestError(-32601,'Unavailable');
    if (scenario.endsWith('rejected')) throw new RequestError(-32602,'Invalid session');
    if (scenario.endsWith('resume-denied')) throw new RequestError(-32001,'Access denied');
    if (scenario.endsWith('resume-busy')) throw new RequestError(-32002,'Session busy');
    if (scenario.endsWith('resume-protocol')) throw new RequestError(-32603,'Internal error');
    await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
      content:{type:'text',text:'Historical replay must remain quarantined'}}});
    if (scenario === 'c36-continuity-reopen') {
      await client.notify(c.session.update, {sessionId, update:{
        sessionUpdate:'compaction_update', compactionId:'before-reopen', status:'completed',
        summary:[{type:'text',text:'Replayed summary'}],
      }});
    }
    if (multiplex && await readFile('c36-hold-native','utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    }) === sessionId) {
      await writeFile('c36-multiplex-restore-held',sessionId);
      return new Promise(()=>{});
    }
    if (scenario.endsWith('resume-disconnect')) process.exit(3);
    if (scenario.endsWith('resume-hold')) {
      await writeFile('c36-resume-held','');
      return new Promise(()=>{});
    }
    return {configOptions:configOptions('other')};
  })
  .onRequest(a.session.load, async ({ params, client }) => {
    assert.ok(scenario.startsWith('c36-continuity-load-'));
    assert.equal(params.sessionId,sessionId);
    assert.equal(params.cwd,process.cwd());
    await writeFile('c36-loaded','');
    await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
      messageId:'c36-live',content:{type:'text',text:'Historical replay must remain quarantined'}}});
    await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'compaction_update',
      compactionId:'replay',status:'in_progress'}});
    return {configOptions:configOptions('other')};
  })
  .onRequest(a.session.setConfigOption, ({ params }) => {
    if (params.sessionId !== sessionId) throw Error('unexpected session');
    if (params.configId === 'native-reasoning' && reasoningScenario) {
      if (scenario !== 'reasoning-ignored') effort = params.value;
      if (scenario === 'reasoning-reroutes') model = 'other';
      return {configOptions:configuredOptions()};
    }
    if (scenario === 'c25-limit-settings') return {configOptions:configOptions(params.value),_meta:{payload:c25OverLimit()}};
    if (params.configId !== modelSelector) throw Error('unexpected model selector');
    if (!['ignore-model', 'mode-model-unavailable'].includes(scenario)) model = params.value;
    return { configOptions: reasoningScenario ? configuredOptions() : configOptions(model, modelSelector) };
  })
  .onRequest(a.session.setMode, async ({ params, client }) => {
    if (params.sessionId !== sessionId || params.modeId !== 'review') throw Error('unexpected mode');
    mode = params.modeId;
    if (scenario === 'mode-reroutes' || scenario === 'mode-model-unavailable') {
      model = 'other';
      modelSelector = 'model-in-review';
      await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'config_option_update', configOptions: configOptions(model, modelSelector),
      } });
    }
    return {};
  })
  .onNotification(a.session.cancel, ({ params }) => {
    if (params.sessionId === sessionId && scenario !== 'ignore-cancel') stop.resolve('cancelled');
  })
  .onRequest(a.session.close, async ({ params, client }) => {
    if (params.sessionId !== sessionId) throw Error('session mismatch');
    if (scenario === 'events') await client.notify(c.session.update, { sessionId, update: {
      sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'after terminal' },
    } });
    if(scenario.startsWith('c34r3-held-close-')){
      await writeFile('r3-close.ready','');
      return new Promise(()=>{});
    }
    if (scenario.endsWith('close-failed')) throw new RequestError(-32000,'Close rejected');
    await writeFile('closed', '');
    return scenario === 'c25-limit-cleanup' ? { _meta: { payload: c25OverLimit() } } : {};
  })
  .onRequest(a.session.prompt, async ({ params, client }) => {
    const prompt = params.prompt[0].text;
    const marker = '\n\nInvocation (JSON):\n';
    const { objective, attemptId, actionId, kind, profileId, operationId, context, skillInstructions, instructions } = readInvocationPrompt(prompt);
    if (scenario === 'controller-contract' && kind === 'controller') {
      assert.deepEqual(instructions, controllerInstructions);
      assert.equal(instructions.filter(x => x === decisionContract).length, 1);
    }
    if(scenario==='c32-r1-worker'){
      assert.equal(kind,'delegate');
      assert.ok(instructions.includes(findingUseGuidance));
      assert.ok(context.some(item=>item.ref==='finding:acp-selected'&&item.value?.claim==='Selected ACP knowledge'));
      assert.ok(!context.some(item=>item.ref==='finding:acp-private'));
      assert.match(prompt,/Historical context retrieval via MCP is unavailable/);
      assert.doesNotMatch(prompt,/submit_decision|nextController\.contextRequest/);
    }
    const message = (messageId, text) => client.notify(c.session.update, { sessionId, update: {
      sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text },
    } });
    if (scenario.startsWith('c36-continuity')) {
      await writeFile('c36-prompt',model);
      if (resumedController && scenario === 'c36-continuity-prompt-disconnect') process.exit(0);
      if (multiplex) {
        assert.equal(params.sessionId,sessionId);
        const stored = 'native-' + sessionId;
        if (!resumedController) await writeFile(stored,operationId,{flag:'wx'});
        assert.equal(await readFile(stored,'utf8'),operationId);
        if (resumedController) await client.notify(c.session.update,{sessionId,update:{
          sessionUpdate:'compaction_update',compactionId:'same-compaction-id',status:'completed',
          summary:[{type:'text',text:'Summary for ' + sessionId}],
        }});
        const output = resumedController
          ? {finalAssessment:{overall:'complete',answer:'Restored ' + sessionId}}
          : {clarification:{question:'Continue ' + sessionId}};
        await message('c36-live',JSON.stringify(output));
        return {stopReason:'end_turn'};
      }
      if (scenario.endsWith('compaction')) {
        assert.ok(clientCapabilities.session.compaction);
        const send = update => client.notify(c.session.update,{sessionId,update});
        const patch = (compactionId,status,fields={}) =>
          send({sessionUpdate:'compaction_update',compactionId,status,...fields});
        const chunk = (compactionId,text) =>
          send({sessionUpdate:'compaction_summary_chunk',compactionId,content:{type:'text',text}});
        await patch('one','in_progress',{error:'earlier warning',_meta:{sequence:1}});
        await chunk('one','first');
        await chunk('one','second');
        await patch('one','in_progress',{summary:[{type:'text',text:'replacement'}],error:null});
        await patch('one','completed',{summary:[],_meta:null});
        await patch('two','completed');
        await chunk('three','partial');
        await patch('four','future_status');
      }
      if (resumedController && mcpUrl) {
        const page = await continuityRpc(mcpUrl,'tools/call',{name:'context_list',arguments:{}});
        assert.equal(JSON.parse(page.result.content[0].text).kind,'available');
      }
      if (scenario === 'c36-continuity-operation') {
        const host = context.find(item => item.ref === 'host:invocation-context').value;
        assert.equal(host.catalog,undefined);
        if (resumedController) {
          assert.equal(host.catalogDirectory.lookup,'catalog_list');
          assert.equal(context.find(item => item.ref === 'request-1')?.value,'Original text selected after native resume');
          assert.equal(host.historyRequestCoverage.omittedDuringPresentation,0);
          const response = await continuityRpc(mcpUrl,'tools/call',{name:host.catalogDirectory.lookup,arguments:{categories:['profile']}});
          const catalog = JSON.parse(response.result.content[0].text);
          assert.equal(catalog.items[0].id,profileId);
        } else {
          assert.ok(host.catalogDirectory.profiles.includes(profileId));
        }
      }
      let output = 'Current native turn';
      if (switched) output = JSON.stringify({finalAssessment:{overall:'complete',answer:resumedController ? 'Restored' : 'Fresh'}});
      if (scenario === 'c36-continuity-operation' || scenario === 'c36-continuity-reopen') {
        if (scenario === 'c36-continuity-reopen' && resumedController) {
          // This peer starts in a new process and keeps no previous prompt.
          assert.deepEqual(instructions, controllerInstructions.map(instruction =>
            instruction === decisionContract ? controllerIntentContract : instruction));
          assert.ok(context.some(item => item.source === 'user' && item.value === 'Next input'));
        }
        if (scenario === 'c36-continuity-reopen' && !resumedController) {
          await client.notify(c.session.update, {sessionId, update:{
            sessionUpdate:'compaction_update', compactionId:'before-reopen', status:'completed',
            summary:[{type:'text',text:'Summary before reopening'}],
          }});
        }
        const answer = {finalAssessment:{overall:'complete',answer:'Resumed Controller'}};
        const advance = scenario.endsWith('reopen')
          ? {clarification:{question:'Send the next native input'}}
          : {nextController:{continue:true,contextRequest:{refs:['request-1']}}};
        output = JSON.stringify(resumedController ? answer : advance);
      }
      await message('c36-live',output);
      return {stopReason:'end_turn'};
    }
    if(scenario.startsWith('c34r3-held-close-')){
      assert.equal(kind,'controller');
      const finalAssessment={overall:'complete',answer:'R3 complete before native cleanup'};
      const thought=text=>client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text}}});
      await thought('R3 before submission');
      if(scenario.endsWith('-mcp')){
        assert.ok(mcpUrl);
        const discovery=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:10,method:'tools/list',params:{}})});
        assert.equal(discovery.status,200);
        const control=(await discovery.json()).result.tools.find(tool=>tool.name==='submit_decision');
        assert.deepEqual(control.annotations,{readOnlyHint:false,destructiveHint:false,openWorldHint:false});
        const rpc=async(name,args,id)=>JSON.parse((await(await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})})).json()).result.content[0].text);
        const first=await rpc('submit_decision',{intent:{finalAssessment:{overall:'complete',answer:'pending only'}}},1);
        assert.equal(first.kind,'proposal_pending');
        await thought('R3 after submission');
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call',toolCallId:'r3-after',title:'R3 continued tool',status:'in_progress'}});
        const receipt=await rpc('publish_findings',{findings:[{findingId:'r3-note',subject:'fixture',claim:'Saved after submission'}]},2);
        assert.deepEqual(receipt,{kind:'committed',refs:['finding:r3-note']});
        await thought('R5 after publication');
        const replacement=await rpc('submit_decision',{intent:{finalAssessment},replaces:first.proposalRef},3);
        assert.equal(replacement.kind,'proposal_pending');
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call_update',toolCallId:'r3-after',status:'completed'}});
        await message('r3-ordinary','ordinary native message');
      }else await message('r3-result',JSON.stringify({finalAssessment}));
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c35r5-metadata') {
      // Raw NDJSON session/update frames: the wire carries exactly these bytes,
      // so the receiving SDK parser, not this fixture, decides what survives.
      const content = text => ({ type: 'content', content: { type: 'text', text } });
      const notify = update => process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', method: 'session/update', params: { sessionId, update },
      }) + '\n');
      const cases = [
        ['M01', { content: [null] }],
        ['M02', {}],
        ['M03', { content: [] }],
        ['M04', { content: [{ value: 'missing tag' }] }],
        ['M05', { content: [{ type: 7 }, { type: null }, { type: {} }, { type: 'content' }] }],
        ['M06', { content: Array.from({ length: 9 }, (_, i) => content('item-' + i)) }],
        ['M07', { title: 'T'.repeat(1025), content: [content('S'.repeat(4096))] }],
        ['M08', { content: [{ type: 'future_kind', payload: { kept: false } }, { type: 'terminal_output_delta', text: 'x' }] }],
        ['M09', { content: [null, content('valid'), { value: 'missing tag' }, { type: 42 }, { type: 'future_kind' }] }],
      ];
      notify({ sessionUpdate: 'tool_call', toolCallId: 'M00-baseline', title: 'Baseline', kind: 'read', status: 'in_progress' });
      for (const [id, fields] of cases) {
        notify({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', ...fields });
        // A valid update immediately after each malformed one must still publish.
        notify({ sessionUpdate: 'tool_call_update', toolCallId: id + '-valid', status: 'completed', content: [content('after-' + id)] });
      }
      // M10: every structural tag the pinned ACP v1 accepts, with duplicates.
      notify({ sessionUpdate: 'tool_call_update', toolCallId: 'M10-valid-tags', status: 'completed',
        content: [content('x'), content('y'), { type: 'diff', path: '/tmp/example', oldText: '', newText: 'd' },
          { type: 'terminal', terminalId: 't1' }, { type: 'session', sessionId: 's1' }, content('z')] });
      notify({ sessionUpdate: 'agent_message_chunk', messageId: 'metadata-result', content: { type: 'text', text: 'metadata matrix complete' } });
      return { stopReason: 'end_turn' };
    }
    if(scenario.startsWith('c33r1-bridge-')){
      let names=[];
      if(mcpUrl){
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})});
        assert.equal(response.status,200);
        names=(await response.json()).result.tools.map(tool=>tool.name);
      }
      await message('bridge-result',JSON.stringify(names));
      return {stopReason:'end_turn'};
    }
    if(scenario.startsWith('c33r1-correction-')){
      assert.equal(kind,'controller');
      const corrections=context.filter(item=>item.ref==='host:decision-error');
      const active=corrections.find(item=>item.source==='host_observed'&&item.receivedSequence===undefined&&item.provenance===undefined);
      assert.equal(prompt.split('\n\n## Active technical correction\n').length,active?2:1);
      assert.equal(corrections.length,active?1:0);
      assert.equal(context.some(item=>item.ref==='host:ordered-input'),!active);
      const literal=params.prompt.slice(1).filter(block=>block.type==='text').map(block=>block.text);
      assert.equal(literal.includes('Ordered task 🧪'),!active);
      assert.equal(params.prompt.some(block=>block.type==='resource_link'&&block.uri==='file:///fixture-link'),!active);
      await appendFile('c33r1-wire.jsonl',JSON.stringify({prompt,context,blocks:params.prompt.slice(1)})+'\n');
      const mode=scenario.slice('c33r1-correction-'.length);
      const assessment={overall:'complete',answer:'Exact corrected answer 🧪\n'};
      if(mode==='mcp'){
        assert.ok(mcpUrl);
        if(active){
          const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'submit_decision',arguments:{intent:{finalAssessment:assessment}}}})});
          const reply=JSON.parse((await response.json()).result.content[0].text);
          assert.equal(reply.kind,'proposal_pending');
        }
        // No accepted MCP proposal on the first native end_turn.
        await message('native-final','ordinary native text');
      }else if(!active)await message('invalid','not JSON');
      else if(mode==='legacy')await message('final',JSON.stringify({schemaVersion:1,operationId,decisionId:attemptId+'-decision',
        contextCursor:context.find(item=>item.ref==='host:invocation-context').value.contextCursor,
        additions:[],cancellations:[],finalAssessment:{...assessment,author:profileId,requirements:[],observationRefs:[],findingRefs:[],unresolvedQuestions:[]}}));
      else await message('final',JSON.stringify({finalAssessment:assessment}));
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c31-reopen') {
      assert.equal(kind,'controller');
      // Capture the actual session/prompt text on the receiving SDK side,
      // not a second Host-rendered approximation.
      await writeFile('c31-provider-prompt.txt',prompt);
      await message('final',JSON.stringify({finalAssessment:{overall:'complete',answer:'Reopened C31 fixture'}}));
      return {stopReason:'end_turn'};
    }
    if (scenario.startsWith('c28r3-')) {
      assert.equal(kind,'controller');
      const mode=scenario.slice('c28r3-'.length);
      // The next actual native prompt contains the technical correction,
      // including when the identity is unknown. No host mutation of the reply.
      if(context.some(item=>item.ref==='host:decision-error')){
        await message('corrected',JSON.stringify({finalAssessment:{overall:'complete',answer:'Corrected native declaration'}}));
        return {stopReason:'end_turn'};
      }
      const intent=mode==='admission'
        ? {acceptedActionIds:['nonexistent-action'],finalAssessment:{overall:'complete',answer:'Admission draft'}}
        : {finalAssessment:{overall:'complete',answer:mode==='schema'?'🧪'+'x'.repeat(12000):'Native declaration',
          ...(['schema','single','overflow'].includes(mode)&&{extra:true})}};
      const text=mode==='invalid-json'?'not JSON after tool update':JSON.stringify(intent);
      const notify=update=>client.notify(c.session.update,{sessionId,update});
      await notify({sessionUpdate:'tool_call',toolCallId:'native-inspect',title:'Inspect',kind:'read',status:'pending'});
      if(mode==='overflow'){
        for(let i=0;i<170;i++)await notify({sessionUpdate:'tool_call_update',toolCallId:'native-inspect',
          title:'native '+i+' '+'.'.repeat(8000),status:'in_progress'});
      }
      if(mode==='single')await message('fragmented-result',text);
      else {
        const middle=Math.floor(text.length/2);
        await message('fragmented-result',text.slice(0,middle));
        await notify({sessionUpdate:'tool_call_update',toolCallId:'native-inspect',status:'completed'});
        await message('fragmented-result',mode==='truncated'?'x'.repeat(1024*1024):text.slice(middle));
      }
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c15r-transcript') {
      if(objective==='hold'){await writeFile('c15r-hold-ready','');await stop.promise;return {stopReason:'cancelled'};}
      const host=context.find(item=>item.ref==='host:invocation-context').value;
      const notify=update=>client.notify(c.session.update,{sessionId,update});
      const thought=text=>notify({sessionUpdate:'agent_thought_chunk',content:{type:'text',text}});
      await thought('Inspect');await thought(' the commit.\nRead the diff.');
      await notify({sessionUpdate:'tool_call',toolCallId:'shell',title:'shell',kind:'execute',status:'pending'});
      await notify({sessionUpdate:'tool_call_update',toolCallId:'shell',title:'git show HEAD',status:'in_progress'});
      await notify({sessionUpdate:'tool_call_update',toolCallId:'shell',title:'git show HEAD',status:'in_progress'});
      await notify({sessionUpdate:'tool_call_update',toolCallId:'shell',status:'completed'});
      await notify({sessionUpdate:'tool_call',toolCallId:'read',title:'Read package.json',kind:'read',status:'in_progress'});
      await notify({sessionUpdate:'tool_call_update',toolCallId:'read',status:'failed'});
      await thought('Version only.');
      await message('final',JSON.stringify({schemaVersion:1,operationId,decisionId:attemptId+'-final',contextCursor:host.contextCursor,
        additions:[],cancellations:[],finalAssessment:{author:profileId,overall:'complete',requirements:[],observationRefs:[],findingRefs:[],unresolvedQuestions:[],answer:'Version updated.'}}));
      return {stopReason:'end_turn'};
    }
    if (scenario === 'host-native-ux' || scenario === 'host-chunks') {
      const host = context.find(item => item.ref === 'host:invocation-context')?.value;
      const notify = update => client.notify(c.session.update,{sessionId,update});
      await notify({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Native thought '+actionId}});
      if(scenario==='host-chunks') await notify({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:' continued'}});
      await notify({sessionUpdate:'plan',entries:[{content:'Native plan '+actionId,priority:'medium',status:'pending'}]});
      await notify({sessionUpdate:'tool_call',toolCallId:'shared',title:'Native read',kind:'read',status:'in_progress'});
      await message('progress','Ambiguous progress must not reach client');
      await notify({sessionUpdate:'tool_call_update',toolCallId:'shared',status:'completed'});
      if (kind === 'delegate') {
        if(scenario==='host-chunks'&&actionId==='worker-a'){
          const reply=await client.request(c.session.requestPermission,{sessionId,toolCall:{toolCallId:'shared',title:'Native read'},options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]});
          assert.equal(reply.outcome.optionId,'deny');
        }
        await message('final','Worker result '+actionId);
        return {stopReason:'end_turn'};
      }
      const decision = {schemaVersion:1,operationId,decisionId:attemptId+'-final',contextCursor:host.contextCursor,additions:[],cancellations:[]};
      if (!host.outcomes.length) {
        decision.additions = ['worker-a','worker-b'].map(actionId=>({kind:'delegate',actionId,roleId:'fixture-worker',profileId,objective:actionId,contextRefs:[],dependsOn:[],expectedResult:'Worker result'}));
        decision.waitPolicy = {kind:'all_requested',targets:decision.additions.map(({actionId})=>({kind:'action',id:actionId}))};
      } else decision.finalAssessment = {author:profileId,overall:'complete',requirements:[],observationRefs:[],findingRefs:[],unresolvedQuestions:[],answer:'Native final once'};
      await message('final',JSON.stringify(decision));
      return {stopReason:'end_turn'};
    }
    if (scenario === 'native-subagent-report') {
      assert.equal(kind, 'controller');
      const host = context.find(item => item.ref === 'host:invocation-context').value;
      await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'tool_call', toolCallId: 'native-subagent', title: 'Native subagent',
        kind: 'other', status: 'in_progress',
      } });
      await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'tool_call_update', toolCallId: 'native-subagent', status: 'completed',
        content: [{type:'content',content:{type:'text',text:'Native subagent reported a result'}}],
      } });
      await message('final', JSON.stringify({schemaVersion:1,decisionId:attemptId+'-final',
        operationId,contextCursor:host.contextCursor,additions:[],cancellations:[],
        finalAssessment:{author:profileId,overall:'complete',requirements:[],observationRefs:[],
          findingRefs:[],unresolvedQuestions:[],answer:'Native subagent reported a result'}}));
      return {stopReason:'end_turn'};
    }
    if (scenario.startsWith('decision-tool-')) {
      const host = context.find(item => item.ref === 'host:invocation-context')?.value;
      if (kind === 'delegate') {
        assert.ok(!instructions.includes(decisionContract));
        assert.ok(!prompt.slice(0, prompt.indexOf(marker)).includes('final Controller message'));
        await message('worker-result', 'Native Worker ' + actionId);
        return { stopReason: 'end_turn' };
      }

      const decision = fields => ({ schemaVersion: 1, decisionId: attemptId + '-final',
        operationId, contextCursor: host.contextCursor, additions: [], cancellations: [], ...fields });
      const proposal = suffix => decision({
        decisionId: attemptId + '-' + suffix,
        additions: [{ actionId: 'worker-' + suffix, kind: 'delegate', roleId: 'fixture-worker', profileId, objective: 'Native fixture work',
          contextRefs: [], dependsOn: [], expectedResult: 'Report' }],
        waitPolicy: { kind: 'all_requested', targets: [{ kind: 'action', id: 'worker-' + suffix }] },
      });
      const error = context.find(item => item.ref === 'host:decision-error')?.value;
      if (host.outcomes.length || error) {
        if (['decision-tool-invalid', 'decision-tool-only', 'decision-tool-prior-anonymous', 'decision-tool-prior-empty'].includes(scenario)) {
          assert.equal(error.code, 'INVALID_PROPOSAL');
          assert.equal(error.expected, 'valid JSON');
        }
        await message('final', JSON.stringify(decision({ finalAssessment: {
          author: profileId, overall: 'complete', requirements: [], observationRefs: [], findingRefs: [],
          unresolvedQuestions: [], answer: 'Transport complete',
        } })));
        return { stopReason: 'end_turn' };
      }
      const a = JSON.stringify(proposal('a'));
      if (['decision-tool-progress-b', 'decision-tool-prior-id', 'decision-tool-prior-empty'].includes(scenario)) await message('progress', a);
      else if (scenario === 'decision-tool-prior-anonymous') await message(undefined, a);
      else if (scenario !== 'decision-tool-only') await message('progress', 'Native inspection before Controller result');
      await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'tool_call', toolCallId: 'decision-shaped-tool', title: 'Read native result',
        kind: 'read', status: 'in_progress',
      } });
      await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'tool_call_update', toolCallId: 'decision-shaped-tool', status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: a } }],
      } });
      // The test releases only after the real adapter's observe callback.
      for (;;) {
        try { await access(attemptId + '.release'); break; }
        catch (error) { if (error.code !== 'ENOENT') throw error; await sleep(10); }
      }
      if (scenario === 'decision-tool-prior-empty') await message('final', '');
      if (['decision-tool-only', 'decision-tool-prior-id', 'decision-tool-prior-anonymous', 'decision-tool-prior-empty'].includes(scenario)) return { stopReason: 'end_turn' };
      const output = scenario === 'decision-tool-a' ? a :
        ['decision-tool-b', 'decision-tool-progress-b'].includes(scenario) ? JSON.stringify(proposal('b')) : 'not JSON';
      await message('final', output);
      return { stopReason: 'end_turn' };
    }
    if (scenario === 'skill-delivery') {
      assert.deepEqual(skillInstructions,[{id:'checks',version:'v1',status:'complete',instructions:'Selected ACP skill'},
        {id:'partial',version:'v2',status:'truncated',instructions:'Partial'},
        {id:'missing',status:'unavailable',reason:'loader_unavailable'}]);
      await message('result','skills delivered');
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c15r6-interaction') {
      if(objective==='hold'){await writeFile('c15r6-hold-ready','');await stop.promise;return {stopReason:'cancelled'};}
      const source={sessionId};
      const permission=await client.request(c.session.requestPermission,{...source,
        toolCall:{toolCallId:'native-interaction',title:'Native read permission',status:'pending'},
        options:[{optionId:'deny',name:'Deny',kind:'reject_once'},
          {optionId:'option 1',name:'Allow',kind:'allow_always'}]});
      const selected=permission.outcome.outcome==='selected'?permission.outcome.optionId:'cancelled';
      const ask=client.request(c.elicitation.create,{...source,mode:'form',message:'What should happen next?',
        requestedSchema:{type:'object',title:'Next action',properties:{
          choice:{type:'string',title:'Choose an action',pattern:'^(continue|stop)$',oneOf:[{const:'continue',title:'Continue work'},
            {const:'stop',title:'Stop work'}]},
          note:{type:'string',title:'Optional context',description:'Add details if needed'}
        },required:['choice']}});
      for(let i=0;i<30;i++){
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_thought_chunk',
          content:{type:'text',text:'('+i+')'}}});
        if(i%3===0)await sleep(2);
      }
      await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call',
        toolCallId:'tool-a',title:'Read config',kind:'read',status:'in_progress'}});
      await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call',
        toolCallId:'tool-b',title:'Read config',kind:'read',status:'in_progress'}});
      await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call_update',
        toolCallId:'tool-a',status:'completed'}});
      await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call_update',
        toolCallId:'tool-b',status:'failed'}});
      const form=await ask;
      const answer='### Native answer\nPermission: '+selected+'\nChoice: '+(form.action==='accept'?form.content.choice:form.action);
      await message('final',JSON.stringify({schemaVersion:1,operationId,decisionId:attemptId+'-native',
        contextCursor:context.find(x=>x.ref==='host:invocation-context').value.contextCursor,
        additions:[],cancellations:[],finalAssessment:{author:profileId,overall:'complete',requirements:[],
          observationRefs:[],findingRefs:[],unresolvedQuestions:[],answer}}));
      return {stopReason:'end_turn'};
    }
    if (scenario === 'host-elicitation') {
      assert.equal(clientCapabilities?.elicitation?.url, undefined);
      let text = 'unavailable';
      const form = { mode: 'form', sessionId, message: 'Which value?', requestedSchema: {
        type: 'object', properties: { value: { type: 'string' } }, required: ['value'],
      } };
      if (clientCapabilities?.elicitation?.form) {
        assert.equal((await client.request(c.elicitation.create, { ...form, sessionId: 'wrong' })).action, 'cancel');
        const reply = await client.request(c.elicitation.create, form);
        text = reply.action === 'accept' ? reply.content.value : reply.action;
      } else await assert.rejects(client.request(c.elicitation.create, form), error => error.code === -32601);
      await message('result', JSON.stringify({ schemaVersion: 1, operationId, decisionId: 'elicitation-decision', contextCursor: 0,
        additions: [], cancellations: [], finalAssessment: { author: profileId, overall: 'complete', requirements: [],
          observationRefs: [], findingRefs: [], unresolvedQuestions: [], answer: text } }));
      return { stopReason: 'end_turn' };
    }
    if (scenario === 'native-activity') {
      await message('progress', 'ambiguous progress');
      await client.notify(c.session.update, { sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'reasoning chunk' } } });
      await client.notify(c.session.update, { sessionId: 'wrong', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'foreign' } } });
      await client.notify(c.session.update, { sessionId, update: { sessionUpdate: 'plan', entries: [{ content: 'inspect', priority: 'medium', status: 'pending' }] } });
      await client.notify(c.session.update, { sessionId, update: { sessionUpdate: 'tool_call', toolCallId: 'shared', title: 'Read', kind: 'read', status: 'in_progress' } });
      await client.notify(c.session.update, { sessionId, update: { sessionUpdate: 'tool_call_update', toolCallId: 'shared', status: 'completed' } });
      for (;;) {
        try { await access(attemptId + '.release'); break; }
        catch (error) { if (error.code !== 'ENOENT') throw error; await sleep(10); }
      }
      await message('final', 'native result');
      return { stopReason: 'end_turn' };
    }
    if (scenario === 'host-extension') {
      const advertised = clientCapabilities?._meta?.roleOrchestratorExtensions;
      assert.equal(clientCapabilities?.fs?.readTextFile ?? false, false);
      assert.equal(clientCapabilities?.terminal ?? false, false);
      assert.equal(clientCapabilities?._meta?.unrelated, undefined);
      let text = 'unavailable';
      if (advertised?.requests.includes('_ro/echo')) {
        assert.deepEqual(advertised, { requests: ['_ro/echo'], notifications: ['_ro/notice'] });
        await assert.rejects(client.request('_ro/unknown', { sessionId }), error => error.code === -32601);
        await assert.rejects(client.request('_ro/echo', { sessionId: 'wrong' }), error => error.code === -32800);
        const payload = { sessionId, nested: { sessionId: 'opaque', arbitrary: [1, null] }, objective };
        await client.notify('_ro/notice', payload);
        const reply = await client.request('_ro/echo', payload);
        text = reply.answer;
      } else {
        await assert.rejects(client.request('_ro/echo', { sessionId }), error => error.code === -32601);
      }
      await message('result', JSON.stringify({ schemaVersion: 1, operationId, decisionId: 'extension-decision', contextCursor: 0,
        additions: [], cancellations: [], finalAssessment: { author: profileId, overall: 'complete', requirements: [],
          observationRefs: [], findingRefs: [], unresolvedQuestions: [], answer: text } }));
      return { stopReason: 'end_turn' };
    }
    if (scenario === 'host-relay' || scenario === 'host-relay-concurrent') {
      if (objective === 'slow-relay') {
        await writeFile('relay-ready', '');
        while (true) {
          try { await access('relay-go'); break; }
          catch (error) { if (error.code !== 'ENOENT') throw error; await sleep(10); }
        }
      }
      const permission = await client.request(c.session.requestPermission, {
        sessionId, toolCall: { toolCallId: 'shared-native-id', title: objective, locations: [{ path: '/example' }] },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }],
      });
      let text = permission.outcome.outcome === 'selected' ? permission.outcome.optionId : 'cancelled';
      if (clientCapabilities?.fs?.readTextFile && text === 'allow') {
        const result = await client.request(c.fs.readTextFile, { sessionId, path: '/example' });
        text += ':' + result.content;
      }
      if(scenario==='host-relay-concurrent'){
        const form=await client.request(c.elicitation.create,{sessionId,mode:'form',toolCallId:'shared-native-id',
          message:'Old worker form',requestedSchema:{type:'object',properties:{value:{type:'string'}},required:['value']}});
        assert.equal(form.action,'accept');text+=':'+form.content.value;
        const payload={sessionId,objective,nested:{sessionId:'opaque'}};
        await client.notify('_ro/notice',payload);
        const ext=await client.request('_ro/echo',payload);text+=':'+ext.answer;
      }
      assert.equal(Boolean(clientCapabilities?.terminal), false);
      if (objective === 'slow-relay') await writeFile('relay-result', text);
      await message('result', JSON.stringify({
        schemaVersion: 1, operationId, decisionId: 'relay-decision', contextCursor: 0, additions: [], cancellations: [],
        finalAssessment: { author: profileId, overall: 'complete', requirements: [], observationRefs: [],
          findingRefs: [], unresolvedQuestions: [], answer: text },
      }));
      return { stopReason: 'end_turn' };
    }
    // Same raw events and real MCP calls for historical A/B/C and current D.
    // No version-specific output is manufactured in this SDK fixture.
    if (scenario === 'c21r-compare-sparse') {
      assert.equal(kind,'controller');
      const events=[
        {sessionUpdate:'tool_call',toolCallId:'call-123',title:'git show HEAD',kind:'execute',status:'in_progress'},
        {sessionUpdate:'tool_call_update',toolCallId:'call-123',status:'completed',
          content:[{type:'content',content:{type:'text',text:'Synthetic receipt 🧪'}}]},
      ];
      for(const update of events) await client.notify(c.session.update,{sessionId,update});
      const rpc=async(id,name,args)=>{
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})});
        assert.equal(response.status,200);
        const wire=await response.text();
        const packet=JSON.parse(wire);
        assert.ok(packet.result,wire);
        return {value:JSON.parse(packet.result.content[0].text),wireBytes:Buffer.byteLength(wire)};
      };
      const directory=await rpc(1,'evidence_list',{});
      assert.equal(directory.value.kind,'available');
      const records=directory.value.items.filter(item=>item.provenance?.sourceId==='call-123');
      assert.equal(records.length,2);
      const fetched=await rpc(2,'evidence_fetch',{ref:records[1].ref,offset:0});
      assert.equal(fetched.value.kind,'chunk');
      assert.deepEqual(fetched.value.item.native,records[1].native);
      assert.equal(fetched.value.item.ref,records[1].ref);
      const original=JSON.parse(Buffer.from(fetched.value.base64,'base64').toString('utf8'));
      assert.deepEqual(JSON.parse(original.json),events[1]);
      await writeFile('c21r-sparse-comparison.json',JSON.stringify({events,directory,fetched}));
      const proposal=await rpc(3,'submit_decision',{intent:{finalAssessment:{
        overall:'complete',answer:'  # Result 🌍\n  ',observationRefs:[records[1].ref],
      }}});
      assert.equal(proposal.value.kind,'proposal_pending');
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c18n-live') {
      assert.equal(kind,'controller');
      assert.match(prompt,/ControllerIntent reference/);
      assert.match(prompt,/evidence_list/);
      const call=async(id,name,args)=>{
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})});
        assert.equal(response.status,200);
        const payload=await response.json();
        return JSON.parse(payload.result.content[0].text);
      };
      const nativeName='c18n-native-inspection';
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId:nativeName,title:'Native inspection',kind:'read',status:'in_progress',
      }});
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:nativeName,title:'Native inspection',status:'completed',
        content:[{type:'content',content:{type:'text',text:'native source receipt'}}],
      }});
      const statusless={
        sessionUpdate:'tool_call_update',toolCallId:nativeName,
        content:[{type:'content',content:{type:'text',text:'status-less update'}}],
      };
      await client.notify(c.session.update,{sessionId,update:statusless});
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId:'parallel-native',title:'Parallel',kind:'execute',
      }});
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:nativeName,title:'Changed title',
      }});
      // Equal payloads around a distinct update are separate native receipts.
      await client.notify(c.session.update,{sessionId,update:statusless});
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:nativeName,status:'in_progress',
      }});
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:'unknown-native',status:'completed',
      }});
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:nativeName,title:null,kind:null,
      }});
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:nativeName,status:'failed',
      }});
      const directory=await call(1,'evidence_list',{});
      assert.equal(directory.kind,'available');
      const records=directory.items.filter(item=>item.provenance?.sourceId===nativeName);
      assert.equal(records.length,8);
      const matched=await call(22,'evidence_list',{query:{nativeToolCallId:nativeName}});
      assert.equal(matched.total,directory.total);
      assert.deepEqual(matched.items,records);
      assert.equal(matched.resumeCursor.index,directory.total);
      const positional=await call(23,'evidence_fetch',{ref:{index:records[2].index}});
      const canonical=await call(24,'evidence_fetch',{ref:records[2].ref,representation:'value'});
      assert.deepEqual(positional,canonical);
      assert.equal(positional.kind,'value');
      assert.equal(positional.item.ref,records[2].ref);
      assert.equal(typeof positional.value.json,'string');
      assert.deepEqual(JSON.parse(positional.value.json),statusless);
      assert.deepEqual((await call(25,'evidence_list',{query:{nativeToolCallId:'unknown-native'}})).items,
        directory.items.filter(item=>item.native?.nativeToolCallId==='unknown-native'));
      assert.deepEqual(records[0].native,{eventKind:'tool_call',nativeToolCallId:nativeName,namespace:sessionId,
        title:'Native inspection',kind:'read',status:'in_progress'});
      assert.deepEqual(records[1].native,{eventKind:'tool_call_update',nativeToolCallId:nativeName,namespace:sessionId,
        title:'Native inspection',kind:'read',status:'completed',contentKinds:['content'],inheritedFields:['kind']});
      assert.deepEqual(records[2].native,{eventKind:'tool_call_update',nativeToolCallId:nativeName,namespace:sessionId,
        title:'Native inspection',kind:'read',contentKinds:['content'],inheritedFields:['title','kind']});
      assert.deepEqual(records[3].native,{eventKind:'tool_call_update',nativeToolCallId:nativeName,namespace:sessionId,
        title:'Changed title',kind:'read',inheritedFields:['kind']});
      assert.notEqual(records[4].ref,records[2].ref);
      assert.equal(records[4].native.title,'Changed title');
      assert.equal(records[2].native.title,'Native inspection');
      assert.deepEqual(records[5].native,{eventKind:'tool_call_update',nativeToolCallId:nativeName,namespace:sessionId,
        title:'Changed title',kind:'read',status:'in_progress',inheritedFields:['title','kind']});
      assert.deepEqual(directory.items.find(item=>item.native?.nativeToolCallId==='unknown-native').native,
        {eventKind:'tool_call_update',nativeToolCallId:'unknown-native',namespace:sessionId,status:'completed'});
      assert.deepEqual(records[6].native,{eventKind:'tool_call_update',nativeToolCallId:nativeName,namespace:sessionId});
      assert.deepEqual(records[7].native,{eventKind:'tool_call_update',nativeToolCallId:nativeName,namespace:sessionId,status:'failed'});
      const filtered=await call(26,'evidence_list',{query:{relatedTo:records[1].ref,status:'completed',previewBytes:80}});
      assert.equal(filtered.kind,'available');
      assert.deepEqual(filtered.items.map(item=>item.ref),[records[1].ref]);
      assert.equal(filtered.items[0].preview.kind,'prefix');
      assert.deepEqual((await call(27,'evidence_list',{})).items,directory.items);
      assert.deepEqual((await call(28,'evidence_fetch',{ref:records[2].ref,representation:'value'})),canonical);
      // The ACP notification exposes a native ID, not the bridge's trusted
      // request identity. Even an exact reflected response cannot establish
      // RO ownership; a same-name unrelated tool must also survive.
      const mirrors=[];
      for(const [id,method,args] of [[29,'evidence_list',{}],[30,'evidence_fetch',{ref:records[2].ref,representation:'value'}]]){
        const result=await call(id,method,args);
        const toolCallId='c35-echo-'+id;
        await client.notify(c.session.update,{sessionId,update:{
          sessionUpdate:'tool_call',toolCallId,title:method,kind:'read',status:'completed',rawOutput:result,
        }});
        mirrors.push(toolCallId);
      }
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId:'c35-same-name-external',title:'evidence_list',kind:'read',status:'completed',
      }});
      const echoed=await call(31,'evidence_list',{});
      assert.equal(echoed.total,directory.total+3);
      assert.deepEqual(echoed.items.slice(0,directory.items.length),directory.items);
      const more=await call(35,'evidence_list',{cursor:echoed.nextCursor});
      assert.deepEqual([...echoed.items,...more.items].slice(-3).map(item=>item.native.nativeToolCallId),
        [...mirrors,'c35-same-name-external']);
      const related=await call(32,'evidence_list',{query:{relatedTo:records[1].ref}});
      assert.deepEqual(related.items.map(item=>item.ref),records.map(item=>item.ref));
      assert.deepEqual(await call(33,'evidence_fetch',{ref:records[2].ref,representation:'value'}),canonical);
      const sparse=await call(21,'evidence_fetch',{ref:records[2].ref,offset:0});
      assert.deepEqual(sparse.item.native,records[2].native);
      const originalSparse=JSON.parse(JSON.parse(Buffer.from(sparse.base64,'base64').toString('utf8')).json);
      assert.deepEqual(originalSparse,statusless);
      const native=records.find(item=>item.native?.status==='completed');
      assert.ok(native,JSON.stringify(directory));
      assert.match(native.ref,/^evidence:[a-f0-9]{64}$/);
      assert.equal(native.source,'provider_reported');
      assert.equal(native.provenance.kind,'provider_tool');
      const bytes=await call(2,'evidence_fetch',{ref:native.ref,offset:0});
      assert.equal(bytes.kind,'chunk');
      assert.equal(bytes.item.ref,native.ref);
      assert.deepEqual(bytes.item.native,native.native);
      assert.match(Buffer.from(bytes.base64,'base64').toString('utf8'),/Native inspection/);
      const original=await call(3,'submit_decision',{intent:{finalAssessment:{
        overall:'complete',answer:'before',requirements:[{
          requirementId:'native',status:'fulfilled',observationRefs:['evidence:does-not-exist'],
        }],
      }}});
      assert.equal(original.kind,'proposal_pending');
      assert.equal(original.preflight.kind,'checked');
      assert.match(original.preflight.issues[0].path,/requirements\[0\]\.observationRefs\[0\]/);
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId:'after-warning',title:'Native tool after warning',
        kind:'read',status:'completed',
      }});
      const answer='# Нативный результат\n\nПроверено: 🌍 `code`';
      const corrected=await call(4,'submit_decision',{intent:{finalAssessment:{
        overall:'complete',answer,requirements:[{
          requirementId:'native',status:'fulfilled',observationRefs:[native.ref],
        }],
      }},replaces:original.proposalRef});
      assert.equal(corrected.kind,'proposal_pending');
      assert.deepEqual(corrected.preflight.issues,[]);
      await message('post-submission','Native final text is not ControllerIntent');
      return {stopReason:'end_turn'};
    }
    if (scenario.startsWith('c35r6-mixed-execute')) {
      assert.equal(kind,'controller');
      const portCalls={}; let bytes=0;
      const call=async(id,name,args)=>{
        portCalls[name]=(portCalls[name]??0)+1;
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})});
        assert.equal(response.status,200);
        const wire=await response.text();
        bytes+=Buffer.byteLength(wire);
        const payload=JSON.parse(wire);
        assert.ok(payload.result,wire);
        return JSON.parse(payload.result.content[0].text);
      };
      const wrapper='c35r6-mixed-execute';
      const opened={sessionUpdate:'tool_call',toolCallId:wrapper,title:'execute',kind:'execute',status:'pending'};
      await client.notify(c.session.update,{sessionId,update:opened});
      // Inside one native execute wrapper: two RO reads, an independent local
      // action and a repeated read. None of the port calls publishes a provider
      // event; the wrapper itself has no protocol link to them.
      const first=await call(1,'evidence_list',{});
      const own=first.items.find(item=>item.native?.nativeToolCallId===wrapper);
      assert.ok(own,'the wrapper event itself is already observed');
      assert.equal(own.provenance.kind,'provider_tool');
      assert.equal(own.provenance.sourceId,wrapper);
      const fetched=await call(2,'evidence_fetch',{ref:own.ref,representation:'value'});
      assert.equal(fetched.kind,'value');
      assert.deepEqual(JSON.parse(fetched.value.json),opened);
      const progress={sessionUpdate:'tool_call_update',toolCallId:wrapper,status:'in_progress'};
      await client.notify(c.session.update,{sessionId,update:progress});
      const effect=()=>appendFile('c35r6-mixed-action.txt','independent action\n');
      if(!scenario.endsWith('-pure'))await effect();
      if(scenario.endsWith('-double'))await effect();
      const repeated=await call(3,'evidence_list',{});
      assert.deepEqual(repeated.items.slice(0,first.total),first.items,'direct reads preserve the saved prefix');
      assert.equal(repeated.total,first.total+1);
      const query={nativeToolCallId:wrapper,limit:1,previewBytes:64};
      const firstPage=await call(31,'evidence_list',{query});
      for(let index=0;index<2;index++)
        assert.deepEqual(await call(32+index,'evidence_list',{query}),firstPage);
      const secondPage=await call(34,'evidence_list',{query,cursor:firstPage.nextCursor});
      assert.equal(firstPage.items[0].ref,own.ref);
      assert.equal(secondPage.items[0].ref,repeated.items[1].ref);
      const completed={sessionUpdate:'tool_call_update',toolCallId:wrapper,status:'completed',
        content:[{type:'content',content:{type:'text',text:'mixed execute result'}}]};
      await client.notify(c.session.update,{sessionId,update:completed});
      const after=await call(4,'evidence_list',{});
      assert.equal(after.total,repeated.total+1);
      const filtered=await call(5,'evidence_list',{query:{nativeToolCallId:wrapper}});
      assert.equal(filtered.total,3);
      assert.deepEqual(filtered.items.map(item=>item.native.eventKind),['tool_call','tool_call_update','tool_call_update']);
      assert.ok(filtered.items.every(item=>item.provenance.kind==='provider_tool'&&item.provenance.sourceId===wrapper));
      const original=await call(6,'evidence_fetch',{ref:filtered.items[2].ref,representation:'value'});
      assert.equal(original.kind,'value');
      assert.deepEqual(JSON.parse(original.value.json),completed);
      const proposal=await call(7,'submit_decision',{intent:{finalAssessment:{
        overall:'complete',answer:'Mixed execute retained',requirements:[{
          requirementId:'native',status:'fulfilled',observationRefs:[filtered.items[2].ref],
        }],
      }}});
      assert.equal(proposal.kind,'proposal_pending');
      await writeFile('c35r6-mixed-execute.json',JSON.stringify({
        providerEventNotifications:[opened,progress,completed],
        portCalls,wireBytes:bytes,uniqueSourceRefs:filtered.items.map(item=>item.ref),
        directoryTotals:{before:first.total,repeated:repeated.total,after:after.total,filtered:filtered.total},
      }));
      await message('mixed-final','Native final text is not ControllerIntent');
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c18-large') {
      assert.match(prompt,/ControllerIntent reference/);
      const answer='界'.repeat(650_000);
      const body=JSON.stringify({jsonrpc:'2.0',id:42,method:'tools/call',
        params:{name:'submit_decision',arguments:{intent:{finalAssessment:{overall:'complete',answer}}}}});
      assert.ok(Buffer.byteLength(body,'utf8')>1_900_000&&Buffer.byteLength(body,'utf8')<2*1024*1024);
      const result=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},body});
      assert.equal(result.status,200);
      const packet=await result.json();
      assert.equal(JSON.parse(packet.result.content[0].text).kind,'proposal_pending');
      await message('native-last','Native final text is not the decision');
      return {stopReason:'end_turn'};
    }
    if (scenario.startsWith('c36r1-capture-')) {
      const mode=scenario.slice('c36r1-capture-'.length);
      const send=(toolCallId, size=0, status='completed')=>client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId,title:'Title '+toolCallId,kind:'read',status,
        ...(size && {rawInput:{body:'a'.repeat(size)}}),
        ...(status==='pending' && {locations:[{path:'/project/source.js',line:7}]}),
      }});
      if (mode==='permission') {
        await send('1',70000,'pending');
        const reply=await client.request(c.session.requestPermission,{sessionId,toolCall:{toolCallId:'1'},
          options:[{optionId:'deny',name:'Reject once',kind:'reject_once'}]});
        assert.deepEqual(reply.outcome,{outcome:'selected',optionId:'deny'});
      } else if (mode==='window') {
        for (let index=0;index<400;index++) await send(String(index),10);
      } else {
        await send('1',65400);
        await send('2');
        if (mode==='many') {
          for (let index=0;index<700;index++) await send('small-'+index);
        }
        await message(undefined,'intermediate');
        await send('final-boundary');
      }
      const answer='Independent final 🧪';
      const declaration=JSON.stringify({finalAssessment:{overall:'complete',answer}});
      await message(undefined,declaration.slice(0,-4));
      await message(undefined,declaration.slice(-4));
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c36r3-rejected-capture' || scenario === 'c36r3-valid-capture') {
      const emit = (toolCallId,size) => client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId,title:'Fixture capture',status:'completed',
        rawOutput:'x'.repeat(size),
      }});
      await emit('known-large',500000);
      await emit(scenario === 'c36r3-rejected-capture' ? ' ' : 'accepted-large',400000);
      await message('final',JSON.stringify({finalAssessment:{overall:'complete',answer:'Independent result'}}));
      return {stopReason:'end_turn'};
    }
    if (['c36-hybrid-capture','c36r2-protected-window'].includes(scenario)) {
      if (context.some(item=>item.value?.kind==='native_capture_coverage')) {
        await message('final',JSON.stringify({finalAssessment:{overall:'complete',answer:'Coverage delivered'}}));
        return {stopReason:'end_turn'};
      }
      let id=0;
      const call=async(name,args)=>{
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})});
        return JSON.parse((await response.json()).result.content[0].text);
      };
      const send=(toolCallId,size)=>client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId,title:toolCallId,status:'completed',rawOutput:'x'.repeat(size),
      }});
      const get=async nativeToolCallId=>(await call('evidence_list',{query:{nativeToolCallId}})).items[0];
      const fetchEvidence=ref=>call('evidence_fetch',{ref,representation:'value'});
      if (scenario === 'c36r2-protected-window') {
        // An ACP response confirms that the client handled the preceding
        // notifications. MCP reads use a separate connection and can overtake
        // those notifications, even after notify() has written them.
        const drainUpdates = async () => {
          const reply = await client.request(c.session.requestPermission,{sessionId,
            toolCall:{toolCallId:'capture-barrier'},
            options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]});
          assert.deepEqual(reply,{outcome:{outcome:'cancelled'}});
        };
        try {
          await send('protected',500000);
          await drainUpdates();
          const anchor = await get('protected');
          const finding = {findingId:'protected-window',subject:'Capture',claim:'Protected body',supports:[anchor.ref]};
          assert.equal((await call('publish_findings',{findings:[finding]})).kind,'committed');
          for (let index=1; index<400; index++) await send('small-'+index,10);
          await drainUpdates();
          const before = new Map();
          for (let index=1; index<400; index++) {
            const item = await get('small-'+index);
            if (item) before.set(item.ref,await fetchEvidence(item.ref));
          }
          assert.ok(before.size>250);
          for (let index=0; index<340; index++) await send('cannot-fit-'+index,400000);
          await drainUpdates();
          for (const [ref,value] of before) {
            assert.equal(value.kind,'value');
            assert.deepEqual(await fetchEvidence(ref),value);
          }
          const anchorBody = await call('evidence_fetch',{ref:anchor.ref,representation:'chunk',maxBytes:128});
          assert.equal(anchorBody.kind,'chunk');
          assert.ok(anchorBody.totalBytes>500000);
          const newest = await get('cannot-fit-339');
          if (newest) assert.equal(newest.captureState,'never_captured');
        } catch (error) {
          await writeFile('protected-window-error.txt',String(error));
          throw error;
        }
        await message('final',JSON.stringify({finalAssessment:{overall:'complete',answer:'Protected window preserved'}}));
        return {stopReason:'end_turn'};
      }
      await send('published',16*1024);
      await send('old',16*1024);
      const published=await get('published');
      const old=await get('old');
      assert.equal((await fetchEvidence(old.ref)).kind,'value');
      const finding={findingId:'c36-capture-anchor',subject:'FIFO',claim:'An observation cited before saturation.',supports:[published.ref]};
      assert.equal((await call('publish_findings',{findings:[finding]})).kind,'committed');
      for(let index=0;index<160;index++) await send('result-'+index,16*1024);
      await send('oversized',800*1024);
      const recent=await get('result-159');
      const missing=await get('oversized');
      assert.equal((await get('old')).ref,old.ref);
      assert.equal((await get('old')).captureState,'evicted');
      assert.equal((await fetchEvidence(old.ref)).reason,'evicted');
      assert.equal((await fetchEvidence(missing.ref)).reason,'never_captured');
      assert.equal((await fetchEvidence(recent.ref)).kind,'value');
      assert.equal((await fetchEvidence(published.ref)).kind,'value');
      assert.equal((await call('publish_findings',{findings:[finding]})).kind,'previously_committed');
      await message('final',JSON.stringify({finalAssessment:{overall:'complete',answer:'Independent final result'}}));
      return {stopReason:'end_turn'};
    }
    if (scenario.startsWith('c20r-')) {
      const mode=scenario.slice('c20r-'.length);
      if(mode==='limit-reopen')await writeFile('c35r7-reopened-prompt.txt',prompt);
      const answer='# Result\nПроверка 🧪\n{"value":"a\\b"}';
      const json=JSON.stringify({finalAssessment:{overall:'complete',answer}});
      const update=(toolCallId,title='tool',sessionUpdate='tool_call_update')=>client.notify(c.session.update,{sessionId,update:{
        sessionUpdate,toolCallId,title,status:'in_progress',
      }});
      const flood=async(count=170)=>{for(let i=0;i<count;i++)await update('flood','native '+i+' '+'.'.repeat(8000));};
      const big=async(id)=>{for(let i=0;i<6;i++)await message(id,'界'.repeat(65000));};
      if(mode==='mid-message'){
        // A previously published exact prefix must not be mistaken for the final result.
        await message('final',json.slice(0,24));
        await flood();
        await message('final',json.slice(24));
      }else if(mode==='oversized'||mode==='new-id'||mode==='anonymous-too-large'){
        const id=mode==='anonymous-too-large'?undefined:'previous';
        await big(id);
        if(mode==='new-id')await message('final',json);
        else await message(id,json);
      }else if(mode==='anonymous'||mode==='anonymous-identity-limit'){
        await message(undefined,'old progress');
        await flood();
        if(mode==='anonymous-identity-limit'){
          // Bounded identity registry cannot prove novelty for all omitted IDs.
          for(let i=0;i<140;i++)await update('id-'+i+'x'.repeat(8000));
        }
        await update('new-call','new tool','tool_call');
        await message(undefined,json.slice(0,30));
        await update('new-call','new tool','tool_call');
        await update('new-call','status only');
        await message(undefined,json.slice(30));
      }else if(mode==='correction'){
        await flood();
        const correction=context.find(item=>item.ref==='host:decision-error');
        await message('final',correction?json:'not JSON after history overflow');
      }else if(mode==='worker-anonymous'){
        await message(undefined,'first ');
        await flood();
        await update('fresh','new tool','tool_call');
        await message(undefined,'second 🧪');
      }else if(mode==='split-surrogate'){
        await flood();
        await message('final','x'.repeat(100)+'\ud83e');
        await update('flood','tool completion');
        await message('final','\uddea');
      }else if(mode.startsWith('limit-')){
        // Exact 1 MiB capture boundary. The complete native result is produced
        // first, so the history boundary and the result boundary are measured
        // separately. Sizes are computed from the same update objects the
        // provider serializes, including the multibyte variant.
        const limit=1024*1024;
        const toolUpdate=(toolCallId,title)=>({sessionUpdate:'tool_call',toolCallId,title,status:'in_progress'});
        const sendTool=async(toolCallId,title)=>client.notify(c.session.update,{sessionId,update:toolUpdate(toolCallId,title)});
        const size=(toolCallId,title)=>Buffer.byteLength(JSON.stringify(toolUpdate(toolCallId,title)));
        const pad=mode==='limit-multibyte'?'界':'x';
        await message('final',json);
        let total=Buffer.byteLength(JSON.stringify({sessionUpdate:'agent_message_chunk',messageId:'final',
          content:{type:'text',text:json}}));
        const fillerBase=size('pad-final','');
        let index=0;
        for(;;){
          const title=pad.repeat(2000)+' '+index;
          const bytes=size('pad-'+index,title);
          if(total+bytes+fillerBase>limit)break;
          await sendTool('pad-'+index,title);
          total+=bytes;index++;
        }
        const rest=limit-total-fillerBase;
        assert.ok(rest>=0,'padding must leave room for the exact filler');
        const unit=Buffer.byteLength(pad);
        const filler=pad.repeat(Math.floor(rest/unit))+'x'.repeat(rest%unit);
        assert.equal(Buffer.byteLength(filler),rest);
        await sendTool('pad-final',filler);
        total+=size('pad-final',filler);
        assert.equal(total,limit);
        if(mode.startsWith('limit-over')||mode==='limit-reopen'){
          const omitted=['over-1','over-2','over-3'];
          for(const extra of omitted)await sendTool(extra,'crossing');
          await writeFile('c35r7-omitted-events.json',JSON.stringify(omitted));
          if(mode==='limit-over-error')throw new Error('synthetic failure after overflow');
          if(mode==='limit-over-cancel'){
            await writeFile('c20r-ready','');
            await stop.promise;
            return {stopReason:'cancelled'};
          }
        }
      }else if(mode==='result-exact'||mode==='result-over'){
        // Exact 1 MiB current-result boundary with several native chunks.
        const limit=1024*1024;
        const prefix='{"finalAssessment":{"overall":"complete","answer":"';
        const suffix='"}}';
        const text=prefix+'x'.repeat(limit-Buffer.byteLength(prefix)-Buffer.byteLength(suffix))+suffix;
        assert.equal(Buffer.byteLength(text),limit);
        const chunks=4;
        const step=Math.floor(text.length/chunks);
        for(let i=0;i<chunks;i++)await message('final',text.slice(i*step,i===chunks-1?text.length:(i+1)*step));
        if(mode==='result-over')await message('final','y');
      }else if(mode==='cancel'||mode==='deadline'||mode==='disconnect'||mode==='refusal'){
        await flood();
        await message('final',json);
        if(mode==='refusal')return {stopReason:'refusal'};
        if(mode==='disconnect')process.exit(1);
        await writeFile('c20r-ready','');
        await stop.promise;
        return {stopReason:'cancelled'};
      }else if(mode==='many-chunks'){
        await flood();
        for(let i=0;i<50000;i++)await message('final','abcdefghij');
      }else if(mode.startsWith('scale-')){
        const mib=Number(mode.slice(6));
        await flood(Math.ceil(mib*1024*1024/8000));
        await message('final',answer);
      }else throw Error('unknown C20-R fixture '+mode);
      return {stopReason:'end_turn'};
    }
    if (scenario.startsWith('c25-')) {
      if(scenario.startsWith('c25-r2-deep-')){
        const [,shape,depth]=scenario.match(/deep-(\w+)-(\d+)$/);
        const rawInput=opaqueDetails(shape,Number(depth));
        const reply=await client.request(c.session.requestPermission,{sessionId,
          toolCall:{toolCallId:'deep',title:'Opaque permission',kind:'edit',rawInput},
          options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]});
        await message('c25-final',reply.outcome.outcome==='selected'?'selected':'cancelled');
        return {stopReason:'end_turn'};
      }
      if(scenario==='c25-r2-client-gap'){
        const toolCallId='gap-tool';
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call',toolCallId,
          title:'Initial location',kind:'edit',locations:[{path:'/old'}],status:'pending'}});
        const permit=async()=>client.request(c.session.requestPermission,{sessionId,toolCall:{toolCallId,status:'pending'},
          options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]});
        assert.equal((await permit()).outcome.outcome,'selected');
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call_update',toolCallId,
          title:'Changed location',locations:[{path:'/new'}],rawInput:{opaque:c25Payload()}}});
        assert.equal((await permit()).outcome.outcome,'selected');
        await message('c25-final',JSON.stringify({finalAssessment:{overall:'complete',answer:'native work completed'}}));
        return {stopReason:'end_turn'};
      }
      if(scenario==='c25-r-stale'){
        const update=async u=>client.notify(c.session.update,{sessionId,update:u});
        await update({sessionUpdate:'tool_call',toolCallId:'changed',title:'Old title',kind:'read',
          locations:[{path:'/old'}],rawInput:{old:true},content:[{type:'content',content:{type:'text',text:'old content'}}]});
        await update({sessionUpdate:'tool_call',toolCallId:'stable',title:'Stable title',kind:'edit',
          locations:[{path:'/stable'}],rawInput:{stable:true}});
        await update({sessionUpdate:'tool_call',toolCallId:'large',title:'Large initial',kind:'edit',
          locations:[{path:'/large'}],rawInput:{text:c25Payload()}});
        await update({sessionUpdate:'tool_call_update',toolCallId:'changed',title:'New title',kind:'edit',
          locations:[{path:'/new'}],rawInput:{new:true},content:[]});
        // Null rawInput means no change; empty collections replace.
        await update({sessionUpdate:'tool_call_update',toolCallId:'stable',rawInput:null,content:[],locations:null});
        for(const toolCall of [
          {toolCallId:'changed',status:'pending'},
          {toolCallId:'stable',status:'pending'},
          {toolCallId:'large',status:'pending'},
          {toolCallId:'changed',title:'Permission title',kind:'delete',locations:[],rawInput:{own:true},content:[]},
          {toolCallId:'stable',title:'Own changed title',kind:'delete',locations:[],rawInput:{own:true},content:[]},
          {toolCallId:'stable',status:'pending'},
          {toolCallId:'changed',title:null,kind:null,status:'pending',locations:[],content:[]},
        ]){
          const reply=await client.request(c.session.requestPermission,{sessionId,toolCall,
            options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]});
          assert.deepEqual(reply.outcome,{outcome:'selected',optionId:'deny'});
        }
        await message('c25-final','native work completed');
        return {stopReason:'end_turn'};
      }
      if(scenario.startsWith('c25-r-wire-permission')){
        const contentOnly=scenario.endsWith('-content'), combined=scenario.endsWith('-combined');
        const text='\\'.repeat((combined?5:10)*1024*1024)+'界"';
        const rawInput=contentOnly?{text:'界\\"'}:{text};
        const content=[{type:'content',content:{type:'text',text:contentOnly||combined?text:'界\\"'}}];
        const reply=await client.request(c.session.requestPermission,{sessionId,
          toolCall:{toolCallId:'wire',title:'Actual large permission',kind:'edit',rawInput,content},
          options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]});
        assert.deepEqual(reply.outcome,{outcome:'selected',optionId:'deny'});
        await message('c25-final',kind==='controller'?JSON.stringify({finalAssessment:{overall:'complete',answer:'native work completed'}}):'native work completed');
        return {stopReason:'end_turn'};
      }
      if(scenario==='c25-r-cleanup-live'){
        // Keep the leader alive even after the protocol pipes close.
        setInterval(()=>{},1000);
        // ready() observes existence: publish only a completely written PID.
        await writeFile('c25r-leader.pid.tmp',String(process.pid));
        await rename('c25r-leader.pid.tmp','c25r-leader.pid');
        await message('c25-final',JSON.stringify({finalAssessment:{overall:'complete',answer:'trusted terminal answer'}}));
        return {stopReason:'end_turn'};
      }
      // C25-R: use actual meaningful permission data, not _meta padding.
      if(scenario==='c25-r-permission-pending'){
        await Promise.all([0,1].map(i=>client.request(c.session.requestPermission,{sessionId,
          toolCall:{toolCallId:'pending-'+i,title:'Pending '+i,kind:'edit',
            rawInput:{text:String(i)+'界\\'.repeat(1_200_000)}},
          options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]})));
        return {stopReason:'cancelled'};
      }
      if (scenario.startsWith('c25-r-permission-')) {
        const large = scenario === 'c25-r-permission-large';
        for (let i=0;i<6;i++) {
          const text = String(i) + '界\\'.repeat(large ? 600_000 : 60);
          const reply = await client.request(c.session.requestPermission,{sessionId,
            toolCall:{toolCallId:'c25r-permission-'+i,title:'Permission '+i,kind:'edit',
              rawInput:{text},content:[{type:'content',content:{type:'text',text}}]},
            options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]});
          assert.deepEqual(reply.outcome,{outcome:'selected',optionId:'deny'});
          await writeFile('c25r-permission-'+i+'.ready','');
          for(;;){
            try{await access('c25r-permission-'+i+'.release');break;}
            catch(error){if(error.code!=='ENOENT')throw error;await sleep(5);}
          }
        }
        await message('c25-final','native work completed');
        return {stopReason:'end_turn'};
      }
      if (scenario.startsWith('c25-r-frame-')) {
        const mib=Number(scenario.slice('c25-r-frame-'.length));
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call',toolCallId:'c25r-frame',
          title:'Large native tool',kind:'read',status:'in_progress',
          content:[{type:'content',content:{type:'text',text:'x'.repeat(mib*1024*1024-1024)}}]}});
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call_update',toolCallId:'c25r-frame',status:'completed'}});
        await message('c25-final','native work completed');
        return {stopReason:'end_turn'};
      }
      if (scenario === 'c25-fake-limit') throw new RequestError(-32000, 'Incoming ACP data exceeds the configured 1048576 byte limit');
      if (scenario === 'c25-large-host') await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'tool_call', toolCallId: 'c25-known', title: 'Previously retained tool', kind: 'edit',
        locations: [{path:'/project/known.txt'}], rawInput: {text:'known'}, status:'pending',
      } });
      if (scenario === 'c25-limit-after' || scenario === 'c25-race-limit' || ['c25-large-notification','c25-large-series','c25-large-mcp','c25-large-text','c25-large-incomplete','c25-large-host','c25-cancel-receive'].includes(scenario)) {
        const count = scenario === 'c25-large-series' ? 8 : 1;
        for (let i = 0; i < count; i++) {
          const toolCallId = i === 0 ? 'c25-tool' : 'c25-tool-' + i;
          await client.notify(c.session.update, { sessionId, update: {
            sessionUpdate: 'tool_call', toolCallId, title: 'Large native tool',
            kind: 'read', status: 'in_progress',
            content: [{ type: 'content', content: { type: 'text',
              text: scenario === 'c25-limit-after' || scenario === 'c25-race-limit' ? c25OverLimit() : c25Payload() } }],
          } });
          await client.notify(c.session.update, { sessionId, update: {
            sessionUpdate: 'tool_call_update', toolCallId, status: 'completed',
          } });
        }
      }
      if (scenario === 'c25-large-permission' || scenario === 'c25-large-host') {
        const reply = await client.request(c.session.requestPermission, { sessionId,
          _meta: { payload: c25Payload() },
          toolCall: { toolCallId: scenario === 'c25-large-host' ? 'c25-tool' : 'c25-permission', title: 'Native permission', kind: 'edit',
            locations: [{ path: '/project/config.json' }], rawInput: { text: 'enabled' },
            ...(scenario === 'c25-large-host' && {content:[{type:'content',content:{type:'text',text:'permission content'}}]}) },
          options: [{ optionId: 'deny', name: 'Deny', kind: 'reject_once' }],
        });
        assert.deepEqual(reply.outcome, { outcome: 'selected', optionId: 'deny' });
      }
      if (scenario === 'c25-large-host') {
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call_update',toolCallId:'c25-known',status:'in_progress'}});
        const reply=await client.request(c.session.requestPermission,{sessionId,
          toolCall:{toolCallId:'c25-known',status:'pending'},
          options:[{optionId:'deny',name:'Deny known',kind:'reject_once'}]});
        assert.deepEqual(reply.outcome,{outcome:'selected',optionId:'deny'});
      }
      if (scenario === 'c25-large-mcp') {
        const response = await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:77,method:'tools/call',params:{
            name:'submit_decision',arguments:{intent:{finalAssessment:{overall:'complete',answer:'native work completed'}}}}})});
        assert.equal(JSON.parse((await response.json()).result.content[0].text).kind,'proposal_pending');
        await writeFile('c25-proposal.ready','');
        for (;;) {
          try { await access('c25-proposal.release'); break; }
          catch (error) { if (error.code !== 'ENOENT') throw error; await sleep(10); }
        }
      }
      if (scenario === 'c25-large-text' || scenario === 'c25-large-incomplete' || scenario === 'c25-large-host') {
        const answer = scenario === 'c25-large-text' ? '\\'.repeat(300000) :
          scenario === 'c25-large-incomplete' ? 'x'.repeat(1100000) : 'native work completed';
        await message('c25-final', JSON.stringify({finalAssessment:{overall:'complete',answer}}));
      } else await message('c25-final', 'native work completed');
      return { stopReason: 'end_turn', ...(scenario === 'c25-large-response' && { _meta: { payload: c25Payload() } }) };
    }
    if (scenario.startsWith('c20-overflow-')) {
      // Complete the long ordinary event stream *before* sending the valid
      // final result. All individual frames are below the transport bound.
      for(let i=0;i<170;i++) await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:'large-native',
        title:'native '+i+' '+'.'.repeat(8000),status:'in_progress',
      }});
      const answer='late final after capture';
      if(scenario==='c20-overflow-intent-mcp'){
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:77,method:'tools/call',params:{
            name:'submit_decision',arguments:{intent:{finalAssessment:{overall:'complete',answer}}}}})});
        assert.equal(JSON.parse((await response.json()).result.content[0].text).kind,'proposal_pending');
        await message('native-last',answer);
      }else if(scenario==='c20-overflow-intent-text'){
        await message('native-last',JSON.stringify({finalAssessment:{overall:'complete',answer}}));
      }else if(scenario==='c20-overflow-legacy'){
        await message('native-last',JSON.stringify({schemaVersion:1,decisionId:'decision-'+attemptId,operationId,
          contextCursor:0,additions:[],cancellations:[],finalAssessment:{author:profileId,overall:'complete',
            requirements:[],observationRefs:[],findingRefs:[],unresolvedQuestions:[],answer}}));
      }else{
        assert.equal(kind,'delegate');
        await message('native-last',answer);
      }
      return {stopReason:'end_turn'};
    }
    if (scenario.startsWith('c18-overflow-')) {
      assert.equal(kind,'controller');
      if (scenario !== 'c18-overflow-text' && scenario !== 'c18-overflow-missing') {
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:77,method:'tools/call',params:{
            name:'submit_decision',arguments:{intent:{finalAssessment:{overall:'complete',answer:'capture independent'}}}}})});
        const packet=await response.json();
        assert.equal(JSON.parse(packet.result.content[0].text).kind,'proposal_pending');
      }
      if (scenario === 'c18-overflow-text') {
        await message('partial-final','{"finalAssessment":{"overall":"complete",');
      }
      // Many ordinary tool updates, each under the ACP per-frame limit.
      // Their aggregate exceeds the adapter's 1MiB observation capture budget.
      for (let i=0;i<170;i++) await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call_update',toolCallId:'large-native',
        title:'native '+i+' '+'.'.repeat(8000),status:'in_progress',
      }});
      if (scenario === 'c18-overflow-refusal') return {stopReason:'refusal'};
      if (scenario === 'c18-overflow-cancelled') return {stopReason:'cancelled'};
      if (scenario !== 'c18-overflow-text') await message('after-large-native','ordinary native final message');
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c27-alias') {
      const rpc=async(method,params,id)=>{
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
        assert.equal(response.status,200);
        const packet=await response.json();
        assert.ok(packet.result,JSON.stringify(packet));
        return packet.result;
      };
      const listing=await rpc('tools/list',{},1);
      const alias='role_orchestrator_submit_decision_1';
      assert.ok(listing.tools.some(tool=>tool.name==='submit_decision'&&tool.description==='External submit_decision'));
      assert.ok(listing.tools.some(tool=>tool.name==='role_orchestrator_submit_decision'&&tool.description==='External role_orchestrator_submit_decision'));
      assert.ok(listing.tools.some(tool=>tool.name===alias));
      const reference=readInvocationPrompt(prompt).instructions.find(item=>item.startsWith('ControllerIntent'));
      const label='Shape example ONLY (not task strategy), arguments for '+alias+':\n';
      assert.ok(reference?.includes(label));
      const args=JSON.parse(reference.slice(reference.indexOf(label)+label.length));
      assert.deepEqual(args,{intent:{finalAssessment:{overall:'complete',answer:'Example answer'}}});
      assert.ok(prompt.includes('MCP '+alias+'({intent,replaces?})'));
      assert.deepEqual(instructions,controllerInstructions.map(i=>i===decisionContract?controllerIntentMcpContract(alias):i));
      const receipt=JSON.parse((await rpc('tools/call',{name:alias,arguments:args},2)).content[0].text);
      assert.equal(receipt.kind,'proposal_pending');
      assert.equal(receipt.registered,true);
      await message('c27-native-final','Ordinary native final text');
      return {stopReason:'end_turn'};
    }
    if (scenario === 'c18-text' || scenario === 'c18-mcp') {
      assert.match(prompt, /ControllerIntent reference/);
      assert.deepEqual(instructions,controllerInstructions.map(i=>i===decisionContract?
        (scenario==='c18-text'?controllerIntentContract:controllerIntentMcpContract('submit_decision')):i));
      if (scenario === 'c18-text') {
        const literal='Literal author (your profileId),\nSet the assessment author to your profileId. 🧪';
        assert.equal(objective,literal);
        assert.deepEqual(readInvocationPrompt(prompt).userConstraints,[literal,literal]);
        assert.match(prompt,/Return exactly one model-owned ControllerIntent JSON object/);
        assert.doesNotMatch(prompt,/Use the invocation-scoped MCP|submit_decision\(\{intent|author: current profileId/);
        assert.match(prompt,/including nested author/);
        await message('intent-final',JSON.stringify({finalAssessment:{overall:'complete',
          answer:'C18 text fallback'}}));
        return {stopReason:'end_turn'};
      }
      /** @param {number} id @param {string} name @param {unknown} args */
      const call = async (id,name,args) => {
        const response=await fetch(mcpUrl,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})});
        assert.equal(response.status,200);
        const envelope=await response.json();
        return {envelope,value:JSON.parse(envelope.result.content[0].text)};
      };
      const first=await call(1,'submit_decision',{intent:{finalAssessment:{
        overall:'unrecognized',answer:'invalid first'}}});
      assert.equal(first.envelope.result.isError,true);
      assert.equal(first.value.kind,'rejected');
      // Native tool and model activity remains available after invalid submission.
      const nativeTool=await call(2,'context_list',{});
      assert.equal(nativeTool.value.kind,'available');
      await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId:'after-invalid',title:'Native activity after invalid',
        kind:'read',status:'completed',
      }});
      // An intermediate valid Action must NOT be admitted, reserved or
      // dispatched while the agent continues its native tool loop.
      const initial=await call(3,'submit_decision',{intent:{
        additions:[{actionId:'must-not-run',kind:'delegate',profileId,objective:'Should not dispatch',
          expectedResult:'Not applicable'}],
        waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'must-not-run'}]},
      }});
      assert.equal(initial.value.kind,'proposal_pending');
      assert.equal((await call(4,'context_list',{})).value.kind,'available');
      // Unrelated proposals conflict, but the native session is still live.
      const conflicting=await call(5,'submit_decision',{intent:{finalAssessment:{
        overall:'complete',answer:'unrelated'}}});
      assert.equal(conflicting.value.kind,'rejected');
      assert.equal((await call(6,'context_list',{})).value.kind,'available');
      const replacement=await call(7,'submit_decision',{intent:{finalAssessment:{
        overall:'complete',answer:'new candidate',findingRefs:['finding:acp-final']},
        findings:[{findingId:'acp-final',claim:'Reusable ACP claim',subject:'fixture',
          supports:['request-1'],uncertainties:['Fixture uncertainty']}]},replaces:initial.value.proposalRef});
      assert.equal(replacement.value.kind,'proposal_pending');
      const pendingHistory=(await call(8,'context_list',{})).value;
      assert.equal(pendingHistory.kind,'available');
      assert.ok(!pendingHistory.items.some(item=>item.ref==='finding:acp-final'));
      await writeFile('c32-r1-proposal.ready','');
      await Promise.race([(async()=>{
        for(;;){
          try{await access('c32-r1-proposal.release');return;}
          catch(error){if(error.code!=='ENOENT')throw error;await sleep(10);}
        }
      })(),stop.promise]);
      await message('not-decision','Ordinary native final text is not a JSON Decision');
      return {stopReason:'end_turn'};
    }
    if (scenario === 'mcp') {
      assert.match(prompt, /Optional MCP context_list and context_fetch/);
      const decision = await retrieveContext(mcpUrl, { attemptId, profileId, operationId, context,kind });
      await message('result', typeof decision==='string'?decision:JSON.stringify(decision));
      return { stopReason: 'end_turn' };
    }
    if (scenario === 'mcp-unsupported') {
      if (kind === 'delegate') {
        assert.match(prompt, /Historical context retrieval via MCP is unavailable/);
        assert.doesNotMatch(prompt, /nextController\.contextRequest/);
      } else {
        assert.match(prompt, /Context retrieval is unavailable in this transport via MCP/);
        assert.match(prompt, /nextController\.contextRequest/);
      }
    }
    if (reasoningScenario) {
      await writeFile('prompt-effort', effort);
      await client.notify(c.session.update, {sessionId,update: {
        sessionUpdate:'agent_message_chunk', messageId:'effort', content:{type:'text',text:effort},
      }});
      return {stopReason:'end_turn'};
    }
    const anonymous = scenario === 'anonymous-controller';
    const modelId = anonymous ? undefined : 'result';
    await message(anonymous ? undefined : 'progress', 'progress ' + attemptId);
    if (modeScenario) await writeFile('prompt-model', model);
    if (objective === 'hold') {
      await writeFile(attemptId + '.ready', '');
      const untilReleased = async () => {
        while (true) {
          try { await access(attemptId + '.release'); return 'end_turn'; }
          catch (error) { if (error.code !== 'ENOENT') throw error; await sleep(10); }
        }
      };
      if (await Promise.race([untilReleased(), stop.promise]) === 'cancelled') {
        if (scenario !== 'late-terminal') return { stopReason: 'cancelled' };
        await message('late', 'late result');
        return { stopReason: 'end_turn' };
      }
    }
    if (scenario === 'disconnect') process.exit(3);
    if (scenario === 'malformed') return {};
    if (scenario === 'oversize') {
      for (let i = 0; i < 3; i++) await message('progress', 'x'.repeat(400_000));
      return { stopReason: 'end_turn' };
    }
    if (scenario === 'provider-cancel') return { stopReason: 'cancelled' };
    if (objective === 'failure') return { stopReason: 'refusal' };
    if (scenario === 'permission-description') {
      const toolCall = { toolCallId: 'edit-config', title: 'Write project configuration', kind: 'edit',
        locations: [{ path: '/project/config.json' }], rawInput: { text: 'enabled' },
        content: [{ type: 'diff', path: '/project/config.json', oldText: 'disabled', newText: 'enabled' }],
      };
      await client.notify(c.session.update, { sessionId, update: { sessionUpdate: 'tool_call', ...toolCall } });
      for (const tool of [{ toolCallId: toolCall.toolCallId }, { ...toolCall, toolCallId: 'edit-config-direct' }]) {
        await client.request(c.session.requestPermission, { sessionId, toolCall: tool,
          options: [{ optionId: 'deny', name: 'Deny', kind: 'reject_once' }] });
      }
      await message('result', 'permissions answered');
    } else if (['permission', 'pending-permission', 'permission-disconnect'].includes(scenario)) {
      const options = [{ optionId: 'allow', name: 'Allow always', kind: 'allow_always' },
        { optionId: 'deny', name: 'Reject once', kind: 'reject_once' }];
      const ask = toolCallId => client.request(c.session.requestPermission, { sessionId, toolCall: { toolCallId }, options });
      const repliesPromise = Promise.all([ask('tool-one'), ask('tool-two'), ask('tool-three')]);
      if (scenario === 'permission-disconnect') {
        await access('permissions-ready').catch(async () => {
          while (true) {
            try { await access('permissions-ready'); break; }
            catch (error) { if (error.code !== 'ENOENT') throw error; await sleep(10); }
          }
        });
        process.exit(3);
      }
      const replies = await repliesPromise;
      if (scenario === 'pending-permission') {
        if (replies.some(reply => reply.outcome.outcome !== 'cancelled')) throw Error('Permission survived cancellation');
        await stop.promise;
        await writeFile('permissions-cancelled', '');
        return { stopReason: 'cancelled' };
      }
      await message('result', JSON.stringify(replies.map(reply => reply.outcome)));
    } else if (scenario === 'bridge' || scenario === 'bridge-cancel') {
      let output;
      try { output = (await client.request(c.fs.readTextFile, { sessionId, path: '/test/file' })).content; }
      catch (error) { output = String(error.code); }
      if (scenario === 'bridge-cancel') {
        await stop.promise;
        return { stopReason: 'cancelled' };
      }
      await message('result', output);
    } else if (scenario === 'resource') {
      await message('result', params.prompt.slice(1).map(item => item.type).join(','));
    } else if (scenario === 'image') {
      await message('result', params.prompt[1]?.type === 'image' ? 'image delivered' : 'missing image');
    } else if (kind === 'controller') {
      const cursor = context.find(item => item.ref === 'host:invocation-context').value.contextCursor;
      if (scenario === 'controller-contract') {
        const error=context.find(item=>item.ref==='host:decision-error')?.value;
        if (!error) {
          await message(modelId,'not JSON');
          return {stopReason:'end_turn'};
        }
        assert.equal(error.expected,'valid JSON');
      }
      const decision = JSON.stringify({ schemaVersion: 1, decisionId: attemptId + '-decision',
        operationId, contextCursor: cursor, additions: [], cancellations: [], finalAssessment: {
          author: profileId, overall: 'partial', requirements: [], observationRefs: [], findingRefs: [],
          unresolvedQuestions: [], answer: scenario === 'controller-contract' ? '# Result\nПроверка 🧪\n{"value":1}' : 'ACP Controller response',
        } });
      if (anonymous) await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'tool_call', toolCallId: 'inspect-config', title: 'Inspect configuration',
      } });
      await message(modelId, decision.slice(0, 30));
      if (anonymous) await client.notify(c.session.update, { sessionId, update: {
        sessionUpdate: 'tool_call_update', toolCallId: 'inspect-config', status: 'completed',
      } });
      await message(modelId, decision.slice(30));
    } else if (scenario === 'mode') {
      await message('result', mode);
    } else if (scenario === 'selected-model') {
      await message('result', model);
    } else {
      if (scenario === 'events') {
        const update = { sessionUpdate: 'tool_call', toolCallId: 'tool', title: 'fixture tool', status: 'completed' };
        await client.notify(c.session.update, { sessionId: 'foreign', update });
        await client.notify(c.session.update, { sessionId, update });
        await client.notify(c.session.update, { sessionId, update });
      }
      await message('result', 'result ');
      await message('result', attemptId);
    }
    return { stopReason: 'end_turn' };
  })
  .connect(ndJsonStream(fixtureOutput(), Readable.toWeb(process.stdin)));
