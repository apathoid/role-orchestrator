import assert from 'node:assert/strict';
import { appendFile, readFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';
import { readInvocationPrompt } from './read-invocation-prompt.js';

const [trace, selection, mode] = process.argv.slice(2);
const {agent: native, client: host} = methods;
const configOptions = [{id: 'model', name: 'Model', category: 'model', type: 'select',
  currentValue: 'fake', options: [{value: 'fake', name: 'Fake'}]}];
const first = {findingId: 'sdk-large', subject: 'source A', claim: 'X'.repeat(6700), supports: []};
const second = {findingId: 'sdk-tail', subject: 'source B', claim: 'Y'.repeat(500), supports: []};
const assessment = {overall: 'complete', answer: 'SDK delivery verified'};
const ref = 'finding:' + first.findingId;
let url;

function open({params}) {
  url = params.mcpServers[0]?.url;
  assert.equal(Boolean(url), mode === 'mcp');
  return {sessionId: 'sdk-delivery', configOptions};
}

async function call(name, args) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-06-18'},
    body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'tools/call', params: {name, arguments: args}}),
  });
  assert.equal(response.status, 200);
  const {result} = await response.json();
  return JSON.parse(result.content[0].text);
}

agent()
  .onRequest(native.initialize, () => ({protocolVersion: 1, agentCapabilities: {
    mcpCapabilities: {http: mode === 'mcp'},
    promptCapabilities: {image: true, audio: true, embeddedContext: true},
    sessionCapabilities: {close: {}, resume: {}},
  }}))
  .onRequest(native.session.new, open)
  .onRequest(native.session.resume, open)
  .onRequest(native.session.close, () => ({}))
  .onRequest(native.session.prompt, async ({params: {sessionId, prompt}, client}) => {
    const [body, ...blocks] = prompt;
    const invocation = readInvocationPrompt(body.text);
    const count = (await readFile(trace, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    })).split('\n').length - 1;
    const copiesA = body.text.split(first.claim).length - 1;
    const copiesB = body.text.split(second.claim).length - 1;
    const coverage = invocation.context.find(item => item.ref === 'host:invocation-context').value.historyRequestCoverage;
    await appendFile(trace, JSON.stringify({copiesA, copiesB, blocks, coverage,
      followupCopies: prompt.map(block => block.type === 'text' ? block.text : '').join('\n').split('sdk-follow-up-literal').length - 1,
      textBytes: Buffer.byteLength(body.text)}) + '\n');
    let intent = {finalAssessment: assessment};
    if (count === 0) intent = {...intent, findings: [first, second]};
    if (count === 1) {
      const {position, contentPosition, useRef} = JSON.parse(await readFile(selection, 'utf8'));
      if (url) {
        const fetched = await call('context_fetch', {ref});
        assert.equal(fetched.item.value.claim, first.claim);
        assert.deepEqual(fetched.item.receivedSequence, position);
      }
      const refs = useRef ? [position, ref] : [position];
      refs.push('finding:' + second.findingId, contentPosition);
      intent = {nextController: {continue: true, contextRequest: {refs}}};
    }
    if (url) {
      assert.equal((await call('submit_decision', {intent})).registered, true);
    } else {
      await client.notify(host.session.update, {sessionId, update: {sessionUpdate: 'agent_message_chunk',
        content: {type: 'text', text: JSON.stringify(intent)}}});
    }
    return {stopReason: 'end_turn'};
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
