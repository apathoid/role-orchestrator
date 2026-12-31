import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createAuthorityGrant} from '../../src/application/configuration/authority.js';
import {applyEvent,canPublishFindings} from '../../src/core/operation.js';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {setup,final} from '../fixtures/application.js';
import {request,outcome} from '../fixtures/core.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {bindContextAccess} from '../../src/application/context-access.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';

const note=(id,supports=[])=>({findingId:id,subject:'fixture',claim:'Claim '+id,supports});
const cursor=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,expectedResult:'report',contextRefs:[],dependsOn:[]});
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
        assert.deepEqual(response,{kind:'rejected',reason:'invalid_proposal'});
        assert.deepEqual(await inv.publishFindings({findings:[note('uses-own')]}),{kind:'committed',refs:['finding:uses-own']});
        assert.deepEqual(await inv.publishFindings({findings:[note('uses-missing',['finding:absent'])]}),{kind:'rejected',reason:'invalid_proposal'});
        assert.deepEqual(await inv.publishFindings({findings:[note('uses-live',[liveForeign])]}),{kind:'rejected',reason:'invalid_proposal'});
        assert.deepEqual(await inv.publishFindings({findings:[note('foreign')]}),{kind:'rejected',reason:'identity_conflict',diagnostic:{code:'INVALID_PROPOSAL',path:'$.findings[0].findingId',expected:'a findingId not already in use in this Operation or batch. Previously saved notes need not be resubmitted; refer to relevant saved notes by canonical refs, or revise with a new findingId and supersedes.'}});
        const own=await inv.contextAccess.fetch('finding:uses-own');
        assert.equal(own.item.value.claim,'Claim uses-own');
        assert.deepEqual(own.item.value.supports,[]);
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
    assert.deepEqual(events.find(e=>e.findings[0].findingId==='uses-own').observations,[]);
    assert.ok(state.events.some(e=>e.kind==='attempt.outcome'&&e.findings?.some(f=>f.findingId==='ordinary-worker')));
  }finally{ready.resolve();done.resolve();await fx.api.close();}
});


test('C34R1 B01/B03-B10 shared artifact range, repeated ref, selected scope, missing and closure at delivery', {timeout:15000},()=>withOwnedRun('C34R1-batch-authority',async dir=>{
  const store=createLocalStateStore(dir);await store.open();
  const bytes=Buffer.from('PRIVATE artifact bytes 🧪');
  let artifactRef,otherRef;
  const fx=setup({store,async respond(inv,_n,observe){
    if(inv.objective==='source'){
      artifactRef=await inv.contextAccess.captureArtifact(bytes);
      otherRef=observe({ref:'private-observation',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'PRIVATE observation body'});
      assert.ok(artifactRef);assert.ok(otherRef);
    }
    return final(inv);
  }});
  const stop=new AbortController();
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let active=true,allowArtifact=true,hold=false,loads=0,reads=0,bridge;
  try{
    const source=await(await fx.api.submit(request({requestId:'source',text:'source'}))).completion;
    const target=await(await fx.api.submit(request({requestId:'target',text:'target'}))).completion;
    const port=bindContextAccess({state:target,store:{...store,
      async load(id){loads++;return store.load(id);},
      async readArtifact(ref,max,id){reads++;if(hold){entered.resolve();await release.promise;}return store.readArtifact(ref,max,id);},
      async readArtifactSlice(ref,offset,length,id){reads++;if(hold){entered.resolve();await release.promise;}return store.readArtifactSlice(ref,offset,length,id);}
    },maxBytes:65536,profileId:'primary',attemptId:'test',selected:new Set(['source',artifactRef,'missing']),
      allowShare:({sourceOperationId,ref})=>sourceOperationId===source.operationId&&(ref==='source'||ref==='missing'||(ref===artifactRef&&allowArtifact)||ref===otherRef),
      isActive:()=>active,newId:()=> 'unused',now:()=>100,receive(){}});
    bridge=await startMcpBridge({signal:stop.signal,isActive:()=>active,contextAccess:port});
    const many=requests=>call(bridge,bridge.contextBatchToolName,{sourceOperationId:source.operationId,requests});
    const one=await many([{ref:'source'},{ref:artifactRef,offset:0,maxBytes:8192},{ref:otherRef},{ref:'missing'},{ref:{revision:1,index:0}}]);
    assert.equal(one.processed,5);
    assert.equal(one.items[0].item.value,'source');
    assert.equal(one.items[1].kind,'chunk');
    assert.deepEqual(Buffer.from(one.items[1].base64,'base64'),bytes);
    assert.deepEqual(one.items[2],{kind:'unavailable',reason:'denied'});
    assert.deepEqual(one.items[3],{kind:'unavailable',reason:'missing'});
    assert.deepEqual(one.items[4],{kind:'unavailable',reason:'denied'});
    assert.equal(loads,3);assert.equal(reads,1);
    // The first artifact read now blocks; revoke during the actual range I/O.
    hold=true;
    const pending=many([{ref:'source'},{ref:artifactRef,offset:0,maxBytes:8192},{ref:artifactRef}]);
    await entered.promise;allowArtifact=false;release.resolve();
    const denied=await pending;
    assert.equal(denied.processed,3);
    assert.equal(denied.items[0].item.value,'source');
    for(const result of denied.items.slice(1))assert.deepEqual(result,{kind:'unavailable',reason:'denied'});
    assert.equal(reads,2);assert.equal(loads,5);
    assert.ok(!JSON.stringify(denied).includes(bytes.toString('base64')));
    assert.equal((await call(bridge,bridge.contextFetchToolName,{ref:artifactRef,sourceOperationId:source.operationId})).reason,'denied');
    assert.equal(loads,5);
    // A close after one item is accumulated discards the entire response.
    allowArtifact=true;hold=false;
    const closingPort={...port,async fetch(ref,...rest){const result=await port.fetch(ref,...rest);if(ref===artifactRef)active=false;return result;}};
    bridge.close();bridge=await startMcpBridge({signal:stop.signal,isActive:()=>active,contextAccess:closingPort});
    assert.deepEqual(await many([{ref:'source'},{ref:artifactRef}]),{kind:'unavailable',reason:'closed'});
  }finally{release.resolve();stop.abort();bridge?.close();await fx.api.close();await store.close();}
}));

test('C34R1 G01/G02/G04/G07/G10 retained Worker across two continuations, old Controllers fenced', {timeout:15000},async()=>{
  const ready=Promise.withResolvers(),duringWait=Promise.withResolvers(),waited=Promise.withResolvers(),first=Promise.withResolvers(),firstSaved=Promise.withResolvers(),second=Promise.withResolvers(),secondSaved=Promise.withResolvers(),finish=Promise.withResolvers();
  let turn=0,workerId,priorController,workerPort;
  const fx=setup({maxInvocations:9,maxConcurrentInvocations:3,async respond(inv,_n,observe){
    if(inv.kind==='delegate'){
      if(inv.actionId==='quick'){await ready.promise;return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId)};}
      workerId=inv.attemptId;workerPort=inv.publishFindings;
      const ref=observe({ref:'stable',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'stable body'});
      const publish=async id=>assert.deepEqual(await workerPort({findings:[note(id,[ref])]}),{kind:'committed',refs:['finding:'+id]});
      try{
        await publish('before');ready.resolve();
        await duringWait.promise;await publish('waiting');waited.resolve();
        await first.promise;await publish('first');firstSaved.resolve();
        await second.promise;await publish('second');secondSaved.resolve();
        await finish.promise;
        return {dispatchCertainty:'sent',outcome:outcome(workerId)};
      }finally{ready.resolve();waited.resolve();firstSaved.resolve();secondSaved.resolve();}
    }
    const contextCursor=cursor(inv);
    if(++turn===1){priorController=inv.publishFindings;return final(inv,{contextCursor,finalAssessment:undefined,additions:[action('quick'),action('slow')],waitPolicy:wait(['quick','slow'],'next_completion')});}
    assert.deepEqual(await priorController({findings:[note('stale')]}),{kind:'rejected',reason:'closed'});
    if(turn===2)return final(inv,{contextCursor,finalAssessment:undefined,clarification:{question:'First?'}});
    if(turn===3){first.resolve();await firstSaved.promise;return final(inv,{contextCursor,finalAssessment:undefined,clarification:{question:'Second?'}});}
    if(turn===4){second.resolve();await secondSaved.promise;return final(inv,{contextCursor,finalAssessment:undefined,waitPolicy:wait(['slow'])});}
    return final(inv,{contextCursor});
  }});
  try{
    const waiting=await(await fx.api.submit(request())).completion;
    assert.equal(waiting.waiting.kind,'question');
    duringWait.resolve();await waited.promise;
    const one=await(await fx.api.resume(waiting.operationId,{requestId:'one',text:'yes',questionId:waiting.waiting.questionId})).completion;
    assert.equal(one.waiting.kind,'question');
    const two=await fx.api.resume(one.operationId,{requestId:'two',text:'yes',questionId:one.waiting.questionId});
    await Promise.race([secondSaved.promise,two.completion]);finish.resolve();
    const state=await two.completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    const events=state.events.filter(e=>e.kind==='findings.published');
    assert.deepEqual(events.map(e=>e.findings[0].findingId),['before','waiting','first','second']);
    assert.ok(events.every(e=>e.attemptId===workerId));assert.equal(events.flatMap(e=>e.observations??[]).length,1);
    assert.equal(state.generation,waiting.generation+2);
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
    assert.deepEqual(await workerPort({findings:[note('terminal')]}),{kind:'rejected',reason:'closed'});
  }finally{for(const barrier of [ready,duringWait,waited,first,firstSaved,second,secondSaved,finish])barrier.resolve();await fx.api.close();}
});

test('C34R1 G05/A03-A04 accepted withdrawal fences durable publication before technical cancel record', {timeout:15000},async()=>{
  const ready=Promise.withResolvers(),release=Promise.withResolvers();
  let workerId,port,turn=0,withdrawalPrefix;
  const states=new Map();
  const store={async open(){},async close(){},async list(){return structuredClone([...states.values()]);},
    async load(id){return structuredClone(states.get(id));},
    async commit(id,revision,next){if((states.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      states.set(id,structuredClone(next));
      if(next.events.at(-1)?.kind==='controller.responded'&&next.events.at(-1).decision.cancellations.includes('slow'))withdrawalPrefix=structuredClone(next);
      return {kind:'committed'};}};
  const fx=setup({store,maxInvocations:6,maxConcurrentInvocations:3,async respond(inv){
    if(inv.kind==='delegate'){
      if(inv.actionId==='quick'){await ready.promise;return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId)};}
      workerId=inv.attemptId;port=inv.publishFindings;ready.resolve();await release.promise;
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId)};
    }
    const contextCursor=cursor(inv);
    if(++turn===1)return final(inv,{contextCursor,finalAssessment:undefined,additions:[action('quick'),action('slow')],waitPolicy:wait(['quick','slow'],'next_completion')});
    return final(inv,{contextCursor,cancellations:['slow']});
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.equal(state.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.ok(withdrawalPrefix);
    assert.equal(withdrawalPrefix.attempts.find(a=>a.attemptId===workerId).status,'dispatched');
    assert.ok(!withdrawalPrefix.events.some(e=>e.kind==='action.cancelled'&&e.actionId==='slow'));
    assert.equal(canPublishFindings(withdrawalPrefix,workerId),false);
    const forged={kind:'findings.published',operationId:state.operationId,eventId:'forged',receivedAt:101,attemptId:workerId,
      findings:[{...note('forged'),author:'primary',uncertainties:[]}]};
    assert.equal(applyEvent(withdrawalPrefix,forged).kind,'rejected');
    assert.equal(decodeSnapshot(JSON.stringify({...withdrawalPrefix,revision:withdrawalPrefix.revision+1,events:[...withdrawalPrefix.events,forged]})).kind,'corrupt');
    assert.deepEqual(await port({findings:[note('withdrawn')]}),{kind:'rejected',reason:'closed'});
  }finally{release.resolve();await fx.api.close();}
});

test('C34R1 G06/A07 revoked grant rejects new publication and retains acknowledged prefix',async()=>{
  const authority=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary']});
  const ready=Promise.withResolvers(),release=Promise.withResolvers();let port;
  const fx=setup({authority,maxInvocations:1,async respond(inv){
    port=inv.publishFindings;
    try{assert.deepEqual(await port({findings:[note('saved')]}),{kind:'committed',refs:['finding:saved']});}
    finally{ready.resolve();}
    await release.promise;return final(inv);
  }});
  try{
    const work=await fx.api.submit(request());await ready.promise;
    authority.revoke();
    assert.deepEqual(await port({findings:[note('revoked')]}),{kind:'rejected',reason:'closed'});
    release.resolve();const state=await work.completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.deepEqual(state.events.filter(e=>e.kind==='findings.published').flatMap(e=>e.findings.map(f=>f.findingId)),['saved']);
  }finally{release.resolve();await fx.api.close();}
});


test('C34R1 S08 cross-operation identities and provider aliases cannot substitute for canonical supports',async()=>{
  let sourceRef;
  const fx=setup({maxInvocations:1,async respond(inv,_n,observe){
    if(inv.objective==='source'){
      sourceRef=observe({ref:'private',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'PRIVATE source body'});
      assert.equal((await inv.publishFindings({findings:[note('source-note',[sourceRef])]})).kind,'committed');
    }else{
      const local=observe({ref:'target',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'Local capture'});
      assert.ok(local);assert.notEqual(local,'target');
      assert.deepEqual(await inv.publishFindings({findings:[note('alias',['target'])]}),{kind:'rejected',reason:'ambiguous'});
      assert.deepEqual(await inv.publishFindings({findings:[note('foreign',[sourceRef,'finding:source-note'])]}),{kind:'rejected',reason:'invalid_proposal'});
      assert.deepEqual(await inv.publishFindings({findings:[note('local',[local])]}),{kind:'committed',refs:['finding:local']});
      assert.equal((await inv.contextAccess.fetch(sourceRef)).reason,'missing');
    }
    return final(inv);
  }});
  try{
    await(await fx.api.submit(request({requestId:'source',text:'source'}))).completion;
    const target=await(await fx.api.submit(request({requestId:'target',text:'target'}))).completion;
    assert.equal(target.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.deepEqual(target.events.filter(e=>e.kind==='findings.published').flatMap(e=>e.findings.map(f=>f.findingId)),['local']);
  }finally{await fx.api.close();}
});
