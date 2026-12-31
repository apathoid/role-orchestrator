import assert from 'node:assert/strict';
import test from 'node:test';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createAcpProvider} from '../../src/main/index.js';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {prepareUserContent} from '../../src/application/user-content.js';
import {catalogDirectory} from '../../src/application/catalog-projection.js';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';

test('R21 reject lossy embedded original, preserve valid supplementary Unicode',()=>{
  const prepare=data=>prepareUserContent({requestId:'same',content:[{kind:'resource',uri:'fixture:resource',mediaType:'text/plain',encoding:'utf8',data}]});
  assert.equal(prepare('A\uD800Z').kind,'rejected');
  for(const literal of ['A\uFFFDZ','A🪙Z']){
    const result=prepare(literal);
    assert.equal(result.kind,'accepted');
    assert.equal(Buffer.from(result.payloads[0].bytes).toString('utf8'),literal);
    assert.deepEqual(result.payloads,prepare(literal).payloads);
  }
});
test('R21 preserve ordered text offsets and per-block byte budget',()=>{
  const content=['a','\ud83e','\ude99','z'].map(text=>({kind:'text',text}));
  const good=prepareUserContent({requestId:'blocks',content},8);
  assert.equal(good.kind,'accepted');
  assert.equal(good.input.text,'a🪙z');
  assert.deepEqual(good.input.content.map(({start,end})=>[start,end]),[[0,1],[1,2],[2,3],[3,4]]);
  assert.equal(prepareUserContent({requestId:'blocks',content},7).kind,'rejected');
});
test('R21 compact Catalog fits exact final serialized budget',()=>{
  const profile=id=>({kind:'profile',value:{profileId:id,providerId:'fixture',model:'fake'}});
  const role=id=>({kind:'role',value:{id,instructions:'Steer',preferredProfiles:['primary']}});
  for(const id of ['r'.repeat(8050),'🪙'.repeat(2000)+'"\\']){
    const entries=[profile('primary'),profile('a'.repeat(17000)),role(id)];
    const expected={kind:'available',roles:[{id,profiles:['primary']}],profiles:[],skills:[],tools:[],omitted:{profiles:2}};
    const bytes=Buffer.byteLength(JSON.stringify(expected));
    const exact=catalogDirectory(entries,bytes);
    assert.equal(exact.roles[0]?.id,id);
    assert.ok(Buffer.byteLength(JSON.stringify(exact))<=bytes);
    assert.equal(catalogDirectory(entries,bytes-1).roles.length,0);
  }
});
const peer=fileURLToPath(new URL('../fixtures/c36r21-message-peer.js',import.meta.url));
for(const mode of ['link','image','empty','text','repeat-known','unknown','count']){
  test('R21 actual native message and tool boundaries: '+mode,{skip:process.platform!=='linux'},()=>withOwnedRun('r21-message',async cwd=>{
    const diagnostics=[];
    const provider=createAcpProvider({providerId:'fixture',promptReporter:(_inv,phase,details)=>{if(phase==='reply')diagnostics.push(details);},configuration:{controllerIntent:'text',launch:{command:process.execPath,args:[peer,mode]}}});
    const path=join(cwd,'store'),store=createOperationStateStore(path);
    await store.open();const {api}=setup({provider,store,maxInvocations:1});
    let id;
    try{const submitted=await api.submit(request({workspaceContext:{cwd}}));id=submitted.operation.operationId;await submitted.completion;}
    finally{await api.close();await store.close();}
    const cold=createOperationStateStore(path);await cold.open();
    try{
      const state=await cold.load(id);
      const obs=state.events.flatMap(e=>e.observations??[]);
      const end=obs.find(o=>o.providerRef==='acp-stop').value;
      if(['link','image','empty','unknown'].includes(mode))assert.notEqual(state.assessment?.answer,'OLD');
      if(['text','repeat-known','count'].includes(mode))assert.equal(state.assessment?.answer,'NEW');
      if(mode==='repeat-known')assert.equal(end.resultTruncated,false);
      if(mode==='unknown')assert.equal(end.resultTruncated,true);
      if(mode==='count'){
        assert.equal(diagnostics[0].observedToolCount,70);
        assert.equal(diagnostics[0].observedToolUpdates,140);
        assert.equal(diagnostics[0].observedTerminalUpdates,70);
      }
      if(mode==='repeat-known'||mode==='unknown')assert.equal(diagnostics[0].observedToolCount,'unknown');

    }finally{await cold.close();}
  }));
}

test('R21 advisory preflight flags invalid Worker assignments without admitting or rejecting a Decision',async()=>{
  const {bindControllerPreflight}=await import('../../src/application/controller-preflight.js');
  const entries=[{kind:'role',value:{id:'role',instructions:'fixture',preferredProfiles:['allowed']}},
    {kind:'profile',value:{profileId:'allowed',providerId:'fixture',model:'fake'}},
    {kind:'profile',value:{profileId:'other',providerId:'fixture',model:'fake'}}];
  const check=bindControllerPreflight({requestId:'request',events:[],observations:[],profileId:'allowed',isActive:()=>true,catalog:()=>entries});
  const result=check({additions:[
    {roleId:'role',profileId:'allowed',contextRefs:[]},
    {roleId:'role',profileId:'other',contextRefs:[]},
    {roleId:'missing',profileId:'allowed',contextRefs:[]},
  ]});
  assert.equal(result.kind,'checked');
  assert.equal(result.advisory,true);
  assert.deepEqual(result.issues.map(i=>i.path),['$.additions[1].roleId','$.additions[2].roleId']);
});


test('R21 exact compact pair reaches actual no-MCP ACP prompt',{skip:process.platform!=='linux'},()=>withOwnedRun('r21-catalog-wire',async cwd=>{
  const profile=id=>({kind:'profile',value:{profileId:id,providerId:'fixture',model:'fake'}});
  const envelope=id=>({kind:'available',roles:[{id,profiles:['primary']}],profiles:[],skills:[],tools:[],omitted:{profiles:2}});
  const id='r'.repeat(8192-Buffer.byteLength(JSON.stringify(envelope(''))));
  const records=[profile('primary'),profile('a'.repeat(17000)),{kind:'role',value:{id,instructions:'Steer',preferredProfiles:['primary']}}];
  for(const extra of ['', 'r']){
    const entries=[...records.slice(0,2),{...records[2],value:{...records[2].value,id:id+extra}}];
    const trace=join(cwd,'catalog.json');
    const provider=createAcpProvider({providerId:'fixture',configuration:{controllerIntent:'text',mcpBridge:false,launch:{command:process.execPath,args:[peer,'catalog',trace]}}});
    const {api}=setup({provider,catalog:{async list(){return entries;},async resolve(){}},maxInvocations:1,
      authority:{reference:'fixture-authority',authorize(){return 'ALLOWED';},authorizeOperationManagement(){return 'ALLOWED';}}});
    try{
      const state=await(await api.submit(request({workspaceContext:{cwd}}))).completion;
      assert.equal(state.assessment?.answer,'NEW');
      const actual=JSON.parse(await readFile(trace,'utf8'));
      assert.ok(Buffer.byteLength(JSON.stringify(actual))<=8192);
      if(!extra)assert.deepEqual(actual,envelope(id));
      else assert.deepEqual(actual.roles,[]);
    }finally{await api.close();}
  }
}));
