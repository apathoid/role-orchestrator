import { coordinationOnly } from './observation-visibility.js';
/** Invocation-local read-only view of accepted observations; no second journal. */
/** @import {Observation} from '../core/observation.js' */
/** @import {LiveEvidencePort, LiveEvidenceUnavailableReason, LiveEvidenceItem, LiveEvidenceValue, LiveEvidenceChunk} from '../core/ports.js' */
import { projectNativeMetadata } from './native-metadata.js';
import { copyAcceptedJson } from './accepted-json.js';
import {inlineRangeView,inlineRangeViews} from './inline-range.js';
import {randomUUID} from 'node:crypto';
import {decode} from '../core/decode.js';
import {liveDirectoryQuery,liveQueryCursor} from '../core/directory-query.js';
import {directoryQueryKey,directoryScanLimit,matchesDirectory,hasCallIdentity,addDirectoryPreviews} from './directory-projection.js';
const pageRecords = 12;
// Exact trusted native identity queries use a larger but finite measured scan window.
// Ordinary structured queries retain the 512-position scan budget.
const exactNativeScanLimit=4096;
const pageBytes = 24 * 1024;
const chunkBytes = 16 * 1024;
const itemBytes = 1536;

// Bound optional metadata *before* serializing it into the model-facing
// directory. All fields are technically reported; nothing is inferred or
// summarized from their contents. An omitted field is named explicitly.
/** @param {string} field @param {unknown} value */
function boundedMetadata(field, value) {
  if (field === 'providerRef') return typeof value === 'string' && value.length <= 1024;
  if (field === 'provenance') {
    const v = /** @type {NonNullable<Observation['provenance']>} */ (value);
    return v.sourceId.length <= 1024;
  }
  if (field === 'reportedContext') {
    const v = /** @type {NonNullable<Observation['reportedContext']>} */ (value);
    return (v?.location?.length ?? 0) <= 1024 && (v?.version?.length ?? 0) <= 1024;
  }
  if (field === 'summary') {
    const v = /** @type {NonNullable<Observation['summary']>} */ (value);
    return v.author.length <= 256 && v.coveredObservationRefs.length <= 16 &&
      v.coveredObservationRefs.every(ref => ref.length <= 256);
  }
  return true;
}

/** @param {Observation} item @param {number} [index] @returns {(LiveEvidenceItem & {index?:number}) | undefined} */
function evidenceMetadata(item,index) {
  /** @type {LiveEvidenceItem & {index?:number}} */
  const entry = {ref:item.ref,source:item.source,completeness:item.completeness,...(item.captureState&&{captureState:item.captureState}),...(index !== undefined && {index})};
  // An extreme canonical ref itself might not fit. Caller returns an
  // explicit positional gap and still advances, never a fabricated ref.
  if (item.ref.length > itemBytes - 160 ||
      Buffer.byteLength(JSON.stringify(entry)) > itemBytes - 160) return undefined;
  /** @type {string[]} */
  const omittedMetadataFields = [];
  for (const field of /** @type {const} */ (['providerRef','provenance','reportedContext','artifact','summary'])) {
    const value = item[field];
    if (value === undefined) continue;
    if (!boundedMetadata(field,value)) {
      omittedMetadataFields.push(field);
      continue;
    }
    // Keep room for the omission marker and the surrounding page envelope.
    const proposed = {...entry,[field]:value};
    if (Buffer.byteLength(JSON.stringify(proposed)) > itemBytes - 160) omittedMetadataFields.push(field);
    else Object.assign(entry, {[field]:value});
  }
  if (omittedMetadataFields.length) entry.omittedMetadataFields = omittedMetadataFields;
  const projected = projectNativeMetadata(entry, item.native, itemBytes);
  // A cheap capture fact, not a fetch/access promise. It is secondary to
  // existing identity, provenance and native metadata and may itself omit.
  const withValue = {...projected,hasCapturedValue:item.value !== undefined};
  // Copy only the bounded projection, not the original potentially large metadata.
  // Its containers have fixed shallow shapes, including native attribution arrays.
  return structuredClone(Buffer.byteLength(JSON.stringify(withValue)) <= itemBytes ? withValue : projected);
}

/** Render bytes from the same captured value, including an implicit transport fallback.
 * @param {LiveEvidenceValue} result @param {{offset:number,maxBytes?:number}} range
 * @param {ReturnType<typeof inlineRangeView>} [source] current accepted source only
 * @returns {LiveEvidenceChunk}
 */
export function liveEvidenceChunk(result,range,source=inlineRangeView(result.value)) {
  // Size and validate before encoding the requested fragment. A transient
  // reader also serves the MCP implicit fallback from its detached value;
  // no second complete source encoding or source reacquisition is needed.
  const {format,totalBytes}=source;
  const offset = range.offset;
  if (offset > totalBytes) return {kind:'unavailable',reason:'invalid_offset'};
  const limit = Math.min(chunkBytes,range.maxBytes ?? chunkBytes);
  if (limit === 0 && offset < totalBytes) return {kind:'unavailable',reason:'budget'};
  const end = Math.min(totalBytes,offset+limit);
  return {kind:'chunk',item:result.item,format,offset,totalBytes,
    base64:source.read(offset,end-offset).toString('base64'),...(end < totalBytes && {nextOffset:end})};
}

/**
 * @param {{observations: readonly Observation[], isActive: () => boolean,scopeId?:string,attemptId?:string,
 *   lifetime?:AbortSignal,positions?:{total:()=>number,at:(index:number)=>Observation|undefined,indexOf:(ref:string)=>number,
 *     onDiscard?:(release:(item:Observation)=>void)=>()=>void}}} scope
 * @returns {LiveEvidencePort}
 */
export function bindLiveEvidenceAccess({observations, isActive,scopeId,attemptId,positions,lifetime}) {
  const ranges=inlineRangeViews(lifetime);
  // Only the owning index can promise timely invalidation on rotation.
  // An untracked mutable source still gets exact slices but no retained reader.
  const unsubscribe=lifetime&&!lifetime.aborted&&positions?.onDiscard?.(ranges.forget);
  if(unsubscribe)lifetime.addEventListener('abort',unsubscribe,{once:true});
  const open=()=>{
    if(!lifetime?.aborted&&isActive())return true;
    ranges.clear();return false;
  };
  /** @param {LiveEvidenceUnavailableReason} reason */
  const unavailable = reason => ({kind: /** @type {const} */ ('unavailable'), reason});
  const at = positions?.at ?? (index => observations[index]);
  const totalPositions = positions?.total ?? (() => observations.length);
  const findPosition = positions?.indexOf ?? (ref => observations.findIndex(item => item.ref === ref));
  // Lazy, bounded Invocation-local cache. Neither ordinary retrieval nor
  // native-ID-only queries build an index or retain duplicate payloads.
  // Missing refs remember the examined append-only prefix so later appends
  // require inspecting only newly accepted observations.
  /** @type {Map<string,{index?:number,scannedThrough:number}>} */
  const anchors=new Map();
  /** @param {string} ref @param {number} total */
  function resolveAnchor(ref,total){
    if (positions) {
      const index = findPosition(ref);
      return index >= 0 && index < total ? at(index) : undefined;
    }
    const cached=anchors.get(ref);
    if(cached){
      anchors.delete(ref);anchors.set(ref,cached);
      if(cached.index!==undefined)return cached.index<total?observations[cached.index]:undefined;
      if(cached.scannedThrough>=total)return undefined;
    }
    const start=cached?.scannedThrough??0;
    for(let i=start;i<total;i++)if(observations[i].ref===ref){
      const entry={index:i,scannedThrough:i+1};
      anchors.set(ref,entry);
      if(anchors.size>32){const oldest=anchors.keys().next().value;if(oldest!==undefined)anchors.delete(oldest);}
      return observations[i];
    }
    anchors.set(ref,{scannedThrough:total});
    if(anchors.size>32){const oldest=anchors.keys().next().value;if(oldest!==undefined)anchors.delete(oldest);}
    return undefined;
  }
  return {
    list(cursor = 0, trusted,query) {
      if (!open()) return unavailable('closed');
      // Capture the append-only array length exactly once for this traversal.
      const total = totalPositions();
      if(query!==undefined||typeof cursor==='object'){
        if(!query||cursor==='tail')return unavailable('invalid_cursor');
        const parsed=decode(liveDirectoryQuery,query);
        if(parsed.kind!=='accepted')return unavailable('invalid_cursor');
        const selection=parsed.value,scoped=trusted?.invocationScoped===true;
        if(selection.nativeToolCallId!==undefined&&!scoped)return unavailable('native_identity_scope');
        const scope=JSON.stringify([scopeId??=randomUUID(),scoped]);
        /** @param {number} start @param {number} end @param {number} index */
        const bound=(start,end,index)=>({start,total:end,index,queryKey:directoryQueryKey(scope,selection,[start,end])});
        let position=bound(0,total,0);
        if(typeof cursor==='object'){
          const decoded=decode(liveQueryCursor,cursor);
          if(decoded.kind!=='accepted')return unavailable('invalid_cursor');
          const value=decoded.value;
          if(value.start>value.total||value.total>total||value.index>value.total-value.start||
             value.queryKey!==bound(value.start,value.total,value.index).queryKey)return unavailable('invalid_cursor');
          position=value.index===value.total-value.start&&total>value.total?bound(value.total,total,0):value;
        }else if(cursor!==0)return unavailable('invalid_cursor');
        const address=selection.relatedTo;
        let anchor;
        if(typeof address==='object'){
          if(address.index<position.total)anchor=at(address.index);
        }else if(typeof address==='string'){
          anchor=resolveAnchor(address,position.total);
        }
        if(selection.relatedTo!==undefined&&(!anchor||!hasCallIdentity({...anchor,attemptId},scoped)))
          return unavailable('unknown_correlation');
        const related=anchor&&{...anchor,attemptId};
        const items=/** @type {import('../core/ports.js').LiveEvidenceListItem[]} */([]);
        const originals=/** @type {(Observation|undefined)[]} */([]);
        let index=position.index;
        const length=position.total-position.start;
        const cap=Math.min(pageRecords,selection.limit??pageRecords);
        const scanLimit=selection.nativeToolCallId!==undefined&&scoped?exactNativeScanLimit:directoryScanLimit;
        /** @param {number} next */
        const page=next=>({kind:/** @type {const} */('available'),cursor:position,total:position.total,items,
          scanned:next-position.index,resumeCursor:{...position,index:next},
          ...(next<length&&{nextCursor:{...position,index:next}})});
        while(index<length&&index-position.index<scanLimit&&items.length<cap){
          const absolute=selection.direction==='newest'?position.total-1-index:position.start+index;
          const original=at(absolute);
          if (!original || coordinationOnly(original)) { index++; continue; }
          if(!matchesDirectory({...original,attemptId},selection,related,scoped)){index++;continue;}
          const metadata=evidenceMetadata(original,absolute);
          const entry=metadata?{...metadata,index:absolute}:{kind:/** @type {const} */('unavailable'),index:absolute,reason:/** @type {const} */('budget')};
          if(Buffer.byteLength(JSON.stringify({...page(index+1),items:[...items,entry]}))>pageBytes)break;
          items.push(entry);originals.push(metadata?original:undefined);index++;
        }
        if(index===position.index&&index<length)return unavailable('budget');
        return addDirectoryPreviews(page(index),originals,selection.previewBytes,pageBytes,itemBytes);
      }
      const start = cursor === 'tail' ? Math.max(0,total-pageRecords) : cursor;
      if (!Number.isSafeInteger(start) || start < 0 || start > total) return unavailable('invalid_cursor');
      /** @type {import('../core/ports.js').LiveEvidenceListItem[]} */
      const items = [];
      let next = start;
      while (next < total && items.length < pageRecords) {
        const item = at(next);
        if(item&&coordinationOnly(item)){next++;continue;}
        // Inspect accepted metadata, not the bounded directory projection.
        const metadata = item && evidenceMetadata(item,next);
        const entry = metadata ? {...metadata,index:next} :
          {kind:/** @type {const} */ ('unavailable'),index:next,reason:item ? /** @type {const} */ ('budget') : /** @type {const} */ ('evicted')};
        const candidate = {kind:'available',cursor:start,total,items:[...items,entry],
          resumeCursor:next+1,...(next+1 < total && {nextCursor:next+1})};
        if (Buffer.byteLength(JSON.stringify(candidate),'utf8') > pageBytes) break;
        items.push(entry);
        next++;
      }
      // Skip only definite nonmatches or represented positions; no hidden gap.
      if (next === start && next < total) return unavailable('budget');
      return {kind:'available',cursor:start,total,items,resumeCursor:next,...(next < total && {nextCursor:next})};
    },
    fetch(ref, range) {
      if (!open()) return unavailable('closed');
      if (typeof ref === 'string' ? !ref : !ref || typeof ref !== 'object' ||
          Object.keys(ref).length !== 1 || !Number.isSafeInteger(ref.index) || ref.index < 0) return unavailable('invalid_ref');
      if (range !== undefined && (!range || !Number.isSafeInteger(range.offset) || range.offset < 0 ||
          (range.maxBytes !== undefined && (!Number.isSafeInteger(range.maxBytes) || range.maxBytes < 0)))) {
        return unavailable('invalid_offset');
      }
      const index = typeof ref === 'string' ? findPosition(ref) : ref.index;
      const item = at(index);
      if(item&&coordinationOnly(item))return unavailable('missing');
      if (!item) return unavailable(index >= 0 && index < totalPositions() ? 'evicted' : 'missing');
      if (item.value === undefined) return unavailable(item.captureState ?? 'payload');
      // Only a directory row carries an index. Both fetch addresses use the
      // same actual metadata budget and return detached metadata.
      const metadata = evidenceMetadata(item);
      if (!metadata) return unavailable('budget');
      /** @type {LiveEvidenceValue} */
      const result = {kind:'value',item:metadata,value:item.value};
      // Explicit byte ranges only borrow the payload synchronously for
      // serialization; never copy the full container merely to make bytes.
      return range === undefined ? {...result,value:copyAcceptedJson(result.value)} :
        liveEvidenceChunk(result,range,ranges.get(item,Boolean(unsubscribe)));
    },
  };
}
