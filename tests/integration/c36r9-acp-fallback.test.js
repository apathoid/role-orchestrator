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
import { legacyAcpControllerEvidence } from '../../src/adapters/acp/legacy-continuity.js';
import { controllerContinuation } from '../../src/core/operation.js';
import { decodeSnapshot } from '../../src/core/snapshot.js';

const peer = fileURLToPath(new URL('../fixtures/c36r9-acp-peer.js', import.meta.url));
const profile = {profileId: 'selected', providerId: 'fixture', model: 'second'};

for (const method of ['resume', 'load']) {
  test('C36R11-T05/T08 ' + method + ' after busy and missing launch environment with SDK owner and Store reopen',
    {skip: process.platform !== 'linux', timeout: 15_000}, () =>
      withOwnedRun('c36r11-sdk-owner', async cwd => {
        const trace = join(cwd, 'wire.jsonl');
        const directory = join(cwd, 'state');
        await writeFile(trace, '');
        const rows = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
        const environment = {...process.env, R11_REQUIRED_ENV: 'present'};
        const endpoint = variant => createAcpProvider({providerId: 'fixture',
          environment: variant === 'hold-restored-owner' ? {...environment} : environment,
          configuration: {controllerIntent: 'text', launch: {
            command: process.execPath, args: [peer, trace, 'owner-' + method, variant],
            env: {R11_REQUIRED_ENV: {fromEnv:'R11_REQUIRED_ENV'}},
          }},
        });
        let operationId;
        async function turn(requestId, expected) {
          const store = createOperationStateStore(directory);
          await store.open();
          const {api} = setup({store, profile, provider: endpoint('contender'), idPrefix: requestId + '-', maxInvocations: 5});
          try {
            const submission = operationId
              ? await api.resume(operationId, {requestId, text: 'Continue ' + requestId})
              : await api.submit(request({workspaceContext: {cwd}}));
            const state = await submission.completion;
            operationId = state.operationId;
            assert.equal(state.waiting?.reason.code ?? state.assessment?.answer, expected);
            if (expected !== 'completed A') assert.equal(state.attempts.at(-1).dispatchCertainty, 'not_sent');
          } finally {
            await api.close();
            await store.close();
          }
        }
        // Let the first chat finish without the owner barrier, then attach a
        // second, independently owned SDK process to that same native session.
        await turn('first', 'completed A');
        const other = endpoint('hold-restored-owner');
        const signal = new AbortController();
        const handle = await other.open(profile, signal.signal);
        const active = other.invoke(handle, {
          kind:'controller', operationId:'other', attemptId:'other', actionId:'other', profile,
          workspaceContext:{cwd}, objective:'Hold A', instructions:[], context:[], userConstraints:[],
          authorityRef:'other', timeoutMs:null, signal:signal.signal, controllerBinding:JSON.stringify([cwd, 'A']),
        }, () => undefined);
        const release = () => appendFile(trace, JSON.stringify({method:'release-owner'}) + '\n');
        try {
          const deadline = performance.now() + 4000;
          while (!(await rows()).some(row => row.method === 'owner-active')) {
            assert.ok(performance.now() < deadline, 'second SDK client never acquired A');
            await delay(10);
          }
          const before = (await rows()).length;
          await turn('second', 'CONTROLLER_RESTORE_UNCONFIRMED');
          delete environment.R11_REQUIRED_ENV;
          await turn('third', 'PROVIDER_START_FAILED');
          environment.R11_REQUIRED_ENV = 'present';
          await turn('fourth', 'CONTROLLER_RESTORE_UNCONFIRMED');
          assert.deepEqual((await rows()).slice(before).map(row => [row.method, row.sessionId]),
            [['initialize', undefined], [method, 'A'], ['initialize', undefined], [method, 'A']]);
          await release();
          assert.equal((await active).outcome.terminal, 'completed');
          await other.close(handle);
          await turn('fifth', 'completed A');
          const wire = await rows();
          assert.deepEqual(wire.filter(row => row.method === 'new').map(row => row.sessionId), ['A']);
          assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => row.sessionId), ['A', 'A', 'A']);
          assert.equal(wire.at(-1).sessionId, 'A');
        } finally {
          await release();
          await other.close(handle);
        }
      }));
}

for (const variant of ['ordinary', 'stderr', 'disconnect', 'initialize-disconnect', 'missing-env', 'wrong-id', 'method-absent', 'stop', 'deadline']) {
  test('R10 SDK repeated user input keeps the Controller restore route after ' + variant,
  {skip: process.platform !== 'linux', timeout: 15_000}, () =>
    withOwnedRun('R10-acp-busy-store', async cwd => {
      const trace = join(cwd, 'wire.jsonl');
      await writeFile(trace, '');
      const environment = {...process.env, R11_REQUIRED_ENV: 'present'};
      const provider = createAcpProvider({providerId: 'fixture', environment, configuration: {
        controllerIntent: 'text', launch: {command: process.execPath, args: [peer, trace, 'store-busy', variant],
          ...(variant === 'missing-env' && {env: {R11_REQUIRED_ENV: {fromEnv: 'R11_REQUIRED_ENV'}}})},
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
        assert.equal(first.assessment?.answer, 'completed A', JSON.stringify(first.waiting));
        await record('owner-active');
        for (const requestId of ['second', 'third']) {
          if (variant === 'missing-env' && requestId === 'third') delete environment.R11_REQUIRED_ENV;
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
          assert.equal(turn.waiting?.reason.code,
            ['initialize-disconnect', 'missing-env'].includes(variant) && requestId === 'third'
              ? 'PROVIDER_START_FAILED' : 'CONTROLLER_RESTORE_UNCONFIRMED');
        }
        environment.R11_REQUIRED_ENV = 'present';
        await record('owner-finished');
        const last = await (await api.resume(operationId, {requestId: 'fourth', text: 'Continue after release'})).completion;
        assert.equal(last.status, 'finished');
        assert.equal(last.assessment?.answer, 'completed A');
        assert.equal(last.events.filter(event => event.kind === 'attempt.dispatched').length, 4);
        const wire = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
        assert.deepEqual(wire.filter(row => ['new', 'resume', 'close', 'cancel', 'prompt'].includes(row.method))
          .map(row => [row.method, row.sessionId]), [
          ['new', 'A'], ['prompt', 'A'], ['close', 'A'], ['resume', 'A'],
          ...(['initialize-disconnect', 'missing-env', 'method-absent'].includes(variant) ? [] : [['resume', 'A']]),
          ['resume', 'A'], ['prompt', 'A'], ['close', 'A'],
        ]);
      } finally {
        await api.close();
      }
    }));
}

for (const variant of ['lost-replacement', 'lost-replacement-no-method']) {
  test('C36R11-T10 retains missing A and fences uncertain B across two reopens: ' + variant,
    {skip: process.platform !== 'linux', timeout: 15_000}, () =>
      withOwnedRun('c36r11-missing-before-loss', async cwd => {
        const trace = join(cwd, 'wire.jsonl');
        const directory = join(cwd, 'state');
        await writeFile(trace, '');
        let operationId;
        for (const [requestId, expected] of [
          ['first', 'completed A'], ['busy', 'CONTROLLER_RESTORE_UNCONFIRMED'],
          ['lost', 'PROVIDER_START_FAILED'], ['explicit', 'CONTROLLER_RESTORE_UNCONFIRMED'],
          ['second-explicit', 'CONTROLLER_RESTORE_UNCONFIRMED'],
        ]) {
          const before = await readFile(trace, 'utf8');
          const store = createOperationStateStore(directory);
          await store.open();
          const provider = createAcpProvider({providerId: 'fixture', configuration: {
            controllerIntent: 'text', launch: {command: process.execPath, args: [peer, trace, 'store-busy', variant]},
          }});
          const {api} = setup({store, provider, profile, idPrefix: requestId + '-', maxInvocations: 5});
          try {
            const submission = operationId
              ? await api.resume(operationId, {requestId, text: 'Continue ' + requestId})
              : await api.submit(request({workspaceContext:{cwd}}));
            const state = await submission.completion;
            operationId ??= state.operationId;
            assert.equal(operationId, state.operationId);
            assert.equal(state.waiting?.reason.code ?? state.assessment?.answer, expected);
            if (requestId.endsWith('explicit')) {
              assert.equal(state.status, 'waiting');
              assert.equal(state.waiting.reason.resource, 'controller_recovery_target_unavailable');
              assert.equal(await readFile(trace, 'utf8'), before, 'No probe of retired A or new/prompt to a made-up C');
            }
            if (requestId === 'first') await appendFile(trace, '{"method":"owner-active","sessionId":"A"}\n');
            if (requestId === 'lost') {
              const attempt = state.attempts.at(-1);
              assert.equal(attempt.dispatchCertainty, 'not_sent');
              const receipt = state.events.find(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === attempt.attemptId);
              assert.equal(receipt.controllerRecoveryBinding, false, 'A release is not confirmation of B release');
              assert.ok(receipt.observations.some(item => item.providerRef === 'acp-process' && item.value.exitCode === 3));
              const wire = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
              assert.deepEqual(wire.filter(row => row.method === 'new').map(row => row.sessionId), ['A', 'B']);
              assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => row.sessionId), ['A']);
            }
          } finally {
            await api.close();
            await store.close();
          }
        }
        const wire = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
        assert.deepEqual(wire.filter(row => ['new', 'resume', 'close', 'cancel', 'prompt'].includes(row.method))
          .map(row => [row.method, row.sessionId]), [
          ['new', 'A'], ['prompt', 'A'], ['close', 'A'], ['resume', 'A'], ['resume', 'A'],
          ['new', 'B'],
        ]);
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

for (const method of ['resume', 'load']) {
  test(`C36R13 ${method} recovers B after refused setup and close across Store restarts`,
    {skip: process.platform !== 'linux', timeout: 15_000}, t =>
      withOwnedRun('c36r13-sdk-restart', async cwd => {
        const trace = join(cwd, 'wire.jsonl');
        const directory = join(cwd, 'state');
        await writeFile(trace, '');
        let operationId;
        async function turn(requestId, variant) {
          const store = createOperationStateStore(directory);
          await store.open();
          const provider = createAcpProvider({providerId:'fixture', configuration:{controllerIntent:'text', launch:{
            command:process.execPath, args:[peer, trace, 'r13-' + method, variant],
          }}});
          const {api} = setup({store, profile, provider, idPrefix:requestId + '-', maxInvocations:5});
          try {
            const submission = operationId ? await api.resume(operationId, {requestId, text:'Authorized ' + requestId})
              : await api.submit(request({workspaceContext:{cwd}}));
            const state = await submission.completion;
            operationId = state.operationId;
            return state;
          } finally {
            await api.close();
            await store.close();
          }
        }

        assert.equal((await turn('first', 'missing')).assessment?.answer, 'completed A');
        const failed = await turn('failed', 'missing');
        assert.equal(failed.waiting?.reason.code, 'PROVIDER_START_FAILED');
        assert.equal(failed.attempts.at(-1).dispatchCertainty, 'not_sent');
        const blocked = await turn('blocked', 'busy-b');
        const recovered = await turn('recover', 'missing');
        const wire = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
        const lifecycle = wire.filter(row => [method, 'new', 'prompt'].includes(row.method))
          .map(row => [row.method, row.sessionId]);
        t.diagnostic(JSON.stringify(lifecycle));
        assert.equal(blocked.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
        assert.equal(blocked.attempts.at(-1).dispatchCertainty, 'not_sent');
        assert.equal(recovered.assessment?.answer, 'completed B');
        assert.deepEqual(lifecycle, [['new', 'A'], ['prompt', 'A'], [method, 'A'], ['new', 'B'],
          [method, 'B'], [method, 'B'], ['prompt', 'B']]);
      }));
}

for (const method of ['resume', 'load']) {
  for (const target of ['A', 'B']) {
    test(`C36R14 Stop during setup preserves ${method} of ${target} across Store restart`,
      {skip: process.platform !== 'linux', timeout: 15_000}, () =>
        withOwnedRun('c36r14-sdk-stop-reopen', async cwd => {
          const trace = join(cwd, 'wire.jsonl');
          const root = join(cwd, 'state');
          await writeFile(trace, '');
          const rows = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
          let operationId;
          async function turn(id, variant, stop = false) {
            const store = createOperationStateStore(root);
            await store.open();
            const provider = createAcpProvider({providerId:'fixture', configuration:{controllerIntent:'text', mcpBridge:false, launch:{
              command:process.execPath, args:[peer, trace, 'r13-' + method, variant],
            }}});
            const {api} = setup({store, profile, provider, idPrefix:id + '-', maxInvocations:7});
            try {
              const text = id === 'stopped' || id === 'recovered' ? 'same authorized text' : id;
              const submission = operationId ? await api.resume(operationId, {requestId:id, text}) :
                await api.submit(request({requestId:id, text, workspaceContext:{cwd}}));
              operationId = submission.operation.operationId;
              if (stop) {
                const deadline = performance.now() + 5000;
                while (!(await rows()).some(row => row.method === 'set' && row.sessionId === target)) {
                  assert.ok(performance.now() < deadline, 'SDK did not reach the stopped setter');
                  await delay(10);
                }
                await api.cancel(operationId);
              }
              await submission.completion;
              await api.close();
              return await store.load(operationId);
            } finally {
              await api.close();
              await store.close();
            }
          }
          if (target === 'B') assert.equal((await turn('first', 'missing')).assessment?.answer, 'completed A');
          const stopped = await turn('stopped', 'stop-' + target.toLowerCase(), true);
          assert.equal(stopped.status, 'cancelled');
          const route = stopped.attempts.at(-1).route;
          const primary = stopped.events.findIndex(event => event.controllerRecoveryBinding);
          const lateIndex = stopped.events.findIndex((event, index) => index > primary && event.kind === 'attempt.outcome' && event.late);
          assert.ok(primary >= 0 && lateIndex > primary);
          const receipts = stopped.events;
          const read = events => controllerContinuation(events, stopped.attempts, route, legacyAcpControllerEvidence);
          const recovery = {attemptId:stopped.attempts.at(-1).attemptId, binding:JSON.stringify([cwd, target]),
            restoreRequired:true, recoveryOnly:true};
          assert.deepEqual(read(receipts.slice(0, lateIndex)), recovery);
          assert.deepEqual(read(receipts), recovery);
          assert.deepEqual(controllerContinuation(receipts, stopped.attempts, route), recovery);
          assert.equal(decodeSnapshot(JSON.stringify(stopped)).kind, 'accepted');
          const snapshot = decodeSnapshot(JSON.stringify(stopped), legacyAcpControllerEvidence);
          assert.equal(snapshot.kind, 'accepted');
          assert.deepEqual(read(snapshot.value.events), recovery);
          const late = receipts[lateIndex];
          assert.deepEqual(read([...receipts, {...late, eventId:'repeat'}]), recovery);
          for (const corrupt of [
            receipt => receipt.outcome.outputRefs.pop(),
            receipt => receipt.outcome.outputRefs.push(receipt.outcome.outputRefs.at(-1)),
            receipt => receipt.observations.find(item => item.providerRef === 'acp-process').value.cancelRequested = false,
            receipt => receipt.observations.find(item => item.providerRef === 'acp-process').provenance.sourceId = 'foreign',
            receipt => receipt.observations.find(item => item.providerRef === 'acp-process').providerRef = 'other',
            receipt => {
              const body = receipt.observations.find(item => item.providerRef === 'acp-process');
              receipt.outcome.outputRefs.find(item => item.ref === body.ref).providerRef = body.providerRef = 'other';
            },
          ]) {
            const contradictory = structuredClone(late);
            corrupt(contradictory);
            assert.equal(read([...receipts.slice(0, lateIndex), contradictory, late])?.blocked, true);
          }
          // Reader-free replay checks the supplemental value against the
          // already admitted restriction, never derives a new address from it.
          for (const corrupt of [
            body => body.value.binding = false,
            body => body.value.priorRetired = !body.value.priorRetired,
            body => body.value.unrelated = true,
            body => body.provenance.sourceId = 'foreign',
            body => body.completeness = 'truncated',
          ]) {
            const contradictory = structuredClone(late);
            corrupt(contradictory.observations.find(item => item.providerRef === 'acp-recovery-disposition'));
            const journal = [...receipts.slice(0, lateIndex), contradictory, late];
            assert.equal(read(journal)?.blocked, true);
            assert.equal(controllerContinuation(journal, stopped.attempts, route)?.blocked, true);
          }
          // A configured reader remains authoritative; the structural path
          // is not a fallback for a rejected canonical provider witness.
          const rejectingReader = (...args) => {
            const proof = legacyAcpControllerEvidence(...args);
            return proof === 'recovery_disposition' ? undefined : proof;
          };
          assert.equal(controllerContinuation(receipts, stopped.attempts, route, rejectingReader)?.blocked, true);
          const wrongAlias = structuredClone(late);
          wrongAlias.observations.find(item => item.providerRef === 'acp-process').providerRef = 'other';
          assert.equal(controllerContinuation([...receipts.slice(0, lateIndex), wrongAlias],
            stopped.attempts, route)?.blocked, true);
          const recovered = await turn('recovered', target === 'A' ? 'recover-a' : 'missing');
          assert.equal(recovered.assessment?.answer, 'completed ' + target);
          const following = await turn('following', target === 'A' ? 'recover-a' : 'missing');
          assert.equal(following.assessment?.answer, 'completed ' + target);
          const wire = await rows();
          assert.deepEqual(wire.filter(row => row.method === 'new').map(row => row.sessionId), target === 'A' ? ['A'] : ['A', 'B']);
          assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => row.sessionId), target === 'A' ? ['A','A'] : ['A','B','B']);
          assert.deepEqual(wire.filter(row => row.method === method).map(row => row.sessionId), target === 'A' ? ['A','A'] : ['A','B','B']);
        }));
  }
}

for (const acquisition of ['first', 'replacement']) {
  for (const close of ['ack', 'refuse']) {
    test(`C36R13-T13 oversized ${acquisition} session with close ${close} across Store restart`,
      {skip: process.platform !== 'linux', timeout: 15_000}, () =>
        withOwnedRun('c36r13-sdk-oversized', async cwd => {
          const trace = join(cwd, 'wire.jsonl');
          const directory = join(cwd, 'state');
          await writeFile(trace, '');
          const wire = async () => (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
          let operationId;
          async function turn(requestId) {
            const store = createOperationStateStore(directory);
            await store.open();
            const provider = createAcpProvider({providerId:'fixture', configuration:{controllerIntent:'text', launch:{
              command:process.execPath, args:[peer, trace, 'r13-oversized', acquisition + '-' + close],
            }}});
            const {api} = setup({store, profile, provider, idPrefix:requestId + '-', maxInvocations:5});
            try {
              const submission = operationId ? await api.resume(operationId, {requestId, text:'Authorized ' + requestId})
                : await api.submit(request({workspaceContext:{cwd}}));
              const state = await submission.completion;
              operationId = state.operationId;
              return state;
            } finally {
              await api.close();
              await store.close();
            }
          }

          if (acquisition === 'replacement') assert.equal((await turn('initial')).assessment?.answer, 'completed A');
          const failed = await turn('oversized');
          assert.equal(failed.waiting?.reason.code, 'PROTOCOL_ERROR');
          assert.equal(failed.attempts.at(-1).dispatchCertainty, 'not_sent');
          const before = await wire();
          const id = before.find(row => row.method === 'new' && row.sessionId.startsWith('X')).sessionId;
          assert.equal(Buffer.byteLength(JSON.stringify([cwd, id])), 4097);
          assert.equal(JSON.stringify(failed).includes(id), false);
          const next = await turn('next');
          const after = await wire();
          assert.deepEqual(before.filter(row => row.sessionId === id).map(row => row.method), ['new', 'close']);
          const receipt = failed.events.findLast(event => event.kind === 'attempt.outcome');
          if (acquisition === 'replacement') assert.equal(receipt.controllerPriorRetired, true);
          if (close === 'ack') {
            assert.equal(receipt.controllerSetupReleased, true);
            assert.equal(next.assessment?.answer, acquisition === 'first' ? 'completed B' : 'completed C');
            assert.deepEqual(after.slice(before.length).map(row => row.method), ['initialize', 'new', 'set', 'prompt', 'close']);
          } else {
            assert.equal(receipt.controllerRecoveryBinding, false);
            assert.equal(next.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED');
            assert.equal(next.waiting?.reason.resource, 'controller_recovery_target_unavailable');
            assert.deepEqual(after, before);
          }
        }));
  }
}
