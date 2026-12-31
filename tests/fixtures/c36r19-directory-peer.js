import {appendFileSync,readFileSync} from 'node:fs';
import {Readable,Writable} from 'node:stream';
import {readInvocationPrompt} from './read-invocation-prompt.js';

const [transport,trace,option]=process.argv.slice(2);
const log=row=>appendFileSync(trace,JSON.stringify(row)+'\n');
function decision(text,query){
  const inv=readInvocationPrompt(text);
  const facts=inv.context.find(i=>i.ref==='host:invocation-context').value;
  const page=inv.context.find(i=>i.ref.startsWith('host:history-page:'))?.value;
  const directory=facts.historyRequestCoverage?.directory;
  log({event:'prompt',page,directory});
  return {inv,facts,intent:directory?{finalAssessment:{...(transport==='cli'&&{author:inv.profileId,requirements:[],observationRefs:[],
    findingRefs:[],unresolvedQuestions:[]}),overall:'complete',answer:'done'}}:
    {nextController:{continue:true,contextRequest:{query}}}};
}
if(transport==='cli'){
  const {inv,facts,intent}=decision(readFileSync(0,'utf8'),{recordKind:'user',limit:1,
    ...(Number(option)&&{previewBytes:Number(option)})});
  const result={schemaVersion:1,operationId:inv.operationId,decisionId:'d-'+facts.contextCursor,
    contextCursor:facts.contextCursor,additions:[],cancellations:[],...intent};
  for(const event of [{type:'thread.started',thread_id:'fixture-thread'},{type:'turn.started'},
    {type:'item.completed',item:{type:'agent_message',id:'message',text:JSON.stringify(result)}},
    {type:'turn.completed',usage:{input_tokens:0,output_tokens:0}}])console.log(JSON.stringify(event));
}else{
  const {agent,methods,ndJsonStream}=await import('@agentclientprotocol/sdk');
  const a=methods.agent,h=methods.client;
  let restored=false;
  const configOptions=[{id:'model',name:'Model',category:'model',type:'select',
    currentValue:'fake',options:[{value:'fake',name:'Fake'}]}];
  agent().onRequest(a.initialize,()=>({protocolVersion:1,agentCapabilities:{
    mcpCapabilities:{http:false},sessionCapabilities:{close:{},resume:{}}}}))
  .onRequest(a.session.new,({params})=>{log({event:'new',servers:params.mcpServers.length});
    return {sessionId:'one',configOptions};})
  .onRequest(a.session.resume,({params})=>{restored=true;log({event:'resume',session:params.sessionId});
    return {configOptions};})
  .onRequest(a.session.close,()=>({}))
  .onRequest(a.session.prompt,async({params:{sessionId,prompt},client})=>{
    if(!restored)await client.notify(h.session.update,{sessionId,update:{sessionUpdate:'tool_call',toolCallId:'try1',
      kind:'read',title:'y'.repeat(Number(option)),status:'completed',rawOutput:'read result'}});
    const {intent}=decision(prompt[0].text,{nativeKind:'read',limit:1});
    await client.notify(h.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
      content:{type:'text',text:JSON.stringify(intent)}}});
    return {stopReason:'end_turn'};
  }).connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
}
