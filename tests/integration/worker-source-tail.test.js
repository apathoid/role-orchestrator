import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareHandoff } from '../../src/application/handoff.js';
import { createOperation, decodeRequest } from '../../src/main/index.js';
import { request, outcome } from '../fixtures/core.js';

const catalog = [
  { kind: 'profile', value: { profileId: 'worker', providerId: 'other', model: 'model' } },
  { kind: 'role', value: { id: 'review', instructions: 'Review.', preferredProfiles: ['worker'] } },
];
const action = { kind: 'delegate', actionId: 'worker-1', objective: 'Inspect', expectedResult: 'Report',
  profileId: 'worker', roleId: 'review', contextRefs: ['source'], dependsOn: [] };
const base = () => createOperation('op', decodeRequest(request({ attachments: [
  { ref: 'source', mediaType: 'text/plain' },
] })).value, 'grant', { maxInvocations: 2, maxConcurrentInvocations: 1 });
const admitted = () => ({ kind: 'controller.responded', decision: {
  decisionId: 'decision-1', additions: [action], cancellations: [],
} });

test('admission at the current event tail keeps the selected source eligible', () => {
  const operation = base();
  operation.events.push(admitted());
  assert.equal(prepareHandoff(operation, action, catalog).kind, 'accepted');
});

test('a later body colliding with the admitted attachment remains rejected', () => {
  const operation = base();
  operation.events.push(admitted(), {
    kind: 'attempt.outcome', outcome: outcome('late'),
    observations: [{ ref: 'source', value: 'late source body', completeness: 'complete', source: 'host_observed' }],
  });
  const result = prepareHandoff(operation, action, catalog);
  assert.equal(result.kind, 'rejected');
  assert.equal(result.resource, 'worker_context_source_changed:source');
});

test('a collision already present at admission remains rejected', () => {
  const operation = base();
  operation.events.push({
    kind: 'attempt.outcome', outcome: outcome('prior'),
    observations: [
      { ref: 'source', value: 'prior source body', completeness: 'complete', source: 'host_observed' },
      { ref: 'source', value: 'second source body', completeness: 'complete', source: 'host_observed' },
    ],
  }, admitted());
  const result = prepareHandoff(operation, action, catalog);
  assert.equal(result.kind, 'rejected');
  assert.equal(result.resource, 'worker_context_source_ambiguous:source');
});
