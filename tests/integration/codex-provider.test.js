import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';
import { createCodexProvider } from '../../src/main/index.js';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { decodeDecision } from '../../src/core/contracts.js';

const linux = { skip: process.platform !== 'linux', timeout: 12_000 };
const profile = { profileId: 'primary', providerId: 'codex', model: 'fixture-model' };

function codexSetup(body, { nativeSettings, controllerIntent, ...options } = {}) {
  const source = `
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { decisionContract } from ${JSON.stringify(new URL('../../src/application/decision-instructions.js', import.meta.url).href)};
    import { controllerInstructions, findingUseGuidance } from ${JSON.stringify(new URL('../../src/application/controller-context.js', import.meta.url).href)};
    import { controllerIntentContract } from ${JSON.stringify(new URL('../../src/application/controller-intent-instructions.js', import.meta.url).href)};
    import { readInvocationPrompt } from ${JSON.stringify(new URL('../fixtures/read-invocation-prompt.js', import.meta.url).href)};
    const prompt = readFileSync(0, 'utf8');
    const invocation = readInvocationPrompt(prompt);
    const host = invocation.context.find(item => item.ref === 'host:invocation-context')?.value;
    const emit = (type, fields = {}) => console.log(JSON.stringify({type, ...fields}));
    const message = (text, id = 'msg') => emit('item.completed', {item: {type: 'agent_message', id, text}});
    const decision = (fields = {}) => ({schemaVersion: 1, decisionId: invocation.attemptId + '-decision',
      operationId: invocation.operationId, contextCursor: host.contextCursor, additions: [], cancellations: [], ...fields});
    const assessment = (fields = {}) => ({author: invocation.profileId, overall: 'partial', requirements: [],
      observationRefs: [], findingRefs: [], unresolvedQuestions: [], answer: 'Partial result', ...fields});
    const complete = () => emit('turn.completed', {usage: {input_tokens: 12, output_tokens: 0}});
    emit('thread.started', {thread_id: 'fixture-thread'});
    emit('turn.started');
    ${body}
  `;
  const provider = createCodexProvider({
    providerId: profile.providerId,
    configuration: { adapter: 'codex-cli', launch: { command: process.execPath, args: ['--input-type=module', '-e', source, '--'] }, nativeSettings, controllerIntent },
  });
  return { provider, ...setup({ profile, provider, ...options }) };
}

test('Codex Controller delegates to a real child Worker and uses separate model, tool and agent facts', linux, async () => {
  const task = '  Проверь 🧪\n';
  const { api } = codexSetup(`
    assert.equal(invocation.profileId, 'primary');
    assert.ok(!Object.hasOwn(invocation, 'authorityRef'));
    assert.deepEqual(invocation.userConstraints, ['Keep the original task']);
    if (invocation.kind === 'delegate') {
      assert.ok(prompt.includes('Historical context retrieval via MCP is unavailable'));
      assert.ok(!prompt.includes('nextController.contextRequest'));
      assert.ok(invocation.instructions.includes(findingUseGuidance));
      assert.equal(invocation.expectedResult, 'Report command outcome');
      assert.deepEqual(invocation.skillInstructions, [{id:'checks',version:'v1',status:'complete',instructions:'Selected CLI skill'}]);
      assert.ok(!invocation.instructions.includes('Selected CLI skill'));
      emit('item.completed', {item: {type: 'command_execution', id: 'command-1',
        command: 'npm test', aggregated_output: 'fixture failed', status: 'failed', exit_code: 9}});
      message('Build failed');
    } else if (host.outcomes.length === 0) {
      assert.equal(invocation.objective, ${JSON.stringify(task)});
      assert.ok(prompt.startsWith('Return exactly one JSON object'));
      assert.ok(!Object.hasOwn(invocation,'skillInstructions'));
      assert.equal(host.catalog, undefined);
      assert.deepEqual(host.catalogDirectory.roles, [{id:'fixture-worker',profiles:['primary']}]);
      assert.deepEqual(host.catalogDirectory.skills, ['checks']);
      assert.ok(!prompt.includes('Selected CLI skill'));
      message('I will delegate.', 'progress');
      message(JSON.stringify(decision({
        additions: [{actionId: 'worker', kind: 'delegate', objective: 'Run check', roleId:'fixture-worker', profileId: 'primary',
          contextRefs: [], dependsOn: [], skills:['checks'], expectedResult: 'Report command outcome'}],
        waitPolicy: {kind: 'all_requested', targets: [{kind: 'action', id: 'worker'}]},
      })));
    } else {
      const tool = invocation.context.find(item => item.provenance?.exit?.kind === 'tool_exit');
      assert.equal(invocation.context.filter(item => item.value === 'Build failed' && item.source === 'model_claim').length, host.workerResultCoverage.due ? 1 : 0);
      assert.ok(!invocation.context.some(item => item.ref.startsWith('attempt-output:')));
      if(tool){
        assert.equal(tool.provenance.exit.code,9);
        message(JSON.stringify(decision({finalAssessment: assessment({answer:'The check failed',observationRefs:[tool.ref]})})));
      }else{
        const pointer=host.workMap.entries.find(item=>item.actionId==='worker')?.outputRefs.find(item=>item.kind==='tool_exit');
        message(JSON.stringify(decision({nextController:{continue:true,contextRequest:pointer?{refs:[pointer.ref]}:{workCursor:0}}})));
      }
    }
    complete();
  `, {maxInvocations:5,extraCatalog:[{kind:'skill',value:{id:'checks',version:'v1',instructions:'Selected CLI skill'}}]});
  const state = await (await api.submit(request({ text: task, userConstraints: ['Keep the original task'] }))).completion;
  assert.equal(state.status, 'finished');
  assert.equal(state.assessment.overall, 'partial');
  assert.equal(state.assessment.answer, 'The check failed');
  assert.equal(state.attempts.length, 5);
  const worker = state.events.find(event => event.kind === 'attempt.outcome' &&
    state.attempts.find(attempt => attempt.attemptId === event.outcome.attemptId)?.actionId === 'worker');
  assert.equal(worker.outcome.terminal, 'completed');
  assert.equal(worker.outcome.effect, 'unknown');
  assert.deepEqual(worker.outcome.diagnostics, []);
  assert.deepEqual(worker.outcome.usage, { inputTokens: 12, outputTokens: 0, cost: null });
  assert.deepEqual(worker.observations.filter(item => item.provenance?.exit).map(item =>
    [item.source, item.provenance.exit.kind, item.provenance.exit.code]), [
    ['provider_reported', 'tool_exit', 9], ['host_observed', 'agent_exit', 0],
  ]);
  const reportedTool=worker.observations.find(item=>item.provenance?.exit?.kind==='tool_exit');
  assert.deepEqual(reportedTool.native,{eventKind:'item.completed',nativeToolCallId:'command-1',kind:'command_execution',namespace:'fixture-thread',status:'failed'});
  assert.deepEqual(state.assessment.observationRefs, [reportedTool.ref]);
  assert.equal(worker.observations.filter(item => item.value === 'Build failed').length, 1);
  assert.equal(worker.observations.filter(item => item.ref.startsWith('attempt-output:')).length, 0);
});

test('Worker can return structured text without implicit Decision parsing', linux, async () => {
  const { provider } = codexSetup(`
    assert.equal(invocation.kind, 'delegate');
    message('{"result":"failed"}');
    complete();
  `);
  const signal = new AbortController().signal;
  const session = await provider.open(profile, signal);
  try {
    const result = await provider.invoke(session, {
      attemptId: 'worker-attempt', operationId: 'worker-operation', actionId: 'worker-action',
      kind: 'delegate', objective: 'Report in JSON', profile, instructions: [], context: [],
      userConstraints: [], authorityRef: 'fixture-authority', timeoutMs: 3_000, signal,
    }, item => item.ref);
    assert.equal(result.output, '{"result":"failed"}');
    assert.equal(result.outcome.terminal, 'completed');
    assert.equal(result.outcome.effect, 'unknown');
  } finally {
    await provider.close(session);
  }
});

test('malformed Controller JSON and invalid Decision reach the existing correction path', linux, async () => {
  const { api } = codexSetup(`
    const correction = invocation.context.find(item => item.ref === 'host:decision-error');
    if (!correction) {
      const answer = JSON.stringify(decision({finalAssessment: assessment()}));
      message('~~~json' + String.fromCharCode(10) + answer + String.fromCharCode(10) + '~~~');
    } else if (correction.value.path === '$') {
      message(JSON.stringify(decision({schemaVersion: 2, finalAssessment: assessment()})));
    } else {
      assert.equal(correction.value.path, '$.schemaVersion');
      message(JSON.stringify(decision({finalAssessment: assessment()})));
    }
    complete();
  `);
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  assert.equal(state.attempts.length, 3);
  assert.equal(state.events.filter(event => event.kind === 'controller.responded').length, 1);
  assert.equal(state.assessment.answer, 'Partial result');
});

for (const [label, end, code, exit] of [
  ['nonzero exit after a complete turn', "complete(); process.stderr.write('transport lost'); process.exitCode = 17;", 'PROVIDER_DISCONNECTED', 17],
  ['zero exit with turn.failed', "emit('turn.failed', {error: {message: 'model turn failed'}});", 'PROVIDER_DISCONNECTED', 0],
  ['zero exit with an incomplete frame', "process.stdout.write('{\"type\":');", 'PROTOCOL_ERROR', 0],
  ['zero exit with a malformed later message', "message(12, 'bad'); complete();", 'PROTOCOL_ERROR', 0],
]) {
  test('partial output stays evidence on ' + label, linux, async () => {
    const { api } = codexSetup(`
      message(JSON.stringify(decision({finalAssessment: assessment({overall: 'complete', answer: 'Premature claim'})})));
      ${end}
    `);
    const state = await (await api.submit(request())).completion;
    assert.equal(state.status, 'waiting');
    assert.equal(state.waiting.reason.code, code);
    assert.equal(state.assessment, undefined);
    assert.equal(state.events.some(event => event.kind === 'controller.responded'), false);
    assert.equal(state.attempts.length, 1);
    assert.equal(state.attempts[0].dispatchCertainty, 'sent');
    assert.equal(state.attempts[0].outcome.effect, 'unknown');
    assert.equal(state.attempts[0].outcome.terminal, label.includes('turn.failed') ? 'failed' : 'unknown');
    const { observations } = state.events.find(event => event.kind === 'attempt.outcome');
    assert.ok(observations.some(item => item.source === 'model_claim' && item.value.includes('Premature claim')));
    assert.equal(observations.find(item => item.provenance?.exit?.kind === 'agent_exit').provenance.exit.code, exit);
    const stdout = observations.find(item => item.providerRef === 'codex-stdout');
    assert.ok(stdout.value.text.includes('Premature claim'));
    if (label.includes('incomplete')) assert.equal(stdout.completeness, 'truncated');
    if (exit === 17) assert.equal(observations.find(item => item.providerRef === 'codex-stderr').value.text, 'transport lost');
  });
}


test('Codex describes headless capability limits and rejects a required approval or tool bridge before launch', async () => {
  const provider = createCodexProvider({ providerId: 'codex', configuration: { adapter: 'codex-cli' } });
  const first = await provider.describe();
  assert.equal(first.capabilities['permissions.interactive'].support, 'unsupported');
  assert.equal(first.capabilities['tools.bridge'].source, 'configured');
  assert.equal(first.capabilities['context.retrieval'].support, 'unsupported');
  assert.equal(first.capabilities['tools.visibility'].support, 'unknown');
  assert.equal(first.capabilities['attempt.status'].support, 'unsupported');
  first.capabilities['permissions.interactive'].support = 'supported';
  assert.equal((await provider.describe()).capabilities['permissions.interactive'].support, 'unsupported');

  const signal = new AbortController().signal;
  const session = await provider.open(profile, signal);
  const observations = [];
  let permissionRequests = 0;
  try {
    const result = await provider.invoke(session, {
      attemptId: 'attempt', operationId: 'operation', actionId: 'action', kind: 'delegate',
      objective: 'Use a host approval', profile, instructions: [], userConstraints: [],
      context: [], authorityRef: 'test-grant', timeoutMs: 3000, signal,
      requiredCapabilities: ['permissions.interactive', 'tools.bridge'],
      permissions: { request() { permissionRequests++; return { kind: 'unavailable' }; } },
    }, item => { observations.push(item); return item.ref; });
    assert.equal(result.dispatchCertainty, 'not_sent');
    assert.equal(result.outcome.effect, 'none');
    assert.equal(permissionRequests, 0);
    assert.deepEqual(result.outcome.diagnostics, [{ code: 'CAPABILITY_UNAVAILABLE', ref: observations[0].ref }]);
    assert.deepEqual(observations[0].value.missing.map(item => [item.key, item.support]), [
      ['permissions.interactive', 'unsupported'], ['tools.bridge', 'unsupported'],
    ]);
    assert.match(observations[0].value.missing[0].detail, /headless.*interactive approval/);
  } finally {
    await provider.close(session);
  }
});

test('an unavailable approval requirement is observable to the Controller without launching a Worker', linux, async () => {
  const { api } = codexSetup(`
    assert.equal(invocation.kind, 'controller');
    if (host.outcomes.length === 0) {
      message(JSON.stringify(decision({
        additions: [{actionId: 'interactive', kind: 'delegate', objective: 'Use the approval channel', roleId:'fixture-worker',
          profileId: 'primary', contextRefs: [], dependsOn: [], expectedResult: 'Report',
          requiredCapabilities: ['permissions.interactive']}],
        waitPolicy: {kind: 'all_requested', targets: [{kind: 'action', id: 'interactive'}]},
      })));
    } else {
      const observation = invocation.context.find(item => item.ref.startsWith('host:capability:'));
      assert.equal(observation.value.missing[0].key, 'permissions.interactive');
      assert.match(observation.value.missing[0].detail, /headless.*interactive approval/);
      message(JSON.stringify(decision({finalAssessment: assessment({answer: 'Approval channel unavailable',
        observationRefs: [observation.ref]})})));
    }
    complete();
  `);
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  assert.equal(state.assessment.answer, 'Approval channel unavailable');
  const worker = state.attempts.find(attempt => attempt.actionId === 'interactive');
  assert.equal(worker.dispatchCertainty, 'not_sent');
  assert.equal(worker.outcome.effect, 'none');
  assert.equal(worker.outcome.diagnostics[0].code, 'CAPABILITY_UNAVAILABLE');
  assert.equal(worker.outcome.diagnostics[0].ref, state.assessment.observationRefs[0]);
  assert.equal(state.events.some(event => event.kind === 'attempt.dispatched' && event.attemptId === worker.attemptId), false);
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind, 'accepted');
});

for (const declined of [false, true]) {
  test('the operator profile controls a Reviewer command with ' + (declined ? 'native denial' : 'standing native allowance'), linux, async () => {
    let permissionRequests = 0;
    const { api } = codexSetup(`
      assert.deepEqual(process.argv.slice(1), [
        'exec', '--json', '--skip-git-repo-check', '--model=fixture-model', '--profile=operator-profile', '-',
      ]);
      if (invocation.kind === 'delegate') {
        assert.deepEqual(invocation.instructions, ['Review and follow operator settings', findingUseGuidance]);
        emit('item.completed', {item: {type: 'command_execution', id: 'check', command: 'git status',
          status: ${declined ? "'declined'" : "'completed'"}, exit_code: ${declined ? 'null' : '0'}}});
        message('Review result');
      } else if (host.outcomes.length === 0) {
        message(JSON.stringify(decision({
          additions: [{actionId: 'review', kind: 'delegate', objective: 'Review output', roleId: 'reviewer',
            profileId: 'primary', contextRefs: [], dependsOn: [], expectedResult: 'Report command outcome'}],
          waitPolicy: {kind: 'all_requested', targets: [{kind: 'action', id: 'review'}]},
        })));
      } else {
        message(JSON.stringify(decision({finalAssessment: assessment()})));
      }
      complete();
    `, {
      nativeSettings: { profile: 'operator-profile' },
      extraCatalog: [{ kind: 'role', value: { id: 'reviewer', instructions: 'Review and follow operator settings', preferredProfiles:['primary'] } }],
      permissions: { bind: () => ({ close() {}, async request() { permissionRequests++; return { kind: 'denied' }; } }) },
    });
    const state = await (await api.submit(request())).completion;
    assert.equal(state.status, 'finished');
    assert.equal(state.attempts.length, 3);
    assert.equal(permissionRequests, 0);
    const worker = state.attempts.find(attempt => attempt.actionId === 'review');
    const report = state.events.find(event => event.kind === 'attempt.outcome' && event.outcome.attemptId === worker.attemptId);
    const tool = report.observations.find(item => item.provenance?.kind === 'provider_tool');
    assert.equal(worker.outcome.terminal, 'completed');
    assert.equal(worker.outcome.effect, 'unknown');
    assert.equal(tool.value.status, declined ? 'declined' : 'completed');
    assert.deepEqual(tool.provenance.exit, declined ? undefined : { kind: 'tool_exit', code: 0 });
    assert.deepEqual(worker.outcome.diagnostics, declined ? [{ code: 'PERMISSION_DENIED', ref: tool.ref }] : []);
  });
}

test('Codex preserves a non-fatal provider warning in a successful turn', linux, async () => {
  const warning = 'Model rerouted by provider';
  const { api } = codexSetup(`
    assert.match(prompt, /Context retrieval is unavailable/);
    emit('item.completed', {item: {type: 'error', id: 'native-warning', message: ${JSON.stringify(warning)}}});
    message(JSON.stringify(decision({finalAssessment: assessment({answer: 'Answer'})})));
    complete();
  `);
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status, 'finished');
  assert.equal(state.assessment.answer, 'Answer');
  const receipt = state.events.find(event => event.kind === 'attempt.outcome');
  assert.equal(receipt.outcome.terminal, 'completed');
  assert.deepEqual(receipt.outcome.diagnostics, []);
  const restored = decodeSnapshot(encodeSnapshot(state));
  assert.equal(restored.kind, 'accepted');
  const persisted = restored.value.events.find(event => event.kind === 'attempt.outcome');
  const report = persisted.observations.find(item => item.provenance?.sourceId === 'native-warning');
  assert.equal(report?.source, 'provider_reported');
  assert.deepEqual(report.value, { type: 'error', message: warning });
  assert.ok(persisted.outcome.outputRefs.some(item => item.ref === report.ref));
});

test('C12R.10: actual CLI Controller contract and distinct correction reasons preserve native effects', linux, async () => {
  const answer = '# Result\nПроверка 🧪\n{"value":1}';
  const { api } = codexSetup(`
    assert.deepEqual(invocation.instructions, controllerInstructions);
    assert.equal(invocation.instructions.filter(x => x === decisionContract).length, 1);
    const error = invocation.context.find(item => item.ref === 'host:decision-error')?.value;
    const step = host.outcomes.length;
    if (step === 0) {
      emit('item.completed', {item:{type:'command_execution',id:'native-effect',command:'fixture native action',
        aggregated_output:'observed',status:'completed',exit_code:0}});
      message('not JSON');
    } else if (step === 1) {
      assert.equal(error.expected, 'valid JSON');
      message(JSON.stringify('not JSON'));
    } else if (step === 2) {
      assert.equal(error.expected, 'a JSON object');
      message('['.repeat(17) + '0' + ']'.repeat(17));
    } else if (step === 3) {
      assert.equal(error.expected, 'JSON nesting depth at most 16');
      message(JSON.stringify(decision({finalAssessment:assessment({requirements:[
        {requirementId:'r',status:'unverified',observationRefs:[]}
      ]})})));
    } else if (step === 4) {
      assert.equal(error.path, '$.finalAssessment.requirements[0].findingRefs');
      assert.equal(error.expected, 'an array');
      message(JSON.stringify(decision({finalAssessment:assessment({requirements:[
        {requirementId:'r',status:'unverified',observationRefs:[],findingRefs:[],reason:null}
      ]})})));
    } else {
      assert.equal(error.path, '$.finalAssessment.requirements[0].reason');
      assert.equal(error.expected, 'a non-empty string');
      message(JSON.stringify(decision({finalAssessment:assessment({answer:${JSON.stringify(answer)},requirements:[
        {requirementId:'r',status:'unverified',observationRefs:[],findingRefs:[]}
      ]})})));
    }
    complete();
  `, {maxInvocations:6});
  const state = await (await api.submit(request())).completion;
  assert.equal(state.status,'finished');
  assert.equal(state.assessment.answer,answer);
  assert.equal(state.assessment.requirements[0].reason,undefined);
  assert.equal(state.attempts.length,6);
  assert.equal(state.events.filter(e=>e.kind==='controller.invalid_proposal').length,5);
  assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,1);
  const first=state.events.find(e=>e.kind==='attempt.outcome');
  assert.equal(first.outcome.effect,'unknown');
  assert.equal(first.dispatchCertainty,'sent');
  assert.ok(first.observations.some(o=>o.provenance?.exit?.kind==='tool_exit'));
  assert.ok(first.observations.some(o=>o.value==='not JSON'));
});

for (const mode of ['a', 'b', 'invalid', 'progress-b', 'only', 'prior-id']) {
  test('C12R.10R.5 CLI Decision-shaped tool output vs final ' + mode, linux, async () => {
    const { api } = codexSetup('const mode = ' + JSON.stringify(mode) + ';\n' + `
      if (invocation.kind === 'delegate') {
        assert.ok(!invocation.instructions.includes(decisionContract));
        assert.ok(!prompt.slice(0, prompt.indexOf('Invocation (JSON):')).includes('final Controller message'));
        message('Native Worker ' + invocation.actionId, 'worker-result');
        complete();
      } else {

        const proposal = suffix => decision({ decisionId: invocation.attemptId + '-' + suffix,
          additions: [{actionId:'worker-' + suffix,kind:'delegate',profileId:invocation.profileId, roleId:'fixture-worker',
            objective:'Native fixture work',contextRefs:[],dependsOn:[],expectedResult:'Report'}],
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker-' + suffix}]} });
        const error = invocation.context.find(x => x.ref === 'host:decision-error')?.value;
        if (host.outcomes.length || error) {
          if (mode === 'invalid') assert.equal(error.expected, 'valid JSON');
          message(JSON.stringify(decision({finalAssessment:assessment({answer:'Transport complete'})})), 'final');
        } else {
          const a = JSON.stringify(proposal('a'));
          if (mode === 'progress-b' || mode === 'prior-id') message(a, 'progress');
          else if (mode !== 'only') message('Native inspection before Controller result', 'progress');
          emit('item.completed', {item:{type:'command_execution',id:'decision-shaped-tool',
            command:'fixture native action',aggregated_output:a,status:'completed',exit_code:0}});
          if (mode !== 'only' && mode !== 'prior-id') message(mode === 'a' ? a : ['b', 'progress-b'].includes(mode) ? JSON.stringify(proposal('b')) :
            String.fromCharCode(96).repeat(3) + 'json\\n{}\\n' + String.fromCharCode(96).repeat(3), 'final');
        }
        complete();
      }
    `);
    try {
      const state = await (await api.submit(request())).completion;
      assert.equal(state.status, mode === 'only' ? 'waiting' : 'finished');
      if (mode === 'only') {
        assert.equal(state.waiting.reason.code, 'PROTOCOL_ERROR');
        assert.equal(state.assessment, undefined);
      } else assert.equal(state.assessment.answer, 'Transport complete');
      const expected = ['invalid', 'only'].includes(mode) ? [] :
        [mode === 'a' || mode === 'prior-id' ? 'worker-a' : 'worker-b'];
      assert.deepEqual(state.events.flatMap(e => e.kind === 'controller.responded'
        ? e.admissions.filter(x => x.kind === 'accepted').map(x => x.action.actionId) : []), expected);
      assert.deepEqual(state.events.filter(e => e.kind === 'attempt.reserved' && e.actionId !== e.attemptId)
        .map(e => e.actionId), expected);
      const workers = state.attempts.filter(x => x.actionId !== x.attemptId);
      assert.deepEqual(workers.map(x => x.actionId), expected);
      assert.deepEqual(state.events.filter(e => e.kind === 'attempt.dispatched' &&
        workers.some(w => w.attemptId === e.attemptId)).map(e => e.attemptId), workers.map(w => w.attemptId));
      const first = state.attempts[0].attemptId;
      const receipt = state.events.find(e => e.kind === 'attempt.outcome' && e.outcome.attemptId === first);
      assert.equal(receipt.outcome.terminal, mode === 'only' ? 'unknown' : 'completed');
      assert.equal(receipt.dispatchCertainty, 'sent');
      const tool = receipt.observations.find(o => o.provenance?.sourceId === 'decision-shaped-tool');
      assert.equal(tool.source, 'provider_reported');
      assert.deepEqual(tool.provenance.exit, {kind:'tool_exit',code:0});
      const a = JSON.parse(tool.value.output);
      assert.equal(decodeDecision(a).kind, 'accepted');
      assert.equal(a.additions[0].actionId, 'worker-a');
      const prior = receipt.observations.find(o => o.provenance?.kind === 'model' && o.provenance.sourceId === 'progress');
      if (['progress-b', 'prior-id'].includes(mode)) {
        assert.deepEqual(JSON.parse(prior.value), a);
        assert.equal(prior.source, 'model_claim');
        assert.notEqual(prior.ref, tool.ref);
        assert.ok(receipt.outcome.outputRefs.some(x => x.ref === prior.ref));
      }
      const final = receipt.observations.find(o => o.provenance?.kind === 'model' && o.provenance.sourceId === 'final');
      if (mode === 'only') {
        assert.equal(final, undefined);
        assert.equal(prior, undefined);
        assert.equal(state.attempts.length, 1);
        assert.ok(!state.events.some(e => e.kind === 'controller.responded' || e.kind === 'controller.invalid_proposal'));
        assert.equal(receipt.outcome.diagnostics[0].code, 'PROTOCOL_ERROR');
        assert.ok(receipt.outcome.outputRefs.some(x => x.ref === tool.ref));
        assert.ok(receipt.observations.some(o => o.provenance?.exit?.kind === 'agent_exit' && o.provenance.exit.code === 0));
        return;
      }
      const selected = mode === 'prior-id' ? prior : final;
      assert.equal(selected.source, 'model_claim');
      assert.notEqual(selected.ref, tool.ref);
      for (const observation of [tool, selected]) assert.ok(receipt.outcome.outputRefs.some(x => x.ref === observation.ref));
      const invalid = state.events.filter(e => e.kind === 'controller.invalid_proposal');
      assert.equal(invalid.length, mode === 'invalid' ? 1 : 0);
      if (mode === 'invalid') {
        assert.match(final.value, /^```json/);
        assert.equal(invalid[0].reason.expected, 'valid JSON');
        assert.deepEqual(invalid[0].result,{ref:final.ref,representation:'reported_text'});
        assert.equal(invalid[0].attemptId, first);
      } else {
        const submitted = JSON.parse(selected.value);
        const admitted = state.events.find(e => e.kind === 'controller.responded');
        assert.equal(admitted.attemptId, first);
        assert.equal(admitted.decision.decisionId, submitted.decisionId);
        assert.equal(submitted.additions[0].actionId, expected[0]);
        assert.equal(mode === 'a' || mode === 'prior-id', submitted.decisionId === a.decisionId);
        if (mode === 'progress-b') assert.notEqual(prior.ref, selected.ref);
        assert.equal(workers[0].outcome.terminal, 'completed');
        const result = state.events.find(e => e.kind === 'attempt.outcome' && e.outcome.attemptId === workers[0].attemptId);
        assert.ok(result.observations.some(o => o.source === 'model_claim' && o.value === 'Native Worker ' + expected[0]));
        assert.ok(result.observations.some(o => o.provenance?.exit?.kind === 'agent_exit' && o.provenance.exit.code === 0));
      }
    } finally { await api.close(); }
  });
}


test('C13 Codex JSONL activity arrives before exit and never alters execution frames', linux, async () => {
  const { provider } = codexSetup(`
    import { writeFile, access } from 'node:fs/promises';
    import { setTimeout as sleep } from 'node:timers/promises';
    message('ambiguous progress');
    emit('item.completed', {item: {type:'reasoning', id:'thought', text:'native summary'}});
    emit('item.started', {item: {type:'command_execution', id:'cmd', command:'echo x', aggregated_output:'', status:'in_progress'}});
    emit('item.completed', {item: {type:'command_execution', id:'cmd', command:'echo x', aggregated_output:'x', status:'completed', exit_code:0}});
    emit('item.updated', {item: {type:'todo_list', id:'plan', items:[{text:'inspect', completed:true}]}});
    // No terminal result until the test has seen the activity callback.
    for (;;) { try { await access(invocation.attemptId + '.release'); break; } catch { await sleep(10); } }
    message('native result'); complete();
  `);
  const { withOwnedRun } = await import('../../scripts/owned-run.mjs');
  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await withOwnedRun('C13-codex-activity', async cwd => {
    const signal = new AbortController().signal;
    const input = { attemptId: 'activity', operationId: 'op', actionId: 'action', kind: 'delegate', objective: 'task', profile,
      instructions: [], context: [], userConstraints: [], authorityRef: 'grant', workspaceContext: { cwd }, timeoutMs: 5000, signal };
    const observed = [], ready = Promise.withResolvers(), facts = [];
    const handle = await provider.open(profile, signal);
    try {
      const completion = provider.invoke(handle, input, x => { facts.push(x); return x.ref; }, event => {
        observed.push(event);
        if (observed.length === 4) ready.resolve();
        if (event.kind === 'tool') { event.payload.item.status = 'corrupt'; throw Error('consumer'); }
      });
      await Promise.race([ready.promise, completion.then(() => assert.fail('activity was not live'))]);
      assert.deepEqual(observed.map(x => [x.kind, x.nativeKind, x.nativeId]), [
        ['reasoning','item.completed','thought'], ['tool','item.started','cmd'], ['tool','item.completed','cmd'], ['plan','item.updated','plan'],
      ]);
      assert.deepEqual(facts, []);
      await writeFile(join(cwd, 'activity.release'), '');
      const result = await completion;
      assert.equal(result.output, 'native result');
      assert.equal(observed.length, 4);
      const baseline = await provider.open(profile, signal);
      const baselineFacts = [];
      try {
        assert.deepEqual(result, await provider.invoke(baseline, input, x => { baselineFacts.push(x); return x.ref; }));
        assert.deepEqual(facts, baselineFacts);
      } finally { await provider.close(baseline); }
    } finally { await provider.close(handle); }
  });
});

test('C13R.4 actual subprocess long reasoning/tool updates do not exhaust result capture',linux,async()=>{
  const {provider}=codexSetup(`
    for(let i=0;i<400;i++){
      emit('item.completed',{item:{id:'thought-'+i,type:'reasoning',text:'x'.repeat(4096)}});
      emit('item.updated',{item:{id:'tool',type:'command_execution',aggregated_output:'y'.repeat(4096)}});
    }
    for(let i=0;i<400;i++)emit('item.completed',{item:{id:'cmd-'+i,type:'command_execution',command:'fixture',aggregated_output:'z'.repeat(4096),status:'completed',exit_code:0}});
    emit('item.completed',{item:{id:'late-deny',type:'command_execution',command:'fixture',aggregated_output:'z'.repeat(8192),status:'declined'}});
    message('intermediate','first');message('final result','last');complete();
  `);
  const invoke=async activity=>{
    const signal=new AbortController().signal,session=await provider.open(profile,signal),observations=[];
    try{
      const result=await provider.invoke(session,{attemptId:'attempt',operationId:'op',actionId:'worker',kind:'delegate',objective:'test',profile,instructions:[],context:[],userConstraints:[],authorityRef:'grant',timeoutMs:null,signal},x=>{observations.push(x);return x.ref;},activity);
      assert.equal(result.outcome.terminal,'completed');assert.equal(result.output,'final result');assert.deepEqual(result.outcome.usage,{inputTokens:12,outputTokens:0,cost:null});
      const process=observations.find(x=>x.ref==='codex-process');
      assert.equal(process.value.stdoutCapture.truncated,true);assert.ok(process.value.stdoutCapture.receivedBytes>1024*1024);
      assert.ok(process.value.diagnostics.some(x=>x.reason==='STDOUT_LIMIT'&&x.code==='OUTPUT_TRUNCATED'));
      assert.ok(observations.some(x=>x.ref==='codex-evidence-limit'&&x.completeness==='truncated'&&x.value.omittedDeclinedCommands===1));
      assert.ok(result.outcome.diagnostics.some(x=>x.code==='PERMISSION_DENIED'&&x.ref==='codex-evidence-limit'));
      assert.ok(observations.some(x=>x.sourceId==='last'&&x.value==='final result'));
      return {result,observations};
    }finally{await provider.close(session);}
  };
  const baseline=await invoke(undefined);let count=0;
  const withActivity=await invoke(()=>{count++;throw Error('consumer');});
  assert.equal(count,1201);assert.deepEqual(withActivity,baseline);
  const {createActivityStream}=await import('../../src/application/activity.js');
  for(const slow of [false,true]){
    const stream=createActivityStream(),gate=Promise.withResolvers(),seen=[];
    const sub=stream.subscribe({operationId:'op'},async event=>{seen.push(event);if(slow)await gate.promise;});
    const emit=stream.bind({operationId:'op',attemptId:'attempt',profileId:profile.profileId,providerId:profile.providerId},()=>true);
    try{
      assert.deepEqual(await invoke(emit),baseline);
      const omitted=await sub.finish();
      if(slow)assert.ok(omitted>0);
      assert.ok(seen.length>0);
    }finally{gate.resolve();stream.close();}
  }
});


test('C13R.4R small subprocess evidence survives journal, output refs and context retrieval',linux,async()=>{
  const count=1100;
  async function run(mode){
  const {api}=codexSetup(`
    if(invocation.kind==='delegate'){
      let bytes=0;
      for(let i=0;i<${count};i++){
        const event={type:'item.completed',item:{id:'small-'+i,type:'command_execution',command:'fixture '+i,
          aggregated_output:'result '+i,status:i===${count}-1?'failed':'completed',exit_code:i===${count}-1?9:0}};
        bytes+=Buffer.byteLength(JSON.stringify(event)+'\\n');console.log(JSON.stringify(event));
      }
      assert.ok(bytes<1024*1024-4096);message('worker final','last');
    }else if(!host.outcomes.length){
      message(JSON.stringify(decision({additions:[{actionId:'many',kind:'delegate',objective:'many results', roleId:'fixture-worker',profileId:'primary',contextRefs:[],dependsOn:[],expectedResult:'facts'}],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'many'}]}})));
    }else{
      message(JSON.stringify(decision({finalAssessment:assessment({answer:'done'})})));
    }
    complete();
  `);
  const gate=Promise.withResolvers();let subscription;
  try{
    const state=await (await api.submit(request(),id=>{
      if(mode!=='none')subscription=api.subscribeActivity({operationId:id},()=>{
        if(mode==='slow')return gate.promise;
        if(mode==='throwing')throw Error('presentation');
      });
    })).completion;
    gate.resolve();await subscription?.finish();
    assert.equal(state.status,'finished');
    const worker=state.attempts.find(x=>x.actionId==='many');
    const receipt=state.events.find(x=>x.kind==='attempt.outcome'&&x.outcome.attemptId===worker.attemptId);
    assert.equal(receipt.outcome.terminal,'completed');
    assert.deepEqual(receipt.outcome.usage,{inputTokens:12,outputTokens:0,cost:null});
    const tools=receipt.observations.filter(x=>x.provenance?.kind==='provider_tool');
    assert.equal(tools.length,count,'all small command events fit the historical raw capture budget');
    const last=tools.at(-1);
    assert.equal(last.provenance.sourceId,'small-1099');
    assert.deepEqual(last.provenance.exit,{kind:'tool_exit',code:9});
    assert.equal(last.value.output,'result 1099');
    assert.ok(tools.every(x=>x.completeness==='complete'&&x.source==='provider_reported'));
    const refs=new Map(receipt.outcome.outputRefs.map(x=>[x.ref,x]));
    assert.ok(tools.every(x=>refs.get(x.ref)?.kind==='tool_exit'&&refs.get(x.ref)?.source==='provider_reported'));
    assert.equal(receipt.observations.some(x=>x.providerRef==='codex-evidence-limit'),false);
    assert.equal(receipt.observations.find(x=>x.providerRef==='codex-process').value.stdoutCapture,undefined);
    const {bindContextAccess}=await import('../../src/application/context-access.js');
    const port=bindContextAccess({state,store:{},maxBytes:65536,profileId:'primary',attemptId:'read',isActive:()=>true,
      newId:()=> 'unused',now:()=>100,receive:()=>{}});
    const fetched=await port.fetch(last.ref);
    assert.equal(fetched.kind,'available');assert.equal(fetched.item.value.output,'result 1099');
    assert.deepEqual(fetched.item.provenance.exit,{kind:'tool_exit',code:9});
    const restored=decodeSnapshot(encodeSnapshot(state));
    assert.equal(restored.kind,'accepted');
    return {outcome:receipt.outcome,observations:receipt.observations};
  }finally{gate.resolve();await api.close();}
  }
  const baseline=await run('none');
  for(const mode of ['fast','slow','throwing'])assert.deepEqual(await run(mode),baseline);
});

test('C25 TR07 Codex JSONL frame resource failure never admits a later decision',linux,async()=>{
  const {api}=codexSetup(
    "emit('item.completed',{item:{type:'command_execution',id:'large',command:'native',aggregated_output:'x'.repeat(270000),status:'completed',exit_code:0}});\n"+
    "message(JSON.stringify(decision({finalAssessment:assessment({answer:'must not admit'})}))); complete();",
    {maxInvocations:3});
  try{
    const state=await(await api.submit(request())).completion;
    assert.notEqual(state.status,'finished');
    assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,0);
    assert.equal(state.attempts.length,1);
    const attempt=state.attempts[0];
    assert.equal(attempt.outcome.diagnostics[0]?.code,'RESOURCE_LIMIT');
    assert.equal(attempt.outcome.effect,'unknown');
    assert.equal(attempt.outcome.terminal,'unknown');
    const receipt=state.events.find(e=>e.kind==='attempt.outcome');
    const fact=receipt.observations.find(o=>o.ref===attempt.outcome.diagnostics[0].ref);
    assert.equal(fact?.provenance?.kind,'host_transport');
    assert.equal(fact?.value?.reason,'FRAME_LIMIT');
  }finally{await api.close();}
});


test('C32-R1 actual Codex CLI text Intent and selected Worker guidance preserve ordinary result',linux,async()=>{
  const literal='author (your profileId),\nSet the assessment author to your profileId. 🧪';
  const {api}=codexSetup(`
    const literal=${JSON.stringify(literal)};
    assert.deepEqual(invocation.userConstraints,[literal,literal]);
    if(invocation.kind==='delegate'){
      assert.deepEqual(invocation.instructions,[literal,findingUseGuidance]);
      assert.equal(invocation.context.find(i=>i.ref==='finding:cli-selected')?.value.claim,'Selected CLI knowledge');
      assert.ok(!invocation.context.some(i=>i.ref==='finding:cli-private'));
      assert.match(prompt,/Historical context retrieval via MCP is unavailable/);
      assert.doesNotMatch(prompt,/submit_decision|nextController\\.contextRequest/);
      message('{"ordinary":true}');
    }else{
      assert.equal(invocation.objective,host.outcomes.length === 0 ? literal : 'Original user objective is available by reference request-1');
      assert.deepEqual(invocation.instructions,controllerInstructions.map(i=>i===decisionContract?controllerIntentContract:i));
      assert.match(prompt,/Return exactly one model-owned ControllerIntent JSON object/);
      assert.doesNotMatch(prompt,/author: current profileId|Use the invocation-scoped MCP/);
      if(host.outcomes.length===0)message(JSON.stringify({
        findings:[{findingId:'cli-selected',claim:'Selected CLI knowledge',subject:'fixture',supports:[],uncertainties:[]},
          {findingId:'cli-private',claim:'Private CLI knowledge',subject:'fixture',supports:[],uncertainties:[]}],
        additions:[{actionId:'worker',kind:'delegate',profileId:'primary',objective:'Inspect',expectedResult:'report',
          roleId:'literal',contextRefs:['finding:cli-selected'],dependsOn:[]}],
        waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}}));
      else{
        assert.ok(invocation.context.some(i=>i.value==='{"ordinary":true}'));
        message(JSON.stringify({finalAssessment:{overall:'complete',answer:'CLI result',findingRefs:['finding:cli-selected']}}));
      }
    }
    complete();
  `,{controllerIntent:'text',maxInvocations:3,extraCatalog:[{kind:'role',value:{id:'literal',instructions:literal,preferredProfiles:['primary']}}]});
  try{
    const state=await(await api.submit(request({text:literal,userConstraints:[literal,literal]}))).completion;
    assert.equal(state.status,'finished');
    assert.equal(state.attempts.length,3);
    assert.equal(state.assessment.answer,'CLI result');
    assert.equal(state.assessment.author,'primary');
    assert.deepEqual(state.assessment.findingRefs,['finding:cli-selected']);
    assert.ok(state.events.flatMap(e=>e.observations??[]).some(i=>i.value==='{"ordinary":true}'));
  }finally{await api.close();}
});


test('C33-R1 actual CLI stdin correction survives Application ordered content projection',linux,async()=>{
  const {api}=codexSetup(`
    const correction=invocation.context.filter(i=>i.ref==='host:decision-error');
    assert.equal(prompt.split('\\n\\n## Active technical correction\\n').length,correction.length?2:1);
    if(!correction.length){
      assert.ok(invocation.context.some(i=>i.ref==='host:user-content-projection'));
      assert.equal(invocation.objective,'Ordered literal\\nSecond literal');
      message('not JSON');
    }else{
      assert.equal(invocation.objective,'Original user objective is available by reference request-1');
      assert.ok(!prompt.includes('Ordered literal\\nSecond literal'));
      assert.equal(correction.length,1);
      assert.equal(correction[0].value.expected,'valid JSON');
      assert.equal(correction[0].source,'host_observed');
      assert.equal(correction[0].receivedSequence,undefined);
      message(JSON.stringify(decision({finalAssessment:assessment({answer:'Exact CLI answer'})})));
    }
    complete();
  `,{maxInvocations:3});
  try{
    const {text:_text,...input}=request();
    const state=await(await api.submit({...input,content:[{kind:'text',text:'Ordered literal'},{kind:'text',text:'Second literal'}]})).completion;
    assert.equal(state.status,'finished',JSON.stringify(state.waiting));
    assert.equal(state.assessment.answer,'Exact CLI answer');
    assert.equal(state.attempts.length,2);
    assert.equal(state.events.filter(e=>e.kind==='controller.invalid_proposal').length,1);
  }finally{await api.close();}
});
