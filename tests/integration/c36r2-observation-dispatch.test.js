import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setup,final,workerRole} from '../fixtures/application.js';
import {request,assessment,outcome} from '../fixtures/core.js';
import {encodeSnapshot,decodeSnapshot} from '../../src/core/snapshot.js';
import {transientToolRefPrefix} from '../../src/core/observation.js';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {handoffContext} from '../../src/application/handoff.js';

async function run(options, input=request()) {
  const f=setup({maxInvocations:8,...options});
  try {
    const state=await(await f.api.submit(input)).completion;
    assert.deepEqual(f.respondErrors,[]);
    assert.equal(state.status,'finished');
    return {state,invocations:f.invocations};
  } finally { await f.api.close(); }
}
const emit=(observe,n)=>observe({ref:transientToolRefPrefix+n,kind:'provider_tool',
  sourceId:'tool'+n,completeness:'complete',value:'body'+n});
const assign=(n,extra={})=>{
  const action={actionId:'task'+n,kind:'delegate', objective:'Inspect', profileId:'primary',
    roleId:'fixture-worker', contextRefs:[], expectedResult:'Report', dependsOn:[],...extra};
  return {finalAssessment:undefined,additions:[action],
    waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:action.actionId}]}};
};
const report=(i,effect='none')=>({dispatchCertainty:'sent',outcome:outcome(i.attemptId,{effect}),output:'Report'});

test('C36R2 T22 dispatches a Worker with an exact-fit first budget marker',async()=>{
  const marker={ref:'request-1',source:'host_observed',completeness:'unavailable',unavailableReason:'budget'};
  const exact=Buffer.byteLength(JSON.stringify([marker]));
  for(const size of [exact,exact+1]){
    const {state,invocations}=await run({context:{handoffMaxBytes:size},respond(i,n){
      if(i.kind==='delegate')return report(i);
      return n===1?final(i,assign(1,{contextRefs:['request-1']})):final(i);
    }},request({text:'x'.repeat(1000)}));
    assert.equal(state.attempts.find(a=>a.actionId==='task1').dispatchCertainty,'sent');
    assert.deepEqual(invocations.find(i=>i.actionId==='task1').context,[marker]);
  }
});

test('C36R2 T22 admits an exact-fit omission receipt without a trailing comma',async()=>{
  const {state}=await run({});
  const refs=['missing-"Ж\\'.repeat(100)];
  const expected=[{ref:'host:context-budget',source:'host_observed',completeness:'complete',
    value:{omitted:1,selected:1,maxBytes:100}}];
  const exact=Buffer.byteLength(JSON.stringify(expected));
  expected[0].value.maxBytes=exact;
  assert.equal(Buffer.byteLength(JSON.stringify(expected)),exact);
  assert.equal(handoffContext(state,refs,exact-1),undefined);
  assert.deepEqual(handoffContext(state,refs,exact),expected);
  for(let size=exact+1;size<=exact+20;size++){
    const context=handoffContext(state,refs,size);
    assert.ok(context);
    assert.ok(Buffer.byteLength(JSON.stringify(context))<=size);
  }
});

for (const rotate of [false,true]) test('C36R2 F01 accepted summary stays serializable, rotate='+rotate,async()=>{
  let summary;
  const {state}=await run({respond(i,n,observe){
    const first=emit(observe,1);
    summary=observe({kind:'model_summary',text:'Summary',coveredObservationRefs:[first]});
    assert.ok(summary);
    if (rotate) {
      assert.equal(i.evictObservationDescriptor(first,true),false);
      assert.equal(i.evictObservationDescriptor(first),false);
      assert.equal(i.evictObservationPayload(first),true);
    }
    emit(observe,2);
    return final(i);
  }});
  assert.ok(state.events.some(e=>e.observations?.some(o=>o.ref===summary)));
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
});

for (const target of ['old','new']) test('C36R2 F03 preflight agrees with live evidence for '+target,async()=>{
  let result;
  const {state}=await run({async respond(i,n,observe){
    const check=ref=>i.preflightIntent(final(i,{finalAssessment:assessment({observationRefs:[ref]})}).output);
    const a=emit(observe,1);
    assert.deepEqual(check(a).issues,[]);
    assert.equal(i.evictObservationDescriptor(a),true);
    const b=emit(observe,2);
    assert.equal((await i.evidenceAccess.fetch(a)).kind,'unavailable');
    assert.equal((await i.evidenceAccess.fetch(b)).kind,'value');
    result=check(target==='old'?a:b);
    return final(i,{finalAssessment:assessment({observationRefs:[b]})});
  }});
  assert.equal(state.assessment.observationRefs.length,1);
  assert.equal(result.kind,'checked');
  assert.equal(result.issues.length,target==='old'?1:0,JSON.stringify(result));
});

for(const tick of [999,1000,1001]) test('C36R2 F02 Worker deadline at final catalog read, tick='+tick,async()=>{
  let now=0,opens=0,activeAtInvoke;
  const {state}=await run({invocationTimeoutMs:1000,now:()=>now,schedule:()=>()=>{},open(){opens++;},
    catalog:{async list(){
      // Simulate elapsed monotonic time before the timer callback runs.
      if(opens===2) now=tick;
      return [{kind:'profile',value:{profileId:'primary',model:'fake',providerId:'fixture'}},workerRole('primary')];
    },async resolve(){}},
    respond(i,n){
      if(i.kind==='delegate'){activeAtInvoke=i.isActive();return report(i);}
      return n===1?final(i,assign(1)):final(i);
    }});
  const w=state.attempts.find(a=>a.actionId==='task1');
  assert.deepEqual([activeAtInvoke,w?.dispatchCertainty,w?.outcome?.diagnostics[0]?.code],
    tick>=1000?[undefined,'not_sent','DEADLINE_EXCEEDED']:[true,'sent',undefined]);
  assert.equal(w.outcome.effect,'none');
});

for (const handoffMaxBytes of [300,400,500]) test('C36R2 F05 mandatory facts and access count fit, bytes='+handoffMaxBytes,async()=>{
  let turn=0;
  const {state,invocations}=await run({context:{handoffMaxBytes},respond(i){
    if(i.kind==='delegate') return report(i,'unknown');
    if(++turn>3)return final(i);
    return final(i,assign(turn,turn===3?{accessibleRefs:['request-1']}:{}));
  }});
  const w=state.attempts.find(a=>a.actionId==='task3');
  assert.equal(w?.dispatchCertainty,'sent',JSON.stringify(w?.outcome?.diagnostics));
  const items=invocations.find(i=>i.actionId==='task3').context;
  assert.ok(Buffer.byteLength(JSON.stringify(items))<=handoffMaxBytes);
  assert.equal(items.find(x=>x.ref==='host:worker-history').value.additionalContextRecords,1);
  const facts=items.find(x=>x.ref==='host:operation-state').value;
  assert.equal(facts.totals?.effectUncertainties??facts.effectUncertainties.length,2);
});

for (const collides of [false,true]) test('C36R2 F06 explicit accepted user message, same attachment ID='+collides,async()=>{
  const text='marker-'+'x'.repeat(70000);
  const {invocations}=await run({respond(i,n){
    return n===1?final(i,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{refs:['request-1']}}}):final(i);
  }}, request({text,attachments:[{ref:collides?'request-1':'attachment',mediaType:'text/plain'}]}));
  const i=invocations[1];
  const represented=i.context.some(x=>x.ref==='request-1'&&x.value===text);
  assert.ok(represented,'Accepted text must be represented');
  assert.equal(i.attachments.length,Number(collides));
});

for(const rotate of [false,true]) test('C36R2 F01 LocalStateStore completion and reopen, rotate='+rotate,async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ro-c36r1-review-'));
  try {
    const store=createLocalStateStore(directory);
    await store.open();
    const {state}=await run({store,respond(i,n,observe){
      const first=emit(observe,1);
      const summary=observe({kind:'model_summary',text:'Summary',coveredObservationRefs:[first]});
      assert.ok(summary);
      if (rotate) {
        assert.equal(i.evictObservationDescriptor(first,true),false);
        assert.equal(i.evictObservationDescriptor(first),false);
        assert.equal(i.evictObservationPayload(first),true);
      }
      emit(observe,2);
      return final(i);
    }}).finally(()=>store.close());
    const reader=createLocalStateStore(directory);
    await reader.open();
    try {
      const loaded=await reader.load(state.operationId);
      assert.equal(loaded.status,'finished');
      assert.ok(loaded.events.some(e=>e.observations?.some(o=>o.summary?.text||o.value==='Summary')));
    } finally {await reader.close();}
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('C36R2 F01 summary dependency retains identity independently of payload and publication',async()=>{
  let retained, firstSummary, secondSummary;
  const {state}=await run({async respond(i,n,observe){
    retained=emit(observe,1);
    const independent=emit(observe,2);
    assert.equal(observe({kind:'model_summary',text:'Invalid',coveredObservationRefs:[independent,'missing']}),undefined);
    assert.equal(i.evictObservationDescriptor(independent),true);
    firstSummary=observe({kind:'model_summary',text:'First',coveredObservationRefs:[transientToolRefPrefix+'1']});
    secondSummary=observe({kind:'model_summary',text:'Second',coveredObservationRefs:[retained]});
    assert.ok(firstSummary);
    assert.ok(secondSummary);
    assert.equal(i.evictObservationPayload(retained),true);
    assert.deepEqual(await i.evidenceAccess.fetch(retained),{kind:'unavailable',reason:'evicted'});
    assert.equal(i.evictObservationDescriptor(retained),false);
    const receipt=await i.publishFindings({findings:[{findingId:'summary',subject:'Capture',claim:'First summary retained',supports:[firstSummary]}]});
    assert.equal(receipt.kind,'committed');
    return final(i);
  }});
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
  const observations=state.events.flatMap(event=>event.observations??[]);
  assert.equal(observations.filter(item=>item.ref===retained).length,1);
  assert.deepEqual(observations.find(item=>item.ref===firstSummary).summary.coveredObservationRefs,[retained]);
  assert.deepEqual(observations.find(item=>item.ref===secondSummary).summary.coveredObservationRefs,[retained]);
});

test('C36R2 T29 corrected evidence selection and published summary survive rotation and reopen',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ro-c36r2-rotation-'));
  let raw, summary, fresh, removed;
  try {
    const store=createLocalStateStore(directory);
    await store.open();
    const {state}=await run({store,async respond(i,n,observe){
      raw=emit(observe,1);
      removed=emit(observe,2);
      summary=observe({kind:'model_summary',text:'Retained summary',coveredObservationRefs:[raw]});
      assert.ok(summary);
      const proposal=ref=>final(i,{finalAssessment:assessment({observationRefs:[ref]})});
      assert.deepEqual(i.preflightIntent(proposal(removed).output).issues,[]);
      assert.equal((await i.publishFindings({findings:[{
        findingId:'rotation',subject:'Observation capture',claim:'Summary is available',supports:[summary],
      }]})).kind,'committed');
      assert.equal(i.evictObservationDescriptor(raw),false);
      assert.equal(i.evictObservationPayload(raw),false);
      assert.equal(i.evictObservationDescriptor(removed),true);
      fresh=emit(observe,3);
      assert.equal(i.preflightIntent(proposal(removed).output).issues.length,1);
      assert.deepEqual(i.preflightIntent(proposal(fresh).output).issues,[]);
      assert.equal((await i.evidenceAccess.fetch(raw)).value,'body1');
      assert.equal((await i.evidenceAccess.fetch(fresh)).value,'body3');
      return proposal(fresh);
    }}).finally(()=>store.close());
    const reader=createLocalStateStore(directory);
    await reader.open();
    try {
      const loaded=await reader.load(state.operationId);
      const items=loaded.events.flatMap(event=>event.observations??[]);
      assert.equal(items.filter(item=>item.ref===raw).length,1);
      assert.equal(items.find(item=>item.ref===raw).value,'body1');
      assert.deepEqual(items.find(item=>item.ref===summary).summary.coveredObservationRefs,[raw]);
      assert.equal(items.find(item=>item.ref===fresh).value,'body3');
      assert.equal(items.some(item=>item.ref===removed),false);
      assert.deepEqual(loaded.events.find(event=>event.kind==='findings.published').findings[0].supports,[summary]);
      assert.deepEqual(loaded.assessment.observationRefs,[fresh]);
    } finally {await reader.close();}
  } finally {await rm(directory,{recursive:true,force:true});}
});

for (const deferred of [false,true]) test('C36R2 F02 Controller deadline during open, deferred='+deferred,async()=>{
  let now=0, sends=0, closes=0;
  const {api}=setup({invocationTimeoutMs:1000, now:()=>now, schedule:()=>()=>{},
    provider:{
      defersControllerContext:deferred,
      async describe(){return {providerId:'fixture',maxConcurrency:1,capabilities:{}};},
      async open(){now=1000;return {sessionId:'held'};},
      async invoke(session, invocation){sends++;return final(invocation);},
      async cancel(){},
      async close(){closes++;},
    },
  });
  try {
    const state=await(await api.submit(request())).completion;
    const [attempt]=state.attempts;
    assert.equal(sends,0);
    assert.equal(closes,1);
    assert.equal(attempt.dispatchCertainty,'not_sent');
    assert.equal(attempt.outcome.effect,'none');
    assert.equal(attempt.outcome.diagnostics[0].code,'DEADLINE_EXCEEDED');
  } finally {await api.close();}
});

for (const refs of [[{revision:0,index:0}],['request-1',{revision:0,index:0}]]) {
  test('C36R2 F06 positional address remains text-only, combined='+ (refs.length===2),async()=>{
    const text='Original 🧪 '+'a'.repeat(70000);
    const {invocations}=await run({respond(i,n){
      return n===1?final(i,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{refs}}}):final(i);
    }},request({text,attachments:[{ref:'request-1',mediaType:'text/plain'}]}));
    assert.equal(invocations[1].context.filter(item=>item.value===text).length,1);
    assert.equal(invocations[1].attachments.length,refs.length-1);
  });
}
