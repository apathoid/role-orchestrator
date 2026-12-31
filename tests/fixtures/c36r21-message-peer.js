import {writeFile} from 'node:fs/promises';
import {readInvocationPrompt} from './read-invocation-prompt.js';
import {Readable,Writable} from 'node:stream';
import {agent,methods,ndJsonStream,PROTOCOL_VERSION} from '@agentclientprotocol/sdk';
const mode=process.argv[2],a=methods.agent,h=methods.client;
const cfg=[{id:'m',name:'Model',type:'select',category:'model',currentValue:'fake',options:[{name:'Fake',value:'fake'}]}];
agent().onRequest(a.initialize,()=>({protocolVersion:PROTOCOL_VERSION,agentCapabilities:{sessionCapabilities:{close:{}}}}))
.onRequest(a.session.new,()=>({sessionId:'fixture',configOptions:cfg})).onRequest(a.session.close,()=>({}))
.onRequest(a.session.prompt,async({params:{sessionId,prompt},client})=>{
 const notify=update=>client.notify(h.session.update,{sessionId,update});
 const send=(messageId,content)=>notify({sessionUpdate:'agent_message_chunk',messageId,content});
 const answer=value=>JSON.stringify({finalAssessment:{overall:'complete',answer:value}});
 if(mode==='catalog'){
   const context=readInvocationPrompt(prompt[0].text).context.find(item=>item.ref==='host:invocation-context');
   await writeFile(process.argv[3],JSON.stringify(context.value.catalogDirectory));
   await send('catalog',{type:'text',text:answer('NEW')});
 }else if(['repeat-known','unknown','count'].includes(mode)){
   const size=mode==='count'?10:512,count=70;
   for(let i=0;i<count;i++){
     const id=String(i).padEnd(size,'x');
     await notify({sessionUpdate:'tool_call',toolCallId:id,title:mode==='count'?'T'.repeat(800):'Tool',kind:'read',status:'pending'});
     await notify({sessionUpdate:'tool_call_update',toolCallId:id,status:'completed'});
   }
   const text=answer('NEW'), middle=Math.floor(text.length/2);
   await send(null,{type:'text',text:text.slice(0,middle)});
   if(mode!=='count')await notify({sessionUpdate:'tool_call',toolCallId:(mode==='repeat-known'?'69':'unknown').padEnd(size,'x'),title:'Tool',kind:'read',status:'completed'});
   await send(null,{type:'text',text:text.slice(middle)});
 }else{
   await send('previous',{type:'text',text:answer('OLD')});
   await send('latest',mode==='link'?{type:'resource_link',uri:'file:///synthetic-reference',name:'Synthetic link'}:mode==='image'?{type:'image',mimeType:'image/png',data:'AA=='}:{type:'text',text:mode==='empty'?'':answer('NEW')});
 }
 return {stopReason:'end_turn'};
}).connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
