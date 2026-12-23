import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as fs from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {root,withOwnedRun} from './owned-run.mjs';

const baseline='cc1dff931cbbb65065816a39d5f0ed86b2c809ad';
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
await withOwnedRun('C35R1-comparison',async directory=>{
  const results=[],workloads=[];
  // The historic workloads predate explicit C36 role grants.
  const candidate='9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd';
  for(const [label,sha] of [['baseline',baseline],['candidate',candidate]]){
    const source=join(directory,label);
    await fs.mkdir(source);
    execFileSync('tar',['-xf','-','-C',source],{input:execFileSync('git',['archive',sha],{maxBuffer:32*1024*1024})});
    await fs.symlink(resolve(root,'node_modules'),join(source,'node_modules'),'dir');
    for(const lock of ['package-lock.json','flake.lock'])assert.deepEqual(await fs.readFile(join(source,lock)),await fs.readFile(join(root,lock)));
    const fixture=await at(source,'tests/fixtures/application.js'),core=await at(source,'tests/fixtures/core.js');
    const {createOperation,applyEvent}=await at(source,'src/core/operation.js');
    const {operationHistory,operationWorkMap}=await at(source,'src/application/controller-context.js');
    const snapshot=await at(source,'src/core/snapshot.js');
    const renderer=await at(source,'src/adapters/invocation-prompt.js');
    const {bindLiveEvidenceAccess}=await at(source,'src/application/live-evidence.js');
    const {bindContextAccess}=await at(source,'src/application/context-access.js');
    const {startMcpBridge}=await at(source,'src/adapters/mcp-bridge.js');
    const start=Promise.withResolvers(),next=Promise.withResolvers(),lookup=Promise.withResolvers(),release=Promise.withResolvers();
    let lookups=0;
    const env=fixture.setup({maxInvocations:6,invocationTimeoutMs:null,
      capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
      async lookupStatus(){lookups++;lookup.resolve('lookup');await release.promise;},
      async respond(inv,n){
        if(n===1){start.resolve();await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
          return {dispatchCertainty:'unknown',outcome:core.outcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};}
        next.resolve('invocation');return fixture.final(inv);
      }});
    try{
      const first=await env.api.submit(core.request());await start.promise;
      const id=first.operation.operationId;await env.api.cancel(id,'client');await first.completion;
      const before=performance.now(),second=await env.api.resume(id,{requestId:'new',text:'Independent task'});
      const winner=await Promise.race([lookup.promise,next.promise]);
      assert.equal(winner,label==='baseline'?'lookup':'invocation');
      console.log('C35R1_LOOKUP '+JSON.stringify({label,sha,winner,lookups,elapsedToFirstBoundaryMs:performance.now()-before}));
      release.resolve();const finished=await second.completion;
      assert.equal(finished.status,'finished');assert.equal(finished.attempts[0].outcome.effect,'unknown');assert.equal(env.invocations.length,2);
    }finally{release.resolve();await env.api.close();}

    const {admitActions}=await at(source,'src/core/action-graph.js');
    const prerequisite={actionId:'withdrawn',kind:'delegate',objective:'old',profileId:'primary',contextRefs:[],dependsOn:[],expectedResult:'report'};
    const dependent={...prerequisite,actionId:'dependent',dependsOn:[{actionId:prerequisite.actionId,kind:'after_terminal'}]};
    const admission=admitActions([prerequisite],[dependent],new Set([prerequisite.actionId]))[0];
    assert.equal(admission.kind,label==='baseline'?'accepted':'rejected');
    if(label==='candidate')assert.equal(admission.reason,'unavailable_dependency');
    console.log('C35R1_DEPENDENCY '+JSON.stringify({label,sha,kind:admission.kind,reason:admission.reason}));
    const pending=fixture.setup({maxInvocations:4,respond(inv,n){return n===1?{dispatchCertainty:'unknown',outcome:core.outcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})}:fixture.final(inv);}});
    try{
      const first=await(await pending.api.submit(core.request())).completion;
      assert.equal(first.status,'waiting');
      const cancelled=await pending.api.cancel(first.operationId,'client');assert.equal(cancelled.generation,first.generation);
      const resume=()=>pending.api.resume(first.operationId,{requestId:'stale',text:'Stale pending input'},undefined,false,undefined,undefined,undefined,first.generation,null);
      if(label==='baseline')assert.equal((await(await resume()).completion).status,'finished');
      else await assert.rejects(resume(),{code:'STORE_CONFLICT'});
      assert.equal(pending.invocations.length,label==='baseline'?2:1);
      console.log('C35R1_PENDING '+JSON.stringify({label,sha,invocations:pending.invocations.length}));
    }finally{await pending.api.close();}
    // First cancellation source is historical, not the latest Stop reason.
    let work=createOperation('op-1',core.request(),'fixture-authority',{maxInvocations:20,maxConcurrentInvocations:4});
    let eventId=0;
    function apply(data){const result=applyEvent(work,{...data,operationId:'op-1',eventId:'work-'+ ++eventId,receivedAt:eventId});assert.equal(result.kind,'applied',JSON.stringify(result.reason));work=result.state;}
    function admit(id,action){
      apply({kind:'attempt.reserved',attemptId:id,actionId:id});
      apply({kind:'attempt.dispatched',attemptId:id,route:{configurationRef:'test-config',profileId:'primary',providerId:'fixture',model:'fake'}});
      apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:core.outcome(id)});
      apply({kind:'controller.responded',attemptId:id,decision:core.decision({decisionId:'d-'+id,finalAssessment:undefined,additions:[action],nextController:{continue:true}}),admissions:[{kind:'accepted',action}]});
    }
    admit('first',{...prerequisite,actionId:'old'});
    apply({kind:'operation.cancelled',source:'client'});
    apply({kind:'operation.continued',input:{requestId:'new',text:'New'},trusted:{authorityRef:'fixture-authority',configurationRef:'test-config',limits:work.limits}});
    admit('second',{...prerequisite,actionId:'later'});
    apply({kind:'operation.cancelled',source:'shutdown'});
    const restored=snapshot.decodeSnapshot(snapshot.encodeSnapshot(work));assert.equal(restored.kind,'accepted');
    const old=operationWorkMap(restored.value,operationHistory(restored.value)).find(r=>r.actionId==='old');
    assert.equal(old.cancellation,label==='baseline'?'shutdown':'client');
    console.log('C35R1_WORKMAP '+JSON.stringify({label,sha,firstCancellation:old.cancellation}));

    // Equal deterministic workloads measure actual renderer, Store and
    // provider boundaries; Worker order is serial to avoid schedule noise.
    for(const workload of ['direct','worker','dense','mixed-reopen','stop-reopen']){
      const records=new Map(),coverage=[];
      const m={invocations:0,controllers:0,workers:0,opens:0,closes:0,lookups:0,loads:0,lists:0,commits:0,snapshotReadBytes:0,snapshotWriteBytes:0,encodeMs:0,decodeMs:0,contextBytes:0,promptBytes:0,sampledHeap:0,sampledRss:0,observations:0};
      const sample=()=>{const mem=process.memoryUsage();m.sampledHeap=Math.max(m.sampledHeap,mem.heapUsed);m.sampledRss=Math.max(m.sampledRss,mem.rss);};
      function decode(s){const at=performance.now();m.snapshotReadBytes+=Buffer.byteLength(s);const result=snapshot.decodeSnapshot(s);m.decodeMs+=performance.now()-at;assert.equal(result.kind,'accepted');return result.value;}
      const store={async open(){},async close(){},async list(){m.lists++;return [...records.values()].map(decode);},
        async load(id){m.loads++;const s=records.get(id);return s===undefined?undefined:decode(s);},
        async commit(id,revision,next){m.commits++;const old=records.get(id);if((old===undefined?null:decode(old).revision)!==revision)return {kind:'conflict'};
          const at=performance.now(),s=snapshot.encodeSnapshot(next);m.encodeMs+=performance.now()-at;m.snapshotWriteBytes+=Buffer.byteLength(s);records.set(id,s);sample();return {kind:'committed'};}};
      let epoch=0,controllerCount=0,hold;
      function openFixture(){
        return fixture.setup({store,idPrefix:'matched-'+(++epoch)+'-',maxInvocations:80,maxConcurrentInvocations:1,invocationTimeoutMs:null,
          capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
          async lookupStatus(){m.lookups++;},open(){m.opens++;},close(){m.closes++;},
          async respond(inv,n,observe){
            m.invocations++;m.contextBytes+=bytes(inv.context);m.promptBytes+=Buffer.byteLength(renderer.renderInvocationPrompt(inv,'matched R1 workload'));
            coverage.push(inv.context.map(i=>[i.ref,i.completeness,i.excerpt!==undefined]));
            const count=workload==='dense'?12:1;
            for(let j=0;j<count;j++){m.observations++;observe({ref:inv.attemptId+'-obs-'+j,kind:'provider_tool',sourceId:inv.attemptId,completeness:'complete',value:'saved result '+j+' '+('x'.repeat(80))});}
            if(inv.kind==='delegate'){m.workers++;return {dispatchCertainty:'sent',outcome:core.outcome(inv.attemptId),output:'worker report'};}
            m.controllers++;controllerCount++;
            if(workload==='stop-reopen'&&hold){hold.resolve();await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));return {dispatchCertainty:'unknown',outcome:core.outcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};}
            const rounds=workload==='worker'?1:workload==='dense'?4:0;
            if(controllerCount<=rounds){
              const additions=Array.from({length:workload==='dense'?5:1},(_,i)=>({...prerequisite,actionId:'action-'+controllerCount+'-'+i,objective:'independent Worker '+i}));
              return fixture.final(inv,{contextCursor:inv.context[1].value.contextCursor,finalAssessment:undefined,additions,waitPolicy:{kind:'all_requested',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
            }
            return fixture.final(inv);
          }});
      }
      let app=openFixture();global.gc?.();sample();const at=performance.now(),cpu=process.cpuUsage();
      try{
        let state;
        if(workload==='stop-reopen'){
          for(let turn=0;turn<3;turn++){
            hold=Promise.withResolvers();
            const pending=turn===0?await app.api.submit(core.request()):await app.api.resume(state.operationId,{requestId:'stop-'+turn,text:'Independent task '+turn});
            await hold.promise;hold=undefined;await app.api.cancel(pending.operation.operationId,'client');state=await pending.completion;assert.equal(state.status,'cancelled');
            await app.api.close();assert.deepEqual(app.respondErrors,[]);app=openFixture();
          }
          state=await(await app.api.resume(state.operationId,{requestId:'finish',text:'New task'})).completion;
          assert.equal(m.lookups,label==='baseline'?6:0);
        }else{
          state=await(await app.api.submit(core.request())).completion;assert.equal(state.status,'finished');
          if(workload==='mixed-reopen'){
            const inputs=['Compare options','Summarize a report','Inspect another file','Write an explanation','Review unrelated task'];
            for(const [i,input] of inputs.entries()){
              if(i===2){await app.api.close();assert.deepEqual(app.respondErrors,[]);app=openFixture();}
              state=await(await app.api.resume(state.operationId,{requestId:'mixed-'+i,text:input})).completion;assert.equal(state.status,'finished');
            }
          }
        }
        assert.equal(state.status,'finished');assert.deepEqual(app.respondErrors,[]);
        const report={label,sha,workload,...m,events:state.events.length,rejected:state.events.filter(e=>e.kind==='controller.invalid_proposal').length,finalSnapshotBytes:Buffer.byteLength(snapshot.encodeSnapshot(state)),elapsedMs:performance.now()-at,cpu:process.cpuUsage(cpu)};
        assert.equal(report.rejected,0);assert.equal(m.workers,workload==='worker'?1:workload==='dense'?20:0);
        console.log('C35R1_WORKLOAD '+JSON.stringify(report));
        workloads.push({workload,label,report,coverage});
      }finally{await app.api.close();}
    }

    const observations=Array.from({length:1031},(_,i)=>({ref:'record-'+i,source:'provider_reported',completeness:'complete',
      provenance:{kind:'provider_tool',sourceId:'native-'+i,receivedAt:1},native:{namespace:'scope',nativeToolCallId:i%515===0?'target':'other-'+i,kind:'read',title:'Read',status:'completed',contentKinds:['content']},
      value:'ab🚀漢字'.repeat(120)}));
    const state=createOperation('op',core.request(),'auth',{maxInvocations:20,maxConcurrentInvocations:2});
    state.events=[{kind:'attempt.outcome',eventId:'e1',operationId:'op',receivedAt:1,outcome:core.outcome('attempt'),dispatchCertainty:'sent',observations}];state.revision=1;
    let reads=0,artifactReads=0;
    const counted=observations.map((item,i)=>item);
    for(const [i,item] of observations.entries())Object.defineProperty(counted,i,{get(){reads++;return item;},enumerable:true});
    const port=bindLiveEvidenceAccess({observations:counted,isActive:()=>true,scopeId:'matched',attemptId:'attempt'});
    const context=bindContextAccess({state,store:{readArtifact(){artifactReads++;throw Error('unexpected artifact read');}},maxBytes:65536,profileId:'primary',attemptId:'next',isActive:()=>true,newId:()=> 'new',now:()=>1,receive(){}});
    const bridge=await startMcpBridge({signal:new AbortController().signal,attemptId:'attempt',isActive:()=>true,evidenceAccess:port,contextAccess:context,nativeToolCallIdsScoped:true});
    let id=0;
    async function call(name,args,metrics){
      const request={jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}};
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(request)});
      assert.equal(response.status,200);const wire=await response.text();
      metrics.calls++;metrics.requestBytes+=bytes(request);metrics.responseBytes+=Buffer.byteLength(wire);
      return JSON.parse(JSON.parse(wire).result.content[0].text);
    }
    async function traverse(name,query,expected){
      const metrics={calls:0,requestBytes:0,responseBytes:0,rows:0,scanned:0,reads:0,elapsedMs:0,heapUsed:0,rss:0};
      const start=performance.now(),cpu=process.cpuUsage(),initial=reads;let cursor=0;const refs=[];
      do{
        const value=await call(name,{cursor,...(query?{query}:{})},metrics);
        assert.equal(value.kind,'available',JSON.stringify(value));metrics.rows+=value.items.length;metrics.scanned+=value.scanned??value.items.length;
        refs.push(...value.items.map(item=>item.ref));
        cursor=value.nextCursor;
        assert.ok(metrics.calls<200,'cursor progress');
      }while(cursor!==undefined);
      metrics.reads=reads-initial;metrics.elapsedMs=performance.now()-start;metrics.cpu=process.cpuUsage(cpu);
      const mem=process.memoryUsage();metrics.heapUsed=mem.heapUsed;metrics.rss=mem.rss;
      if(expected)assert.deepEqual(refs,expected);
      return {metrics,refs};
    }
    try{
      const expected=['record-0','record-515','record-1030'],query={relatedTo:'record-1030',limit:1,direction:'oldest',previewBytes:128};
      const ordinary=await traverse(bridge.evidenceListToolName,undefined,observations.map(i=>i.ref));
      const live=await traverse(bridge.evidenceListToolName,query,expected);
      const historical=await traverse(bridge.contextListToolName,{...query},expected);
      const full={calls:0,requestBytes:0,responseBytes:0};
      const fetched=await call(bridge.evidenceFetchToolName,{ref:'record-1030'},full);assert.equal(fetched.kind,'value');assert.equal(fetched.value,observations.at(-1).value);
      assert.equal(artifactReads,0);assert.ok(live.metrics.responseBytes<ordinary.metrics.responseBytes);
      if(label==='candidate'){
        const position=await traverse(bridge.evidenceListToolName,{...query,relatedTo:{index:1030}},expected);
        assert.ok(position.metrics.reads<live.metrics.reads);
        await traverse(bridge.contextListToolName,{...query,relatedTo:{revision:1,index:1030}},expected);
      }
      const report={label,sha,ordinary:ordinary.metrics,live:live.metrics,historical:historical.metrics,full,artifactReads};
      results.push(report);console.log('C35R1_RETRIEVAL '+JSON.stringify(report));
    }finally{bridge.close();}
  }
  for(const name of ['direct','worker','dense','mixed-reopen','stop-reopen']){
    const [a,b]=workloads.filter(r=>r.workload===name);
    for(const key of ['invocations','controllers','workers','opens','closes','events','rejected','observations'])assert.equal(b.report[key],a.report[key],name+' '+key);
    if(name!=='stop-reopen'){
      for(const key of ['loads','lists','commits'])assert.equal(b.report[key],a.report[key],name+' '+key);
      assert.deepEqual(b.coverage,a.coverage);
    }
  }
  assert.deepEqual(results.map(r=>r.live.rows),[3,3]);
  assert.ok(results[1].live.reads<results[0].live.reads);
});
