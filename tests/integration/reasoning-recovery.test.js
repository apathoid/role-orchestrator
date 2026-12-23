import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {createCatalog} from '../../src/application/configuration/catalog.js';
import {applyEvent,createOperation,pendingControllerReasoning,sameRecord} from '../../src/core/operation.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {final,setup} from '../fixtures/application.js';
import {decision,outcome,request} from '../fixtures/core.js';

const route={configurationRef:'config:a',profileId:'primary',providerId:'fixture',model:'same',
  idempotencyKey:'idempotency-a',reasoning:{mode:'selectable',level:'high',nativeValue:'native-high',
    selectionSource:'model'}};
function apply(state, kind, n, extra={}) {
  const result=applyEvent(state,{kind,eventId:state.operationId+'-'+n,receivedAt:n,
    operationId:state.operationId,...extra});
  assert.equal(result.kind,'applied',JSON.stringify(result.reason));
  return result.state;
}

test('C11R.9 file-store crash barriers preserve pending/consumed selection, routes and unknowns',async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'role-orchestrator-c11r-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const store=createLocalStateStore(directory);
  await store.open();
  const checkpoints=[];
  for(let step=0;step<=4;step++){
    const id='crash-at-'+step;
    let state=createOperation(id,request({requestId:'request-'+step}),'grant',{maxInvocations:8,maxConcurrentInvocations:2});
    assert.deepEqual(await store.commit(id,null,state),{kind:'committed'});
    async function advance(kind,n,extra) {
      const revision=state.revision;
      state=apply(state,kind,n,extra);
      assert.deepEqual(await store.commit(id,revision,state),{kind:'committed'});
    }
    if(step>=1)await advance('controller.responded',1,{decision:decision({
      decisionId:'select-'+step,operationId:id,finalAssessment:undefined,
      nextController:{continue:true,reasoningLevel:'high'}})});
    if(step>=2)await advance('attempt.reserved',2,{attemptId:'attempt-'+step,
      actionId:'attempt-'+step,reasoningDecisionId:'select-'+step});
    if(step>=3)await advance('attempt.dispatched',3,{attemptId:'attempt-'+step,route});
    if(step>=4)await advance('attempt.outcome',4,{outcome:outcome('attempt-'+step),dispatchCertainty:'sent'});
    checkpoints.push(state);
  }
  await store.close();
  const reopened=createLocalStateStore(directory);
  t.after(()=>reopened.close());
  await reopened.open();
  for(let i=0;i<checkpoints.length;i++){
    const restored=await reopened.load(checkpoints[i].operationId);
    assert.ok(sameRecord(restored,checkpoints[i]),'checkpoint '+i);
    const pending=pendingControllerReasoning(restored);
    assert.equal(pending?.reasoningLevel,i===1?'high':undefined);
    if(i>=2)assert.equal(restored.attempts[0].reasoningDecisionId,'select-'+i);
    if(i>=3)assert.deepEqual(restored.attempts[0].route.reasoning,route.reasoning);
  }
  const incomplete=JSON.parse(encodeSnapshot(checkpoints[3]));
  incomplete.attempts[0].status='reserved';
  assert.equal(decodeSnapshot(JSON.stringify(incomplete)).kind,'corrupt');
  // A recorded dispatch remains uncertain after a crash: it cannot become an
  // unsent reservation merely by rewriting the summary status.
  assert.equal((await reopened.load('crash-at-3')).attempts[0].status,'dispatched');
});

test('C11R.9 changed mapping denies old idempotency key; unrelated worker runs',async()=>{
  let nativeValue='native-old';
  const config=createCatalog({schemaVersion:1,providers:{fixture:{adapter:'fixture'}},
    roles:{'fixture-worker':{instructions:'Review fixture evidence.',preferredProfiles:['primary']}},
    features:{reasoningEffort:{reasoning1:{default:'fast',options:[{id:'fast',nativeValue:'native-old'}]}}},
    profiles:{primary:{provider:'fixture',model:'same',
      features:{reasoningEffort:'reasoning1'}}},controllerProfile:'primary'});
  const catalog={...config,selectReasoning(id,level){
    const result=config.selectReasoning(id,level);
    return result.kind==='selected'&&result.selection.mode==='selectable'
      ? {kind:'selected',selection:Object.freeze({...result.selection,nativeValue})} : result;
  }};
  const action=(id,objective,rest={})=>({actionId:id,kind:'delegate',roleId:'fixture-worker',profileId:'primary',reasoningLevel:'fast',
    objective,expectedResult:'Evidence',contextRefs:[],dependsOn:[],...rest});
  const proposal=(invocation,...actions)=>final(invocation,{finalAssessment:undefined,additions:actions,
    waitPolicy:{kind:'all_requested',targets:actions.map(item=>({kind:'action',id:item.actionId}))}});
  let effects=0;
  const {api,invocations}=setup({catalog,profile:{profileId:'primary',providerId:'fixture',model:'same'},
    supportsIdempotency:true,maxInvocations:10,maxConcurrentInvocations:2,
    capabilities:{'attempt.idempotency':{support:'supported',source:'configured'}},
    respond(invocation){
      if(invocation.kind==='delegate'){
        if(invocation.actionId==='original'){effects++;throw Error('lost result after possible effect');}
        assert.notEqual(invocation.actionId,'replacement','changed mapping must not cause retry');
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'Read-only result'};
      }
      const context=invocation.context[1].value;
      const prior=context.outcomes.find(item=>item.actionId==='original');
      if(!prior)return proposal(invocation,action('original','effect'));
      if(context.userTurns.latest.ref!=='followup-9')
        return final(invocation,{finalAssessment:undefined,clarification:{question:'Continue?'}});
      if(!context.outcomes.some(item=>item.actionId==='independent'))
        return proposal(invocation,action('replacement','effect',{
          retryOf:prior.attemptId,retryBasis:'provider_idempotency',
        }),action('independent','inspect'));
      return final(invocation);
    },
  });
  const first=await (await api.submit(request())).completion;
  assert.equal(first.status,'waiting');
  const old=first.attempts.find(item=>item.actionId==='original');
  assert.equal(old.outcome.effect,'unknown');
  assert.equal(old.route.reasoning.nativeValue,'native-old');
  nativeValue='native-updated';
  const finished=await(await api.resume(first.operationId,{
    requestId:'followup-9',text:'Use updated mapping and examine evidence',questionId:first.waiting.questionId,
  })).completion;
  assert.equal(finished.status,'finished');
  assert.equal(effects,1);
  assert.deepEqual(invocations.filter(item=>item.kind==='delegate').map(item=>item.actionId),
    ['original','independent']);
  const refused=finished.attempts.find(item=>item.actionId==='replacement');
  assert.equal(refused.outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
  assert.equal(refused.outcome.effect,'none');
  assert.equal(refused.dispatchCertainty,'not_sent');
  assert.equal(finished.attempts.find(item=>item.actionId==='independent').route.reasoning.nativeValue,'native-updated');
  assert.equal(finished.attempts.find(item=>item.actionId==='original').route.reasoning.nativeValue,'native-old');
  await api.close();
});


test('C11R review P1: crash after Decision, reopen and resume preserves one-shot Controller effort',async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'role-orchestrator-effort-resume-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const initial=createLocalStateStore(directory);
  await initial.open();
  const id='operation-recovery-effort';
  let state=createOperation(id,request({requestId:'recovery-effort'}),'fixture-authority',
    {maxInvocations:5,maxConcurrentInvocations:2});
  assert.deepEqual(await initial.commit(id,null,state),{kind:'committed'});
  const selected=decision({operationId:id,decisionId:'pending-high',
    finalAssessment:undefined,nextController:{continue:true,reasoningLevel:'high'}});
  state=apply(state,'controller.responded',1,{decision:selected});
  assert.deepEqual(await initial.commit(id,0,state),{kind:'committed'});
  await initial.close();

  const reopened=createLocalStateStore(directory);
  t.after(()=>reopened.close());
  await reopened.open();
  const restored=await reopened.load(id);
  assert.equal(pendingControllerReasoning(restored)?.reasoningLevel,'high');
  const profile={profileId:'primary',providerId:'fixture',model:'same'};
  const catalog=createCatalog({schemaVersion:1,providers:{fixture:{adapter:'fixture'}},
    features:{reasoningEffort:{reasoning2:{default:'low',options:[{id:'low',nativeValue:'native-low'},{id:'high',nativeValue:'native-high'}]}}},
    profiles:{primary:{provider:'fixture',model:'same',features:{reasoningEffort:'reasoning2'}}},controllerProfile:'primary'});
  const {api,invocations}=setup({store:reopened,profile,catalog,maxInvocations:5,
    respond:invocation=>final(invocation,{decisionId:'final-after-recovery'})});
  const result=await(await api.resume(id)).completion;
  assert.equal(result.status,'finished');
  assert.equal(invocations.length,1);
  assert.equal(invocations[0].reasoning.level,'high');
  assert.equal(invocations[0].reasoning.nativeValue,'native-high');
  assert.equal(result.events.filter(event=>event.kind==='operation.recovered').length,1);
  const attempt=result.attempts[0];
  assert.equal(attempt.reasoningDecisionId,'pending-high');
  assert.equal(attempt.route.reasoning.selectionSource,'model');
  assert.equal(attempt.route.reasoning.level,'high');
  assert.equal(pendingControllerReasoning(result),undefined);
  assert.equal(decodeSnapshot(encodeSnapshot(result)).kind,'accepted');
  await api.close();
});

test('C11R review P1: repeated technical recovery does not consume a selection',()=>{
  let state=createOperation('operation-repeated',request(),'fixture-authority',
    {maxInvocations:5,maxConcurrentInvocations:1});
  state=apply(state,'controller.responded',1,{decision:decision({
    operationId:'operation-repeated',decisionId:'pending',finalAssessment:undefined,
    nextController:{continue:true,reasoningLevel:'high'},
  })});
  for (let i=2;i<=3;i++){
    state=apply(state,'operation.recovered',i,{trusted:{
      authorityRef:'fixture-authority',configurationRef:'test-config',limits:state.limits,
    }});
    assert.equal(pendingControllerReasoning(state)?.reasoningLevel,'high');
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
  }
  state=apply(state,'attempt.reserved',4,{
    attemptId:'next',actionId:'next',reasoningDecisionId:'pending',
  });
  assert.equal(pendingControllerReasoning(state),undefined);
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
});

test('C24-R3 T25 crash after reservation, reopen and resume preserves one Decision selections',async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'role-orchestrator-effort-resume-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const initial=createLocalStateStore(directory);
  await initial.open();
  const id='operation-recovery-effort';
  let state=createOperation(id,request({requestId:'recovery-effort'}),'fixture-authority',
    {maxInvocations:5,maxConcurrentInvocations:2});
  assert.deepEqual(await initial.commit(id,null,state),{kind:'committed'});
  const selected=decision({operationId:id,decisionId:'pending-high',
    finalAssessment:undefined,nextController:{continue:true,reasoningLevel:'high',contextRequest:{refs:['recovery-effort']}}});
  state=apply(state,'controller.responded',1,{decision:selected});
  assert.deepEqual(await initial.commit(id,0,state),{kind:'committed'});
  state=apply(state,'attempt.reserved',2,{attemptId:'abandoned',actionId:'abandoned',reasoningDecisionId:'pending-high'});
  assert.deepEqual(await initial.commit(id,1,state),{kind:'committed'});
  await initial.close();

  const reopened=createLocalStateStore(directory);
  t.after(()=>reopened.close());
  await reopened.open();
  const restored=await reopened.load(id);
  assert.equal(pendingControllerReasoning(restored),undefined);
  const profile={profileId:'primary',providerId:'fixture',model:'same'};
  const catalog=createCatalog({schemaVersion:1,providers:{fixture:{adapter:'fixture'}},
    features:{reasoningEffort:{reasoning2:{default:'low',options:[{id:'low',nativeValue:'native-low'},{id:'high',nativeValue:'native-high'}]}}},
    profiles:{primary:{provider:'fixture',model:'same',features:{reasoningEffort:'reasoning2'}}},controllerProfile:'primary'});
  const {api,invocations}=setup({store:reopened,profile,catalog,maxInvocations:5,
    respond:invocation=>final(invocation,{decisionId:'final-after-recovery'})});
  const result=await(await api.resume(id)).completion;
  assert.equal(result.status,'finished');
  assert.equal(invocations.length,1);
  assert.equal(invocations[0].reasoning.level,'high');
  assert.equal(invocations[0].reasoning.nativeValue,'native-high');
  assert.equal(result.events.filter(event=>event.kind==='operation.recovered').length,1);
  assert.equal(result.attempts[0].dispatchCertainty,'not_sent');
  const attempt=result.attempts.at(-1);
  assert.equal(invocations[0].context.find(item=>item.ref==='host:invocation-context').value.historyRequestCoverage.requestedRefs,1);
  assert.equal(attempt.reasoningDecisionId,'pending-high');
  assert.equal(attempt.route.reasoning.selectionSource,'model');
  assert.equal(attempt.route.reasoning.level,'high');
  assert.equal(pendingControllerReasoning(result),undefined);
  assert.equal(decodeSnapshot(encodeSnapshot(result)).kind,'accepted');
  await api.close();
});

