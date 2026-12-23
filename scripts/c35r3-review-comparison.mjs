import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

// Pinned historical pre-removal checkpoint: never rewrite baseline evidence.
const beforeSha='271123c36a49d0d2840a1681fce6d249a6e31e95';
const cwd=process.cwd(),temporary=mkdtempSync(join(tmpdir(),'ro-c35r3-'));
const baseline=join(temporary,'before'), candidate=join(temporary,'after');
// The historical schema comparison predates C36 help and discovery tools.
const candidateSha='9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd';
function git(...args){return execFileSync('git',args,{cwd,encoding:'utf8'});}
function getRows(root,phase){
  const stdout=execFileSync(process.execPath,['--expose-gc',join(root,'scripts/c35r3-retrieval-comparison.mjs')],
    {cwd:root,encoding:'utf8',maxBuffer:5*1024*1024});
  const result=new Map();
  for(const line of stdout.split('\n')){
    const prefix=phase==='before'?'C35R3_BASELINE ':'C35R3_CANDIDATE ';
    if(line.startsWith(prefix)){const item=JSON.parse(line.slice(prefix.length));result.set(item.id,item);}
  }
  assert.equal(result.size,12,'all matched workload records must be produced');
  return result;
}
async function contract(mod){
  const controller=new AbortController();
  const contextAccess={list(){return {kind:'available',items:[]};},async fetch(){return {kind:'unavailable',reason:'missing'};}};
  const evidenceAccess={list(){return {kind:'available',items:[]};},fetch(){return {kind:'unavailable',reason:'missing'};}};
  const bridge=await mod.startMcpBridge({signal:controller.signal,attemptId:'r3-contract',
    controllerDelivery:'intent_mcp',contextAccess,evidenceAccess,nativeToolCallIdsScoped:true});
  try{
    const tools=[];let cursor,wireBytes=0,request=1;
    do{
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:request++,method:'tools/list',
          params:cursor===undefined?{}:{cursor}})});
      assert.equal(response.status,200);
      const raw=await response.text();
      wireBytes+=Buffer.byteLength(raw);
      const packet=JSON.parse(raw);
      assert.ok(packet.result,raw);
      tools.push(...packet.result.tools);
      cursor=packet.result.nextCursor;
    }while(cursor!==undefined);
    const list=tools.find(item=>item.name==='evidence_list');
    assert.ok(list);
    return {schema:list.inputSchema,description:list.description,
      schemaBytes:Buffer.byteLength(JSON.stringify(list.inputSchema)),
      descriptionBytes:Buffer.byteLength(list.description),
      toolsListBytes:wireBytes,count:tools.length,
      contextSchema:tools.find(item=>item.name==='context_list').inputSchema,
      fetchSchema:tools.find(item=>item.name==='evidence_fetch').inputSchema,
      controllerGuidanceBytes:Buffer.byteLength(mod.retrievalDetail(true,{
        contextListToolName:'context_list',contextFetchToolName:'context_fetch',
        evidenceListToolName:'evidence_list',evidenceFetchToolName:'evidence_fetch'},'controller')),
      workerGuidanceBytes:Buffer.byteLength(mod.retrievalDetail(true,{
        contextListToolName:'context_list',contextFetchToolName:'context_fetch',
        evidenceListToolName:'evidence_list',evidenceFetchToolName:'evidence_fetch'},'delegate'))};
  }finally{controller.abort();bridge.close();}
}
try{
  git('worktree','add','--detach',baseline,beforeSha);
  symlinkSync(join(cwd,'node_modules'),join(baseline,'node_modules'),'dir');
  const before=await import(pathToFileURL(join(baseline,'src/adapters/mcp-bridge.js')).href);
  git('worktree','add','--detach',candidate,candidateSha);
  symlinkSync(join(cwd,'node_modules'),join(candidate,'node_modules'),'dir');
  const after=await import(pathToFileURL(join(candidate,'src/adapters/mcp-bridge.js')).href);
  const a=await contract(before),b=await contract(after);
  assert.equal(a.count,b.count,'retrieval tool count unchanged');
  // R4 deliberately removed JSON Schema maxLength from bounded query strings:
  // JSON Schema counts code points, the existing receiver uses UTF-16 units.
  // Compare every other schema member strictly, including historical cursors.
  const normalizeUnicodeLimit=schema=>{
    const copy=structuredClone(schema);
    const fields=copy.properties.query.properties;
    for(const name of ['nativeToolCallId','nativeKind','eventKind','titleContains','status','attemptId']){
      assert.equal(fields[name].type,'string');delete fields[name].maxLength;
    }
    assert.equal(fields.contentKinds.items.type,'string');
    delete fields.contentKinds.items.maxLength;
    assert.equal(fields.relatedTo.anyOf[0].type,'string');
    delete fields.relatedTo.anyOf[0].maxLength;
    return copy;
  };
  assert.deepEqual(normalizeUnicodeLimit(b.contextSchema),
    normalizeUnicodeLimit(a.contextSchema),'only justified query Unicode schema difference permitted');
  assert.equal(a.contextSchema.properties.query.properties.nativeToolCallId.maxLength,1024,
    'pinned historical schema must retain its UTF-16 mismatch');
  assert.equal(b.contextSchema.properties.query.properties.nativeToolCallId.maxLength,undefined,
    'R4 query schema must not advertise code-point maxLength');
  assert.deepEqual(b.fetchSchema,a.fetchSchema,'single evidence fetch schema unchanged');
  assert.ok(Object.hasOwn(a.schema.properties,'nativeToolCallId'));
  assert.equal(Object.hasOwn(b.schema.properties,'nativeToolCallId'),false);
  assert.ok(b.schema.properties.query.properties.nativeToolCallId);
  assert.ok(b.schemaBytes<a.schemaBytes,'schema must shrink');
  // The removed argument must shrink its own schema, but full tools/list also
  // contains useful descriptions. Its total byte count is a measured outcome,
  // not a fragile product invariant (R3 changed it by only four bytes).
  assert.deepEqual(Object.keys(b.schema.properties),['cursor','query']);
  assert.equal(b.controllerGuidanceBytes,a.controllerGuidanceBytes);
  assert.equal(b.workerGuidanceBytes,a.workerGuidanceBytes);
  console.log('C35R3_SCHEMA '+JSON.stringify({before:{schemaBytes:a.schemaBytes,
    descriptionBytes:a.descriptionBytes,toolsListBytes:a.toolsListBytes,count:a.count,
    controllerGuidanceBytes:a.controllerGuidanceBytes,workerGuidanceBytes:a.workerGuidanceBytes},
    after:{schemaBytes:b.schemaBytes,descriptionBytes:b.descriptionBytes,
      toolsListBytes:b.toolsListBytes,count:b.count,
      controllerGuidanceBytes:b.controllerGuidanceBytes,workerGuidanceBytes:b.workerGuidanceBytes}}));
  const results=[];
  for(const [phase,root] of [['before',baseline],['after',candidate],['after',candidate],['before',baseline]]){
    results.push({phase,rows:getRows(root,phase)});
  }
  for(const id of ['W3-01','W3-02','W3-03','W3-04','W3-05','W3-06','W3-07','W3-08','W3-09','W3-10','W3-11','W3-12']){
    const old=results.filter(item=>item.phase==='before').map(item=>item.rows.get(id));
    const next=results.filter(item=>item.phase==='after').map(item=>item.rows.get(id));
    for(let i=0;i<2;i++){
      assert.equal(old[i].matched,next[i].matched,id+' matching identities unchanged');
      assert.equal(old[i].query.reads,next[i].query.reads,id+' total scanned positions unchanged');
      assert.equal(next[i].query.examined,old[i].records,id+' exhaustive traversal');
    }
    if(['W3-08','W3-09'].includes(id)){
      assert.ok(old.every(item=>item.query.calls===24),id+' baseline sparse regression');
      assert.ok(next.every(item=>item.query.calls===3),id+' bounded optimization');
    }
    const metric=item=>({calls:item.calls,reads:item.reads,requestBytes:item.requestBytes,
      responseBytes:item.responseBytes,elapsedMs:item.elapsedMs,heapDelta:item.heapDelta,rssDelta:item.rssDelta});
    console.log('C35R3_MATCHED '+JSON.stringify({id,oldQuery:old.map(x=>metric(x.query)),
      candidateQuery:next.map(x=>metric(x.query)),legacyCalls:old.map(x=>x.legacy.calls)}));
  }
  console.log('C35R3_RESULT synthetic/actual loopback contract and deterministic workload; native model inference, usability and token cost UNVERIFIED');
}finally{
  try{git('worktree','remove','--force',baseline);}catch{}
  try{git('worktree','remove','--force',candidate);}catch{}
  rmSync(temporary,{recursive:true,force:true});
}
