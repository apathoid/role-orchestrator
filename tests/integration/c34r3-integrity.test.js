import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createOperation} from '../../src/core/operation.js';
import {request,outcome} from '../fixtures/core.js';
import {setup,final} from '../fixtures/application.js';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {startMcpBridge,retrievalDetail} from '../../src/adapters/mcp-bridge.js';
import {bindContextAccess} from '../../src/application/context-access.js';
import {runActionRound} from '../../src/application/action-round.js';

const limits={maxInvocations:8,maxConcurrentInvocations:3};
const target=()=>createOperation('target',request(),'fixture-authority',limits);
const action=(id,dependsOn=[])=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,expectedResult:'result',contextRefs:[],dependsOn:dependsOn.map(actionId=>({actionId,kind:'after_terminal'}))});

for(const mode of ['failure','revoked','closed'])test('C34R3 F09 rejected shared snapshot load: '+mode,async()=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let active=true,allowed=true;
  const port=bindContextAccess({state:target(),store:{async load(){entered.resolve();await release.promise;throw Error('fixture I/O failure');}},
    maxBytes:65536,profileId:'primary',attemptId:'test',allowShare:()=>allowed,isActive:()=>active,
    newId:()=> 'unused',now:()=>100,receive(){}});
  const pending=port.fetch('source-ref','source');
  await entered.promise;
  if(mode==='revoked')allowed=false;
  if(mode==='closed')active=false;
  release.resolve();
  assert.deepEqual(await pending,{kind:'unavailable',reason:mode==='failure'?'payload':mode==='revoked'?'denied':'closed'});
});

test('C34R3 F09 absent authorized snapshot remains missing, denied source is not loaded',async()=>{
  let reads=0,allowed=true;
  const port=bindContextAccess({state:target(),store:{async load(){reads++;return undefined;}},
    maxBytes:65536,profileId:'primary',attemptId:'test',allowShare:()=>allowed,isActive:()=>true,
    newId:()=> 'unused',now:()=>100,receive(){}});
  assert.deepEqual(await port.fetch('source-ref','source'),{kind:'unavailable',reason:'missing'});
  allowed=false;
  assert.deepEqual(await port.fetch('source-ref','source'),{kind:'unavailable',reason:'denied'});
  assert.equal(reads,1);
});

for(const independentlySelected of [false,true])test('C34R3 F08 withdrawal during dependency traversal, independently selected C='+independentlySelected,async()=>{
  const a=action('A',['B','C']),b=action('B'),c=action('C');
  const pending=new Map(),entered=Promise.withResolvers(),release=Promise.withResolvers();
  const calls=[];
  const running=runActionRound([a,...(independentlySelected?[c]:[])],[],new Map([a,b,c].map(x=>[x.actionId,x])),target(),
    async (item,signal)=>{
      calls.push(item.actionId);
      if(item.actionId==='B'){entered.resolve();await release.promise;}
      return !signal.aborted;
    },async()=>false,pending,'all_requested',false);
  try{
    await entered.promise;
    pending.get('A').stop.abort('superseded');
    release.resolve();
    await running;
    assert.deepEqual(calls.sort(),independentlySelected?['B','C']:['B']);
  }finally{release.resolve();await running;}
});

test('C34R3 F08 cancelled consumer does not retry an earlier shared false predecessor after its task disappears',async()=>{
  const a=action('A',['B']),b=action('B'),gate=Promise.withResolvers();
  const calls=[],pending=new Map([['B',{stop:new AbortController(),completion:gate.promise}]]);
  // Capture an existing predecessor, then let its old runtime task disappear.
  const running=runActionRound([a],[],new Map([a,b].map(x=>[x.actionId,x])),target(),
    async item=>{calls.push(item.actionId);return true;},async()=>false,pending,'all_requested',false);
  await Promise.resolve();
  pending.get('A').stop.abort();
  pending.delete('B');gate.resolve(false);
  await running;
  assert.deepEqual(calls,[]);
});

test('C34R3 F08 actual accepted withdrawal stops historical dependency traversal without stopping B',{timeout:15000},async()=>{
  const b=action('B'),c=action('C'),seed=action('seed');
  for(const item of [b,c])item.dependsOn=[{actionId:'seed',kind:'after_model_acceptance'}];
  const a=action('A',['B','C']),quick=action('quick');
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),deferred=Promise.withResolvers();
  let turn=0;const deferredIds=new Set();
  const wait=(ids,kind='all_requested')=>({kind,targets:ids.map(id=>({kind:'action',id}))});
  const fx=setup({maxInvocations:14,maxConcurrentInvocations:4,
    emit(event){
      if(event.eventName==='action.deferred'&&['B','C'].includes(event.actionId)){
        deferredIds.add(event.actionId);if(deferredIds.size===2)deferred.resolve();
      }
      if(event.eventName==='action.cancelled'&&event.actionId==='A')release.resolve();
    },
    async respond(inv){
      if(inv.kind==='delegate'){
        if(inv.actionId==='seed')await deferred.promise;
        if(inv.actionId==='B'){entered.resolve();await release.promise;}
        if(inv.actionId==='quick')await entered.promise;
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      const contextCursor=inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
      switch(++turn){
        case 1:return final(inv,{contextCursor,finalAssessment:undefined,additions:[seed,b,c],waitPolicy:wait(['seed'])});
        case 2:return final(inv,{contextCursor});
        case 3:return final(inv,{contextCursor,finalAssessment:undefined,acceptedActionIds:['seed'],additions:[a,quick],waitPolicy:wait(['quick'],'next_completion')});
        case 4:return final(inv,{contextCursor,finalAssessment:undefined,cancellations:['A'],waitPolicy:wait(['B'])});
        default:return final(inv,{contextCursor});
      }
    }});
  try{
    const first=await(await fx.api.submit(request())).completion;
    assert.equal(first.status,'finished');
    assert.ok(!first.attempts.some(x=>['B','C'].includes(x.actionId)));
    const saved=await(await fx.api.resume(first.operationId,{requestId:'follow',text:'Continue'})).completion;
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId).sort(),['B','quick','seed']);
    assert.ok(!saved.attempts.some(x=>['A','C'].includes(x.actionId)));
    assert.equal(saved.attempts.find(x=>x.actionId==='B').outcome.terminal,'completed');
  }finally{entered.resolve();release.resolve();deferred.resolve();await fx.api.close();}
});

for(const mode of ['whole','range','presence'])test('C34R3 F09 denied scope wins over rejected artifact I/O: '+mode, {timeout:10000},()=>withOwnedRun('C34R3-rejected-artifact',async directory=>{
  const store=createLocalStateStore(directory);await store.open();
  const entered=Promise.withResolvers(),release=Promise.withResolvers();let artifactRef,allowed=true;
  const fx=setup({store,async respond(inv){
    if(inv.objective==='source')artifactRef=await inv.contextAccess.captureArtifact(Buffer.from('private bytes'));
    return final(inv);
  }});
  try{
    const source=await(await fx.api.submit(request({requestId:'source',text:'source'}))).completion;
    const targetState=await(await fx.api.submit(request({requestId:'target',text:'target'}))).completion;
    assert.ok(artifactRef);
    const reject=async()=>{entered.resolve();await release.promise;throw Error('I/O failed');};
    const port=bindContextAccess({state:targetState,store:{...store,readArtifact:reject,readArtifactSlice:reject,artifactPresence:reject},
      maxBytes:mode==='presence'?1:65536,profileId:'primary',attemptId:'test',allowShare:()=>allowed,isActive:()=>true,
      newId:()=> 'unused',now:()=>100,receive(){}});
    const pending=port.fetch(artifactRef,source.operationId,mode==='range'?{offset:0}:undefined);
    await entered.promise;allowed=false;release.resolve();
    assert.deepEqual(await pending,{kind:'unavailable',reason:'denied'});
  }finally{release.resolve();await fx.api.close();await store.close();}
}));

test('C34R3 F10 interrupted captures: unbound ordinary blobs are outside current retention candidates',()=>withOwnedRun('C34R3-unbound',async directory=>{
  let store=createLocalStateStore(directory);await store.open();
  const state=target();
  await store.commit(state.operationId,null,state);
  let active=true,observations=0;
  try{
    for(let i=0;i<8;i++){
      active=true;
      const port=bindContextAccess({state,store:{...store,async writeArtifact(...args){
        const result=await store.writeArtifact(...args);active=false;return result;
      }},maxBytes:4096,profileId:'primary',attemptId:'test',isActive:()=>active,newId:()=> 'unused',now:()=>100,receive(){observations++;}});
      assert.equal(await port.captureArtifact(Buffer.alloc(1024,i)),undefined);
    }
    assert.equal(observations,0);
    const measure=async()=>{const files=(await readdir(directory)).filter(name=>name.endsWith('.blob'));
      return {blobs:files.length,bytes:(await Promise.all(files.map(name=>stat(join(directory,name))))).reduce((sum,item)=>sum+item.size,0)};};
    assert.deepEqual(await measure(),{blobs:8,bytes:8192});
    await store.close();store=createLocalStateStore(directory);await store.open({maxBytes:0,maxAgeMs:0});
    assert.deepEqual(await measure(),{blobs:8,bytes:8192});
    console.log('C34R3_UNBOUND_CAPTURE '+JSON.stringify(await measure()));
  }finally{await store.close();}
}));

test('C34R3 publication discovery preserves mutation hints, aliases and available-interface guidance',async()=>{
  const stop=new AbortController();
  const externalTools={list:()=>[{id:'publish_findings',description:'external',inputSchema:{type:'object'},effect:'read'}],async call(){return {status:'completed',effect:'none'};}};
  const bridge=await startMcpBridge({signal:stop.signal,externalTools,publishFindings:async()=>({kind:'rejected',reason:'closed'})});
  try{
    let cursor,tools=[];
    do{
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:cursor===undefined?{}:{cursor}})});
      assert.equal(response.status,200);const page=(await response.json()).result;
      tools.push(...page.tools);cursor=page.nextCursor;
    }while(cursor!==undefined);
    const publication=tools.find(t=>t.name===bridge.publicationToolName);
    assert.ok(publication);assert.notEqual(publication.name,'publish_findings');
    assert.deepEqual(publication.annotations,{readOnlyHint:false,destructiveHint:false,openWorldHint:false});
    assert.deepEqual(tools.find(t=>t.name==='publish_findings').annotations,{readOnlyHint:true});
    assert.match(publication.description,/note-1.*finding:note-1/);
    assert.ok(retrievalDetail(false,bridge,'delegate').includes(publication.name));
    assert.ok(!retrievalDetail(false,{},'delegate').includes(publication.name));
  }finally{stop.abort();bridge.close();}
});

test('C34R3 pending declaration may become stale after publication; explicit correction preserves note once',async()=>{
  let turn=0;const expectation='a findingId not already in use in this Operation or batch. Previously saved notes need not be resubmitted; refer to relevant saved notes by canonical refs, or revise with a new findingId and supersedes.';
  const fx=setup({maxInvocations:3,async respond(inv){
    const contextCursor=inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
    if(++turn===1){
      const finding={findingId:'note-1',author:'primary',claim:'Working note',subject:'fixture',supports:[],uncertainties:[]};
      const response=final(inv,{contextCursor,findings:[finding]});
      assert.deepEqual(inv.preflightIntent(response.output).issues,[]);
      assert.deepEqual(await inv.publishFindings({findings:[finding]}),{kind:'committed',refs:['finding:note-1']});
      assert.deepEqual(inv.preflightIntent(response.output).issues,[{path:'$.findings[0].findingId',expected:expectation}]);
      const conflict=await inv.publishFindings({findings:[{...finding,claim:'Different'}]});
      assert.equal(conflict.reason,'identity_conflict');
      assert.deepEqual(conflict.diagnostic,{code:'INVALID_PROPOSAL',path:'$.findings[0].findingId',expected:expectation});
      return response;
    }
    assert.ok(inv.context.some(i=>i.ref==='host:decision-error'&&i.value.expected===expectation));
    return final(inv,{contextCursor});
  }});
  try{
    const saved=await(await fx.api.submit(request())).completion;
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(saved.events.filter(e=>e.kind==='findings.published').length,1);
    assert.equal(saved.events.filter(e=>e.kind==='controller.invalid_proposal').length,1);
    assert.equal(saved.assessment.findingRefs.length,0);
  }finally{await fx.api.close();}
});
