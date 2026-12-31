import { readFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';

const a = methods.agent;
const model = {id:'m',name:'Model',type:'select',category:'model',currentValue:'model',
  options:[{value:'model',name:'Model'}]};
agent().onRequest(a.initialize, ({params}) => {
  if (!params.clientCapabilities.session?.compaction) throw Error('Compaction not negotiated');
  return {protocolVersion:PROTOCOL_VERSION,agentCapabilities:{sessionCapabilities:{close:{}}}};
}).onRequest(a.session.new, () => ({sessionId:'s',configOptions:[model]}))
  .onRequest(a.session.close, () => ({}))
  .onRequest(a.session.prompt, async ({client,params:{sessionId}}) => {
    const updates = JSON.parse(await readFile('updates.json','utf8'));
    for (const {update, foreign} of updates) {
      await client.notify(methods.client.session.update, {sessionId:foreign ? 'foreign' : sessionId,update});
    }
    await client.notify(methods.client.session.update, {sessionId,update:{
      sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ordinary answer'}}});
    return {stopReason:'end_turn'};
  }).connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
