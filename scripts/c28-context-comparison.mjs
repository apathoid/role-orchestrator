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

const baseline='4c04f6799cf41bd752a82a603d890d2dbbef2c1e';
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
function measure(version,snapshot,invocation,budget,requested,workCursor){
  const catalog=hostOf(invocation.context).catalog;
  const make=()=>version.controllerContext(snapshot,catalog,undefined,undefined,budget,undefined,requested,workCursor);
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
    workMapRows:host.workMap.entries.length,counts,historyBudget:host.historyBudget,
    meanConstructionMs:elapsed/5,heapDelta:memory.heapUsed-heapBefore.heapUsed,rss:memory.rss}};
}
await withOwnedRun('c28-context-comparison',async directory=>{
  const old=join(directory,'baseline');await mkdir(old,{recursive:true});
  const archive=execFileSync('git',['archive',baseline],{cwd:root,maxBuffer:64*1024*1024});
  execFileSync('tar',['-x','-C',old],{input:archive});
  await symlink(resolve(root,'node_modules'),join(old,'node_modules'),'dir');
  const before=await load(old),after=await load(root);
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
          console.log(JSON.stringify({workers,count,budget,explicit,baseline:b.metrics,current:a.metrics}));
        }
      }
    }
  }
});
