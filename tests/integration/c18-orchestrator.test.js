import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, final } from '../fixtures/application.js';
import { request, outcome } from '../fixtures/core.js';
import { createOperation, applyEvent } from '../../src/core/operation.js';
import { materializeControllerIntent } from '../../src/application/controller-intent.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { renderInvocationPrompt } from '../../src/adapters/invocation-prompt.js';
import { decisionRecovery } from '../../src/application/decision-recovery.js';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';

test('C18.2 model-owned ControllerIntent uses unchanged Operation admission and a trusted context revision',async()=>{
 const answer='# Hello 🌿\n\nDirect result';
 const {api,invocations}=setup({respond(invocation){
   const base=final(invocation);
   return {...base,output:'Native final text is not the Decision',
     controllerDeclaration:{kind:'intent',value:{finalAssessment:{overall:'complete',answer}}}};
 }});
 try{
   const state=await (await api.submit(request())).completion;
   assert.equal(state.status,'finished');
   assert.equal(state.assessment.answer,answer);
   const responded=state.events.find(e=>e.kind==='controller.responded');
   assert.ok(responded);
   assert.equal(responded.decision.operationId,state.operationId);
   assert.equal(responded.decision.finalAssessment.author,invocations[0].profile.profileId);
   assert.ok(responded.decision.decisionId.startsWith('controller:'));
   assert.equal(state.events.filter(e=>e.kind==='controller.invalid_proposal').length,0);
 }finally{await api.close();}
});

test('C18.3 clean missing Intent is model-invalid, not a disconnected provider',async()=>{
 let calls=0;
 const {api}=setup({maxInvocations:1,respond(invocation){
   calls++;
   return {...final(invocation),output:'ordinary native message',controllerDeclaration:{kind:'missing'}};
 }});
 try{
   const state=await (await api.submit(request())).completion;
   assert.equal(calls,1);
   assert.equal(state.events.filter(e=>e.kind==='controller.invalid_proposal').length,1);
   const rejection=state.events.find(e=>e.kind==='controller.invalid_proposal');
   assert.equal(rejection.reason.path,'$');
   assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,0);
 }finally{await api.close();}
});

test('C18.3 invalid final ControllerIntent keeps existing correction path',async()=>{
 const {api}=setup({maxInvocations:1,respond(invocation){
   return {...final(invocation),output:'ordinary final',
     controllerDeclaration:{kind:'invalid',reason:{code:'INVALID_PROPOSAL',path:'$.finalAssessment.overall',expected:'complete | partial | unresolved'}}};
 }});
 try{
   const state=await (await api.submit(request())).completion;
   const rejection=state.events.find(e=>e.kind==='controller.invalid_proposal');
   assert.equal(rejection.reason.path,'$.finalAssessment.overall');
 }finally{await api.close();}
});

test('C18.6 crash-gap after durable completed outcome does not replay prior Controller attempt or invent admission',async()=>{
 const saved=new Map();
 let failedReceipt=false;
 const store={
   async open(){},async close(){},
   async list(){return structuredClone([...saved.values()]);},
   async load(id){return structuredClone(saved.get(id));},
   async commit(id,revision,next){
     if((saved.get(id)?.revision??null)!==revision)return {kind:'conflict'};
     if(!failedReceipt && next.events.at(-1)?.kind==='controller.responded'){
       failedReceipt=true;return {kind:'unavailable'};
     }
     saved.set(id,structuredClone(next));return {kind:'committed'};
   },
 };
 const semantic={finalAssessment:{overall:'complete',answer:'Interrupted receipt'}};
 const before=setup({store,maxInvocations:3,respond(invocation){
   return {...final(invocation),output:semantic,
     controllerDeclaration:{kind:'intent',value:semantic}};
 }});
 let operationId;
 try{
   const started=await before.api.submit(request({requestId:'c18-gap',text:'Review state'}));
   operationId=started.operation.operationId;
   await assert.rejects(started.completion,error=>error.code==='STORE_UNAVAILABLE');
   assert.equal(failedReceipt,true);
   const durable=await store.load(operationId);
   assert.equal(durable.status,'active');
   assert.equal(durable.attempts.length,1);
   assert.equal(durable.attempts[0].outcome.terminal,'completed');
   assert.equal(durable.events.filter(e=>e.kind==='controller.responded').length,0);
   const original=durable.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[])
     .find(o=>o.value?.finalAssessment?.answer==='Interrupted receipt');
   assert.ok(original,'the original model intent observation remains durable');
   assert.equal(original.source,'model_claim');
   assert.equal(before.invocations.length,1);
 }finally{await before.api.close();}
 const after=setup({store,idPrefix:'c18-recovered-',maxInvocations:3,
   respond(invocation){return final(invocation);}});
 try{
   const state=await (await after.api.resume(operationId)).completion;
   assert.equal(state.status,'finished');
   assert.equal(after.invocations.length,1,'recovery uses a fresh Controller decision, not re-dispatch of old attempt');
   assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,1);
   assert.equal(state.events.filter(e=>e.kind==='operation.recovered').length,1);
   assert.equal(state.attempts.length,2);
   assert.notEqual(state.attempts[0].attemptId,state.attempts[1].attemptId);
   assert.ok(state.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[])
     .some(o=>o.value?.finalAssessment?.answer==='Interrupted receipt'));
 }finally{await after.api.close();}
});

test('C18R.4 same durable receipt is duplicate, altered content or provenance is IDENTITY_CONFLICT',()=>{
 const op='op-c18r-identity';
 let state=createOperation(op,request({requestId:'c18r-identity'}),'fixture-authority',
   {maxInvocations:3,maxConcurrentInvocations:2});
 let serial=0;
 const apply=data=>{
   const event={eventId:'c18r-'+(++serial),receivedAt:serial,operationId:op,...data};
   const r=applyEvent(state,event);
   assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;
 };
 const attemptId='original-controller';
 apply({kind:'attempt.reserved',attemptId,actionId:attemptId});
 apply({kind:'attempt.dispatched',attemptId,route:{configurationRef:'test-config',
   profileId:'primary',providerId:'fixture',model:'fake'}});
 apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome(attemptId)});
 const action={actionId:'action-once',kind:'delegate',roleId:'fixture-worker',profileId:'primary',
   objective:'Run once',expectedResult:'One outcome'};
 const material=materializeControllerIntent({additions:[action],
   waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:action.actionId}]}},
 {operationId:op,attemptId,contextCursor:state.revision,profileId:'primary'});
 assert.equal(material.kind,'accepted');
 const value=material.value;
 const accepted=[{kind:'accepted',action:{...action,contextRefs:[],dependsOn:[]}}];
 apply({kind:'controller.responded',attemptId,decision:value,admissions:accepted});
 const snapshot=decodeSnapshot(encodeSnapshot(state));
 assert.equal(snapshot.kind,'accepted');
 const recovered=snapshot.value;
 const duplicate=applyEvent(recovered,{eventId:'c18r-received-again',receivedAt:100,
   operationId:op,kind:'controller.responded',attemptId,decision:structuredClone(value),admissions:accepted});
 assert.equal(duplicate.kind,'duplicate');
 assert.equal(duplicate.state.revision,recovered.revision);
 assert.equal(duplicate.state.events.filter(e=>e.kind==='controller.responded').length,1);
 assert.equal(duplicate.state.attempts.length,1);
 const conflict=applyEvent(recovered,{eventId:'c18r-corrupt',receivedAt:101,
   operationId:op,kind:'controller.responded',attemptId,
   decision:{...value,additions:[]},admissions:[]});
 assert.equal(conflict.kind,'rejected');
 assert.equal(conflict.reason.code,'IDENTITY_CONFLICT');
 const wrongAttempt=applyEvent(recovered,{eventId:'c18r-other-attempt',receivedAt:102,
   operationId:op,kind:'controller.responded',attemptId:'another-controller',
   decision:structuredClone(value),admissions:accepted});
 assert.equal(wrongAttempt.kind,'rejected');
 assert.equal(wrongAttempt.reason.code,'IDENTITY_CONFLICT');
 assert.equal(state.events.filter(e=>e.kind==='attempt.reserved'&&e.actionId===action.actionId).length,0);
 assert.equal(recovered.events.filter(e=>e.kind==='controller.responded').length,1);
});

// A stored Controller acknowledgement can be lost after the journal was
// updated. Restart never replays native provider calls from the old attempt.
test('C18R.4 lost ACK after durable controller.responded preserves one acceptance',async()=>{
 const saved=new Map();
 let ambiguous=false;
 const store={
   async open(){},async close(){},
   async list(){return structuredClone([...saved.values()]);},
   async load(id){return structuredClone(saved.get(id));},
   async commit(id,revision,next){
     if((saved.get(id)?.revision??null)!==revision)return {kind:'conflict'};
     saved.set(id,structuredClone(next));
     if(!ambiguous&&next.events.at(-1)?.kind==='controller.responded'){
       ambiguous=true;return {kind:'unavailable'};
     }
     return {kind:'committed'};
   },
 };
 const before=setup({store,maxInvocations:3,respond(invocation){
   const intent={finalAssessment:{overall:'complete',answer:'Original completed intent'}};
   return {...final(invocation),controllerDeclaration:{kind:'intent',value:intent},output:undefined};
 }});
 let operationId;
 try {
   const run=await before.api.submit(request({requestId:'c18r-ack'}));
   operationId=run.operation.operationId;
   await assert.rejects(run.completion,error=>error.code==='STORE_UNAVAILABLE');
   assert.equal(ambiguous,true);
   assert.equal(before.invocations.length,1);
   const durable=await store.load(operationId);
   assert.equal(durable.events.filter(e=>e.kind==='controller.responded').length,1);
   assert.equal(durable.attempts.length,1);
   assert.equal(durable.status,'active');
 }finally{await before.api.close();}
 const after=setup({store,idPrefix:'c18r-ack-recovered-',maxInvocations:3});
 try{
   const state=await (await after.api.resume(operationId)).completion;
   assert.equal(state.status,'finished');
   assert.equal(after.invocations.length,0,'an admitted final Assessment requires only local settlement');
   assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,1);
   assert.equal(state.assessment.answer,'Original completed intent');
   assert.equal(state.events.filter(e=>e.kind==='controller.responded'
     && e.decision.finalAssessment?.answer==='Original completed intent').length,1);
   assert.equal(state.attempts.length,1);
   assert.deepEqual(state.assessment,state.events.find(e=>e.kind==='controller.responded').decision.finalAssessment);
 }finally{await after.api.close();}
});

test('C18R.4 persisted Controller admission before Worker reservation resumes one original Action',async()=>{
 const saved=new Map();
 let acknowledged=false;
 const store={
   async open(){},async close(){},
   async list(){return structuredClone([...saved.values()]);},
   async load(id){return structuredClone(saved.get(id));},
   async commit(id,revision,next){
     if((saved.get(id)?.revision??null)!==revision)return {kind:'conflict'};
     saved.set(id,structuredClone(next));
     if(!acknowledged && next.events.at(-1)?.kind==='controller.responded'){
       acknowledged=true;return {kind:'unavailable'};
     }
     return {kind:'committed'};
   },
 };
 const action={actionId:'restart-worker',kind:'delegate',roleId:'fixture-worker',profileId:'primary',
   objective:'Do it once',expectedResult:'One worker output'};
 const semantic={additions:[action],
   waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:action.actionId}]}};
 const first=setup({store,maxInvocations:4,maxConcurrentInvocations:2,respond(invocation){
   assert.equal(invocation.kind,'controller');
   return {...final(invocation),output:undefined,
     controllerDeclaration:{kind:'intent',value:semantic}};
 }});
 let operationId;
 try{
   const run=await first.api.submit(request({requestId:'c18r-pre-dispatch'}));
   operationId=run.operation.operationId;
   await assert.rejects(run.completion,e=>e.code==='STORE_UNAVAILABLE');
   const durable=await store.load(operationId);
   assert.equal(durable.events.filter(e=>e.kind==='controller.responded').length,1);
   assert.equal(durable.events.filter(e=>e.kind==='attempt.reserved'&&e.actionId===action.actionId).length,0);
 }finally{await first.api.close();}
 const calls=[];
 const second=setup({store,idPrefix:'c18r-recover-worker-',maxInvocations:4,maxConcurrentInvocations:2,
   respond(invocation){
     calls.push({kind:invocation.kind,actionId:invocation.actionId,attemptId:invocation.attemptId});
     return invocation.kind==='delegate'
       ? {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'Worker executed once'}
       : final(invocation);
   },
 });
 try{
   const state=await (await second.api.resume(operationId)).completion;
   const workers=calls.filter(item=>item.kind==='delegate'&&item.actionId===action.actionId);
   assert.equal(workers.length,1);
   assert.equal(state.events.filter(e=>e.kind==='attempt.reserved'&&e.actionId===action.actionId).length,1);
   assert.equal(state.events.filter(e=>e.kind==='controller.responded'
     && e.admissions?.some(x=>x.kind==='accepted'&&x.action.actionId===action.actionId)).length,1);
   assert.equal(state.attempts.filter(x=>x.actionId===action.actionId).length,1);
   assert.equal(state.status,'finished');
 }finally{await second.api.close();}
});

test('C22 F1/F5 missing, conflict and invalid declarations report prior facts independently of current delivery',async()=>{
  const {api,invocations}=setup({maxInvocations:4,respond(invocation,count){
    const base=final(invocation);
    if(count===1)return {...base,output:'ordinary native message',controllerDeclaration:{kind:'missing'}};
    if(count===2)return {...base,output:'ordinary native message',controllerDeclaration:{kind:'conflict'}};
    if(count===3)return {...base,controllerDeclaration:{kind:'intent',value:{finalAssessment:{overall:'complete',answer:'x',unknown:true}}}};
    return base;
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.equal(state.assessment.answer,'Direct answer');
    assert.equal(invocations.length,4);
    const errors=state.events.filter(e=>e.kind==='controller.invalid_proposal');
    assert.equal(errors.length,3);
    assert.equal(errors[0].result,undefined);
    assert.equal(errors[1].result,undefined);
    assert.equal(errors[0].reason.expected,'a ControllerIntent submission before native end_turn');
    assert.equal(errors[1].reason.expected,'one unambiguous corrected ControllerIntent proposal');
    assert.ok(errors[2].reason.allowedFields.includes('answer'));
    assert.ok(!errors[2].reason.allowedFields.includes('author'));
    for(const [index,delivery] of [[1,'intent_mcp'],[2,'intent_text'],[3,undefined]]){
      const invocation=invocations[index];
      const correction=invocation.context.find(item=>item.ref==='host:decision-error').value;
      assert.equal(correction.expected,errors[index-1].reason.expected);
      assert.equal(correction.totalRejected,index);
      const prompt=renderInvocationPrompt({...invocation,controllerDelivery:delivery},'fixture');
      assert.match(prompt,/Follow the current invocation's delivery instructions/);
      assert.doesNotMatch(prompt,/Previous declared result rejected|Return a valid Decision for this invocation/);
      if(delivery==='intent_mcp')assert.match(prompt,/Use the invocation-scoped MCP submit_decision/);
      else if(delivery==='intent_text')assert.match(prompt,/Return exactly one model-owned ControllerIntent JSON object/);
      else assert.match(prompt,/Return exactly one JSON object/);
    }
    const reopened=decodeSnapshot(encodeSnapshot(state));
    assert.equal(reopened.kind,'accepted');
    assert.deepEqual(reopened.value.events.filter(e=>e.kind==='controller.invalid_proposal')[2].reason.allowedFields,
      errors[2].reason.allowedFields);
    assert.equal(decisionRecovery(reopened.value).totalRejected,3);
  }finally{await api.close();}
});

test('C22 optional diagnostic details do not participate in recovery identity and oversized details are omitted',async()=>{
  const {api}=setup({maxInvocations:8,respond(invocation,count){
    const allowedFields=count===1?['one']:count===2?['two']:count===3?['🌍'.repeat(4000)]:undefined;
    return {...final(invocation),controllerDeclaration:{kind:'invalid',
      reason:{code:'INVALID_PROPOSAL',path:'$.unknown',expected:'a supported field',allowedFields}}};
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.equal(state.status,'waiting');
    const recovery=decisionRecovery(state);
    assert.equal(recovery.consecutiveIdentical,5);
    assert.equal(recovery.totalRejected,5);
    const rejected=state.events.filter(e=>e.kind==='controller.invalid_proposal');
    assert.deepEqual(rejected[0].reason.allowedFields,['one']);
    assert.deepEqual(rejected[1].reason.allowedFields,['two']);
    assert.equal(rejected[2].reason.allowedFields,undefined);
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
  }finally{await api.close();}
});

test('C22-R old and enriched reasons count identically and round-trip; correction retains bounded hint',async()=>{
  const path='$.nextController.contextRequest.refs[0]';
  const reason={code:'INVALID_PROPOSAL',path,expected:'an object'};
  const malformed={nextController:{continue:true,contextRequest:{refs:[false]}}};
  const {api,invocations}=setup({maxInvocations:8,respond(invocation,count){
    const base=final(invocation);
    if(count===1)return {...base,controllerDeclaration:{kind:'invalid',reason}};
    if(count===2||count===5)return {...base,controllerDeclaration:{kind:'intent',value:malformed}};
    if(count===3)return {...base,controllerDeclaration:{kind:'invalid',reason:{...reason,hint:'界"'.repeat(600)}}};
    return {...base,controllerDeclaration:{kind:'invalid',reason:{...reason,hint:'different diagnostic'}}};
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.equal(state.status,'waiting');
    assert.equal(invocations.length,5);
    const errors=state.events.filter(e=>e.kind==='controller.invalid_proposal');
    assert.equal(errors.length,5);
    for(const error of errors){
      const {hint,...primary}=error.reason;
      assert.deepEqual(primary,reason);
    }
    assert.equal(errors[0].reason.hint,undefined);
    assert.match(errors[1].reason.hint,/\{ref, offset\}/);
    assert.equal(errors[2].reason.hint,undefined);
    assert.equal(errors[3].reason.hint,'different diagnostic');
    const correction=invocations[2].context.find(item=>item.ref==='host:decision-error').value;
    assert.equal(correction.hint,errors[1].reason.hint);
    assert.equal(correction.totalRejected,2);
    for(const delivery of ['intent_mcp','intent_text',undefined]){
      const prompt=renderInvocationPrompt({...invocations[2],controllerDelivery:delivery},'fixture');
      assert.ok(prompt.includes(correction.hint));
    }
    const saved=encodeSnapshot(state);
    const reopened=decodeSnapshot(saved);
    assert.equal(reopened.kind,'accepted');
    assert.deepEqual(reopened.value.events.filter(e=>e.kind==='controller.invalid_proposal').map(e=>e.reason),
      errors.map(e=>e.reason));
    assert.equal(decisionRecovery(reopened.value).consecutiveIdentical,5);
    assert.equal(decisionRecovery(reopened.value).totalRejected,5);
    const tampered=JSON.parse(saved);
    tampered.events.find(e=>e.kind==='controller.invalid_proposal').reason.hint='x'.repeat(513);
    const bounded=decodeSnapshot(JSON.stringify(tampered));
    assert.equal(bounded.kind,'accepted');
    assert.deepEqual(bounded.value.events.find(e=>e.kind==='controller.invalid_proposal').reason,reason);
    assert.equal(decisionRecovery(bounded.value).consecutiveIdentical,5);
  }finally{await api.close();}
});

test('C22-R2 actual MCP advisory attachment refs match resolved Worker handoff and do not change admission',async()=>{
  const attachments=[{ref:'document',mediaType:'text/plain'},{ref:'request-attachment',mediaType:'text/plain'},
    {ref:'provider-alias',mediaType:'text/plain'}];
  let canonical;
  const {api,invocations,respondErrors}=setup({maxInvocations:5,async respond(invocation,count,observe){
    if(invocation.kind==='delegate'){
      assert.deepEqual(invocation.attachments,[attachments[0]]);
      assert.ok(invocation.context.some(item=>item.ref==='request-attachment' && item.value===request().text));
      assert.ok(invocation.context.some(item=>item.ref===canonical && item.value==='observed alias'));
      assert.ok(invocation.context.some(item=>item.ref==='finding:local'));
      assert.ok(invocation.context.some(item=>item.ref==='host:user-skill:request-attachment'));
      const skill=await invocation.contextAccess.fetch('host:user-skill:request-attachment');
      assert.equal(skill.kind,'available');
      assert.equal(skill.item.value.name,'review-skill');
      assert.ok(!invocation.attachments.some(item=>item.ref==='provider-alias'));
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'worker completed'};
    }
    if(count!==1)return final(invocation);
    canonical=observe({ref:'provider-alias',kind:'provider_report',sourceId:'fixture',
      completeness:'complete',value:'observed alias'});
    assert.ok(canonical.startsWith('evidence:'));
    const bridge=await startMcpBridge({...invocation,controllerDelivery:'intent_mcp'});
    const action={actionId:'with-attachments',kind:'delegate',roleId:'fixture-worker',profileId:'primary',objective:'Read selected attachments',
      expectedResult:'result',contextRefs:['document','request-attachment','provider-alias','finding:local']};
    const candidate={additions:[action],findings:[{findingId:'local',claim:'observed',subject:'context',supports:[canonical]}],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:action.actionId}]}};
    let id=0;
    const submit=async(intent,replaces)=>{
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',
          params:{name:bridge.decisionToolName,arguments:{intent,replaces}}})});
      assert.equal(response.status,200);
      return JSON.parse((await response.json()).result.content[0].text);
    };
    try{
      const first=await submit({...candidate,additions:[{...action,contextRefs:[...action.contextRefs,'missing']}]});
      assert.equal(first.kind,'proposal_pending');assert.equal(first.registered,true);
      assert.deepEqual(first.preflight,{kind:'unchecked',reason:'unavailable',advisory:true});
      const corrected=await submit(candidate,first.proposalRef);
      assert.equal(corrected.kind,'proposal_pending');
      assert.deepEqual(corrected.preflight.issues,[]);
      const skill=await invocation.contextAccess.fetch('host:user-skill:request-attachment');
      assert.equal(skill.kind,'available');
      assert.equal(skill.item.value.name,'review-skill');
      const withSkill=await submit({...candidate,additions:[{...action,contextRefs:[...action.contextRefs,'host:user-skill:request-attachment']}]},corrected.proposalRef);
      assert.equal(withSkill.kind,'proposal_pending');
      assert.deepEqual(withSkill.preflight,{kind:'unchecked',reason:'unavailable',advisory:true});
      const selected=await bridge.finalizeDecision();
      assert.equal(selected.kind,'intent');
      return {...final(invocation),controllerDeclaration:{kind:'intent',value:selected.value}};
    }finally{bridge.close();}
  }});
  try{
    const state=await(await api.submit(request({requestId:'request-attachment',attachments,agentSkill:{name:'review-skill',path:'skills/review/SKILL.md',source:'project'}}))).completion;
    assert.deepEqual(respondErrors,[]);
    assert.equal(state.status,'finished');
    assert.equal(state.events.filter(e=>e.kind==='controller.invalid_proposal').length,0);
    const worker=invocations.find(item=>item.kind==='delegate');
    assert.ok(worker);
    const responded=state.events.find(e=>e.kind==='controller.responded');
    assert.deepEqual(responded.decision.additions[0].contextRefs,['document','request-attachment',canonical,'finding:local','host:user-skill:request-attachment']);
  }finally{await api.close();}
});

test('C22-R2 actual MCP uniqueness issue is advisory; final admission still rejects it',async()=>{
  const {api,invocations,respondErrors}=setup({maxInvocations:3,async respond(invocation,count){
    if(count!==1)return final(invocation);
    const bridge=await startMcpBridge({...invocation,controllerDelivery:'intent_mcp'});
    const requirement={requirementId:'duplicate',status:'fulfilled'};
    try{
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{
          name:bridge.decisionToolName,arguments:{intent:{finalAssessment:{overall:'complete',answer:'bad',
            requirements:[requirement,requirement]}}}}})});
      const receipt=JSON.parse((await response.json()).result.content[0].text);
      assert.equal(receipt.kind,'proposal_pending');assert.equal(receipt.registered,true);
      assert.deepEqual(receipt.preflight.issues,[{path:'$.finalAssessment.requirements[1].requirementId',
        expected:'a unique requirement id in this assessment'}]);
      const selected=await bridge.finalizeDecision();
      assert.equal(selected.kind,'intent');
      return {...final(invocation),controllerDeclaration:{kind:'intent',value:selected.value}};
    }finally{bridge.close();}
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.deepEqual(respondErrors,[]);
    assert.equal(state.status,'finished');
    assert.equal(invocations.length,2);
    const errors=state.events.filter(e=>e.kind==='controller.invalid_proposal');
    assert.equal(errors.length,1);
    assert.deepEqual(errors[0].reason,{code:'INVALID_PROPOSAL',path:'$.finalAssessment.requirements[1].requirementId',
      expected:'a unique requirement id in this assessment'});
    assert.equal(state.assessment.answer,'Direct answer');
  }finally{await api.close();}
});
