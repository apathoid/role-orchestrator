import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {request} from './core.js';

// Run unmodified actual ACP ProviderResult through Orchestrator and LocalStateStore.
// The historical comparisons use the same SDK fixture program and inputs.
export async function fragmentedCorrection(version,cwd,{mode='schema',reopen=false}={}){
  await mkdir(cwd,{recursive:true});
  const stateDir=join(cwd,'state');await mkdir(stateDir);
  const store=version.createLocalStateStore(stateDir);await store.open();
  const profile={providerId:'acp',profileId:'primary',model:'fixture'};
  const script=fileURLToPath(new URL('./acp-contract-agent.js',import.meta.url));
  const endpoint=version.createAcpProvider({providerId:'acp',defaultCwd:cwd,
    configuration:{adapter:'acp',launch:{command:process.execPath,args:[script,'c28r3-'+mode]},controllerIntent:'text'}});
  const calls=[];
  let correction,fetched,firstId,interrupted=false;
  const provider={...endpoint,async invoke(session,inv,observe,activity){
    const correcting=calls.length>0;
    if(correcting) fetched=await inv.contextAccess.fetch('controller-output:'+firstId);
    else firstId=inv.attemptId;
    let context=inv.context;
    const prepare=inv.prepareContext;
    const input=prepare?{...inv,prepareContext(discovery){
      context=prepare(discovery);
      return context;
    }}:inv;
    const reply=await endpoint.invoke(session,input,observe,activity);
    if(correcting) correction=context.find(i=>i.ref==='host:decision-error')?.value;
    calls.push({inv:{...inv,context},reply});return reply;
  }};
  const options={provider,profile,maxInvocations:3,invocationTimeoutMs:null,
    context:{controllerMaxBytes:8192,fetchMaxBytes:65536}};
  const wrapped={...store,async commit(id,revision,next,...rest){
    if(reopen&&!interrupted&&next.events.at(-1)?.kind==='attempt.reserved'&&
        next.events.some(e=>e.kind==='controller.invalid_proposal')){
      interrupted=true;return {kind:'unavailable'};
    }
    return store.commit(id,revision,next,...rest);
  }};
  const fx=version.setup({...options,store:wrapped});
  let state,reopened;
  try{
    const task=await fx.api.submit(request({workspaceContext:{cwd}}));
    if(reopen){
      await assert.rejects(task.completion,e=>e.code==='STORE_UNAVAILABLE');assert.equal(interrupted,true);
      await fx.api.close();await store.close();await store.open();
      const saved=await store.load(task.operation.operationId);
      assert.equal(saved.status,'active');
      assert.ok(saved.events.some(e=>e.kind==='controller.invalid_proposal'));
      const resumed=version.setup({...options,store,idPrefix:'r3-reopened-'});
      try{
        state=await(await resumed.api.resume(saved.operationId)).completion;
        assert.equal(resumed.respondErrors.length,0);
      }finally{await resumed.api.close();}
    }else state=await task.completion;
    await fx.api.close();await store.close();await store.open();
    reopened=await store.load(state.operationId);
    // Snapshot decoding materializes optional undefined fields. Compare the
    // exact persisted JSON values, not the in-memory shape of absent keys.
    assert.deepEqual(JSON.parse(JSON.stringify(reopened.events)),JSON.parse(JSON.stringify(state.events)));
    const first=calls[0].reply;
    const receipt=reopened.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===firstId);
    const rejection=reopened.events.find(e=>e.kind==='controller.invalid_proposal'&&e.attemptId===firstId);
    const native=receipt.observations.filter(i=>i.provenance?.sourceId==='fragmented-result'&&i.source==='model_claim');
    const synthetic=receipt.observations.find(i=>i.ref==='controller-output:'+firstId);
    const stop=receipt.observations.find(i=>i.providerRef==='acp-stop').value;
    if(mode==='truncated'){
      assert.notEqual(first.outcome.terminal,'completed');assert.equal(stop.resultTruncated,true);
      assert.equal(first.controllerDeclaration,undefined);assert.equal(synthetic,undefined);
      assert.equal(rejection,undefined);assert.equal(state.status,'waiting');
    }else{
      assert.equal(first.outcome.terminal,'completed');assert.equal(stop.resultTruncated,false);
      assert.equal(state.status,'finished');
      if(['schema','admission','valid','invalid-json'].includes(mode)){
        assert.equal(native.length,2);
        assert.equal(first.outputObservationRef,undefined);
        assert.equal(first.outputObservationParsed,undefined);
        const text=native.map(i=>i.value).join('');
        assert.deepEqual(mode==='invalid-json'?text:JSON.parse(text),first.output);
        assert.ok(native.every(i=>i.completeness==='complete'));
        assert.equal(synthetic.completeness,'complete');
        assert.deepEqual(synthetic.value,first.output);
        assert.equal(receipt.resultRef,synthetic.ref);
        if(mode!=='invalid-json'){
          assert.equal(first.controllerDeclaration.kind,'intent');
          assert.deepEqual(first.controllerDeclaration.value,first.output);
          assert.equal(first.controllerDeclaration.observationRef,undefined);
        }
      }else{
        assert.ok(first.outputObservationRef);
        assert.equal(first.outputObservationParsed,true);
        assert.equal(receipt.resultRef,first.outputObservationRef);
        assert.equal(native.find(i=>i.ref===first.outputObservationRef).completeness,'complete');
        assert.equal(stop.historyTruncated,mode==='overflow');
      }
      if(mode==='valid'){
        assert.equal(rejection,undefined);assert.equal(calls.length,1);
        assert.equal(state.assessment.answer,'Native declaration');
      }else{
        assert.equal(rejection.category,mode==='admission'?'admission_invalid':mode==='invalid-json'?'invalid_json':'schema_invalid');
        assert.equal(correction.code,'INVALID_PROPOSAL');assert.equal(calls.length,2);
        assert.equal(state.assessment.answer,'Corrected native declaration');
        if(synthetic){
          assert.equal(fetched.kind,'available');assert.deepEqual(fetched.item.value,synthetic.value);
          assert.equal(fetched.item.completeness,'complete');
        }
      }
    }
    return {state,first,receipt,rejection,synthetic,native,correction,fetched,calls,stop};
  }finally{await fx.api.close();await store.close();}
}

export function assertCorrectionIdentity(f,mode){
  if(mode==='truncated'){
    assert.equal(f.first.output,undefined);
    assert.equal(f.receipt.resultRef,undefined);
    return;
  }
  if(mode==='valid'){
    assert.equal(f.first.controllerDeclaration.derivedFromOutput,true);
    return;
  }
  if(['schema','admission'].includes(mode))assert.equal(f.first.controllerDeclaration.derivedFromOutput,true);
  const original=mode==='single'||mode==='overflow';
  const ref=original?f.first.outputObservationRef:f.synthetic.ref;
  assert.deepEqual(f.rejection.result,{ref,representation:original?'reported_text':'declared_value'});
  assert.equal(f.correction.result.kind,'reference');
  assert.equal(f.correction.result.ref,ref);
  assert.equal(f.correction.result.storedCompleteness,'complete');
  assert.equal(f.correction.result.retrieval,'bounded_context_request');
  if(mode==='schema'){
    assert.equal(f.correction.result.inline,'excerpt');
    const record=f.calls[1].inv.context.find(i=>i.ref===ref);
    assert.ok(record?.excerpt);
  }
}
