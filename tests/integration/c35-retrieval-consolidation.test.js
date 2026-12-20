import assert from 'node:assert/strict';
import {test} from 'node:test';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {bindLiveEvidenceAccess} from '../../src/application/live-evidence.js';
import {receiveProviderObservation} from '../../src/core/observation.js';

const record=(ref,id)=>receiveProviderObservation({
  ref,kind:'provider_tool',sourceId:'native',completeness:'complete',
  value:'exact original',native:{nativeToolCallId:id,eventKind:'tool_call_update'}
},123);

async function call(bridge,name,args,id=1){
  const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})});
  assert.equal(res.status,200);
  const packet=await res.json();
  return JSON.parse(packet.result.content[0].text);
}
async function tools(bridge){
  const all=[];let cursor,id=1;
  do{
    const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:id++,method:'tools/list',
        params:cursor===undefined?{}:{cursor}})});
    assert.equal(res.status,200);
    const packet=await res.json();
    all.push(...packet.result.tools);cursor=packet.result.nextCursor;
  }while(cursor!==undefined);
  return all;
}

test('C35-R3 MCP legacy native ID is unknown before the retrieval port; schema contains one filter',async()=>{
  const abort=new AbortController();let lookups=0;
  const evidenceAccess={list(){lookups++;return {kind:'available',items:[],total:0};},
    fetch(){return {kind:'unavailable',reason:'missing'};}};
  const b=await startMcpBridge({signal:abort.signal,evidenceAccess,nativeToolCallIdsScoped:true});
  try{
    const list=(await tools(b)).find(t=>t.name==='evidence_list');
    assert.deepEqual(Object.keys(list.inputSchema.properties),['cursor','query']);
    assert.ok(list.inputSchema.properties.query.properties.nativeToolCallId);
    assert.ok(!list.description.includes('legacy top-level'));
    const obsolete=await call(b,'evidence_list',{nativeToolCallId:'native-123'});
    assert.equal(obsolete.reason,'invalid_input');
    assert.equal(obsolete.diagnostic.path,'$.nativeToolCallId');
    assert.deepEqual(obsolete.diagnostic.allowedFields,['cursor','query']);
    assert.equal(lookups,0);
    const accepted=await call(b,'evidence_list',{query:{nativeToolCallId:'native-123'}},2);
    assert.equal(accepted.kind,'available');assert.equal(lookups,1);
  }finally{abort.abort();b.close();}
});

test('C35-R3 native ID UTF-16 boundary and original metadata access are unchanged',async()=>{
  const ids=['a','a'.repeat(1023),'a'.repeat(1024),'🌍'.repeat(512)];
  const tooLong='🌍'.repeat(512)+'x';
  const accepted=[...ids.map((id,i)=>record('evidence:id-'+i,id)),record('evidence:omitted',tooLong)];
  const port=bindLiveEvidenceAccess({observations:accepted,isActive:()=>true});
  assert.equal(accepted[4].native.nativeToolCallId,undefined);
  assert.ok(accepted[4].native.omittedFields.includes('nativeToolCallId'));
  for(let i=0;i<ids.length;i++){
    const result=port.list(0,{invocationScoped:true},{nativeToolCallId:ids[i]});
    assert.equal(result.kind,'available');
    assert.deepEqual(result.items.map(item=>item.ref),['evidence:id-'+i]);
    assert.equal(port.fetch(result.items[0].ref).value,'exact original');
  }
  assert.equal(port.list(0,{invocationScoped:true},{nativeToolCallId:tooLong}).reason,'invalid_cursor');
  const stop=new AbortController();
  const b=await startMcpBridge({signal:stop.signal,evidenceAccess:port,nativeToolCallIdsScoped:true});
  try{
    const invalid=await call(b,'evidence_list',{query:{nativeToolCallId:tooLong}});
    assert.equal(invalid.reason,'invalid_input');
    assert.equal(invalid.diagnostic.path,'$.query.nativeToolCallId');
    const exact=await call(b,'evidence_list',{query:{nativeToolCallId:ids.at(-1)}},2);
    assert.deepEqual(exact.items.map(item=>item.ref),['evidence:id-3']);
  }finally{stop.abort();b.close();}
});

test('C35-R3 trusted native identity scope is not established by query contents',async()=>{
  const observations=[record('evidence:scoped','same')];
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true});
  const stop=new AbortController();
  const trusted=await startMcpBridge({signal:stop.signal,evidenceAccess:port,nativeToolCallIdsScoped:true});
  const untrusted=await startMcpBridge({signal:stop.signal,evidenceAccess:port});
  try{
    assert.deepEqual((await call(trusted,'evidence_list',{query:{nativeToolCallId:'same'}})).items.map(item=>item.ref),
      ['evidence:scoped']);
    assert.equal((await call(untrusted,'evidence_list',{query:{nativeToolCallId:'same'}})).reason,'native_identity_scope');
    assert.equal((await call(untrusted,'evidence_list',{})).items[0].ref,'evidence:scoped');
    assert.equal((await call(untrusted,'evidence_list',{cursor:'tail'},2)).kind,'available');
  }finally{stop.abort();trusted.close();untrusted.close();}
});

test('C35-R3 4096-position exact query remains cursor-bound without affecting ordinary 512-position scans',()=>{
  const observations=Array.from({length:5000},(_,i)=>record('evidence:entry-'+i,i===4999?'target':'other'));
  const a=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'first'});
  const b=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'second'});
  const q={nativeToolCallId:'target'};
  const first=a.list(0,{invocationScoped:true},q);
  assert.equal(first.kind,'available');assert.equal(first.scanned,4096);
  assert.deepEqual(first.items,[]);assert.ok(first.nextCursor);
  assert.equal(b.list(first.nextCursor,{invocationScoped:true},q).reason,'invalid_cursor');
  assert.equal(a.list(first.nextCursor,{invocationScoped:true},{nativeToolCallId:'other'}).reason,'invalid_cursor');
  const done=a.list(first.nextCursor,{invocationScoped:true},q);
  assert.equal(done.scanned,904);assert.deepEqual(done.items.map(item=>item.index),[4999]);
  assert.equal(done.nextCursor,undefined);
  const ordinary=a.list(0,{invocationScoped:true},{titleContains:'never'});
  assert.equal(ordinary.kind,'available');assert.equal(ordinary.scanned,512);
});

test('C35-R3 actual Controller and Worker discovery preserve the same structured evidence schema',async()=>{
  const stop=new AbortController();const access=bindLiveEvidenceAccess({observations:[],isActive:()=>true});
  const controller=await startMcpBridge({signal:stop.signal,attemptId:'c35r3-controller',
    controllerDelivery:'intent_mcp',evidenceAccess:access});
  const worker=await startMcpBridge({signal:stop.signal,evidenceAccess:access});
  try{
    const ct=await tools(controller),wt=await tools(worker);
    const schema=items=>items.find(t=>t.name==='evidence_list').inputSchema;
    assert.deepEqual(schema(ct),schema(wt));
    assert.deepEqual(Object.keys(schema(ct).properties),['cursor','query']);
    assert.ok(ct.some(item=>item.name==='submit_decision'));
    assert.ok(!wt.some(item=>item.name==='submit_decision'));
    assert.equal(ct.length,wt.length+1);
  }finally{stop.abort();controller.close();worker.close();}
});
