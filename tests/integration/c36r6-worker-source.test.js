import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareHandoff, handoffContext } from '../../src/application/handoff.js';
import { prepareUserContent } from '../../src/application/user-content.js';
import { createOperation } from '../../src/main/index.js';
import { request } from '../fixtures/core.js';

const catalog=[{kind:'profile',value:{profileId:'worker',providerId:'other',model:'model'}},{kind:'role',value:{id:'review',instructions:'Review',preferredProfiles:['worker']}}];
const action=ref=>({kind:'delegate',actionId:'a',roleId:'review',profileId:'worker',objective:'Inspect',expectedResult:'Report',skills:[],contextRefs:[ref],dependsOn:[]});
const state=(ref,extra={})=>createOperation('op',request({attachments:[{ref,mediaType:'text/plain',uri:'fixture:extra'}],...extra}),'grant',{maxInvocations:2,maxConcurrentInvocations:1});
test('C36R6 skill history beats same-address standalone attachment',()=>{
 const ref='host:user-skill:request-1';
 const operation=state(ref,{agentSkill:{name:'skill',instructions:'actual skill text'}});
 const result=prepareHandoff(operation,action(ref),catalog);
 assert.equal(result.kind,'accepted');
 assert.deepEqual(result.handoff.attachments,[]);
 assert.deepEqual(handoffContext(operation,[ref],4096).find(x=>x.ref===ref).value,operation.request.agentSkill);
});
test('C36R6 ordered link retains only its own native block on collision',()=>{
 const input=prepareUserContent({requestId:'follow-up',content:[{kind:'text',text:'before'},{kind:'link',uri:'fixture:ordered'},{kind:'text',text:'after'}]});
 assert.equal(input.kind,'accepted');
 const ref=input.input.content[1].ref;
 const operation=state(ref); operation.events.push({kind:'operation.continued',input:input.input,receivedAt:1});
 const result=prepareHandoff(operation,action(ref),catalog);
 assert.equal(result.kind,'accepted');
 assert.deepEqual(result.handoff.attachments,[input.input.content[1]]);
});

test('C36R6 changed or ambiguous source is refused before attachment resolution',()=>{
 const ref='target'; const a=action(ref);
 const admitted={kind:'controller.responded',decision:{decisionId:'d',additions:[a]}};
 const operation=state(ref);operation.events.push(admitted,{kind:'operation.continued',input:{requestId:ref,text:'new'},receivedAt:1});
 const result=prepareHandoff(operation,a,catalog);
 assert.equal(result.kind,'rejected');assert.equal(result.resource,'worker_context_source_changed:'+ref);
 const ambiguous=state(ref);ambiguous.events.push({kind:'operation.continued',input:{requestId:ref,text:'one'}},{kind:'operation.continued',input:{requestId:ref,text:'two'}});
 const conflict=prepareHandoff(ambiguous,a,catalog);
 assert.equal(conflict.kind,'rejected');assert.equal(conflict.resource,'worker_context_source_ambiguous:'+ref);
});

test('C36R6 a body from the same attempt fills the selected output address', () => {
  const ref = 'selected-output';
  const selected = action(ref);
  const operation = state(ref);
  const outcome = {attemptId: 'reporting-attempt', outputRefs: [{ref}]};
  operation.events.push(
    {kind: 'attempt.outcome', outcome},
    {kind: 'controller.responded', decision: {decisionId: 'selected', additions: [selected]}},
    {kind: 'attempt.outcome', outcome, observations: [{ref, completeness: 'complete', value: 'Late body'}]},
  );
  const result = prepareHandoff(operation, selected, catalog);
  assert.equal(result.kind, 'accepted');
  assert.deepEqual(result.handoff.attachments, []);
  assert.equal(handoffContext(operation, [ref], 4096).find(item => item.ref === ref).value, 'Late body');
});
