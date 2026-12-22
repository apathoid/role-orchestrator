import { readInvocationPrompt } from '../fixtures/read-invocation-prompt.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessmentAnswerGuidance, decisionContract, decisionCoordinationContract, decisionCoordinationRules, decisionExample } from '../../src/application/decision-instructions.js';
import { controllerIntentContract, controllerIntentInputDescription } from '../../src/application/controller-intent-instructions.js';
import {lateFindingFixture} from '../fixtures/c32-r1.js';
import { controllerInstructions, findingUseGuidance } from '../../src/application/controller-context.js';
import { decodeDecision } from '../../src/core/contracts.js';
import { decodeControllerIntent } from '../../src/core/controller-intent.js';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';
import { parseDecisionText, renderInvocationPrompt } from '../../src/adapters/invocation-prompt.js';
import { setup, final, abortOnly } from '../fixtures/application.js';
import { outcome, request } from '../fixtures/core.js';

test('C12R.10 shared Decision example decodes and admits with actual invocation ids', async () => {
  const shape=JSON.parse(decisionExample);
  assert.equal(decodeDecision(shape).kind,'accepted');
  const answer='# Heading\nПривет 🧪\n{"nested":true}';
  const {api}=setup({respond(invocation) {
    assert.equal(invocation.instructions.filter(x=>x===decisionContract).length,1);
    const host=invocation.context.find(x=>x.ref==='host:invocation-context').value;
    const prompt=renderInvocationPrompt(invocation,'fixture');
    const payload=readInvocationPrompt(prompt);
    assert.equal(payload.instructions.filter(x=>x===decisionContract).length,1);
    assert.deepEqual(payload.instructions, controllerInstructions);
    assert.ok(!prompt.includes('cursor?: number'));
    assert.match(decisionContract, /declared result/);
    assert.match(decisionContract, /finalAssessment\.answer/);
    assert.match(decisionContract, /findingRefs/);
    assert.match(decisionContract, /non-empty string/);
    assert.ok(payload.instructions.some(x=>x.includes('tools.bridge')));
    assert.ok(payload.instructions.some(x=>x.includes('workMap')));
    const output={...shape,operationId:invocation.operationId,contextCursor:host.contextCursor,
      finalAssessment:{...shape.finalAssessment,author:invocation.profile.profileId,answer}};
    return {...final(invocation),output};
  }});
  try {
    const state=await (await api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.equal(state.assessment.answer,answer);
    assert.deepEqual(state.assessment.requirements,[]);
  } finally { await api.close(); }
});

test('C12R.10R review: optional requirement reason follows the existing non-empty string decoder', () => {
  const withRequirement = () => {
    const value = JSON.parse(decisionExample);
    value.finalAssessment.requirements.push({ requirementId: 'requirement', status: 'unverified',
      observationRefs: [], findingRefs: [] });
    return value;
  };
  for (const reason of [null, '', ' \t\n']) {
    const value = withRequirement();
    value.finalAssessment.requirements[0].reason = reason;
    assert.deepEqual(decodeDecision(value), {kind:'rejected',reason:{
      code:'INVALID_PROPOSAL',path:'$.finalAssessment.requirements[0].reason',expected:'a non-empty string',
    }});
  }
  const value = withRequirement();
  delete value.finalAssessment.requirements[0].reason;
  assert.equal(decodeDecision(value).kind, 'accepted');
  value.finalAssessment.requirements[0].reason = '  valid explanation  ';
  const result = decodeDecision(value);
  assert.equal(result.kind, 'accepted');
  assert.equal(result.value.finalAssessment.requirements[0].reason, '  valid explanation  ');
});

test('C12R.10 text parse distinguishes malformed, non-object and bounded depth without repair',()=>{
  for (const raw of ['{', 'not JSON', '```json\n{}\n```']) {
    assert.deepEqual(parseDecisionText(raw),{output:raw,decisionTextError:'invalid_json'});
  }
  for (const raw of ['null','false','42','"text"','[]']) {
    assert.deepEqual(parseDecisionText(raw),{output:JSON.parse(raw),decisionTextError:'non_object'});
  }
  const deep='{"x":'.repeat(17)+'0'+'}'.repeat(17);
  assert.deepEqual(parseDecisionText(deep),{output:deep,decisionTextError:'depth'});
  assert.deepEqual(parseDecisionText(decisionExample),{output:JSON.parse(decisionExample)});
  assert.equal(decodeDecision(parseDecisionText('{"assessment":{}}').output).kind,'rejected');
});

test('C12R.10 missing explicit Catalog skill is addressed without blocking independent native or configured skill Workers', async()=>{
  const action=(actionId,skills)=>({actionId,kind:'delegate',profileId:'primary',roleId:'fixture-worker',objective:'Use available tools',
    contextRefs:[],dependsOn:[],expectedResult:'Report',...(skills?{skills}:{})});
  const actions=[action('missing',['native-not-in-catalog']),action('native'),action('registered',['registered'])];
  let controllers=0;
  const {api,invocations}=setup({maxInvocations:4,maxConcurrentInvocations:2,
    extraCatalog:[{kind:'skill',value:{id:'registered',instructions:'Selected instructions'}}],
    respond(invocation) {
      if(invocation.kind==='delegate'){
        assert.ok(!invocation.instructions.includes(decisionContract));
        if(invocation.actionId==='native') assert.equal(invocation.skillInstructions,undefined);
        else assert.deepEqual(invocation.skillInstructions,[{id:'registered',status:'complete',instructions:'Selected instructions'}]);
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'report'};
      }
      if(++controllers===1) return final(invocation,{finalAssessment:undefined,additions:actions,
        waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
      const host=invocation.context.find(x=>x.ref==='host:invocation-context').value;
      const rejected=host.actions.find(a=>a.kind==='action.rejected'&&a.actionId==='missing');
      assert.equal(rejected.code,'CAPABILITY_UNAVAILABLE');
      assert.equal(rejected.category,'skill');
      assert.equal(rejected.resource,'native-not-in-catalog');
      assert.equal(rejected.detail,'Skill ID is not registered in the Host Catalog. Native capabilities are independent of this catalog.');
      return final(invocation);
    }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.deepEqual(invocations.filter(i=>i.kind==='delegate').map(i=>i.actionId).sort(),['native','registered']);
    assert.equal(state.attempts.some(a=>a.actionId==='missing'),false);
  }finally{await api.close();}
});

test('C12R.10 invalid proposal leaves accepted independent Worker and observed native effects intact', {timeout:5000}, async()=>{
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  const action=actionId=>({actionId,kind:'delegate',profileId:'primary',roleId:'fixture-worker',objective:'Independent work',
    contextRefs:[],dependsOn:[],expectedResult:'Report'});
  let controllers=0, workers=0;
  const {api,invocations}=setup({maxInvocations:5,maxConcurrentInvocations:2,
    async respond(invocation,count,observe) {
      if(invocation.kind==='delegate'){
        workers++;
        assert.equal(invocation.actionId,'accepted');
        started.resolve();
        await release.promise;
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'Worker result'};
      }
      if(++controllers===1) return final(invocation,{finalAssessment:undefined,
        additions:[action('accepted')],nextController:{continue:true}});
      if(controllers===2){
        await started.promise;
        observe({ref:'native-effect',source:'provider_reported',completeness:'complete',value:'Native observation'});
        const response=final(invocation,{finalAssessment:undefined,
          additions:[action('never-dispatch')],nextController:{continue:true}});
        return {...response,outcome:outcome(invocation.attemptId,{effect:'unknown'}),
          output:{...response.output,schemaVersion:2}};
      }
      if(controllers===3){
        const correction=invocation.context.find(x=>x.ref==='host:decision-error').value;
        assert.equal(correction.path,'$.schemaVersion');
        const host=invocation.context.find(x=>x.ref==='host:invocation-context').value;
        assert.ok(host.effectUncertainties.some(x=>x.effect==='unknown'&&x.dispatchCertainty==='sent'));
        release.resolve();
        return final(invocation,{finalAssessment:undefined,
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'accepted'}]}});
      }
      return final(invocation);
    }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.equal(state.status,'finished');
    assert.equal(workers,1);
    assert.equal(controllers,4);
    assert.equal(invocations.length,5);
    assert.equal(state.attempts.some(a=>a.actionId==='never-dispatch'),false);
    const rejected=state.events.find(e=>e.kind==='controller.invalid_proposal');
    const invalidOutcome=state.events.find(e=>e.kind==='attempt.outcome'&&e.outcome.attemptId===rejected.attemptId);
    assert.equal(invalidOutcome.outcome.effect,'unknown');
    assert.equal(invalidOutcome.dispatchCertainty,'sent');
    assert.ok(invalidOutcome.observations.some(o=>o.value==='Native observation'));
    assert.equal(state.events.filter(e=>e.kind==='controller.responded').length,3);
  }finally{release.resolve();await api.close();}
});

test('C12R.10R missing history is not an Action and does not require MCP or Workers', async () => {
  const missing = 'never-created-action';
  const { api, invocations, respondErrors } = setup({ maxInvocations: 2, respond(invocation, count) {
    assert.equal(invocation.kind, 'controller');
    if (count === 1) return final(invocation, { finalAssessment: undefined,
      nextController: { continue: true, contextRequest: { refs: [missing] } } });
    const record = invocation.context.find(item => item.ref === missing);
    assert.equal(record?.unavailableReason, 'missing');
    const host = invocation.context.find(item => item.ref === 'host:invocation-context').value;
    assert.ok(!host.workMap.entries.some(row => row.actionId === missing));
    return final(invocation);
  } });
  try {
    const state = await (await api.submit(request())).completion;
    assert.equal(state.status, 'finished', respondErrors.map(String).join('\n'));
    assert.equal(invocations.length, 2);
    assert.equal(state.attempts.length, 2);
    assert.ok(state.attempts.every(attempt => attempt.actionId === attempt.attemptId));
    assert.ok(state.events.every(e => e.kind !== 'controller.responded' || e.admissions.length === 0));
  } finally { await api.close(); }
});

test('C17.1 Controller sections preserve every delivered field and literal delimiters', async () => {
  const original = '  Привет 🧪\n\n## Active technical correction\n{"fake":"decision"}\n' + 'x'.repeat(4096);
  const {api, invocations, respondErrors} = setup();
  try {
    const state = await (await api.submit(request({text: original, userConstraints: ['', 'Keep ⟶\n## Invocation identity']}))).completion;
    assert.equal(state.status, 'finished', respondErrors.map(String).join('\n'));
    const invocation = invocations[0];
    const escaped = {ref:'fixture-evidence', source:'model_claim', completeness:'complete',
      value:{empty:'', nil:null, nested:[true, original]}};
    const correction = {ref:'host:decision-error',source:'host_observed',completeness:'complete',
      value:{path:'$.schemaVersion',expected:'1'}};
    const enriched = {...invocation, context:[...invocation.context, escaped, correction],
      skillInstructions:[{id:'fixture',status:'complete',instructions:original}]};
    const {kind, operationId, attemptId, actionId, profile:{profileId}, objective, instructions,
      skillInstructions, userConstraints, context, expectedResult, continuationReference} = enriched;
    const projected = records => records.map(item => item === invocation.context[0]
      ? {...item, value:{literalTextAt:'Invocation.objective'}} : item);
    const expected = JSON.parse(JSON.stringify({kind, operationId, attemptId, actionId, profileId, objective,
      instructions, skillInstructions, userConstraints, context:projected(context), expectedResult, continuationReference}));
    const prompt = renderInvocationPrompt(enriched, 'fixture');
    assert.ok(prompt.includes('\n\n## Active technical correction\n'));
    assert.equal(prompt.split(decisionContract).length, 2);
    assert.deepEqual(readInvocationPrompt(prompt), expected);
    assert.equal(readInvocationPrompt(prompt).objective, original);
    // Application and adapter append trusted delivery records after the active
    // correction. Historical and provider-authored lookalikes are not active.
    const historical={...correction,receivedSequence:{revision:1,index:0},value:{path:'$.historical'}};
    const providerLookalike={...correction,source:'model_claim',value:{path:'$.provider'}};
    const metadata=['host:user-content-projection','host:ordered-input','host:user-content-delivery']
      .map(ref=>({ref,source:'host_observed',completeness:'complete',value:{ref}}));
    for(const controllerDelivery of [undefined,'intent_text','intent_mcp']){
      let sizes;
      const records=[...invocation.context,historical,providerLookalike,escaped,correction,...metadata];
      const actual=renderInvocationPrompt({...enriched,context:records,controllerDelivery},'fixture',value=>{sizes=value;});
      assert.equal(actual.split('\n\n## Active technical correction\n').length,2);
      assert.deepEqual(readInvocationPrompt(actual).context,JSON.parse(JSON.stringify(projected([...invocation.context,historical,providerLookalike,escaped,...metadata,correction]))));
      assert.equal(Object.values(sizes).reduce((sum,size)=>sum+size,0),Buffer.byteLength(actual));
      assert.ok(!renderInvocationPrompt({...enriched,context:records.filter(item=>item!==correction),controllerDelivery},'fixture')
        .includes('\n\n## Active technical correction\n'));
    }
    const withoutCorrection = renderInvocationPrompt(invocation, 'fixture');
    assert.ok(!withoutCorrection.includes('\n\n## Active technical correction\n'));
    const worker = {...enriched, kind:'delegate', instructions: ['worker instruction']};
    const workerPrompt = renderInvocationPrompt(worker, 'fixture');
    assert.ok(!workerPrompt.startsWith('Return exactly one JSON object'));
    assert.equal(readInvocationPrompt(workerPrompt).instructions[0], 'worker instruction');
    assert.equal(workerPrompt.includes(decisionContract), false);
  } finally { await api.close(); }
});

test('C19 answer guidance is delivered once in every Controller transport without changing answer text', async () => {
  const {api, invocations, respondErrors} = setup();
  try {
    const state = await (await api.submit(request())).completion;
    assert.equal(state.status, 'finished', respondErrors.map(String).join('\n'));
    const invocation = invocations[0];
    assert.match(assessmentAnswerGuidance, /Provide the requested result directly/);
    assert.match(assessmentAnswerGuidance, /rather than merely reporting/);
    assert.match(assessmentAnswerGuidance, /action or an external artifact/);
    assert.equal(decisionContract.split(assessmentAnswerGuidance).length, 2);
    assert.equal(controllerIntentContract.split(assessmentAnswerGuidance).length, 2);
    for (const controllerDelivery of [undefined, 'intent_text', 'intent_mcp']) {
      const prompt = renderInvocationPrompt({...invocation, controllerDelivery}, 'fixture');
      assert.equal(prompt.split(assessmentAnswerGuidance).length, 2);
      assert.equal(prompt.split('Observation completeness describes capture completeness, not tool success or evidence sufficiency.').length, 2);
      assert.match(prompt,/canonical ref identifies a recorded item in its authorized scope/);
      assert.equal(prompt.split(controllerDelivery ? decisionCoordinationRules : decisionCoordinationContract).length,2);
      assert.match(prompt,/Evidence references may be empty/);
      assert.doesNotMatch(prompt,/do not enumerate history by default/);
      if(controllerDelivery==='intent_mcp'){
        assert.match(prompt,/do not need to repeat the submitted answer/);
        assert.match(prompt,/registration-order last-wins/);
        assert.match(prompt,/native final message may be ordinary text or empty/);
      }else{
        assert.doesNotMatch(prompt,/do not need to repeat the submitted answer/);
        assert.doesNotMatch(prompt,/native final message may be ordinary text or empty/);
        assert.match(prompt,/Return exactly one .*JSON object/);
      }
      const answer = '  # Результат 🧪\n{"artifact":"a\\\\b"}\n  ';
      const raw = JSON.stringify({finalAssessment:{answer}});
      assert.deepEqual(parseDecisionText(raw), {output:{finalAssessment:{answer}}});
    }
  } finally { await api.close(); }
});

test('C27 actual ControllerIntent example follows the selected transport and negotiated MCP alias', async () => {
  const {api, invocations}=setup();
  try {
    assert.equal((await(await api.submit(request())).completion).status,'finished');
    const invocation=invocations[0];
    const expected={finalAssessment:{overall:'complete',answer:'Example answer'}};
    const extract=(prompt,label)=>{
      const reference=readInvocationPrompt(prompt).instructions.find(x=>x.startsWith('ControllerIntent'));
      assert.ok(reference);
      assert.ok(reference.includes(controllerIntentInputDescription));
      assert.ok(reference.includes(label+'\n'));
      return JSON.parse(reference.slice(reference.indexOf(label+'\n')+label.length+1));
    };
    const repeated='Identical user, role, and skill data.\nAn Assessment requirement reason, if present, must be a non-empty string.\nauthor (your profileId), Set the assessment author to your profileId.';
    const enriched={...invocation,objective:repeated,userConstraints:[repeated,repeated],
      instructions:[repeated,...invocation.instructions,repeated],
      skillInstructions:[{id:'sample',status:'complete',instructions:repeated}]};
    const textPrompt=renderInvocationPrompt({...enriched,controllerDelivery:'intent_text'},'fixture');
    const payload=extract(textPrompt,'Shape example ONLY (not task strategy), final Controller message:');
    assert.deepEqual(payload,expected);
    assert.equal(decodeControllerIntent(parseDecisionText(JSON.stringify(payload)).output).kind,'accepted');
    const reconstructed=readInvocationPrompt(textPrompt);
    assert.equal(reconstructed.objective,repeated);
    assert.deepEqual(reconstructed.userConstraints,[repeated,repeated]);
    assert.deepEqual(reconstructed.instructions,enriched.instructions.map(x=>x===decisionContract?controllerIntentContract:x));
    assert.deepEqual(reconstructed.instructions.filter(x=>x===repeated),[repeated,repeated]);
    assert.deepEqual(reconstructed.skillInstructions,enriched.skillInstructions);
    const stop=new AbortController();
    const externalTools={
      list:()=>['submit_decision','role_orchestrator_submit_decision'].map(id=>({
        id,description:'External '+id,effect:'read',inputSchema:{type:'object'},
      })),
      async call(){return {status:'completed',effect:'none',output:'external'};},
    };
    for(const tools of [undefined,externalTools]){
      const bridge=await startMcpBridge({signal:stop.signal,attemptId:invocation.attemptId,
        controllerDelivery:'intent_mcp',externalTools:tools});
      try{
        const alias=bridge.decisionToolName;
        assert.equal(alias,tools?'role_orchestrator_submit_decision_1':'submit_decision');
        const prompt=renderInvocationPrompt({...enriched,controllerDelivery:'intent_mcp',controllerDecisionToolName:alias},'fixture');
        const args=extract(prompt,'Shape example ONLY (not task strategy), arguments for '+alias+':');
        assert.deepEqual(args,{intent:expected});
        assert.ok(prompt.includes('MCP '+alias+'({intent,replaces?})'));
        const rpc=async(method,params,id)=>{
          const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
          assert.equal(response.status,200);
          return (await response.json()).result;
        };
        const listing=await rpc('tools/list',{},1);
        const tool=listing.tools.find(x=>x.name===alias);
        assert.ok(tool.description.includes(controllerIntentInputDescription));
        assert.deepEqual(tool.inputSchema,{type:'object',properties:{intent:{},replaces:{type:'string'}},
          required:['intent'],additionalProperties:false});
        const receipt=JSON.parse((await rpc('tools/call',{name:alias,arguments:args},2)).content[0].text);
        assert.equal(receipt.kind,'proposal_pending');
        assert.equal(receipt.registered,true);
        const selected=await bridge.finalizeDecision();
        assert.equal(selected.kind,'intent');
        assert.equal(selected.value.finalAssessment.answer,'Example answer');
        const actual=readInvocationPrompt(prompt);
        assert.deepEqual(actual.userConstraints,[repeated,repeated]);
        assert.deepEqual(actual.instructions.filter(x=>x===repeated),[repeated,repeated]);
        assert.deepEqual(actual.skillInstructions,enriched.skillInstructions);
      }finally{bridge.close();}
    }
    stop.abort();
    const reference=readInvocationPrompt(textPrompt).instructions.find(x=>x.startsWith('ControllerIntent'));
    assert.equal(reference.split('Requirement reason (if present)').length,2);
    assert.doesNotMatch(reference,/An Assessment requirement reason, if present/);
    const legacy=renderInvocationPrompt(enriched,'fixture');
    assert.ok(legacy.includes(decisionContract));
    assert.deepEqual(readInvocationPrompt(legacy).instructions,enriched.instructions);
    const worker=renderInvocationPrompt({...enriched,kind:'delegate',instructions:[repeated,repeated]},'fixture');
    assert.deepEqual(readInvocationPrompt(worker).instructions,[repeated,repeated]);
    assert.doesNotMatch(worker,/Shape example ONLY/);
  }finally{await api.close();}
});

 
test('C32 final with optional findings needs no additional Invocation', async () => {
  for(const mode of ['legacy','intent']){
    const claim={findingId:'final',claim:'A reusable conclusion',subject:'fixture',supports:[],uncertainties:[]};
    const fx=setup({maxInvocations:1,respond(inv){
      const contextCursor=inv.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
      if(mode==='legacy')return final(inv,{contextCursor,findings:[{...claim,author:inv.profile.profileId}]});
      const intent={finalAssessment:{overall:'complete',answer:'Direct answer'},findings:[claim]};
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:intent,controllerDeclaration:{kind:'intent',value:intent}};
    }});
    try{
      const state=await(await fx.api.submit(request())).completion;
      assert.deepEqual(fx.respondErrors,[]);
      assert.equal(state.status,'finished');
      assert.equal(state.assessment.answer,'Direct answer');
      assert.equal(fx.invocations.length,1);
      const accepted=state.events.find(event=>event.kind==='controller.responded');
      assert.deepEqual(accepted.decision.findings,[{...claim,author:'primary',supersedes:undefined}]);
    }finally{await fx.api.close();}
  }
});

test('C32 selected Worker knowledge uses shared guidance without changing ordinary output or scope', async () => {
  const role = {kind:'role',value:{id:'fixture-role',preferredProfiles:['primary'],instructions:'Literal role: author (your profileId), Set the assessment author to your profileId.'}};
  const skill = {kind:'skill',value:{id:'fixture-skill',instructions:'Literal skill instructions'}};
  const known = {findingId:'known',author:'primary',claim:'Reusable claim',subject:'fixture',supports:[],uncertainties:['May change'],supersedes:undefined};
  const other = {...known,findingId:'other',claim:'Unselected claim'};
  let controllers = 0, foreignRef, workerEvidence;
  const fx = setup({maxInvocations:6,extraCatalog:[role,skill],async respond(inv,count,observe){
    if(inv.kind==='delegate'){
      assert.ok(inv.instructions.includes(role.value.instructions));
      assert.deepEqual(inv.skillInstructions,[{id:'fixture-skill',status:'complete',instructions:skill.value.instructions}]);
      const prompt = readInvocationPrompt(renderInvocationPrompt(inv,'fixture'));
      assert.deepEqual(prompt.instructions,inv.instructions);
      assert.deepEqual(prompt.skillInstructions,inv.skillInstructions);
      assert.ok(prompt.instructions.some(line=>line.includes('Findings are operation-scoped working notes')));
      assert.ok(prompt.instructions.includes(findingUseGuidance));
      assert.match(findingUseGuidance,/model-authored claims, not Host-verified facts/);
      assert.match(findingUseGuidance,/actively use Findings/);
      assert.match(findingUseGuidance,/Use the independent publication tool when available during ongoing work/);
      assert.ok(!prompt.instructions.some(line=>line.includes('submit_decision')));
      assert.deepEqual(inv.context.find(item=>item.ref==='finding:known')?.value,known);
      assert.ok(!inv.context.some(item=>item.ref==='finding:other'));
      assert.ok(inv.evidenceAccess);
      assert.equal(inv.evidenceAccess.list().total,0);
      assert.equal(inv.evidenceAccess.fetch(foreignRef).reason,'missing');
      const ownRef=observe({ref:'worker-evidence',kind:'provider_tool',sourceId:'worker',completeness:'complete',value:'Worker-owned evidence'});
      assert.ok(ownRef);
      assert.equal(inv.evidenceAccess.fetch(ownRef).value,'Worker-owned evidence');
      assert.equal(inv.evidenceAccess.fetch({index:0}).item.ref,ownRef);
      assert.deepEqual(inv.evidenceAccess.list().items.map(item=>item.ref),[ownRef]);
      workerEvidence=inv.evidenceAccess;
      assert.equal(inv.preflightIntent,undefined);
      const listing = inv.contextAccess.list();
      assert.equal(listing.kind,'available');
      assert.deepEqual(listing.items.map(item=>item.ref),['finding:known']);
      return {dispatchCertainty:'sent',outcome:outcome(inv.attemptId),output:'Ordinary Worker report'};
    }
    const contextCursor=inv.context.find(item=>item.ref==='host:invocation-context').value.contextCursor;
    if(++controllers===1){
      foreignRef=observe({ref:'controller-evidence',kind:'provider_tool',sourceId:'controller',completeness:'complete',value:'Controller-owned evidence'});
      assert.ok(foreignRef);
      return final(inv,{contextCursor,finalAssessment:undefined,findings:[known,other],nextController:{continue:true}});
    }
    if(controllers===2)return final(inv,{contextCursor,finalAssessment:undefined,additions:[{
      actionId:'selected',kind:'delegate',profileId:'primary',roleId:'fixture-role',skills:['fixture-skill'],
      objective:'Review selected context',expectedResult:'ordinary report',contextRefs:['finding:known'],dependsOn:[],
    }],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'selected'}]}});
    assert.ok(inv.context.some(item=>item.value==='Ordinary Worker report'));
    return final(inv,{contextCursor});
  }});
  try {
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(state.status,'finished');
    assert.equal(controllers,3);
    assert.equal(fx.invocations.filter(inv=>inv.kind==='delegate').length,1);
    assert.deepEqual(workerEvidence.list(),{kind:'unavailable',reason:'closed'});
    assert.deepEqual(workerEvidence.fetch({index:0}),{kind:'unavailable',reason:'closed'});
  } finally { await fx.api.close(); }
});

for(const [boundary,budget] of [['reserve',65536],['open',65536],['open',1024],['open',1]]){
  test((budget === 1 ? 'C32-R1/C36.4 impossible Worker budget ' : 'C32-R1 actual late Finding at ')+boundary+' budget '+budget,{timeout:15000},async()=>{
    const result=await lateFindingFixture(undefined,boundary,budget);
    if (budget === 1) {
      assert.equal(result.invocations, 2);
      return;
    }
    assert.ok(result.instructions.includes(findingUseGuidance));
    assert.equal(result.instructions.filter(i=>i===findingUseGuidance).length,1);
    assert.equal(result.invocations,4);
  });
}


test('C32-R1 cancelling an Operation while a Worker waits for a slot never dispatches that Worker',{timeout:15000},async()=>{
  const waiting=Promise.withResolvers();
  const actions=['source','queued'].map(actionId=>({actionId,kind:'delegate',profileId:'primary',roleId:'fixture-worker',
    objective:actionId,expectedResult:'ordinary report',contextRefs:['finding:future'],dependsOn:[]}));
  const fx=setup({maxConcurrentInvocations:1,maxInvocations:4,
    emit(event){if(event.eventName==='action.deferred'&&event.actionId==='queued')waiting.resolve();},
    async respond(inv){
      if(inv.kind==='controller')return final(inv,{contextCursor:inv.context.find(i=>i.ref==='host:invocation-context').value.contextCursor,
        finalAssessment:undefined,additions:actions,waitPolicy:{kind:'all_requested',targets:actions.map(a=>({kind:'action',id:a.actionId}))}});
      assert.equal(inv.actionId,'source');
      assert.ok(inv.instructions.includes(findingUseGuidance));
      await abortOnly(inv.signal);
    }});
  try{
    const task=await fx.api.submit(request());
    await waiting.promise;
    await fx.api.cancel(task.operation.operationId);
    const state=await task.completion;
    assert.equal(state.status,'cancelled');
    assert.deepEqual(fx.invocations.filter(inv=>inv.kind==='delegate').map(inv=>inv.actionId),['source']);
    assert.ok(!state.attempts.some(a=>a.actionId==='queued'&&a.dispatchCertainty!=='not_sent'));
  }finally{waiting.resolve();await fx.api.close();}
});
