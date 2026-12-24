import { appendFile, stat } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { Readable, Writable } from 'node:stream';
import { agent, methods, ndJsonStream } from '@agentclientprotocol/sdk';

const a = methods.agent;
const c = methods.client;
const configOptions = [{id:'model',name:'Model',category:'model',type:'select',currentValue:'fixture',
  options:[{value:'fixture',name:'Fixture'}]}];
const log = (method, sessionId) => appendFile(process.argv[2], JSON.stringify({method,sessionId}) + '\n');
const closeMode = process.argv[3];
const loadOnly = process.argv[4] === 'load';
let closeAfterPrompt = false;
let pending;
let restored = false;
agent()
  .onRequest(a.initialize, async () => {
    if (closeMode === 'early' && await stat(process.argv[2]+'.hold-init').then(() => true, error => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    })) {
      await log('initialize_held');
      await setTimeout(10_000);
    }
    return {protocolVersion:1,agentCapabilities:loadOnly
      ? {loadSession:true,sessionCapabilities:{close:{}}}
      : {sessionCapabilities:{resume:{},close:{}}}};
  })
  .onRequest(a.session.new, async () => {
    const sessionId = randomUUID();
    await log('new',sessionId);
    return {sessionId,configOptions};
  })
  .onRequest(a.session.resume, async ({params:{sessionId}}) => {
    if (loadOnly) throw new Error('Resume was not advertised');
    await log('resume',sessionId);
    restored = true;
    return {configOptions};
  })
  .onRequest(a.session.load, async ({params:{sessionId}}) => {
    if (!loadOnly) throw new Error('Load was not advertised');
    await log('load',sessionId);
    restored = true;
    return {configOptions};
  })
  .onRequest(a.session.close, async ({params:{sessionId}}) => {
    if (closeAfterPrompt && closeMode === 'reject') {
      await log('close_rejected',sessionId);
      throw new Error('Fixture rejected close');
    }
    if (closeAfterPrompt && closeMode === 'hold') {
      await log('ready_to_cancel',sessionId);
      for (;;) {
        const released = await stat(process.argv[2]+'.release').then(() => true, error => {
          if (error.code !== 'ENOENT') throw error;
          return false;
        });
        if (released) break;
        await setTimeout(5);
      }
    }
    await log('close',sessionId);
    return {};
  })
  .onNotification(a.session.cancel, async ({params:{sessionId}}) => {
    if (pending?.sessionId !== sessionId) return;
    await log('cancel',sessionId);
    pending.resolve();
  })
  .onRequest(a.session.prompt, async ({params:{sessionId,prompt},client}) => {
    await log('prompt',sessionId);
    const text = prompt[0]?.text ?? '';
    const worker = text.includes('Invocation (JSON):\n{"kind":"delegate"');
    const followUp = prompt.some(block => block.type === 'text' && block.text.includes('Answer follow-up'));
    if (prompt.some(block => block.type === 'text' && block.text.includes('Stop this restored prompt')) ||
        (!followUp && text.includes('hold-current-prompt')) || worker) {
      closeAfterPrompt = !worker;
      pending = {sessionId,...Promise.withResolvers()};
      await log('ready_to_cancel',sessionId);
      await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_thought_chunk',
        content:{type:'text',text:'prompt entered'}}});
      await pending.promise;
      return {stopReason:'cancelled'};
    }
    closeAfterPrompt = !followUp;
    const waitForWorker = !followUp && text.includes('assign-held-worker');
    const intent = waitForWorker ? {
      additions:[{actionId:'held-worker',kind:'delegate',profileId:'primary',roleId:'fixture-worker',
        objective:'worker-hold-marker',expectedResult:'Worker report'}],
      waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'held-worker'}]},
    } : {finalAssessment:{overall:'complete',answer:(restored?'Restored ':'Fresh ') + sessionId}};
    await client.notify(c.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
      content:{type:'text',text:JSON.stringify(intent)}}});
    return {stopReason:'end_turn'};
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
