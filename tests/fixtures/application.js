import { createAuthorityGrant, createOrchestrator } from '../../src/main/index.js';
import { assessment, decision, outcome } from './core.js';

export function workerRole(...preferredProfiles) {
  return { kind: 'role', value: { id: 'fixture-worker', instructions: 'Perform the delegated fixture work.', preferredProfiles } };
}

export function final(invocation, overrides = {}) {
  return {
    dispatchCertainty: 'sent',
    outcome: outcome(invocation.attemptId),
    output: decision({
      operationId: invocation.operationId, decisionId: 'decision-' + invocation.attemptId,
      finalAssessment: assessment({ author: invocation.profile.profileId, overall: 'complete', answer: 'Direct answer' }),
      ...overrides,
    }),
  };
}

export function setup({ respond = invocation => final(invocation), open, cancel, close, store: injectedStore, provider: injectedProvider, maxInvocations = 3, maxConcurrentInvocations = 1, invocationTimeoutMs = 10000, schedule, catalog, extraCatalog = [], capabilities = {}, authority, permissions, tools, lookupStatus, providerFor, supportsIdempotency, approveRetry, emit, committedDiagnostic,
  now = () => 100, context, allowContextShare, configurationRef = 'test-config', idPrefix = 'id-', newId, profile = { profileId: 'primary', providerId: 'fixture', model: 'fake' } } = {}) {
  const states = new Map();
  const invocations = [];
  const events = [];
  const closed = [];
  const cancellations = [];
  const respondErrors = [];
  let sequence = 0;
  let sessionSequence = 0;
  const store = {
    async open() {},
    async close() {},
    async load(id) { return structuredClone(states.get(id)); },
    async list() { return structuredClone([...states.values()]); },
    async commit(id, revision, next) {
      if ((states.get(id)?.revision ?? null) !== revision) return { kind: 'conflict' };
      states.set(id, structuredClone(next));
      return { kind: 'committed' };
    },
  };
  const api = createOrchestrator({
    store: injectedStore ?? store, profile, authority: authority ?? createAuthorityGrant({
      reference: 'fixture-authority', origin: 'user', profileIds: [profile.profileId],
    }), configurationRef, context, allowContextShare, permissions, tools, providerFor, approveRetry,
    diagnostics: { emit(event) { events.push(event); return emit?.(event); }, flush() {} },
    ...(committedDiagnostic&&{committedDiagnostic(event,findings,fact){events.push(event);committedDiagnostic(event,findings,fact);}}),
    clock: { now, monotonicNow: now },
    ids: { newId: newId ?? (() => idPrefix + ++sequence) },
    limits: { maxInvocations, maxConcurrentInvocations },
    invocationTimeoutMs, schedule,
    catalog: catalog ?? { async list() { return [{ kind: 'profile', value: profile }, workerRole(profile.profileId), ...extraCatalog]; }, async resolve() {} },
    provider: injectedProvider ?? {
      lookupStatus, supportsIdempotency, supportsReasoningSelection: true,
      async describe() { return { providerId: profile.providerId, maxConcurrency: maxConcurrentInvocations, capabilities }; },
      async open(profile, signal) {
        if (open) await open(signal, profile);
        return { sessionId: 'session-' + ++sessionSequence };
      },
      async invoke(session, invocation, observe, activity) {
        invocations.push(invocation);
        try { return await respond(invocation, invocations.length, observe, activity); }
        catch (error) { respondErrors.push(error); throw error; }
      },
      async cancel(session, attemptId) { cancellations.push(attemptId); await cancel?.(); },
      async close(session) { closed.push(session.sessionId); await close?.(); },
    },
  });
  return { api, invocations, events, closed, cancellations, respondErrors };
}

export function abortOnly(signal) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
}
