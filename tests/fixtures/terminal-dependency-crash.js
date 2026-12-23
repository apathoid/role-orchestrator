import assert from 'node:assert/strict';
import { join } from 'node:path';
import { appendFile } from 'node:fs/promises';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { final, setup } from './application.js';
import { request, outcome } from './core.js';

// Genuine scoped-store prefix. Gate has a reserved/not_sent Attempt,
// and the last Decision selects two independent predecessors plus a
// witness. Kill before the acknowledged Decision can launch its round.
const [, , directory, order] = process.argv;
const store = createOperationStateStore(directory);
await store.open();
const gateProfile={profileId:'gate-profile',providerId:'fixture',model:'fake'};
const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],expectedResult:'Result',dependsOn:[]});
const edge=id=>({actionId:id,kind:'after_terminal'});
const wait=(...ids)=>({kind:'all_requested',targets:ids.map(id=>({kind:'action',id}))});
const historicalIds=['gate','slow','historical','untouched'];
const deferred=new Set(),allDeferred=Promise.withResolvers(),gateOpened=Promise.withResolvers();
let controllers=0;
process.on('message',()=>{});
const {api}=setup({
  maxInvocations:12,maxConcurrentInvocations:4,
  extraCatalog:[{kind:'profile',value:gateProfile},
    {kind:'role',value:{id:'fixture-gate',instructions:'Execute the fixture gate.',preferredProfiles:['gate-profile']}}],
  authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','gate-profile']}),
  async open(_signal,p){if(p.profileId==='gate-profile'){gateOpened.resolve();await new Promise(()=>{});}},
  store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1),result=await store.commit(id,revision,next,...rest);
    assert.equal(result.kind,'committed');
    if(e?.kind==='action.deferred'&&historicalIds.includes(e.actionId)){
      deferred.add(e.actionId);if(deferred.size===historicalIds.length)allDeferred.resolve();
    }
    if(e?.kind==='controller.responded'&&e.decision.additions.some(a=>a.actionId==='witness')){
      assert.ok(next.attempts.some(a=>a.actionId==='gate'&&a.status==='reserved'&&a.dispatchCertainty==='not_sent'));
      assert.ok(!next.attempts.some(a=>['slow','historical','witness','untouched'].includes(a.actionId)));
      process.send({operationId:id});
      await new Promise(()=>{});
    }
    return result;
  }},
  async respond(i){
    if(i.kind==='delegate'){
      assert.ok(['first','quick'].includes(i.actionId),'only first and quick may invoke before crash');
      if(i.actionId==='first')await allDeferred.promise;
      if(i.actionId==='quick')await gateOpened.promise;
      await appendFile(join(directory,'worker-invocations'),i.actionId+'\n',{flush:true});
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    switch(++controllers){
      case 1:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('first'),...historicalIds.map(id=>({...action(id),
        ...(id==='gate'&&{profileId:'gate-profile',roleId:'fixture-gate'}),
        dependsOn:[{actionId:'first',kind:'after_model_acceptance'},...(id==='historical'?(order==='gate-first'?['gate','slow']:['slow','gate']).map(edge):[])]}))],
        waitPolicy:wait('first')});
      case 2:return final(i,{contextCursor});
      case 3:return final(i,{contextCursor,finalAssessment:undefined,acceptedActionIds:['first'],additions:[action('quick')],
        waitPolicy:{...wait('gate','quick'),kind:'next_completion'}});
      case 4:return final(i,{contextCursor,finalAssessment:undefined,additions:[{...action('witness'),dependsOn:[edge('gate')]}],
        waitPolicy:wait('historical','slow','witness')});
      default:assert.fail('unexpected Controller');
    }
  }
});
const first=await(await api.submit(request())).completion;
assert.equal(first.status,'finished');
assert.deepEqual([...deferred].sort(),[...historicalIds].sort());
assert.ok(!first.attempts.some(a=>historicalIds.includes(a.actionId)));
await(await api.resume(first.operationId,{requestId:'multi-follow',text:'Continue'})).completion;
assert.fail('Fixture did not reach committed Decision crash boundary');
