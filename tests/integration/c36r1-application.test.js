import assert from 'node:assert/strict';
import test from 'node:test';
import {renderInvocationPrompt} from '../../src/adapters/invocation-prompt.js';
import {setup, final, workerRole} from '../fixtures/application.js';
import {outcome, request} from '../fixtures/core.js';

const profile = {kind:'profile', value:{profileId:'primary', providerId:'fixture', model:'fake'}};
const worker = {
  actionId:'inspect', kind:'delegate', objective:'Inspect', profileId:'primary',
  roleId:'fixture-worker', contextRefs:[], expectedResult:'Report', dependsOn:[],
};
const assignment = {
  finalAssessment:undefined, additions:[worker], waitPolicy:{kind:'all_requested', targets:[{kind:'action', id:worker.actionId}]},
};

for (const change of ['unchanged', 'grant revoked', 'profile removed', 'profile changed', 'instructions changed', 'reasoning changed', 'catalog unavailable']) {
  test('C36R1 F03 worker open with ' + change, async () => {
    const opening = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let entries = [profile, workerRole('primary')];
    let readsFail = false;
    let nativeEffort = 'original';
    let opens = 0;
    const {api, invocations, closed, respondErrors} = setup({
      catalog:{
        async list(){
          if (readsFail) throw new Error('catalog unavailable');
          return entries;
        },
        async resolve(){},
        selectReasoning(){return {kind:'selected',selection:{
          mode:'selectable',level:'effort',nativeValue:nativeEffort,selectionSource:'default',
        }};},
      },
      async close(){ if (opens === 2) readsFail = false; },
      async open(){
        if (++opens === 2) {
          opening.resolve();
          await resume.promise;
        }
      },
      respond(i, n){
        if (i.kind === 'delegate') return {dispatchCertainty:'sent', outcome:outcome(i.attemptId), output:'Report'};
        return n === 1 ? final(i, assignment) : final(i);
      },
    });
    try {
      const operation = await api.submit(request());
      await opening.promise;
      if (change === 'grant revoked') entries = [profile, workerRole()];
      if (change === 'profile removed') entries = [workerRole('primary')];
      if (change === 'reasoning changed') nativeEffort = 'changed';
      if (change === 'profile changed') entries = [{...profile, value:{...profile.value, model:'substitute'}}, workerRole('primary')];
      if (change === 'instructions changed') entries = [profile, {
        kind:'role', value:{...workerRole('primary').value, instructions:'Changed after the session opened'},
      }];
      if (change === 'catalog unavailable') readsFail = true;
      resume.resolve();
      const state = await operation.completion;
      assert.equal(invocations.filter(i=>i.kind==='delegate').length, change === 'unchanged' ? 1 : 0);
      assert.equal(state.status, 'finished');
      assert.deepEqual(respondErrors, []);
      const attempt = state.attempts.find(item => item.actionId === worker.actionId);
      assert.equal(attempt.dispatchCertainty, change === 'unchanged' ? 'sent' : 'not_sent');
      assert.ok(closed.includes('session-2'));
    } finally {
      resume.resolve();
      await api.close();
    }
  });
}

test('C36R1 F04 generic context and rendered prompt expose only visible catalog entries', async () => {
  const hidden = {kind:'profile', value:{
    ...profile.value, profileId:'private-profile', model:'private-model',
    reasoning:{mode:'selectable', levels:['private-level'], defaultLevel:'private-level'},
  }};
  const tool = {kind:'tool', value:{id:'private-tool', description:'private-description', resource:'private-resource', effect:'read'}};
  const role = workerRole('primary', hidden.value.profileId);
  const {api, invocations} = setup({
    catalog:{async list(){return [profile, hidden, role, tool];}, async resolve(){},
      preferences:{roleId:role.value.id, skillIds:['private-skill']}},
  });
  try {
    const state = await (await api.submit(request())).completion;
    assert.equal(state.status, 'finished');
    const [i] = invocations;
    const encoded = JSON.stringify(i.context);
    const prompt = renderInvocationPrompt(i,'');
    for (const secret of ['private-profile','private-model','private-level','private-tool','private-description','private-resource','private-skill']) {
      assert.ok(!encoded.includes(secret), secret + ' in Invocation.context');
      assert.ok(!prompt.includes(secret), secret + ' in rendered prompt');
    }
    const host = i.context.find(item=>item.ref==='host:invocation-context').value;
    assert.deepEqual(host.catalogDirectory.roles, [{id:role.value.id, profiles:['primary']}]);
  } finally { await api.close(); }
});

for (const mode of ['live visibility', 'controller grant revoked', 'Stop']) {
  test('C36R1 F11 deferred preparation with ' + mode, async () => {
    const negotiated = Promise.withResolvers();
    const release = Promise.withResolvers();
    const finished = Promise.withResolvers();
    const privateProfile = {kind:'profile',value:{...profile.value,profileId:'conditional'}};
    let visible = true;
    let mainActive = true;
    let calls = 0;
    let projections = 0;
    let sent = 0;
    let late;
    const provider = {
      defersControllerContext:true,
      async describe(){return {providerId:'fixture',maxConcurrency:2,capabilities:{}};},
      async open(){return {sessionId:'fixture-' + ++calls};},
      async cancel(){},
      async close(){},
      async invoke(_session, i) {
        assert.deepEqual(i.context, []);
        if (i.objective === 'Independent operation') {
          i.prepareContext();
          return final(i);
        }
        late = i.prepareContext;
        const page = i.catalogDiscovery.list({limit:1});
        assert.ok(page.nextCursor);
        negotiated.resolve();
        await release.promise;
        try {
          if (mode !== 'live visibility') {
            assert.throws(() => late('catalog_list'));
            return {...final(i), dispatchCertainty:'not_sent',
              outcome:outcome(i.attemptId,{terminal:'failed',diagnostics:[{code:'CANCELLED'}]})};
          }
          assert.deepEqual(i.catalogDiscovery.list({limit:1,cursor:page.nextCursor}),
            {kind:'unavailable',reason:'invalid_cursor'});
          const prepared = late('catalog_list');
          const directory = prepared.find(item=>item.ref==='host:invocation-context').value.catalogDirectory;
          assert.equal(directory.lookup, 'catalog_list');
          assert.equal(directory.counts.profile, 1);
          assert.ok(!JSON.stringify(prepared).includes('conditional'));
          assert.throws(() => late(), /already prepared/);
          sent++;
          return final(i);
        } finally { finished.resolve(); }
      },
    };
    const {api} = setup({
      provider,maxConcurrentInvocations:2,
      catalog:{async list(){return [profile,privateProfile,workerRole('primary','conditional')];},async resolve(){}},
      authority:{reference:'fixture-authority', authorize(_ref,id){
        return (id==='conditional' ? visible : mainActive) ? 'ALLOWED' : 'REVOKED';
      }, authorizeOperationManagement(){return 'ALLOWED';}},
      emit(event){if(event.eventName==='context.host_prepared') projections++;},
    });
    try {
      const first = await api.submit(request());
      await negotiated.promise;
      const second = await api.submit(request({requestId:'independent',text:'Independent operation'}));
      assert.equal((await second.completion).status, 'finished');
      assert.equal(projections, 1);
      visible = false;
      if (mode==='controller grant revoked') mainActive = false;
      if (mode==='Stop') await api.cancel(first.operation.operationId);
      release.resolve();
      await finished.promise;
      await first.completion;
      assert.equal(sent, mode==='live visibility' ? 1 : 0);
      assert.equal(projections, mode==='live visibility' ? 2 : 1);
      assert.throws(() => late(), /closed|abort/i);
    } finally {
      release.resolve();
      await api.close();
    }
  });
}

test('C36R1 F11 a Worker result durably recorded during negotiation belongs to the next snapshot', async () => {
  const secondEntered = Promise.withResolvers();
  const workerRecorded = Promise.withResolvers();
  const report = 'Worker report committed after Controller dispatch';
  const snapshots = [];
  let workerAttempt;
  const provider = {
    defersControllerContext:true,
    async describe(){return {providerId:'fixture',maxConcurrency:2,capabilities:{}};},
    async open(){return {sessionId:'fixture'};},
    async cancel(){},
    async close(){},
    async invoke(_session, i) {
      if (i.kind==='delegate') {
        workerAttempt = i.attemptId;
        await secondEntered.promise;
        return {dispatchCertainty:'sent', outcome:outcome(i.attemptId), output:report};
      }
      if (snapshots.length===1) {
        secondEntered.resolve();
        await workerRecorded.promise;
      }
      const context = i.prepareContext();
      snapshots.push(context);
      if (snapshots.length===1) return final(i, {
        finalAssessment:undefined, additions:[worker], nextController:{continue:true},
      });
      if (snapshots.length===2) return final(i, {finalAssessment:undefined, nextController:{continue:true}});
      return final(i);
    },
  };
  const {api} = setup({
    provider,maxConcurrentInvocations:2,maxInvocations:4,
    committedDiagnostic(event){
      if (event.eventName==='attempt.outcome' && event.attemptId===workerAttempt) workerRecorded.resolve();
    },
    invocationTimeoutMs: 2000,
  });
  try {
    const state = await (await api.submit(request())).completion;
    assert.equal(state.status, 'finished');
    assert.equal(snapshots.length, 3);
    assert.deepEqual(snapshots.map(context => context.filter(item => item.value===report).length), [0,0,1]);
  } finally {
    secondEntered.resolve();
    workerRecorded.resolve();
    await api.close();
  }
});
