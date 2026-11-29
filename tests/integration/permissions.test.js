import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthorityGrant, createPermissionBroker } from '../../src/main/index.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

const choices = { providerRequestId: 'native-1', resource: 'tool:inspect', options: [
  { id: 'allow', kind: 'allow' }, { id: 'reject', kind: 'deny' },
] };

function broker(options = {}) {
  const authority = createAuthorityGrant({ reference: 'grant', origin: 'user', profileIds: ['primary'] });
  let i = 0;
  const permissions = createPermissionBroker({ authority, ids: { newId: () => 'request-' + ++i }, ...options });
  return { authority, permissions };
}

test('a standing decision avoids a second prompt and a missing UI does not allow an action', async () => {
  const signal = new AbortController();
  const { permissions } = broker({
    standing: [{ profileId: 'primary', resource: choices.resource, optionId: 'allow', kind: 'allow' }],
  });
  const bound = permissions.bind({ attemptId: 'attempt', authorityRef: 'grant', profileId: 'primary', signal: signal.signal });
  assert.deepEqual(await bound.request(choices), { kind: 'selected', option: 'allow' });
  assert.deepEqual(await bound.request({ ...choices, providerRequestId: 'other', resource: 'tool:other' }), { kind: 'unavailable' });
  bound.close();
  assert.deepEqual(await bound.request(choices), { kind: 'cancelled' });
});

test('permission reply must match the live attempt, native request and option', async () => {
  const waiting = Promise.withResolvers();
  const { authority, permissions } = broker({ onRequest: waiting.resolve });
  const { api, events } = setup({ authority, permissions, async respond(invocation) {
    const original = invocation.permissions.request(choices);
    const duplicate = invocation.permissions.request(choices);
    assert.deepEqual(await original, { kind: 'selected', option: 'reject' });
    assert.deepEqual(await duplicate, { kind: 'selected', option: 'reject' });
    return final(invocation);
  } });
  const submission = await api.submit(request());
  const { requestId, attemptId, providerRequestId } = await waiting.promise;
  const reply = { requestId, attemptId, providerRequestId, optionId: 'reject' };
  assert.equal(permissions.respond({ ...reply, attemptId: 'other' }).kind, 'rejected');
  assert.equal(permissions.respond({ ...reply, optionId: 'invented' }).code, 'UNKNOWN_PERMISSION_OPTION');
  assert.equal(permissions.respond(reply).kind, 'accepted');
  assert.equal(permissions.respond(reply).kind, 'rejected');
  assert.equal((await submission.completion).status, 'finished');
  assert.deepEqual(events.filter(event => event.eventName.startsWith('permission.')).map(event => [event.eventName, event.attemptId]), [
    ['permission.requested', attemptId], ['permission.resolved', attemptId],
  ]);
  assert.ok(!JSON.stringify(events).includes(choices.resource));
});

test('cancellation expires a pending permission before a late approval can be used', async () => {
  const waiting = Promise.withResolvers();
  const { authority, permissions } = broker({ onRequest: waiting.resolve });
  const { api } = setup({ authority, permissions, async respond(invocation) {
    assert.deepEqual(await invocation.permissions.request(choices), { kind: 'cancelled' });
    return final(invocation);
  } });
  const submission = await api.submit(request());
  const { requestId, attemptId, providerRequestId } = await waiting.promise;
  await api.cancel(submission.operation.operationId);
  assert.equal(permissions.respond({ requestId, attemptId, providerRequestId, optionId: 'allow' }).kind, 'rejected');
  assert.equal((await submission.completion).status, 'cancelled');
});


test('C25-R PR11–13 compact permission identity preserves pending and settled sameRecord semantics',async()=>{
  let prompted=0;
  let entry;
  const {permissions}=broker({onRequest(request){prompted++;entry=request;}});
  const stop=new AbortController();
  const bound=permissions.bind({attemptId:'attempt',authorityRef:'grant',profileId:'primary',signal:stop.signal});
  const details={nested:{z:'界\\\ud800',a:[false,0,'']},absent:undefined};
  const action={source:'provider_reported',details,locations:[{path:'/test',line:undefined}]};
  const original=bound.request({...choices,action});
  const equivalent={action:{locations:[{path:'/test'}],details:{nested:{a:[false,0,''],z:'界\\\ud800'}},source:'provider_reported'},...choices};
  const duplicate=bound.request(equivalent);
  assert.equal(prompted,1);
  assert.ok(Object.isFrozen(entry.action.details.nested.a));
  details.nested.a[0]=true;
  assert.equal(entry.action.details.nested.a[0],false);
  assert.equal((await bound.request({...equivalent,action:{...equivalent.action,details:{nested:{a:[true,0,''],z:'界\\\ud800'}}}})).kind,'invalid');
  const reply={requestId:entry.requestId,attemptId:entry.attemptId,providerRequestId:entry.providerRequestId,optionId:'reject'};
  assert.equal(permissions.respond(reply).kind,'accepted');
  assert.deepEqual(await original,{kind:'selected',option:'reject'});
  assert.deepEqual(await duplicate,{kind:'selected',option:'reject'});
  assert.deepEqual(await bound.request(equivalent),{kind:'selected',option:'reject'});
  assert.equal(prompted,1);
  // Lone surrogate must not alias a replacement character. Arrays, optional
  // undefined, primitives and option order are part of existing equality.
  for(const changed of [
    {...equivalent,action:{...equivalent.action,details:{nested:{a:[false,0,''],z:'界\\\ufffd'}}}},
    {...equivalent,action:{...equivalent.action,details:{nested:{a:{0:false,1:0,2:''},z:'界\\\ud800'}}}},
    {...equivalent,options:[...choices.options].reverse()},
  ])assert.deepEqual(await bound.request(changed),{kind:'invalid'});
  const next=bound.request({...equivalent,providerRequestId:'next'});
  stop.abort();
  assert.deepEqual(await next,{kind:'cancelled'});
  assert.deepEqual(await bound.request(equivalent),{kind:'cancelled'});
  assert.equal(permissions.respond(reply).kind,'rejected');
});

test('C25-R legacy string details preserve exact string equality and earlier decision',async()=>{
  let prompts=0;
  const {permissions}=broker({async handleRequest(){prompts++;return {kind:'selected',option:'reject'};}});
  const bound=permissions.bind({attemptId:'attempt',authorityRef:'grant',profileId:'primary',signal:new AbortController().signal});
  try{
    const original={...choices,action:{source:'provider_reported',details:'{"a":1,"b":2}'}};
    assert.deepEqual(await bound.request(original),{kind:'selected',option:'reject'});
    assert.deepEqual(await bound.request({...original,action:{details:original.action.details,source:'provider_reported'}}),{kind:'selected',option:'reject'});
    assert.deepEqual(await bound.request({...original,action:{...original.action,details:'{"b":2,"a":1}'}}),{kind:'invalid'});
    assert.equal(prompts,1);
  }finally{bound.close();}
});


test('C25-R non-fingerprintable legacy request preserves exact redelivery, never guesses an approval',async()=>{
  let prompted=0;
  const {permissions}=broker({async handleRequest(){prompted++;return {kind:'selected',option:'reject'};}});
  const bound=permissions.bind({attemptId:'attempt',authorityRef:'grant',profileId:'primary',signal:new AbortController().signal});
  try{
    // An unsupported legacy extra value cannot be compacted by the JSON
    // fingerprint. The old sameRecord path retains exact comparison.
    const original={...choices,action:{source:'provider_reported',details:'legacy',extra:1n}};
    assert.deepEqual(await bound.request(original),{kind:'selected',option:'reject'});
    assert.deepEqual(await bound.request({...original,action:{...original.action}}),{kind:'selected',option:'reject'});
    assert.deepEqual(await bound.request({...original,action:{...original.action,extra:2n}}),{kind:'invalid'});
    const cycle={};cycle.self=cycle;
    assert.deepEqual(await bound.request({...original,providerRequestId:'invalid',action:{source:'provider_reported',details:cycle}}),{kind:'invalid'});
    assert.equal(prompted,1);
  }finally{bound.close();}
});


test('C25-R2 OJ05–09 deeply owned JSON preserves exact identity, safe data fields and redelivery',async()=>{
  let prompted=0,entry;
  const {authority,permissions}=broker({onRequest(request){prompted++;entry=request;}});
  const stop=new AbortController();
  const bound=permissions.bind({attemptId:'attempt',authorityRef:'grant',profileId:'primary',signal:stop.signal});
  function make(reverse=false){
    const leaf=JSON.parse(reverse?'{"constructor":"\\ud800","__proto__":{"opaque":false},"n":null,"zero":0,"empty":""}':
      '{"empty":"","zero":0,"n":null,"__proto__":{"opaque":false},"constructor":"\\ud800"}');
    let node=leaf;
    for(let i=0;i<3500;i++)node=i%2?[node]:{未知:node};
    return {details:{rawInput:node,optional:undefined},leaf};
  }
  function leafOf(details){
    let node=details.rawInput;
    for(let i=3499;i>=0;i--){
      assert.equal(Object.isFrozen(node),true);
      node=i%2?node[0]:node.未知;
    }
    assert.equal(Object.isFrozen(node),true);
    return node;
  }
  const first=make(),equivalent=make(true),changed=make();
  changed.leaf.zero=false;
  const input=d=>({...choices,action:{source:'provider_reported',details:d}});
  try{
    const pending=bound.request(input(first.details));
    const repeated=bound.request(input(equivalent.details));
    assert.equal(prompted,1);
    first.leaf.zero=99;
    const leaf=leafOf(entry.action.details);
    assert.equal(leaf.zero,0);
    assert.equal(leaf.constructor,'\ud800');
    assert.equal(Object.hasOwn(leaf,'__proto__'),true);
    assert.equal(leaf.__proto__.opaque,false);
    assert.equal(Object.getPrototypeOf(leaf),Object.prototype);
    assert.equal(Object.hasOwn(entry.action.details,'optional'),false);
    assert.equal((await bound.request(input(changed.details))).kind,'invalid');
    const reply={requestId:entry.requestId,attemptId:entry.attemptId,providerRequestId:entry.providerRequestId,optionId:'reject'};
    assert.equal(permissions.respond(reply).kind,'accepted');
    assert.deepEqual(await pending,{kind:'selected',option:'reject'});
    assert.deepEqual(await repeated,{kind:'selected',option:'reject'});
    assert.deepEqual(await bound.request(input(equivalent.details)),{kind:'selected',option:'reject'});
    assert.equal((await bound.request(input(changed.details))).kind,'invalid');
    let hooks=0;
    const accessor={get opaque(){hooks++;return 1;}},toJSON={toJSON(){hooks++;return 1;}};
    const cycle={};cycle.self=cycle;
    const array=[];Object.defineProperty(array,'0',{get(){hooks++;return 1;},enumerable:true});
    for(const invalid of [accessor,toJSON,cycle,array,new Date(),{value:NaN},{value:1n},{value:[undefined]}]){
      assert.deepEqual(await bound.request(input({rawInput:invalid})),{kind:'invalid'});
      assert.deepEqual(await bound.request({...input({rawInput:invalid}),providerRequestId:'invalid'}),{kind:'invalid'});
    }
    assert.equal(hooks,0);assert.equal(prompted,1);
    stop.abort();
    assert.deepEqual(await bound.request(input(equivalent.details)),{kind:'cancelled'});
    assert.equal(permissions.respond(reply).kind,'rejected');
  }finally{bound.close();}
});
