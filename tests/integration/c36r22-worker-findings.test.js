import assert from 'node:assert/strict';
import {test} from 'node:test';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {setup,final} from '../fixtures/application.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {outcome,request} from '../fixtures/core.js';

const note=(findingId,extra={})=>({findingId,author:'primary',subject:'fixture',claim:findingId,supports:[],uncertainties:[],...extra});
const ids=items=>(items??[]).map(item=>item.findingId);
const cursor=inv=>inv.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;

// The fictional provider owns every fixture value. Only their membership in
// the exact delegated Action varies; admission never needs an artifact read.
for(const timing of ['ordinary','commit retry','late'])for(const relation of ['authorized','supports','supersedes','unacknowledged','unavailable','unselected user','selected user']){
  test('C36R22 Worker result relation scope: '+timing+' / '+relation,{timeout:10000},()=>withOwnedRun('C36R22-worker-scope',async directory=>{
    const authorized=relation==='authorized'||relation==='selected user';
    const disk=createOperationStateStore(directory);
    await disk.open();
    const ready=Promise.withResolvers(),reply=Promise.withResolvers(),grace=Promise.withResolvers(),detach=Promise.withResolvers(),late=Promise.withResolvers(),lateSample=Promise.withResolvers();
    let turn=0,held=false,workerId,obs,ordinaryObs,lateObs,attemptWrites=0,artifactReads=0;
    const fx=setup({store:{...disk,async commit(id,revision,state,...rest){
      const event=state.events.at(-1);
      const worker=event?.kind==='attempt.outcome'&&event.outcome.attemptId===workerId;
      if(worker&&!event.late&&++attemptWrites===1&&timing==='commit retry')return {kind:'conflict'};
      const result=await disk.commit(id,revision,state,...rest);
      if(result.kind==='committed'&&relation==='unacknowledged'&&event?.kind==='findings.published'&&event.attemptId===workerId)
        return {kind:'unavailable'}; // Visible rename, no ACK to this invocation.
      if(worker&&event.late&&result.kind==='committed'){
        if(event.observations?.some(body=>body.providerRef==='after-stop'))lateSample.resolve();
        if(event.outcome.terminal==='completed')late.resolve();
      }
      return result;
    },async readArtifact(...args){artifactReads++;return disk.readArtifact(...args);}},
    invocationTimeoutMs:null,maxInvocations:4,maxConcurrentInvocations:2,
    schedule(ms,cb){if(held&&ms===2000)grace.resolve(cb);return()=>{};},
    close(){if(held)return detach.promise;},
    async respond(inv,_count,observe){
      if(inv.kind==='controller'){
        if(++turn>1)return final(inv,{contextCursor:cursor(inv)});
        assert.equal((await inv.publishFindings({findings:['inline','retrievable','unselected'].map(id=>note(id))})).kind,'committed');
        return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,additions:[{kind:'delegate',actionId:'worker',profileId:'primary',
          roleId:'fixture-worker',objective:'Fixture',expectedResult:'Report',contextRefs:['finding:inline'],accessibleRefs:['finding:retrievable',...(relation==='selected user'?['request-1']:[])],dependsOn:[]}],
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
      }
      workerId=inv.attemptId;
      obs=observe({ref:'reading',kind:'provider_tool',sourceId:'worker',completeness:'complete',value:'fixture'});
      ordinaryObs=observe({ref:'ordinary-only',kind:'provider_tool',sourceId:'worker',completeness:'complete',value:'fixture'});
      const own={findings:[note('own',{supports:['reading']})]};
      assert.equal((await inv.publishFindings(own)).kind,relation==='unacknowledged'?'uncertain':'committed');
      assert.equal((await inv.publishFindings(own)).kind,relation==='unacknowledged'?'uncertain':'previously_committed');
      const first=note('evidence',{supports:['finding:inline','finding:retrievable','finding:own','reading','ordinary-only'],supersedes:'finding:retrievable'});
      const second=note('revision',{supports:['finding:evidence'],supersedes:'finding:evidence'});
      if(relation==='unavailable'){
        assert.ok(observe({ref:'descriptor',kind:'provider_tool',sourceId:'worker',completeness:'unavailable'}));
        second.supports=['descriptor'];
      }
      if(relation==='unselected user'||relation==='selected user')second.supports=['request-1'];
      if(relation==='supports')second.supports=['finding:unselected'];
      if(relation==='supersedes')second.supersedes='finding:unselected';
      if(timing==='late'){
        held=true;ready.resolve();await reply.promise;
        // First flush an observation-only late receipt independently. The final
        // reply then uses both the ordinary capture and that drained callback.
        lateObs=observe({ref:'after-stop',kind:'provider_tool',sourceId:'worker',completeness:'complete',value:'fixture'});
        assert.ok(lateObs);await lateSample.promise;first.supports.push(lateObs);
      }
      return {outcome:outcome(workerId),dispatchCertainty:'sent',output:'Recorded result',findings:[first,second]};
    }});
    try{
      const run=await fx.api.submit(request());
      if(timing==='late'){
        await ready.promise;await fx.api.cancel(run.operation.operationId);(await grace.promise)();
        assert.equal((await run.completion).status,'cancelled');reply.resolve();await late.promise;detach.resolve();
      }else assert.equal((await run.completion).status,'finished');
      await fx.api.close();await disk.close();
      const reader=createOperationStateStore(directory);await reader.open();
      try{
        const saved=await reader.load(run.operation.operationId);
        assert.deepEqual(fx.respondErrors,[]);
        const receipt=saved.events.find(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===workerId&&
          event.outcome.terminal==='completed'&&Boolean(event.late)===(timing==='late'));
        if(timing==='late'){
          const primary=saved.events.find(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===workerId&&!event.late);
          assert.ok(primary?.observations?.some(body=>body.ref===ordinaryObs));
          assert.ok(!primary.observations.some(body=>body.ref===lateObs));
          const prefix=saved.events.slice(0,saved.events.indexOf(receipt));
          assert.ok(prefix.some(event=>event.late&&event.observations?.some(body=>body.ref===lateObs)));
        }
        assert.ok(receipt);
        assert.equal(receipt.outcome.terminal,'completed');
        assert.deepEqual(ids(receipt.findings),authorized?['evidence','revision']:[]);
        if(authorized){
          assert.deepEqual(receipt.findings[0].supports,['finding:inline','finding:retrievable','finding:own',obs,ordinaryObs,...(lateObs?[lateObs]:[])]);
          if(timing==='ordinary'){
            // An older writer's existing record is historical evidence, not a
            // new grant. No migration or retroactive admission on snapshot read.
            const legacy=JSON.parse(encodeSnapshot(saved));
            const ordinary=legacy.events.find(event=>event.eventId===receipt.eventId);
            ordinary.findings[1].supersedes='finding:unselected';
            assert.equal(decodeSnapshot(JSON.stringify(legacy)).kind,'accepted');
          }
        }
        assert.equal(saved.events.filter(event=>event.kind==='findings.published'&&event.attemptId===workerId).length,1);
        assert.equal(fx.events.some(event=>event.eventName==='worker.findings_invalid_proposal'),!authorized);
        assert.equal(artifactReads,0);
        if(timing==='commit retry')assert.equal(attemptWrites,2);
      }finally{await reader.close();}
    }finally{reply.resolve();detach.resolve();await fx.api.close();await disk.close();}
  }));
}
