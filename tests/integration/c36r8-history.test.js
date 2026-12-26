import test from 'node:test';
import assert from 'node:assert/strict';
import { bindContextAccess, localHistoryView, materializeControllerHistory } from '../../src/application/context-access.js';
import { createOperation } from '../../src/core/operation.js';
import { setup, final } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

const target = 'finding:large';
const tail = 'finding:tail';
const next = (invocation, refs, options) => final(invocation, {finalAssessment:undefined,
  nextController:{continue:true, contextRequest:{refs, ...options}}});
const item = (invocation, ref) => invocation.context.find(row => row.ref === ref);

for (const mode of ['canonical', 'position', 'canonical first', 'position first']) {
  for (const collision of [false, true]) for (const size of [100, 6700]) {
    test(`C36R8-T04 whole Finding selectors / ${mode} / collision=${collision} / bytes=${size}`, async () => {
      const a = 'X'.repeat(size);
      const b = 'Y'.repeat(500);
      const selectedCount = mode.endsWith('first') ? 3 : 2;
      const f = setup({maxInvocations:4, context:{controllerMaxBytes:16384}, async respond(i, count) {
        if (count !== 1) return final(i);
        assert.equal((await i.publishFindings({findings:[
          {findingId:'large', subject:'topic', claim:a, supports:[]},
          {findingId:'tail', subject:'tail', claim:b, supports:[]},
        ]})).kind, 'committed');
        const {item:{receivedSequence:position}} = await i.contextAccess.fetch(target);
        const refs = mode === 'canonical' ? [target] : mode === 'position' ? [position] :
          mode === 'canonical first' ? [target, position] : [position, target];
        return next(i, [...refs, tail]);
      }});
      try {
        const done = await (await f.api.submit(request({attachments:collision ? [{ref:target, mediaType:'text/plain'}] : []}))).completion;
        assert.deepEqual(f.respondErrors, []);
        assert.equal(done.status, 'finished');
        const i = f.invocations[1];
        assert.deepEqual(i.context.filter(row => row.ref === target).map(row => row.value?.claim), [a]);
        assert.equal(item(i, tail)?.value?.claim, b);
        assert.deepEqual(i.attachments.map(attachment => attachment.ref),
          collision && mode !== 'position' ? [target] : []);
        const coverage = item(i, 'host:invocation-context').value.historyRequestCoverage;
        assert.equal(coverage.requestedRefs, selectedCount);
        assert.equal(coverage.materializedRefs, selectedCount);
        assert.equal(coverage.omittedDuringMaterialization, 0);
        assert.equal(coverage.materializedRecords, 2);
        assert.equal(coverage.presentedRecords, 2);
        assert.equal(coverage.omittedDuringPresentation, 0);
      } finally { await f.api.close(); }
    });
  }
}

test('C36R8-T05 Controller preserves UTF-8 ranges, an independent invalid offset and directory cursors', async () => {
  const body = 'Literal 🧪 with UTF-8 bytes';
  const refs = ['request-1', {revision:0, index:0}, {ref:'request-1', offset:0},
    {ref:{revision:0, index:0}, offset:9}, {ref:'request-1', offset:100}];
  const {api, invocations, respondErrors} = setup({async respond(i, count) {
    return count === 1 ? next(i, refs, {cursor:0, workCursor:0}) : final(i);
  }});
  try {
    const done = await (await api.submit(request({text:body}))).completion;
    assert.deepEqual(respondErrors, []);
    assert.equal(done.status, 'finished');
    const i = invocations[1];
    assert.deepEqual(i.context.filter(row => row.ref === 'request-1').map(row => row.value), [body]);
    const ranges = i.context.filter(row => row.ref.startsWith('host:history-chunk:'));
    for (const offset of [0, 9]) {
      const chunk = ranges.find(row => row.value.offset === offset);
      const bytes = Buffer.from(body);
      assert.equal(chunk.value.totalBytes, bytes.length);
      assert.equal(chunk.value.nextOffset, undefined);
      assert.deepEqual(Buffer.from(chunk.value.base64, 'base64'), bytes.subarray(offset));
    }
    assert.equal(ranges.find(row => row.value.offset === 100).unavailableReason, 'invalid_offset');
    const host = item(i, 'host:invocation-context').value;
    assert.equal(host.historyRequestCoverage.materializedRefs, refs.length);
    assert.equal(host.historyRequestCoverage.presentedRecords, 5);
    assert.equal(host.historyRequestCoverage.directory.kind, 'available');
    assert.equal(host.workMap.represented, 1);
  } finally { await api.close(); }
});

test('C36R8-T06 same bytes at distinct positions and aliases with a long ref', async () => {
  const longRef = 'l'.repeat(300);
  const state = createOperation('c36r8-long', request(), 'grant', {maxInvocations:3, maxConcurrentInvocations:1});
  state.events.push({kind:'attempt.outcome', eventId:'one', operationId:state.operationId, receivedAt:1,
    outcome:outcome('one'), dispatchCertainty:'sent', observations:[
      {ref:longRef, source:'provider_reported', completeness:'complete', value:'Equal body'},
      {ref:'other', source:'provider_reported', completeness:'complete', value:'Equal body'},
    ]});
  const port = bindContextAccess({state, store:{}, maxBytes:8192, profileId:'primary', attemptId:'reader',
    isActive:() => true, newId:() => 'new', now:() => 1, receive() {}});
  const position = (await port.fetch(longRef)).item.receivedSequence;
  const refs = [position, longRef, 'other'];
  const rows = await materializeControllerHistory(port, {refs}, 8192, state);
  assert.deepEqual(rows.filter(row => row.value === 'Equal body').map(row => row.ref),
    ['host:history-position:1:0', 'other']);
  assert.deepEqual(rows.find(row => row.ref === 'host:history-request-budget').value,
    {requested:3, represented:3, omitted:0, maxBytes:8192});
});

for (const startWithSkill of [true, false]) {
  test(`C36R8-T09 selected skill keeps its exact body under pressure / initial=${startWithSkill}`, async () => {
    const skill = {name:'example', path:'docs/example', source:'project'};
    const ref = 'host:user-skill:' + (startWithSkill ? 'request-1' : 'second');
    const selectAt = startWithSkill ? 1 : 2;
    let position;
    const f = setup({maxInvocations:6, context:{controllerMaxBytes:16384}, async respond(i, count) {
      if (count !== selectAt) return final(i);
      assert.equal((await i.publishFindings({findings:Array.from({length:16}, (_, k) =>
        ({findingId:'pressure-' + k, subject:'note', claim:'x'.repeat(1800) + k, supports:[]}))})).kind, 'committed');
      position = (await i.contextAccess.fetch(ref)).item.receivedSequence;
      return next(i, [position, ref]);
    }});
    try {
      let done = await (await f.api.submit(request({
        agentSkill:startWithSkill ? skill : undefined, attachments:[{ref, mediaType:'text/plain'}],
      }))).completion;
      if (!startWithSkill) done = await (await f.api.resume(done.operationId, {
        requestId:'second', text:'Follow-up with skill', agentSkill:skill,
      })).completion;
      assert.deepEqual(f.respondErrors, []);
      assert.equal(done.status, 'finished');
      const rows = f.invocations[selectAt].context.filter(row => row.ref === ref);
      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0].receivedSequence, position);
      assert.deepEqual(JSON.parse(JSON.stringify(rows[0].value)), skill);
    } finally { await f.api.close(); }
  });
}


test('C36R8-T08 replaced output addresses resolve without rebuilding journal prefixes', () => {
  const state = createOperation('operation', request(), 'authority', {maxConcurrentInvocations:1, maxInvocations:1});
  const count = 32;
  const pointers = Array.from({length:count}, (_, index) => ({
    kind:'attempt.outcome', outcome:{attemptId:'attempt-' + index,
      outputRefs:[{ref:'output-' + index, source:'provider_reported', kind:'output'}]},
  }));
  const bodies = pointers.map(event => ({
    kind:'attempt.outcome', outcome:{attemptId:event.outcome.attemptId, outputRefs:[]},
    observations:[{ref:event.outcome.outputRefs[0].ref, source:'provider_reported', completeness:'complete', value:'body'}],
  }));
  const events = [...pointers, ...bodies];
  let prefixCopies = 0;
  events.slice = (...args) => { prefixCopies++; return Array.prototype.slice.apply(events,args); };
  const view = localHistoryView({...state, events});
  for (let index = 0; index < count; index++) {
    assert.equal(view.resolve({revision:index + 1, index:0}), view.resolve('output-' + index));
  }
  assert.equal(prefixCopies, 0);
});
