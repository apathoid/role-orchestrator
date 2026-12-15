import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controllerContext, operationHistory } from '../../src/application/controller-context.js';
import { renderInvocationPrompt } from '../../src/adapters/invocation-prompt.js';
import { sameRecord } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { assessment, request } from '../fixtures/core.js';
import { final, setup } from '../fixtures/application.js';

const bytes = value => Buffer.byteLength(value,'utf8');
const body = assessment({answer:('Recorded evidence, uncertainty, 漢字, 🚀, '+String.fromCharCode(0xd800)+'\n').repeat(90)});
const context = (state,budget=262144,selected=[]) => controllerContext(state,[],undefined,undefined,budget,undefined,selected);
const finished = state => state.events.filter(event => event.kind==='operation.finished');
const legacy = state => {
  const value=structuredClone(state);
  for(const event of finished(value))delete event.sourceDecisionId;
  return value;
};

test('C35: proven accepted Assessment copies are projected only after packing, including reopen and original fetch',async()=>{
  let original;
  const env=setup({maxInvocations:4,async respond(invocation,count){
    if(count===2){
      const recorded=finished(original)[0];
      const assessmentRef='assessment:'+recorded.eventId;
      const decisionRef='decision:'+recorded.sourceDecisionId;
      const item=invocation.context.find(item=>item.ref===assessmentRef);
      assert.deepEqual(item.value.sharedAssessmentBody,{ref:decisionRef,field:'finalAssessment'});
      const exact=await invocation.contextAccess.fetch(assessmentRef);
      assert.ok(sameRecord(exact.item.value,recorded.assessment));
      const declaration=await invocation.contextAccess.fetch(decisionRef);
      assert.ok(sameRecord(declaration.item.value.finalAssessment,recorded.assessment));
      const positional=await invocation.contextAccess.fetch(item.receivedSequence);
      assert.ok(sameRecord(positional.item.value,recorded.assessment));
    }
    return final(invocation,{finalAssessment:body});
  }});
  original=await (await env.api.submit(request())).completion;
  assert.equal(original.status,'finished');
  const first=finished(original)[0];
  const decision=original.events.find(event=>event.kind==='controller.responded');
  assert.equal(first.sourceDecisionId,decision.decision.decisionId);
  const raw=encodeSnapshot(original);
  const restored=decodeSnapshot(raw);
  assert.equal(restored.kind,'accepted');
  const state=restored.value;
  const before=context(legacy(state));
  const after=context(state);
  assert.deepEqual(after.map(item=>item.ref),before.map(item=>item.ref));
  assert.deepEqual(after[1].value.historyBudget,before[1].value.historyBudget);
  const assessmentRef='assessment:'+first.eventId;
  const decisionRef='decision:'+first.sourceDecisionId;
  const previous=before.find(item=>item.ref===assessmentRef);
  const projected=after.find(item=>item.ref===assessmentRef);
  assert.ok(sameRecord(previous.value,first.assessment));
  const {value:_original,...originalMetadata}=previous;
  const {value:_projected,...projectedMetadata}=projected;
  assert.deepEqual(projectedMetadata,originalMetadata);
  assert.deepEqual(projected.value.sharedAssessmentBody,{ref:decisionRef,field:'finalAssessment'});
  assert.ok(sameRecord(after.find(item=>item.ref===decisionRef).value.finalAssessment,first.assessment));
  const beforePrompt=renderInvocationPrompt({...env.invocations[0],context:before},'fixture');
  const afterPrompt=renderInvocationPrompt({...env.invocations[0],context:after},'fixture');
  assert.ok(bytes(afterPrompt)<bytes(beforePrompt));
  assert.equal(bytes(beforePrompt)-bytes(afterPrompt),bytes(JSON.stringify(previous))-bytes(JSON.stringify(projected)));
  assert.equal(encodeSnapshot(state),raw);
  const selected=operationHistory(state).find(item=>item.ref===assessmentRef);
  assert.ok(sameRecord(selected.value,first.assessment));
  assert.ok(sameRecord(context(state,262144,[selected]).find(item=>item.ref===assessmentRef).value,first.assessment));
  for(const budget of [1,2048,4096,8192,12000,16000,24000,32768,262144]){
    const baseline=context(legacy(state),budget);
    const candidate=context(state,budget);
    assert.deepEqual(candidate.map(item=>item.ref),baseline.map(item=>item.ref));
    assert.deepEqual(candidate[1].value.historyBudget,baseline[1].value.historyBudget);
    const item=candidate.find(item=>item.ref===assessmentRef);
    if(item?.value?.sharedAssessmentBody){
      const target=candidate.find(item=>item.ref===decisionRef);
      assert.equal(target.completeness,'complete');
      assert.equal(target.excerpt,undefined);
      assert.ok(sameRecord(target.value.finalAssessment,first.assessment));
    }
  }
  const continued=await (await env.api.resume(original.operationId,{requestId:'next',text:'Continue.'})).completion;
  assert.equal(continued.status,'finished');
  assert.deepEqual(env.respondErrors,[]);
  const finals=finished(continued);
  assert.equal(finals.length,2);
  assert.notEqual(finals[0].sourceDecisionId,finals[1].sourceDecisionId);
  assert.ok(sameRecord(finals[0].assessment,finals[1].assessment));
  const finalContext=context(continued);
  for(const recorded of finals){
    const item=finalContext.find(item=>item.ref==='assessment:'+recorded.eventId);
    assert.equal(item.value.sharedAssessmentBody.ref,'decision:'+recorded.sourceDecisionId);
  }
  // Old identical bodies, including across independent Decisions, do not
  // manufacture a provenance link after reopening.
  const unlinked=decodeSnapshot(encodeSnapshot(legacy(continued)));
  assert.equal(unlinked.kind,'accepted');
  for(const recorded of finals){
    const item=context(unlinked.value).find(item=>item.ref==='assessment:'+recorded.eventId);
    assert.ok(sameRecord(item.value,recorded.assessment));
  }
  const wire=JSON.parse(encodeSnapshot(continued));
  const last=wire.events.findLastIndex(event=>event.kind==='operation.finished');
  wire.events[last].sourceDecisionId=finals[0].sourceDecisionId;
  const damaged=decodeSnapshot(JSON.stringify(wire));
  assert.equal(damaged.kind,'corrupt');
  assert.equal(damaged.reason.path,'$.events['+last+'].sourceDecisionId');
});
