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

const hostOf = invocation => invocation.context.find(item => item.ref === 'host:invocation-context').value;
const sevenFindings = Array.from({length:7},(_,index)=>({
  findingId:'note-'+(index+1), author:'primary',
  claim:'Verified finding #'+(index+1)+': '+'evidence-detail-漢字-'.repeat(12),
  subject:'subsystem-'+(index+1),
  supports:index===0?['request-1']:['finding:note-'+index],
  uncertainties:['open-'+(index+1)],
}));
const jointAssessment = assessment({
  overall:'complete', observationRefs:['request-1'],
  findingRefs:sevenFindings.map(item=>'finding:'+item.findingId),
  requirements:[{requirementId:'req-1',status:'fulfilled',observationRefs:['request-1'],
    findingRefs:['finding:note-1'],reason:'covered'}],
  answer:('Comprehensive final engineering report with UTF-8 evidence 漢字 🚀.\n').repeat(145),
});
const jointDecision = invocation => final(invocation,{
  contextCursor:hostOf(invocation).contextCursor, findings:sevenFindings, finalAssessment:jointAssessment});
const findingLinks = sevenFindings.map(item=>({inlineFindingRef:'finding:'+item.findingId}));

/** Re-materialize the delivered Decision from the delivered Finding records. */
function restoreFindings(context, item){
  const {findingsPresentation:_marker,...decision}=item.value;
  return {...item,value:{...decision,findings:decision.findings.map(link=>{
    if(!link.inlineFindingRef)return link;
    const target=context.find(candidate=>candidate.ref===link.inlineFindingRef);
    assert.equal(target.completeness,'complete');
    assert.equal(target.excerpt,undefined);
    assert.equal(target.duplicateOf,undefined);
    assert.equal(target.omittedMetadataFields,undefined);
    assert.equal(target.receivedSequence.revision,item.receivedSequence.revision);
    assert.equal(target.provenance.sourceId,target.value.author);
    return target.value;
  })}};
}

test('C35-R6.1: one accepted Decision with Findings and a finalAssessment projects both after packing',async()=>{
  let original;
  const env=setup({maxInvocations:4,async respond(invocation,count){
    if(count===1)return jointDecision(invocation);
    const recorded=finished(original)[0];
    const assessmentRef='assessment:'+recorded.eventId;
    const decisionRef='decision:'+recorded.sourceDecisionId;
    const delivered=invocation.context.find(item=>item.ref===assessmentRef);
    assert.deepEqual(delivered.value.sharedAssessmentBody,{ref:decisionRef,field:'finalAssessment'});
    const decisionItem=invocation.context.find(item=>item.ref===decisionRef);
    assert.ok(decisionItem.value.findingsPresentation);
    assert.deepEqual(decisionItem.value.findings,findingLinks);
    assert.ok(sameRecord(decisionItem.value.finalAssessment,recorded.assessment));
    const exact=await invocation.contextAccess.fetch(assessmentRef);
    assert.ok(sameRecord(exact.item.value,recorded.assessment));
    const declaration=await invocation.contextAccess.fetch(decisionRef);
    assert.ok(sameRecord(declaration.item.value.finalAssessment,recorded.assessment));
    assert.ok(sameRecord(declaration.item.value.findings,sevenFindings));
    const range=await invocation.contextAccess.fetch(decisionRef,invocation.operationId,{offset:0,maxBytes:512});
    assert.equal(range.kind,'chunk');
    assert.equal(range.offset,0);
    assert.equal(range.item.ref,decisionRef);
    assert.equal(range.item.completeness,'complete');
    assert.ok(range.totalBytes>512);
    assert.ok(range.nextOffset>0);
    assert.ok(Buffer.from(range.base64,'base64').toString('utf8').startsWith('{"schemaVersion":1'));
    return final(invocation);
  }});
  original=await (await env.api.submit(request())).completion;
  assert.equal(original.status,'finished');
  assert.deepEqual(env.respondErrors,[]);
  const first=finished(original)[0];
  const responded=original.events.find(event=>event.kind==='controller.responded');
  assert.equal(first.sourceDecisionId,responded.decision.decisionId);
  assert.ok(sameRecord(responded.decision.findings,sevenFindings));
  const raw=encodeSnapshot(original);
  const restored=decodeSnapshot(raw);
  assert.equal(restored.kind,'accepted');
  const state=restored.value;
  const history=operationHistory(state);
  const assessmentRef='assessment:'+first.eventId;
  const decisionRef='decision:'+first.sourceDecisionId;
  const originalAssessment=history.find(item=>item.ref===assessmentRef);
  const originalDecision=history.find(item=>item.ref===decisionRef);
  const delivered=context(state);
  const projectedAssessment=delivered.find(item=>item.ref===assessmentRef);
  const projectedDecision=delivered.find(item=>item.ref===decisionRef);
  // One complete copy of the accepted body, addressed by the delivered Decision.
  assert.deepEqual(projectedAssessment.value.sharedAssessmentBody,{ref:decisionRef,field:'finalAssessment'});
  assert.ok(sameRecord(projectedDecision.value.finalAssessment,first.assessment));
  assert.deepEqual(projectedDecision.value.findings,findingLinks);
  assert.ok(projectedDecision.value.findingsPresentation);
  // Seven complete separate Finding records remain delivered and addressable.
  for(const [index,finding] of sevenFindings.entries()){
    const target=delivered.find(item=>item.ref==='finding:'+finding.findingId);
    assert.ok(target);
    assert.equal(target.completeness,'complete');
    assert.equal(target.excerpt,undefined);
    assert.ok(sameRecord(target.value,finding));
    assert.equal(target.receivedSequence.index,index+1);
  }
  // Both projections preserve envelope identity, position, provenance and completeness.
  for(const [projected,original] of [[projectedAssessment,originalAssessment],[projectedDecision,originalDecision]]){
    const {value:_projectedValue,...projectedMetadata}=projected;
    const {value:_originalValue,...originalMetadata}=original;
    assert.deepEqual(projectedMetadata,originalMetadata);
  }
  assert.ok(sameRecord(restoreFindings(delivered,projectedDecision).value,originalDecision.value));
  // Byte accounting is measured on the actual rendered Controller payload,
  // against the same delivered context with both original records restored.
  const invocation=env.invocations[0];
  const baseline=delivered.map(item=>item.ref===assessmentRef?originalAssessment:
    item.ref===decisionRef?originalDecision:item);
  const before=renderInvocationPrompt({...invocation,context:baseline},'fixture');
  const after=renderInvocationPrompt({...invocation,context:delivered},'fixture');
  const saved=bytes(JSON.stringify(originalAssessment))-bytes(JSON.stringify(projectedAssessment))+
    bytes(JSON.stringify(originalDecision))-bytes(JSON.stringify(projectedDecision));
  assert.ok(saved>0);
  assert.equal(bytes(before)-bytes(after),saved);
  // Originals stay reachable by canonical and positional fetch, including ranges.
  assert.ok(sameRecord(operationHistory(state).find(item=>item.ref===assessmentRef).value,first.assessment));
  const selected=operationHistory(state).find(item=>item.ref===assessmentRef);
  assert.ok(sameRecord(context(state,262144,[selected]).find(item=>item.ref===assessmentRef).value,first.assessment));
  assert.equal(encodeSnapshot(state),raw);
  const continued=await (await env.api.resume(original.operationId,{requestId:'next',text:'Continue.'})).completion;
  assert.equal(continued.status,'finished');
  assert.deepEqual(env.respondErrors,[]);
});

const jointState = async () => {
  const env=setup({maxInvocations:2,async respond(invocation){
    return jointDecision(invocation);
  }});
  const original=await (await env.api.submit(request())).completion;
  assert.equal(original.status,'finished');
  assert.deepEqual(env.respondErrors,[]);
  return {env,original};
};

test('C35-R6.1: each projection applies only on a strictly positive serialized saving',async()=>{
  // A short answer keeps the Assessment record; the Finding presentation still applies.
  for(const answer of ['','a'.repeat(70),'a'.repeat(140)]){
    const env=setup({maxInvocations:2,async respond(invocation){
      return final(invocation,{contextCursor:hostOf(invocation).contextCursor,findings:sevenFindings,
        finalAssessment:assessment({overall:'complete',answer})});
    }});
    const original=await (await env.api.submit(request())).completion;
    const recorded=finished(original)[0];
    const delivered=context(original);
    const assessmentItem=delivered.find(item=>item.ref==='assessment:'+recorded.eventId);
    const decisionItem=delivered.find(item=>item.ref==='decision:'+recorded.sourceDecisionId);
    assert.deepEqual(decisionItem.value.findings,findingLinks);
    if(answer.length<100){
      assert.equal(assessmentItem.value.sharedAssessmentBody,undefined);
      assert.ok(sameRecord(assessmentItem.value,recorded.assessment));
    }else assert.deepEqual(assessmentItem.value.sharedAssessmentBody,
      {ref:decisionItem.ref,field:'finalAssessment'});
  }
  // The projection boundary is strict: no projection at an equal size, one byte
  // of saving is enough, and the observed boundary is monotone in answer length.
  const boundaries=[];
  for(let length=1;length<=400;length++){
    const env=setup({maxInvocations:2,async respond(invocation){
      return final(invocation,{contextCursor:hostOf(invocation).contextCursor,
        finalAssessment:assessment({overall:'complete',answer:'x'.repeat(length)})});
    }});
    const original=await (await env.api.submit(request())).completion;
    const recorded=finished(original)[0];
    const item=context(original).find(entry=>entry.ref==='assessment:'+recorded.eventId);
    const history=operationHistory(original).find(entry=>entry.ref==='assessment:'+recorded.eventId);
    boundaries.push({length,projected:Boolean(item.value.sharedAssessmentBody),
      saved:bytes(JSON.stringify(history))-bytes(JSON.stringify(item))});
  }
  const projectedLengths=boundaries.filter(entry=>entry.projected);
  assert.ok(projectedLengths.length>0);
  assert.ok(projectedLengths.every(entry=>entry.saved>0));
  assert.ok(boundaries.filter(entry=>!entry.projected).every(entry=>entry.saved<=0));
  const first=projectedLengths[0].length;
  assert.equal(projectedLengths[0].saved,1);
  assert.ok(boundaries.filter(entry=>entry.length<first).every(entry=>!entry.projected));
  assert.ok(boundaries.filter(entry=>entry.length>=first).every(entry=>entry.projected));
  // One tiny Finding keeps the Decision record; the Assessment projection still applies.
  const env=setup({maxInvocations:2,async respond(invocation){
    return final(invocation,{contextCursor:hostOf(invocation).contextCursor,
      findings:[{findingId:'tiny',author:'primary',claim:'ok',subject:'s',supports:['request-1'],uncertainties:[]}],
      finalAssessment:assessment({overall:'complete',answer:('Long answer 漢字 🚀.\n').repeat(145)})});
  }});
  const original=await (await env.api.submit(request())).completion;
  const recorded=finished(original)[0];
  const delivered=context(original);
  const decisionItem=delivered.find(item=>item.ref==='decision:'+recorded.sourceDecisionId);
  const assessmentItem=delivered.find(item=>item.ref==='assessment:'+recorded.eventId);
  assert.equal(decisionItem.value.findingsPresentation,undefined);
  assert.deepEqual(decisionItem.value.findings,original.events
    .find(event=>event.kind==='controller.responded').decision.findings);
  assert.deepEqual(assessmentItem.value.sharedAssessmentBody,{ref:decisionItem.ref,field:'finalAssessment'});
});

test('C35-R6.1: unproven, partial, absent or legacy sources keep their original records',async()=>{
  const {original}=await jointState();
  const recorded=finished(original)[0];
  const assessmentRef='assessment:'+recorded.eventId;
  const decisionRef='decision:'+recorded.sourceDecisionId;
  const restored=decodeSnapshot(encodeSnapshot(original));
  assert.equal(restored.kind,'accepted');
  const state=restored.value;
  // Legacy finished events without a recorded source never manufacture a link,
  // while the Finding presentation of the same Decision still applies.
  const legacyState=decodeSnapshot(encodeSnapshot(legacy(state)));
  assert.equal(legacyState.kind,'accepted');
  const legacyContext=context(legacyState.value);
  assert.ok(sameRecord(legacyContext.find(item=>item.ref===assessmentRef).value,recorded.assessment));
  assert.ok(legacyContext.find(item=>item.ref===decisionRef).value.findingsPresentation);
  // A tampered source link is rejected by snapshot validation, not projected.
  const wire=JSON.parse(encodeSnapshot(state));
  const index=wire.events.findLastIndex(event=>event.kind==='operation.finished');
  wire.events[index].sourceDecisionId='decision:unknown';
  const damaged=decodeSnapshot(JSON.stringify(wire));
  assert.equal(damaged.kind,'corrupt');
  // Budget pressure never produces a wrong link: a projected Assessment always
  // resolves to a complete, unexcerpted delivered Decision with the same body,
  // and every delivered Finding link resolves to a complete delivered record.
  const observed=new Set();
  for(let budget=1024;budget<=262144;budget+=Math.max(64,Math.floor(budget/16))){
    const delivered=context(state,budget);
    const assessmentItem=delivered.find(item=>item.ref===assessmentRef);
    const decisionItem=delivered.find(item=>item.ref===decisionRef);
    if(!assessmentItem)observed.add('assessment-omitted');
    if(assessmentItem?.value?.sharedAssessmentBody){
      observed.add('projected');
      assert.deepEqual(assessmentItem.value.sharedAssessmentBody,{ref:decisionRef,field:'finalAssessment'});
      assert.ok(decisionItem);
      assert.equal(decisionItem.completeness,'complete');
      assert.equal(decisionItem.excerpt,undefined);
      assert.equal(decisionItem.duplicateOf,undefined);
      assert.equal(decisionItem.omittedMetadataFields,undefined);
      assert.ok(sameRecord(decisionItem.value.finalAssessment,recorded.assessment));
    }else if(assessmentItem?.value){
      assert.ok(sameRecord(assessmentItem.value,recorded.assessment));
      observed.add('literal');
    }
    if(decisionItem?.value?.findings){
      for(const link of decisionItem.value.findings){
        if(!link.inlineFindingRef)continue;
        const target=delivered.find(item=>item.ref===link.inlineFindingRef);
        assert.ok(target);
        assert.equal(target.completeness,'complete');
        assert.equal(target.excerpt,undefined);
      }
      if(decisionItem.value.findingsPresentation)observed.add('findings-projected');
    }
  }
  assert.ok(observed.has('projected'));
  assert.ok(observed.has('literal'));
  assert.ok(observed.has('findings-projected'));
});

test('C35-R6.1: explicit requests, work pages and active correction keep baseline presentation',async()=>{
  const {original}=await jointState();
  const recorded=finished(original)[0];
  const assessmentRef='assessment:'+recorded.eventId;
  const decisionRef='decision:'+recorded.sourceDecisionId;
  const history=operationHistory(original);
  const selectedAssessment=history.find(item=>item.ref===assessmentRef);
  const selectedDecision=history.find(item=>item.ref===decisionRef);
  for(const selected of [[selectedAssessment],[selectedDecision],[selectedAssessment,selectedDecision]]){
    const delivered=context(original,262144,selected);
    assert.ok(sameRecord(delivered.find(item=>item.ref===assessmentRef).value,recorded.assessment));
    assert.equal(delivered.find(item=>item.ref===decisionRef).value.findingsPresentation,undefined);
  }
  const workPage=controllerContext(original,[],undefined,undefined,262144,undefined,[],0);
  assert.ok(sameRecord(workPage.find(item=>item.ref===assessmentRef).value,recorded.assessment));
  assert.equal(workPage.find(item=>item.ref===decisionRef).value.findingsPresentation,undefined);
  // An active correction for a rejected Controller proposal keeps baseline records.
  let rejected;
  const env=setup({maxInvocations:4,async respond(invocation,count){
    if(count===1)return jointDecision(invocation);
    rejected=invocation;
    const reply=final(invocation);
    return {...reply,output:{...reply.output,schemaVersion:2}};
  }});
  const first=await (await env.api.submit(request())).completion;
  const state=await (await env.api.resume(first.operationId,{requestId:'next',text:'Continue.'})).completion;
  const rejectionIndex=state.events.findIndex(event=>event.kind==='controller.invalid_proposal');
  assert.ok(rejectionIndex>=0);
  const rejection=state.events[rejectionIndex];
  const prefix={...state,events:state.events.slice(0,rejectionIndex+1),revision:rejectionIndex+1};
  const corrected=controllerContext(prefix,[],rejection.reason,undefined,262144);
  assert.ok(corrected.some(item=>item.ref==='host:decision-error'));
  assert.ok(sameRecord(corrected.find(item=>item.ref===assessmentRef).value,finished(prefix)[0].assessment));
  assert.equal(corrected.find(item=>item.ref===decisionRef).value.findingsPresentation,undefined);
});

test('C35-R6.1: independent generations and identical bodies keep separate identities',async()=>{
  const env=setup({maxInvocations:4,async respond(invocation,count){
    return count===1?jointDecision(invocation):final(invocation,{
      contextCursor:hostOf(invocation).contextCursor,
      findings:sevenFindings.map(finding=>({...finding,findingId:finding.findingId+'-g2',
        supports:['request-1'],uncertainties:[]})),
      finalAssessment:jointAssessment});
  }});
  const first=await (await env.api.submit(request())).completion;
  const state=await (await env.api.resume(first.operationId,{requestId:'next',text:'Continue.'})).completion;
  assert.equal(state.status,'finished');
  assert.deepEqual(env.respondErrors,[]);
  const finals=finished(state);
  assert.equal(finals.length,2);
  assert.notEqual(finals[0].sourceDecisionId,finals[1].sourceDecisionId);
  assert.ok(sameRecord(finals[0].assessment,finals[1].assessment));
  const delivered=context(state);
  for(const recorded of finals){
    const assessmentItem=delivered.find(item=>item.ref==='assessment:'+recorded.eventId);
    const decisionItem=delivered.find(item=>item.ref==='decision:'+recorded.sourceDecisionId);
    assert.deepEqual(assessmentItem.value.sharedAssessmentBody,{ref:decisionItem.ref,field:'finalAssessment'});
    assert.ok(sameRecord(decisionItem.value.finalAssessment,recorded.assessment));
    assert.ok(decisionItem.value.findingsPresentation);
  }
  // Identical bodies across generations are never linked to the other Decision.
  for(const recorded of finals){
    const assessmentItem=delivered.find(item=>item.ref==='assessment:'+recorded.eventId);
    const other=finals.find(candidate=>candidate!==recorded);
    assert.notEqual(assessmentItem.value.sharedAssessmentBody.ref,'decision:'+other.sourceDecisionId);
  }
});

test('C35-R6.1: partial Finding presentation and a truncated Decision keep original bodies without artifact reads',async()=>{
  // A long opaque attempt id from the existing IdPort makes each Finding
  // envelope larger than the Decision that carries both Findings. Under a
  // bounded budget only one complete Finding target fits beside the complete
  // Decision, so the Decision's Finding presentation is genuinely partial.
  let serial=0,seed=true;
  const mixedFindings=[
    {findingId:'B',author:'primary',claim:'B',subject:'x',supports:['request-1'],uncertainties:[]},
    {findingId:'A',author:'primary',claim:'A '+'界'.repeat(300),subject:'x',supports:['request-1'],uncertainties:[]},
  ];
  const mixedAssessment=assessment({overall:'complete',
    answer:('Long mixed decision report with UTF-8 漢字 🚀.\n').repeat(145)});
  const env=setup({maxInvocations:2,
    newId:()=>{const n=++serial;return 'r6-'+n+(n>1&&seed?'x'.repeat(20000):'');},
    async respond(invocation,count){
      if(count===1){
        seed=false;
        return final(invocation,{decisionId:'mixed',contextCursor:hostOf(invocation).contextCursor,
          findings:mixedFindings,finalAssessment:mixedAssessment});
      }
      return final(invocation);
    }});
  const mixed=await (await env.api.submit(request())).completion;
  assert.equal(mixed.status,'finished');
  assert.deepEqual(env.respondErrors,[]);
  const mixedFinal=finished(mixed)[0];
  const mixedRef='decision:mixed';
  const mixedAssessmentRef='assessment:'+mixedFinal.eventId;
  let partialObserved=false;
  let linkedObserved=false;
  for(let budget=4096;budget<=131072;budget+=256){
    const delivered=context(mixed,budget);
    const decisionItem=delivered.find(item=>item.ref===mixedRef);
    const assessmentItem=delivered.find(item=>item.ref===mixedAssessmentRef);
    if(decisionItem?.completeness==='complete'&&decisionItem.value.findingsPresentation){
      const links=decisionItem.value.findings.filter(item=>item.inlineFindingRef).length;
      assert.ok(links>0&&links<=mixedFindings.length);
      if(links<mixedFindings.length){
        partialObserved=true;
        for(const [index,entry] of decisionItem.value.findings.entries()){
          if(!entry.inlineFindingRef){
            assert.ok(sameRecord(entry,mixedFindings[index]));
            continue;
          }
          assert.equal(entry.inlineFindingRef,'finding:'+mixedFindings[index].findingId);
          const target=delivered.find(item=>item.ref===entry.inlineFindingRef);
          assert.ok(target);
          assert.equal(target.completeness,'complete');
          assert.equal(target.excerpt,undefined);
          assert.ok(sameRecord(target.value,mixedFindings[index]));
        }
      }
      assert.ok(sameRecord(decisionItem.value.finalAssessment,mixedFinal.assessment));
      if(assessmentItem?.completeness==='complete'){
        assert.deepEqual(assessmentItem.value.sharedAssessmentBody,
          {ref:mixedRef,field:'finalAssessment'});
        linkedObserved=true;
      }
    }
    if(assessmentItem?.value?.sharedAssessmentBody){
      const decisionTarget=delivered.find(item=>item.ref===assessmentItem.value.sharedAssessmentBody.ref);
      assert.equal(decisionTarget?.completeness,'complete');
      assert.equal(decisionTarget?.excerpt,undefined);
      assert.ok(sameRecord(decisionTarget.value.finalAssessment,mixedFinal.assessment));
    }
  }
  assert.ok(partialObserved,'fixture must exercise a partially represented Finding Decision');
  assert.ok(linkedObserved,'complete Assessment must still address the complete Decision');

  // A full Decision is required for either presentation. Under budget
  // pressure the Assessment keeps its literal body when the Decision is only
  // a truncated excerpt, and neither projection points at that excerpt.
  const {original}=await jointState();
  const recorded=finished(original)[0];
  const assessmentRef='assessment:'+recorded.eventId;
  const decisionRef='decision:'+recorded.sourceDecisionId;
  let truncatedObserved=false;
  for(let budget=1024;budget<=262144;budget+=Math.max(64,Math.floor(budget/16))){
    const delivered=context(original,budget);
    const assessmentItem=delivered.find(item=>item.ref===assessmentRef);
    const decisionItem=delivered.find(item=>item.ref===decisionRef);
    if(decisionItem?.completeness==='truncated'&&decisionItem.excerpt!==undefined){
      truncatedObserved=true;
      assert.equal(decisionItem.value?.findingsPresentation,undefined);
      if(assessmentItem?.completeness==='complete'){
        assert.equal(assessmentItem.value?.sharedAssessmentBody,undefined);
        assert.ok(sameRecord(assessmentItem.value,recorded.assessment));
      }
    }
    if(assessmentItem?.value?.sharedAssessmentBody){
      assert.equal(decisionItem?.completeness,'complete');
      assert.equal(decisionItem?.excerpt,undefined);
    }
  }
  assert.ok(truncatedObserved,'fixture must exercise a truncated Decision');

  // The automatic projection never reads an artifact or Store entry; it only
  // reorders the two existing in-memory projections over the same history.
  const states=new Map();let artifactReads=0,loads=0;
  const store={
    async open(){},async close(){},
    async load(id){loads++;return structuredClone(states.get(id));},
    async list(){return structuredClone([...states.values()]);},
    async commit(id,revision,next){
      if((states.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      states.set(id,structuredClone(next));return {kind:'committed'};
    },
    /** @returns {Promise<{kind:'unavailable',reason:string}>} */
    async readArtifact(){artifactReads++;return {kind:'unavailable',reason:'unavailable'};},
  };
  const counted=setup({store,maxInvocations:4,async respond(invocation,count){
    return count===1?jointDecision(invocation):final(invocation);
  }});
  const first=await (await counted.api.submit(request())).completion;
  const continued=await (await counted.api.resume(first.operationId,
    {requestId:'next',text:'Continue.'})).completion;
  assert.equal(continued.status,'finished');
  assert.deepEqual(counted.respondErrors,[]);
  assert.equal(artifactReads,0);
  assert.ok(loads>0);
  const history=operationHistory(continued);
  assert.equal(new Set(history.map(item=>item.ref)).size,history.length);
  assert.equal(decodeSnapshot(encodeSnapshot(continued)).kind,'accepted');
});
