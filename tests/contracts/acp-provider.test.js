import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { opaqueDetails } from '../fixtures/opaque-permission.js';
import { decode, jsonValue } from '../../src/core/decode.js';
import { access, mkdir, readFile, writeFile, readdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Readable, Writable } from 'node:stream';
import { agent, client, methods, ndJsonStream, PROTOCOL_VERSION, DEFAULT_MAX_MESSAGE_BYTES } from '@agentclientprotocol/sdk';
import { startCliProcess } from '../../src/adapters/cli/owned-process.js';
import { createAcpProvider, createAuthorityGrant, createPermissionBroker } from '../../src/main/index.js';
import { extractedContentKinds } from '../../src/adapters/acp/provider.js';
import { receiveProviderObservation } from '../../src/core/observation.js';
import { createAcpRelay } from '../../src/hosts/acp-relay.js';
import { createActivityStream } from '../../src/application/activity.js';
import { setup, final } from '../fixtures/application.js';
import { createCatalog } from '../../src/application/configuration/catalog.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { bindContextAccess } from '../../src/application/context-access.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { request } from '../fixtures/core.js';
import { decodeDecision } from '../../src/core/contracts.js';
import {controllerInstructions} from '../../src/application/controller-context.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { providerContract } from '../fixtures/provider-contract.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import {fragmentedCorrection,assertCorrectionIdentity} from '../fixtures/c28-r3.js';

const linux = { skip: process.platform !== 'linux', timeout: 12_000 };
const profile = { providerId: 'acp', profileId: 'primary', model: 'fixture' };
const script = fileURLToPath(new URL('../fixtures/acp-contract-agent.js', import.meta.url));

function provider(cwd, scenario, { nativeSettings, mcpBridge, controllerIntent, ...options } = {}) {
  return createAcpProvider({ providerId: 'acp', defaultCwd: cwd,
    configuration: { adapter: 'acp', launch: { command: process.execPath, args: [script, scenario ?? 'basic'] }, nativeSettings, mcpBridge, controllerIntent },
    ...options });
}

// Keep the exact prefix comparator exercised for clients that implement only
// the original observation callback. The normal Host path uses C36 retention.
function prefixCapture(endpoint) {
  return {...endpoint,invoke(handle,request,observe,activity){
    return endpoint.invoke(handle,{...request,captureObservation:undefined,evictObservationPayload:undefined},observe,activity);
  }};
}

const prefixProvider=(cwd,scenario,options)=>prefixCapture(provider(cwd,scenario,options));

const hasCaptureLoss=observations=>observations.some(item=>item.providerRef==='acp-output-limit' ||
  item.value?.kind==='native_capture_coverage');

async function ready(cwd, file) {
  const deadline = performance.now() + 4_000;
  while (performance.now() < deadline) {
    try { await access(join(cwd, file)); return; }
    catch (error) { if (error.code !== 'ENOENT') throw error; await sleep(10); }
  }
  assert.fail('fixture did not write ' + file);
}

providerContract('ACP ProviderPort', run => withOwnedRun('C08-contract', cwd => run({
  provider: provider(cwd), profile, workspaceContext: { cwd },
  ready: id => ready(cwd, id + '.ready'),
  release: id => writeFile(join(cwd, id + '.release'), ''),
  knownUsage: { inputTokens: null, outputTokens: null, cost: null },
})), linux);


test('ACP SDK intentional close preserves the exact reason through the subprocess stdout boundary', linux, () =>
  withOwnedRun('C12R10R-F0-close-identity', async cwd => {
    const owner = startCliProcess({
      command: process.execPath, args: [script, 'basic'], options: { cwd, env: process.env, shell: false },
    }, { timeoutMs: 5_000, signal: new AbortController().signal, onOutput() {} });
    const pipes = owner.pipes;
    assert.ok(pipes);
    const connection = client().connect(ndJsonStream(Writable.toWeb(pipes.stdin), Readable.toWeb(pipes.stdout)));
    try {
      await connection.agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      });
      const reason = new Error('ACP connection closed');
      const observed = Promise.withResolvers();
      pipes.stdout.once('error', observed.resolve);
      connection.close(reason);
      const result = await owner.finished;
      assert.equal(await Promise.race([observed.promise, Promise.resolve(undefined)]), reason);
      // No close reason is registered with this generic process owner: it must
      // still classify this error as I/O failure, even with the SDK's usual text.
      assert.equal(result.errors.stdout, 'IO_ERROR');
      assert.equal(result.reason, 'io_failed');
    } finally {
      connection.close();
      await owner.close();
    }
  }));

async function invoke(endpoint, overrides = {}, activity) {
  const signal = new AbortController().signal;
  const input = { attemptId: 'attempt-test', operationId: 'operation', actionId: 'action', kind: 'delegate',
    profile, objective: 'success', instructions: [], context: [], userConstraints: [], authorityRef: 'grant',
    timeoutMs: 5_000, signal, ...overrides };
  const handle = await endpoint.open(input.profile, signal);
  const observations = [];
  const completion = endpoint.invoke(handle, input, item => { observations.push(item); return item.ref; }, activity);
  return { handle, completion, observations, close: () => endpoint.close(handle), [Symbol.asyncDispose]: () => endpoint.close(handle) };
}

for (const [scenario, code, certainty] of [
  ['bad-version', 'PROTOCOL_ERROR', 'not_sent'],
  ['init-exit', 'PROVIDER_START_FAILED', 'not_sent'],
  ['disconnect', 'PROVIDER_DISCONNECTED', 'unknown'],
  ['ignore-model', 'CAPABILITY_UNAVAILABLE', 'not_sent'],
]) {
  test('ACP classifies ' + scenario, linux, () => withOwnedRun('C08-' + scenario, async cwd => {
    const endpoint = provider(cwd, scenario);
    const selected = scenario === 'ignore-model' ? { ...profile, model: 'other' } : profile;
    await using call = await invoke(endpoint, { profile: selected });
    const result = await call.completion;
    assert.equal(result.outcome.diagnostics[0]?.code, code);
    assert.equal(result.dispatchCertainty, certainty);
    assert.equal(result.outcome.effect, certainty === 'not_sent' ? 'none' : 'unknown');
    if (scenario === 'disconnect') {
      assert.ok(call.observations.some(item => item.value === 'progress attempt-test'));
      const process = call.observations.find(item => item.ref === 'acp-process');
      assert.equal(process.value.teardown, undefined);
      assert.equal(process.value.exitCode, 3);
      assert.equal(process.kind, 'agent_exit');
    }
  }));
}

test('ACP selects the exact model and closes the negotiated native session', linux, () =>
  withOwnedRun('C08-model', async cwd => {
    const endpoint = provider(cwd, 'selected-model');
    await using rejected = await invoke(endpoint, { profile: { ...profile, model: 'missing' } });
    assert.equal((await rejected.completion).outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
    await using call = await invoke(endpoint, { profile: { ...profile, model: 'other' } });
    assert.equal((await call.completion).output, 'other');
    await call.close();
    const fact = call.observations.find(item => item.ref === 'acp-process').value;
    assert.equal(fact.teardown, 'after_exchange');
    assert.equal(fact.errors.stdout, undefined);
    assert.equal(fact.reason, 'cancelled');
    assert.equal(fact.exitCode, null);
    assert.equal(fact.signal, 'SIGKILL');
    assert.equal(fact.cancelRequested, false);
    await access(join(cwd, 'closed'));
  }));

test('ACP ignores foreign and repeated tool updates and requires live image negotiation', linux, () =>
  withOwnedRun('C08-events', async cwd => {
    await using events = await invoke(provider(cwd, 'events'));
    assert.equal((await events.completion).output, 'result attempt-test');
    assert.equal(events.observations.filter(item => item.kind === 'provider_tool').length, 1);
    assert.ok(!events.observations.some(item => item.value === 'after terminal'));
    const options = { resolveAttachment: async () => ({ type: 'image', data: 'AA==', mimeType: 'image/png' }) };
    const input = { attachments: [{ ref: 'image', mediaType: 'image/png' }] };
    await using rejected = await invoke(provider(cwd, 'basic', options), input);
    assert.equal((await rejected.completion).outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
    await using image = await invoke(provider(cwd, 'image', options), input);
    assert.equal((await image.completion).output, 'image delivered');
  }));

test('ACP forwards tools only to an explicit bridge and passes attempt scope', linux, () =>
  withOwnedRun('C08-bridge', async cwd => {
    await using missing = await invoke(provider(cwd, 'bridge'));
    assert.equal((await missing.completion).output, '-32601');
    await using bridged = await invoke(provider(cwd, 'bridge', { bridge: {
      async 'fs/read_text_file'(params, scope) {
        assert.equal(params.path, '/test/file');
        assert.equal(scope.attemptId, 'attempt-test');
        assert.equal(scope.authorityRef, 'grant');
        return { content: 'external response' };
      },
    } }));
    assert.equal((await bridged.completion).output, 'external response');
  }));

test('ACP preserves permission choices and rejects unrecognized selections', linux, () =>
  withOwnedRun('C08-permissions', async cwd => {
    const requests = [];
    await using call = await invoke(provider(cwd, 'permission'), { permissions: {
      async request(input) {
        requests.push(input);
        return { kind: 'selected', option: ['deny', 'unknown', 'allow'][requests.length - 1] };
      },
    } });
    assert.deepEqual(JSON.parse((await call.completion).output), [
      { outcome: 'selected', optionId: 'deny' }, { outcome: 'cancelled' }, { outcome: 'selected', optionId: 'allow' },
    ]);
    assert.equal(new Set(requests.map(item => item.providerRequestId)).size, 3);
    assert.deepEqual(requests[0].options, [
      { id: 'allow', label: 'Allow always', kind: 'allow', scope: 'always' },
      { id: 'deny', label: 'Reject once', kind: 'deny', scope: 'once' },
    ]);
  }));

test('ACP cancels parallel permission requests and discards late approval', linux, () =>
  withOwnedRun('C08-permission-cancel', async cwd => {
    const endpoint = provider(cwd, 'pending-permission');
    const ready = Promise.withResolvers();
    const permission = Promise.withResolvers();
    let count = 0;
    await using call = await invoke(endpoint, { permissions: {
      request() { if (++count === 3) ready.resolve(); return permission.promise; },
    } });
    await Promise.race([ready.promise, call.completion.then(() => assert.fail('No pending permission requests'))]);
    await endpoint.cancel(call.handle, 'attempt-test');
    assert.equal((await call.completion).outcome.terminal, 'cancelled');
    permission.resolve({ kind: 'selected', option: 'allow' });
    await access(join(cwd, 'permissions-cancelled'));
  }));

test('ACP drives the existing Controller Decision path from streamed chunks', linux, () =>
  withOwnedRun('C08-controller', async cwd => {
    const { api } = setup({ provider: provider(cwd), profile });
    const state = await (await api.submit(request({ workspaceContext: { cwd } }))).completion;
    assert.equal(state.status, 'finished');
    assert.equal(state.assessment.answer, 'ACP Controller response');
    assert.equal(state.attempts.length, 1);
  }));

test('ACP bounds streamed text and rejects an unknown terminal', linux, () =>
  withOwnedRun('C08-output', async cwd => {
    for (const scenario of ['oversize', 'malformed']) {
      await using call = await invoke(provider(cwd, scenario));
      const result = await call.completion;
      assert.equal(result.outcome.diagnostics[0].code, scenario==='oversize'?'RESOURCE_LIMIT':'PROTOCOL_ERROR');
      assert.equal(result.output, undefined);
      assert.ok(call.observations.some(item => item.kind === 'model' && item.completeness === 'truncated'));
      if(scenario==='oversize'){
        const history=call.observations.find(item=>item.value?.reason==='accumulated_output_limit');
        const fact=call.observations.find(item=>item.value?.reason==='current_result_limit');
        assert.equal(history.kind,'host_transport');
        assert.equal(fact.kind,'host_transport');
        assert.equal(result.outcome.diagnostics[0].ref,fact.ref);
        assert.equal(call.observations.find(o=>o.ref==='acp-stop').value.resultTruncated,true);
      }
    }
  }));

test('ACP retains late observations without accepting a decision after cancellation', linux, () =>
  withOwnedRun('C08-late', async cwd => {
    const endpoint = provider(cwd, 'late-terminal');
    await using call = await invoke(endpoint, { objective: 'hold' });
    await ready(cwd, 'attempt-test.ready');
    await endpoint.cancel(call.handle, 'attempt-test');
    const result = await call.completion;
    assert.equal(result.outcome.terminal, 'unknown');
    assert.equal(result.output, undefined);
    assert.ok(call.observations.some(item => item.value === 'late result'));
    assert.ok(call.observations.some(item => item.value?.stopReason === 'end_turn' && item.value.cancelRequested));
    const fact = call.observations.find(item => item.ref === 'acp-process').value;
    assert.equal(fact.teardown, 'after_exchange');
    assert.equal(fact.errors.stdout, undefined);
    assert.equal(fact.cancelRequested, true);
  }));

test('ACP cleans up its process when cancellation receives no terminal response', linux, () =>
  withOwnedRun('C08-unresponsive', async cwd => {
    const endpoint = provider(cwd, 'ignore-cancel');
    await using call = await invoke(endpoint, { objective: 'hold' });
    await ready(cwd, 'attempt-test.ready');
    await endpoint.cancel(call.handle, 'attempt-test');
    const result = await call.completion;
    assert.equal(result.outcome.diagnostics[0].code, 'CANCELLED');
    assert.equal(result.dispatchCertainty, 'unknown');
    assert.ok(call.observations.some(item => item.value === 'progress attempt-test'));
    const fact = call.observations.find(item => item.ref === 'acp-process').value;
    assert.equal(fact.signal, 'SIGKILL');
    assert.equal(fact.exitCode, null);
    assert.equal(fact.teardown, 'cancellation_deadline');
    assert.equal(fact.reason, 'cancelled');
    assert.equal(fact.cancelRequested, true);
    assert.equal(fact.errors.stdout, undefined);
  }));

test('ACP records cancellation initiated by the agent', linux, () =>
  withOwnedRun('C08-agent-cancel', async cwd => {
    await using call = await invoke(provider(cwd, 'provider-cancel'));
    assert.equal((await call.completion).outcome.terminal, 'cancelled');
    assert.ok(call.observations.some(item => item.value?.stopReason === 'cancelled' && item.value.cancelRequested === false));
    const fact = call.observations.find(item => item.ref === 'acp-process').value;
    assert.equal(fact.teardown, 'after_exchange');
    assert.equal(fact.cancelRequested, false);
    assert.equal(fact.errors.stdout, undefined);
  }));

test('ACP forwards cancellation to an outstanding client tool', linux, () =>
  withOwnedRun('C08-tool-cancel', async cwd => {
    const entered = Promise.withResolvers();
    const stopped = Promise.withResolvers();
    const endpoint = provider(cwd, 'bridge-cancel', { bridge: {
      async 'fs/read_text_file'(_params, { signal }) {
        entered.resolve();
        await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        stopped.resolve();
        return { content: 'late response' };
      },
    } });
    await using call = await invoke(endpoint);
    await Promise.race([entered.promise, call.completion.then(() => assert.fail('Tool was not requested'))]);
    await endpoint.cancel(call.handle, 'attempt-test');
    await stopped.promise;
    assert.equal((await call.completion).outcome.terminal, 'cancelled');
  }));

test('ACP detaches from a pending permission decision when the transport exits', linux, () =>
  withOwnedRun('C08-permission-disconnect', async cwd => {
    const pending = Promise.withResolvers();
    let count = 0;
    await using call = await invoke(provider(cwd, 'permission-disconnect'), { permissions: {
      request() {
        if (++count === 3) void writeFile(join(cwd, 'permissions-ready'), '');
        return pending.promise;
      },
    } });
    const result = await call.completion;
    assert.equal(result.dispatchCertainty, 'unknown');
    assert.equal(result.outcome.diagnostics[0].code, 'PROVIDER_DISCONNECTED');
    assert.equal(count, 3);
    pending.resolve({ kind: 'selected', option: 'allow' });
  }));

test('ACP applies the trusted native mode and refuses a mode absent from negotiation', linux, () =>
  withOwnedRun('C08-mode', async cwd => {
    const settings = { nativeSettings: { mode: 'review' } };
    await using configured = await invoke(provider(cwd, 'mode', settings));
    assert.equal((await configured.completion).output, 'review');
    await using unsupported = await invoke(provider(cwd, 'basic', settings));
    assert.equal((await unsupported.completion).outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
  }));

test('ACP delivers resource links and negotiated embedded resources', linux, () =>
  withOwnedRun('C08-resources', async cwd => {
    const options = { resolveAttachment: async ({ ref }) => ref === 'link' ?
      { type: 'resource_link', uri: 'file:///fixture', name: 'link' } :
      { type: 'resource', resource: { uri: 'file:///fixture', text: 'resource' } } };
    const input = { attachments: [{ ref: 'link', mediaType: 'text/plain' }, { ref: 'embed', mediaType: 'text/plain' }] };
    await using rejected = await invoke(provider(cwd, 'basic', options), input);
    assert.equal((await rejected.completion).outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
    await using supported = await invoke(provider(cwd, 'resource', options), input);
    assert.equal((await supported.completion).output, 'resource_link,resource');
  }));

test('ACP Controller accepts anonymous Decision chunks after a tool call in one attempt', linux, () =>
  withOwnedRun('C08-anonymous-controller', async cwd => {
    const { api } = setup({ provider: provider(cwd, 'anonymous-controller'), profile, maxInvocations: 2 });
    const state = await (await api.submit(request({ workspaceContext: { cwd } }))).completion;
    assert.equal(state.status, 'finished');
    assert.equal(state.assessment.answer, 'ACP Controller response');
    assert.equal(state.attempts.length, 1);
  }));

test('ACP confirms the requested model after a mode changes the model and selector', linux, () =>
  withOwnedRun('C08-mode-reroutes', async cwd => {
    const settings = { nativeSettings: { mode: 'review' } };
    const prompted = join(cwd, 'prompt-model');
    await using refused = await invoke(provider(cwd, 'mode-model-unavailable', settings));
    const failure = await refused.completion;
    assert.equal(failure.dispatchCertainty, 'not_sent');
    assert.equal(failure.outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
    await assert.rejects(access(prompted), { code: 'ENOENT' });

    await using restored = await invoke(provider(cwd, 'mode-reroutes', settings));
    assert.equal((await restored.completion).outcome.terminal, 'completed');
    assert.equal(await readFile(prompted, 'utf8'), profile.model);
  }));

test('ACP delivers the proposed action to the trusted permission consumer', linux, () =>
  withOwnedRun('C08-permission-description', async cwd => {
    const delivered = [];
    let sequence = 0;
    const authority = createAuthorityGrant({ reference: 'grant', origin: 'user', profileIds: [profile.profileId] });
    const broker = createPermissionBroker({ authority, ids: { newId: () => 'permission-' + ++sequence },
      onRequest(request) {
        delivered.push(request);
        broker.respond({ requestId: request.requestId, attemptId: request.attemptId,
          providerRequestId: request.providerRequestId, optionId: 'deny' });
      },
    });
    const signal = new AbortController().signal;
    const permissions = broker.bind({ attemptId: 'attempt-test', authorityRef: 'grant', profileId: profile.profileId, signal });
    try {
      await using call = await invoke(provider(cwd, 'permission-description'), { permissions });
      assert.equal((await call.completion).output, 'permissions answered');
      assert.equal(delivered.length, 2);
      for (const entry of delivered) {
        assert.equal(entry.attemptId, 'attempt-test');
        assert.equal(entry.action.source, 'provider_reported');
        assert.equal(entry.action.title, 'Write project configuration');
        assert.equal(entry.action.kind, 'edit');
        assert.deepEqual(entry.action.locations.map(location => location.path), ['/project/config.json']);
        assert.ok(Object.isFrozen(entry.action.locations[0]));
        assert.deepEqual(permissionDetails(entry.action), {
          rawInput: { text: 'enabled' },
          content: [{ type: 'diff', path: '/project/config.json', oldText: 'disabled', newText: 'enabled' }],
        });
        assert.ok(Object.isFrozen(entry.action));
      }
    } finally {
      permissions.close();
    }
  }));

test('ACP startup failure links to bounded stderr and retains the process exit code', linux, () =>
  withOwnedRun('C08-stderr', async cwd => {
    await using call = await invoke(provider(cwd, 'init-stderr'));
    const result = await call.completion;
    const diagnostic = result.outcome.diagnostics[0];
    assert.equal(diagnostic.code, 'PROVIDER_START_FAILED');
    assert.equal(result.dispatchCertainty, 'not_sent');
    const stderr = call.observations.find(item => item.ref === diagnostic.ref);
    assert.equal(stderr.kind, 'provider_report');
    assert.equal(stderr.completeness, 'truncated');
    assert.ok(stderr.value.text.startsWith('Missing ACP fixture configuration'));
    assert.equal(Buffer.byteLength(stderr.value.text), 64 * 1024);
    assert.ok(stderr.value.receivedBytes > 64 * 1024);
    assert.ok(result.outcome.outputRefs.some(item => item.ref === diagnostic.ref));
    assert.ok(call.observations.some(item => item.kind === 'agent_exit' && item.exitCode === 9));
  }));

test('ACP startup failure links to the protocol error when stderr is empty', linux, () =>
  withOwnedRun('C08-rpc-error', async cwd => {
    await using call = await invoke(provider(cwd, 'init-rpc-error'));
    const result = await call.completion;
    const error = call.observations.find(item => item.ref === result.outcome.diagnostics[0].ref);
    assert.equal(error.kind, 'provider_report');
    assert.deepEqual(error.value, { code: -32000, message: 'ACP fixture initialization rejected' });
  }));

test('ACP requires negotiated HTTP for retrieval and reports unavailable when optional', linux, () =>
  withOwnedRun('C09-acp-mcp-unavailable', async cwd => {
    const endpoint = provider(cwd, 'mcp-unsupported', { mcpBridge: true });
    assert.equal((await endpoint.describe()).capabilities['context.retrieval'].support, 'unknown');
    const contextAccess = { list() { assert.fail('unnegotiated retrieval'); } };
    await using blocked = await invoke(endpoint, { contextAccess, requiredCapabilities: ['context.retrieval'] });
    const refused = await blocked.completion;
    assert.equal(refused.dispatchCertainty, 'not_sent');
    assert.equal(refused.outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
    await using ordinary = await invoke(endpoint, { contextAccess });
    assert.equal((await ordinary.completion).outcome.terminal, 'completed');
  }));

test('C11R.8 ACP uses negotiated thought_level for an isolated session and confirms it', linux, () =>
  withOwnedRun('C11R-acp-reasoning', async cwd => {
    const endpoint=provider(cwd,'reasoning-supported');
    await using selected=await invoke(endpoint,{reasoning:{
      mode:'selectable',level:'high',nativeValue:'high-native',selectionSource:'model',
    }});
    const result=await selected.completion;
    assert.equal(result.outcome.terminal,'completed');
    assert.equal(result.output,'high-native');
    assert.ok(selected.observations.some(item => item.ref === 'acp-reasoning-ack' &&
      item.value.status === 'config_option_confirmed' && item.value.level === 'high'));
    assert.equal(await readFile(join(cwd,'prompt-effort'),'utf8'),'high-native');
    await using native=await invoke(endpoint,{reasoning:{mode:'native'}});
    assert.equal((await native.completion).output,'low-native');
  }));

for (const [scenario, reason] of [
  ['reasoning-no-option','high-native'],
  ['reasoning-supported','undisclosed-native'],
  ['reasoning-ignored','high-native'],
  ['reasoning-reroutes','high-native'],
]) {
  test('C11R.8 ACP refuses nonconfirmed effort for '+scenario, linux, () =>
    withOwnedRun('C11R-acp-'+scenario, async cwd => {
      await using call=await invoke(provider(cwd,scenario),{reasoning:{
        mode:'selectable',level:'high',nativeValue:reason,selectionSource:'model',
      }});
      const result=await call.completion;
      assert.equal(result.dispatchCertainty,'not_sent');
      assert.equal(result.outcome.effect,'none');
      assert.equal(result.outcome.diagnostics[0].code,'CAPABILITY_UNAVAILABLE');
      await assert.rejects(access(join(cwd,'prompt-effort')),{code:'ENOENT'});
    }));
}

test('C11R review P1: ACP refusal carries specific pre-prompt reasoning cause', linux, () =>
  withOwnedRun('C11R-review-acp-refusal', async cwd => {
    const endpoint=provider(cwd,'reasoning-no-option');
    await using call=await invoke(endpoint,{reasoning:{
      mode:'selectable',level:'high',nativeValue:'high-native',selectionSource:'model',
    }});
    const result=await call.completion;
    assert.equal(result.outcome.diagnostics[0].code,'CAPABILITY_UNAVAILABLE');
    assert.equal(result.reasoningUnavailable,'session_option_unavailable');
    assert.equal(result.dispatchCertainty,'not_sent');
    assert.equal(result.outcome.effect,'none');
    await assert.rejects(access(join(cwd,'prompt-effort')),{code:'ENOENT'});
  }));

test('C12R.6.0 selected structured skill material crosses the actual ACP prompt boundary', linux, () =>
  withOwnedRun('C12R-acp-skills', async cwd => {
    await using call = await invoke(provider(cwd,'skill-delivery'), {
      skillInstructions:[{id:'checks',version:'v1',status:'complete',instructions:'Selected ACP skill'},
        {id:'partial',version:'v2',status:'truncated',instructions:'Partial'},
        {id:'missing',status:'unavailable',reason:'loader_unavailable'}],
    });
    const result = await call.completion;
    assert.equal(result.outcome.terminal,'completed');
    assert.equal(result.output,'skills delivered');
  }));

test('C12R.9 review P1: ACP Worker final message reaches Controller once without losing original refs', linux, () =>
  withOwnedRun('C12R9-acp-result', async cwd => {
    const endpoint = provider(cwd, 'c32-r1-worker');
    let turns = 0;
    let delivered;
    const fakeController = {
      async open() { return { sessionId: 'synthetic-controller' }; },
      async close() {},
      async invoke(session, invocation) {
        turns++;
        if (turns === 1) return {
          dispatchCertainty: 'sent',
          outcome: { schemaVersion: 1, attemptId: invocation.attemptId, terminal: 'completed', effect: 'none',
            diagnostics: [], outputRefs: [], usage: {inputTokens:null,outputTokens:null,cost:null} },
          output: {schemaVersion:1,decisionId:'start',operationId:invocation.operationId,
            contextCursor:invocation.context[1].value.contextCursor,additions:[{
              actionId:'worker',kind:'delegate',roleId:'acp-result-worker',profileId:'acp-worker',objective:'produce native output',
              expectedResult:'report',dependsOn:[],contextRefs:['finding:acp-selected'],
            }],cancellations:[],findings:[{findingId:'acp-selected',author:invocation.profile.profileId,claim:'Selected ACP knowledge',subject:'fixture',supports:[],uncertainties:[]},
              {findingId:'acp-private',author:invocation.profile.profileId,claim:'Unselected ACP knowledge',subject:'fixture',supports:[],uncertainties:[]}],
            waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}}};
        delivered=invocation.context.filter(item => typeof item.value === 'string' &&
          item.value.startsWith('result '));
        return {
          dispatchCertainty:'sent',
          outcome:{schemaVersion:1,attemptId:invocation.attemptId,terminal:'completed',effect:'none',
            diagnostics:[],outputRefs:[],usage:{inputTokens:null,outputTokens:null,cost:null}},
          output:{schemaVersion:1,decisionId:'complete',operationId:invocation.operationId,
            contextCursor:invocation.context[1].value.contextCursor,additions:[],cancellations:[],
            finalAssessment:{author:invocation.profile.profileId,overall:'complete',requirements:[],
              observationRefs:[],findingRefs:[],unresolvedQuestions:[],answer:'Completed'}},
        };
      },
    };
    const controller = {profileId:'primary',providerId:'synthetic-controller',model:'fixture'};
    const worker = {profileId:'acp-worker',providerId:'acp',model:'fixture'};
    const {api} = setup({profile:controller,provider:fakeController,
      authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',
        profileIds:['primary','acp-worker']}),
      extraCatalog:[{kind:'profile',value:worker}, {kind:'role',value:{id:'acp-result-worker',
        instructions:'Produce the fixture result.',preferredProfiles:['acp-worker']}}],maxInvocations:4,
      providerFor: profile => profile.profileId === 'acp-worker' ? endpoint : fakeController});
    const result=await (await api.submit(request())).completion;
    assert.equal(result.status,'finished');
    assert.equal(turns,2);
    const workerAttempt=result.attempts.find(attempt=>attempt.actionId==='worker');
    assert.ok(workerAttempt,JSON.stringify(result.events.filter(event=>event.kind==='action.rejected'||event.kind==='action.deferred')));
    assert.equal(workerAttempt.outcome?.terminal,'completed',JSON.stringify(workerAttempt));
    assert.equal(delivered.length,1,JSON.stringify({workerAttempt,modelObservations:result.events.flatMap(event=>
      event.kind==='attempt.outcome'&&event.outcome.attemptId===workerAttempt.attemptId
        ? (event.observations??[]).map(item=>({ref:item.ref,source:item.source,completeness:item.completeness,
          value:typeof item.value==='string'?item.value.slice(0,100):undefined})):[])}));
    const receipts=result.events.filter(event=>event.kind==='attempt.outcome' &&
      result.attempts.find(a=>a.attemptId===event.outcome.attemptId)?.actionId==='worker');
    assert.equal(receipts.length,1);
    assert.equal(receipts[0].observations.filter(item => item.value?.startsWith?.('result ')).length,1);
    assert.ok(!receipts[0].observations.some(item=>item.ref.startsWith('attempt-output:')));
    assert.ok(receipts[0].outcome.outputRefs.some(ref=>ref.ref===delivered[0].ref));
  }));

test('C12R.10 actual ACP prompt delivers the current Decision contract', linux, () =>
  withOwnedRun('C12R10-controller-contract', async cwd => {
    const { api } = setup({provider:provider(cwd,'controller-contract'),profile});
    const state = await (await api.submit(request({workspaceContext:{cwd}}))).completion;
    assert.equal(state.status,'finished');
    assert.equal(state.assessment.answer,'# Result\nПроверка 🧪\n{"value":1}');
    assert.equal(state.attempts.length,2);
    assert.equal(state.events.find(e=>e.kind==='controller.invalid_proposal').reason.expected,'valid JSON');
  }));

for (const mode of ['a', 'b', 'invalid', 'progress-b', 'only', 'prior-id', 'prior-anonymous', 'prior-empty']) {
  test('C12R.10R.5 ACP Decision-shaped tool output vs final ' + mode, linux, () =>
    withOwnedRun('C12R10R-acp-' + mode, async cwd => {
      const endpoint = provider(cwd, 'decision-tool-' + mode);
      const observed = Promise.withResolvers();
      const workerCalls = [];
      let firstAttempt;
      let firstReply;
      const wrapped = { ...endpoint, invoke(session, invocation, observe) {
        if (invocation.kind === 'delegate') workerCalls.push(invocation.actionId);
        else firstAttempt ??= invocation.attemptId;
        const watch = (item, ref) => {
          if (item.kind === 'provider_tool' && item.sourceId === 'decision-shaped-tool' &&
              item.value?.status === 'completed') observed.resolve({ item, ref });
          return ref;
        };
        return endpoint.invoke(session, {...invocation,
          captureObservation: (item, rotation) => watch(item, invocation.captureObservation(item, rotation)),
        }, item => watch(item, observe(item))).then(reply => {
          if (invocation.attemptId === firstAttempt) firstReply = reply;
          return reply;
        });
      } };
      const { api } = setup({ provider: wrapped, profile, maxInvocations: 3, extraCatalog:[{kind:'role',
        value:{id:'fixture-worker',instructions:'Produce the fixture result.',preferredProfiles:[profile.profileId]}}] });
      try {
        const handle = await api.submit(request({ workspaceContext: { cwd } }));
        const { item, ref } = await Promise.race([observed.promise, handle.completion.then(() =>
          assert.fail('Controller finished before the tool observation gate'))]);
        assert.ok(ref);
        const a = JSON.parse(JSON.parse(item.value.json).content[0].content.text);
        assert.equal(decodeDecision(a).kind, 'accepted');
        assert.equal(a.additions[0].actionId, 'worker-a');
        const before = await api.inspect(handle.operation.operationId);
        assert.equal(before.status, 'active');
        assert.equal(before.attempts.length, 1);
        assert.equal(before.attempts[0].attemptId, firstAttempt);
        assert.equal(before.attempts[0].status, 'dispatched');
        assert.equal(before.events.some(e => e.kind === 'controller.responded'), false);
        assert.deepEqual(workerCalls, []);
        await writeFile(join(cwd, firstAttempt + '.release'), '');
        const state = await handle.completion;
        assert.equal(state.status, 'finished');
        assert.equal(state.assessment.answer, 'Transport complete');
        const expected = ['invalid', 'only', 'prior-anonymous', 'prior-empty'].includes(mode) ? [] :
          [mode === 'a' || mode === 'prior-id' ? 'worker-a' : 'worker-b'];
        assert.deepEqual(workerCalls, expected);
        assert.deepEqual(state.events.flatMap(e => e.kind === 'controller.responded'
          ? e.admissions.filter(x => x.kind === 'accepted').map(x => x.action.actionId) : []), expected);
        assert.deepEqual(state.events.filter(e => e.kind === 'attempt.reserved' && e.actionId !== e.attemptId)
          .map(e => e.actionId), expected);
        const workers = state.attempts.filter(x => x.actionId !== x.attemptId);
        assert.deepEqual(workers.map(x => x.actionId), expected);
        assert.deepEqual(state.events.filter(e => e.kind === 'attempt.dispatched' &&
          workers.some(w => w.attemptId === e.attemptId)).map(e => e.attemptId), workers.map(w => w.attemptId));
        const receipt = state.events.find(e => e.kind === 'attempt.outcome' && e.outcome.attemptId === firstAttempt);
        assert.equal(receipt.outcome.terminal, 'completed');
        assert.equal(receipt.dispatchCertainty, 'sent');
        const processFact = receipt.observations.find(o => o.providerRef === 'acp-process').value;
        assert.equal(processFact.teardown, 'after_exchange');
        assert.equal(processFact.errors.stdout, undefined);
        assert.notEqual(processFact.reason, 'io_failed');
        const tool = receipt.observations.find(o => o.provenance?.kind === 'provider_tool' &&
          o.provenance.sourceId === 'decision-shaped-tool' && o.value.status === 'completed');
        assert.equal(tool.ref, ref);
        assert.equal(tool.source, 'provider_reported');
        assert.deepEqual(JSON.parse(JSON.parse(tool.value.json).content[0].content.text), a);
        assert.ok(receipt.outcome.outputRefs.some(x => x.ref === tool.ref));
        const prior = receipt.observations.find(o => o.provenance?.kind === 'model' && o.value === JSON.stringify(a) && o.provenance.sourceId !== 'final');
        if (['progress-b', 'prior-id', 'prior-anonymous', 'prior-empty'].includes(mode)) {
          assert.ok(prior);
          assert.equal(prior.source, 'model_claim');
          assert.notEqual(prior.ref, tool.ref);
          assert.ok(receipt.outcome.outputRefs.some(x => x.ref === prior.ref));
          if (mode !== 'prior-anonymous') assert.equal(prior.provenance.sourceId, 'progress');
        }
        const final = receipt.observations.find(o => o.provenance?.kind === 'model' && o.provenance.sourceId === 'final');
        const selected = mode === 'prior-id' ? prior : final;
        if (selected) {
          assert.equal(selected.source, 'model_claim');
          assert.notEqual(selected.ref, tool.ref);
          assert.ok(receipt.outcome.outputRefs.some(x => x.ref === selected.ref));
          assert.equal(firstReply.outputObservationRef, selected.ref);
          assert.equal(firstReply.outputObservationParsed,true);
        }
        const invalid = state.events.filter(e => e.kind === 'controller.invalid_proposal');
        assert.equal(invalid.length, expected.length ? 0 : 1);
        if (!expected.length) {
          assert.equal(firstReply.output, mode === 'invalid' ? 'not JSON' : '');
          assert.equal(firstReply.decisionTextError, 'invalid_json');
          if (mode === 'invalid') {
            assert.equal(final.value, 'not JSON');
            assert.deepEqual(invalid[0].result,{ref:final.ref,representation:'reported_text'});
          }
          else {
            assert.equal(final, undefined);
            assert.equal(firstReply.outputObservationRef, undefined);
            assert.equal(firstReply.outputObservationParsed,undefined);
          }
          assert.equal(invalid[0].reason.expected, 'valid JSON');
          assert.equal(invalid[0].attemptId, firstAttempt);
        } else {
          const submitted = JSON.parse(selected.value);
          const admitted = state.events.find(e => e.kind === 'controller.responded');
          assert.equal(admitted.attemptId, firstAttempt);
          assert.equal(admitted.decision.decisionId, submitted.decisionId);
          assert.equal(submitted.additions[0].actionId, expected[0]);
          assert.equal(mode === 'a' || mode === 'prior-id', submitted.decisionId === a.decisionId);
          if (mode === 'progress-b') assert.notEqual(prior.ref, selected.ref);
          assert.equal(workers[0].outcome.terminal, 'completed');
          const result = state.events.find(e => e.kind === 'attempt.outcome' && e.outcome.attemptId === workers[0].attemptId);
          assert.ok(result.observations.some(o => o.source === 'model_claim' && o.value === 'Native Worker ' + expected[0]));
        }
      } finally {
        if (firstAttempt) await writeFile(join(cwd, firstAttempt + '.release'), '');
        await api.close();
      }
    }));
}

test('C12R.10R ACP native subagent observation does not need bridge support or a Host Worker', linux, () =>
  withOwnedRun('C12R10R-native-subagent', async cwd => {
    const endpoint = provider(cwd, 'native-subagent-report');
    assert.equal((await endpoint.describe()).capabilities['tools.bridge'].support, 'unsupported');
    const { api } = setup({ provider: endpoint, profile, maxInvocations: 1 });
    try {
      const state = await (await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.status, 'finished');
      assert.equal(state.assessment.answer, 'Native subagent reported a result');
      assert.equal(state.attempts.length, 1);
      const receipt = state.events.find(e => e.kind === 'attempt.outcome');
      const tool = receipt.observations.find(o => o.provenance?.kind === 'provider_tool' &&
        o.provenance.sourceId === 'native-subagent' && o.value.status === 'completed');
      assert.equal(tool.source, 'provider_reported');
      assert.match(tool.value.json, /Native subagent reported a result/);
      assert.ok(receipt.outcome.outputRefs.some(ref => ref.ref === tool.ref));
      assert.ok(state.events.every(e => e.kind !== 'controller.responded' || e.admissions.length === 0));
    } finally { await api.close(); }
  }));

test('F1 actual ACP reasoning and process facts keep Host source across journal, ContextPort and reopen', linux, () =>
  withOwnedRun('C12R10R-F1-acp-provenance', async cwd => {
    const endpoint = provider(cwd, 'reasoning-supported');
    const controller = {profileId:'primary', providerId:'synthetic-controller', model:'fixture'};
    const catalog = createCatalog({schemaVersion:1, providers:{'synthetic-controller':{adapter:'fixture'}, acp:{adapter:'acp'}},
      features:{reasoningEffort:{workerEffort:{default:'high',options:[{id:'high',nativeValue:'high-native'}]}}},
      profiles:{primary:{provider:'synthetic-controller',model:'fixture'}, worker:{provider:'acp',model:'fixture',
        features:{reasoningEffort:'workerEffort'}}},roles:{'fixture-worker':{instructions:'Produce evidence.',
        preferredProfiles:['worker']}},controllerProfile:'primary'});
    await mkdir(join(cwd, 'state'));
    const store = createLocalStateStore(join(cwd, 'state'));
    await store.open();
    let turns = 0;
    const contextRefs = [];
    const fakeController = {
      async open() { return { sessionId: 'synthetic-controller' }; },
      async close() {},
      async invoke(_session, invocation) {
        if (++turns === 1) return final(invocation, {
          contextCursor: invocation.context[1].value.contextCursor, finalAssessment: undefined,
          additions: [{kind:'delegate',actionId:'worker',roleId:'fixture-worker',profileId:'worker',reasoningLevel:'high',
            objective:'Produce evidence',expectedResult:'Report',dependsOn:[],contextRefs:[]}],
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]},
        });
        const page = invocation.contextAccess.list();
        assert.equal(page.kind, 'available');
        for (const name of ['acp-reasoning-ack', 'acp-process']) {
          const entry = page.items.find(item => item.providerRef === name);
          assert.ok(entry, name);
          assert.equal(entry.source, 'host_observed');
          const detail = await invocation.contextAccess.fetch(entry.ref);
          assert.equal(detail.kind, 'available');
          assert.equal(detail.item.source, 'host_observed');
          assert.equal(detail.item.provenance.kind, 'host_transport');
          assert.equal(detail.item.provenance.exit, undefined);
          contextRefs.push(entry.ref);
        }
        return final(invocation, { contextCursor: invocation.context[1].value.contextCursor });
      },
    };
    const {api} = setup({profile:controller, provider:fakeController, catalog, store, maxInvocations:4,
      authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','worker']}),
      providerFor: selected => selected.profileId === 'worker' ? endpoint : fakeController});
    try {
      const state = await (await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.status, 'finished');
      assert.equal(turns, 2);
      const attempt = state.attempts.find(item => item.actionId === 'worker');
      assert.equal(attempt.outcome.terminal, 'completed');
      const receipt = state.events.find(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === attempt.attemptId);
      for (const ref of contextRefs) {
        const fact = receipt.observations.find(item => item.ref === ref);
        assert.equal(fact.source, 'host_observed');
        assert.equal(receipt.outcome.outputRefs.find(item => item.ref === ref).source, fact.source);
        assert.equal(receipt.outcome.outputRefs.find(item => item.ref === ref).kind, 'output');
      }
      assert.equal(contextRefs.length, 2);
      const process = receipt.observations.find(item => item.providerRef === 'acp-process');
      assert.equal(process.value.signal, 'SIGKILL');
      await store.close();
      await store.open();
      const reopened = await store.load(state.operationId);
      const durable = reopened.events.find(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === attempt.attemptId);
      // Snapshot decoding may materialize absent optional fields as undefined.
      assert.deepEqual(JSON.parse(JSON.stringify(durable)), JSON.parse(JSON.stringify(receipt)));
    } finally {
      await api.close();
      await store.close();
    }
  }));

test('F2/C20 ACP owner deadline retains classification and partial native evidence', linux, () =>
  withOwnedRun('C12R10R-F2-timeout', async cwd => {
    const stop=new AbortController();
    await using call = await invoke(provider(cwd, 'ignore-cancel'), {objective:'hold', timeoutMs:null,signal:stop.signal});
    await ready(cwd, 'attempt-test.ready');
    stop.abort('deadline');
    const result = await call.completion;
    assert.equal(result.outcome.diagnostics[0].code, 'DEADLINE_EXCEEDED');
    assert.equal(result.outcome.terminal, 'unknown');
    assert.equal(result.dispatchCertainty, 'unknown');
    assert.ok(call.observations.some(item => item.value === 'progress attempt-test'));
    const fact = call.observations.find(item => item.ref === 'acp-process').value;
    assert.equal(fact.reason, 'cancelled');
    assert.equal(fact.cancelRequested, true);
    assert.equal(fact.signal, 'SIGKILL');
    assert.equal(fact.exitCode, null);
  }));


test('C13 ACP native activity is delivered before terminal without changing result or observations', linux, () =>
  withOwnedRun('C13-acp-activity', async cwd => {
    const endpoint = provider(cwd, 'native-activity');
    const observed = [], ready = Promise.withResolvers();
    await using live = await invoke(endpoint, {}, event => {
      observed.push(event);
      if (observed.length === 4) ready.resolve();
      if (event.kind === 'tool') { event.payload.status = 'corrupt'; throw Error('consumer'); }
    });
    await Promise.race([ready.promise, live.completion.then(() => assert.fail('activity was not live'))]);
    assert.deepEqual(observed.map(x => [x.kind, x.nativeKind, x.nativeId]), [
      ['reasoning', 'agent_thought_chunk', undefined], ['plan', 'plan', undefined],
      ['tool', 'tool_call', 'shared'], ['tool', 'tool_call_update', 'shared'],
    ]);
    await writeFile(join(cwd, 'attempt-test.release'), '');
    const result = await live.completion;
    assert.equal(result.output, 'native result');
    assert.equal(observed.length, 4);
    await using baseline = await invoke(endpoint);
    const baselineResult = await baseline.completion;
    await Promise.all([live.close(),baseline.close()]);
    assert.deepEqual(result, baselineResult);
    assert.deepEqual(live.observations, baseline.observations);
  }));


test('C27 ACP SDK delivers the negotiated collision-safe Intent example', linux, () =>
  withOwnedRun('C27-acp-alias', async cwd => {
    const endpoint=provider(cwd,'c27-alias',{mcpBridge:true,controllerIntent:'prefer_mcp'});
    const externalTools={
      list:()=>['submit_decision','role_orchestrator_submit_decision'].map(id=>({
        id,description:'External '+id,effect:'read',inputSchema:{type:'object'},
      })),
      async call(){return {status:'completed',effect:'none',output:'external'};},
    };
    await using call=await invoke(endpoint,{kind:'controller',instructions:controllerInstructions,externalTools,workspaceContext:{cwd}});
    const result=await call.completion;
    assert.equal(result.outcome.terminal,'completed',JSON.stringify(result));
    assert.equal(result.controllerDeclaration?.kind,'intent');
    assert.deepEqual(result.controllerDeclaration.value,{
      additions:[],cancellations:[],acceptedActionIds:undefined,waitPolicy:undefined,
      clarification:undefined,nextController:undefined,
      finalAssessment:{overall:'complete',requirements:[],observationRefs:[],findingRefs:[],
        unresolvedQuestions:[],answer:'Example answer'},findings:undefined,
    });
  }));

for(const controllerIntent of ['prefer_mcp','text'])test(controllerIntent==='prefer_mcp'
  ? 'C18.3 ACP native text fallback works without HTTP MCP negotiation'
  : 'C32-R1 ACP configured text delivery carries the same literal instructions', linux, () =>
  withOwnedRun('C18-acp-intent-'+controllerIntent, async cwd => {
    const endpoint=provider(cwd,'c18-text',{mcpBridge:true,controllerIntent});
    const {api}=setup({provider:endpoint,profile,maxInvocations:1});
    const literal='Literal author (your profileId),\nSet the assessment author to your profileId. 🧪';
    try{
      const state=await (await api.submit(request({workspaceContext:{cwd},text:literal,userConstraints:[literal,literal]}))).completion;
      assert.equal(state.status,'finished');
      assert.equal(state.assessment.answer,'C18 text fallback');
      assert.equal(state.assessment.author,'primary');
      assert.equal(state.attempts.length,1);
      assert.equal(state.events.filter(x=>x.kind==='controller.responded').length,1);
      assert.equal(state.events.filter(x=>x.kind==='controller.invalid_proposal').length,0);
    }finally{await api.close();}
  }));

test('C18.4 ACP MCP tool finality, correction and continuing native tools in one real SDK turn', linux, () =>
  withOwnedRun('C18-acp-intent-mcp', async cwd => {
    const endpoint=provider(cwd,'c18-mcp',{mcpBridge:true,controllerIntent:'prefer_mcp'});
    const {api}=setup({provider:endpoint,profile,maxInvocations:1});
    try{
      const task=await api.submit(request({workspaceContext:{cwd}}));
      try{
        await ready(cwd,'c32-r1-proposal.ready');
        const pending=await api.inspect(task.operation.operationId);
        assert.equal(pending.attempts.length,1);
        assert.ok(!pending.events.some(e=>e.kind==='controller.responded'));
        assert.ok(!pending.events.some(e=>e.findings?.some(f=>f.findingId==='acp-final')));
      }finally{await writeFile(join(cwd,'c32-r1-proposal.release'),'');}
      const state=await task.completion;
      assert.equal(state.status,'finished',JSON.stringify(state.events.slice(-4)));
      assert.equal(state.assessment.answer,'new candidate');
      assert.equal(state.assessment.author,'primary');
      assert.deepEqual(state.assessment.findingRefs,['finding:acp-final']);
      const responded=state.events.filter(x=>x.kind==='controller.responded');
      assert.equal(responded.length,1);
      assert.deepEqual(responded[0].decision.findings,[{findingId:'acp-final',author:'primary',claim:'Reusable ACP claim',subject:'fixture',supports:['request-1'],uncertainties:['Fixture uncertainty'],supersedes:undefined}]);
      assert.equal(state.attempts.length,1,'pending proposals must not dispatch Workers');
      assert.ok(!state.events.some(x=>x.kind==='action.admitted'));
      assert.equal(state.events.filter(x=>x.kind==='controller.invalid_proposal').length,0);
      const observations=state.events.flatMap(x=>x.observations??[]);
      const ordinary=observations.find(x=>x.value==='Ordinary native final text is not a JSON Decision');
      const declaration=observations.find(x=>x.value?.finalAssessment?.answer==='new candidate');
      assert.ok(ordinary);assert.ok(declaration);
      const receipt=state.events.find(x=>x.kind==='attempt.outcome');
      assert.equal(receipt.resultRef,ordinary.ref);
      assert.notEqual(receipt.resultRef,declaration.ref);
      assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
    }finally{await api.close();}
  }));

test('C18N.8 actual ACP SDK accepted native observation is discoverable in-turn and durable under same canonical ref',linux,()=>
  withOwnedRun('C18N-acp-live',async cwd=>{
    const endpoint=provider(cwd,'c18n-live',{mcpBridge:true,controllerIntent:'prefer_mcp'});
    const {api}=setup({provider:endpoint,profile,maxInvocations:1});
    try{
      const state=await (await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.status,'finished',JSON.stringify(state.events.slice(-4)));
      const answer='# Нативный результат\n\nПроверено: 🌍 `code`';
      assert.equal(state.assessment.answer,answer);
      assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,1);
      assert.equal(state.events.filter(e=>e.kind==='controller.invalid_proposal').length,0);
      assert.equal(state.attempts.length,1);
      const native=state.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[])
        .find(o=>o.provenance?.sourceId==='c18n-native-inspection'&&o.native?.status==='completed');
      assert.ok(native);
      assert.match(native.ref,/^evidence:[a-f0-9]{64}$/);
      assert.match(native.providerRef,/^transient-tool:[1-9]\d*$/);
      assert.equal(native.provenance.kind,'provider_tool');
      assert.equal(native.native.eventKind,'tool_call_update');
      assert.equal(native.native.kind,'read');
      assert.deepEqual(native.native.inheritedFields,['kind']);
      assert.equal(state.assessment.requirements[0].observationRefs[0],native.ref);
      assert.deepEqual(native.native.contentKinds,['content']);
      assert.equal(native.native.namespace,'native-fixture');
      const retained=state.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[]);
      for(const id of ['c35-echo-29','c35-echo-30','c35-same-name-external'])assert.ok(retained.some(o=>o.native?.nativeToolCallId===id));
      assert.ok(state.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[])
        .some(o=>o.provenance?.sourceId==='after-warning'),
        'native tools remain available after preflight warning');
    }finally{await api.close();}
  }));

// C35-R6.4: one native execute wrapper carrying several RO requests plus an
// independent action. Every reflected provider event is retained; direct port
// calls add no provider records. No heuristic attribution is applied.
async function assertSingleExecuteEffect(cwd){
  const effects=(await readFile(join(cwd,'c35r6-mixed-action.txt'),'utf8')).trimEnd().split('\n');
  assert.equal(effects.length,1,'expected exactly one independent effect');
  assert.equal(effects[0],'independent action');
}

for(const variant of ['', '-pure', '-double']){
  test('C35-R7.4 execute evidence and effects ' + (variant||'mixed'), { ...linux, timeout: 30000 }, () =>
    withOwnedRun('C35R7-execute', async cwd => {
      const endpoint=provider(cwd,'c35r6-mixed-execute'+variant,{mcpBridge:true,controllerIntent:'prefer_mcp'});
      const store=createOperationStateStore(join(cwd,'state'));
      await store.open();
      const {api}=setup({store,provider:endpoint,profile,maxInvocations:1});
      try{
        const state=await (await api.submit(request({workspaceContext:{cwd}}))).completion;
        assert.equal(state.status,'finished',JSON.stringify(state.events.slice(-4)));
        assert.equal(state.assessment.answer,'Mixed execute retained');
        const observations=state.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[]);
        const mirrored=observations.filter(o=>o.native?.nativeToolCallId==='c35r6-mixed-execute');
        assert.equal(mirrored.length,3);
        assert.deepEqual(mirrored.map(o=>o.native.status),['pending','in_progress','completed']);
        assert.ok(mirrored.every(o=>o.provenance.kind==='provider_tool'&&o.provenance.sourceId==='c35r6-mixed-execute'));
        assert.equal(new Set(mirrored.map(o=>o.ref)).size,3);
        const report=JSON.parse(await readFile(join(cwd,'c35r6-mixed-execute.json'),'utf8'));
        assert.deepEqual(report.portCalls,{evidence_list:8,evidence_fetch:2,submit_decision:1});
        assert.equal(report.providerEventNotifications.length,3);
        assert.deepEqual(report.uniqueSourceRefs,mirrored.map(o=>o.ref));
        assert.deepEqual(report.directoryTotals,{before:1,repeated:2,after:3,filtered:3});
        if(variant==='-double')await assert.rejects(assertSingleExecuteEffect(cwd),/exactly one independent effect/);
        else if(variant==='-pure')await assert.rejects(access(join(cwd,'c35r6-mixed-action.txt')),{code:'ENOENT'});
        else await assertSingleExecuteEffect(cwd);

        const saved=await store.load(state.operationId);
        const attemptId=saved.attempts[0].attemptId;
        const history=bindContextAccess({state:saved,store,maxBytes:65536,profileId:'primary',attemptId,isActive:()=>true});
        const query={attemptId,nativeToolCallId:'c35r6-mixed-execute',direction:'oldest',limit:1,previewBytes:64};
        const refs=[];
        let cursor=0;
        do{
          const page=history.list(cursor,query);
          assert.equal(page.kind,'available',page.reason);
          for(const row of page.items)refs.push(row.ref);
          cursor=page.nextCursor;
        }while(cursor);
        assert.deepEqual(refs,report.uniqueSourceRefs);
        for(const [index,ref] of refs.entries()){
          const item=await history.fetch(ref);
          assert.equal(item.kind,'available');
          assert.equal(item.item.completeness,'complete');
          assert.deepEqual(JSON.parse(item.item.value.json),report.providerEventNotifications[index]);
        }
      }finally{await api.close();await store.close();}
    }));
}

// C35-R5.3: optional contentKinds metadata. Malformed wire content reaches the
// adapter only as whatever the pinned SDK parser salvages, so this fixture
// sends raw NDJSON frames and asserts the original capture, not a repair.
test('C35-R5.3 ACP raw-wire malformed content publishes every update and derives contentKinds from the captured event', linux, () =>
  withOwnedRun('C35R5-metadata', async cwd => {
    await using call = await invoke(provider(cwd, 'c35r5-metadata'), { timeoutMs: null });
    const result = await call.completion;
    assert.equal(result.outcome.terminal, 'completed', JSON.stringify(result));
    assert.equal(result.dispatchCertainty, 'sent');
    assert.equal(result.output, 'metadata matrix complete');
    const pairs = call.observations.map((item, index) => ({ item, accepted: receiveProviderObservation(item, index + 1) }));
    for (const { item, accepted } of pairs) {
      assert.ok(accepted, 'receiver rejected ' + item.ref);
      assert.deepEqual(accepted.value, item.value, item.ref + ' changed the captured value');
      assert.equal(accepted.completeness, item.completeness, item.ref + ' changed capture completeness');
    }
    const tools = pairs.filter(({ item }) => item.kind === 'provider_tool').map(({ accepted }) => accepted);
    assert.equal(tools.length, 20);
    const byId = id => {
      const matches = tools.filter(item => item.provenance.sourceId === id);
      assert.equal(matches.length, 1, 'expected exactly one published update for ' + id);
      const item = matches[0];
      assert.ok(item.ref.startsWith('acp-update-'), id + ' was not published through the normal update path');
      assert.equal(item.completeness, 'complete', id);
      const captured = JSON.parse(item.value.json);
      assert.equal(item.native.eventKind, captured.sessionUpdate, id);
      assert.equal(item.native.nativeToolCallId, id);
      assert.equal(item.native.namespace, 'native-fixture', id);
      // No producer exists for this optional field; it must stay absent.
      assert.equal(item.native.capturedValueBytes, undefined, id);
      assert.equal(captured.toolCallId, id);
      assert.equal(item.value.type, captured.sessionUpdate);
      assert.equal(item.value.status, captured.status);
      return { item, captured };
    };
    const malformed = ['M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08', 'M09'];
    assert.equal(byId('M00-baseline').item.native.contentKinds, undefined);
    // The pinned parser salvages every malformed element; nothing is dropped.
    for (const id of ['M01', 'M03', 'M04', 'M05', 'M08']) {
      assert.deepEqual(byId(id).item.native.contentKinds, [], id);
      assert.deepEqual(byId(id).captured.content, [], id);
    }
    const missing = byId('M02');
    assert.equal(missing.item.native.contentKinds, undefined);
    assert.equal(Object.hasOwn(missing.captured, 'content'), false);
    // An admissible oversized array stays skipped; no partial list, no marker.
    const oversized = byId('M06');
    assert.equal(oversized.item.native.contentKinds, undefined);
    assert.equal(oversized.item.native.omittedFields, undefined);
    assert.equal(oversized.captured.content.length, 9);
    // Oversized strings stay in the original capture; only metadata is omitted.
    const large = byId('M07');
    assert.deepEqual(large.item.native.contentKinds, ['content']);
    assert.deepEqual(large.item.native.omittedFields, ['title']);
    assert.equal(large.item.native.title, undefined);
    assert.equal(large.captured.title.length, 1025);
    assert.equal(large.captured.content[0].content.text.length, 4096);
    assert.deepEqual(byId('M09').item.native.contentKinds, ['content']);
    const tags = byId('M10-valid-tags');
    assert.deepEqual(tags.item.native.contentKinds, [...new Set(tags.captured.content.map(entry => entry.type))]);
    assert.ok(['content', 'diff', 'terminal'].every(tag => tags.item.native.contentKinds.includes(tag)));
    for (const id of ['M00-baseline', ...malformed, 'M10-valid-tags']) {
      if (id !== 'M07') assert.equal(byId(id).item.native.omittedFields, undefined, id);
    }
    // A valid update immediately after each malformed one must still publish.
    for (const id of malformed) {
      const valid = byId(id + '-valid');
      assert.deepEqual(valid.item.native.contentKinds, ['content'], id);
      assert.equal(valid.captured.content[0].content.text, 'after-' + id);
    }
    const stop = pairs.find(({ item }) => item.ref === 'acp-stop').accepted;
    assert.equal(stop.completeness, 'complete');
    assert.equal(stop.value.stopReason, 'end_turn');
    assert.equal(stop.value.historyTruncated, false);
    assert.equal(stop.value.resultTruncated, false);
    assert.equal(stop.value.historyOmittedEvents, 0);
    assert.equal(call.observations.some(item => item.ref === 'acp-output-limit'), false);
    const final = pairs.find(({ item }) => item.ref === result.outputObservationRef).accepted;
    assert.equal(final.value, 'metadata matrix complete');
    assert.equal(final.completeness, 'complete');
  }));

test('C35-R5.3 ACP contentKinds extraction reads only bounded own data properties', () => {
  const tags = (count, type = 'content') => Array.from({ length: count }, () => ({ type }));
  assert.deepEqual(extractedContentKinds([]), []);
  assert.deepEqual(extractedContentKinds([{ type: 'content' }, { type: 'diff' }, { type: 'content' }]), ['content', 'diff']);
  assert.deepEqual(extractedContentKinds(tags(8)), ['content']);
  // Nonempty/128-unit bounds stay with the receiver, which names its own omission.
  assert.deepEqual(extractedContentKinds([{ type: '' }, { type: 'x'.repeat(129) }]), ['', 'x'.repeat(129)]);
  for (const content of [undefined, null, 'content', 7, { type: 'content' }, tags(9), [null], [undefined], [7], ['content'],
    [[{ type: 'content' }]], [{}], [{ type: 7 }], [{ type: null }], [{ type: {} }], [{ type: ['content'] }],
    [() => ({ type: 'content' })], [{ type: 'content' }, null], [Object.create({ type: 'content' })]]) {
    assert.equal(extractedContentKinds(content), undefined, JSON.stringify(content));
  }
  const sparse = [];
  sparse.length = 2;
  sparse[1] = { type: 'content' };
  assert.equal(extractedContentKinds(sparse), undefined);
  let invoked = 0;
  const accessorItem = { get type() { invoked++; return 'content'; } };
  const accessorIndex = [];
  Object.defineProperty(accessorIndex, 0, { get() { invoked++; return { type: 'content' }; }, enumerable: true });
  assert.equal(extractedContentKinds([accessorItem]), undefined);
  assert.equal(extractedContentKinds(accessorIndex), undefined);
  assert.equal(invoked, 0, 'no getter may be invoked');
});

// C18R.0 RED: capture of ordinary ACP updates is not a proof of MCP
// submission incompleteness. Preserve the independent truncation evidence.
for(const [scenario,valid] of [
  ['c18-overflow-valid',true],['c18-overflow-missing',false],
  ['c18-overflow-refusal',false],['c18-overflow-cancelled',false],
  ['c18-overflow-text',false],
]){
  test('C18R.1 ACP capture overflow and decision finality: '+scenario, {...linux,timeout:15000},()=> 
    withOwnedRun('C18R-'+scenario, async cwd=>{
      const endpoint=provider(cwd,scenario,{mcpBridge:true,controllerIntent:'prefer_mcp'});
      const {api}=setup({provider:endpoint,profile,maxInvocations:1});
      try {
        const state=await (await api.submit(request({workspaceContext:{cwd}}))).completion;
        const receipts=state.events.filter(e=>e.kind==='controller.responded');
        assert.equal(receipts.length,valid?1:0);
        if(valid){
          assert.equal(state.assessment.answer,'capture independent');
          assert.equal(state.status,'finished');
        }
        const observed=state.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[]);
        assert.ok(hasCaptureLoss(observed));
        assert.ok(observed.some(o=>o.value?.truncated===true&&o.value?.stopReason));
        assert.equal(observed.some(o=>o.value==='ordinary native final message'&&o.completeness==='complete'),
          ['c18-overflow-valid','c18-overflow-missing'].includes(scenario));
      }finally{await api.close();}
    }));
}

test('C18R.5 complete near-limit UTF-8 MCP Decision passes real ACP SDK and existing admission', {...linux,timeout:20000},() =>
  withOwnedRun('C18R-acp-large',async cwd=>{
    const endpoint=provider(cwd,'c18-large',{mcpBridge:true,controllerIntent:'prefer_mcp'});
    const {api}=setup({provider:endpoint,profile,maxInvocations:1});
    try{
      const state=await (await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.status,'finished');
      assert.equal(state.assessment.answer,'界'.repeat(650_000));
      assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,1);
      const observations=state.events.flatMap(e=>e.kind==='attempt.outcome'?e.observations??[]:[]);
      assert.ok(observations.some(o=>o.value?.finalAssessment?.answer===state.assessment.answer));
    }finally{await api.close();}
  }));

for(const scenario of ['c20-silent-initialize','c20-silent-session-new']){
  test('C20 ACP cancellation during '+scenario+' with no execution timer', {...linux,timeout:5000},()=>
    withOwnedRun(scenario,async cwd=>{
      const stop=new AbortController();
      await using call=await invoke(provider(cwd,scenario),{timeoutMs:null,signal:stop.signal});
      await ready(cwd,'c20-setup.ready');
      stop.abort('user');
      const result=await call.completion;
      assert.equal(result.dispatchCertainty,'not_sent');
      assert.equal(result.outcome.diagnostics[0].code,'CANCELLED');
      assert.equal(result.outcome.effect,'none');
      const fact=call.observations.find(item=>item.ref==='acp-process').value;
      assert.equal(fact.cancelRequested,true);
      assert.equal(fact.signal,'SIGKILL');
    }));
}

for(const mode of ['intent-mcp','intent-text','legacy']){
  test('C20 no deadline: ACP late final after accumulated capture, '+mode,{...linux,timeout:15000},()=>
    withOwnedRun('C20-overflow-'+mode,async cwd=>{
      const endpoint=provider(cwd,'c20-overflow-'+mode,{mcpBridge:true,
        controllerIntent:mode==='legacy'?undefined:'prefer_mcp'});
      const {api}=setup({provider:endpoint,profile,maxInvocations:1,invocationTimeoutMs:null});
      try{
        const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
        const observations=state.events.flatMap(e=>e.observations??[]);
        assert.ok(hasCaptureLoss(observations));
        assert.ok(observations.some(o=>o.value?.truncated===true&&o.value?.stopReason==='end_turn'));
        assert.equal(state.status,'finished');
        assert.equal(state.assessment.answer,'late final after capture');
        assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,1);
        const native=observations.find(o=>o.provenance?.sourceId==='native-last'&&o.completeness==='complete');
        assert.ok(native);
        assert.equal(native.source,'model_claim');
        assert.match(native.ref,/^evidence:[a-f0-9]{64}$/);
        assert.equal(mode==='intent-mcp'?native.value:JSON.parse(native.value).finalAssessment.answer,'late final after capture');
      }finally{await api.close();}
    }));
}
test('C20-R: ACP Worker late final survives history overflow',{...linux,timeout:15000},()=>
  withOwnedRun('C20-overflow-worker',async cwd=>{
    const endpoint=provider(cwd,'c20-overflow-worker');
    await using call=await invoke(endpoint,{timeoutMs:null});
    const result=await call.completion;
    assert.equal(result.outcome.terminal,'completed');
    assert.equal(result.output,'late final after capture');
    assert.ok(call.observations.some(o=>o.ref==='acp-output-limit'));
    const native=call.observations.find(o=>o.ref===result.outputObservationRef);
    assert.equal(native?.value,result.output);
    assert.equal(native?.completeness,'complete');
    assert.equal(native?.sourceId,'native-last');
  }));

test('C36.1 ACP FIFO preserves canonical addresses, published bodies and independent final results',linux,()=>
  withOwnedRun('C36-hybrid',async cwd=>{
    const endpoint=provider(cwd,'c36-hybrid-capture',{mcpBridge:true,controllerIntent:'text'});
    const {api,store}=setup({provider:endpoint,profile,maxInvocations:2,invocationTimeoutMs:null});
    try{
      const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.status,'finished',JSON.stringify(state.events.flatMap(event=>event.observations??[]).filter(item=>item.providerRef==='acp-error')));
      assert.equal(state.assessment.answer,'Independent final result');
      const saved=state.events.flatMap(event=>event.observations??[]);
      const old=saved.find(item=>item.native?.nativeToolCallId==='old');
      const published=saved.filter(item=>item.native?.nativeToolCallId==='published');
      assert.equal(published.length,1);
      assert.equal(published[0].completeness,'complete');
      assert.equal(old.captureState,'evicted');
      assert.equal(old.value,undefined);
      const coverage=saved.find(item=>item.value?.kind==='native_capture_coverage');
      assert.equal(coverage.value.observedToolUpdates,163);
      assert.equal(coverage.value.observedTerminalUpdates,163);
      assert.ok(coverage.value.evictedUpdates>0);
      assert.equal(coverage.value.uncapturedPayloads,1);
      const access=bindContextAccess({state,store,maxBytes:1024*1024,
        profileId:'primary',attemptId:state.attempts[0].attemptId,isActive:()=>true});
      assert.deepEqual(await access.fetch(old.ref),{kind:'unavailable',reason:'evicted'});
      const continued=await(await api.resume(state.operationId,{requestId:'c36-hybrid-next',text:'Continue.',
        workspaceContext:{cwd}})).completion;
      assert.equal(continued.assessment?.answer,'Coverage delivered');
    }finally{await api.close();}
  }));

for (const accepted of [false,true]) {
  test('C36R3-T14 ACP capture changes the FIFO only on receiver acceptance: '+accepted,linux,()=>
    withOwnedRun('C36R3-capture',async cwd=>{
      const scenario = accepted ? 'c36r3-valid-capture' : 'c36r3-rejected-capture';
      const {api}=setup({provider:provider(cwd,scenario,{controllerIntent:'text'}),
        profile,maxInvocations:1,invocationTimeoutMs:null});
      try {
        const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
        assert.equal(state.assessment?.answer,'Independent result');
        const saved=state.events.flatMap(event=>event.observations??[]);
        const original=saved.find(item=>item.native?.nativeToolCallId==='known-large');
        assert.ok(original);
        if (accepted) {
          assert.equal(original.captureState,'evicted');
          assert.ok(saved.find(item=>item.native?.nativeToolCallId==='accepted-large')?.value);
        } else {
          assert.ok(original.value?.json.includes('x'.repeat(500000)), 'Earlier accepted payload was lost');
        }
        const coverage=saved.find(item=>item.value?.kind==='native_capture_coverage').value;
        assert.equal(coverage.observedToolUpdates,2);
        assert.equal(coverage.evictedUpdates,accepted?1:0);
        assert.equal(coverage.omittedDescriptors,accepted?0:1);
      } finally {await api.close();}
    }));
}

test('C36R4 ACP retains tool observations when the descriptor rotation hook is absent',linux,()=>
  withOwnedRun('C36R4-capture-prefix-fallback',async cwd=>{
    const endpoint = provider(cwd,'c36r3-valid-capture',{controllerIntent:'text'});
    const wrapped = {...endpoint, invoke(session, invocation, observe, activity) {
      return endpoint.invoke(session,{...invocation,evictObservationDescriptor:undefined},observe,activity);
    }};
    const {api} = setup({provider:wrapped,profile,maxInvocations:1,invocationTimeoutMs:null});
    try {
      const state = await (await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.assessment?.answer,'Independent result');
      const saved = state.events.flatMap(event=>event.observations??[]);
      assert.ok(saved.find(item=>item.native?.nativeToolCallId==='known-large')?.value?.json.includes('x'.repeat(500000)));
      assert.ok(saved.find(item=>item.native?.nativeToolCallId==='accepted-large')?.value?.json);
    } finally {await api.close();}
  }));

test('C36R4-T15 ACP deadline after FIFO planning preserves the accepted payload',linux,()=>
  withOwnedRun('C36R4-capture-deadline',async cwd=>{
    let now = 0;
    let reachedBarrier = false;
    const endpoint = provider(cwd,'c36r3-valid-capture',{controllerIntent:'text'});
    const wrapped = {...endpoint, invoke(session, invocation, observe, activity) {
      return endpoint.invoke(session,{...invocation,evictObservationPayload(ref, checkOnly) {
        const eligible = invocation.evictObservationPayload(ref, checkOnly);
        if (checkOnly && eligible) {
          reachedBarrier = true;
          now = 1000;
        }
        return eligible;
      }},observe,activity);
    }};
    const {api} = setup({provider:wrapped,profile,maxInvocations:1,now:()=>now,invocationTimeoutMs:1000});
    try {
      const state = await (await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.ok(reachedBarrier);
      const saved = state.events.flatMap(event=>event.observations??[]);
      assert.ok(saved.find(item=>item.native?.nativeToolCallId==='known-large')?.value?.json.includes('x'.repeat(500000)));
      assert.equal(saved.some(item=>item.native?.nativeToolCallId==='accepted-large'),false);
      const capture = saved.find(item=>item.value?.kind==='native_capture_coverage')?.value;
      assert.equal(capture?.evictedUpdates,0);
      assert.equal(capture?.omittedDescriptors,1);
    } finally {await api.close();}
  }));

test('C36R2 F04 ACP impossible bodies preserve the protected FIFO window',linux,()=>
  withOwnedRun('C36R2-capture',async cwd=>{
    const endpoint=provider(cwd,'c36r2-protected-window',{mcpBridge:true,controllerIntent:'text'});
    const {api}=setup({provider:endpoint,profile,maxInvocations:1,invocationTimeoutMs:null});
    try {
      const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
      const saved=state.events.flatMap(event=>event.observations??[]);
      assert.equal(state.assessment?.answer,'Protected window preserved',
        await readFile(join(cwd,'protected-window-error.txt'),'utf8').catch(()=>
          JSON.stringify(saved.filter(item=>item.providerRef==='acp-error'))));
      const anchor=saved.find(item=>item.native?.nativeToolCallId==='protected');
      assert.equal(saved.filter(item=>item.ref===anchor.ref).length,1);
      assert.ok(anchor.value.json.includes('x'.repeat(500000)));
      assert.equal(saved.some(item=>item.value!==undefined&&item.native?.nativeToolCallId?.startsWith('cannot-fit-')),false);
      const coverage=saved.find(item=>item.value?.kind==='native_capture_coverage').value;
      assert.equal(coverage.observedToolUpdates,740);
      assert.ok(coverage.retainedPayloadBytes>500000);
      assert.ok(coverage.omittedDescriptors>0);
    } finally {await api.close();}
  }));

for (const mode of ['anonymous','many','permission','window']) {
  test('C36-R1 ACP SDK capture '+mode,linux,()=>withOwnedRun('C36R1-'+mode,async cwd=>{
    const authority=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:[profile.profileId]});
    const delivered=[];
    const permissions=createPermissionBroker({authority,ids:{newId:()=>'permission-'+delivered.length},
      onRequest(request){
        delivered.push(request);
        permissions.respond({requestId:request.requestId,attemptId:request.attemptId,
          providerRequestId:request.providerRequestId,optionId:'deny'});
      }});
    const {api}=setup({provider:provider(cwd,'c36r1-capture-'+mode,{controllerIntent:'text'}),
      profile,authority,permissions,maxInvocations:1,invocationTimeoutMs:null});
    try {
      const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
      const saved=state.events.flatMap(event=>event.observations??[]);
      assert.equal(state.assessment?.answer,'Independent final 🧪');
      assert.equal(state.events.filter(event=>event.kind==='controller.responded').length,1);
      assert.equal(saved.find(item=>item.providerRef==='acp-stop')?.value.resultTruncated,false);
      if (mode==='permission') {
        assert.equal(delivered.length,1);
        const {title,kind,locations}=delivered[0].action;
        assert.deepEqual({title,kind,locations},{title:'Title 1',kind:'read',locations:[{path:'/project/source.js',line:7}]});
      }
      if (mode==='window') {
        assert.equal(saved.filter(item=>item.native?.eventKind==='tool_call').at(-1)?.native?.nativeToolCallId,'399');
      }
    } finally { await api.close(); }
  }));
}

const c20rAnswer='# Result\nПроверка 🧪\n{"value":"a\\b"}';
for(const mode of ['mid-message','new-id','anonymous','oversized','anonymous-too-large','anonymous-identity-limit']){
  test('C20-R native result identity and completeness: '+mode,{...linux,timeout:15000},()=>
    withOwnedRun('C20R-'+mode,async cwd=>{
      const endpoint=prefixProvider(cwd,'c20r-'+mode,{controllerIntent:'text'});
      const {api}=setup({provider:endpoint,profile,maxInvocations:1,invocationTimeoutMs:null});
      try{
        const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
        const obs=state.events.flatMap(e=>e.observations??[]);
        const stop=obs.find(o=>o.providerRef==='acp-stop')?.value;
        assert.equal(stop?.historyTruncated,true);
        const valid=['mid-message','new-id','anonymous'].includes(mode);
        assert.equal(stop?.resultTruncated,!valid);
        assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,valid?1:0);
        if(valid){
          assert.equal(state.status,'finished');
          assert.equal(state.assessment.answer,c20rAnswer);
          const native=obs.find(o=>o.providerRef==='acp-current-result');
          assert.equal(native.completeness,'complete');
          assert.equal(native.source,'model_claim');
          assert.equal(JSON.parse(native.value).finalAssessment.answer,c20rAnswer);
          assert.equal(obs.filter(o=>o.providerRef==='acp-current-result').length,1);
        }else{
          assert.equal(state.attempts[0].outcome.diagnostics[0].code,'RESOURCE_LIMIT');
          assert.ok(obs.some(o=>o.providerRef===(mode==='anonymous-identity-limit'?'acp-result-boundary-limit':'acp-result-limit')));
          assert.ok(!obs.some(o=>o.providerRef==='acp-current-result'&&o.completeness==='complete'));
        }
      }finally{await api.close();}
    }));
}
const captureLimit=1024*1024;
for(const mode of ['limit-exact','limit-multibyte','limit-over']){
  test('C35-R6.2 ACP capture boundary: '+mode,{...linux,timeout:30000},()=>
    withOwnedRun('C35R6-'+mode,async cwd=>{
      const endpoint=prefixProvider(cwd,'c20r-'+mode,{controllerIntent:'text'});
      const {api}=setup({provider:endpoint,profile,maxInvocations:1,invocationTimeoutMs:null});
      try{
        const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
        const obs=state.events.flatMap(e=>e.observations??[]);
        const stop=obs.find(o=>o.providerRef==='acp-stop')?.value;
        assert.equal(state.status,'finished');
        assert.equal(state.assessment.answer,c20rAnswer);
        // The complete native result is independent of the history boundary.
        assert.equal(stop.resultTruncated,false);
        assert.equal(stop.historyBytes,captureLimit);
        assert.equal(obs.filter(o=>o.providerRef==='acp-output-limit').length,mode==='limit-over'?1:0);
        if(mode==='limit-over'){
          assert.equal(stop.historyTruncated,true);
          assert.equal(stop.historyOmittedEvents,3);
          assert.equal(obs.find(o=>o.providerRef==='acp-output-limit').value.acceptedBytes,captureLimit);
        }else{
          assert.equal(stop.historyTruncated,false);
          assert.equal(stop.historyOmittedEvents,0);
        }
        // Every retained history observation stays a complete JSON frame.
        const updates=obs.filter(o=>o.providerRef?.startsWith('acp-update-'));
        assert.ok(updates.length>0);
        for(const update of updates)assert.deepEqual(JSON.parse(update.value.json).sessionUpdate,'tool_call');
      }finally{await api.close();}
    }));
}
for(const mode of ['result-exact','result-over']){
  test('C35-R6.2 ACP current-result boundary: '+mode,{...linux,timeout:30000},()=>
    withOwnedRun('C35R6-'+mode,async cwd=>{
      const endpoint=prefixProvider(cwd,'c20r-'+mode,{controllerIntent:'text'});
      const {api}=setup({provider:endpoint,profile,maxInvocations:1,invocationTimeoutMs:null});
      try{
        const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
        const obs=state.events.flatMap(e=>e.observations??[]);
        const stop=obs.find(o=>o.providerRef==='acp-stop')?.value;
        // History and result bounds are independent; history fills first here.
        assert.equal(stop.historyTruncated,true);
        assert.equal(stop.resultBytes,captureLimit);
        if(mode==='result-exact'){
          assert.equal(stop.resultTruncated,false);
          assert.equal(state.status,'finished');
          assert.equal(Buffer.byteLength(state.assessment.answer),captureLimit-Buffer.byteLength('{"finalAssessment":{"overall":"complete","answer":""}}'));
          const native=obs.find(o=>o.providerRef==='acp-current-result');
          assert.equal(native.completeness,'complete');
          assert.equal(JSON.parse(native.value).finalAssessment.answer,state.assessment.answer);
          assert.equal(obs.some(o=>o.providerRef==='acp-result-limit'),false);
        }else{
          assert.equal(stop.resultTruncated,true);
          assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,0);
          assert.equal(state.attempts[0].outcome.diagnostics[0].code,'RESOURCE_LIMIT');
          const limit=obs.find(o=>o.providerRef==='acp-result-limit');
          assert.equal(limit.value.firstAcceptedBytes,captureLimit);
          // No partially assembled result is presented as a complete answer.
          assert.ok(!obs.some(o=>o.providerRef==='acp-current-result'&&o.completeness==='complete'));
          for(const update of obs.filter(o=>o.providerRef?.startsWith('acp-update-')))
            assert.doesNotThrow(()=>JSON.parse(update.value.json));
        }
      }finally{await api.close();}
    }));
}
test('C35-R7.4 capture counters remain explicitly retrievable after disk reopen',{...linux,timeout:30000},()=>
  withOwnedRun('C35R7-retrieval',async cwd=>{
    const directory=join(cwd,'state');
    const endpoint=prefixProvider(cwd,'c20r-limit-over',{controllerIntent:'text'});
    let original=createOperationStateStore(directory);
    await original.open();
    const firstRuntime=setup({store:original,provider:endpoint,profile,maxInvocations:4,invocationTimeoutMs:null});
    let first;
    try{
      first=await(await firstRuntime.api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(first.status,'finished');
      assert.equal(first.assessment.answer,c20rAnswer);
    }finally{
      await firstRuntime.api.close();
      await original.close();
    }
    const omitted=JSON.parse(await readFile(join(cwd,'c35r7-omitted-events.json'),'utf8'));
    const {operationId}=first;
    const firstAttempt=first.attempts[0].attemptId;
    first=undefined;
    original=undefined;
    const reopened=createOperationStateStore(directory);
    await reopened.open();
    const saved=await reopened.load(operationId);
    const secondEndpoint=provider(cwd,'c20r-limit-reopen',{controllerIntent:'text'});
    let port, automatic, probeError;
    const wrapped={...secondEndpoint,async invoke(handle,invocation,observe,activity){
      port=invocation.contextAccess;
      const prepare=invocation.prepareContext;
      assert.ok(prepare);
      try{
        const query={attemptId:firstAttempt,limit:19,previewBytes:32};
        const rows=[];
        let cursor=0;
        do{
          const page=port.list(cursor,query);
          assert.equal(page.kind,'available',page.reason);
          rows.push(...page.items);
          cursor=page.nextCursor;
        }while(cursor);
        const marker=rows.find(item=>item.providerRef==='acp-output-limit');
        const stop=rows.find(item=>item.providerRef==='acp-stop');
        assert.ok(marker&&stop);
        const capture=await port.fetch(marker.ref);
        const ending=await port.fetch(stop.ref);
        assert.equal(capture.kind,'available');
        assert.equal(ending.kind,'available');
        assert.equal(capture.item.provenance.kind,'host_transport');
        assert.equal(capture.item.provenance.sourceId,firstAttempt);
        assert.equal(ending.item.provenance.kind,'provider_report');
        assert.equal(ending.item.source,'provider_reported');
        assert.equal(capture.item.value.acceptedBytes,captureLimit);
        assert.equal(ending.item.value.historyTruncated,true);
        assert.equal(ending.item.value.historyOmittedEvents,omitted.length);
        assert.equal(ending.item.value.historyBytes,captureLimit);
        assert.equal(ending.item.value.resultTruncated,false);
        for(const row of rows.filter(item=>item.providerRef?.startsWith('acp-update-'))){
          const fetched=await port.fetch(row.ref);
          assert.equal(fetched.kind,'available');
          assert.equal(omitted.includes(JSON.parse(fetched.item.value.json).toolCallId),false);
        }
        const scoped=selected=>bindContextAccess({state:saved,store:reopened,maxBytes:1024*1024,
          profileId:'primary',attemptId:firstAttempt,isActive:()=>true,selected:new Set(selected)});
        assert.deepEqual(await scoped([]).fetch(marker.ref),{kind:'unavailable',reason:'denied'});
        assert.equal((await scoped([marker.ref]).fetch(marker.ref)).kind,'available');
        assert.deepEqual(await port.fetch(marker.ref,'unrelated'),{kind:'unavailable',reason:'denied'});
      }catch(error){probeError=error;throw error;}
      return secondEndpoint.invoke(handle,{...invocation,prepareContext(discovery){
        const context=prepare(discovery);
        automatic=JSON.stringify(context);
        return context;
      }},observe,activity);
    }};
    const {api}=setup({store:reopened,provider:wrapped,profile,idPrefix:'reopened-',maxInvocations:4,invocationTimeoutMs:null});
    try{
      const continued=await(await api.resume(operationId,{requestId:'next',text:'Continue.',
        workspaceContext:{cwd}})).completion;
      assert.ifError(probeError);
      assert.equal(continued.status,'finished',JSON.stringify(continued.attempts.at(-1)?.outcome));
      assert.ok(port&&automatic);
      const wire=await readFile(join(cwd,'c35r7-reopened-prompt.txt'),'utf8');
      for(const delivered of [automatic,wire]){
        assert.doesNotMatch(delivered,/acp-output-limit|acp-stop|historyOmittedEvents/);
        assert.match(delivered,/historyBudget/);
      }
      assert.equal((await port.fetch('closed-probe')).reason,'closed');
    }finally{await api.close();await reopened.close();}
  }));

for(const [mode,expected] of [['worker-anonymous','first second 🧪'],['split-surrogate','x'.repeat(100)+'🧪']]){
  test('C20-R Worker preserves native chunks: '+mode,linux,()=>withOwnedRun('C20R-'+mode,async cwd=>{
    await using call=await invoke(provider(cwd,'c20r-'+mode),{timeoutMs:null});
    const result=await call.completion;
    assert.equal(result.outcome.terminal,'completed');
    assert.equal(result.output,expected);
    const native=call.observations.find(o=>o.ref===result.outputObservationRef);
    assert.equal(native?.value,expected);
    assert.equal(native?.completeness,'complete');
    assert.equal(call.observations.find(o=>o.ref==='acp-stop').value.resultBytes,Buffer.byteLength(expected));
  }));
}
for(const mode of ['cancel','deadline','disconnect','refusal']){
  test('C20-R no admission after '+mode+' following history overflow',linux,()=>withOwnedRun('C20R-'+mode,async cwd=>{
    const stop=new AbortController();
    await using call=await invoke(provider(cwd,'c20r-'+mode,{controllerIntent:'text'}),{kind:'controller',timeoutMs:null,signal:stop.signal});
    if(mode==='cancel'||mode==='deadline'){
      await ready(cwd,'c20r-ready');
      stop.abort(mode==='deadline'?'deadline':'client');
    }
    const result=await call.completion;
    assert.notEqual(result.outcome.terminal,'completed');
    assert.equal(result.controllerDeclaration,undefined);
    assert.equal(result.outputObservationRef,undefined);
    assert.ok(call.observations.some(o=>o.ref==='acp-output-limit'));
    assert.ok(!call.observations.some(o=>o.ref==='acp-current-result'&&o.completeness==='complete'));
    assert.equal(result.outcome.diagnostics[0].code,({cancel:'CANCELLED',deadline:'DEADLINE_EXCEEDED',disconnect:'PROVIDER_DISCONNECTED',refusal:'PROVIDER_REFUSED'})[mode]);
  }));
}

test('C20-R rejected text after overflow references exact current native message and supports correction',linux,()=>
  withOwnedRun('C20R-correction',async cwd=>{
    const {api}=setup({provider:prefixProvider(cwd,'c20r-correction',{controllerIntent:'text'}),profile,maxInvocations:2,invocationTimeoutMs:null});
    try{
      const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.status,'finished');
      assert.equal(state.assessment.answer,c20rAnswer);
      const rejected=state.events.find(e=>e.kind==='controller.invalid_proposal');
      assert.ok(rejected);
      const receipt=state.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===rejected.attemptId);
      const original=receipt.observations.find(o=>o.providerRef==='acp-current-result');
      assert.equal(original.value,'not JSON after history overflow');
      assert.equal(original.completeness,'complete');
      assert.deepEqual(rejected.result,{ref:original.ref,representation:'reported_text'});
      assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,1);
    }finally{await api.close();}
  }));

test('C20-R actual Worker result survives Controller retrieval and durable reopen',linux,()=>
  withOwnedRun('C20R-worker-durable',async cwd=>{
    const endpoint=provider(cwd,'c20-overflow-worker');
    const controller={profileId:'primary',providerId:'synthetic-controller',model:'fixture'};
    const catalog=createCatalog({schemaVersion:1,providers:{'synthetic-controller':{adapter:'fixture'},acp:{adapter:'acp'}},
      profiles:{primary:{provider:'synthetic-controller',model:'fixture'},worker:{provider:'acp',model:'fixture'}},
      roles:{'fixture-worker':{instructions:'Produce evidence.',preferredProfiles:['worker']}},controllerProfile:'primary'});
    const store=createLocalStateStore(join(cwd,'state'));
    await mkdir(join(cwd,'state'));
    await store.open();
    let turns=0,selectedRef;
    const fakeController={
      async open(){return {sessionId:'controller'};},async close(){},
      async invoke(_session,invocation){
        const contextCursor=invocation.context[1].value.contextCursor;
        if(++turns===1)return final(invocation,{contextCursor,finalAssessment:undefined,
          additions:[{kind:'delegate',actionId:'worker',roleId:'fixture-worker',profileId:'worker',objective:'Produce evidence',
            expectedResult:'Report',dependsOn:[],contextRefs:[]}],
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
        let cursor=0;
        do{
          const page=invocation.contextAccess.list(cursor);
          assert.equal(page.kind,'available');
          const entry=page.items.find(item=>(item.providerRef?.startsWith('acp-message-')||item.providerRef==='acp-current-result')&&item.source==='model_claim');
          if(entry){
            const detail=await invocation.contextAccess.fetch(entry.ref);
            assert.equal(detail.kind,'available');
            assert.equal(detail.item.value,'late final after capture');
            assert.equal(detail.item.source,'model_claim');
            assert.equal(detail.item.completeness,'complete');
            selectedRef=entry.ref;
            break;
          }
          cursor=page.nextCursor;
        }while(cursor!==undefined);
        assert.ok(selectedRef);
        return final(invocation,{contextCursor});
      },
    };
    const {api}=setup({profile:controller,provider:fakeController,catalog,store,maxInvocations:4,
      invocationTimeoutMs:null,authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','worker']}),
      providerFor:selected=>selected.profileId==='worker'?endpoint:fakeController});
    let state;
    try{
      state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.status,'finished');
      assert.equal(turns,2);
      const worker=state.attempts.find(a=>a.actionId==='worker');
      assert.equal(worker.outcome.terminal,'completed');
      const receipt=state.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===worker.attemptId);
      const original=receipt.observations.find(o=>o.ref===selectedRef);
      assert.equal(original.value,'late final after capture');
      assert.equal(original.provenance.sourceId,'native-last');
      assert.equal(receipt.observations.filter(o=>o.value===original.value).length,1);
      assert.ok(receipt.outcome.outputRefs.some(r=>r.ref===selectedRef&&r.source==='model_claim'));
    }finally{try{await api.close();}finally{await store.close();}}
    const reopened=createLocalStateStore(join(cwd,'state'));
    await reopened.open();
    try{
      const restored=await reopened.load(state.operationId);
      const find=operation=>operation.events.flatMap(e=>e.observations??[]).find(o=>o.ref===selectedRef);
      assert.deepEqual(JSON.parse(JSON.stringify(find(restored))),JSON.parse(JSON.stringify(find(state))));
    }finally{await reopened.close();}
  }));

 
// C25.0: actual pinned ACP SDK on both ends, subprocess transport, exact
// encoded byte count. These assertions describe the desired behavior and
// intentionally fail on the former RO receive override.
async function c25FrameBytes(cwd) {
  return Number(await readFile(join(cwd, 'c25-frame-bytes'), 'utf8'));
}

for (const subscribed of [false, true]) {
  test('C25 TR01 large native notification does not terminate the invocation; activity=' + subscribed,
    {...linux, timeout: 30000}, () => withOwnedRun('C25-wire-notification', async cwd => {
      const events = [];
      await using call = await invoke(provider(cwd, 'c25-large-notification'), { timeoutMs: null },
        subscribed ? event => events.push([event.nativeKind, event.payload.status]) : undefined);
      const result = await call.completion;
      const bytes = await c25FrameBytes(cwd);
      assert.ok(bytes > 1024 * 1024 && bytes < DEFAULT_MAX_MESSAGE_BYTES, 'actual SDK frame bytes: ' + bytes);
      assert.equal(result.outcome.terminal, 'completed', JSON.stringify({
        bytes, diagnostics: result.outcome.diagnostics,
        error: call.observations.find(o => o.ref === 'acp-error')?.value,
      }));
      assert.equal(result.dispatchCertainty, 'sent');
      assert.equal(result.output, 'native work completed');
      const stop = call.observations.find(o => o.ref === 'acp-stop').value;
      assert.equal(stop.historyTruncated, true);
      assert.equal(stop.resultTruncated, false);
      assert.ok(call.observations.some(o => o.ref === 'acp-output-limit'));
      const native = call.observations.find(o => o.ref === result.outputObservationRef);
      assert.equal(native?.value, result.output);
      assert.equal(native?.completeness, 'complete');
      if (subscribed) assert.deepEqual(events, [['tool_call', 'in_progress'], ['tool_call_update', 'completed']]);
    }));
}

test('C25 TR01 large native response does not terminate the invocation', {...linux, timeout: 30000}, () =>
  withOwnedRun('C25-wire-response', async cwd => {
    await using call = await invoke(provider(cwd, 'c25-large-response'), { timeoutMs: null });
    const result = await call.completion;
    const bytes = await c25FrameBytes(cwd);
    assert.ok(bytes > 1024 * 1024 && bytes < DEFAULT_MAX_MESSAGE_BYTES);
    assert.equal(result.outcome.terminal, 'completed', JSON.stringify({
      bytes, diagnostics: result.outcome.diagnostics,
      error: call.observations.find(o => o.ref === 'acp-error')?.value,
    }));
    assert.equal(result.output, 'native work completed');
  }));

test('C25 TR01 large native permission request preserves trusted selection', {...linux, timeout: 30000}, () =>
  withOwnedRun('C25-wire-permission', async cwd => {
    const delivered = [];
    const authority = createAuthorityGrant({ reference: 'grant', origin: 'user', profileIds: [profile.profileId] });
    const broker = createPermissionBroker({ authority, ids: { newId: () => 'c25-permission' },
      onRequest(request) {
        delivered.push(request);
        broker.respond({ requestId: request.requestId, attemptId: request.attemptId,
          providerRequestId: request.providerRequestId, optionId: 'deny' });
      },
    });
    const signal = new AbortController().signal;
    const permissions = broker.bind({ attemptId: 'attempt-test', authorityRef: 'grant', profileId: profile.profileId, signal });
    try {
      await using call = await invoke(provider(cwd, 'c25-large-permission'), { permissions, timeoutMs: null });
      const result = await call.completion;
      const bytes = await c25FrameBytes(cwd);
      assert.ok(bytes > 1024 * 1024 && bytes < DEFAULT_MAX_MESSAGE_BYTES);
      assert.equal(result.outcome.terminal, 'completed', JSON.stringify({
        bytes, diagnostics: result.outcome.diagnostics,
        error: call.observations.find(o => o.ref === 'acp-error')?.value,
      }));
      assert.equal(result.output, 'native work completed');
      assert.equal(delivered.length, 1);
      const entry = delivered[0];
      assert.equal(entry.action.source, 'provider_reported');
      assert.equal(entry.action.title, 'Native permission');
      assert.equal(entry.action.kind, 'edit');
      assert.deepEqual(entry.action.locations.map(location => location.path), ['/project/config.json']);
      assert.deepEqual(permissionDetails(entry.action), { rawInput: { text: 'enabled' } });
    } finally { permissions.close(); }
  }));

for (const [phase, certainty] of [['before', 'not_sent'], ['after', 'unknown']]) {
  test('C25 TR04 actual SDK receive resource failure ' + phase + ' dispatch', {...linux, timeout: 30000}, () =>
    withOwnedRun('C25-wire-limit-' + phase, async cwd => {
      await using call = await invoke(provider(cwd, 'c25-limit-' + phase), { timeoutMs: null });
      const result = await call.completion;
      const bytes = await c25FrameBytes(cwd);
      assert.ok(bytes > DEFAULT_MAX_MESSAGE_BYTES);
      assert.equal(result.dispatchCertainty, certainty);
      assert.equal(result.outcome.effect, phase === 'before' ? 'none' : 'unknown');
      assert.equal(result.outcome.terminal, phase === 'before' ? 'failed' : 'unknown');
      const diagnostic = result.outcome.diagnostics[0];
      assert.equal(diagnostic.code, 'RESOURCE_LIMIT', JSON.stringify({
        bytes, diagnostic, error: call.observations.find(o => o.ref === 'acp-error')?.value,
      }));
      const fact = call.observations.find(o => o.ref === diagnostic.ref);
      assert.equal(fact?.kind, 'host_transport');
      assert.equal(fact?.value?.reason, 'incoming_message_limit');
      assert.equal(fact?.value?.limitBytes, DEFAULT_MAX_MESSAGE_BYTES);
      assert.equal(result.outputObservationRef, undefined);
    }));
}

test('C25 TR05 no subscriber avoids copying the large ACP activity payload', {...linux, timeout:30000}, () =>
  withOwnedRun('C25-activity-copy', async cwd => {
    const stream=createActivityStream();
    const activity=stream.bind({operationId:'operation',attemptId:'attempt-test',profileId:'primary',providerId:'acp'},()=>true);
    const clone=globalThis.structuredClone;
    let copies=0;
    globalThis.structuredClone=(value,options)=>{
      if(value?.sessionUpdate==='tool_call'&&value.toolCallId==='c25-tool')copies++;
      return clone(value,options);
    };
    try {
      await using call=await invoke(provider(cwd,'c25-large-notification'),{timeoutMs:null},activity);
      assert.equal((await call.completion).outcome.terminal,'completed');
      assert.equal(copies,0,'unconsumed large activity clones');
    } finally {globalThis.structuredClone=clone;stream.close();}
  }));

for(const scenario of ['c25-large-mcp','c25-large-text','c25-large-incomplete']){
  test('C25 TR03 controller finality independent of large native capture: '+scenario,{...linux,timeout:30000},()=>
    withOwnedRun(scenario,async cwd=>{
      const mcp=scenario==='c25-large-mcp';
      const endpoint=provider(cwd,scenario,{mcpBridge:mcp,controllerIntent:mcp?'prefer_mcp':'text'});
      const {api}=setup({provider:endpoint,profile,maxInvocations:1,invocationTimeoutMs:null});
      try{
        const submission=await api.submit(request({workspaceContext:{cwd}}));
        if(mcp){
          await ready(cwd,'c25-proposal.ready');
          const mid=await api.inspect(submission.operation.operationId);
          assert.equal(mid.events.filter(e=>e.kind==='controller.responded').length,0);
          await writeFile(join(cwd,'c25-proposal.release'),'');
        }
        const state=await submission.completion;
        const observations=state.events.flatMap(e=>e.observations??[]);
        assert.ok(hasCaptureLoss(observations));
        assert.ok((await c25FrameBytes(cwd))>1024*1024);
        const complete=scenario!=='c25-large-incomplete';
        assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,complete?1:0);
        if(complete){
          assert.equal(state.status,'finished');
          assert.equal(state.assessment.answer,mcp?'native work completed':'\\'.repeat(300000));
        }else{
          assert.notEqual(state.status,'finished');
          assert.ok(observations.some(o=>o.value?.resultTruncated===true));
        }
      }finally{await api.close();}
    }));
}

test('C25 TR04 typed cleanup failure does not revoke a trusted result',{...linux,timeout:30000},()=>
  withOwnedRun('C25-cleanup',async cwd=>{
    await using call=await invoke(provider(cwd,'c25-limit-cleanup'),{timeoutMs:null});
    const result=await call.completion;
    assert.equal(result.outcome.terminal,'completed');
    assert.equal(result.output,'native work completed');
    await call.close();
    assert.ok(call.observations.some(o=>o.ref==='acp-receive-limit'&&o.value.phase==='cleanup'));
  }));

test('C25 TR04 provider RPC error text is not an SDK receive failure',linux,()=>
  withOwnedRun('C25-fake-limit',async cwd=>{
    await using call=await invoke(provider(cwd,'c25-fake-limit'));
    const result=await call.completion;
    assert.notEqual(result.outcome.diagnostics[0]?.code,'RESOURCE_LIMIT');
    assert.ok(!call.observations.some(o=>o.ref==='acp-receive-limit'));
  }));

test('C25 TR05 cancellation while a fragmented large frame is arriving',{...linux,timeout:30000},()=>
  withOwnedRun('C25-cancel-receive',async cwd=>{
    const stop=new AbortController();
    await using call=await invoke(provider(cwd,'c25-cancel-receive'),{signal:stop.signal,timeoutMs:null});
    await ready(cwd,'c25-half.ready');
    stop.abort('user');
    const result=await call.completion;
    assert.equal(result.outcome.diagnostics[0]?.code,'CANCELLED');
    assert.equal(result.outcome.effect,'unknown');
    assert.equal(result.outputObservationRef,undefined);
    assert.ok(call.observations.some(o=>o.ref==='acp-process'));
  }));

for(const [phase,certainty] of [['before','not_sent'],['after','unknown']]){
  test('C25 TR04 durable typed outcome without automatic replay: '+phase,{...linux,timeout:30000},()=>
    withOwnedRun('C25-durable-'+phase,async cwd=>{
      const directory=join(cwd,'state');
      await mkdir(directory);
      const store=createLocalStateStore(directory);
      await store.open();
      const {api,events}=setup({provider:provider(cwd,'c25-limit-'+phase),profile,store,maxInvocations:3,invocationTimeoutMs:null});
      let state;
      try{
        const submission=await api.submit(request({workspaceContext:{cwd}}));
        state=await submission.completion;
        assert.equal(state.status,'waiting');
        assert.equal(state.attempts.length,1);
        assert.equal(state.attempts[0].dispatchCertainty,certainty);
        assert.equal(state.attempts[0].outcome.effect,phase==='before'?'none':'unknown');
        assert.equal(state.waiting.reason.code,'RESOURCE_LIMIT');
        assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,0);
        const receipt=state.events.find(e=>e.kind==='attempt.outcome');
        const diagnostic=receipt.outcome.diagnostics[0];
        const fact=receipt.observations.find(o=>o.ref===diagnostic.ref);
        assert.equal(fact?.providerRef,'acp-receive-limit');
        assert.equal(fact?.provenance?.kind,'host_transport');
        assert.equal(fact?.value?.limitBytes,DEFAULT_MAX_MESSAGE_BYTES);
        const persisted=await api.inspect(state.operationId);
        assert.deepEqual(JSON.parse(JSON.stringify(persisted)),JSON.parse(JSON.stringify(state)));
      }finally{try{await api.close();}finally{await store.close();}}
      const reopened=createLocalStateStore(directory);
      await reopened.open();
      try{
        const restored=await reopened.load(state.operationId);
        assert.deepEqual(JSON.parse(JSON.stringify(restored)),JSON.parse(JSON.stringify(state)));
        const files=(await readdir(directory)).filter(name=>/^[a-f0-9]{64}(?:-[a-f0-9]{64})?\.json$/u.test(name));
        const snapshotBytes=(await Promise.all(files.map(async name=>(await readFile(join(directory,name))).byteLength))).reduce((a,b)=>a+b,0);
        assert.equal(files.length,1);
        console.log('C25_DURABLE '+JSON.stringify({phase,snapshotBytes,diagnosticEventBytes:Buffer.byteLength(JSON.stringify(events)),attempts:state.attempts.length}));
      }finally{await reopened.close();}
    }));
}

test('C25 TR02 permission own metadata and retained same-call metadata after sparse updates and history overflow',
  {...linux,timeout:30000},()=>withOwnedRun('C25-sparse-permissions',async cwd=>{
    const delivered=[];
    const authority=createAuthorityGrant({reference:'grant',origin:'user',profileIds:[profile.profileId]});
    let next=0;
    const broker=createPermissionBroker({authority,ids:{newId:()=> 'c25-permission-'+ ++next},
      onRequest(request){
        delivered.push(request);
        broker.respond({requestId:request.requestId,attemptId:request.attemptId,
          providerRequestId:request.providerRequestId,optionId:'deny'});
      }});
    const permissions=broker.bind({attemptId:'attempt-test',authorityRef:'grant',profileId:profile.profileId,signal:new AbortController().signal});
    try{
      await using call=await invoke(provider(cwd,'c25-large-host'),{permissions,timeoutMs:null});
      assert.equal((await call.completion).outcome.terminal,'completed');
      assert.ok(call.observations.some(o=>o.ref==='acp-output-limit'));
      assert.equal(delivered.length,2);
      assert.notEqual(delivered[0].providerRequestId,delivered[1].providerRequestId);
      assert.deepEqual(delivered.map(r=>[r.action.source,r.action.nativeToolCallId,r.action.title,r.action.kind,r.action.locations[0].path]),[
        ['provider_reported','c25-tool','Native permission','edit','/project/config.json'],
        ['provider_reported','c25-known','Previously retained tool','edit','/project/known.txt'],
      ]);
      assert.deepEqual(permissionDetails(delivered[0].action),{rawInput:{text:'enabled'},content:[{type:'content',content:{type:'text',text:'permission content'}}]});
      assert.deepEqual(permissionDetails(delivered[1].action),{rawInput:{text:'known'}});
    }finally{permissions.close();}
  }));

test('C25 TR04 process cleanup error is not loss of an already trusted terminal result',
  {...linux,timeout:30000},()=>withOwnedRun('C25-cleanup-fault',async cwd=>{
    // Fault-inject the existing owner API after actually signalling the group.
    // The test must not leave the subprocess running.
    const kill=process.kill;
    let injected=false;
    const endpoint=provider(cwd,'c25-large-response');
    let call;
    process.kill=(pid,signal)=>{
      const result=kill(pid,signal);
      if(pid<0&&signal==='SIGKILL'&&!injected){
        injected=true;
        throw Object.assign(new Error('injected cleanup failure'),{code:'EPERM'});
      }
      return result;
    };
    try{
      call=await invoke(endpoint,{timeoutMs:null});
      const result=await call.completion;
      assert.equal(result.outcome.terminal,'completed');
      assert.equal(result.output,'native work completed');
      await call.close();
      assert.equal(call.observations.find(o=>o.ref==='acp-cleanup-signal')?.value.code,'EPERM');
      assert.ok(injected);
      // The actual SIGKILL was sent before the injected error. At process
      // close the owner can independently confirm absence of its group.
      await call.close();
    }finally{
      process.kill=kill;
      if(call)await call.close().catch(()=>{});
    }
  }));

for(const phase of ['new','settings']){
  test('C25 TR04 actual SDK limit during native '+phase+' remains pre-dispatch',{...linux,timeout:30000},()=>
    withOwnedRun('C25-setup-'+phase,async cwd=>{
      await using call=await invoke(provider(cwd,'c25-limit-'+phase),{timeoutMs:null,
        ...(phase==='settings'&&{profile:{...profile,model:'other'}})});
      const result=await call.completion;
      assert.equal(result.dispatchCertainty,'not_sent');
      assert.equal(result.outcome.effect,'none');
      assert.equal(result.outcome.diagnostics[0].code,'RESOURCE_LIMIT');
      assert.equal(call.observations.find(o=>o.ref==='acp-receive-limit')?.value.limitBytes,DEFAULT_MAX_MESSAGE_BYTES);
      assert.equal(result.outputObservationRef,undefined);
    }));
}
test('C25 TR04 simultaneous user cancellation and SDK receive failure retain distinct facts',
  {...linux,timeout:30000},()=>withOwnedRun('C25-cancel-limit',async cwd=>{
    const stop=new AbortController();
    await using call=await invoke(provider(cwd,'c25-race-limit'),{timeoutMs:null,signal:stop.signal});
    await ready(cwd,'c25-half.ready');
    stop.abort('user');
    await writeFile(join(cwd,'c25-half.release'),'');
    const result=await call.completion;
    assert.equal(result.outcome.diagnostics[0]?.code,'CANCELLED');
    assert.equal(result.outcome.effect,'unknown');
    assert.equal(result.dispatchCertainty,'unknown');
    assert.equal(result.outputObservationRef,undefined);
    assert.ok(call.observations.some(o=>o.ref==='acp-receive-limit'&&o.value.limitBytes===DEFAULT_MAX_MESSAGE_BYTES));
    assert.equal(call.observations.find(o=>o.ref==='acp-process')?.value.cancelRequested,true);
  }));


// C25-R review REDs. These fixtures exercise real SDK transport and the
// existing broker/relay/Coordinator, not invented model responses.
const permissionDetails=action=>typeof action?.details==='string'?JSON.parse(action.details):action?.details;
test('C25-R PR01–08 omitted updates never supply stale permission metadata',
  {...linux,timeout:30000},()=>withOwnedRun('C25R-stale',async cwd=>{
    const delivered=[];
    const authority=createAuthorityGrant({reference:'grant',origin:'user',profileIds:['primary']});
    let next=0;
    const broker=createPermissionBroker({authority,ids:{newId:()=> 'permission-'+ ++next},
      async handleRequest(request){delivered.push(request.action);return {kind:'selected',option:'deny'};}});
    const permissions=broker.bind({attemptId:'attempt-test',authorityRef:'grant',profileId:'primary',signal:new AbortController().signal});
    try{
      await using call=await invoke(provider(cwd,'c25-r-stale'),{permissions,timeoutMs:null});
      assert.equal((await call.completion).outcome.terminal,'completed');
      assert.ok(call.observations.some(o=>o.ref==='acp-output-limit'));
      assert.equal(delivered.length,7);
      const [changed,stable,large,own,ownStable,afterOwn,cleared]=delivered;
      assert.notEqual(changed.title,'Old title');
      assert.notEqual(changed.kind,'read');
      assert.ok(!changed.locations?.some(l=>l.path==='/old'));
      assert.notDeepEqual(permissionDetails(changed)?.rawInput,{old:true});
      assert.notDeepEqual(permissionDetails(changed)?.content,[{type:'content',content:{type:'text',text:'old content'}}]);
      assert.equal(stable.title,'Stable title');
      assert.equal(stable.kind,'edit');
      assert.deepEqual(stable.locations.map(l=>l.path),['/stable']);
      assert.deepEqual(permissionDetails(stable),{rawInput:{stable:true},content:[]});
      assert.equal(large.nativeToolCallId,'large');
      assert.equal(large.title,undefined);
      assert.equal(permissionDetails(large),undefined);
      assert.equal(own.title,'Permission title');
      assert.equal(own.kind,'delete');
      assert.deepEqual(own.locations,[]);
      assert.deepEqual(permissionDetails(own),{rawInput:{own:true},content:[]});
      assert.equal(ownStable.title,'Own changed title');
      assert.notEqual(afterOwn.title,'Stable title');
      assert.notDeepEqual(permissionDetails(afterOwn)?.rawInput,{stable:true});
      assert.ok(!afterOwn.locations?.some(l=>l.path==='/stable'));
      assert.equal(cleared.title,undefined);
      assert.equal(cleared.kind,undefined);
      assert.deepEqual(cleared.locations,[]);
    }finally{permissions.close();}
  }));

for(const variant of ['', '-content','-combined'])test('C25-R PR09–10 direct SDK and actual native→broker→relay SDK wire comparison '+(variant||'raw'),
  {...linux,timeout:60000},()=>withOwnedRun('C25R-wire',async cwd=>{
    const frames=[],received=[];
    const toClient=new TransformStream({transform(chunk,controller){
      frames.push(chunk.byteLength-1);controller.enqueue(chunk);
    }});
    const toAgent=new TransformStream();
    const expected='\\'.repeat((variant==='-combined'?5:10)*1024*1024)+'界"';
    const rawInput={text:variant==='-content'?'界\\"':expected};
    const content=[{type:'content',content:{type:'text',text:variant?expected:'界\\"'}}];
    const external=client().onRequest(methods.client.session.requestPermission,({params})=>{
      const raw=params.toolCall.rawInput;
      const details=raw?.details;
      const input=details===undefined?{rawInput:raw,content:params.toolCall.content}:typeof details==='string'?JSON.parse(details):details;
      received.push({matches:input?.rawInput?.text===rawInput.text&&input?.content?.[0]?.content?.text===content[0].content.text});
      return {outcome:{outcome:'selected',optionId:'deny'}};
    }).connect(ndJsonStream(toAgent.writable,toClient.readable));
    const host=agent().connect(ndJsonStream(toClient.writable,toAgent.readable));
    const stop=new AbortController();
    // In-memory bidirectional streams have no shared process EOF. Explicitly
    // propagate the actual SDK receiver failure to the sending peer, as a
    // closed external client connection would; never fabricate the failure.
    external.signal.addEventListener('abort',()=>host.close(external.signal.reason),{once:true});
    const guard=setTimeout(()=>{stop.abort();host.close();external.close();},12000);
    const relay=createAcpRelay(()=>({sessionId:'external',signal:stop.signal,capabilities:{},client:host.client}));
    const authority=createAuthorityGrant({reference:'grant',origin:'user',profileIds:['primary']});
    let next=0,internalBytes=0;
    const broker=createPermissionBroker({authority,ids:{newId:()=> 'permission-'+ ++next},
      async handleRequest(request,signal){
        const d=request.action.details;
        internalBytes=Buffer.byteLength(typeof d==='string'?d:JSON.stringify(d));
        return relay.handleRequest(request,signal);
      }});
    const permissions=broker.bind({operationId:'operation',attemptId:'attempt-test',authorityRef:'grant',profileId:'primary',signal:stop.signal});
    try{
      const direct=await host.client.request(methods.client.session.requestPermission,{sessionId:'external',
        toolCall:{toolCallId:'wire',title:'Actual large permission',kind:'edit',rawInput,content},
        options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]}, {cancellationSignal:stop.signal,stopWaitingOnCancel:true});
      assert.deepEqual(direct.outcome,{outcome:'selected',optionId:'deny'});
      assert.equal(received[0].matches,true);
      await using call=await invoke(provider(cwd,'c25-r-wire-permission'+variant),{permissions,timeoutMs:null,signal:stop.signal});
      const result=await call.completion;
      const nativeBytes=await c25FrameBytes(cwd);
      console.log('C25R_PERMISSION_WIRE '+JSON.stringify({variant:variant||'raw',directBytes:frames[0],nativeBytes,internalBytes,relayBytes:frames[1],sdkLimit:DEFAULT_MAX_MESSAGE_BYTES,terminal:result.outcome.terminal}));
      assert.ok(nativeBytes<DEFAULT_MAX_MESSAGE_BYTES);
      assert.equal(result.outcome.terminal,'completed');
      assert.equal(received.length,2);
      assert.equal(received[1].matches,true);
      assert.ok(frames[1]<DEFAULT_MAX_MESSAGE_BYTES);
    }finally{clearTimeout(guard);permissions.close();stop.abort();host.close();external.close();}
  }));

test('C25-R CL01–05 actual blocked group signal does not withhold trusted durable result',
  {...linux,timeout:30000},()=>withOwnedRun('C25R-cleanup-live',async cwd=>{
    const directory=join(cwd,'state');await mkdir(directory);
    const store=createLocalStateStore(directory);await store.open();
    const endpoint=provider(cwd,'c25-r-cleanup-live',{controllerIntent:'text'});
    const {api}=setup({provider:endpoint,profile,store,maxInvocations:3,maxConcurrentInvocations:1,invocationTimeoutMs:null});
    const kill=process.kill;
    let group,submission;
    process.kill=(pid,signal)=>{
      if(pid<0&&signal==='SIGKILL'){group=-pid;throw Object.assign(new Error('blocked group signal'),{code:'EPERM'});}
      return kill(pid,signal);
    };
    try{
      submission=await api.submit(request({workspaceContext:{cwd}}));
      await ready(cwd,'c25r-leader.pid');
      const leaderRecord=await readFile(join(cwd,'c25r-leader.pid'),'utf8');
      assert.match(leaderRecord,/^[1-9][0-9]*$/u);
      const leader=Number(leaderRecord);
      assert.ok(Number.isSafeInteger(leader));
      const state=await Promise.race([submission.completion,sleep(4500).then(()=>null)]);
      assert.ok(state,'trusted result must not await physical process exit');
      assert.equal(group,leader);
      assert.equal(kill(leader,0),true);
      assert.equal(state.status,'finished');
      assert.equal(state.assessment.answer,'trusted terminal answer');
      const observations=state.events.flatMap(e=>e.observations??[]);
      assert.ok(observations.some(o=>o.value?.status==='not_confirmed'&&o.value.slotRetained===true));
      assert.ok(!observations.some(o=>o.provenance?.kind==='agent_exit'));
      assert.ok(observations.some(o=>o.providerRef==='acp-cleanup-signal'&&o.value.code==='EPERM'));
      const persisted=await store.load(state.operationId);
      assert.equal(persisted.assessment.answer,'trusted terminal answer');
      const blocked=await(await api.submit(request({requestId:'blocked-by-owned-group',workspaceContext:{cwd}}))).completion;
      assert.equal(blocked.waiting.reason.resource,'provider_cleanup_pending');
      assert.equal(blocked.attempts.length,0);
      process.kill=kill;
      kill(-leader,'SIGKILL');
      for(let i=0;i<200;i++){
        const current=await api.inspect(state.operationId);
        if(current.events.flatMap(e=>e.observations??[]).some(o=>o.value?.status==='detached')){
          assert.deepEqual(current.assessment,state.assessment);
          assert.deepEqual(current.events.slice(0,persisted.events.length),persisted.events);
          const bodies=current.events.flatMap(e=>e.observations??[]);
          assert.equal(bodies.filter(o=>o.value?.status==='detached').length,1);
          assert.equal(bodies.filter(o=>o.providerRef==='acp-cleanup-signal'&&o.value.code==='EPERM').length,1);
          assert.equal(new Set(bodies.map(o=>o.ref)).size,bodies.length);
          assert.equal(current.attempts[0].outcome.terminal,'completed');
          const resumed=await(await api.resume(blocked.operationId,{requestId:'resume-after-detachment',text:'Continue'})).completion;
          assert.equal(resumed.status,'finished');
          assert.equal(resumed.assessment.answer,'trusted terminal answer');
          return;
        }
        await sleep(20);
      }
      assert.fail('late confirmed cleanup not recorded');
    }finally{
      process.kill=kill;
      if(group)try{kill(-group,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}
      await submission?.completion.catch(()=>{});
      try{await api.close();}finally{await store.close();}
    }
  }));


test('C25-R CL05 leader exit does not confirm detachment of a surviving process group',
  {...linux,timeout:30000},()=>withOwnedRun('C25R-live-descendant',async cwd=>{
    const kill=process.kill;
    let group;
    const owner=startCliProcess({command:process.execPath,args:['-e',
      "const {spawn}=require('node:child_process');const fs=require('node:fs');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});fs.writeFileSync('descendant.pid',String(child.pid));setInterval(()=>{},1000);"],
      options:{cwd,env:process.env,shell:false}},{timeoutMs:null,signal:new AbortController().signal,onOutput(){}});
    try{
      await ready(cwd,'descendant.pid');
      const leader=owner.pipes.pid;
      const descendant=Number(await readFile(join(cwd,'descendant.pid'),'utf8'));
      process.kill=(pid,signal)=>{
        if(pid===-leader&&signal==='SIGKILL'){group=-pid;throw Object.assign(new Error('blocked group signal'),{code:'EPERM'});}
        return kill(pid,signal);
      };
      const closing=owner.close({confirmAfterSignalFailure:true});
      const rejected=assert.rejects(closing,/cleanup failed/);
      assert.equal(await owner.cleanupFailure,'EPERM');
      assert.equal(group,leader);
      kill(leader,'SIGKILL');
      const exit=await owner.finished;
      assert.equal(exit.signal,'SIGKILL');
      assert.equal(kill(descendant,0),true);
      await rejected;
    }finally{
      process.kill=kill;
      if(owner.pipes?.pid)try{kill(-owner.pipes.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}
      await owner.finished;
    }
  }));


test('C25-R2 OJ01–04 actual SDK direct / previous RO / current RO opaque JSON comparison',
  {...linux,timeout:120000},()=>withOwnedRun('C25R2-opaque',async cwd=>{
    const historical='9f419d0e923d6efdb647eae9403b7af320545de9';
    const oldRoot=join(cwd,'previous');await mkdir(oldRoot);
    let old;
    try{
      execFileSync('git',['cat-file','-e',historical+':src/main/index.js'],{stdio:'ignore'});
      execFileSync('tar',['-xf','-','-C',oldRoot],{input:execFileSync('git',['archive',historical,'src','package.json'],{maxBuffer:16*1024*1024})});
      await symlink(fileURLToPath(new URL('../../node_modules',import.meta.url)),join(oldRoot,'node_modules'),'dir');
      old=await import(join(oldRoot,'src/main/index.js'));
    }catch(error){
      if(process.env.CI)throw error;
      console.log('C25R2 historical comparison UNVERIFIED: history unavailable; direct/current checks still run');
    }
    const rows=[];
    for(const [shape,depth] of [['object',500],['object',3000],['object',6000],['array',3000],['mixed',3000],['wide',10000],['large',200000]]){
      const rawInput=opaqueDetails(shape,depth);
      const stop=new AbortController(), toClient=new TransformStream(),toAgent=new TransformStream();
      let stage='direct',expected,received=false,brokerEntered=false,externalEntered=false,ownedSerialization,ownedClone;
      const external=client().onRequest(methods.client.session.requestPermission,({params})=>{
        externalEntered=true;
        const raw=params.toolCall.rawInput;
        const actual=stage==='direct'?raw:typeof raw.details==='string'?JSON.parse(raw.details).rawInput:raw.details.rawInput;
        received=JSON.stringify(actual)===expected;
        return {outcome:{outcome:'selected',optionId:'deny'}};
      }).connect(ndJsonStream(toAgent.writable,toClient.readable));
      const host=agent().connect(ndJsonStream(toClient.writable,toAgent.readable));
      external.signal.addEventListener('abort',()=>host.close(external.signal.reason),{once:true});
      const guard=setTimeout(()=>{stop.abort();host.close();external.close();},8000);
      const row={shape,depth};
      try{
        try{expected=JSON.stringify(rawInput);row.bytes=Buffer.byteLength(expected);}
        catch(error){row.direct='sender:'+error.name;rows.push(row);continue;}
        try{
          const direct=await host.client.request(methods.client.session.requestPermission,{sessionId:'external',
            toolCall:{toolCallId:'deep',title:'Opaque permission',kind:'edit',rawInput},
            options:[{optionId:'deny',name:'Deny',kind:'reject_once'}]},
            {cancellationSignal:stop.signal,stopWaitingOnCancel:true});
          row.direct=received&&direct.outcome.outcome==='selected'?'selected':'not_selected';
        }catch(error){row.direct='sdk:'+error.name;}
        try{const d=decode(jsonValue,{rawInput});row.decoder=d.kind;}
        catch(error){row.decoder=error.name;}
        if(row.direct!=='selected'){rows.push(row);continue;}
        const relay=createAcpRelay(()=>({sessionId:'external',signal:stop.signal,capabilities:{},client:host.client}));
        for(const [name,implementation] of [...(old?[['previous',old]]:[]),['current',{createAcpProvider,createPermissionBroker,createAuthorityGrant}]]){
          stage=name;received=false;brokerEntered=false;externalEntered=false;ownedSerialization=undefined;ownedClone=undefined;
          const authority=implementation.createAuthorityGrant({reference:'grant',origin:'user',profileIds:['primary']});
          let next=0;
          const broker=implementation.createPermissionBroker({authority,ids:{newId:()=> 'opaque-'+ ++next},
            async handleRequest(request,signal){
              brokerEntered=true;
              try{ownedSerialization=Buffer.byteLength(JSON.stringify(request.action.details));}catch(error){ownedSerialization=error.name;}
              try{ownedClone=Buffer.byteLength(JSON.stringify(structuredClone(request.action.details)));}catch(error){ownedClone=error.name;}
              return relay.handleRequest(request,signal);
            }});
          const permissions=broker.bind({operationId:'operation',attemptId:'attempt-test',authorityRef:'grant',profileId:'primary',signal:stop.signal});
          try{
            const endpoint=implementation.createAcpProvider({providerId:'acp',defaultCwd:cwd,configuration:{
              adapter:'acp',launch:{command:process.execPath,args:[script,'c25-r2-deep-'+shape+'-'+depth]}}});
            await using call=await invoke(endpoint,{permissions,timeoutMs:null,signal:stop.signal});
            const result=await call.completion;
            row[name]={output:result.output,terminal:result.outcome.terminal,brokerEntered,externalEntered,received,ownedSerialization,ownedClone};
          }finally{permissions.close();}
        }
        rows.push(row);
      }finally{clearTimeout(guard);stop.abort();host.close();external.close();}
    }
    console.log('C25R2_OPAQUE '+JSON.stringify({node:process.version,historical,rows}));
    if(old)assert.ok(rows.some(r=>r.direct==='selected'&&r.previous?.received));
    for(const row of rows.filter(r=>r.direct==='selected'&&(!old||r.previous?.received))){
      assert.equal(row.current?.output,'selected',JSON.stringify(row));
      assert.equal(row.current?.received,true,JSON.stringify(row));
    }
    assert.ok(rows.some(r=>r.decoder==='RangeError'&&r.current?.received),'exercise the former failing decoder boundary');
  }));

for(const mode of ['single','schema','admission','valid','invalid-json','overflow','truncated']){
  test('C28-R3 ACP intent_text exact correction identity: '+mode,{...linux,timeout:20000},()=>
    withOwnedRun('C28R3-'+mode,async cwd=>{
      const createProvider=mode==='overflow'?(...args)=>prefixCapture(createAcpProvider(...args)):createAcpProvider;
      const f=await fragmentedCorrection({createAcpProvider:createProvider,createLocalStateStore,setup},cwd,{mode});
      assertCorrectionIdentity(f,mode);
    }));
}
test('C28-R3 ACP synthetic correction survives failed reservation and actual Store reopen',{...linux,timeout:20000},()=>
  withOwnedRun('C28R3-reopen',async cwd=>{
    const f=await fragmentedCorrection({createAcpProvider,createLocalStateStore,setup},cwd,{mode:'schema',reopen:true});
    assertCorrectionIdentity(f,'schema');
  }));

test('C33 ACP required bridge uses effective client capabilities after HTTP MCP refusal',linux,()=>withOwnedRun('C33-effective-bridge',async cwd=>{
  const externalTools={list:()=>[{id:'external',description:'External read',effect:'read',inputSchema:{type:'object'}}],
    async call(){return {status:'completed',effect:'none',output:'not called'};}};
  for(const effective of [false,true]){
    let sent=0;
    const endpoint=provider(cwd,'basic',{mcpBridge:true,bridge:{'fs/read_text_file':async()=>({content:'fixture'})},
      bridgeCapabilities:()=>({fs:{readTextFile:effective}}),
      promptReporter:(_invocation,phase)=>{if(phase==='send_attempted')sent++;}});
    await using call=await invoke(endpoint,{requiredCapabilities:['tools.bridge'],externalTools});
    const result=await call.completion;
    if(effective){
      assert.equal(result.outcome.terminal,'completed',JSON.stringify(result));
      assert.equal(sent,1);
    }
    else{
      assert.equal(result.outcome.diagnostics[0]?.code,'CAPABILITY_UNAVAILABLE');
      assert.equal(result.dispatchCertainty,'not_sent');
      assert.equal(result.outcome.effect,'none');
      assert.equal(sent,0);
    }
  }
}));


test('C33-R1 ACP effective external bridge matrix and owned MCP cleanup', {...linux,timeout:30000},()=>withOwnedRun('C33R1-bridge-matrix',async root=>{
  const {Server}=await import('node:net');
  const original=Server.prototype.listen,servers=[];
  Server.prototype.listen=function(...args){servers.push(this);return original.apply(this,args);};
  try{
    for(const row of [
      {name:'external-http',http:true,external:true,required:true,allowed:true,created:true,names:['external']},
      {name:'empty-http',http:true,required:true,allowed:false,created:true},
      {name:'control-http',http:true,control:true,required:true,allowed:false,created:true},
      {name:'retrieval-http',http:true,retrieval:true,required:true,allowed:false,created:true},
      {name:'client-http',http:true,client:true,required:true,allowed:true,created:true,names:[]},
      {name:'client-no-http',client:true,required:true,allowed:true,created:false,names:[]},
      {name:'external-no-http',external:true,required:true,allowed:false,created:false},
      {name:'optional-http',http:true,allowed:true,created:true,names:[]},
      {name:'optional-no-http',allowed:true,created:false,names:[]},
    ]){
      const cwd=join(root,row.name);await mkdir(cwd);
      const externalTools={list:()=>row.external?[{id:'external',description:'Read external',effect:'read',inputSchema:{type:'object'}}]:[],
        async call(){assert.fail('tools/list must not execute a tool');}};
      const contextAccess=row.retrieval?{async list(){return {kind:'available',items:[]};},async fetch(){return {kind:'unavailable'};}}:undefined;
      const endpoint=provider(cwd,row.http?'c33r1-bridge-http':'c33r1-bridge-no-http',{
        mcpBridge:true,controllerIntent:row.control?'prefer_mcp':undefined,
        bridge:{'fs/read_text_file':async()=>({content:'fixture'})},bridgeCapabilities:()=>({fs:{readTextFile:!!row.client}})});
      const offset=servers.length;
      await using call=await invoke(endpoint,{kind:row.control?'controller':'delegate',externalTools,contextAccess,requiredCapabilities:row.required?['tools.bridge']:[]});
      const result=await call.completion;
      await call.close();
      const caps=JSON.parse(await readFile(join(cwd,'c33r1-initialize.json'),'utf8'));
      assert.equal(caps.fs.readTextFile,!!row.client,row.name);
      assert.equal(caps.fs.writeTextFile,false,row.name);
      assert.equal(caps.terminal,false,row.name);
      assert.equal(servers.length-offset,row.created?1:0,row.name);
      for(const server of servers.slice(offset))assert.equal(server.listening,false,row.name+' MCP server must close');
      if(row.allowed){
        assert.equal(result.outcome.terminal,'completed',JSON.stringify({row,result}));
        assert.equal(result.dispatchCertainty,'sent');
        assert.deepEqual(JSON.parse(result.output),row.names);
        const advertised=JSON.parse(await readFile(join(cwd,'c33r1-session.json'),'utf8'));
        assert.equal(advertised.length,row.created?1:0);
        await access(join(cwd,'closed'));
      }else{
        assert.equal(result.outcome.diagnostics[0].code,'CAPABILITY_UNAVAILABLE',row.name);
        assert.equal(result.dispatchCertainty,'not_sent');
        assert.equal(result.outcome.effect,'none');
        await assert.rejects(access(join(cwd,'c33r1-session.json')),{code:'ENOENT'});
      }
    }
  }finally{Server.prototype.listen=original;}
}));

for(const mode of ['legacy','text','mcp','fallback'])test('C33-R1 actual ACP correction with ordered input '+mode,{...linux,timeout:20000},()=>withOwnedRun('C33R1-wire-'+mode,async cwd=>{
  await mkdir(join(cwd,'state'));
  const store=createLocalStateStore(join(cwd,'state'));await store.open();
  const measured=[];
  const endpoint=provider(cwd,'c33r1-correction-'+mode,{
    orderedContent:true,mcpBridge:['mcp','fallback'].includes(mode),controllerIntent:mode==='legacy'?undefined:mode==='text'?'text':'prefer_mcp',
    promptReporter:(_inv,phase,details,prompt)=>{if(phase==='prepared')measured.push({details,prompt});}
  });
  const calls=[];
  const wrapped={...endpoint,async invoke(handle,inv,observe,activity){
    const prepare=inv.prepareContext;
    assert.ok(prepare);
    return endpoint.invoke(handle,{...inv,prepareContext(discovery){
      const context=prepare(discovery);
      calls.push(context);
      return context;
    }},observe,activity);
  }};
  const fx=setup({store,profile,provider:wrapped,maxInvocations:3});
  try{
    const {text:_text,...input}=request({workspaceContext:{cwd},userConstraints:['Literal author (your profileId) 🧪']});
    const result=await(await fx.api.submit({...input,content:[{kind:'text',text:'Ordered task 🧪'},
      {kind:'link',uri:'file:///fixture-link',metadata:{name:'fixture link'}},{kind:'text',text:'Trailing literal'}]})).completion;
    assert.equal(result.status,'finished',JSON.stringify(result.waiting));
    assert.equal(result.assessment.answer,'Exact corrected answer 🧪\n');
    assert.equal(calls.length,2);
    const wire=(await readFile(join(cwd,'c33r1-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(wire.length,2);
    const expected=calls[1].filter(item=>item.ref==='host:decision-error');
    assert.equal(expected.length,1);
    assert.deepEqual(wire[1].context.filter(item=>item.ref==='host:decision-error'),JSON.parse(JSON.stringify(expected)));
    assert.ok(!wire[0].context.some(item=>item.ref==='host:decision-error'));
    assert.equal(measured.length,2);
    for(let i=0;i<wire.length;i++)assert.equal(measured[i].prompt,wire[i].prompt);
    assert.equal(result.events.filter(event=>event.kind==='controller.invalid_proposal').length,1);
  }finally{await fx.api.close();await store.close();}
}));

for(const delivery of ['text','mcp'])test('C34R3 F07 ready native result survives deadline during session.close: '+delivery,{...linux,timeout:15000},()=>withOwnedRun('C34R3-held-close',async cwd=>{
  const directory=join(cwd,'state');await mkdir(directory);
  const store=createLocalStateStore(directory);await store.open();
  const endpoint=provider(cwd,'c34r3-held-close-'+delivery,{controllerIntent:delivery==='mcp'?'prefer_mcp':'text',mcpBridge:delivery==='mcp'});
  let deadline,dispatches=0,unsub;const activity=[];
  const fx=setup({store,profile,provider:endpoint,maxInvocations:3,invocationTimeoutMs:10000,
    schedule(ms,callback){
      if(ms===2000){const timer=setTimeout(callback,ms);return()=>clearTimeout(timer);}
      deadline=callback;return()=>{deadline=undefined;};
    },emit(event){if(event.eventName==='controller.requested')dispatches++;}});
  try{
    const running=await fx.api.submit(request({workspaceContext:{cwd}}),id=>{
      unsub=fx.api.subscribeActivity({operationId:id},event=>activity.push(event));
    });
    await ready(cwd,'r3-close.ready');
    // Native close has received its request only after fully materialized
    // output / proposal finalization. Fire the still-live execution timer.
    deadline?.();
    const saved=await running.completion;
    await unsub?.finish?.();
    assert.equal(saved.status,'finished');
    assert.equal(saved.assessment.answer,'R3 complete before native cleanup');
    assert.equal(dispatches,1);
    assert.equal(saved.events.filter(e=>e.kind==='controller.responded').length,1);
    assert.equal(saved.attempts[0].outcome.terminal,'completed');
    if(delivery==='mcp'){
      assert.ok(activity.some(e=>e.kind==='reasoning'&&e.payload.content.text==='R3 before submission'));
      assert.ok(activity.some(e=>e.kind==='reasoning'&&e.payload.content.text==='R3 after submission'));
      assert.ok(activity.some(e=>e.kind==='reasoning'&&e.payload.content.text==='R5 after publication'));
      assert.ok(activity.some(e=>e.kind==='tool'&&e.nativeKind==='tool_call'&&e.payload.toolCallId==='r3-after'));
      assert.equal(saved.events.filter(e=>e.kind==='findings.published').length,1);
    }
    assert.equal(decodeSnapshot(encodeSnapshot(saved)).kind,'accepted');
  }finally{unsub?.();await fx.api.close();await store.close();}
}));

for(const mode of ['error','cancel']){
  test('C35-R7.4 recorded overflow survives '+mode+' without a normal ACP stop',{...linux,timeout:30000},()=>
    withOwnedRun('C35R7-overflow-'+mode,async cwd=>{
      const endpoint=prefixProvider(cwd,'c20r-limit-over-'+mode,{controllerIntent:'text'});
      const directory=join(cwd,'state');
      const original=createOperationStateStore(directory);
      await original.open();
      const marker=Promise.withResolvers();
      let stop;
      const wrapped={...endpoint,async invoke(handle,invocation,observe,activity){
        stop=new AbortController();
        return endpoint.invoke(handle,{...invocation,signal:AbortSignal.any([invocation.signal,stop.signal])},item=>{
          observe(item);
          if(item.ref==='acp-output-limit')marker.resolve();
        },activity);
      }};
      const {api}=setup({store:original,provider:wrapped,profile,maxInvocations:1,invocationTimeoutMs:null});
      let operationId;
      try{
        const submission=await api.submit(request({workspaceContext:{cwd}}));
        operationId=submission.operation.operationId;
        if(mode==='cancel'){
          await marker.promise;
          stop.abort('client');
        }
        const state=await submission.completion;
        assert.notEqual(state.status,'finished');
        assert.equal(state.assessment,undefined);
      }finally{await api.close();await original.close();}
      const reopened=createOperationStateStore(directory);
      await reopened.open();
      try{
        const state=await reopened.load(operationId);
        const observations=state.events.flatMap(event=>event.observations??[]);
        const limit=observations.filter(item=>item.providerRef==='acp-output-limit');
        assert.equal(limit.length,1);
        assert.equal(limit[0].value.acceptedBytes,captureLimit);
        assert.equal(limit[0].value.historyOmittedEvents,undefined);
        const stopRecord=observations.find(item=>item.providerRef==='acp-stop');
        if(stopRecord)assert.equal(stopRecord.value.stopReason,'cancelled');
      }finally{await reopened.close();}
    }));
}

test('C36.9 ACP resumes only a detached binding and excludes replay across owned processes', linux, () =>
  withOwnedRun('C36-resume', async cwd => {
    const initial = await invoke(provider(cwd,'c36-continuity'), {kind:'controller'});
    assert.equal((await initial.completion).dispatchCertainty,'sent');
    const receipt = await initial.close();
    assert.ok(receipt.controllerBinding);

    const resumed = await invoke(provider(cwd,'c36-continuity'), {kind:'controller', controllerBinding:receipt.controllerBinding});
    assert.equal((await resumed.completion).output,'Current native turn');
    assert.ok((await resumed.close()).controllerBinding);
    await access(join(cwd,'c36-resumed'));
    assert.equal(await readFile(join(cwd,'c36-prompt'),'utf8'),'fixture');
    assert.ok(!JSON.stringify(resumed.observations).includes('Historical replay'));
  }));

test('C36.9 ACP disconnect after restored prompt receipt preserves unknown effect', linux, () =>
  withOwnedRun('C36-restored-prompt-disconnect', async cwd => {
    await using call = await invoke(provider(cwd,'c36-continuity-prompt-disconnect'), {
      kind:'controller', controllerBinding:JSON.stringify([cwd,'native-fixture']),
    });
    const reply = await call.completion;
    assert.equal(reply.dispatchCertainty,'unknown');
    assert.equal(reply.outcome.effect,'unknown');
    assert.equal(await call.close(),undefined);
    await access(join(cwd,'c36-resumed'));
    await access(join(cwd,'c36-prompt'));
    await assert.rejects(access(join(cwd,'c36-new')), {code:'ENOENT'});
    assert.ok(!JSON.stringify(call.observations).includes('Historical replay'));
  }));

for (const [scenario, expected] of [
  ['unsupported','sent'],['rejected','not_sent'],
  ['resume-denied','not_sent'],['resume-busy','not_sent'],['resume-protocol','not_sent'],
]) {
  test('C36.9 ACP resume ' + scenario + ' has a definitive prompt boundary', linux, () =>
    withOwnedRun('C36-resume-' + scenario, async cwd => {
      const call = await invoke(provider(cwd,'c36-continuity-' + scenario), {
        kind:'controller', controllerBinding:JSON.stringify([cwd,'native-fixture']),
      });
      const result = await call.completion;
      assert.equal(result.dispatchCertainty,expected);
      assert.equal(await call.close(),undefined);
      await access(join(cwd,'c36-resumed'));
      if (expected === 'not_sent') {
        assert.equal(result.outcome.effect,'none');
        assert.equal(result.outcome.diagnostics[0].code,'CONTROLLER_RESTORE_UNCONFIRMED');
        await assert.rejects(access(join(cwd,'c36-new')),{code:'ENOENT'});
        await assert.rejects(access(join(cwd,'c36-prompt')),{code:'ENOENT'});
        await assert.rejects(access(join(cwd,'closed')),{code:'ENOENT'});
      } else {
        await access(join(cwd,'c36-new'));
        await access(join(cwd,'c36-prompt'));
      }
    }));
}

for (const mode of ['only','fallback','rejected']) {
  test('C36.9 ACP negotiated load ' + mode + ' fences replay and checks definitive errors', linux, () =>
    withOwnedRun('C36-load-' + mode, async cwd => {
      const call = await invoke(provider(cwd,'c36-continuity-load-' + mode), {
        kind:'controller', controllerBinding:JSON.stringify([cwd,'native-fixture']),
      });
      const result = await call.completion;
      const receipt = await call.close();
      await assert.rejects(access(join(cwd,'c36-new')),{code:'ENOENT'});
      if (mode === 'only') await assert.rejects(access(join(cwd,'c36-resumed')),{code:'ENOENT'});
      else await access(join(cwd,'c36-resumed'));
      if (mode === 'rejected') {
        assert.equal(result.dispatchCertainty,'not_sent');
        await assert.rejects(access(join(cwd,'c36-loaded')),{code:'ENOENT'});
        await assert.rejects(access(join(cwd,'c36-prompt')),{code:'ENOENT'});
        return;
      }
      await access(join(cwd,'c36-loaded'));
      assert.equal(result.output,'Current native turn');
      assert.ok(receipt.controllerBinding);
      assert.ok(!JSON.stringify(call.observations).includes('Historical replay'));
      assert.ok(!call.observations.some(item=>item.ref.startsWith('acp-compaction-')));
      assert.equal(call.observations.find(item=>item.ref==='acp-controller-resumed')?.value.method,'load');
    }));
}

for (const mode of ['disconnect','hold']) {
  test('C36.9 ACP does not send a prompt after interrupted restoration: '+mode, linux, () =>
    withOwnedRun('C36-restore-'+mode, async cwd => {
      const stop = new AbortController();
      await using call = await invoke(provider(cwd,'c36-continuity-resume-'+mode), {
        kind:'controller', controllerBinding:JSON.stringify([cwd,'native-fixture']),signal:stop.signal,
      });
      if (mode === 'hold') {
        await ready(cwd,'c36-resume-held');
        stop.abort('user');
      }
      const result = await call.completion;
      assert.equal(result.dispatchCertainty,'not_sent');
      assert.equal(result.outcome.effect,'none');
      assert.equal(result.outcome.diagnostics[0].code,mode === 'hold' ? 'CANCELLED' : 'CONTROLLER_RESTORE_UNCONFIRMED');
      assert.ok(result.outcome.diagnostics.some(item=>item.code==='CONTROLLER_RESTORE_UNCONFIRMED'));
      assert.equal(result.output,undefined);
      assert.equal(await call.close(),undefined);
      await access(join(cwd,'c36-resumed'));
      await assert.rejects(access(join(cwd,'c36-new')),{code:'ENOENT'});
      await assert.rejects(access(join(cwd,'c36-prompt')),{code:'ENOENT'});
      assert.ok(!JSON.stringify(call.observations).includes('Historical replay'));
      assert.ok(!call.observations.some(item=>item.ref==='acp-controller-resumed'));
    }));
}

test('C36.9 ACP close rejection withholds the binding and preserves the completed result', linux, () =>
  withOwnedRun('C36-close', async cwd => {
    const call = await invoke(provider(cwd,'c36-continuity-close-failed'), {kind:'controller'});
    assert.equal((await call.completion).output,'Current native turn');
    assert.equal(await call.close(),undefined);
  }));

test('C36.10 ACP compaction keeps ordered native patches independent of the answer', linux, () =>
  withOwnedRun('C36-compaction', async cwd => {
    const call = await invoke(provider(cwd,'c36-continuity-compaction'), {kind:'controller'});
    assert.equal((await call.completion).output,'Current native turn');
    await call.close();
    const values = call.observations.filter(item=>/^acp-compaction-\d+$/.test(item.ref)).map(item=>item.value);
    assert.deepEqual(values,[
      {kind:'compaction_update',compactionId:'one',status:'in_progress',error:'earlier warning',_meta:{sequence:1}},
      {kind:'compaction_summary_chunk',compactionId:'one',content:{type:'text',text:'first'}},
      {kind:'compaction_summary_chunk',compactionId:'one',content:{type:'text',text:'second'}},
      {kind:'compaction_update',compactionId:'one',status:'in_progress',summary:[{type:'text',text:'replacement'}],error:null},
      {kind:'compaction_update',compactionId:'one',status:'completed',summary:[],_meta:null},
      {kind:'compaction_update',compactionId:'two',status:'completed'},
      {kind:'compaction_summary_chunk',compactionId:'three',content:{type:'text',text:'partial'}},
      {kind:'compaction_update',compactionId:'four',status:'future_status'},
    ]);
    assert.deepEqual(call.observations.find(item=>item.ref==='acp-compaction-coverage')?.value,
      {kind:'native_compaction_coverage',interrupted:['three'],omittedUpdates:0,interruptionCoverage:'unknown'});
  }));

test('C36.9 ACP carries the detached binding through the Operation journal', linux, () =>
  withOwnedRun('C36-binding', async cwd => {
    const endpoint = provider(cwd,'c36-continuity-operation',{controllerIntent:'text',mcpBridge:true});
    const {api} = setup({provider:endpoint,profile,maxInvocations:2,
      context:{controllerMaxBytes:16 * 1024}, extraCatalog:[{kind:'role',value:{id:'large-role',
        preferredProfiles:[profile.profileId],instructions:'Catalog entry body '.repeat(1500)}}]});
    try {
      const state = await (await api.submit(request({text:'Original text selected after native resume',workspaceContext:{cwd}}))).completion;
      assert.equal(state.assessment?.answer,'Resumed Controller');
      const restored = decodeSnapshot(encodeSnapshot(state));
      assert.equal(restored.kind,'accepted');
      const receipts = restored.value.events.filter(item => item.kind === 'attempt.outcome');
      assert.equal(receipts.length,2);
      assert.ok(receipts[0].controllerBinding);
      assert.equal(receipts[1].controllerBinding,receipts[0].controllerBinding);
      assert.equal(receipts[1].observations.find(item => item.providerRef === 'acp-controller-resumed')
        ?.value.bridgeDiscovery,'list_observed');
      assert.ok(!JSON.stringify(receipts.flatMap(item => item.observations)).includes('Historical replay'));
    } finally {
      await api.close();
    }
  }));

test('C36.9 ACP reuses a detached binding after reopening the Operation store', linux, () =>
  withOwnedRun('C36-reopen', async cwd => {
    const directory = join(cwd,'state');
    const endpoint = () => provider(cwd,'c36-continuity-reopen',{controllerIntent:'text'});
    const original = createOperationStateStore(directory);
    await original.open();
    const first = setup({store:original,provider:endpoint(),profile,maxInvocations:2});
    let waiting;
    try {
      waiting = await (await first.api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(waiting.waiting?.kind,'question');
    } finally {
      await first.api.close();
      await original.close();
    }

    const reopened = createOperationStateStore(directory);
    await reopened.open();
    const second = setup({store:reopened,provider:endpoint(),profile,maxInvocations:2,idPrefix:'reopened-'});
    try {
      const state = await (await second.api.resume(waiting.operationId,{
        requestId:'c36-reopen-answer',questionId:waiting.waiting.questionId,text:'Next input',
      })).completion;
      assert.equal(state.assessment?.answer,'Resumed Controller');
      await access(join(cwd,'c36-resumed'));
      const history = state.events.flatMap(event => event.observations ?? []);
      assert.deepEqual(history.filter(item => item.value?.kind === 'compaction_update' &&
        item.value.compactionId === 'before-reopen').map(item => item.value.summary),
      [[{type:'text',text:'Summary before reopening'}]]);
    } finally {
      await second.api.close();
      await reopened.close();
    }
  }));

test('C36.9 ACP switching away and back creates a fresh binding before reuse', linux, () =>
  withOwnedRun('C36-switch-binding', async cwd => {
    const store = createOperationStateStore(join(cwd,'state'));
    await store.open();
    let state;
    try {
      const alternate = { ...profile, providerId:'other-acp' };
      const sequence = [profile, alternate, profile, profile];
      for (const [index, selected] of sequence.entries()) {
        const endpoint = provider(cwd,'c36-continuity-switch',{controllerIntent:'text', providerId:selected.providerId});
        const {api} = setup({store,provider:endpoint,profile:selected,maxInvocations:4,
          idPrefix:`switch-${index}-`,configurationRef:`config-${selected.providerId}`});
        try {
          const submission = state
            ? await api.resume(state.operationId,{requestId:`switch-${index}`,text:'Continue the operation'})
            : await api.submit(request({configurationRef:'config-acp',workspaceContext:{cwd}}));
          state = await submission.completion;
          assert.equal(state.assessment?.answer,index === 3 ? 'Restored' : 'Fresh');
        } finally {
          await api.close();
        }
      }
      const bindings = state.events.filter(event => event.kind === 'attempt.outcome').map(event => event.controllerBinding);
      assert.equal(bindings.length,4);
      assert.ok(bindings.every(Boolean));
      assert.equal(new Set(bindings).size,3);
      assert.equal(bindings[2],bindings[3]);
    } finally {
      await store.close();
    }
  }));
