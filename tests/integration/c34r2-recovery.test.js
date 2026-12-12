import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request,outcome} from '../fixtures/core.js';
import {resolveOutcome} from '../../src/core/operation.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';

function interruptedStore(){
  const states=new Map();
  let failWaiting=true;
  return {async open(){},async close(){},async list(){return structuredClone([...states.values()]);},
    async load(id){return structuredClone(states.get(id));},
    async commit(id,revision,next){
      if((states.get(id)?.revision??null)!==revision)return {kind:'conflict'};
      if(failWaiting&&next.events.at(-1)?.kind==='operation.waiting'){failWaiting=false;return {kind:'unavailable'};}
      states.set(id,structuredClone(next));return {kind:'committed'};
    }};
}

for(const mode of ['question','technical'])test('C34R2 missing '+mode+' waiting transition recovers without new inference',async()=>{
  const store=interruptedStore();
  const fx=setup({store,maxInvocations:4,respond(inv,count){
    if(count!==1)return final(inv);
    if(mode==='question')return final(inv,{finalAssessment:undefined,clarification:{question:'Exact accepted question?'}});
    return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId,{terminal:'failed',effect:'possible',diagnostics:[{code:'PROVIDER_DISCONNECTED'}]})};
  }});
  try{
    const running=await fx.api.submit(request());
    await assert.rejects(running.completion);
    const before=await store.load(running.operation.operationId);
    assert.equal(before.status,'active');
    assert.equal(before.attempts.length,1);
    assert.equal(before.attempts[0].status,'terminal');
    const restored=await(await fx.api.resume(before.operationId)).completion;
    assert.equal(restored.status,'waiting');
    assert.equal(restored.waiting.kind,mode);
    assert.equal(fx.invocations.length,1);
    assert.deepEqual(restored.events.slice(0,before.events.length),before.events);
    if(mode==='question')assert.equal(restored.waiting.question,'Exact accepted question?');
    else{
      assert.equal(restored.waiting.reason.attemptId,before.attempts[0].attemptId);
      assert.equal(restored.waiting.reason.effect,'possible');
    }
    assert.equal(decodeSnapshot(encodeSnapshot(restored)).kind,'accepted');
    assert.deepEqual(fx.respondErrors,[]);
  }finally{await fx.api.close();}
});

test('C34R2 status lookup cannot overwrite confirmed effect with none',()=>{
  const prior={status:'terminal',attemptId:'a',actionId:'worker',generation:0,reservedAt:0,endedAt:1,
    dispatchCertainty:'sent',outcome:outcome('a',{terminal:'unknown',effect:'confirmed'})};
  const incoming={kind:'attempt.outcome',statusLookup:true,dispatchCertainty:'sent',
    outcome:outcome('a',{effect:'none'}),operationId:'op',eventId:'lookup',receivedAt:2};
  assert.equal(resolveOutcome(prior,incoming),undefined);
});

test('C34R2 status resolution fills terminal certainty but preserves confirmed effect, usage and outputs',()=>{
  const prior={status:'terminal',attemptId:'a',actionId:'worker',generation:0,reservedAt:0,endedAt:1,
    dispatchCertainty:'sent',outcome:outcome('a',{terminal:'unknown',effect:'confirmed',
      usage:{inputTokens:17,outputTokens:null,cost:null},outputRefs:[{ref:'earlier',kind:'output',source:'model_claim'}]})};
  const incoming={kind:'attempt.outcome',statusLookup:true,dispatchCertainty:'sent',
    outcome:outcome('a',{effect:'unknown',usage:{inputTokens:null,outputTokens:4,cost:null}}),
    operationId:'op',eventId:'lookup',receivedAt:2};
  const resolved=resolveOutcome(prior,incoming);
  assert.equal(resolved.outcome.terminal,'completed');
  assert.equal(resolved.outcome.effect,'confirmed');
  assert.equal(resolved.outcome.usage.inputTokens,17);
  assert.equal(resolved.outcome.usage.outputTokens,4);
  assert.deepEqual(resolved.outcome.outputRefs,prior.outcome.outputRefs);
});
