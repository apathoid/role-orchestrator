import assert from 'node:assert/strict';
import {copyFile, mkdir, readFile} from 'node:fs/promises';
import {basename, join} from 'node:path';
import test from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {legacyAcpControllerEvidence} from '../../src/adapters/acp/legacy-continuity.js';
import {createOperationStateStore, operationDirectory} from '../../src/adapters/state/operation-store.js';
import {controllerContinuation} from '../../src/core/operation.js';
import {createAuthorityGrant} from '../../src/application/configuration/authority.js';
import {setup} from '../fixtures/application.js';
import {decodeSnapshot, encodeSnapshot} from '../../src/core/snapshot.js';

// Actual R16 and mixed-writer disk Store projections; fixture provenance
// is recorded alongside the JSON. The temporary cwd is an opaque binding.
for (const stage of ['pending','fresh-complete','deny-set','new-eof','new-stop','new-cancel','then-recovered','mixed-stopped','revoked']) {
  test('R17 reads R16 peer cancellation without rewriting prior history: ' + stage, () =>
    withOwnedRun('r17-legacy-restore', async cwd => {
      const legacyReplacement = !['pending','revoked','mixed-stopped','fresh-complete'].includes(stage);
      const competing = legacyReplacement && stage !== 'then-recovered';
      const filename = stage === 'mixed-stopped' ? 'legacy-cancel-recovered-stopped.json' :
        (legacyReplacement ? 'legacy-cancel-replacement-' : 'peer-cancel-') + (stage === 'revoked' ? 'pending' : stage) + '.json';
      const fixture = new URL('../fixtures/c36r17-old-writer/' + filename,import.meta.url);
      const raw = await readFile(fixture,'utf8');
      const original = JSON.parse(raw);
      const stateRoot = join(cwd,'state');
      const directory = operationDirectory(stateRoot, original.operationId);
      await mkdir(directory,{recursive:true});
      const destination = join(directory,basename(directory) + '.json');
      await copyFile(fixture,destination);
      const store = createOperationStateStore(stateRoot);
      try {
        await store.open();
        const state = await store.load(original.operationId);
        assert.deepEqual(JSON.parse(JSON.stringify(state)),original);
        assert.equal(decodeSnapshot(encodeSnapshot(state,legacyAcpControllerEvidence),legacyAcpControllerEvidence).kind,'accepted');
        const read = (events,route) => controllerContinuation(events,state.attempts,route,legacyAcpControllerEvidence);
        const receipts = state.events.filter(row=>row.kind==='attempt.outcome');
        const [first,cancel,later] = receipts;
        const route = state.attempts[1].route;
        assert.equal(JSON.parse(first.controllerBinding)[1],'S1');
        assert.equal(cancel.controllerRestoreUnresolvedFrom,undefined);
        if (competing) {
          assert.equal(later.dispatchCertainty,'not_sent');
          assert.equal(stage === 'deny-set' ? JSON.parse(later.controllerRecoveryBinding)[1] : later.controllerRecoveryBinding,
            stage === 'deny-set' ? 'S2' : false);
          assert.deepEqual(read(state.events,route),{blocked:true,reason:'missing_recovery_target'});
        } else if (stage === 'mixed-stopped') {
          assert.equal(later.outcome.terminal,'cancelled');
          assert.equal(later.controllerBinding,first.controllerBinding);
          assert.deepEqual(read(state.events,route),{attemptId:later.outcome.attemptId,binding:later.controllerBinding});
        } else if (stage !== 'pending' && stage !== 'revoked') {
          const completed = receipts.at(-1);
          assert.equal(completed.outcome.terminal,'completed');
          assert.equal(JSON.parse(completed.controllerBinding)[1],'S2');
          assert.deepEqual(read(state.events,route),{attemptId:completed.outcome.attemptId,binding:completed.controllerBinding});
        } else {
          const restriction = {attemptId:first.outcome.attemptId,binding:first.controllerBinding,restoreRequired:true};
          assert.deepEqual(read(state.events,route),restriction);
          assert.deepEqual(read(state.events,{...route,profileId:'another-profile'}),restriction);
          for (const key of ['authorityRef','configurationRef','providerId'])
            assert.equal(read(state.events,{...route,[key]:'unrelated'}),undefined);
          // A copied/foreign diagnostic, even with identical text, cannot
          // identify S1. It must not grant an addressed recovery probe.
          for (const mutate of [
            (r,b) => {b.provenance.sourceId = 'another-attempt';},
            (r,b) => {b.value.isolation = 'session_inactive';},
            (r,b) => {r.outcome.diagnostics[0].ref = 'unrelated';},
            (r,b) => {r.outcome.outputRefs = r.outcome.outputRefs.filter(p=>p.ref!==b.ref);},
          ]) {
            const changed = structuredClone(cancel);
            const body = changed.observations.find(row=>row.ref===changed.outcome.diagnostics[0].ref);
            mutate(changed,body);
            assert.equal(read(state.events.map(row=>row===cancel?changed:row),route)?.binding,undefined);
          }
        }
        assert.equal(await readFile(destination,'utf8'),raw);
        // Current admission uses the new projection, never the older
        // validation-only basis that made the genuine journal readable.
        const profile = {profileId:route.profileId,providerId:route.providerId,model:route.model};
        if (stage === 'revoked') {
          const authority = createAuthorityGrant({reference:route.authorityRef,origin:'user',profileIds:[profile.profileId]});
          authority.revoke();
          const denied = setup({store,profile,authority});
          try {
            const next = await (await denied.api.resume(state.operationId,{requestId:'denied',text:'Unauthorized input'})).completion;
            assert.equal(next.waiting?.reason.code,'REVOKED');
            assert.equal(denied.invocations.length,0);
          } finally { await denied.api.close(); }
          return;
        }
        const {api,invocations} = setup({store,profile,idPrefix:'r17-upgrade-',maxInvocations:20});
        try {
          const next = await (await api.resume(state.operationId,{requestId:'r17-turn',text:'Independent authorized input'})).completion;
          assert.deepEqual(JSON.parse(JSON.stringify(next.events.slice(0,original.revision))),original.events);
          if (competing) {
            assert.equal(next.waiting?.reason.code,'CONTROLLER_RESTORE_UNCONFIRMED');
            assert.equal(invocations.length,0);
          } else {
            assert.equal(next.status,'finished');
            assert.deepEqual(invocations.map(row=>[row.controllerBinding,row.controllerRestoreRequired]),
              [[stage==='pending'||stage==='mixed-stopped'?first.controllerBinding:receipts.at(-1).controllerBinding,stage==='pending'?true:undefined]]);
          }
        } finally { await api.close(); }
      } finally { await store.close(); }
    }));
}
