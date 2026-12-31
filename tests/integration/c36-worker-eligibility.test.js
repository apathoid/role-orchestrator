import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogDirectory } from '../../src/application/catalog-projection.js';
import { prepareHandoff } from '../../src/application/handoff.js';
import { findingUseGuidance } from '../../src/application/controller-context.js';
import { createCatalog, createOperation, decodeConfiguration, decodeDecision, decodeRequest } from '../../src/main/index.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

// C36.2 — Explicit Worker eligibility. A registered role's preferredProfiles is
// the allowed set for RO Worker assignments. These cases exercise the single
// technical predicate through its real consumers: the handoff admission used by
// authoritative dispatch, and the orchestrator dispatch path.

const profile = { profileId: 'primary', providerId: 'fixture', model: 'fake' };
const other = { profileId: 'other', providerId: 'fixture', model: 'fake' };
/** @param {string} id @param {readonly string[]} [preferredProfiles] */
const role = (id, preferredProfiles) => ({
  kind: /** @type {const} */ ('role'),
  value: { id, instructions: 'Instructions for ' + id, ...(preferredProfiles === undefined ? {} : { preferredProfiles }) },
});
const entries = [
  { kind: /** @type {const} */ ('profile'), value: profile },
  { kind: /** @type {const} */ ('profile'), value: other },
  role('reviewer', ['primary']),
  role('silent'),
  role('empty', []),
  role('restricted', ['other']),
  role('multi', ['other', 'primary']),
  role('second-grant', ['primary']),
];
const operation = createOperation('op', decodeRequest(request()).value, 'trusted',
  { maxInvocations: 2, maxConcurrentInvocations: 1 });
/** @param {Record<string, unknown>} [overrides] */
const action = overrides => ({
  kind: 'delegate', actionId: 'a', objective: 'Inspect the requested result', expectedResult: 'A finding',
  profileId: 'primary', contextRefs: [], dependsOn: [], ...overrides,
});
const refusal = { code: 'CAPABILITY_UNAVAILABLE', operationId: 'op', actionId: 'a', dispatchCertainty: 'not_sent', effect: 'none' };

test('C36.2 an explicitly granted role/profile pair prepares a Worker handoff', () => {
  const result = prepareHandoff(operation, action({ roleId: 'reviewer' }), entries);
  assert.equal(result.kind, 'accepted');
  if (result.kind !== 'accepted') return;
  assert.deepEqual(result.handoff.instructions, ['Instructions for reviewer', findingUseGuidance]);
  assert.equal(result.handoff.profile, profile);
});

test('C36.2 order implies no priority and a profile may appear in several roles', () => {
  for (const roleId of ['multi', 'second-grant']) {
    const result = prepareHandoff(operation, action({ roleId }), entries);
    assert.equal(result.kind, 'accepted', roleId);
  }
});

test('C36.2 every ineligible Worker request is refused before invocation with a precise reason', () => {
  const cases = [
    ['missing role', {}, 'role', 'missing_role'],
    ['unknown role', { roleId: 'absent' }, 'role', 'absent'],
    ['absent grant', { roleId: 'silent' }, 'role', 'no_allowed_profiles:silent'],
    ['empty grant', { roleId: 'empty' }, 'role', 'no_allowed_profiles:empty'],
    ['unknown profile', { roleId: 'reviewer', profileId: 'ghost' }, 'profile', 'ghost'],
    ['disallowed pair', { roleId: 'restricted' }, 'role', 'disallowed_pair:restricted:primary'],
  ];
  for (const [name, overrides, category, resource] of cases) {
    const result = prepareHandoff(operation, action(overrides), entries);
    assert.equal(result.kind, 'rejected', name);
    if (result.kind !== 'rejected') continue;
    assert.equal(result.category, category, name);
    assert.equal(result.resource, resource, name);
    assert.deepEqual(result.reason, refusal, name);
  }
});

test('C36.2 an ungranted pair is refused even when the profile is otherwise registered', () => {
  const result = prepareHandoff(operation, action({ roleId: 'restricted', profileId: 'other' }), entries);
  assert.equal(result.kind, 'accepted');
  const disallowed = prepareHandoff(operation, action({ roleId: 'reviewer', profileId: 'other' }), entries);
  assert.equal(disallowed.kind, 'rejected');
  if (disallowed.kind !== 'rejected') return;
  assert.equal(disallowed.resource, 'disallowed_pair:reviewer:other');
});

test('C36.2 a decoded configuration and its catalog keep the same eligibility decision', async () => {
  const configuration = {
    schemaVersion: 1, providers: { fixture: { adapter: 'fixture' } },
    profiles: { primary: { provider: 'fixture', model: 'fake' } },
    controllerProfile: 'primary',
    roles: {
      reviewer: { instructions: 'Review', preferredProfiles: ['primary'] },
      silent: { instructions: 'Silent' },
      empty: { instructions: 'Empty', preferredProfiles: [] },
    },
  };
  const decoded = await decodeConfiguration(JSON.stringify(configuration));
  assert.equal(decoded.kind, 'accepted');
  if (decoded.kind !== 'accepted') return;
  const catalog = createCatalog(decoded.value);
  const listed = await catalog.list();
  assert.equal(prepareHandoff(operation, action({ roleId: 'reviewer' }), listed).kind, 'accepted');
  for (const roleId of ['silent', 'empty']) {
    const result = prepareHandoff(operation, action({ roleId }), listed);
    assert.equal(result.kind, 'rejected', roleId);
    if (result.kind === 'rejected') assert.equal(result.resource, 'no_allowed_profiles:' + roleId, roleId);
  }
  assert.equal(prepareHandoff(operation, action({}), listed).kind, 'rejected');
});

test('C36.2 an invalid Worker request stays representable through decoding', () => {
  const decoded = decodeDecision({
    schemaVersion: 1, decisionId: 'decision-1', operationId: 'op', contextCursor: 0,
    additions: [action({ actionId: 'no-role' }), action({ actionId: 'disallowed', roleId: 'restricted' })],
    cancellations: [],
    waitPolicy: { kind: 'all_requested', targets: [{ kind: 'action', id: 'no-role' }, { kind: 'action', id: 'disallowed' }] },
  });
  assert.equal(decoded.kind, 'accepted');
});

test('C36.2 a role referencing an unknown profile stays a configuration error', async () => {
  const decoded = await decodeConfiguration(JSON.stringify({
    schemaVersion: 1, providers: { fixture: { adapter: 'fixture' } },
    profiles: { primary: { provider: 'fixture', model: 'fake' } }, controllerProfile: 'primary',
    roles: { reviewer: { instructions: 'Review', preferredProfiles: ['ghost'] } },
  }));
  assert.deepEqual(decoded, { kind: 'rejected', reason: { code: 'INVALID_CONFIGURATION', path: '/roles/reviewer/preferredProfiles/0', constraint: 'known-profile' } });
});

/** @param {readonly unknown[]} items */
const catalogOf = items => ({ async list() { return items; }, async resolve() {} });
const delegate = (actionId, overrides = {}) => ({
  actionId, kind: 'delegate', objective: 'Inspect ' + actionId, profileId: 'primary',
  expectedResult: 'A finding', contextRefs: [], dependsOn: [], roleId: 'reviewer', ...overrides,
});
const wait = (...ids) => ({ kind: 'all_requested', targets: ids.map(id => ({ kind: 'action', id })) });
const report = invocation => ({ dispatchCertainty: 'sent', outcome: {
  schemaVersion: 1, attemptId: invocation.attemptId, terminal: 'completed', effect: 'none',
  diagnostics: [], outputRefs: [], usage: { inputTokens: null, outputTokens: null, cost: null },
}, output: 'result-' + invocation.actionId });
const hostValue = invocation => invocation.context.find(item => item.ref === 'host:invocation-context')?.value;

test('C36.2 mixed valid, ineligible and unavailable Workers isolate refusal by action id', async () => {
  const additions = [
    delegate('valid'),
    delegate('no-role', { roleId: undefined }),
    delegate('unknown-role', { roleId: 'absent' }),
    delegate('empty-grant', { roleId: 'empty' }),
    delegate('disallowed', { roleId: 'restricted' }),
    delegate('unknown-profile', { profileId: 'ghost' }),
    delegate('dependant', { dependsOn: [{ actionId: 'no-role', kind: 'after_terminal' }] }),
  ];
  let controllers = 0;
  const { api, invocations } = setup({
    catalog: catalogOf(entries), maxInvocations: 6, maxConcurrentInvocations: 3,
    respond(invocation) {
      if (invocation.kind === 'delegate') return report(invocation);
      if (++controllers === 1) {
        const reply=final(invocation, { finalAssessment: undefined, additions, waitPolicy: wait(...additions.map(item => item.actionId)) });
        const candidate={additions};
        const advice=invocation.preflightIntent(candidate);
        assert.equal(advice.kind,'checked');
        assert.equal(advice.advisory,true);
        assert.equal(advice.issues.length,5);
        return reply;
      }
      return final(invocation);
    },
  });
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  // Zero provider calls for every ineligible action; the valid sibling still runs.
  assert.deepEqual(invocations.filter(item => item.kind === 'delegate').map(item => item.actionId), ['valid']);
  assert.deepEqual(state.attempts.filter(item => item.actionId !== item.attemptId).map(item => item.actionId), ['valid']);
  const rejections = new Map(state.events.filter(event => event.kind === 'action.rejected')
    .map(event => [event.actionId, { code: event.code, category: event.category, resource: event.resource }]));
  assert.deepEqual(rejections.get('no-role'), { code: 'CAPABILITY_UNAVAILABLE', category: 'role', resource: 'missing_role' });
  assert.deepEqual(rejections.get('unknown-role'), { code: 'CAPABILITY_UNAVAILABLE', category: 'role', resource: 'absent' });
  assert.deepEqual(rejections.get('empty-grant'), { code: 'CAPABILITY_UNAVAILABLE', category: 'role', resource: 'no_allowed_profiles:empty' });
  assert.deepEqual(rejections.get('disallowed'), { code: 'CAPABILITY_UNAVAILABLE', category: 'role', resource: 'disallowed_pair:restricted:primary' });
  assert.deepEqual(rejections.get('unknown-profile'), { code: 'CAPABILITY_UNAVAILABLE', category: 'profile', resource: 'ghost' });
  // A dependant of an ineligible action is never dispatched either.
  assert.ok(!rejections.has('dependant'));
  assert.ok(!state.attempts.some(item => item.actionId === 'dependant'));
  // The next Controller sees the unfulfilled assignments and their reasons.
  const seen = hostValue(invocations.at(-1))?.actions ?? [];
  for (const actionId of ['no-role', 'unknown-role', 'empty-grant', 'disallowed', 'unknown-profile']) {
    assert.ok(seen.some(item => item.kind === 'action.rejected' && item.actionId === actionId), actionId);
  }
  await api.close();
});

test('C36.2 no roles still permits a direct answer and does not restrict the Controller', async () => {
  const { api, invocations } = setup({
    catalog: catalogOf([{ kind: 'profile', value: profile }]), maxInvocations: 3,
    respond(invocation) { return final(invocation); },
  });
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  assert.deepEqual(invocations.map(item => item.kind), ['controller']);
  await api.close();
});

test('C36.2 a queued dispatch rechecks eligibility against the current configuration', async () => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let current = [...entries];
  let controllers = 0;
  const { api, invocations } = setup({
    catalog: { async list() { return current; }, async resolve() {} },
    maxInvocations: 6, maxConcurrentInvocations: 2,
    async respond(invocation) {
      if (invocation.kind === 'delegate') {
        if (invocation.actionId === 'first') { started.resolve(); await release.promise; }
        return report(invocation);
      }
      if (++controllers === 1) {
        return final(invocation, { finalAssessment: undefined,
          additions: [delegate('first'), delegate('second', { dependsOn: [{ actionId: 'first', kind: 'after_terminal' }] })],
          waitPolicy: wait('first', 'second') });
      }
      return final(invocation);
    },
  });
  const submission = await api.submit(request());
  await started.promise;
  // The role's grant is emptied while the queued action still waits.
  current = current.map(item => item.kind === 'role'
    ? { kind: 'role', value: { id: 'reviewer', instructions: 'Instructions for reviewer', preferredProfiles: [] } } : item);
  release.resolve();
  const state = await submission.completion;
  assert.equal(state.status, 'finished');
  assert.deepEqual(invocations.filter(item => item.kind === 'delegate').map(item => item.actionId), ['first']);
  const rejection = state.events.find(event => event.kind === 'action.rejected' && event.actionId === 'second');
  assert.deepEqual(rejection && { category: rejection.category, resource: rejection.resource },
    { category: 'role', resource: 'no_allowed_profiles:reviewer' });
  await api.close();
});

test('C36.2 a later turn rechecks eligibility after a configuration change', async () => {
  let current = [...entries];
  let controllers = 0;
  const { api, invocations } = setup({
    catalog: { async list() { return current; }, async resolve() {} },
    maxInvocations: 8, maxConcurrentInvocations: 2,
    respond(invocation) {
      if (invocation.kind === 'delegate') return report(invocation);
      if (++controllers === 1) {
        return final(invocation, { finalAssessment: undefined, additions: [delegate('before')], waitPolicy: wait('before') });
      }
      if (controllers === 2) {
        current = current.map(item => item.kind === 'role' && item.value.id === 'reviewer'
          ? { kind: 'role', value: { id: 'reviewer', instructions: 'Instructions for reviewer', preferredProfiles: [] } } : item);
        return final(invocation, { finalAssessment: undefined, additions: [delegate('after')], waitPolicy: wait('after') });
      }
      return final(invocation);
    },
  });
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  assert.deepEqual(invocations.filter(item => item.kind === 'delegate').map(item => item.actionId), ['before']);
  const rejection = state.events.find(event => event.kind === 'action.rejected' && event.actionId === 'after');
  assert.deepEqual(rejection && { category: rejection.category, resource: rejection.resource },
    { category: 'role', resource: 'no_allowed_profiles:reviewer' });
  await api.close();
});

test('C36.3 a compact directory retains a fitting pair after an oversized role', () => {
  const largeProfiles = Array.from({length:100}, (_, i) => ({
    kind:'profile', value:{...profile, profileId:'profile-' + i + '-'.repeat(90)},
  }));
  const directory = catalogDirectory([...entries.slice(0,1), ...largeProfiles,
    role('a', largeProfiles.map(entry => entry.value.profileId)), role('b', ['primary']),
  ], 8192);
  assert.equal(directory.kind, 'available');
  assert.deepEqual(directory.roles, [{id:'b', profiles:['primary']}]);
  assert.equal(directory.omitted.roles, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(directory)) <= 8192);
});

test('C36R1 F04 a fitting pair is discoverable when the only full role row exceeds the directory budget', () => {
  const profiles = Array.from({length:100}, (_, i) => ({
    kind:'profile', value:{...profile, profileId:'profile-' + i + '-'.repeat(90)},
  }));
  const directory = catalogDirectory([...profiles, role('reviewer', profiles.map(entry => entry.value.profileId))], 8192);
  assert.equal(directory.kind, 'available');
  assert.deepEqual(directory.roles, [{id:'reviewer',profiles:[profiles[0].value.profileId]}]);
  assert.equal(directory.omitted.pairs, profiles.length - 1);
  assert.ok(Buffer.byteLength(JSON.stringify(directory)) <= 8192);
});

test('C36.3 a no-MCP Controller can page roles omitted by the compact directory', async () => {
  const roles = Array.from({length: 200}, (_, i) => role(
    'additional-role-' + String(i).padStart(3, '0') + '-'.repeat(85), ['primary']));
  const selected = roles.at(-1).value.id;
  let calls = 0;
  const {api} = setup({
    catalog: catalogOf([...entries, ...roles]),
    respond(invocation) {
      calls += 1;
      if (calls === 1) {
        const directory = hostValue(invocation).catalogDirectory;
        assert.ok(directory.omitted.roles > 0);
        assert.ok(!directory.roles.some(item => item.id === selected));
        return final(invocation, {finalAssessment: undefined, nextController: {
          continue: true, contextRequest: {catalog: {ids: [{kind:'role', id:selected}]}},
        }});
      }
      assert.equal(calls, 2);
      const page = hostValue(invocation).catalogDirectory.selection;
      assert.equal(page.kind, 'available');
      assert.deepEqual(page.items, [{kind:'role', id:selected, eligibleProfiles:['primary']}]);
      return final(invocation);
    },
  });
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  assert.equal(calls, 2);
  await api.close();
});
