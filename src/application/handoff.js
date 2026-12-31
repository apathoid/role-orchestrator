import { workerContextSelection } from './worker-context-selection.js';
import { workerSourceIdentities } from './worker-source.js';
import { workerEligibility } from './configuration/catalog.js';
import { workspaceContextFor } from '../core/operation.js';
import { compactContext, unavailableContext } from './context-bundle.js';
import { coordinationFactWindow, operationHistory, resultAttribution } from './operation-history.js';
import { findingUseGuidance } from './finding-guidance.js';
/** @import {LookupStatus} from './recovery.js' */
/** @import {ContextItem} from '../core/observation.js' */
/** @import {Action} from '../core/contracts.js' */
/** @import {Operation, Reason} from '../core/operation.js' */
/** @import {Catalog, CatalogEntry, Invocation, SkillInstructions} from '../core/ports.js' */

/** @typedef {Omit<Invocation, 'attemptId' | 'signal' | 'timeoutMs' | 'idempotencyKey' | 'context'>} Handoff */

/** Keep only the selected attachment descriptors rather than collecting the
 * entire Operation's ordered-content history. Keep original order and
 * duplicate occurrences for the existing ambiguity/authority checks.
 * @param {Operation} operation @param {ReadonlySet<string>} selected
 * @returns {import('../core/ports.js').UserAttachment[]}
 */
function selectedAttachments(operation,selected){
  if(!selected.size)return [];
  /** @type {import('../core/ports.js').UserAttachment[]} */
  const attachments=operation.request.attachments.filter(item=>selected.has(item.ref));
  /** @param {Pick<import('../core/contracts.js').Request,'content'>} turn */
  function add(turn){
    for(const item of turn.content??[])
      if(item.kind!=='text'&&selected.has(item.ref))attachments.push(item);
  }
  add(operation.request);
  for(const event of operation.events)if(event.kind==='operation.continued')add(event.input);
  return attachments;
}

/**
 * The catalog and authority reference are supplied by the Host. Role and skill
 * instructions travel separately and cannot change the selected profile or grant.
 * Worker eligibility is decided here, before any reservation or provider call,
 * against the current catalog entries through the one shared predicate.
 * @param {Operation} operation
 * @param {Action} action
 * @param {readonly CatalogEntry[]} catalog
 * @returns {{kind: 'accepted', handoff: Handoff} | {kind: 'rejected', reason: Reason, resource: string, category: import('../core/operation.js').ActionFailureCategory}}
 */
export function prepareHandoff(operation, action, catalog) {
  /** @param {string} resource @param {import('../core/operation.js').ActionFailureCategory} category @returns {{kind: 'rejected', reason: Reason, resource: string, category: import('../core/operation.js').ActionFailureCategory}} */
  const missing = (resource, category) => ({
    kind: 'rejected', resource, category, reason: {
      code: 'CAPABILITY_UNAVAILABLE', operationId: operation.operationId, actionId: action.actionId,
      dispatchCertainty: 'not_sent', effect: 'none',
    },
  });

  const eligibility = workerEligibility(catalog, action);
  if (eligibility.kind === 'ineligible') return missing(eligibility.resource, eligibility.category);
  const instructions = [eligibility.role.instructions];
  // Describe knowledge independently of history, packing and transport.
  // This same literal instruction participates in the existing request hash.
  instructions.push(findingUseGuidance);
  /** @type {SkillInstructions[]} */
  const skillInstructions = [];
  // Explicit Action.skills are Host Catalog references only. An absent
  // provider-native skill is not an error and is never discovered or gated here.
  for (const id of new Set(action.skills ?? [])) {
    const skill = catalog.find(item => item.kind === 'skill' && item.value.id === id);
    if (skill?.kind !== 'skill') return missing(id, 'skill');
    const { version, unavailable, instructions: inline } = skill.value;
    const identity = { id, ...(version === undefined ? {} : { version }) };
    // Inline instructions are one complete source, not a second copy of the
    // dynamically loaded source. An explicitly unavailable source stays so.
    skillInstructions.push(unavailable ? { ...identity, status: 'unavailable', reason: unavailable }
      : typeof inline === 'string' && inline.length ? { ...identity, status: 'complete', instructions: inline }
      : { ...identity, status: 'unavailable', reason: 'not_loaded' });
  }

  const inline = new Set(action.contextRefs);
  const selected = new Set([...inline, ...(action.accessibleRefs ?? [])]);
  const attachments = selectedAttachments(operation,inline);
  const sources = workerSourceIdentities(operation, selected);
  const admittedAt = selected.size ? operation.events.findIndex(event => event.kind === 'controller.responded' &&
    event.decision.additions.some(candidate => candidate.actionId === action.actionId)) : -1;
  // When admission is the current tail, its source identities are exactly the
  // identities already computed above. Avoid projecting the same event prefix
  // a second time. If anything followed admission, retain the full comparison:
  // a later body can make an earlier address ambiguous or replace its source.
  if (admittedAt !== -1 && admittedAt + 1 < operation.events.length) {
    const admitted = workerSourceIdentities(operation, selected, admittedAt + 1);
    for (const [ref, source] of admitted) if (source !== sources.get(ref))
      return missing('worker_context_source_changed:' + ref, 'capability');
  }
  for (const ref of selected) if (sources.get(ref) === 'ambiguous')
    return missing('worker_context_source_ambiguous:' + ref, 'capability');
  return {
    kind: 'accepted', handoff: {
      kind: 'delegate', operationId: operation.operationId, actionId: action.actionId,
      objective: action.objective, instructions, ...(skillInstructions.length ? { skillInstructions } : {}),
      profile: eligibility.profile, workspaceContext: workspaceContextFor(operation),
      userConstraints: operation.request.userConstraints, authorityRef: operation.authorityRef,
      // Ordered content's descriptor and native block describe the same user
      // source. A standalone attachment with a history address is a different
      // source and must not accompany that selected record.
      attachments: attachments.filter(attachment => inline.has(attachment.ref) &&
        ('kind' in attachment || sources.get(attachment.ref)?.startsWith('attachment:'))),
      requiredCapabilities: action.requiredCapabilities,
      expectedResult: action.expectedResult, continuationReference: action.continuationReference,
    },
  };
}


/**
 * Materialize exactly one selected source per skill, preserving catalog identity
 * and the existing aggregate skill-text limit. Never silently substitute a
 * different version or imply delivery of missing material.
 * @param {readonly SkillInstructions[]} selected
 * @param {Catalog} catalog @param {number} maxBytes @param {AbortSignal} signal
 * @returns {Promise<SkillInstructions[]>}
 */
export async function materializeSkillInstructions(selected, catalog, maxBytes, signal) {
  /** @type {SkillInstructions[]} */
  const result = [];
  let remaining = maxBytes;
  for (const entry of selected) {
    signal.throwIfAborted();
    const identity = { id: entry.id, ...(entry.version === undefined ? {} : { version: entry.version }) };
    /** @param {string} reason @returns {SkillInstructions} */
    const unavailable = reason => ({ ...identity, status: 'unavailable', reason });
    let material = entry;
    if (entry.status === 'unavailable' && entry.reason === 'not_loaded') {
      if (!catalog.loadSkill) material = unavailable('loader_unavailable');
      else if (remaining < 1) material = unavailable('budget');
      else {
        try { material = await catalog.loadSkill(entry.id, remaining, signal); }
        catch { material = unavailable('source_unavailable'); }
      }
    }
    signal.throwIfAborted();
    if (!material || material.id !== entry.id) {
      result.push(unavailable('identity_mismatch'));
      continue;
    }
    if (material.status === 'unavailable') {
      result.push(unavailable(material.reason ?? 'resource_unavailable'));
      continue;
    }
    if (entry.version !== undefined && material.version !== entry.version) {
      result.push(unavailable('version_changed'));
      continue;
    }
    if ((material.status !== 'complete' && material.status !== 'truncated') ||
        typeof material.instructions !== 'string' || (material.status === 'complete' && !material.instructions)) {
      result.push(unavailable('resource_unavailable'));
      continue;
    }
    if (remaining < 1) {
      result.push(unavailable('budget'));
      continue;
    }
    let end = 0;
    for (const character of material.instructions) {
      const size = Buffer.byteLength(JSON.stringify(character)) - 2;
      if (size > remaining) break;
      remaining -= size;
      end += character.length;
    }
    result.push({ id: entry.id, ...(material.version === undefined ? {} : { version: material.version }),
      status: material.status === 'truncated' || end < material.instructions.length ? 'truncated' : 'complete',
      instructions: material.instructions.slice(0, end), ...(material.reason ? { reason: material.reason } : {}) });
  }
  return result;
}

/**
 * @param {Operation} operation @param {readonly string[]} refs @param {number} maxBytes
 * @param {ReadonlyMap<string, LookupStatus>} [lookups] @param {boolean} [projectText]
 * @param {readonly string[]} [accessibleRefs] @returns {ContextItem[] | undefined}
 */
export function handoffContext(operation, refs, maxBytes, lookups, projectText = false, accessibleRefs = []) {
  const {inline:selected, retrievalOnly:additionalRefs} = workerContextSelection(refs, accessibleRefs);
  const { facts, totals } = coordinationFactWindow(operation, lookups, 32);
  const includeFacts = facts.unresolvedAttempts.length || facts.cancellations.length || facts.effectUncertainties.length;
  const factsRef = 'host:operation-state';
  if (includeFacts) selected.delete(factsRef);
  /** @type {ContextItem | undefined} */
  let factsItem;
  if (includeFacts) {
    const capped = totals.unresolvedAttempts > facts.unresolvedAttempts.length ||
      totals.cancellations > facts.cancellations.length || totals.effectUncertainties > facts.effectUncertainties.length;
    factsItem = { ref: factsRef, source: 'host_observed', completeness: capped ? 'truncated' : 'complete',
      value: capped ? { totals, ...facts } : facts };
  }
  const additional = new Set();
  /** @type {Map<string, ContextItem>} */
  const found = new Map();
  if (selected.size || additionalRefs.size) {
    for (const item of operationHistory(operation, operation.events.length, projectText, undefined, {refs:new Set([...selected,...additionalRefs]),inline:selected})) {
      if (selected.has(item.ref) && !found.has(item.ref)) found.set(item.ref, item);
      if (additionalRefs.has(item.ref) && item.completeness !== 'unavailable') additional.add(item.ref);
    }
  }
  /** @type {ContextItem[]} */
  const mandatory = factsItem ? [factsItem] : [];
  if (additional.size) mandatory.push({
    ref: 'host:worker-history', source: 'host_observed', completeness: 'complete',
    value: { additionalContextRecords: additional.size },
  });
  const attachments = new Set(selectedAttachments(operation,selected).map(item => item.ref));
  const attribution = selected.size ? resultAttribution(operation,undefined,selected,maxBytes) : new Map();
  const records = [...selected].filter(ref => found.has(ref) || !attachments.has(ref))
    .map(ref => {
      const item=found.get(ref)??unavailableContext(ref,'missing');
      const report=attribution.get(ref);
      return report&&item.attemptId?{...item,resultAttribution:report}:item;
    });
  /** @returns {ContextItem[] | undefined} */
  function pack() {
    const minimumBytes = Buffer.byteLength(JSON.stringify(mandatory));
    if (!records.length) return minimumBytes <= maxBytes ? mandatory : undefined;
    const contextBytes = maxBytes - (mandatory.length ? minimumBytes - 1 : 0);
    if (contextBytes < 2) return undefined;
    let bounded = compactContext(records, contextBytes, true, [], false);
    if (bounded.unrepresented > 0) {
      // Reserve room for a single constant-size technical summary and compact
      // again. Use the maximal possible count to reserve enough decimal digits.
      /** @param {number} count @returns {ContextItem} */
      const summary = count => ({ ref: 'host:context-budget', source: 'host_observed',
        completeness: 'complete', value: { omitted: count, selected: records.length, maxBytes } });
      const requiredBytes = Buffer.byteLength(JSON.stringify([...mandatory, summary(records.length)]));
      if (requiredBytes > maxBytes) return undefined;
      // Any retained record also needs a separator before the summary.
      bounded = compactContext(records, Math.max(2, maxBytes - requiredBytes + 1), true, [], false);
      bounded.context.push(summary(bounded.unrepresented));
    }
    const { context } = bounded;
    context.push(...mandatory);
    return Buffer.byteLength(JSON.stringify(context)) <= maxBytes ? context : undefined;
  }
  const detailed = pack();
  if (detailed || !factsItem) return detailed;
  mandatory[0] = { ...factsItem, completeness: 'truncated', value: { totals } };
  return pack();
}
