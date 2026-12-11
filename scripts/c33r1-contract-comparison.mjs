import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,symlink,readFile,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withOwnedRun,root} from './owned-run.mjs';

// Matched synthetic inputs, actual historical reducers and current ports.
// Counts describe this fixture, not model latency, billing or all allocations.
const versions=[['B','1772c804c4e8cfc8c2157054b2b9c7f194ef1141'],
 ['C','6ba737338cb01ee99c98942684850e0fbcea3c28'],
 ['R1','6b4fb884dc512b2abbba37abbf8cd21ce6b07e82'],
 ['R2','f48d79fd8320c87b669a6025b65cf6577c78be96'],
 ['R2.1','36f19ff938bb5d41af7fd916f22079f3ff2a7b3a'],
 ['R2.2','7e208a1b29e3ec1178e2c51c3eb2363a85db9090'],
 ['R2.3','685ec4e69dbeb16b0306513a639b851f9e2db8e3'],
 ['R3',execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()]];
const at=(dir,path)=>import(pathToFileURL(join(dir,path)).href);
const profile={profileId:'primary',providerId:'fixture',model:'fake'};
const action=id=>({kind:'delegate',actionId:id,profileId:'primary',objective:id,expectedResult:'Result',contextRefs:['request-1'],dependsOn:[]});
const route={...profile,configurationRef:'test-config'};
const elapsed=start=>Math.round((performance.now()-start)*1000)/1000;

await withOwnedRun('C33R1-comparison',async directory=>{
 const builds=[];
 for(const [label,sha] of versions){
   const source=label==='R3'?root:join(directory,label);
   if(label!=='R3'){
     await mkdir(source);
     execFileSync('tar',['-xf','-','-C',source],{input:execFileSync('git',['archive',sha],{maxBuffer:32*1024*1024})});
     await symlink(resolve(root,'node_modules'),join(source,'node_modules'),'dir');
   }
   for(const lock of ['package-lock.json','flake.lock'])
     assert.deepEqual(await readFile(join(source,lock)),await readFile(join(root,lock)));
   builds.push({label,sha,source,fixture:await at(source,'tests/fixtures/application.js'),
    core:await at(source,'tests/fixtures/core.js'),operation:await at(source,'src/core/operation.js'),
    snapshot:await at(source,'src/core/snapshot.js'),handoff:await at(source,'src/application/handoff.js'),
    preflight:await at(source,'src/application/controller-preflight.js'),renderer:await at(source,'src/adapters/invocation-prompt.js')});
 }
 // The exact R2.1 implementation is tested with the same current real
 // restart fixtures, without rewriting the checkout or production history.
 // Both baseline failures must be the actual invocation assertion, not a
 // fixture error, crash-boundary mismatch, or timeout.
 const restartBaseline=builds.find(build=>build.label==='R2.1').source;
 for(const file of ['tests/integration/resume.test.js','tests/fixtures/historical-action-crash.js'])
   await copyFile(join(root,file),join(restartBaseline,file));
 let red;
 try{execFileSync(process.execPath,['--test','--test-reporter=spec','--test-name-pattern=C33-R2.2','tests/integration/resume.test.js'],
   {cwd:restartBaseline,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});}
 catch(error){red=error;}
 assert.equal(red?.status,1,'expected baseline test failures, not an infrastructure error');
 const redLog=red.stdout+'\n'+red.stderr;
 assert.match(redLog,/C33-R2.2 T01 reserved historical Action survives process restart/);
 assert.match(redLog,/C33-R2.2 T02 earlier historical selection survives process restart/);
 assert.match(redLog,/ℹ fail 2/);
 assert.match(redLog,/ℹ pass 0/);
 assert.equal((redLog.match(/AssertionError \[ERR_ASSERTION\]: only explicitly reselected historical work must reach ProviderPort\.invoke/g)??[]).length,2,redLog);
 console.log('C33R22_RESTART_BASELINE_RED '+redLog);
 // Replay the exact corrected R3 tests on archived R2.3 production source.
 // Require contract failures, not fixture normalization or infrastructure.
 const parityBaseline=builds.find(build=>build.label==='R2.3').source;
 for(const file of ['tests/integration/resume.test.js','tests/fixtures/historical-action-crash.js'])
   await copyFile(join(root,file),join(parityBaseline,file));
 let parityRed;
 try{execFileSync(process.execPath,['--test','--test-reporter=spec','--test-name-pattern=^C33-R3 (?:(selection|withdrawal|conflict) (ordinary execution|lost ACK recovery)|terminal predecessor (provider failure|catalog rejection) after restart),'tests/integration/resume.test.js'],
   {cwd:parityBaseline,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});}
 catch(error){parityRed=error;}
 assert.equal(parityRed?.status,1,'expected R3 baseline contract failures');
 const parityLog=parityRed.stdout+'\n'+parityRed.stderr;
 assert.match(parityLog,/ℹ fail 4/);
 assert.match(parityLog,/ℹ pass 4/);
 for(const name of ['selection ordinary execution','withdrawal lost ACK recovery','conflict lost ACK recovery','terminal predecessor catalog rejection after restart'])
   assert.ok(parityLog.includes('✖ C33-R3 '+name),parityLog);
 assert.equal((parityLog.match(/AssertionError \[ERR_ASSERTION\]: only applicable selected work may invoke/g)??[]).length,2,parityLog);
 assert.match(parityLog,/AssertionError \[ERR_ASSERTION\]: dependent must invoke after confirmed terminal predecessor failure/);
 assert.match(parityLog,/actual: 'waiting'/);
 console.log('C33R3_BASELINE_RED '+parityLog);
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
 // Use only snapshots generated by the baseline reducer. A current
 // eligibility probe must reach the withdrawal predicate, not short-circuit
 // on an absent admission. The reservation and dispatch probes below use
 // a genuinely admitted, not-yet-attempted Action.
 function extended(serialized,mode){
   const decoded=baseline.snapshot.decodeSnapshot(serialized);
   assert.equal(decoded.kind,'accepted');
   let state=decoded.value,n=0;
   const apply=event=>{const r=baseline.operation.applyEvent(state,{eventId:'extra-'+ ++n,operationId:state.operationId,receivedAt:10000+n,...event});
     assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;};
   const controller=id=>{apply({kind:'attempt.reserved',attemptId:id,actionId:id,reasoningDecisionId:baseline.operation.pendingControllerReasoning(state)?.decisionId});
     apply({kind:'attempt.dispatched',attemptId:id,route});};
   const complete=id=>apply({kind:'attempt.outcome',outcome:outcome(id),dispatchCertainty:'sent'});
   controller('extra-controller');complete('extra-controller');
   const additions=mode==='boundary'?['active','late',...Array.from({length:64},(_,i)=>'large-'+i)].map(action):
     ['closed','unseen'].map(action);
   apply({kind:'controller.responded',attemptId:'extra-controller',decision:decision({decisionId:'extra-admit',operationId:state.operationId,
     contextCursor:state.revision,finalAssessment:undefined,additions,nextController:{continue:true}}),
     admissions:additions.map(action=>({kind:'accepted',action}))});
   if(mode==='boundary'){
     apply({kind:'attempt.reserved',attemptId:'late-attempt',actionId:'late'});
     controller('extra-withdraw');complete('extra-withdraw');
     const cancellations=additions.slice(1).map(a=>a.actionId);
     apply({kind:'controller.responded',attemptId:'extra-withdraw',decision:decision({decisionId:'extra-cancel',operationId:state.operationId,
       contextCursor:state.revision,finalAssessment:undefined,cancellations,nextController:{continue:true}}),admissions:[]});
     // The old baseline also knows the technical record; use it for the
     // matched eligible/withdrawn probes and isolate the accepted-decision gap
     // in a second prefix without this record.
     const gap=baseline.snapshot.encodeSnapshot(state);
     for(const id of cancellations)apply({kind:'action.cancelled',actionId:id,source:'superseded'});
     const settled=baseline.snapshot.encodeSnapshot(state);
     apply({kind:'attempt.reserved',attemptId:'active-attempt',actionId:'active'});
     return {gap,settled,reserved:baseline.snapshot.encodeSnapshot(state)};
   }
   apply({kind:'action.rejected',actionId:'closed',code:'CAPABILITY_UNAVAILABLE',resource:'fixture'});
   apply({kind:'attempt.reserved',attemptId:'unseen-attempt',actionId:'unseen'});
   apply({kind:'attempt.dispatched',attemptId:'unseen-attempt',route});
   controller('extra-final');
   const contextCursor=state.revision;
   complete('unseen-attempt');complete('extra-final');
   apply({kind:'controller.responded',attemptId:'extra-final',decision:decision({decisionId:'extra-final-decision',operationId:state.operationId,
     contextCursor,finalAssessment:{...decision().finalAssessment,answer:'Final after closed Action'},
     waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:'unseen'}]}}),admissions:[]});
   return baseline.snapshot.encodeSnapshot(state);
 }
 const boundaries=history.map(({rounds,serialized})=>({rounds,...extended(serialized,'boundary')}));
 const waitHistory=history.map(({rounds,serialized})=>({rounds,serialized:extended(serialized,'wait')}));
 // Match the restart boundary proven by the real child-process integration
 // fixture, at two history lengths. This reducer fixture is only a counter
 // probe; it does not replace the real restart proof.
 function reselected(serialized,rounds,predecessor=false){
   const {value}=baseline.snapshot.decodeSnapshot(serialized);
   let state=value,n=0;
   const apply=event=>{const r=baseline.operation.applyEvent(state,{eventId:'reselect-'+ ++n,operationId:state.operationId,receivedAt:20000+n,...event});
     assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;};
   const controller=id=>{
     apply({kind:'attempt.reserved',attemptId:id,actionId:id,reasoningDecisionId:baseline.operation.pendingControllerReasoning(state)?.decisionId});
     apply({kind:'attempt.dispatched',attemptId:id,route});
     apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome(id)});
   };
   const admitted=(predecessor?['gate','historical','untouched']:['historical','untouched']).map(id=>({...action(id),dependsOn:[{actionId:'w-'+(rounds-1),kind:'after_model_acceptance'},...(predecessor&&id==='historical'?[{actionId:'gate',kind:'after_terminal'}]:[])]}));
   controller('historical-admit');
   apply({kind:'controller.responded',attemptId:'historical-admit',decision:decision({decisionId:'historical-admission',operationId:state.operationId,
     contextCursor:state.revision,finalAssessment:undefined,additions:admitted,nextController:{continue:true}}),
     admissions:admitted.map(action=>({kind:'accepted',action}))});
   for(const a of admitted)apply({kind:'action.deferred',actionId:a.actionId,code:'INVALID_PROPOSAL',resource:'w-'+(rounds-1)});
   controller('historical-finish');
   const final=decision({decisionId:'historical-final',operationId:state.operationId,contextCursor:state.revision});
   apply({kind:'controller.responded',attemptId:'historical-finish',decision:final,admissions:[]});
   apply({kind:'operation.finished',assessment:final.finalAssessment});
   apply({kind:'operation.continued',input:{requestId:'historical-follow',text:'Continue'}});
   controller('historical-select');
   apply({kind:'controller.responded',attemptId:'historical-select',decision:decision({decisionId:'historical-reselect',operationId:state.operationId,
     contextCursor:state.revision,finalAssessment:undefined,acceptedActionIds:['w-'+(rounds-1)],
     waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'historical'}]}}),admissions:[]});
   apply({kind:'attempt.reserved',attemptId:predecessor?'gate-attempt':'historical-attempt',actionId:predecessor?'gate':'historical'});
   return baseline.snapshot.encodeSnapshot(state);
 }
 const reselectedHistory=history.filter(row=>row.rounds!==16).map(row=>({rounds:row.rounds,serialized:reselected(row.serialized,row.rounds)}));
 const predecessorHistory=history.filter(row=>row.rounds!==16).map(row=>({rounds:row.rounds,serialized:reselected(row.serialized,row.rounds,true)}));
 const results=[];
 for(const build of builds){
   const {label,sha,fixture,core,operation,snapshot,handoff,preflight,renderer}=build;
   const decode=serialized=>{const decoded=snapshot.decodeSnapshot(serialized);assert.equal(decoded.kind,'accepted',JSON.stringify(decoded));return decoded.value??decoded.state??decoded.snapshot;};
   const historicalState=decode(historical);
   for(const scenario of [{mode:'direct'},{mode:'historical-recovery',initial:historicalState},
     ...waitHistory.map(row=>({mode:'final-wait-closed',rounds:row.rounds,initial:decode(row.serialized)})),
     ...(['R2.1','R2.2','R2.3','R3'].includes(label)?reselectedHistory.map(row=>({mode:'historical-reselection',rounds:row.rounds,initial:decode(row.serialized)})):[]),
     ...(['R2.2','R2.3','R3'].includes(label)?predecessorHistory.map(row=>({mode:'reserved-predecessor',rounds:row.rounds,initial:decode(row.serialized)})):[])]){
     const {mode,initial,rounds}=scenario;
     const memory=new Map(initial?[[initial.operationId,initial]]:[]);
     const counts={loads:0,commits:0,open:0,invoke:0,cancel:0,close:0,lookup:0,promptBytes:0,loadedEventReads:0};
     const store={async open(){},async close(){},async list(){return structuredClone([...memory.values()]);},
       async load(id){
         counts.loads++;
         const value=structuredClone(memory.get(id));
         if(value&&['final-wait-closed','historical-reselection','reserved-predecessor'].includes(mode))for(let i=0;i<value.events.length;i++){
           const event=value.events[i];
           Object.defineProperty(value.events,i,{enumerable:true,configurable:true,get(){counts.loadedEventReads++;return event;}});
         }
         return value;
       },
       async commit(id,revision,state){if((memory.get(id)?.revision??null)!==revision)return {kind:'conflict'};
         counts.commits++;memory.set(id,structuredClone(state));return {kind:'committed'};}};
     const fx=fixture.setup({store,maxInvocations:initial?.limits.maxInvocations??20,maxConcurrentInvocations:4,idPrefix:'comparison-',
       capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
       async lookupStatus(){counts.lookup++;},open(){counts.open++;},cancel(){counts.cancel++;},close(){counts.close++;},
       respond(i){counts.invoke++;counts.promptBytes+=Buffer.byteLength(renderer.renderInvocationPrompt(i,'matched fixture'));
         return i.kind==='delegate'?{dispatchCertainty:'sent',outcome:core.outcome(i.attemptId)}:fixture.final(i);}});
     try{
       const start=performance.now();
       const task=initial?await fx.api.resume(initial.operationId):await fx.api.submit(core.request());
       const state=await task.completion;
       const measured={...counts};
       assert.equal(state.status,'finished');
       if(initial)assert.deepEqual(state.events.slice(0,initial.events.length),initial.events);
       if(mode==='historical-recovery'){
         assert.equal(state.attempts.find(a=>a.attemptId==='withdrawn-attempt').outcome.effect,'unknown');
         assert.ok(!fx.invocations.some(i=>i.actionId==='withdrawn'));
         if(label!=='B'){assert.equal(state.assessment.answer,'Accepted before crash');assert.equal(counts.invoke,0);}
         if(['R1','R2','R2.1','R2.2','R2.3','R3'].includes(label))assert.equal(counts.lookup,0);
       }else if(mode==='final-wait-closed'){
         if(['R2','R2.1','R2.2','R2.3','R3'].includes(label)){assert.equal(state.assessment.answer,'Final after closed Action');assert.equal(counts.invoke,0);assert.equal(counts.lookup,0);}
         else assert.equal(counts.invoke,1);
       }else if(mode==='historical-reselection'){
         const attempts=state.attempts.filter(a=>a.actionId==='historical');
         assert.equal(attempts.length,1);assert.equal(attempts[0].attemptId,'historical-attempt');
         assert.ok(!state.attempts.some(a=>a.actionId==='untouched'));
         const workers=fx.invocations.filter(i=>i.kind==='delegate');
         assert.deepEqual(workers.map(i=>i.attemptId),label==='R2.1'?[]:['historical-attempt']);
         assert.equal(attempts[0].outcome.terminal,label==='R2.1'?'failed':'completed');
         assert.equal(attempts[0].dispatchCertainty,label==='R2.1'?'not_sent':'sent');
         assert.equal(attempts[0].outcome.effect,'none');
         if(label==='R2.1')assert.equal(attempts[0].outcome.diagnostics[0].code,'PROVIDER_DISCONNECTED');
         assert.equal(counts.invoke,label==='R2.1'?1:2);
         assert.equal(counts.lookup,0);
       }else if(mode==='reserved-predecessor'){
         const gate=state.attempts.filter(a=>a.actionId==='gate');
         assert.equal(gate.length,1);assert.equal(gate[0].attemptId,'gate-attempt');
         assert.equal(gate[0].outcome.terminal,['R2.3','R3'].includes(label)?'completed':'failed');
         assert.equal(gate[0].dispatchCertainty,['R2.3','R3'].includes(label)?'sent':'not_sent');
         if(label==='R2.2')assert.equal(gate[0].outcome.diagnostics[0].code,'PROVIDER_DISCONNECTED');
         assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['R2.3','R3'].includes(label)?['gate','historical']:['historical']);
         assert.equal(state.attempts.filter(a=>a.actionId==='historical').length,1);
         assert.ok(!state.attempts.some(a=>a.actionId==='untouched'));
         assert.equal(counts.invoke,['R2.3','R3'].includes(label)?3:2);assert.equal(counts.lookup,0);
         assert.equal(state.attempts.length,initial.attempts.length+2);
       }else assert.equal(counts.invoke,1);
       results.push({label,sha,mode,rounds,...measured,ms:elapsed(start)});
     }finally{await fx.api.close();}
   }
   for(const {rounds,serialized} of history){
     const state=decode(serialized);let accesses=0;
     const events=new Proxy(state.events,{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))accesses++;return Reflect.get(target,key,receiver);}});
     const start=performance.now();
     for(let i=0;i<100;i++)operation.acceptedWorkerAllowed({...state,events},'missing');
     const negativeAdmissionMs=elapsed(start),negativeAdmissionAccesses=accesses;
     accesses=0;
     const check=preflight.bindControllerPreflight({requestId:state.request.requestId,events,observations:[],profileId:'primary',isActive:()=>true});
     const indexedAccesses=accesses;
     const checkStart=performance.now();for(let i=0;i<500;i++)check(core.decision({additions:[action('probe')],finalAssessment:undefined}));
     const preflightMs=elapsed(checkStart);
     const context=handoff.handoffContext(state,['request-1'],32768);
     results.push({label,sha,mode:'history',rounds,events:state.events.length,negativeAdmissionAccesses,negativeAdmissionMs,
       indexedAccesses,repeatPreflightAccesses:accesses-indexedAccesses,preflightMs,
       workerContextBytes:Buffer.byteLength(JSON.stringify(context))});
   }
   for(const row of boundaries){
     const settled=decode(row.settled),gap=decode(row.gap),reserved=decode(row.reserved);
     for(const [name,state,id,expected] of [
       ['active',settled,'active',true],
       ['early-cancelled',settled,'w-0',row.rounds===1],
       ['late-cancelled',settled,'late',false],
       ['large-set-gap',gap,'large-63',label==='B']
     ]){
       let accesses=0,membershipChecks=0,membershipReads=0;
       const events=new Proxy(state.events,{get(target,key,receiver){
         if(typeof key==='string'&&/^\d+$/.test(key)){
           accesses++;
           const event=target[key];
           if(event.kind==='controller.responded'){
             const cancellations=new Proxy(event.decision.cancellations,{get(ids,prop,recv){
               if(prop==='includes')membershipChecks++;
               if(typeof prop==='string'&&/^\d+$/.test(prop))membershipReads++;
               return Reflect.get(ids,prop,recv);
             }});
             return {...event,decision:{...event.decision,cancellations}};
           }
           return event;
         }
         return Reflect.get(target,key,receiver);
       }});
       for(let i=0;i<100;i++)assert.equal(operation.acceptedWorkerAllowed({...state,events},id),expected);
       results.push({label,sha,mode:'withdrawal',rounds:row.rounds,probe:name,expected,events:state.events.length,accesses,membershipChecks,membershipReads});
     }
     for(const [name,state,event] of [
       ['reserve-active',settled,{kind:'attempt.reserved',attemptId:'probe-attempt',actionId:'active'}],
       ['dispatch-active',reserved,{kind:'attempt.dispatched',attemptId:'active-attempt',route}],
       ['reserve-withdrawn-gap',gap,{kind:'attempt.reserved',attemptId:'probe-attempt',actionId:'large-63'}],
       ['dispatch-withdrawn-gap',gap,{kind:'attempt.dispatched',attemptId:'late-attempt',route}]
     ]){
       let accesses=0;
       const events=new Proxy(state.events,{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))accesses++;return Reflect.get(target,key,receiver);}});
       const expected=name.endsWith('withdrawn-gap')&&label!=='B'?'rejected':'applied';
       const result=operation.applyEvent({...state,events},{...event,eventId:'probe-event',operationId:state.operationId,receivedAt:20000});
       assert.equal(result.kind,expected,JSON.stringify(result.reason));
       if(expected==='applied'||label!=='B')assert.ok(accesses>0,name+' did not measure event reads');
       results.push({label,sha,mode:'execution-boundary',rounds:row.rounds,probe:name,expected,events:state.events.length,accesses});
     }
   }
 }
 const direct=results.filter(row=>row.mode==='direct');
 assert.equal(new Set(direct.map(row=>row.commits)).size,1);
 assert.equal(new Set(direct.map(row=>row.invoke)).size,1);
 // Compare deterministic work counts, not noisy wall-clock timing.
 for(const current of results.filter(row=>row.label==='R2.1'&&['direct','historical-recovery','final-wait-closed'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 for(const current of results.filter(row=>row.label==='R2.2'&&['direct','historical-recovery','final-wait-closed'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2.1'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 for(const current of results.filter(row=>row.label==='R2.3'&&['direct','historical-recovery','final-wait-closed','historical-reselection'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2.2'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 // Match unchanged technical paths against the exact R2.3 checkpoint.
 for(const current of results.filter(row=>row.label==='R3'&&['direct','historical-recovery','final-wait-closed','historical-reselection','reserved-predecessor'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2.3'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 console.log('C33R3_COMPARISON '+JSON.stringify({node:process.version,scope:'matched reducer prefixes, actual resume and provider port, admitted withdrawal and actual reducer boundary probes; event reads include reducer copy, not full runtime scans',results}));
});
,'tests/integration/resume.test.js'],
   {cwd:parityBaseline,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});}
 catch(error){parityRed=error;}
 assert.equal(parityRed?.status,1,'expected R3 baseline contract failures');
 const parityLog=parityRed.stdout+'\n'+parityRed.stderr;
 assert.match(parityLog,/ℹ fail 4/);
 assert.match(parityLog,/ℹ pass 4/);
 for(const name of ['selection ordinary execution','withdrawal lost ACK recovery','conflict lost ACK recovery','terminal predecessor catalog rejection after restart'])
   assert.ok(parityLog.includes('✖ C33-R3 '+name),parityLog);
 assert.equal((parityLog.match(/AssertionError \[ERR_ASSERTION\]: only applicable selected work may invoke/g)??[]).length,2,parityLog);
 assert.match(parityLog,/AssertionError \[ERR_ASSERTION\]: dependent must invoke after confirmed terminal predecessor failure/);
 assert.match(parityLog,/actual: 'waiting'/);
 console.log('C33R3_BASELINE_RED '+parityLog);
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
 // Use only snapshots generated by the baseline reducer. A current
 // eligibility probe must reach the withdrawal predicate, not short-circuit
 // on an absent admission. The reservation and dispatch probes below use
 // a genuinely admitted, not-yet-attempted Action.
 function extended(serialized,mode){
   const decoded=baseline.snapshot.decodeSnapshot(serialized);
   assert.equal(decoded.kind,'accepted');
   let state=decoded.value,n=0;
   const apply=event=>{const r=baseline.operation.applyEvent(state,{eventId:'extra-'+ ++n,operationId:state.operationId,receivedAt:10000+n,...event});
     assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;};
   const controller=id=>{apply({kind:'attempt.reserved',attemptId:id,actionId:id,reasoningDecisionId:baseline.operation.pendingControllerReasoning(state)?.decisionId});
     apply({kind:'attempt.dispatched',attemptId:id,route});};
   const complete=id=>apply({kind:'attempt.outcome',outcome:outcome(id),dispatchCertainty:'sent'});
   controller('extra-controller');complete('extra-controller');
   const additions=mode==='boundary'?['active','late',...Array.from({length:64},(_,i)=>'large-'+i)].map(action):
     ['closed','unseen'].map(action);
   apply({kind:'controller.responded',attemptId:'extra-controller',decision:decision({decisionId:'extra-admit',operationId:state.operationId,
     contextCursor:state.revision,finalAssessment:undefined,additions,nextController:{continue:true}}),
     admissions:additions.map(action=>({kind:'accepted',action}))});
   if(mode==='boundary'){
     apply({kind:'attempt.reserved',attemptId:'late-attempt',actionId:'late'});
     controller('extra-withdraw');complete('extra-withdraw');
     const cancellations=additions.slice(1).map(a=>a.actionId);
     apply({kind:'controller.responded',attemptId:'extra-withdraw',decision:decision({decisionId:'extra-cancel',operationId:state.operationId,
       contextCursor:state.revision,finalAssessment:undefined,cancellations,nextController:{continue:true}}),admissions:[]});
     // The old baseline also knows the technical record; use it for the
     // matched eligible/withdrawn probes and isolate the accepted-decision gap
     // in a second prefix without this record.
     const gap=baseline.snapshot.encodeSnapshot(state);
     for(const id of cancellations)apply({kind:'action.cancelled',actionId:id,source:'superseded'});
     const settled=baseline.snapshot.encodeSnapshot(state);
     apply({kind:'attempt.reserved',attemptId:'active-attempt',actionId:'active'});
     return {gap,settled,reserved:baseline.snapshot.encodeSnapshot(state)};
   }
   apply({kind:'action.rejected',actionId:'closed',code:'CAPABILITY_UNAVAILABLE',resource:'fixture'});
   apply({kind:'attempt.reserved',attemptId:'unseen-attempt',actionId:'unseen'});
   apply({kind:'attempt.dispatched',attemptId:'unseen-attempt',route});
   controller('extra-final');
   const contextCursor=state.revision;
   complete('unseen-attempt');complete('extra-final');
   apply({kind:'controller.responded',attemptId:'extra-final',decision:decision({decisionId:'extra-final-decision',operationId:state.operationId,
     contextCursor,finalAssessment:{...decision().finalAssessment,answer:'Final after closed Action'},
     waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:'unseen'}]}}),admissions:[]});
   return baseline.snapshot.encodeSnapshot(state);
 }
 const boundaries=history.map(({rounds,serialized})=>({rounds,...extended(serialized,'boundary')}));
 const waitHistory=history.map(({rounds,serialized})=>({rounds,serialized:extended(serialized,'wait')}));
 // Match the restart boundary proven by the real child-process integration
 // fixture, at two history lengths. This reducer fixture is only a counter
 // probe; it does not replace the real restart proof.
 function reselected(serialized,rounds,predecessor=false){
   const {value}=baseline.snapshot.decodeSnapshot(serialized);
   let state=value,n=0;
   const apply=event=>{const r=baseline.operation.applyEvent(state,{eventId:'reselect-'+ ++n,operationId:state.operationId,receivedAt:20000+n,...event});
     assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;};
   const controller=id=>{
     apply({kind:'attempt.reserved',attemptId:id,actionId:id,reasoningDecisionId:baseline.operation.pendingControllerReasoning(state)?.decisionId});
     apply({kind:'attempt.dispatched',attemptId:id,route});
     apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome(id)});
   };
   const admitted=(predecessor?['gate','historical','untouched']:['historical','untouched']).map(id=>({...action(id),dependsOn:[{actionId:'w-'+(rounds-1),kind:'after_model_acceptance'},...(predecessor&&id==='historical'?[{actionId:'gate',kind:'after_terminal'}]:[])]}));
   controller('historical-admit');
   apply({kind:'controller.responded',attemptId:'historical-admit',decision:decision({decisionId:'historical-admission',operationId:state.operationId,
     contextCursor:state.revision,finalAssessment:undefined,additions:admitted,nextController:{continue:true}}),
     admissions:admitted.map(action=>({kind:'accepted',action}))});
   for(const a of admitted)apply({kind:'action.deferred',actionId:a.actionId,code:'INVALID_PROPOSAL',resource:'w-'+(rounds-1)});
   controller('historical-finish');
   const final=decision({decisionId:'historical-final',operationId:state.operationId,contextCursor:state.revision});
   apply({kind:'controller.responded',attemptId:'historical-finish',decision:final,admissions:[]});
   apply({kind:'operation.finished',assessment:final.finalAssessment});
   apply({kind:'operation.continued',input:{requestId:'historical-follow',text:'Continue'}});
   controller('historical-select');
   apply({kind:'controller.responded',attemptId:'historical-select',decision:decision({decisionId:'historical-reselect',operationId:state.operationId,
     contextCursor:state.revision,finalAssessment:undefined,acceptedActionIds:['w-'+(rounds-1)],
     waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'historical'}]}}),admissions:[]});
   apply({kind:'attempt.reserved',attemptId:predecessor?'gate-attempt':'historical-attempt',actionId:predecessor?'gate':'historical'});
   return baseline.snapshot.encodeSnapshot(state);
 }
 const reselectedHistory=history.filter(row=>row.rounds!==16).map(row=>({rounds:row.rounds,serialized:reselected(row.serialized,row.rounds)}));
 const predecessorHistory=history.filter(row=>row.rounds!==16).map(row=>({rounds:row.rounds,serialized:reselected(row.serialized,row.rounds,true)}));
 const results=[];
 for(const build of builds){
   const {label,sha,fixture,core,operation,snapshot,handoff,preflight,renderer}=build;
   const decode=serialized=>{const decoded=snapshot.decodeSnapshot(serialized);assert.equal(decoded.kind,'accepted',JSON.stringify(decoded));return decoded.value??decoded.state??decoded.snapshot;};
   const historicalState=decode(historical);
   for(const scenario of [{mode:'direct'},{mode:'historical-recovery',initial:historicalState},
     ...waitHistory.map(row=>({mode:'final-wait-closed',rounds:row.rounds,initial:decode(row.serialized)})),
     ...(['R2.1','R2.2','R2.3','R3'].includes(label)?reselectedHistory.map(row=>({mode:'historical-reselection',rounds:row.rounds,initial:decode(row.serialized)})):[]),
     ...(['R2.2','R2.3','R3'].includes(label)?predecessorHistory.map(row=>({mode:'reserved-predecessor',rounds:row.rounds,initial:decode(row.serialized)})):[])]){
     const {mode,initial,rounds}=scenario;
     const memory=new Map(initial?[[initial.operationId,initial]]:[]);
     const counts={loads:0,commits:0,open:0,invoke:0,cancel:0,close:0,lookup:0,promptBytes:0,loadedEventReads:0};
     const store={async open(){},async close(){},async list(){return structuredClone([...memory.values()]);},
       async load(id){
         counts.loads++;
         const value=structuredClone(memory.get(id));
         if(value&&['final-wait-closed','historical-reselection','reserved-predecessor'].includes(mode))for(let i=0;i<value.events.length;i++){
           const event=value.events[i];
           Object.defineProperty(value.events,i,{enumerable:true,configurable:true,get(){counts.loadedEventReads++;return event;}});
         }
         return value;
       },
       async commit(id,revision,state){if((memory.get(id)?.revision??null)!==revision)return {kind:'conflict'};
         counts.commits++;memory.set(id,structuredClone(state));return {kind:'committed'};}};
     const fx=fixture.setup({store,maxInvocations:initial?.limits.maxInvocations??20,maxConcurrentInvocations:4,idPrefix:'comparison-',
       capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
       async lookupStatus(){counts.lookup++;},open(){counts.open++;},cancel(){counts.cancel++;},close(){counts.close++;},
       respond(i){counts.invoke++;counts.promptBytes+=Buffer.byteLength(renderer.renderInvocationPrompt(i,'matched fixture'));
         return i.kind==='delegate'?{dispatchCertainty:'sent',outcome:core.outcome(i.attemptId)}:fixture.final(i);}});
     try{
       const start=performance.now();
       const task=initial?await fx.api.resume(initial.operationId):await fx.api.submit(core.request());
       const state=await task.completion;
       const measured={...counts};
       assert.equal(state.status,'finished');
       if(initial)assert.deepEqual(state.events.slice(0,initial.events.length),initial.events);
       if(mode==='historical-recovery'){
         assert.equal(state.attempts.find(a=>a.attemptId==='withdrawn-attempt').outcome.effect,'unknown');
         assert.ok(!fx.invocations.some(i=>i.actionId==='withdrawn'));
         if(label!=='B'){assert.equal(state.assessment.answer,'Accepted before crash');assert.equal(counts.invoke,0);}
         if(['R1','R2','R2.1','R2.2','R2.3','R3'].includes(label))assert.equal(counts.lookup,0);
       }else if(mode==='final-wait-closed'){
         if(['R2','R2.1','R2.2','R2.3','R3'].includes(label)){assert.equal(state.assessment.answer,'Final after closed Action');assert.equal(counts.invoke,0);assert.equal(counts.lookup,0);}
         else assert.equal(counts.invoke,1);
       }else if(mode==='historical-reselection'){
         const attempts=state.attempts.filter(a=>a.actionId==='historical');
         assert.equal(attempts.length,1);assert.equal(attempts[0].attemptId,'historical-attempt');
         assert.ok(!state.attempts.some(a=>a.actionId==='untouched'));
         const workers=fx.invocations.filter(i=>i.kind==='delegate');
         assert.deepEqual(workers.map(i=>i.attemptId),label==='R2.1'?[]:['historical-attempt']);
         assert.equal(attempts[0].outcome.terminal,label==='R2.1'?'failed':'completed');
         assert.equal(attempts[0].dispatchCertainty,label==='R2.1'?'not_sent':'sent');
         assert.equal(attempts[0].outcome.effect,'none');
         if(label==='R2.1')assert.equal(attempts[0].outcome.diagnostics[0].code,'PROVIDER_DISCONNECTED');
         assert.equal(counts.invoke,label==='R2.1'?1:2);
         assert.equal(counts.lookup,0);
       }else if(mode==='reserved-predecessor'){
         const gate=state.attempts.filter(a=>a.actionId==='gate');
         assert.equal(gate.length,1);assert.equal(gate[0].attemptId,'gate-attempt');
         assert.equal(gate[0].outcome.terminal,['R2.3','R3'].includes(label)?'completed':'failed');
         assert.equal(gate[0].dispatchCertainty,['R2.3','R3'].includes(label)?'sent':'not_sent');
         if(label==='R2.2')assert.equal(gate[0].outcome.diagnostics[0].code,'PROVIDER_DISCONNECTED');
         assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['R2.3','R3'].includes(label)?['gate','historical']:['historical']);
         assert.equal(state.attempts.filter(a=>a.actionId==='historical').length,1);
         assert.ok(!state.attempts.some(a=>a.actionId==='untouched'));
         assert.equal(counts.invoke,['R2.3','R3'].includes(label)?3:2);assert.equal(counts.lookup,0);
         assert.equal(state.attempts.length,initial.attempts.length+2);
       }else assert.equal(counts.invoke,1);
       results.push({label,sha,mode,rounds,...measured,ms:elapsed(start)});
     }finally{await fx.api.close();}
   }
   for(const {rounds,serialized} of history){
     const state=decode(serialized);let accesses=0;
     const events=new Proxy(state.events,{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))accesses++;return Reflect.get(target,key,receiver);}});
     const start=performance.now();
     for(let i=0;i<100;i++)operation.acceptedWorkerAllowed({...state,events},'missing');
     const negativeAdmissionMs=elapsed(start),negativeAdmissionAccesses=accesses;
     accesses=0;
     const check=preflight.bindControllerPreflight({requestId:state.request.requestId,events,observations:[],profileId:'primary',isActive:()=>true});
     const indexedAccesses=accesses;
     const checkStart=performance.now();for(let i=0;i<500;i++)check(core.decision({additions:[action('probe')],finalAssessment:undefined}));
     const preflightMs=elapsed(checkStart);
     const context=handoff.handoffContext(state,['request-1'],32768);
     results.push({label,sha,mode:'history',rounds,events:state.events.length,negativeAdmissionAccesses,negativeAdmissionMs,
       indexedAccesses,repeatPreflightAccesses:accesses-indexedAccesses,preflightMs,
       workerContextBytes:Buffer.byteLength(JSON.stringify(context))});
   }
   for(const row of boundaries){
     const settled=decode(row.settled),gap=decode(row.gap),reserved=decode(row.reserved);
     for(const [name,state,id,expected] of [
       ['active',settled,'active',true],
       ['early-cancelled',settled,'w-0',row.rounds===1],
       ['late-cancelled',settled,'late',false],
       ['large-set-gap',gap,'large-63',label==='B']
     ]){
       let accesses=0,membershipChecks=0,membershipReads=0;
       const events=new Proxy(state.events,{get(target,key,receiver){
         if(typeof key==='string'&&/^\d+$/.test(key)){
           accesses++;
           const event=target[key];
           if(event.kind==='controller.responded'){
             const cancellations=new Proxy(event.decision.cancellations,{get(ids,prop,recv){
               if(prop==='includes')membershipChecks++;
               if(typeof prop==='string'&&/^\d+$/.test(prop))membershipReads++;
               return Reflect.get(ids,prop,recv);
             }});
             return {...event,decision:{...event.decision,cancellations}};
           }
           return event;
         }
         return Reflect.get(target,key,receiver);
       }});
       for(let i=0;i<100;i++)assert.equal(operation.acceptedWorkerAllowed({...state,events},id),expected);
       results.push({label,sha,mode:'withdrawal',rounds:row.rounds,probe:name,expected,events:state.events.length,accesses,membershipChecks,membershipReads});
     }
     for(const [name,state,event] of [
       ['reserve-active',settled,{kind:'attempt.reserved',attemptId:'probe-attempt',actionId:'active'}],
       ['dispatch-active',reserved,{kind:'attempt.dispatched',attemptId:'active-attempt',route}],
       ['reserve-withdrawn-gap',gap,{kind:'attempt.reserved',attemptId:'probe-attempt',actionId:'large-63'}],
       ['dispatch-withdrawn-gap',gap,{kind:'attempt.dispatched',attemptId:'late-attempt',route}]
     ]){
       let accesses=0;
       const events=new Proxy(state.events,{get(target,key,receiver){if(typeof key==='string'&&/^\d+$/.test(key))accesses++;return Reflect.get(target,key,receiver);}});
       const expected=name.endsWith('withdrawn-gap')&&label!=='B'?'rejected':'applied';
       const result=operation.applyEvent({...state,events},{...event,eventId:'probe-event',operationId:state.operationId,receivedAt:20000});
       assert.equal(result.kind,expected,JSON.stringify(result.reason));
       if(expected==='applied'||label!=='B')assert.ok(accesses>0,name+' did not measure event reads');
       results.push({label,sha,mode:'execution-boundary',rounds:row.rounds,probe:name,expected,events:state.events.length,accesses});
     }
   }
 }
 const direct=results.filter(row=>row.mode==='direct');
 assert.equal(new Set(direct.map(row=>row.commits)).size,1);
 assert.equal(new Set(direct.map(row=>row.invoke)).size,1);
 // Compare deterministic work counts, not noisy wall-clock timing.
 for(const current of results.filter(row=>row.label==='R2.1'&&['direct','historical-recovery','final-wait-closed'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 for(const current of results.filter(row=>row.label==='R2.2'&&['direct','historical-recovery','final-wait-closed'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2.1'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 for(const current of results.filter(row=>row.label==='R2.3'&&['direct','historical-recovery','final-wait-closed','historical-reselection'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2.2'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 // Match unchanged technical paths against the exact R2.3 checkpoint.
 for(const current of results.filter(row=>row.label==='R3'&&['direct','historical-recovery','final-wait-closed','historical-reselection','reserved-predecessor'].includes(row.mode))){
   const prior=results.find(row=>row.label==='R2.3'&&row.mode===current.mode&&row.rounds===current.rounds);
   assert.ok(prior);
   for(const metric of ['loads','commits','open','invoke','cancel','close','lookup','promptBytes','loadedEventReads'])
     assert.equal(current[metric],prior[metric],current.mode+' '+metric);
 }
 console.log('C33R3_COMPARISON '+JSON.stringify({node:process.version,scope:'matched reducer prefixes, actual resume and provider port, admitted withdrawal and actual reducer boundary probes; event reads include reducer copy, not full runtime scans',results}));
});
