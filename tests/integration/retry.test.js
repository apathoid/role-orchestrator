import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createOperationStateStore, operationDirectory } from '../../src/adapters/state/operation-store.js';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

const delegate = (actionId, objective, overrides) => ({
  actionId, kind: 'delegate', roleId: 'fixture-worker', objective, expectedResult: 'Outcome', profileId: 'primary',
  contextRefs: ['request-1'], dependsOn: [], ...overrides,
});

function propose(invocation, ...actions) {
  return final(invocation, {
    contextCursor: invocation.context[1].value.contextCursor,
    finalAssessment: undefined, additions: actions,
    waitPolicy: { kind: 'all_requested', targets: actions.map(action => ({ kind: 'action', id: action.actionId })) },
  });
}

async function scenario({ supportsIdempotency, approveRetry, basis, originalEffect = 'unknown', retryChanges = {}, withAttachment = false,
  originalChanges, onWorker, preflights, store, archived, pauseAfterOriginal = false, providerState,
  extraCatalog = [], capabilities = {}, maxConcurrentInvocations = archived ? 1 : 2 }) {
  const {effects, knownKeys} = providerState ?? {effects: [], knownKeys: new Map()};
  const objective = 'Apply one effect';
  const contextRefs = withAttachment ? ['request-1','external-attachment'] : ['request-1'];
  const task = (id, text, opts = {}) => delegate(id, text, {contextRefs, ...opts});
  if (archived && !providerState) {
    const original = archived.attempts.find(a => a.actionId === 'original');
    assert.equal(original.outcome.effect, 'confirmed');
    knownKeys.set(original.route.idempotencyKey, objective);
    effects.push('original');
  }
  const env = setup({
    extraCatalog, store, ...(archived && {idPrefix:'resumed-'}),
    // Keep the cold-Store proof about the old key, not incidental changes in
    // transient in-flight sibling facts during asynchronous filesystem commits.
    supportsIdempotency, approveRetry, maxInvocations: 8, maxConcurrentInvocations,
    // A configured flag is insufficient to authorize use of a provider key.
    capabilities: { ...capabilities, 'attempt.idempotency': { support: 'supported', source: 'configured' } },
    respond(invocation, _ordinal, observe) {
      if (invocation.kind === 'delegate') {
        if (invocation.objective === objective) {
          onWorker?.(invocation);
          const previous = knownKeys.get(invocation.idempotencyKey);
          if (previous) assert.equal(invocation.objective, previous);
          else if (originalEffect !== 'none' || invocation.actionId !== 'original') {
            effects.push(invocation.actionId);
            if (invocation.idempotencyKey) knownKeys.set(invocation.idempotencyKey, invocation.objective);
          }
          if (invocation.actionId === 'original' && originalEffect === 'unknown') throw Error('Disconnected');
        }
        return { outcome: outcome(invocation.attemptId, { effect: originalEffect === 'none' && invocation.actionId === 'original'
          ? 'none' : invocation.objective === objective ? 'confirmed' : 'none' }), dispatchCertainty: 'sent' };
      }

      const context = invocation.context[1].value;
      const continued = context.userTurns.latest.ref === 'continue';
      if(continued &&
        context.outcomes.some(item=>item.actionId==='read'))return final(invocation);
      const prior = context.outcomes.find(item => item.actionId === 'original') ??
        context.workMap.entries.find(item => item.actionId === 'original');
      if (!prior) {
        const admitted=invocation.context.some(item=>item.ref.startsWith('decision:') &&
          item.value?.additions?.some(action=>action.actionId==='original'));
        if (!admitted) {
          const result = propose(invocation, task('original', objective, originalChanges?.(observe)));
          if (preflights) preflights.push(invocation.preflightIntent(result.output));
          return result;
        }
        // A settled historical outcome need not appear in the current preview.
        // Model-selected WorkMap supplies its original attempt identity.
        return final(invocation,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{workCursor:0}}});
      }
      if (!continued) {
        return final(invocation, { finalAssessment: undefined, clarification: { question: 'Continue?' } });
      }
      if (!context.outcomes.some(item => item.actionId === 'read')) {
        const changes = typeof retryChanges === 'function' ? retryChanges() : retryChanges;
        const result = propose(invocation, task('replacement', objective, { ...changes, retryOf: prior.attemptId, retryBasis: basis }),
          delegate('read', 'Read independent facts'));
        if (preflights) preflights.push(invocation.preflightIntent(result.output));
        return result;
      }
      return final(invocation);
    },
  });
  const waiting = archived ?? await (await env.api.submit(request({
    attachments: withAttachment ? [{ref:'external-attachment',mediaType:'text/plain'}] : [],
  }))).completion;
  if (pauseAfterOriginal) return {...env, waiting};
  const finished = await (await env.api.resume(waiting.operationId, {
    requestId: 'continue', questionId: waiting.waiting.questionId, text: 'Continue',
  })).completion;
  assert.equal(finished.status, 'finished');
  return { ...env, effects, finished, first: waiting.attempts.find(item => item.actionId === 'original') };
}

for (const basis of ['no_effect', 'user_approval', 'provider_idempotency']) {
  test('an unsupported retry basis does not block independent work: ' + basis, async () => {
    const { invocations, effects, finished, first } = await scenario({ basis });
    assert.deepEqual(effects, ['original']);
    assert.equal(first.outcome.effect, 'unknown');
    assert.equal(finished.attempts.find(item => item.actionId === 'replacement').outcome.diagnostics[0].code, 'RETRY_NOT_AUTHORIZED');
    assert.deepEqual(invocations.filter(item => item.kind === 'delegate').map(item => item.actionId), ['original', 'read']);
  });
}

test('unknown outcome changes delivered context, so same route alone cannot authorize key reuse', async () => {
  const { effects, first, finished, invocations } = await scenario({
    basis: 'provider_idempotency', supportsIdempotency: true,
  });
  assert.deepEqual(effects, ['original']);
  assert.equal(first.outcome.effect, 'unknown');
  assert.ok(first.route.requestHash);
  assert.equal(finished.attempts.find(item => item.actionId === 'replacement').outcome.diagnostics[0].code,
    'RETRY_NOT_AUTHORIZED');
  assert.ok(!invocations.some(item => item.actionId === 'replacement'));
});

test('provider idempotency permits exact materialized input with unchanged route', async () => {
  const { effects, first, finished, invocations } = await scenario({
    basis: 'provider_idempotency', supportsIdempotency: true, originalEffect: 'confirmed',
  });
  assert.deepEqual(effects, ['original']);
  const retry = invocations.find(item => item.actionId === 'replacement');
  assert.ok(retry, 'identical worker input should be admitted');
  assert.equal(retry.idempotencyKey, first.attemptId);
  assert.notEqual(retry.attemptId, first.attemptId);
  assert.equal(finished.attempts.find(item => item.actionId === 'replacement').outcome.effect, 'confirmed');
  assert.equal(first.outcome.effect, 'confirmed');
});

for (const retryChanges of [
  {objective:'Modify a different file B'},
  {contextRefs:[]},
  {expectedResult:'Another output'},
  {continuationReference:'new-continuation'},
  {requiredCapabilities:['input.image']},
]) {
  test('C11R review P1: different effective request refuses reused key: ' + JSON.stringify(retryChanges), async () => {
    const {effects, finished, invocations} = await scenario({
      basis: 'provider_idempotency', supportsIdempotency: true,
      originalEffect: 'confirmed', retryChanges,
    });
    assert.deepEqual(effects,['original']);
    assert.equal(finished.attempts.find(item => item.actionId === 'replacement').outcome.diagnostics[0].code,
      'RETRY_NOT_AUTHORIZED');
    assert.ok(!invocations.some(item => item.actionId === 'replacement'));
    assert.equal(finished.attempts.find(item => item.actionId === 'read').outcome.terminal,'completed');
  });
}

test('trusted informed approval is scoped to one original attempt, replacement and profile', async () => {
  const approvals = [];
  const { effects, first, finished } = await scenario({
    basis: 'user_approval',
    approveRetry(input) { approvals.push(input); return input.actionId === 'replacement' && input.profileId === 'primary'; },
  });
  assert.deepEqual(effects, ['original', 'replacement']);
  assert.ok(approvals.length > 0);
  assert.ok(approvals.every(input => input.attemptId === first.attemptId && input.operationId === finished.operationId));
});

test('a known no-effect outcome allows an explicit retry on the same operation', async () => {
  const { effects, finished } = await scenario({ basis: 'no_effect', originalEffect: 'none' });
  assert.deepEqual(effects, ['replacement']);
  assert.equal(finished.attempts.find(item => item.actionId === 'original').outcome.effect, 'none');
});

test('C11R review P1: identical attachment refs do not establish byte-equivalent provider input',async()=>{
  const {finished,invocations,effects} = await scenario({
    basis:'provider_idempotency',supportsIdempotency:true,
    originalEffect:'confirmed',withAttachment:true,
  });
  assert.equal(finished.status,'finished');
  assert.deepEqual(effects,['original']);
  const retry=finished.attempts.find(a=>a.actionId==='replacement');
  assert.equal(retry.outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
  assert.equal(retry.dispatchCertainty,'not_sent');
  assert.equal(invocations.filter(i=>i.kind==='delegate'&&i.actionId==='replacement').length,0);
});

const provenRetry = {basis:'provider_idempotency', supportsIdempotency:true, originalEffect:'confirmed'};

function assertRetry(result, allowed) {
  const {effects, first, finished, invocations, respondErrors} = result;
  assert.deepEqual(respondErrors, []);
  assert.deepEqual(effects, ['original']);
  assert.ok(invocations.some(i => i.actionId === 'read'), 'independent sibling dispatched');
  const sent = invocations.find(i => i.actionId === 'replacement');
  const replacement = finished.attempts.find(a => a.actionId === 'replacement');
  if (allowed) {
    assert.ok(sent, 'equivalent effective input dispatched');
    assert.ok(first.route.idempotencyKey);
    assert.equal(sent.idempotencyKey, first.route.idempotencyKey);
    assert.equal(replacement.route.requestHash, first.route.requestHash);
    assert.equal(replacement.outcome.effect, 'confirmed');
  } else {
    assert.equal(sent, undefined);
    assert.equal(replacement.dispatchCertainty, 'not_sent');
    assert.equal(replacement.outcome.diagnostics[0]?.code, 'RETRY_NOT_AUTHORIZED');
  }
}

for (const mode of ['equivalent', 'reorder-inline', 'exchange-retrieval-grant', 'move-inline-to-retrieval']) {
  test('C36R17 canonical alias/inline/retrieval retry: ' + mode, async () => {
    const refs = {}, scopes = [], preflights = [];
    const result = await scenario({...provenRetry, preflights,
      originalChanges(observe) {
        for (const id of ['one','two','three','outside'])
          refs[id] = observe({ref:id,kind:'provider_tool',sourceId:id,completeness:'complete',value:'Evidence ' + id});
        return {contextRefs:['one',refs.one,'request-1','one'],accessibleRefs:['two','three','one','two']};
      },
      retryChanges() {
        if (mode === 'reorder-inline') return {contextRefs:['request-1',refs.one],accessibleRefs:[refs.two,refs.three]};
        if (mode === 'exchange-retrieval-grant') return {contextRefs:[refs.one,'request-1'],accessibleRefs:[refs.two,refs.outside]};
        if (mode === 'move-inline-to-retrieval') return {contextRefs:['request-1'],accessibleRefs:[refs.one,refs.two,refs.three]};
        return {contextRefs:[refs.one,'request-1'],accessibleRefs:[refs.three,refs.two,'request-1']};
      },
      onWorker(i) { scopes.push(i.contextAccess.list().items.map(item => item.ref).sort()); },
    });
    try {
      assertRetry(result, mode === 'equivalent');
      const originalAction = result.finished.events.flatMap(e => e.admissions ?? [])
        .find(a => a.kind === 'accepted' && a.action.actionId === 'original').action;
      assert.deepEqual(originalAction.contextRefs, [refs.one,'request-1']);
      assert.deepEqual(originalAction.accessibleRefs, [refs.two,refs.three].sort());
      assert.deepEqual(preflights.map(p => [p.kind,p.issues]), [['checked',[]],['checked',[]]]);
      for (const scope of scopes) assert.deepEqual(scope, ['request-1',refs.one,refs.two,refs.three].sort());
      if (mode === 'equivalent') {
        const [original, retried] = ['original','replacement'].map(id => result.invocations.find(i => i.actionId === id));
        assert.deepEqual(retried.context, original.context);
        assert.deepEqual(original.context.filter(i => i.ref !== 'host:worker-history').map(i => i.ref), [refs.one,'request-1']);
        assert.deepEqual(scopes[1], scopes[0]);
      }
    } finally { await result.api.close(); }
  });
}

async function loadFrozenOperation(root, file) {
  const raw = JSON.parse(await readFile(file, 'utf8'));
  const dir = operationDirectory(root, raw.operationId);
  await mkdir(dir, {recursive:true});
  await copyFile(file, join(dir, basename(dir) + '.json'));
  return raw;
}

// Frozen outputs from the R16 writer at d286c4b (see fixture README).
// A genuinely different historical hash is not retroactively rewritten,
// even when today's input describes the same presentation as that old action.
for (const [name, oldHash, allowed] of [
  ['canonical','2f036a7c85dbc1104f8ea994759448e85e614be6b670d953d0ae10e309bd37f1',true],
  ['duplicate','8a408f58bb181eece3b7351cccf0c6a0695cd07cd07f5b1320eea99fbffa7a3b',false],
]) {
  test('C36R17 actual R16 ' + name + ' key on cold Store resume', () => withOwnedRun('r17-retry', async root => {
    const file = new URL('../fixtures/c36r17-r16-retry/r16-' + name + '.json', import.meta.url);
    const raw = await loadFrozenOperation(root, file);
    const store = createOperationStateStore(root);
    await store.open();
    try {
      const archived = await store.load(raw.operationId);
      assert.equal(archived.status,'waiting');
      const original = archived.attempts.find(a => a.actionId === 'original');
      assert.equal(original.route.requestHash,oldHash);
      const result = await scenario({...provenRetry, store, archived, retryChanges:{contextRefs:['request-1','request-1']}});
      try {
        assertRetry(result,allowed);
        assert.equal(result.finished.attempts.find(a => a.actionId === 'original').route.requestHash,oldHash);
        assert.deepEqual(JSON.parse(JSON.stringify(result.finished.events.slice(0,archived.events.length))),raw.events);
      } finally { await result.api.close(); }
    } finally { await store.close(); }
  }));
}


const catalogForRetry = (skillBody = 'instruction for s') => [
  {kind:'skill',value:{id:'s',instructions:skillBody}},
  {kind:'skill',value:{id:'t',instructions:'instruction for t'}},
];
const retryCapabilities = Object.fromEntries(['input.image','tools.bridge'].map(id =>
  [id,{support:'supported',source:'configured'}]));

// Real Application.submit/resume and two separate filesystem Stores. Keep the
// fixture provider's effect ledger alive independently of either Host process.
for (const [name, original, retry, allowed, resumedBody] of [
  ['repeated skill', {skills:['s','s']}, {skills:['s']}, true],
  ['repeated capability', {requiredCapabilities:['input.image','input.image']}, {requiredCapabilities:['input.image']}, true],
  ['empty skills', {skills:[]}, {}, true],
  ['empty capabilities', {requiredCapabilities:[]}, {}, true],
  ['omitted to empty', {}, {skills:[],requiredCapabilities:[]}, true],
  ['interleaved repeats', {skills:['s','t'],requiredCapabilities:['tools.bridge','input.image']},
    {skills:['s','t','s'],requiredCapabilities:['tools.bridge','input.image','tools.bridge']}, true],
  ['unchanged selection', {skills:['s']}, {skills:['s']}, true],
  ['different skill', {skills:['s']}, {skills:['t']}, false],
  ['reordered skills', {skills:['s','t']}, {skills:['t','s']}, false],
  ['changed skill body', {skills:['s']}, {skills:['s']}, false, 'new body for the same skill'],
  ['different capability', {requiredCapabilities:['input.image']}, {requiredCapabilities:['tools.bridge']}, false],
  ['reordered ProviderPort capabilities', {requiredCapabilities:['input.image','tools.bridge']},
    {requiredCapabilities:['tools.bridge','input.image']}, false],
]) {
  test('C36R18 optional Worker input across Store reopen: ' + name, () => withOwnedRun('r18-worker-retry', async root => {
    const options = {...provenRetry, originalChanges:() => original, retryChanges:retry, maxConcurrentInvocations:1,
      capabilities:retryCapabilities, providerState:{effects:[],knownKeys:new Map()}};
    const writer = createOperationStateStore(root);
    let waiting, material;
    await writer.open();
    try {
      const first = await scenario({...options, store:writer, extraCatalog:catalogForRetry(), pauseAfterOriginal:true});
      try {
        waiting = first.waiting;
        assert.equal(waiting.status, 'waiting');
        assert.deepEqual(first.respondErrors, []);
        material = first.invocations.find(i => i.actionId === 'original');
        assert.ok(material);
      } finally { await first.api.close(); }
    } finally { await writer.close(); }
    const reader = createOperationStateStore(root);
    await reader.open();
    try {
      const archived = await reader.load(waiting.operationId);
      assert.deepEqual(archived.attempts.find(a => a.actionId === 'original').route,
        waiting.attempts.find(a => a.actionId === 'original').route);
      const result = await scenario({...options, store:reader, archived, extraCatalog:catalogForRetry(resumedBody)});
      try {
        assertRetry(result, allowed);
        const originalRoute = result.finished.attempts.find(a => a.actionId === 'original').route;
        assert.deepEqual(originalRoute, archived.attempts.find(a => a.actionId === 'original').route);
        // Golden R17 canonical proof, from its original one-skill ProviderPort delivery.
        if (name === 'unchanged selection') assert.equal(originalRoute.requestHash,
          'eec3b73d149e0d98018fad115e16d6f1f6be34a6611cee5b8d9b5d46c0fbf9d8');
        if (allowed) {
          const sent = result.invocations.find(i => i.actionId === 'replacement');
          assert.notEqual(sent.attemptId, material.attemptId);
          for (const field of ['skillInstructions','instructions','requiredCapabilities','context','attachments'])
            assert.deepEqual(sent[field], material[field], 'same delivered ' + field);
        }
      } finally { await result.api.close(); }
    } finally { await reader.close(); }
  }));
}


// Old R17 recorded both copies of the skill in the key. Even the same spelling
// must not upgrade or replace that proof once the new key no longer matches.
test('C36R18 R17 noncanonical skill proof remains immutable and cannot authorize replay', () =>
  withOwnedRun('r18-historical-retry', async root => {
    const raw = await loadFrozenOperation(root, new URL('../fixtures/c36r18-r17-retry/repeated-skill.json', import.meta.url));
    const store = createOperationStateStore(root);
    await store.open();
    try {
      const archived = await store.load(raw.operationId);
      const old = archived.attempts.find(a => a.actionId === 'original').route;
      assert.equal(old.requestHash, '1078797ddd2ce3c40d59b2d03c33b3c8dbb183c48a6c5e476b3af8967fcc0294');
      const result = await scenario({...provenRetry, store, archived, retryChanges:{skills:['s','s']},
        capabilities:retryCapabilities, extraCatalog:catalogForRetry()});
      try {
        assertRetry(result,false);
        const saved = await store.load(raw.operationId);
        assert.deepEqual(saved.attempts.find(a => a.actionId === 'original').route, old);
        assert.deepEqual(JSON.parse(JSON.stringify(saved.events.slice(0,raw.events.length))),raw.events);
      } finally { await result.api.close(); }
    } finally { await store.close(); }
  }));
