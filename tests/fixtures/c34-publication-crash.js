import assert from 'node:assert/strict';
import {appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {setup,final} from './application.js';
import {request} from './core.js';

const [,,directory,kind]=process.argv;
const store=createOperationStateStore(directory);await store.open();
process.on('message',()=>{});
const {api}=setup({store,maxInvocations:6,maxConcurrentInvocations:2,async respond(inv,_count,observe){
  if(kind==='delegate'&&inv.kind==='controller'){
    return final(inv,{finalAssessment:undefined,additions:[
      {actionId:'worker',kind:'delegate',roleId:'fixture-worker',profileId:'primary',objective:'Investigate',expectedResult:'Report',contextRefs:[],dependsOn:[]},
      {actionId:'dependent',kind:'delegate',roleId:'fixture-worker',profileId:'primary',objective:'Dependent',expectedResult:'Report',contextRefs:[],dependsOn:[{actionId:'worker',kind:'after_model_acceptance'}]}
    ],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
  }
  assert.equal(inv.kind,kind);
  assert.notEqual(inv.actionId,'dependent');
  await appendFile(join(directory,'external-effects'),'effect\n',{flush:true});
  const ref=observe({ref:'crash-support',kind:'provider_tool',sourceId:'crash-support',completeness:'complete',value:'Survives abrupt crash'});
  const artifact=await inv.contextAccess.captureArtifact(Buffer.from('crash artifact 🧪'));
  assert.ok(artifact);
  const receipt=await inv.publishFindings({findings:[{findingId:'crash-note',subject:'fixture',claim:'Preserved claim',supports:[ref,artifact]}]});
  assert.deepEqual(receipt,{kind:'committed',refs:['finding:crash-note']});
  process.send({operationId:inv.operationId,attemptId:inv.attemptId,ref,artifact});
  await new Promise(()=>{});
}});
await(await api.submit(request())).completion;
assert.fail('Expected abrupt crash boundary');
