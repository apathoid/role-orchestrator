import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { applyEvent, resourceSnapshot } from '../../src/core/operation.js';
import { encodeSnapshot } from '../../src/core/snapshot.js';
import { setup, final } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

for (const [boundary, status, effects] of [
  ['before_reservation', undefined, 0],
  ['after_reservation', 'reserved', 0],
  ['before_dispatch_record', 'reserved', 0],
  ['after_dispatch_record', 'dispatched', 0],
  ['after_provider_dispatch', 'dispatched', 1],
  ['after_result_before_outcome_commit', 'dispatched', 1],
  ['after_outcome_commit', 'terminal', 1],
  ['after_terminal_commit', 'terminal', 1],
  ['after_delivery', 'terminal', 1],
 ]) for(const scoped of (['after_dispatch_record','after_provider_dispatch','after_delivery'].includes(boundary)?[false,true]:[false])) {
  test('durable dispatch crash boundary: ' + boundary+(scoped?' (C30 scoped)':''), { timeout: 5000 }, async t => {
    const directory = await fs.mkdtemp(join(tmpdir(), 'role-orchestrator-crash-'));
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const child = fork(new URL('../fixtures/dispatch-crash.js', import.meta.url), [directory, boundary, '',scoped?'scoped':'legacy'], { silent: true });
    const exit = once(child, 'exit');
    t.after(async () => { child.kill('SIGKILL'); await exit; });
    const { operationId, delivered } = await Promise.race([
      once(child, 'message').then(([message]) => message),
      exit.then(() => assert.fail('Child exited before its crash boundary')),
    ]);
    assert.equal(delivered, boundary === 'after_delivery');
    child.kill('SIGKILL');
    assert.deepEqual(await exit, [null, 'SIGKILL']);

    const durable = scoped?createOperationStateStore(directory):createLocalStateStore(directory);
    await durable.open();
    t.after(() => durable.close());
    const persisted = await durable.load(operationId);
    const attempt = persisted.attempts[0];
    assert.equal(attempt?.status, status);
    const chargedBefore = status ? 1 : 0;
    assert.equal(resourceSnapshot(persisted).charged, chargedBefore);
    assert.equal(resourceSnapshot(persisted).remaining, 3 - chargedBefore);
    if (status === 'dispatched') assert.equal(attempt.dispatchCertainty, 'unknown');

    const { api, invocations, events } = setup({ store: durable, idPrefix: 'recovered-' });
    if(scoped&&persisted.status==='active'){
      // An active journal without a local execution is not a completion.
      await assert.rejects(api.submit(request()),{code:'STORE_UNAVAILABLE'});
    }else{
      const redelivered=await(await api.submit(request())).completion;
      assert.equal(redelivered.operationId,operationId);
      if(boundary==='after_terminal_commit'||boundary==='after_delivery'){
        assert.equal(redelivered.status,'finished');
        assert.equal(redelivered.assessment.answer,'Direct answer');
      }
    }
    assert.equal(invocations.length, 0);
    const completed = await (await api.resume(operationId)).completion;
    assert.equal(completed.status, 'finished');
    if (persisted.status === 'active') {
      assert.equal(invocations.length, 1);
      assert.notEqual(invocations[0].attemptId, attempt?.attemptId);
      assert.equal(resourceSnapshot(completed).remaining, 2 - chargedBefore);
      const old = completed.attempts.find(item => item.attemptId === attempt?.attemptId);
      if (status === 'dispatched') assert.equal(old.outcome.effect, 'unknown');
      if (status === 'reserved') {
        assert.equal(old.dispatchCertainty, 'not_sent');
        assert.equal(old.outcome.effect, 'none');
      }
      if (status === 'terminal') assert.deepEqual(old.outcome, attempt.outcome);
      for (const [index, record] of completed.events.entries()) {
        if (index < persisted.revision || record.kind !== 'attempt.outcome') continue;
        const diagnostic = events.find(item => item.eventId === record.eventId);
        assert.equal(diagnostic.sequence, index + 1);
        assert.equal(diagnostic.attemptId, record.outcome.attemptId);
      }
    } else {
      assert.equal(invocations.length, 0);
      assert.equal(completed.revision, persisted.revision);
    }
    const recorded = await fs.readFile(join(directory, 'external-effects'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    assert.equal(recorded, 'effect\n'.repeat(effects));
  });
}

for(const scoped of [false,true])test('an unacknowledged durable dispatch record is read but does not send an invocation'+(scoped?' (C30 scoped)':''), async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'role-orchestrator-ack-'));
  const durable = scoped?createOperationStateStore(directory):createLocalStateStore(directory);
  await durable.open();
  t.after(async () => { await durable.close(); await fs.rm(directory, { recursive: true, force: true }); });
  let lostAcknowledgement = false;
  let loadsAfterFailure = 0;
  const { api, invocations, events } = setup({
    store: {
      ...durable,
      async commit(id, revision, next) {
        const result = await durable.commit(id, revision, next);
        if (result.kind === 'committed' && next.events.at(-1)?.kind === 'attempt.dispatched') {
          lostAcknowledgement = true;
          return { kind: 'unavailable' };
        }
        return result;
      },
      async load(id) {
        if (lostAcknowledgement) loadsAfterFailure++;
        return durable.load(id);
      },
    },
  });
  const submitted = await api.submit(request());
  await assert.rejects(submitted.completion, { code: 'STORE_UNAVAILABLE' });
  assert.equal(loadsAfterFailure, 1);
  assert.equal(invocations.length, 0);
  assert.equal((await durable.load(submitted.operation.operationId)).attempts[0].dispatchCertainty, 'unknown');
  const persisted = await durable.load(submitted.operation.operationId);
  const trace = events.find(event => event.eventName === 'store.unconfirmed_revision_visible');
  assert.equal(trace.sequence, persisted.revision);
  assert.equal(trace.attemptId, persisted.attempts[0].attemptId);
});

test('a provider disconnect round-trips its exact terminal uncertainty through the durable store', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'role-orchestrator-unknown-'));
  const durable = createLocalStateStore(directory);
  await durable.open();
  t.after(async () => { await durable.close(); await fs.rm(directory, { recursive: true, force: true }); });
  const { api } = setup({ store: durable, respond() { throw new Error('Disconnected'); } });
  const completed = await (await api.submit(request())).completion;
  await durable.close();
  await durable.open();
  const restored = await durable.load(completed.operationId);
  assert.equal(restored.waiting.reason.code, 'PROVIDER_DISCONNECTED');
  assert.deepEqual(restored.attempts[0].outcome, completed.attempts[0].outcome);
  assert.equal(restored.attempts[0].dispatchCertainty, 'unknown');
});

for(const scoped of [false,true])test('outcome CAS conflict and lost final ACK retry only the local record'+(scoped?' (C30 scoped)':''), async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'role-orchestrator-delivery-'));
  const durable = scoped?createOperationStateStore(directory):createLocalStateStore(directory);
  await durable.open();
  t.after(async () => { await durable.close(); await fs.rm(directory, { recursive: true, force: true }); });
  let outcomeConflict = true;
  let lostFinalAcknowledgement = true;
  const writes = [];
  const { api, invocations } = setup({
    store: {
      ...durable,
      async commit(id, revision, next) {
        const event = next.events.at(-1);
        if (event?.kind === 'attempt.outcome' || event?.kind === 'operation.finished') {
          writes.push({ kind: event.kind, eventId: event.eventId, expected: revision, actual: next.revision });
        }
        if (event?.kind === 'attempt.outcome' && outcomeConflict) {
          outcomeConflict = false;
          const prior = await durable.load(id);
          const concurrent = applyEvent(prior, {
            eventId: 'concurrent-deferred', operationId: id, receivedAt: 100, kind: 'action.deferred',
            actionId: 'another-action', code: 'RESOURCE_LIMIT',
          });
          assert.equal(concurrent.kind, 'applied');
          assert.deepEqual(await durable.commit(id, revision, concurrent.state), { kind: 'committed' });
          const stale = await durable.commit(id, revision, next);
          assert.deepEqual(stale, { kind: 'conflict' });
          return stale;
        }
        const result = await durable.commit(id, revision, next);
        if (event?.kind === 'operation.finished' && lostFinalAcknowledgement) {
          lostFinalAcknowledgement = false;
          assert.equal(result.kind, 'committed');
          return { kind: 'unavailable' };
        }
        return result;
      },
    },
  });
  const first = await (await api.submit(request())).completion;
  assert.equal(first.status, 'finished');
  assert.equal(invocations.length, 1);
  assert.equal(writes.length, 4);
  assert.equal(writes[0].eventId, writes[1].eventId);
  assert.equal(writes[1].expected, writes[0].expected + 1);
  assert.ok(first.events.some(event => event.eventId === 'concurrent-deferred'));
  assert.equal(writes[2].eventId, writes[3].eventId);
  assert.equal(writes[3].expected, writes[3].actual);
  assert.equal(first.events.filter(event => event.kind === 'attempt.outcome').length, 1);
  assert.equal(first.events.filter(event => event.kind === 'operation.finished').length, 1);

  await durable.close();
  await durable.open();
  const restarted = setup({ store: durable });
  const duplicate = await (await restarted.api.submit(request())).completion;
  assert.equal(duplicate.assessment.answer, first.assessment.answer);
  assert.equal(duplicate.revision, first.revision);
  assert.equal(restarted.invocations.length, 0);
});

test('durable outcome and final delivery survive a failing diagnostic sink', async t => {
  const directory = await fs.mkdtemp(join(tmpdir(), 'role-orchestrator-diagnostics-'));
  const store = createLocalStateStore(directory);
  await store.open();
  t.after(async () => { await store.close(); await fs.rm(directory, { recursive: true, force: true }); });
  let failedEmits = 0;
  const first = setup({
    store, emit(event) {
      failedEmits++;
      if (event.eventName === 'attempt.outcome') return Promise.reject(new Error('sink unavailable'));
      throw new Error('sink unavailable');
    },
  });
  const completed = await (await first.api.submit(request())).completion;
  assert.ok(failedEmits > 0);
  assert.equal(completed.status, 'finished');
  await store.close();
  await store.open();
  const restarted = setup({ store });
  const redelivered = await (await restarted.api.resume(completed.operationId)).completion;
  assert.equal(redelivered.assessment.answer, completed.assessment.answer);
  assert.equal(redelivered.attempts[0].outcome.terminal, 'completed');
  assert.equal(restarted.invocations.length, 0);
});

test('C30-R T45-T49 binding before confirmed initial commit never triggers duplicate dispatch',async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-initial-ack-'));
  const store=createOperationStateStore(directory);
  await store.open();
  t.after(async()=>{await store.close();await fs.rm(directory,{recursive:true,force:true});});
  let id;
  const first=setup({store:{...store,async commit(operationId,revision,next,payloads){
    id=operationId;
    assert.equal(revision,null);
    assert.equal((await store.commit(operationId,revision,next,payloads)).kind,'committed');
    return {kind:'unavailable'};
  }}});
  await assert.rejects(first.api.submit(request()),{code:'STORE_UNAVAILABLE'});
  assert.equal(first.invocations.length,0);
  assert.equal((await store.load(id)).status,'active');
  await first.api.close();
  const next=setup({store,idPrefix:'next-'});
  try{
    await assert.rejects(next.api.submit(request()),{code:'STORE_UNAVAILABLE'});
    assert.equal(next.invocations.length,0);
    const recovered=await(await next.api.resume(id)).completion;
    assert.equal(recovered.status,'finished');
    assert.equal(next.invocations.length,1);
  }finally{await next.api.close();}
});


// Actual crash at existing durable boundaries; settlement is not resume.
for(const [boundary,status,effects] of [
  ['after_reservation','reserved',0],
  ['after_provider_dispatch','dispatched',2],
  ['after_outcome_commit','terminal',1],
])test('C30-R8 orphan settlement preserves '+status+' semantics and does not dispatch',{timeout:10000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-orphan-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const child=fork(new URL('../fixtures/dispatch-crash.js',import.meta.url),
    [directory,boundary,'','scoped',status==='dispatched'?'artifact':''],{silent:true});
  const exit=once(child,'exit');
  t.after(async()=>{child.kill('SIGKILL');await exit;});
  const {operationId}=await Promise.race([
    once(child,'message').then(([message])=>message),
    exit.then(()=>assert.fail('Child exited before crash boundary')),
  ]);
  child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
  const hooks=[];
  const store=createOperationStateStore(directory,{
    acquired:id=>hooks.push(['acquired',id]),released:id=>hooks.push(['released',id]),
  });
  const peer=createOperationStateStore(directory,{
    acquired:id=>hooks.push(['peer acquired',id]),released:id=>hooks.push(['peer released',id]),
  });
  await Promise.all([store.open({maxBytes:0}),peer.open()]);
  const first=setup({store,idPrefix:'orphan-a-'}),second=setup({store:peer,idPrefix:'orphan-b-'});
  try{
    const before=await store.load(operationId);
    assert.equal(before.status,'active');
    assert.equal(before.attempts.at(-1).status,status);
    if(status==='dispatched'){
      assert.equal(before.attempts.length,2);
      assert.equal(before.attempts[0].status,'terminal');
      assert.ok(before.events.flatMap(e=>e.observations??[]).some(o=>o.artifact));
    }
    await assert.rejects(first.api.settleOrphan(operationId,before.generation+1),{code:'STORE_CONFLICT'});
    assert.deepEqual(await store.load(operationId),before);
    assert.deepEqual(hooks,[]);
    // A foreign actual writer cannot be displaced, even without any
    // provider activity in the test runtime.
    await peer.acquireOperation(operationId,false,false);
    await assert.rejects(first.api.settleOrphan(operationId,before.generation),{code:'STATE_STORE_IN_USE'});
    await peer.releaseOperation(operationId);
    // A same-generation technical record must not become a revision gate.
    await peer.acquireOperation(operationId,false,false);
    const extra=applyEvent(before,{kind:'action.deferred',actionId:'other',code:'RESOURCE_LIMIT',
      eventId:'same-generation-revision',operationId,receivedAt:101});
    assert.equal(extra.kind,'applied');
    assert.deepEqual(await peer.commit(operationId,before.revision,extra.state),{kind:'committed'});
    await peer.releaseOperation(operationId);
    let revised=await store.load(operationId);
    assert.equal(revised.generation,before.generation);
    if(status==='terminal'){
      // An actual reducer-approved generation change under another writer.
      // No new provider invocation is fabricated by the fixture.
      await peer.acquireOperation(operationId,false,false);
      const newer=applyEvent(revised,{kind:'operation.recovered',eventId:'new-generation',operationId,receivedAt:102,
        trusted:{authorityRef:revised.authorityRef,configurationRef:revised.request.configurationRef,
          limits:revised.limits,...(revised.acceptedSettings&&{settings:revised.acceptedSettings})}});
      assert.equal(newer.kind,'applied');
      assert.deepEqual(await peer.commit(operationId,revised.revision,newer.state),{kind:'committed'});
      await peer.releaseOperation(operationId);
      revised=await store.load(operationId);
      assert.equal(revised.generation,before.generation+1);
      await assert.rejects(first.api.settleOrphan(operationId,before.generation),{code:'STORE_CONFLICT'});
      assert.deepEqual(await store.load(operationId),revised);
    }
    const contenders=await Promise.allSettled([
      first.api.settleOrphan(operationId,revised.generation),
      second.api.settleOrphan(operationId,revised.generation),
    ]);
    assert.ok(contenders.some(r=>r.status==='fulfilled'));
    for(const result of contenders)if(result.status==='rejected')assert.equal(result.reason.code,'STATE_STORE_IN_USE');
    const saved=await store.load(operationId);
    assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'orphaned');
    assert.deepEqual(saved.events.slice(0,revised.events.length),revised.events);
    assert.equal(saved.generation,revised.generation);
    const after=resourceSnapshot(saved),prior=resourceSnapshot(revised);
    assert.equal(after.active,0);
    assert.equal(after.charged,prior.charged);
    assert.equal(after.remaining,prior.remaining);
    for(const key of ['inputTokens','outputTokens','cost']){
      assert.equal(after.usage[key].known,prior.usage[key].known);
      assert.equal(after.usage[key].unknown,prior.usage[key].unknown+(status==='terminal'?0:1));
    }
    const attempt=saved.attempts.at(-1);assert.equal(attempt.status,'terminal');
    assert.deepEqual(saved.attempts.slice(0,-1),before.attempts.slice(0,-1));
    if(status==='reserved'){assert.equal(attempt.dispatchCertainty,'not_sent');assert.equal(attempt.outcome.effect,'none');}
    if(status==='dispatched'){assert.equal(attempt.dispatchCertainty,'unknown');assert.equal(attempt.outcome.effect,'unknown');assert.equal(attempt.outcome.terminal,'unknown');}
    if(status==='terminal')assert.deepEqual(attempt,before.attempts.at(-1));
    assert.equal(encodeSnapshot(await second.api.settleOrphan(operationId,revised.generation)),encodeSnapshot(saved));
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.equal(first.invocations.length+second.invocations.length,0);
    assert.deepEqual(hooks,[],'maintenance-only writer has no execution descriptor hooks');
    await peer.assertOperationIdle(operationId);
    await store.close();await store.open({maxBytes:0});
    assert.deepEqual(await store.load(operationId),saved);
    if(status==='dispatched'){
      const observation=saved.events.flatMap(e=>e.observations??[]).find(o=>o.artifact);
      assert.ok(observation,'actual captured artifact retained');
      await store.acquireOperation(operationId,false,true);
      const read=await store.readArtifact(observation.artifact,observation.artifact.size,operationId);
      assert.equal(read.kind,'available');
      assert.deepEqual(Buffer.from(read.bytes),Buffer.from('orphan artifact 🧪'));
      await store.releaseOperation(operationId);
      // A new Operation does not inherit authority from session proximity.
      // Check the existing ContextPort against the orphan's original ref.
      let allowed=false,foreign;
      const receiver=setup({store:peer,idPrefix:'orphan-receiver-',allowContextShare:()=>allowed,
        async respond(inv){
          foreign=await inv.contextAccess.fetch(observation.ref,operationId,{offset:0});
          return final(inv);
        }});
      try{
        await(await receiver.api.submit(request({requestId:'orphan-denied'}))).completion;
        assert.deepEqual(foreign,{kind:'unavailable',reason:'denied'});
        allowed=true;
        await(await receiver.api.submit(request({requestId:'orphan-allowed'}))).completion;
        assert.equal(foreign.kind,'chunk');
        assert.equal(foreign.item.ref,observation.ref);
        assert.deepEqual(JSON.parse(JSON.stringify(foreign.item.provenance)),JSON.parse(JSON.stringify(observation.provenance)));
        assert.deepEqual(Buffer.from(foreign.base64,'base64'),Buffer.from('orphan artifact 🧪'));
      }finally{await receiver.api.close();}
    }
    const recorded=await fs.readFile(join(directory,'external-effects'),'utf8').catch(error=>{
      if(error.code!=='ENOENT')throw error;return '';
    });
    assert.equal(recorded,'effect\n'.repeat(effects));
  }finally{await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([store.close(),peer.close()]);}
});

for(const mode of ['before','after'])test('C30-R8 unconfirmed orphan cancellation '+mode+' publication does not acknowledge success',async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-orphan-ack-'));
  const store=createOperationStateStore(directory);
  await store.open();t.after(async()=>{await store.close();await fs.rm(directory,{recursive:true,force:true});});
  // Fail the existing reservation acknowledgement after accepting input.
  // This is an actual active durable record without a live executor.
  const old=setup({store:{...store,async commit(id,revision,next,payloads){
    if(next.events.at(-1)?.kind==='attempt.reserved')return {kind:'unavailable'};
    return store.commit(id,revision,next,payloads);
  }}});
  const submitted=await old.api.submit(request());
  await assert.rejects(submitted.completion,{code:'STORE_UNAVAILABLE'});
  await old.api.close();
  const id=submitted.operation.operationId,before=await store.load(id);
  assert.equal(before.status,'active');
  let fault=true;
  const recovery=setup({store:{...store,async commit(operationId,revision,next,payloads){
    if(fault&&next.events.at(-1)?.kind==='operation.cancelled'){
      fault=false;
      if(mode==='after')assert.equal((await store.commit(operationId,revision,next,payloads)).kind,'committed');
      return {kind:'unavailable'};
    }
    return store.commit(operationId,revision,next,payloads);
  }},idPrefix:'orphan-ack-'});
  try{
    await assert.rejects(recovery.api.settleOrphan(id,before.generation),{code:'STORE_UNAVAILABLE'});
    assert.equal(store.ownsOperation(id),false);
    const observed=await store.load(id);
    assert.equal(observed.status,mode==='before'?'active':'cancelled');
    const saved=await recovery.api.settleOrphan(id,before.generation);
    assert.equal(saved.status,'cancelled');
    assert.equal(saved.events.filter(e=>e.kind==='operation.cancelled').length,1);
    assert.equal(recovery.invocations.length+old.invocations.length,0);
  }finally{await recovery.api.close();}
});


test('C30-R8.1 A01-A09 orphan management is independent of retired execution profile but preserves authority',async t=>{
  const {createAuthorityGrant}=await import('../../src/main/index.js');
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-orphan-authority-'));
  const store=createOperationStateStore(directory);
  await store.open();t.after(async()=>{await store.close();await fs.rm(directory,{recursive:true,force:true});});
  const old=setup({store:{...store,async commit(id,revision,next,payloads){
    if(next.events.at(-1)?.kind==='attempt.reserved')return {kind:'unavailable'};
    return store.commit(id,revision,next,payloads);
  }}});
  const input=request({controllerProfile:'primary'});
  const submitted=await old.api.submit(input);
  await assert.rejects(submitted.completion,{code:'STORE_UNAVAILABLE'});
  await old.api.close();
  const id=submitted.operation.operationId,before=await store.load(id);
  const grant=(reference='fixture-authority')=>createAuthorityGrant({reference,origin:'user',profileIds:['replacement']});
  const revoked=grant();revoked.revoke();
  const profile={profileId:'replacement',providerId:'different',model:'new'};
  const fixtures=[
    setup({store,profile,authority:grant('other')}),
    setup({store,profile,authority:revoked}),
    setup({store,profile,authority:{reference:'fixture-authority',authorize:()=> 'PERMISSION_DENIED'}}),
    setup({store,profile,authority:grant(),idPrefix:'replacement-'}),
  ];
  try{
    for(const [i,code] of ['PERMISSION_DENIED','REVOKED','PERMISSION_DENIED'].entries()){
      await assert.rejects(fixtures[i].api.settleOrphan(id,before.generation),{code});
      assert.deepEqual(await store.load(id),before);
      assert.equal(fixtures[i].invocations.length,0);
    }
    const next=fixtures.at(-1);
    await assert.rejects(next.api.submit(input),{code:'PERMISSION_DENIED'});
    const saved=await next.api.settleOrphan(id,before.generation);
    assert.equal(saved.status,'cancelled');assert.equal(saved.cancellation,'orphaned');
    assert.equal(next.invocations.length,0);
    assert.equal((await(await next.api.submit(request({requestId:'new',controllerProfile:'replacement'}))).completion).status,'finished');
    assert.equal(next.invocations.length,1);
    assert.equal(next.invocations[0].profile.profileId,'replacement');
  }finally{await Promise.allSettled(fixtures.map(f=>f.api.close()));}
});


test('C30-R8.1 SIGKILL after one orphan outcome preserves the remaining active target and prior receipt',{timeout:15000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-orphan-partial-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  async function crash(boundary,argument=''){
    const child=fork(new URL('../fixtures/dispatch-crash.js',import.meta.url),[directory,boundary,argument,'scoped'],{silent:true});
    const exit=once(child,'exit');
    try{
      const [message]=await Promise.race([once(child,'message'),exit.then(()=>assert.fail('Child exited before '+boundary))]);
      child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
      return message.operationId;
    }finally{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');await exit;}
  }
  const id=await crash('orphan_workers');
  const store=createOperationStateStore(directory);await store.open();t.after(()=>store.close());
  const before=await store.load(id);
  assert.equal(before.status,'active');
  assert.equal(before.attempts.filter(a=>a.status==='dispatched').length,2);
  assert.equal(await crash('orphan_after_outcome',id),id);
  const partial=await store.load(id);
  assert.equal(partial.status,'active');
  assert.equal(partial.attempts.filter(a=>a.status==='dispatched').length,1);
  assert.equal(partial.events.length,before.events.length+1);
  assert.equal(partial.events.at(-1).kind,'attempt.outcome');
  await store.assertOperationIdle(id);
  const {api,invocations}=setup({store,idPrefix:'last-settlement-'});
  try{
    const saved=await api.settleOrphan(id,partial.generation);
    assert.equal(saved.status,'cancelled');
    assert.equal(saved.cancellation,'orphaned');
    assert.equal(saved.events.length,partial.events.length+2);
    assert.deepEqual(saved.events.slice(0,partial.events.length),partial.events);
    assert.equal(saved.attempts.filter(a=>a.outcome?.effect==='unknown').length,2);
    assert.equal(resourceSnapshot(saved).charged,resourceSnapshot(before).charged);
    assert.equal(invocations.length,0);
    assert.equal(await fs.readFile(join(directory,'external-effects'),'utf8'),'effect\neffect\n');
    await store.assertOperationIdle(id);
  }finally{await api.close();}
});


for(const kind of ['controller','delegate'])test('C34R1 crash after acknowledged '+kind+' publication before outcome',{timeout:10000},async t=>{
  const directory=await fs.mkdtemp(join(tmpdir(),'ro-c34r1-crash-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const child=fork(new URL('../fixtures/c34-publication-crash.js',import.meta.url),[directory,kind],{silent:true});
  const exit=once(child,'exit');
  t.after(async()=>{child.kill('SIGKILL');await exit;});
  let stderr='';child.stderr.on('data',data=>{stderr+=data;});
  const {operationId,attemptId,ref,artifact}=await Promise.race([
    once(child,'message').then(([message])=>message),
    exit.then(()=>assert.fail('Child exited before publication acknowledgement: '+stderr))
  ]);
  child.kill('SIGKILL');assert.deepEqual(await exit,[null,'SIGKILL']);
  const store=createOperationStateStore(directory);await store.open({maxBytes:0});
  t.after(()=>store.close());
  const persisted=await store.load(operationId);
  const original=persisted.events.find(e=>e.kind==='findings.published');
  assert.equal(original.attemptId,attemptId);assert.equal(original.findings[0].author,'primary');
  assert.deepEqual(original.findings[0].supports,[ref,artifact]);
  assert.equal(persisted.attempts.find(a=>a.attemptId===attemptId).status,'dispatched');
  assert.ok(!persisted.events.some(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===attemptId));
  assert.ok(!persisted.attempts.some(a=>a.actionId==='dependent'));
  const position={revision:persisted.events.indexOf(original)+1,index:0};
  const fx=setup({store,idPrefix:'recovered-c34-',maxInvocations:6,maxConcurrentInvocations:2,async respond(inv){
    assert.equal(inv.kind,'controller');assert.notEqual(inv.attemptId,attemptId);
    assert.equal((await inv.contextAccess.fetch('finding:crash-note')).item.value.claim,'Preserved claim');
    const support=await inv.contextAccess.fetch(position);
    assert.equal(support.item.ref,ref);assert.equal(support.item.value,'Survives abrupt crash');
    const bytes=await inv.contextAccess.fetch(artifact);
    assert.deepEqual(Buffer.from(bytes.bytes),Buffer.from('crash artifact 🧪'));
    return final(inv);
  }});
  try{
    assert.equal(fx.invocations.length,0);
    const recovered=await(await fx.api.resume(operationId)).completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(recovered.status,'finished');assert.equal(fx.invocations.length,1);
    const attempt=recovered.attempts.find(a=>a.attemptId===attemptId);
    assert.equal(attempt.outcome.terminal,'unknown');assert.equal(attempt.outcome.effect,'unknown');
    assert.equal(recovered.events.filter(e=>e.kind==='findings.published').length,1);
    for(const id of [ref,artifact])assert.equal(recovered.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===id).length,1);
    assert.equal(await fs.readFile(join(directory,'external-effects'),'utf8'),'effect\n');
  }finally{await fx.api.close();}
});
