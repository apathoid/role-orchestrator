import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { final, setup } from './application.js';
import { request, outcome } from './core.js';

const [, , directory, boundary] = process.argv;
const reserved = boundary === 'reserved';
const store = createOperationStateStore(directory);
await store.open();
const deferred = new Set(), bothDeferred = Promise.withResolvers(), entered = Promise.withResolvers();
const profile = {profileId:'primary',providerId:'fixture',model:'fake'};
const action = id => ({kind:'delegate',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
const wait = (...ids) => ({kind:'all_requested',targets:ids.map(id=>({kind:'action',id}))});
let controllers=0, holdNext=false;
// Keep IPC alive at a genuine committed boundary. The parent kills this
// process; no graceful shutdown can change the snapshot being tested.
process.on('message',()=>{});
const pause = id => {
  process.send({operationId:id});
  return new Promise(()=>{});
};
const {api} = setup({
  profile,maxInvocations:reserved?6:9,maxConcurrentInvocations:3,
  store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1),result=await store.commit(id,revision,next,...rest);
    assert.equal(result.kind,'committed');
    if(e?.kind==='action.deferred'&&['historical','untouched'].includes(e.actionId)){
      deferred.add(e.actionId);if(deferred.size===2)bothDeferred.resolve();
    }
    if(!reserved&&e?.kind==='controller.responded'&&e.decision.acceptedActionIds?.includes('first'))holdNext=true;
    if(reserved&&e?.kind==='attempt.reserved'&&e.actionId==='historical')return pause(id);
    if(!reserved&&e?.kind==='operation.waiting'&&e.waiting.kind==='technical')return pause(id);
    return result;
  }},
  catalog:{async list(){
    if(holdNext){holdNext=false;entered.resolve();await new Promise(()=>{});}
    return [{kind:'profile',value:profile}];
  },async resolve(){}},
  async respond(i){
    if(i.kind==='delegate'){
      assert.ok(['first','quick','other'].includes(i.actionId),'historical must not reach provider before interruption');
      if(i.actionId==='first')await bothDeferred.promise;
      if(i.actionId==='quick')await entered.promise;
      await appendFile(join(directory,'worker-invocations'),i.actionId+'\n',{flush:true});
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    switch(++controllers){
      case 1:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('first'),...['historical','untouched'].map(id=>({...action(id),dependsOn:[{actionId:'first',kind:'after_model_acceptance'}]}))],waitPolicy:wait('first')});
      case 2:return final(i,{contextCursor});
      case 3:return final(i,{contextCursor,finalAssessment:undefined,acceptedActionIds:['first'],...(reserved?
        {waitPolicy:wait('historical')}:
        {additions:[action('quick')],waitPolicy:{...wait('historical','quick'),kind:'next_completion'}})});
      case 4:assert.equal(reserved,false);return final(i,{contextCursor,finalAssessment:undefined,additions:[action('other')],waitPolicy:wait('other')});
      case 5:assert.equal(reserved,false);return {dispatchCertainty:'sent',outcome:outcome(i.attemptId,{terminal:'failed',diagnostics:[{code:'CAPABILITY_UNAVAILABLE'}]})};
      default:assert.fail('unexpected Controller');
    }
  }
});
const first=await(await api.submit(request())).completion;
assert.equal(first.status,'finished');
assert.deepEqual([...deferred].sort(),['historical','untouched']);
assert.ok(!first.attempts.some(a=>['historical','untouched'].includes(a.actionId)));
assert.ok(!first.events.some(e=>e.kind==='action.cancelled'||e.kind==='action.rejected'));
await (await api.resume(first.operationId,{requestId:'r22-follow',text:'Continue'})).completion;
assert.fail('Fixture did not reach the crash boundary');
