import assert from 'node:assert/strict';
import {channel} from 'node:diagnostics_channel';
import {readFileSync} from 'node:fs';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {registerHooks} from 'node:module';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createAcpProvider} from '../../src/adapters/acp/provider.js';
import {createAuthorityGrant} from '../../src/main/index.js';
import {legacyAcpControllerEvidence} from '../../src/adapters/acp/legacy-continuity.js';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {providerEvidenceRef} from '../../src/application/evidence-identity.js';
import {applyEvent, controllerContinuation} from '../../src/core/operation.js';
import {decodeSnapshot, encodeSnapshot} from '../../src/core/snapshot.js';
import {setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';
import {readInvocationPrompt} from '../fixtures/read-invocation-prompt.js';

const peer = fileURLToPath(new URL('../fixtures/c36r15-acp-lifecycle-peer.js', import.meta.url));
const setterDiagnostic = Buffer.from('R15 setter diagnostic: проверка\n');
const profile = {providerId:'fixture', profileId:'primary', model:'second'};
const linux = {skip:process.platform !== 'linux', timeout:15_000};
const methods = rows => rows.map(row => row.method);

async function scenario(cwd) {
  const trace = join(cwd, 'wire.jsonl');
  await writeFile(trace, '');
  const read = async () => (await readFile(trace, 'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
  let operationId;
  let turn = 0;
  return {
    read,
    async run(capability, {forcePreflight = false, failure = '', stopAt, timeout, text, originalRef, alterReceipt, interruptOn, gateFinalProcess = false, afterGrace = false, extraReport = false, independent = false, providerCwd, closeAt = 'stop', gateReply = false, expectRecovery = false, expectUnresolved = false, expectDelivery = false, setupGrace, realTimers=false, beforeRelease, captureNative=false,omitOptionalDiagnostic=false} = {}) {
      turn++;
      const offset = (await read()).length;
      const readTurn = async () => (await read()).slice(offset);
      const requestId = 'input-' + turn;
      const input = {requestId, text:text ?? 'R15 requested turn ' + turn};
      const store = createOperationStateStore(join(cwd, 'state'));
      await store.open();
      const provider = createAcpProvider({providerId:profile.providerId, configuration:{
        controllerIntent:'text',
        mcpBridge:Boolean(originalRef),
        launch:{command:process.execPath, args:[peer, trace, capability, failure, originalRef ?? '']},
      }});
      const gate = Promise.withResolvers();
      const replyReady = Promise.withResolvers();
      const closeGate=Promise.withResolvers(), reachedClose=Promise.withResolvers(), aborted=Promise.withResolvers();
      const executor = providerCwd || gateReply || interruptOn || omitOptionalDiagnostic || stopAt==='post-result-close' ? {...provider,
        async close(handle) {
          if(setupGrace==='after'){reachedClose.resolve();await closeGate.promise;}
          const result=await provider.close(handle);
          if(stopAt==='post-result-close' || afterGrace && setupGrace!=='after') { reachedClose.resolve(); await closeGate.promise; }
          return result;
        }, async invoke(handle, invocation, ...args) {
        const delegated = {...invocation,...(forcePreflight && {requiredCapabilities:['unsupported-test-capability']}),...(providerCwd && {workspaceContext:{cwd:providerCwd}})};
        if(stopAt==='post-result-close') invocation.signal.addEventListener('abort',()=>aborted.resolve(),{once:true});
        if (gateReply) {
          const report = delegated.reportControllerSetupReceipt;
          const extra = extraReport && args[0]({ref:'extra-provider-report',kind:extraReport==='model'?'model':'provider_report',sourceId:invocation.attemptId,
            completeness:'complete',value:{text:'A genuine provider report that is not a scoped setup diagnostic'}});
          delegated.reportControllerSetupReceipt = receipt => {
            // A correlated callback is not a grant to report another attempt.
            report?.({...receipt,outcome:{...receipt.outcome,attemptId:'unrelated-attempt'}});
            const scoped = alterReceipt ? alterReceipt(structuredClone(receipt)) : receipt;
            if (extra) scoped.outcome.outputRefs.push({ref:extra,kind:'output',source:'provider_reported'});
            report?.(scoped);
            report?.(scoped); // replay of the exact negative fact
          };
        }
        const nativeCleanup = Promise.withResolvers();
        const observe = args[0];
        args[0] = item => {
          if(omitOptionalDiagnostic&&item.ref==='acp-error')return undefined;
          const ref = observe(item);
          if (interruptOn === item.ref) setImmediate(expireAfterReply);
          if (interruptOn==='sync:'+item.ref) expireAfterReply();
          if (item.ref === 'acp-process') nativeCleanup.resolve();
          return ref;
        };
        const result = await provider.invoke(handle, delegated, ...args);
        if (gateFinalProcess) await nativeCleanup.promise;
        if (gateReply) { replyReady.resolve(result); await gate.promise; }
        return result;
      }} : provider;
      // A loaded runner may take longer to launch the peer than any short
      // wall-clock deadline. Capture only this invocation's deadline timer;
      // cleanup and other scheduling retain their normal timers.
      const gateBudget = realTimers?1500:60_001;
      let expireAfterReply;
      const gatedDeadline = closeAt === 'deadline' && {
        invocationTimeoutMs:gateBudget,
        schedule(ms, expire) {
          if(afterGrace && !realTimers && ms===2000) { const task=setImmediate(expire); return ()=>clearImmediate(task); }
          if (ms !== gateBudget) {
            const timer = setTimeout(expire,ms);
            return () => clearTimeout(timer);
          }
          assert.equal(expireAfterReply,undefined,'one outstanding invocation deadline');
          expireAfterReply = expire;
          const timer=realTimers?setTimeout(expire,ms):undefined;
          return () => { expireAfterReply = undefined;clearTimeout(timer); };
        },
      };
      const authority=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:[profile.profileId]});
      const {api} = setup({authority,store, provider:executor, profile, idPrefix:'r15-' + turn + '-', maxInvocations:20,
        ...(timeout && {invocationTimeoutMs:timeout}),...gatedDeadline});
      let id;
      let state;let beforeLate;let nativeResult;
      // Child-side write completion alone does not mean RO has consumed stderr.
      // Observe this exact child's pipe after the adapter attached its synchronous
      // data handler. The final assertion below independently checks persistence.
      const spawn = channel('child_process');
      let received = Buffer.alloc(0);
      const watch = ({process:child}) => child.once('spawn', () => {
        if (child.spawnargs.includes(trace)) child.stderr.on('data', chunk => {
          received = Buffer.concat([received, chunk], Math.min(setterDiagnostic.length, received.length + chunk.length));
        });
      });
      if (stopAt === 'setter-held') spawn.subscribe(watch);
      try {
        const op = operationId && !independent
          ? await api.resume(operationId, input)
          : await api.submit(request({...input, workspaceContext:{cwd}}));
        id = op.operation.operationId;
        if (!independent) {
          operationId ??= id;
          assert.equal(id, operationId);
        }
        if (stopAt) {
          if(stopAt==='post-result-close') await reachedClose.promise;
          else if (stopAt === 'adapter-reply') await replyReady.promise;
          else {
            const deadline = performance.now() + 4000;
            while (!(await readTurn()).some(row => row.method === stopAt) ||
                stopAt === 'setter-held' && !received.equals(setterDiagnostic)) {
              assert.ok(performance.now() < deadline, 'Did not reach peer/Host barrier: ' + stopAt);
              await delay(10);
            }
          }
          if(stopAt==='post-result-close') {
            const stopped=closeAt==='shutdown'?api.close():api.closeOwnedOperation(id,()=>true);
            await aborted.promise; closeGate.resolve(); await stopped;
          } else if (closeAt === 'shutdown') await api.close();
          else if (closeAt === 'attachment') await api.closeOwnedOperation(id, () => true);
          else if (closeAt === 'deadline') {
            assert.equal(stopAt,'adapter-reply');
            assert.equal(typeof expireAfterReply,'function');
            if(!realTimers)expireAfterReply();
          } else await api.cancel(id);
        }
        state = await op.completion;
        if(afterGrace){
          assert.equal(state.events.findLast(e=>e.kind==='attempt.outcome')?.controllerCompletedReplacementFrom,undefined);
          await reachedClose.promise; beforeLate=await store.load(id);
          await beforeRelease?.({api,id,state:beforeLate,authority}); closeGate.resolve();
          const until=performance.now()+4000;
          while(closeAt!=='shutdown' && !(await api.inspect(id)).events.some(e=>setupGrace ? e.late&&e.observations?.some(b=>b.ref.startsWith('host:cleanup-detached:')) : e.controllerCompletedReplacementFrom)){
            assert.ok(performance.now()<until,'late close receipt was not acknowledged'); await delay(5);
          }
        }
        if (gateReply) {
          const attested = await replyReady.promise;nativeResult=attested;
          if (captureNative) { /* Test code independently verifies the final typed facts. */ } else if (gateFinalProcess) { assert.equal(attested.dispatchCertainty,'sent'); } else if (expectDelivery) {
            assert.equal(attested.dispatchCertainty,'not_sent');
          } else if (expectUnresolved) assert.equal(attested.controllerRestoreUnresolved,true);
          else assert.equal(attested.controllerRecoveryBinding, expectRecovery);
          // Both handle close and the operation completion have preceded
          // this final invoke return. The correlated setup fact must already
          // be durable; deferring it to this receipt is not sufficient.
          if (!captureNative && !expectDelivery && !gateFinalProcess) assert.ok(state.events.some(event => expectUnresolved ? event.controllerRestoreUnresolvedFrom !== undefined : event.controllerRecoveryBinding === expectRecovery));
          gate.resolve();
        }
        assert.equal(state.operationId, id);
      } finally {
        gate.resolve(); closeGate.resolve();
        if (stopAt === 'setter-held') spawn.unsubscribe(watch);
        try { await api.close(); } finally { await store.close(); }
      }
      const reopened = createOperationStateStore(join(cwd, 'state'));
      await reopened.open();
      try {
        const persisted = await reopened.load(id);
        assert.ok(persisted, 'Operation is readable after closing both owners');
        assert.equal(persisted.status, state.status);
        assert.equal(persisted.operationId, id);
        const attempt = persisted.attempts.at(-1);
        const receipts = persisted.events.filter(event => event.kind === 'attempt.outcome' &&
          event.outcome.attemptId === attempt?.attemptId);
        return {state, beforeLate,nativeResult,persisted, receipts, rows:await readTurn(), input};
      } finally { await reopened.close(); }
    },
  };
}

function completed(result, sessionId, method) {
  const {state, rows, input} = result;
  assert.equal(state.status, 'finished', JSON.stringify(state.waiting));
  assert.equal(state.assessment?.answer, 'completed ' + sessionId);
  assert.deepEqual(methods(rows).filter(step => step !== 'fetch'),
    ['initialize', method, ...(method === 'new' ? ['allocated'] : []), 'set', 'prompt', 'close']);
  assert.ok(rows.filter(row => row.sessionId !== undefined).every(row => row.sessionId === sessionId));
  assert.equal(rows.find(row => row.method === 'set').value, profile.model);
  const prompt = rows.find(row => row.method === 'prompt');
  assert.equal(prompt.model, profile.model);
  assert.equal(prompt.text.split(input.text).length - 1, 1);
  return prompt;
}

function refused(result) {
  assert.equal(result.state.waiting?.reason.code, 'CONTROLLER_RESTORE_UNCONFIRMED',
    JSON.stringify({status:result.state.status, waiting:result.state.waiting, methods:methods(result.rows)}));
  assert.deepEqual(methods(result.rows), result.rows.length ? ['initialize'] : []);
}

function diagnostic(t, ...turns) {
  t.diagnostic(JSON.stringify(turns.map(({state, rows, receipts}) => ({
    operationId:state.operationId, status:state.status, reason:state.waiting?.reason.code,
    wire:rows.map(({text, sessionId, ...entry}) => ({...entry,
      ...(sessionId && {sessionId:sessionId.length < 20 ? sessionId : sessionId.slice(0, 2), idBytes:Buffer.byteLength(sessionId)}),
      ...(text && {promptBytes:Buffer.byteLength(text)})})),
    receipts:receipts.map(({late, dispatchCertainty, controllerRecoveryBinding, controllerPriorRetired, observations, outcome}) => ({
      late, dispatchCertainty, terminal:outcome.terminal, diagnostics:outcome.diagnostics,
      controllerRecoveryBinding, controllerPriorRetired,
      observations:observations?.filter(item => ['acp-stderr', 'acp-process', 'acp-setup-phase'].includes(item.providerRef)),
    })),
  }))));
}

test('R15 SDK late diagnostic can only preserve a correlated setup restriction', linux, () =>
  withOwnedRun('r15-sdk-receipt', async cwd => {
    const {run} = await scenario(cwd);
    completed(await run('resume'), 'S1', 'new');
    const {persisted, receipts} = await run('resume', {failure:'missing-stop-set', stopAt:'setter-held'});
    const [primary, late] = receipts;
    const route = persisted.attempts.at(-1).route;
    const primaryIndex = persisted.events.indexOf(primary);
    const lateIndex = persisted.events.indexOf(late);
    const before = persisted.events.slice(0, lateIndex);
    const read = events => controllerContinuation(events, persisted.attempts, route, legacyAcpControllerEvidence);
    const target = {attemptId:late.outcome.attemptId, binding:JSON.stringify([cwd,'S2']), restoreRequired:true, recoveryOnly:true};
    assert.notDeepEqual(read(before.slice(0, primaryIndex)), target);
    assert.deepEqual(read(before), target);
    assert.deepEqual(read([...before, late]), target);
    const roundtrip = decodeSnapshot(encodeSnapshot(persisted, legacyAcpControllerEvidence), legacyAcpControllerEvidence);
    assert.equal(roundtrip.kind, 'accepted');
    assert.deepEqual(read(roundtrip.value.events), target);
    assert.equal(applyEvent(persisted, late, undefined, legacyAcpControllerEvidence).kind, 'duplicate');

    const stderr = receipt => receipt.observations.find(item => item.providerRef === 'acp-stderr');
    const stderrPointer = receipt => receipt.outcome.outputRefs.find(item => item.ref === stderr(receipt).ref);
    const primaryProof = primary.observations.find(item => item.providerRef === 'acp-controller-continuity-resume');
    assert.ok(primaryProof);
    const alternate = [...before.slice(0, primaryIndex), structuredClone(primary), ...before.slice(primaryIndex + 1), structuredClone(late)];
    for (const receipt of [alternate[primaryIndex], alternate.at(-1)]) receipt.outcome.diagnostics[0].ref = primaryProof.ref;
    assert.deepEqual(read(alternate), target, 'A valid supplemental prefix need not be the primary diagnostic');

    const diagnosticValue = (text, receivedBytes, completeness) => {
      const altered = structuredClone(late);
      Object.assign(stderr(altered), {value:{text, receivedBytes}, completeness});
      return read([...before, altered]);
    };
    for (const [prefix, count, completeness] of [
      [Buffer.from('чай'), 6, 'complete'],
      [Buffer.from([0x61, 0x80, 0xef, 0xbf, 0xbd]), 5, 'truncated'],
      [Buffer.concat([Buffer.alloc(65534, 0x62), Buffer.from([0xf0, 0x9f])]), 65538, 'truncated'],
    ]) assert.deepEqual(diagnosticValue(prefix.toString('utf8'), count, completeness), target);
    for (const [text, count, completeness] of [
      ['x', 65537, 'truncated'], ['x\uFFFD', 19, 'complete'], ['☀☀\uFFFD', 4, 'truncated'],
      ['\uD800', 3, 'complete'],
    ]) assert.equal(diagnosticValue(text, count, completeness)?.blocked, true,
      'Impossible captured prefix: ' + JSON.stringify({text, count, completeness}));

    const variants = [
      receipt => { stderr(receipt).provenance.sourceId = 'foreign-attempt'; },
      receipt => { stderrPointer(receipt).ref = 'foreign-ref'; },
      receipt => { stderrPointer(receipt).providerRef = 'unrelated-alias'; },
      receipt => { receipt.observations.unshift({...stderr(receipt), ref:'acp-stderr'}); },
      receipt => { receipt.outcome.outputRefs.push(stderrPointer(receipt)); },
      receipt => { receipt.outcome.outputRefs.reverse(); },
      receipt => { receipt.observations.reverse(); },
      receipt => { delete stderr(receipt).value; },
      receipt => { receipt.observations = receipt.observations.filter(item => item !== stderr(receipt)); },
      receipt => { receipt.outcome.usage.inputTokens = 1; },
      receipt => { receipt.dispatchCertainty = 'unknown'; receipt.outcome.effect = 'unknown'; },
      receipt => { receipt.dispatchCertainty = 'sent'; },
      receipt => { stderr(receipt).provenance.kind = 'provider_tool'; },
      receipt => { stderr(receipt).source = 'model_claim'; stderr(receipt).provenance.kind = 'model'; },
      receipt => { receipt.findings = [{findingId:'claim',claim:'x',subject:'x'}]; },
    ];
    for (const mutate of variants) {
      const conflicting = structuredClone(late);
      mutate(conflicting);
      assert.equal(read([...before, conflicting])?.blocked, true, mutate.toString());
      assert.equal(read([...before, conflicting, late])?.blocked, true, 'A valid diagnostic cannot clear a contradiction');
    }
  }));

for (const method of ['resume', 'load']) {
  for (const target of ['first', 'restored', 'replacement']) {
    test('R15 SDK addressed Stop with captured setter stderr: ' + method + '/' + target, linux, t =>
      withOwnedRun('r15-sdk-stop', async cwd => {
        const {run} = await scenario(cwd);
        if (target !== 'first') completed(await run(method), 'S1', 'new');
        const stopped = await run(method, {failure:target === 'replacement' ? 'missing-stop-set' : 'stop-set',
          stopAt:'setter-held', text:'R15 withdrawn input text'});
        diagnostic(t, stopped);
        const sessionId = target === 'replacement' ? 'S2' : 'S1';
        assert.equal(stopped.state.status, 'cancelled');
        assert.deepEqual(methods(stopped.rows), ['initialize',
          ...(target !== 'first' ? [method] : []),
          ...(target !== 'restored' ? ['new', 'allocated'] : []), 'set', 'setter-held', 'close', 'close-refused']);
        assert.equal(stopped.rows.find(row => row.method === 'set').value, profile.model);
        assert.ok(stopped.rows.slice(-4).every(row => row.sessionId === sessionId));
        const initial = stopped.receipts.find(receipt => !receipt.late);
        const late = stopped.receipts.find(receipt => receipt.late);
        assert.equal(initial?.outcome.terminal, 'cancelled');
        assert.equal(initial?.dispatchCertainty, 'not_sent');
        assert.equal(late?.outcome.terminal, 'cancelled');
        assert.equal(late?.dispatchCertainty, 'not_sent');
        const stderr = late.observations?.find(item => item.providerRef === 'acp-stderr');
        const captured = 'R15 setter diagnostic: проверка\n';
        assert.deepEqual(stderr?.value, {text:captured, receivedBytes:Buffer.byteLength(captured)},
          'The Host must have captured stderr in the final persisted receipt');
        assert.equal(stderr.ref, providerEvidenceRef(stopped.state.operationId, late.outcome.attemptId, 'acp-stderr'));
        assert.ok(late.outcome.outputRefs.some(pointer => pointer.ref === stderr.ref));
        assert.equal(late.outcome.diagnostics[0].ref, stderr.ref);
        assert.ok(late.observations.some(item => item.providerRef === 'acp-process'));
        const restored = await run(method, {originalRef:stopped.input.requestId});
        diagnostic(t, restored);
        const prompt = completed(restored, sessionId, method);
        assert.ok(!prompt.text.includes(stopped.input.text), 'Withdrawn input appeared in the automatic prompt');
        assert.deepEqual(restored.rows.find(row => row.method === 'fetch'), {
          method:'fetch', ref:stopped.input.requestId, value:stopped.input.text, source:'user',
        });
        const sameText = await run(method, {text:stopped.input.text});
        diagnostic(t, sameText);
        const next = completed(sameText, sessionId, method);
        const userTurns = readInvocationPrompt(next.text).context.find(item => item.ref === 'host:invocation-context').value.userTurns;
        assert.equal(userTurns.latest.ref, sameText.input.requestId);
        assert.notEqual(sameText.input.requestId, stopped.input.requestId);
      }));
  }
}

test('R15 SDK a changed working directory keeps an unresolved session fenced', linux, () =>
  withOwnedRun('r15-sdk-workspace', async cwd => {
    const {run} = await scenario(cwd);
    const other = join(cwd, 'other');
    await mkdir(other);
    const failed = await run('close-only', {failure:'deny-set'});
    assert.equal(failed.receipts[0].controllerRecoveryBinding, JSON.stringify([cwd,'S1']));
    const refusedScope = await run('resume', {providerCwd:other});
    refused(refusedScope);
    assert.equal(refusedScope.state.waiting?.reason.resource, 'controller_recovery_route_unavailable');
    assert.deepEqual(methods(refusedScope.rows), ['initialize']);
    completed(await run('resume'), 'S1', 'resume');
  }));

for (const prior of [false, true]) {
  const failures = ['new-internal', 'new-cancelled', 'new-eof', 'new-empty', 'new-malformed', 'new-malformed-auth', 'new-other', 'new-other-eof', 'new-stop', 'new-timeout'];
  if (prior) failures.push('new-excluded');
  for (const failure of failures) {
    test('R15 SDK lost new result after allocation: ' + (prior ? 'replacement/' : 'initial/') + failure, linux, t =>
      withOwnedRun('r15-sdk-new', async cwd => {
        const {run, read} = await scenario(cwd);
        if (prior) completed(await run('resume'), 'S1', 'new');
        const failed = await run('resume', {failure:(prior ? 'missing-' : '') + failure,
          ...(failure === 'new-stop' && {stopAt:'allocated'}),
          ...(failure === 'new-timeout' && {timeout:1500})});
        diagnostic(t, failed);
        assert.deepEqual(methods(failed.rows), ['initialize', ...(prior ? ['resume'] : []), 'new', 'allocated',
          ...(failure === 'new-other-eof' ? ['returning-error-and-eof'] : [])]);
        assert.equal(failed.rows.find(row => row.method === 'allocated').sessionId, prior ? 'S2' : 'S1');
        assert.equal(failed.receipts[0]?.dispatchCertainty, 'not_sent');
        if (failure === 'new-other-eof') {
          const code = failed.rows.at(-1).code;
          assert.equal(code, -32123);
          assert.ok(failed.receipts.some(receipt => receipt.observations?.some(item =>
            item.providerRef === 'acp-error' && item.value.code === code)));
        }
        if (failure === 'new-stop') assert.equal(failed.state.status, 'cancelled');
        if (failure === 'new-timeout') {
          assert.equal(failed.receipts[0].outcome.diagnostics[0].code, 'DEADLINE_EXCEEDED');
        }
        if (failure === 'new-eof') {
          const observation = failed.receipts.flatMap(receipt => receipt.observations ?? [])
            .find(item => item.providerRef === 'acp-process');
          assert.equal(observation?.value.exitCode, 0);
        }
        const first = await run('resume');
        const second = await run('resume');
        diagnostic(t, first, second);
        const newCount = (await read()).filter(row => row.method === 'new').length;
        if (failure === 'new-eof') {
          const independent = await run('resume', {independent:true});
          diagnostic(t, independent);
          assert.notEqual(independent.state.operationId, failed.state.operationId);
          const priorAllocations = [failed, first, second].flatMap(turn => turn.rows)
            .filter(row => row.method === 'allocated').length + Number(prior);
          completed(independent, 'S' + (priorAllocations + 1), 'new');
        }
        refused(first);
        refused(second);
        assert.equal(newCount, prior ? 2 : 1);
      }));
  }
}

for (const prior of [false, true]) {
  test('R15 SDK oversized unclosed ' + (prior ? 'replacement' : 'first') + ' ID cannot become a recovery address', linux, () =>
    withOwnedRun('r15-sdk-oversized', async cwd => {
      const {run} = await scenario(cwd);
      if (prior) completed(await run('resume'), 'S1', 'new');
      const failed = await run('resume', {failure:(prior ? 'missing-' : '') + 'new-oversized-close-refused'});
      assert.deepEqual(methods(failed.rows), ['initialize', ...(prior ? ['resume'] : []), 'new', 'allocated', 'close', 'close-refused']);
      const allocated = failed.rows.find(row => row.method === 'allocated').sessionId;
      assert.ok(Buffer.byteLength(allocated) > 4096);
      assert.equal(failed.rows.at(-1).sessionId, allocated);
      assert.equal(failed.receipts[0].controllerRecoveryBinding, false);
      assert.ok(!JSON.stringify(failed.persisted).includes(allocated));
      refused(await run('resume'));
      refused(await run('resume'));
    }));
}

test('R15 SDK addressed Stop on the first admission check after new returns a valid ID', linux, () =>
  withOwnedRun('r15-sdk-stop-after-id', async cwd => {
    const trace = join(cwd, 'wire.jsonl');
    await writeFile(trace, '');
    const provider = createAcpProvider({providerId:profile.providerId, configuration:{
      controllerIntent:'text', launch:{command:process.execPath, args:[peer, trace, 'resume', 'stop-after-id', '']},
    }});
    const stop = new AbortController();
    const handle = await provider.open(profile, stop.signal);
    try {
      const result = await provider.invoke(handle, {
        kind:'controller', operationId:'op', attemptId:'attempt', actionId:'controller', profile,
        workspaceContext:{cwd}, objective:'withdrawn turn', instructions:[], context:[], userConstraints:[],
        authorityRef:'grant', timeoutMs:null, signal:stop.signal, userStopped:() => stop.signal.aborted,
        dispatchRefusal() {
          // No timer race: before the SDK handoff there is no peer allocation;
          // the next admission check runs after the SDK validated the response.
          if (!stop.signal.aborted && readFileSync(trace, 'utf8').includes('"method":"allocated"')) stop.abort('user');
          return stop.signal.aborted ? 'CANCELLED' : undefined;
        },
      }, () => {});
      assert.equal(result.outcome.terminal, 'cancelled');
      assert.equal(result.dispatchCertainty, 'not_sent');
      assert.equal(result.controllerRecoveryBinding, JSON.stringify([cwd, 'S1']));
      const rows = (await readFile(trace, 'utf8')).trim().split('\n').map(JSON.parse);
      assert.deepEqual(methods(rows), ['initialize', 'new', 'allocated', 'close', 'close-refused']);
      assert.ok(rows.slice(2).every(row => row.sessionId === 'S1'));
    } finally { await provider.close(handle); }
  }));

for (const failure of ['eof', 'auth', 'internal']) {
  test('R15 SDK retired A and failed replacement initialize before B new: ' + failure, linux, () =>
    withOwnedRun('r15-sdk-pre-replacement', async cwd => {
      // This established R9 shim drops the local connection only after the
      // SDK correlates a real session-not-found reply for its known A.
      const boundary = new URL('../fixtures/c36r9-acp-release-boundary.js', import.meta.url).href;
      const hook = registerHooks({resolve(specifier, context, next) {
        if (specifier === '@agentclientprotocol/sdk' && context.parentURL?.endsWith('/adapters/acp/provider.js')) {
          return {shortCircuit:true, url:boundary};
        }
        return next(specifier, context);
      }});
      try {
        const {run} = await scenario(cwd);
        completed(await run('resume'), 'S1', 'new');
        const failed = await run('resume', {failure:'missing-then-initialize-' + failure});
        assert.deepEqual(methods(failed.rows), ['initialize', 'resume', 'initialize']);
        assert.equal(failed.rows[1].sessionId, 'S1');
        const receipt = failed.receipts[0];
        assert.equal(receipt.dispatchCertainty, 'not_sent');
        assert.equal(receipt.controllerPriorRetired, true);
        assert.equal(receipt.controllerRecoveryBinding, undefined);
        assert.equal(failed.state.waiting?.reason.code, failure === 'auth' ? 'PERMISSION_DENIED' : 'PROVIDER_START_FAILED');
        completed(await run('resume'), 'S2', 'new');
        completed(await run('resume'), 'S2', 'resume');
        assert.deepEqual(receipt.observations.find(row => row.providerRef === 'acp-setup-phase')?.value,
          {phase:'before_acquisition', scope:'replacement'});
      } finally { hook.deregister(); }
    }));
}

test('R15 SDK retired A and local write failure before B handoff in same process', linux, () =>
  withOwnedRun('r15-sdk-pre-replacement-queue', async cwd => {
    const boundary = new URL('../fixtures/c36r15-acp-pre-new-boundary.js', import.meta.url).href;
    const hook = registerHooks({resolve(specifier, context, next) {
      if (specifier === '@agentclientprotocol/sdk' && context.parentURL?.endsWith('/adapters/acp/provider.js')) {
        return {shortCircuit:true, url:boundary};
      }
      return next(specifier, context);
    }});
    try {
      const {run} = await scenario(cwd);
      completed(await run('resume'), 'S1', 'new');
      const failed = await run('resume', {failure:'missing-local-before-new'});
      assert.deepEqual(methods(failed.rows), ['initialize', 'resume']);
      assert.equal(failed.rows[1].sessionId, 'S1');
      const receipt = failed.receipts[0];
      assert.equal(receipt.dispatchCertainty, 'not_sent');
      assert.equal(receipt.controllerPriorRetired, true);
      assert.equal(receipt.controllerRecoveryBinding, undefined);
      assert.equal(failed.state.waiting?.reason.code, 'PROVIDER_START_FAILED');
      assert.match(receipt.observations.find(row => row.providerRef === 'acp-error')?.value.message,
        /local outbound queue unavailable before new handoff/u);
      completed(await run('resume'), 'S2', 'new');
      completed(await run('resume'), 'S2', 'resume');
      assert.deepEqual(receipt.observations.find(row => row.providerRef === 'acp-setup-phase')?.value,
        {phase:'before_acquisition', scope:'replacement_same_process'});
    } finally { hook.deregister(); }
  }));

for (const failure of ['initialize-eof', 'initialize-stop', 'new-auth', 'new-auth-eof', 'new-oversized']) {
  test('R15 SDK acquisition can proceed after evidenced non-acquisition or release: ' + failure, linux, t =>
    withOwnedRun('r15-sdk-released', async cwd => {
      const {run} = await scenario(cwd);
      const failed = await run('resume', {failure,
        ...(failure === 'initialize-stop' && {stopAt:'initialize'})});
      diagnostic(t, failed);
      assert.equal(failed.receipts[0]?.dispatchCertainty, 'not_sent');
      if (failure === 'initialize-stop') assert.equal(failed.state.status, 'cancelled');
      if (failure.startsWith('initialize-')) assert.deepEqual(methods(failed.rows), ['initialize']);
      if (failure === 'new-auth' || failure === 'new-auth-eof') {
        assert.deepEqual(methods(failed.rows), ['initialize', 'new', 'new-refused',
          ...(failure === 'new-auth-eof' ? ['returning-error-and-eof'] : [])]);
        assert.equal(failed.receipts[0].outcome.diagnostics[0].code, 'PERMISSION_DENIED');
        if (failure === 'new-auth-eof') {
          assert.equal(failed.rows.at(-1).code, -32000);
          assert.ok(failed.receipts[0].observations.some(item =>
            item.providerRef === 'acp-setup-phase' && item.value.phase === 'new_rejected' && item.value.rpcCode === -32000));
        }
      }
      if (failure === 'new-oversized') {
        assert.deepEqual(methods(failed.rows), ['initialize', 'new', 'allocated', 'close']);
        const allocated = failed.rows[2].sessionId;
        assert.ok(Buffer.byteLength(allocated) > 4096);
        assert.equal(failed.rows[3].sessionId, allocated);
        assert.ok(!JSON.stringify(failed.persisted).includes(allocated));
      }
      const sessionId = failure === 'new-oversized' ? 'S2' : 'S1';
      completed(await run('resume'), sessionId, 'new');
      completed(await run('resume'), sessionId, 'resume');
    }));
}

for (const method of ['resume', 'load']) {
  for (const capability of ['fresh', 'close-only']) {
    test('R15 SDK restores known target when ' + method + ' returns after ' + capability, linux, t =>
      withOwnedRun('r15-sdk-return', async cwd => {
        const {run, read} = await scenario(cwd);
        const failed = await run(capability, {failure:'deny-set'});
        assert.deepEqual(methods(failed.rows), ['initialize', 'new', 'allocated', 'set',
          ...(capability === 'close-only' ? ['close', 'close-refused'] : [])]);
        assert.equal(failed.receipts[0]?.dispatchCertainty, 'not_sent');
        assert.equal(failed.receipts[0].outcome.diagnostics[0].code, 'PERMISSION_DENIED');
        const waiting = await run(capability);
        const moreWaiting = await run('close-only');
        const restored = await run(method);
        const continued = await run(method);
        diagnostic(t, failed, waiting, moreWaiting, restored, continued);
        refused(waiting);
        refused(moreWaiting);
        assert.equal(waiting.state.waiting?.reason.resource, 'controller_recovery_method_unavailable');
        assert.equal(moreWaiting.state.waiting?.reason.resource, 'controller_recovery_method_unavailable');
        completed(restored, 'S1', method);
        completed(continued, 'S1', method);
        assert.equal((await read()).filter(row => row.method === 'new').length, 1);
      }));
  }
}

// R16: denial of positive reuse on a non-addressed cancellation must never
// erase the negative acquisition fact. The same peer barrier proves either
// the first allocation or the replacement after confirmed absence.
for (const method of ['resume','load']) for (const target of ['first','replacement'])
  for (const closeAt of ['shutdown','attachment','stop']) {
    test('R16 cancelled allocated session without reply: ' + method + '/' + target + '/' + closeAt, linux, () =>
      withOwnedRun('r16-cancelled-acquisition', async cwd => {
        const {run} = await scenario(cwd);
        if (target === 'replacement') completed(await run(method), 'S1', 'new');
        const stopped = await run(method, {
          failure:target === 'replacement' ? 'missing-new-stop' : 'new-stop',
          stopAt:'allocated', closeAt, gateReply:closeAt === 'stop',
          text:'R16 withdrawn acquisition input',
        });
        assert.equal(stopped.state.status,'cancelled');
        assert.equal(stopped.rows.filter(row=>row.method==='allocated').length,1);
        assert.equal(stopped.rows.find(row=>row.method==='allocated').sessionId,target==='replacement'?'S2':'S1');
        assert.equal(stopped.rows.some(row=>row.method==='prompt'),false);
        const facts = stopped.receipts.filter(event=>event.controllerRecoveryBinding===false);
        assert.equal(facts.length,1, 'one correlated negative setup receipt');
        assert.equal(facts[0].dispatchCertainty,'not_sent');
        assert.equal(facts[0].outcome.effect,'none');
        assert.equal(Boolean(facts[0].controllerPriorRetired),target==='replacement');
        assert.equal(stopped.receipts.some(event=>event.controllerBinding!==undefined),false);
        const refusedNext = await run(method);
        refused(refusedNext);
        assert.deepEqual(refusedNext.rows,[]);
        // Other Operations and routes retain their independent authority.
        completed(await run(method,{independent:true}),target==='replacement'?'S3':'S2','new');
      }));
  }

for (const closeAt of ['shutdown','attachment','stop']) {
  test('R16 cancelled replacement with known target: '+closeAt, linux, () =>
    withOwnedRun('r16-cancelled-known', async cwd => {
      const {run} = await scenario(cwd);
      completed(await run('resume'), 'S1', 'new');
      const target = JSON.stringify([cwd,'S2']);
      const stopped = await run('resume', {failure:'missing-stop-set',stopAt:'setter-held',closeAt,
        gateReply:closeAt==='stop',expectRecovery:target,text:'R16 withdrawn setter input'});
      assert.equal(stopped.state.status,'cancelled');
      const facts = stopped.receipts.filter(event=>event.controllerRecoveryBinding===target);
      assert.equal(facts.length,1);
      assert.equal(facts[0].controllerPriorRetired,true);
      assert.equal(stopped.receipts.some(event=>event.controllerBinding!==undefined),false);
      const next = await run('resume');
      const prompt = completed(next,'S2','resume');
      if(closeAt==='stop') assert.ok(!prompt.text.includes(stopped.input.text));
      assert.equal(next.rows.filter(row=>row.method==='new').length,0);
    }));
}
for (const closeAt of ['shutdown','attachment','stop']) {
  test('R16 cancel before any session request remains fresh: '+closeAt, linux, () =>
    withOwnedRun('r16-cancelled-initialize', async cwd => {
      const {run} = await scenario(cwd);
      const stopped = await run('resume',{failure:'initialize-stop',stopAt:'initialize',closeAt});
      assert.equal(stopped.state.status,'cancelled');
      assert.deepEqual(methods(stopped.rows),['initialize']);
      assert.ok(stopped.receipts.every(event=>event.controllerRecoveryBinding===undefined));
      completed(await run('resume'),'S1','new');
    }));
}

for (const method of ['resume','load']) for (const closeAt of ['shutdown','attachment','stop']) {
  test('R16 interrupted restoration may have acquired known A: '+method+'/'+closeAt, linux, () =>
    withOwnedRun('r16-cancelled-restore', async cwd => {
      const {run} = await scenario(cwd);
      const old = await run(method);
      completed(old,'S1','new');
      const stopped = await run(method,{failure:'restore-held',stopAt:'restore-held',closeAt,
        gateReply:closeAt==='stop',expectUnresolved:true,text:'R16 withdrawn restore input'});
      assert.equal(stopped.state.status,'cancelled');
      assert.deepEqual(methods(stopped.rows),['initialize',method,'restore-held']);
      assert.equal(stopped.receipts.filter(e=>e.controllerRestoreUnresolvedFrom===old.persisted.attempts.at(-1).attemptId).length,1);
      const resumed = await run(method);
      const prompt = completed(resumed,'S1',method);
      if(closeAt==='stop') assert.ok(!prompt.text.includes(stopped.input.text));
      assert.equal(resumed.rows.some(row=>row.method==='new'),false);
    }));
}
for (const closeAt of ['shutdown','attachment','stop']) {
  test('R16 retained B across second cancellation before restoration: '+closeAt, linux, () =>
    withOwnedRun('r16-cancelled-before-restore', async cwd => {
      const {run} = await scenario(cwd);
      completed(await run('resume'),'S1','new');
      const stopped = await run('resume',{failure:'missing-stop-set',stopAt:'setter-held',closeAt:'shutdown'});
      assert.equal(stopped.state.status,'cancelled');
      const held = await run('resume',{failure:'initialize-stop',stopAt:'initialize',closeAt});
      assert.deepEqual(methods(held.rows),['initialize']);
      const next = await run('resume');
      completed(next,'S2','resume');
    }));
}
for (const method of ['resume','load']) {
  test('R16 correlated busy is not release but missing permits fresh after stopped restore: '+method, linux, () =>
    withOwnedRun('r16-cancelled-busy-missing', async cwd => {
      const {run} = await scenario(cwd);
      completed(await run(method),'S1','new');
      const stopped = await run(method,{failure:'restore-held',stopAt:'restore-held',closeAt:'shutdown'});
      assert.equal(stopped.state.status,'cancelled');
      const busy = await run(method,{failure:'restore-busy'});
      assert.deepEqual(methods(busy.rows),['initialize',method]);
      assert.equal(busy.state.waiting?.reason.code,'CONTROLLER_RESTORE_UNCONFIRMED');
      const fresh = await run(method,{failure:'missing-'});
      assert.equal(fresh.state.status,'finished');
      assert.deepEqual(methods(fresh.rows),['initialize',method,'new','allocated','set','prompt','close']);
      assert.equal(fresh.rows.find(row=>row.method==='prompt').sessionId,'S2');
    }));
  test('R16 non-addressed cancellation before restore RPC does not create an unresolved owner: '+method, linux, () =>
    withOwnedRun('r16-cancelled-before-rpc', async cwd => {
      const {run} = await scenario(cwd);
      completed(await run(method),'S1','new');
      const stopped = await run(method,{failure:'initialize-stop',stopAt:'initialize',closeAt:'shutdown'});
      assert.deepEqual(methods(stopped.rows),['initialize']);
      assert.ok(stopped.receipts.every(event=>event.controllerRestoreUnresolvedFrom===undefined));
      completed(await run(method),'S2','new');
    }));
}

// A distinct cancellation error object (instead of the SDK's local
// interruption identity) adds a bounded diagnostic after initialize stops.
// Preserve the restricted earlier address, but never treat that body as proof
// of release. Exercise the persisted receipt shape with both original and
// replacement targets, then its negative correlation/shape controls.
for (const method of ['resume','load']) for (const target of ['original','replacement']) {
  test('R16 distinct setup RPC cancellation error augments negative receipt: '+method+'/'+target, linux, () =>
    withOwnedRun('r16-cancel-rpc-diagnostic', async cwd => {
      const {run} = await scenario(cwd);
      const old = await run(method);
      completed(old,'S1','new');
      if (target==='replacement') await run(method,{failure:'missing-stop-set',stopAt:'setter-held'});
      else await run(method,{failure:'restore-busy'});
      const held = await run(method,{failure:'initialize-stop',stopAt:'initialize'});
      const {persisted} = held;
      const route = persisted.attempts.at(-1).route;
      const [primary, late] = held.receipts;
      assert.ok(primary.controllerRestoreUnresolvedFrom);
      assert.equal(late.late,true);
      const read = events=>controllerContinuation(events,persisted.attempts,route,legacyAcpControllerEvidence);
      const expected = read(persisted.events);
      assert.equal(expected.binding,JSON.stringify([cwd,target==='replacement'?'S2':'S1']));
      assert.equal(expected.restoreRequired,true);
      const patched = structuredClone(persisted);
      const first = patched.events.find(e=>e.eventId===primary.eventId);
      const last = patched.events.find(e=>e.eventId===late.eventId);
      const attemptId = primary.outcome.attemptId;
      const ref = providerEvidenceRef(persisted.operationId,attemptId,'acp-error');
      const error = {ref,providerRef:'acp-error',source:'host_observed',completeness:'complete',
        provenance:{kind:'host_transport',sourceId:attemptId,receivedAt:100},
        value:{message:'opaque cancellation diagnostic',code:-32800}};
      const update = outcome=>{for (const d of outcome.diagnostics) d.ref=ref;};
      update(first.outcome);update(last.outcome);
      update(patched.attempts.at(-1).outcome);
      last.observations.splice(-1,0,error);
      last.outcome.outputRefs.splice(-1,0,{ref,source:'host_observed',kind:'output'});
      patched.attempts.at(-1).outcome.outputRefs = structuredClone(last.outcome.outputRefs);
      assert.deepEqual(read(patched.events),expected);
      const decoded = decodeSnapshot(encodeSnapshot(patched,legacyAcpControllerEvidence),legacyAcpControllerEvidence);
      assert.equal(decoded.kind,'accepted');
      assert.deepEqual(read(decoded.value.events),expected);
      const cases = [
        e=>{e.provenance.sourceId='foreign-attempt';},
        e=>{e.providerRef='unrelated-alias';},
        e=>{e.ref='foreign-ref';},
        e=>{e.value.code=-32000;},
        e=>{e.value.message='x'.repeat(4097);},
        e=>{e.value.message='\uD800';},
        e=>{e.value.extra=true;},
        e=>{e.provenance.kind='provider_tool';},
        e=>{e.completeness='truncated';},
        e=>{e.native={kind:'tool_call'};},
      ];
      for (const mutate of cases) {
        const variant=structuredClone(patched.events);
        mutate(variant.find(e=>e.eventId===late.eventId).observations.find(o=>o.providerRef==='acp-error'));
        assert.equal(read(variant)?.blocked,true,mutate.toString());
      }
      const next = await run(method);
      completed(next,target==='replacement'?'S2':'S1',method);
    }));
}

for (const method of ['resume','load']) {
  test('R17 peer-cancelled restore retains a scoped negative receipt: ' + method, linux, () =>
    withOwnedRun('r17-peer-cancel', async cwd => {
      const {run} = await scenario(cwd);
      const old = await run(method);
      completed(old,'S1','new');
      const stopped = await run(method,{failure:'restore-cancelled'});
      assert.deepEqual(methods(stopped.rows),['initialize',method,'attached-before-cancel']);
      assert.ok(stopped.rows.slice(1).every(row=>row.sessionId==='S1'));
      const [receipt] = stopped.receipts;
      assert.equal(stopped.state.waiting?.reason.code,'CANCELLED');
      assert.equal(receipt.dispatchCertainty,'not_sent');
      assert.equal(receipt.outcome.effect,'none');
      assert.equal(receipt.outcome.terminal,'cancelled');
      const attemptId = old.persisted.attempts.at(-1).attemptId;
      assert.equal(receipt.controllerRestoreUnresolvedFrom,attemptId);
      assert.equal(receipt.controllerBinding,undefined);
      assert.equal(receipt.controllerSetupReleased,undefined);
      const route = stopped.persisted.attempts.at(-1).route;
      assert.deepEqual(controllerContinuation(stopped.persisted.events,stopped.persisted.attempts,route,legacyAcpControllerEvidence),
        {attemptId,binding:JSON.stringify([cwd,'S1']),restoreRequired:true});
      // No new-only fallback for this Operation, but no global lock either.
      refused(await run('fresh'));
      completed(await run(method,{independent:true}),'S2','new');
      completed(await run(method),'S1',method);
    }));
  test('R17 native auth rejection is distinct from cancelled restoration: ' + method, linux, () =>
    withOwnedRun('r17-peer-auth', async cwd => {
      const {run} = await scenario(cwd);
      completed(await run(method),'S1','new');
      const denied = await run(method,{failure:'restore-auth'});
      assert.equal(denied.state.waiting?.reason.code,'PERMISSION_DENIED');
      assert.deepEqual(methods(denied.rows),['initialize',method]);
      assert.ok(denied.receipts.every(row=>row.controllerRestoreUnresolvedFrom===undefined));
      completed(await run(method),'S2','new');
    }));
}

for (const method of ['resume','load']) for (const closeAt of ['stop','shutdown','attachment','deadline']) {
  test('R17 owner close after cancelled restore reply precedes outer return: ' + method + '/' + closeAt, linux, () =>
    withOwnedRun('r17-gated-peer-cancel', async cwd => {
      const {run} = await scenario(cwd);
      const old = await run(method);
      completed(old,'S1','new');
      const stopped = await run(method,{failure:'restore-cancelled',gateReply:true,expectUnresolved:true,
        stopAt:'adapter-reply',closeAt});
      if (closeAt==='deadline') {
        assert.equal(stopped.state.waiting?.reason.code,'DEADLINE_EXCEEDED');
        assert.deepEqual(stopped.receipts[0].outcome.diagnostics.map(item=>item.code),['DEADLINE_EXCEEDED','CANCELLED']);
      } else assert.equal(stopped.state.status,'cancelled');
      assert.deepEqual(methods(stopped.rows),['initialize',method,'attached-before-cancel']);
      assert.ok(stopped.receipts.some(row=>row.controllerRestoreUnresolvedFrom===old.persisted.attempts.at(-1).attemptId));
      completed(await run(method),'S1',method);
    }));
}

for (const invalid of ['missing','foreign-source','model-claim','extra-provider-report']) {
  test('R17 cancelled restore does not promote unverified pointers: ' + invalid, linux, () =>
    withOwnedRun('r17-gated-peer-negative', async cwd => {
      const {run} = await scenario(cwd);
      completed(await run('resume'),'S1','new');
      const stopped = await run('resume',{failure:'restore-cancelled',gateReply:true,expectUnresolved:true,
        stopAt:'adapter-reply',extraReport:invalid==='extra-provider-report',alterReceipt(receipt) {
          const ref = receipt.outcome.outputRefs[0];
          if (invalid === 'missing') ref.ref = 'not-an-accepted-observation';
          else if (invalid === 'foreign-source') ref.providerRef = 'foreign-alias';
          else if (invalid === 'model-claim') ref.source = 'model_claim';
          return receipt;
        }});
      assert.deepEqual(stopped.receipts[0].outcome.outputRefs,[]);
      const after = await run('resume');
      assert.ok(!methods(after.rows).includes('new'));
      assert.equal(after.state.waiting?.reason.code,'CONTROLLER_RESTORE_UNCONFIRMED');
    }));
}

for (const failure of ['deny-set','new-internal']) for (const closeAt of ['stop','shutdown','attachment','deadline']) {
  test('R17 owner close preserves completed negative acquisition: ' + failure + '/' + closeAt, linux, () =>
    withOwnedRun('r17-gated-acquisition', async cwd => {
      const {run} = await scenario(cwd);
      const known = failure === 'deny-set';
      const target = known ? JSON.stringify([cwd,'S1']) : false;
      const stopped = await run('resume',{failure,gateReply:true,expectRecovery:target,
        stopAt:'adapter-reply',closeAt});
      const primary = stopped.receipts[0];
      assert.equal(primary.controllerRecoveryBinding,target);
      assert.equal(primary.outcome.diagnostics[0].code,closeAt==='deadline'?'DEADLINE_EXCEEDED':'CANCELLED');
      assert.equal(primary.outcome.diagnostics.length,2);
      assert.ok(primary.outcome.diagnostics[1].ref);
      assert.equal(primary.dispatchCertainty,'not_sent');
      const next = await run('resume');
      if (known) completed(next,'S1','resume');
      else {
        assert.equal(next.state.waiting?.reason.code,'CONTROLLER_RESTORE_UNCONFIRMED');
        assert.equal(next.state.waiting.reason.resource,'controller_recovery_target_unavailable');
        assert.deepEqual(next.rows,[]);
      }
    }));
}

for (const closeAt of ['stop','deadline']) {
  test('R17 owner close preserves separately captured setup stderr: ' + closeAt, linux, () =>
    withOwnedRun('r17-gated-stderr', async cwd => {
      const {run} = await scenario(cwd);
      completed(await run('resume'),'S1','new');
      const stopped = await run('resume',{failure:'restore-cancelled-stderr',gateReply:true,expectUnresolved:true,
        stopAt:'adapter-reply',closeAt});
      const primary = stopped.receipts[0];
      const stderr = primary.observations.find(row=>row.providerRef==='acp-stderr');
      assert.equal(stderr?.value.text,setterDiagnostic.toString());
      assert.ok(primary.outcome.outputRefs.some(pointer=>pointer.ref===stderr.ref));
      assert.ok(primary.outcome.diagnostics.every(diagnostic=>diagnostic.ref!==stderr.ref));
      completed(await run('resume'),'S1','resume');
    }));
}

// The interruption comes after the adapter knows the final restore outcome,
// but before the outer executor hands it back. Alternate the gates across
// both methods; R16 separately covers interruption of the pending RPC.
for (const [i, failure] of ['busy','internal','disconnect','mismatch','oversized'].entries()) {
  for (const [j, method] of ['resume','load'].entries()) {
    const closeAt = ['stop','deadline','shutdown','attachment'][(i + 2*j) % 4];
    test('R18 ambiguous native restore before owner close: ' + [method,failure,closeAt].join('/'), linux, () =>
      withOwnedRun('r18-gated-restore', async cwd => {
        const {run} = await scenario(cwd);
        const first = await run(method);
        completed(first,'S1','new');
        const target = first.persisted.attempts.at(-1).attemptId;
        const second = await run(method,{failure:'ambiguous-' + failure, gateReply:true, expectUnresolved:true,
          stopAt:'adapter-reply', closeAt});
        assert.deepEqual(methods(second.rows), ['initialize',method,'attached-before-reply']);
        assert.equal(second.rows.at(-1).sessionId,'S1');
        assert.equal(second.receipts.length,1, 'no late duplicate');
        const [receipt] = second.receipts;
        assert.equal(receipt.dispatchCertainty,'not_sent');
        assert.equal(receipt.outcome.effect,'none');
        assert.equal(receipt.controllerBinding,undefined);
        assert.equal(receipt.controllerSetupReleased,undefined);
        assert.equal(receipt.controllerRestoreResolvedFrom,undefined);
        assert.equal(receipt.controllerRestoreUnresolvedFrom,target);
        assert.deepEqual(receipt.outcome.diagnostics.map(item => item.code),
          [closeAt === 'deadline' ? 'DEADLINE_EXCEEDED' : 'CANCELLED',
            failure === 'oversized' ? 'RESOURCE_LIMIT' : 'CONTROLLER_RESTORE_UNCONFIRMED']);
        const nativeDiagnostic = receipt.outcome.diagnostics[1];
        assert.ok(receipt.outcome.outputRefs.some(pointer => pointer.ref === nativeDiagnostic.ref));
        assert.deepEqual(controllerContinuation(second.persisted.events,second.persisted.attempts,
          second.persisted.attempts.at(-1).route,legacyAcpControllerEvidence),
          {attemptId:target,binding:JSON.stringify([cwd,'S1']),restoreRequired:true});
        const third = await run(method);
        const prompt = completed(third,'S1',method);
        assert.deepEqual([first,second,third].map(turn => prompt.text.split(turn.input.text).length - 1),
          [0,closeAt === 'stop' ? 0 : 1,1]);
        const independent = await run(method,{independent:true});
        assert.notEqual(independent.state.operationId,third.state.operationId);
        completed(independent,'S2','new');
      }));
  }
}

for (const method of ['resume','load']) for (const closeAt of ['stop','deadline','shutdown','attachment']) {
  for (const scenarioType of ['fresh-auth','required-auth','required-method']) {
    test('R18 final restore refusal preserves delivery only: '+[method,closeAt,scenarioType].join('/'),linux,() =>
      withOwnedRun('r18-gated-refusal',async cwd=>{
        const {run}=await scenario(cwd);
        const first=await run(method);
        completed(first,'S1','new');
        const prior=scenarioType==='fresh-auth'?undefined:await run(method,{failure:'restore-busy'});
        const failed=await run(scenarioType==='required-method'?'fresh':method,
          {failure:scenarioType==='required-method'?'':'restore-auth',gateReply:true,expectDelivery:true,stopAt:'adapter-reply',closeAt});
        const [receipt]=failed.receipts;
        assert.equal(failed.receipts.length,1);
        assert.equal(receipt.controllerSetupDeliveryOnly,true);
        const snapshot=structuredClone(failed.persisted);
        const corrupted=snapshot.events.find(event=>event.eventId===receipt.eventId);
        corrupted.controllerRecoveryBinding='unvalidated';
        assert.equal(decodeSnapshot(JSON.stringify(snapshot),legacyAcpControllerEvidence).kind,'corrupt');
        assert.equal(receipt.dispatchCertainty,'not_sent');
        assert.equal(receipt.outcome.effect,'none');
        for (const key of ['controllerRestoreUnresolvedFrom','controllerRestoreResolvedFrom','controllerRecoveryBinding','controllerSetupReleased','controllerBinding']) assert.equal(receipt[key],undefined);
        assert.deepEqual(receipt.outcome.diagnostics.map(item=>item.code),[closeAt==='deadline'?'DEADLINE_EXCEEDED':'CANCELLED',scenarioType==='required-method'?'CONTROLLER_RESTORE_UNCONFIRMED':'PERMISSION_DENIED']);
        assert.ok(receipt.outcome.outputRefs.some(pointer=>pointer.ref===receipt.outcome.diagnostics[1].ref));
        const after=await run(method);
        const prompt=completed(after,prior?'S1':'S2',prior?method:'new');
        assert.equal(prompt.text.split(failed.input.text).length-1,closeAt==='stop'?0:1);
        assert.equal(prompt.text.split(after.input.text).length-1,1);
      }));
  }
}

for (const variant of ['missing-ref','undefined-ref','foreign-alias','provider-output','extra-provider-report','conflicting-marker','wrong-phase']) {
  test('R18 delivery-only rejects unverifiable setup: '+variant,linux,()=>withOwnedRun('r18-gated-delivery-invalid',async cwd=>{
    const {run}=await scenario(cwd);
    completed(await run('resume'),'S1','new');
    const invalid=await run('resume',{failure:'restore-auth',gateReply:true,expectDelivery:true,stopAt:'adapter-reply',closeAt:'deadline',
      extraReport:variant==='extra-provider-report',alterReceipt(receipt) {
        const pointer=receipt.outcome.outputRefs[0];
        if (variant==='missing-ref') pointer.ref='foreign';
        if (variant==='undefined-ref') delete receipt.outcome.diagnostics[0].ref;
        if (variant==='foreign-alias') pointer.providerRef='foreign-alias';
        if (variant==='wrong-phase') receipt.outcome.diagnostics[0].ref=receipt.outcome.outputRefs.at(-1).ref;
        if (variant==='provider-output') pointer.source='provider_reported';
        if (variant==='conflicting-marker') receipt.controllerSetupReleased=true;
        return receipt;
      }});
    const [primary]=invalid.receipts;
    assert.equal(primary.dispatchCertainty,'unknown');
    assert.equal(primary.controllerSetupDeliveryOnly,undefined);
    assert.deepEqual(primary.outcome.diagnostics.map(item=>item.code),['DEADLINE_EXCEEDED']);
  }));
}

// A final adapter result and the Application's local deadline are independent
// facts. Drive the real stdio setup, then reopen the Store and inspect the next
// actual native prompt, not just the preceding in-memory receipt.
for (const [i,[trigger,prior,expected,phase]] of [
  ['initialize-auth',0,'fresh','acp-error'],
  ['new-auth',0,'fresh','acp-error'],
  ['allow-close-deny-set',0,'fresh','acp-error'],
  ['allow-close-deny-set',1,'fresh','acp-error'],
  ['allow-close-deny-set',2,'fresh','acp-error'],
  ['missing-new-auth',2,'fresh','acp-error'],
  ['missing-allow-close-deny-set',2,'fresh','acp-error'],
  ['restore-auth-stderr',1,'fresh','continuity'],
  ['restore-auth-stderr',2,'S1','continuity'],
  ['ambiguous-busy',1,'S1','continuity'],
  ['ambiguous-oversized',1,'S1','acp-receive-limit'],
].entries()) for (const timing of ['after-result','during-cleanup']) {
  const method = ['resume','load'][(i + Number(timing==='during-cleanup')) % 2];
  test('R19 actual native non-send survives ' + [method,timing,trigger,prior].join('/'),linux,()=>
    withOwnedRun('r19-setup-receipt',async cwd=>{
      const {run}=await scenario(cwd);
      if (prior) await run(method);
      if (prior===2) await run(method,{failure:'restore-busy'});
      const closeAt = timing==='during-cleanup'?'deadline':['shutdown','attachment','deadline'][i%3];
      const failed=await run(method,{failure:trigger,closeAt,...(timing==='after-result'?
        {gateReply:true,expectDelivery:true,stopAt:'adapter-reply'}:
        {interruptOn:phase==='continuity'?'acp-controller-continuity-'+method:phase})});
      const [primary]=failed.receipts;
      assert.deepEqual([primary.dispatchCertainty,primary.outcome.effect],['not_sent','none']);
      assert.deepEqual(primary.outcome.diagnostics.map(item=>item.code),[closeAt==='deadline'?'DEADLINE_EXCEEDED':'CANCELLED',
        trigger==='ambiguous-oversized'?'RESOURCE_LIMIT':trigger.startsWith('ambiguous-')?'CONTROLLER_RESTORE_UNCONFIRMED':'PERMISSION_DENIED']);
      const route=controllerContinuation(failed.persisted.events,failed.persisted.attempts,failed.persisted.attempts.at(-1).route,legacyAcpControllerEvidence);
      if(expected==='fresh') assert.equal(route,undefined);
      else {
        assert.equal(route?.restoreRequired,true);
        assert.equal(JSON.parse(route.binding)[1],'S1');
      }
      const next=await run(method);
      assert.equal(next.state.status,'finished');
      const sent=next.rows.find(row=>row.method==='prompt');
      assert.equal(sent.text.split(failed.input.text).length-1,1);
      assert.equal(sent.text.split(next.input.text).length-1,1);
      assert.equal(next.rows.some(row=>row.method==='new'),expected==='fresh');
    }));
}

for (const [method,closeAt] of [['resume','deadline'],['load','attachment'],['resume','shutdown']]) {
  test('R19 completed and positively closed replacement is settled, not reusable: '+method+'/'+closeAt,linux,()=>
    withOwnedRun('r19-completed-disposition',async cwd=>{
      const {run}=await scenario(cwd);
      await run(method);
      await run(method,{failure:'restore-busy'});
      const settled=await run(method,{failure:'missing-',closeAt,gateReply:true,stopAt:'adapter-reply',gateFinalProcess:true});
      const turn=settled.rows.find(r=>r.method==='prompt');
      assert.equal(turn.sessionId,'S2');
      assert.equal(turn.text.split(settled.input.text).length-1,1);
      assert.equal(settled.rows.filter(r=>r.method==='close'&&r.sessionId==='S2').length,1);
      const next=await run(method);
      const prompt=completed(next,'S3','new');
      assert.equal(prompt.text.includes(settled.input.text),false);
    }));
}

for (const forcePreflight of [true,false]) {
  test('R19 first failure before session request preserves delivery: '+(forcePreflight?'local unsupported capability':'peer version'), linux, ()=>
    withOwnedRun('r19-initial-unsupported', async cwd=>{
      const {run}=await scenario(cwd);
      const rejected=await run('resume',{failure:'initialize-unsupported',forcePreflight,
        closeAt:'deadline',gateReply:true,expectDelivery:true,stopAt:'adapter-reply'});
      assert.deepEqual(methods(rejected.rows),forcePreflight?[]:['initialize']);
      const [primary]=rejected.receipts;
      assert.deepEqual(primary.outcome.diagnostics.map(item=>item.code),
        ['DEADLINE_EXCEEDED',forcePreflight?'CAPABILITY_UNAVAILABLE':'PROTOCOL_ERROR']);
      assert.equal(primary.dispatchCertainty,'not_sent');
      const damaged=structuredClone(rejected.persisted);
      const event=damaged.events.find(row=>row.eventId===primary.eventId);
      event.outcome.diagnostics[1].ref='missing-native-diagnostic';
      event.observations.find(row=>row.providerRef==='acp-initial-setup').value.diagnosticRef='missing-native-diagnostic';
      assert.equal(decodeSnapshot(JSON.stringify(damaged),legacyAcpControllerEvidence).kind,'corrupt');
      const next=await run('resume');
      assert.equal(completed(next,'S1','new').text.split(rejected.input.text).length-1,1);
    }));
}

for (const method of ['resume','load']) {
  test('R19 actual native completed replacement survives synchronous process observer: '+method,linux,()=>
    withOwnedRun('r19-sealed-completion',async cwd=>{
      const {run}=await scenario(cwd);
      await run(method);
      await run(method,{failure:'restore-busy'});
      const ended=await run(method,{failure:'missing-',closeAt:'deadline',gateReply:true,gateFinalProcess:true,interruptOn:'sync:acp-process'});
      const [local]=ended.receipts;
      assert.equal(local.dispatchCertainty,'sent');
      assert.ok(local.controllerCompletedReplacementFrom);
      assert.equal(local.controllerBinding,undefined);
      assert.equal(completed(await run(method),'S3','new').text.includes(ended.input.text),false);
    }));
}

test('R19 reads the R18 delivery-only shape with an unreferenced complete host note',linux,()=>withOwnedRun('r19-old-host-note',async cwd=>{
  const {run}=await scenario(cwd);
  await run('resume');
  const end=await run('resume',{failure:'restore-auth',closeAt:'deadline',gateReply:true,expectDelivery:true,stopAt:'adapter-reply'});
  const old=structuredClone(end.persisted);
  const event=old.events.find(e=>e.eventId===end.receipts[0].eventId);
  const body=structuredClone(event.observations.find(b=>b.provenance.kind==='host_transport'));
  const alias='unreferenced-host-note';
  Object.assign(body,{ref:providerEvidenceRef(old.operationId,event.outcome.attemptId,alias),providerRef:alias,value:{status:'unchanged'}});
  event.observations.push(body);
  const bytes=JSON.stringify(old);
  assert.equal(decodeSnapshot(bytes,legacyAcpControllerEvidence).kind,'accepted');
  assert.equal(JSON.stringify(old),bytes);
  body.source='provider_reported';
  body.provenance.kind='provider_report';
  assert.equal(decodeSnapshot(JSON.stringify(old),legacyAcpControllerEvidence).kind,'corrupt');
}));

for(const fault of ['swapped-disposition','wrong-diagnostic','missing-phase-pointer','extra-provider-report','extra-model-body']){
  test('R19 ignores uncorrelated positive setup proofs: '+fault,linux,()=>withOwnedRun('r19-invalid-positive',async cwd=>{
    const {run}=await scenario(cwd);
    await run('resume');
    await run('resume',{failure:'restore-busy'});
    const failed=await run('resume',{failure:'missing-new-auth',closeAt:'deadline',gateReply:true,expectDelivery:true,stopAt:'adapter-reply',
      extraReport:fault==='extra-model-body'?'model':fault==='extra-provider-report',
      alterReceipt(receipt){
        if(fault==='swapped-disposition') receipt.controllerSetupReleased=true;
        if(fault==='wrong-diagnostic') receipt.outcome.diagnostics[0].ref=receipt.outcome.outputRefs.at(-1).ref;
        if(fault==='missing-phase-pointer') receipt.outcome.outputRefs.splice(1,1);
        return receipt;
      }});
    const [primary]=failed.receipts;
    assert.equal(primary.dispatchCertainty,'unknown');
    assert.equal(primary.controllerRestoreResolvedFrom,undefined);
    assert.deepEqual((await run('resume')).rows,[]);
  }));
}

for(const [method,closeAt] of [['resume','shutdown'],['load','attachment']]){
  test('R19 retain actual completed result when interrupted waiting for its close receipt: '+method+'/'+closeAt,linux,()=>withOwnedRun('r19-after-result-close',async cwd=>{
    const {run}=await scenario(cwd);
    await run(method); await run(method,{failure:'restore-busy'});
    const ended=await run(method,{failure:'missing-',closeAt,stopAt:'post-result-close'});
    const [receipt]=ended.receipts;
    assert.equal(ended.state.status,'cancelled');
    assert.equal(receipt.dispatchCertainty,'sent');
    assert.equal(receipt.outcome.terminal,'completed');
    assert.ok(receipt.resultRef);
    assert.ok(receipt.controllerCompletedReplacementFrom);
    assert.equal(receipt.controllerBinding,undefined);
    assert.equal(completed(await run(method),'S3','new').text.includes(ended.input.text),false);
  }));
}

test('R19 actual close after cleanup grace may settle only its current pending generation',linux,()=>withOwnedRun('r19-late-close',async cwd=>{
  const {run}=await scenario(cwd);
  await run('resume'); await run('resume',{failure:'restore-busy'});
  const ended=await run('resume',{failure:'missing-',closeAt:'deadline',gateReply:true,gateFinalProcess:true,afterGrace:true,stopAt:'adapter-reply'});
  const [primary]=ended.receipts;
  assert.equal(primary.dispatchCertainty,'unknown');
  assert.equal(primary.controllerCompletedReplacementFrom,undefined);
  const late=ended.receipts.find(e=>e.controllerCompletedReplacementFrom);
  assert.equal(late?.late,true);
  assert.equal(late.dispatchCertainty,'sent');
  assert.equal(late.controllerBinding,undefined);
  for(const bug of ['prior','phase','source','unbound']){
    const snapshot=structuredClone(ended.persisted);
    const original=snapshot.events.find(e=>e.eventId===primary.eventId);
    const recorded=snapshot.events.find(e=>e.eventId===late.eventId);
    if(bug==='prior') recorded.controllerCompletedReplacementFrom='unknown-attempt';
    if(bug==='unbound') recorded.outcome.outputRefs=recorded.outcome.outputRefs.filter(p=>!p.ref.startsWith('host:completed-replacement:'));
    const pending=original.observations.find(b=>b.ref.startsWith('host:cleanup-pending:'));
    if(bug==='phase') pending.value.reason='close_failed';
    if(bug==='source') pending.provenance.sourceId='unrelated';
    assert.equal(decodeSnapshot(JSON.stringify(snapshot),legacyAcpControllerEvidence).kind,'corrupt',bug);
  }
  assert.equal(completed(await run('resume'),'S3','new').text.includes(ended.input.text),false);
}));

test('R19 interrupted disposition cannot override contradictory stored phase evidence',linux,()=>withOwnedRun('r19-phase-conflict',async cwd=>{
  const {run}=await scenario(cwd);
  await run('resume'); await run('resume',{failure:'restore-busy'});
  const stopped=await run('resume',{failure:'missing-new-auth',closeAt:'deadline',gateReply:true,expectDelivery:true,stopAt:'adapter-reply'});
  const [primary]=stopped.receipts;
  assert.ok(primary.controllerPriorRetired);
  for(const fault of ['different-rejection','false-phase','omitted-phase']){
    const snapshot=structuredClone(stopped.persisted);
    const event=snapshot.events.find(e=>e.eventId===primary.eventId);
    const phase=event.observations.find(b=>b.providerRef==='acp-setup-phase');
    if(fault==='different-rejection') phase.value.rpcCode=-32603;
    if(fault==='false-phase') phase.value={phase:'before_acquisition'};
    if(fault==='omitted-phase') {
      event.observations=event.observations.filter(b=>b.ref!==phase.ref);
      event.outcome.outputRefs=event.outcome.outputRefs.filter(p=>p.ref!==phase.ref);
    }
    assert.equal(decodeSnapshot(JSON.stringify(snapshot),legacyAcpControllerEvidence).kind,'corrupt',fault);
  }
}));

for(const method of ['resume','load'])for(const [kind,history,scenarioName] of [
  ['fresh-readback',[],'setter-old'],
  ['required-rpc',['','restore-busy'],'setter-internal'],
  ['replacement-readback',['','restore-busy'],'missing-setter-old'],
  ['replacement-rpc',['','restore-busy'],'missing-setter-internal'],
]) for(const closeAt of ['none','deadline','shutdown','attachment','stop']){
  test('R20 setup disposition and pending literal: '+[method,kind,closeAt].join('/'),linux,()=>withOwnedRun('r20-setter',async cwd=>{
    const {run}=await scenario(cwd);
    for(const failure of history)await run(method,{failure});
    const trial=await run(method,{failure:scenarioName,text:'R20 setup unsent literal',
      ...(closeAt!=='none'&&{closeAt,gateReply:true,captureNative:true,stopAt:'adapter-reply'})});
    assert.ok(!trial.rows.some(row=>row.method==='prompt'));
    assert.equal(trial.receipts[0].dispatchCertainty,'not_sent');
    if(closeAt!=='none')assert.equal(trial.nativeResult.controllerSetupReleased,true);
    const next=await run(method,{text:'R20 next literal'});
    assert.equal(next.state.status,'finished');
    const wire=next.rows.find(row=>row.method==='prompt');
    assert.equal(wire.text.split('R20 setup unsent literal').length-1,closeAt==='stop'?0:1);
    assert.equal(wire.text.split('R20 next literal').length-1,1);
    assert.ok(next.rows.some(row=>row.method==='new'));
    if(closeAt==='deadline' && kind==='replacement-readback'){
      const bad=structuredClone(trial.persisted);
      const event=bad.events.find(e=>e.kind==='attempt.outcome'&&e.controllerSetupReleased);
      const proof=event.observations.find(b=>b.providerRef==='acp-setting-failure-new');
      proof.value.cause='fabricated host note';
      assert.equal(decodeSnapshot(JSON.stringify(bad),legacyAcpControllerEvidence).kind,'corrupt');
    }
  }));
}

for(const method of ['resume','load'])for(const timing of ['before','after']) for(const [kind,history,failure] of [
  ['initial-auth',[],'new-auth'],
  ['required-auth',['','restore-busy'],'restore-auth'],
  ['required-positive',['','restore-busy'],'missing-allow-close-deny-set'],
  ['required-nonauth',['','restore-busy'],'missing-setter-internal'],
  ['binding-limit',['','restore-busy'],'missing-new-oversized'],
  ['ambiguous',[''],'ambiguous-busy'],
]){
  test('R20 setup callback across actual cleanup ownership: '+[method,timing,kind].join('/'),linux,()=>withOwnedRun('r20-grace-setup',async cwd=>{
    const {run}=await scenario(cwd);
    for(const previous of history)await run(method,{failure:previous});
    const ended=await run(method,{failure,gateReply:true,afterGrace:true,setupGrace:timing,closeAt:'deadline',
      captureNative:true,stopAt:'adapter-reply',realTimers:method==='resume'&&kind==='required-auth',
      text:'R20 setup pending after grace'});
    assert.equal(ended.nativeResult.dispatchCertainty,'not_sent');
    assert.equal(ended.beforeLate.generation,ended.persisted.generation);
    const [main]=ended.receipts;
    assert.ok(main.observations.some(b=>b.ref==='host:cleanup-pending:'+main.outcome.attemptId));
    if(timing==='after'){
      assert.equal(main.dispatchCertainty,'unknown');
      const settlement=ended.receipts.find(e=>e.controllerSetupSettled);
      assert.ok(settlement);
      assert.deepEqual(settlement.outcome.diagnostics.map(d=>d.code),['DEADLINE_EXCEEDED',ended.nativeResult.outcome.diagnostics.at(-1).code]);
      assert.equal(settlement.dispatchCertainty,'not_sent');
      const duplicate=applyEvent(ended.persisted,settlement,undefined,legacyAcpControllerEvidence);
      assert.equal(duplicate.kind,'duplicate');
      assert.equal(applyEvent(ended.beforeLate,settlement,undefined,legacyAcpControllerEvidence).kind,'applied');
      const stale={...ended.beforeLate,generation:ended.beforeLate.generation+1};
      assert.equal(applyEvent(stale,settlement,undefined,legacyAcpControllerEvidence).kind,'rejected');
      for(const mutate of [
        (s,r)=>r.outcome.diagnostics[1].ref='unguarded',
        (s,r)=>r.observations=r.observations.filter(b=>!b.ref.startsWith('host:cleanup-detached:')),
        (s,r)=>r.controllerRecoveryBinding='forged address',
        (s,r)=>r.controllerStop=true,
        (s,r)=>{const body=s.events.flatMap(e=>e.observations??[]).find(b=>b.ref===r.outcome.diagnostics[1].ref);
          if(body)body.provenance.sourceId='foreign-attempt';},
        ...(kind==='required-positive'||kind==='required-nonauth'||kind==='binding-limit' ? [
          (s,r)=>{const b=s.events.flatMap(e=>e.observations??[]).find(b=>b.providerRef==='acp-setup-disposition'&&b.provenance.sourceId===r.outcome.attemptId);b.value.processRef='foreign-process';},
          (s,r)=>{const b=s.events.flatMap(e=>e.observations??[]).find(b=>b.providerRef==='acp-setup-disposition'&&b.provenance.sourceId===r.outcome.attemptId);b.value.acquiredReleased=false;}
        ] : []),
      ]){
        const bad=structuredClone(ended.persisted);mutate(bad,bad.events.find(e=>e.eventId===settlement.eventId));
        assert.equal(decodeSnapshot(JSON.stringify(bad),legacyAcpControllerEvidence).kind,'corrupt');
      }
    }else assert.equal(main.dispatchCertainty,'not_sent');
    const next=await run(method,{text:'R20 next after grace'});
    assert.equal(next.state.status,'finished');
    const wire=next.rows.find(row=>row.method==='prompt');
    assert.equal(wire.text.split('R20 setup pending after grace').length-1,1);
    assert.equal(wire.text.split('R20 next after grace').length-1,1);
    assert.ok(next.rows.some(row=>kind==='required-auth'||kind==='ambiguous'?row.method===method&&row.sessionId==='S1':row.method==='new'));
  }));
}

for(const method of ['resume','load'])for(const closeAt of ['none','deadline','shutdown','attachment','stop'])for(const result of ['gone','other','ambiguous']){
  test('R20 completed replacement exact absence versus unrelated denial: '+[method,closeAt,result].join('/'),linux,()=>withOwnedRun('r20-absent-completed',async cwd=>{
    const {run}=await scenario(cwd);
    await run(method);await run(method,{failure:'restore-busy'});
    const ended=await run(method,{failure:'missing-close-'+result,text:'R20 completed successor literal',
      ...(closeAt!=='none'&&{gateReply:true,captureNative:true,gateFinalProcess:true,stopAt:'adapter-reply',closeAt})});
    assert.equal(ended.rows.find(row=>row.method==='prompt').sessionId,'S2');
    const primary=ended.receipts[0];
    const next=await run(method,{text:'R20 next after completed successor'});
    if(result==='gone'){
      assert.equal(primary.dispatchCertainty,'sent');
      assert.ok(primary.controllerCompletedReplacementFrom);
      assert.equal(primary.controllerBinding,undefined);
      assert.equal(next.state.status,'finished');
      assert.equal(next.rows.find(row=>row.method==='prompt').sessionId,'S3');
      assert.ok(!next.rows.find(row=>row.method==='prompt').text.includes(ended.input.text));
    }else assert.deepEqual(next.rows,[]);
  }));
}

for(const fault of ['revoked','new-generation','wrong-attempt','wrong-phase','extra-model-body']){
  test('R20 no late setup delivery/retirement grant outside its exact pending owner: '+fault,linux,()=>withOwnedRun('r20-pending-fence',async cwd=>{
    const {run}=await scenario(cwd);
    await run('resume');await run('resume',{failure:'restore-busy'});
    let newer;
    const ended=await run('resume',{failure:'missing-allow-close-deny-set',stopAt:'adapter-reply',captureNative:true,
      gateReply:true,setupGrace:'after',afterGrace:true,closeAt:'deadline',
      extraReport:fault==='extra-model-body'?'model':false,
      alterReceipt(receipt){
        if(fault==='wrong-attempt')receipt.outcome.attemptId='another-attempt';
        if(fault==='wrong-phase')receipt.outcome.diagnostics[0].ref='unobserved-native-reply';
        return receipt;
      },
      async beforeRelease({api,id,state,authority}){
        if(fault==='revoked') authority.revoke();
        if(fault==='new-generation'){
          const resumed=await api.resume(id,{requestId:'during-pending-owner',text:'Do not dispatch the late native binding'});
          newer=await resumed.completion;
          assert.ok(newer.generation>state.generation);
        }
      }});
    assert.ok(!ended.receipts.some(e=>e.controllerSetupSettled || e.controllerSetupReleased));
    assert.equal(ended.receipts[0].dispatchCertainty,'unknown');
    const next=await run('resume');
    assert.deepEqual(next.rows,[]);
  }));
}

for(const method of ['resume','load'])for(const closeAt of ['none','deadline','shutdown','attachment','stop'])for(const confirmed of [true,false]){
  test('R20 unrepresentable acquired replacement is released only by its exact close: '+[method,closeAt,confirmed].join('/'),linux,()=>withOwnedRun('r20-binding-limit',async cwd=>{
    const {run}=await scenario(cwd);
    await run(method);await run(method,{failure:'restore-busy'});
    const trial=await run(method,{failure:'missing-new-oversized'+(confirmed?'':'-close-refused'),text:'R20 binding limit original',
      ...(closeAt!=='none'&&{closeAt,gateReply:true,captureNative:true,stopAt:'adapter-reply'})});
    assert.ok(!trial.rows.some(row=>row.method==='prompt'));
    const primary=trial.receipts[0];
    const diagnostic=trial.receipts.flatMap(e=>e.observations??[]).find(b=>b.providerRef==='acp-setup-binding-limit');
    assert.ok(diagnostic.value.bindingBytes>4096);
    assert.deepEqual(Object.keys(diagnostic.value).sort(),['bindingBytes','limit','phase']);
    assert.equal(diagnostic.value.phase,'new_acquired');
    const allocated=trial.rows.find(row=>row.method==='allocated').sessionId;
    assert.ok(Buffer.byteLength(allocated)>4096);
    assert.ok(trial.rows.some(row=>row.method==='close'&&row.sessionId===allocated));
    assert.ok(!JSON.stringify(trial.persisted).includes(allocated));
    const next=await run(method,{text:'R20 binding limit next'});
    if(confirmed){
      assert.equal(primary.dispatchCertainty,'not_sent');
      assert.ok(primary.controllerSetupReleased);
      const prompt=next.rows.find(r=>r.method==='prompt');
      assert.equal(prompt.sessionId,'S3');
      assert.equal(prompt.text.split('R20 binding limit original').length-1,closeAt==='stop'?0:1);
      assert.equal(prompt.text.split('R20 binding limit next').length-1,1);
      if(closeAt==='deadline'){
        for(const mutate of [
          b=>{b.value.phase='before_acquisition';},
          b=>{b.value.bindingBytes=4096;},
          b=>{b.value.bindingBytes='oversized';},
          b=>{b.value.limit=4000;},
          b=>{b.provenance.sourceId='foreign-attempt';}
        ]){
          const malformed=structuredClone(trial.persisted);
          mutate(malformed.events.flatMap(e=>e.observations??[]).find(b=>b.ref===diagnostic.ref));
          assert.equal(decodeSnapshot(JSON.stringify(malformed),legacyAcpControllerEvidence).kind,'corrupt');
        }
      }
    }else{
      assert.ok(!primary.controllerSetupReleased);
      assert.deepEqual(next.rows,[]);
    }
  }));
}

// R21: independently assert receiving-boundary delivery, native target and
// cold Store state, not the shape of the transient diagnostic.
for (const method of ['resume','load']) for (const [failure, history, target, oldSent] of [
  ['initialize-auth',[''],'new',false],
  ['initialize-unsupported',[''],'new',false],
  ['initialize-auth',['','restore-busy'],method,false],
  ['initialize-unsupported',['','restore-busy'],method,false],
  ['setter-cancelled',[],'new',false],
  ['missing-setter-cancelled',['','restore-busy'],'new',false],
  ['missing-setter-long',['','restore-busy'],'new',false],
  ['abandon-setter-cancelled',['','restore-busy'],'new',false],
  ['missing-new-no-handler',['','restore-busy'],'new',false],
  ['same-close-gone',['','restore-busy'],'new',true],
  ['',['','restore-busy'],method,true],
]) for (const ending of ['ordinary','deadline','stop']) {
  test('R21 independent facts: '+[method,failure||'same-close',history.length,ending].join('/'),linux,()=>withOwnedRun('r21-facts',async cwd=>{
    const {run}=await scenario(cwd);
    for(const prior of history)await run(method,{failure:prior});
    const trial=await run(method,{failure,text:'R21 tagged previous '+ending,
      ...(ending!=='ordinary'&&{closeAt:ending,gateReply:true,captureNative:true,gateFinalProcess:oldSent,
        stopAt:'adapter-reply'})});
    assert.equal(trial.rows.filter(r=>r.method==='prompt').length,Number(oldSent));
    assert.equal(trial.persisted.status,trial.state.status);
    const next=await run(method,{text:'R21 distinct next '+ending});
    assert.equal(next.state.status,'finished',JSON.stringify(next.state.waiting));
    const prompt=next.rows.find(r=>r.method==='prompt');
    const expectedTarget=oldSent&&ending==='deadline'?'new':target;
    assert.ok(next.rows.some(r=>r.method===expectedTarget));
    assert.equal(next.rows.filter(r=>r.method==='prompt').length,1);
    assert.equal(prompt.text.split(trial.input.text).length-1,oldSent||ending==='stop'?0:1);
    assert.equal(prompt.text.split(next.input.text).length-1,1);
  }));
}

for(const method of ['resume','load'])test('R21 exact setup disposition survives optional diagnostic omission: '+method,linux,()=>withOwnedRun('r21-optional-diagnostic',async cwd=>{
  const {run}=await scenario(cwd);
  await run(method);await run(method,{failure:'restore-busy'});
  const trial=await run(method,{failure:'missing-setter-internal',omitOptionalDiagnostic:true,
    text:'R21 original omitted diagnostic',closeAt:'deadline',gateReply:true,captureNative:true,stopAt:'adapter-reply'});
  assert.equal(trial.rows.filter(r=>r.method==='prompt').length,0);
  assert.equal(trial.nativeResult.controllerSetupReleased,true);
  assert.equal(trial.receipts[0].dispatchCertainty,'not_sent');
  const next=await run(method,{text:'R21 next omitted diagnostic'});
  const prompt=completed(next,'S3','new');
  assert.equal(prompt.text.split(trial.input.text).length-1,1);
}));

for (const method of ['resume','load'])test('R21 other method refusal cannot release unknown acquisition: '+method,linux,()=>withOwnedRun('r21-other-method',async cwd=>{
  const {run}=await scenario(cwd);
  await run(method);await run(method,{failure:'restore-busy'});
  const trial=await run(method,{failure:'missing-new-wrong-method',text:'R21 ambiguous acquisition'});
  assert.equal(trial.rows.filter(r=>r.method==='prompt').length,0);
  assert.equal(trial.receipts[0].controllerRecoveryBinding,false);
  const next=await run(method);
  assert.deepEqual(next.rows,[]);
}));

for(const method of ['resume','load'])test('R21 current disposition rejects malformed proof on cold replay: '+method,linux,()=>withOwnedRun('r21-disposition-tamper',async cwd=>{
  const {run}=await scenario(cwd);
  await run(method);await run(method,{failure:'restore-busy'});
  const trial=await run(method,{failure:'missing-setter-cancelled',closeAt:'deadline',gateReply:true,captureNative:true,stopAt:'adapter-reply'});
  assert.equal(trial.receipts[0].controllerSetupReleased,true);
  for(const [key,value] of [['phase','new_refused'],['targetRelation','same'],['targetRelation',['distinct']],['priorRetired',false],['processRef','foreign-attempt']]){
    const bad=structuredClone(trial.persisted);
    const marker=bad.events.flatMap(e=>e.observations??[]).find(b=>b.providerRef==='acp-setup-disposition');
    assert.ok(marker);marker.value[key]=value;
    assert.equal(decodeSnapshot(JSON.stringify(bad),legacyAcpControllerEvidence).kind,'corrupt',key);
  }
}));

for(const method of ['resume','load'])test('R21 setter cancellation after cleanup grace: '+method,linux,()=>withOwnedRun('r21-grace',async cwd=>{
  const {run}=await scenario(cwd);
  await run(method);await run(method,{failure:'restore-busy'});
  const ended=await run(method,{failure:'missing-setter-cancelled',text:'R21 pending across grace',
    gateReply:true,afterGrace:true,setupGrace:'after',closeAt:'deadline',captureNative:true,
    stopAt:'adapter-reply',realTimers:method==='resume'});
  assert.equal(ended.receipts[0].dispatchCertainty,'unknown');
  const settlement=ended.receipts.find(e=>e.controllerSetupSettled);
  assert.ok(settlement);
  assert.equal(settlement.dispatchCertainty,'not_sent');
  assert.equal(settlement.controllerSetupReleased,true);
  const next=await run(method,{text:'R21 next after grace'});
  const prompt=completed(next,'S3','new');
  assert.equal(prompt.text.split(ended.input.text).length-1,1);
}));

// R23: compare the same independent technical facts on both sides of
// the actual cleanup grace. A local detach is never proof of remote absence.
for (const method of ['resume','load']) for(const [failure,history,target] of [
  ['new-internal',0,false],['new-cancelled',0,false],['new-eof',0,false],
  ['new-wrong-method',0,false],['deny-set',0,'S1'],['new-oversized-close-refused',0,false],
  ['missing-new-internal',1,false],['missing-new-internal',2,false],
  ['missing-new-no-handler',2,'fresh'],['restore-cancelled',1,'S1'],
  ['restore-cancelled',2,'S1'],['restore-busy',1,'S1'],
])for(const timing of ['before','after']) for(const ending of ['deadline','stop']){
  test('R23 restricted setup '+[method,failure,history,timing,ending].join('/'),linux,()=>withOwnedRun('r23-restriction',async cwd=>{
    const {run}=await scenario(cwd);
    if(history)completed(await run(method),'S1','new');
    if(history===2)await run(method,{failure:'restore-busy'});
    const trial=await run(method,{failure,gateReply:true,captureNative:true,afterGrace:true,setupGrace:timing,
      closeAt:ending,stopAt:'adapter-reply',text:'R23 ORIGINAL '+ending,
      realTimers:ending==='deadline'&&timing==='after'&&failure==='restore-cancelled'&&history===2});
    const main=trial.receipts[0];
    assert.equal(trial.nativeResult.dispatchCertainty,'not_sent');
    assert.equal(trial.rows.filter(r=>r.method==='prompt').length,0);
    const settlement=trial.receipts.find(e=>e.controllerSetupSettled);
    const fact=timing==='before'?main:settlement;
    assert.ok(fact);
    assert.equal(fact.dispatchCertainty,'not_sent');
    if(timing==='after'){
      assert.equal(main.dispatchCertainty,'unknown');
      assert.deepEqual(fact.outcome.diagnostics.map(d=>d.code),[ending==='stop'?'CANCELLED':'DEADLINE_EXCEEDED',trial.nativeResult.outcome.diagnostics.at(-1).code]);
      assert.equal(applyEvent(trial.persisted,fact,undefined,legacyAcpControllerEvidence).kind,'duplicate');
      assert.equal(applyEvent(trial.beforeLate,fact,undefined,legacyAcpControllerEvidence).kind,'applied');
      assert.equal(applyEvent({...trial.beforeLate,generation:trial.beforeLate.generation+1},fact,undefined,legacyAcpControllerEvidence).kind,'rejected');
      const noDetach={...fact,observations:fact.observations.filter(b=>!b.ref.startsWith('host:cleanup-detached:'))};
      assert.equal(applyEvent(trial.beforeLate,noDetach,undefined,legacyAcpControllerEvidence).kind,'rejected');
      if(fact.controllerRecoveryBinding!==undefined){
        // A reported but as yet unvalidated current marker cannot authorize
        // a new acquisition or forward a claimed address.
        const route=trial.beforeLate.attempts.at(-1).route;
        assert.deepEqual(controllerContinuation(trial.beforeLate.events,trial.beforeLate.attempts,route,legacyAcpControllerEvidence),
          {blocked:true,reason:'missing_recovery_target'});
        const wrong={...fact,controllerRecoveryBinding:fact.controllerRecoveryBinding===false?JSON.stringify([cwd,'different']):false};
        assert.equal(applyEvent(trial.beforeLate,wrong,undefined,legacyAcpControllerEvidence).kind,'rejected');
      }
      if(fact.controllerRestoreUnresolvedFrom!==undefined){
        assert.equal(applyEvent(trial.beforeLate,{...fact,controllerRestoreUnresolvedFrom:'different'},undefined,legacyAcpControllerEvidence).kind,'rejected');
      }
    }
    const after=await run(method,{text:'R23 distinct NEXT '+ending});
    assert.notEqual(after.input.requestId,trial.input.requestId);
    if(target===false){
      assert.equal(fact.controllerRecoveryBinding,false);
      assert.deepEqual(after.rows,[]);
      assert.equal(after.state.waiting?.reason.resource,'controller_recovery_target_unavailable');
    }else{
      const prompt=completed(after,target==='fresh'?'S2':target,target==='fresh'?'new':method);
      assert.equal(prompt.text.split(trial.input.text).length-1,Number(ending!=='stop'));
    }
  }));
}

for(const failure of ['new-internal','restore-cancelled'])for(const fault of ['revoked','new-generation','wrong-attempt','wrong-phase']){
  test('R23 no restrictive settlement outside exact pending owner '+failure+'/'+fault,linux,()=>withOwnedRun('r23-restriction-owner',async cwd=>{
    const {run}=await scenario(cwd);
    if(failure==='restore-cancelled')await run('resume');
    let newer;
    const trial=await run('resume',{failure,gateReply:true,captureNative:true,afterGrace:true,setupGrace:'after',
      closeAt:'deadline',stopAt:'adapter-reply',text:'R23 pending old original',
      alterReceipt(receipt){
        if(fault==='wrong-attempt')receipt.outcome.attemptId='another-attempt';
        if(fault==='wrong-phase')receipt.outcome.diagnostics[0].ref='unobserved-native-reply';
        return receipt;
      },
      async beforeRelease({api,id,state,authority}){
        if(fault==='revoked')authority.revoke();
        if(fault==='new-generation'){
          const resumed=await api.resume(id,{requestId:'during-pending-owner',text:'No old owner grant'});
          newer=await resumed.completion;
          assert.ok(newer.generation>state.generation);
        }
      }});
    assert.ok(!trial.receipts.some(e=>e.controllerSetupSettled || e.controllerRecoveryBinding!==undefined || e.controllerRestoreUnresolvedFrom!==undefined));
    assert.equal(trial.receipts[0].dispatchCertainty,'unknown');
    const after=await run('resume');
    assert.deepEqual(after.rows,[]);
    assert.equal(after.state.waiting?.reason.resource,'controller_recovery_target_unavailable');
  }));
}

// A shutdown, deadline, attachment close, or addressed Stop can precede
// final invoke() return while the adapter already has a correlated reply.
for(const method of ['resume','load']) for(const [failure,history] of [
  ['r22-initialize-cancelled',0],['r22-initialize-cancelled',1],['r22-initialize-cancelled',2],
  ['r22-new-no-handler',0],['missing-r22-new-no-handler',2],
])for(const ending of ['ordinary','deadline','shutdown','attachment','stop']){
  test('R22 independent setup receipt: '+[method,failure,history,ending].join('/'),linux,()=>withOwnedRun('r22-boundary',async cwd=>{
    const {run}=await scenario(cwd);
    if(history)completed(await run(method),'S1','new');
    if(history===2)await run(method,{failure:'restore-busy'});
    const trial=await run(method,{failure,text:'ORIGINAL R22 '+ending,
      ...(ending!=='ordinary'&&{gateReply:true,captureNative:true,closeAt:ending,stopAt:'adapter-reply'})});
    const init=failure==='r22-initialize-cancelled';
    const replacement=failure.startsWith('missing-');
    const rpc=trial.rows.filter(row=>row.method==='rpc');
    assert.deepEqual(rpc.map(row=>[row.name,row.target]),[['initialize',undefined],
      ...(replacement?[[`session/${method}`,'S1']]:[]),...(init?[]:[['session/new',undefined]])]);
    assert.equal(new Set(rpc.map(row=>row.id)).size,rpc.length);
    assert.ok(trial.rows.every(row=>!['prompt','allocated','close'].includes(row.method)));
    const [receipt]=trial.receipts;
    assert.equal(receipt.dispatchCertainty,'not_sent');
    assert.equal(receipt.outcome.effect,'none');
    const local=ending==='ordinary'?[]:[ending==='deadline'?'DEADLINE_EXCEEDED':'CANCELLED'];
    assert.deepEqual(receipt.outcome.diagnostics.map(d=>d.code),[...local,init?'CANCELLED':'PROVIDER_START_FAILED']);
    assert.equal(receipt.controllerBinding,undefined);
    assert.equal(receipt.controllerSetupReleased,undefined);
    assert.equal(receipt.controllerPriorRetired,replacement?true:undefined);
    if(!init)assert.deepEqual(receipt.observations.find(b=>b.providerRef==='acp-setup-phase').value,
      {phase:'new_rejected',rpcCode:-32601,method:'session/new',assertion:'method_not_run'});
    const after=await run(method,{text:'DISTINCT NEXT R22 '+ending});
    assert.notEqual(after.input.requestId,trial.input.requestId);
    const retained=init && history===2;
    const prompt=completed(after,retained||!history?'S1':'S2',retained?method:'new');
    assert.equal(prompt.text.split(trial.input.text).length-1,Number(ending!=='stop'));
  }));
}

for(const method of ['resume','load'])for(const [failure,ending] of [
  ['r22-initialize-cancelled','deadline'],['r22-initialize-cancelled','stop'],['r22-initialize-cancelled','shutdown'],['r22-new-no-handler','deadline'],
]){
  test('R22 cleanup grace settles independent setup: '+[method,failure,ending].join('/'),linux,()=>withOwnedRun('r22-grace',async cwd=>{
    const {run}=await scenario(cwd);
    const trial=await run(method,{failure,gateReply:true,captureNative:true,afterGrace:true,setupGrace:'after',
      closeAt:ending,stopAt:'adapter-reply',text:'R22 original after grace',realTimers:method==='load'&&ending==='deadline'});
    const settled=trial.receipts.filter(event=>event.controllerSetupSettled);
    assert.equal(trial.receipts[0].dispatchCertainty,'unknown');
    if(ending==='shutdown'){
      // api.close() already returned after its cleanup grace. A callback
      // from its detached owner must never mutate the closed Store.
      assert.equal(settled.length,0);
    }else{
      assert.equal(settled.length,1);
      assert.equal(settled[0].dispatchCertainty,'not_sent');
      assert.equal(settled[0].controllerSetupDeliveryOnly,true);
    }
    const after=await run(method,{text:'R22 next after grace'});
    assert.equal(completed(after,'S1','new').text.split(trial.input.text).length-1,Number(ending==='deadline'));
  }));
}

for(const method of ['resume','load'])test('R22 setup relation must have a possible predecessor: '+method,linux,()=>withOwnedRun('r22-relation',async cwd=>{
  const {run}=await scenario(cwd);
  const initial=await run(method,{failure:'setter-cancelled',closeAt:'deadline',gateReply:true,captureNative:true,stopAt:'adapter-reply'});
  const copy=structuredClone(initial.persisted);
  const disposition=copy.events.flatMap(e=>e.observations??[]).find(b=>b.providerRef==='acp-setup-disposition');
  assert.equal(disposition.value.targetRelation,'initial');
  // Validate a contradictory synthetic value in memory, never edit a Store.
  disposition.value.targetRelation='distinct';
  assert.equal(decodeSnapshot(JSON.stringify(copy),legacyAcpControllerEvidence).kind,'corrupt');
  assert.equal(decodeSnapshot(JSON.stringify(initial.persisted),legacyAcpControllerEvidence).kind,'accepted');
}));

for(const failure of ['new-wrong-method','new-internal','new-eof'])for(const ending of ['ordinary','deadline']){
  test('R22 uncertain new stays fenced without losing not_sent: '+failure+'/'+ending,linux,()=>withOwnedRun('r22-ambiguous',async cwd=>{
    const {run}=await scenario(cwd);
    const trial=await run('resume',{failure,text:'R22 ambiguous original',
      ...(ending==='deadline'&&{gateReply:true,captureNative:true,closeAt:ending,stopAt:'adapter-reply'})});
    assert.deepEqual(trial.rows.map(r=>[r.method,r.sessionId]),
      [['initialize',undefined],['new',undefined],['allocated','S1']]);
    assert.equal(trial.receipts[0].dispatchCertainty,'not_sent');
    assert.equal(trial.receipts[0].controllerRecoveryBinding,false);
    const blocked=await run('resume',{text:'R22 blocked follow-up'});
    assert.deepEqual(blocked.rows,[]);
    assert.equal(blocked.state.waiting?.reason.resource,'controller_recovery_target_unavailable');
    const independent=await run('resume',{independent:true,text:'R22 independent line'});
    assert.ok(!completed(independent,'S2','new').text.includes(trial.input.text));
  }));
}

for(const failure of ['r22-new-no-handler','missing-r22-new-no-handler'])test('R22 current protocol assertion without optional diagnostic: '+failure,linux,()=>withOwnedRun('r22-optional',async cwd=>{
  const {run}=await scenario(cwd);
  const prior=failure.startsWith('missing-');
  if(prior)completed(await run('resume'),'S1','new');
  const trial=await run('resume',{failure,omitOptionalDiagnostic:true,gateReply:true,captureNative:true,closeAt:'deadline',stopAt:'adapter-reply'});
  assert.equal(trial.receipts[0].dispatchCertainty,'not_sent');
  assert.equal(trial.receipts[0].controllerPriorRetired,prior?true:undefined);
  assert.ok(!trial.receipts[0].observations.some(b=>b.providerRef==='acp-error'));
  const after=await run('resume',{text:'R22 next with limited diagnostics'});
  assert.equal(completed(after,prior?'S2':'S1','new').text.split(trial.input.text).length-1,1);
}));

// A refused new is evidence about the user's pending delivery, not proof
// that the unrelated previously reusable attachment was retired.
for(const method of ['resume','load'])for(const drift of ['unadvertised','unsupported','initial'])for(const ending of ['ordinary','deadline','shutdown'])for(const omit of [false,true]){
  if(drift==='initial'&&ending==='ordinary')continue;
  test('R23 delivery independent of prior retirement: '+[method,drift,ending,omit?'optional absent':'complete'].join('/'),linux,()=>withOwnedRun('R23-delivery',async cwd=>{
    const {run}=await scenario(cwd);
    if(drift!=='initial') await run(method);
    const rejected=await run(drift==='unsupported'?method:'fresh',{
      failure:(drift==='unsupported'?'unsupported-':'')+(omit?'new-long-auth':'new-auth'),
      omitOptionalDiagnostic:omit,text:'R23 pending original 849271',
      ...(ending==='ordinary'?{}:{stopAt:'adapter-reply',closeAt:ending,gateReply:true,captureNative:true,
        realTimers:ending==='deadline'&&!omit&&drift==='unsupported'}),
    });
    assert.ok(!rejected.rows.some(row=>row.method==='prompt'||row.method==='allocated'));
    assert.equal(rejected.rows.filter(row=>row.method==='new').length,1);
    if(drift==='unsupported')assert.equal(rejected.rows.find(row=>row.method===method)?.sessionId,'S1');
    assert.equal(rejected.receipts[0].dispatchCertainty,'not_sent');
    assert.ok(!rejected.receipts.some(row=>row.controllerPriorRetired||row.controllerSetupReleased||row.controllerRestoreResolvedFrom));
    assert.equal(rejected.receipts.some(row=>row.observations?.some(body=>body.providerRef==='acp-error')),!omit);
    assert.ok(rejected.receipts.some(row=>row.observations?.some(body=>body.providerRef==='acp-setup-phase')));
    if(ending!=='ordinary'){
      assert.equal(rejected.receipts[0].controllerSetupDeliveryOnly,true);
      // The persisted witness remains bound to the exact attempt and phase.
      for(const field of ['phase','rpcCode','provenance']){
        const changed=structuredClone(rejected.persisted);
        const witness=changed.events.flatMap(event=>event.observations??[]).find(body=>body.providerRef==='acp-setup-phase'&&
          body.provenance.sourceId===rejected.receipts[0].outcome.attemptId);
        assert.ok(witness);
        if(field==='provenance')witness.provenance.sourceId='different-attempt';
        else witness.value[field]=field==='phase'?'new_acquired':-32603;
        assert.equal(decodeSnapshot(JSON.stringify(changed),legacyAcpControllerEvidence).kind,'corrupt',field);
      }
      if(drift==='unsupported'){
        const changed=structuredClone(rejected.persisted);
        const witness=changed.events.flatMap(event=>event.observations??[]).find(body=>body.providerRef==='acp-controller-continuity-'+method&&
          body.provenance.sourceId===rejected.receipts[0].outcome.attemptId);
        assert.ok(witness);
        witness.value.isolation='not_established';
        assert.equal(decodeSnapshot(JSON.stringify(changed),legacyAcpControllerEvidence).kind,'corrupt');
      }
    }
    const after=await run(method,{text:'R23 following original 451089'});
    assert.equal(after.state.status,'finished');
    const prompt=completed(after,drift==='initial'?'S1':'S2','new');
    assert.ok(prompt);
    assert.equal(prompt.text.split(rejected.input.text).length-1,1);
    assert.equal(prompt.text.split(after.input.text).length-1,1);
  }));
}

// R24: ordinary wrong-model refusal with each close contract, actual peer
// target and model, cold Store, and distinct mandatory literal identities.
for(const method of ['resume','load'])for(const [cap,failure,closed] of [
  ['fresh','setter-old',false],[method,'r24-refuse-close-setter-old',false],[method,'setter-old',true],
])test(`R24 wrong model / ${method}/${cap}/${failure}`,linux,()=>withOwnedRun('r24-model-refusal',async cwd=>{
  const {run}=await scenario(cwd);
  const x=await run(cap,{failure,text:'R24 original model refusal 81725'});
  assert.equal(x.receipts[0].dispatchCertainty,'not_sent');
  assert.equal(x.rows.filter(r=>r.method==='prompt').length,0);
  assert.equal(x.rows.some(r=>r.method==='close'),cap!=='fresh');
  assert.equal(x.rows.some(r=>r.method==='close-refused'),cap!=='fresh'&&!closed);
  if(!closed){
    const e=x.receipts.find(e=>e.controllerRecoveryBinding!==undefined);assert.ok(e);
    assert.equal(e.controllerRecoveryBinding,JSON.stringify([cwd,'S1']));
    const copy=structuredClone(x.persisted);
    assert.equal(decodeSnapshot(JSON.stringify(copy)).kind,'accepted');
    assert.equal(decodeSnapshot(JSON.stringify(copy),legacyAcpControllerEvidence).kind,'accepted');
    assert.equal(decodeSnapshot(JSON.stringify(copy),()=>undefined).kind,'corrupt');
    const raw=copy.events.flatMap(e=>e.observations??[]).find(o=>o.provenance?.coordinationOnly);
    assert.ok(raw);raw.value.binding=JSON.stringify([cwd,'foreign']);
    assert.equal(decodeSnapshot(JSON.stringify(copy)).kind,'corrupt');
    assert.equal(decodeSnapshot(JSON.stringify(copy),legacyAcpControllerEvidence).kind,'corrupt');
    // Both pointer and body are mandatory for the new structural claim.
    for(const missing of ['body','pointer']){
      const damaged=structuredClone(x.persisted);
      const receipt=damaged.events.find(e=>e.kind==='attempt.outcome'&&e.observations?.some(b=>b.provenance?.coordinationOnly));
      const witness=receipt.observations.find(b=>b.provenance.coordinationOnly);
      if(missing==='body')receipt.observations=receipt.observations.filter(b=>b!==witness);
      else receipt.outcome.outputRefs=receipt.outcome.outputRefs.filter(point=>point.ref!==witness.ref);
      assert.equal(decodeSnapshot(JSON.stringify(damaged)).kind,'corrupt',missing);
      assert.equal(decodeSnapshot(JSON.stringify(damaged),legacyAcpControllerEvidence).kind,'corrupt',missing);
    }
  }
  const y=await run(method,{text:'R24 next model refusal 91648'});
  const prompt=completed(y,closed?'S2':'S1',closed?'new':method);
  assert.equal(prompt.text.split(x.input.text).length-1,1);
}));

// Diagnostic omission is supported by the port. Exact retirement and exact
// non-acquisition remain independent even under a different local ending.
for(const method of ['resume','load'])for(const prior of [1,2])for(const ending of ['ordinary','deadline','shutdown','stop'])for(const omit of [true,false]){
  test(`R24 retired predecessor / ${method}/${prior}/${ending}/${omit}`,linux,()=>withOwnedRun('r24-retired',async cwd=>{
    const {run}=await scenario(cwd);completed(await run(method),'S1','new');
    if(prior===2)await run(method,{failure:'restore-busy'});
    const x=await run(method,{failure:'missing-new-auth',omitOptionalDiagnostic:omit,text:'R24 original auth 32841',
      ...(ending==='ordinary'?{}:{gateReply:true,captureNative:true,closeAt:ending,stopAt:'adapter-reply'})});
    assert.ok(x.rows.some(r=>r.method===method&&r.sessionId==='S1'));
    assert.equal(x.rows.filter(r=>r.method==='new').length,1);
    assert.equal(x.rows.some(r=>r.method==='prompt'||r.method==='allocated'),false);
    assert.ok(x.receipts.some(e=>e.dispatchCertainty==='not_sent'&&e.controllerPriorRetired));
    assert.equal(x.receipts.some(e=>e.observations?.some(b=>b.providerRef==='acp-error')),!omit);
    const y=await run(method,{text:'R24 next auth 51729'});
    const prompt=completed(y,'S2','new');
    assert.equal(prompt.text.split(x.input.text).length-1,Number(ending!=='stop'));
  }));
}

for(const method of ['resume','load'])test(`R24 private recovery receipt / ${method}`,linux,()=>withOwnedRun('r24-private',async cwd=>{
  const {run}=await scenario(cwd);
  const x=await run(method,{failure:'deny-set'});
  const receipt=x.persisted.events.find(e=>e.kind==='attempt.outcome'&&e.observations?.some(b=>b.provenance?.coordinationOnly));
  const hidden=receipt.observations.find(b=>b.provenance?.coordinationOnly);
  const visible=receipt.observations.find(b=>b.providerRef==='acp-error');
  assert.ok(visible);assert.ok(hidden.value.binding);
  const position={revision:x.persisted.events.indexOf(receipt)+1,index:receipt.observations.indexOf(hidden)};
  const next=await run(method,{failure:'r24-private-history',originalRef:JSON.stringify({hidden:hidden.ref,visible:visible.ref,position})});
  assert.equal(next.state.status,'finished');
  const probe=next.rows.find(r=>r.method==='private-history');assert.ok(probe);
  for(const field of ['direct','positional','ranged'])assert.equal(probe[field].kind,'unavailable',field);
  assert.equal(probe.visible.kind,'available');assert.equal(probe.visible.item.ref,visible.ref);
  assert.deepEqual(probe.visible.item.value,visible.value);
  const projected=JSON.stringify(probe.pages);
  assert.ok(!projected.includes(hidden.ref));assert.ok(!projected.includes(hidden.providerRef));
  const prompt=next.rows.find(r=>r.method==='prompt');assert.equal(prompt.model,profile.model);assert.equal(prompt.sessionId,'S1');
  assert.ok(!prompt.text.includes(hidden.providerRef));assert.ok(!prompt.text.includes(hidden.value.binding));
  assert.equal(prompt.text.split(x.input.text).length-1,1);
}));

for(const method of ['resume','load'])test(`R24 late structural restriction / ${method}`,linux,()=>withOwnedRun('r24-structural-late',async cwd=>{
  const {run}=await scenario(cwd);
  const x=await run(method,{failure:'deny-set',gateReply:true,captureNative:true,afterGrace:true,setupGrace:'after',
    closeAt:'deadline',stopAt:'adapter-reply',text:'R24 late original'});
  const settlement=x.receipts.find(e=>e.controllerSetupSettled);assert.ok(settlement);
  assert.equal(settlement.controllerRecoveryBinding,JSON.stringify([cwd,'S1']));
  assert.equal(decodeSnapshot(JSON.stringify(x.persisted),legacyAcpControllerEvidence).kind,'accepted');
  assert.equal(decodeSnapshot(JSON.stringify(x.persisted)).kind,'accepted');
  assert.equal(decodeSnapshot(JSON.stringify(x.persisted),()=>undefined).kind,'corrupt');
  const next=await run(method,{text:'R24 late next'});
  assert.equal(completed(next,'S1',method).text.split(x.input.text).length-1,1);
}));
