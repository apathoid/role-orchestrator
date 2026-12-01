import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {outcome,request} from '../fixtures/core.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';

// The new optional attestation never reopens the R2 independence bug and
// cannot substitute a synthetic value for an invalid explicit pointer.
for(const mode of ['attested','unattested','wrong-marker','mismatch','no-output','bad-declaration-ref','bad-output-ref','truncated-native','conflicting-native']){
  test('C28-R3 generic derivation attestation: '+mode,async()=>{
    const intent={unknownField:true};
    let nativeRef,correction,firstId;
    const fx=setup({maxInvocations:2,async respond(inv,count,observe){
      if(count===2){
        correction=inv.context.find(i=>i.ref==='host:decision-error').value;
        return final(inv);
      }
      firstId=inv.attemptId;
      if(['truncated-native','conflicting-native'].includes(mode)){
        nativeRef=observe({ref:'native',kind:'model',sourceId:'native',completeness:mode==='truncated-native'?'truncated':'complete',value:intent});
        if(mode==='conflicting-native')observe({ref:'native',kind:'model',sourceId:'native',completeness:'complete',value:{different:true}});
      }
      return {dispatchCertainty:'sent',
        outcome:outcome(inv.attemptId,{outputRefs:nativeRef?[{ref:nativeRef,kind:'output',source:'model_claim'}]:[]}),
        ...(mode!=='no-output'&&{output:mode==='mismatch'?{different:true}:structuredClone(intent)}),
        ...(mode==='bad-output-ref'?{outputObservationRef:'unknown-native'}:nativeRef?{outputObservationRef:nativeRef}:{}),
        controllerDeclaration:{kind:'intent',value:intent,
          ...(mode!=='unattested'&&{derivedFromOutput:mode==='wrong-marker'?'true':true}),
          ...(mode==='bad-declaration-ref'?{observationRef:'unknown-declaration'}:mode==='conflicting-native'?{observationRef:nativeRef}:{})}};
    }});
    try{
      const state=await(await fx.api.submit(request())).completion;
      assert.deepEqual(fx.respondErrors,[]);
      assert.equal(state.status,'finished');
      const rejection=state.events.find(e=>e.kind==='controller.invalid_proposal');
      const receipt=state.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===firstId);
      assert.equal(rejection.category,'schema_invalid');
      if(mode==='attested'){
        assert.deepEqual(rejection.result,{ref:'controller-output:'+firstId,representation:'declared_value'});
        assert.equal(correction.result.ref,rejection.result.ref);
        assert.equal(correction.result.storedCompleteness,'complete');
        assert.equal(receipt.resultRef,rejection.result.ref);
      }else{
        assert.equal(rejection.result,undefined);
        assert.equal(correction.result.kind,'unknown');
      }
      if(mode==='truncated-native'){
        assert.equal(receipt.resultRef,nativeRef);
        assert.equal(receipt.observations.find(i=>i.ref===nativeRef).completeness,'truncated');
        assert.ok(!receipt.observations.some(i=>i.ref==='controller-output:'+firstId));
      }
      assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
    }finally{await fx.api.close();}
  });
}
