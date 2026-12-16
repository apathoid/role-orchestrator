import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bindLiveEvidenceAccess} from '../src/application/live-evidence.js';
import {receiveProviderObservation} from '../src/core/observation.js';

// R3 pre-removal matched source records: legacy exact ID and structured query.
// This script records deterministic work and illustrative process resources,
// not native model inference, tokens or user-task quality.
const cases=[
  ['W3-01',12,i=>i===1],['W3-02',100,i=>i%2===0],
  ['W3-03',512,i=>i===511],['W3-04',513,i=>i===512],
  ['W3-05',1000,i=>i===999],['W3-06',5000,i=>i<3],
  ['W3-07',5000,i=>i>=4998],['W3-08',12000,i=>i===11999],
  ['W3-09',12000,()=>false],['W3-10',12000,i=>i%1000===0],
  ['W3-11',1000,i=>i===42],['W3-12',300,i=>i%13===0],
];
function exercise(observations,mode,query={nativeToolCallId:'match',direction:'oldest'}){
  let reads=0;
  const records=new Proxy(observations,{get(target,key,receiver){
    if(typeof key==='string'&&/^(0|[1-9][0-9]*)$/.test(key))reads++;
    return Reflect.get(target,key,receiver);
  }});
  const port=bindLiveEvidenceAccess({observations:records,isActive:()=>true,scopeId:'matched-scope',attemptId:'matched'});
  let cursor=0,calls=0,requestBytes=0,responseBytes=0,examined=0;
  const refs=[];
  globalThis.gc?.();
  const heapBefore=process.memoryUsage().heapUsed,rssBefore=process.memoryUsage().rss,t=performance.now();
  do{
    const args=mode==='legacy'?{cursor,nativeToolCallId:'match'}:{cursor,query};
    requestBytes+=Buffer.byteLength(JSON.stringify(args));
    const page=mode==='legacy'?port.list(cursor,{nativeToolCallId:'match',invocationScoped:true}):
      port.list(cursor,{invocationScoped:true},query);
    assert.equal(page.kind,'available',JSON.stringify({mode,cursor,page}));
    calls++;assert.ok(calls<1000,'retrieval must make bounded progress');
    responseBytes+=Buffer.byteLength(JSON.stringify(page));
    refs.push(...page.items.map(item=>[item.index,item.ref]));
    examined+=page.scanned??0;
    cursor=page.nextCursor;
  }while(cursor!==undefined);
  const elapsedMs=performance.now()-t;
  return {calls,reads,examined,requestBytes,responseBytes,elapsedMs:+elapsedMs.toFixed(3),
    heapDelta:process.memoryUsage().heapUsed-heapBefore,rssDelta:process.memoryUsage().rss-rssBefore,refs};
}
for(const [id,n,match] of cases){
  const observations=Array.from({length:n},(_,i)=>receiveProviderObservation({
    ref:'evidence:r3-'+id+'-'+i,kind:'provider_tool',sourceId:'native',completeness:'complete',
    value:'stored',native:{nativeToolCallId:match(i)?'match':i%7===0?'other-a':'other-b',eventKind:'tool_call_update'}
  },123));
  const baseline=exercise(observations,'legacy');
  const candidate=exercise(observations,'query');
  assert.deepEqual(candidate.refs,baseline.refs,id+' must preserve all canonical refs and absolute positions');
  if(id==='W3-08'||id==='W3-09')assert.ok(candidate.calls>baseline.calls,'sparse regression must be measurable');
  if(id==='W3-11'){
    observations.push(receiveProviderObservation({ref:'evidence:r3-growing',kind:'provider_tool',sourceId:'native',
      completeness:'complete',value:'late',native:{nativeToolCallId:'match'}},123));
    const grown=exercise(observations,'query');
    assert.ok(grown.refs.some(([,ref])=>ref==='evidence:r3-growing'));
  }
  console.log('C35R3_BASELINE '+JSON.stringify({id,records:n,matched:baseline.refs.length,
    legacy:{...baseline,refs:undefined},query:{...candidate,refs:undefined}}));
}
console.log('C35R3_BASELINE_SCOPE synthetic invocation-local native identity; no model-side tool or inference measurements');
