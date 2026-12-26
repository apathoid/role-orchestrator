import { arrayOf, decode, id, invalid, optional, record, text } from './decode.js';

/** @import {Event} from './operation.js' */
/** @import {FieldError} from './decode.js' */

const finding = record({
  findingId: id, author: id, claim: id, subject: id,
  supports: arrayOf(id), uncertainties: arrayOf(text), supersedes: optional(id),
});

export const findings = arrayOf(finding);

// One non-disclosing explanation for all new-note identity collisions.
export const findingIdentityExpectation = 'a findingId not already in use in this Operation or batch. Previously saved notes need not be resubmitted; refer to relevant saved notes by canonical refs, or revise with a new findingId and supersedes.';

/** Bind only trusted author and the same empty-array defaults as ControllerIntent.
 * @param {unknown} input @param {string} author */
export function decodeFindingPublication(input,author) {
  const item = record({findingId:id,author:optional(id),claim:id,subject:id,
    supports:optional(arrayOf(id)),uncertainties:optional(arrayOf(text)),supersedes:optional(id)});
  return decode((value,path)=>{
    const envelope=record({findings:(input,at)=>{
      if(!Array.isArray(input)||!input.length||input.length>32)invalid(at,'an array of 1–32 Findings');
      return arrayOf(item)(input,at);
    }})(value,path);
    return envelope.findings.map((entry,index)=>{
      if(entry.author!==undefined&&entry.author!==author)invalid(path+'.findings['+index+'].author','the reporting model profile id');
      return finding({...entry,author,supports:entry.supports??[],uncertainties:entry.uncertainties??[]},path+'.findings['+index+']');
    });
  },input);
}

/** @param {Event} event */
export function observationOwner(event) {
  if(event.kind==='attempt.outcome')return event.outcome.attemptId;
  if(event.kind==='findings.published')return event.attemptId;
}

/** @param {readonly Event[]} events @param {string} attemptId @returns {import('./observation.js').Observation[]} */
export function attemptObservations(events,attemptId) {
  return events.flatMap(event=>(event.kind==='attempt.outcome'||event.kind==='findings.published')&&
    observationOwner(event)===attemptId ? event.observations??[] : []);
}

/** @typedef {ReturnType<typeof finding>} Finding */
/** @typedef {{observations: Set<string>, rawObservations: Set<string>, findings: Set<string>, findingOutputs: Set<string>}} EvidenceRefs */
/** @typedef {Pick<Extract<Event, {kind: 'attempt.outcome'}>, 'kind' | 'outcome' | 'observations'>} OutcomeEvidence */

/** @param {Finding} item */
export const findingRef = item => 'finding:' + item.findingId;

/** @param {Event} event */
export function eventFindings(event) {
  if (event.kind === 'attempt.outcome' || event.kind === 'findings.published') return event.findings;
  if (event.kind === 'controller.responded') return event.decision.findings;
}

/** @param {Event} event */
export function standaloneHistoryReference(event) {
  if (event.kind === 'operation.continued') return { ref: event.input.requestId, field: '.input.requestId' };
  if (event.kind === 'operation.waiting' && event.waiting.kind === 'question') {
    return { ref: event.waiting.questionId, field: '.waiting.questionId' };
  }
  if (event.kind === 'controller.responded') return { ref: 'decision:' + event.decision.decisionId, field: '.decision.decisionId' };
  if (event.kind === 'operation.finished') return { ref: 'assessment:' + event.eventId, field: '.eventId' };
}

/** Additional user-owned journal addresses. Kept separate from replay's
 * historical identity validation so snapshots accepted by older versions
 * remain readable; admission checks these for every new event.
 * @param {Pick<import('./contracts.js').Request,'requestId'|'content'|'agentSkill'>} input
 * @param {(ref: string) => boolean} visit */
export function someUserContextIdentity(input, visit) {
  return Boolean(input.content?.some(item => item.kind !== 'text' && visit(item.ref)) ||
    (input.agentSkill && visit('host:user-skill:' + input.requestId)));
}

/** @typedef {{owner?: string, body: boolean}} ContextIdentity */

/** Standalone addresses are exclusive. An Attempt may repeat its pointers
 * and associate one body with each address it owns.
 * @param {ContextIdentity | undefined} prior @param {string | undefined} owner @param {boolean} body
 */
export function contextIdentityConflict(prior, owner, body) {
  return prior !== undefined && (owner === undefined || prior.owner !== owner || (body && prior.body));
}

/** @param {Map<string, ContextIdentity>} identities @param {string} ref
 * @param {string | undefined} owner @param {boolean} body
 */
export function registerContextIdentity(identities, ref, owner, body) {
  const prior = identities.get(ref);
  if (contextIdentityConflict(prior, owner, body)) return false;
  if (!prior || body) identities.set(ref, { owner, body });
  return true;
}

/**
 * Visit canonical journal addresses in their registration order. References
 * to existing records (such as Finding supports) do not claim an address.
 * @param {Event} event
 * @param {(ref: string, owner: string | undefined, body: boolean, field: string, index?: number) => boolean} visit
 */
export function someContextIdentity(event, visit) {
  if (event.kind === 'attempt.outcome') {
    const { attemptId, outputRefs } = event.outcome;
    if (outputRefs.some((pointer, index) => visit(pointer.ref, attemptId, false, '.outcome.outputRefs', index))) return true;
  }
  if (event.kind === 'attempt.outcome' || event.kind === 'findings.published') {
    const owner = observationOwner(event);
    if (event.observations?.some((body, index) => visit(body.ref, owner, true, '.observations', index))) return true;
  }
  const field = event.kind === 'controller.responded' ? '.decision.findings' : '.findings';
  if (eventFindings(event)?.some((item, index) => visit(findingRef(item), undefined, false, field, index))) return true;
  const standalone = standaloneHistoryReference(event);
  return standalone !== undefined && visit(standalone.ref, undefined, false, standalone.field);
}

/** @param {EvidenceRefs} refs @param {Event | OutcomeEvidence} event */
export function recordObservationRefs(refs, event) {
  /** @param {string} ref */
  function raw(ref) {
    refs.observations.add(ref);
    refs.rawObservations.add(ref);
  }
  if (event.kind === 'attempt.outcome' || event.kind === 'findings.published') {
    for (const item of event.observations ?? []) {
      if (item.summary) refs.observations.add(item.ref);
      else raw(item.ref);
    }
    for (const item of event.kind === 'attempt.outcome' ? event.outcome.outputRefs : []) {
      refs.observations.add(item.ref);
      if (item.kind === 'finding') refs.findingOutputs.add(item.ref);
    }
  } else {
    const standalone = standaloneHistoryReference(event);
    if (standalone) raw(standalone.ref);
  }
}

/** @param {string} requestId @param {readonly Event[]} [events] @returns {EvidenceRefs} */
export function evidenceRefs(requestId, events = []) {
  /** @type {EvidenceRefs} */
  const refs = { observations: new Set([requestId]), rawObservations: new Set([requestId]), findings: new Set(), findingOutputs: new Set() };
  for (const event of events) {
    recordObservationRefs(refs, event);
    for (const item of eventFindings(event) ?? []) refs.findings.add(findingRef(item));
  }
  return refs;
}

/**
 * Adds a whole batch to the temporary reference index only after all entries
 * are valid. Supports may cite earlier entries, so revisions cannot form cycles.
 * @param {EvidenceRefs} refs @param {readonly Finding[]} batch @param {string} path
 * @param {string} [author] @returns {FieldError | undefined}
 */
export function admitFindings(refs, batch, path, author) {
  const added = new Set();
  for (const [index, item] of batch.entries()) {
    const at = path + '[' + index + ']';
    /** @param {string} field @param {string} expected @returns {FieldError} */
    const error = (field, expected) => ({ code: 'INVALID_PROPOSAL', path: at + field, expected });
    if (author !== undefined && item.author !== author) return error('.author', 'the reporting model profile id');
    const ref = findingRef(item);
    if (refs.findings.has(ref) || refs.observations.has(ref) || added.has(ref)) {
      return error('.findingId', findingIdentityExpectation);
    }
    /** @param {string} ref */
    const hasFinding = ref => refs.findings.has(ref) || added.has(ref);
    for (const [index, support] of item.supports.entries()) {
      if (!hasFinding(support) && !refs.observations.has(support)) {
        return error('.supports[' + index + ']', 'an available observation or earlier finding in this operation');
      }
    }
    if (item.supersedes && !hasFinding(item.supersedes)) {
      return error('.supersedes', 'an earlier finding reference in this operation');
    }
    added.add(ref);
  }
  for (const ref of added) refs.findings.add(ref);
}

/** Validate the complete new durable batch against its exact journal prefix.
 * Bodies must be the structurally necessary support closure, in capture order.
 * @param {EvidenceRefs} refs @param {Extract<Event,{kind:'findings.published'}>} event
 * @param {string} author */
export function admitPublication(refs,event,author) {
  if(!event.findings.length)return false;
  const bodies=event.observations??[];
  const byRef=new Map(bodies.map(item=>[item.ref,item]));
  if(byRef.size!==bodies.length)return false;
  const needed=new Set(event.findings.flatMap(item=>item.supports));
  for(const ref of needed){
    const body=byRef.get(ref);
    if(body?.summary)for(const covered of body.summary.coveredObservationRefs)needed.add(covered);
  }
  for(const body of bodies){
    if(!needed.has(body.ref)||refs.observations.has(body.ref)||refs.findings.has(body.ref)||
      !body.provenance||body.source==='user')return false;
    if(body.summary){
      if(body.summary.author!==author||body.summary.coveredObservationRefs.some(ref=>!refs.rawObservations.has(ref)))return false;
    }else refs.rawObservations.add(body.ref);
    refs.observations.add(body.ref);
  }
  return !admitFindings(refs,event.findings,'$.findings',author);
}

/** @param {EvidenceRefs} refs @param {import('./contracts.js').Assessment} assessment @param {string} author
 * @returns {FieldError | undefined}
 */
export function checkAssessment(refs, assessment, author) {
  if (assessment.author !== author) {
    return { code: 'INVALID_PROPOSAL', path: '$.finalAssessment.author', expected: 'the reporting model profile id' };
  }
  const seen = new Set();
  for (const [index, requirement] of assessment.requirements.entries()) {
    if (seen.has(requirement.requirementId)) {
      return { code: 'INVALID_PROPOSAL', path: '$.finalAssessment.requirements[' + index + '].requirementId',
        expected: 'a unique requirement id in this assessment' };
    }
    seen.add(requirement.requirementId);
  }
  const items = [
    { value: assessment, path: '$.finalAssessment' },
    ...assessment.requirements.map((value, index) => ({ value, path: '$.finalAssessment.requirements[' + index + ']' })),
  ];
  for (const { value, path } of items) {
    const observation = value.observationRefs.findIndex(ref => !refs.observations.has(ref));
    const finding = value.findingRefs.findIndex(ref => !refs.findings.has(ref) && !refs.findingOutputs.has(ref));
    if (observation >= 0) return {
      code: 'INVALID_PROPOSAL',
      path: path + '.observationRefs[' + observation + ']', expected: 'an available observation in this operation',
    };
    if (finding >= 0) return {
      code: 'INVALID_PROPOSAL',
      path: path + '.findingRefs[' + finding + ']', expected: 'an available finding in this operation',
    };
  }
}
