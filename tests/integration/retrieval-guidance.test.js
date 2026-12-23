import assert from 'node:assert/strict';
import { test } from 'node:test';
import { controllerInstructions } from '../../src/application/controller-context.js';
import { retrievalDetail } from '../../src/adapters/mcp-bridge.js';

test('C12R.8 optional history inspection remains a Controller choice rather than a mandatory workflow', () => {
  const instructions = controllerInstructions.join('\n');
  assert.match(instructions, /Retrieval of live observations, history and workMap is optional/);
  assert.doesNotMatch(instructions, /do not enumerate history by default/);
  assert.equal(instructions.match(/retrieval is optional|Retrieval of live observations, history and workMap is optional/g)?.length,1);
  assert.doesNotMatch(instructions, /page through metadata/i);
  // A separate model-owned summary is not elevated to a tool observation.
  assert.match(instructions, /Model summaries are separate claims citing covered observation references/);
});

test('C12R.8 MCP advice advertises optional retrieval without disabling the tools or hiding missing evidence', () => {
  const enabled = retrievalDetail(true);
  assert.match(enabled, /Optional MCP context_list and context_fetch/);
  assert.match(enabled, /when useful/);
  assert.match(controllerInstructions.join('\n'), /Explain material gaps/);
  assert.doesNotMatch(enabled, /Use MCP tools context_list and context_fetch/);
  const disabled = retrievalDetail(false);
  assert.match(disabled, /unavailable in this transport/);
  assert.match(disabled, /material missing evidence when relevant/);
});

test('C12R.8R.3 a direct Controller completion does not require historical MCP retrieval when tools are available', async () => {
  const { startMcpBridge } = await import('../../src/adapters/mcp-bridge.js');
  const { setup, final } = await import('../fixtures/application.js');
  const { request } = await import('../fixtures/core.js');
  let listCalls = 0, fetchCalls = 0;
  const { api, invocations } = setup({
    async respond(invocation) {
      assert.equal(invocation.kind, 'controller');
      assert.ok(invocation.contextAccess);
      const original = invocation.contextAccess;
      const bridge = await startMcpBridge({
        signal: invocation.signal,
        contextAccess: {
          list(cursor) { listCalls++; return original.list(cursor); },
          async fetch(ref, sourceOperationId) { fetchCalls++; return original.fetch(ref, sourceOperationId); },
          captureArtifact: original.captureArtifact,
        },
      });
      try {
        const response = await fetch(bridge.url, { method: 'POST',
          headers: { 'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
        });
        assert.equal(response.status, 200);
        const data = await response.json();
        assert.deepEqual(data.result.tools.map(tool => tool.name), ['context_list', 'context_fetch']);
        const [list,fetchTool]=data.result.tools;
        assert.match(list.description,/nextCursor exactly/);
        assert.match(list.description,/cursor or use 0/);
        assert.match(fetchTool.description,/nextOffset/);
        assert.match(fetchTool.description,/saved UTF-8\/JSON or binary data/);
        assert.match(fetchTool.description,/does not restore missing source data/);
        return final(invocation);
      } finally {
        bridge.close();
      }
    },
  });
  try {
    const result = await (await api.submit(request())).completion;
    assert.equal(result.status, 'finished');
    assert.equal(result.assessment.answer, 'Direct answer');
    assert.equal(invocations.length, 1);
    assert.deepEqual([listCalls, fetchCalls], [0, 0]);
  } finally {
    await api.close();
  }
});

test('C12R.9 review: no-MCP advisory still exposes optional nextController history access',()=>{
  const disabled=retrievalDetail(false);
  assert.match(disabled,/nextController\.contextRequest/);
  assert.match(disabled,/byte offsets/);
  assert.match(disabled,/without MCP/);
  const enabled=retrievalDetail(true);
  assert.match(enabled,/retrieve scoped historical records/);
  assert.doesNotMatch(enabled,/nextOffset|nextCursor/);
  assert.match(retrievalDetail(true,{},'delegate'),/material unavailable evidence/);
  assert.doesNotMatch(retrievalDetail(true,{},'delegate'),/nextController/);
});

test('C21 advertises negotiated aliases and only the role-appropriate no-MCP path',async()=>{
  const {startMcpBridge}=await import('../../src/adapters/mcp-bridge.js');
  const {renderCodexPrompt}=await import('../../src/adapters/cli/codex-prompt.js');
  const {setup,final}=await import('../fixtures/application.js');
  const {request}=await import('../fixtures/core.js');
  const {api,respondErrors}=setup({async respond(invocation){
    const bridge=await startMcpBridge({...invocation,
      externalTools:{list:()=>['context_list','context_fetch','evidence_list','evidence_fetch'].map(id=>({
        id,description:'External fixture '+id,effect:'read',inputSchema:{type:'object'}})),
        async call(){return {status:'completed',effect:'none'}}}});
    try{
      const prompt=renderCodexPrompt(invocation,'fixture',true,undefined,bridge);
      assert.match(prompt,/Optional MCP role_orchestrator_context_list and role_orchestrator_context_fetch/);
      assert.doesNotMatch(prompt,/Optional MCP context_list and context_fetch/);
      if(bridge.evidenceListToolName){
        assert.ok(prompt.includes(bridge.evidenceListToolName+' and '+bridge.evidenceFetchToolName));
        assert.ok(prompt.includes(bridge.evidenceFetchToolName));
      }
      const worker=renderCodexPrompt({...invocation,kind:'delegate',instructions:[]},'fixture',false);
      assert.match(worker,/Historical context retrieval via MCP is unavailable/);
      assert.doesNotMatch(worker,/nextController\.contextRequest/);
      assert.doesNotMatch(retrievalDetail(false,{},'delegate'),/nextController/);
      return final(invocation);
    }finally{bridge.close()}
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.equal(state.status,'finished',respondErrors.map(String).join('\n'));
  }finally{await api.close()}
});


test('C34R4 recommended practice reaches actual Controller and Worker Invocations with only available aliases',async()=>{
  const {findingUseGuidance}=await import('../../src/application/controller-context.js');
  const {renderInvocationPrompt}=await import('../../src/adapters/invocation-prompt.js');
  const {renderCodexPrompt}=await import('../../src/adapters/cli/codex-prompt.js');
  const {startMcpBridge}=await import('../../src/adapters/mcp-bridge.js');
  const {setup,final}=await import('../fixtures/application.js');
  const {request,outcome}=await import('../fixtures/core.js');
  const originalRole='Literal role instructions 🧪';
  const originalSkill='Literal skill instructions 🌍';
  const constraints=['Keep the task scope unchanged.'];
  const aliases=['publish_findings','context_list','context_fetch','evidence_list','evidence_fetch','context_fetch_many','evidence_fetch_many','submit_decision'];
  const delivered=[];
  const fx=setup({maxInvocations:3,extraCatalog:[
    {kind:'role',value:{id:'r4-role',instructions:originalRole,preferredProfiles:['primary']}},
    {kind:'skill',value:{id:'r4-skill',instructions:originalSkill}}
  ],async respond(inv){
    assert.equal(inv.instructions.filter(i=>i===findingUseGuidance).length,1);
    assert.deepEqual(inv.userConstraints,constraints);
    const role=inv.kind;
    const externalTools={list:()=>aliases.map(id=>({id,description:'External '+id,effect:'read',inputSchema:{type:'object'}})),
      async call(){return {status:'completed',effect:'none'};}};
    const bridge=await startMcpBridge({...inv,externalTools,...(role==='controller'&&{controllerDelivery:'intent_mcp'})});
    try{
      const names=['contextListToolName','contextFetchToolName','evidenceListToolName','evidenceFetchToolName',
        'contextBatchToolName','evidenceBatchToolName','publicationToolName'].map(key=>bridge[key]);
      assert.ok(names.every(Boolean));assert.ok(names.every(name=>!aliases.includes(name)));
      assert.equal(Boolean(bridge.decisionToolName),role==='controller');
      let cursor,tools=[],id=0;
      do{
        const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
          body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/list',params:cursor===undefined?{}:{cursor}})});
        assert.equal(response.status,200);const page=(await response.json()).result;
        tools.push(...page.tools);cursor=page.nextCursor;
      }while(cursor!==undefined);
      assert.ok(names.every(name=>tools.some(t=>t.name===name)));
      const publication=tools.find(t=>t.name===bridge.publicationToolName);
      assert.match(publication.description,/Use this tool throughout non-trivial work/);
      assert.match(publication.description,/uncertain is not an acknowledgment/);
      assert.match(publication.description,/Exact retries reuse IDs and content/);
      assert.deepEqual(publication.annotations,{readOnlyHint:false,destructiveHint:false,openWorldHint:false});
      const detail=retrievalDetail(true,bridge,role);
      assert.match(detail,/Use known refs directly/);
      assert.match(detail,/reduce separate calls/);
      assert.match(detail,/continue working/);
      const input={...inv,...(role==='controller'&&{controllerDelivery:'intent_mcp',controllerDecisionToolName:bridge.decisionToolName})};
      const prompts=[renderInvocationPrompt(input,detail)];
      if(role==='delegate')prompts.push(renderCodexPrompt(inv,'fixture',true,undefined,bridge));
      else{
        const knowledge=await startMcpBridge({...inv,externalTools});
        try{
          assert.equal(knowledge.decisionToolName,undefined);
          assert.equal(knowledge.publicationToolName,bridge.publicationToolName);
          for(const controllerDelivery of [undefined,'intent_text']){
            const textInput={...inv,controllerDelivery};
            prompts.push(renderInvocationPrompt(textInput,retrievalDetail(true,knowledge,role)),renderCodexPrompt(textInput,'fixture',true,undefined,knowledge));
          }
        }finally{knowledge.close();}
      }
      for(const prompt of prompts){
        assert.ok(prompt.includes(JSON.stringify(findingUseGuidance)));
        assert.ok(names.every(name=>prompt.includes(name)));
        assert.equal(prompt.split(JSON.stringify(findingUseGuidance)).length,2);
        if(role==='delegate'){assert.ok(!prompt.includes('submit_decision'));assert.ok(prompt.includes(originalRole));assert.ok(prompt.includes(originalSkill));}
      }
      const fallbackModes=role==='controller'?[undefined,'intent_text']:[undefined];
      for(const controllerDelivery of fallbackModes){
        const fallbackInput={...inv,controllerDelivery};
        for(const prompt of [renderInvocationPrompt(fallbackInput,retrievalDetail(false,{},role)),renderCodexPrompt(fallbackInput,'fixture',false)]){
          assert.ok(prompt.includes(JSON.stringify(findingUseGuidance)));
          assert.ok(names.every(name=>!prompt.includes(name)));
          assert.doesNotMatch(prompt,/publish_findings|evidence_list|evidence_fetch_many/);
          if(role==='delegate')assert.doesNotMatch(prompt,/nextController\.contextRequest|submit_decision/);
        }
      }
      delivered.push(role);
    }finally{bridge.close();}
    if(role==='delegate')return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Worker ordinary result',
      findings:[{findingId:'r4-note',author:'primary',subject:'Fixture',claim:'Worker ordinary finding',supports:[],uncertainties:[]}]};
    const contextCursor=inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor;
    if(!inv.context.some(item=>item.value==='Worker ordinary result'))return final(inv,{contextCursor,finalAssessment:undefined,
      additions:[{kind:'delegate',actionId:'worker',profileId:'primary',roleId:'r4-role',skills:['r4-skill'],objective:'Inspect source',
        expectedResult:'Report',contextRefs:[],dependsOn:[]}],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
    return final(inv,{contextCursor});
  }});
  try{
    assert.match(findingUseGuidance,/actively use Findings/);
    assert.match(findingUseGuidance,/focused notes/);
    assert.match(findingUseGuidance,/canonical observation ref identifies the recorded result/);
    assert.match(findingUseGuidance,/scope, budgets and available interfaces/);
    assert.match(findingUseGuidance,/new findingId and supersedes/);
    const state=await(await fx.api.submit(request({userConstraints:constraints}))).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');
    assert.deepEqual(delivered,['controller','delegate','controller']);
    assert.equal(fx.invocations.length,3);
    assert.ok(state.events.some(event=>event.findings?.some(f=>f.findingId==='r4-note')));
    assert.equal(state.events.filter(event=>event.kind==='findings.published').length,0);
    assert.deepEqual(state.assessment.findingRefs,[]);
  }finally{await fx.api.close();}
});
