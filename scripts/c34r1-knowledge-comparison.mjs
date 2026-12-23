import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as fs from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {root,withOwnedRun} from './owned-run.mjs';

// Matched synthetic workloads, real source and LocalStateStore/MCP boundaries.
// Wall/CPU/heap samples include fixture and instrumentation costs; no native
// model latency, token, or exact peak-memory claim.
const versions=[['B','4ea9d86b5d5fd791ef8a8a3d197a566d321a54c2'],
  ['C','f34086ddafdb1b82a70932bfb8b11c6db5b17054'],
  ['R','9b8e821920cd15eb2208155e4cd29638a9317218'],
  ['R2','fd2f982c654aa193e3f29778ec82b54d09fbd23e'],
  ['R3','0c54bc90c42e8866e4592952ac93006632913628'],
  ['R4','fce55b25a95c919823a6f8a404e0df045cebe998'],
  ['R5','f2ea5894f4c2d1d7915f52df236afbc1d4026a19']];
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const size=value=>Buffer.byteLength(JSON.stringify(value));
const note=(id,ref)=>({findingId:id,subject:'fixture',claim:'Saved source '+id,supports:[ref]});
const rounds=12;
await withOwnedRun('C34R1-comparison',async directory=>{
  const builds=[];
  for(const [label,sha] of versions){
    const dir=join(directory,label);
    {
      await fs.mkdir(dir);
      execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive',sha],{maxBuffer:32*1024*1024})});
      await fs.symlink(resolve(root,'node_modules'),join(dir,'node_modules'),'dir');
    }
    for(const lock of ['package-lock.json','flake.lock'])assert.deepEqual(await fs.readFile(join(dir,lock)),await fs.readFile(join(root,lock)));
    builds.push({label,sha,dir,fixture:await at(dir,'tests/fixtures/application.js'),
      core:await at(dir,'tests/fixtures/core.js'),renderer:await at(dir,'src/adapters/invocation-prompt.js'),
      guidance:await at(dir,'src/application/controller-context.js'),local:await at(dir,'src/adapters/state/local-store.js'),bridge:await at(dir,'src/adapters/mcp-bridge.js')});
  }
  async function lifecycle(build,turns,publish,round){
    const {label,fixture,core,renderer,local}=build;
    const dir=join(directory,label+'-'+turns+'-'+publish+'-'+round);
    await fs.mkdir(dir);
    const counts={invocations:0,opens:0,closes:0,commits:0,snapshotWrites:0,snapshotWriteBytes:0,
      snapshotReads:0,snapshotReadBytes:0,loads:0,loadedEventAccesses:0,artifactReads:0,publicationCommits:0,
      publicationMs:[],promptBytes:[],promptWithoutR2Guidance:[],contextBytes:[],sampledHeap:0,sampledRss:0,commitMs:0};
    const temp=new Map();
    function sample(){const m=process.memoryUsage();counts.sampledHeap=Math.max(counts.sampledHeap,m.heapUsed);counts.sampledRss=Math.max(counts.sampledRss,m.rss);}
    const store=local.createLocalStateStore(dir,{...fs,
      async open(path,...args){
        const h=await fs.open(path,...args);
        if(String(path).endsWith('.tmp')){
          const write=h.writeFile.bind(h);
          h.writeFile=async(data,...rest)=>{const result=await write(data,...rest);temp.set(path,Buffer.byteLength(data));return result;};
        }
        return h;
      },
      async rename(from,to){const result=await fs.rename(from,to);
        if(String(to).endsWith('.json')){counts.snapshotWrites++;counts.snapshotWriteBytes+=temp.get(from)??0;}
        temp.delete(from);return result;},
      async readFile(path,...args){const result=await fs.readFile(path,...args);
        if(String(path).endsWith('.json')){counts.snapshotReads++;counts.snapshotReadBytes+=Buffer.byteLength(result);}
        return result;}
    });
    await store.open();
    const fx=fixture.setup({store:{...store,
      async load(id){counts.loads++;const state=await store.load(id);
        if(state)for(let i=0;i<state.events.length;i++){
          const event=state.events[i];
          Object.defineProperty(state.events,i,{enumerable:true,configurable:true,get(){counts.loadedEventAccesses++;return event;}});
        }
        sample();return state;},
      async commit(id,revision,next,...rest){
        counts.commits++;const start=performance.now();
        const result=await store.commit(id,revision,next,...rest);
        counts.commitMs+=performance.now()-start;
        if(result.kind==='committed'&&next.events.at(-1)?.kind==='findings.published')counts.publicationCommits++;
        sample();return result;},
      async readArtifact(...args){counts.artifactReads++;return store.readArtifact(...args);}
    },maxInvocations:turns+2,idPrefix:'matched-',open(){counts.opens++;},close(){counts.closes++;},
    async respond(inv,n,observe){
      counts.invocations++;
      counts.promptBytes.push(Buffer.byteLength(renderer.renderInvocationPrompt(inv,'matched text-only fixture')));
      if(label==='R2')counts.promptWithoutR2Guidance.push(Buffer.byteLength(renderer.renderInvocationPrompt({...inv,instructions:builds.find(b=>b.label==='R').guidance.controllerInstructions},'matched text-only fixture')));
      counts.contextBytes.push(size(inv.context));
      const ref=observe({ref:'record-'+n,kind:'provider_tool',sourceId:'native',completeness:'complete',value:'same source '+n+' '+ '界'.repeat(800)});
      assert.ok(ref);
      if(publish){
        const input={findings:[note('first-'+n,ref)]};
        let start=performance.now();
        assert.equal((await inv.publishFindings(input)).kind,'committed');
        counts.publicationMs.push(performance.now()-start);
        const before=counts.commits;start=performance.now();
        assert.equal((await inv.publishFindings(input)).kind,'previously_committed');
        counts.publicationMs.push(performance.now()-start);
        assert.equal(counts.commits,before);
        assert.equal((await inv.publishFindings({findings:[...input.findings,note('second-'+n,ref)]})).kind,'committed');
      }
      return fixture.final(inv);
    }});
    global.gc?.();sample();const cpu=process.cpuUsage(),start=performance.now();
    try{
      let state=await(await fx.api.submit(core.request())).completion;
      for(let n=1;n<turns;n++){
        assert.equal(state.status,'finished');
        state=await(await fx.api.resume(state.operationId,{requestId:'follow-'+n,text:'Continue '+n})).completion;
      }
      assert.equal(state.status,'finished');assert.deepEqual(fx.respondErrors,[]);
      assert.equal(counts.invocations,turns);assert.equal(counts.opens,turns);assert.equal(counts.closes,turns);
      const bodies=state.events.flatMap(e=>e.observations??[]);
      assert.equal(new Set(bodies.map(b=>b.ref)).size,bodies.length);
      const published=state.events.filter(e=>e.kind==='findings.published');
      assert.equal(published.length,publish?2*turns:0);
      assert.equal(counts.publicationCommits,published.length);
      const metrics={label,sha:build.sha,round,turns,publish,...counts,elapsedMs:performance.now()-start,cpu:process.cpuUsage(cpu),
        finalSnapshotBytes:size(state),events:state.events.length,observations:bodies.length};
      assert.equal(metrics.snapshotWrites,metrics.commits);
      console.log('C34R1_LIFECYCLE '+JSON.stringify(metrics));
      return metrics;
    }finally{await fx.api.close();await store.close();}
  }

  async function retrieval(build,round){
    const {label,bridge}=build,stop=new AbortController();
    const data=Object.fromEntries(Array.from({length:20},(_,i)=>['record-'+i,'note '+i+' 界']));
    data.largeA='界"\\'.repeat(18000);data.largeB='🧪"\\'.repeat(18000);
    let reads=0;
    const contextAccess={list:()=>({kind:'available',cursor:{revision:0,index:0},items:[]}),
      async fetch(ref){reads++;return {kind:'available',item:{ref,source:'model_claim',completeness:'complete',value:data[ref]}};},
      captureArtifact:async()=>undefined,recheckSharedRead:()=> 'allowed'};
    const externalTools={list:()=>[{id:'external',description:'bounded external schema',
      inputSchema:{type:'object',properties:{x:{type:'string',description:'x'.repeat(180000)}}},effect:'read'}],
      async call(){return {status:'completed',effect:'none'};}};
    const start=performance.now();
    const server=await bridge.startMcpBridge({signal:stop.signal,contextAccess,externalTools,
      ...(label!=='B'&&{publishFindings:async()=>({kind:'rejected',reason:'closed'})})});
    const startupMs=performance.now()-start;
    let calls=0,wire=0;
    async function rpc(method,params){
      calls++;
      const response=await fetch(server.url,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:calls,method,params})});
      assert.equal(response.status,200);
      const body=await response.text();wire+=Buffer.byteLength(body);assert.ok(Buffer.byteLength(body)<=256*1024);
      const decoded=JSON.parse(body);assert.ok(decoded.result,body);return decoded.result;
    }
    const call=async(name,args)=>JSON.parse((await rpc('tools/call',{name,arguments:args})).content[0].text);
    async function measure(fn){
      const start=performance.now(),before={reads,calls,wire};
      const items=await fn();return {items,reads:reads-before.reads,calls:calls-before.calls,wireBytes:wire-before.wire,ms:performance.now()-start};
    }
    try{
      let cursor,tools=[],pages=0;
      do{const page=await rpc('tools/list',cursor===undefined?{}:{cursor});pages++;tools.push(...page.tools);cursor=page.nextCursor;}while(cursor!==undefined);
      assert.equal(new Set(tools.map(t=>t.name)).size,tools.length);
      assert.ok(tools.some(t=>t.name===server.contextFetchToolName));assert.ok(tools.some(t=>t.name==='external'));
      const discovery={pages,wireBytes:wire,schemaBytes:size(tools),names:tools.map(t=>t.name),publicationDescriptionBytes:Buffer.byteLength(tools.find(t=>t.name===server.publicationToolName)?.description??'')};
      const requests=Object.keys(data).slice(0,20).map(ref=>({ref}));
      const single=await measure(async()=>{const out=[];for(const req of requests)out.push(await call(server.contextFetchToolName,req));return out;});
      assert.equal(single.calls,20);assert.equal(single.reads,20);
      let batch,budget;
      if(label!=='B'){
        batch=await measure(async()=>{const page=await call(server.contextBatchToolName,{requests});assert.equal(page.processed,20);return page.items;});
        assert.deepEqual(batch.items,single.items);assert.equal(batch.reads,20);assert.equal(batch.calls,1);
        budget=await measure(async()=>{const all=[{ref:'largeA'},{ref:'largeB'}];
          const one=await call(server.contextBatchToolName,{requests:all});
          assert.equal(one.nextIndex,1);const two=await call(server.contextBatchToolName,{requests:all.slice(one.nextIndex)});
          assert.equal(two.processed,1);assert.equal(two.nextIndex,undefined);return [...one.items,...two.items];});
        assert.equal(budget.reads,3);assert.equal(budget.calls,2);
        assert.deepEqual(budget.items.map(i=>i.item.value),[data.largeA,data.largeB]);
      }
      const omit=metric=>metric&&Object.fromEntries(Object.entries(metric).filter(([key])=>key!=='items'));
      const result={label,sha:build.sha,round,startupMs,discovery,single:omit(single),batch:omit(batch),budget:omit(budget)};
      console.log('C34R1_RETRIEVAL '+JSON.stringify(result));return result;
    }finally{stop.abort();server.close();}
  }
  // Measure actual model-facing adapter renderings on identical admitted Controller/Worker work.
  // These are real Invocation records and negotiated bridge aliases, not real native model runs.
  async function guidanceDelivery(build){
    const {fixture,core,renderer,bridge,dir}=build;
    const {renderCodexPrompt}=await at(dir,'src/adapters/cli/codex-prompt.js');
    const measures=[],contracts=[];
    const collisionIds=['context_list','context_fetch','evidence_list','evidence_fetch','context_fetch_many','evidence_fetch_many','publish_findings','submit_decision'];
    const externalTools={list:()=>collisionIds.map(id=>({id,description:'External '+id,effect:'read',inputSchema:{type:'object'}})),
      async call(){return {status:'completed',effect:'none'};}};
    const fx=fixture.setup({maxInvocations:3,async respond(inv){
      if(!measures.some(m=>m.kind===inv.kind)){
        const role=inv.kind;
        const prompts={},discovery=[];
        const noMcp=bridge.retrievalDetail(false,{},role);
        const modes=role==='controller'?[undefined,'intent_text']:[undefined];
        for(const delivery of modes){
          const name=delivery??'legacy_or_worker';
          const input={...inv,controllerDelivery:delivery};
          prompts['acp_'+name+'_fallback']=Buffer.byteLength(renderer.renderInvocationPrompt(input,noMcp));
          prompts['codex_'+name+'_fallback']=Buffer.byteLength(renderCodexPrompt(input,'matched approval',false));
        }
        // Codex uses text result delivery even with its knowledge bridge.
        // ACP HTTP MCP can carry knowledge independently of Controller control.
        for(const controllerDelivery of role==='controller'?[undefined,'intent_mcp']:[undefined]){
          const server=await bridge.startMcpBridge({...inv,externalTools,controllerDelivery});
          try{
            let cursor,pages=0,wireBytes=0,tools=[],pageMembership=[];
            do{
              const response=await fetch(server.url,{method:'POST',headers:{'content-type':'application/json'},
                body:JSON.stringify({jsonrpc:'2.0',id:++pages,method:'tools/list',params:cursor===undefined?{}:{cursor}})});
              assert.equal(response.status,200);const raw=await response.text();wireBytes+=Buffer.byteLength(raw);
              const page=JSON.parse(raw).result;tools.push(...page.tools);cursor=page.nextCursor;
              pageMembership.push({names:page.tools.map(t=>t.name),cursor});
              assert.ok(Buffer.byteLength(raw)<=256*1024);
            }while(cursor!==undefined);
            assert.ok(server.publicationToolName);assert.notEqual(server.publicationToolName,'publish_findings');
            assert.equal(Boolean(server.decisionToolName),controllerDelivery==='intent_mcp');
            const detail=bridge.retrievalDetail(Boolean(server.contextListToolName),server,role);
            if(controllerDelivery==='intent_mcp'){
              const input={...inv,controllerDelivery,controllerDecisionToolName:server.decisionToolName};
              prompts.acp_intent_mcp=Buffer.byteLength(renderer.renderInvocationPrompt(input,detail));
            }else{
              for(const delivery of modes){
                const name=delivery??'legacy_or_worker';
                const input={...inv,controllerDelivery:delivery};
                prompts['acp_'+name+'_knowledge']=Buffer.byteLength(renderer.renderInvocationPrompt(input,detail));
                prompts['codex_'+name+'_knowledge']=Buffer.byteLength(renderCodexPrompt(input,'matched approval',Boolean(server.contextListToolName),undefined,server));
              }
            }
            const publication=tools.find(t=>t.name===server.publicationToolName);
            const mode=controllerDelivery??'knowledge_only';
            discovery.push({mode,pages,wireBytes,schemaBytes:size(tools),publicationDescriptionBytes:Buffer.byteLength(publication.description)});
            contracts.push({kind:role,mode,decisionToolName:server.decisionToolName,pageMembership,
              tools:tools.map(({description,...contract})=>contract),context:inv.context});
          }finally{server.close();}
        }
        measures.push({kind:role,prompts,discovery});
      }
      if(inv.kind==='delegate')return {dispatchCertainty:'sent',outcome:core.outcome(inv.attemptId),output:'Matched Worker report'};
      if(!inv.context.some(item=>item.value==='Matched Worker report'))return fixture.final(inv,{contextCursor:inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor,
        finalAssessment:undefined,additions:[{kind:'delegate',actionId:'worker',profileId:'primary',objective:'Inspect source',expectedResult:'Report',contextRefs:[],dependsOn:[]}],
        waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
      return fixture.final(inv,{contextCursor:inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor});
    }});
    try{
      const state=await(await fx.api.submit(core.request())).completion;
      assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(fx.invocations.length,3);
      assert.deepEqual(measures.map(m=>m.kind),['controller','delegate']);
      console.log('C34R4_DELIVERY '+JSON.stringify({label:build.label,sha:build.sha,measures}));
      return {measures,contracts};
    }finally{await fx.api.close();}
  }
  const aDelivery=await guidanceDelivery(builds.find(b=>b.label==='R3'));
  const bDelivery=await guidanceDelivery(builds.find(b=>b.label==='R4'));
  assert.deepEqual(bDelivery.contracts,aDelivery.contracts,'same bridge schemas, names, annotations and selected context');
  assert.deepEqual(bDelivery.measures.map(m=>m.discovery.map(d=>d.pages)),aDelivery.measures.map(m=>m.discovery.map(d=>d.pages)));
  const r5Delivery=await guidanceDelivery(builds.find(b=>b.label==='R5'));
  const expected=structuredClone(bDelivery.contracts);
  const control=expected.find(c=>c.kind==='controller'&&c.mode==='intent_mcp');
  const registered=control.tools.find(t=>t.name===control.decisionToolName);
  assert.ok(registered);assert.equal(registered.annotations,undefined);
  registered.annotations={readOnlyHint:false,destructiveHint:false,openWorldHint:false};
  assert.deepEqual(r5Delivery.contracts,expected,'only negotiated control alias may gain metadata');
  const delta=size({annotations:registered.annotations})-1; // leading comma instead of object braces
  const expectedMeasures=structuredClone(bDelivery.measures);
  const controlMeasure=expectedMeasures.find(m=>m.kind==='controller').discovery.find(d=>d.mode==='intent_mcp');
  controlMeasure.wireBytes+=delta;controlMeasure.schemaBytes+=delta;
  assert.deepEqual(r5Delivery.measures,expectedMeasures,'unchanged rendered prompts, page membership and only control metadata bytes');
  console.log('C34R5_METADATA_DELTA '+JSON.stringify({bytes:delta,baseline:bDelivery.measures,candidate:r5Delivery.measures}));
  // Alternate order; comparisons use identical user/provider work and locks.
  const metrics=[],retrievalMetrics=[];
  for(let round=0;round<2;round++){
    for(const build of round?builds.slice().reverse():builds){
      metrics.push(await lifecycle(build,1,false,round),await lifecycle(build,rounds,false,round));
      if(build.label!=='B')metrics.push(await lifecycle(build,rounds,true,round));
      retrievalMetrics.push(await retrieval(build,round));
    }
    for(const turns of [1,rounds]){
      const group=metrics.filter(m=>m.round===round&&m.turns===turns&&!m.publish);
      const [b,c,r,r2]=['B','C','R','R2'].map(label=>group.find(m=>m.label===label));
      for(const field of ['invocations','opens','closes','commits','snapshotWrites','events','observations']) {
        assert.equal(c[field],b[field],field+' C33/C34');assert.equal(r[field],c[field],field+' C34/R1');
      }
      assert.deepEqual(r.promptBytes,c.promptBytes);assert.deepEqual(r.contextBytes,c.contextBytes);
      assert.equal(r.snapshotWriteBytes,c.snapshotWriteBytes);
      assert.equal(r.snapshotReadBytes,c.snapshotReadBytes);
      for(const field of ['invocations','opens','closes','commits','snapshotWrites','snapshotReads','snapshotWriteBytes','snapshotReadBytes','events','observations'])assert.equal(r2[field],r[field],field+' R1/R2');
      assert.deepEqual(r2.promptWithoutR2Guidance,r.promptBytes);assert.deepEqual(r2.contextBytes,r.contextBytes);
      const r3=group.find(m=>m.label==='R3');
      for(const field of ['invocations','opens','closes','commits','snapshotWrites','snapshotReads','snapshotWriteBytes','snapshotReadBytes','loads','loadedEventAccesses','events','observations'])assert.equal(r3[field],r2[field],field+' R2.1/R3');
      assert.deepEqual(r3.contextBytes,r2.contextBytes);
      console.log('C34R3_PROMPT_DELTA '+JSON.stringify({round,turns,baseline:r2.promptBytes,candidate:r3.promptBytes}));
      const r4=group.find(m=>m.label==='R4');
      for(const field of ['invocations','opens','closes','commits','snapshotWrites','snapshotReads','snapshotWriteBytes','snapshotReadBytes','loads','loadedEventAccesses','events','observations'])assert.equal(r4[field],r3[field],field+' R3/R4');
      assert.deepEqual(r4.contextBytes,r3.contextBytes);
      console.log('C34R4_PROMPT_DELTA '+JSON.stringify({round,turns,baseline:r3.promptBytes,candidate:r4.promptBytes}));
      const r5=group.find(m=>m.label==='R5');
      for(const field of ['invocations','opens','closes','commits','snapshotWrites','snapshotReads','snapshotWriteBytes','snapshotReadBytes','loads','loadedEventAccesses','artifactReads','publicationCommits','events','observations','finalSnapshotBytes'])assert.equal(r5[field],r4[field],field+' R4/R5');
      assert.deepEqual(r5.promptBytes,r4.promptBytes);assert.deepEqual(r5.contextBytes,r4.contextBytes);
    }
    const r2=metrics.find(m=>m.round===round&&m.label==='R2'&&m.publish),r3=metrics.find(m=>m.round===round&&m.label==='R3'&&m.publish);
    for(const field of ['invocations','opens','closes','commits','snapshotWrites','snapshotReads','snapshotWriteBytes','snapshotReadBytes','loads','loadedEventAccesses','publicationCommits','events','observations'])assert.equal(r3[field],r2[field],field+' publication R2.1/R3');
    assert.deepEqual(r3.contextBytes,r2.contextBytes);
    const r4=metrics.find(m=>m.round===round&&m.label==='R4'&&m.publish);
    for(const field of ['invocations','opens','closes','commits','snapshotWrites','snapshotReads','snapshotWriteBytes','snapshotReadBytes','loads','loadedEventAccesses','publicationCommits','events','observations'])assert.equal(r4[field],r3[field],field+' publication R3/R4');
    assert.deepEqual(r4.contextBytes,r3.contextBytes);
    const r5=metrics.find(m=>m.round===round&&m.label==='R5'&&m.publish);
    for(const field of ['invocations','opens','closes','commits','snapshotWrites','snapshotReads','snapshotWriteBytes','snapshotReadBytes','loads','loadedEventAccesses','artifactReads','publicationCommits','events','observations','finalSnapshotBytes'])assert.equal(r5[field],r4[field],field+' publication R4/R5');
    assert.deepEqual(r5.promptBytes,r4.promptBytes);assert.deepEqual(r5.contextBytes,r4.contextBytes);
    const [a,b]=['R3','R4'].map(label=>retrievalMetrics.find(m=>m.round===round&&m.label===label));
    assert.equal(b.discovery.pages,a.discovery.pages);assert.deepEqual(b.discovery.names,a.discovery.names);
    for(const mode of ['single','batch','budget'])for(const field of ['reads','calls','wireBytes'])assert.equal(b[mode][field],a[mode][field],mode+' '+field+' R3/R4');
    const candidate=retrievalMetrics.find(m=>m.round===round&&m.label==='R5');
    assert.deepEqual(candidate.discovery,b.discovery);
    for(const mode of ['single','batch','budget'])for(const field of ['reads','calls','wireBytes'])assert.equal(candidate[mode][field],b[mode][field],mode+' '+field+' R4/R5');
  }
  // Repeat the exact queue reproducer on C and R, not a timing-only proxy.
  const baseline=builds.find(b=>b.label==='C').dir;
  await fs.copyFile(join(root,'tests/integration/operation-store.test.js'),join(baseline,'tests/integration/operation-store.test.js'));
  const args=['--test','--test-reporter=spec','--test-name-pattern=^C34R1 R01/R02','tests/integration/operation-store.test.js'];
  let red;
  try{execFileSync(process.execPath,args,{cwd:baseline,encoding:'utf8',timeout:30000});}catch(error){red=error;}
  assert.equal(red?.status,1);assert.match(red.stdout+'\n'+red.stderr,/Neighbor cancellation blocked by artifact verification/);
  console.log('C34R1_QUEUE_RED '+red.stdout);
  const green=execFileSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:30000});
  assert.match(green,/ℹ pass 1/);console.log('C34R1_QUEUE_GREEN '+green);
  // Reproduce the actual missing committed presentation on exact R4 using
  // the same real Store acknowledgement and renderer regression, then R5.
  const prior=builds.find(b=>b.label==='R4').dir;
  const corrected=builds.find(b=>b.label==='R5').dir;
  const recoveryTest='tests/integration/c34r2-recovery.test.js';
  await fs.copyFile(join(corrected,recoveryTest),join(prior,recoveryTest));
  const ackArgs=['--test','--test-reporter=spec','--test-name-pattern=^C34R2 own uncertain publication',recoveryTest];
  let ackRed;
  try{execFileSync(process.execPath,ackArgs,{cwd:prior,encoding:'utf8',timeout:30000});}catch(error){ackRed=error;}
  assert.equal(ackRed?.status,1);
  assert.match(ackRed.stdout+'\n'+ackRed.stderr,/Acknowledged publication missing or duplicated in committed presentation/);
  console.log('C34R5_ACK_RED '+ackRed.stdout);
  const ackGreen=execFileSync(process.execPath,ackArgs,{cwd:corrected,encoding:'utf8',timeout:30000});
  assert.match(ackGreen,/ℹ pass 1/);console.log('C34R5_ACK_GREEN '+ackGreen);
  const current=execFileSync(process.execPath,ackArgs,{cwd:root,encoding:'utf8',timeout:30000});
  assert.match(current,/ℹ pass 1/);console.log('C34R5_ACK_CURRENT '+current);
});
