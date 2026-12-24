import test from 'node:test';
import assert from 'node:assert/strict';
import { attachmentBlocks } from '../../src/adapters/acp/input.js';

for (const mode of ['undefined', 'throw', 'reject', 'success']) {
  test(`attachment resolver ${mode} identifies the failing ref`, async () => {
    const failures=[];
    const attachments=['first','second'].map(ref=>({ref,mediaType:'text/plain'}));
    const result=await attachmentBlocks({attachments}, {}, attachment=>{
      if(attachment.ref==='second' && mode==='throw') throw Error('private');
      if(attachment.ref==='second' && mode==='reject') return Promise.reject(Error('private'));
      if(attachment.ref==='second' && mode==='undefined') return Promise.resolve(undefined);
      return Promise.resolve({type:'resource_link',uri:'file:///test',name:attachment.ref});
    },new AbortController().signal,undefined,undefined,issue=>failures.push(issue));
    if(mode==='success') assert.deepEqual(result.map(x=>x.name),['first','second']);
    else { assert.equal(result,undefined); assert.deepEqual(failures,[{ref:'second',cause:'payload_unavailable'}]); }
  });
}

test('cancelled resolver keeps cancellation and ignores late rejection', async () => {
  const controller=new AbortController(); const failures=[];
  let reject;
  const pending=new Promise((_,r)=>{reject=r;});
  const result=attachmentBlocks({attachments:[{ref:'one',mediaType:'text/plain'}]}, {},()=>pending,controller.signal,undefined,undefined,x=>failures.push(x));
  controller.abort(new Error('cancelled'));
  await assert.rejects(result,/cancelled/);
  reject(new Error('late'));
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(failures,[]);
});
