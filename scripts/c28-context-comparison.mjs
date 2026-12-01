// Same accepted journal and budget, real Controller prompt renderer.
// Synthetic fixtures, not a native model run; no token estimation.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,symlink} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withOwnedRun,root} from './owned-run.mjs';
import {setup,final} from '../tests/fixtures/application.js';
import {request,outcome} from '../tests/fixtures/core.js';
import {encodeSnapshot,decodeSnapshot} from '../src/core/snapshot.js';
import {compileExternalTool,createExternalToolPort} from '../src/application/configuration/external-tools.js';
import {createAuthorityGrant,createPermissionBroker} from '../src/main/index.js';
import {randomUUID} from 'node:crypto';

const baseline='4c04f6799cf41bd752a82a603d890d2dbbef2c1e';
const reviewBaseline='5296dc766bee57fd59bf17435d2eb8baf537f345';
const bytes=value=>Buffer.byteLength(JSON.stringify(value),'utf8');
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const hostOf=context=>context.find(x=>x.ref==='host:invocation-context').value;
async function load(dir){
  const c=await at(dir,'src/application/controller-context.js');
  const p=await at(dir,'src/adapters/invocation-prompt.js');
  return {...c,...p};
}
async function fixture(count,workers){
  const actions=Array.from({length:workers},(_,i)=>({actionId:'worker-'+i,kind:'delegate',profileId:'primary',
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
async function controllerFixture({turns=1,raw=0,findings=0,mode='legacy',reports=true,correction=false,followup=false,unknownTool=false}={}){
  let count=0,snapshot,invocation;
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
    return {snapshot:decoded.value,invocation,declarations,ordinaryReports};
  }finally{await fixture.api.close();}
}
function measure(version,snapshot,invocation,budget,requested,workCursor,options={}){
  const catalog=hostOf(invocation.context).catalog;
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
  const before=await load(old),review=await load(previous),after=await load(root);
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
          console.log(JSON.stringify({workers,count,budget,explicit,baseline:b.metrics,review:r.metrics,current:a.metrics}));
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
        if(settings.unknownTool)assert.equal(hostOf(current.context).technicalReceipts.filter(i=>i.effect==='unknown').length,settings.turns);
      }
      console.log('C28R_COMPARISON '+JSON.stringify({name,budget,settings,baseline:rows[0].metrics,review:rows[1].metrics,current:rows[2].metrics}));
    }
  }
});
