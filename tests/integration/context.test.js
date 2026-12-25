import assert from 'node:assert/strict';
import { test } from 'node:test';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';
import { handoffContext } from '../../src/application/handoff.js';

const action = (id, contextRefs = []) => ({
  actionId: id, kind: 'delegate', roleId: 'fixture-worker', profileId: 'primary', objective: 'Inspect ' + id,
  expectedResult: 'A report', dependsOn: [], contextRefs,
});
const propose = (invocation, selected, cancellations = []) => final(invocation, {
  additions: [selected], finalAssessment: undefined, cancellations,
  waitPolicy: { kind: 'all_requested', targets: [{ kind: 'action', id: selected.actionId }] },
});

test('a configured byte budget compacts history and preserves selected refs and coordination facts', async () => {
  const maxBytes = 4096;
  const workerBudget = 1280;
  const constraint = 'Preserve this constraint verbatim ' + 'x'.repeat(2000);
  const large = '🧪"\n'.repeat(2000);
  let controller = 0;
  const refs = new Map();
  const { api, invocations } = setup({ maxInvocations: 5, context: { maxBytes, handoffMaxBytes: workerBudget, fetchMaxBytes: workerBudget }, async respond(invocation, count, observe) {
    if (invocation.actionId === 'source') {
      for (const [ref, value] of [['private-unselected', 'unselected'], ['large', large], ['recent', 'small report']]) {
        refs.set(ref, observe({ ref, kind: 'provider_tool', sourceId: 'source-event', completeness: 'complete', value }));
      }
      return { dispatchCertainty: 'unknown', outcome: outcome(invocation.attemptId, {
        terminal: 'unknown', effect: 'unknown',
        outputRefs: [{ ref: 'recorded-payload', kind: 'output', source: 'provider_reported' }],
      }) };
    }
    if (invocation.kind === 'delegate') {
      if (invocation.actionId === 'target') {
        // The byte-limited prompt need not contain every selected ref. The
        // ContextPort still locates the original historical reference and
        // reports why its payload is unavailable.
        const ref = refs.get('recorded-payload');
        const page = invocation.contextAccess.list();
        assert.equal(page.kind, 'available');
        assert.equal(page.items.find(item => item.ref === ref)?.unavailableReason, 'payload');
        assert.deepEqual(await invocation.contextAccess.fetch(ref),
          { kind: 'unavailable', reason: 'payload' });
        const recent = await invocation.contextAccess.fetch(refs.get('recent'));
        assert.equal(recent.kind, 'available');
        assert.equal(recent.item.value, 'small report');
      }
      return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId) };
    }
    if (++controller === 1) return propose(invocation, action('source'));
    if (controller === 2) {
      refs.set('recorded-payload', invocation.contextAccess.list().items.find(item => item.providerRef === 'recorded-payload').ref);
      return propose(invocation, action('target', [refs.get('large'), refs.get('recent'), 'missing', refs.get('recorded-payload'), refs.get('large'), 'host:operation-state']), ['source']);
    }
    return final(invocation);
  } });

  const finished = await (await api.submit(request({ userConstraints: [constraint] }))).completion;
  assert.equal(finished.status, 'finished');
  const second = invocations.filter(item => item.kind === 'controller')[1];
  const host = second.context[1].value;
  assert.equal(host.historyBudget.maxBytes, maxBytes);
  assert.ok(host.historyBudget.excludedByDefault > 0);
  assert.equal(second.context.find(item => item.ref === refs.get('recent')), undefined);
  const sourceAttempt = finished.attempts.find(item => item.actionId === 'source');
  assert.equal(host.unresolvedAttempts[0].attemptId, sourceAttempt.attemptId);

  const target = invocations.find(item => item.actionId === 'target');
  assert.deepEqual(target.userConstraints, [constraint]);
  assert.deepEqual(target.context.map(item => item.ref), [refs.get('large'), 'host:context-budget', 'host:operation-state']);
  const [excerpt, summary, facts] = target.context;
  assert.equal(excerpt.completeness, 'truncated');
  assert.equal(excerpt.value, undefined);
  assert.ok(excerpt.excerpt.length > 0 && large.startsWith(excerpt.excerpt) && excerpt.excerpt.isWellFormed());
  assert.equal(excerpt.provenance.kind, 'provider_tool');
  assert.equal(excerpt.attemptId, sourceAttempt.attemptId);
  assert.ok(Buffer.byteLength(JSON.stringify(target.context)) <= workerBudget);
  assert.equal(summary.value.omitted, 3);
  assert.equal(summary.value.selected, 4);
  assert.deepEqual(facts.value.unresolvedAttempts.map(item => [item.attemptId, item.effect]), [[sourceAttempt.attemptId, 'unknown']]);
  assert.deepEqual(facts.value.cancellations, [{ actionId: 'source', source: 'superseded' }]);
  assert.equal(finished.events.flatMap(event => event.observations ?? []).find(item => item.ref === refs.get('large')).value, large);
});

test('a Worker budget below the minimum fails before dispatch while Controller input stays intact', async () => {
  const input = 'Exact user text '.repeat(50);
  const followup = 'Exact follow-up '.repeat(50);
  let optionalRef;
  const { api, invocations } = setup({ maxInvocations: 4, context: { maxBytes: 1, handoffMaxBytes: 1 }, respond(invocation, count, observe) {
    if (count === 1) {
      optionalRef = observe({ ref: 'optional', kind: 'provider_report', sourceId: 'report', completeness: 'complete', value: 'available' });
      return final(invocation, { finalAssessment: undefined, clarification: { question: 'Continue?' } });
    }
    if (count === 2) return propose(invocation, action('worker', [optionalRef, 'unknown-ref', 'reply']));
    assert.equal(invocation.kind, 'controller');
    return final(invocation);
  } });
  const waiting = await (await api.submit(request({ text: input }))).completion;
  const resumed = await api.resume(waiting.operationId, { requestId: 'reply', questionId: waiting.waiting.questionId, text: followup });
  const finished = await resumed.completion;
  assert.equal(finished.status, 'finished');
  assert.equal(invocations[0].context[0].value, input);
  assert.equal(invocations[1].context[0].value, undefined);
  assert.ok(invocations[1].context[1].value.historyBudget.omitted > 0);
  assert.equal(invocations[1].context.find(item => item.ref === 'reply').value, followup);
  assert.ok(invocations.every(item => item.kind === 'controller'));
  const rejected = finished.attempts.find(item => item.actionId === 'worker');
  assert.equal(rejected.dispatchCertainty, 'not_sent');
  assert.equal(rejected.outcome.effect, 'none');
  assert.equal(rejected.outcome.diagnostics[0].code, 'RESOURCE_LIMIT');
  assert.match(rejected.outcome.diagnostics[0].ref, /^host:handoff-budget:/);

});

test('C12R.4 ambiguous legacy refs never expose one of the conflicting payloads', async () => {
  const {bindContextAccess}=await import('../../src/application/context-access.js');
  const {createOperation,applyEvent}=await import('../../src/core/operation.js');
  let state=createOperation('op',request(),'grant',{maxInvocations:4,maxConcurrentInvocations:1});
  let n=0;
  for(const attemptId of ['a','b']){
    for(const event of [
      {kind:'attempt.reserved',attemptId,actionId:attemptId},
      {kind:'attempt.dispatched',attemptId},
      {kind:'attempt.outcome',outcome:outcome(attemptId),dispatchCertainty:'sent',
        observations:[{ref:'same',source:'provider_reported',completeness:'complete',value:attemptId}]},
    ]){
      const receipt={...event,operationId:'op',eventId:'e'+(++n),receivedAt:n};
      const next=applyEvent(state,receipt);
      if (attemptId==='b' && event.kind==='attempt.outcome') {
        assert.equal(next.kind,'rejected');
        assert.equal(next.reason.code,'IDENTITY_CONFLICT');
        // Exercise retrieval defensively with the ambiguous legacy input,
        // even though new receipts cannot create it.
        state={...state,events:[...state.events,receipt]};
      } else {
        assert.equal(next.kind,'applied'); state=next.state;
      }
    }
  }
  const port=bindContextAccess({state,store:{},maxBytes:4096,profileId:'primary',attemptId:'next',
    isActive:()=>true,newId:()=> 'id',now:()=>1,receive:()=>{}});
  const entries=port.list().items.filter(item=>item.ref==='same');
  assert.equal(entries.length,1);
  assert.equal(entries[0].unavailableReason,'ambiguous');
  assert.deepEqual(await port.fetch('same'),{kind:'unavailable',reason:'ambiguous'});
  assert.deepEqual(await port.fetch(entries[0].receivedSequence),{kind:'unavailable',reason:'ambiguous'});
});
test('C12R.4 a known oversized artifact with missing bytes is not reported as merely budget-limited', async () => {
  const {bindContextAccess}=await import('../../src/application/context-access.js');
  const {createOperation,applyEvent}=await import('../../src/core/operation.js');
  let state=createOperation('op',request(),'grant',{maxInvocations:4,maxConcurrentInvocations:1});
  let n=0;
  for(const event of [
    {kind:'attempt.reserved',attemptId:'a',actionId:'a'},
    {kind:'attempt.dispatched',attemptId:'a'},
    {kind:'attempt.outcome',outcome:outcome('a'),dispatchCertainty:'sent',
      observations:[{ref:'artifact:one',source:'provider_reported',completeness:'complete',
        artifact:{ref:'sha256:'+'a'.repeat(64),size:1024,originalSize:1024,truncated:false}}]},
  ]){
    const next=applyEvent(state,{...event,operationId:'op',eventId:'e'+(++n),receivedAt:n});
    assert.equal(next.kind,'applied'); state=next.state;
  }
  for (const [presence, reason] of [['missing','payload'],['retention','retention'],['present','budget']]){
    const port=bindContextAccess({state,store:{artifactPresence:async()=>presence},maxBytes:16,
      profileId:'primary',attemptId:'next',isActive:()=>true,newId:()=> 'id',now:()=>1,receive:()=>{}});
    assert.deepEqual(await port.fetch('artifact:one'),{kind:'unavailable',reason});
  }
});

for (const effect of ['possible', 'unknown', 'none']) {
  test('C33 Worker receives terminal effect uncertainty without unrelated context: '+effect, async () => {
    let sourceRef;
    const {api,invocations,respondErrors}=setup({maxInvocations:5,context:{handoffMaxBytes:1024},async respond(invocation,count,observe){
      if(invocation.actionId==='source'){
        sourceRef=observe({ref:'private-output',kind:'provider_report',sourceId:'fixture',completeness:'complete',value:'Unselected report'});
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{terminal:'failed',effect})};
      }
      if(invocation.actionId==='target'){
        assert.equal((await invocation.contextAccess.fetch(sourceRef)).kind,'unavailable');
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId)};
      }
      if(count===1)return propose(invocation,action('source'));
      if(count===3)return propose(invocation,action('target',effect==='unknown'?['host:operation-state']:[]));
      return final(invocation);
    }});
    try{
      const state=await(await api.submit(request())).completion;
      assert.deepEqual(respondErrors,[]);
      assert.equal(state.status,'finished');
      assert.equal(invocations.length,5);
      const source=state.attempts.find(item=>item.actionId==='source');
      assert.equal(source.outcome.terminal,'failed');
      assert.equal(source.outcome.effect,effect);
      const target=invocations.find(item=>item.actionId==='target');
      assert.ok(target);
      assert.ok(!target.context.some(item=>item.ref===sourceRef));
      const facts=target.context.filter(item=>item.ref==='host:operation-state');
      if(effect==='none')assert.deepEqual(facts,[]);
      else{
        assert.equal(facts.length,1);
        assert.equal(facts[0].source,'host_observed');
        assert.equal(facts[0].completeness,'complete');
        assert.deepEqual(facts[0].value.unresolvedAttempts,[]);
        assert.deepEqual(facts[0].value.cancellations,[]);
        assert.deepEqual(facts[0].value.effectUncertainties,[{attemptId:source.attemptId,actionId:'source',
          terminal:'failed',effect,dispatchCertainty:'sent'}]);
      }
    }finally{await api.close();}
  });
}

test('C36 retrieval-only Worker refs resolve aliases and retain the existing access boundary', async () => {
  let privateRef;
  let accessibleRef;
  let checked = false;
  const env = setup({ maxInvocations: 4, async respond(invocation, count, observe) {
    if (count === 1) {
      privateRef = observe({ ref: 'private', kind: 'provider_report', sourceId: 'fixture',
        completeness: 'complete', value: 'Unselected original' });
      accessibleRef = observe({ ref: 'selected-alias', kind: 'provider_report', sourceId: 'fixture',
        completeness: 'complete', value: { original: 'Accessible only on request', nested: privateRef } });
      return propose(invocation, { ...action('worker'), accessibleRefs: ['selected-alias', accessibleRef] });
    }
    if (invocation.kind === 'delegate') {
      assert.ok(!invocation.context.some(item => item.ref === accessibleRef || item.ref === privateRef));
      const page = invocation.contextAccess.list();
      assert.deepEqual(page.items.map(item => item.ref), [accessibleRef]);
      const fetch = await invocation.contextAccess.fetch(accessibleRef);
      assert.equal(fetch.item.value.original, 'Accessible only on request');
      assert.deepEqual(await invocation.contextAccess.fetch(fetch.item.value.nested), { kind: 'unavailable', reason: 'denied' });
      checked = true;
      return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId) };
    }
    return final(invocation);
  } });
  assert.equal((await (await env.api.submit(request())).completion).status, 'finished');
  assert.deepEqual(env.respondErrors, []);
  assert.equal(checked, true);
});

test('C36 handoff keeps exact uncertainty counts and bounded recent rows at scale', () => {
  const attempts = Array.from({ length: 10_000 }, (_, index) => ({
    attemptId: 'attempt-' + index, actionId: 'action-' + index, status: 'terminal',
    dispatchCertainty: 'sent', outcome: { terminal: 'failed', effect: 'unknown' },
  }));
  const state = { attempts, events: [] };
  const packed = handoffContext(state, [], 65_536);
  assert.equal(packed.length, 1);
  const [summary] = packed;
  assert.equal(summary.completeness, 'truncated');
  assert.equal(summary.value.totals.effectUncertainties, 10_000);
  assert.deepEqual(summary.value.effectUncertainties.map(row => row.attemptId),
    attempts.slice(-32).map(row => row.attemptId));
  const small = handoffContext(state, [], 256);
  const exact = Buffer.byteLength(JSON.stringify(small));
  assert.deepEqual(small[0].value.totals, summary.value.totals);
  assert.ok(exact <= 256);
  assert.deepEqual(handoffContext(state, [], exact), small);
  assert.equal(handoffContext(state, [], exact - 1), undefined);
});
