import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import * as fs from 'node:fs/promises';
import {setup,final} from '../fixtures/application.js';
import {assessment,outcome,request} from '../fixtures/core.js';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {operationHistory} from '../../src/application/controller-context.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {applyEvent} from '../../src/core/operation.js';
import {withOwnedRun} from '../../scripts/owned-run.mjs';

const note=(id,supports=[],extra={})=>({findingId:id,subject:'fixture',claim:'Claim '+id,supports,...extra});
const cursor=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
const allBodies=state=>state.events.flatMap(e=>e.observations??[]);
const published=state=>state.events.filter(e=>e.kind==='findings.published');
function observeValue(observe,id,value,kind='provider_tool'){
  const ref=observe({ref:id,kind,sourceId:id,completeness:'complete',value});
  assert.ok(ref);return ref;
}
async function rpc(url,id,method,params){
  const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
  assert.equal(response.status,200);
  const packet=await response.json();assert.ok(packet.result,JSON.stringify(packet));
  return packet.result;
}
const call=async(url,id,name,args)=>JSON.parse((await rpc(url,id,'tools/call',{name,arguments:args})).content[0].text);

test('C34 Controller saves shared support, summary closure and artifact once; read-own and ordinary outcome survive reopen',()=>withOwnedRun('C34-publication',async cwd=>{
  const dir=join(cwd,'store');await mkdir(dir);
  const store=createLocalStateStore(dir);await store.open();
  let port,refs,artifactRef;
  const fx=setup({store,maxInvocations:1,async respond(inv,count,observe){
    port=inv.publishFindings;
    assert.ok(port);
    const originalCursor=inv.contextAccess.list().cursor;
    const originalList=inv.contextAccess.list(originalCursor);
    const e1=observeValue(observe,'e1','one'),e2=observeValue(observe,'e2','two');
    const e3=observeValue(observe,'e3','three'),e4=observeValue(observe,'e4','four');
    const summary=observe({kind:'model_summary',text:'Summary',coveredObservationRefs:[e1,e2]});
    assert.ok(summary);
    artifactRef=await inv.contextAccess.captureArtifact(Buffer.from('binary\u0000🧪'));
    assert.ok(artifactRef);
    const bridge=await startMcpBridge({...inv,externalTools:{
      list:()=>[{id:'publish_findings',description:'external',effect:'read',inputSchema:{type:'object'}}],
      async call(){return {status:'completed',effect:'none'};}
    }});
    try{
      assert.notEqual(bridge.publicationToolName,'publish_findings');
      let next;const names=[];
      do{
        const page=await rpc(bridge.url,1,'tools/list',next?{cursor:next}:{});
        names.push(...page.tools);next=page.nextCursor;
      }while(next!==undefined);
      assert.equal(names.find(t=>t.name===bridge.publicationToolName).annotations.readOnlyHint,false);
      assert.equal(names.find(t=>t.name==='publish_findings').annotations.readOnlyHint,true);
      const publish=(findings,id=2)=>call(bridge.url,id,bridge.publicationToolName,{findings});
      const f1=note('f1',[e1,e2]);
      assert.deepEqual(await publish([f1]),{kind:'committed',refs:['finding:f1']});
      const middle=await fx.api.inspect(inv.operationId);
      assert.equal(middle.attempts[0].status,'dispatched');
      assert.deepEqual(published(middle)[0].observations.map(i=>i.ref),[e1,e2]);
      assert.deepEqual(await publish([f1]),{kind:'previously_committed',refs:['finding:f1']});
      assert.equal((await fx.api.inspect(inv.operationId)).revision,middle.revision);
      assert.equal((await publish([note('f1',[e1],{claim:'changed'})])).reason,'identity_conflict');
      assert.equal((await publish([note('spoof',[],{author:'foreign'})])).reason,'invalid_input');
      assert.equal((await publish([note('bad',['missing']),note('uncommitted')])).kind,'rejected');
      assert.deepEqual(await publish([f1,note('f2',[e2,e3,'finding:f1'])]),
        {kind:'committed',refs:['finding:f1','finding:f2']});
      assert.deepEqual(await publish([note('f3',[summary,artifactRef]),note('f4',['finding:f3'],{supersedes:'finding:f2'})]),
        {kind:'committed',refs:['finding:f3','finding:f4']});
      assert.deepEqual(inv.contextAccess.list(originalCursor),originalList);
      const fresh=inv.contextAccess.list();assert.ok(fresh.cursor.revision>originalCursor.revision);
      const row=fresh.items.find(i=>i.ref==='finding:f4');assert.ok(row);
      const own=await inv.contextAccess.fetch(row.receivedSequence);
      assert.equal(own.item.value.supersedes,'finding:f2');
      assert.equal((await inv.contextAccess.fetch('finding:f1')).item.value.author,'primary');
      const read=await inv.contextAccess.fetch(artifactRef);
      assert.deepEqual(Buffer.from(read.bytes),Buffer.from('binary\u0000🧪'));
      const listed=inv.evidenceAccess.list();
      assert.deepEqual(listed.items.map(i=>i.ref),[e1,e2,e3,e4,summary,artifactRef]);
      const result=final(inv,{contextCursor:cursor(inv),finalAssessment:assessment({overall:'complete',
        answer:'Ordinary final answer',observationRefs:[e1,e4],findingRefs:['finding:f4']})});
      assert.equal(inv.preflightIntent(result.output).kind,'checked');
      assert.deepEqual(inv.preflightIntent(result.output).issues,[]);
      refs={e1,e2,e3,e4,summary};
      return result;
    }finally{bridge.close();}
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(state.status,'finished');assert.equal(state.attempts.length,1);
    assert.equal(state.assessment.answer,'Ordinary final answer');
    const events=published(state);assert.equal(events.length,3);
    assert.deepEqual(events.map(e=>e.observations.map(o=>o.ref)),[[refs.e1,refs.e2],[refs.e3],[refs.summary,artifactRef]]);
    const ordinary=state.events.find(e=>e.kind==='attempt.outcome');
    assert.deepEqual(ordinary.registeredObservationRefs,[refs.e1,refs.e2,refs.e3,refs.summary,artifactRef]);
    assert.ok(ordinary.observations.some(o=>o.ref===refs.e4));
    const bodies=allBodies(state);assert.equal(new Set(bodies.map(o=>o.ref)).size,bodies.length);
    assert.deepEqual(await port({findings:[note('late')]}),{kind:'rejected',reason:'closed'});
    const canonical=operationHistory(state).find(i=>i.ref===refs.e1);
    assert.equal(state.events[canonical.receivedSequence.revision-1].kind,'findings.published');
    const invalid={...state,revision:state.revision+1,events:[...state.events,{kind:'findings.published',
      attemptId:state.attempts[0].attemptId,operationId:state.operationId,eventId:'forged',receivedAt:101,
      findings:[{...note('late'),author:'primary',uncertainties:[]}]}]};
    assert.equal(decodeSnapshot(JSON.stringify(invalid)).kind,'corrupt');
    assert.equal(applyEvent(state,invalid.events.at(-1)).kind,'rejected');
    await store.close();await store.open();
    const reopened=await store.load(state.operationId);
    assert.deepEqual(JSON.parse(JSON.stringify(operationHistory(reopened))),JSON.parse(JSON.stringify(operationHistory(state))));
  }finally{await fx.api.close();await store.close();}
}));

test('C34 prior published exact native result and rejected declaration retain receipt membership and original position',async()=>{
  let modelRef;
  const fx=setup({maxInvocations:2,async respond(inv,count,observe){
    if(count===1){
      const invalid={unrecognized:'Invalid controller response'};
      modelRef=observeValue(observe,'native-output',invalid,'model');
      assert.equal((await inv.publishFindings({findings:[note('investigation',[modelRef])]})).kind,'committed');
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{outputRefs:[{ref:modelRef,kind:'output',source:'model_claim'}]}),
        output:invalid,outputObservationRef:modelRef};
    }
    const original=await inv.contextAccess.fetch(modelRef);
    assert.equal(original.item.value.unrecognized,'Invalid controller response');
    return final(inv,{contextCursor:cursor(inv)});
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    const receipt=state.events.find(e=>e.kind==='attempt.outcome');
    assert.equal(receipt.resultRef,modelRef);assert.deepEqual(receipt.registeredObservationRefs,[modelRef]);
    assert.equal(state.events.find(e=>e.kind==='controller.invalid_proposal').result.ref,modelRef);
    assert.equal(allBodies(state).filter(i=>i.ref===modelRef).length,1);
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
    const forged=structuredClone(state);forged.events.find(e=>e.kind==='attempt.outcome').registeredObservationRefs=['future-or-foreign'];
    assert.equal(decodeSnapshot(JSON.stringify(forged)).kind,'corrupt');
  }finally{await fx.api.close();}
});

test('C34 visible unacknowledged publication is not success; acknowledged successor confirms prefix',async()=>{
  const memory=new Map(),presentation=[];let lose=true,publicationCommits=0;
  const store={async open(){},async close(){},async list(){return structuredClone([...memory.values()]);},
    async load(id){return structuredClone(memory.get(id));},
    async commit(id,revision,next){
      if((memory.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      memory.set(id,structuredClone(next));
      if(next.events.at(-1)?.kind==='findings.published'){
        publicationCommits++;
        if(lose){lose=false;return {kind:'unavailable'};}
      }
      return {kind:'committed'};
    }};
  const fx=setup({store,maxInvocations:1,committedDiagnostic(event,findings){
    if(event.eventName==='findings.published')presentation.push({event,findings});
  },async respond(inv){
    const first={findings:[note('first')]};
    assert.deepEqual(await inv.publishFindings(first),{kind:'uncertain',reason:'durability_unconfirmed'});
    assert.equal((await inv.contextAccess.fetch('finding:first')).reason,'missing');
    assert.deepEqual(await inv.publishFindings(first),{kind:'uncertain',reason:'durability_unconfirmed'});
    assert.equal(publicationCommits,1);assert.deepEqual(presentation,[]);
    assert.deepEqual(await inv.publishFindings({findings:[note('second',['finding:first'])]}),
      {kind:'committed',refs:['finding:second']});
    assert.equal((await inv.contextAccess.fetch('finding:first')).kind,'available');
    assert.deepEqual(await inv.publishFindings(first),{kind:'previously_committed',refs:['finding:first']});
    assert.deepEqual(presentation.flatMap(x=>x.findings.map(f=>f.findingId)),['second','first']);
    return final(inv,{contextCursor:cursor(inv)});
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    assert.equal(publicationCommits,2);assert.equal(published(state).length,2);
    for(const notice of presentation){
      const index=state.events.findIndex(e=>e.eventId===notice.event.eventId);
      assert.equal(notice.event.sequence,index+1);assert.deepEqual(notice.findings,state.events[index].findings);
    }
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
  }finally{await fx.api.close();}
});

test('C34 concurrent Workers publish independent notes without terminal or foreign-history authority',async()=>{
  const arrived=Promise.withResolvers();let workers=0,controllers=0;const collisions=[];
  const fx=setup({maxInvocations:4,maxConcurrentInvocations:2,async respond(inv,count,observe){
    if(inv.kind==='delegate'){
      assert.equal(inv.preflightIntent,undefined);
      const id=inv.actionId,other=id==='a'?'b':'a';
      const ref=observeValue(observe,id,'Body '+id);
      if(++workers===2)arrived.resolve();await arrived.promise;
      assert.deepEqual(await inv.publishFindings({findings:[note(id,[ref])]}),{kind:'committed',refs:['finding:'+id]});
      assert.equal((await inv.contextAccess.fetch('finding:'+id)).kind,'available');
      assert.equal((await inv.contextAccess.fetch('finding:'+other)).reason,'denied');
      assert.equal(inv.evidenceAccess.list().items[0].ref,ref);
      collisions.push(await inv.publishFindings({findings:[note('same-id',[],{claim:id})]}));
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Report '+id};
    }
    if(++controllers===1)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,
      additions:['a','b'].map(id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,expectedResult:'report',dependsOn:[],contextRefs:[]})),
      waitPolicy:{kind:'all_requested',targets:['a','b'].map(id=>({kind:'action',id}))}});
    assert.ok(inv.context.some(i=>i.ref==='finding:a'));assert.ok(inv.context.some(i=>i.ref==='finding:b'));
    return final(inv,{contextCursor:cursor(inv),finalAssessment:assessment({overall:'complete',findingRefs:['finding:a','finding:b']})});
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(state.attempts.length,4);
    assert.equal(published(state).flatMap(e=>e.findings).filter(f=>f.findingId==='same-id').length,1);
    assert.deepEqual(collisions.map(x=>x.kind).sort(),['committed','rejected']);
    assert.equal(collisions.find(x=>x.kind==='rejected').reason,'identity_conflict');
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
  }finally{arrived.resolve();await fx.api.close();}
});


test('C34 definite preparation failure does not publish or block ordinary completion',async()=>{
  const memory=new Map();let rejectPrepare=false,publicationCommits=0;
  const store={async open(){},async close(){},async list(){return structuredClone([...memory.values()]);},
    async load(id){return structuredClone(memory.get(id));},
    async prepareOperation(){if(rejectPrepare){rejectPrepare=false;throw new Error('injected preparation failure');}},
    async commit(id,revision,next){
      if((memory.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      if(next.events.at(-1)?.kind==='findings.published')publicationCommits++;
      memory.set(id,structuredClone(next));return {kind:'committed'};
    }};
  const fx=setup({store,maxInvocations:1,async respond(inv,_round,observe){
    const ref=observeValue(observe,'transient-tool:1','body');
    assert.equal(inv.evictObservationDescriptor(ref,true),true);
    rejectPrepare=true;
    assert.deepEqual(await inv.publishFindings({findings:[note('unwritten',[ref])]}),{kind:'rejected',reason:'unavailable'});
    assert.equal(publicationCommits,0);
    assert.equal(inv.evictObservationDescriptor(ref,true),true);
    assert.equal((await inv.contextAccess.fetch('finding:unwritten')).reason,'missing');
    return final(inv,{contextCursor:cursor(inv)});
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    assert.equal(published(state).length,0);assert.equal(publicationCommits,0);
  }finally{await fx.api.close();}
});

test('C36R1 evicted provider refs cannot acquire a new body',async()=>{
  const fx=setup({maxInvocations:1,async respond(inv,_round,observe){
    const ordinary=observeValue(observe,'tool-a','ordinary');
    const first=observeValue(observe,'transient-tool:1','first');
    assert.equal(inv.evictObservationDescriptor(first),true);
    assert.equal(observe({ref:'transient-tool:1',kind:'provider_tool',sourceId:'tool-a',
      completeness:'complete',value:'replacement'}),undefined);
    assert.equal((await inv.evidenceAccess.fetch(first)).kind,'unavailable');
    assert.notEqual(observeValue(observe,'transient-tool:2','second'),first);
    assert.equal(inv.evictObservationDescriptor(ordinary),false);
    return final(inv,{contextCursor:cursor(inv)});
  }});
  try{
    await (await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);
  }finally{await fx.api.close();}
});


for(const fault of ['before_rename','after_rename'])test('C34R1 F02/F03 actual LocalStateStore '+fault+' publication fault, retry and ordinary completion',()=>withOwnedRun('C34R1-'+fault,async cwd=>{
  const dir=join(cwd,'store');await mkdir(dir);
  let phase='normal',publicationWrites=0;
  const store=createLocalStateStore(dir,{...fs,
    async open(path,...args){
      const file=await fs.open(path,...args);
      if(typeof args[0]==='number'){
        const sync=file.sync.bind(file);
        file.sync=async()=>{
          if(phase==='renamed'){phase='normal';throw Object.assign(new Error('directory sync failure'),{code:'EIO'});}
          return sync();
        };
      }
      return file;
    },
    async rename(from,to){
      if(phase==='fault'&&String(to).endsWith('.json')){
        publicationWrites++;
        if(fault==='before_rename'){phase='normal';throw Object.assign(new Error('rename failure'),{code:'EIO'});}
        await fs.rename(from,to);phase='renamed';return;
      }
      return fs.rename(from,to);
    }});
  await store.open();let ref;
  const fx=setup({store,maxInvocations:1,async respond(inv,_count,observe){
    ref=observeValue(observe,'transient-tool:1','durable support');
    const input={findings:[note('fault-note',[ref])]};
    phase='fault';
    assert.deepEqual(await inv.publishFindings(input),{kind:'uncertain',reason:'durability_unconfirmed'});
    assert.equal(inv.evictObservationDescriptor(ref,true),false);
    assert.equal(phase,'normal');
    const visible=await store.load(inv.operationId);
    assert.equal(published(visible).length,fault==='after_rename'?1:0);
    assert.equal((await inv.contextAccess.fetch('finding:fault-note')).reason,'missing');
    if(fault==='after_rename'){
      assert.deepEqual(await inv.publishFindings(input),{kind:'uncertain',reason:'durability_unconfirmed'});
      // Ordinary outcome acknowledges the prefix without requiring another
      // independent publication or an invented acknowledgement registry.
    }else{
      assert.deepEqual(await inv.publishFindings(input),{kind:'committed',refs:['finding:fault-note']});
    }
    return final(inv);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    assert.equal(publicationWrites,1);assert.equal(published(state).length,1);
    assert.equal(allBodies(state).filter(i=>i.ref===ref).length,1);
    assert.ok(state.events.find(e=>e.kind==='attempt.outcome').registeredObservationRefs.includes(ref));
    await store.close();await store.open();
    assert.equal(published(await store.load(state.operationId)).length,1);
  }finally{await fx.api.close();await store.close();}
}));

test('C34R1 F04 actual lost MCP delivery after acknowledged publication does not duplicate',()=>withOwnedRun('C34R1-lost-response',async cwd=>{
  const dir=join(cwd,'store');await mkdir(dir);
  const store=createLocalStateStore(dir);await store.open();
  const fx=setup({store,maxInvocations:1,async respond(inv){
    const ack=Promise.withResolvers(),release=Promise.withResolvers(),delivered=Promise.withResolvers();
    let first=true;
    const bridge=await startMcpBridge({...inv,async publishFindings(input){
      const receipt=await inv.publishFindings(input);
      if(first){first=false;ack.resolve(receipt);await release.promise;delivered.resolve();}
      return receipt;
    }});
    const client=new AbortController();
    const args={findings:[note('lost')]};
    const lost=fetch(bridge.url,{method:'POST',signal:client.signal,headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:10,method:'tools/call',params:{name:bridge.publicationToolName,arguments:args}})});
    lost.catch(()=>{});
    try{
      assert.deepEqual(await ack.promise,{kind:'committed',refs:['finding:lost']});
      const visible=await store.load(inv.operationId);
      assert.equal(published(visible).length,1);
      client.abort();await assert.rejects(lost,{name:'AbortError'});
      release.resolve();await delivered.promise;
      assert.deepEqual(await call(bridge.url,11,bridge.publicationToolName,args),{kind:'previously_committed',refs:['finding:lost']});
      assert.equal((await store.load(inv.operationId)).revision,visible.revision);
      return final(inv);
    }finally{release.resolve();bridge.close();}
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(published(state).length,1);
  }finally{await fx.api.close();await store.close();}
}));

test('R21 Worker publication keeps relation scope identical to its retrieval scope',async()=>{
  let turn=0;
  const fx=setup({maxInvocations:3,async respond(inv,count,observe){
    if(inv.kind==='delegate'){
      assert.equal((await inv.contextAccess.fetch('finding:outside')).reason,'denied');
      assert.equal((await inv.contextAccess.fetch('finding:allowed')).kind,'available');
      assert.equal((await inv.publishFindings({findings:[note('out-of-scope',['finding:outside'])]})).kind,'rejected');
      assert.equal((await inv.publishFindings({findings:[note('bad-revision',[],{supersedes:'finding:outside'})]})).kind,'rejected');
      assert.equal((await inv.publishFindings({findings:[note('own',['finding:allowed'])]})).kind,'committed');
      assert.equal((await inv.publishFindings({findings:[note('revision',['finding:own'],{supersedes:'finding:own'})]})).kind,'committed');
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'done'};
    }
    if(++turn===1){
      assert.equal((await inv.publishFindings({findings:[note('outside'),note('allowed')]})).kind,'committed');
      return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,
        additions:[{kind:'delegate',roleId:'fixture-worker',actionId:'worker',profileId:'primary',objective:'local fixture',expectedResult:'report',dependsOn:[],contextRefs:['finding:allowed']}],
        waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
    }
    return final(inv,{contextCursor:cursor(inv),finalAssessment:assessment({overall:'complete'})});
  }});
  try{const state=await(await fx.api.submit(request())).completion;assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');}
  finally{await fx.api.close();}
});
