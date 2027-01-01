/** Model projection is independent of evidence admission and storage. Historical
 * recovery receipts predate the visibility flag; their trusted transport alias
 * is retained only for compatibility, never interpreted as session authority.
 * @param {import('../core/observation.js').Observation} item */
export function coordinationOnly(item) {
  return item.source==='host_observed' && item.provenance?.kind==='host_transport' &&
    (item.provenance.coordinationOnly===true || item.providerRef==='acp-recovery-disposition');
}
