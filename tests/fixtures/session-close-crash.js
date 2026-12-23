// Test subprocess only: actual ACP close pauses before cancellation commit.
import { Readable, Writable } from 'node:stream';
import { ndJsonStream } from '@agentclientprotocol/sdk';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { serveAcp } from '../../src/hosts/acp.js';
import { setup, final } from './application.js';
import { outcome } from './core.js';

const directory=process.argv[2],mode=process.argv[3]??'close',store=createOperationStateStore(directory);
let opened=0;
await store.open();
const {api}=setup({
  idPrefix:'r9-crash-',invocationTimeoutMs:null,
  ...(mode==='waiting-worker'&&{maxInvocations:6,maxConcurrentInvocations:3}),
  async open(){
    // One Worker remains reserved before dispatch while the other completes.
    if(mode==='waiting-worker'&&++opened===2)await new Promise(()=>{});
  },
  store:{...store,async commit(id,revision,next,payloads){
    if(mode==='close'&&next.events.at(-1)?.kind==='operation.cancelled'){
      process.send({boundary:'cancel'});
      await new Promise(()=>{});
    }
    return store.commit(id,revision,next,payloads);
  }},
  async respond(invocation,count){
    if(mode==='waiting-worker'){
      if(invocation.kind==='controller'){
        if(count===1){
          const additions=['one','two'].map(actionId=>({kind:'delegate',actionId,roleId:'fixture-worker',profileId:'primary',objective:actionId,expectedResult:'Result',contextRefs:[],dependsOn:[]}));
          return final(invocation,{finalAssessment:undefined,additions,waitPolicy:{kind:'next_completion',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
        }
        return final(invocation,{finalAssessment:undefined,clarification:{question:'Scope?'}});
      }
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),output:'Completed Worker'};
    }
    process.send({operationId:invocation.operationId});
    await new Promise(()=>{});
  },
});
const host=serveAcp({...api,configurationRef:'test-config',ownsOperation:store.ownsOperation,
  async settings(){return {controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}};},
},directory,ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
process.on('message',()=>{});
try{await host.connection.closed;}
finally{await Promise.all([api.close(),host.drain()]);await store.close();}
