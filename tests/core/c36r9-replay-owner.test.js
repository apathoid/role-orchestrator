import test from 'node:test';
import assert from 'node:assert/strict';
import { bindHistoricalUserPayloadOwners } from '../../src/application/user-content.js';

test('historical payload lookup binds a turn and block, never a colliding legacy ref',()=>{
  const payload={ref:'blob',size:3,originalSize:3,truncated:false};
  const item={kind:'image',ref:'same',mediaType:'image/png',payload};
  const operation={request:{requestId:'first',attachments:[{ref:'same',mediaType:'image/png'}],text:'',content:[]},events:[
    {kind:'operation.continued',input:{requestId:'second',text:'',content:[item]}}]};
  const lookup=bindHistoricalUserPayloadOwners(operation);
  assert.deepEqual(lookup('second',0,'same','image'),payload);
  assert.equal(lookup('first',0,'same','image'),undefined);
  assert.equal(lookup('second',1,'same','image'),undefined);
  assert.equal(lookup('second',0,'same','audio'),undefined);
  assert.equal(lookup('second',0,'other','image'),undefined);
  const duplicate=structuredClone(operation);
  duplicate.events.push(structuredClone(duplicate.events[0]));
  assert.equal(bindHistoricalUserPayloadOwners(duplicate)('second',0,'same','image'),undefined);
});
