import { appendFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';
const trace=process.argv[2];
const a=methods.agent,c=methods.client;
agent().onRequest(a.initialize,async()=>({protocolVersion:1,agentCapabilities:{}}))
 .onRequest(a.session.new,async()=>({sessionId:'worker',configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:'fake',options:[{value:'fake',name:'Fake'}]}]}))
 .onRequest(a.session.prompt,async({params:{sessionId,prompt},client})=>{
   await appendFile(trace,JSON.stringify(prompt)+'\n');
   await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Worker report'}}});
   return {stopReason:'end_turn'};
 }).connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
