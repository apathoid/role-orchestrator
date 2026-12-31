import {canonicalWorkerSelection} from './worker-context-selection.js';
import {createHash} from 'node:crypto';

/** @import {Action} from '../core/contracts.js' */
/** @import {ContextItem} from '../core/observation.js' */
/** @import {Handoff} from './handoff.js' */
/** @import {SkillInstructions} from '../core/ports.js' */

// The handoff loads each skill once; the ProviderPort receives capabilities
// once each in first-use order. Preserve that order, not duplicates or the
// distinction between an omitted list and an empty one.
/** @param {readonly string[] | undefined} ids */
const optionalSelection = ids => ids?.length ? [...new Set(ids)] : undefined;

/**
 * A conservative identity of the effective delegate input, not a workspace
 * fingerprint. Transient attempt IDs and retry metadata are deliberately
 * excluded because the provider key explicitly refers to the earlier attempt.
 * Context facts, selected evidence, role/skill instructions and execution
 * constraints are included: when any of them changes, the old key is unsafe.
 *
 * @param {{handoff: Handoff, action: Action, context: readonly ContextItem[],
 *   instructions: readonly string[], skillInstructions: readonly SkillInstructions[],
 *   attachments: Handoff['attachments'], requiredCapabilities: readonly string[],approvalMode?:import('../core/ports.js').NativeSetting}} input
 */
export function workerRequestHash({handoff, action, context, instructions, skillInstructions, attachments, requiredCapabilities, approvalMode}) {
  const {actionId, retryOf, retryBasis, ...semanticAction} = {
    ...action, ...canonicalWorkerSelection(action),
    skills: optionalSelection(action.skills), requiredCapabilities: optionalSelection(action.requiredCapabilities),
  };
  const payload = {
    // Earlier hashes covered loaded skill text that the built-in renderer did
    // not send. Do not reuse that historical idempotency key for corrected input.
    ...(skillInstructions.length ? {skillDelivery: 'structured-v1'} : {}),
    semanticAction, objective: handoff.objective, expectedResult: handoff.expectedResult,
    continuationReference: handoff.continuationReference, instructions, skillInstructions,
    context, userConstraints: handoff.userConstraints, workspaceContext: handoff.workspaceContext,
    attachments, requiredCapabilities: [...requiredCapabilities].sort(), ...(approvalMode && {approvalMode}),
    authorityRef: handoff.authorityRef, profileId: handoff.profile.profileId,
    providerId: handoff.profile.providerId, model: handoff.profile.model,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}
