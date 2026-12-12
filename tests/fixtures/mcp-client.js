import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';

export async function retrieveContext(url, invocation) {
  let next = 0;
  async function rpc(method, params, id = ++next) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    assert.equal(response.status, 200);
    const reply = await response.json();
    assert.equal(reply.id, id);
    assert.ok(reply.result, JSON.stringify(reply));
    return reply.result;
  }
  async function call(name, args = {}, id) {
    const result = await rpc('tools/call', { name, arguments: args }, id);
    return JSON.parse(result.content[0].text);
  }
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fixture', version: '1' } });
  assert.equal(init.protocolVersion, '2025-06-18');
  const names=[];
  let toolCursor;
  do {
    const listing=await rpc('tools/list',toolCursor===undefined?{}:{cursor:toolCursor});
    names.push(...listing.tools.map(tool=>tool.name));
    for (const tool of listing.tools) {
      if (['context_list','context_fetch','evidence_list','evidence_fetch'].includes(tool.name))
        assert.equal(tool.annotations?.readOnlyHint,true);
    }
    toolCursor=listing.nextCursor;
  }while(toolCursor!==undefined);
  assert.ok(names.includes('context_fetch'));
  assert.ok(names.includes('evidence_list'));
  assert.ok(names.includes('evidence_fetch'));
  if(invocation.kind==='delegate'){
    assert.ok(names.includes('publish_findings')&&names.includes('evidence_fetch_many'));
    assert.ok(!names.includes('submit_decision'));
    assert.deepEqual((await call('evidence_list',{})).items,[]);
    const receipt=await call('echo_text',{text:'Worker native support'});
    assert.equal(receipt.status,'completed');
    const live=await call('evidence_fetch',{ref:receipt.ref});
    assert.equal(live.kind,'value');
    const batch=await call('evidence_fetch_many',{requests:[{ref:receipt.ref},{ref:receipt.ref}]});
    assert.deepEqual(batch.items,[live,live]);
    const note={findingId:'worker-native',subject:'Worker note',claim:'Worker found evidence',supports:[receipt.ref]};
    assert.deepEqual(await call('publish_findings',{findings:[note]}),{kind:'committed',refs:['finding:worker-native']});
    const own=await call('context_fetch',{ref:'finding:worker-native'});
    assert.equal(own.item.value.author,invocation.profileId);
    await writeFile('mcp-url',url);
    return 'Worker ordinary result';
  }
  const items = [];
  let cursor;
  do {
    const page = await call('context_list', cursor === undefined ? {} : { cursor });
    assert.equal(page.kind, 'available');
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  const seed = items.find(item => item.providerRef === 'seed');
  const artifact = items.find(item => typeof item.ref === 'string' && item.ref.startsWith('artifact:'));
  assert.ok(seed && artifact);
  assert.ok(!invocation.context.some(item => item.ref === seed.ref && item.value === 'retrievable-evidence'));
  const found = await call('context_fetch', { ref: seed.ref });
  assert.equal(found.kind, 'available');
  assert.equal(found.item.value, 'retrievable-evidence');
  assert.deepEqual(await call('context_fetch', { ref: seed.ref, sourceOperationId: 'foreign' }),
    { kind: 'unavailable', reason: 'denied' });
  assert.deepEqual(await call('context_fetch', { ref: artifact.ref }), { kind: 'unavailable', reason: 'budget' });
  const refs = [found.item.ref];
  if (names.includes('echo_text')) {
    // No attempt to deduplicate an already completed ordinary external call:
    // active overlap is separately tested with an explicit execution barrier.
    const external = await call('echo_text', { text: 'from live MCP' }, 'stable-tool-call');
    assert.equal(external.status, 'completed');
    assert.equal(external.output, 'from live MCP');
    refs.push(external.ref);
  }
  const findingRefs=[];
  // Current C34 capability check, without changing historical fixture execution
  // on archived versions that do not advertise these optional tools.
  if (names.includes('publish_findings')) {
    assert.ok(names.includes('context_fetch_many') && names.includes('evidence_fetch_many'));
    const batch=await call('context_fetch_many',{requests:[{ref:seed.ref},{ref:artifact.ref}]});
    assert.equal(batch.processed,2);
    assert.deepEqual(batch.items[0],found);
    assert.equal(batch.items[1].reason,'budget');
    if(refs.length>1){
      const live=await call('evidence_fetch',{ref:refs[1]});
      assert.equal(live.kind,'value');
      const many=await call('evidence_fetch_many',{requests:[{ref:refs[1]},{ref:refs[1]}]});
      assert.equal(many.processed,2);assert.deepEqual(many.items,[live,live]);
    }
    const note={findingId:'mcp-published',subject:'MCP retrieval',claim:'Recovered earlier evidence',supports:refs};
    assert.deepEqual(await call('publish_findings',{findings:[note]}),{kind:'committed',refs:['finding:mcp-published']});
    assert.deepEqual(await call('publish_findings',{findings:[note]}),{kind:'previously_committed',refs:['finding:mcp-published']});
    const own=await call('context_fetch',{ref:'finding:mcp-published'});
    assert.equal(own.kind,'available');assert.equal(own.item.value.claim,note.claim);
    findingRefs.push('finding:mcp-published');
  }
  await writeFile('mcp-url', url);
  const { operationId, attemptId, profileId, context } = invocation;
  return {
    schemaVersion: 1, operationId, decisionId: attemptId + '-decision',
    contextCursor: context.find(item => item.ref === 'host:invocation-context').value.contextCursor,
    additions: [], cancellations: [], finalAssessment: { author: profileId, overall: 'complete',
      requirements: [], observationRefs: refs, findingRefs,
      unresolvedQuestions: [], answer: found.item.value },
  };
}
