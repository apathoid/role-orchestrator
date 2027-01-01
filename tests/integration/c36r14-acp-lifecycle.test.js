import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createAcpProvider} from '../../src/adapters/acp/provider.js';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {providerEvidenceRef} from '../../src/application/evidence-identity.js';
import {decodeSnapshot} from '../../src/core/snapshot.js';
import {legacyAcpControllerEvidence} from '../../src/adapters/acp/legacy-continuity.js';
import {setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';

const peer = fileURLToPath(new URL('../fixtures/c36r14-acp-lifecycle-peer.js', import.meta.url));
const profile = {providerId:'fixture', profileId:'primary', model:'second'};
const linux = {skip:process.platform !== 'linux', timeout:15_000};
const methods = rows => rows.map(row => row.method);

async function scenario(cwd) {
  const trace = join(cwd, 'wire.jsonl');
  await writeFile(trace, '');
  const read = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  let operationId;
  let turn = 0;
  return {
    read,
    async run(capability, failure, detail, selected = profile) {
      turn++;
      const offset = (await read()).length;
      const token = 'requested-turn-' + turn + '-end';
      const store = createOperationStateStore(join(cwd, 'state'));
      await store.open();
      const provider = createAcpProvider({providerId:selected.providerId, configuration:{
        controllerIntent:'text',
        launch:{command:process.execPath, args:[peer, trace, capability, failure ?? '', detail ?? '']},
      }});
      const {api} = setup({store, provider, profile:selected, idPrefix:'r14-' + turn + '-', maxInvocations:20});
      let state;
      try {
        const input = {requestId:'input-' + turn, text:token};
        const op = operationId
          ? await api.resume(operationId, input)
          : await api.submit(request({...input, workspaceContext:{cwd}}));
        operationId ??= op.operation.operationId;
        if (failure === 'set-stop') {
          const deadline = performance.now() + 4000;
          while (!(await read()).slice(offset).some(row => row.method === 'set')) {
            assert.ok(performance.now() < deadline, 'setter was never reached');
            await delay(10);
          }
          await api.cancel(operationId);
        }
        state = await op.completion;
        assert.equal(state.operationId, operationId);
      } finally {
        try { await api.close(); } finally { await store.close(); }
      }
      const reopened = createOperationStateStore(join(cwd, 'state'));
      await reopened.open();
      try {
        const persisted = await reopened.load(operationId);
        assert.ok(persisted);
        const rows = (await read()).slice(offset);
        const receipt = persisted.events.findLast(event => event.kind === 'attempt.outcome' && !event.late);
        const attempts = persisted.events.filter(event => event.kind === 'attempt.outcome' &&
          event.outcome.attemptId === receipt.outcome.attemptId);
        const prompt = rows.find(row => row.method === 'prompt');
        if (prompt) {
          assert.equal(prompt.model, 'second');
          assert.equal(prompt.text.split(token).length - 1, 1);
        }
        return {state, receipt, rows, attempts, persisted};
      } finally { await reopened.close(); }
    },
  };
}

for (const [failure, expected] of [
  ['deny', 'PERMISSION_DENIED'], ['internal', 'PROVIDER_START_FAILED'], ['cancel', 'CANCELLED'],
]) {
  test('R14 ACP durable setup phase distinguishes initialize from setter ' + failure, linux, t =>
    withOwnedRun('r14-acp-phase', async cwd => {
      const {run} = await scenario(cwd);
      const init = await run('close-only', 'init-' + failure, 'verbose');
      const set = await run('close-only', 'set-' + failure, 'verbose');
      assert.deepEqual(methods(init.rows), ['initialize']);
      assert.deepEqual(methods(set.rows), ['initialize', 'new', 'set', 'close']);
      for (const {receipt} of [init, set]) {
        assert.equal(receipt.dispatchCertainty, 'not_sent');
        assert.equal(receipt.outcome.diagnostics[0].code, expected);
        const error = receipt.observations.find(item => item.providerRef === 'acp-error');
        assert.equal(error.completeness, 'truncated');
        assert.equal(error.value.message.length, 4096);
        const stderr = receipt.observations.find(item => item.providerRef === 'acp-stderr');
        assert.equal(stderr.value.text, 'fixture setup stderr\n');
        assert.equal(receipt.outcome.diagnostics[0].ref, stderr.ref);
      }
      const phase = init.receipt.observations.find(item => item.providerRef === 'acp-setup-phase');
      assert.deepEqual(phase?.value, {phase:'before_acquisition'});
      assert.equal(phase.source, 'host_observed');
      assert.equal(phase.completeness, 'complete');
      assert.equal(phase.provenance.kind, 'host_transport');
      assert.equal(phase.provenance.sourceId, init.receipt.outcome.attemptId);
      assert.equal(phase.ref, providerEvidenceRef(init.state.operationId, init.receipt.outcome.attemptId, phase.providerRef));
      assert.ok(init.receipt.outcome.outputRefs.some(ref => ref.ref === phase.ref && ref.kind === 'output' && ref.source === phase.source));
      assert.ok(!set.receipt.observations.some(item => item.providerRef === phase.providerRef));
      assert.equal(init.receipt.controllerSetupReleased, undefined);
      assert.equal(set.receipt.controllerSetupReleased, true);
      t.diagnostic(JSON.stringify({initialize:init.rows, setter:set.rows, phase}));
    }));
}

for (const capability of ['fresh', 'close-only']) {
  for (const [failure, prior] of [['deny', false], ['internal', false], ['cancel', false], ['stop', false], ['stop', true]]) {
    test('R14 ACP ' + capability + ' after setter ' + failure + ' with prior turn=' + prior, linux, t =>
      withOwnedRun('r14-acp-fresh-only', async cwd => {
        const {run, read} = await scenario(cwd);
        if (prior) assert.equal((await run(capability)).state.status, 'finished');
        const failed = await run(capability, 'set-' + failure);
        const target = prior ? 'S2' : 'S1';
        const close = capability === 'close-only';
        assert.deepEqual(methods(failed.rows), ['initialize', 'new', 'set', ...(close ? ['close'] : [])]);
        assert.equal(failed.receipt.dispatchCertainty, 'not_sent');
        assert.equal(failed.receipt.controllerSetupReleased, close ? true : undefined);
        assert.deepEqual(failed.receipt.controllerRecoveryBinding, close ? undefined : JSON.stringify([cwd, target]),
          JSON.stringify(failed.attempts));
        if (failure === 'stop') {
          if (close) {
            // New admission must carry the complete witness atomically; the
            // authentic older split shape remains readable only with its exact
            // immediately following body supplement, not a missing or altered one.
            const marker=failed.receipt.observations.find(b=>b.providerRef==='acp-setup-disposition');
            assert.ok(marker);
            assert.ok(failed.receipt.outcome.outputRefs.every(p=>failed.receipt.observations.some(b=>b.ref===p.ref)));
            const priorWriter=structuredClone(failed.persisted);
            const index=priorWriter.events.findIndex(e=>e.eventId===failed.receipt.eventId);
            const primary=priorWriter.events[index];
            const supplement={kind:'attempt.outcome',eventId:'legacy-split-supplement',operationId:primary.operationId,
              receivedAt:primary.receivedAt,outcome:primary.outcome,dispatchCertainty:primary.dispatchCertainty,
              observations:primary.observations,late:true};
            primary.observations=[];priorWriter.events.splice(index+1,0,supplement);priorWriter.revision++;
            assert.equal(decodeSnapshot(JSON.stringify(priorWriter),legacyAcpControllerEvidence).kind,'accepted');
            const corrupt=structuredClone(priorWriter);
            corrupt.events[index+1].observations.find(b=>b.providerRef==='acp-setup-disposition').value.acquiredReleased=false;
            assert.equal(decodeSnapshot(JSON.stringify(corrupt),legacyAcpControllerEvidence).kind,'corrupt');
            const missing=structuredClone(priorWriter);missing.events.splice(index+1,1);missing.revision--;
            assert.equal(decodeSnapshot(JSON.stringify(missing),legacyAcpControllerEvidence).kind,'corrupt');
          }
          assert.equal(failed.state.status, 'cancelled');
          assert.ok(failed.attempts.every(event => !event.observations?.some(item => item.providerRef === 'acp-error')));
        }
        for (let next = 0; next < 2; next++) {
          const resumed = await run(capability);
          if (close) {
            assert.equal(resumed.state.status, 'finished');
            assert.deepEqual(methods(resumed.rows), ['initialize', 'new', 'set', 'prompt', 'close']);
          } else {
            assert.equal(resumed.state.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
            assert.deepEqual(methods(resumed.rows), ['initialize']);
          }
        }
        const wire = await read();
        if (failure === 'stop') {
          const stoppedToken = 'requested-turn-' + (prior ? 2 : 1) + '-end';
          assert.ok(wire.filter(row => row.method === 'prompt').every(row => !row.text.includes(stoppedToken)));
        }
        t.diagnostic(JSON.stringify(wire));
      }));
  }
}

for (const [method, failure] of [['resume', 'set-stop'], ['load', 'set-deny']]) {
  test('R14 ACP ' + method + ' returns after fresh-only ' + failure + ' and verifies ownership', linux, t =>
    withOwnedRun('r14-acp-restore', async cwd => {
      const {run, read} = await scenario(cwd);
      await run('fresh', failure);
      for (const capability of ['fresh', 'close-only', 'resume-no-close']) {
        const refused = await run(capability);
        assert.equal(refused.state.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
        assert.deepEqual(methods(refused.rows), ['initialize']);
      }
      for (const failure of ['busy', 'unavailable']) {
        const refused = await run(method, failure);
        assert.equal(refused.state.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
        assert.deepEqual(methods(refused.rows), ['initialize', method]);
      }
      for (let next = 0; next < 2; next++) {
        const restored = await run(method);
        assert.equal(restored.state.assessment?.answer, 'completed S1');
        assert.deepEqual(methods(restored.rows), ['initialize', method, 'set', 'prompt', 'close']);
        assert.ok(restored.rows.slice(1).every(row => row.sessionId === 'S1'));
        if (failure === 'set-stop') {
          assert.ok(!restored.rows.find(row => row.method === 'prompt').text.includes('requested-turn-1-end'));
        }
      }
      const wire = await read();
      assert.equal(wire.filter(row => row.method === 'new').length, 1);
      t.diagnostic(JSON.stringify(wire));
    }));
}

test('R14 ACP close refusal leaves the same close-only capability fenced', linux, t =>
  withOwnedRun('r14-acp-close-refusal', async cwd => {
    const {run, read} = await scenario(cwd);
    const failed = await run('close-only', 'set-deny', 'close-refused');
    assert.deepEqual(methods(failed.rows), ['initialize', 'new', 'set', 'close']);
    assert.equal(failed.receipt.controllerSetupReleased, undefined);
    assert.deepEqual(JSON.parse(failed.receipt.controllerRecoveryBinding), [cwd, 'S1']);
    const refused = await run('close-only');
    assert.equal(refused.state.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
    assert.deepEqual(methods(refused.rows), ['initialize']);
    const recovered = await run('resume');
    assert.equal(recovered.state.assessment?.answer, 'completed S1');
    assert.deepEqual(methods(recovered.rows), ['initialize', 'resume', 'set', 'prompt', 'close']);
    t.diagnostic(JSON.stringify(await read()));
  }));

test('R14 an explicitly selected independent route uses a fresh ACP session in the same Operation', linux, t =>
  withOwnedRun('r14-acp-independent-route', async cwd => {
    const {run} = await scenario(cwd);
    const failed = await run('fresh', 'set-deny');
    assert.deepEqual(JSON.parse(failed.receipt.controllerRecoveryBinding), [cwd, 'S1']);
    const selected = {...profile, providerId:'independent-fixture'};
    const continued = await run('close-only', undefined, undefined, selected);
    assert.equal(continued.state.assessment?.answer, 'completed S2');
    assert.equal(continued.state.attempts.at(-1).route.providerId, selected.providerId);
    assert.deepEqual(methods(continued.rows), ['initialize', 'new', 'set', 'prompt', 'close']);
    const returned = await run('resume');
    assert.equal(returned.state.operationId, failed.state.operationId);
    assert.equal(returned.state.assessment?.answer, 'completed S3');
    assert.deepEqual(methods(returned.rows), ['initialize', 'new', 'set', 'prompt', 'close']);
    assert.ok(continued.rows.slice(1).every(row => row.sessionId === 'S2'));
    t.diagnostic(JSON.stringify(continued.rows));
  }));

for (const predecessor of [false, true]) {
  for (const [failure, rpcCode] of [['deny', -32000], ['internal', -32603], ['cancel', -32800]]) {
    test('R14 ACP new ' + failure + ' with predecessor=' + predecessor, linux, t =>
      withOwnedRun('r14-acp-new-rejection', async cwd => {
        const {run} = await scenario(cwd);
        if (predecessor) assert.equal((await run('resume')).state.assessment?.answer, 'completed S1');
        const failed = await run('resume', 'new-' + failure, 'verbose');
        assert.deepEqual(methods(failed.rows), predecessor ? ['initialize', 'resume', 'close', 'new'] : ['initialize', 'new']);
        assert.equal(failed.receipt.controllerPriorRetired, predecessor ? true : undefined);
        assert.equal(failed.receipt.controllerSetupReleased, undefined);
        assert.equal(failed.receipt.dispatchCertainty, 'not_sent');
        const resumed = await run('resume');
        if (failure === 'deny') {
          assert.deepEqual(methods(resumed.rows), ['initialize', 'new', 'set', 'prompt', 'close']);
          assert.equal(resumed.state.assessment?.answer, 'completed S' + (predecessor ? 3 : 2));
        } else {
          assert.deepEqual(resumed.rows, []);
          assert.equal(resumed.state.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
        }
        const phase = failed.receipt.observations.find(item => item.providerRef === 'acp-setup-phase');
        assert.deepEqual(phase?.value, {phase:'new_rejected', rpcCode});
        assert.equal(failed.receipt.controllerRecoveryBinding, failure === 'deny' ? undefined : false);
        t.diagnostic(JSON.stringify({failure:failed.rows, following:resumed.rows, phase}));
      }));
  }
}
