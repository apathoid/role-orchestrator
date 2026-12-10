import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,symlink,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withOwnedRun,root} from './owned-run.mjs';

// Matched synthetic inputs, actual historical reducers and current ports.
// Counts describe this fixture, not model latency, billing or all allocations.
const versions=[['B','1772c804c4e8cfc8c2157054b2b9c7f194ef1141'],
 ['C','6ba737338cb01ee99c98942684850e0fbcea3c28'],
 ['R',execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()]];
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const profile={profileId:'primary',providerId:'fixture',model:'fake'};
const action=id=>({kind:'delegate',actionId:id,profileId:'primary',objective:id,expectedResult:'Result',contextRefs:['request-1'],dependsOn:[]});
const route={...profile,configurationRef:'test-config'};
const elapsed=start=>Math.round((performance.now()-start)*1000)/1000;

await withOwnedRun('C33R1-comparison',async directory=>{
 const builds=[];
 for(const [label,sha] of versions){
   const source=label==='R'?root:join(directory,label);
   if(label!=='R'){
     await mkdir(source);
     execFileSync('tar',['-xf','-','-C',source],{input:execFileSync('git',['archive',sha],{maxBuffer:32*1024*1024})});
     await symlink(resolve(root,'node_modules'),join(source,'node_modules'),'dir');
   }
   assert.deepEqual(await readFile(join(source,'package-lock.json')),await readFile(join(root,'package-lock.json')));
   builds.push({label,sha,source,fixture:await at(source,'tests/fixtures/application.js'),
    core:await at(source,'tests/fixtures/core.js'),operation:await at(source,'src/core/operation.js'),
    snapshot:await at(source,'src/core/snapshot.js'),handoff:await at(source,'src/application/handoff.js'),
    preflight:await at(source,'src/application/controller-preflight.js'),renderer:await at(source,'src/adapters/invocation-prompt.js')});
 }
 const baseline=builds[0],{request,decision,outcome}=baseline.core;
 function prefix(rounds,withdraw){
   let n=0,state=baseline.operation.createOperation('history',request(),'fixture-authority',
     {maxInvocations:rounds*2+8,maxConcurrentInvocations:4},100);
   const apply=event=>{const r=baseline.operation.applyEvent(state,{eventId:'seed-'+ ++n,operationId:state.operationId,receivedAt:100+n,...event});
    assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;};
   const controller=id=>{apply({kind:'attempt.reserved',attemptId:id,actionId:id});
    apply({kind:'attempt.dispatched',attemptId:id,route});
    apply({kind:'attempt.outcome',outcome:outcome(id),dispatchCertainty:'sent'});};
   for(let i=0;i<rounds;i++){
     const id='w-'+i,c='c-'+i,a=action(id);
     controller(c);
     apply({kind:'controller.responded',attemptId:c,decision:decision({decisionId:'d-'+i,operationId:state.operationId,
       contextCursor:state.revision,finalAssessment:undefined,additions:[a],cancellations:i?['w-'+(i-1)]:[],
       waitPolicy:{kind:'all_requested',targets:[{kind:'action',id}]}}),admissions:[{kind:'accepted',action:a}]});
     if(i)apply({kind:'action.cancelled',actionId:'w-'+(i-1),source:'superseded'});
     apply({kind:'attempt.reserved',attemptId:'a-'+i,actionId:id});
     apply({kind:'attempt.dispatched',attemptId:'a-'+i,route});
     apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome('a-'+i,{effect:'possible'})});
   }
   if(withdraw){
     controller('last-controller');
     const a=action('withdrawn');
     apply({kind:'controller.responded',attemptId:'last-controller',decision:decision({decisionId:'last-add',operationId:state.operationId,
       contextCursor:state.revision,finalAssessment:undefined,additions:[a],waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:a.actionId}]}}),
       admissions:[{kind:'accepted',action:a}]});
     apply({kind:'attempt.reserved',attemptId:'withdrawn-attempt',actionId:'withdrawn'});
     controller('final-controller');
     apply({kind:'controller.responded',attemptId:'final-controller',decision:decision({decisionId:'exact-final',operationId:state.operationId,
       contextCursor:state.revision,cancellations:['withdrawn'],finalAssessment:{...decision().finalAssessment,answer:'Accepted before crash'}}),admissions:[]});
     // Historical B permitted dispatch after durable withdrawal and before
     // its technical action.cancelled record. Keep that real B prefix.
     apply({kind:'attempt.dispatched',attemptId:'withdrawn-attempt',route});
   }
   return baseline.snapshot.encodeSnapshot(state);
 }
 const history=[1,16,64].map(rounds=>({rounds,serialized:prefix(rounds,false)}));
 const historical=prefix(1,true);
 const results=[];
 for(const build of builds){
   const {label,sha,fixture,core,operation,snapshot,handoff,preflight,renderer}=build;
   const decode=serialized=>{const decoded=snapshot.decodeSnapshot(serialized);assert.equal(decoded.kind,'accepted',JSON.stringify(decoded));return decoded.value??decoded.state??decoded.snapshot;};
   const historicalState=decode(historical);
   for(const mode of ['direct','historical-recovery']){
     const initial=mode==='historical-recovery'?historicalState:undefined;
     const memory=new Map(initial?[[initial.operationId,initial]]:[]);
     const counts={loads:0,commits:0,open:0,invoke:0,cancel:0,close:0,lookup:0,promptBytes:0};
     const store={async open(){},async close(){},async list(){return structuredClone([...memory.values()]);},
       async load(id){counts.loads++;return structuredClone(memory.get(id));},
       async commit(id,revision,state){if((memory.get(id)?.revision??null)!==revision)return {kind:'conflict'};
         counts.commits++;memory.set(id,structuredClone(state));return {kind:'committed'};}};
     const fx=fixture.setup({store,maxInvocations:20,maxConcurrentInvocations:4,idPrefix:'comparison-',
       capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
       async lookupStatus(){counts.lookup++;},open(){counts.open++;},cancel(){counts.cancel++;},close(){counts.close++;},
       respond(i){counts.invoke++;counts.promptBytes+=Buffer.byteLength(renderer.renderInvocationPrompt(i,'matched fixture'));
         return i.kind==='delegate'?{dispatchCertainty:'sent',outcome:core.outcome(i.attemptId)}:fixture.final(i);}});
     try{
       const start=performance.now();
       const task=initial?await fx.api.resume(initial.operationId):await fx.api.submit(core.request());
       const state=await task.completion;
       assert.equal(state.status,'finished');
       if(initial){
         assert.deepEqual(state.events.slice(0,initial.events.length),initial.events);
         assert.equal(state.attempts.find(a=>a.attemptId==='withdrawn-attempt').outcome.effect,'unknown');
         assert.ok(!fx.invocations.some(i=>i.actionId==='withdrawn'));
         if(label!=='B'){assert.equal(state.assessment.answer,'Accepted before crash');assert.equal(counts.invoke,0);}
         if(label==='R')assert.equal(counts.lookup,0);
       }else assert.equal(counts.invoke,1);
       results.push({label,sha,mode,...counts,ms:elapsed(start)});
     }finally{await fx.api.close();}
   }
   for(const {rounds,serialized} of history){
     const state=decode(serialized);let accesses=0;
     const events=new Proxy(state.events,{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))accesses++;return Reflect.get(target,key,receiver);}});
     const start=performance.now();
     for(let i=0;i<100;i++)operation.acceptedWorkerAllowed({...state,events},'missing');
     const withdrawalMs=elapsed(start),withdrawalAccesses=accesses;
     accesses=0;
     const check=preflight.bindControllerPreflight({requestId:state.request.requestId,events,observations:[],profileId:'primary',isActive:()=>true});
     const indexedAccesses=accesses;
     const checkStart=performance.now();for(let i=0;i<500;i++)check(core.decision({additions:[action('probe')],finalAssessment:undefined}));
     const preflightMs=elapsed(checkStart);
     const context=handoff.handoffContext(state,['request-1'],32768);
     results.push({label,sha,mode:'history',rounds,events:state.events.length,withdrawalAccesses,withdrawalMs,
       indexedAccesses,repeatPreflightAccesses:accesses-indexedAccesses,preflightMs,
       workerContextBytes:Buffer.byteLength(JSON.stringify(context))});
   }
 }
 const direct=results.filter(row=>row.mode==='direct');
 assert.equal(new Set(direct.map(row=>row.commits)).size,1);
 assert.equal(new Set(direct.map(row=>row.invoke)).size,1);
 console.log('C33R1_COMPARISON '+JSON.stringify({node:process.version,scope:'matched reducer prefixes, actual resume and provider port; isolated event reads, not full runtime scans',results}));
});
