import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import * as fs from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {root,withOwnedRun} from './owned-run.mjs';
const baseline='f2bdeb1e044d9ab1c471eb5eef8c9afdfd5b535b';
await withOwnedRun('C35R2-comparison',async directory=>{
  const dir=join(directory,'baseline');await fs.mkdir(dir);
  execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive',baseline],{maxBuffer:32*1024*1024})});
  await fs.symlink(resolve(root,'node_modules'),join(dir,'node_modules'),'dir');
  for(const lock of ['package-lock.json','flake.lock'])assert.deepEqual(await fs.readFile(join(dir,lock)),await fs.readFile(join(root,lock)));
  const fixture='tests/fixtures/c35r2-traversal.js';
  // Match the historical implicit-role and presentation contract on both revisions.
  const candidate='9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd', compared=join(directory,'candidate');
  await fs.mkdir(compared);
  execFileSync('tar',['-xf','-','-C',compared],{input:execFileSync('git',['archive',candidate],{maxBuffer:32*1024*1024})});
  await fs.symlink(resolve(root,'node_modules'),join(compared,'node_modules'),'dir');
  for(const lock of ['package-lock.json','flake.lock'])assert.deepEqual(await fs.readFile(join(compared,lock)),await fs.readFile(join(root,lock)));
  await fs.copyFile(join(compared,fixture),join(dir,fixture));
  const results=[];
  for(const [label,sha,source] of [['baseline',baseline,dir],['candidate',candidate,compared]]){
    global.gc?.();
    const {publicationTraversal}=await import(pathToFileURL(join(source,fixture)).href);
    const result=await publicationTraversal(label==='candidate');
    console.log('C35R2_PUBLICATION '+JSON.stringify({label,sha,...result}));results.push(result);
  }
  const [a,b]=results;
  for(const key of ['loads','lists','commits','acknowledged','invocations','events'])assert.equal(b[key],a[key],key);
  assert.deepEqual(b.fullRefs,a.fullRefs);
  assert.equal(a.carried,'available');assert.equal(b.carried,'unavailable');
  // Run the same focused green assertions on the exact archived baseline.
  // A failure is useful only at the reproduced assertion, not an import error.
  const path='tests/integration/c35-directory-query.test.js';
  await fs.copyFile(join(root,path),join(dir,path));
  for(const pattern of ['partial publication directory','historical placeholder position','row budget includes']){
    const args=['--test','--test-name-pattern='+pattern,path];
    let red;
    try{execFileSync(process.execPath,args,{cwd:dir,encoding:'utf8',timeout:30000,stdio:'pipe'});}
    catch(error){red=String(error.stdout??'')+String(error.stderr??'');}
    assert.ok(red?.includes('AssertionError')&&red.includes(pattern),'baseline must reproduce '+pattern);
    console.log('C35R2_RED '+pattern+'\n'+red.slice(-2400));
    const green=execFileSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:30000,stdio:'pipe'});
    console.log('C35R2_GREEN '+pattern+'\n'+green.slice(-800));
  }
});
