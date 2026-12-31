import {appendFile,readFile} from 'node:fs/promises';
import {Readable,Writable} from 'node:stream';
import {agent,methods,ndJsonStream} from '@agentclientprotocol/sdk';
import {readInvocationPrompt} from './read-invocation-prompt.js';

const [trace]=process.argv.slice(2);
const a=methods.agent,h=methods.client;
let url;
const rows=async()=>(await readFile(trace,'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const log=row=>appendFile(trace,JSON.stringify(row)+'\n');
const configOptions=[{id:'m',name:'Model',type:'select',category:'model',currentValue:'fake',options:[{name:'Fake',value:'fake'}]}];
async function rpc(method,params,id=55){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
    body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
  const result=(await r.json()).result;
  return result.content?JSON.parse(result.content[0].text):result;
}
const call=(name,args)=>rpc('tools/call',{name,arguments:args});
const marker='user-original-r20-granted';
agent().onRequest(a.initialize,()=>({protocolVersion:1,agentCapabilities:{mcpCapabilities:{http:true},
  sessionCapabilities:{close:{},resume:{}}}}))
  .onRequest(a.session.new,({params})=>{url=params.mcpServers[0].url;return {sessionId:'S'+Math.random(),configOptions};})
  .onRequest(a.session.resume,({params})=>{url=params.mcpServers[0].url;return {configOptions};})
  .onRequest(a.session.close,()=>({}))
  .onRequest(a.session.prompt,async({params:{sessionId,prompt},client})=>{
    const inv=readInvocationPrompt(prompt[0].text);
    if(inv.kind==='delegate'){
      const help=await call('ro_help',{topics:['original_input','context','history','worker_selection','completion','unknown-topic']});
      const next=await call('ro_help',{topics:['original_input','context','history','worker_selection','completion','unknown-topic'],cursor:help.nextCursor});
      const found=await call('context_fetch',{ref:'request-1'});
      const dir=await call('context_list',{query:{recordKind:'user'}});
      const denied=await call('context_fetch',{ref:'not-granted-other-user'});
      await log({type:'worker',inline:prompt[0].text.includes(marker),found:found.item?.value,dir:dir.items?.map(o=>o.ref),denied,help,next});
      await client.notify(h.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
        content:{type:'text',text:'worker report'}}});
    }else{
      const history=await rows();
      const intent=history.some(r=>r.type==='controller')?
        {finalAssessment:{overall:'complete',answer:'done'}}:
        {additions:[{kind:'delegate',actionId:'check',profileId:'primary',roleId:'reader',objective:'Inspect authorized ref.',expectedResult:'Report',accessibleRefs:['request-1']}],
          waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'check'}]}};
      const receipt=await call('submit_decision',{intent});
      await log({type:'controller',receipt});
    }
    return {stopReason:'end_turn'};
  }).connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
