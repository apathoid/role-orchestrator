/** Copy an already accepted JSON payload across an Application ownership boundary. Accepted
 * containers are ordinary acyclic data; do not decode, normalize, freeze or
 * introduce another recursion limit. Own keys (including __proto__) already
 * exist in each shallow copy before replacement. No state or cache is retained.
 * @param {unknown} value @returns {unknown}
 */
export function copyAcceptedJson(value) {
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
