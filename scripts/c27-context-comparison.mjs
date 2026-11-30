// Engineering comparison only: no runtime representation, metrics, or admission policy.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {execFileSync} from 'node:child_process';
import {mkdir,symlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import Ajv from 'ajv';
import {withOwnedRun,root} from './owned-run.mjs';
import {setup,final} from '../tests/fixtures/application.js';
import {request,outcome} from '../tests/fixtures/core.js';
import {createOperation} from '../src/core/operation.js';
import {decodeSnapshot} from '../src/core/snapshot.js';
import {createCatalog} from '../src/application/configuration/catalog.js';

const baseline='0d93e06c59e120b9fbd9c27f165094e178e3ad92';
const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const json=value=>JSON.parse(JSON.stringify(value));
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const hostOf=context=>context.find(x=>x.ref==='host:invocation-context').value;
const prefix=(left,right)=>{
  const a=Buffer.from(left),b=Buffer.from(right);
  let i=0;
  while(i<Math.min(a.length,b.length)&&a[i]===b[i])i++;
  return i;
};

async function load(dir){
  const {controllerContext,operationHistory,controllerInstructions}=await at(dir,'src/application/controller-context.js');
  const {compactContext}=await at(dir,'src/application/context-bundle.js');
  const {renderInvocationPrompt}=await at(dir,'src/adapters/invocation-prompt.js');
  const {readInvocationPrompt}=await at(dir,'tests/fixtures/read-invocation-prompt.js');
  const fixtures=await at(dir,'tests/fixtures/application.js');
  return {controllerContext,operationHistory,controllerInstructions,compactContext,renderInvocationPrompt,readInvocationPrompt,...fixtures};
}

const capabilityMap=Object.fromEntries(Array.from({length:18},(_,i)=>['capability.'+i,{
  support:i%3===0?'unknown':i%3===1?'supported':'unsupported',
  source:'configured',detail:'Synthetic capability detail '+i+' '+ '界'.repeat(12),
}]));
const config={profiles:Object.fromEntries(Array.from({length:7},(_,i)=>['profile-'+i,{
  provider:i<4?'provider-a':'provider-b',model:'model-'+i,
}]))};
const trusted=createCatalog(config,[
  {providerId:'provider-a',capabilities:capabilityMap},
  {providerId:'provider-b',capabilities:capabilityMap},
],undefined,[],{unavailable:new Map([['provider-b','synthetic unavailable']])});
const normalCatalog=await trusted.list();
const specialCatalog=[...normalCatalog,
  {kind:'profile',value:{profileId:'different',providerId:'provider-a',model:'different',
    capabilities:{...capabilityMap,'capability.0':{support:'supported',source:'reported',detail:'different'}}}},
  {kind:'profile',value:{profileId:'empty',providerId:'provider-a',model:'empty',capabilities:{}}},
  {kind:'profile',value:{profileId:'absent',providerId:'provider-a',model:'absent'}},
  {kind:'profile',value:{profileId:'selectable',providerId:'provider-a',model:'selectable',
    capabilities:capabilityMap,reasoning:{mode:'selectable',levels:['low','high'],defaultLevel:'low',
      capability:{support:'unknown',source:'configured'}}}},
  {kind:'role',value:{id:'role',purpose:'fixture',instructions:'literal instructions',preferredProfiles:['profile-0']}},
  {kind:'skill',value:{id:'skill',instructions:'not part of model-facing skill metadata'}},
  {kind:'tool',value:{id:'tool',description:'fixture tool',effect:'read'}},
];

// Real Orchestrator fixture. Snapshot at each actual Controller invocation,
// including a rejected declaration and a subsequent user continuation.
async function actualFixture(parallel,count){
  const snapshots=[];
  let controllers=0;
  const actions=Array.from({length:parallel?2:1},(_,i)=>({
    actionId:'worker-'+i,kind:'delegate',profileId:'primary',objective:'Report independent evidence',
    expectedResult:'report',dependsOn:[],contextRefs:[],
  }));
  const fx=setup({maxInvocations:12,maxConcurrentInvocations:2,
    context:{controllerMaxBytes:1024*1024,captureMaxBytes:64*1024},
    async respond(invocation,_,observe){
      if(invocation.kind==='delegate'){
        for(let i=0;i<count;i++){
          const value=i%7===0?{literal:'\ud800',empty:'',nil:null,no:false,zero:0}:
            'Evidence '+invocation.actionId+' '+i+' '+ '界'.repeat(i%5===0?130:16);
          observe({ref:'native-'+i,kind:'provider_tool',sourceId:'fixture',completeness:'complete',value});
        }
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{effect:'possible',
          outputRefs:Array.from({length:count},(_,i)=>({ref:'native-'+i,source:'provider_reported',kind:'output'}))}),
          output:'Worker report '+invocation.actionId};
      }
      const state=await fx.api.inspect(invocation.operationId);
      snapshots.push({state,invocation,correction:invocation.context.some(x=>x.ref==='host:decision-error')?
        state.events.findLast(e=>e.kind==='controller.invalid_proposal')?.reason:undefined});
      controllers++;
      if(controllers===1)return final(invocation,{finalAssessment:undefined,additions:actions,
        waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
      if(controllers===2){
        const result=final(invocation);
        return {...result,output:{...result.output,schemaVersion:2}};
      }
      return final(invocation);
    }});
  try{
    const first=await(await fx.api.submit(request({text:'Literal task 🧪\nKeep exact user data.',userConstraints:['fixture','']}))).completion;
    assert.equal(first.status,'finished',fx.respondErrors.map(String).join('\n'));
    const last=await(await fx.api.resume(first.operationId,{requestId:'follow-up',text:'Short follow-up'})).completion;
    assert.equal(last.status,'finished',fx.respondErrors.map(String).join('\n'));
    assert.equal(snapshots.length,4);
    assert.ok(snapshots[2].correction);
    assert.ok(snapshots[3].state.events.some(e=>e.kind==='operation.continued'));
    return snapshots;
  }finally{await fx.api.close();}
}

// Actual model-owned continuations without Workers. No fabricated journal.
async function sequentialFixture(){
  const snapshots=[];
  const turns=7, count=170;
  const fx=setup({maxInvocations:turns,context:{controllerMaxBytes:1048576,captureMaxBytes:262144},
    async respond(invocation,index,observe){
      assert.equal(invocation.kind,'controller');
      const state=await fx.api.inspect(invocation.operationId);
      snapshots.push({state,invocation});
      for(let i=0;i<count;i++)observe({ref:'step-'+i,kind:'provider_tool',sourceId:'native-fixture',
        completeness:'complete',value:'Controller '+index+' result '+i+' '+ '界'.repeat(12)});
      return {...final(invocation),output:undefined,
        outcome:outcome(invocation.attemptId,{outputRefs:Array.from({length:count},(_,i)=>
          ({ref:'step-'+i,source:'provider_reported',kind:'output'}))}),
        controllerDeclaration:{kind:'intent',value:index<turns?{nextController:{continue:true}}:
          {finalAssessment:{overall:'complete',answer:'Finished without Workers'}}}};
    }});
  try{
    const state=await(await fx.api.submit(request({text:'Sequential Controller only'}))).completion;
    assert.equal(state.status,'finished',fx.respondErrors.map(String).join('\n'));
    assert.equal(fx.invocations.filter(x=>x.kind==='delegate').length,0);
    assert.equal(snapshots.length,turns);
    assert.equal(state.events.filter(x=>x.kind==='controller.responded'&&x.decision.nextController?.continue).length,turns-1);
    assert.ok(state.events.flatMap(x=>x.observations??[]).filter(x=>x.providerRef?.startsWith('step-')).length>=turns*count);
    return snapshots;
  }finally{await fx.api.close();}
}

// Both revisions traverse the actual ProviderPort, accepted Intent, ContextPort,
// materialization and final invocation. Raw report identity is established by
// ingress, never manufactured by the test. The synthetic projection below
// remains a research control, not justification for a runtime restoration.
async function requestFixture(build,{name,mode,budget,fetchBudget,length}){
  let selected,position,other,raw,delivered,requestState;
  let ingress;
  const value='Exact body 🧪 / '.repeat(length);
  const fx=build.setup({maxInvocations:3,context:{controllerMaxBytes:budget,fetchMaxBytes:fetchBudget,
      captureMaxBytes:262144},
    async respond(invocation,index,observe){
      assert.equal(invocation.kind,'controller');
      const intent=value=>({...build.final(invocation),output:undefined,controllerDeclaration:{kind:'intent',value}});
      if(index===1){
        const report={ref:'overlap-source',kind:'provider_report',sourceId:'fixture',
          completeness:'complete',value,native:{title:'界'.repeat(200),kind:'read'}};
        selected=observe(report);
        assert.ok(selected?.startsWith('evidence:'));
        const equivalent=observe({...report});
        const conflicting=observe({...report,value:'different conflicting value'});
        assert.equal(equivalent,selected);
        assert.equal(conflicting,undefined);
        other=observe({...report,ref:'independent-equal-source'});
        assert.notEqual(other,selected);
        ingress={selected,equivalent,conflicting:conflicting??null,other};
        return {...intent({nextController:{continue:true}}),outcome:outcome(invocation.attemptId,{
          outputRefs:[{ref:'overlap-source',source:'provider_reported',kind:'output'},
            {ref:'independent-equal-source',source:'provider_reported',kind:'output'}]})};
      }
      if(index===2){
        requestState=await fx.api.inspect(invocation.operationId);
        raw=build.operationHistory(requestState).find(x=>x.ref===selected);
        assert.equal(raw.value,value);
        assert.equal(build.operationHistory(requestState).filter(x=>x.providerRef==='overlap-source').length,1);
        assert.equal(build.operationHistory(requestState).find(x=>x.ref===other).value,value);
        position=raw.receivedSequence;
        const canonical=await invocation.contextAccess.fetch(selected);
        const positional=await invocation.contextAccess.fetch(position);
        assert.equal(canonical.kind,positional.kind);
        if(canonical.kind==='available'&&positional.kind==='available'){
          assert.deepEqual(canonical.item.receivedSequence,position);
          assert.deepEqual(positional.item.receivedSequence,position);
        }
        const refs=mode==='canonical'?[selected]:mode==='position'?[position]:
          mode==='reverse'?[position,selected]:mode==='ranges'?[selected,{ref:position,offset:0},{ref:selected,offset:7}]:
          [selected,position];
        return intent({nextController:{continue:true,contextRequest:{refs,workCursor:0}}});
      }
      delivered=invocation;
      return intent({finalAssessment:{overall:'complete',answer:'History request complete'}});
    }});
  try{
    const state=await(await fx.api.submit(request({text:'History overlap '+name}))).completion;
    assert.equal(state.status,'finished',fx.respondErrors.map(e=>e.stack??String(e)).join('\n'));
    assert.equal(fx.invocations.length,3);
    const accepted=state.events.find(x=>x.kind==='controller.responded'&&x.decision.nextController?.contextRequest);
    assert.ok(accepted);
    const host=hostOf(delivered.context);
    const records=delivered.context.filter(x=>x.ref===selected||isDeepStrictEqual(x.receivedSequence,position));
    for(const record of records){
      if(record.ref.startsWith('host:history-chunk:')){
        const chunk=record.value;
        if(chunk?.base64!==undefined){
          assert.equal(chunk.requestedRef,selected);
          assert.deepEqual(Buffer.from(chunk.base64,'base64'),Buffer.from(value).subarray(chunk.offset,chunk.offset+Buffer.from(chunk.base64,'base64').length));
        }
      }else if(record.value!==undefined&&record.completeness!=='unavailable'){
        assert.equal(record.value,value);
        assert.deepEqual(record.provenance,raw.provenance);
        assert.equal(record.completeness,raw.completeness);
      }else if(record.excerpt!==undefined){
        assert.ok(value.startsWith(record.excerpt));
        assert.deepEqual(record.provenance,raw.provenance);
      }
    }
    const optional=delivered.context.filter(x=>x.provenance?.kind!=='user'||x.attemptId);
    if(!host.technicalBudget.mandatoryOverflow)assert.ok(bytes(optional)<=budget,'bounded technical context');
    if(budget===65536&&fetchBudget===65536){
      assert.ok(delivered.context.some(x=>x.ref===other&&x.value===value&&x.completeness==='complete'));
      if(mode==='ranges'){
        assert.deepEqual(records.filter(x=>x.ref.startsWith('host:history-chunk:')).map(x=>x.value.offset).sort((a,b)=>a-b),[0,7]);
        assert.ok(records.some(x=>x.ref===selected&&x.value===value));
      }
    }
    const summary={ingress,requested:accepted.decision.nextController.contextRequest.refs.length,
      records:records.map(x=>({ref:x.ref,position:x.receivedSequence,full:x.value===value,
        excerpt:x.excerpt!==undefined,duplicateOf:x.duplicateOf,completeness:x.completeness,
        unavailableReason:x.unavailableReason,offset:x.value?.offset})),
      requestCoverage:host.historyRequestCoverage,historyBudget:host.historyBudget,
      workCoverage:{total:host.workMap.total,represented:host.workMap.represented,omitted:host.workMap.omitted},
      bundleBytes:bytes(delivered.context)};
    return {summary,context:json(delivered.context),state:json(state),selected,position,raw};
  }finally{await fx.api.close();}
}

// A synthetic journal projection fixture, not a native-ingress claim. Two
// different canonical identities share a provider identity and saved value.
function duplicateSnapshot(value,oversizedTarget){
  const state=createOperation('duplicate-op',request(),'grant',{maxInvocations:20,maxConcurrentInvocations:2},1);
  const base={providerRef:'same-native-ref',source:'provider_reported',completeness:'complete',
    value,provenance:{kind:'provider_report',sourceId:'same-source',receivedAt:2}};
  const observations=[{...base,ref:'old-body'},
    {...base,ref:'new-body',...(oversizedTarget?{reportedContext:{location:'x'.repeat(24000)}}:{})}];
  const result=outcome('attempt',{effect:'unknown',outputRefs:observations.map(o=>({ref:o.ref,source:o.source,kind:'output'}))});
  state.attempts.push({attemptId:'attempt',actionId:'worker',generation:0,reservedAt:1,endedAt:2,
    dispatchCertainty:'sent',status:'terminal',outcome:result});
  state.events.push({kind:'attempt.reserved',eventId:'reserved',receivedAt:1,operationId:state.operationId,
    attemptId:'attempt',actionId:'worker'},
    {kind:'attempt.outcome',eventId:'ended',receivedAt:2,operationId:state.operationId,
      outcome:result,dispatchCertainty:'sent',observations});
  state.revision=state.events.length;
  return state;
}

function coverage(context,raw){
  const delivered=new Map();
  for(const row of context){
    const list=delivered.get(row.ref)??[];
    list.push(row);
    delivered.set(row.ref,list);
  }
  const counts={fullSavedValue:0,excerpt:0,metadataOnly:0,duplicateWithFullTarget:0,
    duplicateWithoutFullTarget:0,omitted:0};
  const full=(row,item)=>row.value!==undefined&&row.excerpt===undefined&&!row.duplicateOf&&
    row.completeness!=='unavailable'&&isDeepStrictEqual(row.value,item.value);
  const sameIdentity=(row,item)=>row.attemptId===item.attemptId&&
    isDeepStrictEqual(row.receivedSequence,item.receivedSequence)&&row.source===item.source&&
    isDeepStrictEqual(row.provenance,item.provenance);
  for(const item of raw){
    const rows=(delivered.get(item.ref)??[]).filter(row=>sameIdentity(row,item));
    if(!rows.length){counts.omitted++;continue;}
    if(rows.some(row=>full(row,item)&&row.completeness===item.completeness))counts.fullSavedValue++;
    else if(rows.some(row=>row.excerpt!==undefined))counts.excerpt++;
    else if(rows.some(row=>row.duplicateOf&&(delivered.get(row.duplicateOf)??[]).some(target=>
      full(target,item)&&target.attemptId===item.attemptId&&target.providerRef===item.providerRef&&
      target.source===item.source&&target.provenance?.kind===item.provenance?.kind&&
      target.provenance?.sourceId===item.provenance?.sourceId)))counts.duplicateWithFullTarget++;
    else if(rows.some(row=>row.duplicateOf))counts.duplicateWithoutFullTarget++;
    else counts.metadataOnly++;
  }
  const host=hostOf(context);
  const outputs=host.workMap.entries.flatMap(row=>row.outputRefs??[]);
  return {counts,workRows:host.workMap.entries.length,outputMemberships:outputs.length,
    refsAlsoDelivered:outputs.filter(o=>delivered.has(o.ref)).length,
    uniqueOutputRefs:new Set(outputs.map(o=>o.ref)).size,
    observationMemberships:host.workMap.entries.reduce((n,row)=>n+(row.observationRefs?.length??0),0),
    workMapBytes:bytes(host.workMap),catalogBytes:bytes(host.catalog),
    lifecycleBytes:bytes(Object.fromEntries(['outcomes','pendingAttempts','actions','cancellations',
      'unresolvedAttempts','effectUncertainties','technicalCoverage','actionEvents'].map(k=>[k,host[k]]))),
    historyBytes:bytes(context.filter(x=>x.ref!=='host:invocation-context')),
    bundleBytes:bytes(context)};
}

// Candidate for research only: reuse a profile's full map only for exactly
// equal maps under the same provider. A source remains in the same delivered
// Catalog. Missing, empty, unsupported and unique maps are not merged.
function catalogResearch(catalog){
  const rows=json(catalog);
  const candidate=structuredClone(rows);
  const prior=[];
  for(const entry of candidate){
    if(entry.kind!=='profile'||!Object.hasOwn(entry.value,'capabilities'))continue;
    const value=entry.value;
    const match=prior.find(p=>p.providerId===value.providerId&&isDeepStrictEqual(p.capabilities,value.capabilities));
    if(match){delete value.capabilities;value.capabilitiesFromProfile=match.profileId;}
    else prior.push(value);
  }
  const restored=structuredClone(candidate);
  for(const entry of restored){
    if(entry.kind!=='profile'||!Object.hasOwn(entry.value,'capabilitiesFromProfile'))continue;
    const match=restored.find(p=>p.kind==='profile'&&p.value.profileId===entry.value.capabilitiesFromProfile);
    assert.ok(match&&match.value.capabilities&&!match.value.capabilitiesFromProfile);
    entry.value.capabilities=match.value.capabilities;
    delete entry.value.capabilitiesFromProfile;
  }
  assert.deepEqual(restored,rows);
  const instruction='capabilitiesFromProfile identifies a profile in this same Catalog whose complete capabilities map applies to this profile; other profile fields remain independent.';
  return {baselineBytes:bytes(rows),candidateBytes:bytes(candidate),instructionBytes:Buffer.byteLength(instruction),
    netSavings:bytes(rows)-bytes(candidate)-Buffer.byteLength(instruction),
    references:candidate.filter(x=>x.value.capabilitiesFromProfile!==undefined).length};
}

function schemaResearch(){
  const baselineSchema={type:'object',properties:{intent:{},replaces:{type:'string'}},
    required:['intent'],additionalProperties:false};
  const candidate=structuredClone(baselineSchema);
  candidate.properties.intent={description:'Model-owned ControllerIntent',properties:{
    finalAssessment:{description:'Optional assessment',properties:{overall:{description:'Assessment status'},answer:{description:'User answer'}}},
    additions:{items:{properties:{actionId:{description:'Model-owned action identifier'}}}},
    findings:{items:{properties:{claim:{description:'Model claim'}}}},
  }};
  const ajv=new Ajv({strict:false});
  const old=ajv.compile(baselineSchema), next=ajv.compile(candidate);
  const values=[null,false,0,'',[],{},['malformed'],{unknown:true},{finalAssessment:null},
    {finalAssessment:{overall:'bad',answer:42}},{additions:[null,4,{}]},{findings:'bad'},
    {finalAssessment:{overall:'complete',answer:'answer'}}];
  const examples=[...values.flatMap(intent=>[{intent},{intent,replaces:'ref'}]),{}, {intent:null,replaces:1},{intent:{},unknown:true}];
  for(const value of examples)assert.equal(next(value),old(value),JSON.stringify(value));
  return {localSamples:examples.length,baselineBytes:bytes(baselineSchema),candidateBytes:bytes(candidate),
    decision:'NO CHANGE: local semantics are not positive native delivery compatibility'};
}

await withOwnedRun('C27-context-comparison',async directory=>{
  const dir=join(directory,'baseline');
  await mkdir(dir);
  execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive',baseline],{maxBuffer:32*1024*1024})});
  await symlink(resolve(root,'node_modules'),join(dir,'node_modules'),'dir');
  const builds=[await load(dir),await load(root)];
  const seq=await actualFixture(false,30);
  const sequential=await sequentialFixture();
  const parallel=await actualFixture(true,600);
  const catalogVariants=[[],normalCatalog,specialCatalog,[normalCatalog[0]]];
  const catalogStudy=catalogVariants.map(catalog=>catalogResearch(hostOf(builds[0].controllerContext(seq[0].state,catalog,undefined,undefined,1)).catalog));
  for(const catalog of specialCatalog.filter(x=>x.kind==='profile')){
    if(catalog.value.profileId.startsWith('profile-')){
      assert.deepEqual(await trusted.resolve('profile',catalog.value.profileId),catalog);
    }
  }
  const cases=[
    {name:'empty',snapshot:seq[0],budget:262144,catalog:normalCatalog},
    {name:'after-worker',snapshot:seq[1],budget:262144,catalog:normalCatalog},
    {name:'sequential-no-worker',snapshot:sequential.at(-1),budget:1048576,catalog:normalCatalog},
    {name:'sequential-no-worker-saturated',snapshot:sequential.at(-1),budget:32768,catalog:normalCatalog},
    {name:'correction',snapshot:seq[2],budget:65536,catalog:normalCatalog},
    {name:'follow-up',snapshot:seq[3],budget:262144,catalog:specialCatalog},
    {name:'parallel-large',snapshot:parallel[1],budget:1048576,catalog:normalCatalog},
    {name:'parallel-low-overlap',snapshot:parallel[1],budget:290000,catalog:normalCatalog},
    {name:'parallel-saturated',snapshot:parallel[1],budget:32768,catalog:normalCatalog},
    {name:'parallel-tiny',snapshot:parallel[1],budget:1,catalog:specialCatalog},
    {name:'explicit-history-and-work-page',snapshot:parallel[1],budget:65536,catalog:normalCatalog,
      requested:true,workCursor:{revision:parallel[1].state.events.length,index:1}},
    {name:'invalid-work-page',snapshot:parallel[1],budget:8192,catalog:normalCatalog,
      workCursor:{revision:parallel[1].state.events.length+1,index:0}},
  ];
  const rows=[];
  for(const fixture of cases){
    const {snapshot,budget,catalog,workCursor}=fixture;
    const raw=builds[0].operationHistory(snapshot.state);
    const requested=fixture.requested?raw.filter(x=>x.attemptId&&x.value!==undefined).slice(0,3):[];
    const actual=[];
    for(const build of builds){
      const make=()=>build.controllerContext(snapshot.state,catalog,snapshot.correction,undefined,budget,undefined,requested,workCursor);
      const context=make();
      const invocation={...snapshot.invocation,instructions:build.controllerInstructions,context};
      const prompts={};
      const decoded={};
      for(const controllerDelivery of [undefined,'intent_text','intent_mcp']){
        let sections;
        const text=build.renderInvocationPrompt({...invocation,controllerDelivery},'synthetic transport',s=>{sections=s;});
        const later=build.renderInvocationPrompt({...invocation,controllerDelivery,attemptId:invocation.attemptId+'-next',
          actionId:invocation.actionId+'-next'},'synthetic transport');
        const key=controllerDelivery??'legacy';
        assert.equal(Object.values(sections).reduce((a,b)=>a+b,0),Buffer.byteLength(text));
        const projection=build.readInvocationPrompt(text);
        const {instructions,...data}=projection;
        decoded[key]=data;
        assert.deepEqual(projection.context,json(context));
        prompts[key]={totalBytes:Buffer.byteLength(text),sections,isolatedIdentityPrefixBytes:prefix(text,later)};
      }
      // Warmed samples; observed JS heap/RSS at sample boundaries, not true
      // process peak or allocation counts. No production instrumentation.
      const timings=[];
      let sampledHeap=0,sampledRss=0;
      for(let i=0;i<3;i++){
        const started=performance.now();
        const value=make();
        build.renderInvocationPrompt({...invocation,context:value,controllerDelivery:'intent_mcp'},'synthetic transport');
        timings.push(performance.now()-started);
        const memory=process.memoryUsage();
        sampledHeap=Math.max(sampledHeap,memory.heapUsed);sampledRss=Math.max(sampledRss,memory.rss);
      }
      actual.push({context:json(context),decoded,prompts,coverage:coverage(context,raw),
        constructionMs:timings,sampledHeap,sampledRss});
    }
    assert.deepEqual(actual[1].context,actual[0].context,fixture.name+' all delivered records and relations');
    assert.deepEqual(actual[1].decoded,actual[0].decoded,fixture.name+' rendered identity, literal task and technical data');
    assert.deepEqual(actual[1].coverage,actual[0].coverage);
    assert.ok(actual[1].prompts.intent_mcp.isolatedIdentityPrefixBytes>actual[0].prompts.intent_mcp.isolatedIdentityPrefixBytes);
    for(const item of actual){delete item.context;delete item.decoded;}
    rows.push({name:fixture.name,budget,historyRecords:raw.length,baseline:actual[0],current:actual[1]});
  }

  const duplicates=[];
  for(const [name,value,oversized,budget] of [
    ['full-target','same body',false,65536],
    ['excerpt-target','long '.repeat(4000),false,8192],
    ['omitted-target','same body',true,8192],
  ]){
    const state=duplicateSnapshot(value,oversized);
    // Projection-only control: it bypasses dispatch and cannot be loaded as a valid snapshot.
    assert.equal(decodeSnapshot(JSON.stringify(state)).kind,'corrupt');
    const raw=builds[0].operationHistory(state);
    const old=builds[0].controllerContext(state,[],undefined,undefined,budget);
    const current=builds[1].controllerContext(state,[],undefined,undefined,budget);
    assert.deepEqual(current,old,name+' baseline synthetic projection retained');
    const target=old.find(x=>x.ref==='new-body');
    const duplicate=old.find(x=>x.ref==='old-body');
    const control=builds[0].compactContext(raw.slice(1).reverse(),
      Math.max(0,budget-hostOf(old).technicalBudget.mandatoryBytes+1),false);
    const requested=[raw.find(x=>x.ref==='new-body'),raw.find(x=>x.ref==='old-body')];
    const requestedOld=builds[0].controllerContext(state,[],undefined,undefined,budget,undefined,requested);
    const requestedCurrent=builds[1].controllerContext(state,[],undefined,undefined,budget,undefined,requested);
    assert.deepEqual(requestedCurrent,requestedOld);
    duplicates.push({name,target:!target?'omitted':target.excerpt!==undefined?'excerpt':'full',
      duplicateOf:duplicate?.duplicateOf,controlOldBody:control.context.find(x=>x.ref==='old-body')?.value===value,
      coverage:coverage(old,raw).counts,currentCoverage:coverage(current,raw).counts,
      baselineBytes:bytes(old),currentBytes:bytes(current),currentOldBody:current.find(x=>x.ref==='old-body')?.value===value});
    if(name==='omitted-target'){
      assert.equal(target,undefined);
      assert.equal(duplicate?.duplicateOf,'new-body');
      assert.equal(control.context.find(x=>x.ref==='old-body')?.value,value);
    }
  }
  const high=rows.find(x=>x.name==='parallel-large').baseline.coverage;
  const low=rows.find(x=>x.name==='parallel-low-overlap').baseline.coverage;
  assert.equal(high.outputMemberships,1200);
  assert.equal(high.refsAlsoDelivered,high.outputMemberships);
  assert.equal(low.outputMemberships,high.outputMemberships);
  assert.ok(low.refsAlsoDelivered>0&&low.refsAlsoDelivered<low.outputMemberships/2,
    'full Outcome memberships with low actual history overlap');
  const historyRequests=[];
  const oneOmittedControl=await requestFixture(builds[0],{
    name:'one-omitted-calibration',mode:'canonical',budget:65536,fetchBudget:65536,length:8});
  const oneOmittedBudget=bytes(oneOmittedControl.raw)+1;
  for(const variant of [
    {name:'canonical',mode:'canonical',budget:65536,fetchBudget:65536,length:8},
    {name:'positional',mode:'position',budget:65536,fetchBudget:65536,length:8},
    {name:'both-full',mode:'both',budget:65536,fetchBudget:65536,length:8},
    {name:'reverse-full',mode:'reverse',budget:65536,fetchBudget:65536,length:8},
    {name:'fetch-excerpt',mode:'both',budget:65536,fetchBudget:1024,length:1000},
    {name:'packing-excerpt',mode:'both',budget:8192,fetchBudget:65536,length:1000},
    {name:'one-materialization-omitted',mode:'both',budget:oneOmittedBudget,fetchBudget:65536,length:8},
    {name:'tiny-budget',mode:'both',budget:1,fetchBudget:65536,length:8},
    {name:'ranges',mode:'ranges',budget:65536,fetchBudget:65536,length:8},
  ]){
    const old=await requestFixture(builds[0],variant);
    const current=await requestFixture(builds[1],variant);
    assert.deepEqual(current.state,old.state,variant.name+' unchanged accepted journal');
    if(variant.name==='both-full'||variant.name==='reverse-full'){
      assert.ok(old.summary.records.some(x=>x.duplicateOf===old.selected),variant.name+' baseline RED');
      assert.equal(old.summary.records.filter(x=>x.full).length,1);
      assert.equal(current.summary.records.length,1,variant.name+' exact alias coalescence');
      assert.equal(current.summary.records[0].full,true);
      assert.equal(current.summary.requestCoverage.requestedRefs,2);
      assert.equal(current.summary.requestCoverage.presentedRecords,2);
      assert.deepEqual(current.context,old.context.filter(x=>x.duplicateOf!==x.ref),
        variant.name+' exactly the redundant self marker removed; all packing and counters unchanged');
    }else{
      assert.deepEqual(current.context,old.context,variant.name+' unchanged representation');
    }
    if(variant.name==='one-materialization-omitted'){
      assert.equal(current.summary.requestCoverage.requestedRefs,2);
      assert.equal(current.summary.requestCoverage.materializedRefs,1);
      assert.equal(current.summary.requestCoverage.omittedDuringMaterialization,1);
    }
    // All previously delivered ordinary records and exact non-marker
    // requested representations must remain accessible. The host record
    // has separately checked coverage counters and may pack more rows.
    for(const row of old.context.filter(x=>x.ref!=='host:invocation-context'&&x.duplicateOf!==x.ref)){
      assert.ok(current.context.some(x=>isDeepStrictEqual(x,row)),variant.name+' preserved '+row.ref);
    }
    historyRequests.push({name:variant.name,baseline:old.summary,current:current.summary});
  }
  const sequentialPrefixes=[];
  for(const [name,snapshots] of [['no-workers',sequential],['worker-correction-followup',seq],['parallel-correction-followup',parallel]]){
    const measurements=builds.map(build=>{
      const result={};
      for(const controllerDelivery of [undefined,'intent_text','intent_mcp']){
        const texts=snapshots.map(({invocation})=>build.renderInvocationPrompt({...invocation,
          instructions:build.controllerInstructions,controllerDelivery},'synthetic transport'));
        result[controllerDelivery??'legacy']=texts.slice(1).map((text,index)=>prefix(texts[index],text));
      }
      return result;
    });
    sequentialPrefixes.push({name,baseline:measurements[0],current:measurements[1]});
  }
  // Actual WorkMap output membership is not recoverable solely from the
  // existence of the same ref in ordinary history. The byte counts above
  // deliberately retain all output/observation membership and metadata.
  assert.ok(rows.some(x=>x.baseline.coverage.outputMemberships>0));
  console.log('C27_CONTEXT '+JSON.stringify({baseline,current:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    node:process.version,scope:'same accepted Operation snapshots, real history request continuations in each revision, and invalid synthetic projection control; no native quality, allocation count, or token claim',
    schemaStudy:schemaResearch(),catalogStudy,duplicates,historyRequests,sequentialPrefixes,rows}));
});
