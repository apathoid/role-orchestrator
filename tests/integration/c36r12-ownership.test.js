import assert from 'node:assert/strict';
import {copyFile, mkdir, readFile} from 'node:fs/promises';
import {basename, join} from 'node:path';
import test from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createOperationStateStore, operationDirectory} from '../../src/adapters/state/operation-store.js';
import {controllerContinuation, releasedController} from '../../src/core/operation.js';
import {decodeSnapshot} from '../../src/core/snapshot.js';
import {legacyAcpControllerRetirement} from '../../src/adapters/acp/legacy-continuity.js';
import {final, setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';

// Byte-exact snapshots written by 06625ce614ecf9a7188b18b1c64fc108ef76edfb.
// The R12 upgrade peer was run for ok, busy, and the named variant, then its
// LocalStateStore snapshot was copied before reopening on the fourth turn.
const fixtures = new URL('../fixtures/c36r12-ownership/', import.meta.url);
for (const [name, disposition] of [
  ['resume-init-auth', 'restore'], ['load-init-internal', 'restore'], ['resume-init-version', 'restore'],
  ['resume-missing-invalid-config', 'unknown'], ['load-missing-invalid-id', 'unknown'],
  ['resume-no-selector-new-invalid-id', 'unknown'],
]) {
  test('C36R12-T15/T16 genuine R10 Store replay ' + name, () => withOwnedRun('c36r12-store', async cwd => {
    const fixture = new URL(name + '.json', fixtures);
    const raw = JSON.parse(await readFile(fixture, 'utf8'));
    const root = join(cwd, 'state');
    const directory = operationDirectory(root, raw.operationId);
    await mkdir(directory, {recursive: true});
    const file = join(directory, basename(directory) + '.json');
    await copyFile(fixture, file);
    const route = raw.attempts.at(-1).route;
    const calls = [];
    // R15 does not infer a second resource's release merely from the proof
    // that the previous session was absent or successfully closed. In these
    // genuine R10 fixtures, creation either returned an unusable ID or
    // produced an unusable configuration; the journal has no address or
    // release attestation for the replacement.
    const restore = disposition === 'restore';
    const unknown = disposition === 'unknown';
    if (unknown) {
      const original = raw.events.findLast(event => event.kind === 'attempt.outcome');
      if (name === 'resume-missing-invalid-config') {
        assert.equal(original.outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
        assert.ok(original.observations.some(body => body.value?.phase === 'new'));
      } else assert.equal(original.outcome.diagnostics[0].code, 'PROTOCOL_ERROR');
      assert.ok(original.observations.some(body =>
        ['session_inactive', 'close_confirmed'].includes(body.value?.isolation)));
      assert.equal(original.controllerRecoveryBinding, undefined);
      assert.equal(original.controllerSetupReleased, undefined);
    }
    for (let turn = 0; turn < (unknown ? 2 : 1); turn++) {
      const store = createOperationStateStore(root);
      await store.open();
      const f = setup({store, idPrefix: 'r12-' + turn + '-', maxInvocations: 60, profile: {
        providerId: route.providerId, profileId: route.profileId, model: route.model,
      }, provider: {
        async invoke(_handle, invocation) {
          calls.push([invocation.controllerBinding !== undefined, invocation.controllerRestoreRequired === true]);
          return final(invocation);
        },
        async describe() { return {providerId: route.providerId, capabilities: {}, maxConcurrency: null}; },
        async open() { return {sessionId: 'test'}; }, async close() {}, async cancel() {},
      }});
      try {
        const loaded = await store.load(raw.operationId);
        const release = releasedController(loaded.events, loaded.attempts, route, store.legacyControllerEvidence);
        assert.equal(release?.restoreRequired === true, restore);
        assert.equal(release !== undefined, restore);
        if (unknown) assert.deepEqual(controllerContinuation(loaded.events, loaded.attempts, route,
          store.legacyControllerEvidence), {blocked: true, reason: 'missing_recovery_target'});
        const result = await (await f.api.resume(raw.operationId, {requestId:'input-r12-' + turn, text:'test'})).completion;
        assert.equal(result.operationId, raw.operationId);
        if (unknown) {
          assert.equal(result.status, 'waiting');
          assert.equal(result.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
          assert.equal(result.waiting?.reason.resource, 'controller_recovery_target_unavailable');
          assert.equal(result.attempts.at(-1).dispatchCertainty, 'not_sent');
          assert.deepEqual(calls, [], 'No provider invocation can create an uncorrelated replacement');
        } else {
          assert.equal(result.status, 'finished');
          assert.deepEqual(calls, [[restore, restore]]);
        }
        const reloaded = await store.load(raw.operationId);
        assert.equal(reloaded.status, result.status);
        assert.deepEqual(JSON.parse(JSON.stringify(reloaded.events.slice(0, raw.revision))), raw.events);
        assert.equal(releasedController(reloaded.events, reloaded.attempts, route, store.legacyControllerEvidence), undefined);
        if (unknown) assert.deepEqual(controllerContinuation(reloaded.events, reloaded.attempts, route,
          store.legacyControllerEvidence), {blocked: true, reason: 'missing_recovery_target'});
      } finally { await f.api.close(); await store.close(); }
    }
  }));
}

test('C36R12-T18 unavailable or uncorrelated legacy evidence cannot release the old binding', async () => {
  const raw = JSON.parse(await readFile(new URL('load-missing-invalid-id.json', fixtures), 'utf8'));
  const mutations = [
    body => { body.completeness = 'unavailable'; delete body.value; },
    body => { body.completeness = 'truncated'; },
    body => { body.provenance.sourceId = 'other-attempt'; },
    body => { body.source = 'model_claim'; body.provenance.kind = 'model'; },
    body => { body.value.isolation = 'not_established'; },
    (_body, receipt) => { receipt.observations.shift(); },
    (body, receipt) => { receipt.outcome.outputRefs.push(receipt.outcome.outputRefs.find(item => item.ref === body.ref)); },
  ];
  for (const mutate of mutations) {
    const snapshot = structuredClone(raw);
    const receipt = snapshot.events.findLast(event => event.kind === 'attempt.outcome');
    const body = receipt.observations.find(item => item.value?.reason === 'session_missing');
    mutate(body, receipt);
    const ledger = snapshot.attempts.at(-1);
    ledger.outcome = receipt.outcome;
    const decoded = decodeSnapshot(JSON.stringify(snapshot), legacyAcpControllerRetirement);
    if (decoded.kind === 'corrupt') continue;
    assert.equal(decoded.kind, 'accepted');
    assert.ok(controllerContinuation(decoded.value.events, decoded.value.attempts, ledger.route, legacyAcpControllerRetirement));
  }
});

test('C36R12-T10/T20 acquired A restricts the next invocation until the adapter resolves it', async () => {
  let turn = 0;
  const requests = [];
  const f = setup({maxInvocations: 6, provider: {
    async describe() { return {providerId:'fixture', capabilities:{}, maxConcurrency:1}; },
    async open() { return {turn:++turn}; }, async cancel() {},
    async close(handle) {
      if (handle.turn === 1 || handle.turn >= 4) return {controllerBinding:handle.turn === 1 ? 'A' : 'B'};
    },
    async invoke(handle, invocation) {
      requests.push([invocation.controllerBinding, invocation.controllerRestoreRequired]);
      if (handle.turn !== 2 && handle.turn !== 3) return final(invocation);
      const unresolved = handle.turn === 2;
      const code = unresolved ? 'PERMISSION_DENIED' : 'CAPABILITY_UNAVAILABLE';
      return {dispatchCertainty:'not_sent',
        ...(unresolved ? {controllerRestoreUnresolved:true} : {controllerRestoreResolved:true}),
        outcome:{
          schemaVersion:1, attemptId:invocation.attemptId, terminal:'failed', effect:'none',
          diagnostics:[{code}], outputRefs:[], usage:{inputTokens:null, outputTokens:null, cost:null},
        }};
    },
  }});
  try {
    const initial = await (await f.api.submit(request({requestId:'first', text:'first'}))).completion;
    async function resume(requestId) {
      return (await f.api.resume(initial.operationId, {requestId, text:requestId})).completion;
    }
    const failed = await resume('setter');
    assert.equal(failed.waiting.reason.code, 'PERMISSION_DENIED');
    const setter = failed.events.findLast(event => event.kind === 'attempt.outcome');
    assert.equal(setter.controllerRestoreUnresolvedFrom, initial.attempts[0].attemptId);
    assert.equal(setter.controllerUntransferredFrom, undefined);
    const resolved = await resume('resolve');
    assert.equal(resolved.waiting.reason.code, 'CAPABILITY_UNAVAILABLE');
    const receipt = resolved.events.findLast(event => event.kind === 'attempt.outcome');
    assert.equal(receipt.controllerRestoreResolvedFrom, initial.attempts[0].attemptId);
    assert.equal((await resume('replace')).status, 'finished');
    assert.equal((await resume('reuse')).status, 'finished');
    assert.deepEqual(requests, [[undefined,undefined], ['A',undefined], ['A',true],
      [undefined,undefined], ['B',undefined]]);
  } finally { await f.api.close(); }
});

test('C36R12-T18 initialization and failed replacement are indistinguishable without the retirement observation', async () => {
  const load = async name => JSON.parse(await readFile(new URL(name + '.json', fixtures), 'utf8'));
  const beforeRestore = await load('resume-init-version');
  const afterRetirement = await load('resume-missing-invalid-id');
  const failure = afterRetirement.events.findLast(event => event.kind === 'attempt.outcome');
  const missing = failure.observations.shift();
  assert.equal(missing.value.reason, 'session_missing');
  failure.outcome.outputRefs = failure.outcome.outputRefs.filter(item => item.ref !== missing.ref);
  afterRetirement.attempts.at(-1).outcome = failure.outcome;
  assert.deepEqual(afterRetirement, beforeRestore);

  const state = decodeSnapshot(JSON.stringify(afterRetirement), legacyAcpControllerRetirement);
  assert.equal(state.kind, 'accepted');
  const route = state.value.attempts.at(-1).route;
  assert.equal(controllerContinuation(state.value.events, state.value.attempts, route, legacyAcpControllerRetirement).restoreRequired, true);
});
