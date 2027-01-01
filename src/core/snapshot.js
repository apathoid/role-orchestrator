import { admitFindings, admitPublication, eventFindings, evidenceRefs, findings, recordObservationRefs, registerContextIdentity, someContextIdentity } from './finding.js';
import { action, assessment, decision, followup, outcome, reasonCode, request, userSettings } from './contracts.js';
import { jsonValue, arrayOf, boundedAllowedFields, boundedFieldHint, count, decode, id, invalid, measurement, nullable, oneOf, optional, record, text } from './decode.js';
import { contextItem } from './observation.js';
import { classifyOutcomeReport, resolveOutcome, sameRecord, validRejectedResult, validRegisteredObservationRefs, validModelResult, pendingControllerDecision, publicationGenerationAllowed, validOutcomeOrigin, validControllerBinding, controllerOwnership, validControllerNonTransfer, validControllerRestoreEvidence, validSetupDelivery, validControllerRelease, acceptedAssessmentSource, controllerConfirmation, controllerFailureWaiting } from './operation.js';

/** @import {Decoder, FieldError} from './decode.js' */
/** @import {Attempt, Event, LegacyControllerEvidenceReader, Operation} from './operation.js' */
/** @import {Admission} from './action-graph.js' */

/** @typedef {{kind: 'accepted', value: Operation} |
 *   {kind: 'corrupt', reason: FieldError} | {kind: 'unsupported_version', version: number}} SnapshotResult
 */

/**
 * @template {Record<string, Decoder<unknown>>} Variants
 * @param {string} discriminator @param {Variants} variants
 * @returns {Decoder<ReturnType<Variants[keyof Variants]>>}
 */
function tagged(discriminator, variants) {
  return (input, path) => {
    if (!input || typeof input !== 'object') return invalid(path, 'an object');
    const kind = Object.getOwnPropertyDescriptor(input, discriminator)?.value;
    if (typeof kind !== 'string' || !Object.hasOwn(variants, kind)) {
      return invalid(path + '.' + discriminator, Object.keys(variants).join(' | '));
    }
    return /** @type {ReturnType<Variants[keyof Variants]>} */ (variants[kind](input, path));
  };
}

const version = oneOf(1);
const cancellation = oneOf('client', 'user', 'shutdown', 'superseded', 'provider', 'orphaned');
const certainty = oneOf('sent', 'not_sent', 'unknown');
const status = oneOf('active', 'waiting', 'finished', 'cancelled');
const effect = oneOf('none', 'possible', 'confirmed', 'unknown');
const reason = record({
  code: reasonCode, operationId: id, actionId: optional(id), attemptId: optional(id),
  dispatchCertainty: optional(certainty), effect: optional(effect),
  profileId: optional(id), reasoningLevel: optional(id), availableLevels: optional(arrayOf(id)),
  reasoningCause: optional(id), resource: optional(id), feature:optional(oneOf('collaborationMode','approvalMode')),featureOption:optional(id),featureCause:optional(id),
});
const waiting = tagged('kind', {
  question: record({ kind: oneOf('question'), questionId: id, question: id }),
  technical: record({ kind: oneOf('technical'), reason }),
});
/** @type {Decoder<number>} */
const limit = (input, path) => count(input, path) || invalid(path, 'a positive safe integer');
const limits = record({ maxInvocations: nullable(limit), maxConcurrentInvocations: limit });
/** @param {unknown} value @param {string} path */
const nativeValue = (value, path) => typeof value === 'boolean' ? value : id(value,path);
const nativeSetting = record({id,source:oneOf('user','default'),nativeValue:optional(nativeValue),binding:optional(jsonValue)});
const acceptedSettings = record({profileId:id,providerId:id,model:id,configurationRef:id,
  overrides:optional(userSettings),approvalMappingsRef:optional(id),reasoningEffort:optional(nativeSetting),collaborationMode:optional(nativeSetting),approvalMode:optional(nativeSetting)});
const trusted = record({ authorityRef: id, configurationRef: id, limits, settings:optional(acceptedSettings) });
const reasoning = tagged('mode', {
  native: record({mode: oneOf('native'), level: optional(oneOf('native')), selectionSource: optional(oneOf('model','default','user'))}),
  selectable: record({mode: oneOf('selectable'), level: id, nativeValue: id,
    selectionSource: oneOf('model','default','user')}),
});
const route = record({ configurationRef: id, authorityRef: optional(id), profileId: id, providerId: id, model: id,
  idempotencyKey: optional(id), requestHash: optional(id), reasoning: optional(reasoning), reasoningBinding:optional(jsonValue),
  collaborationMode:optional(nativeSetting),approvalMode:optional(nativeSetting) });
const attemptFields = {
  attemptId: id, actionId: id, generation: count, reservedAt: measurement, reasoningDecisionId: optional(id),
  dispatchedAt: optional(measurement), route: optional(route), dispatchCertainty: certainty, cancellation: optional(cancellation),
};
/** @type {Decoder<Attempt>} */
const attempt = tagged('status', {
  reserved: record({ ...attemptFields, status: oneOf('reserved') }),
  dispatched: record({ ...attemptFields, status: oneOf('dispatched') }),
  terminal: record({ ...attemptFields, status: oneOf('terminal'), outcome, endedAt: measurement }),
});
/** @type {Decoder<Admission>} */
const admission = tagged('kind', {
  accepted: record({ kind: oneOf('accepted'), action, approval: optional(record({choice:optional(nativeSetting),setting:optional(nativeSetting)})) }),
  duplicate: record({ kind: oneOf('duplicate'), actionId: id }),
  rejected: record({
    kind: oneOf('rejected'), actionId: id, code: reasonCode, dependencyId: optional(id),
    reason: oneOf('identity', 'unknown_dependency', 'unavailable_dependency', 'cyclic_dependency'),
  }),
});
const eventFields = { eventId: id, operationId: id, receivedAt: measurement };
/** @type {Decoder<Event>} */
const event = tagged('kind', {
  'attempt.reserved': record({ ...eventFields, kind: oneOf('attempt.reserved'), attemptId: id, actionId: id, reasoningDecisionId: optional(id) }),
  'attempt.dispatched': record({ ...eventFields, kind: oneOf('attempt.dispatched'), attemptId: id, route: optional(route), controllerRouteFrom: optional(id) }),
  'attempt.cancel_requested': record({
    ...eventFields, kind: oneOf('attempt.cancel_requested'), attemptId: id, source: cancellation,
  }),
  'attempt.outcome': record({
    ...eventFields, kind: oneOf('attempt.outcome'), outcome, dispatchCertainty: certainty,
    observations: optional(arrayOf(contextItem)), registeredObservationRefs:optional(arrayOf(id)), findings: optional(findings), resultRef: optional(id), late: optional((input, path) => input === true ? /** @type {const} */ (true) : invalid(path, 'true')),
    statusLookup:optional((input,path)=>input===true?/** @type {const} */(true):invalid(path,'true')),
    controllerBinding: optional(id),
    controllerUntransferredFrom: optional(id), controllerCompletedReplacementFrom: optional(id),
    controllerRestoreResolvedFrom: optional(id), controllerRestoreUnresolvedFrom: optional(id),
    controllerRecoveryBinding: optional((input,path)=>input===false?false:id(input,path)),
    controllerSetupReleased: optional((input,path)=>input===true?/** @type {const} */(true):invalid(path,'true')),
    controllerSetupDeliveryOnly: optional((input,path)=>input===true?/** @type {const} */(true):invalid(path,'true')),
    controllerSetupSettled:optional((input,path)=>input===true?/** @type {const} */(true):invalid(path,'true')),
    controllerPriorRetired: optional((input,path)=>input===true?/** @type {const} */(true):invalid(path,'true')),
    controllerStop:optional((input,path)=>input===true?/** @type {const} */(true):invalid(path,'true')),
  }),
  'controller.released': record({...eventFields,kind:oneOf('controller.released'),attemptId:id,controllerBinding:id}),
  'findings.published':record({...eventFields,kind:oneOf('findings.published'),attemptId:id,findings,observations:optional(arrayOf(contextItem))}),
  'controller.responded': record({
    ...eventFields, kind: oneOf('controller.responded'), decision, attemptId: optional(id), admissions: optional(arrayOf(admission)),
  }),
  'controller.invalid_proposal': record({
    ...eventFields, kind: oneOf('controller.invalid_proposal'), attemptId: id, decisionId: optional(id),
    category: optional(oneOf('invalid_json','non_object','depth','schema_invalid','admission_invalid')),
    reason: (input,path) => {
      const {allowedFields,hint,...primary} = record({code: oneOf('INVALID_PROPOSAL'), path: id, expected: id,
        allowedFields: boundedAllowedFields, hint: boundedFieldHint})(input,path);
      return {...primary,...(allowedFields && {allowedFields}), ...(hint && {hint})};
    },
    result: optional(record({ref: id, representation: oneOf('reported_text', 'declared_value')})),
  }),
  'action.rejected': record({
    ...eventFields, kind: oneOf('action.rejected'), actionId: id, code: reasonCode, resource: optional(id),
    category: optional(oneOf('profile','role','skill','reasoning','adapter','capability','resource')),
  }),
  'action.deferred': record({
    ...eventFields, kind: oneOf('action.deferred'), actionId: id, code: reasonCode, resource: optional(id),
    category: optional(oneOf('profile','role','skill','reasoning','adapter','capability','resource')),
  }),
  'action.cancelled': record({ ...eventFields, kind: oneOf('action.cancelled'), actionId: id, source: cancellation }),
  'operation.waiting': record({ ...eventFields, kind: oneOf('operation.waiting'), waiting }),
  'operation.continued': record({ ...eventFields, kind: oneOf('operation.continued'), input: followup, trusted: optional(trusted) }),
  'operation.recovered': record({ ...eventFields, kind: oneOf('operation.recovered'), trusted }),
  'operation.finished': record({ ...eventFields, kind: oneOf('operation.finished'), assessment, sourceDecisionId: optional(id) }),
  'operation.cancelled': record({ ...eventFields, kind: oneOf('operation.cancelled'), source: cancellation, preserveControllerSession: optional((input,path)=>input===true?/** @type {const} */ (true):invalid(path,'true')) }),
});
const operation = record({
  schemaVersion: version, operationId: id, request, generation: count, revision: count,
  authorityRef: id, initialAuthorityRef: optional(id), transcriptRefs: arrayOf(id), acceptedAt: optional(measurement), acceptedSettings:optional(acceptedSettings),
  limits,
  attempts: arrayOf(attempt), events: arrayOf(event), assessment: optional(assessment),
  waiting: optional(waiting), cancellation: optional(cancellation), status,
});

/** Reuse the existing historical ledger validation, without decoding/copying the snapshot.
 * @param {Operation} value @param {string} path
 * @param {LegacyControllerEvidenceReader} [legacyEvidence]
 * @param {(eventId:string, report:{eventName:string,reasonCode:string})=>void} [onOutcome]
 */
function validateSnapshot(value,path,legacyEvidence,onOutcome) {
  if (value.revision !== value.events.length) invalid(path + '.revision', 'the committed event count');
  if ((value.status === 'waiting') !== Boolean(value.waiting)) invalid(path + '.waiting', 'a reason only for waiting');
  const final = value.events.findLast(item => item.kind === 'operation.finished');
  if ((value.status === 'finished' && !final) || !sameRecord(value.assessment, final?.assessment)) {
    invalid(path + '.assessment', 'the most recent recorded assessment, if any');
  }
  const attempts = new Set();
  for (const [index, item] of value.attempts.entries()) {
    const at = path + '.attempts[' + index + ']';
    if (attempts.has(item.attemptId)) invalid(at + '.attemptId', 'a unique attempt id');
    attempts.add(item.attemptId);
    if (item.status === 'terminal' && item.outcome.attemptId !== item.attemptId) {
      invalid(at + '.outcome.attemptId', 'the enclosing attempt id');
    }
    if (item.dispatchCertainty === 'not_sent' && item.outcome && item.outcome.effect !== 'none') {
      invalid(at + '.outcome.effect', 'none for an unsent attempt');
    }
  }
  const events = new Set();
  const refs = evidenceRefs(value.request.requestId);
  /** @type {Map<string, import('./finding.js').ContextIdentity>} */
  const identities = new Map([[value.request.requestId, { body: false }]]);
  /** @type {Map<string, Attempt>} */
  const ledger = new Map();
  /** @type {Map<string, Extract<import('./operation.js').Event, {kind:'attempt.outcome'}>>} */
  const initialControllerReceipts = new Map();
  let generation = 0;
  let openAttempts = 0;
  // Legacy snapshots can leave the opening authority unwitnessed. A
  // recorded route or same-authority continuation can constrain that prefix.
  // The top-level authority describes only the last generation.
  let authorityRef = value.initialAuthorityRef;
  let cancelled=false,finished=false;
  /** @type {Operation['status']} */
  let lifecycleStatus='active', lifecycleWaiting, lifecycleCancellation;
  let cancellationGeneration=-1;
  const operationWithdrawnActions=new Set();
  const cancelledAttempts=new Set(),withdrawnActions=new Set();
  /** @type {{decisionId: string, reasoningLevel?: string} | undefined} */
  let pendingController;
  let restoredController=false;
  const decisions = new Map(value.events.flatMap(item => item.kind === 'controller.responded'
    ? [[item.decision.decisionId, item.decision]] : []));
  // Only admitted Actions are the historical authority for a worker route.
  // Never infer its logical request from the current catalog's native mapping.
  /** @type {Map<string, Extract<Admission,{kind:'accepted'}>>} */
  const priorAdmissions=new Map();
  let currentSettings=value.acceptedSettings;
  const acceptedActions = new Map(value.events.flatMap(item => item.kind === 'controller.responded'
    ? (item.admissions ?? []).flatMap(admission => admission.kind === 'accepted'
      ? [[admission.action.actionId, admission.action]] : []) : []));
  let preserveAfterStop = false;
  /** @type {Map<string, string>} */
  const controllerBindings = new Map();
  /** @type {Map<string, number>} */
  const controllerDispatchGenerations = new Map();
  /** @type {Map<number, Extract<Event,{kind:'operation.cancelled'}>>} */
  const controllerStops = new Map();
  const releasedControllers = new Set();
  const nonTransferredControllers = new Set();
  const ownership = controllerOwnership(legacyEvidence);
  // Replay the writer-visible links beside the retrospective ownership view.
  // Only validation of older relation fields can use the historical view.
  const historicalOwnership = legacyEvidence ? controllerOwnership() : undefined;
  /** @type {ReturnType<typeof controllerOwnership>|undefined} */
  let recordedOwnership;
  // Older providers interpreted some correlated retirement diagnostics as
  // retiring A and then admitted C. Preserve those genuine relation fields
  // without allowing C's setup-only receipt to release the now-unresolved B.
  // The extra validation projection is built at most once, on demand, from
  // the already validated journal prefix. It is never used for admission.
  /** @param {number} through */
  function recordedRetirementOwnership(through) {
    if (!legacyEvidence) return;
    if (!recordedOwnership) {
      const reader = /** @type {LegacyControllerEvidenceReader} */ ((event, pointer, body) =>
        legacyEvidence(event, pointer, body, 'recorded_retirement'));
      recordedOwnership = controllerOwnership(reader);
      for (let index = 0; index < through; index++) {
        const item = value.events[index];
        recordedOwnership.observe(item, item.kind === 'attempt.dispatched' &&
          controllerDispatchGenerations.has(item.attemptId));
      }
    }
    return recordedOwnership;
  }
  /** @param {Event} item @param {boolean} [controllerDispatch] */
  function observeOwnership(item, controllerDispatch) {
    ownership.observe(item, controllerDispatch);
    historicalOwnership?.observe(item, controllerDispatch);
    recordedOwnership?.observe(item, controllerDispatch);
  }
  for (const [index, item] of value.events.entries()) {
    const at = path + '.events[' + index + ']';
    if (item.operationId !== value.operationId) invalid(at + '.operationId', 'the enclosing operation id');
    if (events.has(item.eventId)) invalid(at + '.eventId', 'a unique event id');
    events.add(item.eventId);
    const confirmation = controllerConfirmation(item);
    if (confirmation) {
      const binding = controllerBindings.get(confirmation.attemptId);
      if (binding !== undefined && binding !== confirmation.binding) {
        invalid(at + '.controllerBinding', 'the Controller binding already recorded for this attempt');
      }
      if (item.kind === 'controller.released') {
        const dispatchGeneration = controllerDispatchGenerations.get(item.attemptId);
        const stop = dispatchGeneration === undefined ? undefined : controllerStops.get(dispatchGeneration);
        if (releasedControllers.has(item.attemptId) || nonTransferredControllers.has(item.attemptId) ||
            !validControllerRelease(ledger.get(item.attemptId), item, stop)) {
          invalid(at + '.controllerBinding', 'one acknowledged release for the addressed Controller Stop');
        }
        releasedControllers.add(item.attemptId);
      } else if (item.kind === 'attempt.outcome') {
        const boundAttempt = ledger.get(confirmation.attemptId);
        if (!boundAttempt || !validControllerBinding(boundAttempt, item, generation, cancelled && preserveAfterStop)) {
          invalid(at + '.controllerBinding', 'a detached Controller binding for a completed attempt or confirmed user Stop');
        }
      }
      controllerBindings.set(confirmation.attemptId, confirmation.binding);
    }
    if (item.kind === 'attempt.outcome') {
      if (!validRegisteredObservationRefs(value.events,item,index)) invalid(at+'.registeredObservationRefs','unique previously published observations of this attempt');
      if (!validModelResult(value.events,item,index)) invalid(at+'.resultRef','a correlated model result in this attempt');
      for (const [index, observation] of (item.observations ?? []).entries()) {
        const summary = observation.summary;
        if (!summary) {
          refs.rawObservations.add(observation.ref);
          continue;
        }
        const field = at + '.observations[' + index + '].summary';
        if (item.dispatchCertainty === 'not_sent' ||
            ledger.get(item.outcome.attemptId)?.route?.profileId !== summary.author) {
          invalid(field + '.author', 'the reporting model on the recorded route');
        }
        if (summary.coveredObservationRefs.some(ref => !refs.rawObservations.has(ref))) {
          invalid(field + '.coveredObservationRefs', 'earlier raw observations in this operation');
        }
      }
      recordObservationRefs(refs, item);
    }
    if(item.kind==='findings.published'){
      const reporting=ledger.get(item.attemptId);
      if(!reporting?.route||reporting.status!=='dispatched'||!publicationGenerationAllowed(reporting,generation)||
        (reporting.generation!==generation&&!priorAdmissions.has(reporting.actionId))||
        cancelled||finished||reporting.generation<=cancellationGeneration||cancelledAttempts.has(item.attemptId)||
        withdrawnActions.has(reporting.actionId)||operationWithdrawnActions.has(reporting.actionId))
        invalid(at+'.attemptId','an authorized dispatched attempt at this journal prefix');
      if(!admitPublication(refs,item,reporting.route.profileId))invalid(at+'.findings','new attributed Findings and necessary supporting observations');
    }
    const batch = item.kind==='findings.published'?undefined:eventFindings(item);
    if(item.kind==='operation.cancelled'){
      if (lifecycleStatus === 'cancelled' || lifecycleStatus === 'finished') {
        invalid(at + '.kind', 'a cancellation from active or waiting');
      }
      if(item.preserveControllerSession && item.source!=='client' && item.source!=='user')
        invalid(at+'.preserveControllerSession','an addressed user Stop');
      preserveAfterStop = item.preserveControllerSession === true;
      if (!controllerStops.has(generation)) controllerStops.set(generation, item);
      cancelled=true;cancellationGeneration=generation;
      lifecycleStatus='cancelled';lifecycleWaiting=undefined;lifecycleCancellation=item.source;
      for(const actionId of priorAdmissions.keys())operationWithdrawnActions.add(actionId);
      for(const [attemptId,attempt] of ledger)if(attempt.status!=='terminal'){
        cancelledAttempts.add(attemptId);
        if(!attempt.cancellation)ledger.set(attemptId,{...attempt,cancellation:item.source});
      }
    }
    if(item.kind==='operation.waiting'){
      if (lifecycleStatus !== 'active') invalid(at + '.kind', 'a wait from active');
      lifecycleStatus='waiting';lifecycleWaiting=item.waiting;
    }
    if(item.kind==='operation.finished'){
      if (lifecycleStatus !== 'active' || openAttempts) {
        invalid(at + '.kind', 'completion of an active Operation with settled attempts');
      }
      if(item.sourceDecisionId!==undefined &&
         !acceptedAssessmentSource(value.events,item.assessment,item.sourceDecisionId,index))
        invalid(at+'.sourceDecisionId','the accepted Controller Decision producing this exact Assessment');
      finished=true;lifecycleStatus='finished';
    }
    if(item.kind==='operation.continued'){
      if (lifecycleStatus === 'active') invalid(at + '.kind', 'a continuation from waiting, finished or cancelled');
      if (lifecycleStatus === 'cancelled' &&
          (!item.trusted || (authorityRef !== undefined && item.trusted.authorityRef !== authorityRef))) {
        invalid(at + '.trusted', 'the authority in force before cancelled Operation continuation');
      }
      cancelled=false;finished=false;
      lifecycleStatus='active';lifecycleWaiting=undefined;lifecycleCancellation=undefined;
    }
    if(item.kind==='attempt.cancel_requested'){
      cancelledAttempts.add(item.attemptId);
      const current=ledger.get(item.attemptId);
      if(current&&current.status!=='terminal'&&!current.cancellation)
        ledger.set(item.attemptId,{...current,cancellation:item.source});
    }
    if(item.kind==='action.cancelled'){
      withdrawnActions.add(item.actionId);
      // The reducer marks the current non-terminal Attempt of the Action as
      // cancelled; a later dispatch of it is no longer authorized.
      for(const [attemptId,attempt] of ledger)if(attempt.actionId===item.actionId&&
        attempt.status!=='terminal'&&!attempt.cancellation)
        ledger.set(attemptId,{...attempt,cancellation:item.source});
    }
    if(item.kind==='action.rejected')withdrawnActions.add(item.actionId);
    if(item.kind==='controller.responded')for(const actionId of item.decision.cancellations)withdrawnActions.add(actionId);
    if (item.kind === 'operation.continued' || item.kind === 'operation.recovered') {
      generation++;
      // A crash/reopen is not a user decision to supersede an unconsumed choice.
      if (item.kind === 'operation.continued'){
        pendingController=undefined;restoredController=false;
        currentSettings=item.trusted?.settings;
      }else{
        if (lifecycleStatus !== 'active') {
          const attemptId = lifecycleWaiting?.kind === 'technical' ? lifecycleWaiting.reason.attemptId : undefined;
          const waitingAttempt = attemptId ? ledger.get(attemptId) : undefined;
          if (!controllerFailureWaiting({ status: lifecycleStatus, waiting: lifecycleWaiting, attempts: waitingAttempt ? [waitingAttempt] : [] })) {
            invalid(at + '.kind', 'recovery from an active Operation or a Controller failure wait');
          }
        }
        currentSettings=item.trusted.settings??currentSettings;
        if(!pendingController){
          const selected=pendingControllerDecision(value.events,index+1);
          if(selected){pendingController={decisionId:selected.decisionId,reasoningLevel:selected.nextController?.reasoningLevel};restoredController=true;}
        }
      }
      if (item.trusted) authorityRef = item.trusted.authorityRef;
    }
    if (item.kind === 'controller.responded') {
      restoredController=false;
      for(const [position,admission] of (item.admissions??[]).entries()){
        if(admission.kind!=='accepted')continue;
        if(admission.approval){
          const field=at+'.admissions['+position+'].approval';
          if(!item.decision.additions.some(action=>sameRecord(action,admission.action)))invalid(field,'the Action in the accepted Decision');
          const {choice,setting}=admission.approval;
          if(currentSettings&&!sameRecord(choice,currentSettings.approvalMode))invalid(field+'.choice','the accepted generation approval choice');
          if(setting&&(!choice||setting.id!==choice.id||setting.source!==choice.source))invalid(field+'.setting','the admitted logical choice mapped to the Worker');
        }
        priorAdmissions.set(admission.action.actionId,admission);
      }
      pendingController = item.decision.nextController
        ? {decisionId: item.decision.decisionId, reasoningLevel: item.decision.nextController.reasoningLevel}
        : undefined;
    }
    const attemptId = item.kind === 'attempt.outcome' ? item.outcome.attemptId : 'attemptId' in item ? item.attemptId : undefined;
    if (batch?.length) {
      const worker = item.kind === 'attempt.outcome';
      const field = at + (worker ? '.findings' : '.decision.findings');
      const reporting = attemptId ? ledger.get(attemptId) : undefined;
      if (!reporting?.route || (worker && item.dispatchCertainty === 'not_sent') ||
          (!worker && (reporting.actionId !== attemptId || reporting.outcome?.terminal !== 'completed'))) {
        invalid(field, 'a reporting model on the recorded route');
      }
      const error = admitFindings(refs, batch, field, reporting.route.profileId);
      if (error) invalid(error.path, error.expected);
    }
    someContextIdentity(item, (ref, owner, body, field, position) => {
      if (registerContextIdentity(identities, ref, owner, body)) return false;
      const refPath = at + field + (position === undefined ? '' :
        '[' + position + '].' + (owner === undefined ? 'findingId' : 'ref'));
      return invalid(refPath, body && identities.get(ref)?.body
        ? 'a unique observation reference in this operation' : 'an unambiguous context reference in this operation');
    });
    if (item.kind !== 'attempt.outcome' && item.kind!=='findings.published') recordObservationRefs(refs, item);
    if (!attemptId) {
      observeOwnership(item);
      continue;
    }
    if (!attempts.has(attemptId)) invalid(at + '.attemptId', 'an attempt in this snapshot');
    const prior = ledger.get(attemptId);
    if (item.kind === 'attempt.reserved') {
      if (prior) invalid(at + '.attemptId', 'a single reservation per attempt');
      if(cancelled||withdrawnActions.has(item.actionId)||operationWithdrawnActions.has(item.actionId))
        invalid(at+'.actionId','execution authority after the last Operation cancellation');
      if (item.actionId === item.attemptId) {
        // Older snapshots consumed at reservation even in a pre-dispatch
        // recovery gap. Keep them readable; new reservations bind the choice.
        if (item.reasoningDecisionId !== pendingController?.decisionId &&
            !(restoredController&&item.reasoningDecisionId===undefined)) {
          invalid(at + '.reasoningDecisionId', 'the pending Controller selection, if any');
        }
        pendingController = undefined;restoredController=false;
      } else if (item.reasoningDecisionId !== undefined) {
        invalid(at + '.reasoningDecisionId', 'a Controller reservation only');
      }
      ledger.set(attemptId, {
        attemptId, actionId: item.actionId, generation, reservedAt: item.receivedAt,
        reasoningDecisionId: item.reasoningDecisionId,
        status: 'reserved', dispatchCertainty: 'not_sent',
      });
      observeOwnership(item);
      openAttempts++;
    } else {
      if (!prior) invalid(at + '.attemptId', 'a preceding reservation');
      if (item.kind === 'controller.invalid_proposal' &&
          (prior.actionId !== attemptId || prior.status !== 'terminal' || prior.outcome.terminal !== 'completed')) {
        invalid(at + '.attemptId', 'a completed Controller attempt');
      }
      if (item.kind === 'controller.invalid_proposal' && item.result &&
          !validRejectedResult(initialControllerReceipts.get(attemptId), item.result,value.events,index)) {
        invalid(at + '.result', 'a correlated observation in the original completed Controller receipt');
      }
      if ((item.kind==='controller.responded'||item.kind==='controller.invalid_proposal')&&
          prior.generation<=cancellationGeneration)
        invalid(at+'.attemptId','a Controller invocation after the last Operation cancellation');
      if (item.kind === 'attempt.dispatched') {
        if (prior.status !== 'reserved') invalid(at + '.kind', 'a dispatch of a reserved attempt');
        if(cancelled||prior.cancellation||prior.generation<=cancellationGeneration||
          operationWithdrawnActions.has(prior.actionId))
          invalid(at+'.attemptId','a reservation with current execution authority');
        const dispatchAuthority = item.route?.authorityRef;
        if (dispatchAuthority !== undefined) {
          if (authorityRef !== undefined && authorityRef !== dispatchAuthority) {
            invalid(at + '.route.authorityRef', 'the authority in force at dispatch');
          }
          authorityRef = dispatchAuthority;
        }
        if (prior.actionId === attemptId && item.route) controllerDispatchGenerations.set(attemptId, generation);
        const admitted=priorAdmissions.get(prior.actionId);
        if(prior.actionId!==attemptId&&admitted?.approval&&
          (!item.route||item.route.profileId!==admitted.action.profileId||!sameRecord(item.route.approvalMode,admitted.approval.setting)))
          invalid(at+'.route.approvalMode','the recorded Worker admission mapping and profile');
        const routeReasoning = item.route?.reasoning;
        if (!routeReasoning && prior.actionId !== attemptId &&
            acceptedActions.get(prior.actionId)?.reasoningLevel) {
          invalid(at + '.route.reasoning', 'recorded reasoning for an explicitly selected worker level');
        }
        if (!routeReasoning && prior.actionId === attemptId && prior.reasoningDecisionId &&
            decisions.get(prior.reasoningDecisionId)?.nextController?.reasoningLevel) {
          invalid(at + '.route.reasoning', 'recorded reasoning for an explicitly selected Controller level');
        }
        if (routeReasoning) {
          if (routeReasoning.mode === 'native' && (routeReasoning.level === undefined) !== (routeReasoning.selectionSource === undefined)) {
            invalid(at + '.route.reasoning', 'native level and source together, or neither');
          }
          if (prior.actionId === attemptId) {
            const selected = prior.reasoningDecisionId ? decisions.get(prior.reasoningDecisionId)?.nextController : undefined;
            if ((routeReasoning.mode === 'selectable' || routeReasoning.level !== undefined) &&
                (routeReasoning.selectionSource === 'model') !== Boolean(selected?.reasoningLevel)) {
              invalid(at + '.route.reasoning.selectionSource', 'the recorded Controller preference or default');
            }
            if (selected?.reasoningLevel &&
                selected.reasoningLevel !== routeReasoning.level) {
              invalid(at + '.route.reasoning.level', 'the Controller decision requested level');
            }
          } else {
            const requested = acceptedActions.get(prior.actionId);
            if (!requested) invalid(at + '.route.reasoning', 'a previously admitted worker action');
            if (requested.reasoningLevel) {
              if (routeReasoning.level !== requested.reasoningLevel) {
                invalid(at + '.route.reasoning.level', 'the admitted worker action level');
              }
              if (routeReasoning.selectionSource !== 'model') {
                invalid(at + '.route.reasoning.selectionSource', 'model selection for the explicit worker level');
              }
            } else if ((routeReasoning.mode === 'selectable' || routeReasoning.level !== undefined) && routeReasoning.selectionSource !== 'default') {
              invalid(at + '.route.reasoning.selectionSource', 'the worker profile default');
            }
          }
        }
        if (item.controllerRouteFrom !== undefined && (prior.actionId !== attemptId ||
            (!ownership.verifiesRoute(item.route, item.controllerRouteFrom) &&
              !historicalOwnership?.verifiesRoute(item.route, item.controllerRouteFrom) &&
              !(ownership.retrospectiveRouteFence(item.route) &&
                recordedRetirementOwnership(index)?.verifiesRoute(item.route, item.controllerRouteFrom))))) {
          invalid(at + '.controllerRouteFrom', 'a compatible released Controller before this dispatch');
        }
        ledger.set(attemptId, {
          ...prior, status: 'dispatched', dispatchCertainty: 'unknown', dispatchedAt: item.receivedAt, route: item.route,
        });
        observeOwnership(item, prior.actionId === attemptId);
      } else if (item.kind === 'attempt.outcome') {
        if (!validSetupDelivery(prior,item,generation,cancelled,legacyEvidence)) invalid(at+'.kind','correlated delivery-only setup receipt');
        if(!validOutcomeOrigin(prior,item))invalid(at+'.kind','a receipt origin consistent with the recorded attempt');
        if (item.controllerUntransferredFrom !== undefined) {
          if (!validControllerNonTransfer(prior, item, generation, cancelled && preserveAfterStop, ownership, true) &&
              !(historicalOwnership &&
                validControllerNonTransfer(prior, item, generation, cancelled && preserveAfterStop, historicalOwnership, true)) &&
              !(ownership.retrospectiveSetupFence(attemptId) && recordedRetirementOwnership(index) &&
                validControllerNonTransfer(prior, item, generation, cancelled && preserveAfterStop, /** @type {NonNullable<typeof recordedOwnership>} */ (recordedOwnership), true))) {
            invalid(at + '.controllerUntransferredFrom', 'the released Controller eligible before this local dispatch refusal');
          }
          nonTransferredControllers.add(attemptId);
        }
        const setupEvidence = item.controllerRecoveryBinding !== undefined || item.controllerSetupReleased !== undefined;
        // Pre-R24 writers could durably record an already witnessed positive
        // setup receipt followed immediately by its exact body supplement.
        // Validate that historical pair without rewriting either event or
        // accepting a live claim with a missing body. No later generation,
        // changed outcome, or unrelated observation can complete this proof.
        const supplement=value.events[index+1];
        const historicalSplit=legacyEvidence && item.controllerSetupReleased===true && !item.late && !item.statusLookup &&
          item.dispatchCertainty==='not_sent' && !item.observations?.length && item.outcome.diagnostics.length===1 &&
          ['CANCELLED','DEADLINE_EXCEEDED'].includes(item.outcome.diagnostics[0].code) &&
          supplement?.kind==='attempt.outcome' && supplement.late===true && !supplement.statusLookup &&
          !supplement.controllerSetupReleased && !supplement.controllerSetupSettled && !supplement.controllerRestoreResolvedFrom &&
          !supplement.controllerRestoreUnresolvedFrom && !supplement.controllerPriorRetired && !supplement.controllerBinding &&
          supplement.controllerRecoveryBinding===undefined && !supplement.controllerSetupDeliveryOnly && !supplement.controllerUntransferredFrom &&
          !supplement.controllerCompletedReplacementFrom && !supplement.resultRef && !supplement.findings?.length &&
          !supplement.registeredObservationRefs?.length && supplement.dispatchCertainty===item.dispatchCertainty &&
          sameRecord(supplement.outcome,item.outcome) && supplement.observations?.length &&
          validControllerRestoreEvidence(prior,{...item,observations:supplement.observations},generation,ownership,cancelled,legacyEvidence,true);
        if ((setupEvidence || item.controllerSetupSettled !== undefined || item.controllerCompletedReplacementFrom !== undefined || item.controllerPriorRetired !== undefined ||
            item.controllerRestoreResolvedFrom !== undefined || item.controllerRestoreUnresolvedFrom !== undefined) &&
            (finished ||
              (!validControllerRestoreEvidence(prior, item, generation, ownership, cancelled, legacyEvidence,true) && !historicalSplit &&
                !(!item.controllerSetupSettled && !setupEvidence && !item.controllerCompletedReplacementFrom && item.controllerPriorRetired === undefined && historicalOwnership &&
                  validControllerRestoreEvidence(prior, item, generation, historicalOwnership, cancelled, legacyEvidence,true)) &&
                !(!item.controllerSetupSettled && !item.controllerCompletedReplacementFrom && ownership.retrospectiveSetupFence(attemptId) && recordedRetirementOwnership(index) &&
                  validControllerRestoreEvidence(prior, item, generation, /** @type {NonNullable<typeof recordedOwnership>} */ (recordedOwnership), cancelled, legacyEvidence,true))))) {
          invalid(at + '.kind', 'a correlated Controller restoration report for the current dispatch');
        }
        if (setupEvidence || item.controllerSetupDeliveryOnly) nonTransferredControllers.add(attemptId);
        if (prior.actionId === attemptId && prior.status !== 'terminal' && !item.late) {
          initialControllerReceipts.set(attemptId, item);
        }
        if(onOutcome){
          const report=classifyOutcomeReport(prior,item,cancelled,generation);
          if(report.kind!=='duplicate')onOutcome(item.eventId,{eventName:report.eventName,reasonCode:report.reasonCode});
        }
        observeOwnership(item);
        const resolved = resolveOutcome(prior, item);
        if (!resolved) continue;
        if ((prior.status === 'reserved' && resolved.dispatchCertainty !== 'not_sent') ||
            (resolved.dispatchCertainty === 'not_sent' && resolved.outcome.effect !== 'none')) {
          invalid(at + '.dispatchCertainty', 'a dispatch certainty consistent with the recorded attempt');
        }
        ledger.set(attemptId, {
          ...prior, ...resolved, status: 'terminal', endedAt: item.receivedAt,
        });
        if (prior.status !== 'terminal') openAttempts--;
      } else observeOwnership(item);
    }
  }
  if (value.generation !== generation) invalid(path + '.generation', 'the generation recorded by the events');
  if (authorityRef !== undefined && value.authorityRef !== authorityRef) {
    invalid(path + '.authorityRef', 'the authority recorded for the last generation');
  }
  if(value.status!==lifecycleStatus)invalid(path+'.status','the lifecycle state recorded by the events');
  if(!sameWaitingLifecycle(value.waiting,lifecycleWaiting))invalid(path+'.waiting','the lifecycle state recorded by the events');
  if(value.cancellation!==lifecycleCancellation)invalid(path+'.cancellation','the lifecycle state recorded by the events');
  for (const [index, item] of value.attempts.entries()) {
    const at = path + '.attempts[' + index + ']';
    const recorded = ledger.get(item.attemptId);
    if (!recorded) invalid(at + '.attemptId', 'a recorded reservation');
    for (const key of /** @type {const} */ ([
      'actionId', 'generation', 'reservedAt', 'reasoningDecisionId', 'status', 'dispatchCertainty', 'dispatchedAt', 'route', 'outcome', 'endedAt',
    ])) {
      if (!sameRecord(item[key], recorded[key])) invalid(at + '.' + key, 'a value consistent with the attempt history');
    }
  }
  return value;
}

/**
 * The durable wait identity. A late Attempt settlement may refresh only the
 * dispatch certainty and effect of a technical reason, so those two fields
 * are not part of the lifecycle identity.
 * @param {Operation['waiting']} value @param {Operation['waiting']} expected
 */
function sameWaitingLifecycle(value,expected){
  if(value===undefined||expected===undefined)return value===expected;
  if(value.kind!==expected.kind)return false;
  if(value.kind==='question'&&expected.kind==='question')return sameRecord(value,expected);
  if(value.kind!=='technical'||expected.kind!=='technical')return false;
  /** @param {Extract<Operation['waiting'],{kind:'technical'}>['reason']} reason */
  const stable=reason=>{const copy={...reason};delete copy.dispatchCertainty;delete copy.effect;return copy;};
  return sameRecord(stable(value.reason),stable(expected.reason));
}

/** Classify durable reports using the same validated historical prefix as snapshot decoding.
 * No current configuration, journal replay effects, or additional Operation snapshot.
 * Invalid/incomplete legacy history is explicitly unclassified.
 * @param {Operation} value @param {LegacyControllerEvidenceReader} [legacyEvidence]
 */
export function historicalOutcomeReports(value,legacyEvidence){
  /** @type {Map<string,{eventName:string,reasonCode:string}>} */
  const reports=new Map();
  if(!value.events.some(event=>event.kind==='attempt.outcome'))return reports;
  const checked=decode((_input,path)=>validateSnapshot(value,path,legacyEvidence,(id,report)=>reports.set(id,report)),value);
  if(checked.kind==='rejected')reports.clear();
  return reports;
}

export class SnapshotFormatError extends Error {
  /** @param {FieldError} reason */
  constructor(reason) {
    super(reason.path + ' must be ' + reason.expected);
    this.reason = reason;
  }
}

/** @param {Operation} value @param {LegacyControllerEvidenceReader} [legacyEvidence] */
export function encodeSnapshot(value, legacyEvidence) {
  const checked = decode((input, path) => validateSnapshot(operation(input, path), path, legacyEvidence), value);
  if (checked.kind === 'rejected') throw new SnapshotFormatError(checked.reason);
  return JSON.stringify(checked.value);
}

/** @param {string} serialized @param {LegacyControllerEvidenceReader} [legacyEvidence] @returns {SnapshotResult} */
export function decodeSnapshot(serialized, legacyEvidence) {
  /** @type {unknown} */
  let input;
  try {
    input = JSON.parse(serialized);
  } catch {
    return { kind: 'corrupt', reason: { code: 'INVALID_PROPOSAL', path: '$', expected: 'a JSON snapshot' } };
  }
  const major = input && typeof input === 'object' && Object.getOwnPropertyDescriptor(input, 'schemaVersion')?.value;
  if (Number.isSafeInteger(major) && major > 0 && major !== 1) {
    return { kind: 'unsupported_version', version: major };
  }
  try {
    const checked = decode((value, path) => validateSnapshot(operation(value, path), path, legacyEvidence), input);
    return checked.kind === 'accepted' ? checked : { kind: 'corrupt', reason: checked.reason };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { kind: 'corrupt', reason: { code: 'INVALID_PROPOSAL', path: '$', expected: 'a decodable snapshot' } };
  }
}
