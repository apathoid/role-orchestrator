import assert from 'node:assert/strict';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { final, setup } from './application.js';
import { request, outcome } from './core.js';

const [, , directory, boundary] = process.argv;
const reserved = boundary === 'reserved';
const predecessor = boundary === 'predecessor-reserved';
const shifted = boundary === 'predecessor-shifted';
const direct = reserved || predecessor;
const gateProfile = {profileId:'gate-profile',providerId:'fixture',model:'fake'};
const store = createOperationStateStore(directory);
await store.open();
const deferred = new Set(), allDeferred = Promise.withResolvers(), entered = Promise.withResolvers();
const historicalIds=reserved?['historical','untouched']:['historical','untouched','gate'];
const profile = {profileId:'primary',providerId:'fixture',model:'fake'};
const action = id => ({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
const wait = (...ids) => ({kind:'all_requested',targets:ids.map(id=>({kind:'action',id}))});
let controllers=0;
// Keep IPC alive at a genuine committed boundary. The parent kills this
// process; no graceful shutdown can change the snapshot being tested.
process.on('message',()=>{});
const pause = id => {
  process.send({operationId:id});
  return new Promise(()=>{});
};
const {api} = setup({
  profile,maxInvocations:reserved?6:predecessor?7:10,maxConcurrentInvocations:3,
  ...(shifted&&{extraCatalog:[{kind:'profile',value:gateProfile},
    {kind:'role',value:{id:'fixture-gate',instructions:'Execute the fixture gate.',preferredProfiles:['gate-profile']}}],
    authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','gate-profile']}),
    async open(_signal,p){if(p.profileId==='gate-profile'){entered.resolve();await new Promise(()=>{});}}}),
  store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1),result=await store.commit(id,revision,next,...rest);
    assert.equal(result.kind,'committed');
    if(e?.kind==='action.deferred'&&historicalIds.includes(e.actionId)){
      deferred.add(e.actionId);if(deferred.size===historicalIds.length)allDeferred.resolve();
    }
    if((reserved||predecessor)&&e?.kind==='attempt.reserved'&&e.actionId===(predecessor?'gate':'historical'))return pause(id);
    if(!direct&&e?.kind==='operation.waiting'&&e.waiting.kind==='technical')return pause(id);
    return result;
  }},
  async respond(i){
    if(i.kind==='delegate'){
      assert.ok(['first','quick','other','gate'].includes(i.actionId),'historical must not reach provider before interruption');
      if(i.actionId==='first')await allDeferred.promise;
      if(i.actionId==='quick')await entered.promise;
      await appendFile(join(directory,'worker-invocations'),i.actionId+'\n',{flush:true});
      // An actual predecessor holds historical before reservation. Unlike
      // an anonymous Catalog barrier, this cannot hold the wrong Action.
      if(i.actionId==='gate'){assert.equal(boundary,'unreserved');entered.resolve();await new Promise(()=>{});}
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    switch(++controllers){
      case 1:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('first'),...historicalIds.map(id=>({...action(id),...(shifted&&id==='gate'&&{profileId:'gate-profile',roleId:'fixture-gate'}),dependsOn:[{actionId:'first',kind:'after_model_acceptance'},...(!reserved&&id==='historical'?[{actionId:'gate',kind:'after_terminal'}]:[])]}))],waitPolicy:wait('first')});
      case 2:return final(i,{contextCursor});
      case 3:return final(i,{contextCursor,finalAssessment:undefined,acceptedActionIds:['first'],...(direct?
        {waitPolicy:wait('historical')}:
        {additions:[action('quick')],waitPolicy:{...wait('historical','quick'),kind:'next_completion'}})});
      case 4:assert.equal(direct,false);return final(i,{contextCursor,finalAssessment:undefined,additions:[action('other')],waitPolicy:wait('other')});
      case 5:assert.equal(direct,false);return {dispatchCertainty:'sent',outcome:outcome(i.attemptId,{terminal:'failed',diagnostics:[{code:'CAPABILITY_UNAVAILABLE'}]})};
      default:assert.fail('unexpected Controller');
    }
  }
});
const first=await(await api.submit(request())).completion;
assert.equal(first.status,'finished');
assert.deepEqual([...deferred].sort(),[...historicalIds].sort());
assert.ok(!first.attempts.some(a=>historicalIds.includes(a.actionId)));
assert.ok(!first.events.some(e=>e.kind==='action.cancelled'||e.kind==='action.rejected'));
await (await api.resume(first.operationId,{requestId:'r22-follow',text:'Continue'})).completion;
assert.fail('Fixture did not reach the crash boundary');
