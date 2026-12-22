import {createHash} from 'node:crypto';
import {isLiteralUserMessage} from './context-bundle.js';
/** @import {ContextItem} from '../core/observation.js' */
/** @import {DirectoryQuery,DirectoryPreview} from '../core/directory-query.js' */
export const directoryScanLimit=512;
/** Binding only, never an authorization token.
 * @param {string} scope @param {DirectoryQuery} query @param {readonly number[]} prefix */
export function directoryQueryKey(scope,query,prefix){
  return createHash('sha256').update(JSON.stringify([scope,query,prefix])).digest('hex');
}
/** @param {ContextItem|undefined} item @param {boolean} [liveScoped] */
export function hasCallIdentity(item,liveScoped=false){
  return Boolean(item?.unavailableReason!=='ambiguous'&&item?.native?.nativeToolCallId&&(liveScoped||item.attemptId&&item.native.namespace));
}
/** @param {ContextItem} item @param {ContextItem} anchor @param {boolean} liveScoped */
function sameCall(item,anchor,liveScoped){
  const id=anchor.native?.nativeToolCallId;
  if(!id||item.native?.nativeToolCallId!==id||item.attemptId!==anchor.attemptId)return false;
  const namespace=anchor.native?.namespace;
  return namespace?item.native.namespace===namespace:liveScoped&&item.native.namespace===undefined;
}
/** @param {ContextItem} item @param {DirectoryQuery} q @param {ContextItem|undefined} anchor @param {boolean} [liveScoped] */
export function matchesDirectory(item,q,anchor,liveScoped=false){
  const n=item.native;
  const kind=item.kind==='finding'?'finding':item.outputKind?'output':'record';
  return (!anchor||sameCall(item,anchor,liveScoped))&&
    (q.nativeToolCallId===undefined||(n?.nativeToolCallId===q.nativeToolCallId&&(Boolean(n.namespace)||liveScoped)))&&
    (q.nativeKind===undefined||n?.kind===q.nativeKind)&&(q.eventKind===undefined||n?.eventKind===q.eventKind)&&
    (q.titleContains===undefined||n?.title?.includes(q.titleContains)===true)&&
    (q.contentKinds===undefined||q.contentKinds.some(k=>n?.contentKinds?.includes(k)))&&
    (q.status===undefined||n?.status===q.status)&&(q.completeness===undefined||item.completeness===q.completeness)&&
    (q.source===undefined||item.source===q.source)&&(q.attemptId===undefined||item.attemptId===q.attemptId)&&
    (q.recordKind===undefined||(q.recordKind==='user'
      ? item.source==='user'&&isLiteralUserMessage(item)
      : kind===q.recordKind));
}
/** Bounded structural probe, not general streaming JSON or full serialization of large bodies.
 * @param {unknown} value */
function smallJson(value){
  const stack=[{value,depth:0}];let units=0,nodes=0;
  while(stack.length){
    const node=stack.pop();if(!node)return;
    const {value,depth}=node;
    if(++nodes>64||depth>8)return;
    if(typeof value==='string'){units+=value.length;if(units>4096)return;}
    else if(value&&typeof value==='object'){
      if(Array.isArray(value)&&value.length>64)return;
      for(const key in value){
        if(!Object.hasOwn(value,key))continue;
        units+=key.length;if(units>4096||stack.length+nodes>=64)return;
        stack.push({value:/** @type {Record<string,unknown>} */(value)[key],depth:depth+1});
      }
    }
  }
  return JSON.stringify(value);
}
/** @param {ContextItem} item @param {number} maxBytes @returns {DirectoryPreview} */
function prefixPreview(item,maxBytes){
  if(item.value===undefined||item.completeness==='unavailable')return {kind:'unavailable',reason:'payload'};
  const format=typeof item.value==='string'?'text':'json';
  const original=typeof item.value==='string'?item.value:smallJson(item.value);
  if(original===undefined)return {kind:'unavailable',reason:'budget'};
  let text='',left=maxBytes;
  for(const char of original){
    const bytes=Buffer.byteLength(JSON.stringify(char))-2;
    if(bytes>left)break;
    left-=bytes;text+=char;
  }
  return {kind:'prefix',format,text,truncated:text.length<original.length};
}
/** Add optional previews only after the base page is established.
 * @template {object} T @template {{items:T[]}} P
 * @param {P} page @param {readonly (ContextItem|undefined)[]} originals
 * @param {number|undefined} previewBytes @param {number} pageBytes @param {number} itemBytes @returns {P}
 */
export function addDirectoryPreviews(page,originals,previewBytes,pageBytes,itemBytes){
  if(previewBytes===undefined)return page;
  const items=page.items.slice();
  for(let i=0;i<items.length;i++){
    const source=originals[i];if(!source)continue;
    const entry={...items[i],preview:prefixPreview(source,previewBytes)};
    if(Buffer.byteLength(JSON.stringify(entry))>itemBytes)continue;
    const candidate=items.slice();candidate[i]=entry;
    if(Buffer.byteLength(JSON.stringify({...page,items:candidate}))<=pageBytes)items[i]=entry;
  }
  return {...page,items};
}
