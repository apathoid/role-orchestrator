import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {createCodexProvider} from '../../src/main/index.js';

const fixture = fileURLToPath(new URL('../fixtures/c36r10-codex-child.js', import.meta.url));
const profile = {profileId: 'fixture', providerId: 'codex', model: 'fixture-model'};

async function invoke(command, args, {publisher = () => {}, beforeReady = () => {}, signal = new AbortController().signal} = {}) {
  const provider = createCodexProvider({providerId: 'codex', environment: {...process.env, NODE_TEST_CONTEXT: undefined}, configuration: {
    adapter: 'codex-cli', launch: {command, args},
  }});
  const session = await provider.open(profile, new AbortController().signal);
  const events = [];
  try {
    const result = await provider.invoke(session, {
      attemptId: 'attempt-alpha', operationId: 'operation', actionId: 'attempt-alpha', kind: 'controller',
      objective: 'quiet', profile, instructions: [], context: [], userConstraints: [], authorityRef: 'authority',
      timeoutMs: null, signal,
      prepareContext() { events.push('prepared'); return []; },
      controllerReady(nativeSession) {
        events.push('checked:' + nativeSession);
        beforeReady();
        return () => { events.push('started'); publisher(); };
      },
    }, item => item.ref, () => events.push('activity'));
    return {events, result};
  } finally { await provider.close(session); }
}

test('R10 direct CLI publishes once after spawn before real child activity', {skip: process.platform !== 'linux'}, async () => {
  const {events, result} = await invoke(process.execPath, [fixture]);
  assert.deepEqual(events.slice(0, 4), ['prepared', 'checked:unsupported', 'started', 'activity']);
  assert.equal(events.filter(event => event === 'started').length, 1);
  assert.equal(result.outcome.terminal, 'completed');
});

test('R10 direct CLI does not publish on spawn failure', {skip: process.platform !== 'linux'}, async () => {
  const {events, result} = await invoke('/nonexistent-r10-command', []);
  assert.ok(!events.includes('started'));
  assert.notEqual(result.outcome.terminal, 'completed');
});

test('R10 progress publisher failure does not interrupt child result', {skip: process.platform !== 'linux'}, async () => {
  const {events, result} = await invoke(process.execPath, [fixture], {publisher() { throw new Error('publisher failure'); }});
  assert.equal(events.filter(event => event === 'started').length, 1);
  assert.ok(events.includes('activity'));
  assert.equal(result.outcome.terminal, 'completed');
});

test('R10 cancellation during readiness check prevents process launch', {skip: process.platform !== 'linux'}, async () => {
  const stop = new AbortController();
  const {events, result} = await invoke(process.execPath, [fixture], {signal: stop.signal, beforeReady: () => stop.abort()});
  assert.deepEqual(events, ['prepared', 'checked:unsupported']);
  assert.equal(result.dispatchCertainty, 'not_sent');
});

test('R10 early child exit reports started without claiming completion', {skip: process.platform !== 'linux'}, async () => {
  const {events, result} = await invoke(process.execPath, [fixture, 'early']);
  assert.equal(events.filter(event => event === 'started').length, 1);
  assert.notEqual(result.outcome.terminal, 'completed');
});
