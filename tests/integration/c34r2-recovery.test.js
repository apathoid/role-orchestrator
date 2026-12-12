import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request,outcome} from '../fixtures/core.js';
import {applyEvent,createOperation,noEffectRetryAllowed,resolveOutcome} from '../../src/core/operation.js';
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


const action=(id,extra={})=>({kind:'delegate',actionId:id,profileId:'primary',objective:id,expectedResult:'report',contextRefs:[],dependsOn:[],...extra});
const cursor=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
const propose=(inv,...actions)=>final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,additions:actions,
  waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});

test('C34R2 conflicting actual provider status lookup cannot authorize replay; independent work proceeds',async()=>{
  let original,turn=0,lookups=0;
  const effects=[];
  const fx=setup({maxInvocations:8,maxConcurrentInvocations:2,
    capabilities:{'attempt.status':{support:'supported',source:'negotiated'}},
    async lookupStatus({attemptId}){
      assert.equal(attemptId,original);lookups++;
      return {outcome:outcome(attemptId,{effect:'none'}),dispatchCertainty:'sent'};
    },
    respond(inv){
      if(inv.kind==='delegate'){
        if(inv.actionId==='original'){
          original=inv.attemptId;effects.push('original');
          return {outcome:outcome(original,{terminal:'unknown',effect:'confirmed'}),dispatchCertainty:'sent'};
        }
        effects.push(inv.actionId);
        return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
      }
      if(++turn===1)return propose(inv,action('original'));
      if(turn===2)return final(inv,{contextCursor:cursor(inv),finalAssessment:undefined,clarification:{question:'Continue?'}});
      if(turn===3)return propose(inv,action('retry',{retryOf:original,retryBasis:'no_effect'}),action('independent'));
      return final(inv,{contextCursor:cursor(inv)});
    }});
  try{
    const waiting=await(await fx.api.submit(request())).completion;
    assert.equal(waiting.waiting.kind,'question');
    const saved=await(await fx.api.resume(waiting.operationId,{requestId:'answer',questionId:waiting.waiting.questionId,text:'yes'})).completion;
    assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(lookups,1);assert.deepEqual(effects,['original','independent']);
    const prior=saved.attempts.find(a=>a.attemptId===original);
    assert.equal(prior.outcome.effect,'confirmed');
    const status=saved.events.find(e=>e.kind==='attempt.outcome'&&e.statusLookup);
    assert.equal(status.outcome.effect,'none');
    assert.equal(saved.attempts.find(a=>a.actionId==='retry').outcome.diagnostics[0].code,'RETRY_NOT_AUTHORIZED');
    assert.ok(fx.events.some(e=>e.eventName==='attempt.outcome_discrepancy'&&e.attemptId===original));
    assert.equal(decodeSnapshot(encodeSnapshot(saved)).kind,'accepted');
  }finally{await fx.api.close();}
});

test('C34R2 historical non-late replacement remains readable but cannot provide unsafe retry authority',()=>{
  let state=createOperation('op',request(),'auth',{maxInvocations:3,maxConcurrentInvocations:1});
  let n=0;
  const apply=data=>{
    const result=applyEvent(state,{...data,operationId:'op',eventId:'e'+ ++n,receivedAt:n});
    assert.equal(result.kind,'applied');state=result.state;
  };
  apply({kind:'attempt.reserved',attemptId:'a',actionId:'a'});
  apply({kind:'attempt.dispatched',attemptId:'a'});
  apply({kind:'attempt.outcome',outcome:outcome('a',{terminal:'unknown',effect:'confirmed'}),dispatchCertainty:'sent'});
  apply({kind:'attempt.outcome',outcome:outcome('a',{effect:'none'}),dispatchCertainty:'sent'});
  assert.equal(state.attempts[0].outcome.effect,'none');
  assert.equal(noEffectRetryAllowed(state,'a'),false);
  assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
});

test('C34R2 authoritative none with conflicting confirmed report cannot authorize retry after reopen',()=>{
  let state=createOperation('op',request(),'auth',{maxInvocations:3,maxConcurrentInvocations:1});
  let n=0;
  const apply=data=>{
    const result=applyEvent(state,{...data,operationId:'op',eventId:'e'+ ++n,receivedAt:n});
    assert.equal(result.kind,'applied');state=result.state;return result;
  };
  apply({kind:'attempt.reserved',attemptId:'a',actionId:'a'});
  apply({kind:'attempt.dispatched',attemptId:'a'});
  apply({kind:'attempt.outcome',outcome:outcome('a'),dispatchCertainty:'sent'});
  assert.equal(noEffectRetryAllowed(state,'a'),true);
  const conflict=apply({kind:'attempt.outcome',outcome:outcome('a',{effect:'confirmed'}),dispatchCertainty:'sent',late:true});
  assert.equal(conflict.diagnostic.eventName,'attempt.outcome_discrepancy');
  assert.equal(state.attempts[0].outcome.effect,'none');
  const reopened=decodeSnapshot(encodeSnapshot(state));
  assert.equal(reopened.kind,'accepted');assert.equal(noEffectRetryAllowed(reopened.value,'a'),false);
});
