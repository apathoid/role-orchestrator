/** @import {ContextItem} from '../core/observation.js' */
import { projectNativeMetadata } from './native-metadata.js';

export const defaultContextBudgets = Object.freeze({
  controllerMaxBytes: 256 * 1024,
  handoffMaxBytes: 64 * 1024,
  fetchMaxBytes: 64 * 1024,
  captureMaxBytes: 64 * 1024,
  skillInstructionsMaxBytes: 64 * 1024,
  toolOutputMaxBytes: 64 * 1024,
});
// Guard against unbounded allocations and serializations, independent of
// native provider transport limits.
export const maximumContextBudgetBytes = 16 * 1024 * 1024;
export const defaultContextMaxBytes = defaultContextBudgets.controllerMaxBytes;
const maxExcerptBytes = 512;

/** @param {unknown} value */
const jsonBytes = value => Buffer.byteLength(JSON.stringify(value), 'utf8');

/** @param {ContextItem} item @param {number} bytes @param {number} excerptLimit @returns {ContextItem | undefined} */
export function excerptItem(item, bytes, excerptLimit = maxExcerptBytes) {
  if (item.value === undefined || item.completeness === 'unavailable') return undefined;
  const { value, ...metadata } = item;
  /** @type {ContextItem} */
  const itemExcerpt = { ...metadata, completeness: 'truncated', excerpt: '' };
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  let remaining = Math.min(excerptLimit, bytes - jsonBytes(itemExcerpt));
  let excerpt = '';
  for (const character of text) {
    const size = jsonBytes(character) - 2;
    if (size > remaining) break;
    excerpt += character;
    remaining -= size;
  }
  return excerpt ? { ...itemExcerpt, excerpt } : undefined;
}

/** Detached receipt positions that the issuing port verified resolve to
 * the same authorized local record. Used only while packing a range into
 * the independently bounded Controller envelope; never grants a read.
 * @type {WeakSet<NonNullable<ContextItem['receivedSequence']>>} */
export const compactRangePositions=new WeakSet();

/**
 * A lossless Host-requested byte chunk may be reduced for a smaller actual
 * presentation budget, while preserving the byte offset required to continue.
 * Do not turn base64 into a string excerpt: that would destroy retrievability.
 * @param {ContextItem} item @param {number} maxBytes
 * @returns {ContextItem | undefined}
 */
function boundRequestedByteChunk(item, maxBytes, minimum = false) {
  if (!item.ref.startsWith('host:history-chunk:') || !item.value ||
      typeof item.value !== 'object' || !('base64' in item.value) ||
      !('offset' in item.value) || !('totalBytes' in item.value)) return undefined;
  const value = /** @type {{base64:string, offset:number, totalBytes:number, nextOffset?:number} & Record<string,unknown>} */ (item.value);
  if (typeof value.base64 !== 'string' || !Number.isSafeInteger(value.offset) ||
      !Number.isSafeInteger(value.totalBytes)) return undefined;
  const data = Buffer.from(value.base64, 'base64');
  /** @param {number} count */
  const candidate = count => {
    const completePart = count === data.length && value.nextOffset === undefined;
    const end = value.offset + count;
    return {
      ...item,
      completeness: completePart && value.offset === 0 ? item.completeness : /** @type {const} */ ('truncated'),
      value: { ...value, base64: data.subarray(0, count).toString('base64'),
        nextOffset: completePart ? undefined : end },
    };
  };
  let low = minimum && data.length ? 1 : 0, high = minimum ? low : data.length;
  /** @type {ContextItem | undefined} */
  let selected;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const partial = candidate(mid);
    if (jsonBytes(partial) <= maxBytes) {
      if (mid > 0 || data.length === 0) selected = partial;
      low = mid + 1;
    } else high = mid - 1;
  }
  const position=item.receivedSequence;
  if(!selected && position && typeof value.requestedRef==='string' && compactRangePositions.has(position)){
    const compact={...item,value:{...value,requestedRef:position}};
    return minimum ? boundRequestedByteChunk(compact,maxBytes,true) : boundContextItem(compact,maxBytes);
  }
  return selected;
}

/** @param {string} field */
const nativeOmission=field=>field==='native'||field.startsWith('native.');

/** An omission marker is optional at this boundary, just as at ingress.
 * Reserve the actual attributed payload first. Restore the entire observed
 * native projection with its original omissions, or indicate omission of
 * the whole native block. Never present partial fields as a complete set.
 * @param {ContextItem} item @param {number} maxBytes @param {boolean} minimum
 * @returns {ContextItem|undefined} */
function repackHistoryNative(item,maxBytes,minimum){
  const {native,omittedMetadataFields,...rest}=item;
  const other=omittedMetadataFields?.filter(field=>!nativeOmission(field))??[];
  const primary={...rest,...(other.length&&{omittedMetadataFields:other})};
  const bounded=minimum?boundRequestedByteChunk(primary,maxBytes,true):boundContextItem(primary,maxBytes);
  if(!bounded)return undefined;
  const full={...bounded,...(native&&{native}),omittedMetadataFields};
  if(jsonBytes(full)<=maxBytes)return full;
  const marker={...bounded,omittedMetadataFields:[...other,'native']};
  return jsonBytes(marker)<=maxBytes?marker:bounded;
}

/** @param {ContextItem} item @param {number} maxBytes */
export const minimumHistoryChunk = (item, maxBytes) => item.native||item.omittedMetadataFields?.some(nativeOmission)
  ? repackHistoryNative(item,maxBytes,true) : boundRequestedByteChunk(item,maxBytes,true);

/** @import {ContextDirectoryItem} from '../core/ports.js' */

/** Preserve every fact of the authorized directory row except its optional
 * preview and native projection (including labels about that projection).
 * @param {ContextDirectoryItem} row @returns {ContextDirectoryItem} */
function primaryDirectoryRow(row) {
  if (!row.preview && !row.native && !row.omittedMetadataFields?.some(nativeOmission)) return row;
  const {preview, native, omittedMetadataFields, ...base} = row;
  const other = omittedMetadataFields?.filter(field => !nativeOmission(field));
  return other?.length ? {...base, omittedMetadataFields:other} : base;
}

/** Spend only the surplus after reserving the delivered prefix and cursor.
 * Keep a native projection and its original attribution/omissions together.
 * No requery, reconstruction of previews, or access to the source body.
 * @param {ContextDirectoryItem} row @param {ContextDirectoryItem} base @param {number} limit */
function enrichDirectoryRow(row, base, limit) {
  if (jsonBytes(row) <= limit) return row;
  const {preview, ...noPreview} = row;
  if (preview && jsonBytes(noPreview) <= limit) return noPreview;
  let bounded = base;
  if (row.native || row.omittedMetadataFields?.some(nativeOmission)) {
    const marker = {...base, omittedMetadataFields:[...(base.omittedMetadataFields ?? []), 'native']};
    if (jsonBytes(marker) <= limit) bounded = marker;
  }
  if (preview) {
    const extra = {...bounded, preview};
    if (jsonBytes(extra) <= limit) return extra;
  }
  return bounded;
}

/**
 * Directory pages are structured technical data, never string excerpts.
 * Advance only by the number of rows actually delivered, at either budget.
 * @param {ContextItem} item @param {number} maxBytes
 * @returns {ContextItem | undefined}
 */
function boundHistoryPage(item, maxBytes) {
  const page = /** @type {import('../core/ports.js').ContextList} */ (item.value);
  // A known error or empty terminal page is technical metadata, not a
  // nonempty page stalled by bytes. Preserve it for the coverage report.
  if (page?.kind !== 'available' || page.items.length === 0) return undefined;
  const primary = page.items.map(primaryDirectoryRow);
  for (let count = primary.length; count > 0; count--) {
    const shortened = count < primary.length;
    const scanIndex = page.cursor.queryKey ? primary[count-1].scanIndex : page.cursor.index + count;
    // Never advance a filtered traversal by matched row count.
    if (shortened && (scanIndex === undefined || scanIndex <= page.cursor.index)) continue;
    const items = primary.slice(0, count);
    const candidate = {...item, value:{...page, items, ...(shortened && {
      nextCursor:{...page.cursor,index:/** @type {number} */(scanIndex)},
      ...(page.scanned !== undefined && {scanned:/** @type {number} */(scanIndex)-page.cursor.index})})}};
    let remaining = maxBytes - jsonBytes(candidate);
    if (remaining < 0) continue;
    for (let i = 0; i < count && remaining > 0; i++) {
      if (items[i] === page.items[i]) continue;
      const before = jsonBytes(items[i]);
      items[i] = enrichDirectoryRow(page.items[i], items[i], before + remaining);
      remaining -= jsonBytes(items[i]) - before;
    }
    return candidate;
  }
  /** @type {ContextItem} */
  const marker = {...item, completeness: 'unavailable', value: {kind:'unavailable', reason:'budget'}};
  return jsonBytes(marker) <= maxBytes ? marker : undefined;
}

/**
 * Extend an already bounded representation with as much receipt metadata as
 * fits. Never shorten its value to make room for an optional report array.
 * @param {ContextItem} bounded
 * @param {NonNullable<ContextItem['resultAttribution']>} resultAttribution
 * @param {number} maxBytes
 * @returns {ContextItem}
 */
function projectResultAttribution(bounded,resultAttribution,maxBytes){
  const full={...bounded,resultAttribution};
  const {reports,...identity}=resultAttribution;
  const truncated=(resultAttribution.reportsTotal??reports.length)>reports.length;
  // A scoped Worker projection can already have discarded a provably
  // impossible report prefix. Preserve the same partial-attribution marker
  // and count that full-history packing would have emitted.
  if(!truncated&&jsonBytes(full)<=maxBytes)return full;
  const omittedMetadataFields=[...new Set([...(bounded.omittedMetadataFields??[]),'resultAttribution.reports'])];
  /** @param {number} count */
  const partial=count=>({...bounded,omittedMetadataFields,
    resultAttribution:{...identity,reports:count?reports.slice(-count):[],reportsTotal:resultAttribution.reportsTotal??reports.length}});
  let low=0,high=truncated?reports.length:reports.length-1;
  /** @type {ContextItem | undefined} */
  let selected;
  while(low<=high){
    const mid=Math.floor((low+high)/2);
    const candidate=partial(mid);
    if(jsonBytes(candidate)<=maxBytes){selected=candidate;low=mid+1;}
    else high=mid-1;
  }
  if(selected)return selected;
  const marker={...bounded,omittedMetadataFields:[...new Set([...(bounded.omittedMetadataFields??[]),'resultAttribution'])]};
  // At an exact byte boundary, as for native metadata, prioritize access
  // to the body over an omission marker which cannot itself fit.
  return jsonBytes(marker)<=maxBytes?marker:bounded;
}

/** @param {ContextItem} item @param {number} maxBytes @param {number} [excerptLimit] @returns {ContextItem | undefined} */
export function boundContextItem(item, maxBytes, excerptLimit = maxExcerptBytes) {
  if (maxBytes <= 0) return undefined;
  if (!(typeof item.value === 'string' && item.value.length > maxBytes) && jsonBytes(item) <= maxBytes) return item;
  if (item.resultAttribution) {
    // Like native metadata, receipt attribution is optional presentation.
    // First keep the original bounded body, then use its remaining bytes for
    // technical metadata. Do not make the entire report array a prerequisite.
    const {resultAttribution, ...base}=item;
    const bounded=boundContextItem(base,maxBytes,excerptLimit);
    if(!bounded)return undefined;
    return projectResultAttribution(bounded,resultAttribution,maxBytes);
  }
  if(item.ref.startsWith('host:history-chunk:') && item.omittedMetadataFields?.some(nativeOmission)){
    return repackHistoryNative(item,maxBytes,false);
  }
  if (item.native) {
    const {native, ...base} = item;
    const bounded = boundContextItem(base, maxBytes, excerptLimit);
    return bounded && projectNativeMetadata(bounded, native, maxBytes);
  }
  if (item.source === 'host_observed' && item.ref.startsWith('host:history-page:')) {
    return boundHistoryPage(item, maxBytes);
  }
  if (item.ref.startsWith('host:history-chunk:')) {
    return boundRequestedByteChunk(item, maxBytes);
  }
  return excerptItem(item, maxBytes, excerptLimit);
}

/** @param {ContextItem} item */
// Literal user text is mandatory; derived attachment/skill directory rows
// are addressable technical history, not literal user messages.
export const isLiteralUserMessage = item => item.provenance?.kind === 'user' && !item.attemptId &&
  item.completeness==='complete'&&typeof item.value==='string'&&
  (item.receivedSequence===undefined||item.receivedSequence.index===0);

/** @param {string} ref @param {'missing' | 'budget'} unavailableReason @returns {ContextItem} */
export function unavailableContext(ref, unavailableReason) {
  return { ref, source: 'host_observed', completeness: 'unavailable', unavailableReason };
}

/**
 * Items are supplied in priority order. The byte limit applies to the optional
 * JSON records, including metadata, references and separators. Literal user
 * messages are mandatory; unavailable/missing references are optional and
 * may be represented only by a bounded aggregate when they do not fit.
 * Within each existing priority group, first pack bodies and then extend
 * represented records with optional receipt attribution from the same
 * remaining budget. This is not a second body-packing pass: no record is
 * reselected, reordered, enlarged, or given a separate quota.
 * @param {readonly ContextItem[]} items @param {number} maxBytes @param {boolean} keepRefs
 * @param {readonly number[]} [priorityEnds] existing group boundaries (exclusive indexes)
 * @param {boolean} [keepLiteral] whether literal user turns are mandatory here
 */
export function compactContext(items, maxBytes, keepRefs, priorityEnds=[], keepLiteral=true) {
  /** @type {ContextItem[]} */
  const context = [];
  let remaining = Math.max(0, maxBytes - 2);
  let omitted = 0, excerpted = 0, unrepresented = 0;
  const boundaries=new Set(priorityEnds);
  /** @type {{index:number,attribution:NonNullable<ContextItem['resultAttribution']>,shortened:boolean}[]} */
  const pendingAttribution=[];
  function enrich(){
    for(const {index,attribution,shortened} of pendingAttribution){
      const base=context[index],before=jsonBytes(base);
      const enriched=projectResultAttribution(base,attribution,before+remaining);
      remaining-=jsonBytes(enriched)-before;
      context[index]=enriched;
      if(!shortened&&enriched.resultAttribution!==attribution)excerpted++;
    }
    pendingAttribution.length=0;
  }
  for (const [index,item] of items.entries()) {
    if(boundaries.has(index))enrich();
    // Literal user instructions are not optional, even under a tiny budget.
    if (keepLiteral && isLiteralUserMessage(item)) {
      context.push(item);
      continue;
    }
    const {resultAttribution,...withoutAttribution}=item;
    const base=resultAttribution?withoutAttribution:item;
    const separator = context.length ? 1 : 0;
    const bounded = boundContextItem(base, remaining - separator);
    if (bounded) {
      if(resultAttribution)pendingAttribution.push({index:context.length,attribution:resultAttribution,shortened:bounded!==base});
      context.push(bounded);
      remaining -= jsonBytes(bounded) + separator;
      if (bounded !== base) excerpted++;
      continue;
    }
    omitted++;
    // A marker is optional too. Never copy an unbounded model-supplied ref
    // merely because its original item was too large.
    // For an unavailable record, prefer a compact marker with the original
    // technical reason. Drop bulky provenance only in this explicitly
    // incomplete representation; ContextPort can retrieve the source.
    const marker = !keepRefs ? undefined : item.completeness === 'unavailable'
      ? /** @type {ContextItem} */ ({
        ref: item.ref, source: item.source, completeness: 'unavailable',
        unavailableReason: item.unavailableReason,
      }) : unavailableContext(item.ref, 'budget');
    const markerBytes = marker ? jsonBytes(marker) + separator : Infinity;
    if (marker && markerBytes <= remaining) {
      context.push(marker);
      remaining -= markerBytes;
    } else {
      unrepresented++;
    }
  }
  enrich();
  return { context, omitted, excerpted, unrepresented };
}
