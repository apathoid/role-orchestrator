import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderInvocationPrompt } from '../../src/adapters/invocation-prompt.js';
import { decodeDecision } from '../../src/core/contracts.js';
import { final, setup } from '../fixtures/application.js';
import { decision, outcome, request } from '../fixtures/core.js';

const action = {
  actionId: 'inspect', kind: 'delegate', profileId: 'primary', roleId: 'fixture-worker',
  objective: 'Inspect', expectedResult: 'Report', contextRefs: [], dependsOn: [],
};
const contextRequest = { refs: ['request-1'] };
const waitPolicy = { kind: 'all_requested', targets: [{ kind: 'action', id: action.actionId }] };

for (const [name, fields, accepted] of [
  ['action', { additions: [action] }, true],
  ['action and effort', { additions: [action], nextController: { reasoningLevel: 'high' } }, true],
  ['action and history', { additions: [action], nextController: { contextRequest } }, true],
  ['cancellation and history', { cancellations: [action.actionId], nextController: { contextRequest } }, true],
  ['wait and history', { waitPolicy, nextController: { contextRequest } }, true],
  ['continue and history', { nextController: { continue: true, contextRequest } }, true],
  ['history alone', { nextController: { contextRequest } }, false],
  ['effort alone', { nextController: { reasoningLevel: 'high' } }, false],
  ['history and effort alone', { nextController: { reasoningLevel: 'high', contextRequest } }, false],
  ['wait and immediate continuation', { waitPolicy, nextController: { continue: true } }, false],
  ['clarification and continuation', { clarification: { question: 'Which file?' }, nextController: { continue: true } }, false],
]) {
  test('C36R1-T16 ' + name, () => {
    const decoded = decodeDecision(decision({ finalAssessment: undefined, ...fields }));
    assert.equal(decoded.kind, accepted ? 'accepted' : 'rejected', JSON.stringify(decoded.reason));
  });
}

for (const nextController of [undefined, { contextRequest }]) {
  test('C36R1-T16 action without wait reaches Worker, history=' + Boolean(nextController), async () => {
    let turn = 0;
    const { api, invocations, respondErrors } = setup({
      maxInvocations: 6, maxConcurrentInvocations: 2,
      respond(invocation) {
        if (invocation.kind === 'delegate') return {
          dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId), output: 'Report',
        };
        if (++turn === 1) return final(invocation, { finalAssessment: undefined, additions: [action], nextController });
        return final(invocation, { cancellations: [action.actionId] });
      },
    });
    try {
      const state = await (await api.submit(request())).completion;
      assert.deepEqual(respondErrors, []);
      assert.equal(state.status, 'finished');
      assert.equal(invocations.filter(item => item.kind === 'delegate').length, 1);
      assert.equal(state.events.filter(event => event.kind === 'controller.invalid_proposal').length, 0);
      const subsequent = invocations.filter(item => item.kind === 'controller').slice(1);
      assert.equal(subsequent.length, 1);
      assert.equal(subsequent[0].context.some(item => item.value === 'Literal task'), Boolean(nextController));
    } finally {
      await api.close();
    }
  });
}

for (const [fetchMaxBytes, controllerMaxBytes] of [[65_536, 262_144], [131_072, 1_048_576]]) {
  for (const alias of [false, true]) {
    test('C36R1-T14 one original in prompt, fetch=' + fetchMaxBytes + ', alias=' + alias, async () => {
      const text = 'original-' + 'x'.repeat(70_000);
      let prompt;
      const refs = alias ? ['request-1', { revision: 0, index: 0 }] : ['request-1'];
      const { api, respondErrors } = setup({
        maxInvocations: 3,
        context: { fetchMaxBytes, controllerMaxBytes },
        respond(invocation, n) {
          if (n === 1) return final(invocation, { finalAssessment: undefined,
            nextController: { continue: true, contextRequest: { refs } } });
          prompt = renderInvocationPrompt(invocation, '');
          return final(invocation);
        },
      });
      try {
        assert.equal((await (await api.submit(request({ text }))).completion).status, 'finished');
        assert.deepEqual(respondErrors, []);
        assert.equal(prompt.split(text).length - 1, 1);
      } finally {
        await api.close();
      }
    });
  }
}

test('C36R1-T12 explicit standalone attachments reach the provider in accepted order', async () => {
  const attachments = [
    { ref: 'legacy-picture', mediaType: 'image/png' },
    { ref: 'legacy-resource', mediaType: 'text/plain' },
  ];
  const { api, invocations, respondErrors } = setup({
    maxInvocations: 4,
    capabilities: { 'input.image': { support: 'supported', source: 'configured' } },
    respond(invocation, turn) {
      if (turn === 1) return final(invocation, { finalAssessment: undefined, nextController: { continue: true } });
      if (turn === 2) return final(invocation, { finalAssessment: undefined,
        nextController: { continue: true, contextRequest: { refs: attachments.map(item => item.ref).reverse() } } });
      return final(invocation);
    },
  });
  try {
    assert.equal((await (await api.submit(request({ attachments }))).completion).status, 'finished');
    assert.deepEqual(respondErrors, []);
    assert.deepEqual(invocations.map(item => item.attachments), [attachments, [], attachments]);
    assert.equal(invocations[2].context.some(item => item.unavailableReason === 'missing' &&
      attachments.some(attachment => attachment.ref === item.ref)), false);
  } finally {
    await api.close();
  }
});

test('C36R1-T18 Worker sees one retrievable record without its body or an unknown ref', async () => {
  let prompt, fetched, outside;
  const { api, respondErrors } = setup({
    maxInvocations: 4,
    async respond(invocation, n) {
      if (invocation.kind === 'delegate') {
        prompt = renderInvocationPrompt(invocation, '');
        fetched = await invocation.contextAccess.fetch('request-1');
        outside = await invocation.contextAccess.fetch('not-selected');
        return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId), output: 'Report' };
      }
      if (n === 1) return final(invocation, { finalAssessment: undefined, waitPolicy,
        additions: [{ ...action, accessibleRefs: ['request-1', 'unknown-ref'] }] });
      return final(invocation);
    },
  });
  try {
    assert.equal((await (await api.submit(request())).completion).status, 'finished');
    assert.deepEqual(respondErrors, []);
    assert.equal(fetched.kind, 'available');
    assert.equal(outside.reason, 'denied');
    assert.match(prompt, /"additionalContextRecords":1/);
    assert.doesNotMatch(prompt, /Literal task|unknown-ref/);
  } finally {
    await api.close();
  }
});

test('C36R1-T14 two accepted originals with identical text keep separate identities', async () => {
  const text = 'equal-original-' + '🧪'.repeat(150);
  let operationId;
  const { api, invocations, respondErrors } = setup({
    maxInvocations: 5,
    respond(invocation, turn) {
      operationId = invocation.operationId;
      if (turn === 2) return final(invocation, { finalAssessment: undefined, nextController: {
        continue: true, contextRequest: { refs: ['request-1', { revision: 0, index: 0 }, 'follow-up'] },
      } });
      return final(invocation);
    },
  });
  try {
    assert.equal((await (await api.submit(request({ text }))).completion).status, 'finished');
    const state = await (await api.resume(operationId, { requestId: 'follow-up', text })).completion;
    assert.equal(state.status, 'finished');
    assert.deepEqual(respondErrors, []);
    const prompt = renderInvocationPrompt(invocations[2], '');
    assert.equal(prompt.split(text).length - 1, 2);
    const originals = invocations[2].context.filter(item => item.value === text);
    assert.deepEqual(originals.map(item => item.ref).sort(), ['follow-up', 'request-1']);
  } finally {
    await api.close();
  }
});
