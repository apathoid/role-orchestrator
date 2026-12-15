import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindLiveEvidenceAccess} from '../../src/application/live-evidence.js';
import {boundContextItem} from '../../src/application/context-bundle.js';
import {setup,final} from '../fixtures/application.js';
import {bindContextAccess} from '../../src/application/context-access.js';
import {createOperation} from '../../src/core/operation.js';
import {request,outcome} from '../fixtures/core.js';
const row=(ref,id='same',title='Read file',more={})=>({ref,source:'provider_reported',completeness:'complete',
  provenance:{kind:'provider_tool',sourceId:id,receivedAt:1},native:{nativeToolCallId:id,namespace:'one',kind:'read',
    eventKind:'tool_call_update',title,status:'completed',contentKinds:['content']},value:'ab🚀"\\漢字'.repeat(100),...more});
test('C35 live filtered directory: prefix, scope, preview, append and original fetch',()=>{
  let active=true;
  const observations=[row('a'),row('b','different'),row('c'),row('d','same','Other',{native:{nativeToolCallId:'same',namespace:'other',title:'Other'}})];
  const port=bindLiveEvidenceAccess({observations,isActive:()=>active,scopeId:'test-one',attemptId:'a1'});
  const scoped={invocationScoped:true},query={relatedTo:'a',nativeKind:'read',titleContains:'Read',contentKinds:['content'],limit:1,direction:'newest',previewBytes:24};
  const first=port.list(0,scoped,query);
  assert.equal(first.kind,'available');assert.equal(first.items[0].ref,'c');
  assert.equal(first.items[0].preview.kind,'prefix');assert.ok(first.items[0].preview.truncated);
  assert.ok(Buffer.byteLength(JSON.stringify(first.items[0].preview.text))-2<=24);
  observations.push(row('e'));
  const second=port.list(first.nextCursor,scoped,query);
  assert.equal(second.items[0].ref,'a');assert.equal(second.nextCursor,undefined);
  assert.equal(port.list(first.nextCursor,scoped,{...query,titleContains:'Other'}).reason,'invalid_cursor');
  assert.equal(port.list(second.resumeCursor,scoped,query).items[0].ref,'e');
  assert.equal(port.fetch('c').value,observations[2].value);
  assert.equal(port.list(0,scoped,{relatedTo:'outside'}).reason,'unknown_correlation');
  assert.equal(port.list(0,undefined,{nativeToolCallId:'same'}).reason,'native_identity_scope');
  assert.equal(port.list(0).items[0].preview,undefined);
  active=false;assert.equal(port.list(0,scoped,query).reason,'closed');
});
test('C35 history filtered directory: authorized anchor, distinct attempts and no artifact reads',async()=>{
  const state=createOperation('op',request(),'auth',{maxInvocations:20,maxConcurrentInvocations:2});
  const first=row('first'),second=row('second'),foreign=row('other-attempt');
  state.events=[{kind:'attempt.outcome',eventId:'e1',operationId:'op',receivedAt:1,outcome:outcome('attempt-one'),
    dispatchCertainty:'sent',observations:[first,second]},
    {kind:'attempt.outcome',eventId:'e2',operationId:'op',receivedAt:2,outcome:outcome('attempt-two'),
    dispatchCertainty:'sent',observations:[foreign]}];state.revision=state.events.length;
  let reads=0;
  const store={readArtifact(){reads++;throw Error('preview must not load artifacts');}};
  const make=selected=>bindContextAccess({state,store,maxBytes:65536,profileId:'primary',attemptId:'next',selected,
    isActive:()=>true,newId:()=> 'new',now:()=>1,receive(){}});
  const port=make(undefined),query={relatedTo:'first',direction:'oldest',limit:1,previewBytes:32};
  const a=port.list(0,query);assert.equal(a.kind,'available');assert.equal(a.items[0].ref,'first');
  assert.ok(a.items[0].preview.truncated);
  const b=port.list(a.nextCursor,query);assert.equal(b.items[0].ref,'second');
  assert.equal(port.list(a.nextCursor,{...query,direction:'newest'}).reason,'invalid_cursor');
  assert.equal(make(new Set(['second'])).list(0,query).reason,'unknown_correlation');
  assert.equal(make(new Set(['first'])).list(a.nextCursor,query).reason,'invalid_cursor');
  assert.equal(port.list(0,{nativeToolCallId:'same'}).reason,'native_identity_scope');
  assert.deepEqual(port.list(0,{nativeToolCallId:'same',attemptId:'attempt-two'}).items.map(x=>x.ref),['other-attempt']);
  assert.equal((await port.fetch('first')).item.value,first.value);assert.equal(reads,0);
});

test('C35 sparse directory scan advances, and oversized structured previews do not remove rows',()=>{
  const observations=Array.from({length:520},(_,i)=>row('s-'+i,i===519?'target':'other','Read file',
    {value:i===519?{large:'x'.repeat(100000)}:'short'}));
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'sparse',attemptId:'a'});
  const scope={invocationScoped:true},query={nativeToolCallId:'target',previewBytes:128};
  const first=port.list(0,scope,query);
  assert.equal(first.kind,'available');assert.equal(first.scanned,512);assert.deepEqual(first.items,[]);
  const next=port.list(first.nextCursor,scope,query);
  assert.equal(next.items[0].ref,'s-519');assert.equal(next.items[0].preview.kind,'unavailable');
  assert.equal(next.items[0].completeness,'complete');
  assert.equal(port.fetch('s-519').value.large.length,100000);
  assert.equal(next.nextCursor,undefined);
  assert.equal(port.list(first.nextCursor,scope,{...query,direction:'newest'}).reason,'invalid_cursor');
});

test('C35-R1 positional anchors preserve scope and prefix; no cross-address reinterpretation',()=>{
  const observations=[row('a'),row('b'),row('c','other')];
  const live=bindLiveEvidenceAccess({observations,isActive:()=>true,attemptId:'attempt'});
  assert.deepEqual(live.list(0,{invocationScoped:true},{relatedTo:{index:0}}).items.map(i=>i.ref),['a','b']);
  assert.equal(live.list(0,{invocationScoped:true},{relatedTo:{revision:1,index:0}}).reason,'invalid_cursor');
  assert.equal(live.list(0,{invocationScoped:true},{relatedTo:{index:100}}).reason,'unknown_correlation');
  const state=createOperation('op',request(),'auth',{maxInvocations:20,maxConcurrentInvocations:2});
  state.events=[{kind:'attempt.outcome',eventId:'e1',operationId:'op',receivedAt:1,outcome:outcome('attempt'),
    dispatchCertainty:'sent',observations}];state.revision=1;
  const make=selected=>bindContextAccess({state,store:{},maxBytes:65536,profileId:'primary',attemptId:'next',selected,
    isActive:()=>true,newId:()=> 'new',now:()=>1,receive(){}});
  const port=make(undefined);
  const query={relatedTo:{revision:1,index:0},direction:'oldest'};
  assert.deepEqual(port.list(0,query).items.map(i=>i.ref),['a','b']);
  assert.equal(make(new Set(['b'])).list(0,query).reason,'unknown_correlation');
  assert.equal(port.list(0,{relatedTo:{index:0}}).reason,'invalid_cursor');
});

test('C35-R1 non-MCP Controller contextRequest accepts query, preserves sparse cursor after packing',{timeout:15000},async()=>{
  const query={titleContains:'wanted',direction:'oldest',limit:8,previewBytes:64};
  let returned;
  const env=setup({maxInvocations:4,respond(inv,count,observe){
    if(count===1){
      for(let i=0;i<16;i++)observe({ref:'row-'+i,kind:'provider_tool',sourceId:'native-'+i,completeness:'complete',value:'record-'+i,
        native:{title:i%3===0?'wanted':'other',namespace:'native-session',nativeToolCallId:'call-'+i}});
      return final(inv,{contextCursor:inv.context[1].value.contextCursor,finalAssessment:undefined,nextController:{continue:true,contextRequest:{query}}});
    }
    returned=inv.context.find(item=>item.ref.startsWith('host:history-page:'));
    assert.equal(returned.value.kind,'available');assert.equal(returned.value.items.length,6);
    assert.ok(returned.value.items.every(i=>i.native.title==='wanted'));
    const original=returned.value;
    const short=boundContextItem(returned,Math.floor(Buffer.byteLength(JSON.stringify(returned))*.7));
    assert.ok(short&&short.value.kind==='available'&&short.value.items.length<original.items.length);
    const last=short.value.items.at(-1);
    assert.equal(short.value.nextCursor.index,last.scanIndex);
    assert.equal(short.value.nextCursor.queryKey,original.cursor.queryKey);
    assert.equal(short.value.scanned,last.scanIndex-original.cursor.index);
    return final(inv);
  }});
  try{
    const result=await(await env.api.submit(request())).completion;
    assert.equal(result.status,'finished',JSON.stringify(env.respondErrors.map(String)));
    assert.equal(env.invocations.length,2);assert.deepEqual(env.respondErrors,[]);
  }finally{await env.api.close();}
});
