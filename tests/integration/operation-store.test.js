import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createOperationStateStore, operationDirectory, readInitialOperationId } from '../../src/adapters/state/operation-store.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { bindContextAccess } from '../../src/application/context-access.js';
import { setup, final } from '../fixtures/application.js';
import { request, outcome } from '../fixtures/core.js';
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
    const active=await a.load(idA);
    assert.equal((await first.api.settleOrphan(idA,active.generation)).status,'active');
    assert.deepEqual(await a.load(idA),active);
    assert.equal(a.ownsOperation(idA),true);
    await assert.rejects(second.api.settleOrphan(idA,active.generation),{code:'STATE_STORE_IN_USE'});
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
  const barrier=Promise.withResolvers();let entered=0;
  const race=store=>({...store,async reserveInitialOperation(...args){
    if(++entered===2)barrier.resolve();await barrier.promise;
    return store.reserveInitialOperation(...args);
  }});
  const first=setup({store:race(a),idPrefix:'race-a-'}),second=setup({store:race(b),idPrefix:'race-b-'});
  try{
    const input=request({requestId:'race'});
    const results=await Promise.allSettled([first.api.submit(input),second.api.submit(input)]);
    const accepted=results.filter(item=>item.status==='fulfilled');
    assert.ok(accepted.length);
    const states=await Promise.all(accepted.map(item=>item.value.completion));
    assert.equal(new Set(states.map(item=>item.operationId)).size,1);
    assert.equal(first.invocations.length+second.invocations.length,1);
    assert.equal(entered,2);
    assert.equal((await snapshotFiles(directory)).length,1);
    assert.equal((await readdir(join(directory,'operations-v2'))).length,1);
    assert.equal(await first.api.findRequest('absent',true),undefined);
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
    // Same durable ID in another namespace plus injected Operation ID collision
    // must not bind that namespace to the already accepted snapshot.
    await assert.rejects(second.api.submit(request({requestId:'one'}),undefined,'other-session'),{code:'STATE_STORE_IN_USE'});
    assert.equal(await readInitialOperationId(directory,'one','other-session'),undefined);
    assert.equal(second.invocations.length,0);
    assert.deepEqual(await Promise.all(files.map(name=>readFile(join(directory,name)))),prior);
    assert.equal((await first.api.inspect(one.operationId)).revision,one.revision);
  }finally{await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30-R T07/T08/T10/T12 exact redelivery and terminal recovery do not run maintenance',()=>withOwnedRun('C30R-redelivery',async directory=>{
  const before=createOperationStateStore(directory);
  await before.open();
  const original=setup({store:before,idPrefix:'before-',async respond(invocation){
    await invocation.contextAccess.captureArtifact(Buffer.from('retained bytes'));
    return final(invocation);
  }});
  const input=request({requestId:'initial'});
  const follow={requestId:'follow',text:'continue'};
  const one=await(await original.api.submit(input)).completion;
  const saved=await(await original.api.resume(one.operationId,follow)).completion;
  await original.api.close();await before.close();
  const path=operationDirectory(directory,one.operationId);
  const names=await readdir(path);
  const blob=names.find(name=>name.startsWith('artifact-')&&name.endsWith('.blob'));
  assert.ok(blob);
  const marker='artifact-'+'0'.repeat(64)+'.user-pending';
  await writeFile(join(path,marker),'');
  const snapshot=(await snapshotFiles(directory))[0];
  const bytes=await readFile(join(directory,snapshot));
  const captured=await readFile(join(path,blob));
  let publications=0;
  const reopened=createOperationStateStore(directory,{acquired:async()=>{publications++;}});
  await reopened.open({maxAgeMs:0});
  const peer=setup({store:reopened,idPrefix:'after-'});
  try{
    for(const result of [
      await peer.api.submit(input),await peer.api.resume(one.operationId,follow),await peer.api.resume(one.operationId)
    ]) assert.equal((await result.completion).revision,saved.revision);
    await assert.rejects(peer.api.resume(one.operationId,{...follow,text:'changed'}),{code:'IDENTITY_CONFLICT'});
    assert.equal(peer.invocations.length,0);
    assert.equal(publications,0);
    assert.deepEqual(await readFile(join(directory,snapshot)),bytes);
    assert.deepEqual(await readFile(join(path,blob)),captured);
    assert.equal(await readFile(join(path,marker),'utf8'),'');
    // Actual continuation does perform the agreed local retention/cleanup.
    await(await peer.api.resume(one.operationId,{requestId:'new',text:'new work'})).completion;
    assert.equal(publications,1);
    await assert.rejects(readFile(join(path,blob)),{code:'ENOENT'});
    await assert.rejects(readFile(join(path,marker)),{code:'ENOENT'});
  }finally{await peer.api.close();await reopened.close();}
}));

test('C30-R T11 concurrent continuation accepted between read and ownership stays read-only',()=>withOwnedRun('C30R-race',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open({maxAgeMs:0})]);
  const first=setup({store:a,idPrefix:'race-first-'});
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let preparations=0;
  const second=setup({store:{...b,async acquireOperation(...args){entered.resolve();await release.promise;return b.acquireOperation(...args);},
    async prepareOperation(id){preparations++;return b.prepareOperation(id);}},idPrefix:'race-second-'});
  try{
    const initial=await(await first.api.submit(request({requestId:'initial'}))).completion;
    const input={requestId:'follow',text:'continue'};
    const pending=second.api.resume(initial.operationId,input);pending.catch(()=>{});
    await entered.promise;
    const accepted=await(await first.api.resume(initial.operationId,input)).completion;
    release.resolve();
    const duplicate=await(await pending).completion;
    assert.equal(duplicate.revision,accepted.revision);
    assert.equal(second.invocations.length,0);
    assert.equal(preparations,0);
    assert.equal(b.ownsOperation(initial.operationId),false);
  }finally{release.resolve();await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30-R T14-T18 artifact scope preserves historical and foreign sources without digest fallback',()=>withOwnedRun('C30R-artifacts',async directory=>{
  const bytes=Buffer.from('same historical and new bytes');
  const old=createLocalStateStore(directory);
  await old.open();
  let legacyRef;
  const legacy=setup({store:old,idPrefix:'legacy-artifact-',async respond(invocation){
    legacyRef=await invocation.contextAccess.captureArtifact(bytes);return final(invocation);
  }});
  const prior=await(await legacy.api.submit(request({requestId:'historical'}))).completion;
  const artifactOf=(state,ref)=>state.events.flatMap(event=>event.observations??[]).find(item=>item.ref===ref).artifact;
  const artifact=artifactOf(prior,legacyRef);
  await legacy.api.close();await old.close();
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open({maxAgeMs:0}),b.open()]);
  let currentRef;
  const first=setup({store:a,idPrefix:'artifact-a-',async respond(invocation){
    currentRef=await invocation.contextAccess.captureArtifact(bytes);return final(invocation);
  }});
  let allowed=false,foreign;
  const second=setup({store:b,idPrefix:'artifact-b-',allowContextShare:()=>allowed,async respond(invocation){
    foreign=await invocation.contextAccess.fetch(legacyRef,prior.operationId,{offset:0});
    return final(invocation);
  }});
  try{
    const one=await(await first.api.submit(request({requestId:'new'}))).completion;
    assert.deepEqual(artifactOf(one,currentRef),artifact);
    assert.deepEqual(Buffer.from((await b.readArtifact(artifact,artifact.size,prior.operationId)).bytes),bytes);
    assert.deepEqual(Buffer.from((await b.readArtifact(artifact,artifact.size,one.operationId)).bytes),bytes);
    assert.equal((await b.readArtifact(artifact,artifact.size,'unknown')).kind,'unavailable');
    assert.equal((await b.readArtifactSlice(artifact,0,2,'unknown')).kind,'unavailable');
    assert.equal(await b.artifactPresence(artifact,'unknown'),'missing');
    await a.acquireOperation(one.operationId);await a.releaseOperation(one.operationId);
    assert.equal((await b.readArtifact(artifact,artifact.size,one.operationId)).reason,'retention');
    assert.equal(await b.artifactPresence(artifact,prior.operationId),'present');
    await(await second.api.submit(request({requestId:'denied'}))).completion;
    assert.equal(foreign.kind,'unavailable');
    assert.equal(foreign.reason,'denied');
    allowed=true;
    await(await second.api.submit(request({requestId:'allowed'}))).completion;
    assert.equal(foreign.kind,'chunk');
    assert.deepEqual(Buffer.from(foreign.base64,'base64'),bytes);
    assert.equal(foreign.item.ref,legacyRef);
    assert.deepEqual(JSON.parse(JSON.stringify(foreign.item.provenance)),prior.events.flatMap(e=>e.observations??[]).find(o=>o.ref===legacyRef).provenance);
  }finally{await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30-R T24 rejected close with fenced observations does not pin the Operation writer',()=>withOwnedRun('C30R-rejected-close',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const first=setup({store:a,idPrefix:'close-a-',close(){throw new Error('fixture close rejected');}});
  try{
    const saved=await(await first.api.submit(request())).completion;
    assert.equal(saved.status,'finished');
    assert.ok(saved.events.flatMap(e=>e.observations??[]).some(o=>o.value?.reason==='close_failed'));
    assert.equal(a.ownsOperation(saved.operationId),false);
    await b.acquireOperation(saved.operationId);await b.releaseOperation(saved.operationId);
  }finally{await first.api.close();await Promise.all([a.close(),b.close()]);}
}));

test('C30-R T25/T26 late provider callback cannot mutate a new owner after runtime shutdown', {timeout:5000},()=>withOwnedRun('C30R-fenced-late',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const entered=Promise.withResolvers(),closing=Promise.withResolvers(),detached=Promise.withResolvers(),reply=Promise.withResolvers();
  let expire,observeLate;
  const first=setup({store:a,idPrefix:'fence-a-',invocationTimeoutMs:null,
    schedule(ms,callback){assert.equal(ms,2000);expire=callback;return()=>{};},
    respond(invocation,_count,observe){observeLate=()=>observe({ref:'late',kind:'provider_tool',sourceId:'late',completeness:'complete',value:'stale'});entered.resolve(invocation);return reply.promise;},
    close(){closing.resolve();return detached.promise;}
  });
  const second=setup({store:b,idPrefix:'fence-b-'});
  try{
    const work=await first.api.submit(request());
    const invocation=await entered.promise;
    const id=work.operation.operationId;
    await first.api.cancel(id);await closing.promise;expire();await work.completion;
    await assert.rejects(b.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
    await first.api.close();await a.close();
    // Cancellation is terminal under the reducer. Test actual acquisition
    // by the new runtime without inventing a continuation of cancelled work.
    await b.acquireOperation(id);
    const saved=await second.api.inspect(id);
    observeLate();reply.resolve(final(invocation));detached.resolve();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(await second.api.inspect(id),saved);
    await b.releaseOperation(id);
  }finally{detached.resolve();reply.resolve(undefined);await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30-R T29-T33 stale foreground cancellation cannot cancel a later request or reacquire a foreign Operation', {timeout:5000},()=>withOwnedRun('C30R-stale-cancel',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const first=setup({store:a,idPrefix:'cancel-a-'});
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  const second=setup({store:b,idPrefix:'cancel-b-',async respond(invocation){entered.resolve();await release.promise;return final(invocation);}});
  try{
    const state=await(await first.api.submit(request({requestId:'old'}))).completion;
    await assert.rejects(first.api.cancel(state.operationId,'client',true,'old'),{code:'STALE_CANCELLATION'});
    assert.equal((await first.api.inspect(state.operationId)).revision,state.revision);
    const follow=await second.api.resume(state.operationId,{requestId:'new',text:'new work'});
    await entered.promise;
    const revision=(await second.api.inspect(state.operationId)).revision;
    await assert.rejects(first.api.cancel(state.operationId,'client',true,'old'),{code:'STALE_CANCELLATION'});
    await assert.rejects(second.api.cancel(state.operationId,'client',true,'old'),{code:'STALE_CANCELLATION'});
    assert.equal((await second.api.inspect(state.operationId)).revision,revision);
    await second.api.cancel(state.operationId,'client',true,'new');
    release.resolve();
    assert.equal((await follow.completion).status,'cancelled');
  }finally{release.resolve();await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);}
}));

test('C30-R T40-T43 legacy filename identity filters unrelated corrupt snapshots conservatively',()=>withOwnedRun('C30R-legacy-digest',async directory=>{
  const old=createLocalStateStore(directory);await old.open();
  const original=setup({store:old,idPrefix:'legacy-filter-'});
  await(await original.api.submit(request({requestId:'historical'}))).completion;
  await original.api.close();await old.close();
  const [name]=await snapshotFiles(directory);
  const contents=await readFile(join(directory,name));
  const store=createOperationStateStore(directory);await store.open();
  const next=setup({store,idPrefix:'legacy-new-'});
  try{
    await writeFile(join(directory,name),'{');
    await assert.rejects(next.api.submit(request({requestId:'historical'})),{code:'STORE_UNAVAILABLE'});
    assert.equal((await(await next.api.submit(request({requestId:'unrelated'}))).completion).status,'finished');
    await writeFile(join(directory,name),contents);
    assert.equal((await(await next.api.submit(request({requestId:'historical'}))).completion).request.requestId,'historical');
    await writeFile(join(directory,'f'.repeat(64)+'.json'),'{');
    await assert.rejects(next.api.submit(request({requestId:'ambiguous'})),{code:'STORE_UNAVAILABLE'});
  }finally{await next.api.close();await store.close();}
}));

// A rejected/duplicate transition must not prepare a writer, even when
// retention would remove previously accepted evidence.
test('C30-R2 T01-T05 invalid and duplicate transitions preserve eligible artifacts and snapshot bytes',()=>withOwnedRun('C30R2-validation',async directory=>{
  const original=createOperationStateStore(directory);
  await original.open();
  const first=setup({store:original,idPrefix:'retention-a-',async respond(invocation){
    await invocation.contextAccess.captureArtifact(Buffer.from('evidence '+invocation.objective));
    return invocation.objective==='waiting'?final(invocation,{finalAssessment:undefined,clarification:{question:'Continue?'}}):final(invocation);
  }});
  let finished,cancelled;
  try{
    finished=await(await first.api.submit(request({requestId:'finished',text:'finished'}))).completion;
    const waiting=await(await first.api.submit(request({requestId:'waiting',text:'waiting'}))).completion;
    assert.equal(waiting.status,'waiting',JSON.stringify(waiting.waiting));
    assert.equal(waiting.waiting.kind,'question');
    cancelled=await first.api.cancel(waiting.operationId);
    assert.equal(cancelled.status,'cancelled');
  }finally{await first.api.close();await original.close();}
  let publications=0;
  const store=createOperationStateStore(directory,{acquired:async()=>{publications++;}});
  await store.open({maxBytes:0});
  const peer=setup({store,idPrefix:'retention-b-'});
  try{
    const snapshotNames=await snapshotFiles(directory);
    const saved=await Promise.all(snapshotNames.map(name=>readFile(join(directory,name))));
    const artifacts=[];
    for(const state of [finished,cancelled]){
      const path=operationDirectory(directory,state.operationId);
      const ref=state.events.flatMap(event=>event.observations??[]).find(item=>item.artifact)?.artifact;
      assert.ok(ref);
      assert.equal(await store.artifactPresence(ref,state.operationId),'present');
      artifacts.push({state,path,ref});
    }
    // Fresh input after Stop is now legal; a stale question answer and an
    // invalid pending boundary must still fail without retention preparation.
    await assert.rejects(peer.api.resume(cancelled.operationId,{requestId:'invalid',text:'invalid',questionId:'closed-question'}),{code:'INVALID_PROPOSAL'});
    await assert.rejects(peer.api.resume(cancelled.operationId,{requestId:'stale-pending',text:'invalid'},undefined,false,undefined,undefined,undefined,cancelled.generation,null),{code:'STORE_CONFLICT'});
    await assert.rejects(peer.api.cancel(finished.operationId),{code:'INVALID_PROPOSAL'});
    assert.equal((await peer.api.cancel(cancelled.operationId)).revision,cancelled.revision);
    assert.equal(publications,0);
    assert.equal(peer.invocations.length,0);
    assert.deepEqual(await Promise.all(snapshotNames.map(name=>readFile(join(directory,name)))),saved);
    for(const {state,path,ref} of artifacts){
      assert.equal(await store.artifactPresence(ref,state.operationId),'present');
      assert.ok(!(await readdir(path)).some(name=>name.endsWith('.retention')));
    }
    await(await peer.api.resume(finished.operationId,{requestId:'valid',text:'continue'})).completion;
    assert.equal(publications,1);
    assert.equal(await store.artifactPresence(artifacts[0].ref,finished.operationId),'retention');
    assert.equal(await store.artifactPresence(artifacts[1].ref,cancelled.operationId),'present');
  }finally{await peer.api.close();await store.close();}
}));

test('C30-R2 T27-T29 ambiguous historical initial request refuses both lookup and submit',()=>withOwnedRun('C30R2-ambiguous',async directory=>{
  const old=createLocalStateStore(directory);await old.open();
  const first=setup({store:old,idPrefix:'legacy-ambiguity-'});
  const input=request({requestId:'duplicate'});
  const saved=await(await first.api.submit(input)).completion;
  await first.api.close();
  // Construct the exact supported legacy representation with a distinct ID,
  // as can occur after manually combining historical Stores.
  const second=setup({store:{...old,list:async()=>[]},idPrefix:'legacy-other-'});
  const other=await(await second.api.submit(input)).completion;
  await second.api.close();await old.close();
  assert.notEqual(saved.operationId,other.operationId);
  const store=createOperationStateStore(directory);await store.open();
  const peer=setup({store,idPrefix:'new-'});
  try{
    await assert.rejects(peer.api.findRequest(input.requestId,true,null),{code:'IDENTITY_CONFLICT'});
    await assert.rejects(peer.api.submit(input),{code:'IDENTITY_CONFLICT'});
    assert.equal(peer.invocations.length,0);
    assert.equal((await snapshotFiles(directory)).length,2);
  }finally{await peer.api.close();await store.close();}
}));

test('C30-R2 T34-T35 background Worker finding after Controller clarification retains scoped ownership and exact evidence',{timeout:10000},()=>withOwnedRun('C30R2-worker-finding',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const both=Promise.withResolvers(),release=Promise.withResolvers(),findingCommitted=Promise.withResolvers();
  let starts=0,turns=0,workerId,evidenceRef;
  const action=id=>({kind:'delegate',roleId:'fixture-worker',actionId:id,profileId:'primary',objective:id,expectedResult:'Worker evidence',contextRefs:[],dependsOn:[]});
  const first=setup({store:a,idPrefix:'finding-',maxInvocations:8,maxConcurrentInvocations:3,
    emit(event){if(workerId&&event.attemptId===workerId&&event.eventName==='attempt.outcome')findingCommitted.resolve();},
    async respond(invocation,_count,observe){
      if(invocation.kind==='delegate'){
        if(++starts===2)both.resolve();
        await both.promise;
        if(invocation.actionId==='quick')return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'quick result'};
        workerId=invocation.attemptId;
        await release.promise;
        evidenceRef=observe({ref:'late-finding-support',kind:'model',sourceId:'native-worker',completeness:'complete',value:'late evidence'});
        return {dispatchCertainty:'sent',outcome:outcome(workerId,{outputRefs:[{ref:evidenceRef,kind:'output',source:'model_claim'}]}),
          output:'late evidence',outputObservationRef:evidenceRef,
          findings:[{findingId:'late-finding',author:'primary',claim:'Late finding',subject:'task',supports:[evidenceRef],uncertainties:[]}]};
      }
      if(++turns===1)return final(invocation,{finalAssessment:undefined,additions:[action('quick'),action('slow')],waitPolicy:{kind:'next_completion',targets:['quick','slow'].map(id=>({kind:'action',id}))}});
      if(turns===2)return final(invocation,{finalAssessment:undefined,clarification:{question:'Proceed?'}});
      assert.equal((await invocation.contextAccess.fetch(evidenceRef)).item.value,'late evidence');
      return final(invocation);
    }});
  try{
    const waiting=await(await first.api.submit(request())).completion;
    const id=waiting.operationId;
    assert.equal(waiting.status,'waiting');assert.equal(waiting.waiting.kind,'question');
    assert.ok(workerId);
    const beforeRecovery=await a.load(id);
    assert.deepEqual(await first.api.settleOrphan(id,waiting.generation),beforeRecovery);
    assert.deepEqual(await a.load(id),beforeRecovery);
    assert.equal(a.ownsOperation(id),true);
    await assert.rejects(b.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
    release.resolve();await findingCommitted.promise;
    for(let i=0;i<100&&a.ownsOperation(id);i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(a.ownsOperation(id),false);
    const saved=await first.api.inspect(id);
    const receipt=saved.events.find(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===workerId);
    assert.ok(receipt?.findings?.some(finding=>finding.findingId==='late-finding'&&finding.supports.includes(evidenceRef)));
    assert.ok(receipt.observations.some(item=>item.ref===evidenceRef&&item.provenance.sourceId==='native-worker'));
    await b.acquireOperation(id);await b.releaseOperation(id);
    const continued=await(await first.api.resume(id,{requestId:'answer',text:'yes',questionId:waiting.waiting.questionId})).completion;
    assert.equal(continued.status,'finished');
    assert.deepEqual(first.respondErrors,[]);
  }finally{release.resolve();await first.api.close();await Promise.all([a.close(),b.close()]);}
}));

test('C30-R2 T36-T37 cancellation during actual artifact rename drains writer before handover',{timeout:10000},()=>withOwnedRun('C30R2-capture',async directory=>{
  const {default:fs}=await import('node:fs');
  const {syncBuiltinESMExports}=await import('node:module');
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const entered=Promise.withResolvers(),publish=Promise.withResolvers(),release=Promise.withResolvers();
  const bytes=Buffer.from('capture during cancellation');
  const rename=fs.promises.rename;
  let id,ref;
  fs.promises.rename=async(from,to)=>{
    if(id&&to.startsWith(operationDirectory(directory,id))&&to.endsWith('.blob')){
      entered.resolve();await publish.promise;
    }
    return rename(from,to);
  };
  syncBuiltinESMExports();
  const first=setup({store:a,idPrefix:'capture-a-',async respond(invocation){
    id=invocation.operationId;ref=await invocation.contextAccess.captureArtifact(bytes);
    await release.promise;return final(invocation);
  }});
  const second=setup({store:b,idPrefix:'capture-b-'});
  try{
    const work=await first.api.submit(request({requestId:'capture'}));
    await entered.promise;
    const cancelled=first.api.cancel(id);cancelled.catch(()=>{});
    await assert.rejects(b.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
    assert.equal((await(await second.api.submit(request({requestId:'neighbor'}))).completion).status,'finished');
    publish.resolve();
    await cancelled;
    const saved=await work.completion;
    assert.equal(saved.status,'cancelled');
    assert.ok(saved.attempts.some(attempt=>attempt.outcome?.effect==='unknown'));
    const artifact=saved.events.flatMap(event=>event.observations??[]).find(item=>item.ref===ref)?.artifact;
    if(artifact)assert.deepEqual(Buffer.from((await b.readArtifact(artifact,artifact.size,id)).bytes),bytes);
    // No partial final artifact: any published blob must contain exact bytes.
    const path=operationDirectory(directory,id);
    for(const name of (await readdir(path)).filter(name=>name.endsWith('.blob')))assert.deepEqual(await readFile(join(path,name)),bytes);
    await b.acquireOperation(id);
    const before=await b.load(id);
    release.resolve();await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(await b.load(id),before);
    await b.releaseOperation(id);
  }finally{
    publish.resolve();release.resolve();fs.promises.rename=rename;syncBuiltinESMExports();
    await Promise.allSettled([first.api.close(),second.api.close()]);await Promise.all([a.close(),b.close()]);
  }
}));


test('C34 admitted publication retains scoped writer through cancellation; acknowledged notes survive',{timeout:10000},()=>withOwnedRun('C34-publish-cancel',async directory=>{
  const a=createOperationStateStore(directory),b=createOperationStateStore(directory);
  await Promise.all([a.open(),b.open()]);
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),nativeRelease=Promise.withResolvers(),receipt=Promise.withResolvers();
  let port,ref;
  const first=setup({store:{...a,async commit(id,revision,next,...rest){
    if(next.events.at(-1)?.kind==='findings.published'){entered.resolve();await release.promise;}
    return a.commit(id,revision,next,...rest);
  }},idPrefix:'publication-a-',async respond(inv,_count,observe){
    port=inv.publishFindings;
    ref=observe({ref:'support',kind:'provider_tool',sourceId:'fixture',completeness:'complete',value:'Captured before cancellation'});
    receipt.resolve(await port({findings:[{findingId:'saved',subject:'fixture',claim:'Saved note',supports:[ref]}]}));
    await nativeRelease.promise;return final(inv);
  }});
  const peer=setup({store:b,idPrefix:'publication-b-'});
  try{
    const work=await first.api.submit(request({requestId:'publication'}));const id=work.operation.operationId;
    await entered.promise;
    const cancel=first.api.cancel(id);cancel.catch(()=>{});
    await assert.rejects(b.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
    assert.equal((await(await peer.api.submit(request({requestId:'neighbor'}))).completion).status,'finished');
    release.resolve();
    assert.deepEqual(await receipt.promise,{kind:'committed',refs:['finding:saved']});
    await cancel;
    assert.deepEqual(await port({findings:[{findingId:'closed',subject:'fixture',claim:'Too late'}]}),{kind:'rejected',reason:'closed'});
    nativeRelease.resolve();
    const saved=await work.completion;assert.equal(saved.status,'cancelled');
    const events=saved.events.filter(e=>e.kind==='findings.published');
    assert.equal(events.length,1);assert.equal(events[0].findings[0].findingId,'saved');
    assert.ok(saved.events.indexOf(events[0])<saved.events.findIndex(e=>e.kind==='operation.cancelled'));
    assert.equal(saved.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ref).length,1);
    await first.api.close();
    await b.acquireOperation(id);await b.releaseOperation(id);
    assert.ok((await b.load(id)).events.some(e=>e.kind==='findings.published'));
  }finally{release.resolve();nativeRelease.resolve();await Promise.allSettled([first.api.close(),peer.api.close()]);await Promise.all([a.close(),b.close()]);}
}));


test('C34R1 R01/R02 same Coordinator cancellation progresses while owned artifact verification waits',{timeout:15000},t=>withOwnedRun('C34R1-queue',async directory=>{
  const a=createOperationStateStore(directory),peer=createOperationStateStore(directory);
  await Promise.all([a.open({maxBytes:0}),peer.open()]);
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),bReady=Promise.withResolvers(),nativeRelease=Promise.withResolvers(),receipt=Promise.withResolvers();
  let artifactOperation,artifactRef,reads=0;
  const fx=setup({maxInvocations:1,maxConcurrentInvocations:2,context:{captureMaxBytes:1024*1024},store:{...a,
    async readArtifact(ref,max,id){
      if(id===artifactOperation){reads++;entered.resolve();await release.promise;}
      return a.readArtifact(ref,max,id);
    }},idPrefix:'queue-',async respond(inv){
      if(inv.objective==='neighbor'){bReady.resolve();await nativeRelease.promise;return final(inv);}
      artifactOperation=inv.operationId;
      artifactRef=await inv.contextAccess.captureArtifact(Buffer.alloc(1024*1024,113));
      assert.ok(artifactRef);
      receipt.resolve(await inv.publishFindings({findings:[{findingId:'large',subject:'fixture',claim:'Large support',supports:[artifactRef]}]}));
      await nativeRelease.promise;return final(inv);
    }});
  let timer;
  try{
    const b=await fx.api.submit(request({requestId:'neighbor',text:'neighbor'}));await bReady.promise;
    const one=await fx.api.submit(request({requestId:'artifact',text:'artifact'}));await entered.promise;
    const started=performance.now();
    const cancel=fx.api.cancel(b.operation.operationId);
    const progress=await Promise.race([cancel.then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),1500);})]);
    clearTimeout(timer);
    const delay=performance.now()-started;
    t.diagnostic('C34R1_QUEUE '+JSON.stringify({neighborCancellationMs:delay,completedWhileReadHeld:progress}));
    assert.ok(progress,'Neighbor cancellation blocked by artifact verification for '+delay.toFixed(1)+'ms');
    assert.equal((await a.load(b.operation.operationId)).status,'cancelled');
    const cancelled=await fx.api.cancel(one.operation.operationId);
    assert.equal(cancelled.status,'cancelled');
    assert.equal(a.ownsOperation(one.operation.operationId),true);
    await assert.rejects(peer.acquireOperation(one.operation.operationId),{code:'STATE_STORE_IN_USE'});
    release.resolve();
    assert.deepEqual(await receipt.promise,{kind:'rejected',reason:'closed'});
    nativeRelease.resolve();
    await Promise.all([one.completion,b.completion]);
    assert.equal(reads,1);
    const state=await a.load(one.operation.operationId);
    assert.ok(!state.events.some(e=>e.kind==='findings.published'));
    assert.equal(state.status,'cancelled');
    await fx.api.close();
    await peer.acquireOperation(state.operationId);await peer.releaseOperation(state.operationId);
  }finally{clearTimeout(timer);release.resolve();nativeRelease.resolve();await fx.api.close();await Promise.all([a.close(),peer.close()]);}
}));


test('C34R1 L02-L08/L10 late Worker result reuses published native observation after cancelled unknown receipt',{timeout:15000},()=>withOwnedRun('C34R1-late-result',async directory=>{
  const store=createOperationStateStore(directory);await store.open();
  const ready=Promise.withResolvers(),reply=Promise.withResolvers(),closing=Promise.withResolvers(),detached=Promise.withResolvers(),grace=Promise.withResolvers(),late=Promise.withResolvers();
  let workerId,modelRef,secondaryRef,newRef,holding=false;
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    const committed=await store.commit(id,revision,next,...rest);
    const event=next.events.at(-1);
    if(committed.kind==='committed'&&event?.kind==='attempt.outcome'&&event.late&&event.outcome.attemptId===workerId&&event.resultRef===modelRef)late.resolve(event);
    return committed;
  }},maxInvocations:3,maxConcurrentInvocations:2,invocationTimeoutMs:null,
    schedule(ms,callback){assert.equal(ms,2000);if(holding)grace.resolve(callback);return()=>{};},
    close(){if(holding){closing.resolve();return detached.promise;}},
    async respond(inv,_count,observe){
      if(inv.kind==='controller')return final(inv,{finalAssessment:undefined,
        additions:[{kind:'delegate',roleId:'fixture-worker',actionId:'slow',profileId:'primary',objective:'Slow work',expectedResult:'report',contextRefs:[],dependsOn:[]}],
        waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'slow'}]}});
      workerId=inv.attemptId;
      const model={ref:'native-output',kind:'model',sourceId:'native-worker',completeness:'complete',value:'Exact native report'};
      const support={ref:'support',kind:'provider_tool',sourceId:'native-worker',completeness:'complete',value:'Original evidence'};
      modelRef=observe(model);secondaryRef=observe(support);
      assert.deepEqual(await inv.publishFindings({findings:[{findingId:'saved',subject:'task',claim:'Saved before stop',supports:[modelRef,secondaryRef]}]}),
        {kind:'committed',refs:['finding:saved']});
      holding=true;ready.resolve();await reply.promise;
      assert.equal(observe(model),modelRef);
      assert.equal(observe({...support,value:'Conflicting evidence'}),undefined);
      newRef=observe({ref:'late-support',kind:'provider_tool',sourceId:'native-worker',completeness:'complete',value:'Late evidence'});
      return {dispatchCertainty:'sent',outcome:outcome(workerId,{outputRefs:[{ref:modelRef,kind:'output',source:'model_claim'}]}),
        output:model.value,outputObservationRef:modelRef,findings:[{findingId:'late-note',author:'primary',claim:'Late finding',subject:'task',supports:[modelRef,newRef],uncertainties:[]}]};
    }});
  try{
    const running=await fx.api.submit(request());const id=running.operation.operationId;await ready.promise;
    await fx.api.cancel(id);await closing.promise;(await grace.promise)();
    const cancelled=await running.completion;assert.equal(cancelled.status,'cancelled');
    const before=await store.load(id);
    const initial=before.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===workerId);
    assert.equal(initial.outcome.effect,'unknown');
    assert.equal(initial.resultRef,undefined);
    assert.ok(before.events.some(e=>e.kind==='findings.published'&&e.attemptId===workerId));
    reply.resolve();const receipt=await late.promise;
    assert.equal(receipt.resultRef,modelRef);
    assert.ok(receipt.findings.some(f=>f.findingId==='late-note'&&f.supports.includes(modelRef)));
    assert.ok(receipt.observations.some(o=>o.ref===newRef));
    const saved=await store.load(id);assert.equal(saved.status,'cancelled');
    assert.deepEqual(saved.events.find(e=>e.eventId===initial.eventId),initial);
    for(const ref of [modelRef,secondaryRef,newRef])assert.equal(saved.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ref).length,1);
    assert.equal(saved.events.flatMap(e=>e.observations??[]).find(o=>o.ref===secondaryRef).value,'Original evidence');
    detached.resolve();await fx.api.close();await store.close();await store.open();
    const reopened=await store.load(id);
    assert.ok(reopened.events.some(e=>e.eventId===receipt.eventId&&e.resultRef===modelRef));
    assert.deepEqual(fx.respondErrors,[]);
  }finally{reply.resolve();detached.resolve();await fx.api.close();await store.close();}
}));

test('C34R1 A01/A08 queued publications behind cancellation cannot commit',{timeout:10000},()=>withOwnedRun('C34R1-queued-stop',async directory=>{
  const store=createOperationStateStore(directory);await store.open();
  const ready=Promise.withResolvers(),entered=Promise.withResolvers(),release=Promise.withResolvers(),nativeRelease=Promise.withResolvers();
  let port,ref;
  const fx=setup({store:{...store,async commit(id,revision,next,...rest){
    if(next.events.at(-1)?.kind==='operation.cancelled'){entered.resolve();await release.promise;}
    return store.commit(id,revision,next,...rest);
  }},maxInvocations:1,async respond(inv,_count,observe){
    port=inv.publishFindings;ref=observe({ref:'queued',kind:'provider_tool',sourceId:'fixture',completeness:'complete',value:'Queued'});
    ready.resolve();await nativeRelease.promise;return final(inv);
  }});
  try{
    const running=await fx.api.submit(request());await ready.promise;
    const cancel=fx.api.cancel(running.operation.operationId);cancel.catch(()=>{});await entered.promise;
    const pending=['a','b'].map(findingId=>port({findings:[{findingId,subject:'task',claim:'Not admitted',supports:[ref]}]}));
    release.resolve();await cancel;
    assert.deepEqual(await Promise.all(pending),[{kind:'rejected',reason:'closed'},{kind:'rejected',reason:'closed'}]);
    nativeRelease.resolve();const saved=await running.completion;
    assert.equal(saved.status,'cancelled');assert.equal(saved.events.filter(e=>e.kind==='findings.published').length,0);
    await fx.api.close();
    assert.equal(store.ownsOperation(saved.operationId),false);
  }finally{release.resolve();nativeRelease.resolve();await fx.api.close();await store.close();}
}));

test('C34R1 AR01/AR04/AR06/AR07 owned artifact publication and finished retention preserve notes and identity',{timeout:10000},()=>withOwnedRun('C34R1-retention',async directory=>{
  const store=createOperationStateStore(directory);await store.open({maxBytes:0});
  let ref,artifact;
  const fx=setup({store,maxInvocations:3,async respond(inv,count){
    if(count===1){
      ref=await inv.contextAccess.captureArtifact(Buffer.from('Retained until terminal'));
      assert.ok(ref);
      const findings=['first','second'].map(findingId=>({findingId,subject:'task',claim:'Saved',supports:[ref]}));
      assert.equal((await inv.publishFindings({findings})).kind,'committed');
      assert.equal((await inv.publishFindings({findings})).kind,'previously_committed');
      const current=await store.load(inv.operationId);
      artifact=current.events.flatMap(e=>e.observations??[]).find(o=>o.ref===ref).artifact;
      assert.equal(await store.artifactPresence(artifact,inv.operationId),'present');
      return final(inv);
    }
    assert.equal((await inv.contextAccess.fetch('finding:first')).kind,'available');
    const missing=await inv.contextAccess.fetch(ref);
    assert.equal(missing.kind,'unavailable');
    assert.equal(missing.reason,'retention');
    return final(inv);
  }});
  try{
    const saved=await(await fx.api.submit(request())).completion;
    assert.equal(saved.status,'finished');
    const bodies=saved.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ref);
    assert.equal(bodies.length,1);assert.equal(await store.artifactPresence(artifact,saved.operationId),'present');
    await store.acquireOperation(saved.operationId);
    assert.equal(await store.artifactPresence(artifact,saved.operationId),'retention');
    await store.releaseOperation(saved.operationId);
    const reopened=await store.load(saved.operationId);
    assert.deepEqual(JSON.parse(JSON.stringify(reopened.events)),JSON.parse(JSON.stringify(saved.events)));
    const continued=await(await fx.api.resume(saved.operationId,{requestId:'next',text:'Continue'})).completion;
    assert.equal(continued.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    assert.equal(continued.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ref).length,1);
    assert.equal(continued.events.filter(e=>e.kind==='findings.published').length,1);
  }finally{await fx.api.close();await store.close();}
}));


test('C34R1 R04-R06 concurrent large supporting artifact preparation keeps owned bytes and registers once',{timeout:20000},t=>withOwnedRun('C34R1-large-publication',async directory=>{
  const store=createOperationStateStore(directory),peer=createOperationStateStore(directory);
  await Promise.all([store.open({maxBytes:0}),peer.open({maxBytes:0})]);
  const entered=Promise.withResolvers(),release=Promise.withResolvers();
  let reads=0,readBytes=0,readMs=0,refs;
  const fx=setup({maxInvocations:1,context:{captureMaxBytes:8*1024*1024},
    store:{...store,async readArtifact(ref,max,id){
      if(++reads===2)entered.resolve();
      await release.promise;
      const start=performance.now();
      const result=await store.readArtifact(ref,max,id);
      readMs+=performance.now()-start;
      if(result.kind==='available')readBytes+=result.bytes.byteLength;
      return result;
    }},
    async respond(inv){
      refs=[];
      for(const [mib,byte] of [[7,41],[8,42],[2,43]])refs.push(await inv.contextAccess.captureArtifact(Buffer.alloc(mib*1024*1024,byte)));
      assert.ok(refs.every(Boolean));
      const note=(id,supports)=>({findingId:id,subject:'fixture',claim:id,supports});
      assert.deepEqual(await inv.publishFindings({findings:[note('over-budget',refs)]}),{kind:'rejected',reason:'budget'});
      assert.equal(reads,0);
      const supports=refs.slice(0,2);
      const requests=['a','b'].map(id=>({findings:[note(id,supports)]}));
      const receipts=await Promise.all(requests.map(input=>inv.publishFindings(input)));
      assert.deepEqual(receipts.map(r=>r.kind),['committed','committed']);
      const before=reads;
      assert.deepEqual(await inv.publishFindings(requests[0]),{kind:'previously_committed',refs:['finding:a']});
      assert.equal(reads,before);
      return final(inv);
    }});
  try{
    const work=await fx.api.submit(request());const id=work.operation.operationId;
    await entered.promise;
    assert.equal(store.ownsOperation(id),true);
    await assert.rejects(peer.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
    release.resolve();
    const saved=await work.completion;assert.equal(saved.status,'finished');assert.deepEqual(fx.respondErrors,[]);
    const publications=saved.events.filter(e=>e.kind==='findings.published');
    assert.equal(publications.length,2);
    assert.deepEqual(publications.flatMap(e=>e.observations??[]).map(o=>o.ref),refs.slice(0,2));
    assert.deepEqual(publications.map(e=>(e.observations??[]).length).sort(),[0,2]);
    for(const ref of refs)assert.equal(saved.events.flatMap(e=>e.observations??[]).filter(o=>o.ref===ref).length,1);
    assert.equal(reads,4);assert.equal(readBytes,30*1024*1024);
    t.diagnostic('C34R1_ARTIFACT '+JSON.stringify({supportBytes:15*1024*1024,concurrentCalls:2,reads,readBytes,readMs}));
    await fx.api.close();await peer.acquireOperation(id);await peer.releaseOperation(id);
  }finally{release.resolve();await fx.api.close();await Promise.all([store.close(),peer.close()]);}
}));

test('C34R1 A06 shutdown drains owned artifact preparation without admitting a late publication',{timeout:15000},()=>withOwnedRun('C34R1-shutdown-publication',async directory=>{
  const store=createOperationStateStore(directory),peer=createOperationStateStore(directory);
  await Promise.all([store.open(),peer.open()]);
  const entered=Promise.withResolvers(),release=Promise.withResolvers(),cancelled=Promise.withResolvers(),receipt=Promise.withResolvers();
  const fx=setup({maxInvocations:1,store:{...store,
    async readArtifact(ref,max,id){entered.resolve();await release.promise;return store.readArtifact(ref,max,id);},
    async commit(id,revision,next,...rest){
      const result=await store.commit(id,revision,next,...rest);
      if(result.kind==='committed'&&next.events.at(-1)?.kind==='operation.cancelled')cancelled.resolve();
      return result;
    }},async respond(inv){
      const ref=await inv.contextAccess.captureArtifact(Buffer.from('Shutdown support'));
      receipt.resolve(await inv.publishFindings({findings:[{findingId:'closed',subject:'fixture',claim:'Not admitted',supports:[ref]}]}));
      return final(inv);
    }});
  try{
    const work=await fx.api.submit(request());const id=work.operation.operationId;await entered.promise;
    let closed=false;
    const shutdown=fx.api.close().then(()=>{closed=true;});
    await cancelled.promise;
    await assert.rejects(peer.acquireOperation(id),{code:'STATE_STORE_IN_USE'});
    assert.equal(closed,false);
    release.resolve();
    assert.deepEqual(await receipt.promise,{kind:'rejected',reason:'closed'});
    await shutdown;await work.completion;
    const saved=await store.load(id);assert.equal(saved.status,'cancelled');
    assert.ok(!saved.events.some(e=>e.kind==='findings.published'));
    await peer.acquireOperation(id);await peer.releaseOperation(id);
  }finally{release.resolve();await fx.api.close();await Promise.all([store.close(),peer.close()]);}
}));

test('C35-R8 scoped snapshot and artifacts remain readable during writer handle close',{timeout:10000},()=>
  withOwnedRun('C35R7-read-during-release',async directory=>{
    const {default:fs}=await import('node:fs');
    const {syncBuiltinESMExports}=await import('node:module');
    const originalOpen=fs.promises.open;
    const producer=createOperationStateStore(directory),store=createOperationStateStore(directory);
    await Promise.all([producer.open(),store.open()]);
    const bytes=Buffer.alloc(512*1024,7);
    let ref;
    const {api}=setup({store:producer,idPrefix:'release-',context:{captureMaxBytes:bytes.length},async respond(invocation){
      ref=await invocation.contextAccess.captureArtifact(bytes);
      assert.ok(ref);
      return final(invocation);
    }});
    const peer=createOperationStateStore(directory);
    await peer.open();
    const entered=Promise.withResolvers(), proceed=Promise.withResolvers();
    let released, inFlight, pauseArtifact=false, captureWriterHandle=false;
    const artifactEntered=Promise.withResolvers(), artifactProceed=Promise.withResolvers();
    try{
      const state=await(await api.submit(request())).completion;
      await api.close();
      await producer.close();
      const path=operationDirectory(directory,state.operationId);
      const saved=await store.load(state.operationId);
      const receipt=saved.events.flatMap(event=>event.observations??[]).find(item=>item.ref===ref);
      assert.ok(receipt?.artifact);
      ref=receipt.artifact;
      const id=state.operationId;
      const port=(selected,isActive=()=>true,maxBytes=2*1024*1024)=>bindContextAccess({
        state:saved,store,maxBytes,profileId:'primary',attemptId:'reader',selected,
        isActive,newId:()=>'reader-item',now:()=>1,receive(){},
      });
      const checkFetch=async()=>{
        const access=port();
        const full=await access.fetch(receipt.ref);
        assert.equal(full.kind,'available');
        assert.deepEqual(full.bytes,bytes);
        assert.deepEqual(full.item.provenance,receipt.provenance);
        const range=await access.fetch(receipt.ref,undefined,{offset:2});
        assert.equal(range.kind,'chunk');
        assert.deepEqual(Buffer.from(range.base64,'base64'),bytes.subarray(2));
        assert.deepEqual(range.item.provenance,receipt.provenance);
        assert.equal(range.offset,2);
        assert.equal(range.totalBytes,bytes.length);
        assert.equal(range.nextOffset,undefined);
      };
      const checkArtifact=async reader=>{
        assert.deepEqual(await reader.readArtifact(ref,bytes.length,id),{kind:'available',bytes});
        assert.deepEqual(await reader.readArtifactSlice(ref,1,3,id),{kind:'available',bytes:bytes.subarray(1,4)});
        assert.equal(await reader.artifactPresence(ref,id),'present');
      };
      const artifactPath=join(path,'artifact-'+ref.ref.slice(7)+'.blob');
      const io={artifactOpens:0,artifactCloses:0,reads:0,bytesRead:0,directoriesOpened:0,directoriesClosed:0};
      const measure=async(label,work)=>{
        const start=performance.now(), before={...io};
        const result=await Promise.allSettled([work()]);
        const delta=Object.fromEntries(Object.keys(io).map(key=>[key,io[key]-before[key]]));
        if(process.env.RO_C35R8_MEASURE)console.log('C35R8_STORE '+JSON.stringify({
          phase:label,rssBytes:process.memoryUsage().rss,heapBytes:process.memoryUsage().heapUsed,result:result[0].reason?.reason??result[0].status,elapsedMs:performance.now()-start,...delta,
        }));
        assert.equal(delta.artifactOpens,delta.artifactCloses);
        assert.equal(delta.directoriesOpened,delta.directoriesClosed);
        return {error:result[0].reason,delta};
      };
      fs.promises.open=async(file,...args)=>{
        const handle=await originalOpen(file,...args);
        if(String(file)===artifactPath){
          io.artifactOpens++;
          const read=handle.read.bind(handle),close=handle.close.bind(handle);
          handle.read=async(...parameters)=>{
            if(pauseArtifact){
              pauseArtifact=false;
              artifactEntered.resolve();
              await artifactProceed.promise;
            }
            const result=await read(...parameters);
            io.reads++;
            io.bytesRead+=result.bytesRead;
            return result;
          };
          handle.close=async()=>{await close();io.artifactCloses++;};
        }
        if(String(file)===path&&released){
          io.directoriesOpened++;
          const close=handle.close.bind(handle);
          handle.close=async()=>{await close();io.directoriesClosed++;};
        }
        if(String(file)===path&&captureWriterHandle){
          captureWriterHandle=false;
          const close=handle.close.bind(handle);
          handle.close=async()=>{
            entered.resolve();
            await proceed.promise;
            await close();
          };
        }
        return handle;
      };
      syncBuiltinESMExports();
      captureWriterHandle=true;
      await store.acquireOperation(state.operationId,false,false);
      const sample=async reader=>{
        await checkArtifact(reader);
        for(const offset of [4,8,16]){
          assert.deepEqual(await reader.readArtifactSlice(ref,offset,3,id),
            {kind:'available',bytes:bytes.subarray(offset,offset+3)});
        }
      };
      const open=await measure('open writer',()=>sample(store));
      assert.ifError(open.error);
      assert.equal(open.delta.bytesRead,bytes.length,'the second range hits the writer cache');
      // An inode replacement forces verification even when bytes are unchanged.
      const temporary=artifactPath+'.replacement';
      await fs.promises.writeFile(temporary,bytes);
      await fs.promises.rename(temporary,artifactPath);
      pauseArtifact=true;
      inFlight=store.readArtifactSlice(ref,1,3,id);
      void inFlight.catch(()=>{});
      await Promise.race([artifactEntered.promise,inFlight.then(()=>assert.fail('Expected full verification after inode replacement'))]);
      released=store.releaseOperation(state.operationId);
      await entered.promise;
      assert.equal(store.ownsOperation(state.operationId),true);
      assert.deepEqual(await store.load(state.operationId),saved);
      await assert.rejects(peer.acquireOperation(id,false,false),error=>error.code==='STATE_STORE_IN_USE');
      const historical=await measure('peer reader',()=>sample(peer));
      assert.ifError(historical.error);
      const during=await measure('held release',()=>sample(store));
      if(!during.error){
        await assert.rejects(store.acquireOperation(id,false,false),error=>error.code==='STATE_STORE_IN_USE');
        assert.deepEqual(await port(new Set()).fetch(receipt.ref),{kind:'unavailable',reason:'denied'});
        assert.deepEqual(await port(undefined,()=>false).fetch(receipt.ref),{kind:'unavailable',reason:'closed'});
        const [snapshot]=await snapshotFiles(directory);
        const moved=path+'.moved';
        await copyFile(join(directory,snapshot),join(directory,basename(snapshot)));
        await copyFile(artifactPath,join(directory,basename(artifactPath)));
        await rename(path,moved);
        try{
          await assert.rejects(store.readArtifact(ref,bytes.length,id),error=>error.reason==='absent');
        }finally{
          await rename(moved,path);
        }
        const duplicateRelease=store.releaseOperation(id);
        try{
          await checkFetch();
          assert.deepEqual(await port(undefined,()=>true,65536).fetch(receipt.ref),{kind:'unavailable',reason:'budget'});
        }finally{
          proceed.resolve();
          await duplicateRelease;
        }
      }
      proceed.resolve();
      await released;
      artifactProceed.resolve();
      assert.deepEqual(await inFlight,{kind:'available',bytes:bytes.subarray(1,4)});
      await checkArtifact(store);
      assert.equal(store.ownsOperation(id),false);
      await peer.acquireOperation(id,false,false);
      await checkArtifact(peer);
      await assert.rejects(store.acquireOperation(id,false,false),error=>error.code==='STATE_STORE_IN_USE');
      await peer.releaseOperation(id);
      await store.acquireOperation(id,false,false);
      const reacquired=await measure('reacquired',()=>sample(store));
      assert.ifError(reacquired.error);
      assert.equal(reacquired.delta.bytesRead,bytes.length);
      assert.ifError(during.error);
      await store.close();
      await assert.rejects(store.readArtifact(ref,bytes.length,id),error=>error.reason==='closed');
    }finally{
      proceed.resolve();
      artifactProceed.resolve();
      await Promise.allSettled([inFlight]);
      fs.promises.open=originalOpen;
      syncBuiltinESMExports();
      await released;
      await api.close();
      await producer.close();
      await store.close();
      await peer.close();
    }
  }));
