import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setup,final} from '../fixtures/application.js';
import {declarationFixture,lateWorkerFixture,attributionFixture,statusLookupFixture,bytes,host} from '../fixtures/c28-r2.js';
import {controllerContext,operationHistory} from '../../src/application/controller-context.js';
import {handoffContext} from '../../src/application/handoff.js';
import {boundContextItem,compactContext} from '../../src/application/context-bundle.js';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {outcome,request} from '../fixtures/core.js';

const directory=async t=>{
  const path=await mkdtemp(join(tmpdir(),'ro-c28-r2-'));
  t.after(()=>rm(path,{recursive:true,force:true}));return path;
};
for(const mode of ['different','equal','truncated','absent','bad-ref','wrong-ref','pointer','parsed','parsed-no-ref']){
  test('C28-R2 DI independent declaration correction '+mode,async()=>{
    const result=await declarationFixture({setup,final},{mode});
    const proven=mode==='pointer'?result.declarationRef:mode==='parsed'?result.reportRef:undefined;
    assert.equal(result.rejection.result?.ref,proven);
    assert.equal(result.correction.result.kind,proven?'reference':'unknown');
    if(proven){
      assert.equal(result.correction.result.ref,proven);
      assert.equal(result.correction.result.storedCompleteness,'complete');
    }
    if(mode==='truncated')assert.equal(result.ordinary.completeness,'truncated');
  });
}
for(const mode of ['different','equal','truncated','absent','pointer']){
  test('C28-R2 DI valid declaration without required pointer '+mode,async()=>{
    const result=await declarationFixture({setup,final},{mode,valid:true});
    assert.equal(result.rejection,undefined);
    assert.equal(result.correction,undefined);
    if(mode==='truncated')assert.equal(result.ordinary.completeness,'truncated');
  });
}
function assertLateWorker(f){
  const delivered=f.invocation.context.find(i=>i.ref===f.ref);
  assert.equal(delivered?.value,f.value);
  assert.deepEqual(delivered.receivedSequence,f.original.receivedSequence);
  assert.equal(host(f.invocation).technicalCoverage.effectUncertainties.omitted>0,true);
  assert.ok(bytes(f.invocation.context.slice(1))<=8192);
  const repeated=controllerContext(f.repeated,host(f.invocation).catalog,undefined,undefined,8192).find(i=>i.ref===f.ref);
  assert.equal(repeated.value,f.value);
  assert.equal(repeated.resultAttribution.reports.length,2);
  assert.equal(repeated.resultAttribution.reports.at(-1).terminal,'failed');
  assert.equal(f.repeated.attempts.find(a=>a.attemptId===f.workerId).outcome.terminal,'completed');
}
test('C28-R2 LA late Worker result during live Controller survives tight context and durable reopen',{timeout:30000},async t=>{
  const legacy=await lateWorkerFixture(await directory(t));
  assertLateWorker(legacy);
  await t.test('C30-R6 scoped durable layout and exact dispatch equivalence',async scoped=>{
    const f=await lateWorkerFixture(await directory(scoped),{createStore:createOperationStateStore});
    assertLateWorker(f);
    assert.deepEqual(f.comparison,legacy.comparison);
  });
});
function assertAttribution(f){
  const full=handoffContext(f.snapshot,[f.ref],1048576).find(i=>i.ref===f.ref);
  assert.equal(full.resultAttribution.reports.length,97);
  const actual=handoffContext(f.snapshot,[f.ref],65536);
  const selected=actual.find(i=>i.ref===f.ref);
  assert.deepEqual(f.handoff,actual);
  assert.equal(selected.value,f.value);assert.equal(selected.completeness,'complete');
  assert.equal(selected.resultAttribution.actionId,'source');
  assert.equal(selected.resultAttribution.reportsTotal,97);
  assert.ok(selected.resultAttribution.reports.length<97);
  assert.ok(selected.omittedMetadataFields.includes('resultAttribution.reports'));
  assert.ok(bytes(actual)<=65536);
  assert.ok(!actual.some(i=>i.ref===f.independent));
  const minimal=boundContextItem(full,bytes(f.original));
  assert.equal(minimal.value,f.value);
  assert.equal(minimal.completeness,'complete');
  const packed=compactContext([full],bytes(f.original)+3,true);
  assert.equal(packed.context[0].value,f.value);
  assert.equal(packed.omitted,0);assert.equal(packed.unrepresented,0);assert.equal(packed.excerpted,1);
  // Other explicitly selected content can precede this report without the
  // enormous optional attribution making the selected report unavailable.
  for(const refs of [[f.independent,f.ref],[f.ref,f.independent]]){
    const multiple=handoffContext(f.snapshot,refs,65536);
    assert.deepEqual(multiple.map(i=>i.ref),refs);
    assert.equal(multiple.find(i=>i.ref===f.independent)?.value,f.value);
    assert.equal(multiple.find(i=>i.ref===f.ref)?.value,f.value);
    assert.ok(bytes(multiple)<=65536);
  }
  const controller=controllerContext(f.snapshot,[],undefined,undefined,32768,undefined,[f.original]);
  assert.equal(controller.find(i=>i.ref===f.ref)?.value,f.value);
  assert.ok(bytes(controller.slice(1))<=32768);
  assert.equal(operationHistory(f.snapshot).find(i=>i.ref===f.ref).resultAttribution,undefined);
}
test('C28-R2 AB long accepted receipt metadata cannot crowd out selected content',{timeout:60000},async t=>{
  const legacy=await attributionFixture(await directory(t));
  assertAttribution(legacy);
  await t.test('C30-R6 scoped durable layout and exact dispatch equivalence',async scoped=>{
    const f=await attributionFixture(await directory(scoped),{createStore:createOperationStateStore});
    assertAttribution(f);
    assert.deepEqual(f.comparison,legacy.comparison);
  });
});
for(const count of [0,10,1000]){
  test('C28-R2 SL negotiated status lookup preserves original '+count,{timeout:15000},async t=>{
    assertStatusLookup(await statusLookupFixture(await directory(t),count),count);
  });
}
function assertStatusLookup(f,count){
    assert.equal(f.preview.value.outcome.terminal,'completed');
    assert.equal(f.preview.value.outcome.effect,'confirmed');
    assert.equal(f.preview.value.dispatchCertainty,'sent');
    assert.deepEqual(f.preview.value.outcome.diagnostics,f.original.value.outcome.diagnostics);
    assert.equal(f.preview.completeness,count?'truncated':'complete');
    if(count){
      assert.equal(f.preview.value.outcome.outputRefs,undefined);
      assert.equal(f.preview.value.outputRefsTotal,count);
      assert.equal(f.preview.value.outputRefsOmitted,true);
    }
    const explicit=controllerContext(f.snapshot,host(f.invocation).catalog,undefined,undefined,1048576,undefined,[f.original]);
    assert.deepEqual(explicit.find(i=>i.ref===f.original.ref)?.value,f.original.value);
}
for(const count of [0,1000]){
  test('C30-R6 SL scoped negotiated status lookup preserves original '+count,{timeout:15000},async t=>{
    assertStatusLookup(await statusLookupFixture(await directory(t),count,{createStore:createOperationStateStore}),count);
  });
}

test('C28-R2 DI durable recovery keeps independent rejected declaration identity unknown',{timeout:15000},async t=>{
  const dir=await directory(t),store=createLocalStateStore(dir);await store.open();
  let failed=false,ref,id;
  const wrapped={...store,async commit(operationId,revision,next,...rest){
    if(!failed&&next.events.at(-1)?.kind==='attempt.reserved'&&next.events.some(e=>e.kind==='controller.invalid_proposal')){
      failed=true;return {kind:'unavailable'};
    }
    return store.commit(operationId,revision,next,...rest);
  }};
  const before=setup({store:wrapped,maxInvocations:4,respond(inv,_,observe){
    ref=observe({ref:'ordinary',kind:'model',sourceId:'native',completeness:'truncated',value:'Independent partial report'});
    return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),
      output:'Independent partial report',outputObservationRef:ref,
      controllerDeclaration:{kind:'intent',value:{unknownField:true}}};
  }});
  try{
    const task=await before.api.submit(request());id=task.operation.operationId;
    await assert.rejects(task.completion,e=>e.code==='STORE_UNAVAILABLE');assert.equal(failed,true);
    await before.api.close();await store.close();await store.open();
    const saved=await store.load(id);
    assert.equal(saved.status,'active');
    assert.equal(saved.events.find(e=>e.kind==='controller.invalid_proposal').result,undefined);
    assert.equal(operationHistory(saved).find(i=>i.ref===ref).completeness,'truncated');
    const resumed=setup({store,idPrefix:'r2-recovery-',maxInvocations:4,respond(inv){
      const error=inv.context.find(i=>i.ref==='host:decision-error');
      assert.equal(error.value.result.kind,'unknown');
      assert.equal(error.value.code,'INVALID_PROPOSAL');
      const report=inv.context.find(i=>i.ref===ref);
      assert.equal(report.value,'Independent partial report');
      assert.equal(report.completeness,'truncated');
      return final(inv);
    }});
    try{
      const state=await(await resumed.api.resume(id)).completion;
      assert.deepEqual(resumed.respondErrors,[]);assert.equal(state.status,'finished');
      assert.equal(resumed.invocations.length,1);
      assert.equal(state.events.filter(e=>e.kind==='operation.recovered').length,1);
    }finally{await resumed.api.close();}
  }finally{await before.api.close();await store.close();}
});
async function assertUnknownStatus(t,createStore){
  const a=await statusLookupFixture(await directory(t),10,{terminal:'unknown',effect:'unknown',createStore});
  assert.equal(a.preview,undefined);
  const b=await statusLookupFixture(await directory(t),10,{effect:'unknown',createStore});
  assert.equal(b.preview.value.outcome.effect,'unknown');
  assert.equal(b.preview.value.outcome.terminal,'completed');
  assert.equal(b.preview.value.outputRefsTotal,10);
}
test('C28-R2 SL unknown terminal remains unresolved, unknown effect remains a report fact',{timeout:15000},async t=>{
  await assertUnknownStatus(t,createLocalStateStore);
});
test('C30-R6 SL scoped unknown terminal and effect remain unknown',{timeout:15000},async t=>{
  await assertUnknownStatus(t,createOperationStateStore);
});
