import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createAcpProvider} from '../../src/adapters/acp/provider.js';
import {bindLiveEvidenceAccess} from '../../src/application/live-evidence.js';
import {invocationObservations} from '../../src/application/invocation-observations.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {observation} from '../../src/core/observation.js';
import {request} from '../fixtures/core.js';
import {setup} from '../fixtures/application.js';

const row=(ref,value)=>observation({ref,value,completeness:'complete'},
  {kind:'provider_tool',sourceId:'native',receivedAt:123});
const sha=value=>createHash('sha256').update(value).digest('hex');
const original=value=>Buffer.from(typeof value==='string'&&value.isWellFormed()?value:JSON.stringify(value));
async function call(url,name,args,id=1) {
  const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})});
  assert.equal(response.status,200);return JSON.parse((await response.json()).result.content[0].text);
}
test('C36R20 F05: actual ACP tool receipt and HTTP MCP default-size live ranges avoid full-source encoding',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ro-live-range-'));
  try {
    for(const size of [262144,524288]){
      const trace=join(dir,String(size)),provider=createAcpProvider({providerId:'fixture',
        configuration:{mcpBridge:true,controllerIntent:'text',launch:{command:process.execPath,
          args:[fileURLToPath(new URL('../fixtures/c36r20-live-range-peer.js',import.meta.url)),trace,String(size)]}}});
      const {api}=setup({provider,maxInvocations:1,invocationTimeoutMs:30000});
      const from=Buffer.from;let calls=0,bytes=0,largest=0;
      try{
        Buffer.from=function(...args){
          const result=Reflect.apply(from,this,args);
          if(typeof args[0]==='string'&&args[1]!=='base64'&&new Error().stack.includes('liveEvidenceChunk')){
            calls++;bytes+=result.byteLength;largest=Math.max(largest,result.byteLength);
          }
          return result;
        };
        const st=await(await api.submit(request())).completion;
        assert.equal(st.status,'finished');assert.equal(st.assessment.answer,'exact-reconstruction');
        const record=JSON.parse((await readFile(trace,'utf8')).trim());
        const captured=st.events.flatMap(e=>e.observations??[]).find(o=>o.ref===record.canonical);
        assert.ok(captured);assert.equal(sha(original(captured.value)),record.digest);
        assert.equal(record.pages,Math.ceil(record.totalBytes/(16*1024)));
        t.diagnostic(JSON.stringify({size,pages:record.pages,totalBytes:record.totalBytes,calls,bytes,largest}));
        assert.ok(largest<=16*1024+8,'no range allocates the full registered native body');
        assert.ok(bytes<=record.totalBytes+8*record.pages,'source encoding scales with delivered fragments');
      }finally{Buffer.from=from;await api.close();}
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('C36R20 F05: split UTF-8/JSON bytes, exact EOF, invalid/zero ranges, and batch aliases',async t=>{
  const live=invocationObservations(),lifetime=new AbortController();
  const values=['Z🪙☃'.repeat(32768),{payload:'"\n\\🌌'.repeat(34000),nested:[null,true,42]},
    'A\ud800B',[],0,false,null,''];
  for(const [index,value] of values.entries())live.append(row('evidence:r'+index,value));
  const port=bindLiveEvidenceAccess({observations:live.observations,positions:live.positions,
    lifetime:lifetime.signal,isActive:()=>!lifetime.signal.aborted});
  const bridge=await startMcpBridge({signal:lifetime.signal,evidenceAccess:port});
  const from=Buffer.from;
  try{
    for(const [index,value] of values.entries()){
      const expected=original(value),ref='evidence:r'+index;
      let encoded=0,largest=0;
      try{
        Buffer.from=function(...args){
          const result=Reflect.apply(from,this,args);
          if(typeof args[0]==='string'&&args[1]!=='base64'&&new Error().stack.includes('liveEvidenceChunk')){
            encoded+=result.byteLength;largest=Math.max(largest,result.byteLength);
          }
          return result;
        };
        assert.deepEqual(port.fetch('missing',{offset:0}),{kind:'unavailable',reason:'missing'});
        assert.deepEqual(port.fetch(ref,{offset:expected.length+1}),{kind:'unavailable',reason:'invalid_offset'});
        assert.equal(port.fetch(ref,{offset:expected.length,maxBytes:0}).base64,'');
        if(expected.length)assert.deepEqual(port.fetch(ref,{offset:0,maxBytes:0}),{kind:'unavailable',reason:'budget'});
        assert.equal(encoded,0,'EOF, denied progress and missing reads do not encode source bytes');
        let offset=0,pages=0;const digest=createHash('sha256');
        do{
          const part=await call(bridge.url,'evidence_fetch',{ref:pages++%2?ref:{index},offset,maxBytes:16381},10+pages);
          assert.equal(part.kind,'chunk');assert.equal(part.totalBytes,expected.length);
          const data=from(part.base64,'base64');
          assert.deepEqual(data,expected.subarray(offset,offset+data.length));
          digest.update(data);offset+=data.length;assert.equal(part.nextOffset,offset<expected.length?offset:undefined);
        }while(offset<expected.length);
        assert.equal(digest.digest('hex'),sha(expected));
        assert.ok(largest<=16*1024+8);assert.ok(encoded<=expected.length+8*pages);
        t.diagnostic(JSON.stringify({index,pages,encoded,largest,bytes:expected.length}));
      }finally{Buffer.from=from;}
      for(const at of [expected.length,Math.max(0,expected.length-1),2,0].filter(x=>x<=expected.length)){
        const part=port.fetch(ref,{offset:at,maxBytes:5});
        assert.deepEqual(from(part.base64,'base64'),expected.subarray(at,at+5));
      }
      const batch=await call(bridge.url,'evidence_fetch_many',{requests:[{ref,offset:0,maxBytes:17},{ref:{index},offset:0,maxBytes:17}]});
      assert.equal(batch.processed,2);assert.deepEqual(batch.items[0],batch.items[1]);
    }
  }finally{lifetime.abort();bridge.close();}
  assert.deepEqual(port.fetch({index:0},{offset:0}),{kind:'unavailable',reason:'closed'});
});

test('C36R20 F05: ordinary complete vs implicit oversized value fallback and explicit value budget',async()=>{
  const text='large🌌"\\'.repeat(40000);
  const live=invocationObservations();live.append(row('big',text));live.append(row('small','abc'));
  const signal=new AbortController(),port=bindLiveEvidenceAccess({observations:live.observations,positions:live.positions,
    lifetime:signal.signal,isActive:()=>true});
  const bridge=await startMcpBridge({signal:signal.signal,evidenceAccess:port});
  const from=Buffer.from;let largest=0;
  try{
    Buffer.from=function(...args){
      const result=Reflect.apply(from,this,args);
      if(typeof args[0]==='string'&&args[1]!=='base64'&&new Error().stack.includes('liveEvidenceChunk'))
        largest=Math.max(largest,result.byteLength);
      return result;
    };
    assert.equal((await call(bridge.url,'evidence_fetch',{ref:'small'})).value,'abc');
    const implicit=await call(bridge.url,'evidence_fetch',{ref:'big'});
    assert.equal(implicit.kind,'chunk');assert.equal(implicit.nextOffset,16*1024);
    assert.deepEqual(from(implicit.base64,'base64'),from(text).subarray(0,16*1024));
    assert.deepEqual(await call(bridge.url,'evidence_fetch',{ref:'big',representation:'value'}),{kind:'unavailable',reason:'budget'});
    assert.ok(largest<=16*1024+8,'implicit fallback uses source slices too');
  }finally{Buffer.from=from;signal.abort();bridge.close();}
});

test('C36R20 F05: owned seek cursor survives ordinary pages but not payload/descriptor eviction',async t=>{
  const live=invocationObservations(),lifetime=new AbortController();
  const wide=Object.fromEntries(Array.from({length:2200},(_,i)=>['k'+i,'🪙'+i]));
  const item=row('evidence:wide',wide),other=row('evidence:other','other');
  live.append(item);live.append(other);
  const port=bindLiveEvidenceAccess({observations:live.observations,positions:live.positions,
    lifetime:lifetime.signal,isActive:()=>true});
  const expected=original(wide),keys=Object.keys;
  let keyPasses=0,pages=0,offset=0;
  try{
    Object.keys=function(value){if(value===wide)keyPasses++;return Reflect.apply(keys,this,[value]);};
    do{
      const answer=port.fetch(pages++%2?item.ref:{index:0},{offset,maxBytes:113});
      assert.equal(answer.kind,'chunk');
      const part=Buffer.from(answer.base64,'base64');assert.deepEqual(part,expected.subarray(offset,offset+part.length));
      offset+=part.length;assert.equal(answer.nextOffset,offset<expected.length?offset:undefined);
    }while(offset<expected.length);
  }finally{Object.keys=keys;}
  assert.ok(keyPasses>=1&&keyPasses<=2,'one size pass plus initial key enumeration, not per page');
  t.diagnostic(JSON.stringify({pages,keyPasses}));
  const descriptor={...item,value:undefined,captureState:'evicted',completeness:'unavailable'};
  live.replace(item,descriptor);
  assert.deepEqual(port.fetch(item.ref,{offset:0}),{kind:'unavailable',reason:'evicted'});
  assert.deepEqual(port.fetch({index:0},{offset:0}),{kind:'unavailable',reason:'evicted'});
  assert.ok(live.remove(descriptor));
  assert.deepEqual(port.fetch(item.ref,{offset:0}),{kind:'unavailable',reason:'missing'});
  assert.deepEqual(port.fetch({index:0},{offset:0}),{kind:'unavailable',reason:'evicted'});
  assert.equal(Buffer.from(port.fetch({index:1},{offset:0}).base64,'base64').toString(),'other');
  live.append(row('evidence:new','new'));
  assert.equal(Buffer.from(port.fetch({index:2},{offset:0}).base64,'base64').toString(),'new');
  lifetime.abort();
  assert.equal(port.fetch(other.ref,{offset:0}).reason,'closed','lifetime closes independently of stale isActive callback');
  assert.equal(port.list().reason,'closed');
});

test('C36R20 F05: actual ACP rotation evicts a warm captured body without address reuse',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'ro-live-rotate-')),trace=join(dir,'trace');
  const provider=createAcpProvider({providerId:'fixture',configuration:{mcpBridge:true,controllerIntent:'text',
    launch:{command:process.execPath,args:[fileURLToPath(new URL('../fixtures/c36r20-live-range-peer.js',import.meta.url)),trace,'600000','rotate']}}});
  const {api}=setup({provider,maxInvocations:1,invocationTimeoutMs:30000});
  try{
    const st=await(await api.submit(request())).completion;
    assert.equal(st.status,'finished');assert.equal(st.assessment.answer,'exact-reconstruction');
    const record=JSON.parse((await readFile(trace,'utf8')).trim()),items=st.events.flatMap(e=>e.observations??[]);
    assert.equal(items.find(o=>o.ref===record.expired)?.captureState,'evicted');
    assert.equal(sha(original(items.find(o=>o.ref===record.canonical).value)),record.digest);
  }finally{await api.close();await rm(dir,{recursive:true,force:true});}
});

test('C36R20 F05: untracked mutable source never reuses a detached or overwritten reader',()=>{
  const rows=[row('old','A🪙B')],port=bindLiveEvidenceAccess({observations:rows,isActive:()=>true});
  assert.equal(Buffer.from(port.fetch({index:0},{offset:0}).base64,'base64').toString(),'A🪙B');
  rows[0]=row('old','Changed\ud800');
  const part=port.fetch({index:0},{offset:0});
  assert.equal(part.format,'json');assert.equal(Buffer.from(part.base64,'base64').toString(),JSON.stringify(rows[0].value));
});
