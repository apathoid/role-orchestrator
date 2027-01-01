/** Provider-neutral decisions over already witnessed technical facts. These
 * functions do not interpret transport errors, accept receipts, or authorize a
 * provider invocation. Application still checks the exact owner/generation;
 * native adapters still establish target, negotiation and delivery facts. */

/** @typedef {'none'|'known'|'unknown'|'conflict'} Obligation */
/** @typedef {'none'|'possible_known'|'possible_unknown'|'acquired'|'unaddressable'} Acquired */
/** @typedef {'unproved'|'closed'|'absent'} Disposition */
/** @typedef {'ordinary'|'stop'|'deadline'|'shutdown'} Terminal */
/** @typedef {'detached'|'pending'|'expired'} Local */
/** @import {DispatchCertainty} from './operation.js' */

/** Prompt transmission is independent of native release and withdrawal.
 * @param {DispatchCertainty} certainty @param {boolean} addressedStop */
export function primaryInputDisposition(certainty,addressedStop){
  if(certainty==='sent')return 'delivered';
  if(addressedStop)return 'withdrawn';
  return certainty==='not_sent'?'due':'held_uncertain';
}

/** A contradictory later assertion does not replace accepted delivery.
 * @param {DispatchCertainty} earlier @param {DispatchCertainty} later */
export function refineDelivery(earlier,later){
  if(earlier==='unknown')return later;
  if(later==='unknown'||earlier===later)return earlier;
}

/** Disposition of the exact current target, not its predecessor.
 * @param {Acquired} acquisition @param {Disposition} disposition @returns {Obligation} */
export function acquiredObligation(acquisition,disposition){
  if(acquisition==='none'||disposition!=='unproved')return 'none';
  return acquisition==='possible_unknown'||acquisition==='unaddressable'?'unknown':'known';
}

/** Unresolved resources cannot be combined into an invented address.
 * @param {Obligation|'released'} prior @param {boolean} priorRetired
 * @param {Obligation} current @param {boolean} sameTarget @returns {Obligation} */
export function combineObligations(prior,priorRetired,current,sameTarget){
  if(sameTarget)return current;
  if(priorRetired||prior==='released'||prior==='none')return current;
  return current==='none'?prior:'conflict';
}

/** A closed bounded native address is eligible for a new grant only across
 * the ordinary completed or explicitly addressed Stop boundary. The passed
 * close candidate must already be exact; this does not prove its existence.
 * @param {boolean} closedCandidate @param {Terminal} terminal
 * @param {DispatchCertainty} delivery @param {boolean} completed @param {boolean} promptEnded */
export function permitsNewReuse(closedCandidate,terminal,delivery,completed,promptEnded){
  return closedCandidate && (terminal==='ordinary'&&delivery==='sent'&&completed ||
    terminal==='stop'&&(promptEnded||delivery==='not_sent'));
}

/** Independent local-owner and active-grant constraints precede route choice.
 * @param {boolean} authorized @param {Local} local */
export function controllerAdmission(authorized,local){
  if(!authorized)return 'DENIED';
  if(local==='pending')return 'WAIT_LOCAL';
  if(local==='expired')return 'LOCAL_UNCONFIRMED';
  return 'ADMITTED';
}

/** Capability projection over an already eligible prior route. Unknown
 * native availability must be negotiated by the adapter, not supplied as a
 * negative capability by Core. @param {Obligation} obligation
 * @param {boolean} release @param {boolean} restoreAndClose @param {boolean} freshAvailable */
export function nativeRoute(obligation,release,restoreAndClose,freshAvailable){
  if(obligation==='unknown'||obligation==='conflict')return 'FENCE';
  if(obligation==='known')return restoreAndClose?'PROBE':'RECOVERY_UNAVAILABLE';
  if(release&&restoreAndClose)return 'REUSE';
  return freshAvailable?'FRESH':'CAPABILITY_UNAVAILABLE';
}

/** Canonical normalized restriction. Its binding is opaque to Core; the
 * adapter independently establishes whether the exact native target is known.
 * This record predates the coordination-only flag in the ACP journal.
 * @param {string|false|undefined} binding @param {boolean} priorRetired */
export function recoveryClaim(binding,priorRetired){
  return {phase:'recovery_only',binding,priorRetired};
}
