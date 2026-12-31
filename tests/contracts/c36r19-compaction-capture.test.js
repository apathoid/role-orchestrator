import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createAcpProvider } from '../../src/main/index.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { readInvocationPrompt } from '../fixtures/read-invocation-prompt.js';

const peer = fileURLToPath(new URL('../fixtures/c36r17-compaction-peer.js',import.meta.url));
const profile = {providerId:'fixture',profileId:'primary',model:'model'};
const patch = (compactionId,status,nested) => ({sessionUpdate:'compaction_update',compactionId,status,
  ...(nested === undefined ? {} : {_meta:{nested}})});
const chunk = (id,text) => ({sessionUpdate:'compaction_summary_chunk',compactionId:id,content:{type:'text',text}});
const valueOf = ({sessionUpdate,...rest}) => ({kind:sessionUpdate,...rest});
const size = value => Buffer.byteLength(JSON.stringify(value));
const linux = {skip:process.platform !== 'linux'};

// One real SDK process and production disk Store per turn. Read only cold facts;
// on resume inspect what the same native session actually received.
async function turn(dir,updates,{operationId,intercept}={}) {
  await writeFile(join(dir,'updates.json'),JSON.stringify(updates));
  await writeFile(join(dir,'wire.jsonl'),'');
  const endpoint = createAcpProvider({providerId:profile.providerId,configuration:{controllerIntent:'text',
    launch:{command:process.execPath,args:[peer,'resume','ok','updates']}}});
  const provider = intercept ? {...endpoint,invoke(handle,input,observe,...rest) {
    return endpoint.invoke(handle,input,item=>intercept(item,observe),...rest);
  }} : endpoint;
  const storePath = join(dir,'state');
  const store = createOperationStateStore(storePath);
  await store.open();
  const id = operationId ? 'second' : 'first';
  const {api} = setup({provider,store,profile,idPrefix:id+'-',maxInvocations:3});
  try {
    const input = {requestId:id,text:id};
    const sub = operationId ? await api.resume(operationId,input)
      : await api.submit(request({...input,workspaceContext:{cwd:dir}}));
    operationId = sub.operation.operationId;
    await sub.completion;
  } finally { await api.close(); await store.close(); }
  const reopened = createOperationStateStore(storePath);
  await reopened.open();
  try {
    const state = await reopened.load(operationId);
    assert.equal(state.status,'finished');
    assert.equal(state.assessment.answer,'done');
    const attempt = state.attempts.at(-1);
    const observations = state.events.find(e=>e.kind==='attempt.outcome' && e.outcome.attemptId===attempt.attemptId).observations;
    const wire = (await readFile(join(dir,'wire.jsonl'),'utf8')).trim().split('\n').map(line=>JSON.parse(line));
    const prompt = wire.find(r=>r.event==='prompt');
    const sent = wire.filter(r=>r.event==='update');
    assert.equal(sent.length,updates.length);
    assert.ok(sent.every((r,i)=>r.sessionId===prompt.sessionId && r.text===JSON.stringify(updates[i])));
    const context = readInvocationPrompt(prompt.text).context;
    return {operationId,sessionId:prompt.sessionId,method:wire[0].event,
      delivered:context.filter(item=>item.value?.kind==='native_compaction_coverage').map(item=>item.value),
      patches:observations.filter(o=>o.value?.kind==='compaction_update' || o.value?.kind==='compaction_summary_chunk').map(o=>o.value),
      coverage:observations.filter(o=>o.value?.kind==='native_compaction_coverage').map(o=>o.value),
      stop:observations.find(o=>o.providerRef==='acp-stop').value};
  } finally { await reopened.close(); }
}

// Charge actual accepted patches only; history always includes the same final SDK message.
const messageBytes = size({sessionUpdate:'agent_message_chunk',
  content:{type:'text',text:JSON.stringify({finalAssessment:{overall:'complete',answer:'done'}})}});
function assertReceipt(result,expected,interrupted,omitted) {
  assert.equal(result.patches.length,expected.length);
  for (const [i,update] of expected.entries()) {
    const {_meta:actualMeta,...actual}=result.patches[i];
    const {_meta:expectedMeta,...wanted}=valueOf(update);
    assert.deepEqual(actual,wanted);
    // The test's unary metadata tree serializes without recursive comparison.
    assert.ok(JSON.stringify(actualMeta)===JSON.stringify(expectedMeta),'unchanged native metadata');
  }
  assert.deepEqual(result.coverage,interrupted.length || omitted ? [{kind:'native_compaction_coverage',
    interrupted,omittedUpdates:omitted,interruptionCoverage:'tracked'}] : []);
  assert.equal(result.stop.stopReason,'end_turn');
  assert.equal(result.stop.resultTruncated,false);
  assert.equal(result.stop.historyTruncated,omitted>0);
  assert.equal(result.stop.historyOmittedEvents,omitted);
  assert.equal(result.stop.historyBytes,messageBytes+expected.reduce((n,u)=>n+size(valueOf(u)),0));
}

test('C36R19 accepted or omitted: SDK nested metadata survives exactly or yields truthful cold evidence',linux,()=>
  withOwnedRun('C36R19-accepted-or-omitted',async dir=>{
    let nested = 'leaf'; for (let i=0;i<3500;i++) nested={a:nested};
    const ordinary = patch('ordinary','completed',{note:'real'});
    const deep = patch('pending','in_progress',nested);
    const last = chunk('ordinary','later valid patch');
    const result = await turn(dir,[ordinary,deep,last]);
    // Decoder stack headroom varies by runtime. Both allowed paths must be
    // truthful; no relaxed global decoder, invented summary, or extra bodies.
    const accepted = result.patches.some(v=>v.compactionId==='pending');
    assertReceipt(result,accepted ? [ordinary,deep,last] : [ordinary,last],['pending'],accepted ? 0 : 1);
    const next = await turn(dir,[],{operationId:result.operationId});
    assert.equal(next.method,'resume');
    assert.equal(next.sessionId,result.sessionId);
    assert.deepEqual(next.delivered,result.coverage);
    assertReceipt(next,[],[],0);
  }));

test('C36R19 SDK captures ordinary patches and counts an oversized omission without reopening a terminal ID',linux,()=>
  withOwnedRun('C36R19-oversize',async dir=>{
    const first = patch('closed','in_progress');
    const oversized = patch('closed','completed','x'.repeat(70_000));
    const last = chunk('closed','after completion');
    assertReceipt(await turn(dir,[first,oversized,last]),[first,last],[],1);
  }));

test('C36R19 refused and throwing receivers do not spend retained bytes or suppress a later valid chunk',linux,()=>
  withOwnedRun('C36R19-receiver-refused',async dir=>{
    const refused = patch('if-refused','in_progress','z'.repeat(24_000));
    const thrown = patch('if-thrown','completed','y'.repeat(24_000));
    const last = chunk('if-thrown','x'.repeat(55_000));
    const calls = [];
    const result = await turn(dir,[refused,thrown,last],{intercept(item,observe) {
      if (item.value?.kind==='compaction_update') {
        calls.push(item.value.compactionId);
        if (item.value.compactionId==='if-refused') return undefined;
        throw Error('capture receiver unavailable for this patch');
      }
      return observe(item);
    }});
    assert.deepEqual(calls,['if-refused','if-thrown']);
    assertReceipt(result,[last],['if-refused'],2);
    const next = await turn(dir,[],{operationId:result.operationId});
    assert.deepEqual(next.delivered,result.coverage);
  }));
