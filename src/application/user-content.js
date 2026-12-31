import { createHash } from 'node:crypto';

/** @import {Operation} from '../core/operation.js' */
/** @import {ContentSegment} from '../core/contracts.js' */
/** @import {ArtifactReference} from '../core/observation.js' */
/** @import {UserAttachment,OrderedTurn} from '../core/ports.js' */
export const defaultUserContentMaxBytes=16*1024*1024;
export const maximumUserContentMaxBytes=64*1024*1024;
/** @param {number} bytes */
export const userContentFrameBytes=bytes=>Math.ceil(bytes/3)*4+2*1024*1024;
/** @typedef {{ref:string,size:number,originalSize:number,truncated:false}} PayloadRef */
/** @typedef {{kind:'accepted',input:unknown,payloads:{bytes:Uint8Array,reference:PayloadRef}[]}|{kind:'rejected',path:string,reason:string,limitExceeded?:true}} Prepared */
/** @param {unknown} v @returns {v is Record<string,unknown>} */
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v));
// Admission and historical projection use the same normalized fields.
// Absence is zero bytes, unlike explicit JSON null or an empty object.
/** @param {unknown} metadata */
const metadataBytes=metadata=>metadata===undefined?0:Buffer.byteLength(JSON.stringify(metadata));
/** @param {string} text @param {ContentSegment} item */
const segmentBodyBytes=(text,item)=>item.kind==='text'
  ? Buffer.byteLength(text.slice(item.start,item.end))
  : (item.payload?.size??0)+Buffer.byteLength(item.mediaType)+Buffer.byteLength(item.uri??'');

/** @param {unknown} input @param {number} [maxBytes] @returns {Prepared} */
export function prepareUserContent(input,maxBytes=defaultUserContentMaxBytes){
  if(!object(input)||input.content===undefined)return {kind:'accepted',input,payloads:[]};
  /** @param {string} path @param {string} reason @param {boolean} [limitExceeded] @returns {Prepared} */
  const reject=(path,reason,limitExceeded=false)=>({kind:'rejected',path,reason,...(limitExceeded&&{limitExceeded:/** @type {const} */(true)})});
  if(typeof input.requestId!=='string'||!Array.isArray(input.content)||!input.content.length)return reject('$.content','Expected ordered content and request id');
  if(input.text!==undefined||Array.isArray(input.attachments)&&input.attachments.length)return reject('$.content','Use either ordered content or legacy text/attachments');
  /** @type {ContentSegment[]} */ const content=[];
  /** @type {{bytes:Uint8Array,reference:PayloadRef}[]} */ const payloads=[];
  const textParts=[];
  let textLength=0,total=0;
  for(const [index,block] of input.content.entries()){
    const path='$.content['+index+']';
    if(!object(block))return reject(path,'Expected content object');
    const allowed=block.kind==='text'?['kind','text','metadata']:['kind','data','encoding','mediaType','uri','metadata'];
    if(Object.keys(block).some(key=>!allowed.includes(key)))return reject(path,'Unknown content field');
    const metadata=block.metadata;
    try {total+=metadataBytes(metadata);}catch{return reject(path+'.metadata','Expected JSON metadata');}
    if(block.kind==='text'){
      if(typeof block.text!=='string')return reject(path+'.text','Expected text');
      const start=textLength;textLength+=block.text.length;
      textParts.push(block.text);
      total+=Buffer.byteLength(block.text);
      content.push({kind:'text',start,end:textLength,metadata});
    }else{
      const kind=block.kind;
      if(kind!=='image'&&kind!=='audio'&&kind!=='resource'&&kind!=='link')return reject(path+'.kind','Unsupported content kind');
      const uri=typeof block.uri==='string'&&block.uri?block.uri:undefined;
      const mediaType=typeof block.mediaType==='string'&&block.mediaType?block.mediaType:kind==='link'||kind==='resource'?'application/octet-stream':undefined;
      if(!mediaType||(kind==='resource'||kind==='link')&&!uri)return reject(path,'Missing MIME or resource URI');
      if(kind==='image'&&!mediaType.startsWith('image/')||kind==='audio'&&!mediaType.startsWith('audio/'))return reject(path+'.mediaType','MIME does not match content kind');
      /** @type {PayloadRef|undefined} */ let payload;
      /** @type {'utf8'|'binary'|undefined} */ let encoding;
      if(kind==='link'){
        if(block.data!==undefined||block.encoding!==undefined)return reject(path,'Reference must not include embedded data');
      }else{
        if(typeof block.data!=='string'||(block.encoding!=='utf8'&&block.encoding!=='binary'))return reject(path,'Expected embedded data and encoding');
        encoding=block.encoding;
        if(kind!=='resource'&&encoding!=='binary')return reject(path,'Image/audio require binary encoding');
        if(encoding==='binary'&&block.data.length>Math.ceil(maxBytes/3)*4)return reject(path+'.data','Oversized base64',true);
        if(encoding==='utf8'&&!block.data.isWellFormed())return reject(path+'.data','Text resource must be well-formed Unicode');
        const bytes=Buffer.from(block.data,encoding==='binary'?'base64':'utf8');
        if(encoding==='binary'&&bytes.toString('base64')!==block.data)return reject(path+'.data','Invalid base64');
        payload={ref:'sha256:'+createHash('sha256').update(bytes).digest('hex'),size:bytes.length,originalSize:bytes.length,truncated:false};
        payloads.push({bytes,reference:payload});
      }
      const ref='user-content:'+createHash('sha256').update(JSON.stringify([input.requestId,index])).digest('hex');
      content.push({kind,ref,mediaType,uri,payload,encoding,metadata,mimeTypeOmitted:block.mediaType===undefined&&(kind==='link'||kind==='resource')?/** @type {const} */(true):undefined});
    }
    if(block.kind!=='text')total+=segmentBodyBytes('',content[content.length-1]);
    if(total>maxBytes)return reject(path,'User content exceeds '+maxBytes+' decoded bytes',true);
  }
  return {kind:'accepted',input:{...input,...('schemaVersion' in input&&{attachments:[]}),text:textParts.join(''),content},payloads};
}
/** Text-only projection retains block boundaries without altering the durable
 * text ranges, original native blocks or request identity.
 * @param {{text:string,content?:readonly ContentSegment[]}} turn
 */
export function userTextProjection(turn){
  return turn.content?turn.content.filter(item=>item.kind==='text').map(item=>turn.text.slice(item.start,item.end)).join('\n'):turn.text;
}

/** @param {Operation} operation @returns {OrderedTurn[]} */
export function orderedTurns(operation){
  return [operation.request,...operation.events.flatMap(event=>event.kind==='operation.continued'?[event.input]:[])].flatMap(turn=>turn.content?[{requestId:turn.requestId,text:turn.text,content:turn.content}]:[]);
}
/** @param {Operation} operation @returns {UserAttachment[]} */
export function userAttachments(operation){
  return [...operation.request.attachments,...orderedTurns(operation).flatMap(turn=>turn.content.filter(item=>item.kind!=='text'))];
}

/** Resolve coordinates only against a trusted Operation snapshot.
 * @param {Operation} operation
 */
export function bindHistoricalUserPayloadOwners(operation){
  /** @type {Map<string,OrderedTurn|undefined>} */
  const turns=new Map();
  for(const turn of orderedTurns(operation))turns.set(turn.requestId,turns.has(turn.requestId)?undefined:turn);
  return (/** @type {string} */ requestId,/** @type {number} */ index,/** @type {string} */ ref,/** @type {string} */ kind)=>{
    if(!Number.isSafeInteger(index)||index<0)return;
    const item=turns.get(requestId)?.content[index];
    if(!item||item.kind==='text'||item.kind!==kind||item.ref!==ref)return;
    return item.payload;
  };
}

/** Capture the authorized owners before handing descriptors to the adapter.
 * @param {readonly UserAttachment[]} attachments
 */
export function bindUserPayloadOwners(attachments){
  /** @type {Map<UserAttachment,{ref:string,payload:ArtifactReference}>} */
  const byDescriptor=new Map();
  /** @type {Map<string,ArtifactReference|undefined>} */
  const byRef=new Map();
  for(const descriptor of attachments){
    if(!('kind' in descriptor)||!descriptor.payload||byDescriptor.has(descriptor))continue;
    const {ref,payload}=descriptor;
    const artifact={...payload};
    byDescriptor.set(descriptor,{ref,payload:artifact});
    byRef.set(ref,byRef.has(ref)?undefined:artifact);
  }
  if(!byDescriptor.size)return undefined;
  return (/** @type {string} */ ref, /** @type {UserAttachment|undefined} */ descriptor=undefined)=>{
    if(descriptor===undefined)return byRef.get(ref);
    const owner=byDescriptor.get(descriptor);
    return owner?.ref===ref?owner.payload:undefined;
  };
}

/** Project ordered historical turns using the existing Controller history selection,
 * not a new semantic selection mechanism. Reserve the latest accepted input first.
 * @param {readonly OrderedTurn[]} turns @param {string} latestId
 * @param {ReadonlySet<string>} represented @param {number} limit @param {boolean} supported
 * @param {ReadonlySet<string>} [requested] exact model-selected content refs from the existing history request
 * @param {ReadonlySet<string>} [due] accepted turns due for primary delivery
 */
export function projectOrderedTurns(turns,latestId,represented,limit,supported,requested=new Set(),due) {
  /** @type {{requestId:string,refs:string[],reason:string}[]} */ const omitted=[];
  /** @type {OrderedTurn[]} */ const selected=[];
  let remaining=limit;
  /** @param {OrderedTurn} turn */
  const size=turn=>turn.content.reduce((total,item)=>total+segmentBodyBytes(turn.text,item)+metadataBytes(item.metadata),0);
  const explicit=turns.flatMap(turn=>{
    if (due?.has(turn.requestId)) return [];
    const content=turn.content.filter(item=>item.kind!=='text'&&requested.has(item.ref));
    return content.length?[{...turn,text:'',content,required:false}]:[];
  });
  const explicitSize=explicit.reduce((sum,turn)=>sum+size(turn),0);
  // A model-selected request is a subsequent Controller call. Unlike a new
  // user turn, its optional history must not crowd out the selected content.
  // No semantic choice among oversize explicit selections: report the limit.
  const explicitTurns=new Set(explicit.map(turn=>turn.requestId));
  for(const turn of explicit){
    if(supported&&explicitSize<=remaining)selected.push(turn);
    else omitted.push({requestId:turn.requestId,refs:turn.content.flatMap(item=>item.kind==='text'?[]:[item.ref]),reason:supported?'selected_input_budget':'adapter_unsupported'});
  }
  if(supported&&explicitSize<=remaining)remaining-=explicitSize;
  for(const turn of [...turns].reverse()){
    const required=due ? due.has(turn.requestId) : explicit.length===0&&turn.requestId===latestId;
    if(explicitTurns.has(turn.requestId))continue;
    const bytes=size(turn);
    const reason=!supported?'adapter_unsupported':!required&&!represented.has(turn.requestId)?'not_projected':
      !required&&bytes>remaining?'input_budget':undefined;
    if(reason){omitted.push({requestId:turn.requestId,refs:turn.content.flatMap(item=>item.kind==='text'?[]:[item.ref]),reason});continue;}
    selected.push({...turn,required});
    remaining-=bytes;
  }
  const order=new Map(turns.map((turn,index)=>[turn.requestId,index]));
  selected.sort((a,b)=>(order.get(a.requestId)??0)-(order.get(b.requestId)??0));
  return {selected,omitted};
}
