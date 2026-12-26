import { appendFile } from 'node:fs/promises';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';

const [trace, status, order] = process.argv.slice(2);
const a = methods.agent, c = methods.client;
const log = value => appendFile(trace, JSON.stringify(value) + '\n');
const stopped = Promise.withResolvers();
const configOptions = [{id:'model',name:'Model',category:'model',type:'select',currentValue:'fake',options:[{value:'fake',name:'Fake'}]}];
let restored = false;
agent()
  .onRequest(a.initialize, async () => ({protocolVersion:1,agentCapabilities:{sessionCapabilities:{resume:{},close:{}}}}))
  .onRequest(a.session.new, async () => ({sessionId:'native-session',configOptions}))
  .onRequest(a.session.resume, async ({params:{sessionId}}) => {
    await log({event:'resume',sessionId});
    restored = true;
    return {configOptions};
  })
  .onRequest(a.session.close, async ({params:{sessionId}}) => {
    await log({event:'close',sessionId});
    return {};
  })
  .onNotification(a.session.cancel, async ({params}) => { await log({event:'cancel',sessionId:params.sessionId}); stopped.resolve(); })
  .onRequest(a.session.prompt, async ({params:{sessionId,prompt},client}) => {
    if (restored) {
      const text = prompt.filter(block=>block.type==='text').map(block=>block.text).join('\n');
      await log({event:'follow-up',sessionId,oldInput:text.includes('r5-cancelled-input-marker'),
        newInputCount:text.split('r5-follow-up-marker').length-1});
      await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
        content:{type:'text',text:JSON.stringify({finalAssessment:{overall:'complete',answer:'restored'}})}}});
      return {stopReason:'end_turn'};
    }
    const update = async (sessionUpdate, toolStatus, toolCallId='tool-1') => {
      await client.notify(c.session.update,{sessionId,update:{sessionUpdate,toolCallId,title:'Read fixture',kind:'read',status:toolStatus,rawInput:{body:'small'}}});
      await log({event:toolStatus,sessionId});
    };
    await client.request(c.fs.readTextFile,{sessionId,path:'/fixture'});
    await log({event:'tool_allowed',sessionId});
    if (order === 'worker-pair') await update('tool_call','in_progress','early-tool');
    if (order === 'full-after' || order === 'worker-pair') {
      for (let i=0;i<132;i++) await client.notify(c.session.update,{sessionId,update:{
        sessionUpdate:'tool_call',toolCallId:`${i}-`+'x'.repeat(230),title:'fill',status:'in_progress'}});
    }
    if (order === 'descriptor-rotation') {
      for (const toolCallId of ['rotated-tool','other-tool']) {
        await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'tool_call',toolCallId,
          title:'x'.repeat(110 * 1024),status:'in_progress'}});
      }
    } else await update('tool_call','in_progress');
    if (order === 'before') await update('tool_call_update',status);
    await log({event:'ready',sessionId});
    await stopped.promise;
    try {
      await client.request(c.fs.readTextFile,{sessionId,path:'/fixture'});
      await log({event:'tool_allowed_after_cancel',sessionId});
    } catch { await log({event:'tool_denied_after_cancel',sessionId}); }
    if (order === 'full-after') {
      for (const update of [
        {sessionUpdate:'tool_call_update',toolCallId:'tool-1-extra',status:'completed'},
        {sessionUpdate:'tool_call_update',toolCallId:'tool-1',status:'in_progress'},
        {sessionUpdate:'tool_call',toolCallId:'new-tool',title:'new',status:'in_progress'},
      ]) await client.notify(c.session.update,{sessionId,update});
      await client.notify(c.session.update,{sessionId:'other-session',update:{sessionUpdate:'tool_call_update',toolCallId:'tool-1',status:'failed'}});
    }
    if (order === 'after' || order === 'full-after') await update('tool_call_update',status);
    if (order === 'descriptor-rotation') await update('tool_call_update',status,'rotated-tool');
    if (order === 'worker-pair') {
      await update('tool_call_update','failed');
      await update('tool_call_update','completed','early-tool');
    }
    await log({event:'prompt_response',sessionId});
    return {stopReason:'cancelled'};
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
