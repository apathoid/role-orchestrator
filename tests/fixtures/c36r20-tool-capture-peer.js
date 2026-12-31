import {appendFile,writeFile} from 'node:fs/promises';
import {Readable,Writable} from 'node:stream';
import {agent,methods,ndJsonStream,PROTOCOL_VERSION} from '@agentclientprotocol/sdk';

const a=methods.agent;
const model={id:'model',name:'Model',type:'select',category:'model',currentValue:'model',options:[{value:'model',name:'Model'}]};
const options=[{optionId:'deny',name:'Deny',kind:'reject_once'}];
agent().onRequest(a.initialize,()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{sessionCapabilities:{close:{},resume:{}}}}))
  .onRequest(a.session.new,()=>({sessionId:'fixture',configOptions:[model]}))
  .onRequest(a.session.resume,()=>({configOptions:[model]}))
  .onRequest(a.session.prompt,async({params:{sessionId,prompt},client})=>{
    const report=update=>client.notify(methods.client.session.update,{sessionId,update});
    const text=message=>report({sessionUpdate:'agent_message_chunk',content:{type:'text',text:message}});
    const done=()=>text(JSON.stringify({finalAssessment:{overall:'complete',answer:'done'}}));
    if(process.argv[2]==='followup'){
      await writeFile('followup-prompt.json',JSON.stringify(prompt));
      await done();return {stopReason:'end_turn'};
    }
    const extra=process.argv[2]==='rotate'?{rawOutput:{text:'Q'.repeat(410000)}}:{};
    const ask=async(toolCall)=>{
      const result=await client.request(methods.client.session.requestPermission,{sessionId,toolCall,options});
      await appendFile('permission.jsonl',JSON.stringify(result.outcome)+'\n');
    };
    await report({sessionUpdate:'tool_call',toolCallId:'a',title:'Preview A',kind:'read',
      locations:[{path:'/fixture/a'}],rawInput:{revision:1},status:'pending',...extra});
    await report({sessionUpdate:'tool_call_update',toolCallId:'a',_meta:{captureFixture:true},
      title:'Preview B',locations:[],rawInput:{revision:2},status:'completed',...extra});
    await ask({toolCallId:'a'});
    await ask({toolCallId:'a',title:'Current request',locations:[{path:'/fixture/current'}],rawInput:{revision:3}});
    await text('Draft');
    await report({sessionUpdate:'tool_call',toolCallId:'b',title:'Preview B',kind:'read',status:'completed',_meta:{captureFixture:true}});
    await done();
    return {stopReason:'end_turn'};
  }).onRequest(a.session.close,()=>({}))
  .connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
