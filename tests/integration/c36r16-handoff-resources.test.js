import test from 'node:test';
import assert from 'node:assert/strict';
import {handoffContext} from '../../src/application/handoff.js';
import {compactContext} from '../../src/application/context-bundle.js';
import {operationHistory,resultAttribution} from '../../src/application/operation-history.js';
import {observation} from '../../src/core/observation.js';
import {createOperation} from '../../src/core/operation.js';
import {request,outcome} from '../fixtures/core.js';
import {setup,final} from '../fixtures/application.js';

const makeState=()=>createOperation('op',request({requestId:'selected',text:'wanted'}),'auth',
  {maxInvocations:null,maxConcurrentInvocations:1});
const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');

test('R16 F03 scoped handoff never materializes unrelated observation bodies at 0–10,000 attempts',()=>{
  const sizes=[0,10,100,300,380,381,400,1000,10000];
  const empty=makeState();
  const baseline=handoffContext(empty,['selected'],65536,undefined,true);
  const retrieval=handoffContext(empty,[],65536,undefined,true,['selected']);
  for(const n of sizes){
    const state=makeState();
    let reads=0;
    for(let i=0;i<n;i++){
      const attemptId='attempt-'+i,ref='unselected-'+i,body='VALUE '+i;
      const route={profileId:'a',providerId:'b',model:'c',configurationRef:'d'};
      const receipt=outcome(attemptId,{outputRefs:[{ref,kind:'result',source:'provider_reported'}]});
      const item=observation({ref,value:body,completeness:'complete'},{kind:'provider_report',sourceId:attemptId,receivedAt:i});
      Object.defineProperty(item,'value',{get(){reads++;return body;},enumerable:true});
      state.attempts.push({attemptId,actionId:'action-'+i,generation:0,reservedAt:i,dispatchedAt:i,endedAt:i,route,
        status:'terminal',outcome:receipt,dispatchCertainty:'sent'});
      state.events.push({kind:'attempt.reserved',attemptId,actionId:'action-'+i,eventId:'r'+i,receivedAt:i,operationId:'op'},
        {kind:'attempt.dispatched',attemptId,route,eventId:'d'+i,receivedAt:i,operationId:'op'},
        {kind:'attempt.outcome',outcome:receipt,resultRef:ref,dispatchCertainty:'sent',eventId:'o'+i,
          receivedAt:i,operationId:'op',observations:[item]});
    }
    state.revision=state.events.length;
    assert.deepEqual(handoffContext(state,[],65536,undefined,true),[]);
    assert.equal(reads,0,'empty selection '+n);
    assert.deepEqual(handoffContext(state,['selected'],65536,undefined,true),baseline);
    assert.equal(reads,0,'inline selection '+n);
    assert.deepEqual(handoffContext(state,[],65536,undefined,true,['selected']),retrieval);
    assert.equal(reads,0,'retrieval-only selection '+n);
    assert.ok(bytes(baseline)<=65536&&bytes(retrieval)<=65536);
  }
});

test('R16 F03 retrieval-only handoff does not reconstruct unselected ordered originals',()=>{
  const state=makeState();
  const body='a'.repeat(32768), count=512;
  const content=[{kind:'text',start:0,end:16384},{kind:'text',start:16384,end:32768}];
  let reads=0;
  for(let i=0;i<count;i++)state.events.push({kind:'operation.continued',operationId:'op',eventId:'g'+i,
    receivedAt:i,input:{requestId:'unselected'+i,content,get text(){reads++;return body;}}});
  state.revision=state.events.length;
  const baseline=handoffContext(makeState(),[],65536,undefined,true,['selected']);
  assert.deepEqual(handoffContext(state,[],65536,undefined,true),[]);
  assert.equal(reads,0);
  assert.deepEqual(handoffContext(state,[],65536,undefined,true,['selected']),baseline);
  assert.equal(reads,0,'no materialization of 16 MiB unrelated text');
  const actual=handoffContext(state,['unselected511'],65536,undefined,true,['unselected510']);
  assert.equal(reads,2,'only inline selected two text blocks');
  assert.equal(actual[0].value,body.slice(0,16384)+'\n'+body.slice(16384));
  assert.equal(actual[1].value.additionalContextRecords,1);
  assert.equal(bytes(actual)<=65536,true);
  assert.deepEqual(handoffContext(state,['unselected511'],bytes(actual)-1,undefined,true,['unselected510'])
    .find(x=>x.ref==='unselected511').completeness,'truncated');
});

test('R16 F03 scoped projection preserves addresses, ambiguity and late receipt attribution',()=>{
  const state=makeState();
  const output=ref=>({ref,source:'provider_reported',kind:'result'});
  const obs=(ref,text)=>observation({ref,value:text,completeness:'complete'},{kind:'provider_report',sourceId:'a',receivedAt:1});
  const addReceipt=(attemptId,ref,refs,observations=[],late)=>state.events.push({
    kind:'attempt.outcome',eventId:'receipt'+state.events.length,receivedAt:1,operationId:'op',
    outcome:outcome(attemptId,{outputRefs:refs.map(output)}),dispatchCertainty:'sent',resultRef:ref,observations,...(late&&{late:true})});
  for(const id of ['a','b'])state.attempts.push({attemptId:id,actionId:'worker-'+id,route:{profileId:'profile-'+id},
    status:'terminal',outcome:outcome(id),dispatchCertainty:'sent'});
  // Already-registered unselected preceding pointers must not shift the
  // selected receipt's position. A later body fills another old pointer.
  addReceipt('a','early',['early'],[]);
  addReceipt('a','late-ref',['early','first-pointer','late-ref','target'],[]);
  addReceipt('a','late-ref',['late-ref'],[obs('late-ref','late body')],true);
  for(let i=0;i<1000;i++)addReceipt('a','unselected-'+i,['early','unselected-'+i,'target']);
  addReceipt('b','collision',['collision'],[obs('collision','body one')]);
  addReceipt('a','collision',['collision'],[obs('collision','body two')]);
  state.events.push({kind:'findings.published',eventId:'publication',operationId:'op',receivedAt:1,attemptId:'a',
    findings:[{findingId:'f',author:'profile-a',subject:'subject',claim:'claim'}],observations:[obs('published','body')]});
  const refs=['target','late-ref','collision','finding:f','published'];
  const selected=new Set(refs);
  const full=operationHistory(state).filter(x=>selected.has(x.ref));
  const expectedAttribution=resultAttribution(state).get('late-ref');
  const handed=handoffContext(state,refs,65536);
  assert.deepEqual(handed.find(x=>x.ref==='target').receivedSequence,full.find(x=>x.ref==='target').receivedSequence);
  assert.equal(handed.find(x=>x.ref==='collision').unavailableReason,'ambiguous');
  assert.deepEqual(handed.find(x=>x.ref==='late-ref').resultAttribution,expectedAttribution);
  assert.deepEqual(expectedAttribution.reports.map(x=>Boolean(x.late)),[false,true]);
  assert.equal(handed.find(x=>x.ref==='late-ref').value,'late body');
  assert.ok(handed.find(x=>x.ref==='finding:f'));
  assert.ok(!handed.some(x=>x.ref==='first-pointer'||x.ref==='early'));
  assert.deepEqual(handoffContext(state,[],65536,undefined,false,refs)[0].value,{additionalContextRecords:3});
});

test('R16 F03 Application dispatch preserves selected original, retrieval-only grant and byte limit',async()=>{
  let first=true;
  const fixture=setup({context:{handoffMaxBytes:1024},maxInvocations:3,respond(invocation,n,observe){
    if(invocation.kind==='delegate'){
      assert.ok(bytes(invocation.context)<=1024);
      assert.equal(invocation.context.find(x=>x.ref==='request-1').value,'Literal task');
      assert.equal(invocation.context.find(x=>x.ref==='host:worker-history').value.additionalContextRecords,1);
      assert.ok(!invocation.context.some(x=>x.ref===selected));
      assert.ok(!invocation.context.some(x=>x.ref===unselected));
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'Report'};
    }
    if(!first)return final(invocation);
    first=false;
    selected=observe({ref:'selected',kind:'provider_tool',sourceId:'p',completeness:'complete',value:'selected reading'});
    unselected=observe({ref:'other',kind:'provider_tool',sourceId:'p',completeness:'complete',value:'other reading'});
    return final(invocation,{finalAssessment:undefined,
      additions:[{kind:'delegate',actionId:'worker',roleId:'fixture-worker',profileId:'primary',objective:'Inspect',
        expectedResult:'Report',contextRefs:['request-1'],accessibleRefs:[selected],dependsOn:[]}],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
  }});
  let selected,unselected;
  try{
    const state=await(await fixture.api.submit(request())).completion;
    assert.deepEqual(fixture.respondErrors,[]);
    assert.equal(state.status,'finished');
    assert.equal(fixture.invocations.filter(i=>i.kind==='delegate').length,1);
  }finally{await fixture.api.close();}
});

test('R16 F03 selected report attribution retains byte-bounded suffix and exact total',()=>{
  const state=makeState();
  const attemptId='selected-attempt',ref='selected-result',receipts=10000;
  const body=observation({ref,value:'body',completeness:'complete'},{kind:'provider_report',sourceId:'selected',receivedAt:1});
  const result=outcome(attemptId,{outputRefs:[{ref,kind:'result',source:'provider_reported'}]});
  state.attempts.push({attemptId,actionId:'worker',route:{profileId:'primary'},status:'terminal',outcome:result,dispatchCertainty:'sent'});
  for(let i=0;i<receipts;i++)state.events.push({kind:'attempt.outcome',eventId:'report-'+String(i).padStart(6,'0'),
    operationId:'op',receivedAt:1,outcome:result,resultRef:ref,dispatchCertainty:'sent',
    ...(i===0?{observations:[body]}:{late:true})});
  const scope=new Set([ref]);
  const full=resultAttribution(state).get(ref);
  assert.equal(full.reports.length,receipts);
  const original=operationHistory(state).find(item=>item.ref===ref);
  for(const budget of [256,1024,65536]){
    const bounded=resultAttribution(state,undefined,scope,budget).get(ref);
    assert.equal(bounded.reportsTotal,receipts);
    assert.ok(bytes(bounded.reports)-2<=budget+1,'bounded retained report elements');
    assert.deepEqual(bounded.reports,full.reports.slice(-bounded.reports.length));
    const expected=compactContext([{...original,resultAttribution:full}],budget,true,[],false).context;
    assert.deepEqual(handoffContext(state,[ref],budget),expected);
  }
  // An impossible individual report fences its predecessors, not later
  // receipts. Preserve total even when the sole latest report cannot fit.
  state.events.push({...state.events.at(-1),eventId:'X'.repeat(70000)});
  for(const additional of [false,true]){
    if(additional)state.events.push({...state.events.at(-1),eventId:'latest'});
    const expectedFull=resultAttribution(state).get(ref);
    const bounded=resultAttribution(state,undefined,scope,65536).get(ref);
    assert.equal(bounded.reportsTotal,expectedFull.reports.length);
    assert.deepEqual(bounded.reports.map(item=>item.eventId),additional?['latest']:[]);
    const expected=compactContext([{...original,resultAttribution:expectedFull}],65536,true,[],false).context;
    assert.deepEqual(handoffContext(state,[ref],65536),expected);
  }
  const small=makeState();
  small.events.push(...state.events.slice(0,2));small.attempts.push(...state.attempts);
  const unbounded=resultAttribution(small).get(ref);
  assert.deepEqual(resultAttribution(small,undefined,scope,65536).get(ref),unbounded);
});
