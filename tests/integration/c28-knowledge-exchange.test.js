import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setup,final} from '../fixtures/application.js';
import {outcome,request} from '../fixtures/core.js';
import {decodeSnapshot,encodeSnapshot} from '../../src/core/snapshot.js';
import {operationHistory,operationWorkMap} from '../../src/application/controller-context.js';

const action=id=>({actionId:id,kind:'delegate',profileId:'primary',objective:id,
  expectedResult:'ordinary report',dependsOn:[],contextRefs:[]});

test('C28: ordinary result links retain exact native and synthetic identity across snapshot decoding',async()=>{
  let controller=0;
  let nativeRef,intermediateRef;
  const {api,respondErrors}=setup({maxInvocations:8,maxConcurrentInvocations:2,async respond(invocation,count,observe){
    if(invocation.kind==='delegate'){
      if(invocation.actionId==='native'){
        intermediateRef=observe({ref:'intermediate',kind:'model',sourceId:'native-other',completeness:'complete',value:'same report'});
        nativeRef=observe({ref:'final',kind:'model',sourceId:'native-final',completeness:'complete',value:'same report'});
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{outputRefs:[
          {ref:intermediateRef,kind:'output',source:'model_claim'},
          {ref:nativeRef,kind:'output',source:'model_claim'}]}),output:'same report',outputObservationRef:nativeRef};
      }
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:false};
    }
    controller++;
    if(controller===1)return final(invocation,{finalAssessment:undefined,additions:[action('native'),action('structured')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'native'},{kind:'action',id:'structured'}]}});
    assert.equal(invocation.context.find(item=>item.ref===nativeRef)?.value,'same report');
    assert.equal(invocation.context.some(item=>item.ref===intermediateRef),false);
    assert.ok(invocation.context.find(item=>item.ref==='host:invocation-context').value.historyBudget.excludedByDefault>0);
    return final(invocation);
  }});
  try{
    const state=await(await api.submit(request())).completion;
    assert.deepEqual(respondErrors,[]);
    assert.equal(state.status,'finished');
    const decoded=decodeSnapshot(encodeSnapshot(state));
    assert.equal(decoded.kind,'accepted');
    const saved=decoded.value;
    const nativeAttempt=saved.attempts.find(item=>item.actionId==='native');
    const structuredAttempt=saved.attempts.find(item=>item.actionId==='structured');
    const receipt=saved.events.find(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===nativeAttempt.attemptId);
    const structured=saved.events.find(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===structuredAttempt.attemptId);
    assert.equal(receipt.resultRef,nativeRef);
    assert.notEqual(receipt.resultRef,intermediateRef);
    const history=operationHistory(saved);
    assert.equal(history.find(item=>item.ref===nativeRef).value,'same report');
    assert.equal(history.find(item=>item.ref===intermediateRef).value,'same report');
    assert.equal(history.find(item=>item.ref===structured.resultRef).value,false);
    const corrupt=structuredClone(saved);
    corrupt.events.find(event=>event.eventId===receipt.eventId).resultRef=structured.resultRef;
    assert.equal(decodeSnapshot(JSON.stringify(corrupt)).kind,'corrupt');
    const old=structuredClone(saved);
    for(const event of old.events)delete event.resultRef;
    assert.equal(decodeSnapshot(JSON.stringify(old)).kind,'accepted');
  }finally{await api.close();}
});

test('C28: failed ordinary result and captured incomplete report retain identity without findings',async()=>{
  let turn=0,partial,outputRef;
  const fx=setup({maxInvocations:8,maxConcurrentInvocations:2,async respond(invocation,_,observe){
    if(invocation.kind==='delegate'){
      if(invocation.actionId==='partial'){
        partial=observe({ref:'partial',kind:'model',sourceId:'native',completeness:'truncated',value:'partial report'});
        return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{terminal:'failed',effect:'unknown',
          outputRefs:[{ref:partial,kind:'output',source:'model_claim'}]}),output:'partial report',outputObservationRef:partial};
      }
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{terminal:'failed'}),output:'',
        findings:[{findingId:'invalid',author:'other',claim:'not attributed',subject:'task',supports:[],uncertainties:[]}]};
    }
    if(++turn===1)return final(invocation,{finalAssessment:undefined,additions:[action('partial'),action('empty')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'partial'},{kind:'action',id:'empty'}]}});
    const reported=invocation.context.find(item=>item.ref===partial);
    assert.equal(reported?.value,'partial report');
    assert.equal(reported.completeness,'truncated');
    const empty=invocation.context.find(item=>item.attemptId&&item.value==='');
    assert.ok(empty);outputRef=empty.ref;
    assert.equal(invocation.context.some(item=>item.ref==='finding:invalid'),false);
    return final(invocation);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);
    assert.equal(state.status,'finished');
    const decoded=decodeSnapshot(encodeSnapshot(state));assert.equal(decoded.kind,'accepted');
    const rows=operationWorkMap(decoded.value,operationHistory(decoded.value));
    assert.deepEqual(rows.find(row=>row.actionId==='partial').resultRefs,[partial]);
    assert.deepEqual(rows.find(row=>row.actionId==='empty').resultRefs,[outputRef]);
    assert.equal(rows.find(row=>row.actionId==='partial').terminal,'failed');
    assert.ok(fx.events.some(event=>event.eventName==='worker.findings_invalid_proposal'));
  }finally{await fx.api.close();}
});

test('C28: bare continuation and optional ordinary Controller report require no findings or retrieval',async()=>{
  let turns=0,reportRef,progressRef,proposalRef;
  const fx=setup({maxInvocations:4,respond(invocation,_,observe){
    turns++;
    const reply=final(invocation);
    if(turns===1)return {...reply,output:undefined,controllerDeclaration:{kind:'intent',value:{nextController:{continue:true}}}};
    if(turns===2){
      const intent={nextController:{continue:true}};
      progressRef=observe({ref:'progress',kind:'model',sourceId:'progress',completeness:'complete',value:'intermediate'});
      reportRef=observe({ref:'ordinary',kind:'model',sourceId:'final',completeness:'complete',value:'Voluntary handoff'});
      proposalRef=observe({ref:'proposal',kind:'model',sourceId:'proposal',completeness:'complete',value:intent});
      return {...reply,output:'Voluntary handoff',outputObservationRef:reportRef,
        controllerDeclaration:{kind:'intent',value:intent,observationRef:proposalRef},
        outcome:outcome(invocation.attemptId,{outputRefs:[progressRef,reportRef,proposalRef].map(ref=>({ref,kind:'output',source:'model_claim'}))})};
    }
    assert.equal(invocation.context.find(item=>item.ref===reportRef)?.value,'Voluntary handoff');
    assert.ok(!invocation.context.some(item=>[progressRef,proposalRef].includes(item.ref)));
    assert.equal(invocation.context.filter(item=>item.ref.startsWith('decision:')).length,2);
    return final(invocation);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(turns,3);
    const receipts=state.events.filter(event=>event.kind==='attempt.outcome');
    assert.equal(receipts[0].resultRef,undefined);assert.equal(receipts[1].resultRef,reportRef);
    assert.ok(operationHistory(state).some(item=>item.ref===proposalRef));
    assert.equal(decodeSnapshot(encodeSnapshot(state)).kind,'accepted');
  }finally{await fx.api.close();}
});

test('C28: recent ordinary report competes successfully with old completed uncertainty at existing budget',async()=>{
  let turns=0,latestRef;
  const fx=setup({maxInvocations:60,context:{controllerMaxBytes:8192},async respond(invocation,_,observe){
    if(invocation.kind==='delegate'){
      latestRef=observe({ref:'ordinary',kind:'model',sourceId:'final',completeness:'complete',value:'Recent ordinary report'});
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{outputRefs:[{ref:latestRef,kind:'output',source:'model_claim'}]}),
        output:'Recent ordinary report',outputObservationRef:latestRef};
    }
    turns++;
    if(turns<=48)return {...final(invocation,{finalAssessment:undefined,nextController:{continue:true}}),
      outcome:outcome(invocation.attemptId,{effect:'unknown'})};
    if(turns===49)return final(invocation,{finalAssessment:undefined,additions:[action('latest')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'latest'}]}});
    const host=invocation.context.find(item=>item.ref==='host:invocation-context').value;
    assert.equal(invocation.context.find(item=>item.ref===latestRef)?.value,'Recent ordinary report');
    assert.equal(host.workMap.entries.length,0);
    assert.ok(host.technicalCoverage.effectUncertainties.omitted>0);
    assert.ok(Buffer.byteLength(JSON.stringify(invocation.context.slice(1)))<=8192);
    return final(invocation);
  }});
  try{
    const done=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(done.status,'finished');assert.equal(turns,50);
    assert.equal(decodeSnapshot(encodeSnapshot(done)).kind,'accepted');
  }finally{await fx.api.close();}
});

test('C28: selected historical range does not replace an ordinary whole result',async()=>{
  let turn=0,ref,original;
  const fx=setup({maxInvocations:6,context:{controllerMaxBytes:65536,fetchMaxBytes:65536},respond(invocation,_,observe){
    if(invocation.kind==='delegate'){
      original='Report 🧪 '+ 'x'.repeat(200);
      ref=observe({ref:'ordinary',kind:'model',sourceId:'final',completeness:'complete',value:original});
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId,{outputRefs:[{ref,kind:'output',source:'model_claim'}]}),output:original,outputObservationRef:ref};
    }
    if(++turn===1)return final(invocation,{finalAssessment:undefined,additions:[action('worker')],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'worker'}]}});
    if(turn===2)return final(invocation,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{refs:[{ref,offset:7}],workCursor:0}}});
    const chunk=invocation.context.find(item=>item.ref.startsWith('host:history-chunk:'));
    assert.equal(chunk.value.requestedRef,ref);
    assert.deepEqual(Buffer.from(chunk.value.base64,'base64'),Buffer.from(original).subarray(7));
    assert.equal(invocation.context.find(item=>item.ref===ref)?.value,original);
    assert.deepEqual(invocation.context[1].value.workMap.entries.find(item=>item.actionId==='worker').resultRefs,[ref]);
    return final(invocation);
  }});
  try{
    const state=await(await fx.api.submit(request())).completion;
    assert.deepEqual(fx.respondErrors,[]);assert.equal(state.status,'finished');assert.equal(turn,3);
  }finally{await fx.api.close();}
});

// C27's old default-inline equality is intentionally amended by C28.
// Explicit requests, including aliases and ranges, still use the real
// admitted Controller continuation and the original scoped history.
for (const mode of ['canonical-first', 'position-first', 'ranges', 'fetch-excerpt']) {
  test('C29-R: current C27 explicit history preservation ' + mode, async () => {
    const partial = mode === 'fetch-excerpt';
    const value = 'Exact stored bytes 🧪 / '.repeat(partial ? 1000 : 8);
    let ref, other, raw, position, requested;
    const fx = setup({
      maxInvocations: 3,
      context: {controllerMaxBytes: 65536, fetchMaxBytes: partial ? 1024 : 65536, captureMaxBytes: 65536},
      async respond(invocation, index, observe) {
        assert.equal(invocation.kind, 'controller');
        if (index === 1) {
          const report = {ref:'same-source', kind:'provider_report', sourceId:'fixture', completeness:'complete', value};
          ref = observe(report);
          assert.equal(observe({...report}), ref);
          assert.equal(observe({...report, value:'conflicting body'}), undefined);
          other = observe({...report, ref:'independent-equal-source'});
          assert.ok(ref && other && ref !== other);
          return {...final(invocation, {finalAssessment:undefined, nextController:{continue:true}}),
            outcome:outcome(invocation.attemptId, {outputRefs:[
              {ref:'same-source',source:'provider_reported',kind:'output'},
              {ref:'independent-equal-source',source:'provider_reported',kind:'output'},
            ]})};
        }
        if (index === 2) {
          const history = operationHistory(await fx.api.inspect(invocation.operationId));
          raw = history.find(item => item.ref === ref);
          assert.equal(raw.value, value);
          assert.equal(raw.completeness, 'complete');
          assert.equal(history.filter(item => item.providerRef === 'same-source').length, 1);
          assert.equal(history.find(item => item.ref === other).value, value);
          position = raw.receivedSequence;
          assert.ok(position);
          assert.equal(invocation.context.some(item => item.ref === ref || item.ref === other), false,
            'C28 does not automatically deliver intermediate provider reports');
          const canonical = await invocation.contextAccess.fetch(ref);
          const positional = await invocation.contextAccess.fetch(position);
          for (const result of [canonical, positional]) {
            assert.equal(result.kind, 'available');
            assert.deepEqual(result.item.receivedSequence, position);
            assert.deepEqual(result.item.provenance, raw.provenance);
            if (partial) {
              assert.equal(result.item.completeness, 'truncated');
              assert.ok(result.item.excerpt && value.startsWith(result.item.excerpt));
            } else {
              assert.equal(result.item.value, value);
              assert.equal(result.item.completeness, raw.completeness);
            }
          }
          requested = mode === 'position-first' ? [position, ref, other] : [ref, position, other];
          if (mode === 'ranges') requested.push({ref:position,offset:0},{ref,offset:7});
          return final(invocation,{finalAssessment:undefined,nextController:{continue:true,
            contextRequest:{refs:requested}}});
        }
        const rows = invocation.context.filter(item => !item.ref.startsWith('host:history-chunk:') &&
          item.receivedSequence?.revision === position.revision && item.receivedSequence?.index === position.index);
        if (partial) {
          // A partial projection must not masquerade as a whole value or lose
          // the independent requested aliases merely because their source agrees.
          assert.equal(rows.length, 2);
          for (const row of rows) {
            assert.equal(row.completeness, 'truncated');
            assert.equal(row.value, undefined);
            assert.ok(row.excerpt && value.startsWith(row.excerpt));
            assert.deepEqual(row.provenance, raw.provenance);
          }
          assert.ok(invocation.context.some(item => item.ref === other && item.completeness === 'truncated'));
        } else {
          assert.equal(rows.length, 1, 'only a redundant complete self alias may disappear');
          assert.equal(rows[0].value, value);
          assert.equal(rows[0].completeness, raw.completeness);
          assert.deepEqual(rows[0].provenance, raw.provenance);
          assert.equal(invocation.context.find(item => item.ref === other)?.value, value);
        }
        if (mode === 'ranges') {
          const chunks = invocation.context.filter(item => item.ref.startsWith('host:history-chunk:'));
          assert.deepEqual(chunks.map(item => item.value.offset).sort((a,b)=>a-b), [0,7]);
          for (const item of chunks) {
            assert.equal(item.value.requestedRef, ref);
            assert.deepEqual(item.provenance, raw.provenance);
            assert.equal(item.value.sourceCompleteness, raw.completeness);
            const bytes = Buffer.from(item.value.base64, 'base64');
            assert.deepEqual(bytes, Buffer.from(value).subarray(item.value.offset,item.value.offset+bytes.length));
          }
        }
        const host = invocation.context.find(item=>item.ref==='host:invocation-context').value;
        const coverage = host.historyRequestCoverage;
        assert.equal(coverage.requestedRefs, requested.length);
        assert.equal(coverage.materializedRefs, requested.length);
        assert.equal(coverage.presentedRecords, requested.length);
        assert.equal(coverage.omittedDuringPresentation, 0);
        const optional = invocation.context.filter(item=>item.provenance?.kind!=='user'||item.attemptId);
        assert.equal(host.technicalBudget.mandatoryOverflow, false);
        assert.ok(Buffer.byteLength(JSON.stringify(optional)) <= 65536);
        return final(invocation);
      },
    });
    try {
      const state = await (await fx.api.submit(request())).completion;
      assert.deepEqual(fx.respondErrors, []);
      assert.equal(state.status, 'finished');
      assert.equal(fx.invocations.length, 3);
      assert.equal(fx.invocations.some(item=>item.kind==='delegate'), false);
      const decoded = decodeSnapshot(encodeSnapshot(state));
      assert.equal(decoded.kind, 'accepted');
      const history = operationHistory(decoded.value);
      // Snapshot v1 decoding may materialize absent optional properties as
      // undefined. Compare the full persisted JSON value, not JS object shape.
      const saved = history.find(item=>item.ref===ref);
      assert.deepEqual(JSON.parse(JSON.stringify(saved)), JSON.parse(JSON.stringify(raw)));
      assert.equal(history.find(item=>item.ref===other).value, value);
    } finally { await fx.api.close(); }
  });
}
