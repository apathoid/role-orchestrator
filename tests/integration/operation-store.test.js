import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createOperationStateStore, operationDirectory, readInitialOperationId } from '../../src/adapters/state/operation-store.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { setup, final } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { snapshotFiles } from '../fixtures/state-layout.js';

test('C30 A180-A185 scoped ownership, continuation identity and same-hash artifact retention',()=>withOwnedRun('C30-scope',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open({maxAgeMs:0}),b.open({maxAgeMs:0})]);
  let release,started;
  const barrier=new Promise(resolve=>{release=resolve;});
  const entered=new Promise(resolve=>{started=resolve;});
  let refA,refB;
  const first=setup({store:a,idPrefix:'a-',async respond(invocation){
    if(invocation.objective==='first'){
      refA=await invocation.contextAccess.captureArtifact(Buffer.from('same bytes'));
      started();await barrier;
    }
    return final(invocation);
  }});
  const second=setup({store:b,idPrefix:'b-',async respond(invocation){
    if(invocation.objective==='second')refB=await invocation.contextAccess.captureArtifact(Buffer.from('same bytes'));
    return final(invocation);
  }});
  try{
    const one=await first.api.submit(request({requestId:'one',text:'first'}));
    await entered;
    const idA=one.operation.operationId;
    await assert.rejects(second.api.resume(idA),{code:'STATE_STORE_IN_USE'});
    await assert.rejects(second.api.submit(request({requestId:'one',text:'first'})),{code:'STATE_STORE_IN_USE'});
    const two=await(await second.api.submit(request({requestId:'two',text:'second'}))).completion;
    const idB=two.operationId;
    assert.equal(two.status,'finished');
    release();
    const saved=await one.completion;
    const artifact=(state,ref)=>state.events.flatMap(event=>event.observations??[]).find(item=>item.ref===ref).artifact;
    const x=artifact(saved,refA),y=artifact(two,refB);
    assert.deepEqual(x,y);
    assert.equal(await a.artifactPresence(x,idA),'present');
    assert.equal(await b.artifactPresence(y,idB),'present');
    await a.acquireOperation(idA);
    assert.equal(await a.artifactPresence(x,idA),'retention');
    assert.equal(await a.artifactPresence(y,idB),'present');
    await a.releaseOperation(idA);
    const follow={requestId:'same-continuation',text:'continue'};
    const [continuedA,continuedB]=await Promise.all([first.api.resume(idA,follow),second.api.resume(idB,follow)]);
    await Promise.all([continuedA.completion,continuedB.completion]);
    assert.equal((await first.api.findRequest(follow.requestId,true,idA)).operationId,idA);
    assert.equal((await second.api.findRequest(follow.requestId,true,idB)).operationId,idB);
    const count=first.invocations.length;
    await(await first.api.resume(idA,follow)).completion;
    assert.equal(first.invocations.length,count);
    assert.equal((await first.api.findRequest('one',true,null)).operationId,idA);
    assert.equal(await readInitialOperationId(directory,'one'),idA);
    assert.ok(!(await readdir(directory)).includes('.writer.sqlite'));
  }finally{release();await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30 A184 initial binding race, namespace separation and incomplete address never redispatch',()=>withOwnedRun('C30-binding',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const first=setup({store:a,idPrefix:'race-a-'}),second=setup({store:b,idPrefix:'race-b-'});
  try{
    const input=request({requestId:'race'});
    const results=await Promise.allSettled([first.api.submit(input),second.api.submit(input)]);
    const accepted=results.filter(item=>item.status==='fulfilled');
    assert.ok(accepted.length);
    const states=await Promise.all(accepted.map(item=>item.value.completion));
    assert.equal(new Set(states.map(item=>item.operationId)).size,1);
    assert.equal(first.invocations.length+second.invocations.length,1);
    assert.equal((await snapshotFiles(directory)).length,1);
    const id=states[0].operationId;
    assert.equal((await(await second.api.submit(input)).completion).operationId,id);
    await assert.rejects(first.api.submit({...input,text:'different'}),{code:'IDENTITY_CONFLICT'});
    const scoped=await(await first.api.submit(input,undefined,'session')).completion;
    assert.notEqual(scoped.operationId,id);
    assert.equal(await readInitialOperationId(directory,'race','session'),scoped.operationId);
    await a.bindInitialRequest('incomplete','unpublished');
    await assert.rejects(second.api.submit(request({requestId:'incomplete'})),{code:'STORE_UNAVAILABLE'});
    const corrupt=operationDirectory(directory,'unrelated');
    await mkdir(corrupt);
    await writeFile(join(corrupt,'bad.json'),'{');
    assert.equal((await(await second.api.submit(request({requestId:'unrelated-new'}))).completion).status,'finished');
  }finally{await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30 A192 historical data read-only and initial redelivery preserves identity',()=>withOwnedRun('C30-legacy',async directory=>{
  const old=createLocalStateStore(directory);await old.open();
  const baseline=setup({store:old,idPrefix:'legacy-'});
  const input=request({requestId:'old-request'});
  const historical=await(await baseline.api.submit(input)).completion;
  await baseline.api.close();await old.close();
  const files=await snapshotFiles(directory);
  const bytes=await Promise.all(files.map(name=>readFile(join(directory,name))));
  const store=createOperationStateStore(directory);await store.open();
  const next=setup({store,idPrefix:'new-'});
  try{
    assert.equal((await next.api.inspect(historical.operationId)).revision,historical.revision);
    assert.equal((await(await next.api.submit(input)).completion).operationId,historical.operationId);
    assert.equal(next.invocations.length,0);
    await assert.rejects(next.api.resume(historical.operationId,{requestId:'follow',text:'continue'}),{code:'STORE_UNAVAILABLE'});
    assert.deepEqual(await Promise.all(files.map(name=>readFile(join(directory,name)))),bytes);
    assert.equal((await(await next.api.submit(request({requestId:'new-request'}))).completion).status,'finished');
  }finally{await next.api.close();await store.close();}
}));

test('C30 A182 late provider detach holds only its Operation until final callback commit', {timeout:5000},()=>withOwnedRun('C30-late-owner',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const entered=Promise.withResolvers(),closing=Promise.withResolvers(),detached=Promise.withResolvers();
  let expire;
  const first=setup({store:a,idPrefix:'late-a-',maxInvocations:null,invocationTimeoutMs:null,
    schedule(ms,callback){assert.equal(ms,2000);expire=callback;return()=>{};},
    respond(){entered.resolve();return new Promise(()=>{});},
    close(){closing.resolve();return detached.promise;}
  });
  const second=setup({store:b,idPrefix:'late-b-'});
  try{
    const running=await first.api.submit(request({requestId:'late'}));
    await entered.promise;
    const id=running.operation.operationId;
    await first.api.cancel(id);await closing.promise;expire();
    const cancelled=await running.completion;
    assert.equal(cancelled.status,'cancelled');
    await assert.rejects(b.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
    assert.equal((await(await second.api.submit(request({requestId:'unrelated'}))).completion).status,'finished');
    detached.resolve();
    for(let i=0;i<100&&a.ownsOperation(id);i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(a.ownsOperation(id),false);
    const after=await second.api.inspect(id);
    assert.equal(after.events.flatMap(e=>e.observations??[]).filter(o=>o.value?.status==='detached').length,1);
    await b.acquireOperation(id);await b.releaseOperation(id);
  }finally{detached.resolve();await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30 A181 injected Operation ID collision cannot overwrite an accepted snapshot',()=>withOwnedRun('C30-id-collision',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const first=setup({store:a,idPrefix:'collision-'}),second=setup({store:b,idPrefix:'collision-'});
  try{
    const one=await(await first.api.submit(request({requestId:'one'}))).completion;
    const files=await snapshotFiles(directory);
    const prior=await Promise.all(files.map(name=>readFile(join(directory,name))));
    await assert.rejects(second.api.submit(request({requestId:'two'})),{code:'STATE_STORE_IN_USE'});
    assert.equal(second.invocations.length,0);
    assert.deepEqual(await Promise.all(files.map(name=>readFile(join(directory,name)))),prior);
    assert.equal((await first.api.inspect(one.operationId)).revision,one.revision);
  }finally{await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));
