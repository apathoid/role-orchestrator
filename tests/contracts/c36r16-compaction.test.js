import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createAcpProvider } from '../../src/main/index.js';

const peer = fileURLToPath(new URL('../fixtures/c36r16-compaction-peer.js',import.meta.url));
const linux = {skip:process.platform !== 'linux'};
const patch = (compactionId,status,extra={}) => ({update:{sessionUpdate:'compaction_update',compactionId,status,...extra}});
const chunk = (compactionId,text='detail') => ({update:{
  sessionUpdate:'compaction_summary_chunk',compactionId,content:{type:'text',text}}});

const makePort = cwd => createAcpProvider({providerId:'acp',defaultCwd:cwd,configuration:{
  adapter:'acp',launch:{command:process.execPath,args:[peer]}}});

async function exchange(updates, kind='delegate', sharedPort) {
  let captured;
  await withOwnedRun('C36R16-compaction', async cwd => {
    await writeFile(join(cwd,'updates.json'), JSON.stringify(updates));
    const port = sharedPort ?? makePort(cwd);
    const profile = {profileId:'p',providerId:'acp',model:'model'};
    const signal = new AbortController().signal;
    const handle = await port.open(profile,signal);
    const observations = [];
    try {
      const result = await port.invoke(handle,{attemptId:'i-'+kind,operationId:'op',actionId:'a',kind,workspaceContext:{cwd},
        profile,objective:'watch',instructions:[],context:[],userConstraints:[],authorityRef:'grant',signal,
        timeoutMs:6_000}, item => {observations.push(item); return item.ref;});
      assert.equal(result.outcome.terminal,'completed',JSON.stringify(result.outcome.diagnostics));
      assert.equal(result.output,'ordinary answer');
    } finally { await port.close(handle); }
    captured = {
      patches:observations.filter(o => o.kind === 'provider_report' && o.ref.startsWith('acp-compaction-')).map(o => o.value),
      coverage:observations.find(o => o.kind === 'host_transport' && o.ref === 'acp-compaction-coverage')?.value,
    };
  });
  return captured;
}
function coverage(interrupted,omittedUpdates,interruptionCoverage) {
  return {kind:'native_compaction_coverage',interrupted,omittedUpdates,interruptionCoverage};
}

test('C36R16 compaction counts omitted IDs and marks interruption coverage unknown at UTF-8 bounds', linux, async () => {
  const valid = '😀'.repeat(64);
  const control = await exchange([patch(valid,'in_progress')]);
  assert.deepEqual(control.coverage,coverage([valid],0,'tracked'));
  const result = await exchange([patch(valid,'in_progress'),patch(valid+'x','in_progress'),chunk('')]);
  assert.deepEqual(result.patches,control.patches);
  assert.deepEqual(result.coverage,coverage([valid],2,'unknown'));
});

test('C36R16 summary append never changes known lifecycle; explicit status alone can reopen', linux, async () => {
  const events = [chunk('new'),patch('done','in_progress'),patch('done','completed',{summary:[]}),chunk('done'),
    patch('failed','failed',{error:'bad'}),chunk('failed'),patch('stopped','cancelled'),chunk('stopped'),
    patch('again','completed'),patch('again','in_progress',{error:null}),{...patch('foreign','in_progress'),foreign:true}];
  const result = await exchange(events);
  assert.deepEqual(result.coverage,coverage(['new','again'],0,'tracked'));
  assert.deepEqual(result.patches,events.slice(0,-1).map(({update:{sessionUpdate,...rest}}) => ({kind:sessionUpdate,...rest})));
  assert.equal((await exchange([patch('done','completed'),chunk('done')])).coverage,undefined);
});

test('C36R16 a chunk after unfamiliar status does not invent an interrupted compaction', linux, async () => {
  const result = await exchange([patch('future','in_progress'),patch('future','future_status'),chunk('future'),chunk('new')]);
  assert.deepEqual(result.coverage,coverage(['new'],0,'unknown'));
});

test('C36R16 terminal history is bounded by count and bytes without guessing first-seen IDs after loss', linux, async () => {
  for (const [count,length] of [[32,4],[16,256]]) {
    const ids = Array.from({length:count+1},(_,i) => String(i).padStart(length,'a'));
    const result = await exchange([...ids.map(id => patch(id,'completed')),chunk(ids[0]),chunk(ids.at(-1)),
      chunk('ambiguous'),patch('explicit','in_progress')]);
    assert.deepEqual(result.coverage,coverage(['explicit'],0,'unknown'));
    assert.equal(result.patches.length,ids.length+4);
  }
});

test('C36R16 terminal history cannot evict positively tracked live IDs', linux, async () => {
  const live = Array.from({length:32},(_,i) => 'live-'+i);
  const events = [...live.map(id => patch(id,'in_progress')),patch('overflow','in_progress'),
    patch('untracked','completed'),patch(live[0],'completed'),chunk('untracked'),patch('overflow','in_progress')];
  const result = await exchange(events);
  assert.deepEqual(result.coverage,coverage([...live.slice(1),'overflow'],0,'unknown'));
  assert.equal(result.patches.length,events.length);
});

test('C36R16 compaction history does not cross Controller and Worker invocations on the same adapter', linux, async () => {
  const port = makePort();
  const controller = await exchange([patch('same','completed'),chunk('same')],'controller',port);
  const worker = await exchange([chunk('same')],'delegate',port);
  assert.equal(controller.coverage,undefined);
  assert.deepEqual(worker.coverage,coverage(['same'],0,'tracked'));
});

test('C36R16 payload omission does not discard independently known lifecycle', linux, async () => {
  const result = await exchange([chunk('skip','x'.repeat(65*1024)),patch('skip','completed'),chunk('skip'),
    patch('tracked','in_progress')]);
  assert.deepEqual(result.coverage,coverage(['tracked'],1,'tracked'));
  assert.deepEqual(result.patches.map(p => p.compactionId),['skip','skip','tracked']);
});
