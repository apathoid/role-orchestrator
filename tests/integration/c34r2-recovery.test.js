import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request,outcome} from '../fixtures/core.js';
import {applyEvent,createOperation,noEffectRetryAllowed,resolveOutcome} from '../../src/core/operation.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';

function interruptedStore(){
  const states=new Map();
  let failWaiting=true;
  return {async open(){},async close(){},async list(){return structuredClone([...states.values()]);},
    async load(id){return structuredClone(states.get(id));},
    async commit(id,revision,next){
      if((states.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      if(failWaiting&&next.events.at(-1)?.kind==='operation.waiting'){failWaiting=false;return {kind:'unavailable'};}
      states.set(id,structuredClone(next));return {kind:'committed'};
    }};
}

for(const mode of ['question','technical'])test('C34R2 missing '+mode+' waiting transition recovers without new inference',async()=>{
  const store=interruptedStore();
  const fx=setup({store,maxInvocations:4,respond(inv,count){
    if(count!==1)return final(inv);
    if(mode==='question')return final(inv,{finalAssessment:undefined,clarification:{question:'Exact accepted question?'}});
    return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{terminal:'failed',effect:'possible',diagnostics:[{code:'PROVIDER_DISCONNECTED'}]})};
  }});
  try{
    const running=await fx.api.submit(request());
    await assert.rejects(running.completion);
    const before=await store.load(running.operation.operationId);
    assert.equal(before.status,'active');
    assert.equal(before.attempts.length,1);
    assert.equal(before.attempts[0].status,'terminal');
    const restored=await(await fx.api.resume(before.operationId)).completion;
    assert.equal(restored.status,'waiting');
    assert.equal(restored.waiting.kind,mode);
    assert.equal(fx.invocations.length,1);
    assert.deepEqual(restored.events.slice(0,before.events.length),before.events);
    if(mode==='question')assert.equal(restored.waiting.question,'Exact accepted question?');
    else{
      assert.equal(restored.waiting.reason.attemptId,before.attempts[0].attemptId);
      assert.equal(restored.waiting.reason.effect,'possible');
    }
    assert.equal(decodeSnapshot(encodeSnapshot(restored)).kind,'accepted');
    assert.deepEqual(fx.respondErrors,[]);
  }finally{await fx.api.close();}
});

test('C34R2 status lookup cannot overwrite confirmed effect with none',()=>{
  const prior={status:'terminal',attemptId:'a',actionId:'worker',generation:0,reservedAt:0,endedAt:1,
    dispatchCertainty:'sent',outcome:outcome('a',{terminal:'unknown',effect:'confirmed'})};
  const incoming={kind:'attempt.outcome',statusLookup:true,dispatchCertainty:'sent',
    outcome:outcome('a',{effect:'none'}),operationId:'op',eventId:'lookup',receivedAt:2};
  assert.equal(resolveOutcome(prior,incoming),undefined);
});

test('C34R2 status resolution fills terminal certainty but preserves confirmed effect, usage and outputs',()=>{
  const prior={status:'terminal',attemptId:'a',actionId:'worker',generation:0,reservedAt:0,endedAt:1,
    dispatchCertainty:'sent',outcome:outcome('a',{terminal:'unknown',effect:'confirmed',
      usage:{inputTokens:17,outputTokens:null,cost:null},outputRefs:[{ref:'earlier',kind:'output',source:'model_claim'}]})};
  const incoming={kind:'attempt.outcome',statusLookup:true,dispatchCertainty:'sent',
    outcome:outcome('a',{effect:'unknown',usage:{inputTokens:null,outputTokens:4,cost:null}}),
    operationId:'op',eventId:'lookup',receivedAt:2};
  const resolved=resolveOutcome(prior,incoming);
  assert.equal(resolved.outcome.terminal,'completed');
  assert.equal(resolved.outcome.effect,'confirmed');
  assert.equal(resolved.outcome.usage.inputTokens,17);
  assert.equal(resolved.outcome.usage.outputTokens,4);
  assert.deepEqual(resolved.outcome.outputRefs,prior.outcome.outputRefs);
});


const action=(id,extra={})=>({kind:'delegate',actionId:id,profileId:'primary',objective:id,expectedResult:'report',contextRefs:[],dependsOn:[],...extra});
const cursor=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
const propose=(inv,...actions)=>final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,additions:actions,
  waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});

test('C34R2 conflicting actual provider status lookup cannot authorize replay; independent work proceeds',async()=>{
  let original,turn=0,lookups=0;
  const effects=[];
  const fx=setup({maxInvocations:8,maxConcurrentInvocations:2,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId}){
      assert.equal(attemptId,original);lookups++;
      return {outcome:outcome(attemptId,{effect:'none'}),dispatchCertainty:'sent'};
    },
    respond(inv){
      if(inv.kind==='delegate'){
        if(inv.actionId==='original'){
          original=inv.attemptId;effects.push('original');
          return {outcome:outcome(original,{terminal:'unknown',effect:'confirmed'}),dispatchCertainty:'sent'};
        }
        effects.push(inv.actionId);
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      if(++turn===1)return propose(inv,action('original'));
      if(turn===2)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,clarification:{question:'Continue?'}});
      if(turn===3)return propose(inv,action('retry',{retryOf:original,retryBasis:'no_effect'}),action('independent'));
      return final(inv,{contextCursor:cursor(inv)});
    }});
  try{
    const waiting=await(await fx.api.submit(request())).completion;
    assert.equal(waiting.waiting.kind,'question');
    const saved=await(await fx.api.resume(waiting.operationId,{requestId:'answer',questionId:waiting.waiting.questionId,text:'yes'})).completion;
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(lookups,1);assert.deepEqual(effects,['original','independent']);
    const prior=saved.attempts.find(a=>a.attemptId===original);
    assert.equal(prior.outcome.effect,'confirmed');
    const status=saved.events.find(e=>e.kind==='attempt.outcome'&&e.statusLookup);
    assert.equal(status.outcome.effect,'none');
    assert.equal(saved.attempts.find(a=>a.actionId==='retry').outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
    assert.ok(fx.events.some(e=>e.eventName==='attempt.outcome_discrepancy'&&e.attemptId===original));
    assert.equal(decodeSnapshot(encodeSnapshot(saved)).kind,'accepted');
  }finally{await fx.api.close();}
});

test('C34R2 historical non-late replacement remains readable but cannot provide unsafe retry authority',()=>{
  let state=createOperation('op',request(),'auth',{maxInvocations:3,maxConcurrentInvocations:1});
  let n=0;
  const apply=data=>{
    const result=applyEvent(state,{...data,operationId:'op',eventId:'e'+ ++n,receivedAt:n});
    assert.equal(result.kind,'applied');state=result.state;
  };
  apply({kind:'attempt.reserved',attemptId:'a',actionId:'a'});
  apply({kind:'attempt.dispatched',attemptId:'a'});
  apply({kind:'attempt.outcome',outcome:outcome('a',{terminal:'unknown',effect:'confirmed'}),dispatchCertainty:'sent'});
  apply({kind:'attempt.outcome',outcome:outcome('a',{effect:'none'}),dispatchCertainty:'sent'});
  assert.equal(state.attempts[0].outcome.effect,'none');
  assert.equal(noEffectRetryAllowed(state,'a'),false);
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
});

test('C34R2 authoritative none with conflicting confirmed report cannot authorize retry after reopen',()=>{
  let state=createOperation('op',request(),'auth',{maxInvocations:3,maxConcurrentInvocations:1});
  let n=0;
  const apply=data=>{
    const result=applyEvent(state,{...data,operationId:'op',eventId:'e'+ ++n,receivedAt:n});
    assert.equal(result.kind,'applied');state=result.state;return result;
  };
  apply({kind:'attempt.reserved',attemptId:'a',actionId:'a'});
  apply({kind:'attempt.dispatched',attemptId:'a'});
  apply({kind:'attempt.outcome',outcome:outcome('a'),dispatchCertainty:'sent'});
  assert.equal(noEffectRetryAllowed(state,'a'),true);
  const conflict=apply({kind:'attempt.outcome',outcome:outcome('a',{effect:'confirmed'}),dispatchCertainty:'sent',late:true});
  assert.equal(conflict.diagnostic.eventName,'attempt.outcome_discrepancy');
  assert.equal(state.attempts[0].outcome.effect,'none');
  const reopened=decodeSnapshot(encodeSnapshot(state));
  assert.equal(reopened.kind,'accepted');assert.equal(noEffectRetryAllowed(reopened.value,'a'),false);
});


function memoryStore(){
  const states=new Map();
  return {async open(){},async close(){},async list(){return structuredClone([...states.values()]);},
    async load(id){return structuredClone(states.get(id));},
    async commit(id,revision,next){
      if((states.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      states.set(id,structuredClone(next));return {kind:'committed'};
    }};
}

test('C34R2 late confirmed report during acknowledged retry dispatch boundary fences actual invoke', {timeout:15000},async()=>{
  const ready=Promise.withResolvers(),reply=Promise.withResolvers(),closing=Promise.withResolvers(),grace=Promise.withResolvers(),
    detached=Promise.withResolvers(),dispatchEntered=Promise.withResolvers(),dispatchRelease=Promise.withResolvers(),
    lateCommitted=Promise.withResolvers();
  let deadline,holding=false,holdClose=false,original,turn=0;
  const effects=[];
  const base=memoryStore();
  const store={...base,async commit(id,revision,next){
    const event=next.events.at(-1);
    if(event?.kind==='attempt.dispatched'&&next.attempts.find(a=>a.attemptId===event.attemptId)?.actionId==='retry'){
      dispatchEntered.resolve();await dispatchRelease.promise;
    }
    const result=await base.commit(id,revision,next);
    if(result.kind==='committed'&&event?.kind==='attempt.outcome'&&event.late&&event.outcome.attemptId===original&&event.outcome.effect==='confirmed')
      lateCommitted.resolve();
    return result;
  }};
  const fx=setup({store,maxInvocations:8,maxConcurrentInvocations:4,invocationTimeoutMs:10000,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    schedule(ms,callback){if(ms===2000){if(holding)grace.resolve(callback);}else deadline=callback;return()=>{};},
    close(){if(holdClose){holdClose=false;closing.resolve();return detached.promise;}},
    async lookupStatus({attemptId}){
      assert.equal(attemptId,original);
      return {outcome:outcome(attemptId,{effect:'none'}),dispatchCertainty:'sent'};
    },
    async respond(inv){
      if(inv.kind==='delegate'){
        if(inv.actionId==='original'){
          original=inv.attemptId;holding=true;holdClose=true;ready.resolve();await reply.promise;
          effects.push('original');
          return {outcome:outcome(original,{effect:'confirmed'}),dispatchCertainty:'sent'};
        }
        effects.push(inv.actionId);
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      if(++turn===1)return propose(inv,action('original'));
      if(turn===2)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,clarification:{question:'Continue?'}});
      if(turn===3)return propose(inv,action('retry',{retryOf:original,retryBasis:'no_effect'}),action('independent'));
      return final(inv,{contextCursor:cursor(inv)});
    }});
  try{
    const running=await fx.api.submit(request());await ready.promise;
    deadline();await closing.promise;(await grace.promise)();holding=false;
    const waiting=await running.completion;
    assert.equal(waiting.waiting.kind,'question');
    const resumed=await fx.api.resume(waiting.operationId,{requestId:'answer',questionId:waiting.waiting.questionId,text:'yes'});
    await dispatchEntered.promise;
    const before=await store.load(waiting.operationId);
    assert.equal(before.attempts.find(a=>a.attemptId===original).outcome.effect,'none');
    assert.equal(before.attempts.find(a=>a.actionId==='retry').status,'reserved');
    reply.resolve();
    // Drain the fixture's provider-result microtasks while the journal
    // mutation is held. The late report cannot be committed until release.
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(effects.filter(id=>id==='original'),['original']);
    dispatchRelease.resolve();await lateCommitted.promise;
    const saved=await resumed.completion;
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.ok(effects.includes('independent'));
    assert.equal(effects.filter(id=>id==='retry').length,0,'Retry invoked despite already received conflicting report');
    const retry=saved.attempts.find(a=>a.actionId==='retry');
    assert.equal(retry.dispatchCertainty,'not_sent');
    assert.equal(retry.outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
    assert.equal(saved.attempts.find(a=>a.attemptId===original).outcome.effect,'none');
    assert.equal(noEffectRetryAllowed(saved,original),false);
    assert.equal(decodeSnapshot(encodeSnapshot(saved)).kind,'accepted');
  }finally{reply.resolve();dispatchRelease.resolve();detached.resolve();await fx.api.close();}
});

test('C34R2 failed late receipt retains original accepted sample and report for next existing flush', {timeout:15000},async()=>{
  const ready=Promise.withResolvers(),reply=Promise.withResolvers(),closing=Promise.withResolvers(),grace=Promise.withResolvers(),
    detached=Promise.withResolvers(),failed=Promise.withResolvers(),savedLate=Promise.withResolvers();
  let hold=false,failures=0,ref,attemptId;
  const base=memoryStore();
  const store={...base,async commit(id,revision,next){
    const event=next.events.at(-1);
    if(event?.kind==='attempt.outcome'&&event.late&&event.outcome.effect==='confirmed'&&failures<2){
      failures++;return {kind:'unavailable'};
    }
    const result=await base.commit(id,revision,next);
    if(result.kind==='committed'&&event?.kind==='attempt.outcome'&&event.late&&event.observations?.some(o=>o.ref==='host:cleanup-detached:'+attemptId))
      savedLate.resolve(next);
    return result;
  }};
  const fx=setup({store,maxInvocations:1,invocationTimeoutMs:null,
    schedule(ms,callback){assert.equal(ms,2000);grace.resolve(callback);return()=>{};},
    close(){if(hold){closing.resolve();return detached.promise;}},
    emit(event){if(event.eventName==='attempt.late_outcome_commit_failed')failed.resolve();},
    async respond(inv,_n,observe){
      attemptId=inv.attemptId;hold=true;ready.resolve();await reply.promise;
      ref=observe({ref:'late-source',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'Late source'});
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{effect:'confirmed'})};
    }});
  try{
    const running=await fx.api.submit(request());await ready.promise;
    await fx.api.cancel(running.operation.operationId);await closing.promise;(await grace.promise)();
    const cancelled=await running.completion;assert.equal(cancelled.status,'cancelled');
    reply.resolve();await failed.promise;
    assert.equal(failures,2);
    const before=await store.load(cancelled.operationId);
    assert.ok(!before.events.some(e=>e.kind==='attempt.outcome'&&e.late&&e.outcome.effect==='confirmed'));
    detached.resolve();const saved=await savedLate.promise;
    assert.equal(saved.status,'cancelled');
    assert.equal(saved.attempts[0].outcome.effect,'confirmed','Accepted late effect lost after definite persistence failure');
    assert.equal(saved.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ref).length,1);
    assert.equal(decodeSnapshot(encodeSnapshot(saved)).kind,'accepted');
  }finally{reply.resolve();detached.resolve();await fx.api.close();}
});
