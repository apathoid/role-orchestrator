import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';
import {controllerContext,operationHistory} from '../../src/application/controller-context.js';
import {handoffContext} from '../../src/application/handoff.js';
import {renderInvocationPrompt} from '../../src/adapters/invocation-prompt.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';

const bytes=value=>Buffer.byteLength(JSON.stringify(value));
const host=inv=>inv.context.find(i=>i.ref==='host:invocation-context').value;
const large='Distinct knowledge 🧪 '+ '界'.repeat(700);
const findings=[
  {findingId:'first',author:'primary',claim:large,subject:'fixture',supports:['request-1'],uncertainties:['uncertain']},
  {findingId:'second',author:'primary',claim:large,subject:'fixture',supports:['finding:first'],uncertainties:[],supersedes:'finding:first'},
];
function restore(context, item){
  if(!item?.value?.findingsPresentation)return item;
  const {findingsPresentation,...decision}=item.value;
  return {...item,value:{...decision,findings:decision.findings.map(f=>{
    if(!f.inlineFindingRef)return f;
    const target=context.find(i=>i.ref===f.inlineFindingRef);
    assert.equal(target.completeness,'complete');
    assert.equal(target.excerpt,undefined);
    assert.equal(target.receivedSequence.revision,item.receivedSequence.revision);
    return target.value;
  })}};
}

test('C31 full accepted Finding bodies share presentation, not identity or original access',async()=>{
  let snapshot,invocation,decisionRef;
  const fx=setup({maxInvocations:4,context:{controllerMaxBytes:65536,fetchMaxBytes:65536},
    async respond(call,count){
      if(count===1)return final(call,{contextCursor:host(call).contextCursor,
        finalAssessment:undefined,nextController:{continue:true},findings});
      invocation=call;snapshot=await fx.api.inspect(call.operationId);
      const record=operationHistory(snapshot).find(i=>i.ref.startsWith('decision:'));
      decisionRef=record.ref;
      const canonical=await call.contextAccess.fetch(record.ref);
      assert.equal(canonical.kind,'available');
      assert.deepEqual(canonical.item.value,record.value);
      const positional=await call.contextAccess.fetch(record.receivedSequence);
      assert.equal(positional.kind,'available');
      assert.deepEqual(positional.item.value,record.value);
      const range=await call.contextAccess.fetch(record.ref,call.operationId,{offset:0});
      assert.equal(range.kind,'chunk');
      assert.deepEqual(Buffer.from(range.base64,'base64'),Buffer.from(JSON.stringify(record.value)));
      return final(call);
    }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.deepEqual(fx.respondErrors,[]);
    const original=operationHistory(snapshot).find(i=>i.ref===decisionRef);
    const actual=invocation.context.find(i=>i.ref===decisionRef);
    assert.ok(actual.value.findingsPresentation);
    assert.deepEqual(actual.value.findings,[{inlineFindingRef:'finding:first'},{inlineFindingRef:'finding:second'}]);
    assert.deepEqual(restore(invocation.context,actual),original);
    assert.ok(bytes(actual)<bytes(original));
    for(const mode of [undefined,'intent_text','intent_mcp']){
      const prompt=renderInvocationPrompt({...invocation,controllerDelivery:mode},'fixture transport');
      assert.ok(prompt.includes(JSON.stringify(actual)));
      for(const f of findings)assert.ok(prompt.includes(JSON.stringify(f)));
    }
    const decoded=decodeSnapshot(encodeSnapshot(snapshot));
    assert.equal(decoded.kind,'accepted');
    const reopened=controllerContext(decoded.value,host(invocation).catalog,undefined,undefined,65536);
    const again=reopened.find(i=>i.ref===decisionRef);
    assert.deepEqual(again.value,actual.value);
    assert.deepEqual(restore(reopened,again),original);
    const explicit=controllerContext(decoded.value,host(invocation).catalog,undefined,undefined,65536,undefined,[original]);
    assert.deepEqual(explicit.find(i=>i.ref===decisionRef).value,original.value);
    assert.deepEqual(handoffContext(decoded.value,[decisionRef],65536).find(i=>i.ref===decisionRef).value,original.value);
    assert.ok(!handoffContext(decoded.value,[decisionRef],65536).some(i=>i.kind==='finding'));
    for(const budget of [1024,2048,4096,6144,8192,10000,14000,20000,65536]){
      const context=controllerContext(decoded.value,host(invocation).catalog,undefined,undefined,budget);
      const item=context.find(i=>i.ref===decisionRef);
      if(item?.completeness==='complete')assert.deepEqual(restore(context,item).value,original.value);
    }
  }finally{await fx.api.close();}
});
