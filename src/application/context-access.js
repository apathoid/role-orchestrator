import { boundContextItem, compactRangePositions, excerptItem, isLiteralUserMessage, minimumHistoryChunk } from './context-bundle.js';
import { hasLaterVisibleOutput, operationHistory } from './operation-history.js';
import { observation } from '../core/observation.js';
import { decode } from '../core/decode.js';
import { projectNativeMetadata } from './native-metadata.js';
import { inlineRangeViews } from './inline-range.js';
import { copyAcceptedJson } from './accepted-json.js';
import {historyDirectoryQuery,historyListCursor} from '../core/directory-query.js';
import {directoryQueryKey,directoryScanLimit,matchesDirectory,hasCallIdentity,addDirectoryPreviews} from './directory-projection.js';

/** @import {Operation} from '../core/operation.js' */
/** @import {ContextDirectoryItem, ContextFetch, ContextPort, ContextShare, StateStore, ContextList} from '../core/ports.js' */
/** @import {ContextItem, Observation} from '../core/observation.js' */

/** Local historical membership is the same for retrieval and evidence
 * relations. Own acknowledged publications do not widen selected membership.
 * @param {ReadonlySet<string>|undefined} selected @param {string} ref @param {boolean} own */
export function localContextRefAllowed(selected,ref,own=false){
  return !selected||own||selected.has(ref);
}

const pageRecords = 32;
const pageBytes = 8192;

/** @import {ContextPosition} from '../core/ports.js' */
/** @type {WeakMap<ContextPort, (state:Operation, ref:string|ContextPosition) =>
 *   {item:ContextItem, fetchMaxBytes:number}|undefined>} */
const controllerInlineSources = new WeakMap();
/** @type {WeakMap<ContextItem, {minimum:ContextItem, expanded:ContextItem, limitedFetch:boolean}>} */
export const controllerHistoryAlternatives = new WeakMap();

/** @param {ContextItem} item @param {boolean} [includeNative] @param {number} [scanIndex] @returns {ContextDirectoryItem} */
function directoryEntry(item, includeNative = true,scanIndex) {
  const { ref, source, completeness, attemptId, receivedSequence, kind, outputKind } = item;
  const progress=scanIndex===undefined?{}:{scanIndex};
  const entry = { ref, source, completeness, attemptId, receivedSequence, kind, outputKind,...(item.captureState&&{captureState:item.captureState}),...progress,
    unavailableReason: item.unavailableReason,
    providerRef: item.providerRef?.slice(0, 96).toWellFormed(),
    reportedLocation: item.reportedContext?.location?.slice(0, 96).toWellFormed() };
  const base = Buffer.byteLength(JSON.stringify(entry)) <= 1024 || !receivedSequence ? entry :
    { ref: { ...receivedSequence }, source, completeness, ...(item.captureState&&{captureState:item.captureState}), unavailableReason: item.unavailableReason, receivedSequence: { ...receivedSequence },...progress };
  return structuredClone(includeNative ? projectNativeMetadata(base, item.native, 1024) : base);
}

/** Fit the complete range receipt before reading artifact bytes. A terminal
 * page has no nextOffset, so test it separately from monotonic partial pages.
 * Base64's exact JSON cost is known without allocating the encoded body.
 * @param {Extract<ContextFetch,{kind:'chunk'}>['item']} metadata
 * @param {ContextItem['native']} native @param {'binary'|'utf8'|'json'} format
 * @param {number} offset @param {number} totalBytes @param {number} limit */
function fitRange(metadata,native,format,offset,totalBytes,limit){
  const envelope={kind:/** @type {const} */('chunk'),item:metadata,format,offset,totalBytes,base64:''};
  const fixed=Buffer.byteLength(JSON.stringify(envelope));
  const remaining=totalBytes-offset;
  /** @param {number} count */
  const size=count=>fixed+4*Math.ceil(count/3)+(count===remaining?0:
    ',"nextOffset":'.length+String(offset+count).length);
  // Keep the established payload and optional-metadata split for all reads
  // that already progress. Its conservative cursor reserve is not proof
  // that no exact representation fits near the boundary.
  const cursorReserve=',"nextOffset":'.length+String(totalBytes).length+8;
  const oldSpare=Math.max(0,limit-fixed-cursorReserve);
  let wanted=Math.min(remaining,3*Math.floor(oldSpare/4));
  let spare=oldSpare-4*Math.ceil(wanted/3);
  if(!wanted){
    if(fixed>limit)return undefined;
    if(size(remaining)<=limit)wanted=remaining;
    else {
      let low=1,high=Math.min(remaining-1,3*Math.floor((limit-fixed)/4));
      while(low<=high){
        const mid=Math.floor((low+high)/2);
        if(size(mid)<=limit){wanted=mid;low=mid+1;}else high=mid-1;
      }
      if(!wanted)return undefined;
    }
    if(remaining)spare=limit-size(wanted);
  }
  // Optional native fields (including omission markers) use spare bytes
  // only; they cannot displace primary metadata or previously usable data.
  return {wanted,envelope:{...envelope,item:projectNativeMetadata(metadata,native,
    Buffer.byteLength(JSON.stringify(metadata))+Math.min(1024,spare))}};
}

/** Resolve an address against a supplied historical representation, without
 * loading a body or borrowing metadata from outside its frozen prefix.
 * @param {Operation} state @param {import('../core/ports.js').ContextPosition} ref
 * @param {readonly ContextItem[]} rows @param {number} throughRevision @param {ReadonlySet<string>} [selected] */
function resolveHistoricalPosition(state,ref,rows,throughRevision,selected){
  if(ref.revision<0||ref.index<0||ref.revision>throughRevision)return undefined;
  const samePosition=/** @param {ContextItem} item */ item=>item.receivedSequence?.revision===ref.revision&&item.receivedSequence.index===ref.index;
  const direct=rows.find(samePosition);
  if(direct||ref.revision>state.events.length)return direct;
  // The original output-only position can identify its later body, but a
  // legacy shifted output position is ambiguous. Use only visible rows of
  // the supplied prefix to resolve the canonical identity.
  const receipt=state.events[ref.revision-1];
  if(selected&&(receipt?.kind!=='attempt.outcome'||!receipt.outcome.outputRefs.some(pointer=>selected.has(pointer.ref))))return undefined;
  const prefix=operationHistory(state,ref.revision,false,undefined,selected?{refs:selected,inline:new Set()}:undefined);
  const original=prefix.find(samePosition);
  const current=original&&rows.find(item=>item.ref===original.ref);
  if(current?.unavailableReason==='ambiguous')return current;
  if(!original||!current||original.attemptId!==current.attemptId)return undefined;
  let possibleLegacyCollision;
  if(selected&&original.outputKind&&receipt?.kind==='attempt.outcome'){
    // A shifted legacy slot can collide with an *unselected* subsequent
    // output of this same receipt. Only after finding an authorized original
    // inspect these competing identities, transiently and without bodies.
    const peers=new Set();
    let after=false;
    for(const pointer of receipt.outcome.outputRefs){
      if(pointer.ref===original.ref)after=true;
      else if(after)peers.add(pointer.ref);
    }
    if(!peers.size)return current;
    possibleLegacyCollision=hasLaterVisibleOutput(state,ref.revision,ref.index,peers);
  }else possibleLegacyCollision=original.outputKind&&prefix.some(item=>item.outputKind&&item.receivedSequence?.revision===ref.revision&&item.receivedSequence.index>ref.index);
  return possibleLegacyCollision?{...original,completeness:/** @type {const} */('unavailable'),unavailableReason:/** @type {const} */('ambiguous')}:current;
}

/** One lazily projected, confirmed local prefix for fetch and Controller
 * selection. Positional aliases resolve to the current body in this view.
 * @param {Operation} state @param {ReadonlySet<string>} [selected]
 */
export function localHistoryView(state,selected) {
  /** @type {ContextItem[] | undefined} */
  let history;
  /** @type {Map<string,import('./operation-history.js').ReplacedPointer>} */
  const replaced=new Map();
  const projection=selected?{refs:selected,inline:selected}:undefined;
  const items=()=>history??=operationHistory(state,undefined,false,selected?undefined:replaced,projection);
  /** @type {Map<string, ContextItem> | undefined} */
  let byRef;
  /** @type {Map<string, ContextItem | undefined> | undefined} */
  let byPosition;
  /** @type {boolean|undefined} */
  let legacyCollision;
  const refs=()=>byRef??=new Map(items().map(item=>[item.ref,item]));
  return {items,selected,
    /** @param {string | import('../core/ports.js').ContextPosition} ref @returns {ContextItem|undefined} */
    resolve(ref) {
      if(typeof ref==='string')return refs().get(ref);
      byPosition??=new Map(items().flatMap(item=>item.receivedSequence
        ? [[item.receivedSequence.revision+':'+item.receivedSequence.index,item]] : []));
      const key=ref.revision+':'+ref.index;
      if(byPosition.has(key))return byPosition.get(key);
      // Do not build an invocation-wide alias directory for a Worker. A
      // missing direct address can be an alias only for a selected output in
      // that exact receipt. Inspect owner/offset identities, not bodies.
      let aliases=replaced;
      if(selected){
        const receipt=state.events[ref.revision-1];
        if(receipt?.kind!=='attempt.outcome')return undefined;
        const candidates=new Set();
        for(const pointer of receipt.outcome.outputRefs)if(selected.has(pointer.ref))candidates.add(pointer.ref);
        if(!candidates.size)return undefined;
        aliases=new Map();
        operationHistory(state,undefined,false,aliases,{refs:candidates,inline:new Set(),replacedAt:ref.revision});
      }
      const alias=aliases.get(key);
      if(!alias)return undefined;
      const current=refs().get(alias.item.ref);
      if(current?.unavailableReason==='ambiguous')return current;
      // Legacy collisions can change which pointer rows were visible at
      // the original revision. Keep the conservative frozen-prefix check.
      if(selected||(legacyCollision??=items().some(item=>item.unavailableReason==='ambiguous'))){
        const resolved=resolveHistoricalPosition(state,ref,items(),state.events.length,selected);
        if(!selected)byPosition.set(key,resolved);
        return resolved;
      }
      if(!current||current.attemptId!==alias.item.attemptId)return undefined;
      return alias.laterOutput?{...alias.item,completeness:'unavailable',unavailableReason:'ambiguous'}:current;
    },
  };
}

/**
 * A hash names bytes in the store. Only a typed receipt in the source
 * operation identifies which bytes this invocation can actually retrieve.
 * @param {{
 *   state: Operation, store: StateStore, maxBytes: number, captureMaxBytes?: number, profileId: string, attemptId: string,
 *   selected?: ReadonlySet<string>, publishedItems?: readonly ContextItem[], allowShare?: ContextShare, isActive: () => boolean,
 *   newId: () => string, now: () => number, receive: (item: Observation) => void,
 *   lifetime?: AbortSignal, historyView?: ReturnType<typeof localHistoryView>
 * }} scope
 * @returns {ContextPort}
 */
export function bindContextAccess(scope) {
  const { state, store, maxBytes, captureMaxBytes = maxBytes, profileId, attemptId, selected, publishedItems=[], isActive } = scope;
  /** @param {Extract<ContextFetch, {kind: 'unavailable'}>['reason']} reason @returns {ContextFetch} */
  const unavailable = reason => ({ kind: 'unavailable', reason });
  /** Recheck a previously requested explicit source without loading any record.
   * Local selection remains enforced by fetch itself; this does not grant access.
   * @param {string|import('../core/ports.js').ContextPosition} ref @param {string} sourceOperationId
   * @returns {'allowed'|'denied'|'closed'} */
  function recheckSharedRead(ref,sourceOperationId){
    if(!isActive())return 'closed';
    if(sourceOperationId===state.operationId)return 'allowed';
    try{
      return typeof ref==='string'&&(!selected||selected.has(ref))&&
        scope.allowShare?.({sourceOperationId,targetOperationId:state.operationId,ref,profileId})===true?'allowed':'denied';
    }catch{return 'denied';}
  }
  const historyView = scope.historyView && scope.historyView.selected===selected
    ? scope.historyView : localHistoryView(state,selected);
  const projection = selected?{refs:selected,inline:selected}:undefined;
  const localHistory = historyView.items;
  const ranges = inlineRangeViews(scope.lifetime);
  const latestRevision=()=>publishedItems.at(-1)?.receivedSequence?.revision??state.events.length;
  // Only invocation-local derived views; the cursor itself carries the
  // journal boundary and needs no persisted pagination state.
  /** @type {{revision: number, items: ContextItem[]} | undefined} */
  let directory;
  /** @type {string|undefined} */
  let queryScope;
  // Cache only successful anchors in this Invocation's authorized directory.
  // Revisions change the visible rows and invalidate cached addresses.
  /** @type {Map<string,ContextItem>} */
  const anchors=new Map();
  /** @type {ContextPort} */
  const port = {
    recheckSharedRead,
    list(cursor = 0,query) {
      if (!isActive()) return { kind: 'unavailable', reason: 'closed' };
      const boundCursor=typeof cursor==='object'&&cursor!==null&&'queryKey' in cursor;
      if(boundCursor&&query===undefined)return {kind:'unavailable',reason:'invalid_cursor'};
      const parsed = decode(historyListCursor,cursor);
      if (parsed.kind !== 'accepted') return { kind: 'unavailable', reason: 'invalid_cursor' };
      const value = parsed.value;
      if (typeof value === 'number' && value !== 0) return { kind: 'unavailable', reason: 'invalid_cursor' };
      const raw = value === 0 ? {revision: latestRevision(), index: 0} : value;
      if (raw.revision > latestRevision()) return { kind: 'unavailable', reason: 'invalid_cursor' };
      const local=raw.revision>state.events.length;
      const scopeIdentity=()=>queryScope??=JSON.stringify([state.operationId,selected?[...selected].sort():null]);
      // A revision after dispatch contains only this invocation's ACKed
      // publications, not all intervening journal events. Never reinterpret
      // that representation as a full prefix, even with an identical query.
      const viewKey=local?'local:'+directoryQueryKey(JSON.stringify([scopeIdentity(),attemptId]),{},[state.events.length,raw.revision]):
        selected?'scope:'+directoryQueryKey(scopeIdentity(),{},[raw.revision]):undefined;
      const supplied='viewKey' in raw?raw.viewKey:undefined;
      if(value!==0&&((supplied!==undefined&&supplied!==viewKey)||(local&&supplied===undefined)))
        return {kind:'unavailable',reason:'invalid_cursor'};
      // Legacy complete-prefix cursors still decode. Newly issued scoped
      // cursors bind their actual selection even without a filter.
      const start={revision:raw.revision,index:raw.index,...(viewKey&&{viewKey})};
      const decodedQuery=query===undefined?undefined:decode(historyDirectoryQuery,query);
      if(decodedQuery?.kind==='rejected'||(query!==undefined&&!boundCursor&&value!==0))
        return {kind:'unavailable',reason:'invalid_cursor'};
      const selection=decodedQuery?.kind==='accepted'?decodedQuery.value:undefined;
      const queryKey=selection&&directoryQueryKey(scopeIdentity(),selection,[start.revision]);
      if(boundCursor&&(!('queryKey' in raw)||raw.queryKey!==queryKey))
        return {kind:'unavailable',reason:'invalid_cursor'};
      if(selection?.nativeToolCallId!==undefined&&!selection.attemptId&&selection.relatedTo===undefined)
        return {kind:'unavailable',reason:'native_identity_scope'};
      if (directory?.revision !== start.revision) {
        const source = start.revision >= state.events.length ? localHistory() : operationHistory(state, start.revision,false,undefined,projection);
        directory = {revision: start.revision, items: [...source,
          ...publishedItems.filter(item=>(item.receivedSequence?.revision??0)<=start.revision)].reverse()};
        anchors.clear();
      }
      const rows = directory.items;
      if (start.index > rows.length) return { kind: 'unavailable', reason: 'invalid_cursor' };
      if(selection&&queryKey){
        const address=selection.relatedTo;
        let anchor;
        if(address!==undefined){
          const key=JSON.stringify(address);
          anchor=anchors.get(key);
          if(!anchor){
            anchor=typeof address==='string'?rows.find(item=>item.ref===address):
              'revision' in address?resolveHistoricalPosition(state,address,rows,start.revision,selected):undefined;
            if(anchor&&hasCallIdentity(anchor)){
              anchors.set(key,anchor);
              if(anchors.size>32){const oldest=anchors.keys().next().value;if(oldest!==undefined)anchors.delete(oldest);}
            }
          }else{
            anchors.delete(key);anchors.set(key,anchor);
          }
        }
        if(selection.relatedTo!==undefined&&!hasCallIdentity(anchor))return {kind:'unavailable',reason:'unknown_correlation'};
        const items=/** @type {ContextDirectoryItem[]} */([]);
        const originals=/** @type {ContextItem[]} */([]);
        let index=start.index;
        /** @param {number} next */
        const bound=next=>({...start,index:next,queryKey});
        /** @param {number} next */
        const page=next=>({kind:/** @type {const} */('available'),cursor:bound(start.index),items,
          scanned:next-start.index,...(next<rows.length&&{nextCursor:bound(next)})});
        while(index<rows.length&&index-start.index<directoryScanLimit&&items.length<Math.min(pageRecords,selection.limit??pageRecords)){
          const original=rows[selection.direction==='oldest'?rows.length-1-index:index];
          if(!matchesDirectory(original,selection,anchor)){index++;continue;}
          // Offset after this matched row, including intervening nonmatches.
          // A smaller enclosing Controller budget can safely shorten a page.
          const entry=directoryEntry(original,true,index+1);
          if(Buffer.byteLength(JSON.stringify({...page(index+1),items:[...items,entry]}))>pageBytes)break;
          items.push(entry);originals.push(original);index++;
        }
        if(index===start.index&&index<rows.length)return {kind:'unavailable',reason:'budget'};
        return addDirectoryPreviews(page(index),originals,selection.previewBytes,pageBytes,1024);
      }
      /** @type {ContextDirectoryItem[]} */
      const items = [];
      let index = start.index;
      /** @type {Extract<ContextList, {kind: 'available'}>} */
      const page = {kind: 'available', cursor: start, items};
      while (index < rows.length && items.length < pageRecords) {
        const original = rows[index];
        // Membership is historical; a later observation may supply the
        // canonical body for the same output ref. Expose its actual current
        // source position, not a stale placeholder position.
        const current = original.outputKind && start.revision !== state.events.length
          ? localHistory().find(item => item.ref === original.ref) : undefined;
        const entry = directoryEntry(current?.unavailableReason === 'ambiguous' ||
          (current && current.attemptId === original.attemptId) ? current : original);
        const next = index + 1;
        const candidate = {...page, items: [...items, entry],
          nextCursor: next < rows.length ? {...start, index: next} : undefined};
        if (Buffer.byteLength(JSON.stringify(candidate)) > pageBytes) break;
        items.push(entry);
        index = next;
      }
      if (index === start.index && index < rows.length) return {kind: 'unavailable', reason: 'budget'};
      return {...page, ...(index < rows.length && {nextCursor: {...start,index}})};
    },

    async fetch(ref, sourceOperationId = state.operationId, range) {
      if (!isActive()) { ranges.clear(); return unavailable('closed'); }
      if (typeof sourceOperationId !== 'string') return unavailable('denied');
      if (range !== undefined && (!range || typeof range !== 'object' ||
          !Number.isSafeInteger(range.offset) || range.offset < 0 ||
          (range.maxBytes !== undefined && (!Number.isSafeInteger(range.maxBytes) ||
            range.maxBytes < 0)) ||
          Object.keys(range).some(key => key !== 'offset' && key !== 'maxBytes'))) {
        return unavailable('invalid_offset');
      }
      const sharedRequest = sourceOperationId !== state.operationId;
      if (typeof ref === 'string' ? !ref.trim() : sharedRequest || !ref || typeof ref !== 'object' ||
          !Number.isSafeInteger(ref.revision) || !Number.isSafeInteger(ref.index)) return unavailable('denied');
      const own = sharedRequest ? undefined : publishedItems.find(item=>typeof ref==='string'?item.ref===ref:
        item.receivedSequence?.revision===ref.revision&&item.receivedSequence.index===ref.index);
      const historical=!sharedRequest&&typeof ref!=='string'&&!own ? historyView.resolve(ref) : undefined;
      if (!localContextRefAllowed(selected,historical?.ref ?? (typeof ref === 'string' ? ref : ''),Boolean(own))) return unavailable('denied');
      const allowed = () => recheckSharedRead(ref,sourceOperationId)==='allowed';
      let source = state;
      if (sharedRequest) {
        try {
          if (!allowed()) return unavailable('denied');
          const shared = await store.load(sourceOperationId);
          if (!isActive()) return unavailable('closed');
          if (!allowed()) return unavailable('denied');
          if (!shared) return unavailable('missing');
          if (shared.operationId !== sourceOperationId) return unavailable('payload');
          source = shared;
        } catch {
          // Rejected I/O is not proof of absence. Recheck the same scope
          // as for a fulfilled read, without exposing Store error details.
          const permission = recheckSharedRead(ref, sourceOperationId);
          return unavailable(permission === 'allowed' ? 'payload' : permission);
        }
      }
      let item=own??historical;
      if(!item&&typeof ref==='string'){
        if(!sharedRequest)item=historyView.resolve(ref);
        else {
          const refs=new Set([ref]);
          item=operationHistory(source,undefined,false,undefined,{refs,inline:refs})[0];
        }
      }
      if (!item) return unavailable('missing');
      if (range) {
        if (item.completeness === 'unavailable') {
          return unavailable(item.unavailableReason === 'duplicate_inline' ? 'payload' :
            item.unavailableReason ?? item.captureState ?? 'payload');
        }
        const inline = item.artifact || item.value === undefined ? undefined : ranges.get(item,!sharedRequest);
        if (!item.artifact && !inline) return unavailable('payload');
        const format = inline?.format ?? 'binary';
        const totalBytes = item.artifact?.size ?? inline?.totalBytes ?? 0;
        if (range.offset > totalBytes) return unavailable('invalid_offset');
        const responseLimit = Math.min(maxBytes, range.maxBytes ?? maxBytes);
        const metadata = {...directoryEntry(item,false), provenance:item.provenance, artifact:item.artifact};
        const position=item.receivedSequence;
        // A position is local to the already-authorized dispatch view. The
        // actual fetch lookup gives own publications priority over history.
        // Never invent a local alias for a shared or shadowed source.
        const usablePosition=()=>position && !sharedRequest &&
          (publishedItems.find(row=>row.receivedSequence?.revision===position.revision &&
            row.receivedSequence.index===position.index) ?? historyView.resolve(position))===item;
        const refIsPosition=typeof metadata.ref!=='string';
        // Large directory entries already display the position of their
        // source. Preserve that existing receipt on an authorized shared
        // string fetch; it never makes a positional shared lookup valid.
        if(refIsPosition&&!sharedRequest&&!usablePosition())metadata.ref=item.ref;
        let fit=fitRange(metadata,item.native,format,range.offset,totalBytes,responseLimit);
        if(!fit&&!refIsPosition&&position&&usablePosition()){
          fit=fitRange({...metadata,ref:position},item.native,format,range.offset,totalBytes,responseLimit);
        }
        if(!fit)return unavailable('budget');
        const {wanted,envelope}=fit;
        /** @type {Uint8Array} */
        let chunk;
        if (item.artifact) {
          try {
            const read = store.readArtifactSlice
              ? await store.readArtifactSlice(item.artifact, range.offset, wanted, source.operationId)
              : await store.readArtifact?.(item.artifact, item.artifact.size, source.operationId);
            if (!isActive()) return unavailable('closed');
            if (!allowed()) return unavailable('denied');
            if (read?.kind !== 'available') {
              return unavailable(read?.kind === 'integrity_error' ? 'integrity_error' :
                read?.reason ?? 'payload');
            }
            if (store.readArtifactSlice) {
              if (read.bytes.byteLength !== wanted) return unavailable('integrity_error');
              chunk = read.bytes;
            } else {
              if (read.bytes.byteLength !== item.artifact.size) return unavailable('integrity_error');
              chunk = read.bytes.subarray(range.offset, range.offset + wanted);
            }
          } catch {
            const permission = recheckSharedRead(ref, sourceOperationId);
            return unavailable(permission === 'allowed' ? 'payload' : permission);
          }
        } else {
          chunk = /** @type {NonNullable<typeof inline>} */ (inline).read(range.offset,wanted);
        }
        const end = range.offset + chunk.byteLength;
        const result = { ...envelope, base64: Buffer.from(chunk.buffer,chunk.byteOffset,chunk.byteLength).toString('base64'),
          nextOffset: end < totalBytes ? end : undefined };
        if (Buffer.byteLength(JSON.stringify(result)) > responseLimit) return unavailable('budget');
        // Detach only the bounded returned metadata (including native arrays).
        // The source snapshot and artifact bytes need no copy at this boundary.
        const detached={...result,item:structuredClone(result.item)};
        // The larger no-MCP presentation may be unable to carry even one
        // byte under the canonical ref although the raw receipt fit. Only
        // a verified local position may substitute for it during packing.
        if(!selected && !sharedRequest && detached.item.receivedSequence && typeof detached.item.ref==='string' &&
            Buffer.byteLength(JSON.stringify(detached.item.ref))>Buffer.byteLength(JSON.stringify(detached.item.receivedSequence)) &&
            usablePosition())compactRangePositions.add(detached.item.receivedSequence);
        return detached;
      }
      if (item.artifact) {
        try {
          if (item.artifact.size > maxBytes) {
            const presence = await store.artifactPresence?.(item.artifact, source.operationId);
            if (!isActive()) return unavailable('closed');
            if (!allowed()) return unavailable('denied');
            return unavailable(presence === 'retention' ? 'retention' : presence === 'missing' ? 'payload' : 'budget');
          }
          const result = await store.readArtifact?.(item.artifact, item.artifact.size, source.operationId);
          if (!isActive()) return unavailable('closed');
          if (!allowed()) return unavailable('denied');
          if (result?.kind !== 'available') {
            if (result?.kind === 'integrity_error') return unavailable('integrity_error');
            return unavailable(result?.reason ?? 'payload');
          }
          if (result.bytes.byteLength !== item.artifact.size) return unavailable('integrity_error');
          return { kind: 'available', item: structuredClone(item), bytes: result.bytes };
        } catch {
          const permission = recheckSharedRead(ref, sourceOperationId);
          return unavailable(permission === 'allowed' ? 'payload' : permission);
        }
      }
      if (item.completeness === 'unavailable') return unavailable(item.unavailableReason === 'duplicate_inline' ? 'payload' : item.unavailableReason ?? item.captureState ?? 'payload');
      // A positional lookup can address an opaque reference too long to echo
      // within fetchMaxBytes. Its receivedSequence remains the original identity.
      // New optional metadata must not itself trigger the historical positional
      // fallback. Preserve the pre-C19 size decision for the primary record;
      // boundContextItem projects native fields only after that record fits.
      const {native: _native, ...primary} = item;
      const view = typeof ref !== 'string' && Buffer.byteLength(JSON.stringify(primary)) > maxBytes
        ? { ...item, ref: 'host:history-position:' + ref.revision + ':' + ref.index } : item;
      const bounded = boundContextItem(view, maxBytes, maxBytes);
      if (!bounded) return unavailable('budget');
      // Keep metadata and optional fields detached as before, but do not
      // impose structuredClone's recursion limit on accepted JSON containers.
      const detached = bounded.value !== null && typeof bounded.value === 'object'
        ? {...structuredClone({...bounded,value:undefined}),value:copyAcceptedJson(bounded.value)}
        : structuredClone(bounded);
      return { kind: 'available', item: detached };
    },

    async captureArtifact(bytes) {
      if (!isActive() || !(bytes instanceof Uint8Array) || !store.writeArtifact) return undefined;
      try {
        const artifact = await store.writeArtifact(bytes, Math.min(captureMaxBytes, bytes.byteLength), state.operationId);
        if (!isActive()) return undefined;
        const ref = 'artifact:' + scope.newId();
        scope.receive(observation({ ref, artifact, completeness: artifact.truncated ? 'truncated' : 'complete' },
          { kind: 'provider_report', sourceId: attemptId, receivedAt: scope.now() }));
        return ref;
      } catch {
        return undefined;
      }
    },
  };
  // Separate Controller presentation permission from the public fetch limit.
  // A scoped Worker port has no alternate route to the original record.
  if (!selected) controllerInlineSources.set(port, (snapshot, ref) => {
    const item = snapshot === state && isActive() && historyView.resolve(ref);
    return item ? {item,fetchMaxBytes:maxBytes} : undefined;
  });
  return port;
}

/**
 * Optional model-requested next-turn retrieval. Reads only the existing
 * operation's ContextPort under its active authority; no MCP requirement,
 * extra store, automatic Worker dispatch, or semantic selection.
 * @param {ContextPort} port
 * @param {{refs?: readonly (string | import('../core/ports.js').ContextPosition |
 *     {ref: string | import('../core/ports.js').ContextPosition, offset: number})[], cursor?: import('../core/directory-query.js').HistoryListCursor,query?:import('../core/directory-query.js').DirectoryQuery}} request
 * @param {number} maxBytes
 * @param {Operation} [state] trusted Controller dispatch snapshot
 * @param {ReturnType<typeof localHistoryView>} [historyView] confirmed dispatch projection shared with fetch
 * @returns {Promise<ContextItem[]>}
 */
export async function materializeControllerHistory(port, request, maxBytes, state, historyView = state && localHistoryView(state)) {
  /** @type {ContextItem[]} */
  const delivered = [];
  let bytes = 0;
  // An explicitly named raw result wins over a directory preview.
  // The latter retains the original journal-prefix cursor when shortened.
  const refs = request.refs ?? [];
  let represented = 0;
  /** @type {Set<ContextItem>} */
  const representedWhole = new Set();
  for (const ref of refs) {
    const selection = typeof ref === 'object' && 'ref' in ref ? ref.ref : ref;
    const offset = typeof ref === 'object' && 'ref' in ref ? ref.offset : undefined;
    const source = state && offset === undefined ? controllerInlineSources.get(port)?.(state, selection) : undefined;
    const sourceRecord = offset === undefined ? source?.item ?? historyView?.resolve(selection) : undefined;
    // The projected source object proves common ownership before the body
    // is read or its canonical ref is shortened for positional delivery.
    const whole = sourceRecord?.receivedSequence && sourceRecord.completeness !== 'unavailable'
      ? sourceRecord : undefined;
    if (whole && representedWhole.has(whole)) {
      represented++;
      continue;
    }
    if (bytes >= maxBytes) continue;
    const positionRef = typeof selection === 'string' ? selection :
      'host:history-position:' + selection.revision + ':' + selection.index;
    // A failed range is still a range request, not the source record.
    // Preserve its independent identity so it cannot collide with literal
    // user text (or masquerade as an unavailable original source).
    const chunkRef = 'host:history-chunk:' + represented;
    const remaining = maxBytes - bytes;
    const inline = source && source.item;
    if (inline && inline.completeness === 'complete' && inline.receivedSequence &&
        (inline.kind === 'finding' || isLiteralUserMessage(inline))) {
      const literal = isLiteralUserMessage(inline);
      const original = {...inline, ...(!literal && Buffer.byteLength(inline.ref) > 128 && {
        ref:'host:history-position:' + inline.receivedSequence.revision + ':' + inline.receivedSequence.index})};
      const result = literal && await port.fetch(selection, undefined, {offset:0,maxBytes});
      const chunk = result && result.kind === 'chunk' ? historyChunk(result, chunkRef) : undefined;
      const fullSize = Buffer.byteLength(JSON.stringify(original));
      const minimal = Math.min(remaining, fullSize);
      const fallback = chunk ? minimumHistoryChunk(chunk,minimal) :
        !literal ? excerptItem(original,minimal,1) : undefined;
      const minimum = fallback ?? (fullSize <= remaining ? original : undefined);
      if (minimum) {
        if (fallback) controllerHistoryAlternatives.set(original,{
          minimum,expanded:chunk ?? original,limitedFetch:fullSize > source.fetchMaxBytes,
        });
        delivered.push(original);
        bytes += Buffer.byteLength(JSON.stringify(minimum));
        representedWhole.add(inline);
        represented++;
        continue;
      }
    }
    const result = await port.fetch(selection, undefined,
      offset === undefined ? undefined : {offset, maxBytes: remaining});
    /** @param {NonNullable<ContextItem['unavailableReason']>} reason @returns {ContextItem} */
    const unavailableItem = reason => ({
      ref: offset===undefined ? positionRef : chunkRef,
      source: 'host_observed', completeness: 'unavailable', unavailableReason: reason,
      ...(offset!==undefined && {value:{requestedRef:positionRef,offset}}),
    });
    /** @type {ContextItem} */
    let item;
    if (result.kind === 'chunk') {
      // Fresh model-selected output: the evidence itself remains in the same
      // journal, and chunk metadata preserves original source/provenance.
      item = historyChunk(result, chunkRef);
    } else if (result.kind === 'available') {
      const source = result.bytes ? { ...result.item, artifact: undefined,
        value: { encoding: 'base64', bytes: Buffer.from(result.bytes).toString('base64'),
          originalArtifact: result.item.artifact },
      } : result.item;
      // Directory positions remain useful when a source ref is too large
      // to fit in the prompt. Preserve provenance and received sequence.
      item = typeof selection !== 'string' && Buffer.byteLength(source.ref) > 128
        ? { ...source, ref: positionRef } : source;
    } else {
      item = unavailableItem(result.reason);
    }
    // The ContextPort bounds its own reply; the Controller adds another
    // attributed envelope and may have a still smaller optional budget.
    // Reduce just the range payload and expose an exact nextOffset.
    if (bytes + Buffer.byteLength(JSON.stringify(item)) > maxBytes) {
      item = boundContextItem(item, Math.max(0, maxBytes - bytes)) ?? unavailableItem('budget');
    }
    const sizeAfter = Buffer.byteLength(JSON.stringify(item));
    if (bytes + sizeAfter > maxBytes) continue;
    bytes += sizeAfter;
    delivered.push(item);
    if (whole && item.completeness !== 'unavailable') representedWhole.add(whole);
    represented++;
  }
  const uniqueRecords = delivered.length;
  if (request.cursor !== undefined||request.query!==undefined) {
    const cursor=request.cursor??0;
    const page = port.list(cursor,request.query);
    const key = typeof cursor === 'number' ? String(cursor) : cursor.revision + ':' + cursor.index;
    /** @type {ContextItem} */
    const item = {ref: 'host:history-page:' + key, source: 'host_observed',
      completeness: 'complete', value: page};
    // Same structured bounding at materialization and final Controller
    // presentation. A budget marker is retained as technical metadata even
    // if no optional body fits, so final packing can report the omission.
    delivered.push(boundContextItem(item, Math.max(0, maxBytes - bytes)) ??
      (page.kind === 'unavailable' || page.items.length === 0 ? item :
        {...item, completeness: 'unavailable', value: {kind:'unavailable', reason:'budget'}}));
  }
  if (represented !== uniqueRecords || represented < refs.length) {
    delivered.push({ ref: 'host:history-request-budget', source: 'host_observed',
      completeness: 'complete', value: { requested: refs.length, represented,
        omitted: refs.length - represented, maxBytes } });
  }
  return delivered;
}

/** @param {Extract<ContextFetch,{kind:'chunk'}>} result @param {string} ref @returns {ContextItem} */
function historyChunk(result, ref) {
  return {
    ref, source: result.item.source,
    completeness: result.offset === 0 && result.nextOffset === undefined
      ? result.item.completeness : 'truncated',
    provenance: result.item.provenance, attemptId: result.item.attemptId,
    ...(result.item.native && {native:result.item.native}),
    ...(result.item.omittedMetadataFields && {omittedMetadataFields:result.item.omittedMetadataFields}),
    receivedSequence: result.item.receivedSequence,
    value: {requestedRef:result.item.ref, format:result.format, offset:result.offset,
      totalBytes:result.totalBytes, nextOffset:result.nextOffset, base64:result.base64,
      sourceCompleteness:result.item.completeness, artifact:result.item.artifact},
  };
}
