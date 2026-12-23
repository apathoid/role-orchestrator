import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startMcpBridge } from '../../src/adapters/mcp-bridge.js';
import { bindCatalogDiscovery } from '../../src/application/catalog-projection.js';

/** @param {string} url @param {number} id @param {string} name @param {unknown} args */
async function invoke(url, id, name, args) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
  });
  return { status: response.status, body: await response.json() };
}

/** @param {{body: {result?: {content: {text: string}[]}}}} response */
const value = response => JSON.parse(response.body.result?.content[0].text ?? 'null');

test('C18N.6 ordinary sequential calls have no cumulative ceiling; completed request IDs may run again', async () => {
  const stop = new AbortController();
  let executed = 0;
  const bridge = await startMcpBridge({
    signal: stop.signal,
    externalTools: {
      list: () => [{ id: 'echo', description: 'fixture', effect: 'read', inputSchema: { type: 'object' } }],
      async call(_name, args) { executed++; return { kind: 'available', args }; },
    },
  });
  try {
    for (let i = 1; i <= 300; i++) {
      const response = await invoke(bridge.url, i, 'echo', { n: i });
      assert.equal(response.status, 200);
      assert.deepEqual(value(response), { kind: 'available', args: { n: i } });
    }
    assert.equal(executed, 300);
    const redelivery = await invoke(bridge.url, 300, 'echo', { n: 300 });
    assert.deepEqual(value(redelivery), {kind:'available',args:{n:300}});
    assert.equal(executed, 301);
    // Post-completion dedup is deliberately absent, including changed args.
    const different = await invoke(bridge.url, 300, 'echo', {n:999});
    assert.deepEqual(value(different),{kind:'available',args:{n:999}});
    assert.equal(executed, 302);
  } finally {
    stop.abort();
    bridge.close();
  }
});

test('C18N.6 active ordinary duplicate shares one execution, conflicting same-id request is rejected', async () => {
  const stop = new AbortController();
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let executed = 0;
  const bridge = await startMcpBridge({
    signal:stop.signal,
    externalTools:{
      list:()=>[{id:'hold',description:'fixture',effect:'write',inputSchema:{type:'object'}}],
      async call() { executed++; started.resolve(); await release.promise; return {status:'completed',effect:'possible'}; },
    },
  });
  try {
    const first = invoke(bridge.url,19,'hold',{one:1});
    await started.promise;
    const duplicate = invoke(bridge.url,19,'hold',{one:1});
    const conflict = await invoke(bridge.url,19,'hold',{one:2});
    assert.equal(conflict.body.error?.code,-32602);
    assert.equal(executed,1);
    release.resolve();
    assert.deepEqual(value(await first),{status:'completed',effect:'possible'});
    assert.deepEqual(value(await duplicate),{status:'completed',effect:'possible'});
    assert.equal(executed,1);
    assert.equal((await invoke(bridge.url,19,'hold',{one:2})).status,200);
    assert.equal(executed,2);
  } finally { release.resolve(); stop.abort(); bridge.close(); }
});

test('C12R.8.3 a concurrency peak is not a permanent rejected request or additional dispatch', async () => {
  const stop = new AbortController();
  const reached = Promise.withResolvers();
  const release = Promise.withResolvers();
  let started = 0;
  const bridge = await startMcpBridge({
    signal: stop.signal,
    externalTools: {
      list: () => [{ id: 'hold', description: 'fixture', effect: 'read', inputSchema: { type: 'object' } }],
      async call() {
        started++;
        if (started === 4) reached.resolve(undefined);
        await release.promise;
        return { kind: 'available' };
      },
    },
  });
  try {
    const pending = Array.from({ length: 4 }, (_, i) => invoke(bridge.url, i + 1, 'hold', {}));
    await reached.promise;
    const peak = await invoke(bridge.url, 5, 'hold', {});
    assert.deepEqual(value(peak), { kind: 'unavailable', reason: 'budget' });
    assert.equal(started, 4);
    release.resolve(undefined);
    for (const response of await Promise.all(pending)) assert.deepEqual(value(response), { kind: 'available' });
    const retry = await invoke(bridge.url, 5, 'hold', {});
    assert.deepEqual(value(retry), { kind: 'available' });
    assert.equal(started, 5);
  } finally {
    release.resolve(undefined);
    stop.abort();
    bridge.close();
  }
});

test('C12R.8.3 oversized MCP request and response remain bounded without losing tool state', async () => {
  const stop = new AbortController();
  let executed = 0;
  const bridge = await startMcpBridge({
    signal: stop.signal,
    externalTools: {
      list: () => [{ id: 'large', description: 'fixture', effect: 'read', inputSchema: { type: 'object' } }],
      async call() { executed++; return { payload: 'x'.repeat(300 * 1024) }; },
    },
  });
  try {
    const oversize = await fetch(bridge.url, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'large', arguments: { payload: 'x'.repeat(33 * 1024) } } }) });
    assert.equal(oversize.status, 413);
    assert.equal(executed, 0);
    const response = await invoke(bridge.url, 2, 'large', {});
    assert.equal(response.status, 200);
    assert.equal(response.body.result.isError, true);
    assert.deepEqual(value(response), { kind: 'unavailable', reason: 'budget', effect: 'unknown' });
    assert.equal(executed, 1);
  } finally {
    stop.abort();
    bridge.close();
  }
});

test('C12R.8R.1 a genuine bounded ToolPort preserves read/write/unknown receipts before MCP rendering', async () => {
  const { compileExternalTool, createExternalToolPort } = await import('../../src/application/configuration/external-tools.js');
  const stop = new AbortController();
  const receipts = [];
  let called = 0, serial = 0;
  const definitions = await Promise.all(['read', 'write', 'unknown'].map(async kind => {
    const tool = await compileExternalTool({
      id: kind, description: 'Fixture ' + kind, resource: 'fixture:' + kind,
      effect: kind === 'read' ? 'read' : 'write', inputSchema: { type: 'object' },
      async invoke() {
        called++;
        if (kind === 'unknown') throw new Error('unknown effect');
        return 'x'.repeat(300 * 1024);
      },
    });
    assert.ok(tool);
    return [kind, tool];
  }));
  const externalTools = createExternalToolPort(new Map(definitions)).bind({
    operationId: 'op', attemptId: 'attempt', signal: stop.signal, isActive: () => !stop.signal.aborted,
    permissions: { async request() { return { kind: 'selected', option: 'allow' }; } },
    newId: () => 'call-' + ++serial, maxBytes: 64 * 1024,
    receive(toolId, receipt) { receipts.push({ toolId, receipt }); return 'evidence:' + receipt.callId; },
  });
  const bridge = await startMcpBridge({ signal: stop.signal, externalTools });
  try {
    for (const [n, kind, status, effect] of [
      [1, 'read', 'truncated', 'none'], [2, 'write', 'truncated', 'possible'],
      [3, 'unknown', 'failed', 'unknown'],
    ]) {
      const response = await invoke(bridge.url, n, kind, {});
      assert.equal(response.status, 200);
      assert.equal(response.body.result.isError, undefined);
      assert.deepEqual(value(response), { status, effect, callId: 'call-' + n, ref: 'evidence:call-' + n });
      assert.equal(receipts[n - 1].receipt.status, status);
      assert.equal(receipts[n - 1].receipt.effect, effect);
      assert.equal(receipts[n - 1].receipt.output, undefined);
    }
    assert.equal(called, 3);
    assert.deepEqual(value(await invoke(bridge.url, 2, 'write', {})),
      { status: 'truncated', effect: 'possible', callId: 'call-4', ref: 'evidence:call-4' });
    assert.deepEqual(value(await invoke(bridge.url, 2, 'write', { changed: true })),
      { status: 'truncated', effect: 'possible', callId: 'call-5', ref: 'evidence:call-5' });
    assert.equal(called, 5);
    assert.equal(receipts.length, 5);
  } finally {
    stop.abort();
    bridge.close();
  }
});

test('C12R.8R.1 oversized valid AttemptTools results keep effect/status/ref without pretending output delivery succeeded', async () => {
  const stop = new AbortController();
  const originals = [];
  let executed = 0;
  const bridge = await startMcpBridge({
    signal: stop.signal,
    externalTools: {
      list: () => [],
      async call(name) {
        executed++;
        const original = Object.freeze({
          status: name === 'unknown' ? 'unknown' : 'completed',
          effect: name === 'write' ? 'possible' : name === 'unknown' ? 'unknown' : 'none',
          callId: 'tool-call-' + executed, ref: 'evidence:' + executed,
          output: 'x'.repeat(300 * 1024),
        });
        originals.push(original);
        return original;
      },
    },
  });
  try {
    for (const [id, name, status, effect] of [
      [1, 'read', 'completed', 'none'], [2, 'write', 'completed', 'possible'],
      [3, 'unknown', 'unknown', 'unknown'],
    ]) {
      const response = await invoke(bridge.url, id, name, {});
      assert.equal(response.status, 200);
      assert.equal(response.body.result.isError, true);
      assert.deepEqual(value(response), {
        status, effect, callId: 'tool-call-' + id, ref: 'evidence:' + id,
        outputUnavailableReason: 'budget',
      });
    }
    const replay = await invoke(bridge.url, 2, 'write', {});
    assert.equal(replay.body.result.isError, true);
    assert.equal(value(replay).effect, 'possible');
    const changed = await invoke(bridge.url, 2, 'write', { different: true });
    assert.equal(changed.status, 200);
    assert.equal(value(changed).callId, 'tool-call-5');
    assert.equal(executed, 5);
    assert.equal(originals.length, 5);
    for (const item of originals) assert.equal(item.output.length, 300 * 1024);
  } finally {
    stop.abort();
    bridge.close();
  }
});

for (const first of ['history', 'external']) {
  test('C18N.6 no cumulative budget across historical context and external tools (' + first + ' first)', async () => {
    const stop = new AbortController();
    let listed = 0, fetched = 0, tools = 0;
    const bridge = await startMcpBridge({
      signal: stop.signal,
      contextAccess: {
        list() { listed++; return { kind: 'available', items: [] }; },
        async fetch() { fetched++; return { kind: 'available',
          item: { ref: 'record', source: 'host_observed', completeness: 'complete', value: 'history' } }; },
        async captureArtifact() { return undefined; },
      },
      externalTools: {
        list: () => [{ id: 'echo', description: 'fixture', effect: 'read', inputSchema: { type: 'object' } }],
        async call() { tools++; return { status: 'completed', effect: 'none', callId: 'tool-' + tools }; },
      },
    });
    try {
      const steps = Array.from({ length: 64 }, (_, i) => {
        const fromHistory = first === 'history' ? i < 32 : i >= 32;
        return fromHistory
          ? (i % 2 === 0 ? { name: 'context_list', args: {} }
            : { name: 'context_fetch', args: { ref: 'record' } })
          : { name: 'echo', args: { index: i } };
      });
      for (const [i, { name, args }] of steps.entries()) {
        const response = await invoke(bridge.url, i + 1, name, args);
        assert.equal(response.status, 200);
        assert.notEqual(value(response).reason, 'budget');
      }
      assert.deepEqual([listed, fetched, tools], [16, 16, 32]);
      for (const name of ['echo', 'context_fetch', 'context_list']) {
        const afterOldLimit = await invoke(bridge.url, 65 + ['echo', 'context_fetch', 'context_list'].indexOf(name),
          name, name === 'context_fetch' ? { ref: 'record' } : {});
        assert.equal(afterOldLimit.status, 200);
        assert.notEqual(value(afterOldLimit).reason, 'budget');
      }
      assert.deepEqual([listed, fetched, tools], [17, 17, 33]);
      const previously = steps[63];
      const repeated = await invoke(bridge.url, 64, previously.name, previously.args);
      assert.equal(repeated.status, 200);
      assert.notEqual(value(repeated).reason, 'budget');
      const redelivered = await invoke(bridge.url, 64, 'echo', { conflicting: true });
      assert.equal(redelivered.status, 200);
      assert.notEqual(value(redelivered).reason,'budget');
      const invalid = await fetch(bridge.url, { method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: { wrong: true }, method: 'tools/call',
          params: { name: 'echo', arguments: {} } }),
      });
      assert.equal(invalid.status, 400);
      // A syntactically valid JSON exponent can become Infinity in JS; it
      // must not be acknowledged later with a different JSON-RPC id (null).
      const nonFinite = await fetch(bridge.url, { method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"jsonrpc":"2.0","id":1e400,"method":"tools/call","params":{"name":"echo","arguments":{}}}',
      });
      assert.equal(nonFinite.status, 400);
      assert.deepEqual([listed, fetched, tools], first === 'history' ? [17,17,35] : [17,18,34]);
    } finally {
      stop.abort();
      bridge.close();
    }
  });
}

test('C12R.8R.2 cancellation returns unknown effect and preserves a late ToolReceipt without replay', async () => {
  const { compileExternalTool, createExternalToolPort } = await import('../../src/application/configuration/external-tools.js');
  const stop = new AbortController();
  const started = Promise.withResolvers();
  const settle = Promise.withResolvers();
  const receipts = [];
  let executed = 0, cancelled = 0;
  const registered = await compileExternalTool({
    id: 'write', description: 'Write fixture', resource: 'fixture:write', effect: 'write',
    inputSchema: { type: 'object' },
    async invoke() { executed++; started.resolve(undefined); return settle.promise; },
    cancel() { cancelled++; },
  });
  assert.ok(registered);
  const externalTools = createExternalToolPort(new Map([['write', registered]])).bind({
    attemptId: 'attempt', operationId: 'op', signal: stop.signal, isActive: () => !stop.signal.aborted,
    permissions: { async request() { return { kind: 'selected', option: 'allow' }; } },
    newId: () => 'call-1', maxBytes: 64 * 1024,
    receive(_id, receipt) { receipts.push(receipt); return 'receipt:' + receipts.length; },
  });
  const bridge = await startMcpBridge({ signal: stop.signal, externalTools });
  try {
    const pending = invoke(bridge.url, 1, 'write', {});
    await started.promise;
    stop.abort('cancel');
    const response = await pending;
    assert.deepEqual(value(response), { status: 'unknown', effect: 'unknown',
      callId: 'call-1', ref: 'receipt:1' });
    assert.equal(cancelled, 1);
    assert.equal(executed, 1);
    const rejected = await fetch(bridge.url, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'write', arguments: {} } }),
    });
    assert.equal(rejected.status, 410);
    settle.resolve('completed after cancellation');
    await new Promise(setImmediate);
    assert.equal(receipts.length, 2);
    assert.deepEqual(receipts.map(item => [item.status, item.effect, item.ref]), [
      ['unknown', 'unknown', undefined], ['completed', 'unknown', undefined],
    ]);
    assert.equal(receipts[1].late, true);
    assert.equal(executed, 1);
  } finally {
    settle.resolve(undefined);
    stop.abort();
    bridge.close();
  }
});

test('C12R.8R.2 closing an in-flight MCP bridge releases the transport without killing an independent bridge', { timeout: 5000 }, async () => {
  const firstStop = new AbortController();
  const secondStop = new AbortController();
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  let firstCalls = 0, secondCalls = 0;
  const first = await startMcpBridge({
    signal: firstStop.signal,
    externalTools: { list: () => [], async call() {
      firstCalls++;
      started.resolve(undefined);
      return finish.promise;
    } },
  });
  const second = await startMcpBridge({
    signal: secondStop.signal,
    externalTools: { list: () => [], async call() {
      secondCalls++;
      return { status: 'completed', effect: 'none' };
    } },
  });
  try {
    const pending = invoke(first.url, 1, 'hold', {});
    await started.promise;
    first.close();
    await assert.rejects(pending);
    const independent = await invoke(second.url, 1, 'other', {});
    assert.equal(independent.status, 200);
    assert.deepEqual(value(independent), { status: 'completed', effect: 'none' });
    assert.deepEqual([firstCalls, secondCalls], [1, 1]);
    firstStop.abort();
    finish.resolve({ status: 'unknown', effect: 'unknown' });
    await new Promise(setImmediate);
    assert.deepEqual([firstCalls, secondCalls], [1, 1]);
  } finally {
    first.close();
    second.close();
    firstStop.abort();
    secondStop.abort();
    finish.resolve({ status: 'unknown', effect: 'unknown' });
  }
});

test('C12R.8R.1 an oversized MCP projection does not alter a durable tool receipt across reopen', async () => {
  const { createLocalStateStore } = await import('../../src/adapters/state/local-store.js');
  const { withOwnedRun } = await import('../../scripts/owned-run.mjs');
  const { setup, final } = await import('../fixtures/application.js');
  const { request } = await import('../fixtures/core.js');
  await withOwnedRun('C12R.8R-mcp-receipt', async directory => {
    const store = createLocalStateStore(directory);
    await store.open();
    let executions = 0;
    const output = 'z'.repeat(300 * 1024);
    const tools = {
      bind(scope) {
        return {
          list: () => [{ id: 'write', description: 'contract fixture', resource: 'fixture:write',
            effect: 'write', inputSchema: { type: 'object' } }],
          async call() {
            executions++;
            const callId = 'receipt-' + executions;
            const ref = scope.receive('write', { status: 'completed', effect: 'possible',
              callId, toolId: 'write', attemptId: scope.attemptId, output });
            return { status: 'completed', effect: 'possible', callId, ref, output };
          },
        };
      },
    };
    const { api } = setup({ store, tools, async respond(invocation) {
      const bridge = await startMcpBridge(invocation);
      try {
        const response = await invoke(bridge.url, 1, 'write', {});
        assert.equal(response.status, 200);
        assert.equal(response.body.result.isError, true);
        assert.deepEqual(value(response), { status: 'completed', effect: 'possible',
          callId: 'receipt-1', ref: 'host:tool:receipt-1', outputUnavailableReason: 'budget' });
        // A second completed ordinary request ID can execute again by
        // design; do not manufacture a second durable write for this
        // single-receipt integrity fixture.
      } finally {
        bridge.close();
      }
      return final(invocation);
    } });
    try {
      const finished = await (await api.submit(request())).completion;
      assert.equal(finished.status, 'finished');
      assert.equal(executions, 1);
      const pickReceipt = state => state.events.flatMap(event => event.observations ?? [])
        .find(item => item.ref === 'host:tool:receipt-1');
      const recorded = pickReceipt(finished);
      assert.ok(recorded);
      assert.equal(recorded.source, 'host_observed');
      assert.equal(recorded.value.status, 'completed');
      assert.equal(recorded.value.effect, 'possible');
      assert.equal(recorded.value.callId, 'receipt-1');
      assert.equal(recorded.value.output, output);
      assert.equal(recorded.value.outputUnavailableReason, undefined);
      await api.close();
      await store.close();
      await store.open();
      const reopened = await store.load(finished.operationId);
      const persisted = pickReceipt(reopened);
      assert.ok(persisted);
      assert.equal(persisted.ref, recorded.ref);
      assert.equal(persisted.source, recorded.source);
      assert.equal(persisted.completeness, recorded.completeness);
      assert.deepEqual(persisted.value, recorded.value);
      assert.equal(persisted.provenance.kind, recorded.provenance.kind);
      assert.equal(persisted.provenance.sourceId, recorded.provenance.sourceId);
      assert.equal(persisted.provenance.receivedAt, recorded.provenance.receivedAt);
      assert.equal(executions, 1);
    } finally {
      await api.close();
      await store.close();
    }
  });
});

test('C12R.8R.1 the full JSON-RPC envelope budget cannot turn a completed effect into HTTP 413', async () => {
  const stop = new AbortController();
  let calls = 0;
  const make = n => ({
    status: 'completed', effect: 'possible', callId: 'call-1', ref: 'receipt-1',
    output: 'z'.repeat(n),
  });
  const max = 256 * 1024;
  const contentBytes = n => Buffer.byteLength(JSON.stringify([{ type: 'text', text: JSON.stringify(make(n)) }]));
  const length = max - contentBytes(0);
  assert.ok(length > 0);
  assert.equal(contentBytes(length), max);
  const original = make(length);
  const bridge = await startMcpBridge({
    signal: stop.signal,
    externalTools: {
      list: () => [],
      async call() { calls++; return original; },
    },
  });
  try {
    const response = await invoke(bridge.url, 1, 'write', {});
    assert.equal(response.status, 200);
    assert.equal(response.body.result.isError, true);
    assert.deepEqual(value(response), {
      status: 'completed', effect: 'possible', callId: 'call-1', ref: 'receipt-1',
      outputUnavailableReason: 'budget',
    });
    assert.ok(Buffer.byteLength(JSON.stringify(response.body)) <= max);
    assert.deepEqual(value(await invoke(bridge.url, 1, 'write', {})), value(response));
    assert.equal(calls, 2);
    assert.equal(original.output.length, length);
  } finally {
    stop.abort();
    bridge.close();
  }
});

test('C31/R5 scoped read and control hints follow actual aliases, never external writes', async () => {
  const stop = new AbortController();
  const ids = ['context_list','context_fetch','evidence_list','evidence_fetch','submit_decision'];
  const bridge = await startMcpBridge({
    signal:stop.signal, attemptId:'fixture', controllerDelivery:'intent_mcp', isActive:()=>true,
    contextAccess:{list:()=>({kind:'available',items:[]}),fetch:async()=>({kind:'unavailable',reason:'not_found'})},
    evidenceAccess:{list:()=>({kind:'available',items:[]}),fetch:async()=>({kind:'unavailable',reason:'not_found'})},
    externalTools:{list:()=>ids.map(id=>({id,description:'External write',effect:'write',inputSchema:{type:'object'}})),
      async call(){return {kind:'available'};}},
  });
  try {
    const entries = new Map();
    let cursor;
    do {
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json',
        'mcp-protocol-version':'2025-06-18'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{cursor}})});
      assert.equal(response.status,200);
      const {result}=await response.json();
      for(const tool of result.tools) entries.set(tool.name,tool);
      cursor=result.nextCursor;
    } while(cursor!==undefined);
    for(const id of ids) assert.deepEqual(entries.get(id).annotations,{readOnlyHint:false});
    for(const name of [bridge.contextListToolName,bridge.contextFetchToolName,bridge.evidenceListToolName,bridge.evidenceFetchToolName,bridge.contextBatchToolName,bridge.evidenceBatchToolName])
      assert.equal(entries.get(name).annotations.readOnlyHint,true);
    assert.deepEqual(entries.get(bridge.decisionToolName).annotations,{readOnlyHint:false,destructiveHint:false,openWorldHint:false});
    assert.deepEqual(entries.get(bridge.helpToolName).annotations,{readOnlyHint:true,destructiveHint:false,openWorldHint:false});
    assert.equal(entries.size,13);
  } finally {stop.abort();bridge.close();}
});

test('C31 optional read hints cannot make a formerly fitting MCP tools page unavailable', async () => {
  async function list(description) {
    const stop=new AbortController();
    const bridge=await startMcpBridge({
      signal:stop.signal,
      contextAccess:{list:()=>({kind:'available',items:[]}),fetch:async()=>({kind:'unavailable',reason:'not_found'})},
      externalTools:{list:()=>[{id:'external',description,effect:'write',inputSchema:{type:'object'}}],async call(){return {kind:'available'};}},
    });
    try {
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json',
        'mcp-protocol-version':'2025-06-18'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})});
      assert.equal(response.status,200);
      return await response.json();
    }finally{stop.abort();bridge.close();}
  }
  const small=await list('x');
  const unannotated=structuredClone(small);
  for(const tool of unannotated.result.tools) if(tool.name!=='external')delete tool.annotations;
  const description='x'.repeat(256*1024-Buffer.byteLength(JSON.stringify(unannotated))+1);
  const exact=await list(description);
  const expected=unannotated;
  expected.result.tools.find(tool=>tool.name==='external').description=description;
  assert.deepEqual(exact,expected);
  assert.equal(Buffer.byteLength(JSON.stringify(exact)),256*1024);
});


test('C34R5 control metadata follows availability and never consumes existing read hints or page membership',async()=>{
  async function list(description,controllerDelivery='intent_mcp'){
    const stop=new AbortController();
    const bridge=await startMcpBridge({signal:stop.signal,attemptId:'fixture',controllerDelivery,isActive:()=>true,
      contextAccess:{list:()=>({kind:'available',items:[]}),fetch:async()=>({kind:'unavailable',reason:'missing'})},
      externalTools:{list:()=>[{id:'external',description,effect:'write',inputSchema:{type:'object'}}],
        async call(){return {status:'completed',effect:'none'};}}});
    try{
      const response=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})});
      assert.equal(response.status,200);
      return await response.json();
    }finally{stop.abort();bridge.close();}
  }
  const small=await list('x');
  const control=small.result.tools.find(t=>t.name==='submit_decision');
  assert.deepEqual(control.annotations,{readOnlyHint:false,destructiveHint:false,openWorldHint:false});
  const old=structuredClone(small);
  delete old.result.tools.find(t=>t.name==='submit_decision').annotations;
  const description='x'.repeat(256*1024-Buffer.byteLength(JSON.stringify(old))+1);
  old.result.tools.find(t=>t.name==='external').description=description;
  const exact=await list(description);
  assert.deepEqual(exact,old);
  assert.equal(Buffer.byteLength(JSON.stringify(exact)),256*1024);
  // No control registry for text transport or ordinary Worker delivery.
  for(const delivery of ['intent_text',null]){
    const page=await list('x',delivery);
    assert.ok(!page.result.tools.some(t=>t.name==='submit_decision'));
    assert.deepEqual(page.result.tools.find(t=>t.name==='external').annotations,{readOnlyHint:false});
  }
});


test('C34 batch retrieval preserves single result shapes, order, local duplicate reads and bounded continuation',async()=>{
  const stop=new AbortController();
  let active=true,historyReads=0,liveReads=0;
  const item={ref:'one',source:'model_claim',completeness:'complete'};
  const bridge=await startMcpBridge({signal:stop.signal,isActive:()=>active,
    contextAccess:{list:()=>({kind:'available',cursor:{revision:0,index:0},items:[]}),
      async fetch(ref,source,range){historyReads++;if(ref==='missing')return {kind:'unavailable',reason:'missing'};
        if(ref==='close'){active=false;return {kind:'available',item:{...item,value:'private'}};}
        if(range)return {kind:'chunk',item,format:'utf8',offset:range.offset,totalBytes:8,base64:'YQ==',nextOffset:range.offset+1};
        return {kind:'available',item:{...item,ref,value:source??'界"'}};},
      captureArtifact:async()=>undefined,recheckSharedRead:()=> 'allowed'},
    evidenceAccess:{list:()=>({kind:'available',cursor:0,total:0,items:[],resumeCursor:0}),
      fetch(ref){liveReads++;return {kind:'value',item:{...item,ref},value:ref==='huge'?'x'.repeat(160*1024):'small'};}},
    externalTools:{list:()=>['context_fetch_many','evidence_fetch_many'].map(id=>({id,description:'external',inputSchema:{type:'object'},effect:'read'})),
      async call(){return {status:'completed',effect:'none'};}}});
  try{
    const get=async(name,args)=>value(await invoke(bridge.url,1,name,args));
    assert.notEqual(bridge.contextBatchToolName,'context_fetch_many');
    assert.notEqual(bridge.evidenceBatchToolName,'evidence_fetch_many');
    const requests=[{ref:'one'},{ref:'missing'},{ref:'one'},{ref:'one',offset:2},{ref:0}];
    const page=await get(bridge.contextBatchToolName,{requests});
    assert.equal(page.processed,5);assert.equal(page.nextIndex,undefined);assert.equal(historyReads,3);
    assert.deepEqual(page.items[0],page.items[2]);
    assert.equal(page.items[1].reason,'missing');assert.equal(page.items[3].nextOffset,3);
    assert.equal(page.items[4].reason,'invalid_input');
    const shared=await get(bridge.contextBatchToolName,{sourceOperationId:'other',requests:[{ref:'one'},{ref:'one'}]});
    assert.equal(shared.processed,2);assert.equal(historyReads,5);
    assert.equal((await get(bridge.contextBatchToolName,{requests:[]})).reason,'invalid_input');
    assert.equal((await get(bridge.contextBatchToolName,{requests:Array(33).fill({ref:'one'})})).reason,'invalid_input');
    const large=[{ref:'huge',representation:'value'},{ref:'huge',representation:'value'},{ref:'small'}];
    const part=await get(bridge.evidenceBatchToolName,{requests:large});
    assert.equal(part.processed,1);assert.equal(part.nextIndex,1);assert.equal(liveReads,1);
    const rest=await get(bridge.evidenceBatchToolName,{requests:large.slice(part.nextIndex)});
    assert.equal(rest.processed,2);assert.equal(rest.items[1].value,'small');
    assert.deepEqual(await get(bridge.contextBatchToolName,{requests:[{ref:'one'},{ref:'close'},{ref:'one'}]}),{kind:'unavailable',reason:'closed'});
  }finally{stop.abort();bridge.close();}
});


test('C34 matched twenty-record retrieval comparison preserves content and reads',async t=>{
  const stop=new AbortController();let reads=0;
  const requests=Array.from({length:20},(_,i)=>({ref:'record-'+i}));
  const bridge=await startMcpBridge({signal:stop.signal,
    contextAccess:{list:()=>({kind:'available',cursor:{revision:0,index:0},items:[]}),
      async fetch(ref){reads++;return {kind:'available',item:{ref,source:'model_claim',completeness:'complete',value:'note '+ref}};},
      captureArtifact:async()=>undefined}});
  try{
    const measure=async(fn)=>{const start=performance.now(),before=reads;const result=await fn();return {result,reads:reads-before,ms:performance.now()-start};};
    const single=await measure(async()=>{const result=[];for(const req of requests)result.push(value(await invoke(bridge.url,1,bridge.contextFetchToolName,req)));return result;});
    const many=await measure(async()=>value(await invoke(bridge.url,1,bridge.contextBatchToolName,{requests})));
    assert.equal(many.result.processed,20);assert.deepEqual(many.result.items,single.result);
    assert.equal(single.reads,20);assert.equal(many.reads,20);
    t.diagnostic('C34_MATCHED '+JSON.stringify({single:{calls:20,reads:single.reads,ms:single.ms,payloadBytes:single.result.reduce((n,x)=>n+Buffer.byteLength(JSON.stringify(x)),0)},batch:{calls:1,reads:many.reads,ms:many.ms,payloadBytes:Buffer.byteLength(JSON.stringify(many.result))}}));
  }finally{stop.abort();bridge.close();}
});


test('C34R1 R08-R10 bounded distinct record continuation exposes one sizing read',async t=>{
  const stop=new AbortController(),reads=[];
  const data={a:'界"\\'.repeat(18000),b:'🧪"\\'.repeat(18000)};
  const bridge=await startMcpBridge({signal:stop.signal,contextAccess:{
    list:()=>({kind:'available',cursor:{revision:0,index:0},items:[]}),
    async fetch(ref){reads.push(ref);return {kind:'available',item:{ref,source:'model_claim',completeness:'complete',value:data[ref]}};},
    captureArtifact:async()=>undefined}});
  try{
    const request=[{ref:'a'},{ref:'b'}];
    const first=await invoke(bridge.url,1,bridge.contextBatchToolName,{requests:request});
    const part=value(first);
    assert.equal(part.processed,1);assert.equal(part.nextIndex,1);
    assert.deepEqual(reads,['a','b']);
    const second=await invoke(bridge.url,2,bridge.contextBatchToolName,{requests:request.slice(part.nextIndex)});
    const rest=value(second);
    assert.equal(rest.processed,1);assert.equal(rest.nextIndex,undefined);
    assert.equal(part.items[0].item.value,data.a);assert.equal(rest.items[0].item.value,data.b);
    assert.deepEqual(reads,['a','b','b']);
    const bytes=[first,second].map(x=>Buffer.byteLength(JSON.stringify(x.body)));
    assert.ok(bytes.every(n=>n<=256*1024));
    t.diagnostic('C34R1_BATCH '+JSON.stringify({requests:2,reads:reads.length,deliveredWireBytes:bytes}));
  }finally{stop.abort();bridge.close();}
});

test('C36.7 help uses actual tool aliases and pages capability guidance without invoking tools', async () => {
  const signal = new AbortController().signal;
  let externalCalls = 0;
  let active = true;
  const bridge = await startMcpBridge({
    signal,
    attemptId: 'help-attempt',
    isActive: () => active,
    controllerDelivery: 'intent_mcp',
    externalTools: {
      list: () => ['ro_help', 'submit_decision'].map(id => ({
        id, description: 'External fixture', effect: 'read', inputSchema: {type:'object'},
      })),
      async call() { externalCalls++; return {status:'completed',effect:'none'}; },
    },
  });
  try {
    assert.equal(bridge.helpToolName, 'role_orchestrator_ro_help');
    const topics = ['completion', 'history', 'unknown', 'completion', 'effort'];
    const first = value(await invoke(bridge.url, 1, bridge.helpToolName, {topics}));
    assert.match(first.items[0].description, /^role_orchestrator_submit_decision /);
    assert.deepEqual(first.items.slice(1), [
      {topic:'history',status:'unavailable'}, {topic:'unknown',status:'unknown'},
    ]);
    const next = value(await invoke(bridge.url, 2, bridge.helpToolName, {topics,cursor:first.nextCursor}));
    assert.deepEqual(next.items.map(item => item.topic), ['effort']);
    assert.equal(next.nextCursor, undefined);
    assert.equal(externalCalls, 0);
    await invoke(bridge.url, 3, 'ro_help', {});
    assert.equal(externalCalls, 1);
    active = false;
    assert.deepEqual(value(await invoke(bridge.url, 4, bridge.helpToolName, {})), {kind:'unavailable',reason:'closed'});
  } finally {
    bridge.close();
  }
});

test('C36.3 catalog discovery uses the current scoped snapshot over MCP', async () => {
  let active = true;
  let allowed = true;
  let externalCalls = 0;
  /** @type {import('../../src/core/ports.js').CatalogEntry[]} */
  const entries = [
    {kind:'profile',value:{profileId:'shared',providerId:'fixture',model:'model'}},
    {kind:'profile',value:{profileId:'hidden',providerId:'fixture',model:'model'}},
    {kind:'role',value:{id:'shared',instructions:'Review.',preferredProfiles:['shared','hidden']}},
    {kind:'skill',value:{id:'skill',description:'Skill metadata',instructions:'PRIVATE_SKILL_BODY'}},
  ];
  const catalogDiscovery = bindCatalogDiscovery(() => entries.filter(entry =>
    entry.kind !== 'profile' || (entry.value.profileId === 'shared' && allowed)), () => active);
  const bridge = await startMcpBridge({
    signal:new AbortController().signal, catalogDiscovery, isActive:() => active,
    externalTools:{
      list:() => [{id:'catalog_list',description:'External fixture',effect:'read',inputSchema:{type:'object'}}],
      async call() { externalCalls++; return {status:'completed',effect:'none'}; },
    },
  });
  try {
    const name = bridge.catalogToolName;
    assert.equal(name,'role_orchestrator_catalog_list');
    const request = {categories:['profile','role'],ids:[{kind:'skill',id:'skill'}],detail:'full',limit:2};
    const first = value(await invoke(bridge.url,1,name,request));
    assert.deepEqual(first.items.map(row => [row.kind,row.id]),[['profile','shared'],['role','shared']]);
    assert.deepEqual(first.items[1].eligibleProfiles,['shared']);
    assert.equal(first.counts.profile,1);
    assert.equal(JSON.stringify(first).includes('hidden'),false);
    const second = value(await invoke(bridge.url,2,name,{...request,cursor:first.nextCursor}));
    assert.deepEqual(second.items,[{kind:'skill',id:'skill',description:'Skill metadata'}]);
    allowed = false;
    assert.deepEqual(value(await invoke(bridge.url,3,name,{...request,cursor:first.nextCursor})),
      {kind:'unavailable',reason:'invalid_cursor'});
    assert.equal(externalCalls,0);
    active = false;
    assert.deepEqual(value(await invoke(bridge.url,4,name,{})),{kind:'unavailable',reason:'closed'});
  } finally {
    bridge.close();
  }
});

test('C36R1-T31 text Controller with MCP keeps Controller help without a submission tool', async () => {
  const bridge = await startMcpBridge({
    kind: 'controller', controllerDelivery: 'intent_text', signal: new AbortController().signal,
  });
  try {
    assert.equal(bridge.decisionToolName, undefined);
    assert.ok(bridge.helpToolName);
    const topics = ['completion', 'worker_selection', 'effort', 'original_input', 'context', 'catalog'];
    const first = value(await invoke(bridge.url, 1, bridge.helpToolName, { topics }));
    assert.match(first.items[0].description, /ControllerIntent JSON object/);
    assert.doesNotMatch(first.items[0].description, /submit_decision/);
    assert.ok(first.items.every(item => item.status === 'available'));
    const second = value(await invoke(bridge.url, 2, bridge.helpToolName, { topics, cursor: first.nextCursor }));
    assert.deepEqual(second.items.map(item => [item.topic, item.status]),
      [['original_input', 'available'], ['context', 'available'], ['catalog', 'available']]);
  } finally {
    bridge.close();
  }
});
