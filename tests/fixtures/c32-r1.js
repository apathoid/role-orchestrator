import assert from 'node:assert/strict';
import {setup,final} from './application.js';
import {outcome,request} from './core.js';
import {createAuthorityGrant} from '../../src/main/index.js';
import {workerRequestHash} from '../../src/application/worker-request-identity.js';

// Real admitted Actions, normal ProviderResult and reducer commits. The
// publication is held until the other Action is waiting at the named boundary.
export async function lateFindingFixture(version={setup,final},boundary='open',budget=65536,ownLive=true){
  const entered=Promise.withResolvers(),committed=Promise.withResolvers();
  const invocations=[],errors=[];
  const primary={profileId:'primary',providerId:'fixture',model:'fake'};
  const reader={...primary,profileId:'reader'};
  const role={kind:'role',value:{id:'literal',preferredProfiles:['reader'],instructions:'author (your profileId),\nSet the assessment author to your profileId. 🧪'}};
  const sourceRole={kind:'role',value:{id:'source',preferredProfiles:['primary'],instructions:'Produce evidence.'}};
  const skill={kind:'skill',value:{id:'checks',instructions:'Literal skill 🧪'}};
  const claim={findingId:'late',author:'primary',claim:'Reusable knowledge '+ 'x'.repeat(3000),subject:'fixture',
    supports:['request-1'],uncertainties:['May change']};
  // C36.4 requires a new Finding's historical supports to be selected by
  // the source Action. Inline selection works on both archived and current
  // versions of the comparison fixture. The original assertions exercise the late
  // availability of that Finding to a different, waiting Worker.
  const actions=[
    {actionId:'source',kind:'delegate',profileId:'primary',roleId:'source',objective:'Source',expectedResult:'ordinary report',contextRefs:['request-1'],dependsOn:[]},
    {actionId:'reader',kind:'delegate',profileId:'reader',objective:'Read',expectedResult:'ordinary report',
      roleId:'literal',skills:['checks'],contextRefs:['finding:late','finding:missing'],dependsOn:[]},
  ];
  let sourceId,turns=0,before,atDispatch;
  const provider={
    async describe(){return {providerId:'fixture',maxConcurrency:boundary==='reserve'?1:2,capabilities:{}};},
    async open(profile,signal){
      if(profile.profileId==='reader'&&boundary==='open'){
        before=await fx.api.inspect(operationId);
        entered.resolve();
        await committed.promise;
        signal.throwIfAborted();
      }
      return {sessionId:profile.profileId};
    },
    async close(){},async cancel(){},
    async invoke(session,inv){
      invocations.push(inv);
      try{
        if(inv.kind==='controller'){
          operationId=inv.operationId;
          const cursor=inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
          if(++turns===1)return version.final(inv,{contextCursor:cursor,finalAssessment:undefined,additions:actions,
            waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
          if (budget !== 1) {
            assert.ok(inv.context.some(i=>i.value==='Source report'));
            assert.ok(inv.context.some(i=>i.value==='Reader report'));
          }
          return version.final(inv,{contextCursor:cursor});
        }
        if(inv.actionId==='source'){
          sourceId=inv.attemptId;
          await entered.promise;
          before??=await fx.api.inspect(inv.operationId);
          return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Source report',
            findings:[claim,{...claim,findingId:'unselected',claim:'Private other claim'}]};
        }
        atDispatch=await fx.api.inspect(inv.operationId);
        assert.equal(inv.profile.profileId,'reader');
        assert.ok(inv.instructions.includes(role.value.instructions));
        assert.deepEqual(inv.skillInstructions,[{id:'checks',status:'complete',instructions:skill.value.instructions}]);
        if(ownLive)assert.equal(inv.evidenceAccess.list().total,0);
        else assert.equal(inv.evidenceAccess,undefined);
        assert.equal(inv.preflightIntent,undefined);
        assert.ok(!inv.context.some(i=>i.ref==='finding:unselected'));
        assert.deepEqual(inv.contextAccess.list().items.map(i=>i.ref),['finding:late']);
        assert.deepEqual(await inv.contextAccess.fetch('finding:unselected'),{kind:'unavailable',reason:'denied'});
        const fetched=await inv.contextAccess.fetch('finding:late');
        assert.equal(fetched.kind,'available');
        assert.deepEqual(fetched.item.value,{...claim,supersedes:undefined});
        const item=inv.context.find(i=>i.ref==='finding:late');
        if(budget===65536){
          assert.equal(item?.completeness,'complete');
          assert.equal(item.value.claim,claim.claim);
          assert.equal(inv.context.find(i=>i.ref==='finding:missing')?.unavailableReason,'missing');
        }else if(budget===1024){
          assert.equal(item?.completeness,'truncated');
          assert.ok(item.excerpt);
        }else assert.ok(!item||item.completeness==='unavailable');
        return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Reader report'};
      }catch(error){errors.push(error);throw error;}
    },
  };
  let operationId;
  const fx=version.setup({profile:primary,provider,
    authority:createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary','reader']}),
    extraCatalog:[{kind:'profile',value:reader},sourceRole,role,skill],
    maxConcurrentInvocations:boundary==='reserve'?1:2,maxInvocations:4,
    context:{handoffMaxBytes:budget,fetchMaxBytes:65536},
    emit(event){
      if(boundary==='reserve'&&event.eventName==='action.deferred'&&event.actionId==='reader')entered.resolve();
      if(event.eventName==='attempt.outcome'&&event.attemptId===sourceId)committed.resolve();
    }});
  try{
    const task=await fx.api.submit(request());
    operationId=task.operation.operationId;
    const state=await task.completion;
    assert.deepEqual(errors,[]);
    assert.equal(state.status,'finished');
    assert.equal(turns,2);
    if (budget === 1) {
      const workers = state.attempts.filter(attempt => attempt.attemptId !== attempt.actionId);
      assert.equal(workers.length, 2);
      for (const worker of workers) {
        assert.equal(worker.dispatchCertainty, 'not_sent');
        assert.equal(worker.outcome.effect, 'none');
        assert.equal(worker.outcome.diagnostics[0].code, 'RESOURCE_LIMIT');
      }
      return {invocations:invocations.length};
    }
    assert.equal(invocations.length,4);
    assert.ok(before&&!before.events.some(e=>e.findings?.some(f=>f.findingId==='late')));
    assert.ok(atDispatch.events.some(e=>e.findings?.some(f=>f.findingId==='late')));
    const inv=invocations.find(i=>i.actionId==='reader');
    const accepted=state.events.flatMap(e=>e.admissions??[]).find(a=>a.kind==='accepted'&&a.action.actionId==='reader').action;
    const hash=workerRequestHash({handoff:inv,action:accepted,context:inv.context,instructions:inv.instructions,
      skillInstructions:inv.skillInstructions??[],attachments:inv.attachments,requiredCapabilities:inv.requiredCapabilities??[],approvalMode:inv.approvalMode});
    const route=state.attempts.find(a=>a.attemptId===inv.attemptId).route;
    assert.equal(route.requestHash,hash);
    assert.notEqual(workerRequestHash({handoff:inv,action:accepted,context:inv.context,instructions:[...inv.instructions,'changed'],
      skillInstructions:inv.skillInstructions??[],attachments:inv.attachments,requiredCapabilities:inv.requiredCapabilities??[],approvalMode:inv.approvalMode}),hash);
    return {instructions:inv.instructions,context:inv.context,hash,invocations:invocations.length,
      beforeRevision:before.revision,dispatchRevision:atDispatch.revision};
  }finally{entered.resolve();committed.resolve();await fx.api.close();}
}
