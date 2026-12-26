import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareUserContent,bindUserPayloadOwners} from '../../src/application/user-content.js';

test('C36R8 payload owner requires invocation membership and refuses ambiguous ref-only reads',()=>{
  const input=prepareUserContent({requestId:'id',content:[{kind:'image',mediaType:'image/png',encoding:'binary',data:'YWJj'}]});
  assert.equal(input.kind,'accepted');
  const item=input.input.content[0];
  const legacy={ref:item.ref,mediaType:'text/plain'};
  const other={...item};
  const read = bindUserPayloadOwners([legacy,item]);
  assert.deepEqual(read(item.ref,item),item.payload);
  assert.deepEqual(read(item.ref),item.payload);
  assert.equal(read(item.ref,other),undefined);
  assert.equal(read('different',item),undefined);
  const ambiguous = bindUserPayloadOwners([legacy,item,other]);
  assert.equal(ambiguous(item.ref),undefined);
  assert.deepEqual(ambiguous(item.ref,other),other.payload);
  assert.equal(bindUserPayloadOwners([legacy]),undefined);
});


test('C36R8-T16 payload lookup retains the admitted artifact and descriptor membership', () => {
  const input = prepareUserContent({requestId:'id', content:[{kind:'image',mediaType:'image/png',encoding:'binary',data:'YWJj'}]});
  const item = input.input.content[0];
  const attachments = [item];
  const admitted = {...item.payload};
  const read = bindUserPayloadOwners(attachments);
  item.payload.size += 1;
  const unrelated = {...item};
  attachments.push(unrelated);
  assert.deepEqual(read(item.ref, item), admitted);
  assert.equal(read(item.ref, unrelated), undefined);
  assert.deepEqual(read(item.ref), admitted);
});
