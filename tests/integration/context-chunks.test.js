import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { bindContextAccess, materializeControllerHistory } from '../../src/application/context-access.js';
import { bindLiveEvidenceAccess } from '../../src/application/live-evidence.js';
import { receiveProviderObservation } from '../../src/core/observation.js';
import { createOperation } from '../../src/core/operation.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

function historyState(ref, value) {
  const state=createOperation('context-chunks',request(),'grant',{maxInvocations:12,maxConcurrentInvocations:2});
  state.events.push({
    kind:'attempt.outcome',eventId:'event-one',operationId:state.operationId,receivedAt:1,
    outcome:outcome('attempt-one'),dispatchCertainty:'sent',
    observations:[{ref,source:'provider_reported',completeness:'complete',value,
      provenance:{kind:'provider_report',sourceId:'source-report',receivedAt:1}}],
  });
  return state;
}
function portFor(state, maxBytes, store={}, active=()=>true, selected) {
  return bindContextAccess({state,store,maxBytes,captureMaxBytes:256*1024,
    profileId:'primary',attemptId:'test-read',isActive:active,selected,
    newId:()=> 'fixture-artifact',now:()=>1,receive(){}});
}
function readAll(port, ref, expectedBudget) {
  return (async()=>{
    const pieces=[];
    let offset=0,steps=0,original;
    do {
      const chunk=await port.fetch(ref,undefined,{offset});
      assert.equal(chunk.kind,'chunk',JSON.stringify(chunk).slice(0,300));
      assert.ok(Buffer.byteLength(JSON.stringify(chunk))<=expectedBudget);
      assert.equal(chunk.offset,offset);
      assert.equal(chunk.totalBytes>0,true);
      original=chunk;
      pieces.push(Buffer.from(chunk.base64,'base64'));
      if(chunk.nextOffset===undefined) break;
      assert.ok(chunk.nextOffset>offset);
      offset=chunk.nextOffset;
      assert.ok(++steps<20);
    } while(true);
    return {bytes:Buffer.concat(pieces),last:original,steps:steps+1};
  })();
}

for(const budget of [64*1024,128*1024]){
  test('C12R.9 P2: ' + budget + '-byte range retrieves all stored UTF-8 bytes without boundary loss',async()=>{
    const body=('🔬–é 😀\n' + 'abcdef'.repeat(47)).repeat(420);
    assert.ok(Buffer.byteLength(body)>120*1024);
    const port=portFor(historyState('large-inline',body),budget);
    const ordinary=await port.fetch('large-inline');
    assert.equal(ordinary.kind,'available');
    assert.equal(ordinary.item.completeness,
      Buffer.byteLength(JSON.stringify({
        ref:'large-inline',source:'provider_reported',completeness:'complete',
        value:body,provenance:{kind:'provider_report',sourceId:'source-report',receivedAt:1},
        attemptId:'attempt-one',receivedSequence:{revision:1,index:0}
      })) > budget ? 'truncated' : 'complete');
    const all=await readAll(port,'large-inline',budget);
    assert.ok(all.steps>=2);
    assert.equal(all.last.format,'utf8');
    assert.equal(all.bytes.toString('utf8'),body);
    assert.equal((await port.fetch('large-inline',undefined,{offset:all.bytes.length+1})).reason,'invalid_offset');
    assert.equal((await port.fetch('missing',undefined,{offset:0})).reason,'missing');
    assert.equal((await port.fetch({revision:7,index:0},undefined,{offset:0})).reason,'missing');
    assert.equal((await port.fetch('large-inline',undefined,{offset:-1})).reason,'invalid_offset');
    assert.equal((await port.fetch('large-inline',undefined,{offset:1.5})).reason,'invalid_offset');
    assert.equal((await port.fetch('large-inline',undefined,{offset:0,other:1})).reason,'invalid_offset');
  });
}

test('C12R.9 P2: positional oversized ref remains retrievable and selected Worker visibility applies',async()=>{
  const longRef='source-'+('r'.repeat(4000));
  const state=historyState(longRef,'an attributed saved value');
  const port=portFor(state,4096);
  const listed=port.list();
  assert.equal(listed.kind,'available');
  const position=listed.items.find(item=>typeof item.ref==='object')?.ref;
  assert.deepEqual(position,{revision:1,index:0});
  const selected=await port.fetch(position);
  assert.equal(selected.item.value,'an attributed saved value');
  const material=await materializeControllerHistory(port,{refs:[position]},4096);
  assert.equal(material[0].value,'an attributed saved value');
  assert.equal(material[0].ref,'host:history-position:1:0');
  assert.equal(material[0].provenance.sourceId,'source-report');
  assert.ok(!JSON.stringify(material).includes(longRef));
  const restricted=portFor(state,4096,{},()=>true,new Set(['unrelated']));
  assert.deepEqual(await restricted.fetch(position),{kind:'unavailable',reason:'denied'});
  assert.deepEqual(await port.fetch(position,'foreign-operation'),{kind:'unavailable',reason:'denied'});
  assert.deepEqual(await port.fetch({revision:99,index:0}),{kind:'unavailable',reason:'missing'});
  let active=true;
  const cancelling=portFor(state,4096,{},()=>active);
  active=false;
  assert.deepEqual(await cancelling.fetch(position,undefined,{offset:0}),{kind:'unavailable',reason:'closed'});
});

test('C12R.9 P2: artifact chunks verify integrity, retention, capture truncation and reopen',()=> 
  withOwnedRun('C12R9-artifact-chunks',async cwd=>{
    let store=createLocalStateStore(cwd);
    await store.open();
    const data=Buffer.from('🧩 DATA\n'.repeat(20000));
    const ref=await store.writeArtifact(data,256*1024);
    assert.equal(ref.truncated,false);
    const truncated=await store.writeArtifact(data,64*1024);
    assert.equal(truncated.truncated,true);
    const state=historyState('artifact-source',undefined);
    state.events[0].observations[0]={ref:'artifact-source',source:'provider_reported',
      completeness:'complete',artifact:ref,provenance:{kind:'provider_report',sourceId:'fixture',receivedAt:1}};
    state.events[0].observations.push({ref:'artifact-truncated',source:'provider_reported',
      completeness:'truncated',artifact:truncated,provenance:{kind:'provider_report',sourceId:'fixture',receivedAt:1}});
    const first=portFor(state,64*1024,store);
    assert.equal((await first.fetch('artifact-source')).reason,'budget');
    const zero=await first.fetch('artifact-source',undefined,{offset:0});
    assert.equal(zero.kind,'chunk');
    assert.equal(zero.format,'binary');
    assert.equal(zero.item.artifact.truncated,false);
    await store.close();
    store=createLocalStateStore(cwd);
    await store.open();
    try {
      const after=portFor(state,64*1024,store);
      const chunks=await readAll(after,'artifact-source',64*1024);
      assert.deepEqual(chunks.bytes,data);
      assert.equal(chunks.last.item.artifact.originalSize,data.length);
      const truncatedResult=await readAll(after,'artifact-truncated',64*1024);
      assert.equal(truncatedResult.bytes.length,64*1024);
      assert.equal(truncatedResult.last.item.artifact.originalSize,data.length);
      assert.equal(truncatedResult.last.item.artifact.truncated,true);
      const high=portFor(state,128*1024,store);
      const highChunks=await readAll(high,'artifact-source',128*1024);
      assert.deepEqual(highChunks.bytes,data);
      assert.ok(highChunks.steps<=chunks.steps);
      const hash=ref.ref.slice('sha256:'.length);
      const file=join(cwd,'artifact-'+hash+'.blob');
      await writeFile(file,Buffer.from('tampered'));
      assert.deepEqual(await after.fetch('artifact-source',undefined,{offset:0}),
        {kind:'unavailable',reason:'integrity_error'});
      await writeFile(file,data);
      const validFirst=await after.fetch('artifact-source',undefined,{offset:0});
      assert.equal(validFirst.kind,'chunk');
      assert.ok(validFirst.nextOffset>0);
      await unlink(file);
      assert.deepEqual(await after.fetch('artifact-source',undefined,{offset:validFirst.nextOffset}),
        {kind:'unavailable',reason:'payload'},
        'an artifact deleted between chunks must not silently return fabricated bytes');
      await writeFile(join(cwd,'artifact-'+hash+'.retention'),'');
      assert.deepEqual(await after.fetch('artifact-source',undefined,{offset:validFirst.nextOffset}),
        {kind:'unavailable',reason:'retention'});
    } finally { await store.close(); }
  }));

test('C12R.9 P2: MCP context_fetch accepts byte offsets and positional identity',async()=>{
  const input='🚀'.repeat(40000);
  const state=historyState('mcp-saved',input);
  const stop=new AbortController();
  const bridge=await startMcpBridge({contextAccess:portFor(state,64*1024),signal:stop.signal});
  async function call(id,args){
    const response=await fetch(bridge.url,{method:'POST',
      headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
      body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',
        params:{name:'context_fetch',arguments:args}})});
    assert.equal(response.status,200);
    return JSON.parse((await response.json()).result.content[0].text);
  }
  try {
    let page=await call(1,{ref:{revision:1,index:0},offset:0});
    assert.equal(page.kind,'chunk');
    assert.equal(page.item.receivedSequence.revision,1);
    const chunks=[Buffer.from(page.base64,'base64')];
    let id=2;
    while(page.nextOffset!==undefined){
      page=await call(id++,{ref:'mcp-saved',offset:page.nextOffset});
      assert.equal(page.kind,'chunk');
      chunks.push(Buffer.from(page.base64,'base64'));
    }
    assert.equal(Buffer.concat(chunks).toString('utf8'),input);
    assert.deepEqual(await call(id++,{ref:'mcp-saved',offset:-1}),
      {kind:'unavailable',reason:'invalid_input',diagnostic:{code:'INVALID_PROPOSAL',path:'$.offset',expected:'a non-negative safe integer'}});
  } finally {stop.abort();bridge.close();}
});

test('C12R.9 P2: optional Controller continuation reads successive chunks without MCP',async()=>{
  const body=('Ǎ🧪-'.repeat(45)+'\n').repeat(650);
  assert.ok(Buffer.byteLength(body)>120*1024);
  let ref,controllers=0,nextOffset=0;
  const chunks=[];
  const {api,respondErrors}=setup({maxInvocations:9,
    context:{controllerMaxBytes:128*1024,fetchMaxBytes:64*1024},
    respond(invocation,_,observe) {
      controllers++;
      if(controllers===1){
        observe({ref:'original-large',kind:'provider_report',sourceId:'fixture',completeness:'complete',value:body});
        return final(invocation,{finalAssessment:undefined,nextController:{continue:true}});
      }
      if(controllers===2){
        ref=invocation.contextAccess.list().items.find(item=>item.providerRef==='original-large').ref;
        return final(invocation,{finalAssessment:undefined,
          nextController:{continue:true,contextRequest:{refs:[{ref,offset:0}]}}});
      }
      const chunk=invocation.context.find(item=>item.ref==='host:history-chunk:0');
      assert.ok(chunk,'chunk not delivered');
      assert.equal(chunk.provenance.sourceId,'fixture');
      const value=chunk.value;
      chunks.push(Buffer.from(value.base64,'base64'));
      if (value.offset>0 || value.nextOffset!==undefined) {
        assert.equal(chunk.completeness,'truncated',
          'a later chunk is not a whole result even when source capture is complete');
      }
      if(value.nextOffset!==undefined) {
        assert.ok(value.nextOffset>nextOffset);
        nextOffset=value.nextOffset;
        return final(invocation,{finalAssessment:undefined,
          nextController:{continue:true,contextRequest:{refs:[{ref,offset:nextOffset}]}}});
      }
      assert.equal(Buffer.concat(chunks).toString('utf8'),body);
      return final(invocation);
    }});
  const done=await (await api.submit(request())).completion;
  assert.equal(done.status,'finished',respondErrors.map(err=>String(err.stack??err)).join('\n'));
  assert.ok(controllers>=5 && controllers<=9);
  assert.equal(done.attempts.length,controllers);
  assert.equal(done.events.flatMap(event=>event.observations??[])
    .filter(item=>item.providerRef==='original-large').length,1);
});

test('C12R.9 P2: accepted positional offset request survives snapshot reopen and operation recovery',()=> 
  withOwnedRun('C12R9-history-restart',async cwd=>{
    let store=createLocalStateStore(cwd);
    await store.open();
    const {createOperation,applyEvent}=await import('../../src/core/operation.js');
    const {decision}=await import('../fixtures/core.js');
    let state=createOperation('recovered-context',request(),'fixture-authority',
      {maxInvocations:5,maxConcurrentInvocations:1});
    assert.deepEqual(await store.commit(state.operationId,null,state),{kind:'committed'});
    let n=0;
    const append=async event=>{
      const next=applyEvent(state,{eventId:'pre-'+(++n),operationId:state.operationId,receivedAt:n,...event});
      assert.equal(next.kind,'applied',JSON.stringify(next.reason));
      assert.deepEqual(await store.commit(state.operationId,state.revision,next.state),{kind:'committed'});
      state=next.state;
    };
    await append({kind:'attempt.reserved',attemptId:'prior-controller',actionId:'prior-controller'});
    await append({kind:'attempt.dispatched',attemptId:'prior-controller'});
    const body=('₽✨'.repeat(20)+'\n').repeat(2000);
    assert.ok(Buffer.byteLength(body)>64*1024);
    await append({kind:'attempt.outcome',outcome:outcome('prior-controller'),
      dispatchCertainty:'sent',observations:[{ref:'restored-data',source:'provider_reported',
        completeness:'complete',value:body,
        provenance:{kind:'provider_report',sourceId:'historic-provider',receivedAt:n}}]});
    await append({kind:'controller.responded',attemptId:'prior-controller',decision:decision({
      operationId:state.operationId,decisionId:'restored-next',finalAssessment:undefined,
      additions:[],cancellations:[],nextController:{continue:true,
        contextRequest:{refs:[{ref:{revision:3,index:0},offset:0}]}}})});
    const originalRevision=state.revision;
    await store.close();
    store=createLocalStateStore(cwd);
    await store.open();
    try {
      let read=false;
      const {api,respondErrors,invocations}=setup({store,maxInvocations:5,idPrefix:'after-restart-',
        context:{controllerMaxBytes:128*1024,fetchMaxBytes:64*1024},
        respond(invocation) {
          read=true;
          const chunk=invocation.context.find(item=>item.ref==='host:history-chunk:0');
          assert.ok(chunk,'accepted Decision request must survive restart');
          assert.equal(chunk.provenance.sourceId,'historic-provider');
          assert.equal(chunk.value.offset,0);
          const bytes=Buffer.from(chunk.value.base64,'base64');
          assert.deepEqual(bytes,Buffer.from(body).subarray(0,bytes.length));
          assert.equal(chunk.value.sourceCompleteness,'complete');
          return final(invocation);
        }});
      const restored=await(await api.resume(state.operationId)).completion;
      assert.equal(restored.status,'finished',respondErrors.map(err=>String(err.stack??err)).join('\n'));
      assert.equal(read,true);
      assert.equal(invocations.length,1);
      assert.ok(restored.revision>originalRevision);
      assert.equal(restored.events.filter(event=>event.kind==='controller.responded' &&
        event.decision.decisionId==='restored-next').length,1);
      await api.close();
    } finally {await store.close();}
  }));

test('C12R.9 P2: malformed UTF-16 stored JSON strings round-trip without replacement',async()=>{
  const body='valid 🚀 '+String.fromCharCode(0xd800)+' edge '+String.fromCharCode(0xdc00);
  assert.equal(body.isWellFormed(),false);
  const port=portFor(historyState('unpaired-string',body),512);
  const result=await readAll(port,'unpaired-string',512);
  assert.equal(result.last.format,'json');
  assert.equal(JSON.parse(result.bytes.toString('utf8')),body);
});

test('C12R.9 P2: mid-read cancellation closes chunk delivery after authenticated read',async()=>{
  const bytes=Buffer.alloc(120*1024,42);
  const ref='sha256:'+createHash('sha256').update(bytes).digest('hex');
  let release;
  let active=true;
  const state=historyState('delayed-artifact',undefined);
  state.events[0].observations[0]={ref:'delayed-artifact',source:'provider_reported',
    completeness:'complete',artifact:{ref,size:bytes.length,originalSize:bytes.length,truncated:false}};
  const store={async readArtifact(){
    return new Promise(resolve=>{release=()=>resolve({kind:'available',bytes});});
  }};
  const port=portFor(state,64*1024,store,()=>active);
  const pending=port.fetch('delayed-artifact',undefined,{offset:0});
  while(!release) await Promise.resolve();
  active=false;
  release();
  assert.deepEqual(await pending,{kind:'unavailable',reason:'closed'});
});

test('C12R.9 P2: no-MCP retrieval never unwraps ambiguous, stale or denied positional sources',async()=>{
  const state=historyState('ambiguous','source A');
  state.events.push({kind:'attempt.outcome',eventId:'event-two',
    operationId:state.operationId,receivedAt:2,
    outcome:outcome('attempt-two'),dispatchCertainty:'sent',
    observations:[{ref:'ambiguous',source:'provider_reported',completeness:'complete',
      value:'source B',provenance:{kind:'provider_report',sourceId:'other-source'}}]});
  const open=portFor(state,4096);
  const conflict=await materializeControllerHistory(open,{refs:['ambiguous',{revision:1,index:0}]},4096);
  assert.equal(conflict.length,2);
  assert.ok(conflict.every(item=>item.completeness==='unavailable'&&item.unavailableReason==='ambiguous'));
  assert.ok(!JSON.stringify(conflict).includes('source A')&&!JSON.stringify(conflict).includes('source B'));
  const stale=await materializeControllerHistory(open,{refs:[{revision:100,index:0}]},4096);
  assert.equal(stale[0].unavailableReason,'missing');
  const restricted=portFor(state,4096,{},()=>true,new Set(['some-other-source']));
  const denied=await materializeControllerHistory(restricted,{refs:[{revision:1,index:0}]},4096);
  assert.equal(denied[0].unavailableReason,'denied');
});

test('C12R.9 P1: oversized requested history retains materialization and presentation omissions in mandatory facts',async()=>{
  const state=createOperation('history-request-budget',request(),'grant',
    {maxInvocations:3,maxConcurrentInvocations:1});
  const port={list(){return {kind:'available',items:[]};},
    async fetch(ref){return {kind:'available',item:{ref,
      source:'provider_reported',completeness:'complete',value:'x'.repeat(1400)}};}};
  const records=await materializeControllerHistory(port,
    {refs:Array.from({length:20},(_,i)=>'record-'+i)},2048);
  const context=(await import('../../src/application/controller-context.js')).controllerContext(
    state,[],undefined,undefined,4096,undefined,records);
  const coverage=context[1].value.historyRequestCoverage;
  assert.equal(coverage.requestedRefs,20);
  assert.ok(coverage.omittedDuringMaterialization>0);
  assert.equal(coverage.requestedRefs,
    coverage.materializedRefs+coverage.omittedDuringMaterialization);
  assert.equal(coverage.materializedRecords,
    coverage.presentedRecords+coverage.omittedDuringPresentation);
  assert.ok(coverage.presentedRecords<=coverage.materializedRecords);
  assert.ok(Buffer.byteLength(JSON.stringify(context.slice(1)))<=4096);
});

test('C12R.9 review P2: independent 8 KiB Controller and 64 KiB fetch budgets allow all optional chunks', async()=>{
  const body=('🧪 UTF-8 boundary: '+'◊'.repeat(20)+'\n').repeat(450);
  assert.ok(Buffer.byteLength(body)>8192);
  let turns=0,at=0;
  const pieces=[];
  const {api,respondErrors}=setup({maxInvocations:48,
    context:{controllerMaxBytes:8192,fetchMaxBytes:65536},
    respond(invocation,_,observe){
      turns++;
      if(turns===1){
        observe({ref:'mismatched-budgets',kind:'provider_report',sourceId:'native-fixture',
          completeness:'complete',value:body});
        return final(invocation,{finalAssessment:undefined,nextController:{continue:true}});
      }
      if(turns===2) return final(invocation,{finalAssessment:undefined,
        nextController:{continue:true,contextRequest:{refs:[{
          ref:invocation.contextAccess.list().items.find(item=>item.providerRef==='mismatched-budgets')?.ref,
          offset:0}]}}});
      const chunk=invocation.context.find(item=>item.ref==='host:history-chunk:0');
      assert.ok(chunk,'the requested byte chunk must fit actual Controller context budget');
      assert.equal(chunk.value.offset,at);
      const raw=Buffer.from(chunk.value.base64,'base64');
      assert.ok(raw.length>0,'the offset must advance on every continuation');
      pieces.push(raw);
      at+=raw.length;
      if(chunk.value.nextOffset!==undefined){
        assert.equal(chunk.value.nextOffset,at);
        const record=invocation.contextAccess.list().items.find(item=>item.providerRef==='mismatched-budgets');
        return final(invocation,{finalAssessment:undefined,
          nextController:{continue:true,contextRequest:{refs:[{ref:record.ref,offset:at}]}}});
      }
      assert.equal(Buffer.concat(pieces).toString('utf8'),body);
      return final(invocation);
    }});
  const done=await(await api.submit(request())).completion;
  assert.equal(done.status,'finished',respondErrors.map(e=>e?.stack??String(e)).join('\n'));
  assert.ok(turns>3 && turns<48);
});

test('C12R.9 review P2: range maxBytes independently caps ContextPort reply',async()=>{
  const body='🌎'.repeat(40000);
  const port=portFor(historyState('ranged',body),128*1024);
  let cursor=0;
  const parts=[];
  for(let i=0;i<100;i++){
    const result=await port.fetch('ranged',undefined,{offset:cursor,maxBytes:4096});
    assert.equal(result.kind,'chunk');
    assert.ok(Buffer.byteLength(JSON.stringify(result))<=4096);
    const bytes=Buffer.from(result.base64,'base64');
    assert.ok(bytes.length>0);
    parts.push(bytes);
    cursor+=bytes.length;
    if(result.nextOffset===undefined) break;
    assert.equal(result.nextOffset,cursor);
  }
  assert.equal(Buffer.concat(parts).toString('utf8'),body);
  assert.equal((await port.fetch('ranged',undefined,{offset:0,maxBytes:-1})).reason,'invalid_offset');
  assert.equal((await port.fetch('ranged',undefined,{offset:0,maxBytes:1.1})).reason,'invalid_offset');
});

test('C12R.9 review P2: MCP transport receives readable chunks with fetchMaxBytes 512 KiB',async()=>{
  const original='MCP byte result '.repeat(19000);
  const state=historyState('mcp-large-fetch',original);
  const stop=new AbortController();
  const bridge=await startMcpBridge({signal:stop.signal,contextAccess:portFor(state,512*1024)});
  try{
    const bytes=[];
    let offset=0;
    for(let id=1;id<15;id++){
      const res=await fetch(bridge.url,{method:'POST',
        headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
        body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',
          params:{name:'context_fetch',arguments:{ref:'mcp-large-fetch',offset}}})});
      assert.equal(res.status,200);
      const text=await res.text();
      assert.ok(Buffer.byteLength(text)<=256*1024,'MCP full JSON-RPC envelope must stay bounded');
      const outer=JSON.parse(text);
      const part=JSON.parse(outer.result.content[0].text);
      assert.equal(part.kind,'chunk',JSON.stringify(part).slice(0,100));
      assert.equal(part.offset,offset);
      const data=Buffer.from(part.base64,'base64');
      assert.ok(data.length>0);
      bytes.push(data);
      if(part.nextOffset===undefined) break;
      offset=part.nextOffset;
    }
    assert.equal(Buffer.concat(bytes).toString('utf8'),original);
  }finally{stop.abort();bridge.close();}
});

test('C12R.9 review performance: verified artifact slices use bounded cache across Controller invocations',()=> 
  withOwnedRun('C12R9-verified-range-cache',async cwd=>{
    const fs=await import('node:fs/promises');
    let readBytes=0;
    const io={...fs,async open(name,...args){
      const handle=await fs.open(name,...args);
      if(!String(name).endsWith('.blob')) return handle;
      return new Proxy(handle,{get(target,key){
        if(key==='read') return async (...parts)=>{
          const result=await target.read(...parts);
          readBytes+=result.bytesRead;
          return result;
        };
        const value=Reflect.get(target,key,target);
        return typeof value==='function' ? value.bind(target) : value;
      }});
    }};
    const store=createLocalStateStore(cwd,io);
    await store.open();
    const original=Buffer.alloc(4*1024*1024,0x5a);
    const receipt=await store.writeArtifact(original,original.length);
    const state=historyState('cached-artifact',undefined);
    state.events[0].observations[0]={ref:'cached-artifact',source:'provider_reported',
      completeness:'complete',artifact:receipt,
      provenance:{kind:'provider_report',sourceId:'verified-file',receivedAt:1}};
    try {
      let offset=0;
      let count=0;
      const pieces=[];
      do {
        // A separate ContextPort instance mirrors a new native Controller turn.
        const port=portFor(state,64*1024,store);
        const next=await port.fetch('cached-artifact',undefined,{offset});
        assert.equal(next.kind,'chunk');
        const bytes=Buffer.from(next.base64,'base64');
        pieces.push(bytes);
        offset+=bytes.length;
        count++;
        if(next.nextOffset===undefined) break;
        assert.equal(next.nextOffset,offset);
        assert.ok(count<120);
      } while(true);
      assert.deepEqual(Buffer.concat(pieces),original);
      assert.ok(count>70);
      // The first read verifies SHA-256 over the entire file; later chunks
      // stat the file and copy only their requested slices.
      assert.ok(readBytes<=original.byteLength+1,
        'sequential read must not perform O(numberOfChunks) full disk reads');
      const raw=await store.readArtifactSlice(receipt,5,11);
      assert.deepEqual(raw.bytes,original.subarray(5,16));
      raw.bytes.fill(0);
      const unchanged=await store.readArtifactSlice(receipt,5,11);
      assert.deepEqual(unchanged.bytes,original.subarray(5,16),
        'caller mutation cannot poison the verified cache');
      const path=join(cwd,'artifact-'+receipt.ref.slice(7)+'.blob');
      await writeFile(path,Buffer.from('changed'));
      const rejected=await portFor(state,64*1024,store)
        .fetch('cached-artifact',undefined,{offset:0});
      assert.deepEqual(rejected,{kind:'unavailable',reason:'integrity_error'},
        'a changed inode version must be rehashed and rejected');
      await unlink(path);
      assert.deepEqual(await portFor(state,64*1024,store)
        .fetch('cached-artifact',undefined,{offset:0}),
        {kind:'unavailable',reason:'payload'},
        'the cache must not resurrect a missing artifact');
    }finally{await store.close();}
  }));

test('C19-R.3 positional fetch preserves a canonical ref when only optional metadata exceeds the budget',async()=>{
  const ref='evidence:'+ 'a'.repeat(64), body='原本🧪\\\n'.repeat(40);
  const state=historyState(ref,body);
  const position={revision:1,index:0};
  const baseline=await portFor(state,64*1024).fetch(position);
  assert.equal(baseline.kind,'available');
  assert.equal(baseline.item.ref,ref);
  const baseBytes=Buffer.byteLength(JSON.stringify(baseline.item));
  const budget=baseBytes+100;
  const native={eventKind:'tool_call_update',title:'界'.repeat(900),status:'completed'};
  state.events[0].observations[0].native=native;
  assert.ok(Buffer.byteLength(JSON.stringify({...baseline.item,native}))>budget);
  const port=portFor(state,budget);
  for(const key of [ref,position]){
    const fetched=await port.fetch(key);
    assert.equal(fetched.kind,'available');
    assert.equal(fetched.item.ref,ref);
    assert.equal(fetched.item.value,body);
    assert.equal(fetched.item.completeness,'complete');
    assert.deepEqual(fetched.item.provenance,baseline.item.provenance);
    assert.ok(fetched.item.omittedMetadataFields.includes('native.title')||
      fetched.item.omittedMetadataFields.includes('native'));
    assert.ok(Buffer.byteLength(JSON.stringify(fetched.item))<=budget);
  }
  const full=await portFor(state,64*1024).fetch(position);
  assert.equal(full.item.ref,ref);
  assert.deepEqual(full.item.native,native);
  const exact=await portFor(state,baseBytes).fetch(position);
  assert.deepEqual(exact,baseline,'at exact boundary original content takes precedence even over omission marker');
  const longRef='legacy-'+ 'x'.repeat(4000);
  const long=historyState(longRef,'small body');
  long.events[0].observations[0].native=native;
  const fallback=await portFor(long,4096).fetch(position);
  assert.equal(fallback.kind,'available');
  assert.equal(fallback.item.ref,'host:history-position:1:0');
  assert.equal(fallback.item.value,'small body');
  const chunked=await readAll(port,position,budget);
  assert.equal(chunked.bytes.toString('utf8'),body);
});

test('C19-R.2 historical byte chunks preserve previously deliverable payload at a saturated budget',async()=>{
  const ref='native-raw', body='原本🧪\\\n'.repeat(1000), budget=512;
  const state=historyState(ref,body);
  const baseline=await portFor(state,budget).fetch(ref,undefined,{offset:0});
  assert.equal(baseline.kind,'chunk');
  assert.ok(baseline.nextOffset>0);
  state.events[0].observations[0].native={eventKind:'tool_call_update',title:'界'.repeat(900),status:'completed'};
  const port=portFor(state,budget);
  const current=await port.fetch(ref,undefined,{offset:0});
  assert.deepEqual(current,baseline,'optional fields must not reduce previously deliverable raw chunk bytes');
  const last=await portFor(state,64*1024).fetch(ref,undefined,{offset:0});
  assert.equal(last.kind,'chunk');
  assert.equal(last.item.native.status,'completed');
  assert.ok(last.item.omittedMetadataFields.includes('native.title'));
  assert.equal(Buffer.from(last.base64,'base64').toString('utf8'),body);
  assert.ok(Buffer.byteLength(JSON.stringify(last))<=64*1024);
});

test('C22-R2 context_fetch description and actual cross-operation scope, including short wire fallback',async()=>{
  const state=historyState('local','local body');
  const foreign=historyState('remote','remote body');
  foreign.operationId='other-operation';
  for(const event of foreign.events)event.operationId=foreign.operationId;
  let sharing=true,checks=0,loads=0;
  const access=bindContextAccess({state,store:{async load(id){loads++;return id===foreign.operationId?foreign:undefined;}},
    maxBytes:65536,profileId:'primary',attemptId:'reader',isActive:()=>true,
    allowShare:scope=>{checks++;assert.equal(scope.sourceOperationId,foreign.operationId);
      assert.equal(scope.targetOperationId,state.operationId);assert.equal(scope.ref,'remote');return sharing;},
    newId:()=> 'fixture',now:()=>1,receive(){}});
  const stop=new AbortController();
  const bridges=[];
  const externalSchema={type:'object',additionalProperties:true};
  let externalCalls=0;
  const open=async description=>{
    const bridge=await startMcpBridge({signal:stop.signal,contextAccess:access,
      externalTools:{list:()=>[{id:'external',description,effect:'read',inputSchema:externalSchema}],
        async call(){externalCalls++;return {status:'completed',effect:'none',output:'external'};}}});
    bridges.push(bridge);return bridge;
  };
  let id=0;
  const rpc=async(bridge,method,params={},requestId=++id)=>{
    const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:requestId,method,params})});
    assert.equal(response.status,200);return response.json();
  };
  const fetchRef=async(bridge,args)=>JSON.parse((await rpc(bridge,'tools/call',{name:'context_fetch',arguments:args})).result.content[0].text);
  const verifyDescription=description=>{
    assert.match(description,/current-operation position/);
    assert.match(description,/Another operation requires a string ref and trusted sharing permission/);
  };
  try{
    const bridge=await open('');
    const page=(await rpc(bridge,'tools/list',{},1)).result;
    const tool=page.tools.find(t=>t.name==='context_fetch');
    verifyDescription(tool.description);
    assert.match(tool.description,/explicit current ID also accepts positional refs/);
    assert.match(tool.description,/maxBytes limits a range response only when offset is supplied/);
    const position={revision:1,index:0};
    for(const args of [{ref:'local'},{ref:position},{ref:position,sourceOperationId:state.operationId}]){
      assert.equal((await fetchRef(bridge,args)).item.value,'local body');
    }
    assert.equal(checks,0);assert.equal(loads,0);
    assert.equal((await fetchRef(bridge,{ref:'remote',sourceOperationId:foreign.operationId})).item.value,'remote body');
    assert.ok(checks>0);assert.equal(loads,1);
    sharing=false;
    assert.deepEqual(await fetchRef(bridge,{ref:'remote',sourceOperationId:foreign.operationId}),{kind:'unavailable',reason:'denied'});
    assert.equal(loads,1);
    sharing=true;
    const priorChecks=checks;
    assert.deepEqual(await fetchRef(bridge,{ref:position,sourceOperationId:foreign.operationId}),{kind:'unavailable',reason:'denied'});
    assert.equal(checks,priorChecks);assert.equal(loads,1);
    // Fill the exact response envelope deliverable under the previous
    // short description, without changing external tool schema or contents.
    const baselineShort="Retrieve a visible historical record by ref or directory position. Optional offset reads bounded base64 byte chunks of saved UTF-8/JSON or binary data; nextOffset locates further saved bytes. Source completeness and truncation remain as recorded; a complete chunk or exhausted offset does not restore missing source data.";
    const previousPage={...page,tools:page.tools.map(t=>t.name==='context_fetch'?{...t,description:baselineShort}:t)};
    const spare=256*1024-Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:1,result:previousPage}));
    assert.ok(spare>0);
    const description='x'.repeat(spare);
    const limited=await open(description);
    const bounded=(await rpc(limited,'tools/list',{},1)).result;
    const boundedFetch=bounded.tools.find(t=>t.name==='context_fetch');
    verifyDescription(boundedFetch.description);
    assert.ok(boundedFetch.description.length<=baselineShort.length);
    assert.deepEqual(boundedFetch.inputSchema,tool.inputSchema);
    assert.deepEqual(bounded.tools.map(t=>t.name),page.tools.map(t=>t.name));
    assert.deepEqual(bounded.tools.find(t=>t.name==='external'),
      {name:'external',description,inputSchema:externalSchema,annotations:{readOnlyHint:true}});
    const external=JSON.parse((await rpc(limited,'tools/call',{name:'external',arguments:{}})).result.content[0].text);
    assert.equal(external.output,'external');assert.equal(externalCalls,1);
  }finally{stop.abort();for(const bridge of bridges)bridge.close();}
});

// First delivery remains complete. A later explicit selection uses the
// requested representation and keeps the canonical historical identity.
for(const [name,fetchMaxBytes,selection,expected] of [
  ['T30 byte range',4096,{ref:'literal-followup',offset:4096},'chunk'],
  ['T31 excerpt',1024,'literal-followup','excerpt'],
  ['T31 unavailable budget',1,'literal-followup','budget'],
  ['T30 complete record',64*1024,'literal-followup','complete'],
  ['T30 invalid range',4096,{ref:'literal-followup',offset:1000000},'invalid_offset'],
]){
  test('C36.6 '+name+' preserves first delivery and the requested reread',async()=>{
    const body='Keep this instruction verbatim. '+('Ǎ🧪-'.repeat(90)+'\n').repeat(45);
    const {api,invocations,respondErrors}=setup({maxInvocations:4,
      context:{controllerMaxBytes:64*1024,fetchMaxBytes},
      async respond(invocation,count){
        if(count===1)return final(invocation,{finalAssessment:undefined,clarification:{question:'Next?'}});
        if(count===2){
          const primary = invocation.context.find(item=>item.ref==='literal-followup');
          assert.equal(primary?.completeness,'complete');
          assert.equal(primary?.value,body);
          const result=await invocation.contextAccess.fetch('literal-followup');
          if(expected==='excerpt'){assert.equal(result.kind,'available');assert.equal(result.item.completeness,'truncated');assert.ok(result.item.excerpt);}
          if(expected==='budget')assert.deepEqual(result,{kind:'unavailable',reason:'budget'});
          if(expected==='complete'){assert.equal(result.kind,'available');assert.equal(result.item.value,body);}
          return final(invocation,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{refs:[selection]}}});
        }
        assert.equal(count,3);
        const records=invocation.context.filter(item=>item.ref==='literal-followup');
        const range = typeof selection === 'object';
        assert.equal(records.length,range ? 0 : 1);
        if(!range){
          assert.equal(records[0].completeness,'complete');
          assert.equal(records[0].value,body);
        }
        if(expected==='invalid_offset'){
          const marker=invocation.context.find(item=>item.ref==='host:history-chunk:0');
          assert.equal(marker.completeness,'unavailable');
          assert.equal(marker.unavailableReason,'invalid_offset');
          assert.deepEqual(marker.value,{requestedRef:'literal-followup',offset:1000000});
        }
        if(expected==='chunk'){
          const chunk=invocation.context.find(item=>item.ref==='host:history-chunk:0');
          assert.ok(chunk);
          assert.equal(chunk.value.requestedRef,'literal-followup');
          assert.equal(chunk.value.offset,4096);
          assert.deepEqual(chunk.receivedSequence,invocations[1].context.find(item=>item.ref==='literal-followup').receivedSequence);
          const bytes=Buffer.from(chunk.value.base64,'base64');
          assert.ok(bytes.length>0);
          assert.deepEqual(bytes,Buffer.from(body).subarray(4096,4096+bytes.length));
        }
        return final(invocation);
      }});
    try{
      const first=await(await api.submit(request())).completion;
      assert.equal(first.status,'waiting');
      const done=await(await api.resume(first.operationId,{requestId:'literal-followup',questionId:first.waiting.questionId,text:body})).completion;
      assert.equal(done.status,'finished',respondErrors.map(e=>String(e.stack??e)).join('\n'));
      assert.equal(invocations.length,3);
      assert.equal(respondErrors.length,0);
    }finally{await api.close();}
  });
}


test('C26-R2 LB01–08/11: live byte ranges preserve exactly the same stored values as historical ranges',async()=>{
  const values=['A\uD800B','A\uDFFFB','A\uFFFDB','A😀B','\uD800','\uDC00','',
    '\uD800\uD800😀\uDC00', {nested:['\uD800',null,false,0,'']}, [1,'\uDC00'],null,false,0,
    '😀\uD800'.repeat(5000)];
  for(const payload of values){
    const record=receiveProviderObservation({ref:'range',kind:'provider_tool',sourceId:'native',completeness:'complete',value:payload},1);
    const state=historyState(record.ref,record.value);
    state.events[0].observations[0]=record;
    const historical=portFor(state,4096);
    const live=bindLiveEvidenceAccess({observations:[record],isActive:()=>true});
    const format=typeof payload==='string'&&payload.isWellFormed()?'utf8':'json';
    const expected=Buffer.from(format==='utf8'?payload:JSON.stringify(payload),'utf8');
    assert.deepEqual(live.fetch(record.ref).value,payload);
    assert.deepEqual(live.fetch({index:0}).value,payload);
    for(const port of [live,historical]){
      const pieces=[];let offset=0;
      do{
        const chunk=port===live?port.fetch({index:0},{offset,maxBytes:4093}):await port.fetch(record.ref,undefined,{offset});
        assert.equal(chunk.kind,'chunk');
        assert.equal(chunk.format,format);
        assert.equal(chunk.totalBytes,expected.length);
        assert.equal(chunk.offset,offset);
        const bytes=Buffer.from(chunk.base64,'base64');
        assert.deepEqual(bytes,expected.subarray(offset,offset+bytes.length));
        pieces.push(bytes);
        if(chunk.nextOffset===undefined){assert.equal(offset+bytes.length,expected.length);break;}
        assert.ok(bytes.length>0);assert.equal(chunk.nextOffset,offset+bytes.length);offset=chunk.nextOffset;
      }while(true);
      const joined=Buffer.concat(pieces);
      assert.deepEqual(joined,expected);
      assert.deepEqual(format==='utf8'?joined.toString('utf8'):JSON.parse(joined.toString('utf8')),payload);
    }
  }
});

test('C26-R2 LB09/10: real MCP fallback reassembles escaped lone surrogates with exact offsets',async()=>{
  const payload='A\uD800😀\uDC00B'.repeat(24000);
  const record=receiveProviderObservation({ref:'large-lone-surrogate',kind:'provider_tool',sourceId:'native',completeness:'complete',value:payload},1);
  const port=bindLiveEvidenceAccess({observations:[record],isActive:()=>true});
  const stop=new AbortController();const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:port});
  let id=0;
  async function call(args){
    const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name:bridge.evidenceFetchToolName,arguments:args}})});
    assert.equal(res.status,200);const raw=await res.text();assert.ok(Buffer.byteLength(raw)<=256*1024);
    return JSON.parse(JSON.parse(raw).result.content[0].text);
  }
  try{
    const expected=Buffer.from(JSON.stringify(payload));const parts=[];let offset=0;
    let chunk=await call({ref:record.ref});
    do{
      assert.equal(chunk.kind,'chunk');assert.equal(chunk.format,'json');assert.equal(chunk.totalBytes,expected.length);
      assert.equal(chunk.offset,offset);assert.equal(chunk.item.ref,record.ref);
      const bytes=Buffer.from(chunk.base64,'base64');assert.ok(bytes.length>0);parts.push(bytes);offset+=bytes.length;
      if(chunk.nextOffset===undefined)break;
      assert.equal(chunk.nextOffset,offset);
      chunk=await call({ref:{index:0},representation:'chunk',offset});
    }while(true);
    assert.equal(offset,expected.length);assert.deepEqual(Buffer.concat(parts),expected);
    assert.equal(JSON.parse(Buffer.concat(parts).toString('utf8')),payload);
    assert.deepEqual(await call({ref:record.ref,representation:'value'}),{kind:'unavailable',reason:'budget'});
  }finally{stop.abort();bridge.close();}
});

test('C26-R2 HM01–09: historical inline and artifact metadata are detached in local and shared ranges',()=>withOwnedRun('C26R2-history',async cwd=>{
  const store=createLocalStateStore(cwd);await store.open();
  try{
    const bytes=Buffer.from('artifact-data'.repeat(100));const artifact=await store.writeArtifact(bytes,bytes.length);
    const state=historyState('inline',{rows:[1,2]});
    const records=state.events[0].observations;
    records[0].provenance={kind:'provider_tool',sourceId:'original',receivedAt:1,exit:{kind:'tool_exit',code:1}};
    records[0].native={title:'native',inheritedFields:['title'],omittedFields:['status']};
    records.push({ref:'artifact',source:'provider_reported',completeness:'complete',artifact,
      provenance:{kind:'provider_report',sourceId:'artifact-original',receivedAt:2}});
    const original=structuredClone(state);let active=true,allowed=true;
    const target=historyState('target','target');target.operationId='target-operation';
    const local=portFor(state,4096,store,()=>active);
    const shared=bindContextAccess({state:target,store:{load:async()=>state,
      readArtifactSlice:(...args)=>store.readArtifactSlice(...args),readArtifact:(...args)=>store.readArtifact(...args)},
      maxBytes:4096,profileId:'primary',attemptId:'shared',isActive:()=>active,allowShare:()=>allowed,
      newId:()=> 'unused',now:()=>1,receive(){}});
    const mutate=fn=>{try{fn()}catch(e){if(!(e instanceof TypeError))throw e;}};
    const row=local.list().items.find(x=>x.ref==='inline');
    mutate(()=>row.native.inheritedFields.length=0);
    const inline=await local.fetch('inline');mutate(()=>inline.item.value.rows.length=0);mutate(()=>inline.item.provenance.exit.code=0);
    const fullArtifact=await local.fetch('artifact');mutate(()=>fullArtifact.item.artifact.size=0);
    const retained=[];
    for(const [port,source,ref] of [[local,undefined,'inline'],[local,undefined,{revision:1,index:0}],
      [shared,state.operationId,'inline'],[local,undefined,'artifact'],[shared,state.operationId,'artifact']]){
      const result=await port.fetch(ref,source,{offset:0,maxBytes:1024});
      assert.equal(result.kind,'chunk');assert.ok(Buffer.byteLength(JSON.stringify(result))<=1024);
      const saved=structuredClone(result);
      mutate(()=>result.item.provenance.sourceId='changed');
      mutate(()=>result.item.provenance.receivedAt=0);
      if(result.item.provenance.exit)mutate(()=>result.item.provenance.exit.code=0);
      mutate(()=>delete result.item.provenance.kind);
      if(result.item.native?.omittedFields)mutate(()=>result.item.native.omittedFields.length=0);
      if(result.item.artifact){
        assert.equal(result.format,'binary');assert.equal(result.totalBytes,bytes.length);
        assert.deepEqual(Buffer.from(result.base64,'base64'),bytes.subarray(0,Buffer.from(result.base64,'base64').length));
        mutate(()=>result.item.artifact.ref='changed');mutate(()=>result.item.artifact.size=0);
        mutate(()=>result.item.artifact.originalSize=0);mutate(()=>result.item.artifact.truncated=true);
      }
      assert.deepEqual(await port.fetch(ref,source,{offset:0,maxBytes:1024}),saved);
      retained.push(result);
    }
    assert.deepEqual(await shared.fetch({revision:1,index:0},state.operationId,{offset:0}),{kind:'unavailable',reason:'denied'});
    allowed=false;assert.equal((await shared.fetch('inline',state.operationId,{offset:0})).reason,'denied');
    active=false;assert.equal((await local.fetch('inline',undefined,{offset:0})).reason,'closed');
    for(const item of retained)mutate(()=>item.item.provenance.sourceId='after close');
    assert.deepEqual(state,original);
  }finally{await store.close();}
}));

test('C26-R2 HM10: historical chunk consumer cannot rewrite operation provenance across Store reopen',()=>withOwnedRun('C26R2-history-durable',async cwd=>{
  const store=createLocalStateStore(cwd);await store.open();let ref,held;
  const fixture=setup({store,maxInvocations:3,async respond(invocation,count,observe){
    if(count===1){
      ref=observe({ref:'historic-exit',kind:'provider_tool',sourceId:'native',exitCode:1,completeness:'complete',value:'original'});
      return final(invocation,{finalAssessment:undefined,nextController:{continue:true}});
    }
    const chunk=await invocation.contextAccess.fetch(ref,undefined,{offset:0});assert.equal(chunk.kind,'chunk');
    assert.equal(chunk.item.provenance.exit.code,1);
    if(count===2){
      held=chunk;
      try{chunk.item.provenance.exit.code=0;chunk.item.provenance.sourceId='changed'}catch(e){if(!(e instanceof TypeError))throw e;}
      const again=await invocation.contextAccess.fetch(ref,undefined,{offset:0});
      assert.equal(again.item.provenance.exit.code,1);assert.equal(again.item.provenance.sourceId,'native');
    }
    return final(invocation);
  }});
  try{
    const state=await(await fixture.api.submit(request())).completion;
    assert.equal(state.status,'finished',fixture.respondErrors.map(String).join('\n'));
    try{held.item.provenance.exit.code=99}catch(e){if(!(e instanceof TypeError))throw e;}
    await store.close();await store.open();
    const saved=(await store.load(state.operationId)).events.flatMap(e=>e.observations??[]).find(x=>x.ref===ref);
    assert.equal(saved.provenance.exit.code,1);assert.equal(saved.provenance.sourceId,'native');
    const resumed=await(await fixture.api.resume(state.operationId,{requestId:'c26r2-history-reopen',text:'Inspect historical evidence'})).completion;
    assert.equal(resumed.status,'finished',fixture.respondErrors.map(String).join('\n'));
    assert.equal(fixture.invocations.length,3);
  }finally{await fixture.api.close();await store.close();}
}));


test('C26 final HV01–09: actual durable observation depth and ordinary historical retrieval',()=>withOwnedRun('C26-final-history-depth',async cwd=>{
  const {applyEvent}=await import('../../src/core/operation.js');
  const results=[];const failures=[];
  const shapes=['object','array','mixed'];
  for(const shape of shapes){
    for(const depth of [100,1000,1500,2000]){
      const store=createLocalStateStore(cwd);await store.open();
      try{
        let payload=JSON.parse('{"leaf":"\\ud800","__proto__":{"own":true},"constructor":{"v":1}}');
        for(let i=0;i<depth;i++)payload=shape==='object'||(shape==='mixed'&&i%2===0)?{v:payload}:[payload];
        const expected=JSON.stringify(payload);
        let stage='ingress';
        let record;
        try{
          record=receiveProviderObservation({ref:'deep',kind:'provider_tool',sourceId:'native',exitCode:1,
            completeness:'complete',value:payload},1);
          assert.ok(record);
        }catch(e){if(depth<1500||!(e instanceof RangeError))throw e;results.push({shape,depth,stage,error:e.name});continue;}
        let state=createOperation('hv-'+shape+'-'+depth,request({requestId:'hv-'+shape+'-'+depth}),'grant',
          {maxInvocations:3,maxConcurrentInvocations:1});
        assert.deepEqual(await store.commit(state.operationId,null,state),{kind:'committed'});
        let n=0;
        const append=async event=>{
          const next=applyEvent(state,{eventId:'hv-'+(++n),operationId:state.operationId,receivedAt:n,...event});
          assert.equal(next.kind,'applied');
          const committed=await store.commit(state.operationId,state.revision,next.state);
          if(committed.kind!=='committed')return false;
          state=next.state;return true;
        };
        assert.ok(await append({kind:'attempt.reserved',attemptId:'controller',actionId:'controller'}));
        assert.ok(await append({kind:'attempt.dispatched',attemptId:'controller'}));
        stage='commit';
        if(!await append({kind:'attempt.outcome',outcome:outcome('controller'),dispatchCertainty:'sent',observations:[record]})){
          assert.ok(depth>=1500);results.push({shape,depth,stage,result:'unavailable'});continue;
        }
        await store.close();await store.open();
        stage='load';
        let saved;
        try{saved=await store.load(state.operationId);}catch(e){
          if(depth<1500||e.reason!=='corrupt_snapshot')throw e;
          results.push({shape,depth,stage,error:e.reason});continue;
        }
        const original=saved.events.find(e=>e.kind==='attempt.outcome').observations[0];
        assert.equal(JSON.stringify(original.value),expected);
        const port=portFor(saved,65536,store);
        const chunk=await port.fetch(record.ref,undefined,{offset:0});
        assert.equal(chunk.kind,'chunk');assert.equal(chunk.format,'json');
        assert.equal(Buffer.from(chunk.base64,'base64').toString('utf8'),expected);
        const position=port.list().items.find(x=>x.ref===record.ref).receivedSequence;
        const bounded=await portFor(saved,512,store).fetch(record.ref);
        assert.equal(bounded.kind,'available');assert.equal(bounded.item.completeness,'truncated');
        assert.ok(bounded.item.excerpt);
        stage='ordinary-fetch';
        try{
          const reply=await port.fetch(record.ref);
          assert.equal(reply.kind,'available');assert.equal(reply.item.completeness,'complete');
          assert.equal(JSON.stringify(reply.item.value),expected);
          assert.equal(reply.item.provenance.exit.code,1);
          let leaf=reply.item.value;
          for(let i=0;i<depth;i++)leaf=Array.isArray(leaf)?leaf[0]:leaf.v;
          assert.equal(leaf.leaf,'\ud800');assert.equal(leaf.__proto__.own,true);assert.equal(leaf.constructor.v,1);
          leaf.leaf='changed';leaf.__proto__.own=false;reply.item.provenance.exit.code=0;
          for(const ref of [record.ref,position]){
            const again=await port.fetch(ref);
            assert.equal(again.kind,'available');assert.equal(JSON.stringify(again.item.value),expected);
            assert.equal(again.item.provenance.exit.code,1);
          }
          assert.equal(JSON.stringify(original.value),expected);assert.equal(original.provenance.exit.code,1);
          assert.equal(JSON.stringify((await store.load(state.operationId)).events.find(e=>e.kind==='attempt.outcome').observations[0].value),expected);
          results.push({shape,depth,stage,bytes:Buffer.byteLength(expected),result:'available'});
        }catch(e){
          if(!(e instanceof RangeError))throw e;
          failures.push({shape,depth,stage,error:e.name,stack:e.stack?.split('\n').slice(0,4)});
          results.push({shape,depth,stage,bytes:Buffer.byteLength(expected),error:e.name});
        }
      }finally{await store.close();}
    }
  }
  console.log('C26_FINAL_HV '+JSON.stringify({node:process.version,results,failures}));
  assert.ok(results.some(x=>x.shape==='object'&&x.depth===2000&&x.stage==='ordinary-fetch'),
    'the confirmed persisted deep object must reach the retrieval boundary');
  assert.deepEqual(failures,[],'successfully persisted and reloaded JSON must support ordinary historical fetch: '+JSON.stringify(results));
}));
