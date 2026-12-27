import assert from 'node:assert/strict';
import test from 'node:test';
import { bindContextAccess, materializeControllerHistory } from '../../src/application/context-access.js';
import { controllerContext } from '../../src/application/controller-context.js';
import { createOperation } from '../../src/core/operation.js';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

const host = invocation => invocation.context.find(item => item.ref === 'host:invocation-context').value;
const continueWith = (invocation, refs) => final(invocation, {
  finalAssessment: undefined,
  nextController: {continue: true, ...(refs && {contextRequest: {refs}})},
});
const worker = actionId => ({kind: 'delegate', actionId, roleId: 'fixture-worker', profileId: 'primary',
  objective: 'Produce a report', expectedResult: 'Report', contextRefs: [], dependsOn: []});

for (const selector of ['automatic', 'ref', 'position', 'ref first', 'position first']) {
  test('C36R9-T05 Worker Finding retains one complete body / ' + selector, async () => {
    const claim = 'x'.repeat(67_980) + 'C36R9-FINDING-END!!!';
    assert.equal(Buffer.byteLength(claim), 68_000);
    const ref = 'finding:worker-note';
    const {api, invocations, respondErrors} = setup({maxInvocations: 5, async respond(i, index) {
      if (index === 1) return final(i, {finalAssessment: undefined, additions: [worker('report')],
        waitPolicy: {kind: 'all_requested', targets: [{kind: 'action', id: 'report'}]}});
      if (i.kind === 'delegate') return {dispatchCertainty: 'sent', outcome: outcome(i.attemptId),
        output: 'C36R9-OLD-REPORT', findings: [{findingId: 'worker-note', subject: 'Source',
          author: 'primary', claim, supports: [], uncertainties: []}]};
      if (index === 3) {
        const fetched = await i.contextAccess.fetch(ref);
        assert.equal(fetched.item.completeness, 'truncated');
        const pos = fetched.item.receivedSequence;
        return continueWith(i, {ref: [ref], position: [pos], 'ref first': [ref, pos],
          'position first': [pos, ref]}[selector]);
      }
      return final(i);
    }});
    try {
      assert.equal((await (await api.submit(request())).completion).status, 'finished');
      assert.deepEqual(respondErrors, []);
      const delivered = invocations.at(-1);
      assert.equal(delivered.context.filter(item => item.kind === 'finding' && item.value?.claim === claim).length, 1);
      assert.equal(JSON.stringify(delivered.context).split('C36R9-FINDING-END!!!').length - 1, 1);
      assert.equal(delivered.context.some(item => item.value === 'C36R9-OLD-REPORT'), false);
      if (selector !== 'automatic') {
        const coverage = host(delivered).historyRequestCoverage;
        const count = selector.endsWith('first') ? 2 : 1;
        assert.equal(coverage.requestedRefs, count);
        assert.equal(coverage.materializedRefs, count);
        assert.equal(coverage.presentedRecords, 1);
        assert.equal(coverage.completeRecords, 1);
      }
    } finally { await api.close(); }
  });
}

for (const reversed of [false, true]) {
  test('C36R9-T06/T07 same Finding aliases leave space for the independently selected body / ' + reversed, async () => {
    const fullClaim = '\u{1F9EA}"\\\n'.repeat(2_600) + 'large end';
    const otherClaim = 'independently selected end';
    const id = 'a'.repeat(1_500);
    const ref = 'finding:' + id;
    const small = 'finding:small';
    const {api, invocations, respondErrors} = setup({maxInvocations: 4,
      context: {controllerMaxBytes: 16_384, fetchMaxBytes: 4_096}, async respond(i, index) {
        if (index === 1) {
          assert.equal((await i.publishFindings({findings: [
            {findingId: id, subject: 'Large Finding', claim: fullClaim},
            {findingId: 'small', subject: 'Small Finding', claim: otherClaim},
          ]})).kind, 'committed');
          const position = (await i.contextAccess.fetch(ref)).item.receivedSequence;
          return continueWith(i, [...(reversed ? [position, ref] : [ref, position]), small]);
        }
        return final(i);
      }});
    try {
      assert.equal((await (await api.submit(request())).completion).status, 'finished');
      assert.deepEqual(respondErrors, []);
      const delivered = invocations[1];
      const coverage = host(delivered).historyRequestCoverage;
      assert.equal(coverage.materializedRefs, 3);
      assert.equal(coverage.presentedRecords, 2);
      assert.equal(coverage.completeRecords, 1);
      assert.equal(coverage.partialRecords, 1);
      const rows = delivered.context.filter(item => item.kind === 'finding');
      assert.equal(rows.length, 2);
      assert.equal(rows[0].completeness, 'truncated');
      assert.ok(rows[0].receivedSequence);
      assert.ok(rows[0].excerpt);
      assert.equal(rows[1].value.claim, otherClaim);
      assert.ok(Buffer.byteLength(JSON.stringify(delivered.context.slice(1))) <= 16_384);
    } finally { await api.close(); }
  });
}

test('C36R9-T06 Decision and positional Finding share a delivered body at the same journal position', async () => {
  const claim = 'r9-decision-only-' + 'Z'.repeat(8000);
  const id = 'd'.repeat(1500);
  const {api, invocations, respondErrors} = setup({maxInvocations: 5,
    context: {fetchMaxBytes: 4096}, async respond(i, index) {
      if (index === 1) return final(i, {finalAssessment: undefined,
        findings: [{findingId: id, author: 'primary', subject: 'Decision note', claim, supports: [], uncertainties: []}],
        nextController: {continue: true}});
      if (index === 2) {
        const ref = 'finding:' + id;
        const {item} = await i.contextAccess.fetch(ref);
        return continueWith(i, [item.receivedSequence, ref]);
      }
      return final(i);
    }});
  try {
    assert.equal((await (await api.submit(request())).completion).status, 'finished');
    assert.deepEqual(respondErrors, []);
    const selected = invocations.at(-1);
    const finding = selected.context.find(item => item.value?.claim === claim);
    assert.equal(selected.context.some(item => item.value?.findings?.some(note =>
      note.inlineFindingRef === finding.ref)), true);
    assert.deepEqual(selected.context.filter(item => JSON.stringify(item).includes(claim)).map(item => item.ref),
      [finding.ref]);
  } finally { await api.close(); }
});

test('C36R9-T07 Finding and a distinct whole request fit the exact Controller budget', async () => {
  const state = createOperation('exact-context', request(), 'fixture-authority',
    {maxInvocations: 4, maxConcurrentInvocations: 1});
  const note = {findingId: 'note', author: 'primary', subject: 'Evidence',
    claim: '\u{1F9EA}"\\\n'.repeat(1_500), supports: [], uncertainties: []};
  const control = {...note, findingId: 'control', claim: 'independent complete control'};
  state.events.push({kind: 'findings.published', eventId: 'publication', receivedAt: 1,
    attemptId: 'publisher', findings: [note, control]});
  const port = bindContextAccess({state, store: {}, maxBytes: 4096, profileId: 'primary',
    attemptId: 'reader', isActive: () => true, newId: () => 'unused', now: () => 2, receive() {}});
  const refs = ['finding:note', {revision:1,index:0}, 'finding:control'];
  async function pack(budget, selection) {
    const records = await materializeControllerHistory(port, {refs:selection}, budget, state);
    return controllerContext(state, [], undefined, undefined, budget,
      undefined, records, undefined, false, undefined, 1);
  }
  const ample = await pack(32_768, refs);
  assert.deepEqual(ample.filter(item => item.kind === 'finding').map(item => item.value?.claim),
    [note.claim, control.claim]);
  const payloadBytes = items => Buffer.byteLength(JSON.stringify(items.slice(1)));
  const exact = payloadBytes(ample);
  for (const difference of [-1,0,1]) {
    for (const selection of [refs, [refs[1], refs[0], refs[2]]]) {
      const packed = await pack(exact+difference, selection);
      assert.ok(payloadBytes(packed) <= exact+difference);
      const coverage = host({context:packed}).historyRequestCoverage;
      assert.equal(coverage.materializedRefs, 3);
      assert.equal(coverage.presentedRecords, 2);
      assert.equal(packed.filter(item => item.value?.claim === control.claim).length, 1);
      assert.equal(packed.filter(item => item.value?.claim === note.claim).length, difference < 0 ? 0 : 1);
    }
  }
});

const longText = '\u{1F9EA}"\\\n'.repeat(10_000);
for (const budget of [16_384, 101_000, 262_144]) {
  test('C36R9-T46 original stays complete when it fits and offers a lossless continuation otherwise / ' + budget, async () => {
    assert.equal(Buffer.byteLength(longText), 70_000);
    const pieces = [];
    const {api, invocations, respondErrors} = setup({maxInvocations: 16,
      context: {controllerMaxBytes: budget}, respond(i, index) {
        if (index === 1) return continueWith(i, ['request-1', {revision: 0, index: 0}]);
        if (budget === 262_144) return final(i);
        const chunk = i.context.find(item => item.ref.startsWith('host:history-chunk:'))?.value;
        assert.ok(chunk?.base64);
        assert.equal(chunk.totalBytes, 70_000);
        pieces.push(Buffer.from(chunk.base64, 'base64'));
        return chunk.nextOffset === undefined ? final(i) :
          continueWith(i, [{ref: 'request-1', offset: chunk.nextOffset}]);
      }});
    try {
      assert.equal((await (await api.submit(request({text: longText}))).completion).status, 'finished');
      assert.deepEqual(respondErrors, []);
      const requested = invocations[1];
      if (budget === 262_144) assert.equal(requested.context.filter(item => item.value === longText).length, 1);
      else assert.deepEqual(Buffer.concat(pieces), Buffer.from(longText));
      const coverage = host(requested).historyRequestCoverage;
      assert.equal(coverage.requestedRefs, 2);
      assert.equal(coverage.materializedRefs, 2);
      assert.equal(coverage.presentedRecords, 1);
      assert.equal(coverage.completeRecords, budget === 262_144 ? 1 : 0);
      assert.equal(coverage.partialRecords, budget === 262_144 ? 0 : 1);
    } finally { await api.close(); }
  });
}

test('C36R9-T44 userTurns counts accepted request identities within one Operation', async () => {
  const {api, invocations, respondErrors} = setup({maxInvocations: 8, respond(i, index) {
    return index === 1 ? continueWith(i) : final(i);
  }});
  const text = 'same literal in three accepted messages';
  try {
    const first = await (await api.submit(request({text}))).completion;
    assert.equal(first.status, 'finished');
    const secondInput = {requestId: 'second', text};
    await (await api.resume(first.operationId, secondInput)).completion;
    await (await api.resume(first.operationId, secondInput)).completion;
    await (await api.resume(first.operationId, {requestId: 'third', text})).completion;
    await (await api.submit(request({requestId: 'other-operation', text}))).completion;
    assert.deepEqual(respondErrors, []);
    assert.deepEqual(invocations.map(invocation => host(invocation).userTurns.count), [1, 1, 2, 3, 1]);
    assert.deepEqual(invocations.map(invocation => invocation.context.filter(item => item.value === text).length),
      [1, 0, 1, 1, 1]);
    assert.deepEqual(invocations.map(invocation => host(invocation).userTurns.latest.ref),
      ['request-1', 'request-1', 'second', 'third', 'other-operation']);
  } finally { await api.close(); }
});

for (const certainty of ['not_sent','unknown']) {
  test('C36R9-T44 user body remains due only after confirmed non-delivery / ' + certainty, async () => {
    const initial = 'first input eligible for one transmission';
    const next = 'second accepted user instruction';
    const skill = {name:'Initial',path:'fixture/initial',source:'project'};
    const followSkill = {name:'Next',path:'fixture/next',source:'project'};
    const {api, invocations, respondErrors} = setup({maxInvocations: 5, context:{controllerMaxBytes:512},
      respond(i, index) {
      if (index === 1) return {dispatchCertainty: certainty, outcome: outcome(i.attemptId, {
        terminal: certainty === 'unknown' ? 'unknown' : 'failed',
        effect: certainty === 'unknown' ? 'unknown' : 'none',
      })};
      return final(i);
    }});
    try {
      const first = await (await api.submit(request({text:initial,agentSkill:skill}))).completion;
      const second = await (await api.resume(first.operationId,
        {requestId:'followup',text:next,agentSkill:followSkill})).completion;
      assert.equal(second.status, 'finished');
      assert.deepEqual(respondErrors, []);
      assert.equal(invocations.length, 2);
      const rows = invocations[1].context.filter(item => item.source === 'user' && typeof item.value === 'string');
      assert.deepEqual(rows.map(item => item.value), certainty === 'not_sent' ? [initial,next] : [next]);
      assert.equal(host(invocations[1]).userTurns.count, 2);
      assert.equal(host(invocations[1]).userTurns.latest.ref, 'followup');
      assert.deepEqual(host(invocations[1]).userSelectedSkills.map(item => item.name),
        certainty === 'not_sent' ? ['Initial','Next'] : ['Next']);
    } finally { await api.close(); }
  });
}

test('C36R9-T09 an unselected Worker port cannot materialize a full Finding or original user turn', async () => {
  const state = createOperation('restricted-context', request({text: longText}), 'fixture-authority',
    {maxInvocations: 4, maxConcurrentInvocations: 1});
  state.events.push({kind:'findings.published', eventId:'publication', receivedAt:1, attemptId:'publisher',
    findings:[{findingId:'private', author:'primary', subject:'Topic', claim:'private'.repeat(1_000),
      supports:[], uncertainties:[]}]});
  const port = bindContextAccess({state, store:{}, maxBytes:4096, profileId:'primary',
    attemptId:'worker', selected:new Set(), isActive:() => true, newId:() => 'unused', now:() => 2, receive() {}});
  const refs = ['finding:private', {revision:0,index:0}];
  const records = await materializeControllerHistory(port, {refs}, 262_144, state);
  assert.deepEqual(records.map(item => item.unavailableReason), ['denied','denied']);
  assert.ok(records.every(item => item.value === undefined && item.excerpt === undefined));
});

test('C36R9-T47 report coverage follows out-of-order receipts and wait preserves explicit selection', async () => {
  const a = 'late-full-report';
  const b = 'early-partial-report-'.repeat(1_200);
  const initial = 'initial-literal-selected-after-wait';
  let controller = 0;
  const {api, invocations, respondErrors} = setup({maxInvocations:8,maxConcurrentInvocations:2,
    context:{controllerMaxBytes:12_288},async respond(i) {
      if (i.kind === 'delegate') {
        if (i.actionId === 'later') {
          const deadline = Date.now()+2_000;
          while (!(await api.inspect(i.operationId)).attempts.some(attempt =>
            attempt.actionId === 'earlier' && attempt.status === 'terminal')) {
            assert.ok(Date.now()<deadline,'earlier Worker must commit before later Worker completes');
            await new Promise(resolve => setImmediate(resolve));
          }
        }
        return {dispatchCertainty:'sent',outcome:outcome(i.attemptId),output:i.actionId === 'later' ? a : b};
      }
      controller++;
      if (controller === 1) return final(i,{finalAssessment:undefined,
        additions:[worker('later'),worker('earlier')],
        waitPolicy:{kind:'all_requested',targets:['later','earlier'].map(id => ({kind:'action',id}))},
        nextController:{contextRequest:{refs:['request-1']}}});
      if (controller === 2) return continueWith(i);
      if (controller === 3) {
        const attempt = (await api.inspect(i.operationId)).attempts.find(item => item.actionId === 'later');
        assert.ok(attempt);
        const list = i.contextAccess.list(0,{attemptId:attempt.attemptId,source:'model_claim'});
        assert.equal(list.kind,'available');
        const ref = list.items.find(item => item.ref === 'attempt-output:'+attempt?.attemptId)?.ref;
        assert.ok(ref);
        return continueWith(i,[ref]);
      }
      return final(i);
    }});
  try {
    const state = await (await api.submit(request({text:initial}))).completion;
    assert.deepEqual(respondErrors,[]);
    assert.equal(state.status,'finished');
    const prompts = invocations.filter(item => item.kind === 'controller');
    assert.equal(prompts.length,4);
    assert.deepEqual(prompts.map(i => i.context.filter(x => x.value === initial).length),[1,1,0,0]);
    assert.deepEqual(prompts.map(i => i.context.filter(x => x.value === a).length),[0,1,0,1]);
    assert.deepEqual(host(prompts[1]).workerResultCoverage,{due:2,complete:1,partial:1,withoutBody:0,historical:0});
    assert.equal(host(prompts[2]).workerResultCoverage.due,0);
    assert.ok(host(prompts[2]).technicalReceipts.some(item => item.kind === 'worker_result_projection_gap' &&
      item.partial === 1));
  } finally { await api.close(); }
});
