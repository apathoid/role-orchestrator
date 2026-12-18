import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bindLiveEvidenceAccess} from '../../src/application/live-evidence.js';
import {matchesDirectory} from '../../src/application/directory-projection.js';
import {receiveProviderObservation} from '../../src/core/observation.js';

const row=(i,unique=false)=>receiveProviderObservation({ref:'evidence:r4-'+i,
  kind:'provider_tool',sourceId:'native',completeness:'complete',value:'captured',
  native:{nativeToolCallId:unique?'target':'other',eventKind:'tool_call_update',
    kind:'read',title:unique?'target title':'other title',status:'completed',contentKinds:['content']}},123);
test('R4 combined query: independent predicate AND and contentKinds ANY',()=>{
  const observations=Array.from({length:513},(_,i)=>row(i,i===512));
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'r4-combined'});
  const query={nativeToolCallId:'target',nativeKind:'read',eventKind:'tool_call_update',
    titleContains:'target',contentKinds:['missing','content'],status:'completed',
    completeness:'complete',source:'provider_reported',recordKind:'record',
    direction:'oldest',limit:1,previewBytes:64};
  const page=port.list(0,{invocationScoped:true},query);
  assert.equal(page.kind,'available');assert.deepEqual(page.items.map(v=>v.index),[512]);
  assert.equal(page.scanned,513);
  for(const key of ['nativeKind','eventKind','titleContains','contentKinds','status','completeness','source','recordKind']){
    const contrary={...query,[key]:key==='contentKinds'?['no-match']:key==='completeness'?'truncated':key==='source'?'model_claim':key==='recordKind'?'finding':'no-match'};
    assert.deepEqual(port.list(0,{invocationScoped:true},contrary).items,[],key);
  }
  assert.equal(port.list(0,undefined,query).reason,'native_identity_scope');
});
for(const size of [32,512,513,4096,4097,12000]){
  test('R4 bounds '+size+' preserve cursor and exact original positions',()=>{
    const observations=Array.from({length:size},(_,i)=>row(i,i===size-1));
    const port=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'r4-'+size});
    const query={nativeToolCallId:'target',titleContains:'target'};
    let cursor=0,count=0,scanned=0,pages=0,final;
    do{
      const page=port.list(cursor,{invocationScoped:true},query);
      assert.equal(page.kind,'available');assert.ok(page.scanned<=4096);
      scanned+=page.scanned;count+=page.items.length;pages++;
      if(page.items.length)assert.equal(page.items[0].index,size-1);
      cursor=page.nextCursor;final=page;
      assert.ok(pages<=Math.ceil(size/4096)+1);
    }while(cursor!==undefined);
    assert.equal(scanned,size);assert.equal(count,1);
    assert.equal(final.resumeCursor.index,size);
    const changed=port.list(final.resumeCursor,{invocationScoped:true},{...query,direction:'newest'});
    assert.equal(changed.reason,'invalid_cursor');
    const unf=port.list(0,{invocationScoped:true},{titleContains:'not-seen'});
    assert.equal(unf.scanned,Math.min(512,size));
  });
}
test('R4 canonical relatedTo cannot read beyond a captured query window',()=>{
  const observations=Array.from({length:513},(_,i)=>row(i,i===512));
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true,scopeId:'r4-anchor'});
  const query={relatedTo:'evidence:r4-512'};
  assert.equal(port.list(0,{invocationScoped:true},query).kind,'available');
  assert.equal(port.list(0,{invocationScoped:true},{relatedTo:'missing'}).reason,'unknown_correlation');
  assert.equal(matchesDirectory({...observations[512],attemptId:'a'},{
    nativeToolCallId:'target',titleContains:'target'},undefined,true),true);
});


test('R4 UTF-16 runtime limit does not overpromise JSON Schema code-point maxLength',()=>{
  const supplementary='🌍';
  const accepted=[supplementary.repeat(512),'A'.repeat(1024),'漢'.repeat(1024),
    'A'+supplementary.repeat(511)+'B'];
  const rejected=[supplementary.repeat(513),supplementary.repeat(512)+'B',
    'A'.repeat(1025)];
  const observations=accepted.map((id,i)=>receiveProviderObservation({
    ref:'evidence:utf16-'+i,kind:'provider_tool',sourceId:'native',completeness:'complete',
    native:{nativeToolCallId:id,namespace:'one',eventKind:'tool_call_update'},value:'saved'},123));
  const port=bindLiveEvidenceAccess({observations,isActive:()=>true});
  for(let i=0;i<accepted.length;i++){
    const result=port.list(0,{invocationScoped:true},{nativeToolCallId:accepted[i]});
    assert.deepEqual(result.items.map(item=>item.ref),['evidence:utf16-'+i]);
  }
  for(const id of rejected)assert.equal(
    port.list(0,{invocationScoped:true},{nativeToolCallId:id}).reason,'invalid_cursor');
});
