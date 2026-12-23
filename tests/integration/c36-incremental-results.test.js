import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controllerContext } from '../../src/application/controller-context.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

test('C36.5 Worker bodies are delivered when due and retrieved explicitly on a later turn', async () => {
  const reports = new Map(['a', 'b'].map(id => [id, id.repeat(8192)]));
  const refs = [];
  let controller = 0;
  const { api, invocations } = setup({
    maxInvocations: 7, maxConcurrentInvocations: 2,
    extraCatalog: [{ kind: 'role', value: { id: 'researcher', instructions: 'Research',
      preferredProfiles: ['primary'] } }],
    respond(invocation) {
      if (invocation.kind === 'delegate') return {
        dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId), output: reports.get(invocation.actionId),
      };
      controller++;
      if (controller === 1) return final(invocation, {
        finalAssessment: undefined,
        additions: [...reports.keys()].map(actionId => ({
          actionId, kind: 'delegate', objective: 'Research ' + actionId, profileId: 'primary',
          roleId: 'researcher', expectedResult: 'Report', contextRefs: [], dependsOn: [],
        })),
        waitPolicy: { kind: 'all_requested', targets: [...reports.keys()].map(id => ({ kind: 'action', id })) },
      });
      if (controller === 2) {
        refs.push(...invocation.context.filter(item => [...reports.values()].includes(item.value)).map(item => item.ref));
      }
      if (controller === 5) return final(invocation);
      return final(invocation, { finalAssessment: undefined, nextController: {
        continue: true, ...(controller === 4 && { contextRequest: { refs } }),
      } });
    },
  });
  assert.equal((await (await api.submit(request())).completion).status, 'finished');
  assert.equal(refs.length, 2);
  const turns = invocations.filter(item => item.kind === 'controller');
  assert.deepEqual(turns.map(item => item.context.filter(record => [...reports.values()].includes(record.value)).length),
    [0, 2, 0, 0, 2]);
  const coverage = invocation => invocation.context.find(item => item.ref === 'host:invocation-context').value.workerResultCoverage;
  assert.deepEqual(coverage(turns[1]), { due: 2, complete: 2, partial: 0, withoutBody: 0, historical: 0 });
  assert.deepEqual(coverage(turns[2]), { due: 0, complete: 0, partial: 0, withoutBody: 0, historical: 2 });
});

test('C36.5 a packed report gap stays discoverable after the Controller advances', async () => {
  let controller = 0;
  const { api, invocations } = setup({
    maxInvocations: 5, context: { controllerMaxBytes: 16_384 },
    respond(invocation) {
      if (invocation.kind === 'delegate') return {
        dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId), output: 'a'.repeat(32_768),
      };
      controller++;
      if (controller === 1) return final(invocation, {
        finalAssessment: undefined,
        additions: [{ actionId: 'report', kind: 'delegate', objective: 'Research', profileId: 'primary',
          roleId: 'fixture-worker', expectedResult: 'Report', contextRefs: [], dependsOn: [] }],
        waitPolicy: { kind: 'all_requested', targets: [{ kind: 'action', id: 'report' }] },
      });
      if (controller === 2) return final(invocation, { finalAssessment: undefined,
        nextController: { continue: true, contextRequest: { workCursor: 0 } } });
      return final(invocation);
    },
  });
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  const turns = invocations.filter(item => item.kind === 'controller');
  const host = index => turns[index].context.find(item => item.ref === 'host:invocation-context').value;
  const { due, complete, partial, withoutBody } = host(1).workerResultCoverage;
  assert.equal(due, 1);
  assert.equal(complete, 0);
  const excerpt = turns[1].context.find(item => item.excerpt?.startsWith('aaaa'));
  assert.ok(excerpt);
  assert.equal(partial, 1);
  assert.equal(withoutBody, 0);
  const worker = state.attempts.find(attempt => attempt.actionId === 'report');
  const receipt = state.events.find(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === worker.attemptId);
  const later = host(2);
  assert.equal(later.workerResultCoverage.due, 0);
  const gap = later.technicalReceipts.find(row => row.kind === 'worker_result_projection_gap');
  assert.deepEqual(gap?.gaps, [{ ref: receipt.resultRef, presentation: 'partial' }]);
  assert.equal(gap.partial, partial);
  assert.equal(gap.withoutBody, withoutBody);
  assert.ok(later.workMap.entries.some(row => row.resultRefs?.includes(receipt.resultRef)));
  assert.ok(state.events.some(event => event.kind === 'attempt.outcome' &&
    event.observations?.some(item => item.ref === gap.ref && item.value.kind === gap.kind)));
  const reopened = decodeSnapshot(encodeSnapshot(state));
  assert.equal(reopened.kind, 'accepted');
  const restoredHost = controllerContext(reopened.value, [], undefined, undefined, 16_384)[1].value;
  assert.ok(restoredHost.technicalReceipts.some(row => row.ref === gap.ref &&
    row.gaps.some(item => item.ref === receipt.resultRef)));
});

for (const [certainty, expected] of [['sent',[0,1,0,1]],['unknown',[0,1,1,1]],['not_sent',[0,1,1,1]]]) {
  test('C36-R1 report delivery across an invalid Decision with '+certainty, async () => {
    const report = 'worker-marker-' + 'z'.repeat(8000);
    const copies = [];
    let reportRef;
    const {api}=setup({maxInvocations:6,respond(invocation) {
      if (invocation.kind === 'delegate') return {
        dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:report,
      };
      const selected=invocation.context.filter(item=>item.value===report);
      copies.push(selected.length);
      if (copies.length===1) return final(invocation,{finalAssessment:undefined,additions:[{
        actionId:'report',kind:'delegate',objective:'Research',profileId:'primary',
        roleId:'fixture-worker',expectedResult:'Report',contextRefs:[],dependsOn:[],
      }],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'report'}]}});
      if (copies.length===2) {
        reportRef=selected[0]?.ref;
        return {...final(invocation),dispatchCertainty:certainty,output:{invalid:true}};
      }
      if (copies.length===3) return final(invocation,{finalAssessment:undefined,
        nextController:{continue:true,contextRequest:{refs:[reportRef]}}});
      return final(invocation);
    }});
    try {
      assert.equal((await(await api.submit(request())).completion).status,'finished');
      assert.deepEqual(copies,expected);
    } finally { await api.close(); }
  });
}
