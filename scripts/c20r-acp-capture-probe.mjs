import assert from 'node:assert/strict';
import { readFile, access, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createActivityStream } from '../src/application/activity.js';
import { fileURLToPath } from 'node:url';
import { createAcpProvider, createAuthorityGrant, createPermissionBroker } from '../src/main/index.js';
import { withOwnedRun } from './owned-run.mjs';
import { opaqueDetails } from '../tests/fixtures/opaque-permission.js';
import { permissionDetailsForWire } from '../src/application/configuration/permissions.js';

assert.equal(typeof global.gc,'function','run with --expose-gc');
const profile={providerId:'acp',profileId:'primary',model:'fixture'};
const fixture=fileURLToPath(new URL('../tests/fixtures/acp-contract-agent.js',import.meta.url));
const answer='# Result\nПроверка 🧪\n{"value":"a\\b"}';
const results=[];
for(const mib of [1,4,16]){
  await withOwnedRun('C20R-capture-'+mib,async cwd=>{
    global.gc();
    const baseline=process.memoryUsage().heapUsed;
    const provider=createAcpProvider({providerId:'acp',defaultCwd:cwd,
      configuration:{adapter:'acp',launch:{command:process.execPath,args:[fixture,'c20r-scale-'+mib]}}});
    const signal=new AbortController().signal;
    const session=await provider.open(profile,signal);
    const observations=[];
    let toolEventBytes=0,toolEvents=0,peakHeap=baseline;
    const start=performance.now();
    let result;
    try{
      result=await provider.invoke(session,{attemptId:'scale',operationId:'scale',actionId:'worker',kind:'delegate',
        profile,objective:'fixture',instructions:[],context:[],userConstraints:[],authorityRef:'grant',
        workspaceContext:{cwd},timeoutMs:null,signal},o=>{observations.push(o);return o.ref;},event=>{
        if(event.kind==='tool'){
          toolEventBytes+=Buffer.byteLength(JSON.stringify(event.payload));
          if(++toolEvents%64===0)peakHeap=Math.max(peakHeap,process.memoryUsage().heapUsed);
        }
      });
      assert.equal(result.outcome.terminal,'completed');
      assert.equal(result.output,answer);
      assert.equal(observations.find(o=>o.ref===result.outputObservationRef)?.value,answer);
    }finally{await provider.close(session);}
    const wallMs=performance.now()-start;
    const stop=observations.find(o=>o.ref==='acp-stop').value;
    assert.equal(stop.historyTruncated,true);
    assert.equal(stop.resultTruncated,false);
    assert.ok(stop.historyBytes<=1024*1024);
    assert.equal(stop.resultBytes,Buffer.byteLength(answer));
    assert.ok(stop.toolIdentityBytes<=1024*1024);
    const retainedObservationBytes=Buffer.byteLength(JSON.stringify(observations));
    peakHeap=Math.max(peakHeap,process.memoryUsage().heapUsed);
    global.gc();
    const retainedHeapDelta=process.memoryUsage().heapUsed-baseline;
    const acceptedObservations=observations.length;
    observations.length=0;
    result=undefined;
    global.gc();
    results.push({mib,toolEventBytes,toolEvents,acceptedObservations,retainedObservationBytes,
      historyBytes:stop.historyBytes,historyOmittedEvents:stop.historyOmittedEvents,
      resultBytes:stop.resultBytes,toolIdentityBytes:stop.toolIdentityBytes,
      sampledPeakHeapDelta:peakHeap-baseline,retainedHeapDelta,
      releasedHeapDelta:process.memoryUsage().heapUsed-baseline,wallMs});
  });
}
console.log('C20R_ACP_CAPTURE '+JSON.stringify({node:process.version,
  scope:'actual ACP SDK subprocess; tool update JSON bytes excluding transport envelopes, sampled main-process heap with observer-retained payloads and Activity clone/serialization; not peak RSS or native-model latency',results}));

await withOwnedRun('C20R-many-text-chunks',async cwd=>{
  const provider=createAcpProvider({providerId:'acp',defaultCwd:cwd,
    configuration:{adapter:'acp',launch:{command:process.execPath,args:[fixture,'c20r-many-chunks']}}});
  const signal=new AbortController().signal,session=await provider.open(profile,signal),observations=[];
  const start=performance.now();
  try{
    const result=await provider.invoke(session,{attemptId:'chunks',operationId:'chunks',actionId:'worker',kind:'delegate',
      profile,objective:'fixture',instructions:[],context:[],userConstraints:[],authorityRef:'grant',
      workspaceContext:{cwd},timeoutMs:null,signal},o=>{observations.push(o);return o.ref;});
    assert.equal(result.outcome.terminal,'completed');
    assert.equal(result.output,'abcdefghij'.repeat(50000));
    assert.equal(observations.find(o=>o.ref===result.outputObservationRef)?.value,result.output);
    const stop=observations.find(o=>o.ref==='acp-stop').value;
    assert.equal(stop.resultBytes,500000);
    assert.equal(stop.historyTruncated,true);
    assert.equal(stop.resultTruncated,false);
    console.log('C20R_ACP_CHUNKS '+JSON.stringify({chunks:50000,resultBytes:stop.resultBytes,wallMs:performance.now()-start,
      scope:'actual ACP SDK fixture; no model latency'}));
  }finally{await provider.close(session);}
});

// C25: single/multiple SDK frames above the old receive override, with the
// actual application activity stream, scoped consumers, concurrency and abort.
// Encoded fixture frame sizes exclude LF; a cancelled frame may be only partly sent.
// Sampling covers the main Node process, not the native subprocess, and is not
// a true peak, an allocator/RSS release guarantee or a model-latency benchmark.
const c25Results=[];
for(const [scenario,subscribed,concurrency] of [
  ['c25-large-notification',false,1],['c25-large-series',false,1],
  ['c25-large-series',true,1],['c25-large-series',true,2],['c25-cancel-receive',true,1],
  ['c25-r-frame-16',false,1],['c25-r-frame-30',false,1],['c25-r-frame-30',true,1],['c25-r-frame-16',true,5],
]){
  global.gc();
  const baseline=process.memoryUsage();
  let peakHeap=baseline.heapUsed,peakRss=baseline.rss;
  const sample=()=>{const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);};
  const timer=setInterval(sample,5);
  const started=performance.now();
  const stream=createActivityStream();
  const provider=createAcpProvider({providerId:'acp',configuration:{adapter:'acp',launch:{command:process.execPath,args:[fixture,scenario]}}});
  const rows=[];
  try{
    await Promise.all(Array.from({length:concurrency},(_,index)=>withOwnedRun('C25-probe-'+index,async cwd=>{
      const attemptId='c25-'+index,operationId='probe-'+index;
      const signal=new AbortController();
      const session=await provider.open(profile,signal.signal);
      const observations=[];
      let delivered=0,dropped=0;
      const subscription=subscribed?stream.subscribe({operationId},notice=>{
        if(notice.kind==='gap')dropped+=notice.droppedCount;
        else delivered++;
        sample();
      }):undefined;
      const activity=stream.bind({operationId,attemptId,profileId:'primary',providerId:'acp'},()=>!signal.signal.aborted);
      try{
        const completion=provider.invoke(session,{attemptId,operationId,actionId:'worker',kind:'delegate',profile,
          objective:'fixture',instructions:[],context:[],userConstraints:[],authorityRef:'grant',workspaceContext:{cwd},
          timeoutMs:null,signal:signal.signal},o=>{observations.push(o);sample();return o.ref;},activity);
        if(scenario==='c25-cancel-receive'){
          for(let i=0;;i++){
            try{await access(join(cwd,'c25-half.ready'));break;}
            catch(error){if(error.code!=='ENOENT'||i>=400)throw error;await sleep(10);}
          }
          signal.abort('user');
        }
        const result=await completion;
        if(scenario==='c25-cancel-receive')assert.equal(result.outcome.diagnostics[0]?.code,'CANCELLED');
        else{
          assert.equal(result.outcome.terminal,'completed');
          assert.equal(result.output,'native work completed');
          const stop=observations.find(o=>o.ref==='acp-stop').value;
          assert.equal(stop.historyTruncated,true);
          assert.equal(stop.resultTruncated,false);
          assert.ok(stop.historyBytes<=1024*1024);
          assert.ok(stop.toolIdentityBytes<=1024*1024);
        }
        const unconfirmed=await subscription?.finish()??0;
        const encodedFrameBytes=(await readFile(join(cwd,'c25-frame-log'),'utf8')).trim().split('\n').map(Number);
        assert.equal(encodedFrameBytes.length,scenario==='c25-large-series'?8:1);
        assert.ok(encodedFrameBytes.every(bytes=>bytes>1024*1024));
        if(subscribed&&scenario!=='c25-cancel-receive')assert.ok(dropped>0);
        rows.push({encodedFrameBytes,terminal:result.outcome.terminal,delivered,dropped,unconfirmed,
          retainedObservationBytes:Buffer.byteLength(JSON.stringify(observations)),
          outcomeBytes:Buffer.byteLength(JSON.stringify(result)),stop:observations.find(o=>o.ref==='acp-stop')?.value});
      }finally{subscription?.();await provider.close(session);}
    })));
  }finally{clearInterval(timer);stream.close();}
  sample();
  const wallMs=performance.now()-started;
  global.gc();
  const released=process.memoryUsage();
  c25Results.push({scenario,subscribed,concurrency,rows,wallMs,
    sampledPeakHeapDelta:peakHeap-baseline.heapUsed,sampledPeakRssDelta:peakRss-baseline.rss,
    postCleanupGcHeapDelta:released.heapUsed-baseline.heapUsed,postCleanupGcRssDelta:released.rss-baseline.rss});
}
console.log('C25_ACP_RESOURCES '+JSON.stringify({node:process.version,scope:'actual ACP SDK subprocess; encoded frame bytes excluding LF; main-process sampled heap/RSS, post-cleanup GC, not native LLM or true peak',results:c25Results}));


// Compare settled permission retention at a boundary confirmed by the native
// fixture (after it has received the user's answer, before the next request).
// Consumer retains only size/count; GC samples do not imply an RSS release SLA.
const permissionRows=[];
for(const scenario of ['c25-r-permission-small','c25-r-permission-large']){
  await withOwnedRun(scenario,async cwd=>{
    global.gc();
    const baseline=process.memoryUsage(),start=performance.now();
    let peakHeap=baseline.heapUsed,peakRss=baseline.rss;
    const sample=()=>{const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);};
    const timer=setInterval(sample,5);
    const signal=new AbortController();
    const authority=createAuthorityGrant({reference:'grant',origin:'user',profileIds:['primary']});
    const internalBytes=[],settledHeap=[],settledRss=[];
    let next=0;
    const broker=createPermissionBroker({authority,ids:{newId:()=> 'permission-'+ ++next},
      async handleRequest(request){
        const details=request.action?.details;
        internalBytes.push(Buffer.byteLength(typeof details==='string'?details:JSON.stringify(details)));
        sample();
        return {kind:'selected',option:'deny'};
      }});
    const permissions=broker.bind({attemptId:'permissions',authorityRef:'grant',profileId:'primary',signal:signal.signal});
    const provider=createAcpProvider({providerId:'acp',configuration:{adapter:'acp',launch:{command:process.execPath,args:[fixture,scenario]}}});
    const session=await provider.open(profile,signal.signal),observations=[];
    let result;
    try{
      const completion=provider.invoke(session,{attemptId:'permissions',operationId:'permissions',actionId:'worker',kind:'delegate',
        profile,objective:'fixture',instructions:[],context:[],userConstraints:[],authorityRef:'grant',workspaceContext:{cwd},
        timeoutMs:null,signal:signal.signal,permissions},o=>{observations.push(o);return o.ref;});
      for(let i=0;i<6;i++){
        for(let poll=0;;poll++){
          try{await access(join(cwd,'c25r-permission-'+i+'.ready'));break;}
          catch(error){if(error.code!=='ENOENT'||poll>=1000)throw error;await sleep(10);}
        }
        global.gc();
        const m=process.memoryUsage();
        settledHeap.push(m.heapUsed-baseline.heapUsed);settledRss.push(m.rss-baseline.rss);
        await writeFile(join(cwd,'c25r-permission-'+i+'.release'),'');
      }
      result=await completion;
      assert.equal(result.outcome.terminal,'completed');
      assert.equal(result.output,'native work completed');
      assert.equal(internalBytes.length,6);
      const encodedFrameBytes=scenario.endsWith('large')?(await readFile(join(cwd,'c25-frame-log'),'utf8')).trim().split('\n').map(Number):[];
      global.gc();
      const beforeClose=process.memoryUsage();
      permissions.close();
      await provider.close(session);
      global.gc();
      const afterClose=process.memoryUsage();
      permissionRows.push({scenario,internalBytes,encodedFrameBytes,settledHeap,settledRss,
        sampledPeakHeapDelta:peakHeap-baseline.heapUsed,sampledPeakRssDelta:peakRss-baseline.rss,
        beforeCloseHeapDelta:beforeClose.heapUsed-baseline.heapUsed,afterCloseHeapDelta:afterClose.heapUsed-baseline.heapUsed,
        afterCloseRssDelta:afterClose.rss-baseline.rss,retainedObservationBytes:Buffer.byteLength(JSON.stringify(observations)),
        wallMs:performance.now()-start});
    }finally{clearInterval(timer);permissions.close();signal.abort();await provider.close(session);}
  });
}
console.log('C25R_PERMISSION_RESOURCES '+JSON.stringify({node:process.version,scope:'actual ACP SDK subprocess and PermissionBroker; main-process sampled heap/RSS; forced GC after native receipt; consumer keeps only size/count',results:permissionRows}));


await withOwnedRun('C25R-pending-permissions',async cwd=>{
  global.gc();
  const baseline=process.memoryUsage(),start=performance.now();
  let peakHeap=baseline.heapUsed,peakRss=baseline.rss;
  const sample=()=>{const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);};
  const timer=setInterval(sample,5);
  const stop=new AbortController(),entered=Promise.withResolvers();
  let pending=0,next=0;
  const authority=createAuthorityGrant({reference:'grant',origin:'user',profileIds:['primary']});
  const broker=createPermissionBroker({authority,ids:{newId:()=> 'pending-'+ ++next},
    async handleRequest(_request,signal){
      sample();if(++pending===2)entered.resolve();
      if(!signal.aborted)await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      pending--;
      return {kind:'cancelled'};
    }});
  const permissions=broker.bind({attemptId:'pending',authorityRef:'grant',profileId:'primary',signal:stop.signal});
  const provider=createAcpProvider({providerId:'acp',configuration:{adapter:'acp',launch:{command:process.execPath,args:[fixture,'c25-r-permission-pending']}}});
  const session=await provider.open(profile,stop.signal),observations=[];
  try{
    const completion=provider.invoke(session,{attemptId:'pending',operationId:'pending',actionId:'worker',kind:'delegate',
      profile,objective:'fixture',instructions:[],context:[],userConstraints:[],authorityRef:'grant',
      workspaceContext:{cwd},timeoutMs:null,signal:stop.signal,permissions},o=>{observations.push(o);return o.ref;});
    const timeout=setTimeout(()=>entered.reject(new Error('pending permissions fixture did not enter')),10000);
    try{await entered.promise;}finally{clearTimeout(timeout);}
    global.gc();const active=process.memoryUsage();
    stop.abort('user');
    const result=await completion;
    assert.equal(result.outcome.diagnostics[0]?.code,'CANCELLED');
    await provider.close(session);
    assert.equal(pending,0);
    global.gc();const after=process.memoryUsage();
    console.log('C25R_PENDING_RESOURCES '+JSON.stringify({node:process.version,pendingRequests:2,
      encodedFrameBytes:(await readFile(join(cwd,'c25-frame-log'),'utf8')).trim().split('\n').map(Number),
      activeHeapDelta:active.heapUsed-baseline.heapUsed,activeRssDelta:active.rss-baseline.rss,
      sampledPeakHeapDelta:peakHeap-baseline.heapUsed,sampledPeakRssDelta:peakRss-baseline.rss,
      afterCleanupHeapDelta:after.heapUsed-baseline.heapUsed,afterCleanupRssDelta:after.rss-baseline.rss,
      wallMs:performance.now()-start,terminal:result.outcome.terminal}));
  }finally{clearInterval(timer);stop.abort();permissions.close();await provider.close(session);}
});


// Direct broker resource sample supplements actual native large/pending probes.
// The consumer retains only counts; measure wire projection separately.
for(const [shape,depth] of [['mixed',3000],['wide',100000]]){
  global.gc();
  const baseline=process.memoryUsage(),start=performance.now(),settledHeap=[],settledRss=[],wireMs=[];
  let next=0,bytes=0,peakHeap=baseline.heapUsed,peakRss=baseline.rss;
  const authority=createAuthorityGrant({reference:'grant',origin:'user',profileIds:['primary']});
  const broker=createPermissionBroker({authority,ids:{newId:()=> 'opaque-'+ ++next},
    async handleRequest(request){
      const started=performance.now();
      const details=permissionDetailsForWire(request.action.details);
      bytes+=Buffer.byteLength(JSON.stringify(details));
      wireMs.push(performance.now()-started);
      const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);
      return {kind:'selected',option:'deny'};
    }});
  const bound=broker.bind({attemptId:'opaque',authorityRef:'grant',profileId:'primary',signal:new AbortController().signal});
  try{
    for(let i=0;i<6;i++){
      const request={providerRequestId:'opaque-'+i,resource:'tool',options:[{id:'deny',kind:'deny'}],
        action:{source:'provider_reported',details:{rawInput:opaqueDetails(shape,depth)}}};
      assert.deepEqual(await bound.request(request),{kind:'selected',option:'deny'});
      assert.deepEqual(await bound.request(request),{kind:'selected',option:'deny'});
      // Drop the input before sampling the settled broker state.
      request.action.details=undefined;
      global.gc();const m=process.memoryUsage();settledHeap.push(m.heapUsed-baseline.heapUsed);settledRss.push(m.rss-baseline.rss);
    }
    assert.equal(next,6);
    bound.close();global.gc();const after=process.memoryUsage();
    console.log('C25R2_OPAQUE_RESOURCES '+JSON.stringify({node:process.version,shape,depth,bytes,wireMs,settledHeap,settledRss,
      sampledPeakHeapDelta:peakHeap-baseline.heapUsed,sampledPeakRssDelta:peakRss-baseline.rss,
      afterCloseHeapDelta:after.heapUsed-baseline.heapUsed,afterCloseRssDelta:after.rss-baseline.rss,wallMs:performance.now()-start}));
  }finally{bound.close();}
}
