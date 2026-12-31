/** @import {Action} from '../core/contracts.js' */

/**
 * Inline order affects presentation and byte packing; first occurrence wins.
 * Retrieval-only grants are a set, and inline entries already grant retrieval.
 * Resolve every supplied spelling before collapsing it (resolution can also
 * report collisions with a historical identity).
 * @param {readonly string[]} refs @param {readonly string[]} [accessible]
 * @param {(ref:string)=>string} [resolve]
 */
export function workerContextSelection(refs, accessible = [], resolve) {
  const inline = new Set(resolve ? refs.map(resolve) : refs);
  const retrievalOnly = new Set();
  for (const ref of accessible) {
    const bound = resolve ? resolve(ref) : ref;
    if (!inline.has(bound)) retrievalOnly.add(bound);
  }
  return {inline, retrievalOnly};
}

/**
 * Stable representation for admitted actions and new dispatch hashes.
 * Prior dispatch receipts are never normalized or rewritten.
 * @param {Pick<Action,'contextRefs'|'accessibleRefs'>} action @param {(ref:string)=>string} [resolve]
 */
export function canonicalWorkerSelection(action, resolve) {
  const {inline, retrievalOnly} = workerContextSelection(action.contextRefs, action.accessibleRefs, resolve);
  return {contextRefs:[...inline], accessibleRefs:retrievalOnly.size ? [...retrievalOnly].sort() : undefined};
}
