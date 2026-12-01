import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {outcome,request} from '../fixtures/core.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {operationHistory} from '../../src/application/controller-context.js';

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
