import test from 'node:test';
import assert from 'node:assert/strict';
import {bindContextAccess} from '../../src/application/context-access.js';
import {handoffContext} from '../../src/application/handoff.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {createOperation} from '../../src/core/operation.js';
import {request,outcome} from '../fixtures/core.js';
import {setup,final} from '../fixtures/application.js';

const pointer=ref=>({ref,source:'provider_reported',kind:'output'});
const body=(ref,value)=>({ref,source:'provider_reported',completeness:'complete',value});
function receipt(state,attemptId,refs,observations=[]){
  state.events.push({kind:'attempt.outcome',eventId:'e'+state.events.length,receivedAt:state.events.length,
    operationId:state.operationId,outcome:outcome(attemptId,{outputRefs:refs.map(pointer)}),
    dispatchCertainty:'sent',observations});
  state.revision=state.events.length;
}
function fixture(n=0,id='local'){
  const state=createOperation(id,request({requestId:'permitted-user',text:'wanted'}),'auth',{maxInvocations:null,maxConcurrentInvocations:16});
  let reads=0;
  for(let i=0;i<n;i++){
    const ref='unselected-'+i,item=body(ref,undefined);
    Object.defineProperty(item,'value',{get(){reads++;return 'content-'+i},enumerable:true});
    receipt(state,'attempt-'+i,[ref],[item]);
  }
  return {state,reads:()=>reads};
}
function port(state,selected=new Set(['permitted-user']),extra={}){
  return bindContextAccess({state,selected,store:{},maxBytes:8192,profileId:'worker',attemptId:'current',
    isActive:()=>true,newId:()=> 'unused',now:()=>1,receive(){throw Error('pure read')},...extra});
}
const denied={kind:'unavailable',reason:'denied'};
async function http(bridge,name,args){
  const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  assert.equal(res.status,200);const obj=await res.json();assert.ok(obj.result,obj.error?.message);
  return JSON.parse(obj.result.content[0].text);
}

test('F18-04 Worker cold list, fetch, denied position and handoff do not open unrelated bodies as history grows',async()=>{
  for(const n of [0,10,100,1000,10000]){
    const {state,reads}=fixture(n);
    const cases=[
      ['handoff',()=>assert.equal(handoffContext(state,['permitted-user'],8192)[0].value,'wanted')],
      ['list',()=>assert.deepEqual(port(state).list().items.map(i=>i.ref),['permitted-user'])],
      ['filtered',()=>assert.deepEqual(port(state).list(0,{recordKind:'user',limit:1,previewBytes:64}).items.map(i=>i.ref),['permitted-user'])],
      ['older prefix',()=>assert.deepEqual(port(state).list({revision:Math.floor(n/2),index:0}).items.map(i=>i.ref),['permitted-user'])],
      ['authorized',async()=>assert.equal((await port(state).fetch('permitted-user')).item.value,'wanted')],
      ['selected position',async()=>assert.equal((await port(state).fetch({revision:0,index:0})).item.value,'wanted')],
      ['denied string',async()=>assert.deepEqual(await port(state).fetch('unselected-0'),denied)],
      ['denied position',async()=>assert.deepEqual(await port(state).fetch({revision:1,index:0}),denied)],
    ];
    for(const [name,fn] of cases){
      const before=reads();await fn();assert.equal(reads()-before,0,name+' at '+n);
    }
  }
});

test('F18-04 independent cold Worker HTTP MCP ports do not multiply materialization of shared journal bodies',async()=>{
  const {state,reads}=fixture(10000),bridges=[];
  try{
    for(let i=0;i<16;i++)bridges.push(await startMcpBridge({kind:'delegate',contextAccess:port(state),signal:new AbortController().signal}));
    await Promise.all(bridges.map(async(b,i)=>{
      if(i%4===0)assert.deepEqual((await http(b,'context_list',{query:{recordKind:'user',limit:1}})).items.map(item=>item.ref),['permitted-user']);
      if(i%4===1)assert.equal((await http(b,'context_fetch',{ref:'permitted-user'})).item.value,'wanted');
      if(i%4===2)assert.deepEqual(await http(b,'context_fetch',{ref:{revision:1,index:0}}),denied);
      if(i%4===3)assert.deepEqual(await http(b,'context_fetch',{ref:'unselected-0'}),denied);
    }));
    assert.equal(reads(),0);
  }finally{for(const bridge of bridges)bridge.close();}
});

test('F18-04 Worker retains exact late aliases, ambiguous offsets, frozen membership, previews and canonical ranges',async()=>{
  const {state,reads}=fixture(4);
  receipt(state,'late',['prior'],[]);
  receipt(state,'late',['prior','safe'],[]);
  const safe={revision:state.revision,index:0};
  receipt(state,'late',['shift','outside'],[]);
  const shifted={revision:state.revision,index:0},outside={...shifted,index:1},frozen=state.revision;
  receipt(state,'late',[],['safe','shift','sibling'].map(ref=>({...body(ref,'body:'+ref),
    native:{namespace:'provider',nativeToolCallId:'one',kind:'read'}})));
  receipt(state,'other',[],[body('duplicated','x'),body('duplicated','x')]);
  const worker=port(state,new Set(['safe','shift','sibling','duplicated']));
  // Independent snapshot: Controller intentionally materializes broader history.
  const controller=port(structuredClone(state),undefined,{selected:undefined});
  const before=reads();
  for(const [old,ref] of [[safe,'safe'],[shifted,'shift']]){
    assert.deepEqual(await worker.fetch(old),await controller.fetch(old));
    assert.deepEqual(await worker.fetch(ref),await controller.fetch(ref));
  }
  assert.equal((await worker.fetch(safe)).item.value,'body:safe');
  assert.deepEqual(await worker.fetch(shifted),{kind:'unavailable',reason:'ambiguous'});
  assert.deepEqual(await worker.fetch(outside),denied);
  assert.deepEqual(await worker.fetch('duplicated'),{kind:'unavailable',reason:'ambiguous'});
  const historical=worker.list({revision:frozen,index:0});
  assert.deepEqual(historical.items.map(i=>i.ref),['shift','safe']);
  assert.ok(historical.items.every(i=>i.receivedSequence.revision>frozen&&i.completeness==='complete'));
  assert.equal(worker.list(0,{relatedTo:shifted}).reason,'unknown_correlation');
  const q={relatedTo:safe,direction:'oldest',previewBytes:24,limit:1};
  let page=worker.list(0,q);
  for(const ref of ['safe','shift','sibling']){
    assert.equal(page.items[0].ref,ref);assert.equal(page.items[0].preview.text,'body:'+ref);
    if(page.nextCursor)page=worker.list(page.nextCursor,q);
  }
  const range={offset:2,maxBytes:2048};
  assert.deepEqual(await worker.fetch(safe,undefined,range),await controller.fetch(safe,undefined,range));
  assert.equal(reads(),before,'Worker alias resolution opens no unrelated bodies');
});

test('F18-04 independent own publication after dispatch, authorized shared source and recheck during load',async()=>{
  const {state}=fixture(2),foreign=fixture(20,'foreign'),publishedItems=[];
  let loads=0,allowed=true,active=true;
  const permissions={publishedItems,allowShare:()=>allowed,isActive:()=>active,store:{async load(){loads++;return foreign.state}}};
  const selected=new Set(['permitted-user']);
  const worker=port(state,selected,permissions);
  const initial=worker.list();
  assert.equal((await worker.fetch('own')).reason,'denied');
  const own={...body('own','published'),receivedSequence:{revision:state.revision+2,index:0},attemptId:'current'};
  publishedItems.push(own);
  assert.equal((await worker.fetch('own')).item.value,'published');
  assert.equal((await worker.fetch(own.receivedSequence)).item.value,'published');
  assert.deepEqual(worker.list().items.map(i=>i.ref),['own','permitted-user']);
  assert.deepEqual(worker.list(initial.cursor),initial);
  assert.equal(port(state,selected).list(worker.list().cursor).reason,'invalid_cursor');
  assert.deepEqual(await worker.fetch('own','foreign'),denied);
  assert.deepEqual(await worker.fetch({revision:0,index:0},'foreign'),denied);
  allowed=false;assert.deepEqual(await worker.fetch('permitted-user','foreign'),denied);assert.equal(loads,0);
  allowed=true;assert.equal((await worker.fetch('permitted-user','foreign')).item.value,'wanted');
  assert.equal(loads,1);assert.equal(foreign.reads(),0,'even a shared source is projected for the one authorized ref');
  for(const action of ['revoke','close']){
    allowed=active=true;
    const racing=port(state,selected,{...permissions,store:{async load(){
      if(action==='revoke')allowed=false;else active=false;
      return foreign.state;
    }}});
    assert.deepEqual(await racing.fetch('permitted-user','foreign'),{kind:'unavailable',reason:action==='revoke'?'denied':'closed'});
  }
  assert.equal(foreign.reads(),0);
});

test('F18-04 submitted Operation exposes exactly the delegated action grants over HTTP MCP',async()=>{
  let selected,unselected,checked=false;
  const f=setup({maxInvocations:3,async respond(i,count,observe){
    if(i.kind==='delegate'){
      assert.ok(i.context.some(row=>row.ref==='request-1'));
      assert.ok(!i.context.some(row=>row.ref===selected)); // retrieval-only
      const bridge=await startMcpBridge({kind:'delegate',contextAccess:i.contextAccess,signal:i.signal});
      try{
        const list=await http(bridge,'context_list',{});
        assert.deepEqual(new Set(list.items.map(row=>row.ref)),new Set(['request-1',selected]));
        const location=list.items.find(row=>row.ref===selected).receivedSequence;
        assert.equal((await http(bridge,'context_fetch',{ref:location})).item.value,'selected reading');
        assert.deepEqual(await http(bridge,'context_fetch',{ref:unselected}),denied);
        checked=true;
      }finally{bridge.close();}
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId),output:'Report'};
    }
    if(count!==1)return final(i);
    selected=observe({ref:'selected',kind:'provider_tool',sourceId:'p',completeness:'complete',value:'selected reading'});
    unselected=observe({ref:'outside',kind:'provider_tool',sourceId:'p',completeness:'complete',value:'other reading'});
    return final(i,{finalAssessment:undefined,additions:[{kind:'delegate',actionId:'worker',roleId:'fixture-worker',
      profileId:'primary',objective:'Inspect',expectedResult:'Report',contextRefs:['request-1'],accessibleRefs:[selected],dependsOn:[]}],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
  }});
  try{
    const done=await(await f.api.submit(request())).completion;
    assert.deepEqual(f.respondErrors,[]);assert.ok(checked);assert.equal(done.status,'finished');
  }finally{await f.api.close();}
});

test('F18-04 legacy shift probe inspects unrelated receipt peers only by identity, not output metadata',async()=>{
  for(const n of [0,1,10000]){
    const {state}=fixture(0);
    let unrelatedMetadata=0;
    const peers=Array.from({length:n},(_,i)=>'unselected-'+i);
    receipt(state,'late',['granted',...peers]);
    for(const entry of state.events[0].outcome.outputRefs.slice(1)){
      for(const field of ['providerRef','source','kind']){
        const original=entry[field];
        Object.defineProperty(entry,field,{enumerable:true,get(){unrelatedMetadata++;return original;}});
      }
    }
    receipt(state,'late',[],[{...body('granted','later'),
      native:{namespace:'provider',nativeToolCallId:'one',kind:'read'}}]);
    const old={revision:1,index:0},worker=port(state,new Set(['granted']));
    const result=await worker.fetch(old);
    if(n)assert.deepEqual(result,{kind:'unavailable',reason:'ambiguous'});
    else assert.equal(result.item.value,'later');
    const page=worker.list(0,{relatedTo:old});
    if(n)assert.equal(page.reason,'unknown_correlation');
    else assert.equal(page.items[0].ref,'granted');
    assert.equal(unrelatedMetadata,0,'only identity/offset registration of unrelated peers is needed');
  }
});

test('F18-04 later peers count only first surviving output slots, including legacy duplicate identities',async()=>{
  for(const kind of ['repeated-owner','conflicting-observation','conflicting-pointer','standalone','body-in-receipt','late-body','finding']){
    const {state}=fixture(0);
    const peer=kind==='standalone'?'permitted-user':kind==='finding'?'finding:peer':'peer';
    let before=0;
    if(kind==='repeated-owner'){
      receipt(state,'late',[peer]);before++;
    }else if(kind==='conflicting-observation'){
      receipt(state,'other',[],[body(peer,'prior body')]);before++;
    }else if(kind==='conflicting-pointer'){
      receipt(state,'other',[peer]);before++;
    }
    receipt(state,'late',['granted',peer],kind==='body-in-receipt'?[body(peer,'peer body')]:[]);
    if(kind==='finding')state.events.at(-1).findings=[{findingId:'peer',author:'model',subject:'note',claim:'peer',supports:[],uncertainties:[]}];
    const original={revision:before+1,index:kind==='finding'||kind==='body-in-receipt'?1:0};
    receipt(state,'late',[],[{...body('granted','later'),
      native:{namespace:'provider',nativeToolCallId:'one',kind:'read'}},
      ...(kind==='late-body'?[body(peer,'later peer')]:[])]);
    const controller=port(structuredClone(state),undefined,{selected:undefined});
    let metadataReads=0;
    for(const event of state.events){
      for(const row of event.observations)if(row.ref===peer)for(const field of ['source','completeness','value']){
        const original=row[field];
        Object.defineProperty(row,field,{enumerable:true,get(){metadataReads++;return original;}});
      }
      for(const pointer of event.outcome.outputRefs)if(pointer.ref===peer)for(const field of ['source','kind','providerRef']){
        const original=pointer[field];
        Object.defineProperty(pointer,field,{enumerable:true,get(){metadataReads++;return original;}});
      }
    }
    const worker=port(state,new Set(['granted']));
    const result=await worker.fetch(original);
    assert.deepEqual(result,await controller.fetch(original),kind);
    if(kind==='late-body')assert.equal(result.reason,'ambiguous');
    else assert.equal(result.item.value,'later',kind);
    const page=worker.list(0,{relatedTo:original});
    if(kind==='late-body')assert.equal(page.reason,'unknown_correlation');
    else assert.deepEqual(page.items.map(row=>row.ref),['granted']);
    assert.equal(metadataReads,0,kind);
  }
});

test('R24 private coordination metadata never widens scoped Worker history or opens unrelated bodies',async()=>{
  const {state,reads}=fixture(10000);
  const internal='private-current',historical='private-legacy',visible='neighbor';
  const secret='opaque synthetic target';
  const hidden=(ref,current)=>({ref,source:'host_observed',providerRef:'acp-recovery-disposition',completeness:'complete',
    provenance:{kind:'host_transport',sourceId:'owner',...(current&&{coordinationOnly:true})},
    value:{phase:'recovery_only',binding:secret,priorRetired:false}});
  receipt(state,'owner',[internal,historical,visible],[hidden(internal,true),hidden(historical,false),body(visible,'allowed')]);
  const revision=state.revision;
  const points=state.events.at(-1).outcome.outputRefs;
  points[0]={...points[0],source:'host_observed',coordinationOnly:true};
  const selected=new Set([internal,historical,visible]);
  const worker=port(state,selected);
  assert.deepEqual(worker.list(0).items.map(item=>item.ref),[visible]);
  for(const [index,ref] of [internal,historical].entries()){
    assert.equal((await worker.fetch(ref)).kind,'unavailable');
    assert.equal((await worker.fetch({revision,index})).kind,'unavailable');
    assert.equal((await worker.fetch(ref,undefined,{offset:0,maxBytes:64})).kind,'unavailable');
  }
  assert.equal((await worker.fetch({revision,index:2})).item.value,'allowed');
  assert.equal(reads(),0);
});
