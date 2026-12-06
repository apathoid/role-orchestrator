// Test subprocess only: actual ACP close pauses before cancellation commit.
import { Readable, Writable } from 'node:stream';
import { ndJsonStream } from '@agentclientprotocol/sdk';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { serveAcp } from '../../src/hosts/acp.js';
import { setup } from './application.js';

const directory=process.argv[2],store=createOperationStateStore(directory);
await store.open();
const {api}=setup({
  idPrefix:'r9-crash-',invocationTimeoutMs:null,
  store:{...store,async commit(id,revision,next,payloads){
    if(next.events.at(-1)?.kind==='operation.cancelled'){
      process.send({boundary:'cancel'});
      await new Promise(()=>{});
    }
    return store.commit(id,revision,next,payloads);
  }},
  async respond(invocation){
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
