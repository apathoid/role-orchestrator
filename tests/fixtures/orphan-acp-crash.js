// Test subprocess only: pause at actual ACP/Coordinator admission boundaries.
import { Readable, Writable } from 'node:stream';
import { ndJsonStream } from '@agentclientprotocol/sdk';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { serveAcp } from '../../src/hosts/acp.js';
import { setup } from './application.js';

const [, , directory, boundary]=process.argv;
const store=createOperationStateStore(directory);
await store.open();
const {api}=setup({store,idPrefix:'crash-admission-'});
const pause=()=>{
  process.send({boundary});
  return new Promise(()=>{});
};
const host=serveAcp({
  ...api,configurationRef:'test-config',
  async settings(){return {controllerProfile:{current:'primary',options:[{id:'primary',name:'Primary'}]},overrides:{}};},
  async settleOrphan(...args){
    const result=await api.settleOrphan(...args);
    if(boundary==='settled')await pause();
    return result;
  },
  async submit(...args){
    if(boundary==='pending')await pause();
    return api.submit(...args);
  },
},directory,ndJsonStream(Writable.toWeb(process.stdout),Readable.toWeb(process.stdin)));
process.on('message',()=>{});
try{await host.connection.closed;}
finally{await Promise.all([api.close(),host.drain()]);await store.close();}
