import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {agent,client,methods,ndJsonStream} from '@agentclientprotocol/sdk';
import {createAcpProvider,createAuthorityGrant,createPermissionBroker} from '../../src/main/index.js';
import {createAcpRelay} from '../../src/hosts/acp-relay.js';
import {createOperationStateStore} from '../../src/adapters/state/operation-store.js';
import {withOwnedRun} from '../../scripts/owned-run.mjs';
import {setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';
import {readInvocationPrompt} from '../fixtures/read-invocation-prompt.js';

const peer=fileURLToPath(new URL('../fixtures/c36r20-tool-capture-peer.js',import.meta.url));
const profile={providerId:'fixture',profileId:'primary',model:'model'};

// Exercise normal-sized native messages. Inject failure only at the two
// optional local retention boundaries; no tool is executed and the only
// offered option is denial. The receiver and permission clients are real SDKs.
for(const mode of ['ordinary','unencodable','memo','prefix','receiver','rotate'])test('C36R20 native tool capture and permission integrity: '+mode,
  {skip:process.platform!=='linux'},t=>withOwnedRun('C36R20-'+mode,async cwd=>{
    const native=createAcpProvider({providerId:profile.providerId,configuration:{controllerIntent:'text',
      launch:{command:process.execPath,args:[peer,mode]}}});
    const provider={...native,invoke(handle,input,...rest){
      return native.invoke(handle,{...input,...(mode==='prefix'&&{captureObservation:undefined}),
        ...(mode==='receiver'&&{captureObservation:(item,rotation)=>{
          if(item.kind==='provider_tool'&&item.native?.status==='completed')throw Error('test capture rejection');
          return input.captureObservation(item,rotation);
        }})},...rest);
    }};
    const original=JSON.stringify;let injected=0;
    t.mock.method(JSON,'stringify',function(value,...args){
      if(((mode==='unencodable'||mode==='prefix')&&value?._meta?.captureFixture&&value.sessionUpdate)||
          ((mode==='memo'||mode==='rotate')&&value?.toolCallId==='a'&&!value.sessionUpdate&&value?.rawInput?.revision===2)){
        injected++;throw new RangeError('test local serializer unavailable');
      }
      return original(value,...args);
    });
    const toHost=new TransformStream(),toClient=new TransformStream(),wire=[];
    const outer=client().onRequest(methods.client.session.requestPermission,({params})=>{
      wire.push(params);
      return {outcome:{outcome:'selected',optionId:'deny'}};
    }).connect(ndJsonStream(toHost.writable,toClient.readable));
    const host=agent().connect(ndJsonStream(toClient.writable,toHost.readable));
    const stop=new AbortController();
    const relay=createAcpRelay(()=>({sessionId:'outer',client:host.client,capabilities:{},signal:stop.signal}));
    const authority=createAuthorityGrant({reference:'fixture-authority',origin:'user',profileIds:['primary']});
    let id=0;
    const permissions=createPermissionBroker({authority,ids:{newId:()=>String(++id)},handleRequest:relay.handleRequest});
    const path=join(cwd,'state'),store=createOperationStateStore(path);
    await store.open();
    const {api}=setup({provider,store,profile,authority,permissions,maxInvocations:1});
    let operationId;
    try {
      const job=await api.submit(request({workspaceContext:{cwd}}));
      operationId=job.operation.operationId;await job.completion;
    }finally{await api.close();await store.close();stop.abort();host.close();outer.close();}
    const cold=createOperationStateStore(path);await cold.open();
    try {
      const state=await cold.load(operationId);
      assert.equal(state.assessment?.answer,'done');
      assert.equal(state.status,'finished');
      assert.equal(wire.length,2);
      assert.deepEqual(wire.flatMap(r=>r.options.map(o=>o.optionId)),['deny','deny']);
      const [sparse,explicit]=wire.map(r=>r.toolCall);
      assert.deepEqual(sparse.locations,[]);
      const loss=['unencodable','receiver','prefix'].includes(mode);
      if(loss)assert.ok(sparse.title.startsWith('acp-tool:'));
      else assert.equal(sparse.title,'Preview B');
      assert.deepEqual(sparse.rawInput.details?.rawInput,mode==='ordinary'?{revision:2}:undefined);
      assert.equal(explicit.title,'Current request');
      assert.deepEqual(explicit.locations,[{path:'/fixture/current'}]);
      assert.deepEqual(explicit.rawInput.details.rawInput,{revision:3});
      const outcomes=(await readFile(join(cwd,'permission.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
      assert.deepEqual(outcomes,Array(2).fill({outcome:'selected',optionId:'deny'}));
      const saved=state.events.flatMap(e=>e.observations??[]);
      const tools=saved.filter(o=>o.native?.nativeToolCallId);
      assert.equal(tools.length,mode==='prefix'||mode==='receiver'?1:3);
      if(mode==='unencodable')assert.deepEqual(tools.slice(1).map(o=>o.captureState),['never_captured','never_captured']);
      if(mode==='memo')assert.ok(tools.every(o=>o.value));
      const coverage=saved.find(o=>o.value?.kind==='native_capture_coverage')?.value;
      if(loss&&mode!=='prefix'){
        assert.equal(coverage.observedToolUpdates,3);
        assert.equal(coverage.observedTerminalUpdates,2);
        assert.equal(coverage.distinctCalls,2);
        assert.equal(coverage.uncapturedPayloads,mode==='unencodable'?2:0);
        assert.equal(coverage.omittedDescriptors,mode==='receiver'?2:0);
      }else if(mode==='rotate'){
        assert.equal(coverage.evictedUpdates,1);assert.equal(coverage.uncapturedPayloads,0);
        const [old,updated,current]=tools;
        assert.equal(old.captureState,'evicted');
        const bytes=[updated,current].reduce((n,o)=>n+Buffer.byteLength(JSON.stringify(o.value)),0);
        assert.equal(coverage.retainedPayloadBytes,bytes);
      }else assert.equal(coverage,undefined);
      const end=saved.find(o=>o.providerRef==='acp-stop').value;
      assert.equal(end.historyOmittedEvents,loss?2:mode==='rotate'?1:0);
      assert.equal(end.historyTruncated,loss||mode==='rotate');assert.equal(end.resultTruncated,false);
      assert.equal(injected>0,['unencodable','memo','prefix','rotate'].includes(mode));
      if(mode==='unencodable'||mode==='receiver'||mode==='rotate'){
        const follow=createAcpProvider({providerId:profile.providerId,configuration:{controllerIntent:'text',
          launch:{command:process.execPath,args:[peer,'followup']}}});
        const next=setup({provider:follow,store:cold,idPrefix:'next-',profile,authority,maxInvocations:3});
        try {
          const resumed=await(await next.api.resume(operationId,{requestId:'next',text:'Continue'})).completion;
          assert.equal(resumed.assessment?.answer,'done');
          const blocks=JSON.parse(await readFile(join(cwd,'followup-prompt.json'),'utf8'));
          const context=readInvocationPrompt(blocks.find(p=>p.type==='text').text).context;
          assert.deepEqual(context.filter(c=>c.value?.kind==='native_capture_coverage').map(c=>c.value),[coverage]);
        }finally{await next.api.close();}
      }
    }finally{await cold.close();}
  }));
