import assert from 'node:assert/strict';
import {copyFile, mkdir, readFile} from 'node:fs/promises';
import {basename, join} from 'node:path';
import test from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {legacyAcpControllerRetirement as legacyAcpControllerEvidence} from '../../src/adapters/acp/legacy-continuity.js';
import {createOperationStateStore, operationDirectory} from '../../src/adapters/state/operation-store.js';
import {providerEvidenceRef} from '../../src/application/evidence-identity.js';
import {controllerContinuation, releasedController} from '../../src/core/operation.js';
import {decodeSnapshot, encodeSnapshot, historicalOutcomeReports} from '../../src/core/snapshot.js';
import {final, setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';

// Byte-exact Store files. The mixed prefixes use R10 (06625ce) for
// ok/busy/missing, then R11 (1041742) for busy/no-method. The other files
// use R11 for the A denial and R12 (9ddcbe3) for the replacement denial.
const fixtures = new URL('../fixtures/c36r13-replay/', import.meta.url);
const lastReceipt = state => state.events.findLast(event => event.kind === 'attempt.outcome');
const json = value => JSON.parse(JSON.stringify(value));
const loadFixture = async name => JSON.parse(await readFile(new URL(name + '.json', fixtures), 'utf8'));

async function stage(root, name) {
  const source = new URL(name + '.json', fixtures);
  const original = await loadFixture(name);
  const directory = operationDirectory(root, original.operationId);
  await mkdir(directory, {recursive: true});
  await copyFile(source, join(directory, basename(directory) + '.json'));
  return original;
}

async function withStore(root, profile, idPrefix, invoke, run, release) {
  const store = createOperationStateStore(root);
  await store.open();
  const fixture = setup({store, profile, idPrefix, maxInvocations: 60, provider: {
    async describe() { return {providerId: profile.providerId, capabilities: {}, maxConcurrency: 1}; },
    async open() { return {sessionId: idPrefix}; },
    async invoke(_handle, invocation) { return invoke(invocation); },
    async cancel() {},
    async close() { return release && {controllerBinding: release}; },
  }});
  try {
    return await run(fixture.api, store);
  } finally {
    await fixture.api.close();
    await store.close();
  }
}

{
  const name = 'mixed-resume-invalid-config-busy';
  test('C36R13-T04/T08 reopens a mixed writer prefix and continues after restart ' + name, () =>
    withOwnedRun('c36r13-mixed', async cwd => {
      const root = join(cwd, 'state');
      const original = await stage(root, name);
      const {operationId} = original;
      const profile = original.attempts.at(-1).route;
      const sources = [];
      const invoke = invocation => {
        sources.push(invocation.controllerBinding);
        return final(invocation);
      };
      const continued = await withStore(root, profile, 'r13-turn5-', invoke, async (api, store) => {
        const loaded = await store.load(operationId);
        assert.deepEqual(json(loaded), original);
        const cloned = structuredClone(loaded);
        const roundtrip = decodeSnapshot(encodeSnapshot(cloned, legacyAcpControllerEvidence), legacyAcpControllerEvidence);
        assert.equal(roundtrip.kind, 'accepted');
        assert.deepEqual(json(roundtrip.value), original);
        assert.equal(controllerContinuation(cloned.events, cloned.attempts, profile, legacyAcpControllerEvidence), undefined);
        assert.ok(historicalOutcomeReports(cloned, legacyAcpControllerEvidence).has(lastReceipt(cloned).eventId));
        return (await api.resume(operationId, {requestId: 'r13-five', text: 'Fifth turn'})).completion;
      }, 'new-confirmed-session');
      assert.equal(continued.status, 'finished');
      assert.equal(continued.operationId, operationId);
      assert.deepEqual(json(continued.events.slice(0, original.revision)), original.events);

      const reopened = await withStore(root, profile, 'r13-turn6-', invoke, async (api, store) => {
        assert.equal((await store.load(operationId)).revision, continued.revision);
        return (await api.resume(operationId, {requestId: 'r13-six', text: 'Sixth turn'})).completion;
      }, 'new-confirmed-session');
      assert.equal(reopened.status, 'finished');
      assert.equal(reopened.operationId, operationId);
      assert.deepEqual(sources, [undefined, 'new-confirmed-session']);
    }));
}

test('C36R15-T20/T21 reopens a mixed prefix without granting fresh acquisition after an excluded ID', () =>
  withOwnedRun('c36r15-mixed-invalid-id', async cwd => {
    const root = join(cwd, 'state');
    const original = await stage(root, 'mixed-load-invalid-id-no-method');
    const {operationId} = original;
    const route = original.attempts.at(-1).route;
    for (const turn of ['five', 'six']) {
      await withStore(root, route, 'r15-' + turn + '-', () => assert.fail('Unknown acquisition reached the provider'), async (api, store) => {
        const loaded = await store.load(operationId);
        assert.deepEqual(json(loaded.events.slice(0, original.revision)), original.events);
        assert.ok(historicalOutcomeReports(loaded, legacyAcpControllerEvidence).has(lastReceipt(original).eventId));
        const next = await (await api.resume(operationId, {requestId:'r15-' + turn, text:'New authorized input'})).completion;
        assert.equal(next.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
        assert.equal(next.waiting?.reason.resource, 'controller_recovery_target_unavailable');
        assert.deepEqual(json(next.events.slice(0, original.revision)), original.events);
      });
    }
  }));

test('C36R13-T07 mixed replay rejects foreign, future, mismatched-route and contradictory references', async () => {
  const raw = await loadFixture('mixed-resume-invalid-config-busy');
  const corruptions = [
    snapshot => { lastReceipt(snapshot).controllerUntransferredFrom = 'foreign-attempt'; },
    snapshot => { lastReceipt(snapshot).controllerUntransferredFrom = snapshot.attempts.at(-1).attemptId; },
    snapshot => {
      const dispatch = snapshot.events.findLast(event => event.kind === 'attempt.dispatched');
      dispatch.route.providerId = 'other-provider';
      snapshot.attempts.at(-1).route.providerId = 'other-provider';
    },
    snapshot => {
      const dispatch = snapshot.events.findLast(event => event.kind === 'attempt.dispatched');
      dispatch.route.authorityRef = 'other-grant';
      snapshot.attempts.at(-1).route.authorityRef = 'other-grant';
    },
    snapshot => { snapshot.attempts.at(-1).generation--; },
    snapshot => { lastReceipt(snapshot).controllerRestoreResolvedFrom = lastReceipt(snapshot).controllerUntransferredFrom; },
  ];
  for (const change of corruptions) {
    const snapshot = structuredClone(raw);
    change(snapshot);
    assert.equal(decodeSnapshot(JSON.stringify(snapshot), legacyAcpControllerEvidence).kind, 'corrupt');
  }
});

test('C36R13-T17/T19 legacy A remains probeable after restart', () => withOwnedRun('c36r13-legacy-a', async cwd => {
  const root = join(cwd, 'state');
  const original = await stage(root, 'legacy-r11-acquired-a');
  const profile = original.attempts.at(-1).route;
  const released = original.events.find(event => event.controllerBinding).controllerBinding;
  let calls = 0;
  const state = await withStore(root, profile, 'r13-a-', invocation => {
    calls++;
    assert.equal(invocation.controllerBinding, released);
    assert.equal(invocation.controllerRestoreRequired, true);
    return final(invocation);
  }, async api => (await api.resume(original.operationId, {requestId: 'r13-resolve-a', text: 'Authorized input'})).completion,
  released);
  assert.equal(calls, 1);
  assert.equal(state.status, 'finished');
  assert.equal(state.operationId, original.operationId);
  assert.deepEqual(json(state.events.slice(0, original.revision)), original.events);
}));

test('C36R14 legacy RPC diagnostics preserve the restriction independently of capture and stderr', async () => {
  const initial = await loadFixture('legacy-r11-acquired-a');
  const route = initial.attempts.at(-1).route;
  for (const [reason, code, terminal] of [
    ['PERMISSION_DENIED', -32000, 'failed'], ['PROVIDER_START_FAILED', -32603, 'failed'], ['CANCELLED', -32800, 'cancelled'],
  ]) {
    const state = structuredClone(initial);
    const event = lastReceipt(state);
    const error = event.observations.find(body => body.providerRef === 'acp-error');
    assert.ok(error);
    error.completeness = 'truncated';
    error.value = {message: 'x'.repeat(4096), code};
    event.outcome.terminal = terminal;
    event.outcome.diagnostics[0].code = reason;
    state.attempts.at(-1).outcome = event.outcome;
    const stderrRef = providerEvidenceRef(state.operationId, event.outcome.attemptId, 'acp-stderr');
    event.observations.push({...error, ref:stderrRef, providerRef:'acp-stderr', completeness:'complete',
      value:{text:'fixture stderr',receivedBytes:14}});
    event.outcome.outputRefs.push({ref:stderrRef, kind:'output', source:'provider_reported'});
    event.outcome.diagnostics[0].ref = stderrRef;
    const decoded = decodeSnapshot(JSON.stringify(state), legacyAcpControllerEvidence);
    assert.equal(decoded.kind, 'accepted');
    const read = value => controllerContinuation(value.events, value.attempts, route, legacyAcpControllerEvidence);
    assert.equal(read(decoded.value)?.restoreRequired, true);
    error.completeness = 'unavailable';
    delete error.value;
    assert.deepEqual(read(state), {blocked:true, reason:'missing_recovery_target'});
    event.observations.splice(event.observations.indexOf(error), 1);
    event.outcome.diagnostics[0].ref = error.ref;
    assert.deepEqual(read(state), {blocked:true, reason:'missing_recovery_target'});
  }
});

test('C36R13-T17/T19 replacement with no saved target holds the compatible route and preserves history', () =>
  withOwnedRun('c36r13-legacy-b', async cwd => {
    const root = join(cwd, 'state');
    const original = await stage(root, 'legacy-r12-replacement-b');
    const profile = original.attempts.at(-1).route;
    const calls = [];
    const invoke = invocation => {
      calls.push(invocation.operationId);
      return final(invocation);
    };
    await withStore(root, profile, 'r13-b1-', invoke, async (api, store) => {
      const blocked = await (await api.resume(original.operationId, {requestId: 'r13-probe-b', text: 'Authorized input'})).completion;
      assert.equal(blocked.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
      assert.deepEqual(calls, []);
      const loaded = await store.load(original.operationId);
      assert.deepEqual(json(loaded.events.slice(0, original.revision)), original.events);
    });
    await withStore(root, profile, 'r13-b2-', invoke, async (api, store) => {
      const loaded = await store.load(original.operationId);
      assert.deepEqual(controllerContinuation(loaded.events, loaded.attempts, profile, legacyAcpControllerEvidence),
        {blocked: true, reason: 'missing_recovery_target'});
      const independent = await (await api.submit(request({requestId: 'r13-independent', text: 'Separate authorized request'}))).completion;
      assert.equal(independent.status, 'finished');
      assert.notEqual(independent.operationId, original.operationId);
      assert.deepEqual(calls, [independent.operationId]);
    });
  }));

test('C36R13-T09/T14 recovery-only replacement is atomic and rejects contradictory receipts', () =>
  withOwnedRun('c36r13-replacement', async cwd => {
    const profile = {profileId: 'primary', providerId: 'fixture', model: 'second'};
    const root = join(cwd, 'state');
    const original = await withStore(root, profile, 'r13-acquire-a-', final, async api =>
      (await api.submit(request({requestId: 'r13-acquire-a', text: 'First turn'}))).completion, 'A');
    const failed = await withStore(root, profile, 'r13-acquire-b-', invocation => {
      assert.equal(invocation.controllerBinding, 'A');
      return {dispatchCertainty: 'not_sent', controllerRestoreResolved: true, controllerRecoveryBinding: 'B',
        outcome: {schemaVersion: 1, attemptId: invocation.attemptId, terminal: 'failed', effect: 'none',
          diagnostics: [{code: 'PERMISSION_DENIED'}], outputRefs: [], usage: {inputTokens: null, outputTokens: null, cost: null}}};
    }, async api => (await api.resume(original.operationId, {requestId: 'r13-acquire-b', text: 'Next turn'})).completion);
    const receipt = lastReceipt(failed);
    assert.equal(receipt.controllerRestoreResolvedFrom, original.attempts[0].attemptId);
    assert.equal(receipt.controllerPriorRetired, true);
    assert.equal(receipt.controllerRecoveryBinding, 'B');
    const route = failed.attempts.at(-1).route;
    const reopened = decodeSnapshot(encodeSnapshot(structuredClone(failed), legacyAcpControllerEvidence), legacyAcpControllerEvidence);
    assert.equal(reopened.kind, 'accepted');
    assert.deepEqual(controllerContinuation(reopened.value.events, reopened.value.attempts, route, legacyAcpControllerEvidence),
      {attemptId: receipt.outcome.attemptId, binding: 'B', restoreRequired: true, recoveryOnly: true});
    assert.equal(releasedController(reopened.value.events, reopened.value.attempts, route), undefined);
    for (const contradictory of [
      {controllerRecoveryBinding: 'A'}, {controllerRecoveryBinding: 'b'.repeat(4097)},
      {controllerSetupReleased: true}, {controllerRestoreUnresolvedFrom: receipt.controllerRestoreResolvedFrom},
      {controllerRestoreResolvedFrom: 'foreign'}, {controllerRestoreResolvedFrom: undefined},
      {controllerPriorRetired: false}, {dispatchCertainty: 'sent'},
    ]) {
      const corrupt = structuredClone(failed);
      Object.assign(lastReceipt(corrupt), contradictory);
      assert.equal(decodeSnapshot(JSON.stringify(corrupt), legacyAcpControllerEvidence).kind, 'corrupt');
    }
  }));
