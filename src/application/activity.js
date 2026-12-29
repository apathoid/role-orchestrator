import { decode, jsonValue } from '../core/decode.js';
import { createBoundedDelivery, deliveryMaxBytes, deliveryMaxEvents } from './delivery.js';

/** @import {ProviderActivity, ActivityEvent, ActivityNotice, ActivityScope, ActivityListener, ActivityCallback} from '../core/ports.js' */
/** @typedef {Extract<ActivityNotice, {kind: 'gap'}>} Gap */
/** @typedef {{scope: ActivityScope, delivery: Pick<ReturnType<typeof createBoundedDelivery<ActivityEvent, Gap>>, 'enqueue'|'omit'|'close'>}} Subscriber */

const kinds = new Set(['reasoning', 'user_message', 'tool', 'plan', 'finding']);

/** @param {unknown} value */
function freeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
}

/**
 * Ephemeral delivery only: no state writer, model call, evidence or replay.
 * The callback is bound by the coordinator, not by provider-supplied IDs.
 */
export function createActivityStream() {
  /** @type {Set<Subscriber>} */
  const subscribers = new Set();
  /** @type {Map<string, {pending:number, bytes:number, overflow:boolean,
   *  items:{event:ActivityEvent,bytes:number,audience:Subscriber[]}[],
   *  gaps:Map<Subscriber,{first:ActivityEvent,count:number}>}>} */
  const held = new Map();
  let closed = false;

  /** @param {Subscriber} sub */
  function remove(sub) {
    subscribers.delete(sub);
    const batch = held.get(sub.scope.operationId);
    if (!batch) return;
    batch.gaps.delete(sub);
    for (const item of batch.items) item.audience = item.audience.filter(member => member !== sub);
  }

  /** @param {Subscriber} sub */
  function detach(sub) {
    sub.delivery.close();
    remove(sub);
  }

  /** @param {Gap | undefined} prior @param {ActivityEvent} event @param {number} count @returns {Gap} */
  function gapFor(prior, event, count) {
    if (!prior) return { kind: 'gap', operationId: event.operationId, droppedCount: count, reason: 'overflow',
      ...(count === 1 && {attemptId:event.attemptId, sequenceRange: {first: event.sequence, last: event.sequence}}) };
    prior.droppedCount += count;
    if (prior.attemptId !== event.attemptId || count !== 1 || !prior.sequenceRange ||
        prior.sequenceRange.last + 1 !== event.sequence) {
      delete prior.attemptId;
      delete prior.sequenceRange;
    } else prior.sequenceRange.last = event.sequence;
    return prior;
  }

  return {
    /** Hold accepted provider activity until queued cancellation admission settles.
     * @param {string} operationId */
    hold(operationId) {
      let batch = held.get(operationId);
      if (!batch) {
        batch = {pending:0, bytes:0, overflow:false, items:[], gaps:new Map()};
        held.set(operationId, batch);
      }
      batch.pending++;
      return () => {
        if (--batch.pending || held.get(operationId) !== batch) return;
        held.delete(operationId);
        for (const {event, bytes, audience} of batch.items) {
          for (const sub of audience) if (subscribers.has(sub)) sub.delivery.enqueue(event, bytes);
        }
        for (const [sub, gap] of batch.gaps) {
          if (subscribers.has(sub)) sub.delivery.omit(gap.first, gap.count);
        }
      };
    },
    /** @param {string} operationId */
    discardHeld(operationId) {
      held.delete(operationId);
    },
    /** @param {ActivityScope} scope @param {Subscriber['delivery']} delivery */
    attach(scope, delivery) {
      const sub = {scope: {...scope}, delivery};
      subscribers.add(sub);
      return () => { remove(sub); };
    },
    /** Trusted in-process consumer; transports must scope this using their existing ownership.
     * @param {ActivityScope} scope @param {ActivityListener} listener */
    subscribe(scope, listener) {
      if (closed) throw new Error('Activity stream is closed');
      if (typeof scope.operationId !== 'string' || !scope.operationId ||
          (scope.attemptId !== undefined && (typeof scope.attemptId !== 'string' || !scope.attemptId)) ||
          typeof listener !== 'function') throw new TypeError('Invalid activity subscription');
      const delivery = createBoundedDelivery(listener, gapFor);
      const sub = { scope: { operationId: scope.operationId, attemptId: scope.attemptId }, delivery };
      subscribers.add(sub);
      return Object.assign(() => detach(sub), { finish: () => {
        remove(sub);
        return delivery.finish();
      } });
    },
    /**
     * @param {{operationId: string, attemptId: string, profileId: string, providerId: string, actionId?:string, invocationKind?:'controller'|'delegate'}} source
     * @param {() => boolean} isActive
     * @param {() => void} [beforeDelivery]
     * @returns {ActivityCallback}
     */
    bind(source, isActive, beforeDelivery) {
      const identity = { operationId: source.operationId, attemptId: source.attemptId,
        profileId: source.profileId, providerId: source.providerId,
        ...(source.actionId!==undefined&&{actionId:source.actionId}),...(source.invocationKind!==undefined&&{invocationKind:source.invocationKind}) };
      let sequence = 0;
      /** @type {ActivityCallback} */
      const report = item => {
        try {
          if (closed || !item || !kinds.has(item.kind)) return;
          const current = ++sequence;
          const matching = [...subscribers].filter(sub => sub.scope.operationId === identity.operationId &&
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
          if (!isActive()) return;
          const batch = held.get(identity.operationId);
          if (!batch) {
            for (const sub of matching) sub.delivery.enqueue(event, bytes);
          } else if (batch.overflow || batch.items.length >= deliveryMaxEvents - 1 || bytes > deliveryMaxBytes - batch.bytes) {
            batch.overflow = true;
            for (const sub of matching) {
              if (!subscribers.has(sub)) continue;
              const gap = batch.gaps.get(sub);
              if (gap) gap.count++;
              else batch.gaps.set(sub, {first:{...identity, source:'provider_activity', kind:event.kind, sequence:current, payload:null}, count:1});
            }
          } else {
            batch.items.push({event, bytes, audience:matching});
            batch.bytes += bytes;
          }
        } catch { /* Malformed/oversized activity is never a provider failure. */ }
      };
      // decode(jsonValue) creates the owned copy only for a matching subscriber.
      return Object.assign(report, { acceptsBorrowedPayload: /** @type {const} */ (true) });
    },
    close() {
      closed = true;
      held.clear();
      for (const sub of subscribers) detach(sub);
    },
  };
}
