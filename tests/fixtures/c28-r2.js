// Accepted ProviderPort/Store fixtures for the final C28 correction.
// Deliberate core receipt injection is identified where a native promise
// cannot produce multiple distinct reports; every event passes the reducer
// and snapshot codec before comparison.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {setup,final} from './application.js';
import {outcome,request} from './core.js';
import {applyEvent} from '../../src/core/operation.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {operationHistory} from '../../src/application/controller-context.js';

export const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
export const host=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value;
export const action=(id,contextRefs=[])=>({actionId:id,kind:'delegate',roleId:'fixture-worker',profileId:'primary',
  objective:id,expectedResult:'ordinary report',dependsOn:[],contextRefs});
export const wait=id=>({kind:'all_requested',targets:[{kind:'action',id}]});
const bare=inv=>({dispatchCertainty:'sent',outcome:outcome(inv.attemptId),
  controllerDeclaration:{kind:'intent',value:{nextController:{continue:true}}}});
const accepted=state=>{
  const decoded=decodeSnapshot(encodeSnapshot(state));
  assert.equal(decoded.kind,'accepted');
  return decoded.value;
};
const exact=(state,ref)=>operationHistory(state).find(i=>i.ref===ref);
const assertFinished=(fx,state)=>{
  assert.deepEqual(fx.respondErrors,[]);
  assert.equal(state.status,'finished');
};

// The existing LocalStateStore has Store-wide ownership; the scoped layout
// requires addressed writer ownership for synthetic reducer commits.
async function withWriter(store,id,write){
  if(store.acquireOperation){
    assert.equal(store.ownsOperation(id),false);
    await store.acquireOperation(id);
    assert.equal(store.ownsOperation(id),true);
  }
  try{return await write();}
  finally{
    if(store.releaseOperation){
      await store.releaseOperation(id);
      assert.equal(store.ownsOperation(id),false);
    }
  }
}

async function assertReleased(store,createStore,directory,id){
  if(!store.ownsOperation)return;
  assert.equal(store.ownsOperation(id),false);
  const peer=createStore(directory);
  await peer.open();
  try{
    await peer.acquireOperation(id);
    await peer.releaseOperation(id);
  }finally{await peer.close();}
}

// Only actual ProviderPort dispatches, not reconstructed context functions.
const transcript=fx=>fx.invocations.map(({kind,attemptId,actionId,context})=>({kind,attemptId,actionId,context}));

// DI: run the actual generic ProviderPort admission/correction path against
// either implementation. Equal values are independent without a pointer.
export async function declarationFixture(version,{mode='different',valid=false}={}){
  const intent=valid?{nextController:{continue:true}}:{unknownField:true};
  let reportRef,declarationRef,firstId,correction,ordinary;
  const fx=version.setup({maxInvocations:3,respond(inv,count,observe){
    if(count!==1){
      correction=inv.context.find(i=>i.ref==='host:decision-error')?.value;
      ordinary=inv.context.find(i=>i.ref===reportRef);
      return version.final(inv);
    }
    firstId=inv.attemptId;
    const value=mode==='equal'||mode==='parsed'||mode==='parsed-no-ref'?structuredClone(intent):
      mode==='absent'?undefined:'Independent report';
    const captured=mode==='parsed'||mode==='parsed-no-ref'?JSON.stringify(value):value;
    if(value!==undefined)reportRef=observe({ref:'ordinary',kind:'model',sourceId:'native-report',
      completeness:mode==='truncated'?'truncated':'complete',value:captured});
    if(mode==='pointer'||mode==='wrong-ref'){
      declarationRef=observe({ref:'declaration',kind:'model',sourceId:'independent-declaration',
        completeness:'complete',value:mode==='wrong-ref'?{different:true}:intent});
    }
    const pointer=mode==='parsed'?reportRef:mode==='bad-ref'?'missing-ref':declarationRef;
    return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[reportRef,declarationRef].filter(Boolean)
      .map(ref=>({ref,source:'model_claim',kind:'output'}))}),
      ...(value!==undefined&&{output:value,outputObservationRef:reportRef}),
      ...((mode==='parsed'||mode==='parsed-no-ref')&&{outputObservationParsed:true}),
      controllerDeclaration:{kind:'intent',value:intent,...(pointer&&{observationRef:pointer})}};
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;assertFinished(fx,state);
    const rejection=state.events.find(e=>e.kind==='controller.invalid_proposal');
    const receipt=state.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===firstId);
    assert.equal(Boolean(rejection),!valid);
    assert.equal(receipt.resultRef,reportRef);
    if(reportRef)assert.equal(ordinary?.ref,reportRef);
    return {state,reportRef,declarationRef,receipt,rejection,correction,ordinary};
  }finally{await fx.api.close();}
}

// LA: original observation is committed in the Worker's unknown terminal
// outcome, then an exact late ProviderResult arrives during a live Controller.
// The real runtime retains the cleanup slot until detachment.
export async function lateWorkerFixture(directory,{createStore=createLocalStateStore}={}){
  await mkdir(directory,{recursive:true});
  const store=createStore(directory);await store.open();
  const started=Promise.withResolvers(),closing=Promise.withResolvers(),detach=Promise.withResolvers();
  const reply=Promise.withResolvers(),linked=Promise.withResolvers(),detached=Promise.withResolvers();
  let deadline,cleanupDeadline,workerId,ref,liveControllerId,snapshot,invocation,turn=0,held=false;
  const value='Late worker report 🧪 '+ 'x'.repeat(240);
  let retrieval;
  const oldCount=48;
  const fx=setup({store,maxInvocations:oldCount+8,maxConcurrentInvocations:2,
    context:{controllerMaxBytes:8192,handoffMaxBytes:65536,fetchMaxBytes:65536},
    schedule(ms,cb){if(ms===2000)cleanupDeadline=cb;else deadline=cb;return()=>{};},
    close(){if(held){held=false;closing.resolve();return detach.promise;}},
    emit(event){
      if(event.attemptId!==workerId||event.eventName!=='attempt.late_outcome')return;
      if(event.reasonCode==='COMPLETED')linked.resolve();
      if(event.reasonCode==='OBSERVATIONS_RECEIVED')detached.resolve();
    },
    async respond(inv,_,observe){
      if(inv.kind==='delegate'){
        if(inv.actionId==='original'){
          workerId=inv.attemptId;held=true;
          ref=observe({ref:'early-captured',kind:'model',sourceId:'worker-native',
            completeness:'complete',value});
          started.resolve();return reply.promise;
        }
        assert.equal(inv.actionId,'recipient');
        const selected=inv.context.find(i=>i.ref===ref);
        assert.equal(selected.value,value);assert.equal(selected.resultAttribution.actionId,'original');
        const canonical=await inv.contextAccess.fetch(ref);
        assert.equal(canonical.item.value,value);
        const positional=await inv.contextAccess.fetch(canonical.item.receivedSequence);
        assert.equal(positional.item.value,value);
        const range=await inv.contextAccess.fetch(ref,inv.operationId,{offset:7});
        assert.equal(range.kind,'chunk');
        assert.deepEqual(Buffer.from(range.base64,'base64'),Buffer.from(value).subarray(7));
        retrieval={canonical,positional,range};
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Independent receiver'};
      }
      turn++;
      if(turn<=oldCount)return {...bare(inv),outcome:outcome(inv.attemptId,{effect:'unknown'})};
      if(turn===oldCount+1)return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),
        controllerDeclaration:{kind:'intent',value:{additions:[action('original')],waitPolicy:wait('original')}}};
      if(turn===oldCount+2){
        liveControllerId=inv.attemptId;
        assert.ok(!inv.context.some(i=>i.ref===ref));
        const original=await fx.api.inspect(inv.operationId);
        assert.ok(exact(original,ref),'captured body committed before Controller dispatch');
        assert.equal(original.events.some(e=>e.kind==='attempt.outcome'&&e.resultRef===ref),false);
        reply.resolve({dispatchCertainty:'sent',outcome:outcome(workerId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),
          output:value,outputObservationRef:ref});
        await linked.promise;
        detach.resolve();await detached.promise;
        return bare(inv);
      }
      if(turn===oldCount+3){
        invocation=inv;snapshot=accepted(await fx.api.inspect(inv.operationId));
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),
          controllerDeclaration:{kind:'intent',value:{additions:[action('recipient',[ref])],waitPolicy:wait('recipient')}}};
      }
      return final(inv);
    }});
  try{
    const task=await fx.api.submit(request());
    await started.promise;deadline();
    await closing.promise;cleanupDeadline();
    const done=await task.completion;assertFinished(fx,done);
    const priorDispatch=snapshot.events.findIndex(e=>e.kind==='attempt.dispatched'&&e.attemptId===liveControllerId)+1;
    const resultRevision=snapshot.events.findIndex(e=>e.kind==='attempt.outcome'&&e.resultRef===ref)+1;
    const original=exact(snapshot,ref);
    assert.ok(original.receivedSequence.revision<priorDispatch&&priorDispatch<resultRevision);
    const receipt=snapshot.events[resultRevision-1];
    assert.equal(receipt.late,true);
    assert.ok(!receipt.observations.some(i=>i.ref===ref));
    await fx.api.close();
    await assertReleased(store,createStore,directory,done.operationId);
    await store.close();await store.open();
    const reopened=await store.load(done.operationId);
    assert.deepEqual(accepted(reopened),accepted(done));
    assert.deepEqual(exact(reopened,ref),original);
    // A genuinely distinct later contradictory report reuses the known body.
    // The existing reducer accepts it as a discrepancy, not an outcome merge.
    const extra={kind:'attempt.outcome',eventId:'late-second-report',operationId:done.operationId,
      receivedAt:200,late:true,dispatchCertainty:'sent',
      outcome:outcome(workerId,{terminal:'failed',effect:'unknown',outputRefs:[{ref,kind:'output',source:'model_claim'}]}),
      resultRef:ref,observations:[]};
    const updated=applyEvent(reopened,extra);assert.equal(updated.kind,'applied');
    assert.deepEqual(updated.state.attempts,reopened.attempts);
    assert.equal(applyEvent(updated.state,{...extra,eventId:'duplicate-late-report'}).kind,'duplicate');
    await withWriter(store,reopened.operationId,async()=>{
      assert.deepEqual(await store.commit(reopened.operationId,reopened.revision,updated.state),{kind:'committed'});
    });
    await assertReleased(store,createStore,directory,reopened.operationId);
    await store.close();await store.open();
    const repeated=await store.load(done.operationId);assert.deepEqual(accepted(repeated),accepted(updated.state));
    const comparison={dispatches:transcript(fx),retrieval,snapshot:encodeSnapshot(repeated)};
    return {snapshot,invocation,ref,value,original,priorDispatch,resultRevision,repeated,workerId,comparison};
  }finally{
    reply.resolve();detach.resolve();
    await fx.api.close();await store.close();
  }
}

// AB: real report and two equal-content independent captures, then valid
// distinct late receipts through the existing reducer and disk Store. No
// assumption that a single native ProviderResult promise resolves twice.
export async function attributionFixture(directory,{reports=96,idBytes=800,createStore=createLocalStateStore}={}){
  await mkdir(directory,{recursive:true});
  const store=createStore(directory);await store.open();
  let ref,independent,workerId,snapshot,invocation,turn=0;
  const value='Selected body 🧪 '+ 'y'.repeat(1800);
  const fx=setup({store,maxInvocations:8,maxConcurrentInvocations:2,respond(inv,_,observe){
    if(inv.kind==='delegate'){
      workerId=inv.attemptId;
      independent=observe({ref:'independent',kind:'model',sourceId:'other',completeness:'complete',value});
      ref=observe({ref:'ordinary',kind:'model',sourceId:'actual',completeness:'complete',value});
      return {dispatchCertainty:'sent',outcome:outcome(workerId,{outputRefs:[independent,ref].map(ref=>({ref,kind:'output',source:'model_claim'}))}),
        output:value,outputObservationRef:ref};
    }
    if(++turn===1)return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),
      controllerDeclaration:{kind:'intent',value:{additions:[action('source')],waitPolicy:wait('source')}}};
    invocation=inv;return final(inv);
  }});
  try{
    let state=await(await fx.api.submit(request())).completion;assertFinished(fx,state);
    await fx.api.close();
    await assertReleased(store,createStore,directory,state.operationId);
    const singleSnapshot=accepted(state);
    await withWriter(store,state.operationId,async()=>{
      for(let i=0;i<reports;i++){
        const event={kind:'attempt.outcome',eventId:'late-'+i+'-'+ 'z'.repeat(idBytes),operationId:state.operationId,
          receivedAt:101+i,late:true,dispatchCertainty:'sent',resultRef:ref,observations:[],
          outcome:outcome(workerId,{terminal:'failed',effect:'unknown',
            usage:{inputTokens:i+1,outputTokens:null,cost:null},outputRefs:[{ref,kind:'output',source:'model_claim'}]})};
        const next=applyEvent(state,event);assert.equal(next.kind,'applied');
        assert.deepEqual(next.state.attempts,state.attempts);
        assert.deepEqual(await store.commit(state.operationId,state.revision,next.state),{kind:'committed'});
        state=next.state;
      }
    });
    await assertReleased(store,createStore,directory,state.operationId);
    await store.close();await store.open();snapshot=accepted(await store.load(state.operationId));
    assert.equal(snapshot.events.filter(e=>e.kind==='attempt.outcome'&&e.resultRef===ref).length,reports+1);
    assert.equal(exact(snapshot,independent).value,value);
    let handoff,retrieval,done,controllers=0;
    const resumed=setup({store,idPrefix:'r2-recipient-',maxInvocations:8,maxConcurrentInvocations:2,
      context:{handoffMaxBytes:65536,fetchMaxBytes:65536},
      async respond(inv){
        if(inv.kind==='delegate'){
          handoff=inv.context;
          assert.equal(handoff.find(i=>i.ref===ref)?.value,value);
          assert.ok(!handoff.some(i=>i.ref===independent));
          const selected=await inv.contextAccess.fetch(ref),denied=await inv.contextAccess.fetch(independent);
          assert.equal(selected.item.value,value);
          assert.deepEqual(denied,{kind:'unavailable',reason:'denied'});
          retrieval={selected,denied};
          return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Independent receiver'};
        }
        if(++controllers===1)return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),
          controllerDeclaration:{kind:'intent',value:{additions:[action('recipient',[ref])],waitPolicy:wait('recipient')}}};
        return final(inv);
      }});
    try{
      done=await(await resumed.api.resume(snapshot.operationId,{requestId:'select-attributed-report',text:'Send the chosen report'})).completion;
      assertFinished(resumed,done);assert.ok(handoff);
    }finally{await resumed.api.close();}
    await assertReleased(store,createStore,directory,done.operationId);
    const comparison={dispatches:[...transcript(fx),...transcript(resumed)],retrieval,snapshot:encodeSnapshot(done)};
    return {snapshot,singleSnapshot,invocation,ref,value,original:exact(snapshot,ref),independent,workerId,handoff,comparison};
  }finally{await fx.api.close();await store.close();}
}

// SL: the report must originate from actual negotiated lookupStatus, not
// an invented status observation. Original receipt remains scoped and exact.
export async function statusLookupFixture(directory,count,{terminal='completed',effect='confirmed',createStore=createLocalStateStore}={}){
  await mkdir(directory,{recursive:true});
  const store=createStore(directory);await store.open();
  let priorRef,snapshot,invocation,original,preview,calls=0;
  const old=setup({store,maxInvocations:5,respond(inv,n,observe){
    if(n===2)throw Error('connection lost');
    priorRef=observe({ref:'prior',kind:'model',sourceId:'native',completeness:'complete',value:'Prior ordinary report'});
    return {...bare(inv),output:'Prior ordinary report',outputObservationRef:priorRef,
      outcome:outcome(inv.attemptId,{outputRefs:[{ref:priorRef,source:'model_claim',kind:'output'}]})};
  }});
  try{
    const lost=await(await old.api.submit(request())).completion;
    assert.equal(lost.status,'waiting');await old.api.close();
    await store.close();await store.open();
    const current=setup({store,idPrefix:'lookup-',maxInvocations:5,
      context:{controllerMaxBytes:32768,fetchMaxBytes:1048576},
      capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
      async lookupStatus(query){
        calls++;
        return {dispatchCertainty:'sent',outcome:outcome(query.attemptId,{terminal,effect,
          diagnostics:count?[{code:'PROVIDER_DISCONNECTED',ref:'native-output-0'}]:[],
          outputRefs:Array.from({length:count},(_,i)=>({ref:'native-output-'+i,source:'provider_reported',kind:'output'}))})};
      },
      async respond(inv){
        invocation=inv;snapshot=accepted(await current.api.inspect(inv.operationId));
        const status=operationHistory(snapshot).find(i=>i.ref.startsWith('attempt-status:'));
        if(terminal==='unknown'){
          // Existing lookup contract treats an unknown terminal as unresolved.
          assert.equal(status,undefined);
          assert.equal(host(inv).unresolvedAttempts.find(i=>i.attemptId===lost.attempts.at(-1).attemptId).statusLookup,'unresolved');
        }else{
          const fetched=await inv.contextAccess.fetch(status.ref);
          assert.equal(fetched.kind,'available');original=fetched.item;
          assert.equal(original.completeness,'complete');
          assert.equal(original.value.outcome.outputRefs.length,count);
          preview=inv.context.find(i=>i.ref===status.ref);
        }
        assert.equal(inv.context.find(i=>i.ref===priorRef)?.value,'Prior ordinary report');
        return final(inv);
      }});
    try{
      const state=await(await current.api.resume(lost.operationId,{requestId:'lookup-followup',text:'Continue'})).completion;
      assertFinished(current,state);assert.equal(calls,1);
      assert.equal(old.invocations.length,2);
      assert.equal(current.invocations.length,1);
      assert.equal(current.invocations[0].kind,'controller');
      await current.api.close();await store.close();await store.open();
      const reopened=accepted(await store.load(state.operationId));
      assert.deepEqual(reopened,accepted(state));
      if(original)assert.deepEqual(exact(reopened,original.ref),original);
      return {snapshot,invocation,original,preview,priorRef,count};
    }finally{await current.api.close();}
  }finally{await old.api.close();await store.close();}
}
