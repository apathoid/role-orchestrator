import assert from 'node:assert/strict';
import { appendFile, readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';
import { readInvocationPrompt } from './read-invocation-prompt.js';

const [mode, trace, scenario] = process.argv.slice(2);
const {agent: native, client: host} = methods;
const note = 'finding:wire-finding';
const claim = 'W'.repeat(67_980) + 'C36R9-WIRE-TAIL-END!';
const report = 'R9 complete old Worker report';
const input = 'R9 initial user body with code 7125';
const configOptions = [{id:'model',name:'Model',category:'model',type:'select',currentValue:'fake',
  options:[{value:'fake',name:'Fake'}]}];
const log = entry => appendFile(trace, JSON.stringify(entry) + '\n');
let url;

async function priorPrompts() {
  const existing = await readFile(trace,'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  return existing.split('\n').filter(Boolean).map(JSON.parse).filter(entry => entry.event === 'prompt');
}

async function call(name,args) {
  const response = await fetch(url,{method:'POST',
    headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',
      'MCP-Protocol-Version':'2025-06-18'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  assert.equal(response.status,200);
  const {result} = await response.json();
  return {value:JSON.parse(result.content[0].text),bytes:Buffer.byteLength(result.content[0].text)};
}

async function respond(blocks, sessionId) {
  const text = blocks.filter(block => block.type === 'text').map(block => block.text).join('\n');
  const invocation = readInvocationPrompt(blocks[0].text);
  const facts = invocation.context.find(item => item.ref === 'host:invocation-context').value;
  const index = (await priorPrompts()).length;
  if(scenario==='range'){
    const {ref,receivedSequence:position}=facts.userTurns.initial;
    assert.equal(ref,'r'.repeat(600));
    assert.deepEqual(position,{revision:0,index:0});
    if(!index){
      const original='🪙Z\\\n'.repeat(10000);
      assert.ok(invocation.objective===original||invocation.context.some(item=>item.value===original));
    }
    const range=invocation.context.find(item=>item.ref.startsWith('host:history-chunk:'));
    const intent=index===0?{nextController:{continue:true,contextRequest:{refs:[position]}}}:
      index===1?{nextController:{continue:true,contextRequest:{refs:[{ref:position,offset:69999}]}}}:
      {finalAssessment:{overall:'complete',answer:Buffer.from(range?.value?.base64??'','base64').toString('hex')}};
    if(index){
      assert.equal(range?.provenance?.sourceId,ref);
      assert.deepEqual(range.value.requestedRef,position);
      assert.equal(range.value.sourceCompleteness,'complete');
      assert.equal(range.value.totalBytes,70000);
      assert.ok(Buffer.from(range.value.base64,'base64').length>0);
      if(index===1)assert.ok(range.value.nextOffset>0);
      else {
        assert.equal(range.value.offset,69999);
        assert.equal(range.value.nextOffset,undefined);
        if(url)for(const selector of [ref,position]){
          const {value,bytes}=await call('context_fetch',{ref:selector,offset:69999});
          assert.ok(bytes<=1024);
          assert.equal(value.item.provenance.sourceId,ref);
          assert.deepEqual(value.item.ref,position);
          assert.equal(value.base64,range.value.base64);
          assert.deepEqual((await call('context_fetch',{ref:selector,offset:70001})).value,
            {kind:'unavailable',reason:'invalid_offset'});
        }
      }
    }
    await log({event:'prompt',index,sessionId,total:range?.value?.totalBytes,offset:range?.value?.offset});
    return {invocation,facts,intent};
  }
  const copies = [input,report,claim].map(value => text.split(value).length-1);
  const next = {event:'prompt',sessionId,copies,coverage:facts.historyRequestCoverage,
    userTurns:facts.userTurns,bytes:Buffer.byteLength(JSON.stringify(blocks)),
    contextBytes:Buffer.byteLength(JSON.stringify(invocation.context))};
  let intent;
  if (!index) {
    intent = {additions:[{kind:'delegate',actionId:'worker',roleId:'fixture-worker',profileId:'primary',
      objective:'Find the reference',expectedResult:'Report',contextRefs:[],dependsOn:[]}],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}};
  } else if (index === 1) {
    const finding = invocation.context.find(item => item.ref === note);
    const resultRef = invocation.context.find(item => item.value === report)?.ref;
    assert.ok(finding?.receivedSequence && resultRef);
    if (url) {
      const {value,bytes} = await call('context_fetch',{ref:note});
      next.fetch = {bytes,itemBytes:Buffer.byteLength(JSON.stringify(value.item)),
        completeness:value.item?.completeness,position:value.item?.receivedSequence};
    }
    intent = {nextController:{continue:true,contextRequest:{refs:[note,finding.receivedSequence,
      facts.userTurns.initial.ref,resultRef]}}};
  } else {
    const selectedInput = invocation.context.find(item => item.ref === facts.userTurns.initial.ref)?.value;
    const selectedReport = invocation.context.find(item => item.value === report);
    const selectedFinding = invocation.context.find(item => item.value?.claim === claim);
    assert.equal(selectedInput,input);
    assert.ok(selectedReport && selectedFinding);
    intent = {finalAssessment:{overall:'complete',answer:selectedInput.match(/[0-9]+$/)[0]}};
  }
  await log(next);
  return {invocation,facts,intent};
}

if (mode === 'cli') {
  const text = readFileSync(0,'utf8');
  const {invocation,facts,intent} = await respond([{type:'text',text}],'stdin');
  const assessment = intent.finalAssessment && {author:invocation.profileId,requirements:[],
    observationRefs:[],findingRefs:[],unresolvedQuestions:[],...intent.finalAssessment};
  const decision = {schemaVersion:1,operationId:invocation.operationId,decisionId:invocation.attemptId+'-decision',
    contextCursor:facts.contextCursor,additions:[],cancellations:[],...intent,
    ...(assessment && {finalAssessment:assessment})};
  for (const event of [
    {type:'thread.started',thread_id:'fixture-thread'},
    {type:'turn.started'},
    {type:'item.completed',item:{type:'agent_message',id:'message',text:JSON.stringify(decision)}},
    {type:'turn.completed',usage:{input_tokens:0,output_tokens:0}},
  ]) process.stdout.write(JSON.stringify(event)+'\n');
} else {
  agent()
    .onRequest(native.initialize, () => ({protocolVersion:1,agentCapabilities:{
      mcpCapabilities:{http:mode === 'mcp'},sessionCapabilities:{close:{},resume:{}},
    }}))
    .onRequest(native.session.new, async ({params}) => {
      url=params.mcpServers[0]?.url;
      const sessionId='context-'+(await priorPrompts()).length;
      await log({event:'new',sessionId});
      return {sessionId,configOptions};
    })
    .onRequest(native.session.resume, async ({params}) => {
      await log({event:'resume',sessionId:params.sessionId});
      if (mode === 'fallback' && (await priorPrompts()).length === 2) throw RequestError.methodNotFound('session/resume');
      url=params.mcpServers[0]?.url;
      return {configOptions};
    })
    .onRequest(native.session.close, () => ({}))
    .onRequest(native.session.prompt, async ({params:{sessionId,prompt},client}) => {
      const {intent} = await respond(prompt,sessionId);
      if (url) assert.equal((await call('submit_decision',{intent})).value.registered,true);
      else await client.notify(host.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
        content:{type:'text',text:JSON.stringify(intent)}}});
      return {stopReason:'end_turn'};
    })
    .connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
}
