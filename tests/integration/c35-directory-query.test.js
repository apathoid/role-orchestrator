import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindLiveEvidenceAccess} from '../../src/application/live-evidence.js';
import {boundContextItem} from '../../src/application/context-bundle.js';
import {setup,final} from '../fixtures/application.js';
import {publicationTraversal} from '../fixtures/c35r2-traversal.js';
import {bindContextAccess} from '../../src/application/context-access.js';
import {createOperation} from '../../src/core/operation.js';
import {controllerContext} from '../../src/application/controller-context.js';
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
  assert.equal(first.kind,'available');assert.equal(first.scanned,520);
  assert.deepEqual(first.items.map(item=>item.ref),['s-519']);
  assert.equal(first.items[0].preview.kind,'unavailable');
  assert.equal(first.items[0].completeness,'complete');
  assert.equal(port.fetch('s-519').value.large.length,100000);
  assert.equal(first.nextCursor,undefined);
  assert.equal(port.list(first.resumeCursor,scope,{...query,direction:'newest'}).reason,'invalid_cursor');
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
    // Measure against the primary rows, not optional enrichment that can be dropped.
    const primary={...returned,value:{...original,items:original.items.map(({native,preview,...item})=>item)}};
    const short=boundContextItem(returned,Math.floor(Buffer.byteLength(JSON.stringify(primary))*.7));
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

const localScope=(state,publishedItems=[],attemptId='local',selected)=>bindContextAccess({state,store:{},maxBytes:65536,profileId:'primary',attemptId,selected,publishedItems,isActive:()=>true,newId:()=> 'new',now:()=>1,receive(){}});
const event=(revision,observations,attemptId='a')=>({kind:'attempt.outcome',eventId:'e'+revision,operationId:'op',receivedAt:revision,outcome:outcome(attemptId),dispatchCertainty:'sent',observations});
const withEvents=events=>({...createOperation('op',request(),'auth',{maxInvocations:100,maxConcurrentInvocations:4}),events,revision:events.length});
test('C35-R2 partial publication directory is invocation-local, full prefix remains transferable in either order',()=>{
  const base=withEvents([event(1,[row('initial')])]);
  const all=withEvents([...base.events,event(2,[row('foreign')],'b'),event(3,[row('own')],'a')]);
  const published=[{...row('own'),attemptId:'a',receivedSequence:{revision:3,index:0}}];
  const port=localScope(base,published,'a'),other=localScope(all,[],'other');
  for(const direction of ['newest','oldest']){
    const q={nativeKind:'read',direction,limit:1};
    const first=port.list(0,q);
    assert.equal(first.kind,'available');assert.match(first.cursor.viewKey,/^local:/);
    assert.equal(other.list(first.nextCursor,q).reason,'invalid_cursor');
    const before=port.list(first.nextCursor,q);
    published.push({...row('later'),attemptId:'a',receivedSequence:{revision:5,index:0}});
    assert.deepEqual(port.list(first.nextCursor,q),before);
    const complete=other.list(0,q);assert.equal(complete.cursor.viewKey,undefined);
    assert.deepEqual(localScope(all,[],'third').list(complete.nextCursor,q),other.list(complete.nextCursor,q));
    published.pop();
  }
  const ordinary=port.list();assert.match(ordinary.cursor.viewKey,/^local:/);
  assert.deepEqual(ordinary.items.map(i=>i.ref),['own','initial','request-1']);
  assert.deepEqual(port.list(ordinary.cursor),ordinary);
  assert.equal(other.list(ordinary.cursor).reason,'invalid_cursor');
  assert.equal(port.list({revision:3,index:0}).reason,'invalid_cursor');
  const scoped=localScope(all,[],'x',new Set(['initial','own'])).list();
  assert.match(scoped.cursor.viewKey,/^scope:/);
  assert.equal(localScope(all,[],'x',new Set(['foreign','own'])).list(scoped.cursor).reason,'invalid_cursor');
  assert.deepEqual(localScope(all,[],'y',new Set(['own','initial'])).list(scoped.cursor),scoped);
});
test('C35-R2 historical placeholder position resolves only against the requested prefix and visible identity',async()=>{
  const initial={...event(1,[]),outcome:outcome('a',{outputRefs:[{ref:'late',kind:'output',source:'provider_reported'}]})};
  const base=withEvents([initial]);
  const updated=withEvents([initial,event(2,[row('late'),row('sibling')])]);
  const port=localScope(updated),position={revision:1,index:0},q={relatedTo:position,direction:'oldest'};
  assert.equal(localScope(base).list(0,q).reason,'unknown_correlation');
  const fresh=port.list(0,q);assert.equal(fresh.kind,'available',JSON.stringify(fresh));assert.deepEqual(fresh.items.map(i=>i.ref),['late','sibling']);
  assert.equal((await port.fetch(position)).item.ref,'late');
  assert.equal(localScope(updated,[],'worker',new Set(['sibling'])).list(0,q).reason,'unknown_correlation');
  const old=localScope(base).list(0,{nativeKind:'read',limit:1});
  assert.equal(old.items.length,0);
  // A second output could have occupied a shifted legacy slot.
  const ambiguous={...initial,outcome:outcome('a',{outputRefs:[...initial.outcome.outputRefs,{ref:'another',kind:'output',source:'provider_reported'}]})};
  const uncertain=localScope(withEvents([ambiguous,event(2,[row('late'),row('sibling')])]));
  assert.equal(uncertain.list(0,q).reason,'unknown_correlation');
  assert.equal((await uncertain.fetch(position)).reason,'ambiguous');
});
test('C35-R2 row budget includes scanIndex and optional previews at exact UTF-8 boundaries',()=>{
  const lengths=Array.from({length:1100},(_,i)=>i+1);
  let exact=0;
  for(const length of lengths){
    const ref='x'.repeat(length);
    const state=withEvents([event(1,[row(ref,'id','漢字"\\')])]);
    const port=localScope(state);
    const unfiltered=port.list().items[0];
    if(Buffer.byteLength(JSON.stringify(unfiltered))===1024)exact++;
    const page=port.list(0,{nativeKind:'read',previewBytes:1024});
    assert.equal(page.kind,'available');
    const result=page.items[0];
    assert.ok(Buffer.byteLength(JSON.stringify(result))<=1024,JSON.stringify({length,size:Buffer.byteLength(JSON.stringify(result))}));
    assert.equal(result.scanIndex,1);
    assert.deepEqual(result.receivedSequence,{revision:1,index:0});
  }
  assert.ok(exact>0,'fixture reaches actual old row boundary');
  const observations=Array.from({length:513},(_,i)=>row(i===512?'漢字"\\'.repeat(140):'other-'+i,'id',i===512?'wanted':'other'));
  const port=localScope(withEvents([event(1,observations)]));
  const q={titleContains:'wanted',direction:'oldest',previewBytes:1024};
  const sparse=port.list(0,q);assert.equal(sparse.items.length,0);assert.equal(sparse.scanned,512);
  const found=port.list(sparse.nextCursor,q);assert.equal(found.items.length,1);
  assert.ok(found.items[0].scanIndex>512);assert.ok(Buffer.byteLength(JSON.stringify(found.items[0]))<=1024);
});

test('C35-R2 actual independent Worker publication ACKs cannot change or transfer an invocation-local directory',{timeout:15000},async()=>{
  await publicationTraversal();
});

test('C35-R2 actual non-MCP sparse and partially packed pages traverse a frozen prefix over multiple Controller invocations',{timeout:20000},async()=>{
  const query={titleContains:'wanted',direction:'oldest',limit:32,previewBytes:64};
  let turns=0,pages=0,firstRevision,partial=false,empty=0,done=false;
  const expected=[],actual=[];
  // Force shortening of the primary page, even after shedding all optional row metadata.
  const env=setup({maxInvocations:20,context:{controllerMaxBytes:5200},async respond(inv,_count,observe){
    turns++;
    const host=inv.context.find(i=>i.ref==='host:invocation-context').value;
    if(turns===1){
      for(let i=0;i<1120;i++){
        const match=i>=530&&i<566;
        const ref=observe({ref:'row-'+i,kind:'provider_tool',sourceId:'native-'+i,completeness:'complete',value:'payload '+i,
          native:{title:(match?'wanted ':'other ')+(match?'x'.repeat(160):''),namespace:'native-session',nativeToolCallId:'call-'+i}});
        if(match)expected.push(ref);
      }
      return final(inv,{contextCursor:host.contextCursor,finalAssessment:undefined,nextController:{continue:true,contextRequest:{query}}});
    }
    if(done){
      assert.ok(!inv.context.some(i=>i.ref.startsWith('host:history-page:')));
      return final(inv);
    }
    const delivered=inv.context.find(i=>i.ref.startsWith('host:history-page:'));
    assert.ok(delivered,'requested page must be in actual final context');
    const page=delivered.value;
    assert.equal(page.kind,'available',JSON.stringify(page));
    firstRevision??=page.cursor.revision;assert.equal(page.cursor.revision,firstRevision);
    const original=inv.contextAccess.list(page.cursor,query);
    assert.equal(original.kind,'available');
    if(original.items.length>page.items.length)partial=true;
    if(page.items.length===0){assert.ok(page.scanned>0);empty++;}
    actual.push(...page.items.map(i=>i.ref));
    assert.deepEqual(actual,expected.slice(0,actual.length));
    pages++;
    observe({ref:'new-'+turns,kind:'provider_tool',sourceId:'new',completeness:'complete',value:'later',native:{title:'wanted new'}});
    if(page.nextCursor){
      assert.ok(page.nextCursor.index>page.cursor.index);
      return final(inv,{contextCursor:host.contextCursor,finalAssessment:undefined,nextController:{continue:true,contextRequest:{query,cursor:page.nextCursor}}});
    }
    assert.deepEqual(actual,expected);
    assert.ok(pages>=3);assert.ok(partial,'fixture must exercise actual final packing, not just port page limit');assert.ok(empty>=2);
    done=true;return final(inv);
  }});
  try{
    const first=await(await env.api.submit(request())).completion;
    assert.equal(first.status,'finished',env.respondErrors.map(x=>x.stack??String(x)).join('\n'));assert.ok(done);
    assert.equal((await(await env.api.resume(first.operationId,{requestId:'new-user-turn',text:'Unrelated task'})).completion).status,'finished');
    assert.deepEqual(env.respondErrors,[]);
  }finally{await env.api.close();}
});

test('C35-R2.1 sparse pages report only delivered progress in model-facing coverage',()=>{
  const state=withEvents([event(1,Array.from({length:520},(_,i)=>row('sparse-'+i,'call-'+i,'other')))]);
  const q={titleContains:'never-matches',direction:'oldest',limit:1};
  const page=localScope(state).list(0,q);
  assert.equal(page.kind,'available');
  assert.equal(page.items.length,0);
  assert.ok(page.nextCursor,'nonterminal page must carry cursor');
  const requested={ref:'host:history-page:sparse',source:'host_observed',completeness:'complete',value:page};
  let foundDelivery=false,foundOmission=false;
  for(let budget=750;budget<=8000;budget+=25){
    const context=controllerContext(state,[],undefined,undefined,budget,undefined,[requested]);
    const coverage=context[1].value.historyRequestCoverage;
    const delivered=context.some(item=>item.ref===requested.ref&&item.value?.kind==='available');
    if(delivered){
      foundDelivery=true;
      assert.equal(coverage.directory.kind,'available');
      assert.equal(coverage.directory.end,false);
      assert.equal(coverage.presentedRecords,1);
    }else{
      foundOmission=true;
      assert.equal(coverage.directory.kind,'unavailable');
      assert.equal(coverage.directory.end,false);
      assert.equal(coverage.directory.reason,'budget');
      assert.equal(coverage.presentedRecords,0);
      assert.equal(coverage.omittedDuringPresentation,1);
    }
    if(foundDelivery&&foundOmission)break;
  }
  assert.ok(foundDelivery&&foundOmission,'must exercise both final-packing outcomes');
});

test('C35-R2 complete-prefix relatedTo excludes metadata acquired after its original revision',()=>{
  const initial={...event(1,[row('anchor'),row('sibling')]),outcome:outcome('a',{outputRefs:[{ref:'late',kind:'output',source:'provider_reported'}]})};
  const base=withEvents([initial]),updated=withEvents([initial,event(2,[row('late')])]);
  const q={relatedTo:{revision:1,index:0},direction:'oldest',limit:1};
  const first=localScope(base).list(0,q);
  assert.equal(first.kind,'available');assert.equal(first.items[0].ref,'anchor');
  const next=localScope(updated,[],'other').list(first.nextCursor,q);
  assert.equal(next.kind,'available');assert.deepEqual(next.items.map(i=>i.ref),['sibling']);
  if(next.nextCursor){const tail=localScope(updated).list(next.nextCursor,q);assert.equal(tail.kind,'available');assert.deepEqual(tail.items,[]);assert.equal(tail.nextCursor,undefined);}
  assert.deepEqual(localScope(updated).list(0,{...q,limit:12}).items.map(i=>i.ref),['anchor','sibling','late']);
});

test('C35-R2 ControllerIntent combines explicit ranges, workMap and query, then traverses an unfiltered prefix',{timeout:15000},async()=>{
  let wanted,expected=[],seen=[],done=false;
  const query={titleContains:'match',direction:'oldest',limit:1,previewBytes:24};
  const env=setup({maxInvocations:18,context:{controllerMaxBytes:65536},respond(inv,count,observe){
    const host=inv.context.find(i=>i.ref==='host:invocation-context').value;
    const intent=nextController=>({dispatchCertainty:'sent',outcome:outcome(inv.attemptId),
      controllerDeclaration:{kind:'intent',value:{nextController}}});
    const page=inv.context.find(i=>i.ref.startsWith('host:history-page:'))?.value;
    if(count===1){
      for(let i=0;i<53;i++){
        const ref=observe({ref:'record-'+i,kind:'provider_tool',sourceId:'native-'+i,completeness:'complete',value:'payload-'+i,
          native:{title:i===5?'match':'other',namespace:'native-session',nativeToolCallId:'call-'+i}});
        if(i===5)wanted=ref;
      }
      return intent({continue:true,contextRequest:{refs:[{ref:wanted,offset:2}],workCursor:0,query}});
    }
    if(count===2){
      assert.equal(page.kind,'available');assert.deepEqual(page.items.map(i=>i.ref),[wanted]);
      const chunk=inv.context.find(i=>i.ref.startsWith('host:history-chunk:'));
      assert.equal(chunk.value.requestedRef,wanted);assert.equal(chunk.value.offset,2);
      assert.equal(Buffer.from(chunk.value.base64,'base64').toString('utf8'),'yload-5');
      assert.equal(host.workMap.cursor,0);assert.equal(host.workMap.excludedByDefault,undefined);assert.equal(host.workMap.omitted,0);
      return intent({continue:true,contextRequest:{cursor:0}});
    }
    assert.equal(page.kind,'available');
    if(count===3){
      let all=inv.contextAccess.list(page.cursor);
      for(;;){assert.equal(all.kind,'available');expected.push(...all.items.map(i=>i.ref));if(!all.nextCursor)break;all=inv.contextAccess.list(all.nextCursor);}
    }
    seen.push(...page.items.map(i=>i.ref));
    assert.deepEqual(seen,expected.slice(0,seen.length));
    observe({ref:'added-'+count,kind:'provider_tool',sourceId:'native-new',completeness:'complete',value:'new'});
    if(page.nextCursor)return intent({continue:true,contextRequest:{cursor:page.nextCursor}});
    assert.deepEqual(seen,expected);assert.ok(count>3);done=true;return final(inv);
  }});
  try{
    const result=await(await env.api.submit(request())).completion;
    assert.equal(result.status,'finished',env.respondErrors.map(x=>x.stack??String(x)).join('\n'));
    assert.ok(done);assert.deepEqual(env.respondErrors,[]);
  }finally{await env.api.close();}
});

test('C36 user history query finds original turns within the current scope', async () => {
  const state = createOperation('op', request({ requestId: 'initial', text: 'Same text' }), 'auth',
    { maxInvocations: 10, maxConcurrentInvocations: 2 });
  state.events = [
    { kind: 'operation.continued', eventId: 'e1', operationId: 'op', receivedAt: 1,
      input: request({ requestId: 'later', text: 'Same text' }) },
    { kind: 'attempt.outcome', eventId: 'e2', operationId: 'op', receivedAt: 2,
      outcome: outcome('worker'), dispatchCertainty: 'sent', observations: [row('model-copy', 'call', 'Copied text',
        { source: 'model_claim', value: 'Same text', provenance: { kind: 'model', sourceId: 'worker' } })] },
  ];
  state.revision = 2;
  const make = selected => bindContextAccess({ state, store: {}, maxBytes: 65536,
    profileId: 'primary', attemptId: 'next', selected, isActive: () => true,
    newId: () => 'new', now: () => 1, receive() {} });
  const query = { recordKind: 'user', direction: 'oldest', limit: 1 };
  const port = make(undefined);
  const first = port.list(0, query);
  assert.equal(first.kind, 'available');
  assert.deepEqual(first.items.map(item => item.ref), ['initial']);
  assert.deepEqual(port.list(first.nextCursor, query).items.map(item => item.ref), ['later']);
  assert.deepEqual(make(new Set(['later'])).list(0, query).items.map(item => item.ref), ['later']);
  assert.deepEqual(port.list(0, { ...query, source: 'model_claim' }).items, []);
});
