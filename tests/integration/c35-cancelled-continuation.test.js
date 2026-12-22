import assert from 'node:assert/strict';
import {test} from 'node:test';
import {admitActions} from '../../src/core/action-graph.js';
import {applyEvent,createOperation,acceptedWorkerAllowed,canPublishFindings,resourceSnapshot} from '../../src/core/operation.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {operationWorkMap,operationHistory} from '../../src/application/controller-context.js';
import {decision,request,outcome} from '../fixtures/core.js';
import {setup,final} from '../fixtures/application.js';

const route={configurationRef:'test-config',profileId:'primary',providerId:'fixture',model:'fake'};
const action={actionId:'old-work',kind:'delegate',roleId:'fixture-worker',profileId:'primary',objective:'Old work',expectedResult:'Report',contextRefs:[],dependsOn:[]};
test('C35: cancellation closes historical admitted work while continuation preserves original history',()=>{
  let state=createOperation('op-1',request(),'fixture-authority',{maxInvocations:12,maxConcurrentInvocations:4});
  let n=0;
  const event=data=>({...data,operationId:'op-1',eventId:'e-'+ ++n,receivedAt:n});
  const apply=data=>{const r=applyEvent(state,event(data));assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;};
  const deny=data=>assert.equal(applyEvent(state,event(data)).kind,'rejected');
  apply({kind:'attempt.reserved',attemptId:'c',actionId:'c'});
  apply({kind:'attempt.dispatched',attemptId:'c',route});
  apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome('c')});
  apply({kind:'controller.responded',attemptId:'c',decision:decision({finalAssessment:undefined,additions:[action],nextController:{continue:true}}),admissions:[{kind:'accepted',action}]});
  assert.equal(acceptedWorkerAllowed(state,action.actionId),true);
  apply({kind:'operation.cancelled',source:'client'});
  const stopped=state;
  const follow={kind:'operation.continued',input:{requestId:'next',text:'Unrelated task'},trusted:{authorityRef:'fixture-authority',configurationRef:'test-config',limits:state.limits}};
  const restored=decodeSnapshot(encodeSnapshot(state));assert.equal(restored.kind,'accepted');state=restored.value;
  apply(follow);
  assert.equal(state.status,'active');assert.equal(state.generation,1);assert.equal(state.cancellation,undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(state.events.slice(0,stopped.events.length))),JSON.parse(JSON.stringify(stopped.events)));
  assert.equal(resourceSnapshot(state).charged,1);
  assert.equal(acceptedWorkerAllowed(state,action.actionId),false);
  assert.equal(canPublishFindings(state,'c'),false);
  deny({kind:'attempt.reserved',attemptId:'old-worker',actionId:action.actionId});
  deny({kind:'controller.responded',attemptId:'c',decision:decision({decisionId:'late'})});
  assert.equal(operationWorkMap(state,operationHistory(state)).find(row=>row.actionId===action.actionId).status,'cancelled');
  const corrupted=JSON.parse(encodeSnapshot(state));
  const stale=event({kind:'attempt.reserved',actionId:action.actionId,attemptId:'stale'});
  corrupted.events.push(stale);corrupted.revision++;
  corrupted.attempts.push({actionId:action.actionId,attemptId:'stale',generation:1,status:'reserved',reservedAt:stale.receivedAt,dispatchCertainty:'not_sent'});
  assert.equal(decodeSnapshot(JSON.stringify(corrupted)).kind,'corrupt');
  apply({kind:'attempt.reserved',attemptId:'next-controller',actionId:'next-controller'});
  assert.equal(state.attempts.at(-1).generation,1);
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
});
test('C35: explicit new input after Stop uses the same Operation, with no replay on duplicate',{timeout:15000},async()=>{
  const ready=Promise.withResolvers();
  const env=setup({maxInvocations:8,async respond(inv,count){
    if(count===1){
      ready.resolve();
      await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
    }
    return final(inv);
  }});
  const first=await env.api.submit(request());await ready.promise;
  await env.api.cancel(first.operation.operationId,'client');
  const stopped=await first.completion;
  assert.equal(stopped.status,'cancelled');
  const input={requestId:'next',text:'New task in same Operation'};
  const resumed=await(await env.api.resume(stopped.operationId,input)).completion;
  assert.equal(resumed.status,'finished');assert.equal(resumed.operationId,stopped.operationId);
  assert.deepEqual(resumed.events.slice(0,stopped.events.length),stopped.events);
  assert.equal(env.invocations.length,2);
  assert.equal((await(await env.api.resume(stopped.operationId,input)).completion).operationId,stopped.operationId);
  assert.equal(env.invocations.length,2);
});

test('C35: stale pending cancelled generation cannot admit another input', {timeout:15000},async()=>{
  const ready=Promise.withResolvers();
  const env=setup({maxInvocations:6,async respond(inv,count){
    if(count===1){ready.resolve();await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));}
    return final(inv);
  }});
  try{
    const first=await env.api.submit(request());await ready.promise;
    await env.api.cancel(first.operation.operationId,'user');const stopped=await first.completion;
    const fresh={requestId:'fresh',text:'Fresh task'};
    const next=await(await env.api.resume(stopped.operationId,fresh,undefined,false,undefined,undefined,undefined,stopped.generation)).completion;
    assert.equal(next.status,'finished');
    await assert.rejects(env.api.resume(stopped.operationId,{requestId:'stale',text:'Stale task'},undefined,false,undefined,undefined,undefined,stopped.generation),e=>e.code==='STORE_CONFLICT');
    const replay=await env.api.resume(stopped.operationId,fresh,undefined,false,undefined,undefined,undefined,stopped.generation);
    assert.equal((await replay.completion).operationId,stopped.operationId);assert.equal(env.invocations.length,2);
  }finally{await env.api.close();}
});

test('C35-R1 new input is independent of closed-generation lookup, uncertainty remains exact',{timeout:15000},async()=>{
  const starts=[Promise.withResolvers(),Promise.withResolvers()];
  const lookupEntered=Promise.withResolvers(),lookupRelease=Promise.withResolvers();
  let lookups=0;
  const env=setup({maxInvocations:10,invocationTimeoutMs:null,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus(){lookups++;lookupEntered.resolve();await lookupRelease.promise;},
    async respond(inv,count){
      if(count<=2){
        starts[count-1].resolve();
        await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
        return {dispatchCertainty:'unknown',outcome:outcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
      }
      const facts=inv.context.find(i=>i.ref==='host:invocation-context').value;
      assert.equal(facts.unresolvedAttempts.length,2);
      assert.ok(facts.unresolvedAttempts.every(a=>a.effect==='unknown'&&a.statusLookup==='not_checked'));
      return final(inv);
    }});
  try{
    const first=await env.api.submit(request());await starts[0].promise;
    const id=first.operation.operationId;
    await env.api.cancel(id,'client');assert.equal((await first.completion).status,'cancelled');
    const second=await env.api.resume(id,{requestId:'second',text:'New unrelated task'});
    assert.equal(await Promise.race([starts[1].promise.then(()=> 'invoked'),lookupEntered.promise.then(()=> 'lookup')]),'invoked');
    await env.api.cancel(id,'shutdown');assert.equal((await second.completion).status,'cancelled');
    const third=await env.api.resume(id,{requestId:'third',text:'Continue'});
    assert.equal(await Promise.race([third.completion.then(()=> 'finished'),lookupEntered.promise.then(()=> 'lookup')]),'finished');
    assert.equal((await third.completion).status,'finished');
    const fourth=await(await env.api.resume(id,{requestId:'fourth',text:'Next'})).completion;
    assert.equal(fourth.status,'finished');assert.equal(lookups,0);
    assert.equal(env.invocations.length,4);assert.deepEqual(env.respondErrors,[]);
  }finally{lookupRelease.resolve();await env.api.close();}
});

for(const effect of ['none','confirmed'])test('C35-R1 explicit no-effect retry checks only its named predecessor: '+effect,{timeout:15000},async()=>{
  const held=Promise.withResolvers();
  const lookups=[];let firstAttempt;
  const env=setup({maxInvocations:8,maxConcurrentInvocations:2,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus(q){lookups.push(q.attemptId);return {dispatchCertainty:'sent',outcome:outcome(q.attemptId,{effect})};},
    async respond(inv,count){
      if(count===1){
        firstAttempt=inv.attemptId;held.resolve();
        await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
        return {dispatchCertainty:'unknown',outcome:outcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
      }
      if(inv.kind==='delegate')return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId)};
      if(count===2){
        assert.deepEqual(lookups,[]);
        return final(inv,{contextCursor:inv.context[1].value.contextCursor,finalAssessment:undefined,
          additions:[{...action,actionId:'retry',retryOf:firstAttempt,retryBasis:'no_effect'}],
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'retry'}]}});
      }
      return final(inv);
    }});
  try{
    const first=await env.api.submit(request());await held.promise;
    const id=first.operation.operationId;await env.api.cancel(id,'client');await first.completion;
    const finished=await(await env.api.resume(id,{requestId:'new',text:'Continue'})).completion;
    assert.equal(finished.status,'finished');assert.deepEqual(lookups,[firstAttempt]);
    assert.equal(finished.attempts.find(a=>a.attemptId===firstAttempt).outcome.effect,effect);
    assert.equal(env.invocations.filter(i=>i.actionId==='retry').length,effect==='none'?1:0);
    if(effect==='confirmed')assert.equal(finished.attempts.find(a=>a.actionId==='retry').outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
    assert.deepEqual(env.respondErrors,[]);
  }finally{await env.api.close();}
});

test('C35-R1 first cancellation provenance is stable across generations, rejection and reopen',()=>{
  let state=createOperation('op-1',request(),'fixture-authority',{maxInvocations:20,maxConcurrentInvocations:4});
  let n=0;
  function apply(data){const r=applyEvent(state,{...data,operationId:'op-1',eventId:'e-'+ ++n,receivedAt:n});assert.equal(r.kind,'applied',JSON.stringify(r.reason));state=r.state;}
  function admit(id,actions){
    apply({kind:'attempt.reserved',attemptId:id,actionId:id});
    apply({kind:'attempt.dispatched',attemptId:id,route});
    apply({kind:'attempt.outcome',dispatchCertainty:'sent',outcome:outcome(id)});
    apply({kind:'controller.responded',attemptId:id,decision:decision({decisionId:'d-'+id,finalAssessment:undefined,additions:actions,nextController:{continue:true}}),admissions:actions.map(action=>({kind:'accepted',action}))});
  }
  const actions=['old','rejected','explicit'].map(actionId=>({...action,actionId}));
  admit('first',actions);
  apply({kind:'action.rejected',actionId:'rejected',code:'CAPABILITY_UNAVAILABLE'});
  apply({kind:'action.cancelled',actionId:'explicit',source:'superseded'});
  apply({kind:'operation.cancelled',source:'client'});
  apply({kind:'operation.continued',input:{requestId:'new',text:'New'},trusted:{authorityRef:'fixture-authority',configurationRef:'test-config',limits:state.limits}});
  admit('second',[{...action,actionId:'later'}]);
  apply({kind:'operation.cancelled',source:'shutdown'});
  const restored=decodeSnapshot(encodeSnapshot(state));assert.equal(restored.kind,'accepted');
  const rows=operationWorkMap(restored.value,operationHistory(restored.value));
  assert.equal(rows.find(r=>r.actionId==='old').cancellation,'client');
  assert.equal(rows.find(r=>r.actionId==='later').cancellation,'shutdown');
  assert.equal(rows.find(r=>r.actionId==='explicit').cancellation,'superseded');
  assert.equal(rows.find(r=>r.actionId==='rejected').status,'rejected');
});

test('C35-R1 permanently withdrawn prerequisites reject their dependents but preserve independent admissions',()=>{
  const child=(actionId,dependency,kind='after_terminal')=>({...action,actionId,dependsOn:[{actionId:dependency,kind}]});
  const independent={...action,actionId:'independent'};
  const withdrawn=new Set([action.actionId]);
  const proposed=[child('first',action.actionId),child('second','first'),child('accepted-edge',action.actionId,'after_model_acceptance'),independent];
  const actual=admitActions([action],proposed,withdrawn);
  assert.deepEqual(actual.map(a=>a.kind),['rejected','rejected','rejected','accepted']);
  assert.ok(actual.slice(0,3).every(a=>a.reason==='unavailable_dependency'));
  assert.equal(actual[3].action.actionId,'independent');
  assert.equal(admitActions([action],[child('historical-result',action.actionId)])[0].kind,'accepted');
});

test('C35-R2.1 same-Decision cancellation rejects dependents of an unstarted predecessor and admits independent work',{timeout:15000},async()=>{
  const old={...action,actionId:'same-round-old'};
  const children=['after_terminal','after_model_acceptance'].map((kind,i)=>({...action,
    actionId:'same-round-child-'+i,dependsOn:[{actionId:old.actionId,kind}]}));
  const independent={...action,actionId:'same-round-independent'};
  let stage=0;
  const env=setup({maxInvocations:8,maxConcurrentInvocations:1,respond(inv,count){
    const host=inv.context.find(item=>item.ref==='host:invocation-context').value;
    if(count===1)return final(inv,{finalAssessment:undefined,additions:[old],nextController:{continue:true}});
    if(count===2)return final(inv,{finalAssessment:undefined,cancellations:[old.actionId],
      additions:[...children,independent],nextController:{continue:true}});
    if(count===3){assert.equal(host.contextCursor>0,true);stage++;}
    return final(inv);
  }});
  try{
    const state=await(await env.api.submit(request())).completion;
    assert.equal(state.status,'finished',env.respondErrors.map(String).join('\n'));
    const response=state.events.find(event=>event.kind==='controller.responded'&&event.decision.cancellations.includes(old.actionId));
    assert.ok(response);
    assert.deepEqual(response.admissions.map(item=>item.kind),['rejected','rejected','accepted']);
    assert.ok(response.admissions.slice(0,2).every(item=>item.reason==='unavailable_dependency'));
    assert.equal(response.admissions[2].action.actionId,independent.actionId);
    assert.equal(state.attempts.filter(item=>item.actionId===old.actionId).length,0);
    assert.equal(state.attempts.filter(item=>children.some(child=>child.actionId===item.actionId)).length,0);
    assert.ok(state.attempts.some(item=>item.actionId===independent.actionId));
    assert.equal(stage,1);
  }finally{await env.api.close();}
});

for(const mode of ['none-none','none-confirmed','failed-confirmed'])test('C35-R2 concurrent explicit scoped lookups: '+mode,{timeout:15000},async()=>{
  const start=Promise.withResolvers(),both=Promise.withResolvers(),releaseNone=Promise.withResolvers(),releaseOther=Promise.withResolvers(),
    noneCommit=Promise.withResolvers(),commitRelease=Promise.withResolvers(),independent=Promise.withResolvers();
  const records=new Map(),reports=[],invoked=[];
  let original,lookupCount=0,controller=0,otherReturned=false;
  const store={async open(){},async close(){},async list(){return structuredClone([...records.values()]);},async load(id){return structuredClone(records.get(id));},
    async commit(id,revision,next){
      if((records.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      const e=next.events.at(-1);
      if(e?.kind==='attempt.outcome'&&e.statusLookup){
        reports.push(e);
        if(e.outcome.effect==='none'&&reports.length===1){noneCommit.resolve();await commitRelease.promise;}
        if(mode==='failed-confirmed'&&e.outcome.effect==='confirmed')return {kind:'unavailable'};
      }
      records.set(id,structuredClone(next));return {kind:'committed'};
    }};
  const env=setup({store,maxInvocations:10,maxConcurrentInvocations:4,invocationTimeoutMs:null,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId}){
      assert.equal(attemptId,original);
      const n=++lookupCount;if(n===2)both.resolve();
      if(n===1)await releaseNone.promise;else{await releaseOther.promise;otherReturned=true;}
      return {dispatchCertainty:'sent',outcome:outcome(attemptId,{effect:n===1||mode==='none-none'?'none':'confirmed'})};
    },
    async respond(inv){
      if(inv.kind==='delegate'){
        invoked.push(inv.actionId);
        if(inv.actionId==='independent')independent.resolve();
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId)};
      }
      if(++controller===1){
        original=inv.attemptId;start.resolve();
        await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
        return {dispatchCertainty:'unknown',outcome:outcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
      }
      if(controller===2){
        assert.equal(lookupCount,0);
        const additions=['retry-a','retry-b'].map(actionId=>({...action,actionId,retryOf:original,retryBasis:'no_effect'}));
        additions.push({...action,actionId:'independent'});
        return final(inv,{contextCursor:inv.context[1].value.contextCursor,finalAssessment:undefined,additions,waitPolicy:{kind:'all_requested',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
      }
      return final(inv);
    }});
  try{
    const first=await env.api.submit(request());await start.promise;
    await env.api.cancel(first.operation.operationId,'client');await first.completion;
    const second=await env.api.resume(first.operation.operationId,{requestId:'retry-turn',text:'Continue'});
    await both.promise;await independent.promise;
    releaseNone.resolve();await noneCommit.promise;
    releaseOther.resolve();
    await new Promise(resolve=>setImmediate(resolve));assert.ok(otherReturned);
    commitRelease.resolve();
    if(mode==='failed-confirmed')await assert.rejects(second.completion,{code:'STORE_UNAVAILABLE'});
    const result=mode==='failed-confirmed'?await env.api.inspect(first.operation.operationId):await second.completion;
    if(mode!=='failed-confirmed')assert.equal(result.status,'finished');
    assert.equal(lookupCount,2);
    assert.equal(new Set(reports.map(e=>e.eventId)).size,2);assert.ok(reports.every(e=>e.outcome.attemptId===original));
    if(mode==='failed-confirmed'){const retries=reports.filter(e=>e.outcome.effect==='confirmed');assert.ok(retries.length>=2);assert.equal(new Set(retries.map(e=>e.eventId)).size,1);}else assert.equal(reports.length,2);
    assert.ok(invoked.includes('independent'));
    assert.equal(invoked.filter(id=>id.startsWith('retry-')).length,mode==='none-none'?2:0);
    if(mode!=='none-none')assert.ok(result.attempts.filter(a=>a.actionId.startsWith('retry-')).every(a=>a.dispatchCertainty==='not_sent'));
    if(mode==='failed-confirmed')assert.ok(!result.events.some(e=>e.kind==='attempt.outcome'&&e.statusLookup&&e.outcome.effect==='confirmed'));
    else assert.equal(result.events.filter(e=>e.kind==='attempt.outcome'&&e.statusLookup).length,2);
    assert.deepEqual(env.respondErrors,[]);
  }finally{releaseNone.resolve();releaseOther.resolve();commitRelease.resolve();await env.api.close();}
});

for(const mode of ['stop-held','deadline-held','stop-commit','revoked'])test('C35-R2 scoped lookup abort/authority boundary: '+mode,{timeout:15000},async()=>{
  const ready=Promise.withResolvers(),entered=Promise.withResolvers(),release=Promise.withResolvers(),
    commitEntered=Promise.withResolvers(),commitRelease=Promise.withResolvers();
  let original,lookupSignal,deadline,turn=0,lookups=0,revoked=false;
  const records=new Map();
  const store={async open(){},async close(){},async list(){return structuredClone([...records.values()]);},async load(id){return structuredClone(records.get(id));},
    async commit(id,revision,next){
      if((records.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      if(mode==='stop-commit'&&next.events.at(-1)?.statusLookup){commitEntered.resolve();await commitRelease.promise;}
      records.set(id,structuredClone(next));return {kind:'committed'};
    }};
  const env=setup({store,maxInvocations:10,maxConcurrentInvocations:2,invocationTimeoutMs:10000,
    schedule(ms,callback){if(ms===10000)deadline=callback;else if(ms===2000)queueMicrotask(callback);return()=>{};},
    authority:{reference:'fixture-authority',authorize(_ref,profile){return revoked&&profile==='worker'?'REVOKED':'ALLOWED';},authorizeOperationManagement(){return 'ALLOWED';}},
    extraCatalog:[{kind:'profile',value:{profileId:'worker',providerId:'fixture',model:'fake'}},
      {kind:'role',value:{id:'lookup-worker',instructions:'Run the approved lookup fixture.',preferredProfiles:['worker']}}],
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId,signal}){
      assert.equal(attemptId,original);lookups++;lookupSignal=signal;entered.resolve();
      await release.promise; // deliberately ignores the abort
      return {dispatchCertainty:'sent',outcome:outcome(attemptId,{effect:'none'})};
    },
    async respond(inv){
      if(inv.kind==='delegate')assert.fail('stale scoped lookup must not dispatch');
      if(++turn===1){
        original=inv.attemptId;ready.resolve();
        await new Promise(resolve=>inv.signal.aborted?resolve():inv.signal.addEventListener('abort',resolve,{once:true}));
        return {dispatchCertainty:'unknown',outcome:outcome(inv.attemptId,{terminal:'unknown',effect:'unknown'})};
      }
      if(turn===2){
        const retry={...action,roleId:'lookup-worker',profileId:'worker',actionId:'retry',retryOf:original,retryBasis:'no_effect'};
        return final(inv,{finalAssessment:undefined,additions:[retry],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'retry'}]}});
      }
      return final(inv);
    }});
  try{
    const first=await env.api.submit(request());await ready.promise;
    const id=first.operation.operationId;await env.api.cancel(id,'client');await first.completion;
    const second=await env.api.resume(id,{requestId:'retry-turn',text:'Retry explicitly'});
    await entered.promise;
    if(mode==='stop-held')await env.api.cancel(id,'client');
    if(mode==='deadline-held')deadline();
    if(mode==='revoked'){revoked=true;release.resolve();}
    if(mode==='stop-commit'){
      release.resolve();await commitEntered.promise;
      const cancelling=env.api.cancel(id,'client');
      commitRelease.resolve();await cancelling;
    }
    const result=await second.completion;
    assert.equal(result.status,mode.startsWith('stop')?'cancelled':'finished');
    assert.equal(lookups,1);
    assert.equal(env.invocations.filter(i=>i.kind==='delegate').length,0);
    assert.equal(result.attempts.find(a=>a.actionId==='retry').dispatchCertainty,'not_sent');
    if(mode.endsWith('held')){
      assert.ok(lookupSignal.aborted);
      assert.ok(!result.events.some(e=>e.kind==='attempt.outcome'&&e.statusLookup));
      assert.equal(result.attempts.find(a=>a.attemptId===original).outcome.effect,'unknown');
    }
    release.resolve();revoked=false;
    const third=await(await env.api.resume(id,{requestId:'next-turn',text:'Independent task'})).completion;
    assert.equal(third.status,'finished');assert.equal(lookups,1);
    assert.deepEqual(env.respondErrors,[]);
  }finally{release.resolve();commitRelease.resolve();await env.api.close();}
});

test('C35-R3 same-Decision cancellation cannot explicitly wait for a withdrawn unattempted Action',{timeout:15000},async()=>{
  const old={...action,actionId:'c35r3-withdrawn'};
  const env=setup({maxInvocations:6,maxConcurrentInvocations:1,respond(inv,count){
    if(count===1)return final(inv,{finalAssessment:undefined,additions:[old],nextController:{continue:true}});
    if(count===2)return final(inv,{finalAssessment:undefined,cancellations:[old.actionId],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:old.actionId}]}});
    return final(inv);
  }});
  try{
    const state=await(await env.api.submit(request())).completion;
    assert.equal(state.status,'finished');
    const invalid=state.events.find(e=>e.kind==='controller.invalid_proposal'&&
      e.reason?.path==='$.waitPolicy.targets');
    assert.ok(invalid,'withdrawn target must be rejected before admission, not silently awaited');
    const rejectedAt=state.events.indexOf(invalid);
    assert.equal(state.events.slice(0,rejectedAt).filter(e=>e.kind==='attempt.reserved'&&e.actionId===old.actionId).length,0);
    assert.deepEqual(env.respondErrors,[]);
  }finally{await env.api.close();}
});
