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
  return {controllerContext,operationHistory,controllerInstructions,compactContext,renderInvocationPrompt,readInvocationPrompt};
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
  const delivered=new Map(context.map(x=>[x.ref,x]));
  const counts={fullSavedValue:0,excerpt:0,metadataOnly:0,duplicateWithFullTarget:0,
    duplicateWithoutFullTarget:0,omitted:0};
  for(const item of raw){
    const row=delivered.get(item.ref);
    if(!row){counts.omitted++;continue;}
    if(row.duplicateOf){
      const target=delivered.get(row.duplicateOf);
      if(target&&target.value!==undefined&&target.excerpt===undefined&&!target.duplicateOf&&
        target.completeness!=='unavailable'&&isDeepStrictEqual(target.value,item.value))counts.duplicateWithFullTarget++;
      else counts.duplicateWithoutFullTarget++;
    }else if(row.excerpt!==undefined)counts.excerpt++;
    else if(row.value!==undefined&&isDeepStrictEqual(row.value,item.value))counts.fullSavedValue++;
    else counts.metadataOnly++;
  }
  const host=hostOf(context);
  const outputs=host.workMap.entries.flatMap(row=>row.outputRefs??[]);
  return {counts,workRows:host.workMap.entries.length,outputMemberships:outputs.length,
    refsAlsoDelivered:outputs.filter(o=>delivered.has(o.ref)).length,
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
    {name:'sequential',snapshot:seq[1],budget:262144,catalog:normalCatalog},
    {name:'correction',snapshot:seq[2],budget:65536,catalog:normalCatalog},
    {name:'follow-up',snapshot:seq[3],budget:262144,catalog:specialCatalog},
    {name:'parallel-large',snapshot:parallel[1],budget:1048576,catalog:normalCatalog},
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
    const raw=builds[0].operationHistory(state);
    const old=builds[0].controllerContext(state,[],undefined,undefined,budget);
    const current=builds[1].controllerContext(state,[],undefined,undefined,budget);
    const expected=structuredClone(old);
    if(name==='omitted-target'){
      const original=raw.find(x=>x.ref==='old-body');
      const marker=old.find(x=>x.ref==='old-body');
      assert.ok(bytes(original)<=bytes(marker),'the exact original fits the already selected marker slot');
      expected[expected.findIndex(x=>x.ref==='old-body')]=original;
      assert.deepEqual(current.find(x=>x.ref==='old-body'),original);
      assert.ok(bytes(current)<=bytes(old));
    }
    assert.deepEqual(current,expected,name+' exact bounded change');
    const target=old.find(x=>x.ref==='new-body');
    const duplicate=old.find(x=>x.ref==='old-body');
    const control=builds[0].compactContext(raw.slice(1).reverse(),
      Math.max(0,budget-hostOf(old).technicalBudget.mandatoryBytes+1),false);
    const requested=[raw.find(x=>x.ref==='new-body'),raw.find(x=>x.ref==='old-body')];
    const requestedOld=builds[0].controllerContext(state,[],undefined,undefined,budget,undefined,requested);
    const requestedCurrent=builds[1].controllerContext(state,[],undefined,undefined,budget,undefined,requested);
    const requestedExpected=structuredClone(requestedOld);
    if(name==='omitted-target'){
      const markerIndex=requestedExpected.findIndex(x=>x.ref==='old-body'&&x.duplicateOf==='new-body');
      const original=raw.find(x=>x.ref==='old-body');
      if(markerIndex>=0&&bytes(original)<=bytes(requestedExpected[markerIndex])&&
        !requestedOld.some(x=>x.ref==='new-body'&&x.value!==undefined&&x.excerpt===undefined)){
        requestedExpected[markerIndex]=original;
      }
    }
    assert.deepEqual(requestedCurrent,requestedExpected);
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
  // Actual WorkMap output membership is not recoverable solely from the
  // existence of the same ref in ordinary history. The byte counts above
  // deliberately retain all output/observation membership and metadata.
  assert.ok(rows.some(x=>x.baseline.coverage.outputMemberships>0));
  console.log('C27_CONTEXT '+JSON.stringify({baseline,current:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),
    node:process.version,scope:'same accepted Operation snapshots and explicit inputs; synthetic duplicate journal; no native quality, allocation count, or token claim',
    schemaStudy:schemaResearch(),catalogStudy,duplicates,rows}));
});
