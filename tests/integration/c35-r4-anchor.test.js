import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindLiveEvidenceAccess} from '../../src/application/live-evidence.js';
import {bindContextAccess} from '../../src/application/context-access.js';
import {receiveProviderObservation} from '../../src/core/observation.js';
import {createOperation} from '../../src/core/operation.js';
import {request,outcome} from '../fixtures/core.js';

const makeLive=(i,id='shared')=>receiveProviderObservation({
  ref:'evidence:anchor-'+i,kind:'provider_tool',sourceId:'native',completeness:'complete',
  value:'exact saved',native:{nativeToolCallId:id,namespace:'one',
    kind:'read',eventKind:'tool_call_update',title:'Read',status:'completed'}
},123);

test('R4 lazy live relatedTo cache: zero ordinary overhead, alternating anchors, no payload copies',()=>{
  let reads=0;
  const source=Array.from({length:12000},(_,i)=>makeLive(i));
  const observations=new Proxy(source,{get(target,key,receiver){
    if(typeof key==='string'&&/^(0|[1-9][0-9]*)$/.test(key))reads++;
    return Reflect.get(target,key,receiver);
  }});
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'r4-anchor',attemptId:'a'});
  assert.equal(reads,0,'binding without retrieval must be free');
  assert.equal(port.list(0).items.length,12);
  assert.equal(reads,12,'ordinary request must not build an anchor index');
  for(const index of [5000,9000]){
    reads=0;
    const page=port.list(0,{invocationScoped:true},{relatedTo:'evidence:anchor-'+index,limit:1});
    assert.equal(page.kind,'available');
    assert.ok(reads>=index,'first access resolves unknown ref from accepted source');
    assert.ok(reads<=index+5,'first access should scan no more than the required prefix');
  }
  for(const index of [5000,9000,5000,9000]){
    reads=0;
    const page=port.list(0,{invocationScoped:true},{relatedTo:'evidence:anchor-'+index,limit:1});
    assert.equal(page.kind,'available');
    assert.ok(reads<=3,'alternating cached anchors must not repeat full scan: '+reads);
  }
  reads=0;port.list(0,{invocationScoped:true},{nativeToolCallId:'shared',limit:1});
  assert.ok(reads<=2,'exact ID retrieval without relatedTo must not index');
  assert.equal(port.fetch('evidence:anchor-0').value,'exact saved');
});

test('R4 missing live anchor caches only a checked prefix; appends become visible without stale failure',()=>{
  let reads=0;
  const source=Array.from({length:12000},(_,i)=>makeLive(i));
  const observations=new Proxy(source,{get(target,key,receiver){
    if(typeof key==='string'&&/^(0|[1-9][0-9]*)$/.test(key))reads++;
    return Reflect.get(target,key,receiver);
  }});
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'r4-missing',attemptId:'a'});
  const q={relatedTo:'evidence:later'};
  assert.equal(port.list(0,{invocationScoped:true},q).reason,'unknown_correlation');
  assert.equal(reads,12000,'first missing reference is an exhaustive lookup, not a budget failure');
  reads=0;assert.equal(port.list(0,{invocationScoped:true},q).reason,'unknown_correlation');
  assert.equal(reads,0,'confirmed absent prefix need not be rescanned');
  source.push(receiveProviderObservation({
    ref:'evidence:later',kind:'provider_tool',sourceId:'native',completeness:'complete',
    native:{nativeToolCallId:'shared',namespace:'one'},value:'later'},123));
  reads=0;const grown=port.list(0,{invocationScoped:true},q);
  assert.equal(grown.kind,'available');assert.equal(reads<=14,true);
  assert.ok(grown.items.some(item=>item.ref==='evidence:later')||grown.nextCursor,
    'late anchor must become valid without stale negative cache');
});

test('R4 historical anchors remain in selected and frozen view; alternating refs retain actual identity',()=>{
  const row=ref=>({ref,source:'provider_reported',completeness:'complete',
    provenance:{kind:'provider_tool',sourceId:'native',receivedAt:1},
    native:{nativeToolCallId:'call',namespace:'one',kind:'read',eventKind:'tool_call_update',title:'Read',status:'completed'},
    value:'stored'});
  const state=createOperation('operation',request(),'auth',{maxInvocations:20,maxConcurrentInvocations:2});
  const observations=[row('a'),row('b'),row('c')];
  state.events=[{kind:'attempt.outcome',eventId:'e1',operationId:'operation',receivedAt:1,
    outcome:outcome('attempt'),dispatchCertainty:'sent',observations}];state.revision=1;
  const bind=(selected)=>bindContextAccess({state,store:{},maxBytes:65536,profileId:'primary',
    attemptId:'next',selected,isActive:()=>true,newId:()=> 'new',now:()=>1,receive(){}});
  const full=bind(undefined);
  for(const anchor of ['a','b','a','c','b']){
    const result=full.list(0,{relatedTo:anchor});
    assert.equal(result.kind,'available',anchor);
    assert.ok(result.items.some(item=>item.ref===anchor));
  }
  const isolated=bind(new Set(['b']));
  assert.equal(isolated.list(0,{relatedTo:'a'}).reason,'unknown_correlation');
  assert.deepEqual(isolated.list(0,{relatedTo:'b'}).items.map(item=>item.ref),['b']);
});

test('R5 eviction keeps live anchor resolution identical and bounded',()=>{
  let reads=0;
  const source=Array.from({length:200},(_,i)=>makeLive(i,'call-'+i));
  const observations=new Proxy(source,{get(target,key,receiver){
    if(typeof key==='string'&&/^(0|[1-9][0-9]*)$/.test(key))reads++;
    return Reflect.get(target,key,receiver);
  }});
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'r5-eviction',attemptId:'a'});
  const query=ref=>({relatedTo:ref,limit:1});
  assert.equal(port.list(0,{invocationScoped:true},query('evidence:anchor-100')).kind,'available');
  for(let i=0;i<40;i++)assert.equal(port.list(0,{invocationScoped:true},query('evidence:anchor-'+i)).kind,'available');
  // The 32-entry LRU keeps the newest anchors; an evicted entry is resolved
  // again from the same append-only source, never answered from a stale position.
  reads=0;
  const cached=port.list(0,{invocationScoped:true},query('evidence:anchor-39'));
  assert.equal(cached.kind,'available');
  const cachedReads=reads;
  assert.ok(cachedReads<=45,'a retained anchor must not repeat the resolution scan: '+cachedReads);
  assert.deepEqual(cached.items.map(item=>item.ref),['evidence:anchor-39']);
  reads=0;
  const evicted=port.list(0,{invocationScoped:true},query('evidence:anchor-100'));
  assert.equal(evicted.kind,'available');
  assert.ok(reads>=150,'an evicted anchor is resolved again, not remembered: '+reads);
  assert.ok(reads>cachedReads,'a retained anchor stays cheaper: '+cachedReads+' vs '+reads);
  assert.deepEqual(evicted.items.map(item=>item.ref),['evidence:anchor-100']);
});
