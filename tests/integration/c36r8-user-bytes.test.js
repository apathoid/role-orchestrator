import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setup,final} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';
import {prepareUserContent} from '../../src/application/user-content.js';
import {attachmentBlocks} from '../../src/adapters/acp/input.js';

const supported={support:'supported',source:'negotiated'};
for (const kind of ['image','audio','resource','link']) for (const collision of [false,true]) {
  test(`C36R8 user bytes ${kind} collision=${collision}`,async t=>{
    const dir=await mkdtemp(join(tmpdir(),'c36r8-user-bytes-'));
    const store=createLocalStateStore(dir); await store.open();
    t.after(async()=>{await store.close();await rm(dir,{recursive:true,force:true})});
    const block=kind==='link'?{kind,uri:'fixture:ordered'}:kind==='resource'
      ?{kind,uri:'fixture:ordered',mediaType:'text/plain',encoding:'utf8',data:'привет'}
      :{kind,mediaType:kind==='image'?'image/png':'audio/wav',encoding:'binary',data:'AAEC/w=='};
    const input={requestId:'next',content:[{kind:'text',text:'next input'},block]};
    const prepared=prepareUserContent(input);
    assert.equal(prepared.kind,'accepted');
    const ref=prepared.input.content[1].ref;
    const calls=[];
    const provider={supportsOrderedContent:true,async describe(){return {providerId:'fixture',maxConcurrency:2,capabilities:{'input.attachments':supported,'input.audio':supported,'input.image':supported}}},async open(){return {}},async cancel(){},async close(){},async invoke(h,i){
      const issues=[];
      const blocks=await attachmentBlocks(i,{promptCapabilities:{image:true,audio:true,embeddedContext:true}},async()=>({type:'resource_link',name:'legacy',uri:'fixture:legacy'}),i.signal,undefined,undefined,x=>issues.push(x));
      calls.push({blocks,issues});return final(i);
    }};
    const {api}=setup({provider,store,maxInvocations:4});
    try {
      const first=await (await api.submit(request({attachments:[{ref:collision?ref:'legacy',mediaType:'text/plain'}]}))).completion;
      const next=await (await api.resume(first.operationId,input)).completion;
      assert.equal(next.status,'finished'); assert.equal(calls.length,2);
      const segment=next.events.find(e=>e.kind==='operation.continued').input.content[1];
      if(kind!=='link'){
        const saved=await store.readArtifact(segment.payload,segment.payload.size,first.operationId);
        assert.equal(saved.kind,'available');
        assert.deepEqual(Buffer.from(saved.bytes),Buffer.from(block.data,block.encoding==='utf8'?'utf8':'base64'));
      }
      assert.deepEqual(calls[1].issues,[]);
      const delivered=calls[1].blocks.find(b=>b.type===(kind==='link'?'resource_link':kind));
      assert.ok(delivered);
      if(kind==='resource')assert.equal(delivered.resource.text,block.data);
      else if(kind==='link')assert.equal(delivered.uri,block.uri);
      else assert.deepEqual(Buffer.from(delivered.data,'base64'),Buffer.from(block.data,'base64'));
    } finally { await api.close(); }
  });
}
