import { decode, jsonValue } from '../core/decode.js';
import { createBoundedDelivery } from './delivery.js';

/** @import {ActivityEvent, ActivityNotice, ActivityScope, ActivityListener, ActivityCallback} from '../core/ports.js' */
/** @typedef {Extract<ActivityNotice, {kind: 'gap'}>} Gap */
/** @typedef {Pick<ReturnType<typeof createBoundedDelivery<ActivityEvent, Gap>>, 'enqueue'|'releaseDeferred'|'settleDeferred'|'close'|'finish'>} ActivityDelivery */
/** @typedef {{scope: ActivityScope, delivery: ActivityDelivery, accepting: boolean}} Subscriber */

const kinds = new Set(['reasoning', 'user_message', 'tool', 'plan', 'finding']);

/** @param {unknown} value */
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

/**
 * Combine ordered or interleaved loss summaries for one audience. A range
 * is known only when every omitted receipt belongs to one contiguous span.
 * @param {Gap} prior @param {Gap} extra @returns {Gap}
 */
export function mergeActivityGaps(prior, extra) {
  const droppedCount = prior.droppedCount + extra.droppedCount;
  const gap = {kind: /** @type {const} */ ('gap'), operationId: prior.operationId,
    droppedCount, reason: /** @type {const} */ ('overflow')};
  if (prior.attemptId !== extra.attemptId || !prior.sequenceRange || !extra.sequenceRange) return gap;
  const first = Math.min(prior.sequenceRange.first, extra.sequenceRange.first);
  const last = Math.max(prior.sequenceRange.last, extra.sequenceRange.last);
  return last - first + 1 === droppedCount ? {...gap, attemptId:prior.attemptId, sequenceRange:{first,last}} : gap;
}

/** @param {Gap | undefined} prior @param {ActivityEvent} event @returns {Gap} */
function gapFor(prior, event) {
  const extra = {kind: /** @type {const} */ ('gap'), operationId:event.operationId, droppedCount:1,
    reason: /** @type {const} */ ('overflow'), attemptId:event.attemptId,
    sequenceRange:{first:event.sequence,last:event.sequence}};
  return prior ? mergeActivityGaps(prior, extra) : extra;
}

/**
 * Ephemeral delivery only: no state writer, model call, evidence or replay.
 * The callback is bound by the coordinator, not by provider-supplied IDs.
 */
export function createActivityStream() {
  /** @type {Set<Subscriber>} */
  const subscribers = new Set();
  /** @type {Map<string, number>} */
  const held = new Map();
  let closed = false;

  /** @param {ActivityScope} scope @param {ActivityDelivery} delivery */
  function attach(scope, delivery) {
    if (closed) throw new Error('Activity stream is closed');
    const sub = {scope: {...scope}, delivery, accepting: true};
    subscribers.add(sub);
    return Object.assign(() => {
      subscribers.delete(sub);
      delivery.close();
    }, { finish: () => {
      // Finish remains eligible for hold resolution but takes no new activity.
      const result = delivery.finish();
      if (sub.accepting) {
        sub.accepting = false;
        void result.then(() => subscribers.delete(sub));
      }
      return result;
    } });
  }

  /** @param {string} operationId @param {object} source @param {boolean} discard */
  function settleDeferred(operationId, source, discard) {
    if (!held.has(operationId)) return;
    for (const sub of subscribers) {
      if (sub.scope.operationId === operationId) sub.delivery.settleDeferred(source, discard);
    }
  }

  return {
    /** Hold accepted provider activity until queued cancellation admission settles.
     * @param {string} operationId */
    hold(operationId) {
      if (closed) return () => {};
      held.set(operationId, (held.get(operationId) ?? 0) + 1);
      let released = false;
      return () => {
        if (released || closed) return;
        released = true;
        const pending = held.get(operationId) ?? 0;
        if (pending > 1) {
          held.set(operationId, pending - 1);
          return;
        }
        held.delete(operationId);
        for (const sub of subscribers) {
          if (sub.scope.operationId === operationId) sub.delivery.releaseDeferred();
        }
      };
    },
    /** @param {string} operationId @param {AbortSignal} owner */
    discardHeld(operationId, owner) {
      settleDeferred(operationId, owner, true);
    },
    /** @param {string} operationId @param {AbortSignal} owner */
    retireHeld(operationId, owner) {
      settleDeferred(operationId, owner, false);
    },
    attach,
    /** Trusted in-process consumer; transports must scope this using their existing ownership.
     * @param {ActivityScope} scope @param {ActivityListener} listener */
    subscribe(scope, listener) {
      if (typeof scope.operationId !== 'string' || !scope.operationId ||
          (scope.attemptId !== undefined && (typeof scope.attemptId !== 'string' || !scope.attemptId)) ||
          typeof listener !== 'function') throw new TypeError('Invalid activity subscription');
      return attach(scope, createBoundedDelivery(listener, gapFor, mergeActivityGaps));
    },
    /**
     * @param {{operationId: string, attemptId: string, profileId: string, providerId: string, actionId?:string, invocationKind?:'controller'|'delegate'}} source
     * @param {() => boolean} isActive
     * @param {() => void} [beforeDelivery]
     * @param {AbortSignal} [owner] The execution owner explicitly aborted by Stop.
     * @returns {ActivityCallback}
     */
    bind(source, isActive, beforeDelivery, owner) {
      const identity = { operationId: source.operationId, attemptId: source.attemptId,
        profileId: source.profileId, providerId: source.providerId,
        ...(source.actionId!==undefined&&{actionId:source.actionId}),...(source.invocationKind!==undefined&&{invocationKind:source.invocationKind}) };
      let sequence = 0;
      /** @type {ActivityCallback} */
      const report = item => {
        try {
          if (closed || owner?.aborted || !item || !kinds.has(item.kind)) return;
          const current = ++sequence;
          const matching = [...subscribers].filter(sub => sub.accepting && sub.scope.operationId === identity.operationId &&
            (sub.scope.attemptId === undefined || sub.scope.attemptId === identity.attemptId));
          if (!matching.length) return;
          if (!isActive()) return;
          const parsed = decode(jsonValue, item.payload);
          if (parsed.kind !== 'accepted') return;
          /** @type {ActivityEvent} */
          const event = { ...identity, source: 'provider_activity', sequence: current, kind: item.kind,
            payload: parsed.value,
            ...(typeof item.nativeId === 'string' && { nativeId: item.nativeId }),
            ...(typeof item.nativeKind === 'string' && { nativeKind: item.nativeKind }) };
          const bytes = Buffer.byteLength(JSON.stringify(event));
          freeze(event);
          beforeDelivery?.();
          if (closed || owner?.aborted || !isActive()) return;
          const deferred = held.has(identity.operationId) ? {source:owner} : undefined;
          for (const sub of matching) {
            if (sub.accepting && subscribers.has(sub)) sub.delivery.enqueue(event, bytes, deferred);
          }
        } catch { /* Malformed/oversized activity is never a provider failure. */ }
      };
      // decode(jsonValue) creates the owned copy only for a matching subscriber.
      return Object.assign(report, { acceptsBorrowedPayload: /** @type {const} */ (true) });
    },
    close() {
      closed = true;
      held.clear();
      for (const sub of subscribers) sub.delivery.close();
      subscribers.clear();
    },
  };
}
