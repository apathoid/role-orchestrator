import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final,workerRole} from '../fixtures/application.js';
import {outcome,request} from '../fixtures/core.js';
import {createAuthorityGrant} from '../../src/main/index.js';
import {operationHistory} from '../../src/application/controller-context.js';

const action=(id,profileId='primary',contextRefs=[])=>({actionId:id,kind:'delegate',
  roleId:profileId==='secondary'?'fixture-secondary-worker':'fixture-worker',profileId,objective:id,
  expectedResult:'ordinary report',dependsOn:[],contextRefs});
const host=inv=>inv.context.find(item=>item.ref==='host:invocation-context').value;
const wait=(ids,kind='all_requested')=>({kind,targets:ids.map(id=>({kind:'action',id}))});

for(const mode of ['legacy','intent']){
  for(const failed of [false,true]){
    test('C28-R TB: result committed between dispatch and Decision '+mode+' '+(failed?'failed without output':'complete'),{timeout:10000},async()=>{
      const both=Promise.withResolvers(),release=Promise.withResolvers(),committed=Promise.withResolvers();
      let starts=0,turn=0,bId,bRef,secondId,thirdId;
      const authority=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','secondary']});
      const additionalRole=workerRole('secondary');
      additionalRole.value.id='fixture-secondary-worker';
      const fx=setup({authority,extraCatalog:[additionalRole,{kind:'profile',value:{profileId:'secondary',providerId:'fixture',model:'other'}}],
        maxInvocations:8,maxConcurrentInvocations:3,context:{controllerMaxBytes:16384},
        emit(event){if(bId&&event.attemptId===bId&&event.eventName==='attempt.outcome')committed.resolve();},
        async respond(inv,_,observe){
          if(inv.kind==='delegate'){
            if(inv.actionId==='b')bId=inv.attemptId;
            if(++starts===2)both.resolve();
            await both.promise;
            if(inv.actionId==='a')return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'A'};
            await release.promise;
            if(failed)return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{terminal:'failed',effect:'none'})};
            bRef=observe({ref:'b-result',kind:'model',sourceId:'native-id-not-profile',completeness:'complete',value:'B'});
            return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[{ref:bRef,kind:'output',source:'model_claim'}]}),
              output:'B',outputObservationRef:bRef};
          }
          if(++turn===1)return final(inv,{finalAssessment:undefined,additions:[action('a'),action('b','secondary')],
            waitPolicy:wait(['a','b'],'next_completion')});
          if(turn===2){
            secondId=inv.attemptId;
            assert.equal(host(inv).outcomes.some(item=>item.actionId==='b'),false);
            assert.ok(host(inv).pendingAttempts.some(item=>item.attemptId===bId));
            release.resolve();await committed.promise;
            const continuation={nextController:{continue:true}};
            return mode==='legacy'?final(inv,{finalAssessment:undefined,contextCursor:0,...continuation}):
              {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),controllerDeclaration:{kind:'intent',value:continuation}};
          }
          if(turn===3){
            thirdId=inv.attemptId;
            const technical=host(inv).outcomes.find(item=>item.attemptId===bId);
            assert.equal(technical?.terminal,failed?'failed':'completed');
            assert.equal(technical.effect,'none');
          }
          if(!failed){
            const inline=inv.context.find(item=>item.ref===bRef);
            if(turn===4)assert.equal(inline,undefined);
            const item=turn===3?inline:(await inv.contextAccess.fetch(bRef)).item;
            assert.equal(item.value,'B');assert.equal(item.attemptId,bId);
            assert.equal(item.provenance.sourceId,'native-id-not-profile');
            if(turn===3){
              assert.equal(item.resultAttribution.actionId,'b');
              assert.equal(item.resultAttribution.profileId,'secondary');
              assert.equal(item.resultAttribution.reports[0].terminal,'completed');
            }
          }
          if(turn===3)return final(inv,{finalAssessment:undefined,nextController:{continue:true},contextCursor:host(inv).contextCursor});
          assert.equal(host(inv).outcomes.some(item=>item.attemptId===bId),false,'settled history is not forced into current technical preview');
          return final(inv);
        }});
      try{
        const state=await(await fx.api.submit(request())).completion;
        assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(turn,4);
        const dispatch=state.events.findIndex(e=>e.kind==='attempt.dispatched'&&e.attemptId===secondId);
        const result=state.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===bId);
        const decision=state.events.findIndex(e=>e.kind==='controller.responded'&&e.attemptId===secondId);
        assert.ok(dispatch<result&&result<decision);
        assert.ok(state.events.findIndex(e=>e.kind==='attempt.dispatched'&&e.attemptId===thirdId)>decision);
      }finally{release.resolve();await fx.api.close();}
    });
  }
}

for(const value of ['partial text',{rows:[1,2]},false,0,null,'']){
  test('C28-R RA: exactly correlated incomplete report never promoted '+JSON.stringify(value),async()=>{
    let turn=0,workerRef,controllerRef;
    const fx=setup({maxInvocations:5,async respond(inv,_,observe){
      if(inv.kind==='delegate'){
        workerRef=observe({ref:'worker-truncated',kind:'model',sourceId:'native-worker',completeness:'truncated',value});
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[{ref:workerRef,source:'model_claim',kind:'output'}]}),
          output:value,outputObservationRef:workerRef};
      }
      if(++turn===1)return final(inv,{finalAssessment:undefined,additions:[action('worker')],waitPolicy:wait(['worker'])});
      if(turn===2){
        const record=inv.context.find(item=>item.ref===workerRef);
        assert.deepEqual(record.value,value);assert.equal(record.completeness,'truncated');
        controllerRef=observe({ref:'controller-truncated',kind:'model',sourceId:'native-controller',completeness:'truncated',value});
        const intent={nextController:{continue:true}};
        const declarationRef=observe({ref:'separate-declaration',kind:'model',sourceId:'proposal',completeness:'complete',value:intent});
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[controllerRef,declarationRef].map(ref=>({ref,source:'model_claim',kind:'output'}))}),
          output:value,outputObservationRef:controllerRef,controllerDeclaration:{kind:'intent',value:intent,observationRef:declarationRef}};
      }
      for(const ref of [workerRef,controllerRef]){
        const record=(await inv.contextAccess.fetch(ref)).item;
        assert.deepEqual(record.value,value);assert.equal(record.completeness,'truncated');
      }
      return final(inv);
    }});
    try{
      const state=await(await fx.api.submit(request())).completion;
      assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
      const linked=state.events.filter(e=>e.kind==='attempt.outcome'&&[workerRef,controllerRef].includes(e.resultRef));
      assert.equal(linked.length,2);
      for(const e of linked){
        assert.equal(e.observations.filter(item=>item.ref===e.resultRef).length,1);
        assert.ok(!e.observations.some(item=>item.ref.startsWith('attempt-output:')||item.ref.startsWith('controller-output:')));
      }
    }finally{await fx.api.close();}
  });
}

test('C28-R RA: incomplete rejected declaration is not relabelled complete for correction',async()=>{
  let turn=0,ref;
  const fx=setup({maxInvocations:3,respond(inv,_,observe){
    if(++turn===1){
      ref=observe({ref:'truncated',kind:'model',sourceId:'native',completeness:'truncated',value:'{bad'});
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),
        output:'{bad',outputObservationRef:ref,decisionTextError:'invalid_json'};
    }
    const error=inv.context.find(item=>item.ref==='host:decision-error');
    assert.equal(error.value.category,'invalid_json');
    assert.equal(error.value.result.kind,'reference');
    assert.equal(error.value.result.ref,ref);
    assert.equal(error.value.result.storedCompleteness,'truncated');
    assert.equal(inv.context.find(item=>item.ref===ref).completeness,'truncated');
    return final(inv);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    assert.deepEqual(state.events.find(e=>e.kind==='controller.invalid_proposal').result,{ref,representation:'reported_text'});
    assert.ok(!operationHistory(state).some(item=>item.ref==='controller-output:'+state.attempts[0].attemptId));
  }finally{await fx.api.close();}
});

test('C28-R HT: retained slot and subsequent detachment are actual runtime facts, not native activity',{timeout:10000},async()=>{
  const closing=Promise.withResolvers(),detach=Promise.withResolvers(),detached=Promise.withResolvers();
  let expire,closes=0,turn=0,workerId;
  const fx=setup({maxInvocations:5,maxConcurrentInvocations:2,invocationTimeoutMs:null,
    schedule(ms,callback){if(ms===2000)expire=callback;return()=>{};},
    close(){if(++closes===2){closing.resolve();return detach.promise;}},
    emit(event){if(workerId&&event.attemptId===workerId&&event.eventName==='attempt.late_outcome')detached.resolve();},
    async respond(inv,_,observe){
      if(inv.kind==='delegate'){
        workerId=inv.attemptId;
        observe({ref:'native-tool',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'ordinary native activity'});
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Report'};
      }
      if(++turn===1)return final(inv,{finalAssessment:undefined,additions:[action('worker')],waitPolicy:wait(['worker'])});
      const facts=host(inv).technicalReceipts;
      const cleanup=facts.find(item=>item.attemptId===workerId);
      assert.ok(cleanup);
      assert.equal(cleanup.recordedCleanupStatus,turn===2?'not_confirmed':'detached');
      assert.equal(cleanup.runtimeSlotRetained,turn===2);
      assert.equal(host(inv).technicalCoverage.technicalReceipts.represented,1);
      assert.equal(inv.context.some(item=>item.providerRef==='native-tool'),false);
      if(turn===2){
        detach.resolve();await detached.promise;
        return final(inv,{finalAssessment:undefined,nextController:{continue:true}});
      }
      return final(inv);
    }});
  try{
    const task=await fx.api.submit(request());
    await closing.promise;expire();
    const state=await task.completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(turn,3);
  }finally{detach.resolve();await fx.api.close();}
});

test('C28-R RA: knowledge of a support or result reference is not a grant to the Worker',async()=>{
  let turn=0,reportRef;
  const fx=setup({maxInvocations:6,async respond(inv,_,observe){
    if(inv.kind==='delegate'){
      if(inv.actionId==='original'){
        reportRef=observe({ref:'report',kind:'model',sourceId:'native',completeness:'complete',value:'Original report'});
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[{ref:reportRef,source:'model_claim',kind:'output'}]}),
          output:'Original report',outputObservationRef:reportRef};
      }
      assert.equal(inv.context.length,1);
      const finding=inv.context[0];
      assert.equal(finding.ref,'finding:bridge');
      assert.deepEqual(finding.value.supports,[reportRef]);
      assert.deepEqual(await inv.contextAccess.fetch(reportRef),{kind:'unavailable',reason:'denied'});
      assert.ok(inv.contextAccess.list().items.every(item=>item.ref!==reportRef));
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Independent assessment'};
    }
    if(++turn===1)return final(inv,{finalAssessment:undefined,additions:[action('original')],waitPolicy:wait(['original'])});
    if(turn===2){
      assert.equal(inv.context.find(item=>item.ref===reportRef).resultAttribution.actionId,'original');
      return final(inv,{finalAssessment:undefined,nextController:{continue:true},
        findings:[{findingId:'bridge',author:'primary',claim:'Reported result',subject:'task',supports:[reportRef],uncertainties:[]}]});
    }
    if(turn===3)return final(inv,{finalAssessment:undefined,additions:[action('review','primary',['finding:bridge'])],waitPolicy:wait(['review'])});
    return final(inv);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.equal(state.status,'finished');assert.deepEqual(fx.respondErrors,[]);assert.equal(turn,4);
  }finally{await fx.api.close();}
});
