import assert from 'node:assert/strict';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {createOperation,applyEvent} from '../../src/core/operation.js';
import {request,decision,outcome} from './core.js';

// Valid historical reducer prefix, committed through an actual scoped
// writer. Both actual CLI receiving tests reuse the same input.
export async function seedAcceptedFinal(directory,cwd){
  const store=createOperationStateStore(directory);
  await store.open();
  const id='r2-local-final',exact='Exact local answer 🧪\nNo Host rewrite';
  let state=createOperation(id,request({controllerProfile:'retired',workspaceContext:{cwd}}),'local-user',{maxInvocations:4,maxConcurrentInvocations:3},0);
  let n=0;
  const route={configurationRef:'retired-config',profileId:'retired',providerId:'retired',model:'fixture'};
  await store.acquireOperation(id,true,false);
  assert.equal((await store.commit(id,null,state)).kind,'committed');
  const apply=async event=>{
    const r=applyEvent(state,{...event,operationId:id,eventId:'r2-seed-'+ ++n,receivedAt:n});
    assert.equal(r.kind,'applied',JSON.stringify(r.reason));
    assert.equal((await store.commit(id,state.revision,r.state)).kind,'committed');state=r.state;
  };
  const controller=async attemptId=>{
    await apply({kind:'attempt.reserved',attemptId,actionId:attemptId});
    await apply({kind:'attempt.dispatched',attemptId,route});
    await apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome(attemptId)});
  };
  try{
    await controller('controller-1');
    const additions=['queued','reserved','dispatched'].map(actionId=>({kind:'delegate',actionId,profileId:'retired',objective:actionId,contextRefs:[],dependsOn:[],expectedResult:'Result'}));
    await apply({kind:'controller.responded',attemptId:'controller-1',decision:decision({operationId:id,decisionId:'d1',
      contextCursor:state.revision,finalAssessment:undefined,additions,waitPolicy:{kind:'all_requested',targets:additions.map(a=>({kind:'action',id:a.actionId}))}}),
      admissions:additions.map(action=>({kind:'accepted',action}))});
    await apply({kind:'attempt.reserved',attemptId:'reserved-id',actionId:'reserved'});
    await apply({kind:'attempt.reserved',attemptId:'dispatched-id',actionId:'dispatched'});
    await apply({kind:'attempt.dispatched',attemptId:'dispatched-id',route});
    await controller('controller-2');
    const assessment={...decision().finalAssessment,author:'retired',answer:exact};
    await apply({kind:'controller.responded',attemptId:'controller-2',decision:decision({operationId:id,decisionId:'d2',contextCursor:state.revision,
      cancellations:additions.map(a=>a.actionId),finalAssessment:assessment}),admissions:[]});
    const prefix=await store.load(id);
    return {id,exact,assessment,prefix};
  }finally{await store.releaseOperation(id);await store.close();}
}
