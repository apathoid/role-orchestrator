import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as fs from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {root,withOwnedRun} from './owned-run.mjs';
const baseline='f2ea5894f4c2d1d7915f52df236afbc1d4026a19';
// Preserve the historical comparison's delivery contract. C36's different
// delivery and retrieval costs are measured on the current tree separately.
const candidate='9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd';
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
await withOwnedRun('C35-comparison',async directory=>{
  const builds=[];
  for(const [label,sha] of [['baseline',baseline],['candidate',candidate]]){
    const source=join(directory,label);
    await fs.mkdir(source);
    execFileSync('tar',['-xf','-','-C',source],{input:execFileSync('git',['archive',sha],{maxBuffer:32*1024*1024})});
    await fs.symlink(resolve(root,'node_modules'),join(source,'node_modules'),'dir');
    for(const lock of ['package-lock.json','flake.lock'])assert.deepEqual(await fs.readFile(join(source,lock)),await fs.readFile(join(root,lock)));
    builds.push({label,sha,fixture:await at(source,'tests/fixtures/application.js'),core:await at(source,'tests/fixtures/core.js'),
      renderer:await at(source,'src/adapters/invocation-prompt.js'),snapshot:await at(source,'src/core/snapshot.js')});
  }
  async function measure(build,turns){
    const {fixture,core,renderer,snapshot}=build,states=new Map();
    const counts={invocations:0,opens:0,closes:0,loads:0,commits:0,snapshotWriteBytes:0,contextBytes:0,promptBytes:0,
      sampledHeap:0,sampledRss:0,projectedAssessments:0,instructionBytes:0};
    const coverage=[];
    function sample(){const m=process.memoryUsage();counts.sampledHeap=Math.max(counts.sampledHeap,m.heapUsed);counts.sampledRss=Math.max(counts.sampledRss,m.rss);}
    const store={async open(){},async close(){},async list(){return [...states.values()].map(s=>snapshot.decodeSnapshot(s).value);},
      async load(id){counts.loads++;const s=states.get(id);return s===undefined?undefined:snapshot.decodeSnapshot(s).value;},
      async commit(id,revision,next){counts.commits++;const old=states.get(id);if((old===undefined?null:snapshot.decodeSnapshot(old).value.revision)!==revision)return {kind:'conflict'};
        const s=snapshot.encodeSnapshot(next);counts.snapshotWriteBytes+=Buffer.byteLength(s);states.set(id,s);sample();return {kind:'committed'};}};
    const env=fixture.setup({store,maxInvocations:turns+2,idPrefix:'matched-',open(){counts.opens++;},close(){counts.closes++;},
      respond(inv,n,observe){counts.invocations++;counts.contextBytes+=bytes(inv.context);counts.promptBytes+=Buffer.byteLength(renderer.renderInvocationPrompt(inv,'matched C35 fixture',parts=>{counts.instructionBytes+=parts.instructionBytes;}));
        const items=inv.context.map(i=>[i.ref,i.completeness,i.excerpt!==undefined]);coverage.push(items);
        for(const item of inv.context){const link=item.value?.sharedAssessmentBody;if(!link)continue;
          counts.projectedAssessments++;const target=inv.context.find(i=>i.ref===link.ref);assert.ok(target&&target.completeness==='complete'&&target.value?.[link.field]);}
        observe({ref:'record-'+n,kind:'provider_tool',sourceId:'native',completeness:'complete',value:'source '+n});
        return fixture.final(inv,{finalAssessment:core.assessment({overall:'complete',answer:('Independent result '+n+' 漢字 🚀\n').repeat(60)})});}});
    global.gc?.();sample();const cpu=process.cpuUsage(),start=performance.now();
    try{
      let state=await(await env.api.submit(core.request())).completion;
      for(let n=1;n<turns;n++){assert.equal(state.status,'finished');state=await(await env.api.resume(state.operationId,{requestId:'follow-'+n,text:'Continue '+n})).completion;}
      assert.equal(state.status,'finished');assert.deepEqual(env.respondErrors,[]);assert.equal(counts.invocations,turns);
      const metrics={label:build.label,sha:build.sha,turns,...counts,events:state.events.length,finalSnapshotBytes:Buffer.byteLength(snapshot.encodeSnapshot(state)),elapsedMs:performance.now()-start,cpu:process.cpuUsage(cpu)};
      console.log('C35_CONTEXT '+JSON.stringify(metrics));return {metrics,coverage};
    }finally{await env.api.close();}
  }
  // Actual baseline Coordinator RED for the new cancelled continuation contract.
  // The exact same input and trusted fixture are used in each implementation.
  for(const build of builds){
    let ready;const started=new Promise(resolve=>{ready=resolve;});
    const env=build.fixture.setup({maxInvocations:4,async respond(inv,n){
      if(n===1){ready();await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));}
      return build.fixture.final(inv);
    }});
    try{
      const first=await env.api.submit(build.core.request());await started;
      await env.api.cancel(first.operation.operationId,'user');await first.completion;
      const input={requestId:'after-stop',text:'Independent next task'};
      if(build.label==='baseline'){
        await assert.rejects(env.api.resume(first.operation.operationId,input));
        assert.equal(env.invocations.length,1);
      }else{
        const next=await(await env.api.resume(first.operation.operationId,input)).completion;
        assert.equal(next.operationId,first.operation.operationId);assert.equal(next.status,'finished');
        assert.equal(env.invocations.length,2);
      }
      console.log('C35_STOP '+JSON.stringify({label:build.label,sha:build.sha,invocations:env.invocations.length,expected:build.label==='baseline'?'RED':'GREEN'}));
    }finally{await env.api.close();}
  }
  for(const turns of [1,10,25,50,100]){
    const a=await measure(builds[0],turns),b=await measure(builds[1],turns);
    for(const key of ['invocations','opens','closes','loads','commits','events'])assert.equal(b.metrics[key],a.metrics[key],key+' at '+turns);
    assert.deepEqual(b.coverage,a.coverage);
    assert.ok(b.metrics.contextBytes<=a.metrics.contextBytes);
    // Charge actual guidance bytes separately; require the data projection gain
    // to remain independently observable, including the short unused path.
    assert.ok(b.metrics.promptBytes-b.metrics.instructionBytes<=a.metrics.promptBytes-a.metrics.instructionBytes);
    if(turns===1){assert.equal(b.metrics.promptBytes-b.metrics.instructionBytes,a.metrics.promptBytes-a.metrics.instructionBytes);assert.equal(b.metrics.projectedAssessments,0);}
    else assert.ok(b.metrics.projectedAssessments>0&&b.metrics.promptBytes<a.metrics.promptBytes);
    console.log('C35_DELTA '+JSON.stringify({turns,promptBytes:b.metrics.promptBytes-a.metrics.promptBytes,contextBytes:b.metrics.contextBytes-a.metrics.contextBytes,snapshotWriteBytes:b.metrics.snapshotWriteBytes-a.metrics.snapshotWriteBytes,instructionBytes:b.metrics.instructionBytes-a.metrics.instructionBytes}));
  }
});
