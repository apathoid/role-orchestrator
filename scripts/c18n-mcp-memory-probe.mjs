import assert from 'node:assert/strict';
import { startMcpBridge } from '../src/adapters/mcp-bridge.js';
import { bindLiveEvidenceAccess } from '../src/application/live-evidence.js';
import { receiveProviderObservation } from '../src/core/observation.js';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { withOwnedRun } from './owned-run.mjs';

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
