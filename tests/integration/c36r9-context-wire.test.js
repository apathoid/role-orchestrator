import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createCodexProvider } from '../../src/adapters/cli/codex-provider.js';
import { setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

const peer = fileURLToPath(new URL('../fixtures/c36r9-context-peer.js',import.meta.url));
const claim = 'W'.repeat(67_980) + 'C36R9-WIRE-TAIL-END!';

for (const mode of ['text','mcp','fallback','cli']) {
  test('C36R9-T09/T10/T45/T48/T50 actual Controller wire / ' + mode, {timeout:15_000}, async t => {
    const directory = await mkdtemp(join(tmpdir(),'ro-r9-context-wire-'));
    t.after(() => rm(directory,{recursive:true,force:true}));
    const trace = join(directory,'wire.jsonl');
    const launch = {command:process.execPath,args:[peer,mode,trace]};
    const promptEvents = [];
    const options = {providerId:'fixture',promptReporter:(_invocation,phase,details) =>
      promptEvents.push({phase,details})};
    const inner = mode === 'cli' ? createCodexProvider({...options,configuration:{adapter:'codex-cli',launch}}) :
      createAcpProvider({...options,configuration:{
        launch,mcpBridge:mode === 'mcp',controllerIntent:mode === 'mcp' ? 'prefer_mcp' : 'text',
      }});
    const provider = {...inner, async invoke(session,invocation,...args) {
      if (invocation.kind === 'controller') return inner.invoke(session,invocation,...args);
      assert.equal((await invocation.contextAccess.fetch('request-1')).reason,'denied');
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'R9 complete old Worker report',
        findings:[{findingId:'wire-finding',subject:'Fixture',author:'primary',claim,supports:[],uncertainties:[]}]};
    }};
    const {api,events} = setup({provider,maxInvocations:6});
    try {
      const completion = await (await api.submit(request({text:'R9 initial user body with code 7125'}))).completion;
      assert.equal(completion.status,'finished',JSON.stringify(completion.waiting));
      assert.equal(completion.assessment.answer,'7125');
      const rows = (await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
      const prompts = rows.filter(row => row.event === 'prompt');
      assert.deepEqual(prompts.map(row => row.copies),[[1,0,0],[0,1,1],[1,1,1]]);
      assert.deepEqual(prompts.map(row => row.userTurns.count),[1,1,1]);
      assert.equal(prompts[2].coverage.requestedRefs,4);
      assert.equal(prompts[2].coverage.materializedRefs,4);
      assert.equal(prompts[2].coverage.presentedRecords,3);
      assert.equal(prompts[2].coverage.completeRecords,3);
      const contextEvents = events.filter(event => event.eventName === 'context.host_prepared' &&
        event.details?.kind === 'controller');
      assert.equal(prompts[2].contextBytes,contextEvents.at(-1).details.serializedContextBytes);
      assert.equal(promptEvents.filter(event => event.phase === 'prepared').length,3);
      assert.ok(prompts[2].bytes > prompts[2].contextBytes);
      if (mode === 'mcp') {
        assert.equal(prompts[1].fetch.completeness,'truncated');
        assert.ok(prompts[1].fetch.itemBytes <= 65_536);
        assert.equal(prompts[1].fetch.bytes, prompts[1].fetch.itemBytes +
          Buffer.byteLength('{"kind":"available","item":}'));
        assert.ok(prompts[1].fetch.position.revision > 0);
      }
      if (mode === 'fallback') {
        assert.notEqual(prompts[1].sessionId,prompts[2].sessionId);
        assert.ok(rows.some(row => row.event === 'resume'));
      }
    } finally { await api.close(); }
  });
}
