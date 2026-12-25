import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareHandoff, handoffContext } from '../../src/application/handoff.js';
import { createOperation } from '../../src/main/index.js';
import { request } from '../fixtures/core.js';

const catalog = [
  {kind:'profile',value:{profileId:'worker',providerId:'other',model:'model'}},
  {kind:'role',value:{id:'review',instructions:'Review',preferredProfiles:['worker']}},
];
const action = ref => ({kind:'delegate',actionId:'a',roleId:'review',profileId:'worker',objective:'Inspect',expectedResult:'Report',skills:[],contextRefs:[ref],dependsOn:[]});
const state = (ref, events=[]) => ({...createOperation('op',request({attachments:[{ref,mediaType:'text/plain'}]}),'grant',{maxInvocations:2,maxConcurrentInvocations:1}),events});
const finding = {findingId:'f1',author:'worker',subject:'s',claim:'claim',supports:[],uncertainties:[]};

for (const [ref, events] of [
  ['request-1',[]],
  ['follow-up',[{kind:'operation.continued',input:{requestId:'follow-up',text:'Follow-up'},receivedAt:1}]],
  ['finding:f1',[{kind:'findings.published',attemptId:'old',findings:[finding],observations:[],receivedAt:1}]],
]) test('C36R5 Worker selects the history record over standalone attachment: '+ref,()=>{
  const operation=state(ref,events);
  const selected=prepareHandoff(operation,action(ref),catalog);
  assert.equal(selected.kind,'accepted');
  assert.deepEqual(selected.handoff.attachments,[]);
  assert.ok(handoffContext(operation,[ref],4096).some(item=>item.ref===ref&&item.completeness==='complete'));
});

test('C36R5 Worker retains an unambiguous standalone attachment without a missing record',()=>{
  const operation=state('independent');
  const selected=prepareHandoff(operation,action('independent'),catalog);
  assert.equal(selected.kind,'accepted');
  assert.deepEqual(selected.handoff.attachments,[{ref:'independent',mediaType:'text/plain'}]);
  assert.deepEqual(handoffContext(operation,['independent'],4096),[]);
});

test('C36R5 Worker retains ordered user content native block with its own history record',()=>{
  const ref='user-content:one';
  const segment={kind:'image',ref,mediaType:'image/png',payload:{ref:'sha256:x',size:1,originalSize:1,truncated:false},encoding:'binary'};
  const base=createOperation('op',request({attachments:[],content:[segment]}),'grant',{maxInvocations:2,maxConcurrentInvocations:1});
  const selected=prepareHandoff(base,action(ref),catalog);
  assert.equal(selected.kind,'accepted');
  assert.deepEqual(selected.handoff.attachments,[segment]);
  assert.ok(handoffContext(base,[ref],4096).some(item=>item.ref===ref&&item.value.nativeContent));
});

test('C36R5 Worker chooses retained observation over a same-address attachment',()=>{
  const ref='evidence:one';
  const operation=state(ref,[{kind:'attempt.outcome',outcome:{attemptId:'old',outputRefs:[]},observations:[{ref,source:'provider_reported',completeness:'complete',value:'BODY1'}],findings:[]}]);
  const selected=prepareHandoff(operation,action(ref),catalog);
  assert.equal(selected.kind,'accepted');
  assert.deepEqual(selected.handoff.attachments,[]);
  assert.equal(handoffContext(operation,[ref],4096).find(item=>item.ref===ref).value,'BODY1');
});

test('C36R5 Worker cannot switch an admitted attachment to a history record added later',()=>{
  const ref='finding:f1';
  const selected=action(ref);
  const admitted={kind:'controller.responded',decision:{additions:[selected]}};
  const published={kind:'findings.published',attemptId:'older-worker',findings:[finding],observations:[]};
  const initially=prepareHandoff(state(ref,[admitted]),selected,catalog);
  assert.equal(initially.kind,'accepted');
  assert.deepEqual(initially.handoff.attachments,[{ref,mediaType:'text/plain'}]);
  const later=prepareHandoff(state(ref,[admitted,published]),selected,catalog);
  assert.equal(later.kind,'rejected');
  assert.equal(later.resource,'worker_context_source_changed:'+ref);
  assert.equal(later.reason.dispatchCertainty,'not_sent');
  assert.equal(later.reason.effect,'none');
});
