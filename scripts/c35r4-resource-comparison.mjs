import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import {mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import * as current from '../src/application/live-evidence.js';
import * as currentBridge from '../src/adapters/mcp-bridge.js';

// Pinned R4 review baseline: compare identical accepted records, queries,
// direction, full response serialization and explicit technical outcomes.
// This is an engineering benchmark, not a model inference/token measurement.
const baselineSha='8b0c742ac85615d4b3c5abbabdadc692495f93ef';
const cwd=process.cwd(),temporary=mkdtempSync(join(tmpdir(),'ro-c35r4-')),baseline=join(temporary,'baseline');
const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'});
const n=12000;
const records=()=>Array.from({length:n},(_,i)=>({
  ref:'evidence:r4-'+i,source:'provider_reported',completeness:'complete',
  provenance:{kind:'provider_tool',sourceId:'native',receivedAt:123},
  native:{nativeToolCallId:i===n-1?'rare':'shared',namespace:'one',kind:'read',
    title:'Read file',eventKind:'tool_call_update',status:'completed',contentKinds:['content']},
  value:'exact saved observation '+i,
}));
const percentile=(values,p)=>{const a=[...values].sort((a,b)=>a-b);return a[Math.floor((a.length-1)*p)]??0;};
const summarize=(samples)=>({
  calls:samples.length,reads:samples.reduce((a,x)=>a+x.reads,0),
  requestBytes:samples.reduce((a,x)=>a+x.requestBytes,0),
  responseBytes:samples.reduce((a,x)=>a+x.responseBytes,0),
  maxReads:Math.max(...samples.map(x=>x.reads)),
  medianMs:+percentile(samples.map(x=>x.ms),.5).toFixed(3),
  p95Ms:+percentile(samples.map(x=>x.ms),.95).toFixed(3),
  maxMs:+Math.max(...samples.map(x=>x.ms)).toFixed(3),
  maxSetImmediateDelayMs:+Math.max(...samples.map(x=>x.delayMs)).toFixed(3),
  lastOutcomes:samples.map(x=>x.outcome).filter((x,i,a)=>a.indexOf(x)===i),
});
async function exercise(mod,bridgeMod){
  let reads=0;
  const source=records();
  const observations=new Proxy(source,{get(target,key,receiver){
    if(typeof key==='string'&&/^(0|[1-9][0-9]*)$/.test(key))reads++;
    return Reflect.get(target,key,receiver);
  }});
  globalThis.gc?.();
  const baselineHeap=process.memoryUsage().heapUsed,baselineRss=process.memoryUsage().rss;
  const port=mod.bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'r4-comparison',attemptId:'benchmark'});
  assert.equal(reads,0,'binding without retrieval must not access the collection');
  const measure=async args=>{
    reads=0;
    const requestBytes=Buffer.byteLength(JSON.stringify(args));
    const scheduled=performance.now();
    const delayed=new Promise(resolve=>setImmediate(()=>resolve(performance.now()-scheduled)));
    const start=performance.now();
    const page=port.list(args.cursor??0,{invocationScoped:true},args.query);
    const ms=performance.now()-start;
    const responseBytes=Buffer.byteLength(JSON.stringify(page));
    const touched=reads;
    const delayMs=await delayed;
    return {reads:touched,ms,delayMs,requestBytes,responseBytes,
      outcome:page.kind==='available'?'available':page.reason,
      page};
  };
  const phases={};
  phases.ordinary=[await measure({cursor:0})];
  phases.exactSparse=[];
  let cursor=0;
  const sparseQuery={nativeToolCallId:'rare',direction:'oldest'};
  do{
    const hit=await measure({cursor,query:sparseQuery});
    assert.equal(hit.page.kind,'available');
    phases.exactSparse.push(hit);
    cursor=hit.page.nextCursor;
    assert.ok(phases.exactSparse.length<=24);
  }while(cursor!==undefined);
  assert.deepEqual(phases.exactSparse.flatMap(x=>x.page.items.map(i=>i.ref)),['evidence:r4-11999']);
  phases.combined=[];
  cursor=0;
  const combined={...sparseQuery,titleContains:'Read',eventKind:'tool_call_update',
    contentKinds:['missing','content'],previewBytes:64};
  do{
    const hit=await measure({cursor,query:combined});
    assert.equal(hit.page.kind,'available');
    phases.combined.push(hit);
    cursor=hit.page.nextCursor;
    assert.ok(phases.combined.length<=24);
  }while(cursor!==undefined);
  assert.deepEqual(phases.combined.flatMap(x=>x.page.items.map(i=>i.ref)),['evidence:r4-11999']);
  phases.alternating=[];
  for(const anchor of Array.from({length:12},(_,i)=>i%2?'evidence:r4-11000':'evidence:r4-9000')){
    phases.alternating.push(await measure({query:{relatedTo:anchor,limit:1}}));
  }
  assert.ok(phases.alternating.every(x=>x.page.kind==='available'));
  phases.missing=[];
  for(let i=0;i<5;i++)phases.missing.push(await measure({query:{relatedTo:'evidence:not-found'}}));
  assert.ok(phases.missing.every(x=>x.outcome==='unknown_correlation'));
  source.push({...source[0],ref:'evidence:not-found'});
  phases.growth=[await measure({query:{relatedTo:'evidence:not-found',limit:1}})];
  assert.equal(phases.growth[0].page.kind,'available');
  const transportAbort=new AbortController();
  const bridge=await bridgeMod.startMcpBridge({signal:transportAbort.signal,
    evidenceAccess:port,nativeToolCallIdsScoped:true});
  const transport=[];
  try{
    for(const name of ['ordinary','combined','missing']){
      const query=name==='ordinary'?undefined:name==='combined'?combined:{relatedTo:'evidence:absent'};
      const args=query?{query}:{};
      const request=JSON.stringify({jsonrpc:'2.0',id:transport.length+1,method:'tools/call',
        params:{name:'evidence_list',arguments:args}});
      const start=performance.now();
      const response=await fetch(bridge.url,{method:'POST',
        headers:{'content-type':'application/json'},body:request});
      assert.equal(response.status,200);
      const raw=await response.text();
      const packet=JSON.parse(raw);
      const parsed=JSON.parse(packet.result.content[0].text);
      transport.push({name,kind:parsed.kind,reason:parsed.reason,
        requestBytes:Buffer.byteLength(request),responseBytes:Buffer.byteLength(raw),
        elapsedMs:+(performance.now()-start).toFixed(3)});
    }
  }finally{transportAbort.abort();bridge.close();}
  const report={};
  for(const [name,items] of Object.entries(phases))report[name]=summarize(items);
  return {report,transport,heapDelta:process.memoryUsage().heapUsed-baselineHeap,
    rssDelta:process.memoryUsage().rss-baselineRss,
    storeLoads:0,storeCommits:0,artifactReads:0,
    note:'This port benchmark does not instantiate a Store; these counts do not measure other product paths.'};
}
try{
  git('worktree','add','--detach',baseline,baselineSha);
  symlinkSync(join(cwd,'node_modules'),join(baseline,'node_modules'),'dir');
  const old=await import(pathToFileURL(join(baseline,'src/application/live-evidence.js')).href);
  const oldBridge=await import(pathToFileURL(join(baseline,'src/adapters/mcp-bridge.js')).href);
  const observations=[];
  for(const [phase,mod,bridge] of [['baseline',old,oldBridge],['candidate',current,currentBridge],
                                   ['candidate',current,currentBridge],['baseline',old,oldBridge]]){
    const value=await exercise(mod,bridge);
    observations.push({phase,value});
    console.log('C35R4_RESOURCE '+JSON.stringify({phase,...value}));
  }
  for(const key of ['ordinary','exactSparse','combined']){
    // Every ABBA run participates: both baselines are compared with both
    // candidates. Deterministic reads/calls/outcomes, not noisy timings.
    for(const b of observations.filter(x=>x.phase==='baseline')){
      for(const n of observations.filter(x=>x.phase==='candidate')){
        assert.equal(b.value.report[key].reads,n.value.report[key].reads,key+' must not transfer scan cost');
        assert.equal(b.value.report[key].calls,n.value.report[key].calls,key+' traversal calls preserved');
        assert.deepEqual(b.value.report[key].lastOutcomes,n.value.report[key].lastOutcomes);
      }
    }
  }
  const b=observations.filter(x=>x.phase==='baseline').map(x=>x.value.report);
  const c=observations.filter(x=>x.phase==='candidate').map(x=>x.value.report);
  assert.ok(c.every((x,i)=>x.alternating.reads<b[i].alternating.reads),'alternating canonical anchors avoid repeated scans');
  assert.ok(c.every((x,i)=>x.missing.reads<b[i].missing.reads),'negative prefix cache avoids repeated scans');
  assert.ok(c.every((x,i)=>x.growth.reads<=b[i].growth.reads),'append-only negative cache maintains progress');
  console.log('C35R4_VERDICT matched ABBA deterministic identities and outcomes PASS; latency, event-loop delay and memory are observed, not normative thresholds');
}finally{
  try{git('worktree','remove','--force',baseline);}catch{}
  rmSync(temporary,{recursive:true,force:true});
}
