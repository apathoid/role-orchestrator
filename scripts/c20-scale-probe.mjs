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
import { withOwnedRun, installHistoricalDependencies } from './owned-run.mjs';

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


// C30-R4/R5: exact pre-R4 and reviewed R4 ACP Hosts versus current, using each
// revision's locked SDK, the same current Store, client and deterministic ProviderPort.
await withOwnedRun('C30R4-session-comparison',async directory=>{
  const {execFileSync}=await import('node:child_process');
  const {pathToFileURL,fileURLToPath}=await import('node:url');
  const {dirname}=await import('node:path');
  const {default:builtin}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const {client,methods,ndJsonStream,PROTOCOL_VERSION}=await import('@agentclientprotocol/sdk');
  const {serveAcp}=await import('../src/hosts/acp.js');
  const baseline='74d71b84996b51a7a2c099aaa0d5c10da2766627';
  const reviewed='54709e364f35466080984e1b47a2e7772795738c';
  const root=dirname(dirname(fileURLToPath(import.meta.url)));
  const sdk={current:JSON.parse(await fs.readFile(join(root,'node_modules/@agentclientprotocol/sdk/package.json'),'utf8')).version};
  sdk.client=sdk.current;
  const archiveHost=async(label,sha)=>{
    const old=join(directory,label);await fs.mkdir(old);
    execFileSync('tar',['-xf','-','-C',old],{input:execFileSync('git',['archive',sha],{maxBuffer:64*1024*1024})});
    sdk[label]=await installHistoricalDependencies(old);
    return (await import(pathToFileURL(join(old,'src/hosts/acp.js')).href)).serveAcp;
  };
  const previous=await archiveHost('baseline-source',baseline),r4=await archiveHost('reviewed-source',reviewed);
  const a=methods.agent,c=methods.client,rows=[];
  const implementations=[['baseline',previous],['reviewed',r4],['current',serveAcp]];
  for(let round=0;round<5;round++)for(const [layout,serve] of (round%2===0?implementations:[...implementations].reverse())){
    const state=join(directory,layout+'-'+round),store=createOperationStateStore(state);await store.open();
    const fixture=setup({store,idPrefix:layout+'-',maxInvocations:8});
    const settings=async(_workspace,selected,overrides={})=>({controllerProfile:{current:selected??'primary',options:[{id:'primary',name:'Primary'}]},reasoningEffort:{current:overrides.reasoningEffort??'low',options:[{id:'low',name:'Low'},{id:'high',name:'High'}]},overrides});
    let advertise=false;
    const api={...fixture.api,ownsOperation:store.ownsOperation,configurationRef:'test-config',settings,async skills(){return {commands:advertise?[{name:'fixture',description:'Fixture'}]:[]};}};
    const connect=async()=>{
      let wire='';
      const decoder=new TextDecoder();
      const out=new TransformStream({transform(chunk,controller){wire+=decoder.decode(chunk,{stream:true});controller.enqueue(chunk);}}),input=new TransformStream();
      const host=serve(api,state,ndJsonStream(out.writable,input.readable));
      const advertisement=Promise.withResolvers();
      const remote=client().onNotification(c.session.update,({params})=>{if(params.update.sessionUpdate==='available_commands_update'&&params.update.availableCommands.length)advertisement.resolve(params);}).connect(ndJsonStream(input.writable,out.readable));
      await remote.agent.request(a.initialize,{protocolVersion:PROTOCOL_VERSION,clientCapabilities:{}});
      return {host,remote,advertisement:advertisement.promise,frames:()=>wire.split('\n').slice(0,-1).filter(Boolean).map(JSON.parse),async close(){remote.close();host.connection.close();await Promise.allSettled([remote.closed,host.connection.closed]);await host.drain();}};
    };
    const reads=builtin.promises.readFile,writes=builtin.promises.writeFile,renames=builtin.promises.rename,opens=builtin.promises.open;
    let phase='idle',row={round,layout,steps:{},publications:[],fdBefore:(await fs.readdir('/proc/self/fd')).length};
    const pending=new Map();
    const isJournal=path=>typeof path==='string'&&path.startsWith(join(state,'sessions-v2')+'/')&&path.endsWith('/journal.json');
    builtin.promises.readFile=async(path,...args)=>{const result=await reads(path,...args);if(isJournal(path)&&row.steps[phase]){row.steps[phase].reads++;row.steps[phase].readBytes+=Buffer.byteLength(result);}return result;};
    builtin.promises.writeFile=async(path,data,...args)=>{
      if(typeof path==='string'&&path.startsWith(join(state,'sessions-v2')+'/')&&path.includes('/journal.json.')&&row.steps[phase]){
        const record=JSON.parse(data),req=record.requests.at(-1);
        const kind=phase==='prompt'?(req?.responseEventId?'responseBoundary':req?.operationId?'membership':'pending'):phase;
        row.steps[phase].writes++;row.steps[phase].writeBytes+=Buffer.byteLength(data);
        pending.set(dirname(path),{kind,start:performance.now()});
      }
      return writes(path,data,...args);
    };
    builtin.promises.rename=async(from,to)=>{if(isJournal(to)&&row.steps[phase])row.steps[phase].renames++;return renames(from,to);};
    builtin.promises.open=async(path,...args)=>{
      const handle=await opens(path,...args);
      if(pending.has(path)){const sync=handle.sync.bind(handle);handle.sync=async()=>{
        await sync();const item=pending.get(path);
        if(item){row.publications.push({kind:item.kind,ms:performance.now()-item.start});pending.delete(path);}
      };}
      return handle;
    };
    syncBuiltinESMExports();
    const measure=async(label,fn)=>{phase=label;row.steps[label]={reads:0,readBytes:0,writes:0,writeBytes:0,renames:0};const start=performance.now();try{return await fn();}finally{row.steps[label].ms=performance.now()-start;phase='idle';}};
    let link,peer;
    try{
      link=await connect();
      const session=await measure('new',()=>link.remote.agent.request(a.session.new,{cwd:directory,mcpServers:[]}));
      row.fdIdle=(await fs.readdir('/proc/self/fd')).length;
      await measure('load',()=>link.remote.agent.request(a.session.load,{sessionId:session.sessionId,cwd:directory,mcpServers:[]}));
      await measure('settings',()=>link.remote.agent.request(a.session.setConfigOption,{sessionId:session.sessionId,configId:'reasoningEffort',value:'high'}));
      const result=await measure('prompt',()=>link.remote.agent.request(a.session.prompt,{sessionId:session.sessionId,prompt:[{type:'text',text:'fixture'}]}));
      assert.equal(result.stopReason,'end_turn');assert.equal(fixture.invocations.length,1);
      // Actual serialized NDJSON: reproduce the two reported native defects on
      // exact reviewed Host source, then verify the fixed Host. This does not
      // claim that a real graphical client has consumed the response.
      advertise=true;
      const fresh=await link.remote.agent.request(a.session.new,{cwd:directory,mcpServers:[]});
      const update=await link.advertisement;assert.equal(update.sessionId,fresh.sessionId);
      const frames=link.frames(),response=frames.findIndex(x=>x.result?.sessionId===fresh.sessionId);
      const advertisement=frames.findIndex(x=>x.method===c.session.update&&x.params?.sessionId===fresh.sessionId&&x.params.update.sessionUpdate==='available_commands_update');
      assert.ok(response>=0&&advertisement>=0);
      row.responseBeforeCommands=response<advertisement;
      assert.equal(row.responseBeforeCommands,layout!=='baseline');
      advertise=false;peer=await connect();
      try{await peer.remote.agent.request(a.session.load,{sessionId:session.sessionId,cwd:directory,mcpServers:[]});row.reloadWhileOpen='success';}
      catch(error){row.reloadWhileOpen='refused';assert.match(error.message,/already owned/);}
      assert.equal(row.reloadWhileOpen,layout==='baseline'?'refused':'success');
      assert.equal(fixture.invocations.length,1);
    }finally{
      await peer?.close();await link?.close();await fixture.api.close();await store.close();
      builtin.promises.readFile=reads;builtin.promises.writeFile=writes;builtin.promises.rename=renames;builtin.promises.open=opens;syncBuiltinESMExports();
      row.fdAfter=(await fs.readdir('/proc/self/fd')).length;rows.push(row);
    }
  }
  // Preserve every sample, including slow I/O, and report median/range.
  const stats=values=>{const sorted=[...values].sort((a,b)=>a-b);return {median:sorted[Math.floor(sorted.length/2)],min:sorted[0],max:sorted.at(-1)};};
  const summary=Object.fromEntries(implementations.map(([layout])=>{
    const samples=rows.filter(row=>row.layout===layout);
    return [layout,{
      steps:Object.fromEntries(['new','load','settings','prompt'].map(step=>[step,{ms:stats(samples.map(row=>row.steps[step].ms)),reads:stats(samples.map(row=>row.steps[step].reads)),writes:stats(samples.map(row=>row.steps[step].writes))}])),
      publications:Object.fromEntries(['pending','membership','responseBoundary'].map(kind=>[kind,stats(samples.map(row=>row.publications.find(item=>item.kind===kind).ms))])),
      fdIdle:stats(samples.map(row=>row.fdIdle)),fdAfter:stats(samples.map(row=>row.fdAfter)),
    }];
  }));
  console.log('C30R5_SESSION_COMPARISON '+JSON.stringify({baseline,reviewed,node:process.version,sdk,rows,summary,scope:'five interleaved triplets on same runner, separate equivalent Stores, revision-specific locked SDK NDJSON with common current client; timing includes SDK differences; publication time from actual temp write through directory sync; FD counts include process baseline; no performance threshold or real Zed claim'}));
});
