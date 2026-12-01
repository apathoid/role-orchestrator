import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {outcome,request} from '../fixtures/core.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {operationHistory,operationWorkMap} from '../../src/application/controller-context.js';

const action=id=>({actionId:id,kind:'delegate',profileId:'primary',objective:id,
  expectedResult:'ordinary report',dependsOn:[],contextRefs:[]});

test('C28: ordinary result links retain exact native and synthetic identity across snapshot decoding',async()=>{
  let controller=0;
  let nativeRef,intermediateRef;
  const {api,respondErrors}=setup({maxInvocations:8,maxConcurrentInvocations:2,async respond(invocation,count,observe){
    if(invocation.kind==='delegate'){
      if(invocation.actionId==='native'){
        intermediateRef=observe({ref:'intermediate',kind:'model',sourceId:'native-other',completeness:'complete',value:'same report'});
        nativeRef=observe({ref:'final',kind:'model',sourceId:'native-final',completeness:'complete',value:'same report'});
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{outputRefs:[
          {ref:intermediateRef,kind:'output',source:'model_claim'},
          {ref:nativeRef,kind:'output',source:'model_claim'}]}),output:'same report',outputObservationRef:nativeRef};
      }
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:false};
    }
    controller++;
    if(controller===1)return final(invocation,{finalAssessment:undefined,additions:[action('native'),action('structured')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'native'},{kind:'action',id:'structured'}]}});
    assert.equal(invocation.context.find(item=>item.ref===nativeRef)?.value,'same report');
    assert.equal(invocation.context.some(item=>item.ref===intermediateRef),false);
    assert.ok(invocation.context.find(item=>item.ref==='host:invocation-context').value.historyBudget.excludedByDefault>0);
    return final(invocation);
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.deepEqual(respondErrors,[]);
    assert.equal(state.status,'finished');
    const decoded=decodeSnapshot(encodeSnapshot(state));
    assert.equal(decoded.kind,'accepted');
    const saved=decoded.value;
    const nativeAttempt=saved.attempts.find(item=>item.actionId==='native');
    const structuredAttempt=saved.attempts.find(item=>item.actionId==='structured');
    const receipt=saved.events.find(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===nativeAttempt.attemptId);
    const structured=saved.events.find(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===structuredAttempt.attemptId);
    assert.equal(receipt.resultRef,nativeRef);
    assert.notEqual(receipt.resultRef,intermediateRef);
    const history=operationHistory(saved);
    assert.equal(history.find(item=>item.ref===nativeRef).value,'same report');
    assert.equal(history.find(item=>item.ref===intermediateRef).value,'same report');
    assert.equal(history.find(item=>item.ref===structured.resultRef).value,false);
    const corrupt=structuredClone(saved);
    corrupt.events.find(event=>event.eventId===receipt.eventId).resultRef=structured.resultRef;
    assert.equal(decodeSnapshot(JSON.stringify(corrupt)).kind,'corrupt');
    const old=structuredClone(saved);
    for(const event of old.events)delete event.resultRef;
    assert.equal(decodeSnapshot(JSON.stringify(old)).kind,'accepted');
  }finally{await api.close();}
});

test('C28: failed ordinary result and captured incomplete report retain identity without findings',async()=>{
  let turn=0,partial,outputRef;
  const fx=setup({maxInvocations:8,maxConcurrentInvocations:2,async respond(invocation,_,observe){
    if(invocation.kind==='delegate'){
      if(invocation.actionId==='partial'){
        partial=observe({ref:'partial',kind:'model',sourceId:'native',completeness:'truncated',value:'partial report'});
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{terminal:'failed',effect:'unknown',
          outputRefs:[{ref:partial,kind:'output',source:'model_claim'}]}),output:'partial report',outputObservationRef:partial};
      }
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{terminal:'failed'}),output:'',
        findings:[{findingId:'invalid',author:'other',claim:'not attributed',subject:'task',supports:[],uncertainties:[]}]};
    }
    if(++turn===1)return final(invocation,{finalAssessment:undefined,additions:[action('partial'),action('empty')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'partial'},{kind:'action',id:'empty'}]}});
    const reported=invocation.context.find(item=>item.ref===partial);
    assert.equal(reported?.value,'partial report');
    assert.equal(reported.completeness,'truncated');
    const empty=invocation.context.find(item=>item.attemptId&&item.value==='');
    assert.ok(empty);outputRef=empty.ref;
    assert.equal(invocation.context.some(item=>item.ref==='finding:invalid'),false);
    return final(invocation);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(state.status,'finished');
    const decoded=decodeSnapshot(encodeSnapshot(state));assert.equal(decoded.kind,'accepted');
    const rows=operationWorkMap(decoded.value,operationHistory(decoded.value));
    assert.deepEqual(rows.find(row=>row.actionId==='partial').resultRefs,[partial]);
    assert.deepEqual(rows.find(row=>row.actionId==='empty').resultRefs,[outputRef]);
    assert.equal(rows.find(row=>row.actionId==='partial').terminal,'failed');
    assert.ok(fx.events.some(event=>event.eventName==='worker.findings_invalid_proposal'));
  }finally{await fx.api.close();}
});

test('C28: bare continuation and optional ordinary Controller report require no findings or retrieval',async()=>{
  let turns=0,reportRef,progressRef,proposalRef;
  const fx=setup({maxInvocations:4,respond(invocation,_,observe){
    turns++;
    const reply=final(invocation);
    if(turns===1)return {...reply,output:undefined,controllerDeclaration:{kind:'intent',value:{nextController:{continue:true}}}};
    if(turns===2){
      const intent={nextController:{continue:true}};
      progressRef=observe({ref:'progress',kind:'model',sourceId:'progress',completeness:'complete',value:'intermediate'});
      reportRef=observe({ref:'ordinary',kind:'model',sourceId:'final',completeness:'complete',value:'Voluntary handoff'});
      proposalRef=observe({ref:'proposal',kind:'model',sourceId:'proposal',completeness:'complete',value:intent});
      return {...reply,output:'Voluntary handoff',outputObservationRef:reportRef,
        controllerDeclaration:{kind:'intent',value:intent,observationRef:proposalRef},
        outcome:outcome(invocation.attemptId,{outputRefs:[progressRef,reportRef,proposalRef].map(ref=>({ref,kind:'output',source:'model_claim'}))})};
    }
    assert.equal(invocation.context.find(item=>item.ref===reportRef)?.value,'Voluntary handoff');
    assert.ok(!invocation.context.some(item=>[progressRef,proposalRef].includes(item.ref)));
    assert.equal(invocation.context.filter(item=>item.ref.startsWith('decision:')).length,2);
    return final(invocation);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(turns,3);
    const receipts=state.events.filter(event=>event.kind==='attempt.outcome');
    assert.equal(receipts[0].resultRef,undefined);assert.equal(receipts[1].resultRef,reportRef);
    assert.ok(operationHistory(state).some(item=>item.ref===proposalRef));
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
  }finally{await fx.api.close();}
});

test('C28: recent ordinary report competes successfully with old completed uncertainty at existing budget',async()=>{
  let turns=0,latestRef;
  const fx=setup({maxInvocations:60,context:{controllerMaxBytes:8192},async respond(invocation,_,observe){
    if(invocation.kind==='delegate'){
      latestRef=observe({ref:'ordinary',kind:'model',sourceId:'final',completeness:'complete',value:'Recent ordinary report'});
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{outputRefs:[{ref:latestRef,kind:'output',source:'model_claim'}]}),
        output:'Recent ordinary report',outputObservationRef:latestRef};
    }
    turns++;
    if(turns<=48)return {...final(invocation,{finalAssessment:undefined,nextController:{continue:true}}),
      outcome:outcome(invocation.attemptId,{effect:'unknown'})};
    if(turns===49)return final(invocation,{finalAssessment:undefined,additions:[action('latest')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'latest'}]}});
    const host=invocation.context.find(item=>item.ref==='host:invocation-context').value;
    assert.equal(invocation.context.find(item=>item.ref===latestRef)?.value,'Recent ordinary report');
    assert.equal(host.workMap.entries.length,0);
    assert.ok(host.technicalCoverage.effectUncertainties.omitted>0);
    assert.ok(Buffer.byteLength(JSON.stringify(invocation.context.slice(1)))<=8192);
    return final(invocation);
  }});
  try{
    const done=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(done.status,'finished');assert.equal(turns,50);
    assert.equal(decodeSnapshot(encodeSnapshot(done)).kind,'accepted');
  }finally{await fx.api.close();}
});

test('C28: selected historical range does not replace an ordinary whole result',async()=>{
  let turn=0,ref,original;
  const fx=setup({maxInvocations:6,context:{controllerMaxBytes:65536,fetchMaxBytes:65536},respond(invocation,_,observe){
    if(invocation.kind==='delegate'){
      original='Report 🧪 '+ 'x'.repeat(200);
      ref=observe({ref:'ordinary',kind:'model',sourceId:'final',completeness:'complete',value:original});
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),output:original,outputObservationRef:ref};
    }
    if(++turn===1)return final(invocation,{finalAssessment:undefined,additions:[action('worker')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
    if(turn===2)return final(invocation,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{refs:[{ref,offset:7}],workCursor:0}}});
    const chunk=invocation.context.find(item=>item.ref.startsWith('host:history-chunk:'));
    assert.equal(chunk.value.requestedRef,ref);
    assert.deepEqual(Buffer.from(chunk.value.base64,'base64'),Buffer.from(original).subarray(7));
    assert.equal(invocation.context.find(item=>item.ref===ref)?.value,original);
    assert.deepEqual(invocation.context[1].value.workMap.entries.find(item=>item.actionId==='worker').resultRefs,[ref]);
    return final(invocation);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(turn,3);
  }finally{await fx.api.close();}
});
