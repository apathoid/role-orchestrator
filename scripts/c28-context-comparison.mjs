// Same accepted journal and budget, real Controller prompt renderer.
// Synthetic fixtures, not a native model run; no token estimation.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,symlink,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withOwnedRun,root} from './owned-run.mjs';
import {setup,final,workerRole} from '../tests/fixtures/application.js';
import {request,outcome} from '../tests/fixtures/core.js';
import {encodeSnapshot,decodeSnapshot} from '../src/core/snapshot.js';
import {compileExternalTool,createExternalToolPort} from '../src/application/configuration/external-tools.js';
import {createAuthorityGrant,createPermissionBroker} from '../src/main/index.js';
import {randomUUID} from 'node:crypto';
import {createLocalStateStore} from '../src/adapters/state/local-store.js';
import {declarationFixture,lateWorkerFixture,attributionFixture,statusLookupFixture} from '../tests/fixtures/c28-r2.js';
import {fragmentedCorrection,assertCorrectionIdentity} from '../tests/fixtures/c28-r3.js';
import {lateFindingFixture} from '../tests/fixtures/c32-r1.js';

const baseline='4c04f6799cf41bd752a82a603d890d2dbbef2c1e';
const reviewBaseline='5296dc766bee57fd59bf17435d2eb8baf537f345';
const r2Baseline='2c0fe4fcdbf740149e4d37472a25d20858b1266a';
const fixtureProfile={kind:'profile',value:{profileId:'primary',providerId:'fixture',model:'fake'}};
const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const hostOf=context=>context.find(x=>x.ref==='host:invocation-context').value;
async function load(dir){
  const c=await at(dir,'src/application/controller-context.js');
  const p=await at(dir,'src/adapters/invocation-prompt.js');
  const f=await at(dir,'tests/fixtures/application.js');
  const h=await at(dir,'src/application/handoff.js');
  const b=await at(dir,'src/application/context-bundle.js');
  return {...c,...p,...f,...h,...b};
}
async function fixture(count,workers){
  const actions=Array.from({length:workers},(_,i)=>({actionId:'worker-'+i,kind:'delegate',profileId:'primary',roleId:'fixture-worker',
    objective:'Produce ordinary report',expectedResult:'report',dependsOn:[],contextRefs:[]}));
  let snapshot, invocation, controllers=0;
  const fx=setup({maxInvocations:8,maxConcurrentInvocations:2,context:{controllerMaxBytes:1048576},
    async respond(call,_,observe){
      if(call.kind==='delegate'){
        const outputRefs=[];
        for(let i=0;i<count;i++){
          const ref=observe({ref:'native-'+i,kind:'provider_tool',sourceId:'native-fixture',completeness:'complete',
            value:'Native activity '+i+' '+ '界'.repeat(100)});
          outputRefs.push({ref,source:'provider_reported',kind:'output'});
        }
        return {dispatchCertainty:'sent',outcome:outcome(call.attemptId,{effect:'none',outputRefs}),output:'Report '+call.actionId};
      }
      controllers++;
      if(controllers===1)return final(call,{finalAssessment:undefined,additions:actions,
        waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
      snapshot=await fx.api.inspect(call.operationId);
      invocation=call;
      return final(call);
    }});
  try{
    const done=await(await fx.api.submit(request({text:'Literal task 🧪',userConstraints:['exact']}))).completion;
    assert.equal(done.status,'finished',fx.respondErrors.map(String).join('\n'));
    assert.equal(controllers,2);
    const decoded=decodeSnapshot(encodeSnapshot(snapshot));
    assert.equal(decoded.kind,'accepted');
    return {snapshot:decoded.value,invocation};
  }finally{await fx.api.close();}
}
// Accepted Controller-only scenarios independently vary activity, Decisions,
// findings and ordinary reports. These are engineering fixtures, not a model
// strategy or a demand that actual models publish findings.
async function controllerFixture({turns=1,raw=0,findings=0,mode='legacy',reports=true,correction=false,followup=false,unknownTool=false,captureInvocations=false}={}){
  let count=0,snapshot,invocation;
  const matchedInvocations=[];
  const declarations=new Set(),ordinaryReports=new Set();
  const authority=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary']});
  let tools,permissions;
  if(unknownTool){
    const registered=await compileExternalTool({id:'uncertain',description:'Fixture external action',resource:'fixture:external',
      effect:'write',inputSchema:{type:'object'},async invoke(){throw Error('unconfirmed external effect');}});
    assert.ok(registered);
    tools=createExternalToolPort(new Map([['uncertain',registered]]));
    permissions=createPermissionBroker({authority,ids:{newId:randomUUID},standing:[
      {profileId:'primary',resource:'fixture:external',optionId:'allow',kind:'allow'}]});
  }
  const fixture=setup({authority,tools,permissions,maxInvocations:turns+5,context:{controllerMaxBytes:1048576},
    async respond(call,_,observe){
      const turn=++count;
      if(captureInvocations)matchedInvocations.push({snapshot:await fixture.api.inspect(call.operationId),invocation:call});
      if(turn>turns+(correction?1:0)){
        snapshot=await fixture.api.inspect(call.operationId);invocation=call;
        return final(call);
      }
      if(turn===turns+1&&correction){
        const raw='# malformed fixture';
        const ref=observe({ref:'bad',kind:'model',sourceId:'native',completeness:'complete',value:raw});
        return {dispatchCertainty:'sent',outcome:outcome(call.attemptId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),
          output:raw,outputObservationRef:ref,decisionTextError:'invalid_json'};
      }
      if(unknownTool){
        const result=await call.externalTools.call('uncertain',{});
        assert.equal(result.effect,'unknown');
      }
      const outputRefs=[];
      for(let i=0;i<raw;i++){
        const ref=observe({ref:'activity-'+i,kind:'provider_tool',sourceId:'fixture',completeness:'complete',
          value:'Intermediate '+i+' '+ '界'.repeat(100)});
        outputRefs.push({ref,source:'provider_reported',kind:'output'});
      }
      const claims=Array.from({length:findings},(_,i)=>({findingId:'f-'+turn+'-'+i,claim:'Knowledge '+turn+' '+i,
        subject:'fixture',supports:[],uncertainties:[]}));
      const done=followup&&turn===turns&&!correction;
      const intent=done?{finalAssessment:{overall:'complete',answer:'Original task complete'},findings:claims}:
        {nextController:{continue:true},findings:claims};
      if(mode==='legacy'){
        const reply=final(call,{contextCursor:hostOf(call.context).contextCursor,
          ...(done?{}:{finalAssessment:undefined,nextController:{continue:true}}),
          findings:claims.map(item=>({...item,author:'primary'}))});
        const text=JSON.stringify(reply.output);
        const ref=observe({ref:'declaration',kind:'model',sourceId:'native-final',completeness:'complete',value:text});
        declarations.add(ref);
        return {...reply,outcome:outcome(call.attemptId,{outputRefs:[...outputRefs,{ref,source:'model_claim',kind:'output'}]}),
          outputObservationRef:ref,outputObservationParsed:true};
      }
      if(mode==='intent_text'){
        const ref=observe({ref:'declaration',kind:'model',sourceId:'native-final',completeness:'complete',value:JSON.stringify(intent)});
        declarations.add(ref);
        return {dispatchCertainty:'sent',outcome:outcome(call.attemptId,{outputRefs:[...outputRefs,{ref,source:'model_claim',kind:'output'}]}),
          output:intent,outputObservationRef:ref,outputObservationParsed:true,controllerDeclaration:{kind:'intent',value:intent}};
      }
      const declaration=observe({ref:'declaration',kind:'model',sourceId:'mcp-proposal',completeness:'complete',value:intent});
      declarations.add(declaration);
      outputRefs.push({ref:declaration,source:'model_claim',kind:'output'});
      let report;
      if(reports){
        const value='Voluntary report '+turn+' '+ 'x'.repeat(120);
        const ref=observe({ref:'report',kind:'model',sourceId:'native-final',completeness:'complete',value});
        ordinaryReports.add(ref);outputRefs.push({ref,source:'model_claim',kind:'output'});
        report={output:value,outputObservationRef:ref};
      }
      return {dispatchCertainty:'sent',outcome:outcome(call.attemptId,{outputRefs}),...report,
        controllerDeclaration:{kind:'intent',value:intent,observationRef:declaration}};
    }});
  try{
    let done=await(await fixture.api.submit(request({text:'Controller-only task 🧪'}))).completion;
    assert.equal(done.status,'finished',fixture.respondErrors.map(String).join('\n'));
    if(followup){
      const resumed=await fixture.api.resume(done.operationId,{requestId:'comparison-followup',text:'Literal continuation 🧪'});
      done=await resumed.completion;assert.equal(done.status,'finished',fixture.respondErrors.map(String).join('\n'));
    }
    const decoded=decodeSnapshot(encodeSnapshot(snapshot));assert.equal(decoded.kind,'accepted');
    return {snapshot:decoded.value,invocation,declarations,ordinaryReports,matchedInvocations};
  }finally{await fixture.api.close();}
}
// Match actual Worker Invocation inputs from independent deterministic Operations.
async function c32WorkerFixture(version,selected){
  let turns=0,snapshot,invocation,action,catalog;
  const role={kind:'role',value:{id:'fixture-role',preferredProfiles:['primary'],instructions:'Literal role: author (your profileId), Set the assessment author to your profileId.'}};
  const skill={kind:'skill',value:{id:'fixture-skill',instructions:'Literal skill 🧪'}};
  const known={findingId:'known',author:'primary',claim:'Reusable claim',subject:'fixture',supports:[],uncertainties:[]};
  const fx=version.setup({maxInvocations:5,extraCatalog:[role,skill],async respond(call){
    if(call.kind==='delegate'){
      snapshot=await fx.api.inspect(call.operationId);invocation=call;
      return {dispatchCertainty:'sent',outcome:outcome(call.attemptId),output:'Ordinary report'};
    }
    const host=hostOf(call.context);
    if(++turns===1)return version.final(call,{contextCursor:host.contextCursor,finalAssessment:undefined,
      findings:[known],nextController:{continue:true}});
    if(turns===2){
      // The Controller projection intentionally omits skill body text.
      // Match the actual fixture Catalog used by prepareHandoff, not that projection.
      catalog=[fixtureProfile,role,skill];
      action={actionId:'selected',kind:'delegate',profileId:'primary',roleId:'fixture-role',skills:['fixture-skill'],
        objective:'Read selected material',expectedResult:'ordinary report',contextRefs:selected?['finding:known']:[],dependsOn:[]};
      return version.final(call,{contextCursor:host.contextCursor,finalAssessment:undefined,additions:[action],
        waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:action.actionId}]}});
    }
    assert.ok(call.context.some(item=>item.value==='Ordinary report'));
    return version.final(call,{contextCursor:host.contextCursor});
  }});
  try {
    const done=await(await fx.api.submit(request({text:'Literal task 🧪',userConstraints:['exact']}))).completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(done.status,'finished');
    assert.equal(turns,3);
    assert.equal(fx.invocations.filter(call=>call.kind==='delegate').length,1);
    return {snapshot,invocation,action,catalog};
  }finally{await fx.api.close();}
}
function c32WorkerMeasure(version,fixture){
  const {snapshot,invocation,action,catalog}=fixture;
  const render=()=>version.renderInvocationPrompt(invocation,'synthetic transport');
  const prompt=render(),samples=[],handoffSamples=[];
  for(let i=0;i<5;i++){
    let start=performance.now();const rendered=render();samples.push(performance.now()-start);
    assert.equal(rendered,prompt);
    start=performance.now();const prepared=version.prepareHandoff(snapshot,action,catalog);
    handoffSamples.push(performance.now()-start);
    assert.equal(prepared.kind,'accepted');
    // Application prepends its existing selected-skill policy after handoff.
    assert.match(invocation.instructions[0],/^Apply the selected skill instructions/);
    assert.deepEqual(prepared.handoff.instructions,invocation.instructions.slice(1));
    assert.deepEqual(prepared.handoff.skillInstructions,invocation.skillInstructions);
  }
  return {bytes:Buffer.byteLength(prompt),instructionBytes:bytes(invocation.instructions),
    contextBytes:bytes(invocation.context),samples,handoffSamples,scope:'actual fixture Invocation; same selected context; no native inference'};
}
// Generate a valid accepted history with actual ordinary Worker results and
// Findings at opposite ends; benchmark the same prospective handoff inputs
// against each pinned implementation. No invented journal or native inference.
async function c32r1History(count){
  const actions=Array.from({length:count},(_,i)=>({actionId:'long-'+i,kind:'delegate',profileId:'primary',roleId:'fixture-worker',
    objective:'Produce report '+i,expectedResult:'ordinary report',contextRefs:[],dependsOn:[]}));
  let snapshot,catalog,turns=0;
  const fx=setup({maxConcurrentInvocations:2,maxInvocations:count+2,context:{controllerMaxBytes:1048576},
    async respond(inv){
      if(inv.kind==='delegate'){
        const i=Number(inv.actionId.slice(5));
        const findings=i===0||i===count-1?[{findingId:i===0?'early':'late',author:'primary',
          claim:'Retained knowledge '+ 'x'.repeat(3000),subject:'fixture',supports:[],uncertainties:[]}]:undefined;
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Long report '+i,findings};
      }
      const host=hostOf(inv.context);
      if(++turns===1)return final(inv,{contextCursor:host.contextCursor,finalAssessment:undefined,additions:actions,
        waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
      snapshot=await fx.api.inspect(inv.operationId);catalog=[fixtureProfile,workerRole('primary')];
      assert.ok(inv.context.some(i=>i.value==='Long report '+(count-1)));
      return final(inv,{contextCursor:host.contextCursor});
    }});
  try{
    const done=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(done.status,'finished');assert.equal(turns,2);
    assert.equal(fx.invocations.length,count+2);
    assert.equal(decodeSnapshot(encodeSnapshot(snapshot)).kind,'accepted');
    return {snapshot,catalog,invocations:fx.invocations.length};
  }finally{await fx.api.close();}
}
function c32r1Measure(version,{snapshot,catalog},refs,budget,repetitions){
  const action={actionId:'benchmark',kind:'delegate',profileId:'primary',...(catalog.some(entry=>entry.kind==='role'&&entry.value.id==='fixture-worker')&&{roleId:'fixture-worker'}),objective:'Inspect',expectedResult:'ordinary report',
    contextRefs:refs,dependsOn:[]};
  const handoffSamples=[],contextSamples=[],renderSamples=[];
  let context,instructions,prompt;
  for(let trial=0;trial<7;trial++){
    let h=0,c=0,p=0;
    for(let i=0;i<repetitions;i++){
      let start=performance.now();const prepared=version.prepareHandoff(snapshot,action,catalog);h+=performance.now()-start;
      assert.equal(prepared.kind,'accepted');
      start=performance.now();const projected=version.handoffContext(snapshot,refs,budget,undefined,true);c+=performance.now()-start;
      const invocation={...prepared.handoff,attemptId:'benchmark-attempt',context:projected,timeoutMs:null,signal:new AbortController().signal};
      start=performance.now();const rendered=version.renderInvocationPrompt(invocation,'synthetic transport');p+=performance.now()-start;
      if(context){
        assert.deepEqual(projected,context);assert.deepEqual(invocation.instructions,instructions);assert.equal(rendered,prompt);
      }else{context=projected;instructions=invocation.instructions;prompt=rendered;}
    }
    handoffSamples.push(h/repetitions);contextSamples.push(c/repetitions);renderSamples.push(p/repetitions);
  }
  return {context,instructions,metrics:{promptBytes:Buffer.byteLength(prompt),instructionBytes:bytes(instructions),
    contextBytes:bytes(context),coverage:context.map(i=>({ref:i.ref,completeness:i.completeness})),
    handoffSamples,contextSamples,renderSamples}};
}
// Deterministic admitted concurrency: the second Worker completes after
// the previous Controller's dispatch and before its Decision commit.
async function boundaryFixture(){
  const both=Promise.withResolvers(),release=Promise.withResolvers(),committed=Promise.withResolvers();
  let started=0,turn=0,bId,snapshot,invocation;
  const actions=['a','b'].map(id=>({actionId:id,kind:'delegate',profileId:'primary',roleId:'fixture-worker',objective:id,
    expectedResult:'report',dependsOn:[],contextRefs:[]}));
  const fx=setup({maxConcurrentInvocations:3,maxInvocations:6,context:{controllerMaxBytes:1048576},
    emit(event){if(bId&&event.attemptId===bId&&event.eventName==='attempt.outcome')committed.resolve();},
    async respond(call){
      if(call.kind==='delegate'){
        if(call.actionId==='b')bId=call.attemptId;
        if(++started===2)both.resolve();await both.promise;
        if(call.actionId==='b'){
          await release.promise;
          return {dispatchCertainty:'sent',outcome:outcome(call.attemptId,{terminal:'failed',effect:'none'})};
        }
        return {dispatchCertainty:'sent',outcome:outcome(call.attemptId),output:'A'};
      }
      if(++turn===1)return final(call,{finalAssessment:undefined,additions:actions,
        waitPolicy:{kind:'next_completion',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
      if(turn===2){
        release.resolve();await committed.promise;
        return final(call,{contextCursor:0,finalAssessment:undefined,nextController:{continue:true}});
      }
      snapshot=await fx.api.inspect(call.operationId);invocation=call;
      return final(call);
    }});
  try{
    const state=await(await fx.api.submit(request({text:'Boundary fixture'}))).completion;
    assert.equal(state.status,'finished',fx.respondErrors.map(String).join('\n'));
    assert.equal(turn,3);
    const decoded=decodeSnapshot(encodeSnapshot(snapshot));assert.equal(decoded.kind,'accepted');
    return {snapshot:decoded.value,invocation,bId};
  }finally{release.resolve();await fx.api.close();}
}
// A real Store commit failure leaves the ordinary report durable but no
// accepted second Decision. Reopen and resume via a fresh Controller.
async function recoveryFixture(directory){
  await mkdir(directory,{recursive:true});
  const first=createLocalStateStore(directory);
  await first.open();
  let fault=false,id,oldReports=[];
  const wrapped={...first,async commit(operationId,revision,next,...rest){
    if(!fault&&next.events.at(-1)?.kind==='controller.responded'&&
        next.events.filter(e=>e.kind==='controller.responded').length===2){
      fault=true;return {kind:'unavailable'};
    }
    return first.commit(operationId,revision,next,...rest);
  }};
  const before=setup({store:wrapped,maxInvocations:5,respond(call,_,observe){
    const value='Durable ordinary report '+call.attemptId;
    const ref=observe({ref:'ordinary',kind:'model',sourceId:'native',completeness:'complete',value});
    oldReports.push(ref);
    return {dispatchCertainty:'sent',outcome:outcome(call.attemptId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),
      output:value,outputObservationRef:ref,controllerDeclaration:{kind:'intent',value:{nextController:{continue:true}}}};
  }});
  try{
    const task=await before.api.submit(request({text:'Recover durable reports'}));id=task.operation.operationId;
    await assert.rejects(task.completion,e=>e.code==='STORE_UNAVAILABLE');assert.equal(fault,true);
    const saved=await first.load(id);assert.equal(saved.status,'active');
    assert.equal(saved.events.filter(e=>e.kind==='controller.responded').length,1);
    assert.equal(saved.events.filter(e=>e.kind==='attempt.outcome'&&e.resultRef).length,2);
  }finally{await before.api.close();await first.close();}
  const second=createLocalStateStore(directory);await second.open();
  let snapshot,invocation;
  const resumed=setup({store:second,idPrefix:'comparison-recovery-',maxInvocations:5,
    async respond(call){snapshot=await resumed.api.inspect(call.operationId);invocation=call;return final(call);}});
  try{
    const state=await(await resumed.api.resume(id)).completion;
    assert.equal(state.status,'finished',resumed.respondErrors.map(String).join('\n'));
    assert.equal(resumed.invocations.length,1);
    assert.equal(state.events.filter(e=>e.kind==='operation.recovered').length,1);
    const decoded=decodeSnapshot(encodeSnapshot(snapshot));assert.equal(decoded.kind,'accepted');
    return {snapshot:decoded.value,invocation,oldReports};
  }finally{await resumed.api.close();await second.close();}
}
// Actual historical and current ProviderPort acceptance, not manufactured
// invalid snapshots. A known exact truncated capture is not a full copy.
async function partialFixture(version){
  let ref,attemptId;
  const fx=version.setup({maxInvocations:3,respond(call,count,observe){
    if(count!==1)return version.final(call);
    attemptId=call.attemptId;
    ref=observe({ref:'partial',kind:'model',sourceId:'native',completeness:'truncated',value:'{partial'});
    return {dispatchCertainty:'sent',outcome:outcome(attemptId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),
      output:'{partial',outputObservationRef:ref,decisionTextError:'invalid_json'};
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.equal(state.status,'finished',fx.respondErrors.map(String).join('\n'));
    const receipt=state.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===attemptId);
    const correction=state.events.find(e=>e.kind==='controller.invalid_proposal');
    const copy=receipt.observations.find(i=>i.ref==='controller-output:'+attemptId);
    return {native:receipt.observations.find(i=>i.ref===ref).completeness,synthetic:copy?.completeness,
      correctionIsNative:correction.result?.ref===ref,resultIsNative:receipt.resultRef===ref};
  }finally{await fx.api.close();}
}
function measure(version,snapshot,invocation,budget,requested,workCursor,options={}){
  const catalog=[fixtureProfile,workerRole('primary')];
  const make=()=>version.controllerContext(snapshot,catalog,options.correction,undefined,budget,undefined,requested,workCursor);
  const c=make();
  let elapsed=0;
  global.gc?.();
  const heapBefore=process.memoryUsage();
  for(let i=0;i<5;i++){
    const start=performance.now();make();elapsed+=performance.now()-start;
  }
  const memory=process.memoryUsage();
  const modes={};
  for(const mode of [undefined,'intent_text','intent_mcp']){
    let sections;
    const prompt=version.renderInvocationPrompt({...invocation,controllerDelivery:mode,context:c,
      instructions:version.controllerInstructions},'synthetic transport',s=>{sections=s;});
    modes[mode??'legacy']={bytes:Buffer.byteLength(prompt),sections};
  }
  const host=hostOf(c);
  const counts={full:0,excerpt:0,unavailable:0};
  for(const item of c){if(item.excerpt!==undefined)counts.excerpt++;else if(item.completeness==='unavailable')counts.unavailable++;else counts.full++;}
  const resultRefs=new Set(snapshot.events.flatMap(e=>e.kind==='attempt.outcome'&&e.resultRef?[e.resultRef]:[]));
  const resultRecords=c.filter(i=>resultRefs.has(i.ref));
  const rawRecords=c.filter(i=>i.attemptId&&!resultRefs.has(i.ref)&&i.kind!=='finding'&&!i.summary);
  return {context:c,metrics:{prompt:modes,contextBytes:bytes(c),hostBytes:bytes(host),
    workMapBytes:bytes(host.workMap),rawBytes:bytes(rawRecords),resultBytes:bytes(resultRecords),
    findingBytes:bytes(c.filter(i=>i.kind==='finding')),decisionBytes:bytes(c.filter(i=>i.ref.startsWith('decision:'))),
    summaryBytes:bytes(c.filter(i=>i.summary)),
    mandatoryUserBytes:bytes(c.filter(i=>i.provenance?.kind==='user'&&!i.attemptId&&typeof i.value==='string')),
    resultAttributionBytes:bytes(c.flatMap(i=>i.resultAttribution?[i.resultAttribution]:[])),
    technicalReceiptBytes:bytes(host.technicalReceipts??[]),
    explicitHistoryBytes:bytes(c.filter(i=>requested.some(r=>r.ref===i.ref))),
    nativeDeclarationBytes:bytes(c.filter(i=>options.declarations?.has(i.ref))),
    independentOrdinaryBytes:bytes(c.filter(i=>options.ordinaryReports?.has(i.ref))),
    syntheticControllerBytes:bytes(c.filter(i=>i.ref.startsWith('controller-output:'))),
    workMapRows:host.workMap.entries.length,counts,historyBudget:host.historyBudget,
    meanConstructionMs:elapsed/5,heapDelta:memory.heapUsed-heapBefore.heapUsed,rss:memory.rss}};
}
await withOwnedRun('c28-context-comparison',async directory=>{
  const old=join(directory,'baseline');await mkdir(old,{recursive:true});
  const archive=execFileSync('git',['archive',baseline],{cwd:root,maxBuffer:64*1024*1024});
  execFileSync('tar',['-x','-C',old],{input:archive});
  await symlink(resolve(root,'node_modules'),join(old,'node_modules'),'dir');
  const previous=join(directory,'review');await mkdir(previous,{recursive:true});
  execFileSync('tar',['-x','-C',previous],{input:execFileSync('git',['archive',reviewBaseline],{cwd:root,maxBuffer:64*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(previous,'node_modules'),'dir');
  const reviewedR=join(directory,'review-r');await mkdir(reviewedR,{recursive:true});
  execFileSync('tar',['-x','-C',reviewedR],{input:execFileSync('git',['archive',r2Baseline],{cwd:root,maxBuffer:64*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(reviewedR,'node_modules'),'dir');
  const before=await load(old),review=await load(previous),reviewR=await load(reviewedR),after=await load(root);
  const c35dir=join(directory,'c35-baseline');await mkdir(c35dir);
  execFileSync('tar',['-x','-C',c35dir],{input:execFileSync('git',['archive','9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd'],{cwd:root,maxBuffer:64*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(c35dir,'node_modules'),'dir');
  const c35=await load(c35dir);
  // C31 uses the exact merged C30 baseline, without replacing historical pins.
  const c31dir=join(directory,'c31-baseline');await mkdir(c31dir,{recursive:true});
  execFileSync('tar',['-x','-C',c31dir],{input:execFileSync('git',['archive','5540a291d638871ed483e8983b1199d90498f8f8'],{cwd:root,maxBuffer:64*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(c31dir,'node_modules'),'dir');
  const c31base=await load(c31dir);
  const c31remediationDir=join(directory,'c31-remediation');await mkdir(c31remediationDir,{recursive:true});
  execFileSync('tar',['-x','-C',c31remediationDir],{input:execFileSync('git',['archive','64b890b3334838d99e4a1710fb9db975a2be4dce'],{cwd:root,maxBuffer:64*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(c31remediationDir,'node_modules'),'dir');
  const c31remediation=await load(c31remediationDir);
  // C32 compares the actual merged implementation baseline, independently of C31 pins.
  const c32sha='060fe8468b809bc4d460ac7ed21171c464e78c71';
  const c32dir=join(directory,'c32-baseline');await mkdir(c32dir,{recursive:true});
  execFileSync('tar',['-x','-C',c32dir],{input:execFileSync('git',['archive',c32sha],{cwd:root,maxBuffer:64*1024*1024})});
  assert.deepEqual(await readFile(join(c32dir,'package-lock.json')),await readFile(join(root,'package-lock.json')));
  await symlink(resolve(root,'node_modules'),join(c32dir,'node_modules'),'dir');
  const c32base=await load(c32dir);
  const c32r1sha='934cb77ee8eedccfd019b7a82020cd3ce1fea391';
  const c32r1dir=join(directory,'c32-r1-baseline');await mkdir(c32r1dir,{recursive:true});
  execFileSync('tar',['-x','-C',c32r1dir],{input:execFileSync('git',['archive',c32r1sha],{cwd:root,maxBuffer:64*1024*1024})});
  assert.deepEqual(await readFile(join(c32r1dir,'package-lock.json')),await readFile(join(root,'package-lock.json')));
  await symlink(resolve(root,'node_modules'),join(c32r1dir,'node_modules'),'dir');
  const c32candidate=await load(c32r1dir);
  for(const boundary of ['reserve','open']){
    const red=await lateFindingFixture(c32candidate,boundary,65536,false),green=await lateFindingFixture(after,boundary);
    assert.ok(!red.instructions.includes(c32candidate.findingUseGuidance));
    assert.ok(green.instructions.includes(after.findingUseGuidance));
    assert.deepEqual(green.context,red.context);
    assert.notEqual(red.hash,green.hash);
    console.log('C32R1_LATE '+JSON.stringify({boundary,red:{before:red.beforeRevision,dispatch:red.dispatchRevision,guidance:false,invocations:red.invocations},
      green:{before:green.beforeRevision,dispatch:green.dispatchRevision,guidance:true,invocations:green.invocations},contextEqual:true,hashChanged:true}));
  }
  for(const selected of [false,true]){
    const b=await c32WorkerFixture(c32base,selected),c=await c32WorkerFixture(c32candidate,selected),r=await c32WorkerFixture(after,selected);
    for(const field of ['kind','operationId','attemptId','actionId','profile','objective','expectedResult',
      'userConstraints','skillInstructions','context','authorityRef','workspaceContext','requiredCapabilities']){
      assert.deepEqual(c.invocation[field],b.invocation[field],field);
    }
    assert.deepEqual(c.action,b.action);
    assert.deepEqual(c.catalog,b.catalog);
    assert.deepEqual(c.invocation.instructions,selected?[...b.invocation.instructions,c32candidate.findingUseGuidance]:b.invocation.instructions);
    const before=c32WorkerMeasure(c32base,b),current=c32WorkerMeasure(c32candidate,c);
    if(!selected)assert.equal(current.bytes,before.bytes);
    console.log('C32_WORKER '+JSON.stringify({selected,baseline:c32sha,before,after:current}));
    for(const field of ['kind','operationId','attemptId','actionId','profile','objective','expectedResult',
      'userConstraints','skillInstructions','context','authorityRef','workspaceContext','requiredCapabilities']){
      assert.deepEqual(r.invocation[field],b.invocation[field],field);
    }
    assert.deepEqual(r.invocation.instructions,[...b.invocation.instructions,after.findingUseGuidance]);
    assert.deepEqual(r.action,b.action);assert.deepEqual(r.catalog.filter(entry=>entry.kind!=='role'||entry.value.id!=='fixture-worker'),b.catalog);
    console.log('C32R1_WORKER '+JSON.stringify({selected,B:before,C:current,R:c32WorkerMeasure(after,r)}));
  }
  for(const count of [2,64]){
    const history=await c32r1History(count);
    const records=after.operationHistory(history.snapshot);
    const firstReport=records.find(i=>i.value==='Long report 0').ref;
    const lastReport=records.find(i=>i.value==='Long report '+(count-1)).ref;
    const cases=[
      {name:'empty',refs:[],budget:65536,repetitions:1},
      {name:'ordinary',refs:[firstReport,lastReport],budget:65536,repetitions:1},
      {name:'early',refs:['finding:early'],budget:65536,repetitions:1},
      ...(count===64?[
        {name:'late',refs:['finding:late'],budget:65536,repetitions:1},
        {name:'mixed',refs:['finding:early','finding:late',lastReport],budget:65536,repetitions:1},
        {name:'partial',refs:['finding:late'],budget:1024,repetitions:1},
        {name:'multiple',refs:[firstReport,lastReport],budget:65536,repetitions:8},
      ]:[]),
    ];
    for(const settings of cases){
      const {refs,budget,repetitions}=settings;
      const b=c32r1Measure(c32base,history,refs,budget,repetitions);
      const c=c32r1Measure(c32candidate,history,refs,budget,repetitions);
      const r=c32r1Measure(after,history,refs,budget,repetitions);
      assert.deepEqual(c.context,b.context);
      if(settings.name==='partial'){
        // C36 includes coordination facts in the same serialized handoff budget.
        const [current,...facts]=r.context;
        const [baseline,...baselineFacts]=b.context;
        assert.deepEqual(facts,baselineFacts);
        assert.ok(current.excerpt.length>0&&baseline.excerpt.startsWith(current.excerpt));
        assert.deepEqual(current,{...baseline,excerpt:current.excerpt});
        assert.ok(bytes(r.context)<=budget);
      }else assert.deepEqual(r.context,b.context);
      assert.deepEqual(r.instructions,[...b.instructions,after.findingUseGuidance]);
      assert.deepEqual(c.instructions,refs.some(ref=>ref.startsWith('finding:'))?[...b.instructions,c32candidate.findingUseGuidance]:b.instructions);
      if(settings.name==='partial')assert.equal(r.context.find(i=>i.ref==='finding:late')?.completeness,'truncated');
      console.log('C32R1_HISTORY '+JSON.stringify({count,events:history.snapshot.events.length,historyInvocations:history.invocations,
        settings,B:b.metrics,C:c.metrics,R:r.metrics,scope:'same accepted snapshot, prospective handoff/context/renderer; timing per handoff, ms'}));
    }
  }
  assert.equal(after.defaultContextBudgets.controllerMaxBytes,262144);
  const c31versions=[['before',c31base],['remediation',c31remediation],['after',after]];
  for(const settings of [{turns:0,findings:0},{turns:1,findings:0,followup:true},{turns:5,findings:2,mode:'intent_mcp'},{turns:12,findings:12,mode:'intent_mcp'}]){
    const {snapshot,invocation,matchedInvocations}=await controllerFixture({...settings,captureInvocations:true});
    for(const budget of [262144,1048576]){
    const totals={before:0,remediation:0,after:0};
    for(const row of matchedInvocations){
      for(const [key,version] of c31versions){
        const context=version.controllerContext(row.snapshot,[fixtureProfile,workerRole('primary')],undefined,undefined,budget);
        const start=performance.now();
        const prompt=version.renderInvocationPrompt({...row.invocation,controllerDelivery:settings.mode==='intent_mcp'?'intent_mcp':undefined,
          context,instructions:version.controllerInstructions},'synthetic transport');
        totals[key]+=Buffer.byteLength(prompt);
        // Measure renderer time separately; samples are not native latency.
        console.log('C31_RENDER '+JSON.stringify({settings,budget,key,bytes:Buffer.byteLength(prompt),ms:performance.now()-start}));
      }
    }
    console.log('C31_OPERATION '+JSON.stringify({settings,budget,invocations:matchedInvocations.length,totals,scope:'same synthetic accepted invocation snapshots; RO renderer bytes only'}));
    for(const mode of [undefined,'intent_text','intent_mcp']){
      const totals={before:0,candidate:0,after:0},samples={before:[],candidate:[],after:[]};
      for(const row of matchedInvocations){
        for(const [key,version] of [['before',c32base],['candidate',c32candidate],['after',after]]){
          const context=version.controllerContext(row.snapshot,[fixtureProfile,workerRole('primary')],undefined,undefined,budget);
          const input={...row.invocation,controllerDelivery:mode,controllerDecisionToolName:'role_orchestrator_submit_decision_1',context,instructions:version.controllerInstructions};
          const render=()=>version.renderInvocationPrompt(input,'synthetic transport');
          const prompt=render();totals[key]+=Buffer.byteLength(prompt);
          for(let i=0;i<5;i++){const start=performance.now();assert.equal(render(),prompt);samples[key].push(performance.now()-start);}
        }
      }
      console.log('C32_OPERATION '+JSON.stringify({settings,budget,mode:mode??'legacy',invocations:matchedInvocations.length,totals,samples,scope:'same accepted snapshots; renderer plus equality check; no native inference'}));
    }
    }
    for(const budget of [8192,65536,262144,1048576]){
      const b=measure(c31base,snapshot,invocation,budget,[],undefined);
      const previousC31=measure(c31remediation,snapshot,invocation,budget,[],undefined);
      // Exact C31/C32 presentation equality applies through the pre-C36 checkpoint.
      const c=measure(c35,snapshot,invocation,budget,[],undefined);
      const current=measure(after,snapshot,invocation,budget,[],undefined);
      assert.equal(hostOf(current.context).workerResultCoverage.due,0);
      assert.deepEqual(after.operationHistory(snapshot),c35.operationHistory(snapshot));
      console.log('C36_CONTROLLER_PROJECTION '+JSON.stringify({settings,budget,preC36:c.metrics,current:current.metrics}));
      const c32=measure(c32base,snapshot,invocation,budget,[],undefined);
      assert.deepEqual(c.context,c32.context);
      assert.deepEqual(after.operationHistory(snapshot),c32base.operationHistory(snapshot));
      console.log('C32_COMPARISON '+JSON.stringify({settings,budget,baseline:c32sha,before:c32.metrics,after:c.metrics}));
      // R1 changes only guidance; final context/coverage must be identical.
      assert.deepEqual(c.context,previousC31.context);
      const projected=c.context.filter(i=>i.value?.findingsPresentation);
      const restored=c.context.map(i=>{
        if(!i.value?.findingsPresentation)return i;
        const {findingsPresentation,...decision}=i.value;
        return {...i,value:{...decision,findings:decision.findings.map(f=>{
          if(!f.inlineFindingRef)return f;
          const target=c.context.find(t=>t.ref===f.inlineFindingRef);
          assert.equal(target.completeness,'complete');
          assert.equal(target.excerpt,undefined);
          assert.equal(target.receivedSequence.revision,i.receivedSequence.revision);
          return target.value;
        })}};
      });
      assert.deepEqual(restored,b.context);
      assert.ok(c.metrics.contextBytes<=b.metrics.contextBytes);
      if(settings.findings&&budget>=262144)assert.ok(projected.length>0&&c.metrics.contextBytes<b.metrics.contextBytes);
      console.log('C31_COMPARISON '+JSON.stringify({settings,budget,projected:projected.length,before:b.metrics,remediation:previousC31.metrics,after:c.metrics}));
    }
  }
  // R3 targeted actual ACP SDK RED/GREEN; no new quantitative scenarios.
  const reviewedR2=join(directory,'review-r2');await mkdir(reviewedR2,{recursive:true});
  execFileSync('tar',['-x','-C',reviewedR2],{input:execFileSync('git',['archive','f20d102a91e2b9a8667d5bca1c16fbbf09daa151'],{cwd:root,maxBuffer:64*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(reviewedR2,'node_modules'),'dir');
  async function r3Version(dir){
    return {...await at(dir,'tests/fixtures/application.js'),...await at(dir,'src/main/index.js'),
      ...await at(dir,'src/adapters/state/local-store.js')};
  }
  const r3Cases=[];
  for(const mode of ['schema','admission']){
    const prior=await fragmentedCorrection(await r3Version(reviewedR),join(directory,'r3-r-'+mode),{mode});
    const red=await fragmentedCorrection(await r3Version(reviewedR2),join(directory,'r3-r2-'+mode),{mode});
    const green=await fragmentedCorrection(await r3Version(root),join(directory,'r3-current-'+mode),{mode});
    assert.equal(prior.rejection.result?.ref,prior.synthetic.ref);
    assert.equal(red.rejection.result,undefined);
    assert.equal(red.correction.result.kind,'unknown');
    const evidence=f=>({nativeFragments:f.native.length,outputObservationRef:f.first.outputObservationRef??null,
      syntheticCompleteness:f.synthetic.completeness,derivedFromOutput:f.first.controllerDeclaration?.derivedFromOutput??null,
      correction:f.correction.result.kind,
      inline:f.correction.result.inline??null,ref:f.rejection.result?.ref??null,
      category:f.rejection.category,fetched:f.fetched.kind,final:f.state.status});
    console.log('C28R3_RED_GREEN '+JSON.stringify({mode,c28r:evidence(prior),c28r2:evidence(red),current:evidence(green)}));
    r3Cases.push({green,mode});
  }
  for(const {green,mode} of r3Cases)assertCorrectionIdentity(green,mode);
  for(const workers of [1,2]){
    for(const count of [0,100,1000]){
      const {snapshot,invocation}=await fixture(count,workers);
      const oldHistory=before.operationHistory(snapshot),newHistory=after.operationHistory(snapshot);
      assert.deepEqual(newHistory,oldHistory);
      for(const budget of [32768,1048576]){
        for(const explicit of [false,true]){
          const selected=explicit?newHistory.filter(i=>i.provenance?.kind==='provider_tool').slice(0,1):[];
          const b=measure(before,snapshot,invocation,budget,selected,explicit?0:undefined);
          const a=measure(after,snapshot,invocation,budget,selected,explicit?0:undefined);
          const r=measure(review,snapshot,invocation,budget,selected,explicit?0:undefined);
          if(!explicit){
            assert.equal(a.metrics.workMapRows,0);
            assert.equal(a.context.filter(i=>i.provenance?.kind==='provider_tool').length,0);
            for(const e of snapshot.events.filter(e=>e.kind==='attempt.outcome'&&e.resultRef)){
              const exact=newHistory.find(i=>i.ref===e.resultRef);
              if(exact&&budget===1048576)assert.deepEqual(a.context.find(i=>i.ref===e.resultRef)?.value,exact.value);
            }
          }else if(budget===1048576){
            const rows=hostOf(a.context).workMap.entries;
            assert.deepEqual(rows.map(({resultRefs,...row})=>row),hostOf(b.context).workMap.entries);
            for(const row of rows){
              const refs=[...new Set(snapshot.events.flatMap(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===row.attemptId&&e.resultRef?[e.resultRef]:[]))];
              assert.deepEqual(row.resultRefs??[],refs);
            }
            for(const item of selected)assert.deepEqual(a.context.find(i=>i.ref===item.ref)?.value,item.value);
          }
          const rr=measure(reviewR,snapshot,invocation,budget,selected,explicit?0:undefined);
          console.log(JSON.stringify({workers,count,budget,explicit,baseline:b.metrics,review:r.metrics,reviewR:rr.metrics,current:a.metrics}));
        }
      }
    }
  }
  // Independent long Controller-only groups, including text declarations
  // vs separate MCP reports. No inference of token usage from bytes.
  const cases=[
    ['QC01-initial',{turns:0}],
    ['QC02-single',{turns:1}],
    ['QC03-long',{turns:24,raw:20,findings:1,mode:'intent_mcp'}],
    ['QC04-fixed-knowledge-no-raw',{turns:24,findings:1,mode:'intent_mcp'}],
    ['QC04-fixed-knowledge-many-raw',{turns:24,raw:100,findings:1,mode:'intent_mcp'}],
    ['QC05-findings-heavy',{turns:12,findings:12,mode:'intent_mcp'}],
    ['QC06-decisions-legacy',{turns:24,findings:1,mode:'legacy'}],
    ['QC06-decisions-intent-text',{turns:24,findings:1,mode:'intent_text'}],
    ['QC07-ordinary-results',{turns:24,mode:'intent_mcp'}],
    ['QC08-bare-continue',{turns:24,mode:'intent_mcp',reports:false}],
    ['QC12-active-correction',{turns:12,raw:20,findings:1,mode:'intent_mcp',correction:true}],
    ['QC13-user-continuation',{turns:12,raw:20,findings:1,mode:'intent_mcp',followup:true}],
    ['QC14-unknown-effect',{turns:4,raw:30,unknownTool:true,mode:'intent_mcp'}],
  ];
  for(const [name,settings] of cases){
    const {snapshot,invocation,declarations,ordinaryReports}=await controllerFixture(settings);
    const history=after.operationHistory(snapshot);
    assert.deepEqual(history,before.operationHistory(snapshot));
    assert.deepEqual(history,review.operationHistory(snapshot));
    const correction=settings.correction?snapshot.events.findLast(e=>e.kind==='controller.invalid_proposal')?.reason:undefined;
    for(const budget of [32768,1048576]){
      const requested=name==='QC03-long'?history.filter(i=>i.provenance?.kind==='provider_tool').slice(0,1):[];
      const explicit=requested.length>0;
      const options={declarations,ordinaryReports,correction};
      const rows=[before,review,after].map(version=>measure(version,snapshot,invocation,budget,requested,explicit?0:undefined,options));
      const current=rows[2];
      if(!explicit)assert.equal(current.metrics.workMapRows,0);
      if(!explicit)assert.equal(current.context.some(i=>i.provenance?.kind==='provider_tool'),false);
      if(budget===1048576){
        for(const ref of ordinaryReports)assert.equal(current.context.find(i=>i.ref===ref)?.value,history.find(i=>i.ref===ref).value);
        for(const record of history.filter(i=>i.kind==='finding'))assert.deepEqual(current.context.find(i=>i.ref===record.ref)?.value,record.value);
        if(correction)assert.equal(current.context.find(i=>i.ref==='host:decision-error')?.value.code,'INVALID_PROPOSAL');
        if(settings.followup)assert.equal(current.context.find(i=>i.ref==='comparison-followup')?.value,'Literal continuation 🧪');
        if(settings.unknownTool){
          assert.equal(hostOf(current.context).technicalReceipts.filter(i=>i.effect==='unknown').length,settings.turns);
          const old=rows[1].context;
          assert.equal(old.filter(i=>i.ref.startsWith('host:tool:')).length,0);
          assert.equal(hostOf(old).technicalReceipts,undefined);
          console.log('C28R_RED_GREEN '+JSON.stringify({finding:'P1.2',review:'no direct tool effect fact',current:settings.turns}));
        }
      }
      const rr=measure(reviewR,snapshot,invocation,budget,requested,explicit?0:undefined,options);
      console.log('C28R_COMPARISON '+JSON.stringify({name,budget,settings,baseline:rows[0].metrics,review:rows[1].metrics,reviewR:rr.metrics,current:rows[2].metrics}));
    }
  }
  const boundary=await boundaryFixture();
  const recovery=await recoveryFixture(join(directory,'recovery-store'));
  for(const [name,fixture] of [['QC09-between-dispatch-and-decision',boundary],['QC12-durable-recovery',recovery]]){
    const {snapshot,invocation}=fixture,history=after.operationHistory(snapshot);
    assert.deepEqual(history,before.operationHistory(snapshot));assert.deepEqual(history,review.operationHistory(snapshot));
    for(const budget of [32768,1048576]){
      const rows=[before,review,after].map(version=>measure(version,snapshot,invocation,budget,[],undefined));
      if(name.startsWith('QC09')){
        const result=row=>hostOf(row.context).outcomes.find(i=>i.attemptId===boundary.bId);
        assert.equal(result(rows[1]),undefined);
        assert.equal(result(rows[2])?.terminal,'failed');
        assert.equal(result(rows[2])?.effect,'none');
        if(budget===1048576)console.log('C28R_RED_GREEN '+JSON.stringify({finding:'P1.1',review:false,current:true}));
      }else if(budget===1048576){
        for(const ref of recovery.oldReports){
          const item=rows[2].context.find(i=>i.ref===ref);
          assert.equal(item?.value,history.find(i=>i.ref===ref).value);
          assert.equal(item.resultAttribution.profileId,'primary');
          assert.equal(rows[1].context.find(i=>i.ref===ref).resultAttribution,undefined);
        }
        console.log('C28R_RED_GREEN '+JSON.stringify({finding:'P2.1',review:false,current:true,reopenedReports:recovery.oldReports.length}));
      }
      console.log('C28R_COMPARISON '+JSON.stringify({name,budget,baseline:rows[0].metrics,review:rows[1].metrics,current:rows[2].metrics}));
    }
  }
  const red=await partialFixture(review),green=await partialFixture(after);
  assert.deepEqual(red,{native:'truncated',synthetic:'complete',correctionIsNative:false,resultIsNative:true});
  assert.deepEqual(green,{native:'truncated',synthetic:undefined,correctionIsNative:true,resultIsNative:true});
  console.log('C28R_RED_GREEN '+JSON.stringify({finding:'P2.2',review:red,current:green}));

  // R2: same accepted journal, actual runtime arrival boundary, and same
  // budget. The red assertion checks the ordinary BODY, not just its ref.
  const late=await lateWorkerFixture(join(directory,'r2-late-worker'));
  const historical=reviewR.controllerContext(late.snapshot,[fixtureProfile,workerRole('primary')],undefined,undefined,8192,undefined,[],undefined,true,new Set());
  const corrected=after.controllerContext(late.snapshot,[fixtureProfile,workerRole('primary')],undefined,undefined,8192,undefined,[],undefined,true,new Set());
  assert.notEqual(historical.find(i=>i.ref===late.ref)?.value,late.value);
  assert.equal(corrected.find(i=>i.ref===late.ref)?.value,late.value);
  console.log('C28R2_RED_GREEN '+JSON.stringify({finding:'R2-P2.1',budget:8192,
    bodyRevision:late.original.receivedSequence.revision,dispatchRevision:late.priorDispatch,receiptRevision:late.resultRevision,
    reviewR:historical.find(i=>i.ref===late.ref)?.value===late.value,current:true,
    reviewBytes:bytes(historical),currentBytes:bytes(corrected)}));
  const laterRed=reviewR.controllerContext(late.repeated,[fixtureProfile,workerRole('primary')],undefined,undefined,8192);
  const laterGreen=after.controllerContext(late.repeated,[fixtureProfile,workerRole('primary')],undefined,undefined,8192);
  const updated= laterGreen.find(i=>i.ref===late.ref);
  assert.equal(updated?.value,late.value);
  assert.equal(updated.resultAttribution.reports.length,2);
  console.log('C28R2_LATE_UPDATE '+JSON.stringify({budget:8192,reviewBody:laterRed.find(i=>i.ref===late.ref)?.value===late.value,
    currentBody:true,currentReports:updated.resultAttribution.reports.length}));

  const attribution=await attributionFixture(join(directory,'r2-attribution'));
  for(const budget of [4096,65536]){
    const r=reviewR.handoffContext(attribution.singleSnapshot,[attribution.ref],budget);
    const g=after.handoffContext(attribution.singleSnapshot,[attribution.ref],budget);
    assert.equal(r.find(i=>i.ref===attribution.ref)?.value,attribution.value);
    assert.deepEqual(g,r);
    console.log('C28R2_SINGLE_ATTRIBUTION '+JSON.stringify({budget,reviewBytes:bytes(r),currentBytes:bytes(g),body:true}));
  }
  for(const budget of [4096,65536,1048576]){
    const red=reviewR.handoffContext(attribution.snapshot,[attribution.ref],budget);
    const green=after.handoffContext(attribution.snapshot,[attribution.ref],budget);
    const r=red.find(i=>i.ref===attribution.ref),g=green.find(i=>i.ref===attribution.ref);
    if(budget===65536){
      assert.notEqual(r?.value,attribution.value);
      assert.equal(g?.value,attribution.value);
      assert.equal(g.resultAttribution.reportsTotal,97);
    }
    console.log('C28R2_ATTRIBUTION '+JSON.stringify({budget,reviewBytes:bytes(red),currentBytes:bytes(green),
      originalBytes:bytes(attribution.original),reviewBody:r?.value===attribution.value,
      currentBody:g?.value===attribution.value,reviewCompleteness:r?.completeness,currentCompleteness:g?.completeness,
      reports:g?.resultAttribution?.reports?.length,reportsTotal:g?.resultAttribution?.reportsTotal,omitted:g?.omittedMetadataFields}));
  }
  // The first local single-record repair still spent almost the whole
  // budget on its optional attribution. Pin that exact implementation
  // for the two-record regression only; do not rerun all older comparisons.
  const intermediate=join(directory,'r2-single-record');await mkdir(intermediate,{recursive:true});
  execFileSync('tar',['-x','-C',intermediate],{input:execFileSync('git',['archive','cb288f66f7b92125d8f392cc4f20e7b756d71be0'],{cwd:root,maxBuffer:64*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(intermediate,'node_modules'),'dir');
  const firstRepair=await at(intermediate,'src/application/handoff.js');
  for(const refs of [[attribution.independent,attribution.ref],[attribution.ref,attribution.independent]]){
    const red=firstRepair.handoffContext(attribution.snapshot,refs,65536);
    const green=after.handoffContext(attribution.snapshot,refs,65536);
    const bodies=rows=>refs.map(ref=>rows.find(i=>i.ref===ref)?.value===attribution.value);
    assert.deepEqual(bodies(green),[true,true]);
    if(refs[0]===attribution.ref)assert.deepEqual(bodies(red),[true,false]);
    console.log('C28R2_ATTRIBUTION_COMPETITION '+JSON.stringify({budget:65536,attributedFirst:refs[0]===attribution.ref,
      firstRepairBodies:bodies(red),currentBodies:bodies(green),currentBytes:bytes(green)}));
  }
  for(const mode of ['different','equal','truncated','parsed','parsed-no-ref','pointer']){
    const red=await declarationFixture(reviewR,{mode}),green=await declarationFixture(after,{mode});
    if(['different','equal','truncated','parsed-no-ref'].includes(mode)){
      assert.equal(red.rejection.result?.ref,red.reportRef);
      assert.equal(green.rejection.result,undefined);
      assert.equal(green.correction.result.kind,'unknown');
    }else{
      const ref=mode==='parsed'?green.reportRef:green.declarationRef;
      assert.equal(green.rejection.result.ref,ref);
    }
    console.log('C28R2_DECLARATION '+JSON.stringify({mode,reviewR:!!red.rejection.result,current:!!green.rejection.result,
      currentCorrection:green.correction.result.kind,ordinaryCompleteness:green.ordinary?.completeness}));
  }
  for(const count of [0,10,1000]){
    const f=await statusLookupFixture(join(directory,'r2-status-'+count),count);
    for(const budget of [32768,1048576]){
      const r=measure(reviewR,f.snapshot,f.invocation,budget,[],undefined);
      const g=measure(after,f.snapshot,f.invocation,budget,[],undefined);
      const red=r.context.find(i=>i.ref===f.original.ref),green=g.context.find(i=>i.ref===f.original.ref);
      assert.equal(green.value.outcome.terminal,'completed');
      assert.equal(green.value.outcome.effect,'confirmed');
      assert.equal(g.context.find(i=>i.ref===f.priorRef)?.value,'Prior ordinary report');
      if(count===1000&&budget===1048576){
        assert.equal(red.value.outcome.outputRefs.length,count);
        assert.equal(green.value.outputRefsTotal,count);
        assert.ok(bytes(green)<bytes(red)/10);
      }
      console.log('C28R2_STATUS '+JSON.stringify({count,budget,originalBytes:bytes(f.original),
        reviewStatusBytes:red?bytes(red):0,currentStatusBytes:bytes(green),
        reviewPromptBytes:r.metrics.prompt.intent_mcp.bytes,currentPromptBytes:g.metrics.prompt.intent_mcp.bytes,
        reviewOrdinary:r.context.find(i=>i.ref===f.priorRef)?.value==='Prior ordinary report',currentOrdinary:true}));
    }
  }
});
