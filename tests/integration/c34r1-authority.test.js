import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request,outcome} from '../fixtures/core.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {bindContextAccess} from '../../src/application/context-access.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';

const note=(id,supports=[])=>({findingId:id,subject:'fixture',claim:'Claim '+id,supports});
const cursor=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
const action=id=>({kind:'delegate',actionId:id,profileId:'primary',objective:id,expectedResult:'report',contextRefs:[],dependsOn:[]});
const wait=(ids,kind='all_requested')=>({kind,targets:ids.map(id=>({kind:'action',id}))});
async function call(bridge,name,args){
  const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  assert.equal(res.status,200);
  const packet=await res.json();
  assert.ok(packet.result,JSON.stringify(packet));
  return JSON.parse(packet.result.content[0].text);
}

test('C34R1 B02 shared historical batch rechecks earlier record after later load without rereading',async()=>{
  let sourceRef;
  const fx=setup({async respond(inv,_count,observe){
    sourceRef=observe({ref:'record-b',kind:'provider_tool',sourceId:'record-b',completeness:'complete',value:'permitted second'});
    return final(inv);
  }});
  const stop=new AbortController();
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let bridge,reads=0,allowedA=true;
  try{
    const source=await(await fx.api.submit(request({requestId:'private-a',text:'revoked secret'}))).completion;
    const target=await(await fx.api.submit(request({requestId:'target',text:'target'}))).completion;
    // The target invocation overwrote the fixture variable; choose the
    // canonical record in the actual source journal instead.
    sourceRef=source.events.flatMap(e=>e.observations??[]).find(o=>o.providerRef==='record-b').ref;
    const store={async load(id){assert.equal(id,source.operationId);
      if(++reads===2){entered.resolve();await release.promise;}
      return source;
    }};
    const port=bindContextAccess({state:target,store,maxBytes:65536,profileId:'primary',attemptId:'test',
      isActive:()=>!stop.signal.aborted,allowShare:({ref})=>ref==='private-a'?allowedA:ref===sourceRef,
      newId:()=> 'unused',now:()=>100,receive(){}});
    bridge=await startMcpBridge({signal:stop.signal,isActive:()=>!stop.signal.aborted,contextAccess:port});
    const pending=call(bridge,bridge.contextBatchToolName,{sourceOperationId:source.operationId,
      requests:[{ref:'private-a'},{ref:sourceRef}]});
    await entered.promise;allowedA=false;release.resolve();
    const batch=await pending;
    assert.equal(batch.processed,2);
    assert.deepEqual(batch.items[0],{kind:'unavailable',reason:'denied'});
    assert.equal(batch.items[1].item.value,'permitted second');
    assert.equal(reads,2);
    assert.ok(!JSON.stringify(batch).includes('revoked secret'));
    assert.equal((await call(bridge,bridge.contextFetchToolName,{ref:'private-a',sourceOperationId:source.operationId})).reason,'denied');
    assert.equal(reads,2);
  }finally{release.resolve();stop.abort();bridge?.close();await fx.api.close();}
});

test('C34R1 G03 authorized retained Worker publishes after actual user continuation', {timeout:15000},async()=>{
  const ready=Promise.withResolvers(),resumed=Promise.withResolvers(),reported=Promise.withResolvers(),finishWorker=Promise.withResolvers();
  let turns=0,workerId,firstGeneration,workerPort;
  const fx=setup({maxInvocations:8,maxConcurrentInvocations:3,async respond(inv,_count,observe){
    if(inv.kind==='delegate'){
      if(inv.actionId==='quick'){await ready.promise;return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'quick'};}
      workerId=inv.attemptId;workerPort=inv.publishFindings;
      const ref=observe({ref:'retained',kind:'provider_tool',sourceId:'retained',completeness:'complete',value:'retained evidence'});
      assert.deepEqual(await workerPort({findings:[note('before',[ref])]}),{kind:'committed',refs:['finding:before']});
      ready.resolve();
      await resumed.promise;
      const current=await fx.api.inspect(inv.operationId);
      assert.ok(current.generation>firstGeneration);
      assert.equal(current.attempts.find(a=>a.attemptId===workerId).status,'dispatched');
      assert.equal(inv.signal.aborted,false);
      assert.equal(inv.isActive(),true);
      assert.deepEqual(await workerPort({findings:[note('after',[ref,'finding:before'])]}),{kind:'committed',refs:['finding:after']});
      assert.equal((await inv.contextAccess.fetch('finding:after')).kind,'available');
      assert.equal((await inv.contextAccess.fetch('answer')).reason,'denied');
      reported.resolve();await finishWorker.promise;
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'retained ordinary result'};
    }
    const contextCursor=cursor(inv);
    if(++turns===1)return final(inv,{contextCursor,finalAssessment:undefined,additions:[action('quick'),action('slow')],waitPolicy:wait(['quick','slow'],'next_completion')});
    if(turns===2)return final(inv,{contextCursor,finalAssessment:undefined,clarification:{question:'Proceed?'}});
    if(turns===3){resumed.resolve();return final(inv,{contextCursor,finalAssessment:undefined,waitPolicy:wait(['slow'])});}
    return final(inv,{contextCursor});
  }});
  try{
    const waiting=await(await fx.api.submit(request())).completion;
    assert.equal(waiting.status,'waiting');assert.equal(waiting.waiting.kind,'question');
    firstGeneration=waiting.generation;
    const follow=await fx.api.resume(waiting.operationId,{requestId:'answer',text:'yes',questionId:waiting.waiting.questionId});
    // A provider assertion must not turn into a hanging test on RED.
    await Promise.race([reported.promise,follow.completion]);
    finishWorker.resolve();
    const state=await follow.completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(state.status,'finished');
    const events=state.events.filter(e=>e.kind==='findings.published');
    assert.deepEqual(events.map(e=>e.findings[0].findingId),['before','after']);
    assert.ok(events.every(e=>e.attemptId===workerId));
    assert.equal(events[1].observations.length,0);
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
    assert.deepEqual(await workerPort({findings:[note('closed')]}),{kind:'rejected',reason:'closed'});
  }finally{ready.resolve();resumed.resolve();reported.resolve();finishWorker.resolve();await fx.api.close();}
});


test('C34R1 S04-S12 reference eligibility does not grant hidden body access or reveal foreign metadata', {timeout:10000},async()=>{
  const ready=Promise.withResolvers(),done=Promise.withResolvers();
  let turns=0,liveForeign;
  const fx=setup({maxInvocations:4,maxConcurrentInvocations:2,async respond(inv,_count,observe){
    if(inv.kind==='delegate'){
      if(inv.actionId==='a'){
        liveForeign=observe({ref:'foreign-live',kind:'provider_tool',sourceId:'a',completeness:'complete',value:'PRIVATE LIVE BODY'});
        assert.deepEqual(await inv.publishFindings({findings:[{...note('foreign'),claim:'PRIVATE CLAIM'}]}),
          {kind:'committed',refs:['finding:foreign']});
        ready.resolve();await done.promise;
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),
          findings:[{...note('ordinary-worker',[liveForeign]),author:'primary',uncertainties:[]}]};
      }
      await ready.promise;
      try{
        for(const ref of ['finding:historical','finding:foreign',liveForeign])
          assert.deepEqual(await inv.contextAccess.fetch(ref),{kind:'unavailable',reason:'denied'});
        const response=await inv.publishFindings({findings:[note('uses-existing',['finding:historical','finding:foreign'])]});
        assert.deepEqual(response,{kind:'committed',refs:['finding:uses-existing']});
        assert.deepEqual(await inv.publishFindings({findings:[note('uses-missing',['finding:absent'])]}),{kind:'rejected',reason:'invalid_proposal'});
        assert.deepEqual(await inv.publishFindings({findings:[note('uses-live',[liveForeign])]}),{kind:'rejected',reason:'invalid_proposal'});
        assert.deepEqual(await inv.publishFindings({findings:[note('foreign')]}),{kind:'rejected',reason:'identity_conflict'});
        const own=await inv.contextAccess.fetch('finding:uses-existing');
        assert.equal(own.item.value.claim,'Claim uses-existing');
        assert.deepEqual(own.item.value.supports,['finding:historical','finding:foreign']);
        const list=inv.contextAccess.list();
        assert.ok(!JSON.stringify(list).includes('finding:foreign'));
        for(const ref of ['finding:historical','finding:foreign',liveForeign])
          assert.deepEqual(await inv.contextAccess.fetch(ref),{kind:'unavailable',reason:'denied'});
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Independent report'};
      }finally{done.resolve();}
    }
    const contextCursor=cursor(inv);
    if(++turns===1)return final(inv,{contextCursor,finalAssessment:undefined,
      findings:[{...note('historical'),claim:'HISTORICAL PRIVATE CLAIM',author:'primary',uncertainties:[]}],
      additions:[action('a'),action('b')],waitPolicy:wait(['a','b'])});
    assert.ok(inv.context.some(i=>i.ref==='finding:ordinary-worker'));
    return final(inv,{contextCursor});
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    const events=state.events.filter(e=>e.kind==='findings.published');
    assert.equal(events.length,2);
    assert.deepEqual(events.find(e=>e.findings[0].findingId==='uses-existing').observations,[]);
    assert.ok(state.events.some(e=>e.kind==='attempt.outcome'&&e.findings?.some(f=>f.findingId==='ordinary-worker')));
  }finally{ready.resolve();done.resolve();await fx.api.close();}
});
