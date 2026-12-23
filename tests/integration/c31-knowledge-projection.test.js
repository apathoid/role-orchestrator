import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,mkdir,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {createAcpProvider} from '../../src/adapters/acp/provider.js';
import {readInvocationPrompt} from '../fixtures/read-invocation-prompt.js';
import {setup,final} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';
import {controllerContext,operationHistory} from '../../src/application/controller-context.js';
import {handoffContext} from '../../src/application/handoff.js';
import {renderInvocationPrompt} from '../../src/adapters/invocation-prompt.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';

const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const host=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value;
const large='Distinct knowledge 🧪 '+ '界'.repeat(700);
const findings=[
  {findingId:'first',author:'primary',claim:large,subject:'fixture',supports:['request-1'],uncertainties:['uncertain']},
  {findingId:'second',author:'primary',claim:large,subject:'fixture',supports:['finding:first'],uncertainties:[],supersedes:'finding:first'},
];
function restore(context, item){
  if(!item?.value?.findingsPresentation)return item;
  const {findingsPresentation,...decision}=item.value;
  return {...item,value:{...decision,findings:decision.findings.map(f=>{
    if(!f.inlineFindingRef)return f;
    const target=context.find(i=>i.ref===f.inlineFindingRef);
    assert.equal(target.completeness,'complete');
    assert.equal(target.excerpt,undefined);
    assert.equal(target.receivedSequence.revision,item.receivedSequence.revision);
    assert.equal(target.receivedSequence.index,decision.findings.indexOf(f)+1);
    assert.equal(target.kind,'finding');
    assert.equal(target.provenance.sourceId,target.value.author);
    return target.value;
  })}};
}

test('C31 full accepted Finding bodies share presentation, not identity or original access',async()=>{
  let snapshot,invocation,decisionRef;
  const fx=setup({maxInvocations:4,context:{controllerMaxBytes:65536,fetchMaxBytes:65536},
    async respond(call,count){
      if(count===1)return final(call,{contextCursor:host(call).contextCursor,
        finalAssessment:undefined,nextController:{continue:true},findings});
      invocation=call;snapshot=await fx.api.inspect(call.operationId);
      const record=operationHistory(snapshot).find(i=>i.ref.startsWith('decision:'));
      decisionRef=record.ref;
      const canonical=await call.contextAccess.fetch(record.ref);
      assert.equal(canonical.kind,'available');
      assert.deepEqual(canonical.item.value,record.value);
      const positional=await call.contextAccess.fetch(record.receivedSequence);
      assert.equal(positional.kind,'available');
      assert.deepEqual(positional.item.value,record.value);
      const range=await call.contextAccess.fetch(record.ref,call.operationId,{offset:0});
      assert.equal(range.kind,'chunk');
      assert.deepEqual(Buffer.from(range.base64,'base64'),Buffer.from(JSON.stringify(record.value)));
      return final(call);
    }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.deepEqual(fx.respondErrors,[]);
    const original=operationHistory(snapshot).find(i=>i.ref===decisionRef);
    const actual=invocation.context.find(i=>i.ref===decisionRef);
    assert.ok(actual.value.findingsPresentation);
    assert.deepEqual(actual.value.findings,[{inlineFindingRef:'finding:first'},{inlineFindingRef:'finding:second'}]);
    assert.deepEqual(restore(invocation.context,actual),original);
    assert.ok(bytes(actual)<bytes(original));
    for(const mode of [undefined,'intent_text','intent_mcp']){
      const prompt=renderInvocationPrompt({...invocation,controllerDelivery:mode},'fixture transport');
      assert.ok(prompt.includes(JSON.stringify(actual)));
      for(const f of findings)assert.ok(prompt.includes(JSON.stringify(f)));
    }
    const decoded=decodeSnapshot(encodeSnapshot(snapshot));
    assert.equal(decoded.kind,'accepted');
    const reopened=controllerContext(decoded.value,[],undefined,undefined,65536);
    const again=reopened.find(i=>i.ref===decisionRef);
    assert.deepEqual(again.value,actual.value);
    assert.deepEqual(restore(reopened,again),original);
    const explicit=controllerContext(decoded.value,[],undefined,undefined,65536,undefined,[original]);
    assert.deepEqual(explicit.find(i=>i.ref===decisionRef).value,original.value);
    assert.deepEqual(handoffContext(decoded.value,[decisionRef],65536).find(i=>i.ref===decisionRef).value,original.value);
    assert.ok(!handoffContext(decoded.value,[decisionRef],65536).some(i=>i.kind==='finding'));
    // Assert actual reachability of omitted and excerpted separate bodies.
    // The ordinary short-ID history packs Findings newest-first before their
    // Decision, so a complete Decision cannot follow a consumed excerpt here.
    const observed=new Set();
    for(let budget=1024;budget<=16000;budget+=64){
      const context=controllerContext(decoded.value,[],undefined,undefined,budget);
      const item=context.find(i=>i.ref===decisionRef);
      const targets=findings.map(f=>context.find(i=>i.ref==='finding:'+f.findingId));
      for(const target of targets){
        if(!target)observed.add('omitted');
        else if(target.excerpt!==undefined)observed.add('excerpt');
        else if(target.completeness==='complete')observed.add('complete');
      }
      if(item?.completeness==='complete'){
        assert.ok(targets.every(t=>t?.completeness==='complete'));
        assert.deepEqual(restore(context,item).value,original.value);
      }else assert.equal(item?.value?.findingsPresentation,undefined);
    }
    assert.deepEqual([...observed].sort(),['complete','excerpt','omitted']);
  }finally{await fx.api.close();}
});

// Final Assessment and Decision are separate original identities. Equal answers
// in independent continuation generations are not evidence for merging them.
test('C31 leaves complete equal assessments and their Decisions across continuations unchanged',async()=>{
  const fx=setup({maxInvocations:5,context:{controllerMaxBytes:65536}});
  try{
    let state=await(await fx.api.submit(request())).completion;
    for(const id of ['followup-1','followup-2'])
      state=await(await fx.api.resume(state.operationId,{requestId:id,text:'Continue'})).completion;
    assert.equal(state.status,'finished');
    assert.deepEqual(fx.respondErrors,[]);
    const history=operationHistory(state);
    const last=fx.invocations.at(-1);
    const originals=history.filter(i=>i.ref.startsWith('decision:')||i.ref.startsWith('assessment:'));
    const delivered=last.context.filter(i=>originals.some(o=>o.ref===i.ref));
    assert.equal(delivered.filter(i=>i.ref.startsWith('decision:')).length,2);
    assert.equal(delivered.filter(i=>i.ref.startsWith('assessment:')).length,2);
    for(const item of delivered) assert.deepEqual(item.value,originals.find(o=>o.ref===item.ref).value);
  }finally{await fx.api.close();}
});

const json=value=>JSON.parse(JSON.stringify(value));
const marker='inlineFindingRef identifies the complete Finding body delivered in this invocation';
const originalRecord=(state,id)=>operationHistory(state).find(i=>i.ref==='decision:'+id);
const findingRecord=(context,id)=>context.find(i=>i.ref==='finding:'+id);
const complete=item=>item?.completeness==='complete'&&item.excerpt===undefined;

// A valid long opaque Attempt ID makes a Finding envelope larger than the
// complete Decision. After the newer A fits, older B can be omitted and the
// Decision can still fit. IDs are produced by the existing trusted IdPort;
// no fabricated snapshots or modified packing order.
test('C31-R1 mixed complete and omitted Finding bodies preserve only the eligible inline link',async()=>{
  let serial=0,seed=true,snapshot,invocation;
  const a={findingId:'A',author:'primary',claim:'A '+ '界'.repeat(300),subject:'x',supports:[],uncertainties:[]};
  const b={findingId:'B',author:'primary',claim:'B',subject:'x',supports:[],uncertainties:[]};
  const fx=setup({maxInvocations:3,context:{controllerMaxBytes:262144},
    newId:()=>{const n=++serial;return 'r1-'+n+(n>1&&seed?'x'.repeat(8192):'');},
    async respond(call,count){
      if(count===1){seed=false;return final(call,{decisionId:'mixed',contextCursor:host(call).contextCursor,
        findings:[b,a],finalAssessment:undefined,nextController:{continue:true}});}
      snapshot=await fx.api.inspect(call.operationId);invocation=call;return final(call);
    }});
  try{
    const done=await(await fx.api.submit(request())).completion;
    assert.equal(done.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(decodeSnapshot(encodeSnapshot(snapshot)).kind,'accepted');
    const original=originalRecord(snapshot,'mixed');
    const originalA=findingRecord(operationHistory(snapshot),'A');
    const originalB=findingRecord(operationHistory(snapshot),'B');
    assert.ok(bytes(originalB)>bytes(original),'opaque envelope must exceed Decision');
    let mixed;
    for(let budget=4096;budget<=131072;budget+=256){
      const context=controllerContext(snapshot,[],undefined,undefined,budget);
      const item=context.find(i=>i.ref===original.ref);
      if(complete(item)&&complete(findingRecord(context,'A'))&&!findingRecord(context,'B')){
        mixed={context,item,budget};break;
      }
    }
    assert.ok(mixed,'must reach full Decision + complete A + omitted B');
    const {context,item,budget}=mixed;
    assert.deepEqual(findingRecord(context,'A'),originalA);
    assert.equal(findingRecord(context,'B'),undefined);
    assert.deepEqual(item.value.findings,[original.value.findings[0],{inlineFindingRef:'finding:A'}]);
    assert.deepEqual(restore(context,item),original);
    assert.ok(bytes(item)<bytes(original));
    console.log('C31R1_MIXED '+JSON.stringify({budget,decisionBytes:bytes(original),projectedBytes:bytes(item),omittedEnvelopeBytes:bytes(originalB)}));
  }finally{await fx.api.close();}
});

// Measure the whole serialized Decision, not the character count of a
// claim. Use a multi-byte character and exact ASCII padding to hit zero.
test('C31-R1 complete records at negative, zero and positive net saving preserve exact bytes and membership',async()=>{
  const claims=[];
  for(const [index,delta] of [-1,0,1].entries()){
    const finding={findingId:'s'+index,author:'primary',claim:'界',subject:'s',supports:[],uncertainties:[]};
    const link={inlineFindingRef:'finding:'+finding.findingId};
    const overhead=bytes({findingsPresentation:marker})-1;
    const padding=overhead+delta+bytes(link)-bytes(finding);
    assert.ok(padding>=0);
    finding.claim+='x'.repeat(padding);
    claims.push({finding,delta});
  }
  let snapshot,invocation;
  const fx=setup({maxInvocations:5,context:{controllerMaxBytes:65536},
    async respond(call,count){
      if(count<=claims.length)return final(call,{decisionId:'saving-'+count,contextCursor:host(call).contextCursor,
        findings:[claims[count-1].finding],finalAssessment:undefined,nextController:{continue:true}});
      snapshot=await fx.api.inspect(call.operationId);invocation=call;return final(call);
    }});
  try{
    const done=await(await fx.api.submit(request())).completion;
    assert.equal(done.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    for(const [index,{finding,delta}] of claims.entries()){
      const original=originalRecord(snapshot,'saving-'+(index+1));
      const actual=invocation.context.find(i=>i.ref===original.ref);
      const target=findingRecord(invocation.context,finding.findingId);
      assert.ok(complete(actual)&&complete(target));
      assert.deepEqual(target.value,original.value.findings[0]);
      const hypothetical={...original,value:{...original.value,
        findings:[{inlineFindingRef:target.ref}],findingsPresentation:marker}};
      assert.equal(bytes(original)-bytes(hypothetical),delta);
      if(delta<=0)assert.deepEqual(actual,original);
      else {assert.deepEqual(actual,hypothetical);assert.deepEqual(restore(invocation.context,actual),original);}
    }
  }finally{await fx.api.close();}
});

test('C31-R1 independent equal claims across accepted Decisions retain exact attribution and explicit delivery paths',async()=>{
  let first,second;
  const equalClaim='Independent equal claim '+ '界'.repeat(180);
  const a={findingId:'independent-a',author:'primary',claim:equalClaim,subject:'same',supports:['request-1'],uncertainties:['a']};
  const b={findingId:'independent-b',author:'primary',claim:equalClaim,subject:'same',supports:['finding:independent-a'],uncertainties:['b'],supersedes:'finding:independent-a'};
  const fx=setup({maxInvocations:7,context:{controllerMaxBytes:65536,fetchMaxBytes:65536},
    async respond(call,count){
      if(count<=2)return final(call,{decisionId:'independent-'+count,contextCursor:host(call).contextCursor,
        findings:[count===1?a:b],finalAssessment:undefined,nextController:{continue:true}});
      const snapshot=await fx.api.inspect(call.operationId);
      first=originalRecord(snapshot,'independent-1');second=originalRecord(snapshot,'independent-2');
      const originals=[first,second];
      for(const original of originals){
        const actual=call.context.find(i=>i.ref===original.ref);
        assert.ok(complete(actual));
        if(count===3){
          assert.ok(actual.value.findingsPresentation);
          assert.deepEqual(restore(call.context,actual),original);
        }else assert.deepEqual(json(actual.value),json(original.value));
        const finding=original.value.findings[0];
        const separate=findingRecord(call.context,finding.findingId);
        assert.deepEqual(json(separate),json(findingRecord(operationHistory(snapshot),finding.findingId)));
        assert.equal(separate.receivedSequence.revision,original.receivedSequence.revision);
      }
      if(count===3)return final(call,{contextCursor:host(call).contextCursor,finalAssessment:undefined,
        nextController:{continue:true,contextRequest:{refs:[first.ref,second.receivedSequence]}}});
      if(count===4)return final(call,{contextCursor:host(call).contextCursor,finalAssessment:undefined,
        nextController:{continue:true,contextRequest:{workCursor:0}}});
      if(count===5){
        assert.equal(host(call).workMap.cursor,0);
        return {...final(call),output:{invalid:true}};
      }
      assert.equal(count,6);assert.equal(call.context.at(-1).ref,'host:decision-error');
      return final(call);
    }});
  try{
    const done=await(await fx.api.submit(request())).completion;
    assert.equal(done.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(fx.invocations.length,6);
    assert.notEqual(first.receivedSequence.revision,second.receivedSequence.revision);
    assert.equal(first.value.findings[0].claim,second.value.findings[0].claim);
    assert.notEqual(first.value.findings[0].findingId,second.value.findings[0].findingId);
  }finally{await fx.api.close();}
});

test('C31-R1 Worker namespace, bounded result path and optional native-independent choice in every rendered mode',async()=>{
  const role={kind:'role',value:{id:'fixture-role',purpose:'Fixture role',instructions:'Fixture instructions',preferredProfiles:['primary']}};
  const fx=setup({extraCatalog:[role]});
  try{
    const done=await(await fx.api.submit(request())).completion;
    assert.equal(done.status,'finished');assert.equal(fx.invocations.length,1);
    const inv=fx.invocations[0];
    for(const controllerDelivery of [undefined,'intent_text','intent_mcp']){
      const prompt=renderInvocationPrompt({...inv,controllerDelivery,controllerDecisionToolName:'fixture_submit_decision'},'fixture transport');
      const parsed=readInvocationPrompt(prompt);
      const guidance=parsed.instructions.join('\n');
      assert.match(guidance,/delegate Action in additions requests a separate RO Worker Invocation/);
      assert.match(guidance,/select a roleId and a profileId granted to that role by the Catalog/);
      assert.match(guidance,/contextRefs selects inline context and allows retrieval/);
      assert.match(guidance,/Worker reports follow bounded Controller history and scoped retrieval contracts/);
      assert.match(guidance,/Action:.*kind:\s*"delegate"/);
      assert.match(guidance,/expectedResult:\s*string/);
      assert.match(guidance,/Native subagent results are not Host Actions\/Attempts/);
      assert.match(guidance,/A direct answer is valid/);
      assert.match(guidance,/Retrieval of live observations, history and workMap is optional/);
      assert.ok(host(parsed).catalogDirectory.profiles.includes('primary'));
      assert.deepEqual(host(parsed).catalogDirectory.roles.find(i=>i.id===role.value.id),
        {id:role.value.id, profiles:['primary']});
      if(controllerDelivery==='intent_mcp')assert.match(prompt,/fixture_submit_decision\(\{intent,replaces\?\}\)/);
    }
  }finally{await fx.api.close();}
});

test('C31-R1 real OperationStateStore reopen delivers complete linked records through actual ACP session/prompt',async t=>{
  const cwd=await mkdtemp(join(tmpdir(),'ro-c31-r1-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const stateDir=join(cwd,'state');await mkdir(stateDir);
  const firstStore=createOperationStateStore(stateDir);await firstStore.open();
  const initial=setup({store:firstStore,context:{controllerMaxBytes:65536},
    respond(call){return final(call,{decisionId:'durable',contextCursor:host(call).contextCursor,findings});}});
  let saved;
  try{
    saved=await(await initial.api.submit(request({workspaceContext:{cwd}}))).completion;
    assert.equal(saved.status,'finished');assert.deepEqual(initial.respondErrors,[]);
    assert.equal(firstStore.ownsOperation(saved.operationId),false);
  }finally{await initial.api.close();await firstStore.close();}
  const original=originalRecord(saved,'durable');
  assert.ok(complete(original));
  const reopened=createOperationStateStore(stateDir);await reopened.open();
  const profile={providerId:'acp',profileId:'primary',model:'fixture'};
  const script=fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url));
  const endpoint=createAcpProvider({providerId:'acp',defaultCwd:cwd,
    configuration:{adapter:'acp',launch:{command:process.execPath,args:[script,'c31-reopen']},controllerIntent:'text'}});
  let calls=0;
  const provider={...endpoint,async invoke(session,inv,observe,activity){
    calls++;
    assert.equal(inv.kind,'controller');
    const canonical=await inv.contextAccess.fetch(original.ref);
    const positional=await inv.contextAccess.fetch(original.receivedSequence);
    assert.equal(canonical.kind,'available');assert.equal(positional.kind,'available');
    assert.deepEqual(json(canonical.item),json(original));assert.deepEqual(json(positional.item),json(original));
    const range=await inv.contextAccess.fetch(original.ref,inv.operationId,{offset:0});
    assert.equal(range.kind,'chunk');assert.equal(range.nextOffset,undefined);
    assert.deepEqual(Buffer.from(range.base64,'base64'),Buffer.from(JSON.stringify(original.value)));
    return endpoint.invoke(session,{...inv, prepareContext(discoveredTool){
      const context=inv.prepareContext(discoveredTool);
      const actual=context.find(i=>i.ref===original.ref);
      assert.ok(actual.value.findingsPresentation);
      assert.deepEqual(json(restore(context,actual)),json(original));
      return context;
    }},observe,activity);
  }};
  const resumed=setup({store:reopened,profile,provider,idPrefix:'c31-reopened-',invocationTimeoutMs:null,
    context:{controllerMaxBytes:65536,fetchMaxBytes:65536}});
  try{
    const restored=await reopened.load(saved.operationId);
    assert.deepEqual(json(restored.events),json(saved.events));
    assert.deepEqual(json(originalRecord(restored,'durable')),json(original));
    const done=await(await resumed.api.resume(saved.operationId,{requestId:'reopened-followup',text:'Continue'})).completion;
    assert.equal(done.status,'finished');assert.equal(done.assessment.answer,'Reopened C31 fixture');assert.equal(calls,1);
    const raw=await readFile(join(cwd,'c31-provider-prompt.txt'),'utf8');
    const received=readInvocationPrompt(raw);
    assert.equal(received.operationId,saved.operationId);
    const actual=received.context.find(i=>i.ref===original.ref);
    assert.ok(actual.value.findingsPresentation);
    assert.deepEqual(actual.value.findings,[{inlineFindingRef:'finding:first'},{inlineFindingRef:'finding:second'}]);
    assert.deepEqual(restore(received.context,actual),json(original));
    for(const finding of findings){
      assert.deepEqual(findingRecord(received.context,finding.findingId),json(findingRecord(operationHistory(restored),finding.findingId)));
    }
    assert.ok(raw.includes(JSON.stringify(actual)));
    const persisted=await reopened.load(saved.operationId);
    assert.deepEqual(json(originalRecord(persisted,'durable')),json(original));
    assert.equal(JSON.stringify(persisted.events).includes('findingsPresentation'),false);
    assert.equal(reopened.ownsOperation(saved.operationId),false);
  }finally{await resumed.api.close();await reopened.close();}
});
