import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createAcpProvider} from '../../src/adapters/acp/provider.js';
import {createCodexProvider} from '../../src/adapters/cli/codex-provider.js';
import {setup} from '../fixtures/application.js';
import {bindContextAccess,materializeControllerHistory} from '../../src/application/context-access.js';
import {boundContextItem,minimumHistoryChunk} from '../../src/application/context-bundle.js';
import {createOperation} from '../../src/core/operation.js';
import {request,outcome} from '../fixtures/core.js';
import {receiveProviderObservation} from '../../src/core/observation.js';

const position={revision:0,index:0};
const text='🪙Z\\\n'.repeat(10000);
const raw=Buffer.from(text);
const long='r'.repeat(600);
const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const unavailable=reason=>({kind:'unavailable',reason});
function operation(id,requestId=long){
  return createOperation(id,request({requestId,text}),'authority',{maxInvocations:4,maxConcurrentInvocations:1});
}
function access(state,options={}){
  return bindContextAccess({state,maxBytes:4096,store:{},profileId:'fixture',attemptId:'range-reader',
    isActive:()=>true,newId:()=> 'unused',now:()=>1,receive(){},...options});
}

test('C36R18 F03: either selector advances through the complete escaped UTF-8 original under both ceilings',async()=>{
  const port=access(operation('here'),{maxBytes:1024});
  const parts=[];
  let offset=0;
  do {
    const selector=parts.length%2===0?long:position;
    const result=await port.fetch(selector,undefined,{offset,maxBytes:2048});
    assert.equal(result.kind,'chunk');
    assert.ok(bytes(result)<=1024);
    assert.deepEqual(result.item.ref,position);
    assert.deepEqual(result.item.receivedSequence,position);
    assert.equal(result.item.provenance.sourceId,long);
    assert.equal(result.item.source,'user');
    assert.equal(result.item.completeness,'complete');
    assert.equal(result.format,'utf8');
    assert.equal(result.totalBytes,raw.length);
    assert.equal(result.offset,offset);
    const part=Buffer.from(result.base64,'base64');
    assert.ok(part.length>0);
    parts.push(part);
    offset+=part.length;
    assert.equal(result.nextOffset,offset===raw.length?undefined:offset);
  } while(offset<raw.length);
  assert.deepEqual(Buffer.concat(parts),raw);
  for(const ref of [long,position]){
    assert.deepEqual(await port.fetch(ref,undefined,{offset:raw.length+1}),unavailable('invalid_offset'));
    const end=await port.fetch(ref,undefined,{offset:raw.length});
    assert.equal(end.kind,'chunk');
    assert.equal(end.base64,'');
    assert.equal(end.nextOffset,undefined);
    assert.ok(bytes(end)<=1024);
  }
});

test('C36R18 F03: exact serialized thresholds, including the absent terminal nextOffset',async()=>{
  const port=access(operation('here'));
  for(const offset of [0,999,9999,raw.length-1,raw.length]){
    const rich=await port.fetch(long,undefined,{offset});
    assert.equal(rich.kind,'chunk');
    assert.equal(rich.item.ref,long);
    const one=Math.min(raw.length-offset,1);
    const probe={...rich,item:{...rich.item,ref:position},base64:raw.subarray(offset,offset+one).toString('base64'),
      nextOffset:offset+one<raw.length?offset+one:undefined};
    const limit=bytes(probe);
    const fit=await port.fetch(position,undefined,{offset,maxBytes:limit});
    assert.equal(fit.kind,'chunk','exact '+limit+' at '+offset);
    assert.ok(bytes(fit)<=limit);
    const body=Buffer.from(fit.base64,'base64');
    assert.ok(body.length>=one);
    assert.deepEqual(body,raw.subarray(offset,offset+body.length));
    assert.deepEqual(fit.item,probe.item,'only the address representation may change');
    assert.deepEqual(await port.fetch(long,undefined,{offset,maxBytes:limit-1}),unavailable('budget'));
  }
  const impossible=access(operation('here','r'.repeat(1800)),{maxBytes:1024});
  assert.deepEqual(await impossible.fetch(position,undefined,{offset:raw.length-1}),unavailable('budget'));
});

test('C36R18 F03: compact address cannot cross an operation, selection or shadowed position',async()=>{
  const here=operation('here'), foreign=operation('elsewhere');
  let loads=0;
  const port=access(here,{allowShare:({sourceOperationId,ref})=>sourceOperationId===foreign.operationId&&ref===long,
    store:{async load(){loads++;return foreign;}}});
  const range={offset:raw.length-1,maxBytes:1024};
  assert.deepEqual(await port.fetch(position,foreign.operationId,range),unavailable('denied'));
  assert.equal(loads,0);
  assert.deepEqual(await port.fetch(long,foreign.operationId,range),unavailable('budget'));
  const shared=await port.fetch(long,foreign.operationId,{...range,maxBytes:4096});
  assert.equal(shared.kind,'chunk');
  assert.equal(shared.item.ref,long);
  assert.equal(shared.item.provenance.sourceId,long);
  // Legacy compact *output* is a position in the foreign source, not a
  // foreign lookup capability. Continuation still uses the approved string.
  const huge='x'.repeat(1800),other=operation('elsewhere',huge);
  let share=true;
  const oldCompact=access(here,{allowShare:({sourceOperationId,ref})=>share&&sourceOperationId===other.operationId&&ref===huge,
    store:{async load(){return other;}}});
  for(const limit of [2100,2300,4096]){
    const first=await oldCompact.fetch(huge,other.operationId,{offset:0,maxBytes:limit});
    assert.equal(first.kind,'chunk');
    assert.ok(first.nextOffset>0);
    const next=await oldCompact.fetch(huge,other.operationId,{offset:first.nextOffset,maxBytes:limit});
    assert.equal(next.offset,first.nextOffset);
    assert.deepEqual(Buffer.from(next.base64,'base64'),raw.subarray(next.offset,next.nextOffset));
    const last=await oldCompact.fetch(huge,other.operationId,{...range,maxBytes:limit});
    assert.equal(last.kind,'chunk');
    assert.deepEqual(last.item.ref,position);
    assert.equal(last.item.provenance.sourceId,huge);
    assert.deepEqual(Buffer.from(last.base64,'base64'),raw.subarray(range.offset));
    assert.ok(bytes(last)<=limit);
    assert.deepEqual(await oldCompact.fetch(last.item.ref,other.operationId,range),unavailable('denied'));
  }
  share=false;
  assert.deepEqual(await oldCompact.fetch(huge,other.operationId,{...range,maxBytes:4096}),unavailable('denied'));
  const worker=access(here,{selected:new Set(['other'])});
  for(const key of [long,position])assert.deepEqual(await worker.fetch(key,undefined,range),unavailable('denied'));
  const selected=access(here,{selected:new Set([long])});
  assert.equal((await selected.fetch(long,undefined,range)).kind,'chunk');
  const shadow={ref:'published',source:'provider_reported',completeness:'complete',receivedSequence:position,value:'something else'};
  const conflict=access(here,{publishedItems:[shadow]});
  assert.deepEqual(await conflict.fetch(long,undefined,range),unavailable('budget'));
});

test('C36R18 F03: the larger no-MCP record independently falls back without changing the source',async()=>{
  const state=operation('here'),port=access(state);
  // Size the actual canonical ContextPort receipt for the last byte. Its
  // Controller envelope is larger; the same positional record still fits.
  const range={offset:raw.length-1};
  const source=await port.fetch(long,undefined,range);
  const limit=bytes(source);
  const small=await port.fetch(long,undefined,{...range,maxBytes:limit});
  assert.equal(small.item.ref,long);
  for(const key of [long,position]){
    const [item]=await materializeControllerHistory(port,{refs:[{ref:key,...range}]},limit,state);
    assert.equal(item.ref,'host:history-chunk:0');
    assert.equal(item.completeness,'truncated');
    assert.deepEqual(item.value.requestedRef,position);
    assert.deepEqual(item.receivedSequence,position);
    assert.equal(item.provenance.sourceId,long);
    assert.equal(item.value.sourceCompleteness,'complete');
    assert.equal(item.value.nextOffset,undefined);
    assert.equal(item.value.offset,range.offset);
    assert.deepEqual(Buffer.from(item.value.base64,'base64'),raw.subarray(range.offset));
    assert.ok(bytes(item)<=limit);
  }
});

for(const mode of ['mcp','text','cli']){
  test('C36R18 F03: complete first delivery then bounded whole/range on '+mode+' wire',{timeout:15000},async t=>{
    const dir=await mkdtemp(join(tmpdir(),'ro-r18-range-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const trace=join(dir,'trace'),peer=fileURLToPath(new URL('../fixtures/c36r9-context-peer.js',import.meta.url));
    const launch={command:process.execPath,args:[peer,mode,trace,'range']};
    const provider=mode==='cli'?createCodexProvider({providerId:'fixture',configuration:{adapter:'codex-cli',launch}}):
      createAcpProvider({providerId:'fixture',configuration:{launch,mcpBridge:mode==='mcp',
        controllerIntent:mode==='mcp'?'prefer_mcp':'text'}});
    const {api}=setup({provider,maxInvocations:4,context:{controllerMaxBytes:8192,fetchMaxBytes:1024}});
    try{
      const state=await(await api.submit(request({requestId:long,text}))).completion;
      assert.equal(state.status,'finished',JSON.stringify(state.waiting));
      assert.equal(state.assessment.answer,raw.subarray(-1).toString('hex'));
      const prompts=(await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse).filter(row=>row.event==='prompt');
      assert.deepEqual(prompts.map(row=>row.offset),[undefined,0,raw.length-1]);
    }finally{await api.close();}
  });
}

test('C36R18 F03: optional native omission metadata cannot make a larger Controller budget lose the last byte',async()=>{
  for(const [length,minimum] of [[22,382],[610,970]]){
    const ref='x'.repeat(length),body='☃🐈\\\n'.repeat(43),offset=Buffer.byteLength(body)-1,pos={revision:1,index:0};
    const state=operation('s','ask'),item=receiveProviderObservation({ref,kind:'provider_tool',sourceId:ref,
      native:{kind:'read',namespace:'provider',nativeToolCallId:'call',title:'M'.repeat(100)},
      completeness:'complete',value:body},123);
    assert.ok(item.native);
    state.events.push({kind:'attempt.outcome',eventId:'r',operationId:'s',receivedAt:1,dispatchCertainty:'sent',
      outcome:outcome('a1'),observations:[item]});
    const port=access(state);
    const small=await port.fetch(pos,undefined,{offset,maxBytes:minimum+3});
    assert.deepEqual(small.item.omittedMetadataFields,['native']);
    for(let limit=minimum-1;limit<=minimum+110;limit++){
      const [view]=await materializeControllerHistory(port,{refs:[{ref:pos,offset}]},limit,state);
      if(limit<minimum){assert.equal(view.unavailableReason,'budget');continue;}
      assert.equal(view.value.base64,'Cg==',length+'-char ID, budget '+limit);
      assert.equal(view.provenance.sourceId,ref);
      assert.deepEqual(view.receivedSequence,pos);
      assert.equal(view.completeness,'truncated');
      assert.equal(view.value.sourceCompleteness,'complete');
      assert.equal(view.value.offset,offset);
      assert.equal(view.value.nextOffset,undefined);
      assert.ok(bytes(view)<=limit);
      if(view.native===undefined && limit >= minimum+bytes({omittedMetadataFields:['native']})-1)
        assert.deepEqual(view.omittedMetadataFields,['native']);
    }
  }
});

test('C36R18 F03: outer packing never upgrades partial native attribution or drops unrelated omission fields',()=>{
  const base={ref:'host:history-chunk:0',source:'provider_reported',completeness:'truncated',
    provenance:{kind:'provider_tool',sourceId:'src',receivedAt:123},receivedSequence:{revision:1,index:0},
    value:{requestedRef:'saved',format:'utf8',offset:9,totalBytes:10,nextOffset:undefined,base64:'Cg==',sourceCompleteness:'complete'},
    omittedMetadataFields:['resultAttribution']};
  const item={...base,native:{title:'context',status:'completed'},omittedMetadataFields:['resultAttribution','native.detail']};
  for(const fit of [boundContextItem,minimumHistoryChunk]){
    const minimal=fit(item,bytes(base));
    assert.deepEqual(minimal,base);
    const marked={...base,omittedMetadataFields:['resultAttribution','native']};
    assert.deepEqual(fit(item,bytes(marked)),marked);
    assert.deepEqual(fit(item,bytes(item)),item);
    assert.equal(fit(item,bytes(base)-1),undefined);
  }
});
