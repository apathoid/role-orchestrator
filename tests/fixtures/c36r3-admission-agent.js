import { appendFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';
const a = methods.agent;
const log = method => appendFile(process.argv[2], method + '\n');
agent().onRequest(a.initialize, async () => ({ protocolVersion: 1, agentCapabilities: { sessionCapabilities: { close: {} } } }))
  .onRequest(a.session.new, async () => { await log('new'); return { sessionId: 'fixture', configOptions: [{ id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'fake', options: [{ value: 'fake', name: 'Fake' }] }] }; })
  .onRequest(a.session.close, async () => ({}))
  .onRequest(a.session.prompt, async () => { await log('prompt'); return { stopReason: 'end_turn' }; })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
