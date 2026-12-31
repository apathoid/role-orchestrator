import { workerEligibility } from './configuration/catalog.js';
import { workerContextSelection } from './worker-context-selection.js';
import { admitFindings, checkAssessment, evidenceRefs, findingRef } from '../core/finding.js';
import { bindAssessmentEvidence, bindFindingEvidence, evidenceAliases } from './evidence-identity.js';

/** @import {Event} from '../core/operation.js' */
/** @import {Observation} from '../core/observation.js' */
/** @import {ControllerPreflight, PreflightResult} from '../core/ports.js' */

/**
 * Advisory technical reference check, called only AFTER the pending proposal
 * has been registered. No durable mutation, admission, or secondary journal.
 *
 * Historical refs are indexed once. Request only referenced identities from
 * the live owner, since the observation window can rotate between proposals.
 *
 * @param {{requestId:string,attachments?:readonly {ref:string}[],events:readonly Event[],observations:readonly Observation[],
 *   lookup?:(ref:string)=>Observation|undefined,resolveAlias?:(ref:string)=>string,
 *   profileId:string,isActive:()=>boolean,ownFindingRefs?:ReadonlySet<string>,catalog?:()=>readonly import('../core/ports.js').CatalogEntry[]}} scope
 * @returns {ControllerPreflight}
 */
export function bindControllerPreflight({requestId, attachments = [], events, observations, lookup, resolveAlias, profileId, isActive,ownFindingRefs,catalog}) {
  const historical = evidenceRefs(requestId, events);
  // Attachment identities are context selections, not evidence references.
  const attachmentRefs = new Set(attachments.map(item=>item.ref));
  const current = lookup ?? (ref => observations.find(item => item.ref === ref));
  /** @param {unknown} candidate @returns {PreflightResult} */
  return candidate => {
    if (!isActive()) return {kind:'unchecked',reason:'closed',advisory:true};
    try {
      const value = /** @type {import('../core/contracts.js').Decision} */ (candidate);
      const assessment = value.finalAssessment;
      const requirements = assessment?.requirements ?? [];
      const count = (value.findings ?? []).reduce((sum, item) => sum + item.supports.length + (item.supersedes ? 1 : 0), 0) +
        value.additions.reduce((sum, item) => sum + item.contextRefs.length + (item.accessibleRefs?.length ?? 0), 0) +
        (assessment?.observationRefs.length ?? 0) + (assessment?.findingRefs.length ?? 0) +
        requirements.reduce((sum,item)=>sum + item.observationRefs.length + item.findingRefs.length,0);
      // The advisory check cannot impose an independent model-action quota.
      if (count > 512 || (value.findings?.length ?? 0) > 128 ||
          value.additions.length > 128 || requirements.length > 128) {
        return {kind:'unchecked',reason:'budget',advisory:true};
      }
      const bind = resolveAlias ?? evidenceAliases(observations);
      let ambiguous = false;
      /** @param {string} ref */
      const resolve = ref => {
        const mapped = bind(ref);
        if (mapped !== ref && (historical.observations.has(ref) || historical.findings.has(ref) || ownFindingRefs?.has(ref) || current(ref))) {
          ambiguous = true;
        }
        return mapped;
      };
      const findings = bindFindingEvidence(value.findings ?? [], resolve)
        .map(item => ({...item,author:profileId}));
      const assessmentValue = assessment && {
        ...bindAssessmentEvidence(assessment,resolve),author:profileId,
      };
      const actions = value.additions.map(item => {
        const {inline, retrievalOnly} = workerContextSelection(item.contextRefs, item.accessibleRefs, resolve);
        return {refs:[...inline, ...retrievalOnly]};
      });
      // admitFindings mutates its passed sets. Materialize only the canonical
      // refs that this Intent can possibly read or collide with.
      const relevant = new Set();
      for (const item of findings) {
        relevant.add(findingRef(item));
        for (const ref of item.supports) relevant.add(ref);
        if (item.supersedes) relevant.add(item.supersedes);
      }
      if (assessmentValue) for (const entry of [assessmentValue, ...assessmentValue.requirements]) {
        for (const ref of entry.observationRefs) relevant.add(ref);
        for (const ref of entry.findingRefs) relevant.add(ref);
      }
      for (const action of actions) for (const ref of action.refs) relevant.add(ref);
      /** @type {import('../core/finding.js').EvidenceRefs} */
      const refs = {observations:new Set(),rawObservations:new Set(),findings:new Set(),findingOutputs:new Set()};
      for (const ref of relevant) {
        const item = current(ref);
        if (historical.observations.has(ref) || item) refs.observations.add(ref);
        if (historical.rawObservations.has(ref) || (item && !item.summary)) refs.rawObservations.add(ref);
        if (historical.findings.has(ref)||ownFindingRefs?.has(ref)) refs.findings.add(ref);
        if (historical.findingOutputs.has(ref)) refs.findingOutputs.add(ref);
      }
      /** @type {Extract<PreflightResult,{kind:'checked'}>['issues']} */
      const issues = [];
      if(catalog){
        const entries=catalog();
        for(const [index,action] of value.additions.entries()){
          const eligibility=workerEligibility(entries,action);
          if(eligibility.kind==='ineligible')issues.push({
            path:'$.additions['+index+'].'+(eligibility.category==='role'?'roleId':'profileId'),
            expected:'eligible Worker role/profile assignment: '+eligibility.resource,
          });
        }
      }
      const findingError = admitFindings(refs,findings,'$.findings',profileId);
      if (findingError) issues.push({
        path:findingError.path,expected:findingError.expected,
      });
      if (!findingError && assessmentValue) {
        const assessmentError = checkAssessment(refs,assessmentValue,profileId);
        if (assessmentError) issues.push({
          path:assessmentError.path,expected:assessmentError.expected,
        });
      }
      // Evidence identity is not the complete selectable context inventory.
      // An unknown reference here may be a valid user skill or another
      // context projection. Preserve evidence feedback, but do not claim
      // absence without a complete invocation-scoped identity source.
      if (!issues.length && !ambiguous && actions.some(action=>action.refs.some(ref=>
        !refs.observations.has(ref) && !refs.findings.has(ref) && !attachmentRefs.has(ref)))) {
        return {kind:'unchecked',reason:'unavailable',advisory:true};
      }
      if (ambiguous) issues.push({
        path:'$',expected:'explicit internal references for ambiguous evidence names',availability:'ambiguous',
      });
      return {kind:'checked',issues,omittedCount:0,advisory:true};
    } catch {
      // Any failure loses only optional feedback, not the registered proposal.
      return {kind:'unchecked',reason:'unavailable',advisory:true};
    }
  };
}
