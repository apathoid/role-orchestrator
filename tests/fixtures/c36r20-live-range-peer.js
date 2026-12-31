import {appendFileSync} from 'node:fs';
import {Readable, Writable} from 'node:stream';
import {agent, methods, ndJsonStream} from '@agentclientprotocol/sdk';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

const [trace, sizeArg, mode] = process.argv.slice(2);
const size = Number(sizeArg), marker = 'R20-live-native-';
const s = methods.agent, h = methods.client;
let url;
agent().onRequest(s.initialize, () => ({
  protocolVersion:1, agentCapabilities:{mcpCapabilities:{http:true},sessionCapabilities:{close:{}}},
})).onRequest(s.session.new, ({params}) => {
  url = params.mcpServers.find(server=>server.type==='http')?.url;
  assert.ok(url);
  return {sessionId:'fixture',configOptions:[{id:'model',name:'Model',category:'model',type:'select',
    currentValue:'fake',options:[{value:'fake',name:'Fake'}]}]};
}).onRequest(s.session.close,()=>({}))
  .onRequest(s.session.prompt, async ({params:{sessionId},client}) => {
    let id=0;
    async function call(name,args) {
      const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:++id,method:'tools/call',params:{name,arguments:args}})});
      assert.equal(response.status,200);
      const packet=await response.json();
      return JSON.parse(packet.result.content[0].text);
    }
    let update={sessionUpdate:'tool_call',toolCallId:'read1',kind:'read',title:'Synthetic read',
      status:'completed',rawOutput:marker+'a'.repeat(size-marker.length)};
    await client.notify(h.session.update,{sessionId,update});
    let row=(await call('evidence_list',{})).items.find(it=>it.native?.nativeToolCallId==='read1');
    assert.ok(row);
    let expired;
    if(mode==='rotate'){
      const warm=await call('evidence_fetch',{ref:row.ref,offset:0});
      assert.equal(warm.kind,'chunk');
      expired=row;
      update={...update,toolCallId:'read2',rawOutput:marker+'b'.repeat(size-marker.length)};
      await client.notify(h.session.update,{sessionId,update});
      assert.deepEqual(await call('evidence_fetch',{ref:expired.ref,offset:warm.nextOffset}),{kind:'unavailable',reason:'evicted'});
      assert.deepEqual(await call('evidence_fetch',{ref:{index:expired.index},offset:0}),{kind:'unavailable',reason:'evicted'});
      row=(await call('evidence_list',{})).items.find(it=>it.native?.nativeToolCallId==='read2');
      assert.ok(row);assert.ok(row.index>expired.index);
    }
    let at=0,totalBytes;
    const bufs=[];
    do {
      const part=await call('evidence_fetch',{ref:bufs.length%2?row.ref:{index:row.index},offset:at});
      assert.equal(part.kind,'chunk');assert.equal(part.offset,at);
      const bytes=Buffer.from(part.base64,'base64');
      assert.ok(bytes.length>0&&bytes.length<=16*1024);
      bufs.push(bytes);at=part.nextOffset;totalBytes=part.totalBytes;
    } while(at!==undefined);
    const all=Buffer.concat(bufs);
    assert.equal(all.length,totalBytes);
    assert.deepEqual(JSON.parse(JSON.parse(all.toString()).json),update);
    appendFileSync(trace,JSON.stringify({pages:bufs.length,totalBytes,digest:createHash('sha256').update(all).digest('hex'),
      canonical:row.ref,expired:expired?.ref})+'\n');
    await client.notify(h.session.update,{sessionId,update:{sessionUpdate:'agent_message_chunk',content:{type:'text',
      text:JSON.stringify({finalAssessment:{overall:'complete',answer:'exact-reconstruction',observationRefs:[row.ref]}})}}});
    return {stopReason:'end_turn'};
  }).connect(ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
