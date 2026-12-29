import assert from 'node:assert/strict';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createPromptReporter } from '../../src/adapters/prompt-diagnostics.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';

const peer = fileURLToPath(new URL('../fixtures/c36r9-acp-peer.js', import.meta.url));
const linux = {skip: process.platform !== 'linux', timeout: 15_000};

for (const method of ['resume', 'load']) {
  for (const origin of ['missing', 'local']) {
    test(`R13 ACP ${method} ${origin} tracks replacement after failed setup and close`, linux, () =>
      withOwnedRun('R13-acp-replacement-release', async cwd => {
        const {read, start} = await fixture(cwd, 'r13-' + method, undefined, true, origin);
        await using call = await start({controllerRestoreRequired: true});
        const result = await call.running;
        assert.equal(result.dispatchCertainty, 'not_sent');
        assert.equal(result.outcome.diagnostics[0].code, 'PROVIDER_START_FAILED');
        assert.equal(result.controllerRestoreResolved, true);
        assert.equal(result.controllerRestoreUnresolved, undefined);
        assert.deepEqual(JSON.parse(result.controllerRecoveryBinding), [cwd, 'B']);
        assert.deepEqual((await read()).filter(row => ['resume', 'load', 'new', 'close', 'prompt'].includes(row.method))
          .map(row => [row.method, row.sessionId]),
        [[method, 'A'], ...(origin === 'local' ? [['close', 'A']] : []), ['new', 'B'], ['close', 'B']]);
      }));
  }
}

test('R13 ACP tracks first new session after failed setup and close', linux, () =>
  withOwnedRun('R13-acp-first-release', async cwd => {
    const {read, start} = await fixture(cwd, 'r13-resume', undefined, true, 'missing');
    await using call = await start({controllerBinding: undefined});
    const result = await call.running;
    assert.equal(result.dispatchCertainty, 'not_sent');
    assert.equal(result.outcome.diagnostics[0].code, 'PROVIDER_START_FAILED');
    assert.deepEqual(JSON.parse(result.controllerRecoveryBinding), [cwd, 'B']);
    assert.deepEqual((await read()).filter(row => ['new', 'close', 'prompt'].includes(row.method))
      .map(row => [row.method, row.sessionId]), [['new', 'B'], ['close', 'B']]);
  }));

for (const method of ['resume', 'load']) {
  for (const [variant, expected] of [['missing', 'B'], ['missing-b', 'C'], ['busy-b', null], ['no-method-b', null]]) {
    test(`R13 ACP ${method} recovery ${variant} requires positive ownership`, linux, t =>
      withOwnedRun('R13-acp-recovery', async cwd => {
        const {read, start} = await fixture(cwd, 'r13-' + method, undefined, true, variant);
        await using first = await start({controllerRestoreRequired:true});
        const failed = await first.running;
        await first.close();
        assert.ok(failed.controllerRecoveryBinding);
        await using next = await start({controllerBinding:failed.controllerRecoveryBinding, controllerRestoreRequired:true});
        const result = await next.running;
        await next.close();
        const wire = (await read()).filter(row => ['resume', 'load', 'new', 'close', 'prompt'].includes(row.method));
        t.diagnostic(JSON.stringify(wire));
        assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => row.sessionId), expected ? [expected] : []);
        assert.equal(result.dispatchCertainty, expected ? 'sent' : 'not_sent');
        assert.equal(wire.filter(row => row.method === 'new').length, variant === 'missing-b' ? 2 : 1);
        assert.equal(wire.filter(row => row.method === method && row.sessionId === 'A').length, 1);
      }));
  }
}

test('R13 ACP records confirmed replacement release after failed setup', linux, () =>
  withOwnedRun('R13-acp-confirmed-release', async cwd => {
    const {start} = await fixture(cwd, 'r13-resume', undefined, true, 'ack');
    await using call = await start({controllerRestoreRequired:true});
    const result = await call.running;
    assert.equal(result.controllerRestoreResolved, true);
    assert.equal(result.controllerSetupReleased, true);
    assert.equal(result.controllerRecoveryBinding, undefined);
  }));

for (const method of ['resume', 'load']) {
  test(`R13 ACP Stop during replacement setup retains recovery for ${method}`, linux, t =>
    withOwnedRun('R13-acp-stop-recovery', async cwd => {
      const {read, start} = await fixture(cwd, 'r13-' + method, undefined, true, 'stop-b');
      await using first = await start({controllerRestoreRequired:true});
      const deadline = performance.now() + 4000;
      while (!(await read()).some(row => row.method === 'set' && row.sessionId === 'B')) {
        assert.ok(performance.now() < deadline);
        await delay(10);
      }
      first.controller.abort('user');
      const stopped = await first.running;
      await first.close();
      assert.equal(stopped.dispatchCertainty, 'not_sent');
      assert.equal(stopped.outcome.diagnostics[0].code, 'CANCELLED');
      assert.equal(stopped.controllerRestoreResolved, true);
      assert.ok(stopped.controllerRecoveryBinding);
      await using next = await start({controllerBinding:stopped.controllerRecoveryBinding, controllerRestoreRequired:true});
      assert.equal((await next.running).dispatchCertainty, 'sent');
      await next.close();
      const wire = (await read()).filter(row => ['resume', 'load', 'new', 'close', 'prompt'].includes(row.method));
      t.diagnostic(JSON.stringify(wire));
      assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => row.sessionId), ['B']);
      assert.equal(wire.filter(row => row.method === 'new').length, 1);
    }));
}

for (const method of ['resume', 'load']) {
  for (const close of ['refuse', 'ack']) {
    test(`R12 ACP ${method} records acquired A after model error and ${close} close`, linux, () =>
      withOwnedRun('R12-acp-setup-close', async cwd => {
        const {read, start} = await fixture(cwd, 'r12-' + method, undefined, true, close);
        await using call = await start({controllerRestoreRequired: true});
        const result = await call.running;
        assert.equal(result.dispatchCertainty, 'not_sent');
        assert.equal(result.outcome.diagnostics[0].code, 'PROVIDER_START_FAILED');
        assert.equal(result.controllerRestoreUnresolved, close === 'refuse' ? true : undefined);
        if (close === 'ack') assert.equal(result.controllerRestoreResolved, true);
        assert.deepEqual((await read()).map(row => row.method), ['initialize', method, 'set', 'close']);
      }));
  }
  for (const [variant, code, resolved] of [
    ['local', 'CAPABILITY_UNAVAILABLE', false], ['auth', 'PERMISSION_DENIED', false],
    ['cancel', 'CANCELLED', false], ['wrong', 'PROVIDER_START_FAILED', false],
    ['disconnect', 'PROVIDER_START_FAILED', false], ['timeout', 'PROVIDER_START_FAILED', false],
    ['missing', 'PROVIDER_START_FAILED', true],
  ]) {
    test(`R12 ACP ${method} ordinary inherited A with ${variant}`, linux, () =>
      withOwnedRun('R12-acp-ordinary-close', async cwd => {
        const {read, start} = await fixture(cwd, 'r12-' + method, undefined, true, variant);
        await using call = await start();
        const result = await call.running;
        assert.equal(result.dispatchCertainty, 'not_sent');
        assert.equal(result.outcome.diagnostics[0].code, code);
        assert.equal(result.controllerRestoreUnresolved, resolved ? undefined : true);
        assert.equal(result.controllerRestoreResolved, resolved ? true : undefined);
        assert.equal(result.controllerUntransferredFrom, undefined);
        const wire = await read();
        assert.equal(wire.filter(row => row.method === method).length, 1);
        assert.deepEqual(wire.filter(row => ['new', 'prompt', 'close'].includes(row.method)).map(row => [row.method, row.sessionId]), [['close', 'A']]);
      }));
  }
}

test('R11 ACP preserves the primary initialization failure with a required restore', linux, () =>
  withOwnedRun('R11-acp-init-failure', async cwd => {
    const {read, start} = await fixture(cwd, 'store-busy', undefined, true, 'initialize-disconnect');
    // The third SDK process reaches initialize and disconnects before restore.
    const initialized = JSON.stringify({method: 'initialize'}) + '\n';
    await appendFile(join(cwd, 'wire.jsonl'), initialized.repeat(2));
    await using call = await start({controllerRestoreRequired: true});
    const result = await call.running;
    assert.equal(result.outcome.diagnostics[0].code, 'PROVIDER_START_FAILED');
    assert.equal(result.dispatchCertainty, 'not_sent');
    const rows = await read();
    assert.equal(rows.filter(row => row.method === 'initialize').length, 3);
    assert.deepEqual(rows.filter(row => ['new', 'resume', 'prompt', 'close', 'cancel'].includes(row.method)), []);
  }));

async function fixture(cwd, scenario, promptReporter, seeded = true, variant) {
  const trace = join(cwd, 'wire.jsonl');
  await writeFile(trace, seeded ? JSON.stringify({method: 'new', sessionId: 'A'}) + '\n' : '');
  const provider = createAcpProvider({providerId: 'fixture', promptReporter, configuration: {
    mcpBridge: scenario === 'isolate', launch: {command: process.execPath, args: [peer, trace, scenario, ...(variant ? [variant] : [])]},
    ...['settings', 'reroute-approval', 'old-approval', 'old-collaboration', 'reject-approval'].includes(scenario) && {featureBindings: {
      collaborationMode: {kind:'configOption', id:'collaboration'},
      approvalMode: {kind:'configOption', id:'approval', optionType:'boolean'},
    }},
  }});
  const read = async () => (await readFile(trace, 'utf8')).trim().split('\n').slice(seeded ? 1 : 0).filter(Boolean).map(JSON.parse);
  async function start(overrides = {}) {
    const controller = new AbortController();
    const profile = {profileId: 'selected', providerId: 'fixture', model: 'second'};
    const observations = [];
    const phases = [];
    const permissions = [];
    const handle = await provider.open(profile, controller.signal);
    const running = provider.invoke(handle, {
      kind: 'controller', operationId: 'operation', attemptId: 'attempt', actionId: 'controller',
      profile, workspaceContext: {cwd}, objective: 'new requested turn', instructions: [], context: [],
      userConstraints: [], authorityRef: 'grant', timeoutMs: null, signal: controller.signal,
      controllerBinding: JSON.stringify([cwd, 'A']),
      userStopped: () => controller.signal.reason === 'user',
      prepareContext(discovery, session) { phases.push(['prepare', session, discovery]); return []; },
      controllerReady(session) { phases.push(['ready', session]); },
      permissions: {async request(request) { permissions.push(request); return {kind: 'selected', option: 'yes'}; }},
      ...(scenario === 'isolate' && {contextAccess: {list: async () => ({items: []})}}),
      ...overrides,
    }, item => { observations.push(item); return item.ref; });
    return {running, controller, observations, phases, permissions,
      close: () => provider.close(handle), [Symbol.asyncDispose]: () => provider.close(handle)};
  }
  return {read, start, releaseOwner: () => appendFile(trace, JSON.stringify({method: 'release-owner'}) + '\n')};
}

for (const method of ['resume', 'load']) {
  test('R10 ACP ' + method + ' refusal cannot close a session held by another client', linux, () =>
    withOwnedRun('R10-acp-busy', async cwd => {
      const {read, start, releaseOwner} = await fixture(cwd, 'owner-' + method, undefined, false);
      await using owner = await start({controllerBinding: undefined});
      const deadline = performance.now() + 4000;
      while (!(await read()).some(row => row.method === 'owner-active')) {
        assert.ok(performance.now() < deadline, 'first native client never acquired A');
        await delay(10);
      }
      await using contender = await start();
      const result = await contender.running;
      assert.deepEqual((await read()).slice(5).map(row => [row.method, row.sessionId]), [['initialize', undefined], [method, 'A']]);
      assert.equal(result.dispatchCertainty, 'not_sent');
      assert.equal(result.outcome.diagnostics[0].code, 'CONTROLLER_RESTORE_UNCONFIRMED');
      assert.deepEqual(contender.phases, []);
      assert.deepEqual(contender.permissions, []);
      assert.doesNotMatch(JSON.stringify(contender.observations), /historical tool/);
      assert.equal(await contender.close(), undefined);
      await releaseOwner();
      assert.equal((await owner.running).dispatchCertainty, 'sent');
      const released = await owner.close();
      await using next = await start({controllerBinding: released.controllerBinding});
      assert.equal((await next.running).dispatchCertainty, 'sent');
      await next.close();
      assert.deepEqual((await read()).filter(row => row.method === 'prompt').map(row => row.sessionId), ['A', 'A']);
    }));
}

const highEffort = {mode: 'selectable', level: 'high', nativeValue: 'high'};
for (const [method, stoppedScenario, selector] of [['resume', 'hold-model', 'selection'], ['load', 'hold-effort-load', 'effort']]) {
  test('R10 ACP Stop during setting an acquired session releases it for reuse after ' + method, linux, () =>
    withOwnedRun('R10-acp-stop-setting', async cwd => {
      const {read, start} = await fixture(cwd, stoppedScenario);
      await using call = await start({reasoning: highEffort});
      const deadline = performance.now() + 4000;
      while (!(await read()).some(row => row.method === 'set' && row.configId === selector)) {
        assert.ok(performance.now() < deadline, 'fixture never reached configuration');
        await delay(10);
      }
      call.controller.abort('user');
      const result = await call.running;
      assert.equal(result.dispatchCertainty, 'not_sent');
      assert.equal(result.outcome.diagnostics[0].code, 'CANCELLED');
      assert.deepEqual(call.phases, []);
      assert.deepEqual((await read()).filter(row => row.method !== 'set').map(row => row.method), ['initialize', method, 'close']);
      assert.deepEqual(await call.close(), {controllerBinding: JSON.stringify([cwd, 'A'])});
    }));
}

for (const [method, scenario] of [['resume', 'old-effort'], ['load', 'old-effort-load'], ['resume', 'effort-low-only']]) {
  test('R10 ACP tries one fresh session when only restored A lacks high effort in ' + scenario, linux, () =>
    withOwnedRun('R10-acp-effort', async cwd => {
      const {read, start} = await fixture(cwd, scenario);
      await using call = await start({reasoning: highEffort});
      assert.equal((await call.running).dispatchCertainty, 'sent');
      const receipt = await call.close();
      assert.deepEqual(call.phases, [['prepare', 'new', undefined], ['ready', 'new']]);
      assert.deepEqual(JSON.parse(receipt.controllerBinding), [cwd, 'B']);
      await using next = await start({reasoning: highEffort, controllerBinding: receipt.controllerBinding});
      assert.equal((await next.running).dispatchCertainty, 'sent');
      assert.deepEqual(next.phases, [['prepare', 'resumed', undefined], ['ready', 'resumed']]);
      await next.close();
      const wire = await read();
      assert.deepEqual(wire.filter(row => [method, 'close', 'new', 'prompt'].includes(row.method)).map(row => [row.method, row.sessionId]),
        [[method, 'A'], ['close', 'A'], ['new', 'B'], ['prompt', 'B'], ['close', 'B'], [method, 'B'], ['prompt', 'B'], ['close', 'B']]);
      assert.deepEqual(wire.filter(row => row.method === 'prompt').map(row => [row.model, row.effort]), [['second', 'high'], ['second', 'high']]);
    }));
}

for (const [scenario, expected] of [['hold-new-setting', 'B'], ['close-missing-stop', undefined]]) {
  test('R10 ACP Stop retains only an acquired session with a confirmed close in ' + scenario, linux, () =>
    withOwnedRun('R10-acp-stop-transfer', async cwd => {
      const {read, start} = await fixture(cwd, scenario);
      await using call = await start();
      const deadline = performance.now() + 4000;
      while (!(await read()).some(row => row.method === 'set')) {
        assert.ok(performance.now() < deadline, 'fixture never reached configuration');
        await delay(10);
      }
      call.controller.abort('user');
      assert.equal((await call.running).dispatchCertainty, 'not_sent');
      assert.deepEqual(await call.close(), expected ? {controllerBinding: JSON.stringify([cwd, expected])} : undefined);
      assert.deepEqual((await read()).filter(row => ['new', 'close', 'cancel', 'prompt'].includes(row.method))
        .map(row => [row.method, row.sessionId]), expected ? [['new', 'B'], ['close', 'B']] : [['close', 'A']]);
    }));
}

for (const [scenario, expected, method] of [
  ['resume', 'resumed', 'resume'], ['only-load', 'resumed', 'load'], ['unavailable-load', 'resumed', 'load'],
  ['none', 'new', 'new'], ['no-close', 'new', 'new'], ['unavailable', 'new', 'new'], ['missing', 'new', 'new'],
  ['old-model', 'new', 'new'], ['close-missing', 'new', 'new'],
]) {
  test('R9 ACP confirms the selected model and preparation after ' + scenario, linux, () =>
    withOwnedRun('R9-acp', async cwd => {
      const {read, start} = await fixture(cwd, scenario);
      await using call = await start();
      const result = await call.running;
      assert.equal(result.dispatchCertainty, 'sent', JSON.stringify(call.observations));
      const receipt = await call.close();
      const wire = await read();
      const id = expected === 'new' ? 'B' : 'A';
      assert.deepEqual(wire.filter(row => row.method === 'prompt'), [{method: 'prompt', sessionId: id, model: 'second', effort: 'low'}]);
      assert.ok(wire.some(row => row.method === method && row.sessionId === id));
      if (expected === 'new' && !['none', 'no-close', 'unavailable', 'missing'].includes(scenario)) {
        assert.deepEqual(wire.slice(1, 4).map(row => [row.method, row.sessionId]), [['resume', 'A'], ['close', 'A'], ['new', 'B']]);
      }
      assert.deepEqual(call.phases, [['prepare', expected, undefined], ['ready', expected]]);
      assert.ok(!JSON.stringify(call.observations).includes('historical tool'));
      assert.deepEqual(call.permissions, []);
      if (['none', 'no-close', 'unavailable'].includes(scenario)) assert.equal(receipt, undefined);
      else assert.deepEqual(JSON.parse(receipt.controllerBinding), [cwd, id]);
      if (scenario === 'missing') {
        await using next = await start({controllerBinding: receipt.controllerBinding});
        assert.equal((await next.running).dispatchCertainty, 'sent');
        assert.deepEqual(next.phases, [['prepare', 'resumed', undefined], ['ready', 'resumed']]);
        await next.close();
        assert.deepEqual((await read()).filter(row => row.method === 'resume').map(row => row.sessionId), ['A', 'B']);
      }
    }));
}

for (const scenario of ['resource', 'wrong-id', 'auth', 'global', 'busy', 'new-fails', 'close-refused',
  'close-resource', 'close-wrong-session', 'close-unscoped', 'close-disconnect', 'close-mixed',
  'disconnect-resume', 'ignore-model', 'reject-model', 'reroute-model', 'no-effort', 'ignore-effort',
  'scoped-invalid', 'scoped-internal', 'scoped-unknown', 'other-reason', 'other-busy-id', 'unscoped-busy',
  'mixed-resource', 'mixed-busy', 'wrong-success-id']) {
  test('R9 ACP denies unproven preparation after ' + scenario, linux, () =>
    withOwnedRun('R9-acp-refusal', async cwd => {
      const {read, start} = await fixture(cwd, scenario);
      await using call = await start({reasoning: {mode: 'selectable', level: 'high', nativeValue: 'high'}});
      const result = await call.running;
      assert.equal(result.dispatchCertainty, 'not_sent');
      assert.equal(result.outcome.effect, 'none');
      assert.deepEqual(call.phases, []);
      assert.equal(await call.close(), undefined);
      const wire = await read();
      assert.ok(!wire.some(row => row.method === 'prompt'));
      assert.equal(wire.filter(row => row.method === 'new').length, ['new-fails', 'no-effort'].includes(scenario) ? 1 : 0);
      if (scenario.startsWith('close-')) {
        assert.deepEqual(wire.map(row => row.method), ['initialize', 'resume', 'close']);
      }
      if (['resource', 'wrong-id', 'auth', 'global', 'busy', 'disconnect-resume', 'scoped-invalid', 'scoped-internal',
        'scoped-unknown', 'other-reason', 'other-busy-id', 'unscoped-busy', 'mixed-resource', 'mixed-busy',
        'wrong-success-id'].includes(scenario)) {
        assert.deepEqual(wire.map(row => row.method), ['initialize', 'resume']);
      }
      if (['no-effort', 'ignore-effort'].includes(scenario)) {
        assert.equal(result.reasoningUnavailable, 'session_option_unavailable');
        assert.ok(call.observations.some(item => item.value?.cause ===
          (scenario === 'no-effort' ? 'native_selector_missing' : 'native_value_not_confirmed')));
      }
      if (['auth', 'new-fails'].includes(scenario)) assert.equal(result.outcome.diagnostics[0].code, 'PERMISSION_DENIED');
    }));
}

for (const scenario of ['old-approval', 'old-collaboration', 'reject-approval']) {
  test('R10 ACP distinguishes local selector absence from authorization in ' + scenario, linux, () =>
    withOwnedRun('R10-acp-settings', async cwd => {
      const {read, start} = await fixture(cwd, scenario);
      await using call = await start({
        approvalMode: {id: 'review', nativeValue: true},
        collaborationMode: {id: 'plan', nativeValue: 'plan'},
        reasoning: {mode: 'selectable', level: 'high', nativeValue: 'high'},
      });
      const outcome = await call.running;
      await call.close();
      const wire = (await read()).filter(row => row.method !== 'set');
      if (scenario === 'reject-approval') {
        assert.equal(outcome.outcome.diagnostics[0].code, 'PERMISSION_DENIED');
        assert.deepEqual(wire.map(row => row.method), ['initialize', 'resume', 'close']);
      } else {
        assert.equal(outcome.dispatchCertainty, 'sent');
        assert.deepEqual(wire.map(row => [row.method, row.sessionId]), [
          ['initialize', undefined], ['resume', 'A'], ['close', 'A'], ['new', 'B'], ['prompt', 'B'], ['close', 'B'],
        ]);
        assert.deepEqual(wire[4], {method: 'prompt', sessionId: 'B', model: 'second', effort: 'high',
          collaboration: 'plan', approval: true});
      }
    }));
}

test('R9 ACP preserves B when load exists and resume becomes available on the next connection', linux, () =>
  withOwnedRun('R9-acp-regained-resume', async cwd => {
    const {read, start} = await fixture(cwd, 'regained-resume');
    await using first = await start();
    assert.equal((await first.running).dispatchCertainty, 'sent');
    const receipt = await first.close();
    assert.deepEqual(JSON.parse(receipt.controllerBinding), [cwd, 'B']);
    await using next = await start({controllerBinding: receipt.controllerBinding});
    assert.equal((await next.running).dispatchCertainty, 'sent');
    await next.close();
    assert.deepEqual((await read()).filter(row => ['resume','load','new','prompt'].includes(row.method))
      .map(row => [row.method, row.sessionId]),
    [['resume','A'], ['load','A'], ['new','B'], ['prompt','B'], ['resume','B'], ['prompt','B']]);
  }));

test('R9 ACP awaits the native reply when the readiness publisher throws', linux, () =>
  withOwnedRun('R9-acp-ready-observer', async cwd => {
    const {read, start} = await fixture(cwd, 'resume');
    let publications = 0;
    await using call = await start({
      controllerReady() {
        return () => {
          publications++;
          throw new Error('readiness observer failed');
        };
      },
    });
    const result = await call.running;
    assert.equal(publications, 1);
    assert.equal(result.dispatchCertainty, 'sent');
    assert.equal(result.outcome.terminal, 'completed');
    const receipt = await call.close();
    assert.deepEqual(JSON.parse(receipt.controllerBinding), [cwd, 'A']);
    assert.deepEqual((await read()).map(row => row.method), ['initialize', 'resume', 'set', 'prompt', 'close']);
  }));

test('R9 ACP keeps an uncertain sent prompt to one transmission', linux, () =>
  withOwnedRun('R9-acp-sent', async cwd => {
    const {read, start} = await fixture(cwd, 'disconnect-prompt');
    await using call = await start();
    const result = await call.running;
    assert.equal(result.dispatchCertainty, 'unknown');
    assert.equal(result.outcome.effect, 'unknown');
    assert.deepEqual(call.phases, [['prepare', 'resumed', undefined], ['ready', 'resumed']]);
    assert.deepEqual((await read()).map(row => row.method), ['initialize', 'resume', 'set', 'prompt']);
    assert.equal(await call.close(), undefined);
  }));

test('R9 ACP verifies the final dispatch refusal after preparing once', linux, () =>
  withOwnedRun('R9-acp-admission', async cwd => {
    const {read, start} = await fixture(cwd, 'resume');
    let prepared = 0;
    await using call = await start({
      dispatchRefusal: () => prepared ? 'REVOKED' : undefined,
      prepareContext() { prepared++; return []; },
    });
    const result = await call.running;
    assert.equal(prepared, 1);
    assert.deepEqual(call.phases, []);
    assert.equal(result.dispatchCertainty, 'not_sent');
    assert.equal(result.outcome.diagnostics[0].code, 'REVOKED');
    assert.ok(!(await read()).some(row => row.method === 'prompt'));
  }));

for (const [scenario, stage] of [['hold-resume', 'resume'], ['hold-load', 'load'], ['hold-model', 'set'], ['hold-close', 'close'],
  ['hold-new', 'new'], ['hold-prompt', 'prompt']]) {
  test('R9 ACP Stop during ' + stage + ' cannot trigger fallback', linux, () =>
    withOwnedRun('R9-acp-stop', async cwd => {
      const {read, start} = await fixture(cwd, scenario);
      await using call = await start();
      const deadline = performance.now() + 4000;
      while (!(await read()).some(row => row.method === stage)) {
        assert.ok(performance.now() < deadline, 'fixture never reached ' + stage);
        await delay(10);
      }
      call.controller.abort('user');
      const result = await call.running;
      await call.close();
      const wire = await read();
      assert.equal(wire.filter(row => row.method === 'new').length, stage === 'new' ? 1 : 0);
      assert.equal(wire.filter(row => row.method === 'prompt').length, stage === 'prompt' ? 1 : 0);
      assert.equal(result.outcome.diagnostics[0].code, 'CANCELLED');
    }));
}

test('R9 ACP fallback retires the exposed bridge and quarantines abandoned native events', linux, () =>
  withOwnedRun('R9-acp-isolation', async cwd => {
    const {read, start} = await fixture(cwd, 'isolate');
    await using call = await start();
    const result = await call.running;
    assert.equal(result.dispatchCertainty, 'sent', JSON.stringify(call.observations));
    assert.equal(result.output, 'current turn');
    assert.deepEqual((await read()).filter(row => row.method === 'prompt').map(row => row.sessionId), ['B']);
    const observations = JSON.stringify(call.observations);
    assert.match(observations, /current tool/);
    assert.doesNotMatch(observations, /abandoned tool/);
    assert.equal(call.permissions.length, 1);
    assert.equal(call.permissions[0].resource, 'acp-tool:["B","same-id"]');
  }));

test('R9 ACP closes the selected native session when context preparation throws', linux, () =>
  withOwnedRun('R9-acp-preparation-throws', async cwd => {
    const {read, start} = await fixture(cwd, 'missing');
    let preparations = 0;
    await using call = await start({prepareContext() { preparations++; throw Error('fixture preparation error'); }});
    const result = await call.running;
    assert.equal(preparations, 1);
    assert.deepEqual(call.phases, []);
    assert.equal(result.dispatchCertainty, 'not_sent');
    await call.close();
    assert.deepEqual((await read()).filter(row => ['new', 'close', 'prompt'].includes(row.method)).map(row => row.method),
      ['new', 'close']);
  }));

for (const scenario of ['settings', 'reroute-approval']) {
  test('R9 ACP requires final approval and collaboration proof in ' + scenario, linux, () =>
    withOwnedRun('R9-acp-explicit-settings', async cwd => {
      const {read, start} = await fixture(cwd, scenario);
      await using call = await start({
        approvalMode: {id: 'review', nativeValue: true},
        collaborationMode: {id: 'plan', nativeValue: 'plan'},
        reasoning: {mode: 'selectable', level: 'high', nativeValue: 'high'},
      });
      const result = await call.running;
      await call.close();
      const wire = await read();
      assert.deepEqual(wire.filter(row => row.method === 'set').map(row => row.configId),
        ['selection', 'collaboration', 'approval', 'effort']);
      const prompts = wire.filter(row => row.method === 'prompt');
      if (scenario === 'settings') {
        assert.equal(result.dispatchCertainty, 'sent');
        assert.deepEqual(prompts, [{method:'prompt', sessionId:'A', model:'second', effort:'high',
          collaboration:'plan', approval:true}]);
      } else {
        assert.equal(result.dispatchCertainty, 'not_sent');
        assert.equal(result.settingUnavailable.cause, 'native_value_changed');
        assert.deepEqual(prompts, []);
        assert.deepEqual(call.phases, []);
      }
    }));
}

test('R9 ACP keeps an independent Worker runnable during unconfirmed Controller release', linux, () =>
  withOwnedRun('R9-acp-independent-worker', async cwd => {
    const {read, start} = await fixture(cwd, 'hold-close');
    await using controller = await start();
    const deadline = performance.now() + 4000;
    while (!(await read()).some(row => row.method === 'close')) {
      assert.ok(performance.now() < deadline, 'fixture never reached Controller close');
      await delay(10);
    }
    await using worker = await start({kind:'delegate', operationId:'independent', attemptId:'worker',
      controllerReady: undefined, prepareContext: undefined});
    assert.equal((await worker.running).dispatchCertainty, 'sent');
    assert.equal((await controller.running).dispatchCertainty, 'not_sent');
    await worker.close();
    await controller.close();
    assert.deepEqual((await read()).filter(row => row.method === 'prompt').map(row => row.sessionId), ['B']);
  }));

test('R9 ACP replaces a disconnected process after receiving native release evidence', linux, () =>
  withOwnedRun('R9-acp-process-replacement', async cwd => {
    const boundary = new URL('../fixtures/c36r9-acp-release-boundary.js', import.meta.url).href;
    const hook = registerHooks({resolve(specifier, context, next) {
      if (specifier === '@agentclientprotocol/sdk' && context.parentURL?.endsWith('/adapters/acp/provider.js')) {
        return {shortCircuit: true, url: boundary};
      }
      return next(specifier, context);
    }});
    try {
      const {read, start} = await fixture(cwd, 'missing');
      await using call = await start();
      assert.equal((await call.running).dispatchCertainty, 'sent', JSON.stringify(call.observations));
      const receipt = await call.close();
      assert.deepEqual(call.phases, [['prepare', 'new', undefined], ['ready', 'new']]);
      assert.deepEqual(JSON.parse(receipt.controllerBinding), [cwd, 'B']);
      assert.deepEqual((await read()).map(row => row.method),
        ['initialize', 'resume', 'initialize', 'new', 'set', 'prompt', 'close']);
    } finally {
      hook.deregister();
    }
  }));

for (const refusal of ['REVOKED', 'DEADLINE_EXCEEDED', 'CANCELLED']) {
  test('R9 ACP checks admission after readiness validation: ' + refusal, linux, () =>
    withOwnedRun('R9-acp-ready-admission', async cwd => {
      const {read, start} = await fixture(cwd, 'resume');
      let ready = false;
      let published = false;
      await using call = await start({
        dispatchRefusal: () => ready ? refusal : undefined,
        controllerReady() {
          ready = true;
          return () => { published = true; };
        },
      });
      const result = await call.running;
      assert.ok(ready);
      assert.equal(result.dispatchCertainty, 'not_sent');
      assert.equal(result.outcome.effect, 'none');
      assert.equal(result.outcome.diagnostics[0]?.code, refusal);
      assert.equal(published, false);
      await call.close();
      assert.deepEqual((await read()).map(row => row.method), ['initialize', 'resume', 'set', 'close']);
    }));
}

test('R9 ACP keeps the original deadline at the final dispatch boundary', linux, () =>
  withOwnedRun('R9-acp-deadline', async cwd => {
    const diagnostics = [];
    let now = 10;
    const deadline = 11;
    const report = createPromptReporter({
      diagnostics: {emit: event => diagnostics.push(event.eventName), flush() {}},
      clock: {now: () => now}, ids: {newId: () => 'test-event'},
    });
    const {read, start} = await fixture(cwd, 'missing', (invocation, phase, details, prompt) => {
      if (phase === 'send_attempted') now = deadline;
      report(invocation, phase, details, prompt);
    });
    await using call = await start({
      dispatchRefusal: () => now >= deadline ? 'DEADLINE_EXCEEDED' : undefined,
    });
    const result = await call.running;
    assert.equal(result.dispatchCertainty, 'not_sent');
    assert.equal(result.outcome.diagnostics[0].code, 'DEADLINE_EXCEEDED');
    assert.ok(diagnostics.includes('adapter.prompt.prepared'));
    assert.ok(!diagnostics.includes('adapter.prompt.send_attempted'));
    assert.deepEqual(call.phases, [['prepare', 'new', undefined]]);
    await call.close();
    assert.deepEqual((await read()).filter(row => ['new', 'close', 'prompt'].includes(row.method)).map(row => row.method),
      ['new', 'close']);
    now = 10;
    await using control = await start({dispatchRefusal: () => undefined});
    assert.equal((await control.running).dispatchCertainty, 'sent');
    assert.equal(diagnostics.filter(event => event === 'adapter.prompt.send_attempted').length, 1);
  }));

test('R10 ACP a Stop at readiness suppresses prompt and releases configured A', linux, () =>
  withOwnedRun('R10-acp-stop-after-configuration', async cwd => {
    const {read, start} = await fixture(cwd, 'resume');
    let published = false;
    await using call = await start({reasoning: highEffort, controllerReady() {
      call.controller.abort('user');
      return () => { published = true; };
    }});
    const result = await call.running;
    assert.equal(result.dispatchCertainty, 'not_sent');
    assert.equal(result.outcome.diagnostics[0].code, 'CANCELLED');
    assert.equal(published, false);
    assert.deepEqual(await call.close(), {controllerBinding: JSON.stringify([cwd, 'A'])});
    assert.deepEqual((await read()).map(row => row.method), ['initialize', 'resume', 'set', 'set', 'close']);
  }));

test('R9 ACP propagates a write failure while the peer remains readable', linux, () =>
  withOwnedRun('R9-acp-half-open', async cwd => {
    const halfOpen = new URL('../fixtures/c36r9-acp-half-open.js', import.meta.url).href;
    const hook = registerHooks({resolve(specifier, context, next) {
      if (specifier === '@agentclientprotocol/sdk' && context.parentURL?.endsWith('/adapters/acp/provider.js')) {
        return {shortCircuit: true, url: halfOpen};
      }
      return next(specifier, context);
    }});
    try {
      const {read, start} = await fixture(cwd, 'resume');
      const deadline = AbortSignal.timeout(1200);
      await using call = await start({signal: deadline});
      const result = await call.running;
      assert.equal(deadline.aborted, false, 'write failure must settle before the invocation deadline');
      assert.equal(result.dispatchCertainty, 'not_sent');
      assert.equal(result.outcome.diagnostics[0].code, 'PROVIDER_START_FAILED');
      assert.deepEqual(call.phases, []);
      assert.deepEqual(await read(), []);
    } finally {
      hook.deregister();
    }
  }));
