/** @import {Observation} from '../core/observation.js' */

/** Accepted observations share the same objects in receipt order and in the
 * live positional index. A removed observation leaves an empty absolute slot.
 */
export function invocationObservations() {
  /** @type {Observation[]} */
  const observations = [];
  /** @type {Map<number,Observation>} */
  const indexed = new Map();
  /** @type {Map<string,number>} */
  const positions = new Map();
  const requiredDescriptors = new Set();
  /** @type {Set<(item:Observation)=>void>} */
  const discarded = new Set();
  let nextPosition = 0;
  /** @param {string} ref */
  const lookup = ref => indexed.get(positions.get(ref) ?? -1);

  return {
    observations,
    lookup,
    positions: {
      total: () => nextPosition,
      /** @param {number} position */
      at: position => indexed.get(position),
      /** @param {string} ref */
      indexOf: ref => positions.get(ref) ?? -1,
      // Derived readers may borrow a payload only until its accepted
      // observation is removed or replaced. Notify on the actual mutation,
      // not on the adapter's check-only capacity probe.
      /** @param {(item:Observation)=>void} release */
      onDiscard(release) {
        discarded.add(release);
        return ()=>{discarded.delete(release);};
      },
    },
    /** @param {Observation} item */
    append(item) {
      const position = nextPosition++;
      observations.push(item);
      indexed.set(position,item);
      positions.set(item.ref,position);
      for (const ref of item.summary?.coveredObservationRefs ?? []) {
        if (positions.has(ref)) requiredDescriptors.add(ref);
      }
    },
    /** @param {string} ref */
    requiredDescriptor: ref => requiredDescriptors.has(ref),
    /** @param {Observation} item */
    remove(item) {
      const position = positions.get(item.ref);
      if (position === undefined || requiredDescriptors.has(item.ref)) return false;
      observations.splice(observations.indexOf(item),1);
      positions.delete(item.ref);
      indexed.delete(position);
      for(const release of discarded)release(item);
      return true;
    },
    /** @param {Observation} item @param {Observation} descriptor */
    replace(item,descriptor) {
      const position = positions.get(item.ref);
      if (position === undefined) return;
      observations[observations.indexOf(item)] = descriptor;
      indexed.set(position,descriptor);
      for(const release of discarded)release(item);
    },
  };
}
