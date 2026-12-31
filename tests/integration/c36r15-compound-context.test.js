import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
import {setImmediate as tick} from 'node:timers/promises';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {createAuthorityGrant} from '../../src/main/index.js';
import {final, setup} from '../fixtures/application.js';
import {outcome, request} from '../fixtures/core.js';

const worker = actionId => ({kind:'delegate', actionId, roleId:'fixture-worker', profileId:'primary',
  objective:'Produce ' + actionId, expectedResult:'Report', contextRefs:[], dependsOn:[]});
const host = invocation => invocation.context.find(row => row.ref === 'host:invocation-context').value;
const profile = {providerId:'fixture', profileId:'primary', model:'model-one'};
const switched = {...profile, profileId:'second', model:'model-two'};
const authority = createAuthorityGrant({reference:'fixture-authority', origin:'user',
  profileIds:[profile.profileId, switched.profileId]});

test('C36R15 compound CP2: out-of-order Worker delivery, correction, disk reopen and distinct identical input', {timeout:10000}, () =>
  withOwnedRun('r15-compound-context', async dir => {
    const input = 'R15 exact original 🧪';
    const early = 'R15 early partial report '.repeat(1300);
    const late = 'R15 late complete report';
    const lateGate = Promise.withResolvers();
    let controller = 0, laterAttempt, earlierAttempt, initialOperation;
    const store = createOperationStateStore(join(dir, 'store'));
    await store.open();
    const first = setup({store, profile, authority, extraCatalog:[{kind:'profile', value:switched}],
      maxInvocations:12, maxConcurrentInvocations:3, context:{controllerMaxBytes:12288, fetchMaxBytes:65536},
      async respond(i) {
        if (i.kind === 'delegate') {
          if (i.actionId === 'later') {
            laterAttempt = i.attemptId;
            await lateGate.promise;
          } else earlierAttempt = i.attemptId;
          return {dispatchCertainty:'sent', outcome:outcome(i.attemptId), output:i.actionId === 'later' ? late : early};
        }
        controller++;
        if (controller === 1) return final(i, {finalAssessment:undefined,
          additions:[worker('later'),worker('earlier')],
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'earlier'}]}});
        if (controller === 2) {
          assert.equal(host(i).workerResultCoverage.due, 1);
          assert.equal(host(i).workerResultCoverage.partial, 1);
          assert.equal(i.context.some(row => row.value === late), false);
          lateGate.resolve();
          const until = performance.now() + 2000;
          while (!(await first.api.inspect(i.operationId)).attempts.some(attempt =>
            attempt.actionId === 'later' && attempt.status === 'terminal')) {
            assert.ok(performance.now() < until, 'late Worker must be durable after prepared snapshot');
            await tick();
          }
          return {...final(i), output:{invalid:true}};
        }
        assert.equal(controller,3,'invalid Decision must be corrected once');
        assert.equal(i.context.filter(row => row.value === late).length, 1);
        assert.equal(i.context.some(row => row.value === early),false);
        // Invalid Decisions do not advance the accepted Decision boundary. The
        // earlier partial report remains due, not silently counted as complete.
        assert.deepEqual(host(i).workerResultCoverage,{due:2,complete:1,partial:1,withoutBody:0,historical:0});
        assert.ok(host(i).technicalReceipts.some(row => row.kind === 'worker_result_projection_gap' && row.partial === 1));
        return final(i);
      }});
    try {
      initialOperation = await (await first.api.submit(request({text:input}))).completion;
      assert.deepEqual(first.respondErrors, []);
      assert.equal(initialOperation.status,'finished');
      assert.ok(laterAttempt && earlierAttempt);
      const receipts = initialOperation.events.filter(e => e.kind === 'attempt.outcome')
        .map(e => e.outcome.attemptId);
      assert.ok(receipts.indexOf(earlierAttempt) < receipts.indexOf(laterAttempt));
      const prompts = first.invocations.filter(i => i.kind === 'controller');
      assert.deepEqual(prompts.map(i => i.context.filter(row => row.value === input).length),[1,0,0]);
    } finally {lateGate.resolve(); try {await first.api.close();} finally {await store.close();}}

    const reopened = createOperationStateStore(join(dir, 'store'));
    await reopened.open();
    const second = setup({store:reopened, profile:switched, authority, idPrefix:'second-',
      extraCatalog:[{kind:'profile',value:profile}], maxInvocations:12,
      context:{controllerMaxBytes:12288,fetchMaxBytes:65536}, async respond(i) {
        assert.equal(i.profile.profileId, 'second');
        assert.equal(i.profile.model, 'model-two');
        assert.equal(i.context.filter(row => row.value === input).length,1);
        assert.equal(i.context.some(row => row.value === late || row.value === early),false);
        const query = {recordKind:'user',direction:'oldest',limit:1};
        const page = i.contextAccess.list(0,query);
        assert.equal(page.kind,'available');
        assert.deepEqual(page.items.map(row => row.ref),['request-1']);
        const next = i.contextAccess.list(page.nextCursor,query);
        assert.equal(next.kind,'available');
        assert.deepEqual(next.items.map(row => row.ref),['same-text-new-id']);
        for (const ref of ['request-1','same-text-new-id']) {
          const result = await i.contextAccess.fetch(ref);
          assert.equal(result.kind,'available');
          assert.equal(result.item.value,input);
        }
        for (const [attemptId,body] of [[earlierAttempt,early],[laterAttempt,late]]) {
          const listing = i.contextAccess.list(0,{attemptId,source:'model_claim'});
          assert.equal(listing.kind,'available');
          const ref = listing.items.find(row => row.ref === 'attempt-output:'+attemptId)?.ref;
          assert.ok(ref);
          const fetched = await i.contextAccess.fetch(ref);
          assert.equal(fetched.kind,'available');
          assert.equal(fetched.item.value,body);
        }
        return final(i);
      }});
    try {
      const loaded = await reopened.load(initialOperation.operationId);
      assert.deepEqual(JSON.parse(JSON.stringify(loaded)),JSON.parse(JSON.stringify(initialOperation)));
      const next = await (await second.api.resume(loaded.operationId,
        {requestId:'same-text-new-id',text:input,controllerProfile:'second'})).completion;
      assert.deepEqual(second.respondErrors,[]);
      assert.equal(next.status,'finished');
      assert.equal(next.operationId,initialOperation.operationId);
      assert.equal(second.invocations.length,1);
      assert.equal(next.events.filter(e => e.kind === 'operation.continued' && e.input.requestId === 'same-text-new-id').length,1);
    } finally {try {await second.api.close();} finally {await reopened.close();}}
  }));
