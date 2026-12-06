import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { compileExternalTool, createExternalToolPort } from '../../src/application/configuration/external-tools.js';
import { createAuthorityGrant, createPermissionBroker } from '../../src/main/index.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';

const resource = 'release:publish';

async function toolPort(options) {
  const tool = await compileExternalTool({
    id: 'publish', description: 'Publish a release', resource, effect: 'write',
    inputSchema: { type: 'object' }, ...options,
  });
  assert.ok(tool);
  return createExternalToolPort(new Map([['publish', tool]]));
}

function broker(options) {
  const authority = createAuthorityGrant({ reference: 'grant', origin: 'user', profileIds: ['primary'] });
  return { authority, permissions: createPermissionBroker({ authority, ids: { newId: randomUUID }, ...options }) };
}

test('the actual permission request shows opted-in arguments with explicit redaction and truncation', { timeout: 5000 }, async () => {
  const prompt = Promise.withResolvers();
  const args = {
    version: 'v9.0', notes: '🚀'.repeat(1500), target: 'production',
    token: 'private-token', metadata: { password: 'private-password' },
  };
  const tools = await toolPort({
    permissionPreviewFields: ['version', 'target', 'notes', 'metadata'],
    async invoke(input) { assert.deepEqual(input, args); return 'published'; },
  });
  const { authority, permissions } = broker({ onRequest: prompt.resolve });
  const { api, events } = setup({ authority, permissions, tools, async respond(invocation) {
    const reply = await invocation.externalTools.call('publish', args);
    assert.equal(reply.status, 'completed');
    return final(invocation);
  } });
  const task = await api.submit(request());
  const { requestId, attemptId, providerRequestId, action } = await prompt.promise;
  try {
    assert.equal(action.title, 'Publish a release');
    assert.deepEqual(JSON.parse(action.details), {
      arguments: { version: 'v9.0', target: 'production' }, redacted: true, truncated: true,
    });
    assert.ok(Buffer.byteLength(action.details) <= 4096);
    assert.doesNotMatch(action.details, /private|password|token/);
  } finally {
    assert.equal(permissions.respond({ requestId, attemptId, providerRequestId, optionId: 'allow' }).kind, 'accepted');
    assert.equal((await task.completion).status, 'finished');
  }
  assert.doesNotMatch(JSON.stringify(events), /v9\.0|production|private/);
});

for (const [cancelled,scoped] of [[true,false],[false,false],[true,true]]) {
  test('a late tool result survives ' + (cancelled ? 'user cancellation' : 'provider detachment')+(scoped?' (C30 scoped ownership)':''),
    { timeout: 5000 }, () => withOwnedRun('C09-tool-late', async directory => {
      const store = scoped?createOperationStateStore(directory):createLocalStateStore(directory);
      const peer=scoped?createOperationStateStore(directory):undefined;
      await store.open();await peer?.open();
      const started = Promise.withResolvers();
      const settled = Promise.withResolvers();
      const finishProvider = Promise.withResolvers();
      let executions = 0;
      const tools = await toolPort({
        async invoke(_input, scope) { executions++; started.resolve(scope); return settled.promise; },
      });
      const { authority, permissions } = broker({
        standing: [{ profileId: 'primary', resource, optionId: 'allow', kind: 'allow' }],
      });
      let toolReply;
      let lateRef;
      const { api, invocations, closed } = setup({ store, authority, permissions, tools, async respond(invocation, count) {
        if (count === 2) {
          // C28-R: actual ToolPort receipts survive persistence and are
          // directly discoverable without reintroducing tool output bodies.
          const host=invocation.context.find(item=>item.ref==='host:invocation-context').value;
          const facts=host.technicalReceipts.filter(item=>item.ref===lateRef||item.ref.startsWith('host:tool:'));
          assert.equal(facts.length,2);
          assert.deepEqual(facts.map(item=>[item.status,item.effect]).sort(),[['completed','unknown'],['unknown','unknown']]);
          assert.equal(facts.find(item=>item.ref===lateRef).late,true);
          assert.ok(facts.every(item=>!Object.hasOwn(item,'output')));
          assert.ok(!invocation.context.some(item=>item.ref===lateRef));
          assert.equal(host.technicalCoverage.technicalReceipts.represented,2);
          const evidence = await invocation.contextAccess.fetch(lateRef);
          assert.equal(evidence.kind, 'available');
          assert.deepEqual(evidence.item.value.output, { releaseId: 'release-321',nested:{rows:[1,2]} });
          return final(invocation);
        }
        toolReply = invocation.externalTools.call('publish', {});
        await finishProvider.promise;
        return final(invocation);
      } });
      try {
        const task = await api.submit(request());
        const { callId, attemptId, operationId } = await started.promise;
        if (cancelled) await api.cancel(operationId);
        finishProvider.resolve();
        const initialReply=await toolReply;
        assert.equal(initialReply.status, 'unknown');
        assert.equal(initialReply.effect, 'unknown');
        const before = await task.completion;
        if(peer)await assert.rejects(peer.acquireOperation(operationId),{code:'STATE_STORE_IN_USE'});
        const status = cancelled ? 'cancelled' : 'finished';
        assert.equal(before.status, status);
        assert.equal(closed.length, 1);
        const receipts = state => state.events.flatMap(event => event.observations ?? [])
          .filter(item => item.value?.callId === callId);
        const [initial] = receipts(before);
        assert.equal(initial.value.effect, 'unknown');
        assert.equal(initial.value.status, 'unknown');
        const lateOutput={releaseId:'release-321',nested:{rows:[1,2]}};
        settled.resolve(lateOutput);
        let after;
        const deadline = Date.now() + 1100;
        do {
          after = await api.inspect(operationId);
          if (receipts(after).length > 1) break;
          await sleep(15);
        } while (Date.now() < deadline);
        const records = receipts(after);
        assert.equal(records.length, 2);
        const [, late] = records;
        assert.notEqual(late.ref, initial.ref);
        assert.equal(late.source, 'host_observed');
        assert.equal(late.provenance.sourceId, 'publish');
        assert.deepEqual(late.value, {
          status: 'completed', effect: 'unknown', output: { releaseId: 'release-321',nested:{rows:[1,2]} },
          callId, toolId: 'publish', attemptId, late: true,
        });
        lateOutput.nested.rows.length=0;lateOutput.releaseId='changed after receipt';
        const event = after.events.find(event => event.observations?.some(item => item.ref === late.ref));
        assert.equal(event.late, true);
        assert.equal(event.outcome.attemptId, attemptId);
        assert.equal(after.status, status);
        assert.deepEqual(after.attempts, before.attempts);
        assert.equal(executions, 1);
        assert.equal(invocations.length, 1);
        if(peer){
          for(let i=0;i<100&&store.ownsOperation(operationId);i++)await sleep(10);
          assert.equal(store.ownsOperation(operationId),false);
          await peer.acquireOperation(operationId);await peer.releaseOperation(operationId);
        }
        await store.close();
        await store.open();
        assert.deepEqual(receipts(await api.inspect(operationId)), records);
        if (!cancelled) {
          lateRef = late.ref;
          const followup = await api.resume(operationId, { requestId: 'read-late-evidence', text: 'Inspect the release result' });
          assert.equal((await followup.completion).status, 'finished');
          assert.equal(invocations.length, 2);
          assert.equal(executions, 1);
        }
      } finally {
        finishProvider.resolve();
        settled.resolve({});
        await api.close();await peer?.close();
        await store.close();
      }
    }));
}


test('C26-R2 ER01–07: actual external tool reply is detached from accepted receipt through durable reopen',()=>withOwnedRun('C26R2-receipt',async cwd=>{
  const store=createLocalStateStore(cwd);await store.open();
  const original=JSON.parse('{"rows":[1,2],"nested":{"status":"original","text":"\\ud800"},"__proto__":{"own":true},"constructor":{"literal":true}}');
  const expected=structuredClone(original);let ref,callId,attemptId,executions=0;
  const tools=await toolPort({async invoke(){executions++;return original;}});
  const {authority,permissions}=broker({standing:[{profileId:'primary',resource,optionId:'allow',kind:'allow'}]});
  const mutate=fn=>{try{fn()}catch(e){if(!(e instanceof TypeError))throw e;}};
  const fixture=setup({store,authority,permissions,tools,maxInvocations:3,async respond(invocation,count){
    if(count===1){
      const result=await invocation.externalTools.call('publish',{});
      assert.equal(result.status,'completed');assert.equal(result.effect,'possible');
      ({ref,callId}=result);attemptId=invocation.attemptId;
      assert.deepEqual(result.output,expected);
      original.rows.push(3);original.nested.status='implementation changed';
      const first=invocation.evidenceAccess.fetch(ref);assert.deepEqual(first.value.output,expected);
      mutate(()=>result.output.rows.length=0);mutate(()=>result.output.nested.status='consumer changed');
      mutate(()=>result.output.__proto__.own=false);mutate(()=>delete result.output.constructor);
      mutate(()=>first.value.output.rows.push(9));
      const second=invocation.evidenceAccess.fetch(ref);
      assert.deepEqual(second.value.output,expected);
      assert.deepEqual(second.value,{status:'completed',effect:'possible',output:expected,callId,toolId:'publish',attemptId});
      assert.equal(second.item.provenance.sourceId,'publish');
      return final(invocation);
    }
    const historical=await invocation.contextAccess.fetch(ref);
    assert.equal(historical.kind,'available');assert.deepEqual(historical.item.value.output,expected);
    mutate(()=>historical.item.value.output.rows.length=0);
    assert.deepEqual((await invocation.contextAccess.fetch(ref)).item.value.output,expected);
    return final(invocation);
  }});
  try{
    const state=await(await fixture.api.submit(request())).completion;
    assert.equal(state.status,'finished',fixture.respondErrors.map(String).join('\n'));
    await store.close();await store.open();
    const receipts=(await store.load(state.operationId)).events.flatMap(e=>e.observations??[]).filter(x=>x.ref===ref);
    assert.equal(receipts.length,1);assert.equal(receipts[0].completeness,'complete');
    assert.equal(receipts[0].source,'host_observed');assert.equal(receipts[0].provenance.sourceId,'publish');
    assert.deepEqual(receipts[0].value,{status:'completed',effect:'possible',output:expected,callId,toolId:'publish',attemptId});
    const resumed=await(await fixture.api.resume(state.operationId,{requestId:'c26r2-receipt-reopen',text:'Read receipt'})).completion;
    assert.equal(resumed.status,'finished',fixture.respondErrors.map(String).join('\n'));assert.equal(executions,1);
  }finally{await fixture.api.close();await store.close();}
}));


test('C26-R2 ER08: real registered tool output preserves accepted deep/wide JSON without an extra clone limit',async()=>{
  let next,sequence=0,receipt;
  const tools=await toolPort({async invoke(){return next;}});
  const {authority,permissions}=broker({standing:[{profileId:'primary',resource,optionId:'allow',kind:'allow'}]});
  const signal=new AbortController();
  const boundPermission=permissions.bind({attemptId:'deep',profileId:'primary',authorityRef:authority.reference,signal:signal.signal});
  const port=tools.bind({attemptId:'deep',operationId:'op',signal:signal.signal,isActive:()=>!signal.signal.aborted,
    permissions:boundPermission,newId:()=>String(++sequence),maxBytes:65536,receive(_id,r){receipt=r;return 'host:tool:'+r.callId;}});
  const cases=[];
  for(const shape of ['object','array','mixed']){
    for(const depth of [100,1000,1500,2000]){
      let payload={leaf:'\ud800',zero:-0};
      for(let i=0;i<depth;i++)payload=shape==='object'||(shape==='mixed'&&i%2===0)?{v:payload}:[payload];
      cases.push({shape,depth,payload});
    }
  }
  const wide=Object.fromEntries(Array.from({length:1100},(_,i)=>['k'+i,{v:i,a:[false,null,'\udc00']}]));
  wide.padding='';
  const pad=65536-Buffer.byteLength(JSON.stringify(wide));assert.ok(pad>0);wide.padding='x'.repeat(pad);
  cases.push({shape:'wide',depth:0,payload:wide});
  cases.push(...[null,false,0,-0,'','\ud800',[],{},JSON.parse('{"__proto__":{"own":true},"constructor":{"zero":0}}')]
    .map(payload=>({shape:'literal',depth:0,payload})));
  const measured=[];
  try{
    for(const {shape,depth,payload} of cases){
      next=payload;const expected=JSON.stringify(payload);
      const reply=await port.call('publish',{});
      // Existing decoder/serialization limits are not expanded. Observe the
      // actually accepted range, then assert exact isolation for every value.
      if(reply.status==='failed'&&depth>=1500){measured.push({shape,depth,status:reply.status});continue;}
      assert.equal(reply.status,'completed',shape+' '+depth);assert.equal(reply.effect,'possible');
      assert.equal(reply.ref,'host:tool:'+receipt.callId);
      assert.equal(JSON.stringify(reply.output),expected);assert.equal(JSON.stringify(receipt.output),expected);
      if(depth){
        let consumer=reply.output;
        for(let i=0;i<depth;i++)consumer=Array.isArray(consumer)?consumer[0]:consumer.v;
        assert.equal(Object.is(consumer.zero,-0),true);
        consumer.leaf='changed';
      }else if(shape==='wide'){reply.output.k0.a.length=0;reply.output.padding='changed';}
      else if(payload!==null&&typeof payload==='object'){
        if(Array.isArray(payload))reply.output.push('changed');
        else reply.output.extra='changed';
      }else assert.ok(Object.is(reply.output,payload));
      assert.equal(JSON.stringify(receipt.output),expected);
      let standardClone='ok';try{structuredClone(receipt.output)}catch(e){if(!(e instanceof RangeError))throw e;standardClone=e.name;}
      measured.push({shape,depth,status:reply.status,standardClone,bytes:Buffer.byteLength(expected)});
    }
    assert.ok(measured.some(x=>x.shape==='object'&&x.depth>=1500&&x.status==='completed'));
    assert.equal((await port.call('missing',{})).status,'unavailable');
    next={data:'x'.repeat(65536)};
    const truncated=await port.call('publish',{});
    assert.equal(truncated.status,'truncated');assert.equal(truncated.effect,'possible');assert.equal(receipt.output,undefined);
    signal.abort();
    assert.deepEqual(await port.call('publish',{}),{status:'closed',effect:'none'});
    console.log('C26R2_TOOL_JSON '+JSON.stringify({node:process.version,measured}));
  }finally{signal.abort();boundPermission.close();}
});
