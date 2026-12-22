import {count,id,invalid,oneOf,optional,record} from './decode.js';

/** @param {unknown} value @param {string} path */
const name=(value,path)=>{const s=id(value,path);return s.length<=1024?s:invalid(path,'at most 1024 code units');};
/** @param {number} max */
const positive=max=>/** @type {import('./decode.js').Decoder<number>} */((value,path)=>{
  const n=count(value,path);return n>=1&&n<=max?n:invalid(path,'an integer from 1 to '+max);
});
/** @param {unknown} value @param {string} path */
const kinds=(value,path)=>{
  if(!Array.isArray(value)||!value.length||value.length>8)invalid(path,'1–8 content kinds');
  return [...new Set(value.map((item,index)=>name(item,path+'['+index+']')))].sort();
};
export const contextPositionFields={revision:count,index:count};
const livePosition=record({index:count});
const historicalPosition=record(contextPositionFields);
/** @param {unknown} input @param {string} path */
export const evidenceReference=(input,path)=>typeof input==='string'?id(input,path):livePosition(input,path);
const fields={
  nativeToolCallId:optional(name),nativeKind:optional(name),
  eventKind:optional(name),titleContains:optional(name),contentKinds:optional(kinds),status:optional(name),
  completeness:optional(oneOf('complete','truncated','unavailable')),
  source:optional(oneOf('user','host_observed','provider_reported','model_claim')),
  attemptId:optional(name),recordKind:optional(oneOf('finding','output','record')),
  direction:optional(oneOf('newest','oldest')),limit:optional(positive(32)),previewBytes:optional(positive(1024)),
};
/** @param {unknown} input @param {string} path */
const liveAnchor=(input,path)=>typeof input==='string'?name(input,path):livePosition(input,path);
/** @param {unknown} input @param {string} path */
const historyAnchor=(input,path)=>typeof input==='string'?name(input,path):historicalPosition(input,path);
export const liveDirectoryQuery=record({...fields,relatedTo:optional(liveAnchor)});
export const historyDirectoryQuery=record({...fields,
  recordKind:optional(oneOf('finding','output','record','user')),relatedTo:optional(historyAnchor)});
/** @typedef {Partial<ReturnType<typeof liveDirectoryQuery>|ReturnType<typeof historyDirectoryQuery>>} DirectoryQuery */
/** @param {unknown} value @param {string} path */
const key=(value,path)=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value)?value:invalid(path,'a returned query key');
export const liveQueryCursor=record({start:count,total:count,index:count,queryKey:key});
/** A local view is not a complete journal prefix. The opaque binding is
 * checked against the current invocation/selection, never used as authority.
 * @param {unknown} value @param {string} path */
const viewKey=(value,path)=>typeof value==='string'&&/^(local|scope):[a-f0-9]{64}$/u.test(value)?value:invalid(path,'a returned history view key');
const historyPageFields={...contextPositionFields,viewKey:optional(viewKey)};
const historyQueryFields=record({...historyPageFields,queryKey:key});
/** @param {unknown} value @param {string} path */
export const historyQueryCursor=(value,path)=>{const {viewKey,...cursor}=historyQueryFields(value,path);return {...cursor,...(viewKey!==undefined&&{viewKey})};};
export const historyCursorHint='Omit the cursor where optional or use 0 for a fresh traversal; use {revision, index} (non-negative safe integers) for a journal-prefix traversal. Other non-negative safe integers decode for legacy Decisions but are not valid retrieval cursors.';
const historyPageRecord=record(historyPageFields,historyCursorHint+' Preserve any returned viewKey.');
/** @param {unknown} value @param {string} path */
const historyPagePosition=(value,path)=>{const {viewKey,...cursor}=historyPageRecord(value,path);return {...cursor,...(viewKey!==undefined&&{viewKey})};};
/** @param {unknown} value @param {string} path */
export const historyListCursor=(value,path)=>typeof value==='number'?count(value,path):
  value&&typeof value==='object'&&Object.hasOwn(value,'queryKey')?historyQueryCursor(value,path):historyPagePosition(value,path);
/** @typedef {ReturnType<typeof historyListCursor>} HistoryListCursor */
/** @typedef {ReturnType<typeof liveQueryCursor>} LiveQueryCursor */
/** @typedef {ReturnType<typeof historyQueryCursor>} HistoryQueryCursor */
/** @typedef {{kind:'prefix',format:'text'|'json',text:string,truncated:boolean}|{kind:'unavailable',reason:'payload'|'budget'}} DirectoryPreview */
