import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {bindContextAccess,materializeControllerHistory} from '../../src/application/context-access.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {createOperation} from '../../src/core/operation.js';
import {request} from '../fixtures/core.js';

const position={revision:0,index:0};
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
function access(id,text,scope={}){
  const state=createOperation('local',request({requestId:id,text}),'authority',{maxInvocations:4,maxConcurrentInvocations:1});
  return {state,port:bindContextAccess({state,store:{},maxBytes:1024,profileId:'worker',attemptId:'range',
    isActive:()=>true,newId:()=> 'unused',now:()=>1,receive(){},...scope})};
}
async function http(port){
  const bridge=await startMcpBridge({kind:'delegate',contextAccess:port,signal:new AbortController().signal});
  let id=0;
  return {close:()=>bridge.close(),async call(args){
    const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
      body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name:'context_fetch',arguments:args}})});
    assert.equal(res.status,200);
    const obj=await res.json();
    return JSON.parse(obj.result.content[0].text);
  }};
}

for(const [size,idLength] of [[70000,600],[140000,600],[140000,12]]){
  test('C36R19 F04: exact HTTP MCP traversal without repeated full-source encoding '+size+'/'+idLength,async t=>{
    const ref='r'.repeat(idLength), original='🪙Z\\\n'.repeat(size/7), expected=Buffer.from(original);
    assert.equal(expected.length,size);
    const grant=new Set([ref]),{port}=access(ref,original,{selected:grant});
    const rpc=await http(port);
    const from=Buffer.from;
    let fullEncodes=0,offset=0,pages=0;
    const digest=createHash('sha256');
    try{
      Buffer.from=function(...args){
        if(args[0]===original)fullEncodes++;
        return Reflect.apply(from,this,args);
      };
      do{
        const result=await rpc.call({ref:pages++%2?position:ref,offset,maxBytes:1024});
        assert.equal(result.kind,'chunk');assert.ok(bytes(result)<=1024);
        const part=Reflect.apply(from,Buffer,[result.base64,'base64']);
        assert.deepEqual(part,expected.subarray(offset,offset+part.length));assert.ok(part.length);
        digest.update(part);offset+=part.length;
        assert.equal(result.nextOffset,offset===size?undefined:offset);
      }while(offset<size);
      assert.equal(digest.digest('hex'),createHash('sha256').update(expected).digest('hex'));
      const during=fullEncodes;
      for(const [at,maxBytes,kind,reason] of [[size-1,1024,'chunk'],[size,1024,'chunk'],[size+1,1024,'unavailable','invalid_offset'],
        [0,30,'unavailable','budget']]){
        const v=await rpc.call({ref,offset:at,maxBytes});assert.equal(v.kind,kind);assert.equal(v.reason,reason);
      }
      grant.clear();assert.deepEqual(await rpc.call({ref,offset:0}),{kind:'unavailable',reason:'denied'});
      t.diagnostic(JSON.stringify({size,idLength,pages,delivered:offset,sourceEncodedBytes:during*size,afterTraversalFullEncodes:fullEncodes-during}));
      assert.equal(fullEncodes,0,'no independently encoded copy of the complete original');
    }finally{Buffer.from=from;rpc.close();}
  });
}

function row(ref,value,index=0){
  return {ref,value,source:'provider_reported',completeness:'complete',receivedSequence:{revision:1,index},
    provenance:{kind:'provider_tool',sourceId:'native',receivedAt:1}};
}

test('C36R19 F04: complete structured and ill-formed originals on the wire, interleaved local aliases; no whole JSON serialization',async()=>{
  const text=('a'.repeat(511)+'🪙'+'\u0000\b\t\n\f\r\u001f"\\\u2028\udc01Z\ud800').repeat(75);
  const object={['💻'+text.slice(0,2000)]:text,values:[null,false,1e-30,-0,12.5,'🪙','\ud800','\udc01'],optional:undefined,['__proto__']:{'10':false,'2':true}};
  const rows=[row('json-value',object),row('lone-surrogates',text,1)];
  const expect=rows.map(({value})=>Buffer.from(JSON.stringify(value)));
  const {state,port}=access('ask','prompt',{publishedItems:rows,maxBytes:1300});
  const rpc=await http(port),stringify=JSON.stringify,from=Buffer.from;
  const digest=expect.map(()=>createHash('sha256')),offsets=[0,0];
  let fullJson=0,fullBuffer=0;
  try{
    JSON.stringify=function(...args){if(args[0]===object||args[0]===text)fullJson++;return Reflect.apply(stringify,this,args);};
    Buffer.from=function(...args){if(typeof args[0]==='string'&&args[1]!=='base64'&&args[0].length>=text.length)fullBuffer++;return Reflect.apply(from,this,args);};
    while(offsets.some((at,i)=>at<expect[i].length)){
      await Promise.all(rows.map(async (r,i)=>{
        const offset=offsets[i];if(offset===expect[i].length)return;
        const v=await rpc.call({ref:offset%2?r.ref:r.receivedSequence,offset,maxBytes:1024});
        assert.equal(v.kind,'chunk');assert.ok(bytes(v)<=1024);assert.equal(v.format,'json');
        assert.equal(v.totalBytes,expect[i].length);assert.deepEqual(v.item.provenance,r.provenance);
        const part=Reflect.apply(from,Buffer,[v.base64,'base64']);
        assert.deepEqual(part,expect[i].subarray(offset,offset+part.length));assert.ok(part.length);
        offsets[i]+=part.length;digest[i].update(part);
        assert.equal(v.nextOffset,offsets[i]<expect[i].length?offsets[i]:undefined);
      }));
    }
    for(const [i,r] of rows.entries()){
      assert.equal(digest[i].digest('hex'),createHash('sha256').update(expect[i]).digest('hex'));
      // Independently bound Controller text projection: split surrogate/JSON
      // escape bytes, rewind, jump forward and reach EOF without reinterpretation.
      const offsetSet=[expect[i].length-1,2,expect[i].indexOf(Reflect.apply(from,Buffer,['🪙']))+1,
        expect[i].indexOf(Reflect.apply(from,Buffer,['\\u0000']))+3,expect[i].length,0];
      for(const offset of offsetSet){
        const [view]=await materializeControllerHistory(port,{refs:[{ref:r.receivedSequence,offset}]},850,state);
        assert.equal(view.value.format,'json');assert.ok(bytes(view)<=850);assert.equal(view.value.offset,offset);
        assert.deepEqual(view.provenance,r.provenance);assert.deepEqual(view.receivedSequence,r.receivedSequence);
        const part=Reflect.apply(from,Buffer,[view.value.base64,'base64']);
        assert.deepEqual(part,expect[i].subarray(offset,offset+part.length));
      }
    }
    assert.equal(fullJson,0,'neither an entire structured original nor an entire oversized JSON leaf is serialized');
    assert.equal(fullBuffer,0,'no original-sized encoding');
  }finally{JSON.stringify=stringify;Buffer.from=from;rpc.close();}
});

test('C36R19 F04: a warm range is not a shared-read grant or a stale foreign body after awaited reload',async()=>{
  const ref='same',foreign=text=>createOperation('foreign',request({requestId:ref,text}),'authority',{maxInvocations:4,maxConcurrentInvocations:1});
  let active=true,grant=true,loads=0,resolve,wait=false;
  let remote=foreign('🪙 remote original');
  const {port}=access(ref,'local original',{isActive:()=>active,allowShare:()=>grant,
    store:{async load(){loads++;if(wait)await new Promise(r=>resolve=r);return remote;}}});
  const fetchRemote=()=>port.fetch(ref,'foreign',{offset:1,maxBytes:1024});
  const first=await fetchRemote();
  assert.deepEqual(Buffer.from(first.base64,'base64'),Buffer.from(remote.request.text).subarray(1));
  assert.deepEqual(await port.fetch(position,'foreign',{offset:0}),{kind:'unavailable',reason:'denied'});
  assert.equal(loads,1);
  assert.notDeepEqual((await port.fetch(ref,undefined,{offset:1})).base64,first.base64);
  remote=foreign('different at identical revision');
  assert.deepEqual(Buffer.from((await fetchRemote()).base64,'base64'),Buffer.from(remote.request.text).subarray(1));
  wait=true;const pending=fetchRemote();grant=false;resolve();assert.deepEqual(await pending,{kind:'unavailable',reason:'denied'});
  const before=loads;assert.deepEqual(await fetchRemote(),{kind:'unavailable',reason:'denied'});assert.equal(loads,before);
  grant=true;const closing=fetchRemote();active=false;resolve();assert.deepEqual(await closing,{kind:'unavailable',reason:'closed'});
  assert.deepEqual(await port.fetch(ref,undefined,{offset:0}),{kind:'unavailable',reason:'closed'});
});

test('C36R19 F04: bounded readers evict under many distinct originals and discard cursors on lifetime close',async()=>{
  const {inlineRangeViews}=await import('../../src/application/inline-range.js');
  const life=new AbortController(),views=inlineRangeViews(life.signal);
  const rows=Array.from({length:48},(_,i)=>row('ref'+i,{label:i,body:'🪙'.repeat(16200)+i},i));
  const first=views.get(rows[0],true);
  assert.equal(first,views.get(rows[0],true));
  for (const r of rows){
    const reader=views.get(r,true),target=Buffer.from(JSON.stringify(r.value));
    assert.deepEqual(reader.read(target.length-7,7),target.subarray(-7));
  }
  assert.notEqual(first,views.get(rows[0],true),'LRU must not keep one reader per ref');
  const warm=views.get(rows[0],true);life.abort();assert.notEqual(views.get(rows[0],true),warm);
  assert.notEqual(views.get(rows[0],true),views.get(rows[0],true),'closed lifetime does not repopulate');
  const transient=inlineRangeViews();assert.notEqual(transient.get(rows[0],false),transient.get(rows[0],false),'foreign snapshots are never retained');
});

test('C36R19 F04: arbitrary byte offsets and escaped primitive/key/array boundaries against native JSON',async()=>{
  const {inlineRangeViews}=await import('../../src/application/inline-range.js'),views=inlineRangeViews();
  const wide=Object.fromEntries(Array.from({length:1600},(_,i)=>[i+'🌧',{item:'\x01'}]));
  let deep='🪙';for(let i=0;i<620;i++)deep=[deep];
  for(const value of [true,false,0,null,'','💻','A\ud800','\udc01\u0000',[[{}],[],null,undefined,,false],'\ud800\ud800\udc00\udc00',
    '😀x'.repeat(13000),['"\\',1.23e-13,1e22,-0],{['__proto__']:null,skip:undefined},wide,deep]){
    const raw=typeof value==='string'&&value.isWellFormed();
    const expected=Buffer.from(raw?value:JSON.stringify(value)),reader=views.get(row('v',value),true);
    assert.equal(reader.totalBytes,expected.length);
    // All byte offsets for small fixtures, reproducible non-monotonic seeks
    // and boundary widths for larger values, including split UTF-8/escapes.
    const offsets=expected.length<180?Array.from({length:expected.length+1},(_,i)=>i):
      [expected.length,expected.length-1,2,0,...Array.from({length:40},(_,i)=>(i*7081)%expected.length)];
    for(const offset of offsets)for(const wanted of [0,1,7,36]){
      const n=Math.min(wanted,expected.length-offset);
      assert.deepEqual(reader.read(offset,n),expected.subarray(offset,offset+n));
    }
  }
});

test('C36R19 F04: wide JSON retains a bounded upcoming key window, not a full enumeration on each page',async t=>{
  for(const size of [2200,12400]){
    const object=Object.fromEntries(Array.from({length:size},(_,i)=>['k'+i,(i*31)%7611]));
    const original=Buffer.from(JSON.stringify(object)),r=row('wide',object);
    const {port}=access('ask','prompt',{publishedItems:[r]});
    const keys=Object.keys,digest=createHash('sha256');let keyPasses=0,pages=0,offset=0;
    try{
      Object.keys=function(value){if(value===object)keyPasses++;return Reflect.apply(keys,this,[value]);};
      do{
        const result=await port.fetch(pages++%2?r.ref:r.receivedSequence,undefined,{offset,maxBytes:600});
        assert.equal(result.kind,'chunk');assert.ok(bytes(result)<=600);
        const part=Buffer.from(result.base64,'base64');assert.ok(part.length);
        digest.update(part);offset+=part.length;assert.equal(result.nextOffset,offset<original.length?offset:undefined);
      }while(offset<original.length);
    }finally{Object.keys=keys;}
    assert.equal(digest.digest('hex'),createHash('sha256').update(original).digest('hex'));
    assert.ok(keyPasses<=1+Math.ceil(size/4096),'one sizing pass + one per 4096-key window, not one per page');
    t.diagnostic(JSON.stringify({size,serialized:original.length,pages,keyPasses}));
  }
});

test('C36R19 F04: a multi-megabyte original only encodes delivered bytes plus split scalar boundaries',async t=>{
  const text='Z🪙☃'.repeat(262144),expected=Buffer.from(text),from=Buffer.from;
  const {port}=access('large',text,{maxBytes:4096});
  const digest=createHash('sha256');
  let encoded=0,largest=0,pages=0,offset=0;
  try{
    Buffer.from=function(...args){
      const result=Reflect.apply(from,this,args);
      if(typeof args[0]==='string'&&args[1]!=='base64'){encoded+=result.length;largest=Math.max(largest,result.length);}
      return result;
    };
    for(const [at,maxBytes,kind] of [[expected.length,4096,'chunk'],[expected.length+1,4096,'unavailable'],[0,30,'unavailable']]){
      assert.equal((await port.fetch('large',undefined,{offset:at,maxBytes})).kind,kind);
      assert.equal(encoded,0,'EOF/invalid/impossible does not encode the original');
    }
    do{
      const result=await port.fetch(pages++%2?position:'large',undefined,{offset});
      assert.equal(result.kind,'chunk');assert.ok(bytes(result)<=4096);
      const part=Reflect.apply(from,Buffer,[result.base64,'base64']);assert.ok(part.length);
      digest.update(part);offset+=part.length;assert.equal(result.nextOffset,offset<expected.length?offset:undefined);
    }while(offset<expected.length);
  }finally{Buffer.from=from;}
  assert.equal(digest.digest('hex'),createHash('sha256').update(expected).digest('hex'));
  // Exact algorithmic bound, not a timing or RSS performance threshold.
  assert.ok(encoded>=expected.length&&encoded<=expected.length+6*pages);
  assert.ok(largest<=4096+6);
  t.diagnostic(JSON.stringify({pages,delivered:expected.length,encoded,largest}));
});
