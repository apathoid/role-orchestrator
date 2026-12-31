import assert from 'node:assert/strict';
import {copyFile, mkdir, readFile} from 'node:fs/promises';
import {basename, join} from 'node:path';
import test from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createOperationStateStore, operationDirectory} from '../../src/adapters/state/operation-store.js';
import {legacyAcpControllerEvidence} from '../../src/adapters/acp/legacy-continuity.js';
import {applyEvent, controllerContinuation} from '../../src/core/operation.js';
import {decodeSnapshot, encodeSnapshot} from '../../src/core/snapshot.js';
import {final, setup} from '../fixtures/application.js';
import {outcome} from '../fixtures/core.js';

const fixtures = new URL('../fixtures/c36r15-recorded-retirement/', import.meta.url);
const json = value => JSON.parse(JSON.stringify(value));
const lastReceipt = state => state.events.findLast(event => event.kind === 'attempt.outcome');
const unknown = {blocked:true, reason:'missing_recovery_target'};
const relation = state => controllerContinuation(state.events, state.attempts,
  state.attempts.findLast(attempt=>attempt.route)?.route, legacyAcpControllerEvidence);

for (const name of ['released', 'unresolved', 'unresolved-again', 'released-later', 'unresolved-later',
  'cross-profile-released', 'cross-profile-unresolved-again', 'cross-profile-unresolved-later']) {
  test('R15 genuine R14 SDK Store after retrospective retirement ' + name, () =>
    withOwnedRun('r15-recorded-retirement', async cwd => {
      const source = new URL(name + '.json', fixtures);
      const original = JSON.parse(await readFile(source, 'utf8'));
      const later = name.endsWith('-later');
      const operationId = original.operationId;
      const route = original.attempts.at(-1).route;
      if (name.startsWith('cross-profile-')) {
        const switched = original.events.find(event=>event.kind==='attempt.dispatched' && event.route.profileId==='compatible');
        assert.ok(switched);
        assert.equal(switched.controllerRouteFrom,undefined);
        assert.notEqual(route.profileId,original.attempts[0].route.profileId);
        assert.equal(route.providerId,original.attempts[0].route.providerId);
        assert.equal(route.authorityRef,original.attempts[0].route.authorityRef);
        assert.equal(route.configurationRef,original.attempts[0].route.configurationRef);
        // The missing transfer marker does not keep a binding out of an
        // independent route, nor may negative replay facts grant access there.
        const alternateRoute = override => controllerContinuation(original.events,original.attempts,
          {...route,...override},legacyAcpControllerEvidence);
        assert.equal(alternateRoute({authorityRef:'other-authority'}),undefined);
        assert.equal(alternateRoute({providerId:'other-provider'}),undefined);
        assert.equal(alternateRoute({configurationRef:'other-config'}),undefined);
        if (!later) assert.deepEqual(alternateRoute({profileId:original.attempts[0].route.profileId}),unknown);
      }
      const directory = join(cwd,'state');
      const dest = operationDirectory(directory, operationId);
      await mkdir(dest,{recursive:true});
      await copyFile(source, join(dest,basename(dest)+'.json'));
      const calls = [];
      for (let turn=0;turn<2;turn++) {
        const store = createOperationStateStore(directory);
        await store.open();
        const fixture = setup({store, idPrefix:`recorded-${turn}-`, maxInvocations:60,
          profile:{profileId:route.profileId,providerId:route.providerId,model:route.model}, provider:{
            async describe() {return {providerId:route.providerId,capabilities:{},maxConcurrency:null};},
            async open() {return {};}, async cancel() {},
            async invoke(handle, invocation) {
              calls.push(invocation.controllerBinding);
              handle.binding='current-confirmed-target';
              return final(invocation);
            },
            async close(handle) {return handle.binding && {controllerBinding:handle.binding};},
          }});
        try {
          const loaded = await store.load(operationId);
          assert.deepEqual(json(loaded.events.slice(0, original.revision)), original.events);
          const roundtrip=decodeSnapshot(encodeSnapshot(loaded, legacyAcpControllerEvidence), legacyAcpControllerEvidence);
          assert.equal(roundtrip.kind,'accepted');
          assert.deepEqual(json(roundtrip.value),json(loaded));
          if (!later) {
            assert.equal(loaded.status,'waiting');
            assert.deepEqual(relation(loaded),unknown);
          } else if (turn===0) {
            assert.equal(loaded.status,'finished');
            assert.equal(loaded.assessment.answer, name==='released-later' ? 'completed S2' : 'completed S1');
            // A completed user turn is preserved whether or not its close
            // supplied a reusable binding. Do not recover a superseded A/B.
            assert.equal(relation(loaded)?.binding, name==='released-later' ? undefined : '["/tmp","S1"]');
            if(name==='released-later') assert.equal(relation(loaded),undefined);
          }
          const next=await (await fixture.api.resume(operationId, {requestId:`current-${turn}`,text:'New authorized input'})).completion;
          assert.equal(next.operationId,operationId);
          assert.deepEqual(json(next.events.slice(0,original.revision)),original.events);
          if(!later) {
            assert.equal(next.status,'waiting');
            assert.equal(next.waiting.reason.code,'CONTROLLER_RESTORE_UNCONFIRMED');
            assert.equal(next.waiting.reason.resource,'controller_recovery_target_unavailable');
            assert.equal(next.attempts.at(-1).dispatchCertainty,'not_sent');
            assert.deepEqual(calls,[]);
          } else {
            assert.equal(next.status,'finished');
            assert.deepEqual(calls,[name==='released-later' ? undefined : '["/tmp","S1"]',
              ...(turn===1?['current-confirmed-target']:[])]);
          }
        } finally {await fixture.api.close(); await store.close();}
      }
    }));
}

test('R15 archival relation validation neither admits a new setup receipt nor trusts a conflicting historical reference', async () => {
  const saved=JSON.parse(await readFile(new URL('unresolved.json',fixtures),'utf8'));
  const receipt=lastReceipt(saved);
  const index=saved.events.indexOf(receipt);
  assert.ok(receipt.controllerRecoveryBinding);
  // Reconstruct the genuine prefix before the old writer's receipt. Live
  // admission must remain stricter than validation of already-saved history.
  const prefix=structuredClone(saved);
  prefix.events=prefix.events.slice(0,index);
  prefix.revision=index;
  prefix.status='active';
  delete prefix.waiting;
  const {outcome:_result,endedAt:_end,...attempt}=prefix.attempts.at(-1);
  prefix.attempts[prefix.attempts.length-1]={...attempt,status:'dispatched',dispatchCertainty:'unknown'};
  const decoded=decodeSnapshot(JSON.stringify(prefix),legacyAcpControllerEvidence);
  assert.equal(decoded.kind,'accepted');
  assert.equal(applyEvent(decoded.value,receipt,undefined,legacyAcpControllerEvidence).kind,'rejected');
  const historical=decodeSnapshot(JSON.stringify(saved),legacyAcpControllerEvidence);
  assert.equal(historical.kind,'accepted');
  // A contradictory later report is not an actually committed newer line.
  const contradictory={...receipt,eventId:'contradictory-late',late:true,controllerStop:undefined,
    controllerRecoveryBinding:undefined,observations:[],dispatchCertainty:'sent',
    outcome:outcome(receipt.outcome.attemptId,{effect:'confirmed'})};
  const reported=applyEvent(historical.value,contradictory,undefined,legacyAcpControllerEvidence);
  assert.equal(reported.kind,'applied');
  assert.deepEqual(relation(reported.state),unknown);
  for(const mutate of [
    event=>{event.controllerRestoreResolvedFrom='foreign';},
    event=>{event.controllerRecoveryBinding='';},
    event=>{event.controllerRecoveryBinding='x'.repeat(4097);},
    event=>{event.controllerSetupReleased=true;},
    event=>{event.controllerUntransferredFrom='foreign';},
    event=>{event.controllerPriorRetired=true;},
  ]) {
    const corrupt=structuredClone(saved);
    mutate(lastReceipt(corrupt));
    assert.equal(decodeSnapshot(JSON.stringify(corrupt),legacyAcpControllerEvidence).kind,'corrupt');
  }
  const followed=JSON.parse(await readFile(new URL('unresolved-again.json',fixtures),'utf8'));
  assert.equal(lastReceipt(followed).controllerRestoreUnresolvedFrom,receipt.outcome.attemptId);
  lastReceipt(followed).controllerRestoreUnresolvedFrom='foreign';
  assert.equal(decodeSnapshot(JSON.stringify(followed),legacyAcpControllerEvidence).kind,'corrupt');
});
