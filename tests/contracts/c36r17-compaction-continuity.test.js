import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createAcpProvider } from '../../src/main/index.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { readInvocationPrompt } from '../fixtures/read-invocation-prompt.js';

const peer = fileURLToPath(new URL('../fixtures/c36r17-compaction-peer.js',import.meta.url));
const patch = (compactionId,status) => ({sessionUpdate:'compaction_update',compactionId,status});
const chunk = compactionId => ({sessionUpdate:'compaction_summary_chunk',compactionId,content:{type:'text',text:'live'}});
const coverage = (interrupted,interruptionCoverage) => ({
  kind:'native_compaction_coverage',interrupted,interruptionCoverage,omittedUpdates:0});
const profile = {providerId:'fixture',profileId:'primary',model:'model'};

for (const method of ['resume','load']) {
  test('C36R17 compaction lifecycle respects native session history across '+method+' and Store reopen',
    {skip:process.platform !== 'linux'}, async () => withOwnedRun('C36R17-compaction-'+method, async dir => {
      let turn = 0;
      const storePath = join(dir,'state');
      async function run(updates, operationId, restoreResult='ok') {
        const input = {requestId:'input-'+ ++turn,text:'Continue turn '+turn};
        await writeFile(join(dir,'updates.json'),JSON.stringify(updates));
        await writeFile(join(dir,'wire.jsonl'),'');
        const store = createOperationStateStore(storePath);
        await store.open();
        const provider = createAcpProvider({providerId:profile.providerId,configuration:{controllerIntent:'text',
          launch:{command:process.execPath,args:[peer,method,restoreResult]}}});
        const {api} = setup({store,profile,provider,idPrefix:'turn-'+turn+'-',maxInvocations:12});
        try {
          const sub = operationId ? await api.resume(operationId,input)
            : await api.submit(request({...input,workspaceContext:{cwd:dir}}));
          operationId = sub.operation.operationId;
          const state = await sub.completion;
          assert.equal(state.status,'finished',JSON.stringify(state.waiting));
        } finally { await api.close(); await store.close(); }
        const reopened = createOperationStateStore(storePath);
        await reopened.open();
        try {
          const state = await reopened.load(operationId);
          const attemptId = state.attempts.at(-1).attemptId;
          const observations = state.events.filter(e => e.kind === 'attempt.outcome' && e.outcome.attemptId === attemptId)
            .flatMap(e => e.observations ?? []).map(o => o.value);
          // Assert the peer got the payload, not just that RO prepared it.
          const wire = (await readFile(join(dir,'wire.jsonl'),'utf8')).trim().split('\n').map(line => JSON.parse(line));
          const prompt = wire.find(r => r.event === 'prompt');
          const context = readInvocationPrompt(prompt.text).context;
          return {operationId,sessionId:prompt.sessionId,wire:wire.map(({event,sessionId}) => [event,sessionId]),
            promptCoverage:context.filter(item => item.value?.kind === 'native_compaction_coverage').map(item => item.value),
            coverage:observations.find(v => v?.kind === 'native_compaction_coverage'),
            patches:observations.filter(v => v?.kind === 'compaction_summary_chunk' || v?.kind === 'compaction_update')};
        } finally { await reopened.close(); }
      }
      const first = await run([patch('C1','in_progress'),patch('C1','completed')]);
      const {operationId,sessionId} = first;
      assert.deepEqual(first.wire,[['new',sessionId],['prompt',sessionId]]);
      assert.equal(first.coverage,undefined);
      const continued = await run([chunk('C1')],operationId);
      assert.deepEqual(continued.wire,[[method,sessionId],['prompt',sessionId]]);
      assert.deepEqual(continued.patches,[{kind:'compaction_summary_chunk',compactionId:'C1',content:{type:'text',text:'live'}}]);
      assert.deepEqual(continued.coverage,coverage([],'unknown'));

      const explicit = await run([chunk('C2'),patch('C2','in_progress'),patch('C1','completed'),chunk('C1')],operationId);
      assert.deepEqual(explicit.wire,[[method,sessionId],['prompt',sessionId]]);
      assert.ok(explicit.promptCoverage.some(v => v.interruptionCoverage === 'unknown' && !v.interrupted.length));
      assert.ok(!explicit.promptCoverage.some(v => v.interrupted.includes('C1')));
      assert.deepEqual(explicit.coverage,coverage(['C2'],'tracked'));
      // Exhausting the identity table must not omit chunks or suppress an explicit live state.
      const crowded = Array.from({length:33},(_,i) => chunk(String(i).padStart(128,'x')));
      const mixed = await run([...crowded,patch('known-live','in_progress')],operationId);
      assert.equal(mixed.patches.length,34);
      assert.deepEqual(mixed.coverage,coverage(['known-live'],'unknown'));
      const none = await run([],operationId);
      assert.equal(none.coverage,undefined,'Restoration alone must not emit an unknown-coverage record');
      assert.deepEqual(none.patches,[]);

      const replacement = await run([chunk('C1')],operationId,'missing');
      assert.notEqual(replacement.sessionId,sessionId);
      assert.deepEqual(replacement.wire,[[method,sessionId],['new',replacement.sessionId],['prompt',replacement.sessionId]]);
      assert.deepEqual(replacement.coverage,coverage(['C1'],'tracked'));
      const independent = await run([chunk('C1')]);
      assert.notEqual(independent.sessionId,sessionId);
      assert.deepEqual(independent.wire,[['new',independent.sessionId],['prompt',independent.sessionId]]);
      assert.deepEqual(independent.coverage,coverage(['C1'],'tracked'));
    }));
}
