import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { boundedFieldError, count, decode, id, invalid, oneOf, optional, record } from '../core/decode.js';
import { liveEvidenceChunk } from '../application/live-evidence.js';
import { controllerIntentInputDescription } from '../application/controller-intent-instructions.js';
import { contextReference } from '../core/contracts.js';
import {historyDirectoryQuery,liveDirectoryQuery,evidenceReference,historyListCursor,liveQueryCursor} from '../core/directory-query.js';
import { createPendingControllerDecisions } from './controller-proposals.js';

/** @import {Invocation} from '../core/ports.js' */
/** @import {IncomingMessage, ServerResponse} from 'node:http' */

export const bridgeName = 'role_orchestrator';
const maxRequestBytes = 32 * 1024;
const maxDecisionRequestBytes = 2 * 1024 * 1024;
const maxDecisionCalls = 128;
const maxResponseBytes = 256 * 1024;
const maxConcurrentCalls = 4;
const maxBatchItems = 32;
const toolStatuses = new Set(['completed', 'failed', 'truncated', 'invalid_input', 'denied', 'unavailable', 'closed', 'unknown', 'budget']);
const toolEffects = new Set(['none', 'possible', 'unknown']);
const versions = new Set(['2025-03-26', '2025-06-18', '2025-11-25']);

const listArgs = record({ cursor: optional(historyListCursor),query:optional(historyDirectoryQuery) });
const fetchArgs = record({
  ref: contextReference,
  sourceOperationId: optional(id),
  offset: optional(count),
  maxBytes: optional(count),
});

/** @type {import('../core/decode.js').Decoder<number|'tail'|import('../core/directory-query.js').LiveQueryCursor>} */
const evidenceCursor = (input,path) => input === 'tail' ? input :
  input&&typeof input==='object'?liveQueryCursor(input,path):count(input,path);
const evidenceListFields = record({cursor:optional(evidenceCursor),nativeToolCallId:optional(id),query:optional(liveDirectoryQuery)});
/** @type {typeof evidenceListFields} */
const evidenceListArgs = (input,path) => {
  const value = evidenceListFields(input,path);
  if (value.cursor === 'tail' && value.nativeToolCallId !== undefined) invalid(path+'.cursor','a numeric cursor when filtering by nativeToolCallId');
  if(value.query!==undefined&&value.nativeToolCallId!==undefined)invalid(path+'.query','a query without the legacy top-level nativeToolCallId filter');
  return value;
};
const evidenceFetchFields = record({ref:evidenceReference,representation:optional(oneOf('value','chunk')),offset:optional(count),maxBytes:optional(count)});
/** @type {typeof evidenceFetchFields} */
const evidenceFetchArgs = (input,path) => {
  const value = evidenceFetchFields(input,path);
  if (value.representation === 'value' && (value.offset !== undefined || value.maxBytes !== undefined))
    invalid(path+'.representation','chunk or omitted representation with offset/maxBytes');
  return value;
};
/** @type {import('../core/decode.js').Decoder<unknown[]>} */
const batchItems = (input,path) => Array.isArray(input) && input.length > 0 && input.length <= maxBatchItems
  ? input : invalid(path, 'an array of 1–32 fetch requests');
const contextBatchArgs = record({requests:batchItems,sourceOperationId:optional(id)});
const evidenceBatchArgs = record({requests:batchItems});
const contextBatchItem = record({ref:contextReference,offset:optional(count),maxBytes:optional(count)});
const countSchema = { type: 'integer', minimum: 0 };
const directoryString={type:'string',minLength:1,maxLength:1024};
const queryKeySchema={type:'string',pattern:'^[a-f0-9]{64}$'};
const directoryQuerySchema={type:'object',additionalProperties:false,properties:{
  nativeToolCallId:directoryString,nativeKind:directoryString,eventKind:directoryString,
  titleContains:directoryString,status:directoryString,attemptId:directoryString,
  contentKinds:{type:'array',minItems:1,maxItems:8,items:directoryString},
  completeness:{type:'string',enum:['complete','truncated','unavailable']},
  source:{type:'string',enum:['user','host_observed','provider_reported','model_claim']},
  recordKind:{type:'string',enum:['finding','output','record']},
  direction:{type:'string',enum:['newest','oldest']},
  limit:{type:'integer',minimum:1,maximum:32},previewBytes:{type:'integer',minimum:1,maximum:1024},
}};
const liveDirectoryQuerySchema={...directoryQuerySchema,properties:{...directoryQuerySchema.properties,
  relatedTo:{anyOf:[directoryString,{type:'object',properties:{index:countSchema},required:['index'],additionalProperties:false}]}}};
const historyDirectoryQuerySchema={...directoryQuerySchema,properties:{...directoryQuerySchema.properties,
  relatedTo:{anyOf:[directoryString,{type:'object',properties:{revision:countSchema,index:countSchema},required:['revision','index'],additionalProperties:false}]}}};
const directoryQueryDescription=' Optional query uses accepted metadata only (AND; contentKinds ANY; titleContains literal case-sensitive). relatedTo selects the same reliably scoped native call as a visible canonical ref or position from this directory. previewBytes requests a bounded inline prefix; fetch reads original. Copy returned cursor with the identical query; scanned counts examined positions, not matches. Missing metadata is not evidence that native work did not occur.';
const listTool = {
  name:'context_list',description:'Optionally list visible historical records by page. Copy nextCursor exactly with the same query. A local: viewKey is invocation-local; scope: requires the same selection. If invalid_cursor, start a fresh traversal with 0. Page index is not a record position. Capture completeness is independent of projection omissions. Historical nativeToolCallId requires attemptId or relatedTo.'+directoryQueryDescription,
  inputSchema:{type:'object',properties:{cursor:{anyOf:[{type:'integer',enum:[0]},{type:'object',properties:{revision:countSchema,index:countSchema,queryKey:queryKeySchema,viewKey:{type:'string',pattern:'^(local|scope):[a-f0-9]{64}$'}},required:['revision','index'],additionalProperties:false}]},query:historyDirectoryQuerySchema},additionalProperties:false},
};
const decisionShortDescription = 'Register a ControllerIntent proposal; replaces must identify a registered ref in this invocation. Receipt is not admission or native turn completion; finalAssessment.answer need not be repeated.';
const decisionTool = {
  name: 'submit_decision',
  // Annotation only: no new nested constraints that could suppress delivery
  // of malformed replacements before the existing registration boundary.
  description: decisionShortDescription + ' registered:true is a registration fact, not guaranteed replacement eligibility; registered:false means not registered; if absent, no registration fact is provided. Native work may continue.\n' + controllerIntentInputDescription,
  inputSchema: { type:'object', properties:{ intent:{}, replaces:{type:'string'} }, required:['intent'], additionalProperties:false },
};
const fetchShortDescription = 'Fetch a visible historical record by string ref or current-operation position. Another operation requires a string ref and trusted sharing permission. offset reads bounded base64 chunks of saved UTF-8/JSON or binary data; nextOffset locates more. A complete chunk or exhaustion does not restore missing source data.';
const fetchTool = {
  name: 'context_fetch', description: fetchShortDescription + ' sourceOperationId defaults to the current operation; an explicit current ID also accepts positional refs. Source completeness and truncation remain as recorded; maxBytes limits a range response only when offset is supplied.',
  inputSchema: { type: 'object', properties: {
    ref: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'object',
      properties: { revision: countSchema, index: countSchema }, required: ['revision', 'index'], additionalProperties: false }] },
    sourceOperationId: { type: 'string', minLength: 1 },
    offset: countSchema,
    maxBytes: countSchema,
  }, required: ['ref'], additionalProperties: false },
};

const evidenceListShortDescription = 'Optional accepted current-invocation observations. total is all accepted records at request time; cursor/index are absolute positions (default 0, tail starts latest 12). pass resumeCursor as cursor to read later, even after an empty/exhausted page; nextCursor signals unexamined positions within total. Rows include canonical refs or explicit budget gaps. nativeToolCallId exact filter requires scoped native identity and numeric cursor; absence of matches is not absence of native calls. Capture completeness is not tool success.';
const evidenceListTool = {
  name:'evidence_list',
  description:evidenceListShortDescription + '\nIdentity: canonical ref identifies a record, not proof; source/provenance attribute the report. Native title/kind are provider-reported; inheritedFields marks earlier same-call values.\nAvailability: completeness describes capture, not tool success. hasCapturedValue, if present, indicates a stored value, not guaranteed fetch access. native.omittedFields marks capture-metadata omissions; omittedMetadataFields marks projection omissions. Positional unavailable entries are budget gaps, not tool failures.'+directoryQueryDescription,
  inputSchema:{type:'object',properties:{cursor:{anyOf:[countSchema,{type:'string',enum:['tail']},{type:'object',
    properties:{start:countSchema,total:countSchema,index:countSchema,queryKey:queryKeySchema},
    required:['start','total','index','queryKey'],additionalProperties:false}]},nativeToolCallId:{type:'string',minLength:1},query:liveDirectoryQuerySchema},additionalProperties:false},
};
const evidenceFetchShortDescription = 'Read an accepted current-invocation observation by canonical ref or {index} (live position, not a durable citation). Default: kind:value with exact saved value if deliverable, otherwise first chunk. Explicit value never falls back and forbids offset/maxBytes. representation:chunk or offset/maxBytes reads kind:chunk saved byte ranges (offset defaults to 0). Chunk fields: base64, format (utf8/json), offset, totalBytes, nextOffset (byte offset for the next chunk). Missing ref, unavailable payload, closed scope and budget are access outcomes, not capture completeness or tool status. Full value or exhausted bytes do not establish full source capture or durable commit.';
const evidenceFetchTool = {
  name:'evidence_fetch',
  description:evidenceFetchShortDescription + ' Optional maxBytes limits saved bytes in a chunk; maxBytes alone reads from offset 0.',
  inputSchema:{type:'object',properties:{ref:{anyOf:[{type:'string',minLength:1},{type:'object',properties:{index:countSchema},required:['index'],additionalProperties:false}]},representation:{type:'string',enum:['value','chunk']},offset:countSchema,maxBytes:countSchema},required:['ref'],additionalProperties:false},
};

// Separate optional tools retain the exact single-fetch schemas and contracts.
const batchDescription = 'Read 1–32 independently selected records in request order. Each item uses the single-fetch arguments and result shape. items is the represented prefix; processed is its length; nextIndex identifies the undelivered suffix (submit it separately); at most one undelivered record may already have been read for sizing. A first item too large for the batch is an explicit budget outcome. No implicit follow-up reads.';
const contextBatchTool = {
  name:'context_fetch_many', description:batchDescription + ' Historical scope: one optional sourceOperationId for the whole batch. Use ref and optional offset/maxBytes for each request.',
  inputSchema:{type:'object',properties:{requests:{type:'array',minItems:1,maxItems:maxBatchItems,items:{
    type:'object',properties:{ref:fetchTool.inputSchema.properties.ref,offset:countSchema,maxBytes:countSchema},
    required:['ref'],additionalProperties:false}},sourceOperationId:fetchTool.inputSchema.properties.sourceOperationId},
    required:['requests'],additionalProperties:false},
};
const evidenceBatchTool = {
  name:'evidence_fetch_many', description:batchDescription + ' Current invocation only. Use ref, optional representation, offset and maxBytes as in evidence_fetch; explicit value never falls back to chunks.',
  inputSchema:{type:'object',properties:{requests:{type:'array',minItems:1,maxItems:maxBatchItems,items:evidenceFetchTool.inputSchema}},
    required:['requests'],additionalProperties:false},
};

const publicationTool={
  name:'publish_findings',description:'Save useful working knowledge as it emerges. Use publication to retain intermediate discoveries, conclusions and hypotheses for further research, verification or authorized exchange. Committed notes survive interruption independently of later results and can be retrieved within scope; continue work in this Invocation. Model-authored claims, not verified facts; author is bound to this profile. New findingId "note-1" yields ref "finding:note-1". Use subject, claim, supports (recorded refs), uncertainties and supersedes. committed/previously_committed acknowledge notes and necessary accepted supports; uncertain is not an ACK. Exact retry reuses IDs and content; retrieval follows scope.',
  inputSchema:{type:'object',properties:{findings:{type:'array',minItems:1,maxItems:32,items:{type:'object',properties:{
    findingId:{type:'string'},subject:{type:'string'},claim:{type:'string'},supports:{type:'array',items:{type:'string'}},
    uncertainties:{type:'array',items:{type:'string'}},supersedes:{type:'string'},author:{type:'string'}},
    required:['findingId','subject','claim'],additionalProperties:false}}},required:['findings'],additionalProperties:false},
};

/** @param {boolean} enabled
 *  @param {{contextListToolName?:string,contextFetchToolName?:string,evidenceListToolName?:string,evidenceFetchToolName?:string,contextBatchToolName?:string,evidenceBatchToolName?:string,publicationToolName?:string}} [names]
 *  @param {Invocation['kind']} [kind] */
export function retrievalDetail(enabled, names = {}, kind = 'controller') {
  const list = names.contextListToolName ?? 'context_list';
  const fetch = names.contextFetchToolName ?? 'context_fetch';
  const context = enabled
    ? 'Optional MCP ' + list + ' and ' + fetch + ' retrieve scoped historical records when useful: locate relevant saved refs and read selected records when their contents are needed.' +
      (kind === 'delegate' ? ' Report material unavailable evidence explicitly.' : '')
    : kind === 'controller'
      ? 'Context retrieval is unavailable in this transport via MCP. Optional nextController.contextRequest can still select saved refs, positions, byte offsets or directory cursors (copy nextCursor exactly; local views cannot transfer; 0 starts a fresh traversal) for a subsequent Controller turn without MCP; report material missing evidence when relevant.'
      : 'Historical context retrieval via MCP is unavailable in this transport. Supplied context retains its original scope and completeness.';
  return context + (names.evidenceListToolName && names.evidenceFetchToolName
    ? '\nCurrent-invocation MCP ' + names.evidenceListToolName + ' and ' + names.evidenceFetchToolName +
      ' locate relevant accepted observations and canonical refs, and retrieve selected recorded results when needed. Use known refs directly. Live observations are not durable until committed.'
    : '') + (names.contextBatchToolName ? '\n' + names.contextBatchToolName + ' retrieves several chosen historical records in one bounded call to reduce separate calls.' : '') +
    (names.evidenceBatchToolName ? '\n' + names.evidenceBatchToolName + ' retrieves several chosen current observations in one bounded call to reduce separate calls.' : '') +
    (names.publicationToolName ? '\n' + names.publicationToolName + ': preserve useful discoveries as working notes while your investigation continues, without ending this Invocation.' : '');
}

/** @param {unknown} value @returns {Record<string, unknown> | undefined} */
function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : undefined;
}

/**
 * Return a bounded, model-visible MCP reply. Only in-flight ordinary requests
 * and bounded control receipts are retained for request-ID correlation.
 * Never retain an arbitrary completed ToolPort payload beyond settlement.
 * @param {unknown} value @param {string | number} requestId @param {boolean} [control]
 */
function toolReply(value, requestId, control = false) {
  const full = fittingToolReply(value,requestId);
  if (full) return full;
  // The tool has already run. Limit the MCP representation, not its
  // receipt or execution status. A missing output is a delivery error,
  // not evidence of a no-effect pre-dispatch refusal.
  const tool = object(value);
  // A very large control request ID can consume nearly the entire envelope.
  // New receipt annotations must not replace a previously deliverable cause.
  // Only our own control receipts are eligible; external payloads are untouched.
  if (control && tool && Object.hasOwn(tool,'registered')) {
    const {registered: _registered, selectedProposalRef, reason, ...rest} = tool;
    if (selectedProposalRef !== undefined) {
      const {selectedProposalRef: _selected, ...primary} = tool;
      return toolReply(primary, requestId, true);
    }
    const detail = object(reason);
    if (detail && (Object.hasOwn(detail,'allowedFields') || Object.hasOwn(detail,'hint'))) {
      const {allowedFields: _fields, hint: _hint, ...primary} = detail;
      return toolReply({...tool, reason:primary}, requestId, true);
    }
    return toolReply({...rest, ...(reason !== undefined && {reason})}, requestId);
  }
  const limited = tool && typeof tool.status === 'string' && toolStatuses.has(tool.status) &&
      typeof tool.effect === 'string' && toolEffects.has(tool.effect)
    ? { status: tool.status, effect: tool.effect,
        ...(typeof tool.callId === 'string' ? { callId: tool.callId } : {}),
        ...(typeof tool.ref === 'string' ? { ref: tool.ref } : {}),
        outputUnavailableReason: 'budget' }
    : { kind: 'unavailable', reason: 'budget',
        effect: tool && typeof tool.effect === 'string' && toolEffects.has(tool.effect) ? tool.effect : 'unknown',
        ...(typeof tool?.callId === 'string' ? { callId: tool.callId } : {}),
        ...(typeof tool?.ref === 'string' ? { ref: tool.ref } : {}) };
  return { content: [{ type: 'text', text: JSON.stringify(limited) }], isError: true };
}

/** The same JSON text and actual JSON-RPC envelope used by respond().
 * @param {unknown} value @param {string|number} requestId
 */
function fittingToolReply(value,requestId) {
  const text = JSON.stringify(value);
  const result = {content:[{type:'text',text}],...(object(value)?.kind === 'rejected' && {isError:true})};
  return Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,result})) <= maxResponseBytes ? result : undefined;
}

/** Render only our own live fetch, without reacquiring a record or retrying external work.
 * @param {unknown} value @param {string|number} requestId @param {unknown} args
 */
function evidenceFetchReply(value,requestId,args) {
  if (object(value)?.kind !== 'value') return toolReply(value,requestId);
  const full = fittingToolReply(value,requestId);
  if (full) return full;
  const budget = {kind:'unavailable',reason:'budget'};
  if (object(args)?.representation === 'value') return toolReply(budget,requestId);
  const chunk = liveEvidenceChunk(/** @type {import('../core/ports.js').LiveEvidenceValue} */ (value),{offset:0});
  if (chunk.kind !== 'chunk') return toolReply(chunk,requestId);
  const complete = fittingToolReply(chunk,requestId);
  if (complete) return complete;
  // If the actual envelope cannot carry the normal first chunk, shrink only
  // its already encoded prefix; never repeatedly serialize the captured value.
  const bytes = Buffer.from(chunk.base64,'base64');
  for (let size = Math.floor(bytes.length/2);size>0;size=Math.floor(size/2)) {
    const smaller = {...chunk,base64:bytes.subarray(0,size).toString('base64'),nextOffset:size};
    const reply = fittingToolReply(smaller,requestId);
    if (reply) return reply;
  }
  return toolReply(budget,requestId);
}

/** @param {IncomingMessage} request @param {number} limit */
async function readRequest(request, limit) {
  let total = 0;
  /** @type {Buffer[]} */
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) return {message:undefined,bytes:total};
    chunks.push(chunk);
  }
  try { return { message: object(JSON.parse(Buffer.concat(chunks).toString('utf8'))), bytes: total }; }
  catch { return undefined; }
}

/**
 * Stateless Streamable HTTP endpoint for one invocation. It binds only loopback,
 * uses an unguessable attempt URL and exposes only the supplied live ports.
 * @param {Pick<Invocation, 'contextAccess' | 'evidenceAccess' | 'publishFindings' | 'preflightIntent' | 'externalTools' | 'signal' | 'controllerDelivery' | 'isActive'> & {attemptId?: string,nativeToolCallIdsScoped?:true}} invocation
 */
export async function startMcpBridge({ contextAccess, evidenceAccess, publishFindings, preflightIntent, externalTools, signal, attemptId, controllerDelivery, isActive, nativeToolCallIdsScoped }) {
  signal.throwIfAborted();
  const path = '/' + randomUUID();
  let closed = false;
  const pendingDecision = controllerDelivery === 'intent_mcp' && attemptId
    ? createPendingControllerDecisions({ signal, attemptId, isActive, preflight:preflightIntent }) : undefined;
  // External tools share the MCP namespace. Use an unambiguous name for
  // the built-in control tool rather than silently shadowing any configured
  // external tool (including submit_decision itself).
  const listedExternalTools = externalTools?.list() ?? [];
  const externalNames = new Set(listedExternalTools.map(item => item.id));
  const reservedNames = new Set(externalNames);
  /** @param {string} name */
  function builtinName(name) {
    if (!reservedNames.has(name)) {
      reservedNames.add(name);
      return name;
    }
    const prefix = 'role_orchestrator_' + name;
    for (let i=0;;i++) {
      const candidate = i === 0 ? prefix : prefix + '_' + i;
      if (!reservedNames.has(candidate)) {
        reservedNames.add(candidate);
        return candidate;
      }
    }
  }
  const decisionToolName = pendingDecision ? builtinName(decisionTool.name) : undefined;
  const contextListToolName = contextAccess ? builtinName(listTool.name) : undefined;
  const contextFetchToolName = contextAccess ? builtinName(fetchTool.name) : undefined;
  const evidenceListToolName = evidenceAccess ? builtinName(evidenceListTool.name) : undefined;
  const evidenceFetchToolName = evidenceAccess ? builtinName(evidenceFetchTool.name) : undefined;
  const contextBatchToolName = contextAccess ? builtinName(contextBatchTool.name) : undefined;
  const evidenceBatchToolName = evidenceAccess ? builtinName(evidenceBatchTool.name) : undefined;
  const publicationToolName=publishFindings?builtinName(publicationTool.name):undefined;
  let decisionCalls = 0;
  // Ordinary correlation exists only while a call is in flight. A completed
  // request id may be delivered again and run anew: no transport exactly-once.
  /** @type {Map<string | number, {fingerprint: string, response: Promise<unknown>}>} */
  const calls = new Map();
  // Control submissions have stronger invocation-local request-id identity.
  // Store only a content digest and a bounded receipt, not full request args.
  /** @type {Map<string | number, {fingerprint: string, response: Promise<unknown>}>} */
  const controlCalls = new Map();
  let active = 0;

  /** @param {import('../core/decode.js').FieldError} reason */
  function invalidInput(reason) {
    return {kind:'unavailable', reason:'invalid_input', diagnostic:boundedFieldError(reason)};
  }

  /** @param {ReturnType<typeof fetchArgs>} value */
  async function fetchContext(value) {
    if (!contextAccess) return {kind:'unavailable',reason:'missing'};
    const {ref,sourceOperationId,offset,maxBytes} = value;
    const transportLimit = Math.floor(maxResponseBytes / 2);
    const result = await contextAccess.fetch(ref, sourceOperationId,
      offset === undefined ? undefined : {offset,maxBytes:Math.min(transportLimit,maxBytes ?? transportLimit)});
    if (result.kind !== 'available' || !result.bytes) return result;
    if (result.bytes.byteLength > transportLimit) return {kind:'unavailable',reason:'budget'};
    const {bytes,...details} = result;
    return {...details,base64:Buffer.from(bytes).toString('base64')};
  }

  /** @param {ReturnType<typeof evidenceFetchArgs>} value */
  function fetchEvidence(value) {
    if (!evidenceAccess) return {kind:'unavailable',reason:'missing'};
    const {ref,representation,offset,maxBytes} = value;
    return evidenceAccess.fetch(ref,representation === 'chunk' || offset !== undefined || maxBytes !== undefined
      ? {offset:offset ?? 0,maxBytes} : undefined);
  }

  /** Sequential reads, at most one not-yet-represented record. Only reuse
   * identical successful local reads; shared authority is checked per read.
   * @param {boolean} live @param {unknown} args @param {string|number} requestId
   */
  async function fetchMany(live,args,requestId) {
    const parsed = live ? decode(evidenceBatchArgs,args) : decode(contextBatchArgs,args);
    if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
    const {requests} = parsed.value;
    const sourceOperationId = 'sourceOperationId' in parsed.value && typeof parsed.value.sourceOperationId === 'string'
      ? parsed.value.sourceOperationId : undefined;
    const open = () => !closed && !signal.aborted && (isActive?.() ?? true);
    /** @type {unknown[]} */
    const items = [];
    /** @type {Map<string,unknown>} */
    const cache = new Map();
    const page = (/** @type {unknown[]} */ values) => ({kind:'available',items:values,processed:values.length,
      ...(values.length < requests.length && {nextIndex:values.length})});
    for (const request of requests) {
      if (!open()) return {kind:'unavailable',reason:'closed'};
      const key = JSON.stringify(request);
      let value = cache.get(key);
      if (value === undefined) {
        if (live) {
          const item = decode(evidenceFetchArgs,request);
          value = item.kind === 'rejected' ? invalidInput(item.reason) :
            JSON.parse(evidenceFetchReply(fetchEvidence(item.value),requestId,request).content[0].text);
        } else {
          const item = decode(contextBatchItem,request);
          value = item.kind === 'rejected' ? invalidInput(item.reason) :
            sourceOperationId!==undefined&&!contextAccess?.recheckSharedRead ? {kind:'unavailable',reason:'denied'} :
            JSON.parse(toolReply(await fetchContext({...item.value,sourceOperationId}),requestId).content[0].text);
        }
      }
      if (!open()||(object(value)?.kind==='unavailable'&&object(value)?.reason==='closed')) return {kind:'unavailable',reason:'closed'};
      if (!fittingToolReply(page([...items,value]),requestId)) {
        if (items.length) break;
        // A single fetch may fit without the batch wrapper. Do not silently
        // change its representation or loop on a zero-progress continuation.
        value = {kind:'unavailable',reason:'budget'};
        if (!fittingToolReply(page([value]),requestId)) return value;
      }
      items.push(value);
      if (sourceOperationId === undefined && object(value)?.kind !== 'unavailable') cache.set(key,value);
    }
    return page(items);
  }

  /** Recheck buffered explicit-source results at the synchronous wire boundary,
   * including redelivery of an in-flight call. Never reread payloads or cache grants.
   * @param {unknown} reply @param {unknown} args @param {string|number} requestId */
  function guardHistoricalBatch(reply,args,requestId){
    const parsed=decode(contextBatchArgs,args);
    if(parsed.kind!=='accepted'||parsed.value.sourceOperationId===undefined)return reply;
    const source=parsed.value.sourceOperationId;
    const content=object(reply)?.content;
    if(!Array.isArray(content)||typeof content[0]?.text!=='string')return reply;
    const page=object(JSON.parse(content[0].text));
    if(page?.kind!=='available'||!Array.isArray(page.items))return reply;
    const items=page.items.slice();
    let changed=false;
    for(let i=0;i<items.length;i++){
      const item=decode(contextBatchItem,parsed.value.requests[i]);
      if(item.kind!=='accepted')continue;
      let access;
      try{access=contextAccess?.recheckSharedRead?.(item.value.ref,source)??'denied';}
      catch{access='denied';}
      if(access==='closed')return toolReply({kind:'unavailable',reason:'closed'},requestId);
      if(access!=='allowed'&&object(items[i])?.reason!=='denied'){
        items[i]={kind:'unavailable',reason:'denied'};changed=true;
      }
    }
    if(!changed)return reply;
    // A replacement may be a few bytes larger than an unavailable result.
    // Preserve the represented prefix and the exact aggregate envelope limit.
    while(items.length){
      const bounded=fittingToolReply({kind:'available',items,processed:items.length,
        ...(items.length<parsed.value.requests.length&&{nextIndex:items.length})},requestId);
      if(bounded)return bounded;
      items.pop();
    }
    return toolReply({kind:'unavailable',reason:'budget'},requestId);
  }

  /** @param {string} name @param {unknown} args @param {string|number} [requestId] */
  async function callTool(name, args, requestId = 0) {
    if (closed || signal.aborted) return { kind: 'unavailable', reason: 'closed' };
    // Controller submission is a separate bounded control plane, never one
    // of the ordinary concurrent native tool slots.
    if (name === decisionToolName && pendingDecision) return pendingDecision.register(args);
    active++;
    try {
      if (name === contextListToolName && contextAccess) {
        const parsed = decode(listArgs, args);
        return parsed.kind === 'accepted' ? contextAccess.list(parsed.value.cursor,parsed.value.query) : invalidInput(parsed.reason);
      }
      if (name === contextFetchToolName && contextAccess) {
        const parsed = decode(fetchArgs, args);
        if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
        return await fetchContext(parsed.value);
      }
      if (name === evidenceListToolName && evidenceAccess) {
        const parsed = decode(evidenceListArgs, args);
        if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
        const {cursor,nativeToolCallId,query} = parsed.value;
        return evidenceAccess.list(cursor,nativeToolCallId === undefined&&query===undefined ? undefined : {
          nativeToolCallId,invocationScoped:nativeToolCallIdsScoped,
        },query);
      }
      if (name === evidenceFetchToolName && evidenceAccess) {
        const parsed = decode(evidenceFetchArgs, args);
        if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
        return fetchEvidence(parsed.value);
      }
      if (name === contextBatchToolName && contextAccess) return await fetchMany(false,args,requestId);
      if (name === evidenceBatchToolName && evidenceAccess) return await fetchMany(true,args,requestId);
      if(name===publicationToolName&&publishFindings)return await publishFindings(args);
      return externalTools ? await externalTools.call(name, args) : { kind: 'unavailable', reason: 'missing' };
    } finally {
      active--;
    }
  }

  /** @param {IncomingMessage} request @param {ServerResponse} response */
  async function respond(request, response) {
    if (request.url !== path) { response.writeHead(404).end(); return; }
    const host = '127.0.0.1:' + port;
    if (request.headers.host !== host || (request.headers.origin !== undefined && request.headers.origin !== 'http://' + host)) {
      response.writeHead(403).end();
      return;
    }
    if (request.method !== 'POST') { response.writeHead(405, { Allow: 'POST' }).end(); return; }
    if (closed || signal.aborted) { response.writeHead(410).end(); return; }
    const protocol = request.headers['mcp-protocol-version'];
    if ((typeof protocol === 'string' && !versions.has(protocol)) ||
        request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      response.writeHead(400).end();
      return;
    }
    if (Number(request.headers['content-length']) > (pendingDecision ? maxDecisionRequestBytes : maxRequestBytes)) {
      response.writeHead(413, { Connection: 'close' }).end();
      return;
    }
    const payload = await readRequest(request, pendingDecision ? maxDecisionRequestBytes : maxRequestBytes);
    const message = payload?.message;
    if (payload && payload.bytes > (pendingDecision ? maxDecisionRequestBytes : maxRequestBytes)) {
      response.writeHead(413, {Connection:'close'}).end();
      return;
    }
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      response.writeHead(400, { Connection: 'close' }).end();
      return;
    }
    if (payload.bytes > maxRequestBytes && !(pendingDecision && message.method === 'tools/call' &&
        object(message.params)?.name === decisionToolName)) { response.writeHead(413).end(); return; }
    if (message.id === undefined) { response.writeHead(202).end(); return; }
    if ((typeof message.id !== 'string' && typeof message.id !== 'number') ||
        (typeof message.id === 'number' && !Number.isFinite(message.id))) {
      response.writeHead(400).end();
      return;
    }
    const requestId = message.id;
    const params = object(message.params);
    /** @type {unknown} */
    let result;
    /** @type {{code: number, message: string} | undefined} */
    let error;
    switch (message.method) {
      case 'initialize':
        result = { protocolVersion: typeof params?.protocolVersion === 'string' && versions.has(params.protocolVersion)
          ? params.protocolVersion : '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: bridgeName, version: '1.0.0' } };
        break;
      case 'ping': result = {}; break;
      case 'tools/list': {
        // Preserve the pre-C18N front-page ordering for existing context and
        // external tools. Keep control discoverable near the front; new optional
        // evidence tools follow, without shadowing or hiding old tool IDs.
        /** @type {{name:string|undefined,description:string,inputSchema:Record<string,unknown>,annotations?:{readOnlyHint:boolean,destructiveHint?:boolean,openWorldHint?:boolean}}[]} */
        const tools = [
          ...(contextAccess ? [{...listTool,name:contextListToolName},{...fetchTool,name:contextFetchToolName}] : []),
          ...(pendingDecision ? [{...decisionTool,name:decisionToolName}] : []),
          ...listedExternalTools.map(({ id, description, inputSchema, effect }) =>
            ({ name: id, description, inputSchema, annotations: { readOnlyHint: effect === 'read' } })),
          ...(evidenceAccess ? [{...evidenceListTool,name:evidenceListToolName},
            {...evidenceFetchTool,name:evidenceFetchToolName}] : []),
        ];
        const originalCount = tools.length;
        if (contextBatchToolName) tools.push({...contextBatchTool,name:contextBatchToolName});
        if (evidenceBatchToolName) tools.push({...evidenceBatchTool,name:evidenceBatchToolName});
        if(publicationToolName)tools.push({...publicationTool,name:publicationToolName,annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
        const cursor = params?.cursor === undefined ? 0 :
          typeof params.cursor === 'string' && /^[0-9]+$/.test(params.cursor) ? Number(params.cursor) : -1;
        if (cursor < 0 || cursor > tools.length) { error = { code: -32602, message: 'Invalid cursor' }; break; }
        // Append optional discovery on a separate page so existing tool
        // order and page composition are preserved.
        const end = Math.min(cursor + 4,cursor < originalCount ? originalCount : tools.length);
        const page = { tools: tools.slice(cursor, end), ...(end < tools.length && { nextCursor: String(end) }) };
        // Do not turn a formerly deliverable page into 413 because optional
        // C22 descriptions share its envelope with arbitrary external tools.
        if (Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,result:page})) > maxResponseBytes) {
          page.tools = page.tools.map(tool => {
            const description = tool.name === decisionToolName ? decisionShortDescription :
              tool.name === contextFetchToolName ? fetchShortDescription :
                tool.name === evidenceFetchToolName ? evidenceFetchShortDescription :
                  tool.name === evidenceListToolName ? evidenceListShortDescription : undefined;
            return description === undefined ? tool : {...tool,description};
          });
        }
        // Optional discovery hints must never reduce baseline tool-description
        // availability, including a page sharing the budget with external tools.
        // A newly required continuation cursor must not hide a previously
        // deliverable tool. Shorten the page, never the external schema.
        while (page.tools.length > 1 && Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,result:page})) > maxResponseBytes) {
          page.tools.pop();
          page.nextCursor = String(cursor + page.tools.length);
        }
        const isScopedRead = (/** @type {string | undefined} */ name) =>
          name === contextListToolName || name === contextFetchToolName ||
          name === evidenceListToolName || name === evidenceFetchToolName ||
          name === contextBatchToolName || name === evidenceBatchToolName;
        if (page.tools.some(tool => isScopedRead(tool.name))) {
          const annotated = page.tools.map(tool => isScopedRead(tool.name)
            ? {...tool, annotations: {readOnlyHint:true}} : tool);
          if (Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,
            result:{...page,tools:annotated}})) <= maxResponseBytes) page.tools = annotated;
        }
        // Proposal registration is a local, non-destructive mutation, not
        // execution or admission of its proposed Actions. Keep existing read
        // hints and page membership even when the new optional hints cannot fit.
        if (decisionToolName && page.tools.some(tool => tool.name === decisionToolName)) {
          const annotated = page.tools.map(tool => tool.name === decisionToolName
            ? {...tool, annotations: {readOnlyHint:false,destructiveHint:false,openWorldHint:false}} : tool);
          if (Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,
            result:{...page,tools:annotated}})) <= maxResponseBytes) page.tools = annotated;
        }
        result = page;
        break;
      }
      case 'tools/call': {
        if (typeof params?.name !== 'string') { error = { code: -32602, message: 'Invalid tool name' }; break; }
        const args = params.arguments ?? {};
        const control = params.name === decisionToolName && pendingDecision !== undefined;
        let fingerprint;
        try {
          fingerprint = createHash('sha256').update(JSON.stringify([params.name, args])).digest('hex');
        } catch (cause) {
          // The complete request is already parsed and attributable. Failed
          // serialization does not erase a known explicit replacement.
          // No digest means no established request-ID equivalence.
          if (!control) throw cause;
          pendingDecision.observeRejectedReplacement(args,'serialization_failed');
          error = {code:-32603,message:'Request fingerprint serialization failed'};
          break;
        }
        const previousControl = controlCalls.get(requestId);
        const previousOrdinary = calls.get(requestId);
        if ((previousControl && (!control || previousControl.fingerprint !== fingerprint)) ||
            (previousOrdinary && (control || previousOrdinary.fingerprint !== fingerprint))) {
          // A reliably known explicit replacement on a reused control id
          // must not resurrect a prior proposal. Ordinary active conflicts
          // are technical protocol errors, not effect-based classifications.
          if (control) pendingDecision?.observeRejectedReplacement(args);
          error = { code: -32602, message: 'Request id already used' };
          break;
        }
        if (control) {
          let call = previousControl;
          if (!call) {
            if (decisionCalls >= maxDecisionCalls) {
              result = toolReply(pendingDecision.exceedLimit(),requestId);
              break;
            }
            decisionCalls++;
            call = {fingerprint,response:callTool(params.name,args).then(value=>toolReply(value,requestId,true))};
            controlCalls.set(requestId,call);
          }
          result = await call.response;
        } else {
          let call = previousOrdinary;
          if (!call && active < maxConcurrentCalls) {
            // No completed ordinary result, arguments or Promise is retained.
            // Removal on settlement also covers failed calls and cancellation.
            const entry = {fingerprint,response:Promise.resolve(/** @type {unknown} */ (undefined))};
            const liveFetch = params.name === evidenceFetchToolName;
            entry.response = callTool(params.name,args,requestId).then(value=>liveFetch
              ? evidenceFetchReply(value,requestId,args) : toolReply(value,requestId)).finally(()=>{
              if (calls.get(requestId) === entry) calls.delete(requestId);
            });
            calls.set(requestId,entry);
            call = entry;
          }
          result = call ? await call.response :
            toolReply({kind:'unavailable',reason:'budget'},requestId);
          if(call&&(params.name===contextBatchToolName||params.name===evidenceBatchToolName)){
            if(closed||signal.aborted||!(isActive?.()??true))result=toolReply({kind:'unavailable',reason:'closed'},requestId);
            else if(params.name===contextBatchToolName){
              result=guardHistoricalBatch(result,args,requestId);
              if(closed||signal.aborted||!(isActive?.()??true))result=toolReply({kind:'unavailable',reason:'closed'},requestId);
            }
          }
        }
        break;
      }
      default: error = { code: -32601, message: 'Method not found' };
    }
    const body = JSON.stringify({ jsonrpc: '2.0', id: requestId, ...(error ? { error } : { result }) });
    if (Buffer.byteLength(body) > maxResponseBytes) { response.writeHead(413).end(); return; }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(body);
  }

  const server = createServer({ requestTimeout: 5_000, headersTimeout: 5_000, keepAliveTimeout: 1000 }, (request, response) => {
    void respond(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500).end();
      else response.destroy();
    });
  });
  server.maxConnections = 16;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(undefined);
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('MCP bridge has no TCP address');
  }
  const { port } = address;
  return {
    url: 'http://127.0.0.1:' + port + path,
    hasExternalTools: externalNames.size > 0,
    decisionToolName,contextListToolName,contextFetchToolName,evidenceListToolName,evidenceFetchToolName,contextBatchToolName,evidenceBatchToolName,publicationToolName,
    finalizeDecision: pendingDecision ? () => pendingDecision.finalize() : undefined,
    close() {
      if (closed) return;
      closed = true;
      pendingDecision?.close();
      server.close();
      server.closeAllConnections();
      calls.clear();
      controlCalls.clear();
    },
  };
}
}},required:['revision','index'],additionalProperties:false}]},query:historyDirectoryQuerySchema},additionalProperties:false},
};
const decisionShortDescription = 'Register a ControllerIntent proposal; replaces must identify a registered ref in this invocation. Receipt is not admission or native turn completion; finalAssessment.answer need not be repeated.';
const decisionTool = {
  name: 'submit_decision',
  // Annotation only: no new nested constraints that could suppress delivery
  // of malformed replacements before the existing registration boundary.
  description: decisionShortDescription + ' registered:true is a registration fact, not guaranteed replacement eligibility; registered:false means not registered; if absent, no registration fact is provided. Native work may continue.\n' + controllerIntentInputDescription,
  inputSchema: { type:'object', properties:{ intent:{}, replaces:{type:'string'} }, required:['intent'], additionalProperties:false },
};
const fetchShortDescription = 'Fetch a visible historical record by string ref or current-operation position. Another operation requires a string ref and trusted sharing permission. offset reads bounded base64 chunks of saved UTF-8/JSON or binary data; nextOffset locates more. A complete chunk or exhaustion does not restore missing source data.';
const fetchTool = {
  name: 'context_fetch', description: fetchShortDescription + ' sourceOperationId defaults to the current operation; an explicit current ID also accepts positional refs. Source completeness and truncation remain as recorded; maxBytes limits a range response only when offset is supplied.',
  inputSchema: { type: 'object', properties: {
    ref: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'object',
      properties: { revision: countSchema, index: countSchema }, required: ['revision', 'index'], additionalProperties: false }] },
    sourceOperationId: { type: 'string', minLength: 1 },
    offset: countSchema,
    maxBytes: countSchema,
  }, required: ['ref'], additionalProperties: false },
};

const evidenceListShortDescription = 'Optional accepted current-invocation observations. total is all accepted records at request time; cursor/index are absolute positions (default 0, tail starts latest 12). pass resumeCursor as cursor to read later, even after an empty/exhausted page; nextCursor signals unexamined positions within total. Rows include canonical refs or explicit budget gaps. nativeToolCallId exact filter requires scoped native identity and numeric cursor; absence of matches is not absence of native calls. Capture completeness is not tool success.';
const evidenceListTool = {
  name:'evidence_list',
  description:evidenceListShortDescription + '\nIdentity: canonical ref identifies a record, not proof; source/provenance attribute the report. Native title/kind are provider-reported; inheritedFields marks earlier same-call values.\nAvailability: completeness describes capture, not tool success. hasCapturedValue, if present, indicates a stored value, not guaranteed fetch access. native.omittedFields marks capture-metadata omissions; omittedMetadataFields marks projection omissions. Positional unavailable entries are budget gaps, not tool failures.'+directoryQueryDescription,
  inputSchema:{type:'object',properties:{cursor:{anyOf:[countSchema,{type:'string',enum:['tail']},{type:'object',
    properties:{start:countSchema,total:countSchema,index:countSchema,queryKey:queryKeySchema},
    required:['start','total','index','queryKey'],additionalProperties:false}]},nativeToolCallId:{type:'string',minLength:1},query:liveDirectoryQuerySchema},additionalProperties:false},
};
const evidenceFetchShortDescription = 'Read an accepted current-invocation observation by canonical ref or {index} (live position, not a durable citation). Default: kind:value with exact saved value if deliverable, otherwise first chunk. Explicit value never falls back and forbids offset/maxBytes. representation:chunk or offset/maxBytes reads kind:chunk saved byte ranges (offset defaults to 0). Chunk fields: base64, format (utf8/json), offset, totalBytes, nextOffset (byte offset for the next chunk). Missing ref, unavailable payload, closed scope and budget are access outcomes, not capture completeness or tool status. Full value or exhausted bytes do not establish full source capture or durable commit.';
const evidenceFetchTool = {
  name:'evidence_fetch',
  description:evidenceFetchShortDescription + ' Optional maxBytes limits saved bytes in a chunk; maxBytes alone reads from offset 0.',
  inputSchema:{type:'object',properties:{ref:{anyOf:[{type:'string',minLength:1},{type:'object',properties:{index:countSchema},required:['index'],additionalProperties:false}]},representation:{type:'string',enum:['value','chunk']},offset:countSchema,maxBytes:countSchema},required:['ref'],additionalProperties:false},
};

// Separate optional tools retain the exact single-fetch schemas and contracts.
const batchDescription = 'Read 1–32 independently selected records in request order. Each item uses the single-fetch arguments and result shape. items is the represented prefix; processed is its length; nextIndex identifies the undelivered suffix (submit it separately); at most one undelivered record may already have been read for sizing. A first item too large for the batch is an explicit budget outcome. No implicit follow-up reads.';
const contextBatchTool = {
  name:'context_fetch_many', description:batchDescription + ' Historical scope: one optional sourceOperationId for the whole batch. Use ref and optional offset/maxBytes for each request.',
  inputSchema:{type:'object',properties:{requests:{type:'array',minItems:1,maxItems:maxBatchItems,items:{
    type:'object',properties:{ref:fetchTool.inputSchema.properties.ref,offset:countSchema,maxBytes:countSchema},
    required:['ref'],additionalProperties:false}},sourceOperationId:fetchTool.inputSchema.properties.sourceOperationId},
    required:['requests'],additionalProperties:false},
};
const evidenceBatchTool = {
  name:'evidence_fetch_many', description:batchDescription + ' Current invocation only. Use ref, optional representation, offset and maxBytes as in evidence_fetch; explicit value never falls back to chunks.',
  inputSchema:{type:'object',properties:{requests:{type:'array',minItems:1,maxItems:maxBatchItems,items:evidenceFetchTool.inputSchema}},
    required:['requests'],additionalProperties:false},
};

const publicationTool={
  name:'publish_findings',description:'Save useful working knowledge as it emerges. Use publication to retain intermediate discoveries, conclusions and hypotheses for further research, verification or authorized exchange. Committed notes survive interruption independently of later results and can be retrieved within scope; continue work in this Invocation. Model-authored claims, not verified facts; author is bound to this profile. New findingId "note-1" yields ref "finding:note-1". Use subject, claim, supports (recorded refs), uncertainties and supersedes. committed/previously_committed acknowledge notes and necessary accepted supports; uncertain is not an ACK. Exact retry reuses IDs and content; retrieval follows scope.',
  inputSchema:{type:'object',properties:{findings:{type:'array',minItems:1,maxItems:32,items:{type:'object',properties:{
    findingId:{type:'string'},subject:{type:'string'},claim:{type:'string'},supports:{type:'array',items:{type:'string'}},
    uncertainties:{type:'array',items:{type:'string'}},supersedes:{type:'string'},author:{type:'string'}},
    required:['findingId','subject','claim'],additionalProperties:false}}},required:['findings'],additionalProperties:false},
};

/** @param {boolean} enabled
 *  @param {{contextListToolName?:string,contextFetchToolName?:string,evidenceListToolName?:string,evidenceFetchToolName?:string,contextBatchToolName?:string,evidenceBatchToolName?:string,publicationToolName?:string}} [names]
 *  @param {Invocation['kind']} [kind] */
export function retrievalDetail(enabled, names = {}, kind = 'controller') {
  const list = names.contextListToolName ?? 'context_list';
  const fetch = names.contextFetchToolName ?? 'context_fetch';
  const context = enabled
    ? 'Optional MCP ' + list + ' and ' + fetch + ' retrieve scoped historical records when useful: locate relevant saved refs and read selected records when their contents are needed.' +
      (kind === 'delegate' ? ' Report material unavailable evidence explicitly.' : '')
    : kind === 'controller'
      ? 'Context retrieval is unavailable in this transport via MCP. Optional nextController.contextRequest can still select saved refs, positions, byte offsets or directory cursors (copy nextCursor exactly; local views cannot transfer; 0 starts a fresh traversal) for a subsequent Controller turn without MCP; report material missing evidence when relevant.'
      : 'Historical context retrieval via MCP is unavailable in this transport. Supplied context retains its original scope and completeness.';
  return context + (names.evidenceListToolName && names.evidenceFetchToolName
    ? '\nCurrent-invocation MCP ' + names.evidenceListToolName + ' and ' + names.evidenceFetchToolName +
      ' locate relevant accepted observations and canonical refs, and retrieve selected recorded results when needed. Use known refs directly. Live observations are not durable until committed.'
    : '') + (names.contextBatchToolName ? '\n' + names.contextBatchToolName + ' retrieves several chosen historical records in one bounded call to reduce separate calls.' : '') +
    (names.evidenceBatchToolName ? '\n' + names.evidenceBatchToolName + ' retrieves several chosen current observations in one bounded call to reduce separate calls.' : '') +
    (names.publicationToolName ? '\n' + names.publicationToolName + ': preserve useful discoveries as working notes while your investigation continues, without ending this Invocation.' : '');
}

/** @param {unknown} value @returns {Record<string, unknown> | undefined} */
function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? /** @type {Record<string, unknown>} */ (value) : undefined;
}

/**
 * Return a bounded, model-visible MCP reply. Only in-flight ordinary requests
 * and bounded control receipts are retained for request-ID correlation.
 * Never retain an arbitrary completed ToolPort payload beyond settlement.
 * @param {unknown} value @param {string | number} requestId @param {boolean} [control]
 */
function toolReply(value, requestId, control = false) {
  const full = fittingToolReply(value,requestId);
  if (full) return full;
  // The tool has already run. Limit the MCP representation, not its
  // receipt or execution status. A missing output is a delivery error,
  // not evidence of a no-effect pre-dispatch refusal.
  const tool = object(value);
  // A very large control request ID can consume nearly the entire envelope.
  // New receipt annotations must not replace a previously deliverable cause.
  // Only our own control receipts are eligible; external payloads are untouched.
  if (control && tool && Object.hasOwn(tool,'registered')) {
    const {registered: _registered, selectedProposalRef, reason, ...rest} = tool;
    if (selectedProposalRef !== undefined) {
      const {selectedProposalRef: _selected, ...primary} = tool;
      return toolReply(primary, requestId, true);
    }
    const detail = object(reason);
    if (detail && (Object.hasOwn(detail,'allowedFields') || Object.hasOwn(detail,'hint'))) {
      const {allowedFields: _fields, hint: _hint, ...primary} = detail;
      return toolReply({...tool, reason:primary}, requestId, true);
    }
    return toolReply({...rest, ...(reason !== undefined && {reason})}, requestId);
  }
  const limited = tool && typeof tool.status === 'string' && toolStatuses.has(tool.status) &&
      typeof tool.effect === 'string' && toolEffects.has(tool.effect)
    ? { status: tool.status, effect: tool.effect,
        ...(typeof tool.callId === 'string' ? { callId: tool.callId } : {}),
        ...(typeof tool.ref === 'string' ? { ref: tool.ref } : {}),
        outputUnavailableReason: 'budget' }
    : { kind: 'unavailable', reason: 'budget',
        effect: tool && typeof tool.effect === 'string' && toolEffects.has(tool.effect) ? tool.effect : 'unknown',
        ...(typeof tool?.callId === 'string' ? { callId: tool.callId } : {}),
        ...(typeof tool?.ref === 'string' ? { ref: tool.ref } : {}) };
  return { content: [{ type: 'text', text: JSON.stringify(limited) }], isError: true };
}

/** The same JSON text and actual JSON-RPC envelope used by respond().
 * @param {unknown} value @param {string|number} requestId
 */
function fittingToolReply(value,requestId) {
  const text = JSON.stringify(value);
  const result = {content:[{type:'text',text}],...(object(value)?.kind === 'rejected' && {isError:true})};
  return Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,result})) <= maxResponseBytes ? result : undefined;
}

/** Render only our own live fetch, without reacquiring a record or retrying external work.
 * @param {unknown} value @param {string|number} requestId @param {unknown} args
 */
function evidenceFetchReply(value,requestId,args) {
  if (object(value)?.kind !== 'value') return toolReply(value,requestId);
  const full = fittingToolReply(value,requestId);
  if (full) return full;
  const budget = {kind:'unavailable',reason:'budget'};
  if (object(args)?.representation === 'value') return toolReply(budget,requestId);
  const chunk = liveEvidenceChunk(/** @type {import('../core/ports.js').LiveEvidenceValue} */ (value),{offset:0});
  if (chunk.kind !== 'chunk') return toolReply(chunk,requestId);
  const complete = fittingToolReply(chunk,requestId);
  if (complete) return complete;
  // If the actual envelope cannot carry the normal first chunk, shrink only
  // its already encoded prefix; never repeatedly serialize the captured value.
  const bytes = Buffer.from(chunk.base64,'base64');
  for (let size = Math.floor(bytes.length/2);size>0;size=Math.floor(size/2)) {
    const smaller = {...chunk,base64:bytes.subarray(0,size).toString('base64'),nextOffset:size};
    const reply = fittingToolReply(smaller,requestId);
    if (reply) return reply;
  }
  return toolReply(budget,requestId);
}

/** @param {IncomingMessage} request @param {number} limit */
async function readRequest(request, limit) {
  let total = 0;
  /** @type {Buffer[]} */
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > limit) return {message:undefined,bytes:total};
    chunks.push(chunk);
  }
  try { return { message: object(JSON.parse(Buffer.concat(chunks).toString('utf8'))), bytes: total }; }
  catch { return undefined; }
}

/**
 * Stateless Streamable HTTP endpoint for one invocation. It binds only loopback,
 * uses an unguessable attempt URL and exposes only the supplied live ports.
 * @param {Pick<Invocation, 'contextAccess' | 'evidenceAccess' | 'publishFindings' | 'preflightIntent' | 'externalTools' | 'signal' | 'controllerDelivery' | 'isActive'> & {attemptId?: string,nativeToolCallIdsScoped?:true}} invocation
 */
export async function startMcpBridge({ contextAccess, evidenceAccess, publishFindings, preflightIntent, externalTools, signal, attemptId, controllerDelivery, isActive, nativeToolCallIdsScoped }) {
  signal.throwIfAborted();
  const path = '/' + randomUUID();
  let closed = false;
  const pendingDecision = controllerDelivery === 'intent_mcp' && attemptId
    ? createPendingControllerDecisions({ signal, attemptId, isActive, preflight:preflightIntent }) : undefined;
  // External tools share the MCP namespace. Use an unambiguous name for
  // the built-in control tool rather than silently shadowing any configured
  // external tool (including submit_decision itself).
  const listedExternalTools = externalTools?.list() ?? [];
  const externalNames = new Set(listedExternalTools.map(item => item.id));
  const reservedNames = new Set(externalNames);
  /** @param {string} name */
  function builtinName(name) {
    if (!reservedNames.has(name)) {
      reservedNames.add(name);
      return name;
    }
    const prefix = 'role_orchestrator_' + name;
    for (let i=0;;i++) {
      const candidate = i === 0 ? prefix : prefix + '_' + i;
      if (!reservedNames.has(candidate)) {
        reservedNames.add(candidate);
        return candidate;
      }
    }
  }
  const decisionToolName = pendingDecision ? builtinName(decisionTool.name) : undefined;
  const contextListToolName = contextAccess ? builtinName(listTool.name) : undefined;
  const contextFetchToolName = contextAccess ? builtinName(fetchTool.name) : undefined;
  const evidenceListToolName = evidenceAccess ? builtinName(evidenceListTool.name) : undefined;
  const evidenceFetchToolName = evidenceAccess ? builtinName(evidenceFetchTool.name) : undefined;
  const contextBatchToolName = contextAccess ? builtinName(contextBatchTool.name) : undefined;
  const evidenceBatchToolName = evidenceAccess ? builtinName(evidenceBatchTool.name) : undefined;
  const publicationToolName=publishFindings?builtinName(publicationTool.name):undefined;
  let decisionCalls = 0;
  // Ordinary correlation exists only while a call is in flight. A completed
  // request id may be delivered again and run anew: no transport exactly-once.
  /** @type {Map<string | number, {fingerprint: string, response: Promise<unknown>}>} */
  const calls = new Map();
  // Control submissions have stronger invocation-local request-id identity.
  // Store only a content digest and a bounded receipt, not full request args.
  /** @type {Map<string | number, {fingerprint: string, response: Promise<unknown>}>} */
  const controlCalls = new Map();
  let active = 0;

  /** @param {import('../core/decode.js').FieldError} reason */
  function invalidInput(reason) {
    return {kind:'unavailable', reason:'invalid_input', diagnostic:boundedFieldError(reason)};
  }

  /** @param {ReturnType<typeof fetchArgs>} value */
  async function fetchContext(value) {
    if (!contextAccess) return {kind:'unavailable',reason:'missing'};
    const {ref,sourceOperationId,offset,maxBytes} = value;
    const transportLimit = Math.floor(maxResponseBytes / 2);
    const result = await contextAccess.fetch(ref, sourceOperationId,
      offset === undefined ? undefined : {offset,maxBytes:Math.min(transportLimit,maxBytes ?? transportLimit)});
    if (result.kind !== 'available' || !result.bytes) return result;
    if (result.bytes.byteLength > transportLimit) return {kind:'unavailable',reason:'budget'};
    const {bytes,...details} = result;
    return {...details,base64:Buffer.from(bytes).toString('base64')};
  }

  /** @param {ReturnType<typeof evidenceFetchArgs>} value */
  function fetchEvidence(value) {
    if (!evidenceAccess) return {kind:'unavailable',reason:'missing'};
    const {ref,representation,offset,maxBytes} = value;
    return evidenceAccess.fetch(ref,representation === 'chunk' || offset !== undefined || maxBytes !== undefined
      ? {offset:offset ?? 0,maxBytes} : undefined);
  }

  /** Sequential reads, at most one not-yet-represented record. Only reuse
   * identical successful local reads; shared authority is checked per read.
   * @param {boolean} live @param {unknown} args @param {string|number} requestId
   */
  async function fetchMany(live,args,requestId) {
    const parsed = live ? decode(evidenceBatchArgs,args) : decode(contextBatchArgs,args);
    if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
    const {requests} = parsed.value;
    const sourceOperationId = 'sourceOperationId' in parsed.value && typeof parsed.value.sourceOperationId === 'string'
      ? parsed.value.sourceOperationId : undefined;
    const open = () => !closed && !signal.aborted && (isActive?.() ?? true);
    /** @type {unknown[]} */
    const items = [];
    /** @type {Map<string,unknown>} */
    const cache = new Map();
    const page = (/** @type {unknown[]} */ values) => ({kind:'available',items:values,processed:values.length,
      ...(values.length < requests.length && {nextIndex:values.length})});
    for (const request of requests) {
      if (!open()) return {kind:'unavailable',reason:'closed'};
      const key = JSON.stringify(request);
      let value = cache.get(key);
      if (value === undefined) {
        if (live) {
          const item = decode(evidenceFetchArgs,request);
          value = item.kind === 'rejected' ? invalidInput(item.reason) :
            JSON.parse(evidenceFetchReply(fetchEvidence(item.value),requestId,request).content[0].text);
        } else {
          const item = decode(contextBatchItem,request);
          value = item.kind === 'rejected' ? invalidInput(item.reason) :
            sourceOperationId!==undefined&&!contextAccess?.recheckSharedRead ? {kind:'unavailable',reason:'denied'} :
            JSON.parse(toolReply(await fetchContext({...item.value,sourceOperationId}),requestId).content[0].text);
        }
      }
      if (!open()||(object(value)?.kind==='unavailable'&&object(value)?.reason==='closed')) return {kind:'unavailable',reason:'closed'};
      if (!fittingToolReply(page([...items,value]),requestId)) {
        if (items.length) break;
        // A single fetch may fit without the batch wrapper. Do not silently
        // change its representation or loop on a zero-progress continuation.
        value = {kind:'unavailable',reason:'budget'};
        if (!fittingToolReply(page([value]),requestId)) return value;
      }
      items.push(value);
      if (sourceOperationId === undefined && object(value)?.kind !== 'unavailable') cache.set(key,value);
    }
    return page(items);
  }

  /** Recheck buffered explicit-source results at the synchronous wire boundary,
   * including redelivery of an in-flight call. Never reread payloads or cache grants.
   * @param {unknown} reply @param {unknown} args @param {string|number} requestId */
  function guardHistoricalBatch(reply,args,requestId){
    const parsed=decode(contextBatchArgs,args);
    if(parsed.kind!=='accepted'||parsed.value.sourceOperationId===undefined)return reply;
    const source=parsed.value.sourceOperationId;
    const content=object(reply)?.content;
    if(!Array.isArray(content)||typeof content[0]?.text!=='string')return reply;
    const page=object(JSON.parse(content[0].text));
    if(page?.kind!=='available'||!Array.isArray(page.items))return reply;
    const items=page.items.slice();
    let changed=false;
    for(let i=0;i<items.length;i++){
      const item=decode(contextBatchItem,parsed.value.requests[i]);
      if(item.kind!=='accepted')continue;
      let access;
      try{access=contextAccess?.recheckSharedRead?.(item.value.ref,source)??'denied';}
      catch{access='denied';}
      if(access==='closed')return toolReply({kind:'unavailable',reason:'closed'},requestId);
      if(access!=='allowed'&&object(items[i])?.reason!=='denied'){
        items[i]={kind:'unavailable',reason:'denied'};changed=true;
      }
    }
    if(!changed)return reply;
    // A replacement may be a few bytes larger than an unavailable result.
    // Preserve the represented prefix and the exact aggregate envelope limit.
    while(items.length){
      const bounded=fittingToolReply({kind:'available',items,processed:items.length,
        ...(items.length<parsed.value.requests.length&&{nextIndex:items.length})},requestId);
      if(bounded)return bounded;
      items.pop();
    }
    return toolReply({kind:'unavailable',reason:'budget'},requestId);
  }

  /** @param {string} name @param {unknown} args @param {string|number} [requestId] */
  async function callTool(name, args, requestId = 0) {
    if (closed || signal.aborted) return { kind: 'unavailable', reason: 'closed' };
    // Controller submission is a separate bounded control plane, never one
    // of the ordinary concurrent native tool slots.
    if (name === decisionToolName && pendingDecision) return pendingDecision.register(args);
    active++;
    try {
      if (name === contextListToolName && contextAccess) {
        const parsed = decode(listArgs, args);
        return parsed.kind === 'accepted' ? contextAccess.list(parsed.value.cursor,parsed.value.query) : invalidInput(parsed.reason);
      }
      if (name === contextFetchToolName && contextAccess) {
        const parsed = decode(fetchArgs, args);
        if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
        return await fetchContext(parsed.value);
      }
      if (name === evidenceListToolName && evidenceAccess) {
        const parsed = decode(evidenceListArgs, args);
        if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
        const {cursor,nativeToolCallId,query} = parsed.value;
        return evidenceAccess.list(cursor,nativeToolCallId === undefined&&query===undefined ? undefined : {
          nativeToolCallId,invocationScoped:nativeToolCallIdsScoped,
        },query);
      }
      if (name === evidenceFetchToolName && evidenceAccess) {
        const parsed = decode(evidenceFetchArgs, args);
        if (parsed.kind === 'rejected') return invalidInput(parsed.reason);
        return fetchEvidence(parsed.value);
      }
      if (name === contextBatchToolName && contextAccess) return await fetchMany(false,args,requestId);
      if (name === evidenceBatchToolName && evidenceAccess) return await fetchMany(true,args,requestId);
      if(name===publicationToolName&&publishFindings)return await publishFindings(args);
      return externalTools ? await externalTools.call(name, args) : { kind: 'unavailable', reason: 'missing' };
    } finally {
      active--;
    }
  }

  /** @param {IncomingMessage} request @param {ServerResponse} response */
  async function respond(request, response) {
    if (request.url !== path) { response.writeHead(404).end(); return; }
    const host = '127.0.0.1:' + port;
    if (request.headers.host !== host || (request.headers.origin !== undefined && request.headers.origin !== 'http://' + host)) {
      response.writeHead(403).end();
      return;
    }
    if (request.method !== 'POST') { response.writeHead(405, { Allow: 'POST' }).end(); return; }
    if (closed || signal.aborted) { response.writeHead(410).end(); return; }
    const protocol = request.headers['mcp-protocol-version'];
    if ((typeof protocol === 'string' && !versions.has(protocol)) ||
        request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      response.writeHead(400).end();
      return;
    }
    if (Number(request.headers['content-length']) > (pendingDecision ? maxDecisionRequestBytes : maxRequestBytes)) {
      response.writeHead(413, { Connection: 'close' }).end();
      return;
    }
    const payload = await readRequest(request, pendingDecision ? maxDecisionRequestBytes : maxRequestBytes);
    const message = payload?.message;
    if (payload && payload.bytes > (pendingDecision ? maxDecisionRequestBytes : maxRequestBytes)) {
      response.writeHead(413, {Connection:'close'}).end();
      return;
    }
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      response.writeHead(400, { Connection: 'close' }).end();
      return;
    }
    if (payload.bytes > maxRequestBytes && !(pendingDecision && message.method === 'tools/call' &&
        object(message.params)?.name === decisionToolName)) { response.writeHead(413).end(); return; }
    if (message.id === undefined) { response.writeHead(202).end(); return; }
    if ((typeof message.id !== 'string' && typeof message.id !== 'number') ||
        (typeof message.id === 'number' && !Number.isFinite(message.id))) {
      response.writeHead(400).end();
      return;
    }
    const requestId = message.id;
    const params = object(message.params);
    /** @type {unknown} */
    let result;
    /** @type {{code: number, message: string} | undefined} */
    let error;
    switch (message.method) {
      case 'initialize':
        result = { protocolVersion: typeof params?.protocolVersion === 'string' && versions.has(params.protocolVersion)
          ? params.protocolVersion : '2025-06-18', capabilities: { tools: {} },
        serverInfo: { name: bridgeName, version: '1.0.0' } };
        break;
      case 'ping': result = {}; break;
      case 'tools/list': {
        // Preserve the pre-C18N front-page ordering for existing context and
        // external tools. Keep control discoverable near the front; new optional
        // evidence tools follow, without shadowing or hiding old tool IDs.
        /** @type {{name:string|undefined,description:string,inputSchema:Record<string,unknown>,annotations?:{readOnlyHint:boolean,destructiveHint?:boolean,openWorldHint?:boolean}}[]} */
        const tools = [
          ...(contextAccess ? [{...listTool,name:contextListToolName},{...fetchTool,name:contextFetchToolName}] : []),
          ...(pendingDecision ? [{...decisionTool,name:decisionToolName}] : []),
          ...listedExternalTools.map(({ id, description, inputSchema, effect }) =>
            ({ name: id, description, inputSchema, annotations: { readOnlyHint: effect === 'read' } })),
          ...(evidenceAccess ? [{...evidenceListTool,name:evidenceListToolName},
            {...evidenceFetchTool,name:evidenceFetchToolName}] : []),
        ];
        const originalCount = tools.length;
        if (contextBatchToolName) tools.push({...contextBatchTool,name:contextBatchToolName});
        if (evidenceBatchToolName) tools.push({...evidenceBatchTool,name:evidenceBatchToolName});
        if(publicationToolName)tools.push({...publicationTool,name:publicationToolName,annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}});
        const cursor = params?.cursor === undefined ? 0 :
          typeof params.cursor === 'string' && /^[0-9]+$/.test(params.cursor) ? Number(params.cursor) : -1;
        if (cursor < 0 || cursor > tools.length) { error = { code: -32602, message: 'Invalid cursor' }; break; }
        // Append optional discovery on a separate page so existing tool
        // order and page composition are preserved.
        const end = Math.min(cursor + 4,cursor < originalCount ? originalCount : tools.length);
        const page = { tools: tools.slice(cursor, end), ...(end < tools.length && { nextCursor: String(end) }) };
        // Do not turn a formerly deliverable page into 413 because optional
        // C22 descriptions share its envelope with arbitrary external tools.
        if (Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,result:page})) > maxResponseBytes) {
          page.tools = page.tools.map(tool => {
            const description = tool.name === decisionToolName ? decisionShortDescription :
              tool.name === contextFetchToolName ? fetchShortDescription :
                tool.name === evidenceFetchToolName ? evidenceFetchShortDescription :
                  tool.name === evidenceListToolName ? evidenceListShortDescription : undefined;
            return description === undefined ? tool : {...tool,description};
          });
        }
        // Optional discovery hints must never reduce baseline tool-description
        // availability, including a page sharing the budget with external tools.
        // A newly required continuation cursor must not hide a previously
        // deliverable tool. Shorten the page, never the external schema.
        while (page.tools.length > 1 && Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,result:page})) > maxResponseBytes) {
          page.tools.pop();
          page.nextCursor = String(cursor + page.tools.length);
        }
        const isScopedRead = (/** @type {string | undefined} */ name) =>
          name === contextListToolName || name === contextFetchToolName ||
          name === evidenceListToolName || name === evidenceFetchToolName ||
          name === contextBatchToolName || name === evidenceBatchToolName;
        if (page.tools.some(tool => isScopedRead(tool.name))) {
          const annotated = page.tools.map(tool => isScopedRead(tool.name)
            ? {...tool, annotations: {readOnlyHint:true}} : tool);
          if (Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,
            result:{...page,tools:annotated}})) <= maxResponseBytes) page.tools = annotated;
        }
        // Proposal registration is a local, non-destructive mutation, not
        // execution or admission of its proposed Actions. Keep existing read
        // hints and page membership even when the new optional hints cannot fit.
        if (decisionToolName && page.tools.some(tool => tool.name === decisionToolName)) {
          const annotated = page.tools.map(tool => tool.name === decisionToolName
            ? {...tool, annotations: {readOnlyHint:false,destructiveHint:false,openWorldHint:false}} : tool);
          if (Buffer.byteLength(JSON.stringify({jsonrpc:'2.0',id:requestId,
            result:{...page,tools:annotated}})) <= maxResponseBytes) page.tools = annotated;
        }
        result = page;
        break;
      }
      case 'tools/call': {
        if (typeof params?.name !== 'string') { error = { code: -32602, message: 'Invalid tool name' }; break; }
        const args = params.arguments ?? {};
        const control = params.name === decisionToolName && pendingDecision !== undefined;
        let fingerprint;
        try {
          fingerprint = createHash('sha256').update(JSON.stringify([params.name, args])).digest('hex');
        } catch (cause) {
          // The complete request is already parsed and attributable. Failed
          // serialization does not erase a known explicit replacement.
          // No digest means no established request-ID equivalence.
          if (!control) throw cause;
          pendingDecision.observeRejectedReplacement(args,'serialization_failed');
          error = {code:-32603,message:'Request fingerprint serialization failed'};
          break;
        }
        const previousControl = controlCalls.get(requestId);
        const previousOrdinary = calls.get(requestId);
        if ((previousControl && (!control || previousControl.fingerprint !== fingerprint)) ||
            (previousOrdinary && (control || previousOrdinary.fingerprint !== fingerprint))) {
          // A reliably known explicit replacement on a reused control id
          // must not resurrect a prior proposal. Ordinary active conflicts
          // are technical protocol errors, not effect-based classifications.
          if (control) pendingDecision?.observeRejectedReplacement(args);
          error = { code: -32602, message: 'Request id already used' };
          break;
        }
        if (control) {
          let call = previousControl;
          if (!call) {
            if (decisionCalls >= maxDecisionCalls) {
              result = toolReply(pendingDecision.exceedLimit(),requestId);
              break;
            }
            decisionCalls++;
            call = {fingerprint,response:callTool(params.name,args).then(value=>toolReply(value,requestId,true))};
            controlCalls.set(requestId,call);
          }
          result = await call.response;
        } else {
          let call = previousOrdinary;
          if (!call && active < maxConcurrentCalls) {
            // No completed ordinary result, arguments or Promise is retained.
            // Removal on settlement also covers failed calls and cancellation.
            const entry = {fingerprint,response:Promise.resolve(/** @type {unknown} */ (undefined))};
            const liveFetch = params.name === evidenceFetchToolName;
            entry.response = callTool(params.name,args,requestId).then(value=>liveFetch
              ? evidenceFetchReply(value,requestId,args) : toolReply(value,requestId)).finally(()=>{
              if (calls.get(requestId) === entry) calls.delete(requestId);
            });
            calls.set(requestId,entry);
            call = entry;
          }
          result = call ? await call.response :
            toolReply({kind:'unavailable',reason:'budget'},requestId);
          if(call&&(params.name===contextBatchToolName||params.name===evidenceBatchToolName)){
            if(closed||signal.aborted||!(isActive?.()??true))result=toolReply({kind:'unavailable',reason:'closed'},requestId);
            else if(params.name===contextBatchToolName){
              result=guardHistoricalBatch(result,args,requestId);
              if(closed||signal.aborted||!(isActive?.()??true))result=toolReply({kind:'unavailable',reason:'closed'},requestId);
            }
          }
        }
        break;
      }
      default: error = { code: -32601, message: 'Method not found' };
    }
    const body = JSON.stringify({ jsonrpc: '2.0', id: requestId, ...(error ? { error } : { result }) });
    if (Buffer.byteLength(body) > maxResponseBytes) { response.writeHead(413).end(); return; }
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(body);
  }

  const server = createServer({ requestTimeout: 5_000, headersTimeout: 5_000, keepAliveTimeout: 1000 }, (request, response) => {
    void respond(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500).end();
      else response.destroy();
    });
  });
  server.maxConnections = 16;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(undefined);
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('MCP bridge has no TCP address');
  }
  const { port } = address;
  return {
    url: 'http://127.0.0.1:' + port + path,
    hasExternalTools: externalNames.size > 0,
    decisionToolName,contextListToolName,contextFetchToolName,evidenceListToolName,evidenceFetchToolName,contextBatchToolName,evidenceBatchToolName,publicationToolName,
    finalizeDecision: pendingDecision ? () => pendingDecision.finalize() : undefined,
    close() {
      if (closed) return;
      closed = true;
      pendingDecision?.close();
      server.close();
      server.closeAllConnections();
      calls.clear();
      controlCalls.clear();
    },
  };
}
