import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

const peer = fileURLToPath(new URL('../fixtures/c36r9-acp-peer.js', import.meta.url));
const profile = {profileId: 'selected', providerId: 'fixture', model: 'second'};

for (const variant of ['ordinary', 'stderr', 'disconnect', 'initialize-disconnect', 'wrong-id', 'method-absent', 'stop', 'deadline']) {
  test('R10 SDK repeated user input keeps the Controller restore route after ' + variant,
  {skip: process.platform !== 'linux', timeout: 15_000}, () =>
    withOwnedRun('R10-acp-busy-store', async cwd => {
      const trace = join(cwd, 'wire.jsonl');
      await writeFile(trace, '');
      const provider = createAcpProvider({providerId: 'fixture', configuration: {
        controllerIntent: 'text', launch: {command: process.execPath, args: [peer, trace, 'store-busy', variant]},
      }});
      let expireInvocation;
      const {api} = setup({provider, profile, maxInvocations: 5,
        ...(variant === 'deadline' && {schedule(ms, expire) {
          if (ms === 10000) {
            expireInvocation = expire;
            return () => { expireInvocation = undefined; };
          }
          const timer = setTimeout(expire, ms);
          return () => clearTimeout(timer);
        }}),
      });
      const record = method => appendFile(trace, JSON.stringify({method, sessionId: 'A'}) + '\n');
      try {
        const first = await (await api.submit(request({workspaceContext: {cwd}}))).completion;
        const {operationId} = first;
        assert.equal(first.assessment?.answer, 'completed A');
        await record('owner-active');
        for (const requestId of ['second', 'third']) {
          const pending = await api.resume(operationId, {requestId, text: 'Continue ' + requestId});
          if (['stop', 'deadline'].includes(variant) && requestId === 'third') {
            const until = Date.now() + 5000;
            while (!(await readFile(trace, 'utf8')).includes('restore-held')) {
              assert.ok(Date.now() < until, 'SDK peer did not hold the restore');
              await delay(10);
            }
            if (variant === 'stop') {
              await api.cancel(operationId, 'client');
              assert.equal((await pending.completion).status, 'cancelled');
            } else {
              expireInvocation();
              assert.equal((await pending.completion).waiting?.reason.code, 'DEADLINE_EXCEEDED');
            }
            continue;
          }
          const turn = await pending.completion;
          assert.equal(turn.status, 'waiting');
          assert.equal(turn.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
        }
        await record('owner-finished');
        const last = await (await api.resume(operationId, {requestId: 'fourth', text: 'Continue after release'})).completion;
        assert.equal(last.status, 'finished');
        assert.equal(last.assessment?.answer, 'completed A');
        assert.equal(last.events.filter(event => event.kind === 'attempt.dispatched').length, 4);
        const wire = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
        assert.deepEqual(wire.filter(row => ['new', 'resume', 'close', 'cancel', 'prompt'].includes(row.method))
          .map(row => [row.method, row.sessionId]), [
          ['new', 'A'], ['prompt', 'A'], ['close', 'A'], ['resume', 'A'],
          ...(['initialize-disconnect', 'method-absent'].includes(variant) ? [] : [['resume', 'A']]),
          ['resume', 'A'], ['prompt', 'A'], ['close', 'A'],
        ]);
      } finally {
        await api.close();
      }
    }));
}

test('R10 SDK Application replaces one incompatible Controller and continues on the replacement',
  {skip: process.platform !== 'linux', timeout: 15_000}, () =>
    withOwnedRun('R10-acp-effort-store', async cwd => {
      const trace = join(cwd, 'wire.jsonl');
      await writeFile(trace, '');
      const provider = createAcpProvider({providerId: 'fixture', configuration: {
        controllerIntent: 'text', launch: {command: process.execPath, args: [peer, trace, 'old-effort']},
      }});
      const selected = {...profile, reasoning: {mode: 'selectable', levels: ['high'], defaultLevel: 'high'}};
      const catalog = {
        async list() { return [{kind: 'profile', value: selected}]; },
        async resolve() {},
        selectReasoning() { return {kind: 'selected', selection: {mode: 'selectable', level: 'high', nativeValue: 'high', selectionSource: 'default'}}; },
      };
      const {api} = setup({provider, profile: selected, catalog, maxInvocations: 3});
      try {
        const first = await (await api.submit(request({workspaceContext: {cwd}}))).completion;
        const {operationId} = first;
        assert.equal(first.assessment?.answer, 'completed A');
        const second = await (await api.resume(operationId, {requestId: 'second', text: 'Replace incompatible Controller'})).completion;
        assert.equal(second.status, 'finished');
        assert.equal(second.assessment?.answer, 'completed B');
        const third = await (await api.resume(operationId, {requestId: 'third', text: 'Continue the replacement'})).completion;
        assert.equal(third.status, 'finished');
        assert.equal(third.assessment?.answer, 'completed B');
        assert.equal(third.events.filter(event => event.kind === 'attempt.dispatched').length, 3);
        const wire = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
        assert.deepEqual(wire.filter(row => ['new', 'resume', 'close', 'prompt'].includes(row.method))
          .map(row => [row.method, row.sessionId]), [
          ['new', 'A'], ['prompt', 'A'], ['close', 'A'], ['resume', 'A'], ['close', 'A'],
          ['new', 'B'], ['prompt', 'B'], ['close', 'B'], ['resume', 'B'], ['prompt', 'B'], ['close', 'B'],
        ]);
        assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => row.effort), ['high', 'high', 'high']);
      } finally {
        await api.close();
      }
    }));

test('R10 SDK Controller resumes after Stop during settings and Store reopen on a compatible profile',
  {skip: process.platform !== 'linux', timeout: 15_000}, () =>
    withOwnedRun('R10-acp-stop-settings', async cwd => {
      const trace = join(cwd, 'wire.jsonl');
      const directory = join(cwd, 'state');
      await writeFile(trace, '');
      const rows = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
      const endpoint = () => createAcpProvider({providerId: 'fixture', configuration: {
        controllerIntent: 'text', launch: {command: process.execPath, args: [peer, trace, 'store-stop-setting']},
      }});
      const original = createOperationStateStore(directory);
      await original.open();
      const {api} = setup({store: original, profile, provider: endpoint(), maxInvocations: 4});
      let operationId;
      let stopped;
      try {
        const first = await (await api.submit(request({workspaceContext: {cwd}}))).completion;
        operationId = first.operationId;
        assert.equal(first.status, 'finished');
        const second = await api.resume(operationId, {requestId: 'second', text: 'Stop during settings'});
        const deadline = performance.now() + 4000;
        while ((await rows()).filter(row => row.method === 'set').length !== 2) {
          assert.ok(performance.now() < deadline, 'second Controller never reached settings');
          await delay(10);
        }
        await api.cancel(operationId);
        stopped = await second.completion;
        assert.equal(stopped.status, 'cancelled');
      } finally {
        await api.close();
        await original.close();
      }
      const reopened = createOperationStateStore(directory);
      await reopened.open();
      const nextProfile = {...profile, profileId: 'compatible'};
      const continued = setup({store: reopened, profile: nextProfile, provider: endpoint(), idPrefix: 'reopened-', maxInvocations: 4});
      try {
        const third = await (await continued.api.resume(operationId, {requestId: 'third', text: 'Continue after Stop'})).completion;
        assert.equal(third.operationId, operationId);
        assert.equal(third.generation, stopped.generation + 1);
        assert.equal(third.status, 'finished');
        assert.equal(third.assessment?.answer, 'completed A');
        const dispatched = third.events.filter(item => item.kind === 'attempt.dispatched');
        assert.equal(dispatched.length, 3);
        assert.equal(new Set(dispatched.map(item => item.attemptId)).size, 3);
        assert.equal(dispatched.at(-1).route.profileId, nextProfile.profileId);
        const wire = (await rows()).filter(row => ['new', 'resume', 'prompt', 'cancel', 'close'].includes(row.method));
        assert.deepEqual(wire.map(row => [row.method, row.sessionId]), [
          ['new', 'A'], ['prompt', 'A'], ['close', 'A'], ['resume', 'A'], ['close', 'A'],
          ['resume', 'A'], ['prompt', 'A'], ['close', 'A'],
        ]);
        assert.ok(wire.filter(row => row.method === 'prompt').every(row => row.model === profile.model));
      } finally {
        await continued.api.close();
        await reopened.close();
      }
    }));

test('R9 SDK Controller fallback transfers B after Stop and Store reopen with one dispatch per turn',
  {skip: process.platform !== 'linux', timeout: 15_000}, () =>
    withOwnedRun('R9-acp-reopen', async cwd => {
      const trace = join(cwd, 'wire.jsonl');
      const directory = join(cwd, 'state');
      await writeFile(trace, '');
      const rows = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
      const endpoint = () => createAcpProvider({providerId: 'fixture', configuration: {
        controllerIntent: 'text', launch: {command: process.execPath, args: [peer, trace, 'store-switch']},
      }});
      let operationId;
      const original = createOperationStateStore(directory);
      await original.open();
      const {api} = setup({store: original, profile, provider: endpoint(), maxInvocations: 4});
      try {
        const first = await (await api.submit(request({workspaceContext: {cwd}}))).completion;
        operationId = first.operationId;
        assert.equal(first.assessment?.answer, 'completed A');
        const replacing = await api.resume(operationId, {requestId: 'second', text: 'Start fallback turn'});
        const budget = performance.now() + 5000;
        while (!(await rows()).some(row => row.method === 'prompt' && row.sessionId === 'B')) {
          assert.ok(performance.now() < budget, 'fallback prompt never reached B');
          await delay(10);
        }
        await api.cancel(operationId);
        const stopped = await replacing.completion;
        assert.equal(stopped.status, 'cancelled');
      } finally {
        await api.close();
        await original.close();
      }

      const reopened = createOperationStateStore(directory);
      await reopened.open();
      const continued = setup({store: reopened, profile, provider: endpoint(), idPrefix: 'reopened-', maxInvocations: 4});
      try {
        const third = await (await continued.api.resume(operationId, {requestId: 'third', text: 'Continue after Stop'})).completion;
        assert.equal(third.operationId, operationId);
        assert.equal(third.assessment?.answer, 'completed B');
        const dispatched = third.events.filter(item => item.kind === 'attempt.dispatched');
        assert.equal(dispatched.length, 3);
        assert.equal(new Set(dispatched.map(item => item.attemptId)).size, 3);
        const wire = (await rows()).filter(row => ['new', 'resume', 'prompt', 'cancel', 'close'].includes(row.method));
        assert.deepEqual(wire.map(row => [row.method, row.sessionId]), [
          ['new', 'A'], ['prompt', 'A'], ['close', 'A'],
          ['resume', 'A'], ['new', 'B'], ['prompt', 'B'], ['cancel', 'B'], ['close', 'B'],
          ['resume', 'B'], ['prompt', 'B'], ['close', 'B'],
        ]);
        assert.ok(wire.filter(row => row.method === 'prompt').every(row => row.model === profile.model));
      } finally {
        await continued.api.close();
        await reopened.close();
      }
    }));
