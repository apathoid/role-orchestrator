import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createLocalStateStore, LocalStoreError, probeLocalStore, readLocalOperation } from './local-store.js';
import { legacyAcpControllerEvidence } from '../acp/legacy-continuity.js';

/** @import {ArtifactStore, ArtifactRetention, StateStore, StateListEntry} from '../../core/ports.js' */

/** @param {string} value */
const key=value=>createHash('sha256').update(value,'utf16le').digest('hex');
const digest=/^[a-f0-9]{64}$/u;
/** @param {string} directory @param {string} operationId */
export const operationDirectory=(directory,operationId)=>join(resolve(directory),'operations-v2',key(operationId));
/** @param {string} directory */
const initialDirectory=directory=>join(resolve(directory),'initial-requests-v2');
/** @param {string} requestId @param {string} [namespace] */
const initialKey=(requestId,namespace)=>key(JSON.stringify([namespace??null,requestId]));
/** @param {unknown} error */
const missing=error=>error instanceof Error&&'code' in error&&error.code==='ENOENT';

/** @param {string} path */
async function exists(path){
  try{const entry=await fs.stat(path);if(!entry.isDirectory())throw new LocalStoreError('io');return true;}
  catch(error){if(missing(error))return false;throw error;}
}
/** @param {string} path */
async function syncDirectory(path){
  const handle=await fs.open(path,'r');
  try{await handle.sync();}finally{await handle.close();}
}

/** Read the address, not proof of acceptance. Never fall back after finding
 * a damaged binding. @param {string} directory @param {string} requestId @param {string} [namespace] */
export async function readInitialOperationId(directory,requestId,namespace){
  try{
    const raw=JSON.parse(await fs.readFile(join(initialDirectory(directory),initialKey(requestId,namespace)),'utf8'));
    if(raw?.requestId!==requestId||raw.namespace!==namespace||typeof raw.operationId!=='string'||!raw.operationId)throw new LocalStoreError('corrupt_snapshot');
    return /** @type {string} */ (raw.operationId);
  }catch(error){if(missing(error))return undefined;throw new LocalStoreError('io',error);}
}

/** @param {string} directory @param {string} operationId */
export async function readScopedOperation(directory,operationId){
  const path=operationDirectory(directory,operationId);
  if(await exists(path))return readLocalOperation(path,operationId);
  return readLocalOperation(directory,operationId);
}
/** @param {string} directory @param {string} operationId */
export async function probeScopedOperation(directory,operationId){
  const path=operationDirectory(directory,operationId);
  return probeLocalStore(await exists(path)?path:directory);
}

/** Operation-scoped writer facade. The original LocalStore remains the
 * single snapshot/artifact implementation and a read-only legacy reader.
 * @param {string} directory
 * @param {{acquired?:(id:string)=>Promise<void>,released?:(id:string)=>Promise<void>}} [ownership]
 * @returns {StateStore & ArtifactStore & Required<Pick<StateStore,'acquireOperation'|'prepareOperation'|'releaseOperation'|'ownsOperation'|'assertOperationIdle'|'bindInitialRequest'|'reserveInitialOperation'>>}
 */
export function createOperationStateStore(directory,ownership={}){
  const root=resolve(directory), operations=join(root,'operations-v2'), initial=initialDirectory(root);
  /** @type {Map<string,ReturnType<typeof createLocalStateStore>>} */
  const owned=new Map();
  /** @type {Map<ReturnType<typeof createLocalStateStore>,Promise<void>>} */
  const releasing=new Map();
  /** @type {Map<string,boolean>} */
  const prepared=new Map();
  let opened=false;
  /** @type {ArtifactRetention|undefined} */
  let policy;
  function requireOpen(){if(!opened)throw new LocalStoreError('closed');}
  /** @param {string|undefined} id */
  function writer(id){
    requireOpen();
    const result=id===undefined?undefined:owned.get(id);
    if(!result)throw new LocalStoreError('in_use');
    return result;
  }
  /** @template T @param {string} path @param {(reader:ReturnType<typeof createLocalStateStore>)=>Promise<T>} read */
  async function readOnly(path,read){
    const reader=createLocalStateStore(path,fs,true);
    await reader.open();
    try{return await read(reader);}finally{await reader.close();}
  }
  /** @template T @param {string|undefined} id @param {(reader:ReturnType<typeof createLocalStateStore>)=>Promise<T>} read @param {T} unavailable */
  async function source(id,read,unavailable){
    requireOpen();
    if(id===undefined)return unavailable;
    const local=owned.get(id);
    if(local&&!releasing.has(local))return read(local);
    const path=operationDirectory(root,id);
    const sourcePath=local||await exists(path)?path:root;
    // The absence of a new-format directory is not proof of a historical
    // Operation. Never use an unrelated historical blob by digest alone.
    if(!await readLocalOperation(sourcePath,id))return unavailable;
    return readOnly(sourcePath,read);
  }
  /** @param {string} id @param {boolean} [publishControl] */
  async function prepare(id,publishControl=true){
    if(prepared.has(id))return;
    const local=writer(id);
    await local.maintain(policy);
    if(publishControl)await ownership.acquired?.(id);
    prepared.set(id,publishControl);
  }
  /** @param {string} id */
  async function release(id){
    const local=owned.get(id);
    if(!local)return;
    const pending=releasing.get(local);
    if(pending)return pending;
    const published=prepared.get(id);
    prepared.delete(id);
    const closing=Promise.resolve().then(async()=>{
      try{if(published)await ownership.released?.(id);}finally{
        try{await local.close();}finally{
          owned.delete(id);
          releasing.delete(local);
        }
      }
    });
    releasing.set(local,closing);
    return closing;
  }

  /** @param {string} id */
  async function reserveDirectory(id){
    const path=operationDirectory(root,id);
    // No overwrite, including collision with another runtime's allocation.
    if(await readLocalOperation(root,id))throw new LocalStoreError('in_use');
    try{await fs.mkdir(path,{mode:0o700});}catch(error){if(error instanceof Error&&'code' in error&&error.code==='EEXIST')throw new LocalStoreError('in_use');throw error;}
    await syncDirectory(operations);
    return path;
  }
  /** @param {string} requestId @param {string} id @param {string} [namespace] */
  async function bindInitialRequest(requestId,id,namespace){
      requireOpen();
      // A linked, fsynced complete record is the smallest durable
      // no-overwrite address. A failed or interrupted bind is not evidence
      // that a dispatch happened or that it is safe to retry.
      const target=join(initial,initialKey(requestId,namespace)), temporary=join(initial,'.'+randomUUID()+'.tmp');
      const handle=await fs.open(temporary,'wx',0o600);
      try{
        try{await handle.writeFile(JSON.stringify({requestId,operationId:id,namespace}));await handle.sync();}
        finally{await handle.close();}
        try{await fs.link(temporary,target);}
        catch(error){if(error instanceof Error&&'code' in error&&error.code==='EEXIST')return false;throw error;}
        await syncDirectory(initial);
        return true;
      }finally{await fs.unlink(temporary).catch(()=>{});}
  }

  return {
    legacyControllerEvidence: legacyAcpControllerEvidence,
    supportsUserPayloadCommit:true,
    // While an Operation writer remains owned after preparation, retention
    // is not rerun and writes to a digest can only publish identical bytes.
    // This guarantee concerns managed Store operations, not external tampering.
    stableOwnedArtifacts:true,
    async open(retention){
      if(opened)return;
      if(retention&&(retention.maxAgeMs===undefined&&retention.maxBytes===undefined||
        [retention.maxAgeMs,retention.maxBytes].some(value=>value!==undefined&&(!Number.isSafeInteger(value)||value<0))))throw new RangeError('Invalid artifact retention policy');
      await fs.mkdir(root,{recursive:true,mode:0o700});
      await fs.mkdir(operations,{recursive:true,mode:0o700});
      await fs.mkdir(initial,{recursive:true,mode:0o700});
      await syncDirectory(root);
      policy=retention;
      opened=true;
    },
    async acquireOperation(id,create=false,prepareNow=true){
      requireOpen();
      const existing=owned.get(id);
      if(existing){
        if(create||releasing.has(existing))throw new LocalStoreError('in_use');
        if(prepareNow)await prepare(id);
        return;
      }
      const path=operationDirectory(root,id);
      if(create){
        await reserveDirectory(id);
      }else if(!await exists(path)){
        if(await readLocalOperation(root,id))throw Object.assign(new Error('Historical Operation is read-only; resume is not supported'),{code:'STORE_UNAVAILABLE'});
        throw Object.assign(new Error('Unknown Operation'),{code:'INVALID_PROPOSAL',path:'$.operationId'});
      }
      const local=createLocalStateStore(path,fs,false,true);
      await local.open();
      try{
        owned.set(id,local);
        if(prepareNow)await prepare(id);
      }catch(error){await release(id);throw error;}
    },
    prepareOperation:prepare,
    releaseOperation:release,
    ownsOperation:id=>owned.has(id),
    async assertOperationIdle(id){
      requireOpen();
      if(!owned.has(id))await probeScopedOperation(root,id);
    },
    bindInitialRequest,
    async reserveInitialOperation(requestId,id,namespace){
      requireOpen();
      // Reserve the UUID slot before publishing its address, but do not
      // create a SQLite lock or any files until the binding is won.
      const path=await reserveDirectory(id);
      const won=await bindInitialRequest(requestId,id,namespace);
      if(!won){
        // Only a definite losing link is disposable. rmdir cannot delete
        // another writer's lock, snapshot or any other nonempty directory.
        await fs.rmdir(path);
        await syncDirectory(operations);
      }
      return won;
    },
    async load(id){
      requireOpen();
      // A published snapshot remains readable during writer teardown, when
      // the local handle may already be closed but still registered as owned.
      return owned.has(id)?readLocalOperation(operationDirectory(root,id),id):readScopedOperation(root,id);
    },
    async list(requestId,namespace){
      requireOpen();
      if(requestId!==undefined){
        const id=await readInitialOperationId(root,requestId,namespace);
        if(id!==undefined){
          // A binding is address metadata only. Incomplete publication is
          // deliberately unavailable rather than a new execution.
          const snapshot=await readLocalOperation(operationDirectory(root,id),id).catch(()=>undefined);
          if(!snapshot||snapshot.request.requestId!==requestId)return [{kind:'unavailable',ref:'state:'+key(id),reason:'corrupt_snapshot',requestMatch:true}];
          return [snapshot];
        }
        if(namespace!==undefined)return [];
        // Historical lookup only, on demand. New-format Operations are never
        // enumerated on initial admission.
        return readOnly(root,async reader=>(await reader.list(requestId)).filter(item=>
          'kind' in item?item.requestMatch!==undefined:item.request.requestId===requestId));
      }
      /** @type {StateListEntry[]} */
      const result=[...await readOnly(root,reader=>reader.list())];
      for(const slot of await fs.readdir(operations)){
        if(!digest.test(slot))continue;
        try{
          const entries=await readOnly(join(operations,slot),reader=>reader.list());
          if(entries.length!==1||('operationId' in entries[0]&&key(entries[0].operationId)!==slot))
            result.push({kind:'unavailable',ref:'state:'+slot,reason:'corrupt_snapshot'});
          else result.push(entries[0]);
        }catch{result.push({kind:'unavailable',ref:'state:'+slot,reason:'io'});}
      }
      return result;
    },
    async commit(id,revision,next,payloads){
      try{return await writer(id).commit(id,revision,next,payloads);}
      catch{return {kind:'unavailable'};}
    },
    writeArtifact:(bytes,max,id)=>writer(id).writeArtifact(bytes,max),
    readArtifact:(ref,max,id)=>source(id,reader=>reader.readArtifact(ref,max),{kind:'unavailable'}),
    readArtifactSlice:(ref,offset,length,id)=>source(id,reader=>reader.readArtifactSlice?.(ref,offset,length)??Promise.resolve({kind:'unavailable'}),{kind:'unavailable'}),
    artifactPresence:(ref,id)=>source(id,reader=>reader.artifactPresence(ref),'missing'),
    async close(){
      opened=false;
      const settled=await Promise.allSettled([...owned.keys()].map(release));
      const failure=settled.find(item=>item.status==='rejected');
      if(failure?.status==='rejected')throw failure.reason;
    },
  };
}
