/** Model projection is independent of evidence admission and storage. Historical
 * recovery receipts predate the visibility flag; their trusted transport alias
 * is retained only for compatibility, never interpreted as session authority.
 * @param {import('../core/observation.js').Observation} item */
export function coordinationOnly(item) {
  // Ordinary records do not need source/body inspection merely to register
  // another record's positional identity in a scoped history traversal.
  if(item.provenance?.coordinationOnly!==true && item.providerRef!=='acp-recovery-disposition')return false;
  return item.source==='host_observed' && item.provenance?.kind==='host_transport';
}
