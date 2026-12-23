import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { applyEvent, createOperation, resourceSnapshot } from '../../src/core/operation.js';
import { createAuthorityGrant, createOrchestrator, OrchestrationError } from '../../src/main/index.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { abortOnly, final, setup, workerRole } from '../fixtures/application.js';
import { coordinationFacts } from '../../src/application/controller-context.js';
import { decision, outcome, request } from '../fixtures/core.js';

async function durableFixture(t) {
  const directory = await fs.mkdtemp(join(tmpdir(), 'role-orchestrator-resume-'));
  const store = createLocalStateStore(directory);
  t.after(async () => { await store.close(); await fs.rm(directory, { recursive: true, force: true }); });
  return { directory, store };
}

test('explicit resume reuses crash history, current grant and alternative provider in a changed non-Git directory', { timeout: 5000 }, async t => {
  const { directory, store } = await durableFixture(t);
  const cwd = join(directory, 'workspace');
  await fs.mkdir(cwd);
  const file = join(cwd, 'task.txt');
  await fs.writeFile(file, 'before');
  const child = fork(new URL('../fixtures/dispatch-crash.js', import.meta.url), [
    directory, 'after_provider_dispatch', cwd,
  ], { silent: true });
  const exit = once(child, 'exit');
  t.after(async () => { child.kill('SIGKILL'); await exit; });
  const { operationId } = await Promise.race([
    once(child, 'message').then(([message]) => message),
    exit.then(() => assert.fail('Child did not reach dispatch')),
  ]);
  child.kill('SIGKILL');
  assert.deepEqual(await exit, [null, 'SIGKILL']);
  await fs.writeFile(file, 'after');

  await store.open();
  const before = await store.load(operationId);
  const alt = { profileId: 'alternative', providerId: 'replacement', model: 'other' };
  const current = setup({
    store, idPrefix: 'restart-', configurationRef: 'new-config', profile: alt, maxInvocations: 2,
    authority: createAuthorityGrant({ reference: 'new-grant', origin: 'user', profileIds: [alt.profileId] }),
    async respond(invocation) {
      if (invocation.objective === 'Independent') return final(invocation);
      assert.equal(invocation.workspaceContext.cwd, cwd);
      assert.equal(await fs.readFile(file, 'utf8'), 'after');
      assert.equal(invocation.authorityRef, 'new-grant');
      assert.equal(invocation.profile.providerId, 'replacement');
      const context = invocation.context[1].value;
      assert.deepEqual(context.unresolvedAttempts.map(item => [item.attemptId, item.effect, item.statusLookup]),
        [[before.attempts[0].attemptId, 'unknown', 'unavailable']]);
      assert.equal(context.resources.charged, 2);
      return final(invocation);
    },
  });
  // An unrelated operation can use the slot before anyone resumes the orphan.
  const independent = await current.api.submit(request({
    requestId: 'independent', text: 'Independent', configurationRef: 'new-config',
  }));
  assert.equal((await independent.completion).status, 'finished');
  const [first, concurrent] = await Promise.all([current.api.resume(operationId), current.api.resume(operationId)]);
  assert.equal(first.completion, concurrent.completion);
  const recovered = await first.completion;
  assert.equal(recovered.status, 'finished',current.respondErrors.map(error=>error instanceof Error?error.stack:String(error)).join('\n'));
  assert.equal(recovered.assessment.author, alt.profileId);
  assert.equal(recovered.request.configurationRef, 'test-config');
  assert.equal(recovered.events.find(event => event.kind === 'operation.recovered').trusted.configurationRef, 'new-config');
  assert.equal(recovered.attempts[0].outcome.terminal, 'unknown');
  assert.equal(resourceSnapshot(recovered).charged, 2);
  assert.equal(resourceSnapshot(recovered).remaining, 0);
  assert.equal(current.invocations.filter(invocation => invocation.operationId === operationId).length, 1);
  assert.equal(await fs.readFile(join(directory, 'external-effects'), 'utf8'), 'effect\n');
});

test('negotiated status lookup settles the original attempt without executing old output', async t => {
  const { store } = await durableFixture(t);
  await store.open();
  const old = setup({ store, respond() { throw Error('connection lost'); } });
  const lost = await (await old.api.submit(request())).completion;
  await store.close();
  await store.open();

  const lookedUp = [];
  const current = setup({
    store, idPrefix: 'next-', capabilities: { 'attempt.status': { support: 'supported', source: 'negotiated' } },
    async lookupStatus(query) {
      lookedUp.push([query.operationId, query.attemptId]);
      return { outcome: outcome(query.attemptId, { effect: 'confirmed' }), dispatchCertainty: 'sent',
        output: { finalAssessment: { answer: 'Old model output' } } };
    },
    respond(invocation) {
      assert.deepEqual(invocation.context[1].value.unresolvedAttempts, []);
      const status = invocation.context.find(item => item.ref.startsWith('attempt-status:'));
      assert.equal(status.source, 'provider_reported');
      assert.equal(status.value.outcome.effect, 'confirmed');
      assert.equal(status.value.output, undefined);
      return final(invocation);
    },
  });
  const result = await (await current.api.resume(lost.operationId, { requestId: 'follow', text: 'Continue' })).completion;
  assert.deepEqual(lookedUp, [[lost.operationId, lost.attempts[0].attemptId]]);
  assert.equal(result.assessment?.answer, 'Direct answer', current.respondErrors.map(error=>error instanceof Error?error.stack:String(error)).join('\n'));
  assert.equal(result.attempts[0].outcome.effect, 'confirmed');
  assert.equal(current.invocations.length, 1);
  assert.equal(resourceSnapshot(result).charged, 2);
});

test('a configured-only capability cannot authorize a lookup', async t => {
  const { store } = await durableFixture(t);
  await store.open();
  const old = setup({ store, respond() { throw Error('connection lost'); } });
  const lost = await (await old.api.submit(request())).completion;
  let calls = 0;
  const current = setup({
    store, idPrefix: 'later-', capabilities: { 'attempt.status': { support: 'supported', source: 'configured' } },
    async lookupStatus() { calls++; },
    respond(invocation) {
      assert.equal(invocation.context[1].value.unresolvedAttempts[0].statusLookup, 'unsupported');
      return final(invocation);
    },
  });
  const result = await (await current.api.resume(lost.operationId, { requestId: 'follow', text: 'Continue' })).completion;
  assert.equal(result.status, 'finished');
  assert.equal(calls, 0);
  assert.equal(result.attempts[0].outcome.effect, 'unknown');
});

test('C20 a stuck recovery lookup has no deadline; independent work and cancellation remain usable', { timeout: 3000 }, async t => {
  const { store } = await durableFixture(t);
  await store.open();
  const old = setup({ store, respond() { throw Error('connection lost'); } });
  const lost = await (await old.api.submit(request())).completion;
  const started = Promise.withResolvers();
  let timers=0, lookupSignal;
  const current = setup({
    store, idPrefix: 'later-', invocationTimeoutMs:null,
    capabilities: { 'attempt.status': { support: 'supported', source: 'negotiated' } },
    schedule() { timers++; return () => {}; },
    async lookupStatus(_attempt,signal) { lookupSignal=signal; started.resolve(); return new Promise(() => {}); },
  });
  try{
    const resumed = await current.api.resume(lost.operationId, { requestId: 'follow', text: 'Continue' });
    await started.promise;
    assert.equal(timers,0,'recovery does not schedule an execution deadline');
    const independent=await(await current.api.submit(request({requestId:'independent'}))).completion;
    assert.equal(independent.status,'finished');
    await current.api.cancel(lost.operationId);
    const cancelled=await resumed.completion;
    assert.equal(cancelled.status,'cancelled');
    assert.equal(cancelled.attempts[0].outcome.terminal,'unknown');
  }finally{await current.api.close();}
});

test('a lookup result naming a different attempt cannot settle the recorded uncertainty', async t => {
  const { store } = await durableFixture(t);
  await store.open();
  const old = setup({ store, respond() { throw Error('connection lost'); } });
  const lost = await (await old.api.submit(request())).completion;
  const current = setup({
    store, idPrefix: 'later-', capabilities: { 'attempt.status': { support: 'supported', source: 'negotiated' } },
    async lookupStatus() {
      return { outcome: outcome('foreign-attempt', { effect: 'confirmed' }), dispatchCertainty: 'sent' };
    },
    respond(invocation) {
      const [unresolved] = invocation.context[1].value.unresolvedAttempts;
      assert.equal(unresolved.attemptId, lost.attempts[0].attemptId);
      assert.equal(unresolved.statusLookup, 'unavailable');
      return final(invocation);
    },
  });
  const result = await (await current.api.resume(lost.operationId, { requestId: 'follow', text: 'Continue' })).completion;
  assert.equal(result.status, 'finished');
  assert.equal(result.attempts[0].outcome.effect, 'unknown');
  assert.ok(!result.events.some(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === 'foreign-attempt'));
});

test('C12R.1 restart retains local Controller failure, resumes accepted unsent attempts and never replays dispatched effects', async t => {
  const {store}=await durableFixture(t);
  await store.open();
  const limits={maxInvocations:15,maxConcurrentInvocations:4};
  let state=createOperation('mixed-op',request(),'fixture-authority',limits);
  assert.deepEqual(await store.commit(state.operationId,null,state),{kind:'committed'});
  let n=0;
  const apply=async event=>{
    const result=applyEvent(state,{eventId:'seed-'+(++n),operationId:state.operationId,receivedAt:n,...event});
    assert.equal(result.kind,'applied',JSON.stringify(result.reason));
    assert.deepEqual(await store.commit(state.operationId,state.revision,result.state),{kind:'committed'});
    state=result.state;
  };
  const worker=(id,dependsOn=[])=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,
    contextRefs:[],dependsOn,expectedResult:'Result'});
  const additions=[worker('reserved'),worker('new'),worker('unknown'),worker('done'),worker('cancelled'),
    worker('dependent',[{actionId:'unknown',kind:'after_terminal'}]),
    worker('blocked',[{actionId:'done',kind:'after_model_acceptance'}])];
  await apply({kind:'controller.responded',decision:decision({operationId:state.operationId,finalAssessment:undefined,
    additions,nextController:{continue:true,reasoningLevel:'unsupported'}}),
    admissions:additions.map(action=>({kind:'accepted',action}))});
  await apply({kind:'attempt.reserved',attemptId:'reserved-id',actionId:'reserved'});
  await apply({kind:'attempt.reserved',attemptId:'unknown-id',actionId:'unknown'});
  await apply({kind:'attempt.dispatched',attemptId:'unknown-id'});
  await apply({kind:'attempt.reserved',attemptId:'done-id',actionId:'done'});
  await apply({kind:'attempt.dispatched',attemptId:'done-id'});
  await apply({kind:'attempt.outcome',outcome:outcome('done-id'),dispatchCertainty:'sent'});
  await apply({kind:'action.cancelled',actionId:'cancelled',source:'superseded'});
  await apply({kind:'attempt.reserved',attemptId:'controller-failed',actionId:'controller-failed',reasoningDecisionId:'decision-1'});
  await apply({kind:'attempt.outcome',outcome:outcome('controller-failed',{terminal:'failed',diagnostics:[{code:'CAPABILITY_UNAVAILABLE'}]}),
    dispatchCertainty:'not_sent'});
  await apply({kind:'operation.waiting',waiting:{kind:'technical',reason:{code:'CAPABILITY_UNAVAILABLE',
    operationId:state.operationId,attemptId:'controller-failed',actionId:'controller-failed',reasoningLevel:'unsupported'}}});
  const {api,invocations}=setup({store,idPrefix:'recovered-',...limits,respond(i){
    assert.equal(i.kind,'delegate');
    return {dispatchCertainty:'sent',outcome:outcome(i.attemptId),output:i.actionId};
  }});
  const restored=await(await api.resume(state.operationId)).completion;
  assert.equal(restored.status,'waiting');
  assert.equal(restored.waiting.reason.reasoningLevel,'unsupported');
  assert.deepEqual(invocations.map(i=>i.actionId).sort(),['dependent','new','reserved']);
  assert.equal(invocations.find(i=>i.actionId==='reserved').attemptId,'reserved-id');
  assert.equal(restored.attempts.find(a=>a.attemptId==='unknown-id').outcome.effect,'unknown');
  assert.equal(restored.attempts.find(a=>a.attemptId==='done-id').outcome.terminal,'completed');
  assert.equal(restored.attempts.filter(a=>a.actionId==='reserved').length,1);
  assert.ok(restored.attempts.every(a=>a.status==='terminal'));
  await api.close();
});


// Valid Store prefixes end at an admitted Decision, before all of its
// technical action.cancelled records have been durably written.
for(const finish of [false,true])test('C33 durable withdrawal survives partial settlement '+(finish?'with final Assessment':'with independent peer'),async t=>{
  const {directory,store}=await durableFixture(t);
  await store.open();
  const limits={maxInvocations:finish?5:10,maxConcurrentInvocations:4};
  let state=createOperation('c33-prefix',request(),'fixture-authority',limits);
  assert.deepEqual(await store.commit(state.operationId,null,state),{kind:'committed'});
  let n=0;
  const apply=async event=>{
    const result=applyEvent(state,{eventId:'seed-'+(++n),operationId:state.operationId,receivedAt:n,...event});
    assert.equal(result.kind,'applied',JSON.stringify(result.reason));
    assert.deepEqual(await store.commit(state.operationId,state.revision,result.state),{kind:'committed'});
    state=result.state;
  };
  const worker=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
  const additions=['reserved','unknown','queued','quick',...(!finish?['peer']:[])].map(worker);
  const wait=id=>({kind:'next_completion',targets:[{kind:'action',id}]});
  const controller=async id=>{
    await apply({kind:'attempt.reserved',attemptId:id,actionId:id});
    await apply({kind:'attempt.dispatched',attemptId:id});
    await apply({kind:'attempt.outcome',outcome:outcome(id),dispatchCertainty:'sent'});
  };
  await controller('controller-1');
  await apply({kind:'controller.responded',attemptId:'controller-1',decision:decision({
    operationId:state.operationId,finalAssessment:undefined,additions,waitPolicy:wait('quick')}),
    admissions:additions.map(action=>({kind:'accepted',action}))});
  await apply({kind:'attempt.reserved',attemptId:'reserved-id',actionId:'reserved'});
  await apply({kind:'attempt.reserved',attemptId:'unknown-id',actionId:'unknown'});
  await apply({kind:'attempt.dispatched',attemptId:'unknown-id',route:{configurationRef:'test-config',profileId:'primary',providerId:'fixture',model:'fake'}});
  await apply({kind:'attempt.reserved',attemptId:'quick-id',actionId:'quick'});
  await apply({kind:'attempt.dispatched',attemptId:'quick-id'});
  await apply({kind:'attempt.outcome',outcome:outcome('quick-id'),dispatchCertainty:'sent'});
  await controller('controller-2');
  const exact=decision().finalAssessment;
  exact.answer='Accepted before crash\n';
  await apply({kind:'controller.responded',attemptId:'controller-2',decision:decision({
    operationId:state.operationId,decisionId:'decision-2',contextCursor:state.revision,
    cancellations:['unknown','reserved','queued'],
    finalAssessment:finish?exact:undefined,...(!finish?{waitPolicy:wait('peer')}:{})}),admissions:[]});
  await apply({kind:'action.cancelled',actionId:'unknown',source:'superseded'});
  const prefix=state;
  await store.close();
  const reopened=createLocalStateStore(directory);
  t.after(()=>reopened.close());
  await reopened.open();
  const lookupEntered=Promise.withResolvers(),lookupRelease=Promise.withResolvers();
  let lookups=0;
  const {api,invocations}=setup({store:reopened,idPrefix:'recovered-',...limits,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus(){lookups++;if(finish){lookupEntered.resolve();await lookupRelease.promise;}},
    respond(i){
    if(i.kind==='delegate')return {dispatchCertainty:'sent',outcome:outcome(i.attemptId),output:i.actionId};
    return final(i);
  }});
  const resumed=await api.resume(prefix.operationId);
  let restored;
  try {
    const result=await Promise.race([resumed.completion.then(state=>({state})),lookupEntered.promise.then(()=>({blocked:true}))]);
    assert.ok(!result.blocked,'C33-R1: accepted final must not enter held provider lookup');
    restored=result.state;
    assert.equal(lookups,finish?0:1);
  } finally {lookupRelease.resolve();if(!restored)await api.close();}
  assert.equal(restored.status,'finished');
  assert.deepEqual(invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),finish?[]:['peer']);
  assert.ok(!restored.attempts.some(a=>a.actionId==='queued'));
  const reserved=restored.attempts.find(a=>a.attemptId==='reserved-id');
  assert.equal(reserved.cancellation,'superseded');
  assert.equal(reserved.dispatchCertainty,'not_sent');
  assert.equal(reserved.outcome.effect,'none');
  assert.equal(reserved.outcome.terminal,'cancelled');
  assert.equal(reserved.outcome.diagnostics[0].code,'CANCELLED');
  const unknown=restored.attempts.find(a=>a.attemptId==='unknown-id');
  assert.equal(unknown.outcome.effect,'unknown');
  assert.equal(unknown.dispatchCertainty,'unknown');
  assert.deepEqual(restored.events.filter(e=>e.kind==='action.cancelled').map(e=>e.actionId).sort(),['queued','reserved','unknown']);
  if(finish){
    assert.equal(invocations.length,0);
    assert.deepEqual(restored.assessment,restored.events.find(e=>e.kind==='controller.responded'&&e.decision.decisionId==='decision-2').decision.finalAssessment);
    assert.equal(restored.assessment.answer,exact.answer);
  }
  await api.close();
});


// R1.1 uses ordinary provider completion and an actual scoped Store. Only
// operation.finished publication is refused; the accepted Decision survives.
test('C33-R1 accepted Assessment recovery needs management, not the retired Controller', {timeout:10000}, async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'role-orchestrator-r1-final-'));
  const durable=createOperationStateStore(directory);
  await durable.open();
  t.after(async()=>{await durable.close();await fs.rm(directory,{recursive:true,force:true});});
  let failed=0;
  const before=setup({store:{...durable,async commit(id,revision,next,payloads){
    if(next.events.at(-1)?.kind==='operation.finished'){failed++;return {kind:'unavailable'};}
    return durable.commit(id,revision,next,payloads);
  }},respond:i=>final(i,{finalAssessment:{...decision().finalAssessment,answer:'Exact accepted answer 🧪\n'}})});
  const first=await before.api.submit(request({controllerProfile:'primary'}));
  await assert.rejects(first.completion,{code:'STORE_UNAVAILABLE'});
  assert.equal(failed,2);
  await before.api.close();
  const id=first.operation.operationId,prefix=await durable.load(id);
  const accepted=prefix.events.findLast(e=>e.kind==='controller.responded').decision.finalAssessment;
  assert.equal(prefix.status,'active');
  assert.ok(prefix.attempts.every(a=>a.status==='terminal'));
  await durable.assertOperationIdle(id);
  const make=authority=>{
    let resolved=0,n=0;
    const api=createOrchestrator({store:durable,authority,configurationRef:'changed-config',
      limits:{maxInvocations:1,maxConcurrentInvocations:1},ids:{newId:()=> 'r1-local-'+(++n)},
      clock:{now:()=>101,monotonicNow:()=>101},
      async resolveExecution(){resolved++;throw new OrchestrationError('CAPABILITY_UNAVAILABLE','Retired Controller or incompatible settings');}
    });
    return {api,get resolved(){return resolved;}};
  };
  for(const kind of ['foreign','revoked','provider']){
    const grant=createAuthorityGrant({reference:kind==='foreign'?'foreign':'fixture-authority',origin:kind==='provider'?'provider':'user',profileIds:[]});
    if(kind==='revoked')grant.revoke();
    const denied=make(grant);
    try{
      await assert.rejects(denied.api.resume(id),{code:kind==='revoked'?'REVOKED':'PERMISSION_DENIED'});
      assert.equal(denied.resolved,0);
      assert.deepEqual(await durable.load(id),prefix);
      await durable.assertOperationIdle(id);
    }finally{await denied.api.close();}
  }
  const current=make(createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:[]}));
  try{
    const result=await(await current.api.resume(id)).completion;
    assert.equal(current.resolved,0);
    assert.equal(result.status,'finished');
    assert.deepEqual(result.assessment,accepted);
    assert.deepEqual(result.attempts,prefix.attempts);
    assert.deepEqual(result.events.slice(0,prefix.events.length),prefix.events);
    assert.equal(result.events.length,prefix.events.length+1);
    assert.equal(result.generation,prefix.generation);
    assert.equal(result.authorityRef,prefix.authorityRef);
    await durable.assertOperationIdle(id);
    assert.deepEqual(await(await current.api.resume(id)).completion,result);
    assert.equal(current.resolved,0);
    await assert.rejects(current.api.resume(id,{requestId:'new-input',text:'New task'}),{code:'CAPABILITY_UNAVAILABLE'});
    assert.deepEqual(await durable.load(id),result);
  }finally{await current.api.close();}
});


// Real production Decision admission + runtime abort + failed Store write.
// Scoped writer release is the barrier: do not close a runtime while it
// still has Worker obligations (which would add a shutdown cancellation).
for(const fault of ['first-before','second-before','first-after'])test('C33-R1 cancellation publication '+fault+' retains exact final and action attribution',{timeout:15000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'role-orchestrator-r1-cancel-'));
  const durable=createOperationStateStore(directory);
  await durable.open();
  t.after(async()=>{await durable.close();await fs.rm(directory,{recursive:true,force:true});});
  const started=Promise.withResolvers(),released=Promise.withResolvers();
  let active=0,controllers=0,cancels=0,injected=false,operationId;
  const actions=['a','b','quick'].map(actionId=>({actionId,kind:'delegate',roleId:'fixture-worker',profileId:'primary',objective:actionId,contextRefs:[],dependsOn:[],expectedResult:'Result'}));
  const before=setup({maxInvocations:5,maxConcurrentInvocations:4,store:{
    ...durable,
    async releaseOperation(id){
      await durable.releaseOperation(id);
      if(injected&&id===operationId)released.resolve();
    },
    async commit(id,revision,next,...rest){
      const event=next.events.at(-1);
      if(event?.kind==='action.cancelled'&&++cancels===(fault==='second-before'?2:1)){
        injected=true;
        if(fault==='first-after')assert.equal((await durable.commit(id,revision,next,...rest)).kind,'committed');
        return {kind:'unavailable'};
      }
      return durable.commit(id,revision,next,...rest);
    }
  },async respond(i){
    if(i.kind==='delegate'){
      if(i.actionId==='quick'){await started.promise;return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};}
      if(++active===2)started.resolve();
      return abortOnly(i.signal);
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1)return final(i,{contextCursor,finalAssessment:undefined,additions:actions,
      waitPolicy:{kind:'next_completion',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
    return final(i,{contextCursor,cancellations:['a','b'],finalAssessment:{...decision().finalAssessment,answer:'Final before fault 🧪\n'}});
  }});
  try{
    const task=await before.api.submit(request());operationId=task.operation.operationId;
    await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
    await released.promise;
    await durable.assertOperationIdle(operationId);
    const prefix=await durable.load(operationId);
    const accepted=prefix.events.findLast(e=>e.kind==='controller.responded').decision;
    assert.deepEqual(accepted.cancellations,['a','b']);
    assert.equal(prefix.status,'active');
    assert.ok(prefix.attempts.every(a=>a.status==='terminal'));
    assert.equal(prefix.events.filter(e=>e.kind==='action.cancelled').length,fault==='first-before'?0:1);
    assert.deepEqual(before.cancellations.sort(),prefix.attempts.filter(a=>['a','b'].includes(a.actionId)).map(a=>a.attemptId).sort());
    for(const a of prefix.attempts.filter(a=>['a','b'].includes(a.actionId))){
      assert.equal(a.outcome.effect,'unknown');
      assert.equal(a.outcome.terminal,'unknown');
      assert.equal(a.outcome.diagnostics[0].code,'CANCELLED');
    }
    await before.api.close();
    // Interrupt the first recovery at the first missing cancellation record.
    let retryFault=true;
    const restarted=setup({store:{...durable,async commit(id,revision,next,...rest){
      if(retryFault&&next.events.at(-1)?.kind==='action.cancelled'){retryFault=false;return {kind:'unavailable'};}
      return durable.commit(id,revision,next,...rest);
    }},idPrefix:'r1-recovered-',maxInvocations:5,maxConcurrentInvocations:4,
      async respond(){assert.fail('accepted final must not invoke a provider');}});
    try{
      await assert.rejects(async()=>await(await restarted.api.resume(operationId)).completion,{code:'STORE_UNAVAILABLE'});
      assert.equal(retryFault,false);
      assert.deepEqual(await durable.load(operationId),prefix);
      await durable.assertOperationIdle(operationId);
      const result=await(await restarted.api.resume(operationId)).completion;
      assert.equal(result.status,'finished');
      assert.deepEqual(result.assessment,accepted.finalAssessment);
      assert.deepEqual(result.attempts,prefix.attempts,'terminal Attempt attribution is not retroactively rewritten');
      assert.deepEqual(result.events.slice(0,prefix.events.length),prefix.events);
      assert.deepEqual(result.events.filter(e=>e.kind==='action.cancelled').map(e=>e.actionId).sort(),['a','b']);
      const facts=coordinationFacts(result);
      assert.deepEqual(facts.cancellations.filter(c=>!c.attemptId).map(c=>[c.actionId,c.source]).sort(),[['a','superseded'],['b','superseded']]);
      assert.equal(facts.unresolvedAttempts.length,2);
      assert.equal(restarted.invocations.length,0);
      assert.deepEqual(await(await restarted.api.resume(operationId)).completion,result);
      await durable.assertOperationIdle(operationId);
    }finally{await restarted.api.close();}
  }finally{started.resolve();await before.api.close();}
});

// A Worker result is committed while the Controller is running. Its
// contextCursor predates that receipt, so the final+wait is admissible.
// Compare uninterrupted completion and the same accepted Decision with
// operation.finished publication failing twice (transition retry).
for(const fault of [false,true])test('C33-R1 final with wait and already terminal unseen result '+(fault?'recovers':'finishes'),{timeout:10000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const controllerEntered=Promise.withResolvers(),workerCommitted=Promise.withResolvers();
  let controllers=0,workerId,finalFailures=0;
  const action={kind:'delegate',roleId:'fixture-worker',actionId:'worker',profileId:'primary',objective:'Worker',contextRefs:[],dependsOn:[],expectedResult:'Result'};
  const waitPolicy={kind:'next_completion',targets:[{kind:'action',id:'worker'}]};
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const event=next.events.at(-1);
    if(fault&&event?.kind==='operation.finished'){finalFailures++;return {kind:'unavailable'};}
    const result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&event?.kind==='attempt.outcome'&&event.outcome.attemptId===workerId)workerCommitted.resolve();
    return result;
  }},maxInvocations:4,maxConcurrentInvocations:2,async respond(i){
    if(i.kind==='delegate'){workerId=i.attemptId;await controllerEntered.promise;return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};}
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1)return final(i,{contextCursor,finalAssessment:undefined,additions:[action],nextController:{continue:true}});
    if(controllers===2){
      controllerEntered.resolve();await workerCommitted.promise;
      return final(i,{contextCursor,waitPolicy,finalAssessment:{...decision().finalAssessment,answer:'Unseen result final'}});
    }
    return final(i,{finalAssessment:{...decision().finalAssessment,answer:'Unexpected extra inference'}});
  }});
  try{
    const task=await fx.api.submit(request());
    let prefix;
    if(fault){
      await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
      prefix=await store.load(task.operation.operationId);assert.equal(finalFailures,2);
    }else prefix=await task.completion;
    assert.equal(controllers,2);
    const accepted=prefix.events.findLast(e=>e.kind==='controller.responded');
    const receipt=prefix.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===workerId);
    assert.ok(receipt+1>accepted.decision.contextCursor);
    assert.ok(receipt<prefix.events.indexOf(accepted));
    assert.deepEqual(accepted.decision.waitPolicy,waitPolicy);
    if(fault){
      await fx.api.close();
      const after=setup({store,idPrefix:'r1-wait-recovered-',maxInvocations:4,maxConcurrentInvocations:2});
      try{
        const result=await(await after.api.resume(prefix.operationId)).completion;
        assert.equal(result.status,'finished');
        assert.equal(after.invocations.length,0);
        assert.deepEqual(result.assessment,accepted.decision.finalAssessment);
      }finally{await after.api.close();}
    }else assert.deepEqual(prefix.assessment,accepted.decision.finalAssessment);
  }finally{controllerEntered.resolve();await fx.api.close();}
});

// A terminal receipt AFTER acceptance does not prove that the model's
// wait-for-result decision was an immediate final. Interruption before the
// next Controller reservation must not turn it into one.
for(const fault of [false,true])test('C33-R1 final with wait and live Worker retains continuation '+(fault?'on recovery':'without interruption'),{timeout:10000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const workerEntered=Promise.withResolvers(),releaseWorker=Promise.withResolvers();
  let controllers=0,workerId,interrupted=false;
  const action={kind:'delegate',roleId:'fixture-worker',actionId:'worker',profileId:'primary',objective:'Worker',contextRefs:[],dependsOn:[],expectedResult:'Result'};
  const waitPolicy={kind:'next_completion',targets:[{kind:'action',id:'worker'}]};
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const event=next.events.at(-1);
    if(fault&&event?.kind==='attempt.reserved'&&event.actionId===event.attemptId&&controllers===2){
      interrupted=true;return {kind:'unavailable'};
    }
    const result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&event?.kind==='controller.responded'&&event.decision.finalAssessment?.answer==='Provisional assessment')releaseWorker.resolve();
    return result;
  }},maxInvocations:4,maxConcurrentInvocations:2,async respond(i){
    if(i.kind==='delegate'){workerId=i.attemptId;workerEntered.resolve();await releaseWorker.promise;return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};}
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1)return final(i,{contextCursor,finalAssessment:undefined,additions:[action],nextController:{continue:true}});
    if(controllers===2){await workerEntered.promise;return final(i,{contextCursor,waitPolicy,finalAssessment:{...decision().finalAssessment,answer:'Provisional assessment'}});}
    return final(i,{finalAssessment:{...decision().finalAssessment,answer:'Assessment after result'}});
  }});
  try{
    const task=await fx.api.submit(request());
    let prefix;
    if(fault){
      await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
      assert.equal(interrupted,true);
      prefix=await store.load(task.operation.operationId);
    }else prefix=await task.completion;
    const accepted=prefix.events.find(e=>e.kind==='controller.responded'&&e.decision.finalAssessment?.answer==='Provisional assessment');
    assert.ok(accepted);
    const receipt=prefix.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===workerId);
    assert.ok(receipt>prefix.events.indexOf(accepted));
    if(fault){
      assert.equal(controllers,2);
      await fx.api.close();
      const after=setup({store,idPrefix:'r1-live-wait-',maxInvocations:4,maxConcurrentInvocations:2,
        respond:i=>final(i,{finalAssessment:{...decision().finalAssessment,answer:'Assessment after result'}})});
      try{
        const result=await(await after.api.resume(prefix.operationId)).completion;
        assert.equal(result.status,'finished');
        assert.equal(result.assessment.answer,'Assessment after result');
        assert.equal(after.invocations.length,1);
        assert.equal(after.invocations[0].kind,'controller');
      }finally{await after.api.close();}
    }else{
      assert.equal(controllers,3);
      assert.equal(prefix.status,'finished');
      assert.equal(prefix.assessment.answer,'Assessment after result');
    }
  }finally{workerEntered.resolve();releaseWorker.resolve();await fx.api.close();}
});


for(const publish of [false,true])test('C33-R1 controller Decision '+(publish?'lost acknowledgement':'unpublished failure')+' preserves admission authority',{timeout:10000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'role-orchestrator-r1-decision-'));
  const durable=createOperationStateStore(directory);await durable.open();
  t.after(async()=>{await durable.close();await fs.rm(directory,{recursive:true,force:true});});
  let injected=false;
  const action={kind:'delegate',roleId:'fixture-worker',actionId:'worker',profileId:'primary',objective:'Worker',contextRefs:[],dependsOn:[],expectedResult:'Result'};
  const before=setup({store:{...durable,async commit(id,revision,next,...rest){
    if(!injected&&next.events.at(-1)?.kind==='controller.responded'){
      injected=true;
      if(publish)assert.equal((await durable.commit(id,revision,next,...rest)).kind,'committed');
      return {kind:'unavailable'};
    }
    return durable.commit(id,revision,next,...rest);
  }},maxInvocations:4,respond:i=>final(i,{finalAssessment:undefined,additions:[action],
    waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}})});
  const task=await before.api.submit(request());
  await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
  assert.equal(injected,true);assert.equal(before.invocations.length,1);
  const id=task.operation.operationId,prefix=await durable.load(id);
  assert.equal(prefix.events.filter(e=>e.kind==='controller.responded').length,publish?1:0);
  assert.equal(prefix.attempts.length,1);
  await durable.assertOperationIdle(id);await before.api.close();
  const after=setup({store:durable,idPrefix:'r1-decision-',maxInvocations:4,respond:i=>i.kind==='delegate'?
    {dispatchCertainty:'sent',outcome:outcome(i.attemptId),output:'Authorized result'}:final(i)});
  try{
    const result=await(await after.api.resume(id)).completion;
    assert.equal(result.status,'finished');
    assert.deepEqual(result.events.slice(0,prefix.events.length),prefix.events);
    assert.deepEqual(after.invocations.map(i=>i.kind),publish?['delegate','controller']:['controller']);
    assert.equal(result.attempts.filter(a=>a.actionId==='worker').length,publish?1:0);
    await durable.assertOperationIdle(id);
  }finally{await after.api.close();}
});


// Exercise the real scoped Store, actual Decision admission and the same
// runtime's Worker cleanup. resolveExecution is an existing Application port,
// not a claim that the CLI hot-reloads its configuration.
for(const fault of ['record-before','decision-after','decision-before','record-before-detached','record-before-stop','decision-after-retry','decision-after-retry-after','decision-after-denied'])for(const retired of [false,true]){
  if(fault==='decision-before'&&retired)continue;
  if(['record-before-detached','record-before-stop','decision-after-retry','decision-after-retry-after','decision-after-denied'].includes(fault)&&!retired)continue;
  test('C33-R2 retained Worker recovery '+fault+' '+(retired?'retired':'lookup'),{timeout:12000},async t=>{
    const dir=await fs.mkdtemp(join(tmpdir(),'ro-r2-retained-'));
    const durable=createOperationStateStore(dir);await durable.open();
    t.after(async()=>{await durable.close();await fs.rm(dir,{recursive:true,force:true});});
    const started=Promise.withResolvers(),cleanup=Promise.withResolvers(),release=Promise.withResolvers(),
      looked=Promise.withResolvers(),lookupRelease=Promise.withResolvers(),cancelled=Promise.withResolvers(),
      slowTerminal=Promise.withResolvers(),released=Promise.withResolvers();
    const profile={profileId:'primary',providerId:'fixture',model:'fake'};
    const limits={maxInvocations:6,maxConcurrentInvocations:3};
    const catalog={async list(){return [{kind:'profile',value:profile},workerRole(profile.profileId)];},async resolve(){}};
    let injected=false,controllers=0,resolutions=0,n=0,opens=0,closes=0,lookups=0,slowSignal;
    const calls=[],cancels=[];
    let cleanupTimer,operationId,retryFault=fault.startsWith('decision-after-retry'),confirmationFault=fault==='decision-after-retry-after';
    const grant=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary']});
    const provider={
      async describe(){return {providerId:'fixture',maxConcurrency:3,capabilities:{'attempt.status':{support:'supported',source:'negotiated'}}};},
      async open(){opens++;return {sessionId:'session-'+opens};},
      async invoke(session,i){
        session.action=i.actionId;calls.push(i);
        if(i.kind==='delegate'){
          if(i.actionId==='slow'){slowSignal=i.signal;started.resolve();return abortOnly(i.signal);}
          await started.promise;
          return {dispatchCertainty:'unknown',outcome:outcome(i.attemptId,{terminal:'unknown',effect:'unknown'})};
        }
        const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
        if(++controllers===1){
          const additions=['slow','quick'].map(actionId=>({kind:'delegate',roleId:'fixture-worker',actionId,profileId:'primary',objective:actionId,contextRefs:[],dependsOn:[],expectedResult:'Result'}));
          return final(i,{contextCursor,finalAssessment:undefined,additions,waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:'quick'}]}});
        }
        return final(i,{contextCursor,cancellations:['slow'],finalAssessment:{...decision().finalAssessment,answer:'Exact accepted final 🧪\n'}});
      },
      async cancel(_session,id){cancels.push(id);cancelled.resolve();},
      async close(session){closes++;if(session.action==='slow'){cleanup.resolve();await release.promise;}},
      async lookupStatus(){lookups++;looked.resolve();await lookupRelease.promise;return {status:'unavailable'};}
    };
    const store={...durable,async releaseOperation(id){await durable.releaseOperation(id);if(id===operationId)released.resolve();},async commit(id,revision,next,...rest){
      const e=next.events.at(-1);
      const target=fault.startsWith('record-before')?e?.kind==='action.cancelled':
        e?.kind==='controller.responded'&&e.decision.cancellations.includes('slow');
      if(!injected&&target){
        injected=true;
        if(fault.startsWith('decision-after'))assert.equal((await durable.commit(id,revision,next,...rest)).kind,'committed');
        return {kind:'unavailable'};
      }
      if(retryFault&&e?.kind==='action.cancelled'){
        retryFault=false;
        if(fault==='decision-after-retry-after')assert.equal((await durable.commit(id,revision,next,...rest)).kind,'committed');
        return {kind:'unavailable'};
      }
      if(confirmationFault&&next.revision===revision&&e?.kind==='action.cancelled'){
        confirmationFault=false;return {kind:'unavailable'};
      }
      const result=await durable.commit(id,revision,next,...rest);
      if(result.kind==='committed'&&e?.kind==='attempt.outcome'&&next.attempts.some(a=>a.actionId==='slow'&&a.attemptId===e.outcome.attemptId))slowTerminal.resolve();
      return result;
    }};
    const api=createOrchestrator({store,authority:grant,
      ...(fault==='record-before-detached'&&{schedule(ms,callback){assert.equal(ms,2000);cleanupTimer=callback;return()=>{};}}),
      configurationRef:'test-config',limits,clock:{now:()=>100,monotonicNow:()=>100},ids:{newId:()=> 'r2-'+ ++n},
      providerFor:()=>provider,async resolveExecution(){
        if(++resolutions>1&&retired)throw new OrchestrationError('CAPABILITY_UNAVAILABLE','Retired Controller');
        return {provider,catalog,profile,limits,invocationTimeoutMs:null};
      }});
    try{
      const first=await api.submit(request());operationId=first.operation.operationId;
      await assert.rejects(first.completion,{code:'STORE_UNAVAILABLE'});
      const id=operationId;let prefix=await durable.load(id);
      assert.equal(injected,true);assert.equal(prefix.status,'active');
      assert.equal(durable.ownsOperation(id),true);
      assert.equal(prefix.attempts.find(a=>a.actionId==='slow').status,'dispatched');
      assert.equal(prefix.events.filter(e=>e.kind==='controller.responded'&&e.decision.cancellations.includes('slow')).length,fault==='decision-before'?0:1);
      assert.equal(slowSignal.aborted,fault.startsWith('record-before'));
      const accepted=prefix.events.findLast(e=>e.kind==='controller.responded').decision.finalAssessment;
      if(fault==='decision-before'){
        assert.equal(cancels.length,0);
        const resumed=await api.resume(id);
        await looked.promise;
        assert.equal(slowSignal.aborted,false,'unpublished Decision does not cancel live work');
        lookupRelease.resolve();release.resolve();
        const result=await resumed.completion;
        assert.equal(result.status,'finished');assert.equal(resolutions,2);
        assert.equal(lookups,1);assert.equal(controllers,3);
        return;
      }
      if(fault==='decision-after-denied'){
        grant.revoke();
        await assert.rejects(api.resume(id),{code:'REVOKED'});
        assert.equal(slowSignal.aborted,false);assert.equal(cancels.length,0);assert.equal(resolutions,1);
        assert.deepEqual(await durable.load(id),prefix);return;
      }
      if(fault.startsWith('decision-after-retry')){
        const failed=await api.resume(id);
        await assert.rejects(failed.completion,{code:'STORE_UNAVAILABLE'});
        assert.equal(retryFault,false);assert.equal(slowSignal.aborted,false);
        if(fault==='decision-after-retry-after'){
          const visible=await durable.load(id);
          assert.deepEqual(visible.events.slice(0,prefix.events.length),prefix.events);
          assert.equal(visible.events.at(-1).kind,'action.cancelled');
          const retry=await api.resume(id);
          const failure=await Promise.race([retry.completion.then(()=>({completed:true}),error=>({error})),cancelled.promise.then(()=>({aborted:true}))]);
          assert.equal(failure.error?.code,'STORE_UNAVAILABLE','unconfirmed technical record must not stop live work');
          assert.equal(confirmationFault,false);assert.equal(slowSignal.aborted,false);
          assert.deepEqual(await durable.load(id),visible);
          prefix=visible;
        }else assert.deepEqual(await durable.load(id),prefix);
      }
      if(fault==='record-before-detached'){
        await cleanup.promise;cleanupTimer();await slowTerminal.promise;
        await new Promise(resolve=>setImmediate(resolve));
        prefix=await durable.load(id);
        assert.ok(prefix.attempts.every(a=>a.status==='terminal'));
        assert.ok(prefix.events.flatMap(e=>e.observations??[]).some(o=>o.value?.slotRetained===true));
        assert.equal(durable.ownsOperation(id),true);
      }
      let notifications=0;
      const resumed=await api.resume(id,undefined,acceptedId=>{assert.equal(acceptedId,id);notifications++;},false,'r2-resume');
      await cancelled.promise;
      await cleanup.promise;
      const duplicate=await api.resume(id);
      if(fault!=='record-before-detached')assert.equal(duplicate.completion,resumed.completion);
      else assert.equal((await duplicate.completion).status,'finished');
      assert.equal(durable.ownsOperation(id),true);
      assert.equal(notifications,1);
      if(fault==='record-before-stop'){
        await assert.rejects(api.cancel(id,'client',true,prefix.request.requestId),{code:'STALE_CANCELLATION'});
        await api.cancel(id,'client',true,'r2-resume');
        release.resolve();
        const result=await resumed.completion;
        assert.equal(result.status,'cancelled');assert.equal(result.cancellation,'client');
        assert.equal(result.assessment,undefined);
        assert.equal(controllers,2);assert.equal(resolutions,1);assert.equal(lookups,0);
        await durable.assertOperationIdle(id);return;
      }
      if(fault!=='record-before-detached')release.resolve();
      const raced=await Promise.race([resumed.completion.then(state=>({state})),looked.promise.then(()=>({blocked:true}))]);
      assert.ok(!raced.blocked,'applicable final must not enter optional lookup');
      const result=raced.state;
      assert.equal(result.status,'finished');
      assert.deepEqual(result.assessment,accepted);
      assert.equal(result.generation,prefix.generation);
      assert.deepEqual(result.events.slice(0,prefix.events.length),prefix.events);
      assert.equal(result.attempts.find(a=>a.actionId==='slow').outcome.effect,'unknown');
      assert.equal(result.attempts.find(a=>a.actionId==='quick').outcome.effect,'unknown');
      assert.equal(resolutions,1);assert.equal(controllers,2);assert.equal(calls.length,4);
      assert.equal(opens,4);assert.equal(closes,4);assert.equal(cancels.length,1);assert.equal(lookups,0);
      assert.equal(result.events.filter(e=>e.kind==='operation.finished').length,1);
      await assert.rejects(api.cancel(id,'client',true,'r2-resume'),{code:'STALE_CANCELLATION'});
      if(fault==='record-before-detached'){
        assert.equal(durable.ownsOperation(id),true,'terminal final does not release a retained late writer');
        const peer=createOperationStateStore(dir);await peer.open();
        const other=setup({store:peer,idPrefix:'r2-peer-'});
        try{
          await assert.rejects(peer.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
          const independent=await(await other.api.submit(request({requestId:'independent'}))).completion;
          assert.equal(independent.status,'finished');
          const peerBefore=await peer.load(independent.operationId);
          release.resolve();await released.promise;
          assert.deepEqual((await durable.load(id)).assessment,accepted);
          assert.ok((await durable.load(id)).events.flatMap(e=>e.observations??[]).some(o=>o.value?.status==='detached'));
          assert.deepEqual(await peer.load(independent.operationId),peerBefore);
        }finally{await other.api.close();await peer.close();}
      }
      await durable.assertOperationIdle(id);
    }finally{release.resolve();lookupRelease.resolve();started.resolve();await api.close();}
  });
}

// Rejected before reservation is a durable closure, unlike mere deferral.
// The unseen result arrives during the second Controller invocation.
for(const fault of [false,true])test('C33-R2 final with wait after rejected Action '+(fault?'recovers':'finishes'),{timeout:10000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const controllerEntered=Promise.withResolvers(),workerCommitted=Promise.withResolvers(),rejected=Promise.withResolvers();
  let controllers=0,workerId;
  const action={kind:'delegate',roleId:'fixture-worker',actionId:'worker',profileId:'primary',objective:'Worker',contextRefs:[],dependsOn:[],expectedResult:'Result'};
  const rejectedAction={...action,actionId:'absent',profileId:'not-configured'};
  const waitPolicy={kind:'next_completion',targets:[{kind:'action',id:'worker'}]};
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1);
    if(fault&&e?.kind==='operation.finished')return {kind:'unavailable'};
    const result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&e?.kind==='action.rejected'&&e.actionId==='absent')rejected.resolve();
    if(result.kind==='committed'&&e?.kind==='attempt.outcome'&&e.outcome.attemptId===workerId)workerCommitted.resolve();
    return result;
  }},maxInvocations:3,maxConcurrentInvocations:2,async respond(i){
    if(i.kind==='delegate'){workerId=i.attemptId;await controllerEntered.promise;return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};}
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1)return final(i,{contextCursor,finalAssessment:undefined,additions:[rejectedAction,action],nextController:{continue:true}});
    if(controllers===2){
      await rejected.promise;controllerEntered.resolve();await workerCommitted.promise;
      return final(i,{contextCursor,waitPolicy,finalAssessment:{...decision().finalAssessment,answer:'Exact unseen result after rejection'}});
    }
    assert.fail('unexpected Controller');
  }});
  try{
    const first=await fx.api.submit(request());
    let prefix;
    if(fault){await assert.rejects(first.completion,{code:'STORE_UNAVAILABLE'});prefix=await store.load(first.operation.operationId);}
    else prefix=await first.completion;
    assert.equal(controllers,2);
    assert.ok(prefix.events.some(e=>e.kind==='action.rejected'&&e.actionId==='absent'));
    assert.ok(!prefix.attempts.some(a=>a.actionId==='absent'));
    const accepted=prefix.events.findLast(e=>e.kind==='controller.responded').decision;
    assert.deepEqual(accepted.waitPolicy,waitPolicy);
    if(fault){
      await fx.api.close();
      const restarted=setup({store,idPrefix:'r2-rejected-',maxInvocations:3,maxConcurrentInvocations:2});
      try{
        const result=await(await restarted.api.resume(prefix.operationId)).completion;
        assert.equal(result.status,'finished');assert.deepEqual(result.assessment,accepted.finalAssessment);
        assert.equal(restarted.invocations.length,0);
      }finally{await restarted.api.close();}
    }else{assert.equal(prefix.status,'finished');assert.deepEqual(prefix.assessment,accepted.finalAssessment);}
  }finally{controllerEntered.resolve();await fx.api.close();}
});


// A cancellation closes an admitted Action even if no reservation ever
// existed. Deferred alone is not closure. Exercise both one generation and
// an ordinary user continuation from a completed Operation.
for(const previousGeneration of [false,true])for(const fault of [false,true])test('C33-R2 cancelled unreserved Action '+(previousGeneration?'previous generation':'same generation')+' '+(fault?'recovers':'finishes'),{timeout:10000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const deferred=Promise.withResolvers(),controllerEntered=Promise.withResolvers(),workerCommitted=Promise.withResolvers();
  let controllers=0,workerId;
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
  const wait=id=>({kind:'next_completion',targets:[{kind:'action',id}]});
  const maxInvocations=previousGeneration?6:5;
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1);
    if(fault&&e?.kind==='operation.finished'&&e.assessment.answer==='Exact after cancellation')return {kind:'unavailable'};
    const result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&e?.kind==='action.deferred'&&e.actionId==='withdrawn')deferred.resolve();
    if(result.kind==='committed'&&e?.kind==='attempt.outcome'&&e.outcome.attemptId===workerId)workerCommitted.resolve();
    return result;
  }},maxInvocations,maxConcurrentInvocations:2,async respond(i){
    if(i.kind==='delegate'){
      assert.notEqual(i.actionId,'withdrawn');
      if(i.actionId==='first')await deferred.promise;
      else{workerId=i.attemptId;await controllerEntered.promise;}
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1)return final(i,{contextCursor,finalAssessment:undefined,
      additions:[action('first'),{...action('withdrawn'),dependsOn:[{actionId:'first',kind:'after_model_acceptance'}]}],waitPolicy:wait('first')});
    if(controllers===2){
      if(previousGeneration)return final(i,{contextCursor,cancellations:['withdrawn']});
      return final(i,{contextCursor,finalAssessment:undefined,cancellations:['withdrawn'],additions:[action('unseen')],nextController:{continue:true}});
    }
    if(previousGeneration&&controllers===3)return final(i,{contextCursor,finalAssessment:undefined,additions:[action('unseen')],nextController:{continue:true}});
    assert.equal(controllers,previousGeneration?4:3);
    controllerEntered.resolve();await workerCommitted.promise;
    return final(i,{contextCursor,waitPolicy:wait('unseen'),finalAssessment:{...decision().finalAssessment,answer:'Exact after cancellation'}});
  }});
  try{
    let task=await fx.api.submit(request());
    if(previousGeneration){
      const first=await task.completion;assert.equal(first.status,'finished');
      task=await fx.api.resume(first.operationId,{requestId:'r2-follow',text:'Continue'});
    }
    let prefix;
    if(fault){await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});prefix=await store.load(task.operation.operationId);}
    else prefix=await task.completion;
    const finalDecision=prefix.events.findLast(e=>e.kind==='controller.responded').decision;
    assert.ok(prefix.events.some(e=>e.kind==='action.cancelled'&&e.actionId==='withdrawn'));
    assert.ok(!prefix.attempts.some(a=>a.actionId==='withdrawn'));
    assert.equal(prefix.attempts.length,maxInvocations);
    if(fault){
      await fx.api.close();
      const restarted=setup({store,idPrefix:'r2-cancelled-',maxInvocations,maxConcurrentInvocations:2});
      try{
        const result=await(await restarted.api.resume(prefix.operationId)).completion;
        assert.equal(result.status,'finished');assert.deepEqual(result.assessment,finalDecision.finalAssessment);
        assert.equal(restarted.invocations.length,0);
        assert.equal(result.generation,prefix.generation);
      }finally{await restarted.api.close();}
    }else{assert.equal(prefix.status,'finished');assert.deepEqual(prefix.assessment,finalDecision.finalAssessment);}
  }finally{deferred.resolve();controllerEntered.resolve();await fx.api.close();}
});

test('C33-R2 lost cancellation ACK fences an opening Worker and its dependent without stopping independent peer',{timeout:12000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const opening=Promise.withResolvers(),openRelease=Promise.withResolvers(),peerEntered=Promise.withResolvers(),peerRelease=Promise.withResolvers(),
    settled=Promise.withResolvers();
  const primary={profileId:'primary',providerId:'fixture',model:'fake'},second={...primary,profileId:'opening'};
  let controllers=0,injected=false,mainId;
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1);
    const result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&id===mainId&&e?.kind==='controller.responded'&&e.decision.cancellations.includes('opening')&&!injected){
      injected=true;return {kind:'unavailable'};
    }
    if(result.kind==='committed'&&id===mainId&&e?.kind==='attempt.outcome'&&next.attempts.some(a=>a.actionId==='opening'&&a.attemptId===e.outcome.attemptId))settled.resolve();
    return result;
  }},maxInvocations:6,maxConcurrentInvocations:4,profile:primary,
    extraCatalog:[{kind:'profile',value:second},
      {kind:'role',value:{id:'fixture-opening',instructions:'Execute the fixture opening.',preferredProfiles:['opening']}}],
    authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','opening']}),
    async open(_signal,profile){if(profile.profileId==='opening'){opening.resolve();await openRelease.promise;}},
    async respond(i){
      if(i.kind==='delegate'){
        assert.equal(i.actionId,'quick');await opening.promise;return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
      }
      if(i.context[0].value==='peer'){peerEntered.resolve();await peerRelease.promise;return final(i);}
      const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
      if(++controllers===1){
        const additions=['opening','quick','dependent'].map(actionId=>({kind:'delegate',actionId,roleId:actionId==='opening'?'fixture-opening':'fixture-worker',profileId:actionId==='opening'?'opening':'primary',
          objective:actionId,contextRefs:[],expectedResult:'Result',dependsOn:actionId==='dependent'?[{actionId:'opening',kind:'after_terminal'}]:[]}));
        return final(i,{contextCursor,finalAssessment:undefined,additions,waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:'quick'}]}});
      }
      return final(i,{contextCursor,cancellations:['opening','dependent'],finalAssessment:{...decision().finalAssessment,answer:'Final after opening withdrawal'}});
    }});
  try{
    const peer=await fx.api.submit(request({requestId:'peer',text:'peer'}));await peerEntered.promise;
    const peerBefore=await store.load(peer.operation.operationId);
    const main=await fx.api.submit(request());mainId=main.operation.operationId;
    await assert.rejects(main.completion,{code:'STORE_UNAVAILABLE'});
    const prefix=await store.load(mainId);assert.equal(injected,true);
    assert.equal(prefix.attempts.find(a=>a.actionId==='opening').status,'reserved');
    assert.ok(!prefix.events.some(e=>e.kind==='action.cancelled'));
    openRelease.resolve();await settled.promise;
    const result=await(await fx.api.resume(mainId)).completion;
    assert.equal(result.status,'finished');assert.equal(result.assessment.answer,'Final after opening withdrawal');
    assert.ok(!result.attempts.some(a=>a.actionId==='dependent'));
    const a=result.attempts.find(a=>a.actionId==='opening');
    assert.equal(a.dispatchCertainty,'not_sent');assert.equal(a.outcome.effect,'none');
    assert.ok(!result.events.some(e=>e.kind==='attempt.dispatched'&&e.attemptId===a.attemptId));
    assert.deepEqual(fx.invocations.filter(i=>i.operationId===mainId).map(i=>i.kind==='delegate'?i.actionId:i.kind).sort(),['controller','controller','quick']);
    assert.deepEqual(await store.load(peer.operation.operationId),peerBefore);
    assert.equal(fx.invocations.find(i=>i.operationId===peer.operation.operationId).signal.aborted,false);
    peerRelease.resolve();assert.equal((await peer.completion).status,'finished');
  }finally{opening.resolve();openRelease.resolve();peerEntered.resolve();peerRelease.resolve();await fx.api.close();}
});


test('C33-R2 local atomic final acceptance precedes publication; cancellation remains correlated',{timeout:10000},async t=>{
  const dir=await fs.mkdtemp(join(tmpdir(),'ro-r2-local-boundary-'));
  const durable=createOperationStateStore(dir);await durable.open();
  t.after(async()=>{await durable.close();await fs.rm(dir,{recursive:true,force:true});});
  const first=setup({store:{...durable,async commit(id,revision,next,...rest){
    if(next.events.at(-1)?.kind==='operation.finished')return {kind:'unavailable'};
    return durable.commit(id,revision,next,...rest);
  }}});
  const submitted=await first.api.submit(request());
  await assert.rejects(submitted.completion,{code:'STORE_UNAVAILABLE'});
  await first.api.close();
  const id=submitted.operation.operationId,prefix=await durable.load(id);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let mode='fail',notifications=0,acquisitions=0,n=0,resolutions=0;
  const store={...durable,
    async acquireOperation(...args){acquisitions++;return durable.acquireOperation(...args);},
    async commit(op,revision,next,...rest){
      if(next.events.at(-1)?.kind==='operation.finished'){
        if(mode==='fail')return {kind:'unavailable'};
        assert.equal(notifications,2,'acceptance must precede actual settlement publication');
        entered.resolve();await release.promise;
      }
      return durable.commit(op,revision,next,...rest);
    }};
  const api=createOrchestrator({store,authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:[]}),
    configurationRef:'changed',limits:{maxInvocations:1,maxConcurrentInvocations:1},ids:{newId:()=> 'r2-atomic-'+ ++n},
    clock:{now:()=>101,monotonicNow:()=>101},
    async resolveExecution(){resolutions++;throw new OrchestrationError('CAPABILITY_UNAVAILABLE','Retired Controller');}});
  const accept=accepted=>{assert.equal(accepted,id);notifications++;};
  try{
    await assert.rejects(api.resume(id,undefined,accept,false,'pre-abort',AbortSignal.abort()),{code:'CANCELLED'});
    assert.equal(notifications,0);assert.deepEqual(await durable.load(id),prefix);
    await assert.rejects(api.resume(id,undefined,accept,false,'failed'),{code:'STORE_UNAVAILABLE'});
    assert.equal(notifications,1);assert.deepEqual(await durable.load(id),prefix);
    mode='hold';
    const pending=api.resume(id,undefined,accept,false,'atomic');
    await entered.promise;
    assert.equal(notifications,2);
    const stop=api.cancel(id,'client',true,'atomic');stop.catch(()=>{});
    const oldStop=api.cancel(id,'client',true,prefix.request.requestId);oldStop.catch(()=>{});
    release.resolve();
    const result=await(await pending).completion;
    await assert.rejects(stop,{code:'STALE_CANCELLATION'});
    await assert.rejects(oldStop,{code:'STALE_CANCELLATION'});
    assert.equal(result.status,'finished');
    assert.deepEqual(result.assessment,prefix.events.findLast(e=>e.kind==='controller.responded').decision.finalAssessment);
    assert.equal(result.generation,prefix.generation);
    const count=acquisitions;
    assert.deepEqual(await(await api.resume(id)).completion,await durable.load(id));
    assert.equal(acquisitions,count);assert.equal(resolutions,0);
    assert.equal(durable.ownsOperation(id),false);
  }finally{release.resolve();await api.close();}
});


// Two equivalent dependents contend for one actual shared resource slot.
// Whichever reserves first is held; the other is observed in the real queue.
// The Controller's cancellation Decision is then durably published without ACK.
test('C33-R2 lost cancellation ACK fences actual resource queue and opening Worker',{timeout:15000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const opening=Promise.withResolvers(),openRelease=Promise.withResolvers(),peerEntered=Promise.withResolvers(),
    peerRelease=Promise.withResolvers(),controllerEntered=Promise.withResolvers(),activeDependent=Promise.withResolvers(),
    queuedDependent=Promise.withResolvers(),openingSettled=Promise.withResolvers();
  const profile={profileId:'primary',providerId:'fixture',model:'fake'},openProfile={...profile,profileId:'opening'};
  let controllers=0,injected=false,mainId;
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1),result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&id===mainId){
      if(e?.kind==='action.deferred'&&e.resource==='concurrency'&&e.actionId.startsWith('dependent-'))queuedDependent.resolve(e.actionId);
      if(e?.kind==='controller.responded'&&e.decision.cancellations.includes('opening')&&!injected){
        injected=true;return {kind:'unavailable'};
      }
      if(e?.kind==='attempt.outcome'&&next.attempts.some(a=>a.actionId==='opening'&&a.attemptId===e.outcome.attemptId))openingSettled.resolve();
    }
    return result;
  }},maxInvocations:6,maxConcurrentInvocations:4,profile,
    extraCatalog:[{kind:'profile',value:openProfile},
      {kind:'role',value:{id:'fixture-opening',instructions:'Execute the fixture opening.',preferredProfiles:['opening']}}],
    authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','opening']}),
    async open(_signal,p){if(p.profileId==='opening'){opening.resolve();await openRelease.promise;}},
    async respond(i){
      if(i.kind==='delegate'){
        if(i.actionId==='quick'){await Promise.all([opening.promise,controllerEntered.promise]);return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};}
        assert.ok(i.actionId.startsWith('dependent-'));
        activeDependent.resolve(i.actionId);return abortOnly(i.signal);
      }
      if(i.context[0].value==='peer'){peerEntered.resolve();await peerRelease.promise;return final(i);}
      const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
      if(++controllers===1){
        const additions=['opening','quick','dependent-a','dependent-b'].map(actionId=>({kind:'delegate',actionId,
          roleId:actionId==='opening'?'fixture-opening':'fixture-worker',profileId:actionId==='opening'?'opening':'primary',objective:actionId,contextRefs:[],expectedResult:'Result',
          dependsOn:actionId.startsWith('dependent-')?[{actionId:'quick',kind:'after_terminal'}]:[]}));
        return final(i,{contextCursor,finalAssessment:undefined,additions,nextController:{continue:true}});
      }
      controllerEntered.resolve();
      const [active,queued]=await Promise.all([activeDependent.promise,queuedDependent.promise]);
      assert.notEqual(active,queued);
      return final(i,{contextCursor,cancellations:['opening',active,queued],finalAssessment:{...decision().finalAssessment,answer:'Final after queued withdrawal'}});
    }});
  try{
    const peer=await fx.api.submit(request({requestId:'peer',text:'peer'}));await peerEntered.promise;
    const peerBefore=await store.load(peer.operation.operationId);
    const main=await fx.api.submit(request());mainId=main.operation.operationId;
    await assert.rejects(main.completion,{code:'STORE_UNAVAILABLE'});
    const active=await activeDependent.promise,queued=await queuedDependent.promise;
    const prefix=await store.load(mainId);assert.equal(injected,true);
    assert.ok(prefix.events.some(e=>e.kind==='action.deferred'&&e.resource==='concurrency'&&e.actionId===queued));
    assert.equal(prefix.attempts.find(a=>a.actionId==='opening').status,'reserved');
    assert.equal(prefix.attempts.find(a=>a.actionId===active).status,'dispatched');
    assert.ok(!prefix.attempts.some(a=>a.actionId===queued));
    assert.equal(fx.invocations.find(i=>i.actionId===active).signal.aborted,false);
    openRelease.resolve();await openingSettled.promise;
    const result=await(await fx.api.resume(mainId)).completion;
    assert.equal(result.status,'finished');assert.equal(result.assessment.answer,'Final after queued withdrawal');
    assert.ok(!result.attempts.some(a=>a.actionId===queued));
    assert.ok(!fx.invocations.some(i=>i.actionId===queued||i.actionId==='opening'));
    assert.equal(result.attempts.find(a=>a.actionId===active).outcome.effect,'unknown');
    assert.equal(result.attempts.find(a=>a.actionId==='opening').dispatchCertainty,'not_sent');
    assert.deepEqual(result.events.filter(e=>e.kind==='action.cancelled').map(e=>e.actionId).sort(),['opening',active,queued].sort());
    assert.equal(controllers,2);assert.equal(result.generation,prefix.generation);
    assert.deepEqual(await store.load(peer.operation.operationId),peerBefore);
    assert.equal(fx.invocations.find(i=>i.operationId===peer.operation.operationId).signal.aborted,false);
    peerRelease.resolve();assert.equal((await peer.completion).status,'finished');
  }finally{opening.resolve();openRelease.resolve();peerEntered.resolve();peerRelease.resolve();controllerEntered.resolve();activeDependent.resolve('cleanup');queuedDependent.resolve('cleanup');await fx.api.close();}
});


// A prior generation leaves two admitted Actions deferred on an explicit
// model-acceptance dependency. Only one is selected again by the Controller.
// The existing Catalog port holds it before reservation, not in a fake state.
for(const interrupted of [false,true])test('C33-R2.1 T01 historical Action reselected before reservation '+(interrupted?'lost ACK recovery':'uninterrupted'),{timeout:15000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const deferred=new Set(),bothDeferred=Promise.withResolvers(),entered=Promise.withResolvers(),release=Promise.withResolvers();
  let holdNext=false,firstLookupLoad=false,controllers=0,decisionPrefix,failed=false,quickId;
  const profile={profileId:'primary',providerId:'fixture',model:'fake'};
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
  const wait=(...ids)=>({kind:'next_completion',targets:ids.map(id=>({kind:'action',id}))});
  const fx=setup({store:{...store,async load(id){
    // Selected historical is scheduled first. Preserve its load order so
    // the anonymous Catalog barrier cannot accidentally hold quick itself.
    if(holdNext){if(firstLookupLoad)await entered.promise;else firstLookupLoad=true;}
    return store.load(id);
  },async commit(id,revision,next,...rest){
    const e=next.events.at(-1),result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'){
      if(e?.kind==='action.deferred'&&['historical','untouched'].includes(e.actionId)){
        deferred.add(e.actionId);if(deferred.size===2)bothDeferred.resolve();
      }
      if(e?.kind==='controller.responded'){
        if(e.decision.acceptedActionIds?.includes('first'))holdNext=true;
        if(e.decision.finalAssessment?.answer==='Preliminary'){
          decisionPrefix=await store.load(id);
          if(interrupted&&!failed){failed=true;return {kind:'unavailable'};}
          release.resolve();
        }
      }
    }
    return result;
  }},profile,maxInvocations:12,maxConcurrentInvocations:3,
    catalog:{async list(){if(holdNext){holdNext=false;entered.resolve();await release.promise;}return [{kind:'profile',value:profile},workerRole(profile.profileId)];},async resolve(){}},
    async respond(i){
      if(i.kind==='delegate'){
        if(i.actionId==='first')await bothDeferred.promise;
        else if(i.actionId==='quick'){quickId=i.attemptId;await entered.promise;}
        else assert.equal(i.actionId,'historical');
        return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
      }
      const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
      switch(++controllers){
        case 1:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('first'),...['historical','untouched'].map(id=>({...action(id),dependsOn:[{actionId:'first',kind:'after_model_acceptance'}]}))],waitPolicy:wait('first')});
        case 2:return final(i,{contextCursor});
        case 3:return final(i,{contextCursor,finalAssessment:undefined,acceptedActionIds:['first'],additions:[action('quick')],waitPolicy:wait('historical','quick')});
        case 4:return final(i,{contextCursor,waitPolicy:wait('historical'),finalAssessment:{...decision().finalAssessment,answer:'Preliminary'}});
        case 5:return final(i,{contextCursor,finalAssessment:{...decision().finalAssessment,answer:'After historical result'}});
        default:assert.fail('unexpected Controller');
      }
    }});
  try{
    const first=await(await fx.api.submit(request())).completion;
    assert.equal(first.status,'finished');
    assert.deepEqual([...deferred].sort(),['historical','untouched']);
    assert.ok(!first.attempts.some(a=>['historical','untouched'].includes(a.actionId)));
    assert.ok(!first.events.some(e=>e.kind==='action.cancelled'||e.kind==='action.rejected'));
    const task=await fx.api.resume(first.operationId,{requestId:'r21-follow',text:'Continue'});
    let result;
    if(interrupted){
      await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
      assert.equal(failed,true);
      const resumed=await fx.api.resume(first.operationId);
      release.resolve();
      result=await resumed.completion;
    }else result=await task.completion;
    assert.ok(decisionPrefix,'final plus wait was durably admitted');
    assert.ok(decisionPrefix.attempts.every(a=>a.status==='terminal'));
    assert.ok(!decisionPrefix.attempts.some(a=>a.actionId==='historical'));
    assert.equal(decisionPrefix.attempts.find(a=>a.attemptId===quickId).outcome.terminal,'completed');
    assert.equal(result.status,'finished');
    assert.equal(result.assessment.answer,'After historical result');
    assert.equal(controllers,5);
    assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['first','quick','historical']);
    const historical=result.attempts.find(a=>a.actionId==='historical');
    assert.equal(historical.outcome.terminal,'completed');
    const receipt=result.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===historical.attemptId);
    const continued=result.events.findIndex(e=>e.kind==='controller.responded'&&e.decision.finalAssessment?.answer==='After historical result');
    assert.ok(receipt>=decisionPrefix.events.length&&continued>receipt);
    assert.equal(result.events.filter(e=>e.kind==='operation.finished').length,2);
    assert.ok(!result.attempts.some(a=>a.actionId==='untouched'));
  }finally{bothDeferred.resolve();entered.resolve();release.resolve();await fx.api.close();}
});

// T02: an acknowledged first cancellation record confirms the whole
// Decision, even though the next record fails. T03: operation.recovered
// confirms the same prefix before the first technical cancellation fails.
for(const nonfinal of [false,true])test('C33-R2.1 '+(nonfinal?'T03 recovered prefix':'T02 partial cancellation prefix')+' confirms withdrawal before subsequent Store failure',{timeout:15000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const started=Promise.withResolvers(),terminal=Promise.withResolvers(),peerEntered=Promise.withResolvers(),peerRelease=Promise.withResolvers();
  const active=new Map(),settled=new Set();
  let controllers=0,decisionLost=false,recordFailed=false,confirmed=false,lookups=0,mainId;
  const names=nonfinal?['slow-a']:['slow-a','slow-b'];
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1);
    if(id===mainId&&decisionLost&&!recordFailed&&e?.kind==='action.cancelled'&&e.actionId===(nonfinal?'slow-a':'slow-b')){
      recordFailed=true;
      assert.equal(confirmed,true,'a preceding successful transition confirms the withdrawal prefix');
      return {kind:'unavailable'};
    }
    const result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&id===mainId){
      if(e?.kind==='controller.responded'&&e.decision.cancellations.includes('slow-a')&&!decisionLost){
        decisionLost=true;return {kind:'unavailable'};
      }
      if(decisionLost&&(nonfinal?e?.kind==='operation.recovered':e?.kind==='action.cancelled'&&e.actionId==='slow-a'))confirmed=true;
      if(e?.kind==='attempt.outcome'&&names.some(name=>active.get(name)?.attemptId===e.outcome.attemptId)){
        settled.add(e.outcome.attemptId);if(settled.size===names.length)terminal.resolve();
      }
    }
    return result;
  }},maxInvocations:10,maxConcurrentInvocations:5,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus(){lookups++;return {status:'unavailable'};},
    async respond(i){
      if(i.kind==='delegate'){
        if(names.includes(i.actionId)){
          active.set(i.actionId,i);if(active.size===names.length)started.resolve();return abortOnly(i.signal);
        }
        assert.equal(i.actionId,'quick');await started.promise;
        return {dispatchCertainty:'unknown',outcome:outcome(i.attemptId,{terminal:'unknown',effect:'unknown'})};
      }
      if(i.context[0].value==='peer'){peerEntered.resolve();await peerRelease.promise;return final(i);}
      const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
      if(++controllers===1)return final(i,{contextCursor,finalAssessment:undefined,additions:[...names,'quick'].map(action),waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:'quick'}]}});
      if(controllers===2)return final(i,{contextCursor,cancellations:names,...(nonfinal?
        {finalAssessment:undefined,nextController:{continue:true}}:{finalAssessment:{...decision().finalAssessment,answer:'Exact accepted final'}})});
      assert.equal(nonfinal,true);assert.equal(controllers,3);
      return final(i,{contextCursor,cancellations:names,finalAssessment:{...decision().finalAssessment,answer:'After ordinary recovery'}});
    }});
  try{
    const peer=await fx.api.submit(request({requestId:'peer',text:'peer'}));await peerEntered.promise;
    const peerBefore=await store.load(peer.operation.operationId);
    const task=await fx.api.submit(request());mainId=task.operation.operationId;
    await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
    const prefix=await store.load(mainId);
    assert.equal(decisionLost,true);assert.equal(confirmed,false);
    assert.ok(names.every(id=>!active.get(id).signal.aborted));
    assert.equal(fx.cancellations.length,0);
    assert.deepEqual(prefix.events.findLast(e=>e.kind==='controller.responded').decision.cancellations,names);
    assert.ok(!prefix.events.some(e=>e.kind==='action.cancelled'));
    const resumed=await fx.api.resume(mainId);
    await assert.rejects(resumed.completion,{code:'STORE_UNAVAILABLE'});
    assert.equal(recordFailed,true);assert.equal(confirmed,true);
    assert.ok(names.every(id=>active.get(id).signal.aborted),'confirmed withdrawal must stop all named live Workers even if a later record fails');
    await terminal.promise;
    const partial=await store.load(mainId);
    assert.deepEqual(partial.events.filter(e=>e.kind==='action.cancelled').map(e=>e.actionId),nonfinal?[]:['slow-a']);
    assert.deepEqual(partial.events.slice(0,prefix.events.length),prefix.events);
    assert.equal(lookups,0);
    assert.equal(controllers,2);
    assert.deepEqual([...fx.cancellations].sort(),names.map(id=>active.get(id).attemptId).sort());
    assert.deepEqual(await store.load(peer.operation.operationId),peerBefore);
    assert.equal(fx.invocations.find(i=>i.operationId===peer.operation.operationId).signal.aborted,false);
    const result=await(await fx.api.resume(mainId)).completion;
    assert.equal(result.status,'finished');
    assert.equal(result.assessment.answer,nonfinal?'After ordinary recovery':'Exact accepted final');
    assert.equal(controllers,nonfinal?3:2);
    assert.deepEqual(fx.invocations.filter(i=>i.operationId===mainId&&i.kind==='delegate').map(i=>i.actionId).sort(),[...names,'quick'].sort());
    for(const id of names){
      const a=result.attempts.find(a=>a.actionId===id);
      assert.equal(a.outcome.effect,'unknown');assert.equal(a.dispatchCertainty,'unknown');
    }
    assert.deepEqual([...fx.cancellations].sort(),names.map(id=>active.get(id).attemptId).sort());
    assert.equal(lookups,nonfinal?names.length+1:0);
    assert.deepEqual(await store.load(peer.operation.operationId),peerBefore);
    peerRelease.resolve();assert.equal((await peer.completion).status,'finished');
  }finally{started.resolve();peerEntered.resolve();peerRelease.resolve();await fx.api.close();}
});


// Exercise a real child-process interruption and a fresh scoped Store/runtime.
// T02 uses a local Controller technical wait after another valid wait target:
// recovery must drain existing authorized Workers without retrying Controller.
for(const boundary of ['reserved','unreserved'])test('C33-R2.2 '+(boundary==='reserved'?'T01 reserved historical Action':'T02 earlier historical selection')+' survives process restart',{timeout:15000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-r22-restart-'));
  const child=fork(new URL('../fixtures/historical-action-crash.js',import.meta.url),[directory,boundary],{silent:true});
  const exit=once(child,'exit');
  let stderr='';
  child.stderr.on('data',data=>{stderr+=data;});
  t.after(async()=>{child.kill('SIGKILL');await exit;await fs.rm(directory,{recursive:true,force:true});});
  const {operationId}=await Promise.race([
    once(child,'message').then(([message])=>message),
    exit.then(()=>assert.fail('Child did not reach historical crash boundary: '+stderr))
  ]);
  child.kill('SIGKILL');
  assert.deepEqual(await exit,[null,'SIGKILL']);
  const store=createOperationStateStore(directory);await store.open();
  const reserved=boundary==='reserved';
  const prefix=await store.load(operationId);
  const old=prefix.attempts.find(a=>a.actionId==='historical');
  assert.equal(prefix.status,reserved?'active':'waiting');
  assert.equal(prefix.events.filter(e=>e.kind==='operation.finished').length,1);
  assert.equal(prefix.events.filter(e=>e.kind==='operation.continued').length,1);
  assert.deepEqual(prefix.events.filter(e=>e.kind==='action.deferred').map(e=>e.actionId).sort(),reserved?['historical','untouched']:['gate','historical','untouched']);
  assert.ok(!prefix.attempts.some(a=>a.actionId==='untouched'));
  assert.ok(!prefix.events.some(e=>e.kind==='action.cancelled'||e.kind==='action.rejected'));
  const last=prefix.events.findLast(e=>e.kind==='controller.responded').decision;
  assert.deepEqual(last.waitPolicy.targets,[{kind:'action',id:reserved?'historical':'other'}]);
  assert.ok(prefix.events.some(e=>e.kind==='controller.responded'&&e.decision.acceptedActionIds?.includes('first')&&e.decision.waitPolicy.targets.some(target=>target.id==='historical')));
  if(reserved){
    assert.equal(old.status,'reserved');assert.equal(old.dispatchCertainty,'not_sent');
    assert.ok(!prefix.events.some(e=>e.kind==='attempt.dispatched'&&e.attemptId===old.attemptId));
    assert.equal(resourceSnapshot(prefix).charged,5);
    assert.equal(resourceSnapshot(prefix).remaining,1);
  }else{
    assert.equal(old,undefined);
    assert.equal(prefix.waiting.reason.code,'CAPABILITY_UNAVAILABLE');
    assert.equal(resourceSnapshot(prefix).charged,9);
    const gate=prefix.attempts.find(a=>a.actionId==='gate');
    assert.equal(gate.status,'dispatched');assert.equal(gate.dispatchCertainty,'unknown');
    assert.equal(resourceSnapshot(prefix).remaining,1);
  }
  assert.equal(await fs.readFile(join(directory,'worker-invocations'),'utf8'),reserved?'first\n':'first\ngate\nquick\nother\n');
  const current=setup({store,idPrefix:'r22-restart-',maxInvocations:reserved?6:10,maxConcurrentInvocations:3,
    async respond(i){
      if(i.kind==='delegate'){
        assert.equal(i.actionId,'historical');
        await fs.appendFile(join(directory,'worker-invocations'),'historical\n',{flush:true});
        return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
      }
      assert.equal(reserved,true,'local Controller failure must not be automatically retried');
      return final(i,{finalAssessment:{...decision().finalAssessment,answer:'After recovered historical Worker'}});
    }});
  try{
    const result=await(await current.api.resume(operationId)).completion;
    assert.deepEqual(current.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['historical'],
      'only explicitly reselected historical work must reach ProviderPort.invoke');
    const actual=current.invocations.find(i=>i.kind==='delegate');
    const recovered=result.attempts.find(a=>a.actionId==='historical');
    if(reserved)assert.equal(actual.attemptId,old.attemptId);
    assert.equal(recovered.attemptId,actual.attemptId);
    assert.equal(recovered.dispatchCertainty,'sent');assert.equal(recovered.outcome.terminal,'completed');
    assert.equal(recovered.outcome.effect,'none');
    assert.equal(result.attempts.filter(a=>a.actionId==='historical').length,1);
    assert.equal(result.events.filter(e=>e.kind==='attempt.reserved'&&e.actionId==='historical').length,1);
    assert.equal(result.events.filter(e=>e.kind==='attempt.dispatched'&&e.attemptId===actual.attemptId).length,1);
    assert.deepEqual(result.events.slice(0,prefix.events.length),prefix.events);
    assert.ok(!result.attempts.some(a=>a.actionId==='untouched'));
    assert.equal(resourceSnapshot(result).charged,reserved?6:10);
    assert.equal(resourceSnapshot(result).remaining,0);
    assert.equal(result.status,reserved?'finished':'waiting');
    if(reserved){
      assert.equal(result.assessment.answer,'After recovered historical Worker');
      assert.deepEqual(current.invocations.map(i=>i.kind),['delegate','controller']);
    }else{
      assert.deepEqual(result.waiting,prefix.waiting);
      assert.equal(current.invocations.length,1);
      const gate=result.attempts.find(a=>a.actionId==='gate');
      assert.equal(gate.attemptId,prefix.attempts.find(a=>a.actionId==='gate').attemptId);
      assert.equal(gate.outcome.terminal,'unknown');assert.equal(gate.outcome.effect,'unknown');
      assert.equal(gate.dispatchCertainty,'unknown');
      assert.equal(result.attempts.filter(a=>a.actionId==='gate').length,1);
    }
    assert.equal(await fs.readFile(join(directory,'worker-invocations'),'utf8'),reserved?'first\nhistorical\n':'first\ngate\nquick\nother\nhistorical\n');
    await store.assertOperationIdle(operationId);
  }finally{await current.api.close();await store.close();}
});


// A reservation acquired through an explicit model dependency is already
// accepted execution work, even without a direct Action wait target.
for(const shifted of [false,true])test('C33-R2.3 '+(shifted?'T02 reserved predecessor after wait target change':'T01 reserved historical predecessor')+' survives process restart',{timeout:15000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-r23-restart-'));
  const child=fork(new URL('../fixtures/historical-action-crash.js',import.meta.url),[directory,shifted?'predecessor-shifted':'predecessor-reserved'],{silent:true});
  const exit=once(child,'exit');let stderr='';
  child.stderr.on('data',data=>{stderr+=data;});
  t.after(async()=>{child.kill('SIGKILL');await exit;await fs.rm(directory,{recursive:true,force:true});});
  const {operationId}=await Promise.race([
    once(child,'message').then(([message])=>message),
    exit.then(()=>assert.fail('Child did not reach predecessor reservation boundary: '+stderr))
  ]);
  child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
  const store=createOperationStateStore(directory);await store.open();
  const prefix=await store.load(operationId);
  assert.equal(prefix.status,shifted?'waiting':'active');
  assert.equal(prefix.events.filter(e=>e.kind==='operation.finished').length,1);
  assert.equal(prefix.events.filter(e=>e.kind==='operation.continued').length,1);
  assert.deepEqual(prefix.events.filter(e=>e.kind==='action.deferred').map(e=>e.actionId).sort(),['gate','historical','untouched']);
  const admitted=prefix.events.flatMap(e=>e.kind==='controller.responded'?(e.admissions??[]).filter(a=>a.kind==='accepted').map(a=>a.action):[]);
  const gate=admitted.filter(a=>a.actionId==='gate');
  assert.equal(gate.length,1);
  assert.deepEqual(admitted.find(a=>a.actionId==='historical').dependsOn,[{actionId:'first',kind:'after_model_acceptance'},{actionId:'gate',kind:'after_terminal'}]);
  const selected=prefix.events.filter(e=>e.kind==='controller.responded'&&e.decision.waitPolicy);
  assert.ok(selected.some(e=>e.decision.waitPolicy.targets.some(target=>target.id==='historical')));
  assert.ok(!selected.some(e=>e.decision.waitPolicy.targets.some(target=>target.id==='gate')));
  assert.deepEqual(selected.at(-1).decision.waitPolicy.targets,[{kind:'action',id:shifted?'other':'historical'}]);
  assert.ok(!prefix.events.some(e=>e.kind==='action.cancelled'||e.kind==='action.rejected'));
  const old=prefix.attempts.find(a=>a.actionId==='gate');
  assert.equal(old.status,'reserved');assert.equal(old.dispatchCertainty,'not_sent');
  assert.equal(old.cancellation,undefined);
  assert.ok(!prefix.events.some(e=>e.kind==='attempt.dispatched'&&e.attemptId===old.attemptId));
  assert.ok(!prefix.attempts.some(a=>['historical','untouched'].includes(a.actionId)));
  assert.equal(resourceSnapshot(prefix).charged,shifted?9:5);
  assert.equal(resourceSnapshot(prefix).remaining,shifted?1:2);
  assert.equal(await fs.readFile(join(directory,'worker-invocations'),'utf8'),shifted?'first\nquick\nother\n':'first\n');
  const current=setup({store,idPrefix:'r23-restart-',maxInvocations:shifted?10:7,maxConcurrentInvocations:3,
    ...(shifted&&{extraCatalog:[{kind:'profile',value:{profileId:'gate-profile',providerId:'fixture',model:'fake'}},
        {kind:'role',value:{id:'fixture-gate',instructions:'Execute the fixture gate.',preferredProfiles:['gate-profile']}}],
      authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','gate-profile']})}),
    async respond(i){
      if(i.kind==='delegate'){
        assert.ok(['gate','historical'].includes(i.actionId));
        if(i.actionId==='gate')assert.equal(i.attemptId,old.attemptId);
        if(i.actionId==='historical'){
          const state=await store.load(operationId);
          assert.equal(state.attempts.find(a=>a.attemptId===old.attemptId).outcome.terminal,'completed');
        }
        await fs.appendFile(join(directory,'worker-invocations'),i.actionId+'\n',{flush:true});
        return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
      }
      assert.equal(shifted,false,'local Controller failure must not be automatically retried');
      const state=await store.load(operationId);
      assert.equal(state.attempts.find(a=>a.actionId==='historical').outcome.terminal,'completed');
      return final(i,{finalAssessment:{...decision().finalAssessment,answer:'After recovered dependency'}});
    }});
  try{
    const result=await(await current.api.resume(operationId)).completion;
    assert.deepEqual(current.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['gate','historical'],
      'authorized reserved predecessor and dependent must reach ProviderPort.invoke in order');
    assert.equal(current.respondErrors.length,0);
    for(const id of ['gate','historical']){
      const attempts=result.attempts.filter(a=>a.actionId===id);assert.equal(attempts.length,1);
      const a=attempts[0];assert.equal(a.outcome.terminal,'completed');assert.equal(a.dispatchCertainty,'sent');assert.equal(a.outcome.effect,'none');
      assert.equal(result.events.filter(e=>e.kind==='attempt.reserved'&&e.actionId===id).length,1);
      assert.equal(result.events.filter(e=>e.kind==='attempt.dispatched'&&e.attemptId===a.attemptId).length,1);
      if(id==='gate')assert.equal(a.attemptId,old.attemptId);
    }
    const gateReceipt=result.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===old.attemptId);
    assert.ok(gateReceipt>=prefix.events.length);
    assert.ok(result.events.findIndex(e=>e.kind==='attempt.reserved'&&e.actionId==='historical')>gateReceipt);
    assert.deepEqual(result.events.slice(0,prefix.events.length),prefix.events);
    assert.ok(!result.attempts.some(a=>a.actionId==='untouched'));
    assert.equal(resourceSnapshot(result).charged,shifted?10:7);
    assert.equal(resourceSnapshot(result).remaining,0);
    assert.equal(result.status,shifted?'waiting':'finished');
    if(shifted){assert.deepEqual(result.waiting,prefix.waiting);assert.equal(current.invocations.length,2);}
    else{assert.equal(result.assessment.answer,'After recovered dependency');assert.deepEqual(current.invocations.map(i=>i.kind),['delegate','delegate','controller']);}
    assert.equal(await fs.readFile(join(directory,'worker-invocations'),'utf8'),shifted?'first\nquick\nother\ngate\nhistorical\n':'first\ngate\nhistorical\n');
    await store.assertOperationIdle(operationId);
  }finally{await current.api.close();await store.close();}
});


// C33-R3: the same accepted Decision at the same durable boundary must
// have the same meaning with and without a lost acknowledgement.
for(const scenario of ['selection','withdrawal','conflict','conflict-reselect','duplicate'])
for(const variant of ['ordinary execution','lost ACK recovery',...(scenario==='withdrawal'?['retired Controller recovery']:[])])
test('C33-R3 '+scenario+' '+variant,{timeout:15000},async t=>{
  const interrupted=variant!=='ordinary execution',retired=variant==='retired Controller recovery';
  const conflict=scenario.startsWith('conflict'),reselect=scenario==='conflict-reselect';
  const expectsWorker=['selection','conflict-reselect','duplicate'].includes(scenario);
  const {store}=await durableFixture(t);await store.open();
  const deferred=Promise.withResolvers();
  let controllers=0,prefix,failed=false;
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
  const historical={...action('historical'),dependsOn:[{actionId:'first',kind:'after_model_acceptance'}]};
  const wait=id=>({kind:'all_requested',targets:[{kind:'action',id}]});
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1),result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'){
      if(e?.kind==='action.deferred'&&e.actionId==='historical')deferred.resolve();
      if(e?.kind==='controller.responded'&&e.decision.acceptedActionIds?.includes('first')){
        prefix=await store.load(id);
        if(interrupted&&!failed){failed=true;return {kind:'unavailable'};}
      }
    }
    return result;
  }},maxInvocations:scenario==='withdrawal'?4:reselect?7:6,maxConcurrentInvocations:3,
  async respond(i){
    if(i.kind==='delegate'){
      if(i.actionId==='first')await deferred.promise;
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    switch(++controllers){
      case 1:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('first'),historical],waitPolicy:wait('first')});
      case 2:return final(i,{contextCursor});
      case 3:return final(i,{contextCursor,acceptedActionIds:['first'],waitPolicy:wait('historical'),
        ...(conflict?{additions:[{...historical,objective:'Conflicting definition'}],finalAssessment:undefined}:
          scenario==='duplicate'?{additions:[historical],finalAssessment:undefined}:
          {finalAssessment:{...decision().finalAssessment,answer:scenario==='withdrawal'?'Exact accepted final':'Preliminary'},
            ...(scenario==='withdrawal'?{cancellations:['historical']}: {})})});
      case 4:return reselect?final(i,{contextCursor,finalAssessment:undefined,waitPolicy:wait('historical')}):
        final(i,{contextCursor,finalAssessment:{...decision().finalAssessment,answer:'After continuation'}});
      case 5:assert.equal(reselect,true);return final(i,{contextCursor,finalAssessment:{...decision().finalAssessment,answer:'After continuation'}});
      default:assert.fail('unexpected Controller');
    }
  }});
  try{
    const first=await(await fx.api.submit(request())).completion;
    assert.equal(first.status,'finished');
    assert.ok(first.events.some(e=>e.kind==='action.deferred'&&e.actionId==='historical'));
    assert.ok(!first.attempts.some(a=>a.actionId==='historical'));
    const task=await fx.api.resume(first.operationId,{requestId:'r3-follow',text:'Continue'});
    let result;
    if(interrupted){
      await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
      assert.equal(failed,true);
      if(retired){
        await fx.api.close();
        let resolutions=0,n=0;
        const current=createOrchestrator({store,configurationRef:'retired-config',
          authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:[]}),
          limits:{maxInvocations:4,maxConcurrentInvocations:3},
          ids:{newId:()=> 'r3-local-'+(++n)},clock:{now:()=>101,monotonicNow:()=>101},
          async resolveExecution(){resolutions++;throw new OrchestrationError('CAPABILITY_UNAVAILABLE','Retired Controller');}});
        try{
          result=await(await current.resume(first.operationId)).completion;
          assert.equal(resolutions,0);
          assert.equal(result.generation,prefix.generation);
        }finally{await current.close();}
      }else result=await(await fx.api.resume(first.operationId)).completion;
    }else result=await task.completion;
    assert.ok(prefix,'Decision must be durably admitted');
    assert.ok(prefix.attempts.every(a=>a.status==='terminal'));
    assert.ok(!prefix.attempts.some(a=>a.actionId==='historical'));
    const durableResult=await store.load(first.operationId);
    assert.deepEqual(durableResult.events.slice(0,prefix.events.length),prefix.events);
    assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),
      expectsWorker?['first','historical']:['first'],'only applicable selected work may invoke');
    assert.equal(result.status,'finished');
    assert.equal(result.assessment.answer,scenario==='withdrawal'?'Exact accepted final':'After continuation');
    assert.equal(controllers,scenario==='withdrawal'?3:reselect?5:4);
    assert.equal(result.events.filter(e=>e.kind==='attempt.reserved'&&e.actionId==='historical').length,expectsWorker?1:0);
    if(conflict){
      assert.ok(prefix.events.at(-1).admissions.some(a=>a.kind==='rejected'&&a.actionId==='historical'&&a.code==='IDENTITY_CONFLICT'));
    }
    if(scenario==='duplicate')assert.ok(prefix.events.at(-1).admissions.some(a=>a.kind==='duplicate'&&a.actionId==='historical'));
    if(scenario==='withdrawal'){
      assert.deepEqual(result.assessment,prefix.events.at(-1).decision.finalAssessment);
      assert.equal(resourceSnapshot(result).remaining,0);
      assert.equal(result.events.filter(e=>e.kind==='action.cancelled'&&e.actionId==='historical').length,1);
    }
    if(expectsWorker){
      const a=result.attempts.find(a=>a.actionId==='historical');
      if(reselect){
        const selected=result.events.findIndex((e,index)=>index>=prefix.events.length&&e.kind==='controller.responded'&&
          e.decision.waitPolicy?.targets.some(target=>target.id==='historical'));
        const reserved=result.events.findIndex(e=>e.kind==='attempt.reserved'&&e.actionId==='historical');
        assert.ok(selected>=prefix.events.length&&reserved>selected,'a later valid selection, not the rejected proposal, authorizes this round');
      }
      assert.equal(a.outcome.terminal,'completed');
      const receipt=result.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===a.attemptId);
      assert.ok(result.events.findIndex(e=>e.kind==='controller.responded'&&e.decision.finalAssessment?.answer==='After continuation')>receipt);
    }
    assert.equal(fx.respondErrors.length,0);
  }finally{deferred.resolve();await fx.api.close();}
});

// Reuse the valid dependency-acquired reservation crash prefix. Both a
// provider's failed/not_sent result and an unavailable catalog profile
// must unblock after_terminal, without manufacturing an extra Attempt.
for(const available of [true,false])test('C33-R3 terminal predecessor '+(available?'provider failure':'catalog rejection')+' after restart',{timeout:15000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-r3-terminal-'));
  const child=fork(new URL('../fixtures/historical-action-crash.js',import.meta.url),[directory,'predecessor-shifted'],{silent:true});
  const exit=once(child,'exit');let stderr='';
  child.stderr.on('data',data=>{stderr+=data;});
  t.after(async()=>{child.kill('SIGKILL');await exit;await fs.rm(directory,{recursive:true,force:true});});
  const {operationId}=await Promise.race([
    once(child,'message').then(([message])=>message),
    exit.then(()=>assert.fail('Child did not reach predecessor reservation boundary: '+stderr))
  ]);
  child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
  const store=createOperationStateStore(directory);await store.open();
  const prefix=await store.load(operationId);
  const old=prefix.attempts.find(a=>a.actionId==='gate');
  assert.equal(prefix.status,'waiting');
  assert.equal(old.status,'reserved');assert.equal(old.dispatchCertainty,'not_sent');
  assert.equal(resourceSnapshot(prefix).remaining,1);
  assert.ok(!prefix.attempts.some(a=>a.actionId==='historical'));
  const current=setup({store,idPrefix:'r3-terminal-',maxInvocations:10,maxConcurrentInvocations:3,
    authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','gate-profile']}),
    extraCatalog:available?[{kind:'profile',value:{profileId:'gate-profile',providerId:'fixture',model:'fake'}},
      {kind:'role',value:{id:'fixture-gate',instructions:'Execute the fixture gate.',preferredProfiles:['gate-profile']}}]:[],
    async respond(i){
      assert.equal(i.kind,'delegate','local Controller failure must not be automatically retried');
      if(i.actionId==='gate'){
        assert.equal(i.attemptId,old.attemptId);
        return {dispatchCertainty:'not_sent',outcome:outcome(i.attemptId,{terminal:'failed',diagnostics:[{code:'CAPABILITY_UNAVAILABLE'}]})};
      }
      assert.equal(i.actionId,'historical');
      const state=await store.load(operationId);
      assert.equal(state.attempts.find(a=>a.attemptId===old.attemptId).outcome.terminal,'failed');
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }});
  try{
    const result=await(await current.api.resume(operationId)).completion;
    assert.deepEqual(current.invocations.map(i=>i.actionId),available?['gate','historical']:['historical'],
      'dependent must invoke after confirmed terminal predecessor failure');
    assert.equal(current.respondErrors.length,0);
    const gate=result.attempts.find(a=>a.attemptId===old.attemptId);
    assert.equal(gate.outcome.terminal,'failed');assert.equal(gate.dispatchCertainty,'not_sent');
    assert.equal(gate.outcome.diagnostics[0].code,'CAPABILITY_UNAVAILABLE');
    assert.equal(result.attempts.filter(a=>a.actionId==='gate').length,1);
    assert.equal(result.attempts.filter(a=>a.actionId==='historical').length,1);
    const receipt=result.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===old.attemptId);
    assert.ok(result.events.findIndex(e=>e.kind==='attempt.reserved'&&e.actionId==='historical')>receipt);
    assert.deepEqual(result.events.slice(0,prefix.events.length),prefix.events);
    assert.deepEqual(result.waiting,prefix.waiting);
    assert.equal(resourceSnapshot(result).remaining,0);
    await store.assertOperationIdle(operationId);
  }finally{await current.api.close();await store.close();}
});

// A technical rejection without any Attempt must remain nonterminal for
// dependencies and must not manufacture a next_completion result.
for(const policy of ['all_requested','next_completion'])test('C33-R3 T05 rejection without Attempt '+policy,{timeout:10000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const deferred=Promise.withResolvers();
  let controllers=0;
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],dependsOn:[],expectedResult:'Result'});
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1),result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'&&e?.kind==='action.deferred'&&e.actionId==='dependent')deferred.resolve();
    return result;
  }},maxInvocations:3,maxConcurrentInvocations:3,async respond(i){
    if(i.kind==='delegate'){
      assert.equal(i.actionId,'independent');
      await deferred.promise;
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1)return final(i,{contextCursor,finalAssessment:undefined,
      additions:[{...action('absent'),profileId:'missing'},{...action('dependent'),dependsOn:[{actionId:'absent',kind:'after_terminal'}]},action('independent')],
      waitPolicy:{kind:policy,targets:['absent','dependent','independent'].map(id=>({kind:'action',id}))}});
    assert.equal(controllers,2);
    const state=await store.load(i.operationId);
    assert.ok(state.attempts.some(a=>a.actionId==='independent'&&a.outcome?.terminal==='completed'));
    assert.ok(!state.attempts.some(a=>['absent','dependent'].includes(a.actionId)));
    return final(i,{contextCursor});
  }});
  try{
    const result=await(await fx.api.submit(request())).completion;
    assert.equal(result.status,'finished');
    assert.equal(controllers,2);
    assert.equal(fx.respondErrors.length,0);
    assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId),['independent']);
    assert.ok(result.events.some(e=>e.kind==='action.rejected'&&e.actionId==='absent'&&e.code==='CAPABILITY_UNAVAILABLE'));
    assert.ok(result.events.some(e=>e.kind==='action.deferred'&&e.actionId==='dependent'&&e.resource==='absent'));
    assert.ok(!result.attempts.some(a=>['absent','dependent'].includes(a.actionId)));
  }finally{deferred.resolve();await fx.api.close();}
});


// A witness awaits the gate completion in the restored round. Its actual
// invocation proves the gate task's finally (pending deletion) has run;
// slow cannot complete before that observation. No timer establishes order.
for(const order of ['gate-first','slow-first'])test('C33-R3.1 T01 restart '+order,{timeout:15000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-r31-deps-'));
  const child=fork(new URL('../fixtures/terminal-dependency-crash.js',import.meta.url),[directory,order],{silent:true});
  const exit=once(child,'exit');let stderr='';
  child.stderr.on('data',data=>{stderr+=data;});
  t.after(async()=>{child.kill('SIGKILL');await exit;await fs.rm(directory,{recursive:true,force:true});});
  const {operationId}=await Promise.race([once(child,'message').then(([message])=>message),
    exit.then(()=>assert.fail('Child did not reach committed selection: '+stderr))]);
  child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
  const store=createOperationStateStore(directory);await store.open();
  const prefix=await store.load(operationId),old=prefix.attempts.find(a=>a.actionId==='gate');
  assert.equal(prefix.status,'active');
  assert.equal(old.status,'reserved');assert.equal(old.dispatchCertainty,'not_sent');
  assert.ok(!prefix.attempts.some(a=>['slow','historical','witness','untouched'].includes(a.actionId)));
  assert.equal(await fs.readFile(join(directory,'worker-invocations'),'utf8'),'first\nquick\n');
  const witnessed=Promise.withResolvers();
  let witnessSeen=false;
  const current=setup({store,idPrefix:'r31-restart-',maxInvocations:12,maxConcurrentInvocations:4,
    authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','gate-profile']}),
    async respond(i){
      if(i.kind==='controller')return final(i);
      if(i.actionId==='witness'){
        const state=await store.load(operationId);
        assert.equal(state.attempts.find(a=>a.attemptId===old.attemptId).outcome.terminal,'failed');
        witnessSeen=true;witnessed.resolve();
      }else if(i.actionId==='slow')await witnessed.promise;
      else assert.equal(i.actionId,'historical');
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }});
  try{
    const result=await(await current.api.resume(operationId)).completion;
    assert.equal(witnessSeen,true);
    assert.deepEqual(current.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId).sort(),
      ['historical','slow','witness'],'both terminal predecessors must release the dependent regardless of edge order');
    assert.equal(current.respondErrors.length,0);
    const durable=await store.load(operationId),gate=durable.attempts.find(a=>a.actionId==='gate');
    assert.equal(durable.status,'finished');
    assert.equal(gate.attemptId,old.attemptId);
    assert.equal(gate.status,'terminal');assert.equal(gate.outcome.terminal,'failed');
    assert.equal(gate.dispatchCertainty,'not_sent');assert.equal(gate.outcome.effect,'none');
    assert.equal(gate.outcome.diagnostics[0].code,'CAPABILITY_UNAVAILABLE');
    assert.equal(durable.events.filter(e=>e.kind==='action.rejected'&&e.actionId==='gate'&&e.code==='CAPABILITY_UNAVAILABLE').length,1);
    assert.equal(durable.attempts.filter(a=>a.actionId==='gate').length,1);
    assert.equal(durable.attempts.filter(a=>a.actionId==='historical').length,1);
    assert.ok(!durable.attempts.some(a=>a.actionId==='untouched'));
    const reserved=durable.events.findIndex(e=>e.kind==='attempt.reserved'&&e.actionId==='historical');
    for(const id of ['gate','slow']){
      const a=durable.attempts.find(a=>a.actionId===id);
      assert.ok(a.status==='terminal');
      assert.ok(durable.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===a.attemptId)<reserved);
    }
    assert.ok(!durable.events.slice(prefix.events.length).some(e=>e.kind==='action.deferred'&&e.actionId==='historical'));
    assert.equal(resourceSnapshot(durable).charged,resourceSnapshot(prefix).charged+4);
    assert.deepEqual(durable.events.slice(0,prefix.events.length),prefix.events);
    await store.assertOperationIdle(operationId);
  }finally{witnessed.resolve();await current.api.close();await store.close();}
});

// Gate is a real dispatched Worker from round one. Round two waits for
// slow and gate, but next_completion permits round three to withdraw gate.
// The witness in round two observes the shared pending completion before
// slow settles. The dependent must not re-enter execution of withdrawn gate.
for(const order of ['gate-first','slow-first'])test('C33-R3.1 T02 shared round '+order,{timeout:15000},async t=>{
  const {store}=await durableFixture(t);await store.open();
  const gateEntered=Promise.withResolvers(),slowEntered=Promise.withResolvers(),witnessed=Promise.withResolvers();
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],expectedResult:'Result',dependsOn:[]});
  const edge=id=>({actionId:id,kind:'after_terminal'});
  const wait=(...ids)=>({kind:'all_requested',targets:ids.map(id=>({kind:'action',id}))});
  let controllers=0,gateAttempt,witnessSeen=false;
  const fx=setup({store,maxInvocations:12,maxConcurrentInvocations:5,async respond(i){
    if(i.kind==='delegate'){
      switch(i.actionId){
        case 'gate':gateAttempt=i.attemptId;gateEntered.resolve();await new Promise(resolve=>{
          if(i.signal.aborted)resolve();else i.signal.addEventListener('abort',resolve,{once:true});
        });return {dispatchCertainty:'unknown',outcome:outcome(i.attemptId,{terminal:'unknown',effect:'unknown'})};
        case 'quick':await gateEntered.promise;break;
        case 'slow':slowEntered.resolve();await witnessed.promise;break;
        case 'next':await slowEntered.promise;break;
        case 'witness':{
          const state=await store.load(i.operationId);
          assert.equal(state.attempts.find(a=>a.attemptId===gateAttempt).status,'terminal');
          witnessSeen=true;witnessed.resolve();break;
        }
        case 'dependent':break;
        default:assert.fail('unexpected Worker '+i.actionId);
      }
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    switch(++controllers){
      case 1:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('gate'),action('quick')],
        waitPolicy:{...wait('quick'),kind:'next_completion'}});
      case 2:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('slow'),action('next'),
        {...action('witness'),dependsOn:[edge('gate')]},
        {...action('dependent'),dependsOn:(order==='gate-first'?['gate','slow']:['slow','gate']).map(edge)}],
        waitPolicy:{...wait('next'),kind:'next_completion'}});
      case 3:return final(i,{contextCursor,finalAssessment:undefined,cancellations:['gate'],waitPolicy:wait('dependent','slow','witness')});
      case 4:return final(i,{contextCursor});
      default:assert.fail('unexpected Controller');
    }
  }});
  try{
    const result=await(await fx.api.submit(request())).completion;
    assert.equal(witnessSeen,true);
    assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId).sort(),
      ['dependent','gate','next','quick','slow','witness'],'shared terminal predecessor must release the dependent regardless of edge order');
    assert.equal(result.status,'finished');
    assert.equal(controllers,4);
    assert.equal(fx.respondErrors.length,0);
    const durable=await store.load(result.operationId),gate=durable.attempts.find(a=>a.actionId==='gate');
    assert.equal(gate.attemptId,gateAttempt);assert.equal(gate.status,'terminal');
    assert.equal(gate.outcome.effect,'unknown');
    assert.equal(durable.attempts.filter(a=>a.actionId==='gate').length,1);
    assert.equal(durable.attempts.filter(a=>a.actionId==='dependent').length,1);
    assert.equal(durable.events.filter(e=>e.kind==='action.cancelled'&&e.actionId==='gate').length,1);
    const reserved=durable.events.findIndex(e=>e.kind==='attempt.reserved'&&e.actionId==='dependent');
    for(const id of ['gate','slow']){
      const a=durable.attempts.find(a=>a.actionId===id);
      assert.ok(durable.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===a.attemptId)<reserved);
    }
    assert.ok(!durable.events.some(e=>e.kind==='action.deferred'&&e.actionId==='dependent'));
  }finally{gateEntered.resolve();slowEntered.resolve();witnessed.resolve();await fx.api.close();}
});


// Unlike T02 shared round, gate has no pending task when the dependent's
// round starts. A later Decision explicitly selects it, observes completion,
// and withdraws it before slow releases the older dependency consumer.
for(const confirm of [true,false])test('C33-R3.1 T02 late selected predecessor'+(confirm?'':' unconfirmed revision'),{timeout:15000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-r31-late-'));
  const store=createOperationStateStore(directory);await store.open();
  t.after(async()=>{await store.close();await fs.rm(directory,{recursive:true,force:true});});
  const gateDeferred=Promise.withResolvers(),slowEntered=Promise.withResolvers(),slowRelease=Promise.withResolvers();
  let controllers=0,gateAttempt,confirmations=0;
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,contextRefs:[],expectedResult:'Result',dependsOn:[]});
  const wait=(...ids)=>({kind:'all_requested',targets:ids.map(id=>({kind:'action',id}))});
  const gate={...action('gate'),dependsOn:[{actionId:'first',kind:'after_model_acceptance'}]};
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const e=next.events.at(-1);
    if(revision===next.revision&&next.attempts.some(a=>a.attemptId===gateAttempt&&a.status==='terminal')){
      confirmations++;
      if(!confirm)return {kind:'unavailable'};
    }
    const result=await store.commit(id,revision,next,...rest);
    if(result.kind==='committed'){
      if(e?.kind==='action.deferred'&&e.actionId==='gate')gateDeferred.resolve();
      if(e?.kind==='action.cancelled'&&e.actionId==='gate')slowRelease.resolve();
    }
    return result;
  }},maxInvocations:12,maxConcurrentInvocations:4,async respond(i){
    if(i.kind==='delegate'){
      switch(i.actionId){
        case 'first':await gateDeferred.promise;break;
        case 'slow':slowEntered.resolve();await slowRelease.promise;break;
        case 'quick':await slowEntered.promise;break;
        case 'gate':gateAttempt=i.attemptId;break;
        case 'dependent':break;
        default:assert.fail('unexpected Worker '+i.actionId);
      }
      return {dispatchCertainty:'sent',outcome:outcome(i.attemptId)};
    }
    const contextCursor=i.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    switch(++controllers){
      case 1:return final(i,{contextCursor,finalAssessment:undefined,additions:[action('first'),gate],waitPolicy:wait('first')});
      case 2:return final(i,{contextCursor});
      case 3:return final(i,{contextCursor,finalAssessment:undefined,acceptedActionIds:['first'],
        additions:[action('slow'),action('quick'),{...action('dependent'),dependsOn:['slow','gate'].map(actionId=>({actionId,kind:'after_terminal'}))}],
        waitPolicy:{...wait('quick'),kind:'next_completion'}});
      case 4:{
        const state=await store.load(i.operationId);
        assert.ok(!state.attempts.some(a=>a.actionId==='gate'));
        return final(i,{contextCursor,finalAssessment:undefined,waitPolicy:wait('gate')});
      }
      case 5:{
        const state=await store.load(i.operationId);
        assert.equal(state.attempts.find(a=>a.attemptId===gateAttempt).status,'terminal');
        return final(i,{contextCursor,finalAssessment:undefined,cancellations:['gate'],waitPolicy:wait('dependent','slow')});
      }
      case 6:return final(i,{contextCursor});
      default:assert.fail('unexpected Controller');
    }
  }});
  try{
    const first=await(await fx.api.submit(request())).completion;
    assert.equal(first.status,'finished');
    assert.ok(!first.attempts.some(a=>a.actionId==='gate'));
    const task=await fx.api.resume(first.operationId,{requestId:'late-gate-follow',text:'Continue'});
    if(!confirm){
      await assert.rejects(task.completion,{code:'STORE_UNAVAILABLE'});
      assert.equal(confirmations,1);
      const durable=await store.load(first.operationId);
      assert.equal(durable.attempts.find(a=>a.attemptId===gateAttempt).status,'terminal');
      assert.ok(!durable.attempts.some(a=>a.actionId==='dependent'));
      assert.ok(!fx.invocations.some(i=>i.actionId==='dependent'));
      assert.ok(!durable.events.some(e=>e.kind==='action.deferred'&&e.actionId==='dependent'));
      assert.equal(controllers,5);
      await store.assertOperationIdle(first.operationId);
      return;
    }
    const result=await task.completion;
    assert.deepEqual(fx.invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId).sort(),
      ['dependent','first','gate','quick','slow'],'later selected terminal predecessor must release the earlier dependent');
    assert.equal(result.status,'finished');assert.equal(controllers,6);assert.equal(fx.respondErrors.length,0);
    assert.equal(confirmations,1,'only the previously unobserved terminal fact needs revision confirmation');
    const durable=await store.load(result.operationId);
    assert.equal(durable.attempts.filter(a=>a.actionId==='gate').length,1);
    assert.equal(durable.attempts.find(a=>a.attemptId===gateAttempt).outcome.terminal,'completed');
    assert.equal(durable.attempts.filter(a=>a.actionId==='dependent').length,1);
    const reserved=durable.events.findIndex(e=>e.kind==='attempt.reserved'&&e.actionId==='dependent');
    for(const id of ['gate','slow']){
      const a=durable.attempts.find(a=>a.actionId===id);
      assert.ok(durable.events.findIndex(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===a.attemptId)<reserved);
    }
    assert.ok(!durable.events.some(e=>e.kind==='action.deferred'&&e.actionId==='dependent'));
    await store.assertOperationIdle(result.operationId);
  }finally{gateDeferred.resolve();slowEntered.resolve();slowRelease.resolve();await fx.api.close();}
});
