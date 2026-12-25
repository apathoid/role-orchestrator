import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, final } from '../fixtures/application.js';
import { request, outcome } from '../fixtures/core.js';
import { prepareUserContent } from '../../src/application/user-content.js';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';
const peer=fileURLToPath(new URL('./c36r6-worker-peer.js',import.meta.url));
for(const mode of ['skill','link','proposal-finding','published-finding']) test('C36R6 SDK receiver selected '+mode,{timeout:15000},async t=>{
 const root=await mkdtemp(join(tmpdir(),'c36r6-receiver-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const trace=join(root,'prompt');
 const follow={requestId:'follow',content:[{kind:'text',text:'before'},{kind:'link',uri:'fixture:ordered',mediaType:'text/plain'},{kind:'text',text:'after'}]};
 const finding={findingId:'selected',subject:'Source',claim:'selected-finding-body'};
 const ref=mode==='link'?prepareUserContent(follow).input.content[1].ref
   :mode==='skill'?'host:user-skill:request-1':'finding:'+finding.findingId;
 let calls=0,resolutions=0;
 const worker=createAcpProvider({providerId:'fixture',orderedContent:true,resolveAttachment:async()=>{resolutions++;return {type:'resource_link',name:'extra',uri:'fixture:extra'};},configuration:{launch:{command:process.execPath,args:[peer,trace]}}});
 const controller={supportsOrderedContent:true,async describe(){return {providerId:'fixture',maxConcurrency:2,capabilities:{'input.attachments':{support:'supported',source:'configured'}}};},async open(){return {};},async close(){},async cancel(){},async invoke(_session,i){
   calls++;if(calls!==(mode==='link'?2:1))return final(i);
   if(mode==='published-finding') {
     const publication=await i.publishFindings({findings:[finding]});
     assert.equal(publication.kind,'committed');
   }
   const bridge=await startMcpBridge({...i,controllerDelivery:'intent_mcp'});
   try {
     const intent={
       additions:[{kind:'delegate',actionId:'task',roleId:'fixture-worker',profileId:'primary',objective:'Read',expectedResult:'Report',contextRefs:[ref]}],
       waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'task'}]},
       ...(mode==='proposal-finding'&&{findings:[finding]}),
     };
     const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:bridge.decisionToolName,arguments:{intent}}})});
     const receipt=JSON.parse((await response.json()).result.content[0].text);assert.equal(receipt.registered,true);
     const selected=await bridge.finalizeDecision();assert.equal(selected.kind,'intent');
     return {dispatchCertainty:'sent',outcome:outcome(i.attemptId),controllerDeclaration:{kind:'intent',proposalRef:selected.proposalRef,value:structuredClone(selected.value)}};
   }finally{bridge.close();}
 }};
 const f=setup({provider:controller,providerFor:()=>worker,maxInvocations:6});
 try {
   let state=await(await f.api.submit(request({agentSkill:{name:'example',path:'docs/example',source:'project'},attachments:[{ref,mediaType:'text/plain'}]}))).completion;
   if(mode==='link')state=await(await f.api.resume(state.operationId,follow)).completion;
   const raw=await readFile(trace,'utf8').catch(()=>undefined);
   assert.ok(raw,JSON.stringify({events:state.events,attempts:state.attempts,errors:f.respondErrors}));
   const prompts=raw.trim().split('\n').map(JSON.parse);
   assert.equal(prompts.length,1);assert.equal(resolutions,0);
   const text=prompts[0].filter(x=>x.type==='text').map(x=>x.text).join('\n');
   assert.equal(text.includes('docs/example'),mode==='skill');
   assert.equal(text.includes(finding.claim),mode.endsWith('finding'));
   assert.deepEqual(prompts[0].filter(x=>x.type==='resource_link').map(x=>x.uri),mode==='link'?['fixture:ordered']:[]);
   assert.equal(state.events.some(x=>x.kind==='controller.invalid_proposal'),false);
 } finally{await f.api.close();}
});
