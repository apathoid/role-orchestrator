/** Invocation-local read-only view of accepted observations; no second journal. */
/** @import {Observation} from '../core/observation.js' */
/** @import {LiveEvidencePort, LiveEvidenceUnavailableReason, LiveEvidenceItem, LiveEvidenceValue, LiveEvidenceChunk} from '../core/ports.js' */
import { projectNativeMetadata } from './native-metadata.js';
const pageRecords = 12;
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
  const entry = {ref:item.ref,source:item.source,completeness:item.completeness,...(index !== undefined && {index})};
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

/** Copy an already accepted JSON payload for a value consumer. Accepted
 * containers are ordinary acyclic data; do not decode, normalize, freeze or
 * introduce another recursion limit. Own keys (including __proto__) already
 * exist in each shallow copy before replacement. Nothing is retained by the port.
 * @param {unknown} value @returns {unknown}
 */
function copyCapturedValue(value) {
  if (value === null || typeof value !== 'object') return value;
  /** @param {object} container @returns {Record<string,unknown>} */
  const shallow = container => /** @type {Record<string,unknown>} */ (
    /** @type {unknown} */ (Array.isArray(container) ? container.slice() : {...container}));
  const root = shallow(value);
  /** @type {{source:Record<string,unknown>,target:Record<string,unknown>}[]} */
  const pending = [{source:/** @type {Record<string,unknown>} */ (value),target:root}];
  for (let frame; (frame = pending.pop());) {
    for (const key of Object.keys(frame.source)) {
      const child = frame.source[key];
      if (child === null || typeof child !== 'object') continue;
      const target = shallow(child);
      frame.target[key] = target;
      pending.push({source:/** @type {Record<string,unknown>} */ (child),target});
    }
  }
  return root;
}

/** Render bytes from the same captured value, including an implicit transport fallback.
 * @param {LiveEvidenceValue} result @param {{offset:number,maxBytes?:number}} range
 * @returns {LiveEvidenceChunk}
 */
export function liveEvidenceChunk(result,range) {
  const format = typeof result.value === 'string' ? 'utf8' : 'json';
  const bytes = Buffer.from(format === 'utf8' ? /** @type {string} */ (result.value) : JSON.stringify(result.value), 'utf8');
  const offset = range.offset;
  if (offset > bytes.byteLength) return {kind:'unavailable',reason:'invalid_offset'};
  const limit = Math.min(chunkBytes,range.maxBytes ?? chunkBytes);
  if (limit === 0 && offset < bytes.byteLength) return {kind:'unavailable',reason:'budget'};
  const end = Math.min(bytes.byteLength,offset+limit);
  return {kind:'chunk',item:result.item,format,offset,totalBytes:bytes.byteLength,
    base64:bytes.subarray(offset,end).toString('base64'),...(end < bytes.byteLength && {nextOffset:end})};
}

/**
 * @param {{observations: readonly Observation[], isActive: () => boolean}} scope
 * @returns {LiveEvidencePort}
 */
export function bindLiveEvidenceAccess({observations, isActive}) {
  /** @param {LiveEvidenceUnavailableReason} reason */
  const unavailable = reason => ({kind: /** @type {const} */ ('unavailable'), reason});
  return {
    list(cursor = 0, filter) {
      if (!isActive()) return unavailable('closed');
      // Capture the append-only array length exactly once for this traversal.
      const total = observations.length;
      if (cursor === 'tail' && filter) return unavailable('invalid_cursor');
      if (filter && filter.invocationScoped !== true) return unavailable('native_identity_scope');
      const start = cursor === 'tail' ? Math.max(0,total-pageRecords) : cursor;
      if (!Number.isSafeInteger(start) || start < 0 || start > total) return unavailable('invalid_cursor');
      /** @type {import('../core/ports.js').LiveEvidenceListItem[]} */
      const items = [];
      let next = start;
      while (next < total && items.length < pageRecords) {
        const item = observations[next];
        // Inspect accepted metadata, not the bounded directory projection.
        if (filter && item.native?.nativeToolCallId !== filter.nativeToolCallId) {
          next++;
          continue;
        }
        const metadata = evidenceMetadata(item,next);
        const entry = metadata ? {...metadata,index:next} :
          {kind:/** @type {const} */ ('unavailable'),index:next,reason:/** @type {const} */ ('budget')};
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
      if (!isActive()) return unavailable('closed');
      if (typeof ref === 'string' ? !ref : !ref || typeof ref !== 'object' ||
          Object.keys(ref).length !== 1 || !Number.isSafeInteger(ref.index) || ref.index < 0) return unavailable('invalid_ref');
      if (range !== undefined && (!range || !Number.isSafeInteger(range.offset) || range.offset < 0 ||
          (range.maxBytes !== undefined && (!Number.isSafeInteger(range.maxBytes) || range.maxBytes < 0)))) {
        return unavailable('invalid_offset');
      }
      const index = typeof ref === 'string' ? observations.findIndex(item => item.ref === ref) : ref.index;
      const item = observations[index];
      if (!item) return unavailable('missing');
      if (item.value === undefined) return unavailable('payload');
      // Only a directory row carries an index. Both fetch addresses use the
      // same actual metadata budget and return detached metadata.
      const metadata = evidenceMetadata(item);
      if (!metadata) return unavailable('budget');
      /** @type {LiveEvidenceValue} */
      const result = {kind:'value',item:metadata,value:item.value};
      // Explicit byte ranges only borrow the payload synchronously for
      // serialization; never copy the full container merely to make bytes.
      return range === undefined ? {...result,value:copyCapturedValue(result.value)} : liveEvidenceChunk(result,range);
    },
  };
}
