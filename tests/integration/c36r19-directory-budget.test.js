import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {createAcpProvider} from '../../src/adapters/acp/provider.js';
import {createCodexProvider} from '../../src/adapters/cli/codex-provider.js';
import {bindContextAccess,materializeControllerHistory} from '../../src/application/context-access.js';
import {boundContextItem} from '../../src/application/context-bundle.js';
import {createOperation} from '../../src/core/operation.js';
import {setup} from '../fixtures/application.js';
import {request,outcome} from '../fixtures/core.js';

const bytes=x=>Buffer.byteLength(JSON.stringify(x));
const text='漢🚀"\\'.repeat(150),title='read漢'.repeat(50);
const pageItem=page=>({ref:'host:history-page:0',source:'host_observed',completeness:'complete',value:page});
const primary=({native,preview,omittedMetadataFields,...row})=>row;
function fixture(){
  const state=createOperation('s',request({requestId:'ask',text}),'authority',{maxInvocations:4,maxConcurrentInvocations:1});
  const observations=['gap0','match1','gap1','gap2','match2','gap3','match3'].map((ref,i)=>({
    ref,kind:'provider_tool',source:'provider_reported',provenance:{kind:'provider_tool',sourceId:'src'+i,receivedAt:1},
    completeness:'complete',native:{namespace:'provider',nativeToolCallId:'one',kind:ref.startsWith('match')?'read':'edit',
      title,inheritedFields:['title']},value:text}));
  state.events.push({kind:'attempt.outcome',eventId:'e',receivedAt:1,operationId:'s',dispatchCertainty:'sent',
    outcome:outcome('attempt'),observations});
  state.revision=state.events.length;
  const make=selected=>bindContextAccess({state,selected,store:{},maxBytes:4096,profileId:'fixture',attemptId:'reader',
    isActive:()=>true,newId:()=>'',now:()=>1,receive(){}});
  return {state,port:make(),scoped:make(new Set(['match2','match3']))};
}

for(const [name,selection] of [['preview',{recordKind:'user',previewBytes:200}],['native',{nativeKind:'read'}],
  ['preview+native',{nativeKind:'read',previewBytes:200}]]){
  test('C36-R19 history page: exact base/enriched bytes and unchanged query ('+name+')',async()=>{
    const {state,port,scoped}=fixture();
    // The user-only page is terminal; native pages must carry a next cursor.
    const query={...selection,limit:1,direction:selection.recordKind==='user'?'newest':'oldest'};
    const raw=port.list(0,query),receipt=pageItem(raw);
    assert.equal(raw.items.length,1);
    const bare=pageItem({...raw,items:raw.items.map(primary)}),minimum=bytes(bare),full=bytes(receipt);
    assert.ok(full>minimum);
    for(const limit of [minimum-1,minimum,minimum+1,full-1,full,full+1]){
      const stage=await materializeControllerHistory(port,{query},limit,state);
      for(const actual of [stage[0],boundContextItem(receipt,limit)]){
        assert.ok(bytes(actual)<=limit);
        if(limit<minimum){assert.deepEqual(actual.value,{kind:'unavailable',reason:'budget'});continue;}
        assert.equal(actual.value.kind,'available','packing must not drop an accessible row');
        assert.deepEqual({...actual.value,items:actual.value.items.map(primary)},bare.value);
        if(limit<=minimum+1)assert.deepEqual(actual,bare);
        if(limit>=full)assert.equal(JSON.stringify(actual),JSON.stringify(receipt));
        const first=actual.value.items[0];
        if(first.native?.title)assert.deepEqual(first.native.inheritedFields,['title']);
        if(actual.value.nextCursor){
          const next=port.list(actual.value.nextCursor,query);
          assert.equal(next.items[0]?.ref,selection.nativeKind?'match2':undefined);
          assert.equal(port.list(actual.value.nextCursor,{...query,direction:'newest'}).reason,'invalid_cursor');
          assert.equal(scoped.list(actual.value.nextCursor,query).reason,'invalid_cursor');
        }
      }
    }
    assert.deepEqual(port.list(0,query),raw,'direct list retains the original bounded row, without prompt repacking');
    assert.equal((await port.fetch(raw.items[0].receivedSequence)).item.value,text);
  });
}
test('C36-R19 history page: reserve the longest base prefix; sparse progress never skips the next authorized match',async()=>{
  const {state,port,scoped}=fixture();
  const query={nativeKind:'read',previewBytes:200,limit:3,direction:'oldest'};
  const raw=port.list(0,query),rows=raw.items;
  assert.deepEqual(rows.map(i=>i.ref),['match1','match2','match3']);
  const last=rows[1],nextCursor={...raw.cursor,index:last.scanIndex};
  const two={...raw,items:rows.slice(0,2).map(primary),scanned:last.scanIndex-raw.cursor.index,nextCursor};
  const cap=bytes(pageItem(two));
  for(const actual of [boundContextItem(pageItem(raw),cap),(await materializeControllerHistory(port,{query},cap,state))[0]]){
    assert.deepEqual(actual,pageItem(two));
    assert.deepEqual(port.list(actual.value.nextCursor,query).items.map(i=>i.ref),['match3']);
    assert.equal(scoped.list(actual.value.nextCursor,query).reason,'invalid_cursor');
  }
  assert.deepEqual(scoped.list(0,query).items.map(i=>i.ref),['match2','match3']);
  const local=(await materializeControllerHistory(scoped,{query},cap,state))[0];
  assert.ok(local.value.items.length>=1);
  assert.ok(local.value.items.every(row=>['match2','match3'].includes(row.ref)));
  assert.match(local.value.cursor.viewKey,/^scope:/);
});

test('C36-R19 tighter second packing retains non-native omissions and labels omitted native only when it fits',()=>{
  const {port}=fixture(),query={nativeKind:'read',limit:1,previewBytes:200};
  const page=port.list(0,query);
  const original=page.items[0];
  const row={...original,omittedMetadataFields:['other','native.status']};
  const withRow=item=>pageItem({...page,items:[item]});
  const plain={...primary(row),omittedMetadataFields:['other']};
  const marker={...plain,omittedMetadataFields:['other','native']};
  const {preview,...noPreview}=row;
  const first=boundContextItem(withRow(row),bytes(withRow(noPreview)));
  assert.deepEqual(first,withRow(noPreview));
  for(const [limit,expected] of [[bytes(withRow(marker)),marker],[bytes(withRow(marker))-1,plain],[bytes(withRow(plain)),plain]]){
    assert.deepEqual(boundContextItem(first,limit),withRow(expected));
  }
});

test('C36-R19 unaffected MCP context_list returns full authorized preview/native with original scoped cursor',async()=>{
  const {scoped}=fixture(),query={nativeKind:'read',previewBytes:200,limit:1,direction:'oldest'};
  const bridge=await startMcpBridge({kind:'delegate',contextAccess:scoped,signal:new AbortController().signal});
  let id=0;
  async function list(cursor,selection=query){
    const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
      body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name:'context_list',arguments:{query:selection,cursor}}})});
    assert.equal(res.status,200);return JSON.parse((await res.json()).result.content[0].text);
  }
  try{
    const first=await list(0);
    assert.deepEqual(first,JSON.parse(JSON.stringify(scoped.list(0,query))));
    assert.equal(first.items[0].ref,'match2');assert.ok(first.items[0].preview.text);
    assert.equal(first.items[0].native.title,title);assert.deepEqual(first.items[0].native.inheritedFields,['title']);
    assert.equal((await list(first.nextCursor)).items[0].ref,'match3');
    assert.equal((await list(first.nextCursor,{...query,direction:'newest'})).reason,'invalid_cursor');
    assert.equal((await list(0,{relatedTo:'match1'})).reason,'unknown_correlation');
  }finally{bridge.close();}
});

async function wire(transport,option,budget){
  const dir=await mkdtemp(join(tmpdir(),'ro-directory-budget-')),trace=join(dir,'trace');
  const peer=fileURLToPath(new URL('../fixtures/c36r19-directory-peer.js',import.meta.url));
  const launch={command:process.execPath,args:[peer,transport,trace,String(option)]};
  const provider=transport==='cli'?createCodexProvider({providerId:'fixture',configuration:{adapter:'codex-cli',launch}}):
    createAcpProvider({providerId:'fixture',configuration:{launch,mcpBridge:false,controllerIntent:'text'}});
  const {api}=setup({provider,maxInvocations:3,context:{controllerMaxBytes:budget,fetchMaxBytes:1024}});
  try{
    const state=await(await api.submit(request({text:transport==='cli'?'t'.repeat(1600):'first user original 9472'}))).completion;
    assert.equal(state.status,'finished');assert.equal(state.assessment.answer,'done');
    const events=(await readFile(trace,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
    if(transport==='acp'){
      assert.deepEqual(events.filter(x=>x.event!=='prompt'),[{event:'new',servers:0},{event:'resume',session:'one'}]);
    }
    const turns=events.filter(x=>x.event==='prompt');assert.equal(turns.length,2);
    return turns[1];
  }finally{await api.close();await rm(dir,{recursive:true,force:true});}
}
for(const [transport,small,large] of [['cli',0,800],['acp',1,530]]){
  test('C36-R19 no-MCP actual '+transport+' prompt: optional directory data cannot displace row or coverage',{timeout:30000},async()=>{
    const control=await wire(transport,small,3072),tight=await wire(transport,large,3072),wide=await wire(transport,large,8192);
    for(const actual of [control,tight,wide]){
      assert.equal(actual.page.kind,'available');assert.equal(actual.page.items.length,1);
      assert.deepEqual(actual.directory,{kind:'available',end:!actual.page.nextCursor});
      assert.ok(actual.page.scanned>0);
    }
    assert.deepEqual({...tight.page,items:tight.page.items.map(primary)},{...wide.page,items:wide.page.items.map(primary)});
    assert.equal(tight.page.items[0].ref,control.page.items[0].ref);
    if(transport==='cli'){
      assert.equal(tight.page.items[0].ref,'request-1');assert.equal(wide.page.items[0].preview.text,'t'.repeat(800));
    }else{
      assert.ok(tight.page.nextCursor?.queryKey);assert.equal(wide.page.items[0].native.title,'y'.repeat(530));
    }
  });
}
