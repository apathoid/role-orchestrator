import assert from 'node:assert/strict';
import {join} from 'node:path';
import test from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {createAuthorityGrant, createOrchestrator} from '../../src/main/index.js';
import {controllerContinuation} from '../../src/core/operation.js';
import {request, outcome} from '../fixtures/core.js';
import {final} from '../fixtures/application.js';

// The adapter's resource facts are controlled independently of the operation
// and transport. Exercise actual application admission, user profile selection,
// and a new durable Store/Orchestrator owner per input, without claiming native
// provider-specific release guarantees.
for (const known of [false, true]) {
  test('R15 explicit independent route after ' + (known ? 'known' : 'unknown') + ' acquisition fence', () =>
    withOwnedRun('r15-route-fence', async cwd => {
      const profiles = {
        a: {profileId:'a', providerId:'one', model:'model-one'},
        a2: {profileId:'a2', providerId:'one', model:'model-two'},
        b: {profileId:'b', providerId:'two', model:'model-three'},
      };
      const limits = {maxInvocations: 25, maxConcurrentInvocations: 2};
      const oldTarget = known ? 'opaque-A-before-fence' : false;
      const calls = [];
      let recovering = true;
      const providers = {};
      for (const providerId of ['one', 'two']) {
        providers[providerId] = {
          async describe() { return {providerId, capabilities:{}, maxConcurrency:null}; },
          async open() { return {}; },
          async invoke(handle, invocation) {
            calls.push([invocation.profile.profileId, invocation.controllerBinding, invocation.controllerRestoreRequired]);
            if (calls.length === 1) return {
              dispatchCertainty: 'not_sent', controllerRecoveryBinding: oldTarget,
              outcome: outcome(invocation.attemptId, {terminal:'failed', diagnostics:[{code:'PROVIDER_START_FAILED'}]}),
            };
            if (providerId === 'one' && recovering) {
              assert.equal(known, true, 'An unknown target must not reach the provider');
              assert.equal(invocation.controllerBinding, oldTarget);
              assert.equal(invocation.controllerRestoreRequired, true);
              return {
                dispatchCertainty:'not_sent', controllerRecoveryUnavailable:'restore_method_unavailable',
                outcome: outcome(invocation.attemptId, {terminal:'failed', diagnostics:[{code:'CONTROLLER_RESTORE_UNCONFIRMED'}]}),
              };
            }
            handle.binding = invocation.controllerBinding ?? providerId + '-fresh-target';
            return final(invocation);
          },
          async cancel() {},
          async close(handle) { return handle.binding ? {controllerBinding:handle.binding} : undefined; },
        };
      }
      let sequence = 0;
      let operationId;
      async function run(label, controllerProfile) {
        const store = createOperationStateStore(join(cwd, 'state'));
        await store.open();
        const catalog = {async list() { return Object.values(profiles).map(value => ({kind:'profile', value})); }, async resolve() {}};
        const api = createOrchestrator({store, limits, configurationRef:'test-config',
          authority:createAuthorityGrant({reference:'fixture-authority', origin:'user', profileIds:Object.keys(profiles)}),
          clock:{now:()=>100,monotonicNow:()=>100}, ids:{newId:()=> 'r15-route-' + ++sequence},
          providerFor:profile => providers[profile.providerId],
          async resolveExecution(_workspace, selected) {
            const profile = profiles[selected];
            assert.ok(profile, 'A selected profile must be explicit or inherited from admitted input');
            return {profile, provider:providers[profile.providerId], catalog, limits, invocationTimeoutMs:10000};
          },
        });
        try {
          const input = {requestId:label, text:label, ...(controllerProfile && {controllerProfile})};
          const state = await (operationId ? await api.resume(operationId, input) : await api.submit(request(input))).completion;
          operationId ??= state.operationId;
          assert.equal(state.operationId, operationId);
          const loaded = await store.load(operationId);
          assert.equal(loaded.revision, state.revision);
          return {state, continuation: profile => controllerContinuation(loaded.events, loaded.attempts,
            {...profiles[profile], configurationRef:'test-config', authorityRef:'fixture-authority'}, store.legacyControllerEvidence)};
        } finally { await api.close(); await store.close(); }
      }
      const failed = await run('initial', 'a');
      const routeFence = value => {
        if (known) {
          assert.equal(value?.binding, oldTarget);
          assert.equal(value?.restoreRequired, true);
        } else assert.deepEqual(value, {blocked:true, reason:'missing_recovery_target'});
      };
      routeFence(failed.continuation('a'));
      routeFence(failed.continuation('a2'));
      for (const [label, selected] of [['same-profile', undefined], ['same-provider-other-model', 'a2']]) {
        const refused = await run(label, selected);
        assert.equal(refused.state.status, 'waiting');
        assert.equal(refused.state.waiting.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
        assert.equal(refused.state.waiting.reason.resource,
          known ? 'controller_recovery_method_unavailable' : 'controller_recovery_target_unavailable');
        routeFence(refused.continuation('a'));
        routeFence(refused.continuation('a2'));
      }
      const beforeSwitch = known ? [
        ['a', undefined, undefined], ['a', oldTarget, true], ['a2', oldTarget, true],
      ] : [['a', undefined, undefined]];
      assert.deepEqual(calls, beforeSwitch);
      const independent = await run('explicit-other-provider', 'b');
      assert.equal(independent.state.status, 'finished');
      assert.equal(independent.continuation('a'), undefined, 'Do not resurrect a superseded line');
      assert.equal(independent.continuation('b')?.binding, 'two-fresh-target');
      recovering = false;
      const returned = await run('explicit-return', 'a');
      assert.equal(returned.state.status, 'finished');
      assert.equal(returned.continuation('a')?.binding, 'one-fresh-target');
      assert.equal(returned.continuation('b'), undefined);
      const continued = await run('continue-returned-line');
      assert.equal(continued.state.status, 'finished');
      assert.deepEqual(calls, [...beforeSwitch, ['b', undefined, undefined], ['a', undefined, undefined],
        ['a', 'one-fresh-target', undefined]]);
    }));
}
