import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request,outcome,decision} from '../fixtures/core.js';
import {applyEvent,createOperation,noEffectRetryAllowed,resolveOutcome} from '../../src/core/operation.js';
import {createAuthorityGrant} from '../../src/main/index.js';
import * as fs from 'node:fs/promises';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {createEventStream} from '../../src/application/events.js';
import {cliPresentation} from '../../src/hosts/cli-presentation.js';
import {acpExecutionInline,acpExecutionNotices} from '../../src/hosts/presentation.js';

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


const action=(id,extra={})=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,expectedResult:'report',contextRefs:[],dependsOn:[],...extra});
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
      // Status lookup admits only certainty and Outcome, not new knowledge.
      return {outcome:outcome(attemptId,{effect:'none'}),dispatchCertainty:'sent',
        findings:[{findingId:'status-only',subject:'fixture',claim:'fixture',author:'primary',supports:[],uncertainties:[]}]};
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
    assert.equal(status.findings,undefined);
    assert.ok(!JSON.stringify(status).includes('status-only'));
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


for(const kind of ['question','technical'])test('C34R2 '+kind+' local recovery with retired Controller and no execution authority', {timeout:10000},()=>withOwnedRun('C34R2-local-wait',async directory=>{
  const store=createOperationStateStore(directory);await store.open();
  let fail=true;
  const old=setup({store:{...store,async commit(id,revision,next,...rest){
    if(fail&&next.events.at(-1)?.kind==='operation.waiting'){fail=false;return {kind:'unavailable'};}
    return store.commit(id,revision,next,...rest);
  }},respond(inv){
    if(kind==='question')return final(inv,{finalAssessment:undefined,clarification:{question:'Original question?'}});
    return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{terminal:'failed',effect:'unknown',diagnostics:[{code:'PROVIDER_DISCONNECTED'}]})};
  }});
  let next;
  try{
    const running=await old.api.submit(request({controllerProfile:'primary'}));
    await assert.rejects(running.completion,{code:'STORE_UNAVAILABLE'});
    await old.api.close();
    const id=running.operation.operationId,before=await store.load(id);
    assert.equal(before.status,'active');
    assert.equal(store.ownsOperation(id),false);
    const profile={profileId:'replacement',providerId:'different',model:'new'};
    const authority=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['replacement']});
    next=setup({store,profile,authority,idPrefix:'replacement-',open(){assert.fail('No provider open for local recovery');},
      async lookupStatus(){assert.fail('No status lookup for local recovery');}});
    const saved=await(await next.api.resume(id)).completion;
    assert.equal(saved.waiting.kind,kind);
    assert.equal(saved.events.length,before.events.length+1);
    assert.deepEqual(saved.events.slice(0,before.events.length),before.events);
    assert.equal(next.invocations.length,0);
    const again=await(await next.api.resume(id)).completion;
    assert.deepEqual(JSON.parse(JSON.stringify(again)),JSON.parse(JSON.stringify(saved)));
    if(kind==='question')assert.equal(saved.waiting.question,'Original question?');
    else assert.equal(saved.waiting.reason.attemptId,before.attempts[0].attemptId);
    await next.api.close();await store.close();await store.open();
    assert.deepEqual(JSON.parse(JSON.stringify(await store.load(id))),JSON.parse(JSON.stringify(saved)));
  }finally{await old.api.close();await next?.api.close();await store.close();}
}));

test('C34R2 own uncertain publication can explicitly confirm a later prefix without adding a Finding', {timeout:15000},()=>withOwnedRun('C34R2-publication-ack',async directory=>{
  const store=createOperationStateStore(directory);await store.open();
  const uncertain=Promise.withResolvers(),successor=Promise.withResolvers(),done=Promise.withResolvers();
  let lost=false,confirmations=0,ownRef,turn=0;
  const stream=createEventStream(),published=[],inline=[],notices=[],cliText=[];
  const cli=cliPresentation('compact',async value=>{cliText.push(typeof value==='string'?value:value.map(x=>x.text).join(''));});
  let subscription;
  const note=(id,supports=[])=>({findings:[{findingId:id,subject:'fixture',claim:'Claim '+id,supports}]});
  const fx=setup({committedDiagnostic(event,findings,fact){
    if(event.eventName==='findings.published')published.push({event,findings});
    stream.emit(event,findings,fact);
  },store:{...store,async commit(id,revision,next,...rest){
    const event=next.events.at(-1);
    if(revision===next.revision)confirmations++;
    const committed=await store.commit(id,revision,next,...rest);
    if(!lost&&committed.kind==='committed'&&event?.kind==='findings.published'&&event.findings[0].findingId==='own'){
      lost=true;return {kind:'unavailable'};
    }
    return committed;
  }},maxInvocations:5,maxConcurrentInvocations:3,async respond(inv,_n,observe){
    if(inv.kind==='delegate'){
      if(inv.actionId==='a'){
        try{
          ownRef=observe({ref:'support',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'Own source'});
          const input=note('own',[ownRef]);
          assert.deepEqual(await inv.publishFindings(input),{kind:'uncertain',reason:'durability_unconfirmed'});
          assert.equal((await inv.contextAccess.fetch('finding:own')).reason,'denied');
          assert.equal(published.length,0);
          const initial=inv.contextAccess.list();
          uncertain.resolve();await successor.promise;
          // Actual successor ACK alone is not delivered to this Invocation.
          // An explicit retry may confirm the exact existing prefix through
          // the existing Store boundary, never from revision comparison alone.
          assert.deepEqual(published.flatMap(x=>x.findings.map(f=>f.findingId)),['foreign']);
          const before=confirmations;
          assert.deepEqual(await inv.publishFindings(input),{kind:'previously_committed',refs:['finding:own']});
          assert.equal(confirmations,before+1);
          assert.deepEqual(await inv.publishFindings(input),{kind:'previously_committed',refs:['finding:own']});
          assert.equal(confirmations,before+1);
          assert.deepEqual(published.flatMap(x=>x.findings.map(f=>f.findingId)),['foreign','own'],'Acknowledged publication missing or duplicated in committed presentation');
          assert.equal((await inv.contextAccess.fetch('finding:own')).kind,'available');
          assert.equal((await inv.contextAccess.fetch(ownRef)).item.value,'Own source');
          assert.equal((await inv.contextAccess.fetch('finding:foreign')).reason,'denied');
          assert.ok(inv.contextAccess.list().items.some(item=>item.ref==='finding:own'));
          assert.deepEqual(inv.contextAccess.list(initial.cursor),initial);
        }finally{uncertain.resolve();done.resolve();}
      }else{
        await uncertain.promise;
        try{assert.deepEqual(await inv.publishFindings(note('foreign')),{kind:'committed',refs:['finding:foreign']});}
        finally{successor.resolve();}
        await done.promise;
      }
      return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
    }
    if(++turn===1)return propose(inv,action('a'),action('b'));
    return final(inv,{contextCursor:cursor(inv)});
  }});
  try{
    const saved=await(await fx.api.submit(request(),id=>{
      cli.accepted(id);
      subscription=stream.subscribe(async(event,findings,fact)=>{
        inline.push(...acpExecutionInline(event,findings,'compact',fact));
        notices.push(...acpExecutionNotices(event,findings,'compact',fact));
        await cli.notice({channel:'execution',event,findings,fact});
      },{operationId:id});
    })).completion;
    await subscription.finish();
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(saved.events.filter(e=>e.kind==='findings.published').length,2);
    assert.equal(saved.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ownRef).length,1);
    const index=saved.events.findIndex(e=>e.kind==='findings.published'&&e.findings[0].findingId==='own');
    const original=saved.events[index];
    const report=published.find(x=>x.findings[0].findingId==='own').event;
    assert.equal(report.eventId,original.eventId);assert.equal(report.sequence,index+1);
    for(const updates of [inline,notices]){
      const entries=updates.filter(x=>x._meta?.roleOrchestratorSource?.findingId==='own');
      assert.equal(entries.length,1);assert.equal(entries[0]._meta.roleOrchestratorSource.eventId,original.eventId);
    }
    assert.equal(cliText.join('').split('Claim own').length-1,1);
  }finally{uncertain.resolve();successor.resolve();done.resolve();subscription?.();cli.close();stream.close();await fx.api.close();await store.close();}
}));

test('C34R2 measured existing optional lookup barrier: independent Operation proceeds but admitted same-Operation work waits', {timeout:15000},async t=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const base=memoryStore();let failed=false,original,turn=0,lookups=0;
  const store={...base,async commit(id,revision,next){
    const committed=await base.commit(id,revision,next);
    const e=next.events.at(-1);
    if(!failed&&e?.kind==='controller.responded'&&e.decision.additions.some(a=>a.actionId==='independent')){
      failed=true;return {kind:'unavailable'};
    }
    return committed;
  }};
  const fx=setup({store,maxInvocations:9,maxConcurrentInvocations:3,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId}){assert.equal(attemptId,original);lookups++;entered.resolve();await release.promise;
      return {outcome:outcome(attemptId,{effect:'none'}),dispatchCertainty:'sent'};},
    respond(inv){
      if(inv.objective==='neighbor')return final(inv,{contextCursor:cursor(inv)});
      if(inv.kind==='delegate'){
        if(inv.actionId==='original'){original=inv.attemptId;return {outcome:outcome(original,{terminal:'unknown',effect:'unknown'}),dispatchCertainty:'unknown'};}
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      if(++turn===1)return propose(inv,action('original'));
      if(turn===2)return propose(inv,action('independent'),action('dependent',{dependsOn:[{actionId:'original',kind:'after_terminal'}]}),
        action('retry',{retryOf:original,retryBasis:'no_effect'}));
      return final(inv,{contextCursor:cursor(inv)});
    }});
  try{
    const work=await fx.api.submit(request());await assert.rejects(work.completion);
    const before=await store.load(work.operation.operationId);
    assert.equal(before.status,'active');
    assert.ok(before.events.some(e=>e.kind==='controller.responded'&&e.decision.additions.some(a=>a.actionId==='independent')));
    const resumed=await fx.api.resume(before.operationId);await entered.promise;
    const start=performance.now();
    const neighbor=await(await fx.api.submit(request({requestId:'neighbor',text:'neighbor'}))).completion;
    const heldMs=performance.now()-start;
    assert.equal(neighbor.status,'finished');
    assert.deepEqual(fx.invocations.filter(i=>i.operationId===before.operationId&&i.kind==='delegate').map(i=>i.actionId),['original']);
    t.diagnostic('C34R2_LOOKUP_BARRIER '+JSON.stringify({heldMs,neighborCompleted:true,sameOperationIndependentStarted:false,lookupCalls:lookups}));
    release.resolve();const saved=await resumed.completion;
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.deepEqual(fx.invocations.filter(i=>i.operationId===before.operationId&&i.kind==='delegate').map(i=>i.actionId).sort(),
      ['dependent','independent','original','retry']);
    assert.equal(lookups,1);
  }finally{release.resolve();await fx.api.close();}
});

test('C34R21 unknown-terminal confirmed lookup survives later contradiction and prevents actual retry',async()=>{
  let original,turn=0,lookups=0;
  const effects=[];
  const fx=setup({maxInvocations:12,maxConcurrentInvocations:2,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId}){
      assert.equal(attemptId,original);
      return {outcome:outcome(attemptId,++lookups<=2?{terminal:'unknown',effect:'confirmed'}:{effect:'none'}),dispatchCertainty:'sent'};
    },
    respond(inv){
      if(inv.kind==='delegate'){
        effects.push(inv.actionId);
        if(inv.actionId==='original'){
          original=inv.attemptId;
          return {outcome:outcome(original,{terminal:'unknown',effect:'unknown'}),dispatchCertainty:'sent'};
        }
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      if(++turn===1)return propose(inv,action('original'));
      if(turn<=4)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,clarification:{question:'Continue?'}});
      if(turn===5)return propose(inv,action('retry',{retryOf:original,retryBasis:'no_effect'}),action('independent'));
      return final(inv,{contextCursor:cursor(inv)});
    }});
  try{
    let saved=await(await fx.api.submit(request())).completion;
    const checkpoints=[];
    for(let i=0;i<3;i++){
      assert.equal(saved.waiting.kind,'question');
      saved=await(await fx.api.resume(saved.operationId,{requestId:'answer-'+i,questionId:saved.waiting.questionId,text:'yes'})).completion;
      checkpoints.push(saved);
    }
    assert.equal(saved.status,'finished');
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(lookups,3);
    assert.deepEqual(effects,['original','independent'],'A confirmed effect must prevent the actual retry invocation');
    assert.equal(checkpoints[0].attempts.find(a=>a.attemptId===original).outcome.terminal,'unknown');
    assert.equal(checkpoints[0].attempts.find(a=>a.attemptId===original).outcome.effect,'confirmed');
    const reports=saved.events.filter(e=>e.kind==='attempt.outcome'&&e.statusLookup&&e.outcome.attemptId===original);
    assert.equal(reports.filter(e=>e.outcome.effect==='confirmed').length,1);
    assert.equal(reports.filter(e=>e.outcome.effect==='none').length,1);
    assert.equal(saved.attempts.find(a=>a.actionId==='retry').outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
    assert.equal(noEffectRetryAllowed(saved,original),false);
    assert.equal(decodeSnapshot(encodeSnapshot(saved)).kind,'accepted');
  }finally{await fx.api.close();}
});

for(const mode of ['observation','reply'])test('C34R21 visible late prefix requires ACK even when next queued flush has no new body: '+mode, {timeout:15000},()=>withOwnedRun('C34R21-late-ack',async directory=>{
  const ready=Promise.withResolvers(),reply=Promise.withResolvers(),closing=Promise.withResolvers(),
    grace=Promise.withResolvers(),detached=Promise.withResolvers(),failed=Promise.withResolvers();
  let send,attemptId,hold=false,armRead=false,armSync=false,failures=0,acks=0;
  const commits=[];
  const local=createLocalStateStore(directory,{...fs,async open(path,...args){
    const handle=await fs.open(path,...args);
    if(path===directory){
      const sync=handle.sync.bind(handle);
      handle.sync=async()=>{
        if(armSync&&failures<2){failures++;throw new Error('injected directory sync failure');}
        await sync();
        if(armSync)acks++;
      };
    }
    return handle;
  }});
  await local.open();
  const sample=id=>({ref:id,kind:'provider_tool',sourceId:'native',completeness:'complete',value:id});
  const store={...local,async load(id){
    const loaded=await local.load(id);
    if(armRead){
      armRead=false;
      // The load resolves inspect(), whose finally clears flushScheduled.
      // Queue a genuine native callback after that finally but before the
      // awaiting flush borrows its prefix. Both bodies are in the first
      // receipt, and the callback has queued a second existing flush.
      queueMicrotask(()=>queueMicrotask(()=>queueMicrotask(()=>send(sample('second')))));
    }
    return loaded;
  },async commit(id,revision,next,...rest){
    if(armSync)commits.push({revision,next:next.revision});
    return local.commit(id,revision,next,...rest);
  }};
  const fx=setup({store,maxInvocations:1,invocationTimeoutMs:null,
    schedule(ms,callback){assert.equal(ms,2000);grace.resolve(callback);return()=>{};},
    close(){if(hold){closing.resolve();return detached.promise;}},
    emit(event){if(event.eventName==='attempt.late_outcome_commit_failed')failed.resolve();},
    async respond(inv,_n,observe){
      attemptId=inv.attemptId;send=observe;hold=true;ready.resolve();await reply.promise;
      if(mode==='reply'){
        send(sample('first'));
        return {outcome:outcome(attemptId,{effect:'confirmed'}),dispatchCertainty:'sent'};
      }
      return {outcome:outcome(attemptId,{terminal:'unknown',effect:'unknown'}),dispatchCertainty:'unknown'};
    }});
  try{
    const running=await fx.api.submit(request());await ready.promise;
    await fx.api.cancel(running.operation.operationId);await closing.promise;(await grace.promise)();
    const cancelled=await running.completion;assert.equal(cancelled.status,'cancelled');
    armRead=true;armSync=true;
    if(mode==='reply')reply.resolve();else send(sample('first'));
    await failed.promise;
    // The existing serialized resume read follows both queued late flushes.
    const saved=await(await fx.api.resume(cancelled.operationId)).completion;
    const receipts=saved.events.filter(e=>e.kind==='attempt.outcome'&&e.late&&e.observations?.some(o=>o.providerRef==='first'));
    assert.equal(receipts.length,1);
    if(mode==='reply')assert.equal(receipts[0].outcome.effect,'confirmed');
    assert.deepEqual(receipts[0].observations.map(o=>o.providerRef),['first','second'],'Both callbacks must be in the first borrowed prefix');
    assert.equal(failures,2);
    assert.equal(commits.length,3,'Visible equality must not bypass exact-prefix ACK');
    assert.equal(commits[1].revision,commits[1].next);
    assert.equal(commits[2].revision,commits[2].next);
    assert.equal(acks,1);
    assert.equal(decodeSnapshot(encodeSnapshot(saved)).kind,'accepted');
  }finally{armSync=false;reply.resolve();detached.resolve();await fx.api.close();await local.close();}
}));

test('C34R21 Controller advisory preflight recognizes explicitly acknowledged own publication', {timeout:15000},()=>withOwnedRun('C34R21-controller-ack',async directory=>{
  const store=createOperationStateStore(directory);await store.open();
  const uncertain=Promise.withResolvers(),successor=Promise.withResolvers(),done=Promise.withResolvers();
  let lost=false,confirmations=0,ownRef,turn=0;
  const note=(id,supports=[])=>({findings:[{findingId:id,subject:'fixture',claim:'Claim '+id,supports}]});
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const event=next.events.at(-1);
    if(revision===next.revision)confirmations++;
    const committed=await store.commit(id,revision,next,...rest);
    if(!lost&&committed.kind==='committed'&&event?.kind==='findings.published'&&event.findings[0].findingId==='own'){
      lost=true;return {kind:'unavailable'};
    }
    return committed;
  }},maxInvocations:8,maxConcurrentInvocations:3,async respond(inv,_n,observe){
    if(inv.kind==='delegate'){
      if(inv.actionId==='b'){
        await uncertain.promise;
        try{assert.deepEqual(await inv.publishFindings(note('foreign')),{kind:'committed',refs:['finding:foreign']});}
        finally{successor.resolve();}
        await done.promise;
      }
      return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
    }
    if(++turn===1)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,additions:[action('a'),action('b')],
      waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:'a'},{kind:'action',id:'b'}]}});
    if(turn!==2)return final(inv,{contextCursor:cursor(inv)});
    try{
      ownRef=observe({ref:'support',kind:'provider_tool',sourceId:'native',completeness:'complete',value:'Own source'});
      const input=note('own',[ownRef]);
      assert.deepEqual(await inv.publishFindings(input),{kind:'uncertain',reason:'durability_unconfirmed'});
      assert.equal((await inv.contextAccess.fetch('finding:own')).kind,'unavailable');
      const initial=inv.contextAccess.list();
      uncertain.resolve();await successor.promise;
      const before=confirmations;
      assert.deepEqual(await inv.publishFindings(input),{kind:'previously_committed',refs:['finding:own']});
      assert.equal(confirmations,before+1);
      assert.deepEqual(await inv.publishFindings(input),{kind:'previously_committed',refs:['finding:own']});
      assert.equal(confirmations,before+1);
      assert.equal((await inv.contextAccess.fetch('finding:own')).kind,'available');
      assert.equal((await inv.contextAccess.fetch(ownRef)).item.value,'Own source');
      assert.equal((await inv.contextAccess.fetch('finding:foreign')).kind,'unavailable');
      assert.deepEqual(inv.contextAccess.list(initial.cursor),initial);
      const response=final(inv,{contextCursor:cursor(inv)});
      response.output.finalAssessment.findingRefs=['finding:own'];
      response.output.finalAssessment.observationRefs=[ownRef];
      assert.deepEqual(inv.preflightIntent(response.output),{kind:'checked',issues:[],omittedCount:0,advisory:true});
      return response;
    }finally{uncertain.resolve();done.resolve();}
  }});
  try{
    const saved=await(await fx.api.submit(request())).completion;
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(saved.events.filter(e=>e.kind==='findings.published').length,2);
    assert.equal(saved.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ownRef).length,1);
  }finally{uncertain.resolve();successor.resolve();done.resolve();await fx.api.close();await store.close();}
}));

for(const mode of ['authorized','management-only'])test('C34R21 missing technical wait preserves admitted Worker for explicit execution resume: '+mode, {timeout:15000},()=>withOwnedRun('C34R21-wait-workers',async directory=>{
  const store=createLocalStateStore(directory);await store.open();
  const limits={maxInvocations:10,maxConcurrentInvocations:4};
  let state=createOperation('waiting-op',request(),'fixture-authority',limits),n=0;
  assert.deepEqual(await store.commit(state.operationId,null,state),{kind:'committed'});
  const apply=async event=>{
    const result=applyEvent(state,{eventId:'seed-'+ ++n,operationId:state.operationId,receivedAt:n,...event});
    assert.equal(result.kind,'applied',JSON.stringify(result.reason));
    assert.deepEqual(await store.commit(state.operationId,state.revision,result.state),{kind:'committed'});state=result.state;
  };
  const additions=[action('reserved'),action('orphan'),action('withdrawn')];
  await apply({kind:'attempt.reserved',attemptId:'controller-1',actionId:'controller-1'});
  await apply({kind:'attempt.dispatched',attemptId:'controller-1'});
  await apply({kind:'attempt.outcome',outcome:outcome('controller-1'),dispatchCertainty:'sent'});
  await apply({kind:'controller.responded',attemptId:'controller-1',decision:decision({operationId:state.operationId,contextCursor:state.revision,
    finalAssessment:undefined,additions,waitPolicy:{kind:'all_requested',targets:additions.map(a=>({kind:'action',id:a.actionId}))}}),
    admissions:additions.map(action=>({kind:'accepted',action}))});
  await apply({kind:'attempt.reserved',attemptId:'reserved-id',actionId:'reserved'});
  await apply({kind:'attempt.reserved',attemptId:'orphan-id',actionId:'orphan'});
  await apply({kind:'attempt.dispatched',attemptId:'orphan-id'});
  await apply({kind:'action.cancelled',actionId:'withdrawn',source:'superseded'});
  await apply({kind:'attempt.reserved',attemptId:'controller-2',actionId:'controller-2'});
  await apply({kind:'attempt.dispatched',attemptId:'controller-2'});
  await apply({kind:'attempt.outcome',outcome:outcome('controller-2',{terminal:'failed',effect:'possible',diagnostics:[{code:'PROVIDER_DISCONNECTED'}]}),
    dispatchCertainty:'sent',controllerStop:true});
  const first=setup({store,idPrefix:'restore-',...limits,...(mode==='management-only'?{
    profile:{profileId:'replacement',providerId:'fixture',model:'fake'},
    authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['replacement']})
  }:{})});
  let second;
  try{
    const restored=await(await first.api.resume(state.operationId)).completion;
    assert.equal(restored.waiting.kind,'technical');
    assert.equal(restored.waiting.reason.attemptId,'controller-2');
    assert.equal(first.invocations.length,0);
    assert.deepEqual(JSON.parse(JSON.stringify(restored.events.slice(0,state.events.length))),JSON.parse(JSON.stringify(state.events)));
    assert.equal(restored.attempts.find(a=>a.attemptId==='reserved-id').status,'reserved');
    assert.equal(restored.attempts.find(a=>a.attemptId==='orphan-id').outcome.effect,'unknown');
    await first.api.close();
    second=setup({store,idPrefix:'execute-',...limits,respond(i){
      assert.equal(i.kind,'delegate');assert.equal(i.attemptId,'reserved-id');
      return {outcome:outcome(i.attemptId),dispatchCertainty:'sent'};
    }});
    const recovered=await(await second.api.resume(state.operationId)).completion;
    assert.equal(recovered.waiting.kind,'technical');
    assert.deepEqual(second.invocations.map(i=>i.actionId),['reserved']);
    assert.deepEqual(second.respondErrors,[]);
    assert.equal(recovered.attempts.filter(a=>a.actionId==='reserved').length,1);
    assert.equal(recovered.attempts.find(a=>a.attemptId==='reserved-id').outcome.terminal,'completed');
    await(await second.api.resume(state.operationId)).completion;
    assert.equal(second.invocations.length,1);
  }finally{await second?.api.close();await first.api.close();await store.close();}
}));

test('C34R21 unacknowledged lookup effect fences retry after definite Store failure and later unrelated ACKs',async()=>{
  const base=memoryStore();let failed=0,original,turn=0,lookups=0;
  const store={...base,async commit(id,revision,next){
    const event=next.events.at(-1);
    if(event?.kind==='attempt.outcome'&&event.statusLookup&&event.outcome.effect==='confirmed'){
      failed++;return {kind:'unavailable'};
    }
    return base.commit(id,revision,next);
  }};
  const fx=setup({store,maxInvocations:10,maxConcurrentInvocations:2,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId}){
      assert.equal(attemptId,original);
      return {outcome:outcome(attemptId,++lookups===1?{terminal:'unknown',effect:'confirmed'}:{effect:'none'}),dispatchCertainty:'sent'};
    },
    respond(inv){
      if(inv.kind==='delegate'){
        if(inv.actionId==='original'){
          original=inv.attemptId;
          return {outcome:outcome(original,{terminal:'unknown',effect:'unknown'}),dispatchCertainty:'sent'};
        }
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      if(++turn===1)return propose(inv,action('original'));
      if(turn===2)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,clarification:{question:'Continue?'}});
      if(turn===3)return propose(inv,action('retry',{retryOf:original,retryBasis:'no_effect'}),action('independent'));
      return final(inv,{contextCursor:cursor(inv)});
    }});
  try{
    const waiting=await(await fx.api.submit(request())).completion;
    const first=await fx.api.resume(waiting.operationId,{requestId:'answer',questionId:waiting.waiting.questionId,text:'yes'});
    await assert.rejects(first.completion,{code:'STORE_UNAVAILABLE'});
    assert.equal(failed,2);
    const before=await base.load(waiting.operationId);
    assert.ok(!before.events.some(e=>e.kind==='attempt.outcome'&&e.outcome.effect==='confirmed'));
    const saved=await(await fx.api.resume(waiting.operationId)).completion;
    assert.equal(saved.status,'finished');assert.equal(lookups,2);
    assert.equal(noEffectRetryAllowed(saved,original),true,'The durable journal alone has no confirmed effect');
    assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['original','independent']);
    assert.equal(saved.attempts.find(a=>a.actionId==='retry').outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
    assert.deepEqual(fx.respondErrors,[]);
  }finally{await fx.api.close();}
});

for(const effect of ['none','confirmed'])test('C34R21 partial confirmed status survives actual Store reopen: '+effect,{timeout:15000},()=>withOwnedRun('C34R21-status-reopen',async directory=>{
  let store=createOperationStateStore(directory);await store.open();
  let original,turn=0,lookups=0;
  const options={maxInvocations:10,maxConcurrentInvocations:2,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId}){
      assert.equal(attemptId,original);
      return {outcome:outcome(attemptId,++lookups===1?{terminal:'unknown',effect:'confirmed'}:{effect}),dispatchCertainty:'sent'};
    },
    respond(inv){
      if(inv.kind==='delegate'){
        if(inv.actionId==='original'){
          original=inv.attemptId;
          return {outcome:outcome(original,{terminal:'unknown',effect:'unknown'}),dispatchCertainty:'sent'};
        }
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      if(++turn===1)return propose(inv,action('original'));
      if(turn<=3)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,clarification:{question:'Continue?'}});
      if(turn===4)return propose(inv,action('retry',{retryOf:original,retryBasis:'no_effect'}),action('independent'));
      return final(inv,{contextCursor:cursor(inv)});
    }};
  const first=setup({...options,store});let second;
  try{
    let saved=await(await first.api.submit(request())).completion;
    saved=await(await first.api.resume(saved.operationId,{requestId:'answer-1',questionId:saved.waiting.questionId,text:'yes'})).completion;
    assert.equal(saved.attempts.find(a=>a.attemptId===original).outcome.effect,'confirmed');
    assert.equal(saved.attempts.find(a=>a.attemptId===original).outcome.terminal,'unknown');
    await first.api.close();await store.close();
    store=createOperationStateStore(directory);await store.open();
    const prefix=await store.load(saved.operationId);
    assert.deepEqual(JSON.parse(JSON.stringify(prefix)),JSON.parse(JSON.stringify(saved)));
    second=setup({...options,store,idPrefix:'reopened-'});
    const result=await(await second.api.resume(saved.operationId,{requestId:'answer-2',questionId:saved.waiting.questionId,text:'yes'})).completion;
    assert.equal(result.status,'finished');assert.equal(lookups,2);
    const originalOutcome=result.attempts.find(a=>a.attemptId===original).outcome;
    assert.equal(originalOutcome.effect,'confirmed');
    assert.equal(originalOutcome.terminal,effect==='confirmed'?'completed':'unknown');
    assert.deepEqual(second.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['independent']);
    assert.equal(noEffectRetryAllowed(result,original),false);
    assert.deepEqual(first.respondErrors,[]);assert.deepEqual(second.respondErrors,[]);
  }finally{await second?.api.close();await first.api.close();await store.close();}
}));
