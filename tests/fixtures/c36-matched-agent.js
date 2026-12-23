import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';

const { agent: a, client: c } = methods;
const sessionId = 'matched-session';
const configOptions = [{ id: 'model', name: 'Model', category: 'model', type: 'select',
  currentValue: 'fixture', options: [{ value: 'fixture', name: 'Fixture' }] }];
const record = (suffix, bytes) => appendFileSync(join(process.cwd(), `wire-${process.pid}.${suffix}`), bytes);
const inbound = new Transform({
  transform(chunk, encoding, callback) {
    record('in', chunk);
    callback(null, chunk);
  },
});
const outbound = new WritableStream({
  write(chunk) {
    record('out', chunk);
    return new Promise((resolve, reject) => {
      process.stdout.write(chunk, error => error ? reject(error) : resolve());
    });
  },
});
process.stdin.pipe(inbound);

function section(prompt, title) {
  const marker = '\n\n## ' + title + '\n';
  const start = prompt.indexOf(marker) + marker.length;
  assert.ok(start >= marker.length);
  const end = prompt.indexOf('\n\n## ', start);
  return JSON.parse(prompt.slice(start, end === -1 ? undefined : end));
}

agent()
  .onRequest(a.initialize, () => ({
    protocolVersion: PROTOCOL_VERSION,
    agentCapabilities: { sessionCapabilities: { close: {}, resume: {} } },
  }))
  .onRequest(a.session.new, () => ({ sessionId, configOptions }))
  .onRequest(a.session.resume, async ({ params, client }) => {
    assert.equal(params.sessionId, sessionId);
    await client.notify(c.session.update, { sessionId, update: { sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: 'Synthetic replay before restore acknowledgement' } } });
    return { configOptions };
  })
  .onRequest(a.session.close, ({ params }) => {
    assert.equal(params.sessionId, sessionId);
    return {};
  })
  .onRequest(a.session.prompt, async ({ params, client }) => {
    assert.equal(params.sessionId, sessionId);
    const prompt = params.prompt[0].text;
    assert.ok(!prompt.includes('Synthetic replay before restore acknowledgement'));
    const history = section(prompt, 'Orchestration context and history (RO-managed Catalog is not native capability inventory)');
    const original = history.find(item => item.ref === 'request-1');
    const userTurns = history.filter(item => item.source === 'user' && typeof item.value === 'string');
    const host = history.find(item => item.ref === 'host:invocation-context').value;
    const objective = section(prompt, 'Original objective and user constraints').objective;
    const latest = userTurns.find(item => item.ref === host.userTurns?.latest?.ref) ?? userTurns.at(-1);
    const latestRef = host.userTurns?.latest?.ref ?? latest?.ref;
    const reread = latestRef === 'follow-' + (Number(process.argv[2]) - 1);
    let intent;
    if (reread && typeof original?.value !== 'string' &&
        !objective.startsWith('Original code:')) {
      intent = { nextController: { continue: true, contextRequest: { refs: ['request-1'] } } };
    } else {
      const body = typeof original?.value === 'string' ? original.value : objective;
      const code = body.match(/^Original code: ([A-Z]+)\./)?.[1];
      const answer = reread || latestRef === 'request-1' ? code : 'ACK';
      assert.ok(answer);
      intent = { finalAssessment: { overall: 'complete', answer } };
    }
    await client.notify(c.session.update, { sessionId, update: { sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: JSON.stringify(intent) } } });
    return { stopReason: 'end_turn' };
  })
  .connect(ndJsonStream(outbound, Readable.toWeb(inbound)));
