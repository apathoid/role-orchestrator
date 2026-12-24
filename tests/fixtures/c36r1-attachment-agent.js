import { appendFile, readFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';
import { readInvocationPrompt } from './read-invocation-prompt.js';

const { agent: native, client: host } = methods;
const wire = 'attachment-wire.jsonl';
const sessionId = 'attachment-session';
agent()
  .onRequest(native.initialize, async () => ({
    protocolVersion: 1,
    agentCapabilities: { promptCapabilities: { image: true, embeddedContext: true }, sessionCapabilities: { close: {} } },
  }))
  .onRequest(native.session.new, async () => ({
    sessionId,
    configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'fixture',
      options: [{ value: 'fixture', name: 'Fixture' }] }],
  }))
  .onRequest(native.session.close, async () => ({}))
  .onRequest(native.session.prompt, async ({ params, client }) => {
    const [prompt, ...blocks] = params.prompt;
    const invocation = readInvocationPrompt(prompt.text);
    const hostContext = invocation.context.find(item => item.ref === 'host:invocation-context');
    const previous = await readFile(wire, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
    const turn = previous.trim() ? previous.trim().split('\n').length + 1 : 1;
    const originalCopies = prompt.text.split('attachment original marker ' + 'x'.repeat(70_000)).length - 1;
    await appendFile(wire, JSON.stringify({ blocks, originalCopies, unavailable: invocation.context.filter(item =>
      item.unavailableReason === 'missing').map(item => item.ref) }) + '\n');
    const selection = { refs: ['standalone-text', 'standalone-image'] };
    const output = {
      schemaVersion: 1, decisionId: 'attachment-decision-' + turn,
      operationId: invocation.operationId, contextCursor: hostContext.value.contextCursor,
      additions: [], cancellations: [],
      ...(turn < 3 ? { nextController: { continue: true, ...(turn === 2 && { contextRequest: selection }) } } :
        { finalAssessment: { author: invocation.profileId, overall: 'complete', requirements: [], observationRefs: [], findingRefs: [], unresolvedQuestions: [], answer: 'Attachment fixture complete' } }),
    };
    await client.notify(host.session.update, { sessionId, update: {
      sessionUpdate: 'agent_message_chunk', messageId: 'result', content: { type: 'text', text: JSON.stringify(output) },
    } });
    return { stopReason: 'end_turn' };
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
