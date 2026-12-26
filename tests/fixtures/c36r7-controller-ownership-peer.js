import { appendFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream, RequestError } from '@agentclientprotocol/sdk';

const [trace, mode] = process.argv.slice(2);
const a = methods.agent, c = methods.client;
const stopped = Promise.withResolvers();
const log = event => appendFile(trace, JSON.stringify(event) + '\n');
const stoppedInput = 'first-input-r7-marker';
const nextInputs = ['second-input-r7-marker', 'third-input-r7-marker'];
const configOptions = [{id: 'model', name: 'Model', category: 'model', type: 'select',
  currentValue: 'fake', options: [{value: 'fake', name: 'Fake'}]}];

agent()
  .onRequest(a.initialize, async () => ({
    protocolVersion: 1,
    agentCapabilities: {loadSession: mode === 'load', sessionCapabilities: {
      close: {}, ...(mode !== 'load' && {resume: {}}),
    }},
  }))
  .onRequest(a.session.new, async () => {
    const sessionId = 'native-' + process.pid;
    await log({event: 'new', sessionId});
    return {sessionId, configOptions};
  })
  .onRequest(a.session.resume, async ({params: {sessionId}}) => {
    await log({event: 'resume', sessionId});
    if (mode === 'fallback') throw RequestError.methodNotFound('session/resume');
    return {configOptions};
  })
  .onRequest(a.session.load, async ({params: {sessionId}}) => {
    await log({event: 'load', sessionId});
    return {configOptions};
  })
  .onNotification(a.session.cancel, async ({params: {sessionId}}) => {
    await log({event: 'cancel', sessionId});
    stopped.resolve();
  })
  .onRequest(a.session.close, async ({params: {sessionId}}) => {
    await log({event: 'close', sessionId});
    return {};
  })
  .onRequest(a.session.prompt, async ({params: {sessionId, prompt}, client}) => {
    const text = prompt.filter(block => block.type === 'text').map(block => block.text).join('\n');
    const markers = [stoppedInput, ...nextInputs].map(marker => text.split(marker).length - 1);
    await log({event: 'prompt', sessionId, markers});
    if (markers[0] && !markers[2]) {
      await stopped.promise;
      return {stopReason: 'cancelled'};
    }
    await client.notify(c.session.update, {sessionId, update: {sessionUpdate: 'agent_message_chunk',
      content: {type: 'text', text: JSON.stringify({finalAssessment: {overall: 'complete', answer: 'continued'}})}}});
    return {stopReason: 'end_turn'};
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
