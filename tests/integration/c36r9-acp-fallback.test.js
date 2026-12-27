import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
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
