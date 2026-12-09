// Temporary investigation. Compare archived exact revisions, then reproduce
// the fixture exception with only the old unsafe dereference restored.
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,mkdir,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
const root=process.cwd();
const dir=await mkdtemp(join(tmpdir(),'c32-r2-'));
const versions={B:'060fe8468b809bc4d460ac7ed21171c464e78c71',C:'934cb77ee8eedccfd019b7a82020cd3ce1fea391',R:'522475af9f20a982cd7f9dfd5bb1ba5a2682fdec'};
const testFile='tests/integration/host-acp.test.js',fixtureFile='tests/fixtures/application.js';
const title='C30-R9.2 R01-R09 final response and exact cancellation authority: background$';
const candidate=await readFile(join(root,testFile),'utf8'),fixture=await readFile(join(root,fixtureFile));
const old='if(inv.kind===\'controller\'&&inv.context[0].value===\'peer\'){';
// Keep the fast Worker correct; restore the old assumption only for slow.
const unsafe="if((inv.kind==='controller'||inv.actionId==='slow')&&inv.context[0].value==='peer'){";
assert.equal(candidate.split(old).length,2);
function run(cwd,pattern=title){
  const args=['--test',...(pattern?['--test-name-pattern='+pattern]:[]),testFile];
  const r=spawnSync(process.execPath,args,{cwd,encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024});
  return {status:r.status,signal:r.signal,log:r.stdout+r.stderr};
}
function summary(r){return {status:r.status,signal:r.signal,counts:r.log.split('\n').filter(l=>/ℹ (tests|pass|fail|skipped)|# (tests|pass|fail|skipped)/.test(l))};}
try{
  for(const [name,sha] of Object.entries(versions)){
    const cwd=join(dir,name);await mkdir(cwd);
    execFileSync('tar',['-x','-C',cwd],{input:execFileSync('git',['archive',sha],{cwd:root,maxBuffer:64*1024*1024})});
    for(const lock of ['package-lock.json','flake.lock'])assert.deepEqual(await readFile(join(cwd,lock)),await readFile(join(root,lock)));
    await symlink(resolve(root,'node_modules'),join(cwd,'node_modules'),'dir');
    // Prior checkpoint contains 20 unmodified trials for each version.
    // Instrument the original fixture without changing its decisions or
    // barriers. Correlate provider.open signal to actual Invocation.
    const original=await readFile(join(cwd,testFile),'utf8');
    const marker="for(const mode of ['finished','background','redelivery','failed-cancel'])test('C30-R9.2 R01-R09 final response and exact cancellation authority: '+mode,";
    const index=original.indexOf(marker);assert.ok(index>=0);
    let diagnostic=original.slice(index);
    function replace(a,b){assert.equal(diagnostic.split(a).length,2,a);diagnostic=diagnostic.replace(a,b);}
    replace("const errors=[],calls=[],acquisitions=[];","const errors=[],calls=[],acquisitions=[],opening=[],received=[];let held;");
    replace("open:async()=>{if(mode==='background'&&++opens===4){workerOpen.resolve();await workerRelease.promise;}},",
      "open:async(signal)=>{if(mode==='background'){const number=++opens;opening.push({number,signal});if(number===4){held=signal;workerOpen.resolve();await workerRelease.promise;}}},");
    replace("    respond:async inv=>{","    respond:async inv=>{\n      received.push({actionId:inv.actionId,kind:inv.kind,attemptId:inv.attemptId,operationId:inv.operationId,contextLength:inv.context.length,held:inv.signal===held,open:opening.find(o=>o.signal===inv.signal)?.number});");
    replace("      assert.equal(worker.outcome?.terminal,'completed','stale Stop must not suppress authorized Worker');",
      "      console.log('C32R2_ORIGINAL_TRACE '+JSON.stringify({operationId:op,revision:after.revision,received,heldAborted:held?.aborted,heldReason:held?.reason,respondErrors:fx.respondErrors.map(e=>({name:e.name,message:e.message,stack:e.stack})),calls,errors,cancellations:fx.cancellations,attempts:after.attempts.map(a=>({attemptId:a.attemptId,actionId:a.actionId,status:a.status,outcome:a.outcome,dispatchCertainty:a.dispatchCertainty})),events:after.events.map(e=>({kind:e.kind,attemptId:e.attemptId,actionId:e.actionId,source:e.source}))}));\n      assert.equal(worker.outcome?.terminal,'completed','stale Stop must not suppress authorized Worker');");
    await writeFile(join(cwd,testFile),original.slice(0,index)+diagnostic);
    await writeFile(join(cwd,fixtureFile),fixture);
    let pass=0,fail=0;const patterns=new Map();
    for(let i=0;i<20;i++){
      const r=run(cwd);if(r.status===0)pass++;else{fail++;console.log('C32R2_DIAGNOSTIC_FAILURE '+JSON.stringify({name,sha,iteration:i,...r}));}
      const line=r.log.split('\n').find(l=>l.startsWith('C32R2_ORIGINAL_TRACE '));
      if(line){const trace=JSON.parse(line.slice('C32R2_ORIGINAL_TRACE '.length));const held=trace.received.find(x=>x.held);
        const key=JSON.stringify({held:held?.actionId??'not-invoked',fast:trace.attempts.find(a=>a.actionId==='fast')?.outcome?.terminal,slow:trace.attempts.find(a=>a.actionId==='slow')?.outcome?.terminal,errors:trace.respondErrors.map(e=>e.name+': '+e.message),cancelled:trace.heldAborted});
        patterns.set(key,(patterns.get(key)??0)+1);}
    }
    console.log('C32R2_DIAGNOSTIC '+JSON.stringify({name,sha,node:process.version,pass,fail,patterns:[...patterns]}));
    // Compare the same controlled schedule, reverting only the unsafe guard.
    await writeFile(join(cwd,fixtureFile),fixture);
    await writeFile(join(cwd,testFile),candidate.replace(old,unsafe));
    const red=run(cwd);console.log('C32R2_RED '+JSON.stringify({name,sha,...red}));
    assert.notEqual(red.status,0);
    assert.match(red.log,/stale Stop must not suppress authorized Worker/);
    assert.match(red.log,/Cannot read properties of undefined \(reading 'value'\)/);
    assert.match(red.log,/PROVIDER_DISCONNECTED/);
    assert.match(red.log,/"signalAborted":false/);
    assert.match(red.log,/"errors":\["STALE_CANCELLATION","STALE_CANCELLATION"\]/);
    assert.equal((red.log.match(/"name":"TypeError"/g)??[]).length,1);
    await writeFile(join(cwd,testFile),candidate);
    const green=run(cwd);console.log('C32R2_GREEN '+JSON.stringify({name,sha,...summary(green)}));
    if(green.status!==0)console.log(green.log);
    assert.equal(green.status,0);
  }
  let pass=0,fail=0;
  for(let i=0;i<20;i++){const result=run(root,'C30-R9.2 R01-R09 final response and exact cancellation authority: background');if(result.status===0)pass++;else{fail++;console.log('C32R2_REMEDIATED_FAILURE '+JSON.stringify({iteration:i,...result}));}}
  console.log('C32R2_REMEDIATED '+JSON.stringify({node:process.version,pass,fail}));
  assert.equal(fail,0);
  const full=run(root,null);console.log('C32R2_FULL_HOST '+JSON.stringify(summary(full)));if(full.status!==0)console.log(full.log);assert.equal(full.status,0);
}finally{await rm(dir,{recursive:true,force:true});}
