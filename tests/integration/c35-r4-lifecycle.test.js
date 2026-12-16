import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';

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
