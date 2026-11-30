import assert from 'node:assert/strict';
import { startMcpBridge } from '../src/adapters/mcp-bridge.js';
import { bindLiveEvidenceAccess } from '../src/application/live-evidence.js';
import { observation, receiveProviderObservation } from '../src/core/observation.js';
import { execFileSync } from 'node:child_process';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withOwnedRun, root } from './owned-run.mjs';
import { createOperation } from '../src/core/operation.js';
import { request, outcome } from '../tests/fixtures/core.js';

/**
 * Deterministic same-process measurement, not a real provider or a portable
 * resource benchmark. GC isolates retained JS heap from transient replies.
 */
if (typeof globalThis.gc !== 'function') throw Error('Run with node --expose-gc');

const stop=new AbortController();
let called=0;
const responsePayload='a'.repeat(8192);
const bridge=await startMcpBridge({
  signal:stop.signal,
  externalTools:{
    list:()=>[{id:'measure',description:'Fixture',effect:'write',inputSchema:{type:'object'}}],
    async call(){called++;return {status:'completed',effect:'possible',output:responsePayload};},
  },
});
const memory=()=>{ globalThis.gc();return process.memoryUsage().heapUsed; };
const measurements=[];
try{
  const baseline=memory();
  const request=async id=>{
    const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name:'measure',arguments:{}}})});
    assert.equal(response.status,200);
    const packet=await response.json();
    assert.equal(JSON.parse(packet.result.content[0].text).status,'completed');
  };
  for(let i=0;i<1000;i++){
    await request(i);
    if((i+1)%250===0)measurements.push({calls:i+1,heapBytes:memory()});
  }
  assert.equal(called,1000);
  const growth=measurements.at(-1).heapBytes-baseline;
  // 1000 * 8 KiB completed payloads would retain >=8 MiB even before
  // JS Map/Promise overhead; use a broad total heap ceiling for undici/GC.
  // Historical ordinary result storage is also forbidden by contract tests.
  assert.ok(growth < 32*1024*1024,'unexpected retained JS heap growth: '+growth);
  process.stdout.write(JSON.stringify({node:process.version,baselineHeapBytes:baseline,
    measurements,retainedHeapGrowthBytes:growth,completedOrdinaryCalls:called,
    note:'Same-process synthetic HTTP/undici measurement, real native memory UNVERIFIED'})+'\n');
}finally{stop.abort();bridge.close();}


// C26-R: same-input old/current object-heavy live retrieval, with GC samples.
// No retained payload cache, no portable memory threshold, no native model timing.
await withOwnedRun('C26R-evidence-resources',async directory=>{
  const historical='6768eac212d77bf9d83a26aa4d86d7278bb18256';
  const baselineDir=join(directory,'baseline');await mkdir(baselineDir);
  execFileSync('tar',['-xf','-','-C',baselineDir],{input:execFileSync('git',['archive',historical],{maxBuffer:32*1024*1024})});
  const oldLive=await import(pathToFileURL(join(baselineDir,'src/application/live-evidence.js')).href);
  const oldBridge=await import(pathToFileURL(join(baselineDir,'src/adapters/mcp-bridge.js')).href);
  const memory=()=>{globalThis.gc();return process.memoryUsage();};
  const rows=[];
  for(const [label,bind,start] of [['baseline',oldLive.bindLiveEvidenceAccess,oldBridge.startMcpBridge],
    ['current',bindLiveEvidenceAccess,startMcpBridge]]){
    const before=memory();
    const result=await measure(bind,start);
    await new Promise(resolve=>setImmediate(resolve));
    const after=memory();
    rows.push({label,...result,heapBefore:before.heapUsed,heapAfter:after.heapUsed,
      retainedHeapDelta:after.heapUsed-before.heapUsed,rssBefore:before.rss,rssAfter:after.rss});
  }
  console.log('C26R_RESOURCE '+JSON.stringify({node:process.version,historical,scope:'same-process sampled heap/RSS; not allocator high-water or native LLM latency',rows}));

  async function measure(bind,start){
    const make=(ref,value)=>receiveProviderObservation({ref,kind:'provider_tool',sourceId:'probe',
      completeness:'complete',value},123);
    const records=[make('evidence:small-string','界'.repeat(16000)),
      make('evidence:nested',{status:'completed',rows:Array.from({length:400},(_,i)=>({id:i,values:[null,false,{text:'数据🌍'}]}))}),
      make('evidence:wide',Object.fromEntries(Array.from({length:18000},(_,i)=>['key'+i,{v:i,items:[true,false,null,'x'.repeat(24)]}]))),
      make('evidence:escaped',String.fromCharCode(34,92).repeat(512*1024))];
    const original=records.map(record=>typeof record.value==='string'?record.value:JSON.stringify(record.value));
    const active=new AbortController();
    const port=bind({observations:records,isActive:()=>!active.signal.aborted});
    const endpoint=await start({signal:active.signal,evidenceAccess:port});
    let peakHeap=0,peakRss=0,id=0;
    const sample=()=>{const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);};
    const metrics=[];
    try{
      for(const [i,record] of records.entries()){
        for(const mode of ['value','chunk','implicit']){
          const t=performance.now();let wireBytes=0,kind;
          const repeat=8;
          for(let n=0;n<repeat;n++){
            if(mode==='value'){
              const result=port.fetch(record.ref);assert.equal(result.kind,'value');
              assert.equal(result.item.ref,record.ref);
              sample();
              assert.equal(typeof result.value==='string'?result.value:JSON.stringify(result.value),original[i]);
              kind=result.kind;
            }else if(mode==='chunk'){
              const result=port.fetch(record.ref,{offset:0});assert.equal(result.kind,'chunk');
              assert.deepEqual(Buffer.from(result.base64,'base64'),Buffer.from(original[i]).subarray(0,16*1024));
              sample();kind=result.kind;
            }else{
              const response=await fetch(endpoint.url,{method:'POST',headers:{'content-type':'application/json'},
                body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name:endpoint.evidenceFetchToolName,arguments:{ref:record.ref}}})});
              assert.equal(response.status,200);
              const raw=await response.text();wireBytes+=Buffer.byteLength(raw);
              const result=JSON.parse(JSON.parse(raw).result.content[0].text);
              assert.equal(result.item.ref,record.ref);
              if(result.kind==='value')assert.equal(typeof result.value==='string'?result.value:JSON.stringify(result.value),original[i]);
              else{assert.equal(result.kind,'chunk');assert.ok(result.nextOffset>0);assert.deepEqual(Buffer.from(result.base64,'base64'),Buffer.from(original[i]).subarray(0,result.nextOffset));}
              sample();kind=result.kind;
            }
          }
          metrics.push({ref:record.ref,mode,kind,repeat,ms:performance.now()-t,wireBytes,savedBytes:Buffer.byteLength(original[i])});
        }
      }
      return {metrics,peakHeapSample:peakHeap,peakRssSample:peakRss};
    }finally{active.abort();endpoint.close();}
  }
});


// C26-R2: measure the three corrected boundaries with the same accepted input,
// including the registered tool decoder and normal receipt path.
await withOwnedRun('C26R2-boundary-resources',async directory=>{
  const historical='ced6dc027ae36c0ed5dd72a7d80211c188d915e2';
  const base=join(directory,'baseline');await mkdir(base);
  execFileSync('tar',['-xf','-','-C',base],{input:execFileSync('git',['archive',historical],{maxBuffer:32*1024*1024})});
  await symlink(join(root,'node_modules'),join(base,'node_modules'),'dir');
  const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
  const rows=[];
  for(const [label,dir] of [['baseline',base],['current',root]]){
    const {bindLiveEvidenceAccess:bind}=await at(dir,'src/application/live-evidence.js');
    const {bindContextAccess}=await at(dir,'src/application/context-access.js');
    const {compileExternalTool,createExternalToolPort}=await at(dir,'src/application/configuration/external-tools.js');
    globalThis.gc();const before=process.memoryUsage();
    const metrics=await measure(label,bind,bindContextAccess,compileExternalTool,createExternalToolPort);
    await new Promise(resolve=>setImmediate(resolve));globalThis.gc();const after=process.memoryUsage();
    rows.push({label,...metrics,heapBefore:before.heapUsed,heapAfter:after.heapUsed,
      retainedHeapDelta:after.heapUsed-before.heapUsed,rssBefore:before.rss,rssAfter:after.rss});
  }
  console.log('C26R2_RESOURCE '+JSON.stringify({node:process.version,historical,scope:'same-process sequential samples, no portable memory threshold or native latency claim',rows}));

  async function measure(label,bind,bindContextAccess,compileExternalTool,createExternalToolPort){
    const values=['界'.repeat(16000),'界\ud800'.repeat(8000)];
    const records=values.map((value,i)=>receiveProviderObservation({ref:'evidence:'+i,kind:'provider_tool',
      sourceId:'probe',exitCode:1,completeness:'complete',value},1));
    const stop=new AbortController();
    const live=bind({observations:records,isActive:()=>!stop.signal.aborted});
    const state=createOperation('probe',request(),'grant',{maxInvocations:3,maxConcurrentInvocations:1});
    state.events.push({kind:'attempt.outcome',eventId:'event',operationId:state.operationId,receivedAt:1,
      outcome:outcome('attempt'),dispatchCertainty:'sent',observations:records});
    const history=bindContextAccess({state,store:{},maxBytes:4096,profileId:'primary',attemptId:'probe',
      isActive:()=>!stop.signal.aborted,newId:()=> 'unused',now:()=>1,receive(){}});
    const results=[];let peakHeap=0,peakRss=0;
    const sample=()=>{const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);};
    for(let i=0;i<records.length;i++){
      for(const path of ['live','historical']){
        const t=performance.now();let result;
        for(let n=0;n<100;n++){
          result=path==='live'?live.fetch({index:i},{offset:0}):await history.fetch(records[i].ref,undefined,{offset:0});
          assert.equal(result.kind,'chunk');sample();
        }
        const expected=Buffer.from(i===0?values[i]:JSON.stringify(values[i]));
        if(label==='current'||path==='historical'||i===0){
          assert.equal(result.format,i===0?'utf8':'json');
          assert.equal(result.totalBytes,expected.length);
          assert.deepEqual(Buffer.from(result.base64,'base64'),expected.subarray(0,Buffer.from(result.base64,'base64').length));
        }
        results.push({path,case:i===0?'well-formed':'lone-surrogate',repeat:100,ms:performance.now()-t,
          format:result.format,totalBytes:result.totalBytes,resultBytes:Buffer.byteLength(JSON.stringify(result))});
      }
    }
    let next,seq=0,receipt,started,completion,executions=0;
    const tool=await compileExternalTool({id:'measure',description:'Probe',resource:'probe',effect:'write',
      inputSchema:{type:'object'},async invoke(){executions++;if(started){started.resolve();return completion.promise;}return next;}});
    assert.ok(tool);
    const port=createExternalToolPort(new Map([['measure',tool]])).bind({
      attemptId:'probe',operationId:'probe',signal:stop.signal,isActive:()=>!stop.signal.aborted,
      permissions:{async request(){return {kind:'selected',option:'allow'};}},
      newId:()=>String(++seq),maxBytes:65536,receive(_id,r){receipt=r;return 'host:tool:'+r.callId;}});
    const large=Object.fromEntries(Array.from({length:1200},(_,i)=>['k'+i,{v:i,rows:[false,null,'\ud800']}]));
    large.pad='';const pad=65536-Buffer.byteLength(JSON.stringify(large));assert.ok(pad>=0);large.pad='x'.repeat(pad);
    for(const [name,payload] of [['small',{rows:[1,2,{value:'original'}]}],['near-limit',large]]){
      next=payload;const expected=JSON.stringify(payload);
      const t=performance.now();
      for(let n=0;n<100;n++){
        const result=await port.call('measure',{});
        assert.equal(result.status,'completed');assert.equal(JSON.stringify(result.output),expected);
        assert.equal(JSON.stringify(receipt.output),expected);sample();
      }
      results.push({path:'external',case:name,repeat:100,ms:performance.now()-t,savedBytes:Buffer.byteLength(expected)});
    }
    started=Promise.withResolvers();completion=Promise.withResolvers();
    const t=performance.now();const pending=port.call('measure',{});await started.promise;stop.abort();
    assert.equal((await pending).effect,'unknown');
    completion.resolve(large);
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(receipt.late,true);assert.equal(receipt.effect,'unknown');assert.equal(executions,201);sample();
    results.push({path:'external',case:'cancel-late',repeat:1,ms:performance.now()-t,savedBytes:Buffer.byteLength(JSON.stringify(receipt.output))});
    return {results,peakHeapSample:peakHeap,peakRssSample:peakRss};
  }
});


// Final C26 correction: measure only the changed ordinary historical value
// ownership boundary, using the existing history view and synthetic saved
// JSON records. The same deep shapes pass actual ingress/commit/reopen in
// HV01–09; avoid repeating ingress in a warmed benchmark process (its existing
// recursive decoder's stack headroom varies). This is not an ingress test.
await withOwnedRun('C26-final-history-resources',async directory=>{
  const historical='4a7be2d4dd9e01eaabf55eae49dd0214126f0031';
  const base=join(directory,'baseline');await mkdir(base);
  execFileSync('tar',['-xf','-','-C',base],{input:execFileSync('git',['archive',historical],{maxBuffer:32*1024*1024})});
  const old=await import(pathToFileURL(join(base,'src/application/context-access.js')).href);
  const current=await import('../src/application/context-access.js');
  const cases=[];
  for(const [shape,depth] of [['object',1000],['object',2000],['array',2000],['mixed',2000]]){
    let value=JSON.parse('{"leaf":"\\ud800","__proto__":{"own":true},"constructor":{"v":1}}');
    for(let i=0;i<depth;i++)value=shape==='object'||(shape==='mixed'&&i%2===0)?{v:value}:[value];
    cases.push({name:shape+'-'+depth,value});
  }
  const wide=Object.fromEntries(Array.from({length:1200},(_,i)=>['k'+i,{v:i,rows:[false,null,'\ud800']}]));
  wide.pad='';const pad=62000-Buffer.byteLength(JSON.stringify(wide));assert.ok(pad>0);wide.pad='x'.repeat(pad);
  cases.push({name:'wide-62k',value:wide});
  const rows=[];
  for(const [label,bind] of [['baseline',old.bindContextAccess],['current',current.bindContextAccess]]){
    globalThis.gc();const before=process.memoryUsage();
    const metrics=await measure(label,bind);
    await new Promise(resolve=>setImmediate(resolve));globalThis.gc();const after=process.memoryUsage();
    rows.push({label,...metrics,heapBefore:before.heapUsed,heapAfter:after.heapUsed,
      retainedHeapDelta:after.heapUsed-before.heapUsed,rssBefore:before.rss,rssAfter:after.rss});
  }
  console.log('C26_FINAL_RESOURCE '+JSON.stringify({node:process.version,historical,scope:'same-process sequential samples, includes serialization assertions; not portable or native latency',rows}));

  async function measure(label,bind){
    const records=cases.map(({name,value})=>observation({ref:name,completeness:'complete',value},
      {kind:'provider_tool',sourceId:'probe',receivedAt:1,exit:{kind:'tool_exit',code:1}}));
    const state=createOperation('probe',request(),'grant',{maxInvocations:3,maxConcurrentInvocations:1});
    state.events.push({kind:'attempt.outcome',eventId:'event',operationId:state.operationId,receivedAt:1,
      outcome:outcome('attempt'),dispatchCertainty:'sent',observations:records});
    let active=true;
    const port=bind({state,store:{},maxBytes:65536,profileId:'primary',attemptId:'probe',
      isActive:()=>active,newId:()=> 'unused',now:()=>1,receive(){}});
    let peakHeap=0,peakRss=0;
    const metrics=[];
    for(const record of records){
      const expected=JSON.stringify(record.value);let failures=0,available=0;const repeat=100;
      const t=performance.now();
      for(let n=0;n<repeat;n++){
        let result;
        try{result=await port.fetch(record.ref);}catch(e){
          if(label!=='baseline'||!(e instanceof RangeError))throw e;
          failures++;continue;
        }
        assert.equal(result.kind,'available');assert.equal(result.item.completeness,'complete');
        assert.equal(JSON.stringify(result.item.value),expected);
        const m=process.memoryUsage();peakHeap=Math.max(peakHeap,m.heapUsed);peakRss=Math.max(peakRss,m.rss);
        available++;
      }
      metrics.push({case:record.ref,repeat,available,failures,ms:performance.now()-t,savedBytes:Buffer.byteLength(expected)});
    }
    active=false;
    assert.equal((await port.fetch(records[0].ref)).reason,'closed');
    return {metrics,peakHeapSample:peakHeap,peakRssSample:peakRss};
  }
});
