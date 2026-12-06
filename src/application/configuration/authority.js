/** @import {AuthorityPort} from '../../core/ports.js' */

/**
 * Construct a grant from trusted host inputs. Profile scopes apply to calls the
 * Host dispatches, and the adapter owns its native tool permissions.
 * @param {{reference: string, origin: 'user' | 'provider', profileIds: readonly string[]}} grant
 * @returns {AuthorityPort & {origin: 'user' | 'provider', revoke: () => void}}
 */
export function createAuthorityGrant(grant) {
  const { reference, origin } = grant;
  if (!reference.trim()) throw new TypeError('Authority reference is required');
  const permitted = new Set(grant.profileIds);
  let revoked = false;
  return Object.freeze({
    reference,
    origin,
    authorize(referenceToCheck, profileId) {
      if (referenceToCheck !== reference) return 'PERMISSION_DENIED';
      if (revoked) return 'REVOKED';
      return permitted.has(profileId) ? 'ALLOWED' : 'PERMISSION_DENIED';
    },
    // A user grant manages its own durable Operations independently of
    // currently configured execution profiles. Provider grants retain their
    // existing narrower profile-based authorization.
    ...(origin==='user'&&{
      authorizeOperationManagement(/** @type {string} */ referenceToCheck){
        if(referenceToCheck!==reference)return /** @type {const} */ ('PERMISSION_DENIED');
        return revoked?/** @type {const} */ ('REVOKED'):/** @type {const} */ ('ALLOWED');
      },
    }),
    revoke() { revoked = true; },
  });
}
