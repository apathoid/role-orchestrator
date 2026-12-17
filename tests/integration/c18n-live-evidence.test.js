import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';
import { bindControllerPreflight } from '../../src/application/controller-preflight.js';
import { projectNativeMetadata } from '../../src/application/native-metadata.js';
import { boundContextItem, compactContext } from '../../src/application/context-bundle.js';
import { bindLiveEvidenceAccess } from '../../src/application/live-evidence.js';
import { providerEvidenceRef } from '../../src/application/evidence-identity.js';
import { materializeControllerIntent } from '../../src/application/controller-intent.js';
import { decodeControllerIntent } from '../../src/core/controller-intent.js';
import { contextItem, observation, receiveProviderObservation } from '../../src/core/observation.js';
import { decode } from '../../src/core/decode.js';
import { setup, final } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

/** @param {string} url @param {number} id @param {string} name @param {unknown} args */
async function call(url,id,name,args) {
  const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}})});
  return {status:response.status,body:await response.json()};
}
/** @param {string} url @param {number} id @param {unknown} [params] */
async function listTools(url,id,params={}) {
  return fetch(url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/list',params})}).then(r=>r.json());
}
const value = response => JSON.parse(response.body.result.content[0].text);
/** @param {string} ref @param {string | undefined} payload */
const sample=(ref,payload)=>observation({ref,completeness:payload===undefined?'truncated':'complete',
  ...(payload===undefined?{}:{value:payload})},
  {kind:'provider_tool',sourceId:'native-tool',receivedAt:123});

test('C18N.1/2 accepted live refs, native provenance, append-only cursor and bounded byte fetch',()=>{
  const nativeRef=providerEvidenceRef('operation','attempt','provider-call');
  const items=Array.from({length:17},(_,i)=>sample(i===0?nativeRef:'evidence:fixture:'+i,'Данные🌍 '+i));
  const port=bindLiveEvidenceAccess({observations:items,isActive:()=>true});
  assert.equal(providerEvidenceRef('operation','attempt','provider-call'),nativeRef);
  const first=port.list();
  assert.equal(first.kind,'available');
  assert.equal(first.items.length,12);
  assert.equal(first.items[0].ref,nativeRef);
  assert.equal(first.items[0].provenance?.kind,'provider_tool');
  assert.equal(first.items[0].source,'provider_reported');
  assert.equal(first.items[0].completeness,'complete');
  assert.equal(first.nextCursor,12);
  assert.equal(first.resumeCursor,12);
  items.push(sample('evidence:late','newly appended'));
  const second=port.list(first.nextCursor);
  assert.equal(second.kind,'available');
  assert.equal(second.items.length,6);
  assert.equal(second.items.at(-1).ref,'evidence:late');
  assert.equal(second.nextCursor,undefined);
  assert.equal(second.resumeCursor,18);
  assert.equal(port.list(18).items.length,0);
  assert.deepEqual(port.list(20),{kind:'unavailable',reason:'invalid_cursor'});
  assert.deepEqual(port.fetch('evidence:foreign'),{kind:'unavailable',reason:'missing'});
  const part1=port.fetch(nativeRef,{offset:0,maxBytes:5});
  assert.equal(part1.kind,'chunk');
  const part2=port.fetch(nativeRef,{offset:part1.nextOffset,maxBytes:100});
  assert.equal(part2.kind,'chunk');
  assert.equal(Buffer.concat([Buffer.from(part1.base64,'base64'),Buffer.from(part2.base64,'base64')]).toString('utf8'),'Данные🌍 0');
  assert.equal(part2.nextOffset,undefined);
  assert.deepEqual(port.fetch(nativeRef,{offset:999}),{kind:'unavailable',reason:'invalid_offset'});
});

test('C18N.2 closed, empty, capture gap and independent historical cursor',()=>{
  let active=true;
  const items=[];
  const port=bindLiveEvidenceAccess({observations:items,isActive:()=>active});
  assert.deepEqual(port.list(),{kind:'available',cursor:0,total:0,items:[],resumeCursor:0});
  items.push(sample('evidence:unavailable',undefined));
  assert.equal(port.list().items[0].completeness,'truncated');
  assert.equal(port.list().items[0].hasCapturedValue,false);
  assert.deepEqual(port.fetch('evidence:unavailable'),{kind:'unavailable',reason:'payload'});
  active=false;
  assert.deepEqual(port.list(),{kind:'unavailable',reason:'closed'});
  assert.deepEqual(port.fetch('evidence:unavailable'),{kind:'unavailable',reason:'closed'});
});

test('C18N.2/4 actual MCP list/fetch, nonblocking preflight and same-turn correction',async()=>{
  const stop=new AbortController();
  let active=true, external=0;
  const observations=[];
  const access=bindLiveEvidenceAccess({observations,isActive:()=>active});
  const preflight=bindControllerPreflight({requestId:'request',events:[],observations,
    profileId:'controller',isActive:()=>active});
  const bridge=await startMcpBridge({signal:stop.signal,attemptId:'correction',controllerDelivery:'intent_mcp',
    isActive:()=>active,evidenceAccess:access,preflightIntent:preflight,
    externalTools:{list:()=>[{id:'echo',description:'fixture',effect:'read',inputSchema:{type:'object'}}],
      async call(){external++;return {status:'completed',effect:'none'};}}});
  try{
    const tools=(await listTools(bridge.url,1)).result.tools;
    const list=tools.find(t=>t.name==='evidence_list');
    const fetch=tools.find(t=>t.name==='evidence_fetch');
    assert.deepEqual(list.inputSchema.properties.cursor.anyOf.slice(0,2),[{type:'integer',minimum:0},{type:'string',enum:['tail']}]);
    assert.deepEqual(Object.keys(list.inputSchema.properties),['cursor','query']);
    assert.equal(Object.hasOwn(list.inputSchema.properties,'nativeToolCallId'),false);
    assert.deepEqual(list.inputSchema.properties.query.properties.nativeToolCallId,
      {type:'string',minLength:1});
    assert.equal(list.inputSchema.properties.query.type,'object');
    assert.equal(list.inputSchema.additionalProperties,false);
    assert.deepEqual(Object.keys(fetch.inputSchema.properties),['ref','representation','offset','maxBytes']);
    assert.match(list.description,/inheritedFields/);
    assert.match(list.description,/hasCapturedValue/);
    assert.match(list.description,/pass resumeCursor as cursor to read later, even after an empty\/exhausted page/);
    assert.match(list.description,/nextCursor signals unexamined positions within total/);
    assert.match(list.description,/canonical ref identifies a record, not proof/);
    assert.match(list.description,/source\/provenance attribute the report/);
    assert.match(list.description,/completeness describes capture, not tool success/);
    assert.match(list.description,/native\.omittedFields marks capture-metadata omissions/);
    assert.match(list.description,/omittedMetadataFields marks projection omissions/);
    assert.match(fetch.description,/not capture completeness or tool status/);
    assert.match(fetch.description,/do not establish full source capture or durable commit/);
    assert.match(fetch.description,/totalBytes/);
    assert.match(fetch.description,/format \(utf8\/json\)/);
    assert.match(fetch.description,/nextOffset \(byte offset for the next chunk\)/);
    assert.match(tools.find(t=>t.name==='submit_decision').description,/need not be repeated/);
    const listed=await call(bridge.url,2,'evidence_list',{});
    assert.deepEqual(value(listed),{kind:'available',cursor:0,total:0,items:[],resumeCursor:0});
    const unknown='evidence:future';
    const intent=(ref,answer)=>({finalAssessment:{overall:'complete',answer,
      requirements:[{requirementId:'r',status:'fulfilled',observationRefs:[ref]}]}});
    const first=await call(bridge.url,3,'submit_decision',{intent:intent(unknown,'before')});
    assert.equal(value(first).kind,'proposal_pending');
    assert.equal(value(first).preflight.kind,'checked');
    assert.equal(value(first).preflight.issues[0].path,'$.finalAssessment.requirements[0].observationRefs[0]');
    assert.equal((await call(bridge.url,4,'echo',{})).status,200);
    assert.equal(external,1);
    observations.push(sample(unknown,'tool complete'));
    const page=value(await call(bridge.url,5,'evidence_list',{cursor:0}));
    assert.equal(page.items[0].ref,unknown);
    assert.equal(page.items[0].hasCapturedValue,true);
    observations.push(sample('evidence:payload-less',undefined));
    const resumed=value(await call(bridge.url,51,'evidence_list',{cursor:page.resumeCursor}));
    assert.equal(resumed.items[0].hasCapturedValue,false);
    assert.equal(resumed.items[0].completeness,'truncated');
    assert.deepEqual(value(await call(bridge.url,52,'evidence_fetch',{ref:'evidence:payload-less'})),
      {kind:'unavailable',reason:'payload'});
    const fetched=value(await call(bridge.url,6,'evidence_fetch',{ref:unknown,offset:0}));
    assert.equal(Buffer.from(fetched.base64,'base64').toString('utf8'),'tool complete');
    const corrected=await call(bridge.url,7,'submit_decision',{
      intent:intent(unknown,'after'),replaces:value(first).proposalRef});
    assert.equal(value(corrected).kind,'proposal_pending');
    assert.deepEqual(value(corrected).preflight.issues,[]);
    const result=await bridge.finalizeDecision();
    assert.equal(result.kind,'intent');
    assert.equal(result.value.finalAssessment.answer,'after');
    active=false;
    assert.deepEqual(value(await call(bridge.url,8,'evidence_list',{})),{kind:'unavailable',reason:'closed'});
  }finally{stop.abort();bridge.close();}
});

test('C18N.4 preflight uses a fresh finding index and cannot veto a registered proposal',async()=>{
  const observations=[sample('evidence:known','confirmed receipt')];
  const preflight=bindControllerPreflight({requestId:'request',events:[],observations,
    profileId:'controller',isActive:()=>true});
  const intent={findings:[{findingId:'one',claim:'claim',subject:'subject',supports:['evidence:known']}],
    finalAssessment:{overall:'complete',answer:'done',findingRefs:['finding:one']}};
  const parsed=decodeControllerIntent(intent);
  assert.equal(parsed.kind,'accepted');
  assert.deepEqual(preflight(parsed.value).issues,[]);
  assert.deepEqual(preflight(parsed.value).issues,[]);
  const stop=new AbortController();
  const bridge=await startMcpBridge({attemptId:'fallback',controllerDelivery:'intent_mcp',
    signal:stop.signal,preflightIntent:()=>{throw Error('optional failed');}});
  try{
    const result=value(await call(bridge.url,1,'submit_decision',{intent}));
    assert.equal(result.kind,'proposal_pending');
    assert.equal(result.preflight.kind,'unchecked');
    assert.equal((await bridge.finalizeDecision()).kind,'intent');
  }finally{stop.abort();bridge.close();}
});

test('C35-R2.1 MCP cursor guidance distinguishes absolute positions from structured traversal',async()=>{
  const stop=new AbortController();
  const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:bindLiveEvidenceAccess({
    observations:[],isActive:()=>true}),nativeToolCallIdsScoped:true});
  try{
    let cursor;
    let tool;
    do{
      const response=(await listTools(bridge.url,301,cursor===undefined?{}:{cursor})).result;
      tool=response.tools.find(item=>item.name===bridge.evidenceListToolName);
      cursor=response.nextCursor;
    }while(!tool&&cursor!==undefined);
    assert.ok(tool);
    assert.match(tool.description,/numeric cursors are absolute observation positions/);
    assert.match(tool.description,/Structured query cursor\.index is a traversal offset/);
    assert.match(tool.description,/copy returned cursors unchanged with the same query/i);
    assert.ok(tool.inputSchema.properties.cursor.anyOf.some(item=>item.type==='object'));
  }finally{stop.abort();await bridge.close();}
});

test('C18N.2 built-ins never shadow colliding native external names',async()=>{
  const stop=new AbortController();
  const observations=[sample('evidence:one','body')];
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true});
  const builtin=['submit_decision','context_list','context_fetch','evidence_list','evidence_fetch'];
  const bridge=await startMcpBridge({signal:stop.signal,attemptId:'collision',controllerDelivery:'intent_mcp',
    evidenceAccess:port,contextAccess:{
      list:()=>({kind:'available',cursor:{revision:0,index:0},items:[]}),
      fetch:async()=>({kind:'unavailable',reason:'missing'}),
      captureArtifact:async()=>undefined,
    },externalTools:{
      list:()=>builtin.map(id=>({id,description:'external '+id,effect:'read',inputSchema:{type:'object'}})),
      async call(name){return {source:'external',name};},
    }});
  try{
    const names=[];
    let cursor;
    do {
      const response=await listTools(bridge.url,100+names.length,cursor===undefined?{}:{cursor});
      names.push(...response.result.tools.map(t=>t.name));
      cursor=response.result.nextCursor;
    }while(cursor!==undefined);
    assert.equal(new Set(names).size,names.length);
    for(const name of builtin)assert.ok(names.includes(name));
    for(const name of [bridge.decisionToolName,bridge.contextListToolName,bridge.contextFetchToolName,
      bridge.evidenceListToolName,bridge.evidenceFetchToolName])assert.ok(name.startsWith('role_orchestrator_'));
    const ext=value(await call(bridge.url,1,'evidence_list',{}));
    assert.deepEqual(ext,{source:'external',name:'evidence_list'});
    assert.equal(value(await call(bridge.url,2,bridge.evidenceListToolName,{})).items[0].ref,'evidence:one');
    assert.equal(value(await call(bridge.url,3,bridge.contextListToolName,{})).kind,'available');
  }finally{stop.abort();bridge.close();}
});

test('C18N.2 existing context/external tools remain on first MCP page when evidence discovery is added',async()=>{
  const stop=new AbortController();
  const bridge=await startMcpBridge({signal:stop.signal,contextAccess:{
    list:()=>({kind:'available',cursor:{revision:0,index:0},items:[]}),
    fetch:async()=>({kind:'unavailable',reason:'missing'}),
    captureArtifact:async()=>undefined,
  },evidenceAccess:bindLiveEvidenceAccess({observations:[],isActive:()=>true}),
  externalTools:{list:()=>[{id:'echo_text',description:'fixture',effect:'read',inputSchema:{type:'object'}}],
    async call(){return {status:'completed',effect:'none'};}}});
  try{
    const first=(await listTools(bridge.url,1)).result;
    assert.deepEqual(first.tools.map(t=>t.name),['context_list','context_fetch','echo_text','evidence_list']);
    const later=(await listTools(bridge.url,2,{cursor:first.nextCursor})).result;
    assert.deepEqual(later.tools.map(t=>t.name),['evidence_fetch']);
  }finally{stop.abort();bridge.close();}
});

test('C18N.7 parsed Unicode Markdown answer survives Intent materialization unchanged',()=>{
  const answer=['# Заголовок','','🌍 🚀 `code`','> цитата','"quoted"'].join('\n');
  const result=materializeControllerIntent({finalAssessment:{overall:'complete',answer}},
    {operationId:'op',attemptId:'attempt',contextCursor:0,profileId:'controller'});
  assert.equal(result.kind,'accepted');
  assert.equal(result.value.finalAssessment.answer,answer);
});

test('C19 optional metadata snapshots current provider fields and omits invalid or oversized fields without rejecting evidence',()=>{
  const report={ref:'native-start',sourceId:'call',kind:'provider_tool',completeness:'complete',
    value:{raw:'原本🧪'},native:{eventKind:'tool_call',nativeToolCallId:'call',title:'inspect',status:'in_progress'}};
  const first=receiveProviderObservation(report,100);
  assert.deepEqual(first.native,report.native);
  report.native.status='completed';
  assert.equal(first.native.status,'in_progress');
  const later=receiveProviderObservation({...report,ref:'native-update',
    native:{eventKind:'tool_call_update',nativeToolCallId:'call'}},101);
  assert.deepEqual(later.native,{eventKind:'tool_call_update',nativeToolCallId:'call'});
  const invalid=receiveProviderObservation({...report,native:{eventKind:'tool_call_update',
    title:'界'.repeat(3000),status:42}},102);
  assert.deepEqual(invalid.native,{eventKind:'tool_call_update',omittedFields:['title','status']});
  assert.deepEqual(invalid.value,report.value);
  assert.equal(invalid.completeness,'complete');
  const restored=decode(contextItem,JSON.parse(JSON.stringify(invalid)));
  assert.equal(restored.kind,'accepted');
  assert.deepEqual(restored.value.native,invalid.native);
  const old=receiveProviderObservation({ref:'old',sourceId:'old',kind:'provider_tool',
    completeness:'complete',value:'old'},103);
  assert.equal(decode(contextItem,JSON.parse(JSON.stringify(old))).value.native,undefined);
  const claim=receiveProviderObservation({...report,kind:'model'},104);
  assert.equal(claim.source,'model_claim');
  assert.equal(claim.native,undefined);
});

test('C35-R5.3 contentKinds metadata is accepted only as a bounded own-property string list',()=>{
  const base={eventKind:'tool_call_update',nativeToolCallId:'call'};
  const accept=native=>{
    const item=receiveProviderObservation({ref:'native-content',sourceId:'call',kind:'provider_tool',
      completeness:'complete',value:{raw:'原本🧪'},native},100);
    assert.ok(item);
    assert.deepEqual(item.value,{raw:'原本🧪'});
    assert.equal(item.completeness,'complete');
    return item;
  };
  const omitted=native=>{
    const item=accept(native);
    assert.equal(item.native.contentKinds,undefined);
    assert.deepEqual(item.native.omittedFields,['contentKinds']);
    const restored=decode(contextItem,JSON.parse(JSON.stringify(item)));
    assert.equal(restored.kind,'accepted');
    assert.deepEqual(restored.value.native,item.native);
    return item;
  };
  assert.deepEqual(accept({...base,contentKinds:[]}).native,{...base,contentKinds:[]});
  assert.deepEqual(accept({...base,contentKinds:['content']}).native.contentKinds,['content']);
  const eight=['content','diff','terminal','session','a','b','c','d'];
  assert.deepEqual(accept({...base,contentKinds:eight}).native.contentKinds,eight);
  assert.deepEqual(accept({...base,contentKinds:['content','diff','content']}).native.contentKinds,['content','diff']);
  const longest='界'.repeat(128);
  assert.deepEqual(accept({...base,contentKinds:[longest]}).native.contentKinds,[longest]);
  const accepted=accept({...base,contentKinds:['content','diff']});
  const restored=decode(contextItem,JSON.parse(JSON.stringify(accepted)));
  assert.equal(restored.kind,'accepted');
  assert.deepEqual(restored.value.native,accepted.native);
  assert.deepEqual(restored.value.value,{raw:'原本🧪'});
  // An own data property explicitly set to undefined is absent, not omitted.
  const absent=accept({...base,contentKinds:undefined});
  assert.equal(absent.native.contentKinds,undefined);
  assert.equal(absent.native.omittedFields,undefined);
  // Malformed lists never produce a partial tag list and never reject evidence.
  for(const contentKinds of [Array.from({length:9},(_,i)=>'k'+i),[''],['x'.repeat(129)],[7],[null],[{}],[['content']],
    [null,'content'],[longest,'x'.repeat(129)]]){
    omitted({...base,contentKinds});
  }
  const sparse=[];
  sparse.length=2;
  sparse[1]='content';
  omitted({...base,contentKinds:sparse});
  let invoked=0;
  const indexed=[];
  Object.defineProperty(indexed,0,{get(){invoked++;return 'content';},enumerable:true});
  omitted({...base,contentKinds:indexed});
  const accessorNative={...base};
  Object.defineProperty(accessorNative,'contentKinds',{get(){invoked++;return ['content'];},enumerable:true});
  omitted(accessorNative);
  assert.equal(invoked,0,'no getter may be invoked by the receiver');
});

test('C35-R5.3 capturedValueBytes stays an optional receiver-validated field without a producer',()=>{
  const base={eventKind:'tool_call_update',nativeToolCallId:'call'};
  const accept=native=>{
    const item=receiveProviderObservation({ref:'native-bytes',sourceId:'call',kind:'provider_tool',
      completeness:'complete',value:{raw:'原本🧪'},native},100);
    assert.ok(item);
    assert.deepEqual(item.value,{raw:'原本🧪'});
    assert.equal(item.completeness,'complete');
    return item;
  };
  for(const capturedValueBytes of [0,42,Number.MAX_SAFE_INTEGER]){
    const item=accept({...base,capturedValueBytes});
    assert.equal(item.native.capturedValueBytes,capturedValueBytes);
    assert.equal(item.native.omittedFields,undefined);
    const restored=decode(contextItem,JSON.parse(JSON.stringify(item)));
    assert.equal(restored.kind,'accepted');
    assert.deepEqual(restored.value.native,item.native);
  }
  for(const capturedValueBytes of [-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'42',null,{},[]]){
    const item=accept({...base,capturedValueBytes});
    assert.equal(item.native.capturedValueBytes,undefined);
    assert.deepEqual(item.native.omittedFields,['capturedValueBytes']);
    const restored=decode(contextItem,JSON.parse(JSON.stringify(item)));
    assert.equal(restored.kind,'accepted');
    assert.deepEqual(restored.value.native,item.native);
  }
  let invoked=0;
  const accessorNative={...base};
  Object.defineProperty(accessorNative,'capturedValueBytes',{get(){invoked++;return 42;},enumerable:true});
  const item=accept(accessorNative);
  assert.equal(item.native.capturedValueBytes,undefined);
  assert.deepEqual(item.native.omittedFields,['capturedValueBytes']);
  assert.equal(invoked,0,'no getter may be invoked by the receiver');
  // The accepted value survives the existing bounded projection unchanged.
  const entry={ref:'evidence:fixture',source:'provider_reported',completeness:'complete',
    provenance:{kind:'provider_tool',sourceId:'call',receivedAt:1},value:'body'};
  const native={...base,contentKinds:['content'],capturedValueBytes:42};
  const full={...entry,native};
  assert.deepEqual(projectNativeMetadata(entry,native,Buffer.byteLength(JSON.stringify(full))),full);
  assert.deepEqual(projectNativeMetadata(entry,native,Buffer.byteLength(JSON.stringify(entry))),entry);
  assert.equal(entry.native,undefined,'projection never mutates the stored record');
});

test('C19 bounded metadata keeps prior refs/provenance and raw retrieval; omissions and continuation remain explicit',()=>{
  const records=Array.from({length:13},(_,i)=>receiveProviderObservation({
    ref:'evidence:fixture:'+i,sourceId:'tool',kind:'provider_tool',completeness:'complete',
    value:'原本🧪 '+i,native:{eventKind:'tool_call_update',nativeToolCallId:'tool',
      title:'界'.repeat(900),status:'completed'}},123));
  const port=bindLiveEvidenceAccess({observations:records,isActive:()=>true});
  const first=port.list();
  assert.equal(first.kind,'available');
  assert.equal(first.items.length,12);
  for(const row of first.items){
    assert.ok(Buffer.byteLength(JSON.stringify(row))<=1536);
    assert.equal(row.provenance.kind,'provider_tool');
    assert.equal(row.native.status,'completed');
    assert.ok(row.omittedMetadataFields.includes('native.title'));
  }
  assert.ok(Buffer.byteLength(JSON.stringify(first))<=24*1024);
  const next=port.list(first.resumeCursor);
  assert.equal(next.items[0].ref,records.at(-1).ref);
  const fetched=port.fetch(records[0].ref,{offset:0});
  assert.equal(fetched.item.ref,records[0].ref);
  assert.equal(Buffer.from(fetched.base64,'base64').toString('utf8'),records[0].value);
});

test('C19 equivalent provider reports keep first metadata and canonical ref; historical list/fetch retains metadata',async()=>{
  let ref;
  const {api,respondErrors}=setup({maxInvocations:2,async respond(invocation,count,observe){
    if(count===1){
      const report={ref:'native-report',kind:'provider_tool',sourceId:'call',completeness:'complete',
        value:'original body',native:{eventKind:'tool_call_update',nativeToolCallId:'call',status:'in_progress',
          title:'Earlier title',kind:'read',inheritedFields:['title','kind']}};
      ref=observe(report);
      assert.match(ref,/^evidence:[a-f0-9]{64}$/);
      assert.equal(observe({...report,native:{...report.native,title:'Later title'}}),ref);
      assert.equal(observe({...report,value:'conflicting payload'}),undefined);
      return final(invocation,{finalAssessment:undefined,nextController:{continue:true}});
    }
    const page=invocation.contextAccess.list();
    assert.equal(page.kind,'available');
    const item=page.items.find(item=>item.ref===ref);
    assert.equal(item.native.status,'in_progress');
    assert.equal(item.native.title,'Earlier title');
    assert.deepEqual(item.native.inheritedFields,['title','kind']);
    const fetched=await invocation.contextAccess.fetch(ref,invocation.operationId,{offset:0});
    assert.equal(fetched.kind,'chunk');
    assert.equal(fetched.item.native.status,'in_progress');
    assert.deepEqual(fetched.item.native.inheritedFields,['title','kind']);
    assert.equal(fetched.item.native.title,'Earlier title');
    assert.equal(Buffer.from(fetched.base64,'base64').toString('utf8'),'original body');
    return final(invocation);
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.equal(state.status,'finished',respondErrors.map(String).join('\n'));
    const accepted=state.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ref);
    assert.equal(accepted.length,1);
    assert.equal(accepted[0].native.status,'in_progress');
    assert.equal(accepted[0].native.title,'Earlier title');
    assert.deepEqual(accepted[0].native.inheritedFields,['title','kind']);
  }finally{await api.close();}
});

test('C19 synthetic directory/fetch representation cost compared with identical records without metadata',()=>{
  const withNative=Array.from({length:120},(_,i)=>receiveProviderObservation({
    ref:'evidence:fixture:'+i,kind:'provider_tool',sourceId:'tool-'+i,completeness:'complete',
    value:'body '+i,native:{eventKind:'tool_call_update',nativeToolCallId:'tool-'+i,
      title:'Native observation '+i,status:'completed'}},100));
  const withoutNative=withNative.map(({native,...base})=>base);
  function measure(records){
    const port=bindLiveEvidenceAccess({observations:records,isActive:()=>true});
    const start=performance.now();
    let cursor=0,pages=0,bytes=0,omissions=0;
    do{
      const page=port.list(cursor);
      assert.equal(page.kind,'available');
      pages++;bytes+=Buffer.byteLength(JSON.stringify(page));
      omissions+=page.items.reduce((sum,row)=>sum+(row.omittedMetadataFields?.length??0),0);
      cursor=page.nextCursor;
    }while(cursor!==undefined);
    const fetch=port.fetch(records[0].ref,{offset:0});
    return {pages,bytes,omissions,fetchBytes:Buffer.byteLength(JSON.stringify(fetch)),elapsedMs:performance.now()-start};
  }
  const baseline=measure(withoutNative),current=measure(withNative);
  const large=measure(withNative.map(item=>({...item,native:{...item.native,title:'界"\\\\'.repeat(250)}})));
  assert.equal(current.pages,baseline.pages);
  assert.equal(current.omissions,0);
  assert.equal(large.pages,baseline.pages);
  assert.equal(large.omissions,withNative.length);
  console.log('C19_DIRECTORY '+JSON.stringify({records:120,baseline,current,large,scope:'synthetic representation, not native model latency'}));
});

test('C19-R.2 complete native metadata fits without temporary partial omission overhead',()=>{
  const base={ref:'evidence:fixture',source:'provider_reported',completeness:'complete',
    provenance:{kind:'provider_tool',sourceId:'call',receivedAt:1},value:'body',
    omittedMetadataFields:['reportedContext']};
  const native={eventKind:'tool_call',status:'ok'};
  const full={...base,native};
  const budget=Buffer.byteLength(JSON.stringify(full));
  assert.deepEqual(projectNativeMetadata(base,native,budget),full);
  assert.deepEqual(projectNativeMetadata(base,undefined,budget),base);
});

test('C19-R.2 omission-only and exact budget boundaries preserve the existing representation',()=>{
  const base={ref:'evidence:fixture',source:'provider_reported',completeness:'complete',
    provenance:{kind:'provider_tool',sourceId:'call',receivedAt:1},value:'original 🧪',
    omittedMetadataFields:['reportedContext']};
  const native={title:'界"\\'.repeat(250)};
  const marker={...base,omittedMetadataFields:['reportedContext','native']};
  const bytes=item=>Buffer.byteLength(JSON.stringify(item));
  assert.deepEqual(projectNativeMetadata(base,native,bytes(marker)),marker);
  assert.deepEqual(projectNativeMetadata(base,native,bytes(marker)-1),base);
  assert.deepEqual(projectNativeMetadata(base,native,bytes(base)),base);
  const item={...base,native};
  assert.deepEqual(boundContextItem(item,bytes(marker)),marker);
  assert.deepEqual(boundContextItem(item,bytes(base)),base);
  assert.deepEqual(compactContext([item],bytes(base)+3,true).context,[base]);
  assert.deepEqual(item.native,native,'projection never mutates the stored snapshot');
});

test('C21 inherited identification is accepted immutably, validated and round-tripped',()=>{
  const report={ref:'sparse',kind:'provider_tool',sourceId:'call',completeness:'complete',
    value:{status:'completed'},native:{eventKind:'tool_call_update',nativeToolCallId:'call',
      title:'Earlier title',kind:'read',status:'completed',inheritedFields:['title','kind']}};
  const item=receiveProviderObservation(report,100);
  assert.deepEqual(item.native,report.native);
  report.native.inheritedFields.pop();
  report.native.title='changed';
  assert.deepEqual(item.native.inheritedFields,['title','kind']);
  assert.equal(item.native.title,'Earlier title');
  const reopened=decode(contextItem,JSON.parse(JSON.stringify(item)));
  assert.equal(reopened.kind,'accepted');
  assert.deepEqual(JSON.parse(JSON.stringify(reopened.value)),JSON.parse(JSON.stringify(item)));
  const malformed=receiveProviderObservation({...report,native:{...report.native,inheritedFields:['status']}},101);
  assert.equal(malformed.native.title,undefined);
  assert.equal(malformed.native.kind,undefined);
  assert.equal(malformed.native.status,'completed');
  assert.ok(malformed.native.omittedFields.includes('inheritedFields'));
  assert.deepEqual(malformed.value,report.value);
  assert.equal(malformed.completeness,'complete');
  const long=receiveProviderObservation({...report,native:{...report.native,title:'界'.repeat(1025),
    inheritedFields:['title','kind']}},102);
  assert.equal(long.native.title,undefined);
  assert.deepEqual(long.native.inheritedFields,['kind']);
  assert.ok(long.native.omittedFields.includes('title'));
});

test('C21 inherited identity and its attribution fit together or are omitted across byte bounds',()=>{
  const base={ref:'evidence:fixture',source:'provider_reported',completeness:'complete',
    provenance:{kind:'provider_tool',sourceId:'call',receivedAt:1},value:'original 🧪'};
  const native={eventKind:'tool_call_update',nativeToolCallId:'call',title:'界"\\'.repeat(220),
    kind:'read',status:'completed',inheritedFields:['title','kind']};
  const item={...base,native};
  const start=Buffer.byteLength(JSON.stringify(base)),end=Buffer.byteLength(JSON.stringify(item));
  for(let budget=start;budget<=end;budget++){
    const projected=projectNativeMetadata(base,native,budget);
    assert.ok(Buffer.byteLength(JSON.stringify(projected))<=budget);
    const fields=projected.native?.inheritedFields??[];
    for(const field of native.inheritedFields) {
      assert.equal(projected.native?.[field]!==undefined,fields.includes(field),
        'attribution and value must be paired at '+budget);
    }
    assert.equal(projected.value,base.value);
  }
  const port=bindLiveEvidenceAccess({observations:[item],isActive:()=>true});
  const row=port.list().items[0];
  assert.equal(row.native.title,undefined);
  assert.deepEqual(row.native.inheritedFields,['kind']);
  assert.ok(row.omittedMetadataFields.includes('native.title'));
  assert.deepEqual(port.fetch(item.ref).item.native,row.native);
  assert.deepEqual(boundContextItem(item,1536).native.inheritedFields,['kind']);
  assert.deepEqual(item.native,native);
});

test('C22 F2/F4 actual MCP argument errors and annotation-only Intent shape; no retrieval on invalid input',async()=>{
  const stop=new AbortController();
  let calls=0;
  const bridge=await startMcpBridge({signal:stop.signal,attemptId:'c22-tools',controllerDelivery:'intent_mcp',
    contextAccess:{list(){calls++;return {kind:'unavailable',reason:'closed'}},
      async fetch(){calls++;return {kind:'unavailable',reason:'closed'}},
      async captureArtifact(){throw Error('not called')}},
    evidenceAccess:{list(){calls++;return {kind:'unavailable',reason:'closed'}},
      fetch(){calls++;return {kind:'unavailable',reason:'closed'}}}});
  try{
    const first=(await listTools(bridge.url,1)).result;
    const second=(await listTools(bridge.url,2,{cursor:first.nextCursor})).result;
    const tools=[...first.tools,...second.tools];
    const decision=tools.find(t=>t.name===bridge.decisionToolName);
    assert.deepEqual(decision.inputSchema,{type:'object',properties:{intent:{},replaces:{type:'string'}},
      required:['intent'],additionalProperties:false});
    for(const part of ['additions?: Action[]','waitPolicy?:','clarification?:','nextController?:','contextRequest?:',
      'Assessment:', 'requirementId:string','unverified','Finding:','after_model_acceptance','nested author','default only to empty arrays']){
      assert.ok(decision.description.includes(part),part);
    }
    assert.match(tools.find(t=>t.name==='context_fetch').description,/maxBytes limits a range response only when offset is supplied/);
    assert.match(tools.find(t=>t.name==='evidence_fetch').description,/maxBytes alone reads from offset 0/);
    const samples=[
      ['context_list',{cursor:false},'$.cursor','an object',undefined,/use 0.*\{revision, index\}.*legacy Decisions.*not valid retrieval cursors/],
      ['context_fetch',{},'$.ref','an object',undefined,/non-empty reference string or an object \{revision, index\}/],
      ['evidence_list',{bogus:1},'$.bogus','a supported field',['cursor','query']],
      ['evidence_fetch',{ref:'x',offset:-1},'$.offset','a non-negative safe integer'],
      ['context_fetch',{ref:'x',bogus:1},'$.bogus','a supported field',['ref','sourceOperationId','offset','maxBytes']],
    ];
    let n=2;
    for(const [name,args,path,expected,allowedFields,hintPattern] of samples){
      const result=value(await call(bridge.url,++n,name,args));
      assert.equal(result.kind,'unavailable');
      assert.equal(result.reason,'invalid_input');
      const {hint,...primary}=result.diagnostic;
      assert.deepEqual(primary,{code:'INVALID_PROPOSAL',path,expected,...(allowedFields&&{allowedFields})});
      if(hintPattern)assert.match(hint,hintPattern);
      else assert.equal(hint,undefined);
    }
    const key='🌍'.repeat(4000);
    const large=value(await call(bridge.url,++n,'evidence_list',{[key]:1}));
    assert.equal(large.reason,'invalid_input');
    assert.equal(large.diagnostic.path.length,512);
    assert.deepEqual(large.diagnostic.allowedFields,['cursor','query']);
    assert.equal(calls,0);
    assert.equal((await bridge.finalizeDecision()).kind,'missing');
  }finally{stop.abort();bridge.close();}
});

test('C26 EV01–EV05: total, absolute indices, tail, positional gap and growth',()=>{
  const records=Array.from({length:19},(_,i)=>sample('evidence:c26-'+i,'body '+i));
  records[12]=sample('evidence:'+ 'x'.repeat(2000),'gap');
  const port=bindLiveEvidenceAccess({observations:records,isActive:()=>true});
  const first=port.list();
  assert.equal(first.total,19);
  assert.deepEqual(first.items.map(item=>item.index),Array.from({length:12},(_,i)=>i));
  const tail=port.list('tail');
  assert.equal(tail.cursor,7);
  assert.equal(tail.total,19);
  assert.deepEqual(tail.items.map(item=>item.index),Array.from({length:12},(_,i)=>i+7));
  assert.deepEqual(tail.items[5],{kind:'unavailable',index:12,reason:'budget'});
  assert.equal(tail.resumeCursor,19);
  assert.equal(tail.nextCursor,undefined);
  records.push(sample('evidence:c26-later','new'));
  const next=port.list(tail.resumeCursor);
  assert.equal(next.total,20);
  assert.equal(next.items[0].index,19);
  assert.equal(next.resumeCursor,20);
  assert.equal(port.list(20).total,20);
  assert.equal(port.list(21).reason,'invalid_cursor');
  const empty=bindLiveEvidenceAccess({observations:[],isActive:()=>true}).list('tail');
  assert.deepEqual(empty,{kind:'available',cursor:0,total:0,items:[],resumeCursor:0});
});

test('C35-R3 exact scoped native query and structured continuation at actual MCP boundary',async()=>{
  const records=Array.from({length:40},(_,i)=>receiveProviderObservation({
    ref:'evidence:c26-native-'+i,kind:'provider_tool',sourceId:'native',completeness:'complete',
    value:{status:i===39?'completed':'in_progress',json:'{"delta":"opaque"}'},
    native:i===1?undefined:{eventKind:'tool_call_update',nativeToolCallId:i%3===0?'same':'other',
      ...(i===0?{title:'界'.repeat(950)}:{})}},123));
  let active=true;
  const access=bindLiveEvidenceAccess({observations:records,isActive:()=>active});
  const stop=new AbortController();
  const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:access,nativeToolCallIdsScoped:true});
  const unsupported=await startMcpBridge({signal:stop.signal,evidenceAccess:access});
  const query={nativeToolCallId:'same',direction:'oldest'};
  try{
    const first=value(await call(bridge.url,1,'evidence_list',{query}));
    assert.equal(first.kind,'available');assert.equal(first.total,40);
    assert.deepEqual(first.items.map(item=>item.index),Array.from({length:12},(_,i)=>i*3));
    assert.ok(first.nextCursor&&first.nextCursor.index>=34);
    assert.ok(first.scanned>0);
    records.push(receiveProviderObservation({ref:'evidence:c26-native-late',kind:'provider_tool',sourceId:'native',
      completeness:'complete',native:{nativeToolCallId:'same'},value:'late'},123));
    const next=value(await call(bridge.url,2,'evidence_list',{cursor:first.resumeCursor,query}));
    assert.equal(next.total,40);
    assert.deepEqual(next.items.map(item=>item.index),[36,39]);
    assert.equal(next.resumeCursor.index,40);
    assert.equal(next.nextCursor,undefined);
    const grown=value(await call(bridge.url,3,'evidence_list',{cursor:next.resumeCursor,query}));
    assert.deepEqual(grown.items.map(item=>item.index),[40]);
    assert.equal(grown.total,41);
    const zero=value(await call(bridge.url,4,'evidence_list',{query:{nativeToolCallId:'SAME'}}));
    assert.equal(zero.kind,'available');assert.deepEqual(zero.items,[]);assert.equal(zero.scanned,41);
    assert.equal(zero.nextCursor,undefined);
    assert.equal(value(await call(bridge.url,5,'evidence_list',{cursor:'tail',query})).reason,'invalid_cursor');
    assert.equal(value(await call(unsupported.url,6,'evidence_list',{query})).reason,'native_identity_scope');
    assert.equal(value(await call(unsupported.url,7,'evidence_list',{})).kind,'available');
    const obsolete=value(await call(bridge.url,8,'evidence_list',{nativeToolCallId:'same'}));
    assert.equal(obsolete.reason,'invalid_input');
    assert.equal(obsolete.diagnostic.path,'$.nativeToolCallId');
    assert.deepEqual(obsolete.diagnostic.allowedFields,['cursor','query']);
    active=false;
    assert.equal(value(await call(bridge.url,9,'evidence_list',{query})).reason,'closed');
  }finally{stop.abort();bridge.close();unsupported.close();}
});

test('C26 RF/VL: live positions resolve canonical identity and exact saved values, not durable citations',async()=>{
  const payloads=['',false,0,null,'Данные🌍',{status:'completed',type:'tool_call_update',json:'{"output":"46 tests passed"}'},[0,false,null]];
  const records=payloads.map((payload,i)=>observation({ref:'evidence:c26-value-'+i,
    completeness:i===5?'truncated':'complete',value:payload},{kind:'provider_tool',sourceId:'fixture',receivedAt:123}));
  records.push(sample('evidence:missing-value',undefined));
  let active=true;
  const access=bindLiveEvidenceAccess({observations:records,isActive:()=>active});
  const stop=new AbortController();
  const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:access,attemptId:'c26',controllerDelivery:'intent_mcp'});
  try {
    for(const [i,payload] of payloads.entries()){
      const positional=value(await call(bridge.url,1,'evidence_fetch',{ref:{index:i}}));
      const canonical=value(await call(bridge.url,2,'evidence_fetch',{ref:records[i].ref,representation:'value'}));
      assert.equal(positional.kind,'value');
      assert.deepEqual(positional,canonical);
      assert.deepEqual(positional.value,payload);
      assert.equal(positional.item.ref,records[i].ref);
      assert.equal(positional.item.completeness,records[i].completeness);
      assert.deepEqual(positional.item.provenance,records[i].provenance);
      assert.equal(Object.hasOwn(positional,'base64'),false);
    }
    assert.equal(value(await call(bridge.url,3,'evidence_fetch',{ref:{index:7}})).reason,'payload');
    assert.equal(value(await call(bridge.url,4,'evidence_fetch',{ref:{index:100}})).reason,'missing');
    for(const ref of [{index:-1},{index:0,revision:0},{index:0.1}])
      assert.equal(value(await call(bridge.url,5,'evidence_fetch',{ref})).reason,'invalid_input');
    for(const range of [{offset:0},{maxBytes:0}])
      assert.equal(value(await call(bridge.url,6,'evidence_fetch',{ref:{index:4},representation:'value',...range})).reason,'invalid_input');
    const first=value(await call(bridge.url,7,'evidence_fetch',{ref:{index:4},maxBytes:3}));
    const second=value(await call(bridge.url,8,'evidence_fetch',{ref:{index:4},representation:'chunk',offset:first.nextOffset}));
    assert.equal(first.kind,'chunk');
    assert.equal(second.kind,'chunk');
    assert.equal(Buffer.concat([Buffer.from(first.base64,'base64'),Buffer.from(second.base64,'base64')]).toString('utf8'),payloads[4]);
    const decision=value(await call(bridge.url,9,'submit_decision',{intent:{finalAssessment:{overall:'complete',answer:'done',observationRefs:[{index:0}]}}}));
    assert.equal(decision.kind,'rejected');
    active=false;
    assert.equal(value(await call(bridge.url,10,'evidence_fetch',{ref:{index:0}})).reason,'closed');
  }finally{stop.abort();bridge.close();}
});

test('C26 VL: actual wire fits full value or implicit positive first chunk; explicit value is not silently changed',async()=>{
  const values=['x'.repeat(32*1024),'\\\"'.repeat(100*1024),'界🌍'.repeat(90*1024)];
  const records=values.map((v,i)=>sample('evidence:c26-wire-'+i,v));
  const stop=new AbortController();
  const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:bindLiveEvidenceAccess({observations:records,isActive:()=>true})});
  try{
    const full=value(await call(bridge.url,1,'evidence_fetch',{ref:records[0].ref}));
    assert.equal(full.kind,'value');assert.equal(full.value,values[0]);
    const explicit=value(await call(bridge.url,2,'evidence_fetch',{ref:records[1].ref,representation:'value'}));
    assert.equal(explicit.kind,'unavailable');assert.equal(explicit.reason,'budget');
    for(const i of [1,2]){
      const id='\\\"'.repeat(7000);
      const response=await call(bridge.url,id,'evidence_fetch',{ref:records[i].ref});
      assert.equal(response.status,200);
      assert.equal(response.body.id,id);
      assert.ok(Buffer.byteLength(JSON.stringify(response.body))<=256*1024);
      const fallback=value(response);
      assert.equal(fallback.kind,'chunk');
      assert.equal(fallback.offset,0);assert.ok(fallback.nextOffset>0);
      assert.equal(fallback.totalBytes,Buffer.byteLength(values[i]));
      assert.deepEqual(Buffer.from(fallback.base64,'base64'),Buffer.from(values[i]).subarray(0,fallback.nextOffset));
      assert.equal(Object.hasOwn(fallback,'value'),false);
    }
  }finally{stop.abort();bridge.close();}
});

test('C26 NC: source identity survives directory omission, but not ingress omission or invocation change',()=>{
  const long='界'.repeat(600), lost='界'.repeat(1025);
  const record=(ref,id)=>receiveProviderObservation({ref,kind:'provider_tool',sourceId:'native',
    completeness:'truncated',native:{nativeToolCallId:id,status:'completed'},value:'saved'},123);
  const accepted=[record('evidence:projection',long),record('evidence:ingress',lost),record('evidence:scope','same')];
  const port=bindLiveEvidenceAccess({observations:accepted,isActive:()=>true});
  assert.equal(accepted[0].native.nativeToolCallId,long);
  assert.equal(accepted[1].native.nativeToolCallId,undefined);
  assert.ok(accepted[1].native.omittedFields.includes('nativeToolCallId'));
  const query=nativeToolCallId=>({nativeToolCallId});
  const scope={invocationScoped:true};
  const match=port.list(0,scope,query(long));
  assert.equal(match.items.length,1);
  assert.equal(match.items[0].ref,accepted[0].ref);
  assert.equal(match.items[0].native?.nativeToolCallId,undefined);
  assert.ok(match.items[0].omittedMetadataFields.includes('native.nativeToolCallId'));
  assert.equal(match.items[0].completeness,'truncated');
  assert.deepEqual(port.list(0,scope,query(lost)),{kind:'unavailable',reason:'invalid_cursor'});
  const other=bindLiveEvidenceAccess({observations:[record('evidence:other','same')],isActive:()=>true});
  assert.equal(other.list(0,scope,query('same')).items[0].ref,'evidence:other');
  assert.equal(port.list(0,scope,query('same')).items[0].ref,'evidence:scope');
  assert.equal(other.fetch({index:0}).item.ref,'evidence:other');
  assert.equal(other.fetch(accepted[0].ref).reason,'missing');
});

test('C26 EV: a traversal captures one length, including tail and growth on subsequent calls',()=>{
  const records=[sample('evidence:first','one')];
  let append=true;
  const observations=new Proxy(records,{get(target,key,receiver){
    if(key==='0'&&append){append=false;target.push(sample('evidence:later','two'));}
    return Reflect.get(target,key,receiver);
  }});
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true});
  const tail=port.list('tail');
  assert.equal(tail.total,1);
  assert.equal(tail.resumeCursor,1);
  assert.equal(tail.nextCursor,undefined);
  assert.deepEqual(tail.items.map(x=>x.index),[0]);
  const resumed=port.list(tail.resumeCursor);
  assert.equal(resumed.total,2);
  assert.deepEqual(resumed.items.map(x=>x.index),[1]);
});

test('C26 VL: exact 256 KiB serialized envelope boundary with actual escaped request ID',async()=>{
  const records=[sample('evidence:boundary','')];
  const stop=new AbortController();
  const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:bindLiveEvidenceAccess({observations:records,isActive:()=>true})});
  try{
    const id=String.fromCharCode(34,92).repeat(7000);
    const empty=await call(bridge.url,id,'evidence_fetch',{ref:{index:0}});
    assert.equal(value(empty).kind,'value');
    const length=256*1024-Buffer.byteLength(JSON.stringify(empty.body));
    records[0]=sample('evidence:boundary','x'.repeat(length));
    const at=await call(bridge.url,id,'evidence_fetch',{ref:{index:0},representation:'value'});
    assert.equal(value(at).kind,'value');
    assert.equal(Buffer.byteLength(JSON.stringify(at.body)),256*1024);
    records[0]=sample('evidence:boundary','x'.repeat(length+1));
    const over=await call(bridge.url,id,'evidence_fetch',{ref:{index:0}});
    assert.equal(value(over).kind,'chunk');
    assert.ok(value(over).nextOffset>0);
    assert.ok(Buffer.byteLength(JSON.stringify(over.body))<=256*1024);
    const explicit=await call(bridge.url,id,'evidence_fetch',{ref:{index:0},representation:'value'});
    assert.equal(value(explicit).reason,'budget');
    assert.equal(value(await call(bridge.url,1,'evidence_fetch',{ref:{index:0},maxBytes:0})).reason,'budget');
    const exhausted=value(await call(bridge.url,2,'evidence_fetch',{ref:{index:0},offset:length+1,maxBytes:0}));
    assert.equal(exhausted.kind,'chunk');assert.equal(exhausted.base64,'');assert.equal(exhausted.nextOffset,undefined);
  }finally{stop.abort();bridge.close();}
});

test('C26 probe: directory, sparse/zero matches, growth and actual MCP value/chunk serialization',async()=>{
  const records=Array.from({length:12000},(_,i)=>receiveProviderObservation({
    ref:'evidence:probe-'+i,kind:'provider_tool',sourceId:'probe',completeness:'complete',
    value:'stored',native:{nativeToolCallId:i%100===0?'sparse':'other'}},123));
  let scanned=0;
  const observations=new Proxy(records,{get(target,key,receiver){
    if(typeof key==='string'&&/^[0-9]+$/.test(key))scanned++;
    return Reflect.get(target,key,receiver);
  }});
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true});
  function measure(cursor,query,repeat=1){
    const t=performance.now();scanned=0;let page;
    for(let i=0;i<repeat;i++)page=port.list(cursor,query?{invocationScoped:true}:undefined,query);
    return {ms:performance.now()-t,repeat,scanned,returned:page.items.length,resume:page.resumeCursor,next:page.nextCursor};
  }
  const ordinary=measure(5000,undefined,100),tail=measure('tail',undefined,100);
  const sparseQuery={nativeToolCallId:'sparse'},zeroQuery={nativeToolCallId:'not-present'};
  const sparse=measure(0,sparseQuery),continued=measure(sparse.resume,sparseQuery);
  const zero=measure(0,zeroQuery);
  let exhausted=zero,iterations=1;
  while(exhausted.next!==undefined){
    exhausted=measure(exhausted.next,zeroQuery);iterations++;
    assert.ok(iterations<=24);
  }
  records.push(receiveProviderObservation({ref:'evidence:grown',kind:'provider_tool',sourceId:'probe',
    completeness:'complete',native:{nativeToolCallId:'not-present'},value:'new'},123));
  const growth=measure(exhausted.resume,zeroQuery);
  assert.equal(ordinary.scanned,1200);assert.equal(tail.scanned,1200);
  assert.equal(sparse.returned,12);assert.equal(continued.returned,12);
  assert.equal(zero.scanned,4096);assert.equal(iterations,3);
  assert.equal(growth.scanned,1);assert.equal(growth.returned,1);
  records.push(sample('evidence:probe-value','界'.repeat(16000)));
  records.push(sample('evidence:probe-escape',String.fromCharCode(34,92).repeat(512*1024)));
  const stop=new AbortController();const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:port});
  try{
    const rpc=async(args,repeat=1)=>{const start=performance.now();let wireBytes=0,last;
      for(let i=0;i<repeat;i++){const response=await call(bridge.url,i+1,'evidence_fetch',args);
        assert.equal(response.status,200);wireBytes+=Buffer.byteLength(JSON.stringify(response.body));last=value(response);}
      return {ms:performance.now()-start,repeat,wireBytes,kind:last.kind};};
    const full=await rpc({ref:'evidence:probe-value'},8);
    const t=performance.now();let offset=0,chunks=0,chunkWireBytes=0;const parts=[];
    do{const response=await call(bridge.url,++chunks,'evidence_fetch',{ref:'evidence:probe-value',offset});
      const chunk=value(response);assert.equal(chunk.kind,'chunk');
      parts.push(Buffer.from(chunk.base64,'base64'));offset=chunk.nextOffset;
      chunkWireBytes+=Buffer.byteLength(JSON.stringify(response.body));
    }while(offset!==undefined);
    assert.equal(Buffer.concat(parts).toString('utf8'),records.at(-2).value);
    const chunked={ms:performance.now()-t,chunks,wireBytes:chunkWireBytes};
    const escaped=await rpc({ref:'evidence:probe-escape'},8);
    assert.equal(full.kind,'value');assert.equal(escaped.kind,'chunk');
    console.log('C26_EVIDENCE_PROBE '+JSON.stringify({scope:'synthetic source records and real loopback MCP serialization; not native model latency',ordinary,tail,sparse,continued,zero,growth,full,chunked,escaped}));
  }finally{stop.abort();bridge.close();}
});

test('C26 bounded tools/list keeps complete live access contract and collision aliases in shortened page',async()=>{
  async function listing(filler){
    const stop=new AbortController();
    const bridge=await startMcpBridge({signal:stop.signal,
      evidenceAccess:bindLiveEvidenceAccess({observations:[],isActive:()=>true}),
      externalTools:{list:()=>[
        {id:'evidence_list',description:'x'.repeat(filler),inputSchema:{type:'object'},effect:'read'},
        {id:'evidence_fetch',description:'external',inputSchema:{type:'object'},effect:'read'}],
        async call(){return {status:'completed',effect:'none'};}}});
    try{
      const data=await listTools(bridge.url,1);
      const tools=data.result.tools;
      assert.deepEqual(tools.map(t=>t.name),['evidence_list','evidence_fetch',bridge.evidenceListToolName,bridge.evidenceFetchToolName]);
      assert.equal(tools[0].description.length,filler);
      const external=value(await call(bridge.url,2,'evidence_fetch',{}));
      assert.equal(external.status,'completed');
      const listed=value(await call(bridge.url,3,bridge.evidenceListToolName,{cursor:'tail'}));
      assert.equal(listed.total,0);
      return {data,tools};
    }finally{stop.abort();bridge.close();}
  }
  const full=await listing(0);
  // C31 optional read hints are fitted after original descriptions. Force
  // overflow of the original page, not merely of the optional annotations.
  const original=structuredClone(full.data);
  delete original.result.tools[2].annotations;
  delete original.result.tools[3].annotations;
  const filler=256*1024-Buffer.byteLength(JSON.stringify(original))+1;
  const bounded=await listing(filler);
  assert.ok(Buffer.byteLength(JSON.stringify(bounded.data))<=256*1024);
  for(const i of [2,3]){
    assert.deepEqual(bounded.tools[i].inputSchema,full.tools[i].inputSchema);
    assert.ok(bounded.tools[i].description.length<full.tools[i].description.length);
  }
  assert.match(bounded.tools[2].description,/total.*tail.*resumeCursor.*nativeToolCallId/);
  assert.match(bounded.tools[3].description,/canonical ref or \{index\}.*exact saved value.*first chunk.*Explicit value never falls back.*offset\/maxBytes/);
});

test('C26-R RI01–07/12: every live representation isolates accepted value and metadata',()=>{
  const report=receiveProviderObservation({ref:'evidence:read-integrity',kind:'provider_tool',sourceId:'native',
    exitCode:1,completeness:'complete',reportedContext:{location:'src/a',version:'v1'},
    native:{nativeToolCallId:'call',title:'original',kind:'execute',inheritedFields:['title','kind']},
    value:JSON.parse('{"status":"failed","nested":[{"result":1},[false,null]],"__proto__":{"owned":true},"constructor":{"literal":true}}')},123);
  const artifact=observation({ref:'evidence:artifact',completeness:'complete',
    artifact:{ref:'sha256:'+'a'.repeat(64),size:5,originalSize:5,truncated:false}},
    {kind:'host_transport',sourceId:'artifact',receivedAt:123});
  const summary=observation({ref:'summary:1',completeness:'complete',value:'summary',
    summary:{author:'model',coveredObservationRefs:[report.ref]}},{kind:'model',sourceId:'model',receivedAt:123});
  const receipt=observation({ref:'host:tool:1',completeness:'complete',value:{status:'completed',output:{rows:[1,2]}}},
    {kind:'host_transport',sourceId:'external',receivedAt:123});
  const records=[report,artifact,summary,receipt];
  const saved=structuredClone(records);let active=true;
  const port=bindLiveEvidenceAccess({observations:records,isActive:()=>active});
  const attempt=fn=>{try{fn()}catch(error){if(!(error instanceof TypeError))throw error;}};
  function alter(row){
    if(row.provenance){attempt(()=>row.provenance.sourceId='changed');if(row.provenance.exit)attempt(()=>row.provenance.exit.code=0);}
    if(row.reportedContext)attempt(()=>delete row.reportedContext.location);
    if(row.native?.inheritedFields)attempt(()=>row.native.inheritedFields.push('status'));
    if(row.native)attempt(()=>row.native.title='changed');
    if(row.artifact)attempt(()=>row.artifact.size=0);
    if(row.summary)attempt(()=>row.summary.coveredObservationRefs.length=0);
  }
  const first=port.fetch(report.ref), second=port.fetch({index:0});
  assert.equal(first.kind,'value');assert.equal(second.kind,'value');
  attempt(()=>first.value.status='completed');
  attempt(()=>first.value.nested[0].result=42);
  attempt(()=>first.value.nested[1].push('extra'));
  attempt(()=>delete first.value.constructor);
  attempt(()=>first.value.__proto__.owned=false);
  attempt(()=>first.value.added=true);
  alter(first.item);
  assert.deepEqual(second.value,saved[0].value,'independent value consumer');
  assert.deepEqual(port.fetch(report.ref).value,saved[0].value);
  for(const page of [port.list(),port.list('tail'),port.list(0,{invocationScoped:true},{nativeToolCallId:'call'})]){
    assert.equal(page.kind,'available');for(const row of page.items)alter(row);
  }
  const chunk=port.fetch({index:0},{offset:0});
  assert.equal(chunk.kind,'chunk');alter(chunk.item);
  assert.equal(Buffer.from(chunk.base64,'base64').toString('utf8'),JSON.stringify(saved[0].value));
  const summaryValue=port.fetch(summary.ref);alter(summaryValue.item);
  const receiptValue=port.fetch(receipt.ref);attempt(()=>receiptValue.value.output.rows.length=0);
  active=false;
  attempt(()=>second.value.nested.length=0);alter(second.item);
  assert.equal(port.fetch(report.ref).reason,'closed');assert.equal(port.list().reason,'closed');
  assert.deepEqual(records,saved,'all accepted records including host metadata remain unchanged');
});

test('C26-R MP01–07: directory-only index does not consume fetch projection budget',async()=>{
  const ref='evidence:'+'r'.repeat(100);
  const record=receiveProviderObservation({ref,kind:'provider_tool',sourceId:'s'.repeat(1024),completeness:'complete',
    reportedContext:{location:'p'},native:{nativeToolCallId:'call',kind:'execute',title:'t',inheritedFields:['title','kind']},
    value:'stored'},123);
  record.providerRef='provider';
  const base={ref:record.ref,source:record.source,completeness:record.completeness,providerRef:record.providerRef,
    provenance:record.provenance,reportedContext:record.reportedContext};
  const pad=1376-Buffer.byteLength(JSON.stringify(base));
  assert.ok(pad>0);record.reportedContext.location+='p'.repeat(pad);
  assert.equal(Buffer.byteLength(JSON.stringify(base)),1376);
  const records=Array.from({length:18},(_,i)=>i===17?record:sample('evidence:prior-'+i,'prior'));
  const port=bindLiveEvidenceAccess({observations:records,isActive:()=>true});
  const directory=port.list(17).items[0];
  assert.equal(directory.index,17);assert.ok(directory.omittedMetadataFields.includes('reportedContext'));
  const canonical=port.fetch(ref);const positional=port.fetch({index:17});
  assert.deepEqual(canonical,positional);assert.equal(canonical.kind,'value');
  assert.deepEqual(canonical.item.provenance,record.provenance);
  assert.deepEqual(canonical.item.reportedContext,record.reportedContext);
  assert.equal(canonical.item.providerRef,record.providerRef);
  assert.equal(canonical.item.index,undefined);
  assert.equal(canonical.item.hasCapturedValue,true);
  const chunk=port.fetch(ref,{offset:0});
  assert.deepEqual(chunk.item,canonical.item);
  assert.equal(Buffer.byteLength(JSON.stringify(canonical.item))<=1536,true);
  assert.deepEqual(canonical.item.native?.inheritedFields,record.native.inheritedFields);
  // A separate exact native metadata boundary: full metadata fits fetch only.
  const n=receiveProviderObservation({ref:'evidence:native-boundary',kind:'provider_tool',sourceId:'source',
    completeness:'complete',native:{nativeToolCallId:'same',title:'t',kind:'execute',inheritedFields:['title','kind']},
    reportedContext:{location:'p'.repeat(300)},value:'stored'},123);
  const primary={ref:n.ref,source:n.source,completeness:n.completeness,provenance:n.provenance,reportedContext:n.reportedContext};
  const nativePad=1536-Buffer.byteLength(JSON.stringify({...primary,native:n.native}));
  // Keep the accepted title within its ingress bound; use location for the rest.
  n.native.title+='t'.repeat(Math.min(nativePad,1000));n.reportedContext.location+='p'.repeat(Math.max(0,nativePad-1000));
  assert.equal(Buffer.byteLength(JSON.stringify({...primary,native:n.native})),1536);
  records.push(n);
  const nativeValue=port.fetch(n.ref);
  assert.deepEqual(nativeValue.item.native,n.native);
  assert.equal(nativeValue.item.hasCapturedValue,undefined);
  assert.ok(port.list(18).items[0].omittedMetadataFields?.length);
  // Implicit fallback must carry the same fetch metadata (no directory index).
  record.value='x'.repeat(300*1024);
  const stop=new AbortController();const bridge=await startMcpBridge({signal:stop.signal,evidenceAccess:port});
  try{
    const reply=value(await call(bridge.url,1,'evidence_fetch',{ref:{index:17}}));
    assert.equal(reply.kind,'chunk');assert.deepEqual(reply.item,JSON.parse(JSON.stringify(canonical.item)));
  }finally{stop.abort();bridge.close();}
});

test('C26-R RI13–14: accepted deep and wide JSON remains exact without a new clone depth boundary',()=>{
  const results=[];
  for(const shape of ['object','array','mixed']){
    let accepted=0;
    for(const depth of [100,500,1000,1500,2000,2500,3000]){
      let payload={leaf:'opaque {"x":1}',zero:-0};
      for(let i=0;i<depth;i++)payload=shape==='object'||(shape==='mixed'&&i%2===0)?{v:payload}:[payload];
      let record,original;
      try{
        record=receiveProviderObservation({ref:'evidence:depth',kind:'provider_tool',sourceId:'native',completeness:'complete',value:payload},123);
        assert.ok(record);
        original=JSON.stringify(record.value);
      }catch(error){
        if(!(error instanceof RangeError))throw error;
        results.push({shape,depth,ingressOrOldSerialization:'RangeError'});continue;
      }
      accepted++;
      let standardClone='ok';
      try{structuredClone(record.value)}catch(error){if(!(error instanceof RangeError))throw error;standardClone=error.name;}
      const port=bindLiveEvidenceAccess({observations:[record],isActive:()=>true});
      const result=port.fetch(record.ref);
      assert.equal(result.kind,'value');
      assert.equal(JSON.stringify(result.value),original);
      let leaf=result.value;
      for(let i=0;i<depth;i++)leaf=Array.isArray(leaf)?leaf[0]:leaf.v;
      assert.equal(Object.is(leaf.zero,-0),true);
      leaf.leaf='changed';
      assert.equal(JSON.stringify(port.fetch({index:0}).value),original);
      let offset=0;const chunks=[];
      do{
        const chunk=port.fetch({index:0},{offset});
        assert.equal(chunk.kind,'chunk');chunks.push(Buffer.from(chunk.base64,'base64'));offset=chunk.nextOffset;
      }while(offset!==undefined);
      assert.equal(Buffer.concat(chunks).toString('utf8'),original);
      results.push({shape,depth,accepted:true,standardClone,bytes:Buffer.byteLength(original)});
    }
    assert.ok(accepted>=3);
  }
  const payload=Object.fromEntries(Array.from({length:20000},(_,i)=>['k'+i,{v:i,a:[null,false,{},[]]}]));
  const record=receiveProviderObservation({ref:'evidence:wide',kind:'provider_tool',sourceId:'native',completeness:'complete',value:payload},123);
  const original=JSON.stringify(record.value);
  const port=bindLiveEvidenceAccess({observations:[record],isActive:()=>true});
  const result=port.fetch({index:0});
  assert.equal(JSON.stringify(result.value),original);
  result.value.k19999.a.push('changed');
  assert.equal(JSON.stringify(port.fetch(record.ref).value),original);
  console.log('C26R_JSON_RANGE '+JSON.stringify({node:process.version,results,wideBytes:Buffer.byteLength(original)}));
});

test('C26-R MP03: exact primary provenance threshold uses no directory index on either fetch path',()=>{
  const record=receiveProviderObservation({ref:'evidence:'+'r'.repeat(220),kind:'provider_tool',sourceId:'s'.repeat(900),
    completeness:'complete',value:'x'},123);
  record.providerRef='alias';
  const base={ref:record.ref,source:record.source,completeness:record.completeness,providerRef:record.providerRef,provenance:record.provenance};
  const pad=1376-Buffer.byteLength(JSON.stringify(base));
  assert.ok(pad>0&&900+pad<=1024);
  record.provenance.sourceId+='s'.repeat(pad);
  assert.equal(Buffer.byteLength(JSON.stringify(base)),1376);
  const port=bindLiveEvidenceAccess({observations:[record],isActive:()=>true});
  const row=port.list().items[0];
  assert.equal(row.index,0);assert.equal(row.provenance,undefined);assert.ok(row.omittedMetadataFields.includes('provenance'));
  const canonical=port.fetch(record.ref),positional=port.fetch({index:0});
  assert.deepEqual(canonical,positional);
  assert.deepEqual(canonical.item.provenance,record.provenance);
  assert.deepEqual(port.fetch(record.ref,{offset:0}).item,canonical.item);
});
