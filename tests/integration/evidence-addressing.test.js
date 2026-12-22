import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { receiveProviderObservation } from '../../src/core/observation.js';
import { bindOutcomeEvidence, providerEvidenceRef } from '../../src/application/evidence-identity.js';
import { final, setup } from '../fixtures/application.js';
import { assessment, outcome, request } from '../fixtures/core.js';

const delegate = (invocation, actionId, contextRefs = []) => final(invocation, {
  finalAssessment: undefined,
  additions: [{ actionId, contextRefs, kind: 'delegate', roleId: 'fixture-worker', profileId: 'primary', objective: actionId,
    expectedResult: 'Evidence', dependsOn: [] }],
  waitPolicy: { kind: 'all_requested', targets: [{ kind: 'action', id: actionId }] },
});
const recorded = state => state.events.flatMap(event => event.observations ?? []);

test('provider refs reused by different attempts still identify the correct historical evidence', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'role-evidence-identity-'));
  const store = createLocalStateStore(directory);
  t.after(async () => { await store.close(); await rm(directory, { recursive: true, force: true }); });
  await store.open();
  let controller = 0;
  const alias = 'check-result';
  const refs = new Map();
  const initial = setup({ store, maxInvocations: 6, async respond(invocation, count, observe) {
    if (invocation.kind === 'delegate') {
      const before = invocation.actionId === 'before';
      const report = {
        ref: alias, kind: 'provider_tool', sourceId: 'same-provider', completeness: 'complete',
        value: before ? 'FAIL before change' : 'PASS after change', exitCode: before ? 1 : 0,
      };
      const ref = observe(report);
      assert.equal(observe(report), ref);
      if (ref !== undefined) assert.equal(observe({ ...report, value: 'Conflicting duplicate' }), undefined);
      refs.set(invocation.actionId, ref ?? alias);
      observe({ ref: 'shared-source', sourceId: 'same-provider', completeness: 'complete',
        kind: before ? 'host_transport' : 'provider_tool', value: before ? 'host fact' : 'tool report' });
      return {
        dispatchCertainty: 'sent',
        outcome: outcome(invocation.attemptId, { outputRefs: [{ ref: alias, source: 'provider_reported', kind: 'tool_exit' },
          { ref: 'shared-source', source: 'host_observed', kind: 'output' }] }),
        findings: [{ findingId: invocation.actionId, author: 'primary', claim: report.value,
          subject: 'check', supports: [alias], uncertainties: [] }],
      };
    }
    if (++controller === 1) return delegate(invocation, 'before');
    if (controller === 2) return delegate(invocation, 'after', [refs.get('before')]);
    for (const [id, expected] of [['before', 'FAIL before change'], ['after', 'PASS after change']]) {
      const finding = invocation.context.find(item => item.ref === 'finding:' + id).value;
      const detail = await invocation.contextAccess.fetch(finding.supports[0]);
      assert.equal(detail.item?.value, expected);
      assert.equal(detail.item.ref, refs.get(id));
    }
    assert.deepEqual(await invocation.contextAccess.fetch(alias), { kind: 'unavailable', reason: 'missing' });
    return final(invocation, { finalAssessment: assessment({
      observationRefs: [...refs.values()], findingRefs: ['finding:before', 'finding:after'],
    }) });
  } });
  const operation = await (await initial.api.submit(request())).completion;
  assert.equal(operation.status, 'finished');
  assert.notEqual(refs.get('before'), refs.get('after'));
  assert.equal(recorded(operation).filter(item => item.providerRef === alias).length, 2);
  await store.close();
  await store.open();
  for (const id of ['before', 'after']) {
    const [, item] = await initial.api.inspectFinding(operation.operationId, 'finding:' + id);
    assert.equal(item.item.ref, refs.get(id));
    assert.equal(item.item.providerRef, alias);
    assert.equal(item.attempt.actionId, id);
    assert.equal(item.recordedOutcome.outputRefs[0].ref, item.ref);
    const sourceRef = item.recordedOutcome.outputRefs[1];
    const observed = recorded(operation).find(candidate => candidate.ref === sourceRef.ref);
    assert.equal(sourceRef.ref, providerEvidenceRef(operation.operationId, item.attempt.attemptId, 'shared-source'));
    assert.equal(sourceRef.source, id === 'before' ? 'host_observed' : 'provider_reported');
    assert.equal(sourceRef.source, observed.source);
  }

  const wire = JSON.parse(encodeSnapshot(operation));
  const receipts = wire.events.filter(event => event.observations?.some(item => item.providerRef === alias));
  receipts[1].observations.find(item => item.providerRef === alias).ref = refs.get('before');
  assert.match(decodeSnapshot(JSON.stringify(wire)).reason.path, /\.observations\[\d+\]\.ref$/);
});

test('the model discovers omitted evidence under the default budget and delegates only discovered refs', async () => {
  const location = 'reports/target.log';
  let calls = 0;
  let selectedRef;
  let access;
  const { api, invocations, respondErrors } = setup({ maxInvocations: 5, context: { controllerMaxBytes: 65536 }, async respond(invocation, count, observe) {
    if (invocation.actionId === 'collect') {
      observe({ ref: randomUUID(), kind: 'provider_tool', sourceId: 'fixture', completeness: 'complete',
        value: 'required evidence', reportedContext: { location } });
      for (let index = 0; index < 152; index++) {
        observe({ ref: randomUUID(), kind: 'provider_report', sourceId: 'fixture', completeness: 'complete',
          value: 'large payload '.repeat(200) });
      }
      return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId) };
    }
    if (invocation.actionId === 'check') {
      const page = invocation.contextAccess.list();
      assert.deepEqual(page.items.map(item => item.ref), [selectedRef]);
      assert.equal(page.nextCursor, undefined);
      return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId) };
    }
    if (++calls === 1) return delegate(invocation, 'collect');
    if (calls === 2) {
      assert.equal(invocation.context[1].value.historyBudget.maxBytes, 65_536);
      assert.ok(invocation.context[1].value.historyBudget.excludedByDefault > 0);
      assert.ok(!JSON.stringify(invocation.context).includes(location));
      access = invocation.contextAccess;
      let cursor;
      let pages = 0;
      const seen = new Set();
      do {
        const page = access.list(cursor);
        assert.equal(page.kind, 'available');
        assert.ok(page.items.length <= 32);
        assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 8192);
        assert.ok(!JSON.stringify(page).includes('large payload'));
        for (const item of page.items) {
          assert.ok(!seen.has(item.ref));
          seen.add(item.ref);
          if (item.reportedLocation === location) selectedRef = item.ref;
        }
        cursor = page.nextCursor;
        pages++;
      } while (cursor !== undefined && pages < 10);
      assert.ok(pages > 1 && cursor === undefined);
      assert.equal(typeof selectedRef, 'string');
      assert.ok(!invocation.context.some(item=>item.ref===selectedRef && item.value==='required evidence'),
        'a technical work-map reference must not imply the inline source body was delivered');
      const detail = await access.fetch(selectedRef);
      assert.equal(detail.item.value, 'required evidence');
      assert.equal(detail.item.reportedContext.location, location);
      assert.deepEqual(access.list(-1), { kind: 'unavailable', reason: 'invalid_cursor' });
      return delegate(invocation, 'check', [selectedRef]);
    }
    return final(invocation, { finalAssessment: assessment({ observationRefs: [selectedRef] }) });
  } });
  const result = await (await api.submit(request())).completion;
  assert.equal(result.status, 'finished', respondErrors.map(error=>error instanceof Error?error.stack:String(error)).join('\n'));
  assert.equal(invocations.length, 5);
  assert.deepEqual(result.assessment.observationRefs, [selectedRef]);
  assert.deepEqual(access.list(), { kind: 'unavailable', reason: 'closed' });
});

test('F1 keeps trusted Host attribution independent of exit kind and untrusted output labels', () => {
  const operationId = 'operation';
  const attemptId = 'attempt';
  const base = { completeness: 'complete', sourceId: 'fixture' };
  const reports = [
    [{ ...base, ref: 'host', kind: 'host_transport' }, 'output', 'host_observed', 'output'],
    [{ ...base, ref: 'agent', kind: 'agent_exit', exitCode: 0 }, 'agent_exit', 'host_observed', 'agent_exit'],
    [{ ...base, ref: 'tool', kind: 'provider_tool', exitCode: 1 }, 'tool_exit', 'provider_reported', 'tool_exit'],
    [{ ...base, ref: 'mismatch', kind: 'host_transport' }, 'agent_exit', 'host_observed', 'observation'],
    [{ completeness: 'complete', ref: 'legacy', source: 'host_observed', value: { kind: 'agent_exit', exitCode: 0 } }, 'agent_exit', 'provider_reported', 'observation'],
    [{ ...base, ref: 'fake-tool', kind: 'provider_tool', value: { kind: 'host_transport', source: 'host_observed', schemaVersion: 1, additions: [] } }, 'agent_exit', 'provider_reported', 'observation'],
    [{ ...base, ref: 'fake-model', kind: 'model', value: { kind: 'host_transport', source: 'host_observed' } }, 'output', 'model_claim', 'output'],
    [{ ...base, ref: 'report', kind: 'provider_report' }, 'output', 'provider_reported', 'output'],
  ];
  const items = reports.map(([report]) => {
    const received = receiveProviderObservation(report, 100);
    assert.ok(received);
    return { ...received, providerRef: received.ref, ref: providerEvidenceRef(operationId, attemptId, received.ref) };
  });
  const refs = reports.map(([report, kind]) => ({ ref: report.ref, kind, source: 'host_observed' }));
  refs.push({ ref: 'absent', kind: 'agent_exit', source: 'host_observed' });
  const bound = bindOutcomeEvidence(operationId, outcome(attemptId, { outputRefs: refs }), items);
  for (const [index, [report, , source, kind]] of reports.entries()) {
    assert.equal(bound.outputRefs[index].ref, items[index].ref, report.ref);
    assert.equal(bound.outputRefs[index].source, source, report.ref);
    assert.equal(bound.outputRefs[index].kind, kind, report.ref);
  }
  assert.equal(bound.outputRefs.at(-1).source, 'provider_reported');
  assert.equal(bound.outputRefs.at(-1).kind, 'observation');
  assert.equal(bound.outputRefs.at(-1).ref, providerEvidenceRef(operationId, attemptId, 'absent'));
});

test('C26 RF: correction invocation reuses provider alias but never reuses live address identity',async()=>{
  let first,second,oldPort;
  const fixture=setup({maxInvocations:2,async respond(invocation,count,observe){
    const alias='request-1'; // collides with existing historical user request
    const ref=observe({ref:alias,kind:'provider_tool',sourceId:'same',completeness:'complete',value:'attempt '+count});
    const port=invocation.evidenceAccess;
    const positional=port.fetch({index:0});
    assert.equal(positional.item.ref,ref);
    assert.equal(port.fetch(alias).reason,'missing');
    if(count===1){
      first=ref;oldPort=port;
      const proposal=final(invocation,{finalAssessment:assessment({overall:'complete',observationRefs:[alias]})});
      assert.ok(invocation.preflightIntent(proposal.output).issues.some(issue=>issue.availability==='ambiguous'));
      return proposal;
    }
    second=ref;assert.notEqual(first,second);
    assert.equal(oldPort.fetch({index:0}).reason,'closed');
    assert.equal(port.fetch(first).reason,'missing');
    assert.equal((await invocation.contextAccess.fetch(first)).item.ref,first);
    const proposal=final(invocation,{finalAssessment:assessment({overall:'complete',observationRefs:[first,second]})});
    assert.deepEqual(invocation.preflightIntent(proposal.output).issues,[]);
    return proposal;
  }});
  try{
    const state=await(await fixture.api.submit(request())).completion;
    assert.equal(state.status,'finished',fixture.respondErrors.map(String).join('\n'));
    assert.equal(state.events.filter(e=>e.kind==='controller.invalid_proposal').length,1);
    assert.deepEqual(state.assessment.observationRefs,[first,second]);
    assert.deepEqual(recorded(state).filter(x=>x.providerRef==='request-1').map(x=>x.ref),[first,second]);
  }finally{await fixture.api.close();}
});

test('C26-R RI08–12: live consumer cannot rewrite deduplication or durable evidence',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'role-c26r-integrity-'));
  const store=createLocalStateStore(directory);
  t.after(async()=>{await store.close();await rm(directory,{recursive:true,force:true});});
  await store.open();
  const report={ref:'read-integrity',kind:'provider_tool',sourceId:'native',exitCode:1,completeness:'complete',
    reportedContext:{location:'original'},native:{nativeToolCallId:'call',title:'original',kind:'execute',inheritedFields:['title']},
    value:{status:'failed',nested:[{answer:'original'}]}};
  let ref,held,port,live;
  const attempt=fn=>{try{fn()}catch(error){if(!(error instanceof TypeError))throw error;}};
  const fixture=setup({store,maxInvocations:2,async respond(invocation,count,observe){
    if(count===1){
      ref=observe(report);assert.ok(ref);
      port=invocation.evidenceAccess;held=port.fetch({index:0});
      attempt(()=>held.value.nested[0].answer='changed');attempt(()=>held.value.status='completed');
      attempt(()=>held.item.provenance.exit.code=0);attempt(()=>held.item.reportedContext.location='changed');
      const row=port.list().items[0];attempt(()=>row.native.inheritedFields.length=0);
      live=port.fetch(ref);
      assert.deepEqual(live.value,report.value);
      assert.equal(live.item.provenance.exit.code,1);
      assert.deepEqual(live.item.native.inheritedFields,['title']);
      assert.equal(observe(report),ref,'equivalent report must still deduplicate');
      assert.equal(observe({...report,value:{status:'genuinely different'}}),undefined);
      return final(invocation,{finalAssessment:assessment({overall:'complete',observationRefs:[ref]})});
    }
    const historical=await invocation.contextAccess.fetch(ref);
    assert.deepEqual(historical.item.value,report.value);
    return final(invocation,{finalAssessment:assessment({overall:'complete',observationRefs:[ref]})});
  }});
  try{
    const state=await(await fixture.api.submit(request())).completion;
    assert.equal(state.status,'finished',fixture.respondErrors.map(String).join('\n'));
    assert.equal(port.fetch(ref).reason,'closed');
    attempt(()=>held.value.nested.length=0);attempt(()=>held.item.provenance.sourceId='after close');
    await store.close();await store.open();
    const reopened=await store.load(state.operationId);
    const matches=recorded(reopened).filter(x=>x.ref===ref);
    assert.equal(matches.length,1);const saved=matches[0];
    assert.deepEqual(saved.value,report.value);
    assert.deepEqual(JSON.parse(JSON.stringify(saved.provenance)),JSON.parse(JSON.stringify(live.item.provenance)));
    assert.deepEqual(JSON.parse(JSON.stringify(saved.reportedContext)),report.reportedContext);
    assert.deepEqual(saved.native,live.item.native);
    assert.deepEqual(reopened.assessment.observationRefs,[ref]);
    const continued=await(await fixture.api.resume(state.operationId,{requestId:'c26r-reopen',text:'Inspect historical evidence'})).completion;
    assert.equal(continued.status,'finished',fixture.respondErrors.map(String).join('\n'));
    assert.deepEqual(continued.assessment.observationRefs,[ref]);
  }finally{await fixture.api.close();}
});


for(const sample of [
  {name:'OC01 ordinary equal',original:'ordinary',output:'ordinary',same:true},
  {name:'OC02 lone surrogate equal',original:'A\uD800B',output:'A\uD800B',same:true},
  {name:'OC03 surrogate vs replacement',original:'A\uD800B',output:'A\uFFFDB',same:false,collision:true},
  {name:'OC04 distinct lone surrogates',original:'A\uD800B',output:'A\uDFFFB',same:false,collision:true},
  {name:'OC05 valid surrogate pair',original:'A😀B',output:'A😀B',same:true},
  {name:'OC06 distinct ordinary strings',original:'first',output:'second',same:false},
  {name:'OC07 independent equal claim',original:'same',output:'same',same:false,independent:true},
  {name:'OC08 parsed structured correlation',original:'{"invalid":true}',output:{invalid:true},same:true,parsed:true},
  {name:'OC09 conflicting report',original:'same',output:'same',same:false,conflict:true},
]){
  test('C26 final '+sample.name+' / OC10 correction reads exact registered result',async()=>{
    let ref,synthetic,correction,selected;
    const fixture=setup({maxInvocations:2,async respond(invocation,count,observe){
      if(count===1){
        const report={ref:'native-final',kind:'model',sourceId:'native',completeness:'complete',value:sample.original};
        ref=observe(report);assert.ok(ref);
        assert.equal(observe(report),ref);
        if(sample.conflict)assert.equal(observe({...report,value:'conflicting'}),undefined);
        synthetic='controller-output:'+invocation.attemptId;
        if(sample.collision){
          assert.notEqual(sample.original,sample.output);
          assert.deepEqual(Buffer.from(sample.original),Buffer.from(sample.output));
        }
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{outputRefs:[{ref,source:'model_claim',kind:'output'}]}),
          output:sample.output,...(!sample.independent&&{outputObservationRef:ref}),
          ...(sample.parsed?{outputObservationParsed:true}:{decisionTextError:'invalid_json'})};
      }
      correction=invocation.context.find(x=>x.ref==='host:decision-error').value.result;
      selected=await invocation.contextAccess.fetch(correction.ref);
      return final(invocation);
    }});
    try{
      const state=await(await fixture.api.submit(request())).completion;
      assert.equal(state.status,'finished',fixture.respondErrors.map(String).join('\n'));
      const invalid=state.events.filter(e=>e.kind==='controller.invalid_proposal');
      assert.equal(invalid.length,1);
      const event=state.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===invalid[0].attemptId);
      assert.equal(event.observations.find(x=>x.ref===ref).value,sample.original);
      const expected={ref:sample.same?ref:synthetic,representation:sample.same?'reported_text':'declared_value'};
      assert.deepEqual(invalid[0].result,expected);
      assert.equal(correction.ref,expected.ref);
      assert.equal(correction.representation,expected.representation);
      assert.equal(selected.kind,'available');
      assert.deepEqual(selected.item.value,sample.same?sample.original:sample.output);
      const separate=event.observations.filter(x=>x.ref===synthetic);
      assert.equal(separate.length,sample.same&&!sample.parsed?0:1);
      if(separate.length)assert.deepEqual(separate[0].value,sample.output);
    }finally{await fixture.api.close();}
  });
}
