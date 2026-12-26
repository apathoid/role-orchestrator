import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createOperation,applyEvent} from '../../src/core/operation.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {operationHistory} from '../../src/application/operation-history.js';
import {prepareUserContent} from '../../src/application/user-content.js';
import {request,outcome} from '../fixtures/core.js';
import {createLocalStateStore} from '../../src/adapters/state/local-store.js';

const limits={maxInvocations:8,maxConcurrentInvocations:2};
const native=prepareUserContent({requestId:'request-1',content:[{kind:'text',text:'Literal task'},{kind:'link',uri:'fixture:ordered'}]}).input;
const input=request({...native,agentSkill:{name:'example',path:'docs/example',source:'project'}});
const at=(s,e)=>({...e,eventId:'e-'+(s.revision+1),operationId:s.operationId,receivedAt:s.revision+1});
function append(s,e){const r=applyEvent(s,at(s,e));assert.equal(r.kind,'applied',JSON.stringify(r.reason));return r.state;}
function prior(){let s=createOperation('op',input,'A',limits);for(const e of [
  {kind:'attempt.reserved',attemptId:'c',actionId:'c'},
  {kind:'attempt.dispatched',attemptId:'c',route:{configurationRef:'test-config',profileId:'primary',providerId:'fixture',model:'fake',authorityRef:'A'}},
  {kind:'operation.cancelled',source:'client',preserveControllerSession:true},
  {kind:'attempt.outcome',dispatchCertainty:'sent',controllerBinding:'session-A',outcome:outcome('c')},
])s=append(s,e);return s;}
for(const ref of ['host:user-skill:request-1',input.content[1].ref])test('C36R7-T21 user address rejects late pointer atomically: '+ref,()=>{
  const s=prior(),before=JSON.stringify(s);
  const result=applyEvent(s,at(s,{kind:'attempt.outcome',dispatchCertainty:'sent',late:true,outcome:outcome('c',{outputRefs:['fresh',ref].map(ref=>({ref,source:'provider_reported',kind:'output'}))})}));
  assert.equal(result.kind,'rejected');assert.equal(result.reason.code,'IDENTITY_CONFLICT');assert.equal(JSON.stringify(s),before);
  assert.equal(operationHistory(s).find(x=>x.ref===ref).completeness,'complete');
  const next=append(s,{kind:'operation.continued',input:{requestId:'next',text:'continue'},trusted:{authorityRef:'A',configurationRef:'test-config',limits}});
  assert.equal(next.revision,5);assert.equal(decodeSnapshot(encodeSnapshot(next)).kind,'accepted');
});
test('C36R7-T25 baseline legacy ambiguous snapshot remains readable and writable',async()=>{
  const raw=await readFile(new URL('../fixtures/c36r7-legacy-ambiguous.json',import.meta.url),'utf8');
  const decoded=decodeSnapshot(raw);assert.equal(decoded.kind,'accepted');const s=decoded.value;
  assert.equal(operationHistory(s).find(x=>x.ref==='host:user-skill:request-1').unavailableReason,'ambiguous');
  const next=append(s,{kind:'operation.continued',input:{requestId:'next',text:'continue'},trusted:{authorityRef:'A',configurationRef:'test-config',limits}});
  const reopened=decodeSnapshot(encodeSnapshot(next));assert.equal(reopened.kind,'accepted');
  assert.equal(operationHistory(reopened.value).find(x=>x.ref==='host:user-skill:request-1').unavailableReason,'ambiguous');
});

test('C36R7-T25 legacy snapshot survives store reopen and safe commit',async()=>{
  const raw=await readFile(new URL('../fixtures/c36r7-legacy-ambiguous.json',import.meta.url),'utf8');
  const root=await mkdtemp(join(tmpdir(),'c36r7-legacy-'));
  const key=value=>createHash('sha256').update(value,'utf16le').digest('hex');
  try {
    await writeFile(join(root,key('op')+'-'+key('request-1')+'.json'),raw);
    const store=createLocalStateStore(root);await store.open();
    try {
      const s=await store.load('op');assert.equal(s.revision,5);
      assert.equal(operationHistory(s).find(x=>x.ref==='host:user-skill:request-1').unavailableReason,'ambiguous');
      const next=append(s,{kind:'operation.continued',input:{requestId:'safe',text:'continue'},trusted:{authorityRef:'A',configurationRef:'test-config',limits}});
      assert.equal((await store.commit('op',s.revision,next)).kind,'committed');
    }finally{await store.close();}
    const reader=createLocalStateStore(root);await reader.open();
    try {const reopened=await reader.load('op');assert.equal(reopened.revision,6);
      assert.equal(operationHistory(reopened).find(x=>x.ref==='host:user-skill:request-1').unavailableReason,'ambiguous');
    }finally{await reader.close();}
  }finally{await rm(root,{recursive:true,force:true});}
});

test('C36R7-T22 earlier pointer prevents subsequent user skill address',()=>{
  let s=prior();s=append(s,{kind:'attempt.outcome',dispatchCertainty:'sent',late:true,outcome:outcome('c',{outputRefs:[{ref:'host:user-skill:next',source:'provider_reported',kind:'output'}]})});
  const before=JSON.stringify(s);const result=applyEvent(s,at(s,{kind:'operation.continued',input:{requestId:'next',text:'continue',agentSkill:{name:'example',path:'docs/example',source:'project'}},trusted:{authorityRef:'A',configurationRef:'test-config',limits}}));
  assert.equal(result.kind,'rejected');assert.equal(result.reason.code,'IDENTITY_CONFLICT');assert.equal(JSON.stringify(s),before);
  s=append(s,{kind:'operation.continued',input:{requestId:'safe',text:'continue'},trusted:{authorityRef:'A',configurationRef:'test-config',limits}});
  assert.equal(decodeSnapshot(encodeSnapshot(s)).kind,'accepted');
});

test('C36R7-T22 new user record conflicts within a continuation event',()=>{
  const s=prior();const collision=prepareUserContent({requestId:'next',content:[{kind:'text',text:'continue'},{kind:'link',uri:'fixture:next'}]}).input;
  collision.requestId=collision.content[1].ref;
  const result=applyEvent(s,at(s,{kind:'operation.continued',input:collision,trusted:{authorityRef:'A',configurationRef:'test-config',limits}}));
  assert.equal(result.kind,'rejected');assert.equal(result.reason.code,'IDENTITY_CONFLICT');assert.equal(s.revision,4);
});
