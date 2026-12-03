import assert from 'node:assert/strict';
import { createAuthorityGrant, createOrchestrator, resourceSnapshot } from '../src/main/index.js';
import { encodeSnapshot } from '../src/core/snapshot.js';
import { createLocalStateStore } from '../src/adapters/state/local-store.js';
import { final, setup } from '../tests/fixtures/application.js';
import { createOperationStateStore } from '../src/adapters/state/operation-store.js';
import { readdir, stat } from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { request } from '../tests/fixtures/core.js';
import { withOwnedRun } from './owned-run.mjs';

assert.equal(typeof global.gc,'function','run with --expose-gc');
const profile={profileId:'primary',providerId:'fixture',model:'fixture'};
const results=[];
for(const count of [45,90,120]){
  await withOwnedRun('C20-scale-'+count,async directory=>{
    global.gc();
    const heapBefore=process.memoryUsage().heapUsed;
    const store=createLocalStateStore(directory);
    await store.open();
    let commits=0,commitMs=0,calls=0,contextBytes=0,maxContextBytes=0,diagnostics=0,diagnosticBytes=0,sequence=0;
    const api=createOrchestrator({
      store:{...store,async commit(id,revision,next){
        const start=performance.now();
        try{return await store.commit(id,revision,next);}
        finally{commits++;commitMs+=performance.now()-start;}
      }},
      profile,authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:[profile.profileId]}),
      configurationRef:'test-config',clock:{now:Date.now,monotonicNow:()=>performance.now()},
      ids:{newId:()=> 'scale-'+ ++sequence},limits:{maxInvocations:null,maxConcurrentInvocations:5},
      invocationTimeoutMs:null,
      catalog:{async list(){return [{kind:'profile',value:profile}];},async resolve(){}},
      provider:{
        async describe(){return {providerId:profile.providerId,maxConcurrency:5,capabilities:{}};},
        async open(){return {sessionId:'session-'+sequence};},
        async invoke(session,invocation,observe){
          calls++;
          assert.equal(invocation.timeoutMs,null);
          const bytes=Buffer.byteLength(JSON.stringify(invocation.context));
          contextBytes+=bytes;maxContextBytes=Math.max(maxContextBytes,bytes);
          observe({ref:'tool-'+calls,sourceId:'call-'+calls,kind:'provider_tool',completeness:'complete',value:'evidence '+calls+' '+ 'x'.repeat(256)});
          return final(invocation,calls<count?{finalAssessment:undefined,nextController:{continue:true}}:{});
        },
        async cancel(){},async close(){},
      },
      diagnostics:{emit(event){diagnostics++;diagnosticBytes+=Buffer.byteLength(JSON.stringify(event));},flush(){}},
    });
    const start=performance.now();
    let state;
    try{
      state=await(await api.submit(request())).completion;
      assert.equal(state.status,'finished');
      assert.equal(calls,count);
      assert.equal(resourceSnapshot(state).charged,count);
      assert.equal(resourceSnapshot(state).remaining,null);
    }finally{try{await api.close();}finally{await store.close();}}
    const wallMs=performance.now()-start;
    const snapshot=encodeSnapshot(state);
    const retained=state.events.flatMap(e=>e.observations??[]);
    assert.equal(retained.filter(o=>o.providerRef?.startsWith('tool-')).length,count);
    global.gc();
    const heapDeltaBytes=process.memoryUsage().heapUsed-heapBefore;
    const reopened=createLocalStateStore(directory);
    await reopened.open();
    try{
      const restored=await reopened.load(state.operationId);
      assert.equal(encodeSnapshot(restored),snapshot);
      assert.equal(resourceSnapshot(restored).remaining,null);
    }finally{await reopened.close();}
    results.push({calls,commits,commitMs,wallMs,snapshotBytes:Buffer.byteLength(snapshot),
      events:state.events.length,observations:retained.length,contextBytes,maxContextBytes,
      diagnostics,diagnosticBytes,heapDeltaBytes});
  });
}
console.log('C20_SCALE '+JSON.stringify({node:process.version,scope:'real local-store commits/reopen, deterministic ProviderPort, no model/transport latency; heap includes retained final state, serialized snapshot and probe references; not a constant-memory guarantee',results}));

 // C30: compare the same deterministic workload with the old and new storage
 // mechanisms. This is not a native-provider or whole historical-binary benchmark.
 const scopedResults=[];
 let reference;
 for(const [layout,createStore] of [['legacy',createLocalStateStore],['operation',createOperationStateStore]]){
   await withOwnedRun('C30-scale-'+layout,async directory=>{
     const fd=()=>readdir('/proc/self/fd').then(entries=>entries.length,()=>null);
     global.gc();
     const before=process.memoryUsage().heapUsed,fdBefore=await fd();
     let openMs=0,admissionMs=0,continuationAdmissionMs=0,commitMs=0,commits=0,captureMs=0,closeMs=0,readMs=0;
     const open=async()=>{const store=createStore(directory),start=performance.now();await store.open();openMs+=performance.now()-start;return store;};
     const close=async store=>{const start=performance.now();await store.close();closeMs+=performance.now()-start;};
     let store=await open(), ref, retrieved;
     const capture=Buffer.from('x'.repeat(4096));
     const fixture=setup({store:{...store,async commit(id,revision,next,payloads){
       const start=performance.now();try{return await store.commit(id,revision,next,payloads);}finally{commits++;commitMs+=performance.now()-start;}
     }},idPrefix:'c30-probe-',now:()=>100,async respond(invocation,call){
       if(call===17){
         const start=performance.now();retrieved=await invocation.contextAccess.fetch(ref);readMs+=performance.now()-start;
       }else{
         const start=performance.now();ref=await invocation.contextAccess.captureArtifact(capture);captureMs+=performance.now()-start;
       }
       return final(invocation);
     }});
     let state;
     try{
       for(let i=0;i<16;i++){
         const start=performance.now();
         const submission=await fixture.api.submit(request({requestId:'sample-'+i,text:'capture'}));
         admissionMs+=performance.now()-start;state=await submission.completion;
         assert.equal(state.status,'finished');
       }
       const continuationStart=performance.now();
       const continuation=await fixture.api.resume(state.operationId,{requestId:'follow',text:'retrieve'});
       continuationAdmissionMs=performance.now()-continuationStart;
       state=await continuation.completion;
       assert.equal(state.status,'finished');
       assert.ok(retrieved&&retrieved.kind!=='unavailable');
       const comparison={contexts:fixture.invocations.map(item=>item.context),snapshot:encodeSnapshot(state),retrieved};
       if(reference)assert.deepEqual(comparison,reference,'storage layout must not alter model-facing context or exact retrieval');
       else reference=comparison;
       const fdActive=await fd();
       await fixture.api.close();await close(store);
       for(let i=0;i<3;i++){store=await open();assert.equal(encodeSnapshot(await store.load(state.operationId)),comparison.snapshot);await close(store);}
       const fdAfter=await fd();
       global.gc();
       const entries=await readdir(directory,{recursive:true});
       const sizes=await Promise.all(entries.map(path=>stat(join(directory,path))));
       scopedResults.push({layout,operations:16,invocations:fixture.invocations.length,commits,openMs,admissionMs,continuationAdmissionMs,commitMs,captureMs,readMs,closeMs,
         fdBefore,fdActive,fdAfter,heapDeltaBytes:process.memoryUsage().heapUsed-before,files:sizes.filter(item=>item.isFile()).length,
         fileBytes:sizes.filter(item=>item.isFile()).reduce((sum,item)=>sum+item.size,0)});
       if(layout==='legacy'){
         let reads=0,bytes=0;
         const reader=createLocalStateStore(directory,{...fs,async readFile(...args){const result=await fs.readFile(...args);reads++;bytes+=result.byteLength;return result;}},true);
         await reader.open();
         try{
           const measures=[];
           for(const [kind,id] of [['full',undefined],['matched','sample-15'],['absent','not-accepted']]){
             reads=0;bytes=0;const start=performance.now();
             const found=await reader.list(id);
             measures.push({kind,reads,bytes,ms:performance.now()-start,entries:found.length});
             if(kind==='full')assert.equal(found.length,16);
             if(kind==='matched'){assert.equal(found.length,1);assert.equal(encodeSnapshot(found[0]),encodeSnapshot(state));}
             if(kind==='absent')assert.deepEqual(found,[]);
           }
           console.log('C30R_LEGACY_LOOKUP '+JSON.stringify({operations:16,measures,scope:'same legacy snapshots; actual readFile calls and bytes; filename filtering only, no timing threshold'}));
         }finally{await reader.close();}
       }
     }finally{await fixture.api.close();await store.close();}
   });
 }
 console.log('C30_SCOPE '+JSON.stringify({node:process.version,scope:'same deterministic workload; 16 saved Operations, one follow-up, exact context/retrieval/snapshot comparison; 4 open/close cycles; retained fixture objects and comparison included in heap; file bytes not physical allocation; no native inference',results:scopedResults}));


// C30-R2 P2.5: actual file reads at the existing scoped/historical adapter
// boundaries. No new runtime metrics or cross-Operation cache.
await withOwnedRun('C30R2-artifact-ranges',async directory=>{
  const {default:fsBuiltin}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const size=4*1024*1024,chunk=256*1024,bytes=Buffer.alloc(size,0x5a);
  const old=createLocalStateStore(directory);await old.open();
  const legacy=setup({store:old,idPrefix:'range-old-'});
  const historical=await(await legacy.api.submit(request({requestId:'historical'}))).completion;
  const legacyRef=await old.writeArtifact(bytes,size);
  await legacy.api.close();await old.close();
  const owner=createOperationStateStore(directory),peer=createOperationStateStore(directory);
  await Promise.all([owner.open(),peer.open()]);
  const current=setup({store:owner,idPrefix:'range-current-'});
  const saved=await(await current.api.submit(request({requestId:'current'}))).completion;
  await owner.acquireOperation(saved.operationId);
  const ref=await owner.writeArtifact(bytes,size,saved.operationId);
  assert.deepEqual(ref,legacyRef);
  const originalOpen=fsBuiltin.promises.open,originalReadFile=fsBuiltin.promises.readFile;
  let artifactBytes=0,fullReads=0,snapshotBytes=0,snapshotReads=0;
  fsBuiltin.promises.open=async(path,...args)=>{
    const handle=await originalOpen(path,...args);
    if(typeof path==='string'&&path.endsWith('.blob')&&args[0]==='r'){
      const read=handle.read.bind(handle);let count=0;
      handle.read=async(...params)=>{
        const result=await read(...params);artifactBytes+=result.bytesRead;count+=result.bytesRead;
        if(result.bytesRead&&count===size)fullReads++;
        return result;
      };
    }
    return handle;
  };
  fsBuiltin.promises.readFile=async(path,...args)=>{
    const result=await originalReadFile(path,...args);
    if(typeof path==='string'&&path.endsWith('.json')){snapshotReads++;snapshotBytes+=Buffer.byteLength(result);}
    return result;
  };
  syncBuiltinESMExports();
  try{
    const results=[];
    for(const [layout,store,operationId] of [['owned',owner,saved.operationId],['foreign',peer,saved.operationId],['historical',peer,historical.operationId]]){
      artifactBytes=fullReads=snapshotBytes=snapshotReads=0;
      const start=performance.now();
      for(let offset=0;offset<size;offset+=chunk){
        const result=await store.readArtifactSlice(ref,offset,chunk,operationId);
        assert.equal(result.kind,'available');
        assert.deepEqual(Buffer.from(result.bytes),bytes.subarray(offset,offset+chunk));
      }
      results.push({layout,requests:size/chunk,returnedBytes:size,artifactBytes,fullReads,snapshotReads,snapshotBytes,ms:performance.now()-start});
    }
    console.log('C30R2_ARTIFACT_RANGES '+JSON.stringify({artifactBytes:size,rangeBytes:chunk,results,scope:'actual adapter reads; full verified artifact loads counted at FileHandle.read; warm OS cache not physical disk I/O; no threshold'}));
  }finally{
    fsBuiltin.promises.open=originalOpen;fsBuiltin.promises.readFile=originalReadFile;syncBuiltinESMExports();
    await owner.releaseOperation(saved.operationId);await current.api.close();await Promise.all([owner.close(),peer.close()]);
  }
});
