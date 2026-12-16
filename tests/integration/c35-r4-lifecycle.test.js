import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request,outcome} from '../fixtures/core.js';

const action=id=>({actionId:id,kind:'delegate',profileId:'primary',
  objective:'Authorized work',expectedResult:'Evidence',contextRefs:[],dependsOn:[]});

test('CW4-02 prior withdrawn unattempted Action cannot become a later explicit wait target', {timeout:15000},async()=>{
  const retired=action('cw4-retired');
  let controllers=0;
  const env=setup({maxInvocations:8,maxConcurrentInvocations:1,respond(inv){
    if(inv.kind==='delegate')throw Error('withdrawn work must never reach provider');
    const count=++controllers;
    if(count===1)return final(inv,{finalAssessment:undefined,
      additions:[retired],nextController:{continue:true}});
    if(count===2)return final(inv,{finalAssessment:undefined,
      cancellations:[retired.actionId],nextController:{continue:true}});
    if(count===3)return final(inv,{finalAssessment:undefined,
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:retired.actionId}]}});
    return final(inv);
  }});
  try{
    const state=await(await env.api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.ok(state.events.some(e=>e.kind==='controller.invalid_proposal'&&
      e.reason?.path==='$.waitPolicy.targets'&&e.reason.expected.includes('pending authorized action')));
    assert.equal(state.attempts.filter(attempt=>attempt.actionId===retired.actionId).length,0);
    assert.ok(state.events.some(e=>e.kind==='controller.responded'&&
      e.decision.cancellations.includes(retired.actionId)));
    assert.deepEqual(env.respondErrors,[]);
  }finally{await env.api.close();}
});

test('CW4-03 and CW4-26 final Decision withdrawal retains C33 final-acceptance semantics', {timeout:15000},async()=>{
  const retired=action('cw4-final-retired');
  let controllers=0;
  const env=setup({maxInvocations:8,maxConcurrentInvocations:1,respond(inv){
    if(inv.kind==='delegate')throw Error('withdrawn work must never invoke');
    if(++controllers===1)return final(inv,{finalAssessment:undefined,
      additions:[retired],nextController:{continue:true}});
    return final(inv,{cancellations:[retired.actionId],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:retired.actionId}]}});
  }});
  try{
    const state=await(await env.api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.ok(state.events.some(e=>e.kind==='controller.responded'&&
      e.decision.finalAssessment&&e.decision.cancellations.includes(retired.actionId)));
    assert.equal(state.attempts.filter(attempt=>attempt.actionId===retired.actionId).length,0);
    assert.deepEqual(env.respondErrors,[]);
  }finally{await env.api.close();}
});

function lifecycleStore(onCommit){
  const states=new Map();
  return {
    async open(){},async close(){},
    async list(){return structuredClone([...states.values()]);},
    async load(id){return structuredClone(states.get(id));},
    async commit(id,revision,next){
      if((states.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      states.set(id,structuredClone(next));onCommit?.(next.events.at(-1),next);
      return {kind:'committed'};
    },
  };
}

test('CW4-04/05 cancelling a real running Worker with explicit wait preserves its actual settlement path',{timeout:15000},async()=>{
  const worker=action('cw4-running');
  const entered=Promise.withResolvers(),decisionCommitted=Promise.withResolvers(),release=Promise.withResolvers();
  let controllerCount=0,invalid=false;
  const store=lifecycleStore((e,state)=>{
    if(e?.kind==='controller.invalid_proposal'){invalid=true;release.resolve();}
    if(e?.kind==='controller.responded'&&e.decision.cancellations.includes(worker.actionId)){
      const attempt=state.attempts.find(a=>a.actionId===worker.actionId);
      assert.ok(attempt&&attempt.status==='dispatched','a real in-flight Attempt exists at withdrawal');
      decisionCommitted.resolve();release.resolve();
    }
  });
  const env=setup({store,maxInvocations:8,maxConcurrentInvocations:2,async respond(inv){
    if(inv.kind==='delegate'){
      assert.equal(inv.actionId,worker.actionId);entered.resolve();
      await release.promise;return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId)};
    }
    const contextCursor=inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
    if(++controllerCount===1)return final(inv,{contextCursor,finalAssessment:undefined,
      additions:[worker],nextController:{continue:true}});
    if(controllerCount===2){await entered.promise;return final(inv,{contextCursor,finalAssessment:undefined,
      cancellations:[worker.actionId],waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:worker.actionId}]},
      nextController:{continue:true}});}
    return final(inv);
  }});
  try{
    const task=await env.api.submit(request());
    const state=await task.completion;
    assert.equal(invalid,false);
    await decisionCommitted.promise;
    assert.equal(state.status,'finished');
    const attempt=state.attempts.find(a=>a.actionId===worker.actionId);
    assert.ok(attempt,'cancelled running Action still has its original Attempt');
    assert.equal(attempt.status,'terminal');
    assert.ok(state.events.some(e=>e.kind==='controller.responded'&&
      e.decision.waitPolicy?.targets.some(t=>t.id===worker.actionId)&&
      e.decision.cancellations.includes(worker.actionId)));
    assert.deepEqual(env.respondErrors,[]);
  }finally{release.resolve();await env.api.close();}
});

test('CW4-06/07 final cancellation of an already terminal Worker does not delete unseen result',{timeout:15000},async()=>{
  const worker=action('cw4-terminal');
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),terminal=Promise.withResolvers();
  let controllers=0;
  const store=lifecycleStore((e,state)=>{
    if(e?.kind==='attempt.outcome'&&state.attempts.some(a=>a.actionId===worker.actionId&&a.status==='terminal'))
      terminal.resolve();
  });
  const env=setup({store,maxInvocations:6,maxConcurrentInvocations:2,async respond(inv){
    if(inv.kind==='delegate'){entered.resolve();await release.promise;
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId)};}
    const contextCursor=inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1)return final(inv,{contextCursor,finalAssessment:undefined,
      additions:[worker],nextController:{continue:true}});
    await entered.promise;release.resolve();await terminal.promise;
    return final(inv,{contextCursor,cancellations:[worker.actionId],
      waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:worker.actionId}]}});
  }});
  try{
    const state=await(await env.api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.ok(state.attempts.some(a=>a.actionId===worker.actionId&&a.status==='terminal'&&
      a.outcome.terminal==='completed'));
    const exact=state.events.find(e=>e.kind==='controller.responded'&&
      e.decision.cancellations.includes(worker.actionId));
    assert.ok(exact?.decision.finalAssessment);
    assert.ok(state.events.some(e=>e.kind==='attempt.outcome'&&
      state.attempts.some(a=>a.attemptId===e.outcome.attemptId&&a.actionId===worker.actionId)));
    assert.deepEqual(env.respondErrors,[]);
  }finally{release.resolve();await env.api.close();}
});
