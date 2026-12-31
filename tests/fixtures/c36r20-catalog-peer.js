import {appendFile,readFile} from 'node:fs/promises';
import {Readable,Writable} from 'node:stream';
import {agent,methods,ndJsonStream} from '@agentclientprotocol/sdk';
import {readInvocationPrompt} from './read-invocation-prompt.js';

const [trace,mode,kind]=process.argv.slice(2);
const a=methods.agent,h=methods.client;
let url;
const rows=async()=>(await readFile(trace,'utf8')).trim().split('\n').filter(Boolean).map(JSON.parse);
const log=row=>appendFile(trace,JSON.stringify(row)+'\n');
const configOptions=[{id:'m',name:'Model',type:'select',category:'model',currentValue:'fake',options:[{name:'Fake',value:'fake'}]}];
const query={categories:[kind],detail:'summary',limit:kind==='profile'?1:64};
const typed={ids:[{kind,id:'z-last'}],limit:1};
async function rpc(method,params,id=55){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
    body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
  const result=(await r.json()).result;
  return result.content?JSON.parse(result.content[0].text):result;
}
const call=args=>rpc('tools/call',{name:'catalog_list',arguments:args});
async function open(params){
  url=params.mcpServers[0]?.url;
  if(url){
    let cursor;
    do{
      const res=await rpc('tools/list',cursor?{cursor}:{});
      cursor=res.nextCursor;
    }while(cursor);
  }
}
function summarize(page){
  return {bytes:Buffer.byteLength(JSON.stringify(page)),kind:page.kind,reason:page.reason,total:page.total,
    represented:page.represented,omitted:page.omitted,oversized:page.oversized,nextCursor:page.nextCursor,items:page.items};
}
agent().onRequest(a.initialize,()=>({protocolVersion:1,agentCapabilities:{
  mcpCapabilities:{http:mode==='mcp'},sessionCapabilities:{close:{},resume:{}}}}))
  .onRequest(a.session.new,async({params})=>{await open(params);return {sessionId:'catalog-session',configOptions};})
  .onRequest(a.session.resume,async({params})=>{await open(params);return {configOptions};})
  .onRequest(a.session.close,()=>({}))
  .onRequest(a.session.prompt,async({params:{sessionId,prompt},client})=>{
    const d=readInvocationPrompt(prompt[0].text).context.find(i=>i.ref==='host:invocation-context').value.catalogDirectory;
    let intent={finalAssessment:{overall:'complete',answer:'probe-done'}};
    if(mode==='mcp'){
      const pages=[];
      let cursor;
      do{
        const page=await call({...query,...(cursor&&{cursor})});
        pages.push(summarize(page));
        cursor=page.nextCursor;
      }while(cursor&&pages.length<32);
      await log({type:'mcp',lookup:d.lookup,pages,positive:summarize(await call(typed))});
    }else{
      const history=await rows();
      if(!history.length){
        await log({type:'compact',directory:d});
        intent={nextController:{continue:true,contextRequest:{catalog:query}}};
      }else if(history.at(-1).type==='category'&&history.at(-1).page.nextCursor===undefined){
        await log({type:'typed',page:summarize(d.selection)});
      }else if(history.length<32){
        await log({type:'category',page:summarize(d.selection)});
        intent={nextController:{continue:true,contextRequest:{catalog:d.selection.nextCursor?
          {...query,cursor:d.selection.nextCursor}:typed}}};
      }
    }
    await client.notify(h.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',
      content:{type:'text',text:JSON.stringify(intent)}}});
    return {stopReason:'end_turn'};
  }).connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
