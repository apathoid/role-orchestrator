import test from 'node:test';
import assert from 'node:assert/strict';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';
import { providerEvidenceRef } from '../../src/application/evidence-identity.js';

const alias = 'transient-tool:1';

test('C36R5 canonical proposal cannot switch to a same-address attachment after descriptor rotation', async () => {
  const selections=[];
  const f=setup({maxInvocations:5,async respond(invocation,ordinal,observe) {
    if(invocation.kind==='delegate') {
      selections.push({context:invocation.context,attachments:invocation.attachments});
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'Report'};
    }
    if(ordinal>1)return final(invocation);
    const ref=observe({ref:alias,kind:'provider_tool',sourceId:'tool-1',completeness:'complete',value:'BODY1'});
    const bridge=await startMcpBridge({...invocation,controllerDelivery:'intent_mcp'});
    try {
      const result=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:bridge.decisionToolName,
          arguments:{intent:{additions:[{kind:'delegate',actionId:'selected',roleId:'fixture-worker',profileId:'primary',
            objective:'Inspect the observation',expectedResult:'Report',contextRefs:[ref]}],
            waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'selected'}]}}}}})});
      const receipt=JSON.parse((await result.json()).result.content[0].text);
      assert.equal(receipt.registered,true);
      assert.deepEqual(receipt.preflight.issues,[]);
      assert.equal(invocation.evictObservationDescriptor(ref),true);
      const selected=await bridge.finalizeDecision();
      assert.equal(selected.kind,'intent');
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),
        controllerDeclaration:{kind:'intent',proposalRef:selected.proposalRef,value:structuredClone(selected.value)}};
    } finally {bridge.close();}
  }});
  const control=setup({maxInvocations:1});
  try {
    const initial=await (await control.api.submit(request())).completion;
    const ref=providerEvidenceRef(initial.operationId,initial.attempts[0].attemptId,alias);
    const state=await (await f.api.submit(request({attachments:[{ref,mediaType:'text/plain'}]}))).completion;
    assert.deepEqual(f.respondErrors,[]);
    const rejection=state.events.find(event=>event.kind==='controller.invalid_proposal');
    if (selections.length) {
      assert.equal(selections.length,1);
      assert.deepEqual(selections[0].attachments,[]);
      assert.ok(selections[0].context.some(item=>item.ref===ref&&item.completeness==='unavailable'));
    } else {
      assert.equal(rejection?.reason.path,'$.additions');
      assert.match(rejection.reason.expected,/identity changed/);
    }
  } finally {await control.api.close();await f.api.close();}
});
