import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {withOwnedRun,root} from '../../scripts/owned-run.mjs';
import {setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';
import {createAcpProvider} from '../../src/adapters/acp/provider.js';
import {createCatalog,decodeConfiguration} from '../../src/main/index.js';
import {startMcpBridge,retrievalDetail} from '../../src/adapters/mcp-bridge.js';

test('C36R20 D01 real Worker with retrieval-only original grant receives role-specific MCP help',
  {timeout:15000},()=>withOwnedRun('C36R20-help',async cwd=>{
    const trace=join(cwd,'wire.jsonl');
    await writeFile(trace,'');
    const config=await decodeConfiguration(JSON.stringify({schemaVersion:1,controllerProfile:'primary',
      profiles:{primary:{provider:'fixture',model:'fake'}},roles:{reader:{instructions:'Read granted records only.',preferredProfiles:['primary']}},
      providers:{fixture:{adapter:'acp',launch:{command:'fixture'}}}}));
    assert.equal(config.kind,'accepted');
    const provider=createAcpProvider({providerId:'fixture',configuration:{controllerIntent:'prefer_mcp',mcpBridge:true,
      launch:{command:process.execPath,args:[join(root,'tests/fixtures/c36r20-help-peer.js'),trace]}}});
    const fx=setup({provider,catalog:createCatalog(config.value),maxInvocations:6});
    try{
      const state=await(await fx.api.submit(request({workspaceContext:{cwd},text:'user-original-r20-granted'}))).completion;
      assert.equal(state.assessment?.answer,'done',JSON.stringify(state.waiting));
      const rows=(await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
      assert.deepEqual(rows.map(r=>r.type),['controller','worker','controller']);
      const worker=rows[1];
      assert.deepEqual([worker.inline,worker.found,worker.dir,worker.denied],
        [false,'user-original-r20-granted',['request-1'],{kind:'unavailable',reason:'denied'}]);
      assert.deepEqual(worker.help.items.map(i=>[i.topic,i.status]),
        [['original_input','available'],['context','available'],['history','available']]);
      assert.equal(worker.help.nextCursor,3);
      assert.match(worker.help.items[0].description,/recordKind.*user/);
      assert.match(worker.help.items[0].description,/context_list.*context_fetch/);
      assert.match(worker.help.items[1].description,/contextRefs.*accessibleRefs/);
      assert.doesNotMatch(JSON.stringify(worker.help),/nextController|submit_decision|catalog_list/);
      assert.deepEqual(worker.next.items,[
        {topic:'worker_selection',status:'unavailable'},{topic:'completion',status:'unavailable'},
        {topic:'unknown-topic',status:'unknown'}]);
      assert.equal(worker.next.nextCursor,undefined);
      assert.equal(state.attempts.length,3);
      assert.equal(state.events.filter(e=>e.kind==='findings.published').length,0);
      assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,2);
    }finally{await fx.api.close();}
  }));

test('C36R20 D01 help uses actual Worker-side aliases; no history port means no retrieval guidance',async()=>{
  let externalCalls=0,reads=0,active=true;
  const externalTools={list:()=>['ro_help','context_list','context_fetch'].map(id=>({
    id,description:'External fixture',effect:'read',inputSchema:{type:'object'},
  })), async call(){externalCalls++;return {status:'completed',effect:'none'};}};
  for(const enabled of [true,false]){
    const contextAccess=enabled?{
      list(){reads++;throw Error('help must not query history');},
      fetch(){reads++;throw Error('help must not query history');},
    }:undefined;
    const bridge=await startMcpBridge({kind:'delegate',signal:new AbortController().signal,
      ...(contextAccess&&{contextAccess}),externalTools,isActive:()=>active,
      // Supply evidence access in the negative case to keep a real help tool.
      evidenceAccess:{list(){reads++;throw Error('help must not query evidence');}},
    });
    try{
      const call=async(name,args)=>{
        const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
          body:JSON.stringify({jsonrpc:'2.0',id:10,method:'tools/call',params:{name,arguments:args}})});
        assert.equal(res.status,200);return JSON.parse((await res.json()).result.content[0].text);
      };
      assert.equal(bridge.helpToolName,'role_orchestrator_ro_help');
      const page=await call(bridge.helpToolName,{topics:['original_input','context','history']});
      if(enabled){
        assert(page.items.every(i=>i.status==='available'));
        assert.match(page.items[0].description,/role_orchestrator_context_list/);
        assert.match(page.items[0].description,/role_orchestrator_context_fetch/);
        assert.match(retrievalDetail(true,bridge,'delegate'),/role_orchestrator_context_list/);
        assert.doesNotMatch(JSON.stringify(page),/nextController/);
      }else assert(page.items.every(i=>i.status==='unavailable'));
      assert.equal(reads,0);assert.equal(externalCalls,0);
      await call('ro_help',{});
      assert.equal(externalCalls,1);
      active=false;
      assert.deepEqual(await call(bridge.helpToolName,{topics:['context']}),{kind:'unavailable',reason:'closed'});
    }finally{bridge.close();active=true;externalCalls=0;}
  }
});
