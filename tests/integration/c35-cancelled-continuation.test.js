import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyEvent,createOperation,acceptedWorkerAllowed,canPublishFindings,resourceSnapshot} from '../../src/core/operation.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {operationWorkMap,operationHistory} from '../../src/application/controller-context.js';
import {decision,request,outcome} from '../fixtures/core.js';
import {setup,final} from '../fixtures/application.js';

const route={configurationRef:'test-config',profileId:'primary',providerId:'fixture',model:'fake'};
const action={actionId:'old-work',kind:'delegate',profileId:'primary',objective:'Old work',expectedResult:'Report',contextRefs:[],dependsOn:[]};
test('C35: cancellation closes historical admitted work while continuation preserves original history',()=>{
  let state=createOperation('op-1',request(),'fixture-authority',{maxInvocations:12,maxConcurrentInvocations:4});
  let n=0;
  const event=data=>({...data,operationId:'op-1',eventId:'e-'+ ++n,receivedAt:n});
  const apply=data=>{const r=applyEvent(state,event(data));assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;};
  const deny=data=>assert.equal(applyEvent(state,event(data)).kind,'rejected');
  apply({kind:'attempt.reserved',attemptId:'c',actionId:'c'});
  apply({kind:'attempt.dispatched',attemptId:'c',route});
  apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome('c')});
  apply({kind:'controller.responded',attemptId:'c',decision:decision({finalAssessment:undefined,additions:[action],nextController:{continue:true}}),admissions:[{kind:'accepted',action}]});
  assert.equal(acceptedWorkerAllowed(state,action.actionId),true);
  apply({kind:'operation.cancelled',source:'client'});
  const stopped=state;
  const follow={kind:'operation.continued',input:{requestId:'next',text:'Unrelated task'},trusted:{authorityRef:'fixture-authority',configurationRef:'test-config',limits:state.limits}};
  const restored=decodeSnapshot(encodeSnapshot(state));assert.equal(restored.kind,'accepted');state=restored.value;
  apply(follow);
  assert.equal(state.status,'active');assert.equal(state.generation,1);assert.equal(state.cancellation,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(state.events.slice(0,stopped.events.length))),JSON.parse(JSON.stringify(stopped.events)));
  assert.equal(resourceSnapshot(state).charged,1);
  assert.equal(acceptedWorkerAllowed(state,action.actionId),false);
  assert.equal(canPublishFindings(state,'c'),false);
  deny({kind:'attempt.reserved',attemptId:'old-worker',actionId:action.actionId});
  deny({kind:'controller.responded',attemptId:'c',decision:decision({decisionId:'late'})});
  assert.equal(operationWorkMap(state,operationHistory(state)).find(row=>row.actionId===action.actionId).status,'cancelled');
  const corrupted=JSON.parse(encodeSnapshot(state));
  const stale=event({kind:'attempt.reserved',actionId:action.actionId,attemptId:'stale'});
  corrupted.events.push(stale);corrupted.revision++;
  corrupted.attempts.push({actionId:action.actionId,attemptId:'stale',generation:1,status:'reserved',reservedAt:stale.receivedAt,dispatchCertainty:'not_sent'});
  assert.equal(decodeSnapshot(JSON.stringify(corrupted)).kind,'corrupt');
  apply({kind:'attempt.reserved',attemptId:'next-controller',actionId:'next-controller'});
  assert.equal(state.attempts.at(-1).generation,1);
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
});
test('C35: explicit new input after Stop uses the same Operation, with no replay on duplicate',{timeout:15000},async()=>{
  const ready=Promise.withResolvers();
  const env=setup({maxInvocations:8,async respond(inv,count){
    if(count===1){
      ready.resolve();
      await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
    }
    return final(inv);
  }});
  const first=await env.api.submit(request());await ready.promise;
  await env.api.cancel(first.operation.operationId,'client');
  const stopped=await first.completion;
  assert.equal(stopped.status,'cancelled');
  const input={requestId:'next',text:'New task in same Operation'};
  const resumed=await(await env.api.resume(stopped.operationId,input)).completion;
  assert.equal(resumed.status,'finished');assert.equal(resumed.operationId,stopped.operationId);
  assert.deepEqual(resumed.events.slice(0,stopped.events.length),stopped.events);
  assert.equal(env.invocations.length,2);
  assert.equal((await(await env.api.resume(stopped.operationId,input)).completion).operationId,stopped.operationId);
  assert.equal(env.invocations.length,2);
});

test('C35: stale pending cancelled generation cannot admit another input', {timeout:15000},async()=>{
  const ready=Promise.withResolvers();
  const env=setup({maxInvocations:6,async respond(inv,count){
    if(count===1){ready.resolve();await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));}
    return final(inv);
  }});
  try{
    const first=await env.api.submit(request());await ready.promise;
    await env.api.cancel(first.operation.operationId,'user');const stopped=await first.completion;
    const fresh={requestId:'fresh',text:'Fresh task'};
    const next=await(await env.api.resume(stopped.operationId,fresh,undefined,false,undefined,undefined,undefined,stopped.generation)).completion;
    assert.equal(next.status,'finished');
    await assert.rejects(env.api.resume(stopped.operationId,{requestId:'stale',text:'Stale task'},undefined,false,undefined,undefined,undefined,stopped.generation),e=>e.code==='STORE_CONFLICT');
    const replay=await env.api.resume(stopped.operationId,fresh,undefined,false,undefined,undefined,undefined,stopped.generation);
    assert.equal((await replay.completion).operationId,stopped.operationId);assert.equal(env.invocations.length,2);
  }finally{await env.api.close();}
});
