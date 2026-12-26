import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, watch } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

const peer = fileURLToPath(new URL('./c36r5-acp-peer.js',import.meta.url));
async function waitReady(directory, trace) {
  const changes = watch(directory,{signal:AbortSignal.timeout(5000)});
  try {
    for (;;) {
      const data = await readFile(trace,'utf8').catch(error => { if(error.code !== 'ENOENT') throw error; return ''; });
      if (data.includes('"event":"ready"')) return;
      await changes.next();
    }
  } finally { await changes.return(); }
}

for (const order of ['full-after','descriptor-rotation']) test('C36R6-T10 SDK retains a known terminal update after '+order+' and disk reopen',{timeout:15000},async t => {
  const root=await mkdtemp(join(tmpdir(),'c36r6-acp-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const trace=join(root,'trace');
  await mkdir(join(root,'state'));
  const store=createLocalStateStore(join(root,'state')); await store.open();
  const provider=createAcpProvider({providerId:'fixture',bridge:{'fs/read_text_file':async()=>({content:'fixture'})},configuration:{controllerIntent:'text',launch:{command:process.execPath,args:[peer,trace,'completed',order]}}});
  const f=setup({provider,store});
  let closed=false;
  try {
    const first=await f.api.submit(request({text:'saturated identity'}));
    await Promise.race([waitReady(root,trace),first.completion.then(async state=>assert.fail('prompt ended before barrier: '+JSON.stringify(state.attempts)+' trace '+await readFile(trace,'utf8').catch(()=>'')))]);
    await f.api.cancel(first.operation.operationId);
    await first.completion;
    await f.api.close(); await store.close(); closed=true;
    const reader=createLocalStateStore(join(root,'state')); await reader.open();
    const saved=await reader.load(first.operation.operationId); await reader.close();
    const observations=saved.events.flatMap(event=>event.observations??[]);
    const tools=observations.filter(item=>item.provenance?.kind==='provider_tool');
    const coverage=observations.find(item=>item.value?.kind==='native_capture_coverage')?.value;
    assert.equal(saved.status,'cancelled');
    if (order === 'descriptor-rotation') {
      assert.deepEqual(tools.map(item=>[item.native.nativeToolCallId,item.native.status]),[
        ['other-tool','in_progress'],['rotated-tool','completed'],
      ]);
      assert.equal(coverage?.distinctCalls,2);
      assert.equal(coverage?.evictedDescriptors,1);
    } else {
      assert.equal(tools.length,134);
      assert.deepEqual(tools.filter(item=>item.native.nativeToolCallId==='tool-1').map(item=>item.native.status),['in_progress','completed']);
      assert.equal(coverage?.distinctCalls,'unknown');
      assert.equal(coverage?.omittedDescriptors,0);
      assert.equal(coverage?.evictedDescriptors,0);
    }
    assert.equal(coverage?.retainedPayloadBytes,tools.reduce((total,item)=>
      total+Buffer.byteLength(JSON.stringify(item.value)),0));
  } finally { if(!closed){await f.api.close(); await store.close();} }
});

test('C36R6-T11 SDK retains both Worker terminal updates in order across saturation and Stop',
  {timeout:15000}, async t => {
    const root=await mkdtemp(join(tmpdir(),'c36r6-worker-terminal-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const trace=join(root,'trace');
    const directory=join(root,'state');
    await mkdir(directory);
    const store=createLocalStateStore(directory);
    await store.open();
    let toolCalls=0;
    const worker=createAcpProvider({providerId:'fixture',
      bridge:{'fs/read_text_file':async()=>{toolCalls++;return {content:'fixture'};}},
      configuration:{launch:{command:process.execPath,args:[peer,trace,'failed','worker-pair']}}});
    const actionId='inspect';
    const f=setup({store,providerFor:()=>worker,respond(invocation) {
      return final(invocation,{finalAssessment:undefined,additions:[{
        kind:'delegate',actionId,profileId:'primary',roleId:'fixture-worker',
        objective:'Read the fixture',expectedResult:'Report',contextRefs:[],dependsOn:[],
      }],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:actionId}]}});
    }});
    try {
      const first=await f.api.submit(request());
      await Promise.race([waitReady(root,trace),first.completion.then(state=>
        assert.fail('Worker ended before cancel barrier: '+JSON.stringify(state.attempts)))]);
      await f.api.cancel(first.operation.operationId);
      await first.completion;
      await f.api.close();
      await store.close();

      const reader=createLocalStateStore(directory);
      await reader.open();
      try {
        const saved=await reader.load(first.operation.operationId);
        const attempt=saved.attempts.find(item=>item.actionId===actionId);
        const observations=saved.events.filter(event=>event.outcome?.attemptId===attempt.attemptId)
          .flatMap(event=>event.observations??[]);
        const tools=observations.filter(item=>item.provenance?.kind==='provider_tool');
        const selected=tools.filter(item=>['early-tool','tool-1'].includes(item.native.nativeToolCallId));
        const coverage=observations.find(item=>item.value?.kind==='native_capture_coverage')?.value;
        assert.equal(saved.status,'cancelled');
        assert.equal(toolCalls,1);
        assert.equal(tools.length,136);
        assert.deepEqual(selected.map(item=>[item.native.nativeToolCallId,item.native.status]),[
          ['early-tool','in_progress'],['tool-1','in_progress'],['tool-1','failed'],['early-tool','completed'],
        ]);
        assert.equal(coverage?.distinctCalls,'unknown');
        assert.equal(coverage?.retainedPayloadBytes,tools.reduce((total,item)=>
          total+Buffer.byteLength(JSON.stringify(item.value)),0));
        assert.equal(coverage?.omittedDescriptors,0);
        assert.equal(coverage?.evictedDescriptors,0);
        const events=(await readFile(trace,'utf8')).trim().split('\n').map(line=>JSON.parse(line).event);
        assert.deepEqual(events.slice(-6),['cancel','tool_denied_after_cancel','failed','completed','prompt_response','close']);
      } finally { await reader.close(); }
    } finally { await f.api.close(); await store.close(); }
  });

for (const [order,status] of [['before','completed'],['after','completed'],['after','failed']]) {
  test(`C36R5-T11/T12 SDK ${status} ${order} actual cancel`,{timeout:10000},async t => {
    const root=await mkdtemp(join(tmpdir(),'c36r5-acp-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const trace=join(root,'trace');
    await mkdir(join(root,'state'));
    const store=createLocalStateStore(join(root,'state')); await store.open();
    let toolCalls=0;
    const provider=createAcpProvider({providerId:'fixture',bridge:{'fs/read_text_file':async()=>{toolCalls++;return {content:'fixture'};}},configuration:{controllerIntent:'text',launch:{command:process.execPath,args:[peer,trace,status,order]}}});
    const f=setup({provider,store});
    let closed=false;
    try {
      const first=await f.api.submit(request({text:'r5-cancelled-input-marker'}));
      await Promise.race([waitReady(root,trace),first.completion.then(async state=>assert.fail('prompt ended before barrier: '+JSON.stringify(state.attempts)+' trace '+await readFile(trace,'utf8').catch(()=>'')))]);
      await f.api.cancel(first.operation.operationId);
      await first.completion;
      await f.api.close(); await store.close(); closed=true;
      const calls=(await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
      assert.deepEqual(calls.map(x=>x.event),order==='before'?['tool_allowed','in_progress',status,'ready','cancel','tool_denied_after_cancel','prompt_response','close']:['tool_allowed','in_progress','ready','cancel','tool_denied_after_cancel',status,'prompt_response','close']);
      const reader=createLocalStateStore(join(root,'state')); await reader.open();
      const saved=await reader.load(first.operation.operationId); await reader.close();
      const toolReceipts=saved.events.filter(event=>event.observations?.some(item=>item.provenance?.kind==='provider_tool'));
      const tools=toolReceipts.flatMap(event=>event.observations.filter(item=>item.provenance?.kind==='provider_tool'));
      const observations=saved.events.flatMap(event=>event.observations??[]);
      const stop=observations.find(item=>item.providerRef==='acp-stop')?.value;
      const coverage=observations.find(item=>item.value?.kind==='native_capture_coverage')?.value;
      const toolBytes=tools.reduce((total,item)=>total+Buffer.byteLength(JSON.stringify(item.value)),0);
      t.diagnostic(JSON.stringify({status:saved.status,tools:tools.map(item=>item.native.status),toolBytes,stop,coverage}));
      assert.equal(toolCalls,1);
      assert.equal(saved.status,'cancelled');
      assert.deepEqual(tools.map(item=>item.native.status),['in_progress',status]);
      assert.ok(toolReceipts.every(event=>(event.outcome?.attemptId??event.attemptId)===saved.attempts[0].attemptId));
      assert.equal(new Set(tools.map(item=>item.ref)).size,2);
      assert.equal(stop?.historyBytes,toolBytes);
      assert.equal(stop?.historyOmittedEvents,0);
      assert.equal(saved.events.some(event=>event.kind==='controller.responded'),false);
      const reopened=createLocalStateStore(join(root,'state'));
      await reopened.open();
      const next=setup({provider,store:reopened,idPrefix:'reopened-'});
      try {
        const resumed=await (await next.api.resume(saved.operationId,
          {requestId:'r5-follow-up',text:'r5-follow-up-marker'})).completion;
        assert.equal(resumed.status,'finished',JSON.stringify(resumed.attempts.at(-1)?.outcome));
        assert.equal(resumed.assessment.answer,'restored');
        const later=(await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse).slice(calls.length);
        assert.deepEqual(later,[
          {event:'resume',sessionId:calls.at(-1).sessionId},
          {event:'follow-up',sessionId:calls.at(-1).sessionId,oldInput:false,newInputCount:1},
          {event:'close',sessionId:calls.at(-1).sessionId},
        ]);
        assert.equal(toolCalls,1);
      } finally {
        await next.api.close();
        await reopened.close();
      }
    } finally { if(!closed){await f.api.close(); await store.close();} }
  });
}
