import test from 'node:test';
import assert from 'node:assert/strict';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';
import { providerEvidenceRef } from '../../src/application/evidence-identity.js';

const alias = 'transient-tool:1';

for (const replace of [false, true]) test('C36R5 canonical proposal after descriptor rotation, replace=' + replace, async () => {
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
      async function submit(id, selectedRef, replaces) {
        const result=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
          body:JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name:bridge.decisionToolName,
            arguments:{replaces,intent:{additions:[{kind:'delegate',actionId:'selected',roleId:'fixture-worker',profileId:'primary',
              objective:'Inspect the observation',expectedResult:'Report',contextRefs:[selectedRef]}],
              waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'selected'}]}}}}})});
        const receipt=JSON.parse((await result.json()).result.content[0].text);
        assert.equal(receipt.registered,true);
        assert.deepEqual(receipt.preflight.issues,[]);
        return receipt;
      }
      const receipt=await submit(1,ref);
      assert.equal(invocation.evictObservationDescriptor(ref),true);
      let expectedProposal=receipt.proposalRef;
      if (replace) {
        const second=observe({ref:'transient-tool:2',kind:'provider_tool',sourceId:'tool-2',completeness:'complete',value:'BODY2'});
        await submit(2,second,receipt.proposalRef);
        expectedProposal=(await submit(3,'transient-tool:2',receipt.proposalRef)).proposalRef;
      }
      const selected=await bridge.finalizeDecision();
      assert.equal(selected.kind,'intent');
      assert.equal(selected.proposalRef,expectedProposal);
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),
        controllerDeclaration:{kind:'intent',proposalRef:selected.proposalRef,value:structuredClone(selected.value)}};
    } finally {bridge.close();}
  }});
  const control=setup({maxInvocations:1});
  try {
    const initial=await (await control.api.submit(request())).completion;
    const ref=providerEvidenceRef(initial.operationId,initial.attempts[0].attemptId,alias);
    const secondRef=providerEvidenceRef(initial.operationId,initial.attempts[0].attemptId,'transient-tool:2');
    const attachments=[ref,secondRef].map(ref=>({ref,mediaType:'text/plain'}));
    const state=await (await f.api.submit(request({attachments}))).completion;
    assert.deepEqual(f.respondErrors,[]);
    const rejection=state.events.find(event=>event.kind==='controller.invalid_proposal');
    if (replace) {
      assert.equal(rejection,undefined);
      assert.equal(selections.length,1);
      assert.deepEqual(selections[0].attachments,[]);
      assert.ok(selections[0].context.some(item=>item.value==='BODY2'));
      assert.ok(!selections[0].context.some(item=>item.value==='BODY1'));
    } else if (selections.length) {
      assert.equal(selections.length,1);
      assert.deepEqual(selections[0].attachments,[]);
      assert.ok(selections[0].context.some(item=>item.ref===ref&&item.completeness==='unavailable'));
    } else {
      assert.equal(rejection?.reason.path,'$.additions');
      assert.match(rejection.reason.expected,/identity changed/);
    }
  } finally {await control.api.close();await f.api.close();}
});

for (const rotate of [false, true]) {
  test('C36R5-T27 by-value ProviderPort intent, rotate=' + rotate, async () => {
    const workers = [];
    const f = setup({ maxInvocations: 4, respond(invocation, ordinal, observe) {
      if (invocation.kind === 'delegate') {
        workers.push(invocation);
        return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId), output: 'Report' };
      }
      if (ordinal > 1) return final(invocation);
      assert.equal(observe({ ref: alias, kind: 'provider_tool', sourceId: 'tool-1',
        completeness: 'complete', value: 'selected body' }), ref);
      const intent = {
        additions: [{ kind: 'delegate', actionId: 'selected', roleId: 'fixture-worker', profileId: 'primary',
          objective: 'Inspect the observation', expectedResult: 'Report', contextRefs: [ref], accessibleRefs: [] }],
        waitPolicy: { kind: 'all_requested', targets: [{ kind: 'action', id: 'selected' }] },
      };
      assert.deepEqual(invocation.preflightIntent(intent).issues, []);
      if (rotate) assert.equal(invocation.evictObservationDescriptor(ref), true);
      return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId),
        controllerDeclaration: { kind: 'intent', value: structuredClone(intent) } };
    } });
    const control = setup({ maxInvocations: 1 });
    const initial = await (await control.api.submit(request())).completion;
    const ref = providerEvidenceRef(initial.operationId, initial.attempts[0].attemptId, alias);
    try {
      const state = await (await f.api.submit(request({ attachments: [{ ref, mediaType: 'text/plain' }] }))).completion;
      assert.deepEqual(f.respondErrors, []);
      if (rotate) {
        assert.equal(workers.length, 0);
        assert.match(state.events.find(event => event.kind === 'controller.invalid_proposal')?.reason.expected, /identity changed/);
      } else {
        assert.equal(workers.length, 1);
        assert.deepEqual(workers[0].attachments, []);
        assert.ok(workers[0].context.some(item => item.ref === ref && item.value === 'selected body'));
      }
    } finally {
      await control.api.close();
      await f.api.close();
    }
  });
}
