import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {applyEvent} from '../../src/core/operation.js';
import {setup,final} from '../fixtures/application.js';
import {outcome,request} from '../fixtures/core.js';
for(const mode of ['skill','finding'])test('C36R7-T14-T15 selected '+mode+' survives attachment collision under pressure',async()=>{
  const ref=mode==='skill'?'host:user-skill:request-1':'finding:f1';let chosen;
  const f=setup({context:{controllerMaxBytes:16384},maxInvocations:4,async respond(i,n){
    if(n===1){
      if(mode==='finding')assert.equal((await i.publishFindings({findings:[{findingId:'f1',subject:'topic',claim:'Chosen note',supports:[]}]})).kind,'committed');
      const item=await i.contextAccess.fetch(ref);assert.equal(item.kind,'available');chosen=item.item.value;
      assert.equal((await i.publishFindings({findings:Array.from({length:16},(_,k)=>({findingId:'more-'+k,claim:'x'.repeat(1800)+k,subject:'note',supports:[]}))})).kind,'committed');
      return final(i,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{refs:[ref]}}});
    }return final(i);
  }});
  try {const state=await(await f.api.submit(request({agentSkill:{name:'example',path:'docs/example',source:'project'},attachments:[{ref,mediaType:'text/plain'}]}))).completion;
    assert.equal(state.status,'finished');const i=f.invocations[1];assert.ok(i.context.some(x=>x.ref===ref&&JSON.stringify(x.value)===JSON.stringify(chosen)));
    assert.equal(i.attachments.length,1);assert.ok(i.context.find(x=>x.ref==='host:invocation-context').value.historyRequestCoverage.presentedRecords>=1);
  }finally{await f.api.close();}
});

test('C36R7-T18 uses the dispatched history revision for an explicit selection', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ro-r7-history-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const store = createLocalStateStore(directory);
  await store.open();
  const ref = 'evidence:late-record';
  let opens = 0;
  const f = setup({store, maxInvocations:4, context:{controllerMaxBytes:16384},
    async open() {
      if (++opens !== 2) return;
      const [state] = await store.list();
      const attemptId = state.attempts[0].attemptId;
      const applied = applyEvent(state, {
        kind:'attempt.outcome', eventId:'late-receipt', operationId:state.operationId, receivedAt:101,
        late:true, dispatchCertainty:'sent',
        outcome:outcome(attemptId, {outputRefs:[{ref, source:'provider_reported', kind:'output'}]}),
        observations:[{ref, completeness:'complete', value:'late canonical record', source:'provider_reported'}],
      });
      assert.equal(applied.kind, 'applied');
      assert.equal((await store.commit(state.operationId, state.revision, applied.state)).kind, 'committed');
    },
    async respond(invocation, count) {
      if (count === 1) return final(invocation, {
        finalAssessment:undefined, nextController:{continue:true, contextRequest:{refs:[ref]}},
      });
      assert.equal((await invocation.contextAccess.fetch(ref)).kind, 'available');
      return final(invocation);
    },
  });
  try {
    const state = await (await f.api.submit(request({attachments:[{ref, mediaType:'text/plain'}]}))).completion;
    assert.equal(state.status, 'finished');
    const invocation = f.invocations[1];
    const coverage = invocation.context.find(item => item.ref === 'host:invocation-context').value.historyRequestCoverage;
    assert.equal(coverage.presentedRecords, 1);
    assert.equal(invocation.context.find(item => item.ref === ref).value, 'late canonical record');
    assert.deepEqual(invocation.attachments.map(item => item.ref), [ref]);
  } finally {
    await f.api.close();
    await store.close();
  }
});

for (const byPosition of [false, true]) {
  test('C36R7-T18/T25 an ambiguous legacy link stays unavailable in ordered input by ' +
    (byPosition ? 'position' : 'ref'), async t => {
    const directory = await mkdtemp(join(tmpdir(), 'ro-r7-legacy-link-'));
    t.after(() => rm(directory, {recursive:true, force:true}));
    const raw = await readFile(new URL('../fixtures/c36r7-legacy-ordered.json', import.meta.url), 'utf8');
    const snapshot = JSON.parse(raw);
    const key = value => createHash('sha256').update(value, 'utf16le').digest('hex');
    await writeFile(join(directory, key(snapshot.operationId) + '-' + key(snapshot.request.requestId) + '.json'), raw);
    const store = createLocalStateStore(directory);
    await store.open();
    const ref = snapshot.request.content[1].ref;
    const selection = byPosition ? {revision:0, index:2} : ref;
    const received = [];
    const provider = {
      supportsOrderedContent:true,
      async describe() {
        return {providerId:'fixture', maxConcurrency:1, capabilities:{'input.attachments': {support:'supported', source:'negotiated'}}};
      },
      async open() { return {}; },
      async cancel() {},
      async close() {},
      async invoke(_handle, invocation) {
        if (received.push(invocation) === 1) return final(invocation, {
          finalAssessment:undefined, nextController:{continue:true, contextRequest:{refs:[selection]}},
        });
        assert.deepEqual(await invocation.contextAccess.fetch(selection), {kind:'unavailable', reason:'ambiguous'});
        return final(invocation);
      },
    };
    const f = setup({provider, store, maxInvocations:8});
    try {
      const resumed = await (await f.api.resume(snapshot.operationId, {requestId:'follow-up', text:'Continue'})).completion;
      assert.equal(resumed.status, 'finished');
      const invocation = received[1];
      assert.equal(invocation.orderedTurns, undefined);
      assert.equal(invocation.context.find(item => item.ref === ref).unavailableReason, 'ambiguous');
    } finally {
      await f.api.close();
      await store.close();
    }
  });
}
