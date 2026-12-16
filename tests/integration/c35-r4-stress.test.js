import assert from 'node:assert/strict';
import {test} from 'node:test';
import {performance} from 'node:perf_hooks';
import {bindLiveEvidenceAccess} from '../../src/application/live-evidence.js';

function entries(count){
  return Array.from({length:count},(_,i)=>({
    ref:'evidence:stress-'+i,source:'provider_reported',completeness:'complete',
    provenance:{kind:'provider_tool',sourceId:'native',receivedAt:123},
    native:{nativeToolCallId:i===count-1?'rare':'common',kind:'read',namespace:'one',
      eventKind:'tool_call_update',title:'Read source',status:'completed',contentKinds:['content']},
    value:'stored '+i,
  }));
}
function counted(items){
  let reads=0;
  const observations=new Proxy(items,{get(target,key,receiver){
    if(typeof key==='string'&&/^(0|[1-9][0-9]*)$/.test(key))reads++;
    return Reflect.get(target,key,receiver);
  }});
  return {observations,reads:()=>reads,reset:()=>{reads=0;}};
}

test('Q4-10/RB4-01..06 50,000 accepted records: live pagination, sparse/combined, boundaries, frozen growth and cross-scope cursor',{timeout:15000},()=>{
  const rows=entries(50000),proxy=counted(rows);
  const scope={observations:proxy.observations,isActive:()=>true,scopeId:'stress-50000',attemptId:'controller'};
  const port=bindLiveEvidenceAccess(scope);
  assert.equal(proxy.reads(),0,'binding must not eagerly index the 50k records');
  assert.equal(port.list(0).items.length,12);
  assert.equal(port.list('tail').items.at(-1)?.index,49999);
  assert.equal(proxy.reads(),24,'ordinary numeric + tail reads only page rows');
  const q={nativeToolCallId:'rare',titleContains:'Read',eventKind:'tool_call_update',
    contentKinds:['not-present','content'],status:'completed',limit:1,direction:'oldest'};
  let cursor=0,scanned=0,calls=0,matched=[],last;
  do{
    proxy.reset();
    const page=port.list(cursor,{invocationScoped:true},q);
    assert.equal(page.kind,'available');
    assert.ok(page.scanned>0&&page.scanned<=4096,'per-request matching work remains bounded');
    assert.ok(proxy.reads()<=4096+page.items.length,'no hidden scan for a non-anchor query');
    scanned+=page.scanned;calls++;matched.push(...page.items.map(item=>item.index));
    cursor=page.nextCursor;last=page;
    assert.ok(calls<=13);
  }while(cursor!==undefined);
  assert.equal(scanned,50000);assert.equal(calls,13);
  assert.deepEqual(matched,[49999]);
  assert.equal(last.resumeCursor.index,50000);
  assert.equal(port.list(last.resumeCursor,{invocationScoped:true},{...q,direction:'newest'}).reason,'invalid_cursor');
  const foreign=bindLiveEvidenceAccess({...scope,scopeId:'other-invocation'});
  assert.equal(foreign.list(last.resumeCursor,{invocationScoped:true},q).reason,'invalid_cursor');
  rows.push({...rows[49999],ref:'evidence:stress-50000'});
  const old=port.list(0,{invocationScoped:true},q);
  assert.equal(old.total,50001);
  const grown=port.list(last.resumeCursor,{invocationScoped:true},q);
  assert.equal(grown.kind,'available');
  assert.deepEqual(grown.items.map(item=>item.index),[50000]);
  assert.equal(grown.scanned,1);
  const ordinary=port.list(0,undefined,{titleContains:'no match'});
  assert.equal(ordinary.kind,'available');assert.equal(ordinary.scanned,512);
  assert.equal(port.list(0,undefined,q).reason,'native_identity_scope');
  proxy.reset();
  const positional=port.list(0,{invocationScoped:true},{relatedTo:{index:49999},limit:1});
  assert.equal(positional.kind,'available');
  const positionalReads=proxy.reads();
  assert.ok(positionalReads<=513,'positional anchor resolution is a direct array lookup plus bounded matching traversal');
  console.log('C35R4_STRESS '+JSON.stringify({records:50000,sparseCalls:calls,scanned,
    matches:matched,ordinaryMax:512,nativeMax:4096,append:grown.scanned,
    positionalReads}));
});

test('RB4-07..08 maximal admissible metadata/dense results/previews fit page/row budgets without suppressing original fetch',()=>{
  const rows=entries(300);
  rows.forEach((v,i)=>{v.ref='evidence:metadata-'+i;v.providerRef='p'.repeat(1024);
    v.native.title='T'.repeat(1024);v.native.nativeToolCallId='dense';});
  const port=bindLiveEvidenceAccess({observations:rows,isActive:()=>true,scopeId:'metadata',
    attemptId:'controller'});
  let cursor=0,pages=0,collected=0;
  do{
    const page=port.list(cursor,{invocationScoped:true},{nativeToolCallId:'dense',limit:12,previewBytes:1024});
    assert.equal(page.kind,'available');assert.ok(Buffer.byteLength(JSON.stringify(page))<=24*1024);
    for(const entry of page.items) {
      assert.ok(Buffer.byteLength(JSON.stringify(entry))<=1536);
      if(entry.kind==='unavailable')assert.equal(entry.reason,'budget');
      else assert.ok(entry.ref.startsWith('evidence:metadata-'));
      collected++;
    }
    cursor=page.nextCursor;
    pages++;assert.ok(pages<=300);
  }while(cursor!==undefined);
  assert.equal(collected,300);
  assert.equal(port.fetch('evidence:metadata-123').value,'stored 123');
  assert.equal(port.fetch({index:123}).value,'stored 123');
  console.log('C35R4_METADATA '+JSON.stringify({records:300,pages,delivered:collected}));
});

test('RB4-09..12 concurrent independent scopes, cancellation responsiveness and event-loop delay (observational)',{timeout:15000},async()=>{
  const rows=entries(50000);
  const firstActive=new AbortController(),secondActive=new AbortController();
  const first=bindLiveEvidenceAccess({observations:rows,isActive:()=>!firstActive.signal.aborted,scopeId:'first'});
  const second=bindLiveEvidenceAccess({observations:rows,isActive:()=>!secondActive.signal.aborted,scopeId:'second'});
  const q={relatedTo:'evidence:not-present'};
  const started=performance.now();
  // Schedule cancellation before retrieval begins. The single-threaded Host
  // cannot run this callback inside the synchronous 50k-record scan.
  const timer=new Promise(resolve=>setImmediate(()=>{
    firstActive.abort();resolve(performance.now()-started);
  }));
  const [a,b]=await Promise.all([
    Promise.resolve().then(()=>first.list(0,{invocationScoped:true},q)),
    Promise.resolve().then(()=>second.list('tail')),
  ]);
  const delay=await timer;
  assert.equal(a.reason,'unknown_correlation');
  assert.equal(b.kind,'available');assert.equal(b.items.length,12);
  assert.ok(Number.isFinite(delay)&&delay>=0);
  const cancelStart=performance.now();
  assert.ok(firstActive.signal.aborted,'scheduled cancellation must be delivered after synchronous traversal');
  assert.equal(first.list(0).reason,'closed');
  assert.equal(first.fetch({index:1}).reason,'closed');
  const observedCancelLatency=performance.now()-cancelStart;
  assert.equal(second.list('tail').kind,'available');
  secondActive.abort();
  assert.equal(second.list(0).reason,'closed');
  console.log('C35R4_RESPONSIVENESS '+JSON.stringify({
    records:50000,simultaneouslySubmittedRequests:2,
    observedSetImmediateDelayMs:+delay.toFixed(3),
    observedPostAbortRejectionMs:+observedCancelLatency.toFixed(3),
    note:'Single-threaded synchronous request blocks until complete; cancellation is checked at request boundaries, not within the scan. Timings are samples, not performance guarantees.'}));
});
