import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createOperation} from '../../src/core/operation.js';
import {request} from '../fixtures/core.js';
import {bindContextAccess} from '../../src/application/context-access.js';
import {runActionRound} from '../../src/application/action-round.js';

const limits={maxInvocations:8,maxConcurrentInvocations:3};
const target=()=>createOperation('target',request(),'fixture-authority',limits);
const action=(id,dependsOn=[])=>({kind:'delegate',actionId:id,profileId:'primary',objective:id,expectedResult:'result',contextRefs:[],dependsOn:dependsOn.map(actionId=>({actionId,kind:'after_terminal'}))});

for(const mode of ['failure','revoked','closed'])test('C34R3 F09 rejected shared snapshot load: '+mode,async()=>{
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let active=true,allowed=true;
  const port=bindContextAccess({state:target(),store:{async load(){entered.resolve();await release.promise;throw Error('fixture I/O failure');}},
    maxBytes:65536,profileId:'primary',attemptId:'test',allowShare:()=>allowed,isActive:()=>active,
    newId:()=> 'unused',now:()=>100,receive(){}});
  const pending=port.fetch('source-ref','source');
  await entered.promise;
  if(mode==='revoked')allowed=false;
  if(mode==='closed')active=false;
  release.resolve();
  assert.deepEqual(await pending,{kind:'unavailable',reason:mode==='failure'?'payload':mode==='revoked'?'denied':'closed'});
});

test('C34R3 F09 absent authorized snapshot remains missing, denied source is not loaded',async()=>{
  let reads=0,allowed=true;
  const port=bindContextAccess({state:target(),store:{async load(){reads++;return undefined;}},
    maxBytes:65536,profileId:'primary',attemptId:'test',allowShare:()=>allowed,isActive:()=>true,
    newId:()=> 'unused',now:()=>100,receive(){}});
  assert.deepEqual(await port.fetch('source-ref','source'),{kind:'unavailable',reason:'missing'});
  allowed=false;
  assert.deepEqual(await port.fetch('source-ref','source'),{kind:'unavailable',reason:'denied'});
  assert.equal(reads,1);
});

for(const independentlySelected of [false,true])test('C34R3 F08 withdrawal during dependency traversal, independently selected C='+independentlySelected,async()=>{
  const a=action('A',['B','C']),b=action('B'),c=action('C');
  const pending=new Map(),entered=Promise.withResolvers(),release=Promise.withResolvers();
  const calls=[];
  const running=runActionRound([a,...(independentlySelected?[c]:[])],[],new Map([a,b,c].map(x=>[x.actionId,x])),target(),
    async (item,signal)=>{
      calls.push(item.actionId);
      if(item.actionId==='B'){entered.resolve();await release.promise;}
      return !signal.aborted;
    },async()=>false,pending,'all_requested',false);
  try{
    await entered.promise;
    pending.get('A').stop.abort('superseded');
    release.resolve();
    await running;
    assert.deepEqual(calls.sort(),independentlySelected?['B','C']:['B']);
  }finally{release.resolve();await running;}
});

test('C34R3 F08 cancelled consumer does not retry an earlier shared false predecessor after its task disappears',async()=>{
  const a=action('A',['B']),b=action('B'),gate=Promise.withResolvers();
  const calls=[],pending=new Map([['B',{stop:new AbortController(),completion:gate.promise}]]);
  // Capture an existing predecessor, then let its old runtime task disappear.
  const running=runActionRound([a],[],new Map([a,b].map(x=>[x.actionId,x])),target(),
    async item=>{calls.push(item.actionId);return true;},async()=>false,pending,'all_requested',false);
  await Promise.resolve();
  pending.get('A').stop.abort();
  pending.delete('B');gate.resolve(false);
  await running;
  assert.deepEqual(calls,[]);
});
