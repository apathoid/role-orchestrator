export const deliveryMaxEvents = 128;
export const deliveryMaxBytes = 1024 * 1024;

/** @typedef {{source?: object}} Deferral */

/**
 * Bounded, ephemeral FIFO for a single consumer. One in-flight delivery
 * counts against the data budget; one separate slot is reserved for a gap.
 * Neither enqueue nor close waits for the consumer.
 * @template T
 * @template G
 * @param {(notice: T | G) => void | Promise<void>} listener
 * @param {(prior: G | undefined, dropped: T, count: number) => G} gapFor
 * @param {(prior: G, extra: G) => G} [mergeGaps] Required for deferrals with a cancellable source.
 */
export function createBoundedDelivery(listener, gapFor, mergeGaps) {
  /** @type {{value: T, bytes: number, deferred?: Deferral}[]} */
  const queue = [];
  /** @type {G | undefined} */
  let gap;
  // One pending gap, with compact contributions from live cancellable sources.
  /** @type {Map<object, {gap: G, count: number}>} */
  const deferredLosses = new Map();
  let gapDeferred = false;
  let bytes = 0, inFlight = 0, running = false, closed = false, finishing = false, dropped = 0, flightCount = 0, failed = 0;
  const drained = Promise.withResolvers();
  /** @type {Promise<number> | undefined} */
  let finishResult;
  function remaining() { return queue.length + dropped + flightCount + failed; }
  function close() {
    if (closed) return;
    closed = true;
    const omitted = remaining();
    queue.length = 0; bytes = 0; gap = undefined; dropped = 0;
    deferredLosses.clear();
    drained.resolve(omitted);
  }
  function ready() {
    return queue.length ? !queue[0].deferred : dropped > 0 && !gapDeferred;
  }
  function wake() {
    if (running || closed) return;
    if (!ready()) {
      if (finishing && !queue.length && !dropped) close();
      return;
    }
    running = true;
    queueMicrotask(() => { void drain(); });
  }
  async function drain() {
    try {
      while (!closed && ready()) {
        const entry = queue.shift();
        const notice = entry?.value ?? gap;
        if (notice === undefined) break;
        flightCount = entry ? 1 : dropped;
        if (!entry) { gap = undefined; dropped = 0; }
        inFlight = 1;
        try { await listener(notice); } catch { failed += flightCount; /* Best effort, independent of execution. */ }
        inFlight = 0; flightCount = 0;
        if (entry && !closed) bytes -= entry.bytes;
      }
    } finally {
      running = false;
      wake();
    }
  }
  /** @param {G} extra */
  function keepLoss(extra) {
    if (gap === undefined) gap = extra;
    else if (mergeGaps) gap = mergeGaps(gap, extra);
  }
  return {
    /** @param {T} value @param {number} size @param {Deferral} [deferred] */
    enqueue(value, size, deferred) {
      if (closed || finishing) return;
      if (dropped || queue.length + inFlight >= deliveryMaxEvents - 1 || size > deliveryMaxBytes - bytes) {
        const source = deferred?.source;
        if (source) {
          if (!mergeGaps) throw new TypeError('Cancellable delivery requires a gap merger');
          const portion = deferredLosses.get(source);
          deferredLosses.set(source, {gap:gapFor(portion?.gap, value, 1), count:(portion?.count ?? 0) + 1});
        } else gap = gapFor(gap, value, 1);
        dropped++;
        if (deferred) gapDeferred = true;
      } else {
        queue.push({ value, bytes: size, deferred });
        bytes += size;
      }
      wake();
    },
    releaseDeferred() {
      for (const entry of queue) entry.deferred = undefined;
      for (const portion of deferredLosses.values()) keepLoss(portion.gap);
      deferredLosses.clear();
      gapDeferred = false;
      wake();
    },
    /** @param {object} source @param {boolean} discard */
    settleDeferred(source, discard) {
      for (let index = queue.length - 1; index >= 0; index--) {
        const entry = queue[index];
        if (entry.deferred?.source !== source) continue;
        if (discard) {
          queue.splice(index, 1);
          bytes -= entry.bytes;
        } else entry.deferred = {};
      }
      const portion = deferredLosses.get(source);
      if (portion) {
        deferredLosses.delete(source);
        if (discard) dropped -= portion.count;
        else keepLoss(portion.gap);
      }
      if (!dropped) gapDeferred = false;
      wake();
    },
    close,
    /** Stop accepting new notices, allow the queued prefix/gap to drain.
     * The caller is a presentation transport, never the execution coordinator.
     * Returns the number of notices not confirmed delivered (callback failure or finish deadline).
     * @param {number} [timeoutMs]
     */
    finish(timeoutMs = 250) {
      if (finishResult) return finishResult;
      finishing = true;
      wake();
      const timer = setTimeout(close, timeoutMs);
      finishResult = drained.promise.then(omitted => { clearTimeout(timer); return omitted; });
      return finishResult;
    },
  };
}
