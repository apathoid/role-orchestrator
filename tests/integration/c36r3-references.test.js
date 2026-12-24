import test from 'node:test';
import assert from 'node:assert/strict';
import { final, setup } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';

const alias = 'transient-tool:1';
const attachment = {ref:alias,mediaType:'text/plain'};
const emit = (observe, ordinal) => observe({
  ref:'transient-tool:'+ordinal,kind:'provider_tool',sourceId:'tool-'+ordinal,
  completeness:'complete',value:'retained body '+ordinal,
});

for (const mode of ['control','rotate','replace']) {
  test('C36R3-T08–T10 registered Worker selection across rotation: '+mode, async () => {
    const selection = [];
    let selectedRef;
    const f = setup({maxInvocations:5,async respond(invocation, ordinal, observe) {
      if (invocation.kind === 'delegate') {
        selection.push({
          refs:invocation.context.filter(item=>item.source==='provider_reported').map(item=>item.ref),
          body:(await invocation.contextAccess.fetch(selectedRef)).item?.value,
          attachments:invocation.attachments,
        });
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'Report'};
      }
      if (ordinal > 1) return final(invocation);
      selectedRef = emit(observe,1);
      const bridge = await startMcpBridge({...invocation,controllerDelivery:'intent_mcp'});
      try {
        let id = 0;
        async function submit(ref,replaces) {
          const result = await fetch(bridge.url,{
            method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
            body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{
              name:bridge.decisionToolName,
              arguments:{replaces,intent:{additions:[{
                kind:'delegate',actionId:'selected',roleId:'fixture-worker',profileId:'primary',
                objective:'Inspect the selected observation',expectedResult:'Report',contextRefs:[ref],
              }],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'selected'}]}}},
            }}),
          });
          const receipt = JSON.parse((await result.json()).result.content[0].text);
          assert.equal(receipt.registered,true);
          assert.deepEqual(receipt.preflight.issues,[]);
          return receipt;
        }
        const first = await submit(alias);
        if (mode !== 'control') assert.equal(invocation.evictObservationDescriptor(selectedRef),true);
        if (mode === 'replace') {
          selectedRef = emit(observe,2);
          await submit(selectedRef,first.proposalRef);
        }
        const selected = await bridge.finalizeDecision();
        assert.equal(selected.kind,'intent');
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),controllerDeclaration:{kind:'intent',value:selected.value}};
      } finally { bridge.close(); }
    }});
    try {
      const state = await (await f.api.submit(request({attachments:[attachment]}))).completion;
      assert.deepEqual(f.respondErrors,[]);
      assert.equal(state.status,'finished');
      const rejection = state.events.find(event=>event.kind==='controller.invalid_proposal');
      if (mode === 'rotate') {
        assert.deepEqual(selection,[]);
        assert.equal(rejection?.reason.path,'$.additions');
        assert.match(rejection.reason.expected,/identity changed/);
      } else {
        assert.equal(rejection,undefined);
        assert.deepEqual(selection,[{
          refs:[selectedRef],body:'retained body '+(mode==='replace'?2:1),attachments:[],
        }]);
      }
    } finally { await f.api.close(); }
  });
}
