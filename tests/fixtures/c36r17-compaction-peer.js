import { randomUUID } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk';

const [method, restoreResult, captureLog] = process.argv.slice(2);
const model = {id:'m',name:'Model',type:'select',category:'model',currentValue:'model',
  options:[{value:'model',name:'Model'}]};
const record = (event, sessionId, text) => appendFile('wire.jsonl', JSON.stringify({event,sessionId,text})+'\n');
const a = methods.agent;

agent().onRequest(a.initialize, ({params}) => {
  if (!params.clientCapabilities.session?.compaction) throw Error('Compaction not negotiated');
  return {protocolVersion:PROTOCOL_VERSION,agentCapabilities:{
    loadSession:method === 'load',sessionCapabilities:{close:{},...(method === 'resume' && {resume:{}})}}};
}).onRequest(a.session.new, async () => {
  const sessionId = randomUUID();
  await record('new',sessionId);
  return {sessionId,configOptions:[model]};
}).onRequest(a.session[method], async ({client,params:{sessionId}}) => {
  await record(method,sessionId);
  if (restoreResult === 'missing') throw RequestError.sessionNotFound(sessionId);
  if (method === 'load') {
    // Replayed updates are not authoritative live lifecycle observations.
    await client.notify(methods.client.session.update, {sessionId,update:{
      sessionUpdate:'compaction_update',compactionId:'C1',status:'in_progress'}});
  }
  return {configOptions:[model]};
}).onRequest(a.session.prompt, async ({client,params:{sessionId,prompt}}) => {
  await record('prompt',sessionId,prompt.find(block => block.type === 'text').text);
  for (const update of JSON.parse(await readFile('updates.json','utf8'))) {
    await client.notify(methods.client.session.update,{sessionId,update});
    if (captureLog === 'updates') await record('update',sessionId,JSON.stringify(update));
  }
  await client.notify(methods.client.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
    content:{type:'text',text:JSON.stringify({finalAssessment:{overall:'complete',answer:'done'}})}}});
  return {stopReason:'end_turn'};
}).onRequest(a.session.close, () => ({}))
  .connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
