import {combineObligations,nativeRoute,refineDelivery,recoveryClaim} from './controller-lifecycle.js';
import { admitFindings, admitPublication, contextIdentityConflict, evidenceRefs, recordObservationRefs, registerContextIdentity, someContextIdentity, someUserContextIdentity } from './finding.js';
import { isClosedLocalProcess } from './observation.js';

/** @import {Assessment, CancellationSource, Decision, Outcome, ReasonCode, Request} from './contracts.js' */
/** @import {DiagnosticEvent} from './diagnostics.js' */
/** @import {Observation} from './observation.js' */
/** @import {Finding} from './finding.js' */
/** @import {Admission} from './action-graph.js' */
/** @import {FieldError} from './decode.js' */
/** @typedef {{ref: string, representation: 'reported_text' | 'declared_value'}} RejectedResultReference */
/** @typedef {'profile' | 'role' | 'skill' | 'reasoning' | 'adapter' | 'capability' | 'resource'} ActionFailureCategory */

/**
 * @typedef {'not_sent' | 'sent' | 'unknown'} DispatchCertainty
 * @typedef {{configurationRef: string, profileId: string, providerId: string, model: string, authorityRef?: string, idempotencyKey?: string, requestHash?: string,
 *   reasoning?: import('./ports.js').ReasoningSelection, reasoningBinding?:unknown, collaborationMode?:import('./ports.js').NativeSetting, approvalMode?:import('./ports.js').NativeSetting}} DispatchRoute
 * @typedef {{authorityRef: string, configurationRef: string, limits: Limits, settings?: import('./ports.js').AcceptedSettings}} ResumeAuthority
 * @typedef {{attemptId: string, actionId: string, generation: number, reservedAt: number, reasoningDecisionId?: string,
 *   dispatchedAt?: number, route?: DispatchRoute, dispatchCertainty: DispatchCertainty, cancellation?: CancellationSource}} AttemptRecord
 * @typedef {AttemptRecord & (
 *   {status: 'reserved' | 'dispatched', outcome?: never, endedAt?: never} |
 *   {status: 'terminal', outcome: Outcome, endedAt: number}
 * )} Attempt
 * @typedef {{maxInvocations: number | null, maxConcurrentInvocations: number}} Limits
 * @typedef {{code: ReasonCode, operationId: string, actionId?: string, attemptId?: string,
 *   dispatchCertainty?: DispatchCertainty, effect?: Outcome['effect'],
 *   profileId?: string, reasoningLevel?: string, availableLevels?: readonly string[], reasoningCause?: string, resource?: string, feature?:'collaborationMode'|'approvalMode',featureOption?:string,featureCause?:string}} Reason
 * @typedef {{kind: 'question', questionId: string, question: string} | {kind: 'technical', reason: Reason}} Waiting
 * @typedef {{schemaVersion: 1, operationId: string, request: Request, generation: number, revision: number,
 *   authorityRef: string, initialAuthorityRef?: string, acceptedAt?: number, acceptedSettings?:import('./ports.js').AcceptedSettings, transcriptRefs: readonly string[], limits: Limits, attempts: readonly Attempt[],
 *   events: readonly Event[], assessment?: Assessment, waiting?: Waiting,
 *   cancellation?: CancellationSource, status: 'active' | 'waiting' | 'finished' | 'cancelled'}} Operation
 *
 * @typedef {{eventId: string, receivedAt: number, operationId: string} & (
 *   {kind: 'attempt.reserved', actionId: string, attemptId: string, reasoningDecisionId?: string} |
 *   {kind: 'attempt.dispatched', attemptId: string, route?: DispatchRoute, controllerRouteFrom?: string} |
 *   {kind: 'attempt.cancel_requested', attemptId: string, source: CancellationSource} |
 *   {kind: 'attempt.outcome', outcome: Outcome, dispatchCertainty: DispatchCertainty, observations?: readonly Observation[], registeredObservationRefs?: readonly string[], findings?: readonly Finding[], resultRef?: string, late?: true, statusLookup?: true, controllerStop?: true, controllerBinding?: string, controllerCompletedReplacementFrom?: string, controllerUntransferredFrom?: string, controllerRestoreResolvedFrom?: string, controllerRestoreUnresolvedFrom?: string, controllerRecoveryBinding?: string | false, controllerSetupReleased?: true, controllerPriorRetired?: true, controllerSetupDeliveryOnly?: true, controllerSetupSettled?: true} |
 *   {kind:'controller.released',attemptId:string,controllerBinding:string} |
 *   {kind:'findings.published',attemptId:string,findings:readonly Finding[],observations?:readonly Observation[]} |
 *   {kind: 'controller.responded', decision: Decision, attemptId?: string, admissions?: readonly Admission[]} |
 *   {kind: 'controller.invalid_proposal', attemptId: string, decisionId?: string, reason: FieldError,
 *     category?: 'invalid_json' | 'non_object' | 'depth' | 'schema_invalid' | 'admission_invalid', result?: RejectedResultReference} |
   {kind: 'action.rejected' | 'action.deferred', actionId: string, code: ReasonCode, resource?: string, category?: ActionFailureCategory} |
   {kind: 'action.cancelled', actionId: string, source: CancellationSource} |
 *   {kind: 'operation.waiting', waiting: Waiting} |
 *   {kind: 'operation.continued', input: ReturnType<typeof import('./contracts.js').followup>, trusted?: ResumeAuthority} |
 *   {kind: 'operation.recovered', trusted: ResumeAuthority} |
 *   {kind: 'operation.finished', assessment: Assessment, sourceDecisionId?: string} |
 *   {kind: 'operation.cancelled', source: CancellationSource, preserveControllerSession?: true}
 * )} Event
 * @typedef {{kind: 'cancel', attemptId: string, source: CancellationSource}} Intent
 * @typedef {{kind: 'applied', state: Operation, diagnostic: DiagnosticEvent, intents: Intent[]} |
 *   {kind: 'duplicate', state: Operation} | {kind: 'rejected', state: Operation, reason: Reason}} Transition
 */

/** @param {string} operationId @param {Request} request @param {string} authorityRef @param {Limits} limits @param {number} [acceptedAt] @param {import('./ports.js').AcceptedSettings} [acceptedSettings] @returns {Operation} */
export function createOperation(operationId, request, authorityRef, limits, acceptedAt, acceptedSettings) {
  if (!Number.isSafeInteger(limits.maxConcurrentInvocations) || limits.maxConcurrentInvocations < 1 ||
      (limits.maxInvocations !== null && (!Number.isSafeInteger(limits.maxInvocations) || limits.maxInvocations < 1))) {
    throw new RangeError('Operation limits must be positive safe integers (cumulative limit may be null)');
  }
  return {
    schemaVersion: 1, operationId, request, authorityRef, initialAuthorityRef: authorityRef, limits: { ...limits },
    ...(acceptedAt === undefined ? {} : { acceptedAt }), ...(acceptedSettings && {acceptedSettings}), generation: 0, revision: 0,
    status: 'active', transcriptRefs: [], attempts: [], events: [],
  };
}

/** Structural equality for decoded records and internal events, with object keys unordered.
 * @param {unknown} left @param {unknown} right @returns {boolean}
 */
export function sameRecord(left, right) {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const other = /** @type {Record<string, unknown>} */ (right);
  const entries = Object.entries(left).filter(([, value]) => value !== undefined);
  return entries.length === Object.values(other).filter(value => value !== undefined).length &&
    entries.every(([key, value]) => Object.hasOwn(other, key) && sameRecord(value, other[key]));
}

/**
 * Last Controller admission/lifecycle boundary in an accepted journal prefix.
 * Recovery itself does not consume an already admitted final Decision.
 * @param {readonly Event[]} events @param {number} [through]
 */
export function controllerJournalBoundary(events, through = events.length) {
  /** @param {Event} event */
  const isBoundary = event => event.kind === 'controller.responded' || event.kind === 'controller.invalid_proposal' ||
    event.kind === 'operation.continued' || event.kind === 'operation.waiting' ||
    event.kind === 'operation.finished' || event.kind === 'operation.cancelled' ||
    (event.kind === 'attempt.reserved' && event.actionId === event.attemptId) ||
    (event.kind === 'attempt.outcome' && event.controllerStop);
  // Retain the established current-state lookup path and its exact cost.
  // Historical prefixes must not inspect the later journal suffix.
  if (through === events.length) {
    const index = events.findLastIndex(isBoundary);
    return {index,last:index < 0 ? undefined : events[index]};
  }
  for (let index = through - 1; index >= 0; index--) {
    const event = events[index];
    if (isBoundary(event)) return {index,last:event};
  }
  return {index:-1,last:undefined};
}

/**
 * Validate a Host-recorded final Assessment source against the accepted
 * Controller boundary, its actual reservation and completed non-late receipt.
 * Equality alone is never provenance. An ordinary continuation, new Controller
 * reservation or termination boundary cannot supply an older Decision.
 * @param {readonly Event[]} events @param {Assessment} assessment
 * @param {string} sourceDecisionId @param {number} [through]
 * @returns {Extract<Event,{kind:'controller.responded'}>|undefined}
 */
export function acceptedAssessmentSource(events, assessment, sourceDecisionId, through = events.length) {
  const {index,last} = controllerJournalBoundary(events, through);
  if (last?.kind !== 'controller.responded' || !last.attemptId ||
      last.decision.operationId !== last.operationId || last.decision.decisionId !== sourceDecisionId ||
      !last.decision.finalAssessment || !sameRecord(last.decision.finalAssessment, assessment)) return;
  const previous = controllerJournalBoundary(events, index);
  const reservation = previous.last;
  if (reservation?.kind !== 'attempt.reserved' || reservation.actionId !== last.attemptId ||
      reservation.attemptId !== last.attemptId || reservation.operationId !== last.operationId) return;
  for (let i = index - 1; i > previous.index; i--) {
    const receipt = events[i];
    if (receipt.kind === 'attempt.outcome' && receipt.outcome.attemptId === last.attemptId &&
        receipt.operationId === last.operationId && !receipt.late &&
        receipt.dispatchCertainty !== 'not_sent' && receipt.outcome.terminal === 'completed') return last;
  }
}

/** @param {Operation} state */
export function resourceSnapshot(state) {
  const active = state.attempts.filter(attempt => attempt.status !== 'terminal').length;
  const charged = state.attempts.filter(attempt =>
    !(attempt.outcome?.terminal === 'cancelled' && attempt.dispatchCertainty === 'not_sent')).length;
  const settled = state.attempts.flatMap(attempt => attempt.outcome ? [attempt.outcome.usage] : []);
  /** @param {keyof Outcome['usage']} key */
  function total(key) {
    let known = 0;
    let unknown = 0;
    for (const usage of settled) {
      const value = usage[key];
      if (value === null) unknown++;
      else known += value;
    }
    return { known, unknown };
  }
  return {
    active, charged, remaining: state.limits.maxInvocations === null ? null : Math.max(0, state.limits.maxInvocations - charged),
    usage: { inputTokens: total('inputTokens'), outputTokens: total('outputTokens'), cost: total('cost') },
  };
}

/** The same durable Decision owns reasoning and history selections. A
 * reservation consumes it unless a later technical recovery proves the
 * reservation did not reach dispatch or a terminal receipt before recovery.
 * @param {readonly Event[]} events @param {number} [through]
 * @returns {Decision|undefined}
 */
export function pendingControllerDecision(events,through=events.length){
  // Scan backwards once. Only outcomes occurring before the first recovery
  // after a reservation disqualify that crash gap.
  let recovered=false;
  const dispatched=new Set(),outcomes=new Set();
  for(let i=through-1;i>=0;i--){
    const event=events[i];
    if(event.kind==='operation.continued'||event.kind==='operation.cancelled')return undefined;
    if(event.kind==='controller.responded')return event.decision.nextController?event.decision:undefined;
    if(event.kind==='operation.recovered'){recovered=true;outcomes.clear();}
    if(event.kind==='attempt.dispatched')dispatched.add(event.attemptId);
    if(event.kind==='attempt.outcome')outcomes.add(event.outcome.attemptId);
    if(event.kind==='attempt.reserved'&&event.actionId===event.attemptId&&
      (!recovered||dispatched.has(event.attemptId)||outcomes.has(event.attemptId)))return undefined;
  }
}

/** @param {Operation} operation @returns {{decisionId:string,reasoningLevel?:string}|undefined} */
export function pendingControllerReasoning(operation){
  const decision=pendingControllerDecision(operation.events);
  return decision?{decisionId:decision.decisionId,reasoningLevel:decision.nextController?.reasoningLevel}:undefined;
}

/**
 * A technical wait caused by a specific Controller invocation is local to
 * that invocation. It is not an operation-wide resource or user-input wait.
 * @param {Pick<Operation,'status'|'waiting'|'attempts'>} state
 */
export function controllerFailureWaiting(state) {
  const reason = state.waiting?.kind === 'technical' ? state.waiting.reason : undefined;
  return state.status === 'waiting' && Boolean(reason?.attemptId && reason.actionId === reason.attemptId &&
    state.attempts.some(attempt => attempt.attemptId === reason.attemptId &&
      attempt.actionId === attempt.attemptId && attempt.status === 'terminal'));
}

/** @param {Event} event @param {string} actionId */
function withdrawsAction(event, actionId) {
  return (event.kind === 'action.cancelled' && event.actionId === actionId) ||
    (event.kind === 'controller.responded' && event.decision.cancellations.includes(actionId));
}

/** A cancellation closes every earlier admission, including work with no
 * Attempt. Neither a duplicate declaration nor a later wait target can
 * reactivate that Action identity. Ordinary generations are not fences.
 * @param {readonly Event[]} events @param {string} actionId
 */
export function workerAuthorityWithdrawn(events,actionId){
  let admitted=false;
  return events.some(event=>{
    if(event.kind==='controller.responded'&&event.admissions?.some(item=>
      item.kind==='accepted'&&item.action.actionId===actionId))admitted=true;
    return withdrawsAction(event,actionId)||(event.kind==='action.rejected'&&event.actionId===actionId)||
      (admitted&&event.kind==='operation.cancelled');
  });
}

/** @param {Operation} state @param {string} actionId */
export function acceptedWorkerAllowed(state, actionId) {
  if (state.status !== 'active' && !controllerFailureWaiting(state)) return false;
  return state.events.some(event => event.kind === 'controller.responded' &&
    event.admissions?.some(item => item.kind === 'accepted' && item.action.actionId === actionId)) &&
    !workerAuthorityWithdrawn(state.events,actionId);
}

/** Durable admission fence for an already active native invocation.
 * A Worker may still be working while the Operation waits, but withdrawal,
 * cancellation and terminal state close publication. A retained authorized
 * Worker can span continuations; Controllers remain generation-bound.
 * @param {Operation} state @param {string} attemptId */
export function canPublishFindings(state,attemptId){
  const attempt=state.attempts.find(item=>item.attemptId===attemptId);
  return Boolean(attempt?.status==='dispatched'&&attempt.route&&publicationGenerationAllowed(attempt,state.generation)&&
    (attempt.generation===state.generation||state.events.some(event=>event.kind==='controller.responded'&&
      event.admissions?.some(item=>item.kind==='accepted'&&item.action.actionId===attempt.actionId)))&&
    !attempt.cancellation&&state.status!=='cancelled'&&state.status!=='finished'&&
    (attempt.actionId===attempt.attemptId||!workerAuthorityWithdrawn(state.events,attempt.actionId)));
}

/** The durable generation predicate is shared by reducer and snapshot.
 * Runtime ownership and the live callback remain Application checks.
 * @param {Attempt} attempt @param {number} generation */
export function publicationGenerationAllowed(attempt,generation){
  return attempt.generation===generation||(attempt.actionId!==attempt.attemptId&&attempt.generation<generation);
}

/** @param {Operation} operation */
export function workspaceContextFor(operation) {
  const latest = operation.events.findLast(event => event.kind === 'operation.continued' && event.input.workspaceContext);
  return latest?.kind === 'operation.continued' ? latest.input.workspaceContext : operation.request.workspaceContext;
}

/** An explicit continuation starts a new accepted settings boundary. Recovery
 * may durably establish missing legacy settings, but cannot cross that boundary.
 * @param {Operation} operation
 */
export function acceptedSettingsFor(operation) {
  const latest = operation.events.findLast(event => event.kind === 'operation.continued' ||
    (event.kind==='operation.recovered'&&event.trusted.settings!==undefined));
  return latest?.kind==='operation.continued'||latest?.kind==='operation.recovered'
    ? latest.trusted?.settings : operation.acceptedSettings;
}

/** The explicit user selection is durable input, not a mutation of the catalog.
 * @param {Operation} operation
 */
export function controllerProfileFor(operation) {
  const latest = operation.events.findLast(event => event.kind === 'operation.continued' && event.input.controllerProfile !== undefined);
  return latest?.kind === 'operation.continued' ? latest.input.controllerProfile : operation.request.controllerProfile;
}

/**
 * Resolve terminal evidence against the current ledger. A late report can
 * fill unknown fields, but cannot replace an earlier incompatible fact.
 * @param {Attempt} prior @param {Extract<Event, {kind: 'attempt.outcome'}>} event
 */
export function resolveOutcome(prior, event) {
  const { outcome, dispatchCertainty } = event;
  if (prior.status !== 'terminal') return { outcome, dispatchCertainty };
  const current = prior.outcome;
  // Unmarked historical non-late reports retain their original resolution.
  // New status lookup receipts use the same compatible fact merge as late reports.
  if (!event.late && !event.statusLookup) {
    if (current.terminal === 'unknown' && outcome.terminal !== 'unknown' &&
        (prior.dispatchCertainty === 'unknown' || prior.dispatchCertainty === dispatchCertainty)) {
      return { outcome, dispatchCertainty };
    }
    return undefined;
  }
  if (current.terminal !== 'unknown' && outcome.terminal !== 'unknown' && current.terminal !== outcome.terminal) return undefined;
  const certainty=refineDelivery(prior.dispatchCertainty,dispatchCertainty);
  if(certainty===undefined)return undefined;
  if ((current.effect === 'none' && outcome.effect === 'confirmed') ||
      (current.effect === 'confirmed' && outcome.effect === 'none')) return undefined;

  const terminal = current.terminal === 'unknown' ? outcome.terminal : current.terminal;
  const effect = current.effect === 'unknown' || (current.effect === 'possible' && outcome.effect !== 'unknown')
    ? outcome.effect : current.effect;
  const usage = {
    inputTokens: current.usage.inputTokens ?? outcome.usage.inputTokens,
    outputTokens: current.usage.outputTokens ?? outcome.usage.outputTokens,
    cost: current.usage.cost ?? outcome.usage.cost,
  };
  const outputRefs = [...current.outputRefs];
  for (const ref of outcome.outputRefs) {
    if (!outputRefs.some(item => sameRecord(item, ref))) outputRefs.push(ref);
  }
  if (terminal === current.terminal && effect === current.effect && certainty === prior.dispatchCertainty &&
      sameRecord(usage, current.usage) && outputRefs.length === current.outputRefs.length) return undefined;
  const base = terminal !== current.terminal ? outcome : current;
  return { outcome: { ...base, terminal, effect, usage, outputRefs }, dispatchCertainty: certainty };
}

/** Retry authority is stricter than the authoritative outcome projection.
 * A contradictory confirmed report is durable evidence of risk even when
 * the reducer could not reconcile it with a previously accepted none.
 * @param {Operation} state @param {string} attemptId */
export function noEffectRetryAllowed(state,attemptId){
  const prior=state.attempts.find(item=>item.attemptId===attemptId);
  return prior?.status==='terminal'&&prior.outcome.terminal!=='unknown'&&prior.outcome.effect==='none'&&
    !state.events.some(event=>event.kind==='attempt.outcome'&&event.outcome.attemptId===attemptId&&event.outcome.effect==='confirmed');
}

/** Host-owned receipt markers distinguish ordinary Controller failure from
 * orphan settlement and new status lookup from historical non-late reports.
 * @param {Attempt} prior @param {Extract<Event,{kind:'attempt.outcome'}>} event */
export function validOutcomeOrigin(prior,event){
  if(event.statusLookup&&(event.late||event.controllerStop||prior.status!=='terminal'))return false;
  if(event.controllerStop&&(event.late||prior.status==='terminal'||prior.actionId!==prior.attemptId||
    event.outcome.terminal==='completed'))return false;
  return true;
}

/** @param {unknown} binding */
function validBindingValue(binding) {
  return typeof binding === 'string' && binding.trim().length > 0 && Buffer.byteLength(binding) <= 4096;
}

/** @param {Attempt} attempt @param {Extract<Event, {kind:'attempt.outcome'}>} event @param {number} generation @param {boolean} [preserveAfterStop] */
export function validControllerBinding(attempt, event, generation, preserveAfterStop = false) {
  return validBindingValue(event.controllerBinding) &&
    attempt.actionId === attempt.attemptId && attempt.status === 'dispatched' &&
    attempt.generation === generation && !event.late && !event.statusLookup && !event.controllerStop &&
    (!attempt.cancellation || preserveAfterStop &&
      (attempt.cancellation === 'client' || attempt.cancellation === 'user')) &&
    ((event.dispatchCertainty === 'sent' && event.outcome.terminal === 'completed') ||
      (preserveAfterStop && attempt.cancellation &&
        (event.outcome.terminal === 'cancelled' || event.outcome.terminal === 'unknown') &&
        event.outcome.diagnostics[0]?.code === 'CANCELLED'));
}

/** @param {Attempt|undefined} attempt @param {Extract<Event,{kind:'controller.released'}>} event
 * @param {Extract<Event,{kind:'operation.cancelled'}>|undefined} stop Stop in the actual dispatch generation.
 */
export function validControllerRelease(attempt, event, stop) {
  return Boolean(attempt && attempt.attemptId === attempt.actionId && attempt.dispatchedAt !== undefined &&
    attempt.route && (attempt.cancellation === 'client' || attempt.cancellation === 'user') &&
    stop?.preserveControllerSession && stop.source === attempt.cancellation && validBindingValue(event.controllerBinding));
}

/** @param {Event} event */
export function controllerConfirmation(event) {
  if (event.kind === 'controller.released') return { attemptId: event.attemptId, binding: event.controllerBinding };
  if (event.kind === 'attempt.outcome' && event.controllerBinding !== undefined) {
    return { attemptId: event.outcome.attemptId, binding: event.controllerBinding };
  }
}

/** @typedef {Pick<DispatchRoute,'authorityRef'|'configurationRef'|'providerId'|'profileId'>} ControllerRoute */
/** @typedef {{confirmation: {attemptId:string,binding?:string}, route: DispatchRoute,
 * contradicted: boolean, recoveryOnly?: true, retrospectiveRestriction?: true}} ControllerRelease */
/** @typedef {{route?: DispatchRoute, settled: boolean, executed: boolean, blocked: boolean,
 * inheritedBlocked: boolean, scopeInvalidated?: boolean, inheritedScopeInvalidated?: boolean, inherited?: ControllerRelease, inheritedEligible: boolean,
 * release?: ControllerRelease, recovery?: ControllerRelease, forwarded: boolean, restoreRequired: boolean,
 * restoreResolved: boolean, restoreUnresolved: boolean, restoreBlocked: boolean,
 * addressedStop?: boolean, pendingReplacement?: boolean, completedReplacement?: true, setupReceipt?: ControllerReceipt, pendingSetup?: {primary:ControllerReceipt,bodies:Observation[]}, preSettlementContradicted?:boolean, pendingRestriction?:string}} ControllerDispatch */

/** @param {DispatchRoute|undefined} saved @param {ControllerRoute|undefined} route @param {boolean} [crossProfile] */
function compatibleControllerRoute(saved, route, crossProfile = false) {
  return saved && route && saved.configurationRef === route.configurationRef &&
    saved.providerId === route.providerId && (saved.profileId === route.profileId ||
      (crossProfile && saved.authorityRef !== undefined && route.authorityRef !== undefined)) &&
    (saved.authorityRef === undefined || saved.authorityRef === route.authorityRef);
}

/** @typedef {Extract<Event,{kind:'attempt.outcome'}>} ControllerReceipt */

/** A format reader derives compatibility facts from the original receipt.
 * Core correlates them to an eligible dispatch and inherited source.
 * With a pointer and body it interprets local process finality and setup diagnostics.
 * The recorded-retirement projection is for validating historical links only;
 * it must not participate in live admission or retrospective ownership.
 * Neither an allocated journal event ID nor a persistence timestamp is proof
 * of an observed diagnostic. Its payload can be checked before commit.
 * @typedef {(event:Omit<ControllerReceipt,'eventId'|'receivedAt'>, pointer?:Outcome['outputRefs'][number], body?:Observation, projection?:'recorded_retirement'|'current_disposition'|'pending_restriction'|'current_restriction', hasPredecessor?:boolean)=>
 *   'retired'|'unconfirmed_restore'|'ambiguous_setup'|'ambiguous_replacement'|'disputed_setup'|'process_finality'|'diagnostic_stderr'|'diagnostic_setup'|'delivery_refusal'|'setup_disposition'|'initial_refusal'|'diagnostic_binding_limit'|'recovery_disposition'|'restore_cancelled'|undefined} LegacyControllerEvidenceReader
 */

/** @param {Omit<ControllerReceipt, 'eventId'|'receivedAt'|'operationId'>} event */
function isPrePromptFailure(event) {
  return event.dispatchCertainty === 'not_sent' && event.outcome.effect === 'none' &&
    (event.outcome.terminal === 'failed' || event.outcome.terminal === 'cancelled') &&
    !event.resultRef && !event.controllerBinding &&
    !event.findings?.length && !event.registeredObservationRefs?.length &&
    !Object.values(event.outcome.usage).some(amount => amount !== null && amount > 0);
}

/** @param {ControllerReceipt} initial @param {ControllerReceipt} event
 * @param {LegacyControllerEvidenceReader|undefined} readEvidence */
function repeatsControllerSetup(initial, event, readEvidence) {
  if (!event.late || event.statusLookup || initial.operationId !== event.operationId || !isPrePromptFailure(event) ||
      event.controllerStop || event.controllerUntransferredFrom !== undefined ||
      event.controllerRestoreResolvedFrom !== undefined || (event.controllerRestoreUnresolvedFrom !== undefined &&
        event.controllerRestoreUnresolvedFrom !== initial.controllerRestoreUnresolvedFrom) ||
      event.controllerRecoveryBinding !== undefined || event.controllerSetupReleased || event.controllerPriorRetired) return false;
  const {outputRefs: original, ...outcome} = initial.outcome;
  const {outputRefs: received, ...updated} = event.outcome;
  if (received.length < original.length || !sameRecord(outcome, updated) ||
      !original.every((pointer, index) => sameRecord(pointer, received[index]))) return false;
  const refs = new Set(received.map(pointer => pointer.ref));
  const added = received.slice(original.length);
  const observations = event.observations ?? [];
  const bodies = new Map(observations.map(body => [body.ref, body]));
  if (refs.size !== received.length || bodies.size !== observations.length) return false;
  const originals = new Map((initial.observations ?? []).map((body, index) => [body.ref, {body, index}]));
  let previousIndex = -1;
  /** @type {Observation|undefined} */
  let processFinality;
  /** @type {Observation|undefined} */
  let stderr;
  let recoverySupplement=false;
  for (const pointer of added) {
    const body = bodies.get(pointer.ref);
    const known = originals.get(pointer.ref);
    // R13 could publish the restore diagnostic in the first receipt's bodies
    // before populating its pointer list. Its late pointer links that saved body.
    if (!processFinality && !stderr && known && known.index > previousIndex &&
        known.body.source === 'host_observed' && known.body.provenance?.kind === 'host_transport' &&
        known.body.provenance.sourceId === event.outcome.attemptId && pointer.source === known.body.source &&
        pointer.kind === (known.body.provenance.exit?.kind === 'agent_exit' ? 'agent_exit' : 'output') &&
        (pointer.providerRef === undefined || pointer.providerRef === known.body.providerRef) &&
        (!body || sameRecord(body, known.body))) {
      previousIndex = known.index;
      continue;
    }
    if (recoverySupplement || !body || known || body.provenance?.sourceId !== event.outcome.attemptId ||
        pointer.source !== body.source ||
        (pointer.providerRef !== undefined && pointer.providerRef !== body.providerRef) ||
        pointer.kind !== (body.provenance.exit?.kind === 'agent_exit' ? 'agent_exit' : 'output')) return false;
    if(processFinality){
      if(pointer.coordinationOnly!==body.provenance.coordinationOnly)return false;
      // A current normalized recovery marker can follow the existing exact
      // process-finality witness. It confirms only the already admitted
      // restrictive binding (or unknown target), not an additional release.
      const disposition = readEvidence
        ? readEvidence({...event,controllerRecoveryBinding:initial.controllerRecoveryBinding,
          controllerPriorRetired:initial.controllerPriorRetired},pointer,body)==='recovery_disposition'
        // Provider-neutral structural replay can preserve, but never
        // establish, the previously admitted restriction. With a reader,
        // its canonical provider evidence validation remains mandatory.
        : body.source==='host_observed' && body.provenance.kind==='host_transport' &&
          !body.provenance.exit && !body.provenance.processFinality && !body.summary && !body.native &&
          !body.artifact && !body.reportedContext && !body.captureState && body.completeness==='complete' &&
          body.providerRef!==undefined && pointer.kind==='output' &&
          sameRecord(body.value,recoveryClaim(initial.controllerRecoveryBinding,Boolean(initial.controllerPriorRetired)));
      if(initial.controllerRecoveryBinding===undefined || !disposition ||
         observations.indexOf(body)<=observations.indexOf(processFinality))return false;
      recoverySupplement=true;
      bodies.delete(pointer.ref);
      continue;
    }
    const classification = readEvidence?.(event, pointer, body);
    // A final interrupted-restore receipt may be handed off before the
    // ordinary invocation reply joins its already captured bodies. An exact
    // current-attempt host diagnostic may complete that negative-only receipt;
    // it cannot supply a release or excuse an unrelated output.
    if (!stderr && initial.controllerRestoreUnresolvedFrom !== undefined &&
        initial.outcome.diagnostics.some(diagnostic => diagnostic.code === 'CONTROLLER_RESTORE_UNCONFIRMED') &&
        (classification === 'diagnostic_setup' ||
          !readEvidence && initial.outcome.diagnostics.some(diagnostic =>
            diagnostic.code === 'CONTROLLER_RESTORE_UNCONFIRMED' && diagnostic.ref === pointer.ref) &&
            !body.provenance.exit && !body.summary && !body.native && !body.artifact && !body.captureState &&
            !body.reportedContext && body.completeness === 'complete' && pointer.kind === 'output') &&
        body.source === 'host_observed' && body.provenance.kind === 'host_transport') {
      bodies.delete(pointer.ref);
      continue;
    }
    if (!stderr && classification === 'diagnostic_stderr' && body.source === 'provider_reported' &&
        body.provenance.kind === 'provider_report' && body.providerRef &&
        ![...originals.values()].some(item => item.body.providerRef === body.providerRef || item.body.ref === body.providerRef) &&
        !observations.some(item => item !== body && (item.providerRef === body.providerRef || item.ref === body.providerRef)) &&
        !received.some(item => item !== pointer && (item.providerRef === body.providerRef || item.ref === body.providerRef))) {
      stderr = body;
    } else if (body.source === 'host_observed' && body.provenance.kind === 'host_transport' &&
        (classification === 'process_finality' || (!readEvidence && body.provenance.processFinality &&
          body.providerRef !== undefined && pointer.providerRef === body.providerRef && isClosedLocalProcess(body)))) {
      processFinality = body;
    } else return false;
    bodies.delete(pointer.ref);
  }
  if (stderr) {
    const diagnostics = updated.diagnostics.flatMap(item => item.ref === undefined ? [] : [item.ref]);
    if (!processFinality || observations.indexOf(stderr) >= observations.indexOf(processFinality) ||
        !diagnostics.length || diagnostics.some(ref => !refs.has(ref))) return false;
  }
  // A repeat may omit old bodies. Any body supplied again must be identical.
  return (!added.length || processFinality !== undefined) &&
    [...bodies.values()].every(body => {
      const original = originals.get(body.ref);
      if (original) return sameRecord(body, original.body);
      // The in-process port can record an unreferenced transport note with a
      // repeated unchanged outcome. The note supplies no restoration proof.
      return !added.length && !refs.has(body.ref) && body.source === 'host_observed' &&
        body.provenance?.kind === 'host_transport' && !body.provenance.exit && body.providerRef === undefined;
    });
}

/** @param {Omit<ControllerReceipt, 'eventId'|'receivedAt'|'operationId'>} event */
function contradictsNonTransfer(event, allowHostRefs = false) {
  const {outcome} = event;
  const restoreRefused = outcome.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED');
  return !isPrePromptFailure(event) ||
    outcome.outputRefs.some(ref => (!restoreRefused && !allowHostRefs) || ref.source !== 'host_observed') ||
    Boolean(event.observations?.some(body => body.source === 'provider_reported' || body.source === 'model_claim'));
}

/** A diagnostic provider report can accompany a known pre-prompt failure.
 * It can carry an existing restriction but cannot prove non-transfer or
 * establish absence. Tool reports and model results remain contradictory.
 * @param {Omit<ControllerReceipt,'eventId'|'operationId'|'receivedAt'>} event
 * @param {boolean} [attested]
 */
function isControllerSetupFailure(event, attested = false) {
  if (!isPrePromptFailure(event)) return false;
  const diagnosticRefs = new Set(event.outcome.diagnostics.map(item => item.ref));
  const reports = new Set();
  for (const body of event.observations ?? []) {
    if (body.source === 'host_observed') continue;
    if (body.source !== 'provider_reported' || body.provenance?.kind !== 'provider_report' ||
        body.provenance.sourceId !== event.outcome.attemptId || (!attested && !diagnosticRefs.has(body.ref)) ||
        body.summary || body.native || reports.has(body.ref)) return false;
    reports.add(body.ref);
  }
  return event.outcome.outputRefs.every(pointer => pointer.source === 'host_observed' ||
    (pointer.source === 'provider_reported' && pointer.kind === 'output' && reports.has(pointer.ref)));
}

/** Delivery-only evidence is not an acquisition or release attestation.
 * Its persistence makes replay distinguish new, witnessed refusals from
 * a legacy unknown outcome. It cannot provide an address.
 * @param {Attempt} attempt @param {Omit<ControllerReceipt,'eventId'|'receivedAt'>} event
 * @param {number} generation @param {boolean} cancelled
 * @param {LegacyControllerEvidenceReader} [readEvidence]
 */
export function validSetupDelivery(attempt,event,generation,cancelled,readEvidence) {
  if (event.controllerSetupDeliveryOnly === undefined || event.controllerSetupSettled) return true;
  const {outcome} = event;
  const [local,native] = outcome.diagnostics;
  if (event.controllerSetupDeliveryOnly !== true || attempt.actionId !== attempt.attemptId ||
      attempt.status !== 'dispatched' || !attempt.route || attempt.generation !== generation ||
      event.late || event.statusLookup || event.controllerRestoreUnresolvedFrom !== undefined ||
      event.controllerRestoreResolvedFrom !== undefined || event.controllerPriorRetired ||
      event.controllerUntransferredFrom !== undefined || event.controllerRecoveryBinding !== undefined ||
      event.controllerSetupReleased || !isPrePromptFailure(event) ||
      !(cancelled && outcome.terminal === 'cancelled' && local?.code === 'CANCELLED' ||
        event.controllerStop && outcome.terminal === 'failed' && local?.code === 'DEADLINE_EXCEEDED') ||
      outcome.diagnostics.length !== 2 || !native.ref) return false;
  return witnessedSetupDelivery(event, readEvidence);
}

/** Cleanup bookkeeping is not an acquisition witness. Only these exact
 * attempt-owned notes may accompany a scoped native setup receipt.
 * @param {Observation} body @param {string} attemptId */
export function setupCleanupNote(body,attemptId) {
  return body.source==='host_observed' && body.provenance?.kind==='host_transport' &&
    body.provenance.sourceId===attemptId && !body.provenance.exit && !body.providerRef &&
    !body.native && !body.summary && !body.captureState && !body.artifact && !body.reportedContext &&
    body.completeness==='complete' &&
    (body.ref==='host:cleanup-pending:'+attemptId && sameRecord(body.value,{status:'not_confirmed',reason:'cleanup_grace_elapsed',slotRetained:true}) ||
     body.ref==='host:cleanup-detached:'+attemptId && sameRecord(body.value,{status:'detached'}));
}

/** Match the exact, bounded receipt before fold and on cold replay. The native
 * refusal supplies non-send; optional stderr never supplies a phase or ownership.
 * @param {Omit<ControllerReceipt,'eventId'|'receivedAt'>} event
 * @param {LegacyControllerEvidenceReader} [readEvidence] */
export function witnessedSetupDelivery(event,readEvidence) {
  const {outcome}=event;
  const native=outcome.diagnostics.at(-1);
  const bodies=new Map(event.observations?.map(body=>[body.ref,body]));
  const pointers=new Map(outcome.outputRefs.map(pointer=>[pointer.ref,pointer]));
  if (!native?.ref || !pointers.has(native.ref) || pointers.size!==outcome.outputRefs.length || bodies.size!==event.observations?.length ||
      ![...bodies.values()].every(body=>pointers.has(body.ref) || setupCleanupNote(body,outcome.attemptId) ||
        // R18 allowed additional complete host-only notes without pointers.
        // They are not witnesses and may never be provider/model reports.
        (!event.controllerSetupSettled && ['PERMISSION_DENIED','CONTROLLER_RESTORE_UNCONFIRMED'].includes(native.code) &&
         body.source==='host_observed' && body.provenance?.kind==='host_transport' &&
         body.provenance.sourceId===outcome.attemptId && body.completeness==='complete' &&
         body.value!==undefined && !body.native && !body.summary && !body.captureState && !body.artifact && !body.reportedContext))) return false;
  let refusal=false;
  for (const [ref,pointer] of pointers) {
    const body=bodies.get(ref);
    if (!body || body.provenance?.sourceId!==outcome.attemptId || body.summary || body.native || body.artifact ||
        body.captureState || body.reportedContext || body.value===undefined || pointer.source!==body.source ||
        pointer.providerRef!==undefined && pointer.providerRef!==body.providerRef ||
        pointer.kind!==(body.provenance.exit?.kind==='agent_exit'?'agent_exit':'output')) return false;
    const witness=readEvidence?.(event,pointer,body);
    if (witness==='delivery_refusal' || witness==='initial_refusal') refusal=true;
    if (body.source==='host_observed' && body.provenance.kind==='host_transport' && body.completeness==='complete') continue;
    if (witness!=='diagnostic_stderr' && witness!=='delivery_refusal' && witness!=='diagnostic_setup') return false;
  }
  return refusal;
}

/** The first (local) diagnostic is not evidence of acquisition. Admission
 * and cold replay independently match every pointer of the final native
 * setup receipt, including its non-reusable disposition.
 * @param {Omit<ControllerReceipt,'eventId'|'receivedAt'>} event
 * @param {LegacyControllerEvidenceReader} [readEvidence] @param {boolean} [restriction] */
export function witnessedSetupDisposition(event,readEvidence,restriction=false) {
  const proofBodies=event.observations?.filter(body=>!setupCleanupNote(body,event.outcome.attemptId));
  const bodies=new Map(proofBodies?.map(body=>[body.ref,body]));
  const pointers=event.outcome.outputRefs;
  const native=event.outcome.diagnostics.at(-1);
  if (!native?.ref || !pointers.some(p=>p.ref===native.ref) || bodies.size!==proofBodies?.length ||
      pointers.length!==bodies.size || new Set(pointers.map(p=>p.ref)).size!==pointers.length) return false;
  let disposition=false;
  let nativeError=false;
  for (const pointer of pointers) {
    const body=bodies.get(pointer.ref);
    if (!body || body.provenance?.sourceId!==event.outcome.attemptId || body.summary || body.native ||
        body.artifact || body.captureState || body.reportedContext || body.value===undefined ||
        pointer.source!==body.source || pointer.providerRef!==undefined && pointer.providerRef!==body.providerRef ||
        pointer.kind!==(body.provenance.exit?.kind==='agent_exit'?'agent_exit':'output')) return false;
    const proof=readEvidence?.(event,pointer,body);
    if (proof==='setup_disposition') disposition=true;
    if (proof==='diagnostic_setup' &&
        (restriction && native.ref===pointer.ref ||
         !restriction && (native.code==='PERMISSION_DENIED'||native.code==='PROVIDER_START_FAILED'||native.code==='CANCELLED') && body.source==='provider_reported' ||
         !restriction && native.code==='CAPABILITY_UNAVAILABLE' && native.ref===pointer.ref) ||
        !restriction && native.ref===pointer.ref && (proof==='diagnostic_binding_limit' ||
          proof==='process_finality' && ['CANCELLED','DEADLINE_EXCEEDED'].includes(native.code))) nativeError=true;
    if (body.source==='host_observed' && body.provenance.kind==='host_transport' && body.completeness==='complete') continue;
    if (proof!=='diagnostic_stderr' && proof!=='diagnostic_setup') return false;
  }
  return (restriction ? !disposition : disposition) && (nativeError ||
    !restriction && readEvidence?.(event,undefined,undefined,'current_disposition')==='setup_disposition');
}

/** Current scoped restriction: exact marker for a new target (possibly
 * unknown) or correlated cancellation of an existing restore. Neither is
 * a grant to reuse an ordinary session. Historical refusal checks remain
 * separate for older writers.
 * @param {Omit<ControllerReceipt,'eventId'|'receivedAt'>} event
 * @param {LegacyControllerEvidenceReader} [readEvidence] */
export function witnessedSetupRestriction(event,readEvidence) {
  const proofs=event.observations?.filter(body=>!setupCleanupNote(body,event.outcome.attemptId));
  const pointers=event.outcome.outputRefs;
  const bodies=new Map(proofs?.map(body=>[body.ref,body]));
  const native=event.outcome.diagnostics.at(-1);
  if(!native?.ref || !pointers.some(p=>p.ref===native.ref) || bodies.size!==proofs?.length ||
      pointers.length!==bodies.size || new Set(pointers.map(p=>p.ref)).size!==pointers.length)return false;
  let witness=0;
  for(const pointer of pointers){
    const body=bodies.get(pointer.ref);
    if(!body || body.provenance?.sourceId!==event.outcome.attemptId || body.summary || body.native ||
        body.artifact || body.captureState || body.reportedContext || body.value===undefined ||
        pointer.source!==body.source || pointer.providerRef!==undefined && pointer.providerRef!==body.providerRef ||
        pointer.kind!==(body.provenance.exit?.kind==='agent_exit'?'agent_exit':'output'))return false;
    if(pointer.coordinationOnly!==body.provenance.coordinationOnly)return false;
    const proof=readEvidence?.(event,pointer,body);
    if(proof==='recovery_disposition' || proof==='restore_cancelled')witness++;
    if(body.source==='host_observed' && body.provenance.kind==='host_transport' && body.completeness==='complete')continue;
    if(proof!=='diagnostic_stderr' && proof!=='diagnostic_setup')return false;
  }
  return witness===1;
}

/** A structural reader does not interpret provider diagnostics. It can read a
 * previously admitted *restrictive* normalized claim after checking its
 * complete receipt. This is not sufficient for live receipt admission.
 * @param {Omit<ControllerReceipt,'eventId'|'receivedAt'>} event */
function structuralRecoveryClaim(event){
  const proofs=event.observations?.filter(body=>!setupCleanupNote(body,event.outcome.attemptId));
  const points=event.outcome.outputRefs;
  const bodies=new Map(proofs?.map(body=>[body.ref,body]));
  const native=event.outcome.diagnostics.at(-1);
  if(event.controllerRecoveryBinding===undefined||!native?.ref||!points.some(p=>p.ref===native.ref)||
     bodies.size!==proofs?.length||bodies.size!==points.length||new Set(points.map(p=>p.ref)).size!==points.length)return false;
  let witnesses=0;
  for(const pointer of points){
    const body=bodies.get(pointer.ref);
    if(!body||body.provenance?.sourceId!==event.outcome.attemptId||body.summary||body.native||body.artifact||body.captureState||
       body.reportedContext||body.value===undefined||pointer.source!==body.source||
       pointer.providerRef!==undefined&&pointer.providerRef!==body.providerRef||
       pointer.kind!==(body.provenance.exit?.kind==='agent_exit'?'agent_exit':'output'))return false;
    if(pointer.coordinationOnly!==body.provenance.coordinationOnly)return false;
    if(body.provenance.coordinationOnly){
      if(body.source!=='host_observed'||body.provenance.kind!=='host_transport'||body.provenance.exit||
         body.provenance.processFinality||body.completeness!=='complete'||!body.providerRef||
         !sameRecord(body.value,recoveryClaim(event.controllerRecoveryBinding,Boolean(event.controllerPriorRetired))))return false;
      witnesses++;
    }
  }
  return witnesses===1;
}

/** @param {DispatchRoute} prior @param {DispatchRoute|undefined} route */
function compatibleRestoreApproval(prior, route) {
  return prior.approvalMode?.nativeValue === undefined ||
    (route?.approvalMode?.nativeValue !== undefined && sameRecord(prior.approvalMode.binding, route.approvalMode.binding));
}

/** @param {Omit<Extract<Event,{kind:'attempt.outcome'}>, 'eventId'|'receivedAt'|'operationId'>} event */
export function confirmsControllerRestoreRefusal(event) {
  const { terminal, diagnostics } = event.outcome;
  const code = diagnostics[0]?.code;
  return ((terminal === 'failed' && ['CONTROLLER_RESTORE_UNCONFIRMED', 'DEADLINE_EXCEEDED'].includes(code)) ||
      (terminal === 'cancelled' && code === 'CANCELLED')) &&
    diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED') &&
    !contradictsNonTransfer(event);
}

/** A replay-local index. A dispatch captures its predecessor once. Forwarded
 * releases share one contradiction flag, so a late receipt never walks the chain.
 * Structural replay still recognizes R7 markers written after a contradiction.
 * @param {LegacyControllerEvidenceReader} [legacyEvidence]
 */
export function controllerOwnership(legacyEvidence) {
  /** @type {Map<string, ControllerDispatch>} */
  const dispatches = new Map();
  /** @type {ControllerDispatch|undefined} */
  let latest;
  // Track only current-generation reservations eligible for an ordinary receipt.
  /** @type {Set<string>} */
  const pending = new Set();

  /** @param {ControllerRoute|undefined} route @param {boolean} [crossProfile] @returns {ControllerRelease|undefined} */
  function candidate(route, crossProfile = false) {
    if (!latest?.settled || !compatibleControllerRoute(latest.route, route, crossProfile)) return;
    if (latest.recovery) return latest.scopeInvalidated ? undefined : latest.recovery;
    if(latest.pendingRestriction && !latest.scopeInvalidated && latest.route)
      return {confirmation:{attemptId:latest.pendingRestriction},route:latest.route,
        contradicted:true,recoveryOnly:true};
    if (latest.forwarded) {
      if (!(latest.restoreRequired ? latest.inheritedScopeInvalidated : latest.inheritedBlocked) &&
          compatibleControllerRoute(latest.inherited?.route, route, crossProfile)) return latest.inherited;
    } else if (!latest.blocked) return latest.release;
  }

  /** @param {Event} event @param {boolean} [controllerDispatch] */
  function observe(event, controllerDispatch = false) {
    if (event.kind === 'attempt.reserved' && event.actionId === event.attemptId) pending.add(event.attemptId);
    if (event.kind === 'attempt.cancel_requested') pending.delete(event.attemptId);
    if (event.kind === 'action.cancelled') pending.delete(event.actionId);
    if (event.kind === 'attempt.dispatched' && controllerDispatch) {
      let inherited = candidate(event.route, event.controllerRouteFrom !== undefined);
      if (!inherited) {
        // Earlier writers could switch profiles on a route they treated as
        // retired, with no transfer marker. Retain the retrospectively
        // unresolved target across a compatible same-provider switch; never
        // infer a usable binding or transfer authorization from its absence.
        const compatible = candidate(event.route, true);
        if (compatible?.retrospectiveRestriction) inherited = compatible.confirmation.binding === undefined ? compatible :
          {route:compatible.route, confirmation:{attemptId:compatible.confirmation.attemptId},
            contradicted:false, recoveryOnly:true, retrospectiveRestriction:true};
      }
      const inheritedRestriction = Boolean(inherited && (inherited.recoveryOnly || latest?.forwarded && latest.restoreRequired));
      latest = {
        route: event.route, inherited,
        inheritedEligible: Boolean(inherited?.confirmation.binding && !inherited.contradicted && !latest?.restoreBlocked &&
          compatibleRestoreApproval(inherited.route, event.route)),
        settled: false, executed: false, blocked: false, inheritedBlocked: false, forwarded: false,
        restoreRequired: inheritedRestriction, restoreBlocked: inheritedRestriction && Boolean(latest?.restoreBlocked),
        restoreResolved: false, restoreUnresolved: false,
      };
      dispatches.set(event.attemptId, latest);
      return;
    }
    if (event.kind === 'operation.cancelled' || event.kind === 'operation.recovered' ||
        event.kind === 'operation.continued') {
      pending.clear();
      if (!latest) return;
      latest.addressedStop = event.kind === 'operation.cancelled' && event.preserveControllerSession === true &&
        !latest.settled;
      /** @param {DispatchRoute|undefined} route */
      const interrupts = route => event.kind === 'operation.cancelled' ? !event.preserveControllerSession :
        Boolean(event.trusted && (event.trusted.configurationRef !== route?.configurationRef ||
          event.trusted.authorityRef !== route?.authorityRef));
      if (event.kind !== 'operation.cancelled') {
        latest.scopeInvalidated ||= interrupts(latest.route);
        latest.inheritedScopeInvalidated ||= interrupts(latest.inherited?.route);
      }
      latest.blocked ||= interrupts(latest.route);
      latest.inheritedBlocked ||= interrupts(latest.inherited?.route);
      return;
    }
    const confirmation = controllerConfirmation(event);
    if (confirmation) {
      const entry = dispatches.get(confirmation.attemptId);
      if (entry?.route) {
        // A historical writer could acquire/close another resource while its
        // earlier unknown acquisition was not yet recognized. The later close
        // does not resolve that unknown target. An actually completed later
        // turn, however, establishes the new line without rewriting its history.
        const supersedes = event.kind === 'attempt.outcome' && !entry.settled && !event.late && !event.statusLookup &&
          event.dispatchCertainty === 'sent' && event.outcome.terminal === 'completed';
        // A valid close on the exact known target (e.g. addressed Stop on
        // an upgraded reader's probe) settles that restriction. Closing a
        // different target, or a target with an unknown predecessor, cannot.
        const sameTarget = entry.inherited?.confirmation.binding !== undefined && confirmation.binding === entry.inherited.confirmation.binding;
        if (!entry.inherited?.retrospectiveRestriction || supersedes || sameTarget) {
          entry.release ??= { confirmation, route: entry.route, contradicted: false };
          entry.executed = true;
          if (event.kind === 'controller.released') entry.forwarded = false;
        }
      }
    }
    if (event.kind === 'findings.published') {
      const entry = dispatches.get(event.attemptId);
      if (entry) {
        entry.executed = true;
        if (entry.recovery) entry.recovery.contradicted = true;
      }
    }
    if (event.kind === 'attempt.outcome') {
      const primary = pending.delete(event.outcome.attemptId);
      const entry = dispatches.get(event.outcome.attemptId);
      if (!entry) return;
      const firstReceipt = !entry.settled;
      entry.settled = true;
      if (firstReceipt && !event.late && !event.statusLookup && !event.controllerBinding &&
          !event.controllerSetupReleased && !event.controllerSetupDeliveryOnly && !event.controllerRestoreResolvedFrom &&
          !event.controllerRestoreUnresolvedFrom && !event.controllerUntransferredFrom && !event.controllerCompletedReplacementFrom &&
          event.controllerRecoveryBinding===undefined &&
          (event.dispatchCertainty==='unknown' && event.outcome.terminal==='unknown' && event.outcome.effect==='unknown' || isPrePromptFailure(event)) &&
          ['DEADLINE_EXCEEDED','CANCELLED'].includes(event.outcome.diagnostics[0]?.code) &&
          !event.resultRef && !event.findings?.length && !event.registeredObservationRefs?.length &&
          !Object.values(event.outcome.usage).some(amount=>amount!==null && amount>0) &&
          event.observations?.some(body=>setupCleanupNote(body,event.outcome.attemptId) &&
            body.ref==='host:cleanup-pending:'+event.outcome.attemptId)) {
        entry.pendingSetup={primary:event,bodies:[...event.observations]};
        entry.preSettlementContradicted=entry.inherited?.contradicted;
        entry.pendingRestriction=legacyEvidence?.(event,undefined,undefined,'pending_restriction')==='ambiguous_setup'?event.outcome.attemptId:undefined;
      }
      if (event.controllerSetupSettled) {
        // Admission (including cold replay) checked the original pending
        // owner and exact proof. Its primary local uncertainty is not a
        // contradiction of the now-detached native setup receipt.
        entry.pendingSetup=undefined;
        entry.pendingRestriction=undefined;
        entry.setupReceipt=event;
        entry.executed=false;
        entry.restoreBlocked=false;
        if(entry.inherited)entry.inherited.contradicted=Boolean(entry.preSettlementContradicted);
        const resolved=event.controllerRestoreResolvedFrom!==undefined;
        const unresolved=event.controllerRestoreUnresolvedFrom!==undefined;
        entry.restoreResolved=resolved;
        entry.restoreUnresolved=unresolved;
        entry.restoreRequired ||= unresolved;
        entry.forwarded=entry.restoreRequired && !resolved;
        if(event.controllerRecoveryBinding!==undefined && entry.route){
          entry.recovery={confirmation:{attemptId:event.outcome.attemptId,binding:event.controllerRecoveryBinding===false?undefined:event.controllerRecoveryBinding},
            route:entry.route,contradicted:false,recoveryOnly:true};
          entry.forwarded=false;
        }
        return;
      }
      if (!firstReceipt && entry.pendingSetup) {
        // Only unchanged, observation-only reports may fill the exact
        // pending prefix before its explicit settlement.
        if (!event.late || event.statusLookup || event.findings?.length || event.resultRef ||
            event.registeredObservationRefs?.length || event.controllerBinding ||
            event.controllerRestoreResolvedFrom || event.controllerRestoreUnresolvedFrom || event.controllerSetupReleased ||
            event.controllerSetupDeliveryOnly || event.controllerRecoveryBinding!==undefined ||
            !sameRecord(event.outcome,entry.pendingSetup.primary.outcome) ||
            event.dispatchCertainty!==entry.pendingSetup.primary.dispatchCertainty) entry.pendingSetup=undefined;
        else {
          entry.pendingSetup.bodies.push(...event.observations??[]);
          entry.pendingRestriction ||= legacyEvidence?.(event,undefined,undefined,'pending_restriction')==='ambiguous_setup'?event.outcome.attemptId:undefined;
        }
      }
      if (firstReceipt && !event.late && !event.statusLookup && entry.restoreRequired &&
          !event.controllerBinding && event.controllerRecoveryBinding===undefined && !event.controllerSetupReleased && !event.controllerPriorRetired &&
          !event.controllerSetupDeliveryOnly && !event.controllerUntransferredFrom &&
          !event.controllerRestoreResolvedFrom && !event.controllerRestoreUnresolvedFrom &&
          (event.dispatchCertainty==='unknown' && event.outcome.terminal==='unknown' && event.outcome.effect==='unknown' &&
            ['DEADLINE_EXCEEDED','CANCELLED'].includes(event.outcome.diagnostics[0]?.code) ||
           event.dispatchCertainty==='sent' && event.outcome.terminal==='completed')) {
        entry.pendingReplacement=event.observations?.some(body=>body.ref==='host:cleanup-pending:'+event.outcome.attemptId &&
          body.source==='host_observed' && body.provenance?.kind==='host_transport' && body.provenance.sourceId===event.outcome.attemptId &&
          !body.providerRef && !body.native && !body.provenance.exit && !body.summary && !body.artifact && !body.captureState &&
          !body.reportedContext && body.completeness==='complete' && sameRecord(body.value,{status:'not_confirmed',reason:'cleanup_grace_elapsed',slotRetained:true}));
      } else if (!firstReceipt && (event.statusLookup || event.dispatchCertainty==='not_sent' ||
          event.outcome.terminal==='failed' || event.outcome.terminal==='cancelled')) entry.pendingReplacement=false;
      if (event.controllerCompletedReplacementFrom !== undefined && (firstReceipt || entry.pendingReplacement)) {
        entry.pendingReplacement=false;
        // The predecessor was retired and its completed successor positively
        // detached. A technical interruption does not grant reuse of either.
        entry.completedReplacement=true;
        entry.restoreResolved=true;
        entry.forwarded=false;
        entry.executed=true;
        return;
      }
      if (entry.completedReplacement) {
        // An ordinary later handoff of the same completed result does not
        // change disposition. Incompatible final evidence must remain fenced.
        if (event.dispatchCertainty==='not_sent' || event.outcome.terminal==='failed' || event.outcome.terminal==='cancelled') {
          if (entry.route) entry.recovery ??= {confirmation:{attemptId:event.outcome.attemptId},
            route:entry.route,contradicted:true,recoveryOnly:true};
        }
        return;
      }
      if (entry.inherited?.retrospectiveRestriction && firstReceipt && !event.late && !event.statusLookup &&
          event.dispatchCertainty === 'sent' && event.outcome.terminal === 'completed') {
        // A genuine later completed turn is the user's recorded new line.
        // Its old predecessor must not be reanimated even if this turn did
        // not supply a reusable binding (or supplies one during late close).
        entry.inherited = undefined;
        entry.inheritedEligible = false;
        entry.restoreRequired = entry.restoreBlocked = entry.restoreResolved = entry.restoreUnresolved = false;
        entry.forwarded = false;
        entry.executed = true;
        return;
      }
      if (entry.release) return;

      const setupReceipt = primary && entry === latest && entry.route && !entry.executed &&
        event.controllerStop && !event.late && !event.statusLookup && event.controllerUntransferredFrom === undefined;
      const stoppedSetup = entry === latest && entry.addressedStop && event.late && !entry.executed &&
        !entry.setupReceipt && !entry.forwarded && !entry.blocked && entry.route;
      const legacy = !event.controllerSetupDeliveryOnly && (setupReceipt || stoppedSetup) && isPrePromptFailure(event) ? legacyEvidence?.(event) : undefined;
      const ambiguousSetup = legacy === 'ambiguous_setup' || legacy === 'unconfirmed_restore';
      const attestedSetup = legacy && isControllerSetupFailure(event, true);
      // Old writers did not keep this restriction. Mark its provenance on
      // the shared predecessor, not as a new release of this attempt.
      if (legacy === 'unconfirmed_restore' && attestedSetup && entry.inheritedEligible && entry.inherited)
        entry.inherited.retrospectiveRestriction = true;
      // A folded, final not_sent setup refusal also preserves an existing
      // *restriction* through a cancelled Operation. No normal reusable
      // binding can be forwarded by this rule.
      const cancelledSetup = event.controllerSetupDeliveryOnly === true && entry.restoreRequired &&
        firstReceipt && entry === latest;
      const ordinarySetupFailure = (setupReceipt || cancelledSetup) && entry.inheritedEligible && isControllerSetupFailure(event,Boolean(event.controllerSetupDeliveryOnly));
      const legacyResolution = attestedSetup && entry.inheritedEligible && (legacy === 'retired' || legacy === 'ambiguous_replacement');
      const inheritedSource = entry.inherited?.confirmation.binding ? entry.inherited.confirmation.attemptId : undefined;
      // A legacy marker may be readable against its writer's lineage while
      // naming a source the current replay has already retired or replaced.
      const resolved = legacyResolution || (entry.inheritedEligible && inheritedSource !== undefined &&
        event.controllerRestoreResolvedFrom === inheritedSource);
      const unresolved = entry.inheritedEligible && inheritedSource !== undefined &&
        event.controllerRestoreUnresolvedFrom === inheritedSource;
      entry.restoreResolved ||= Boolean(resolved);
      entry.restoreUnresolved ||= unresolved;
      const recoveryBinding = event.controllerRecoveryBinding;
      const setupReleased = event.controllerSetupReleased === true;
      const unknownTarget = legacy === 'ambiguous_replacement' || legacy === 'disputed_setup' ||
        ambiguousSetup && (!entry.inheritedEligible || !attestedSetup);
      // A historical writer could start B without first resolving the old
      // cancelled restore of A. Neither address represents both owners.
      // Live evidence cannot take this path: its admission requires prior
      // retirement. A correlated retirement of known A permits recording B.
      const retrospective = entry.inherited?.retrospectiveRestriction;
      const knownRetrospective = retrospective && entry.inherited?.confirmation.binding !== undefined;
      if (entry.route && (!retrospective || knownRetrospective) && (recoveryBinding !== undefined || unknownTarget)) {
        const competing=combineObligations(knownRetrospective?'known':'none',Boolean(resolved),
          recoveryBinding===false||recoveryBinding===undefined?'unknown':'known',false)==='conflict';
        entry.recovery ??= {
          confirmation: {attemptId: event.outcome.attemptId, binding: competing || recoveryBinding === false ? undefined : recoveryBinding},
          route: entry.route, contradicted: entry.executed, recoveryOnly: true,
          ...((competing || recoveryBinding === undefined && unknownTarget) && {retrospectiveRestriction: true}),
        };
      }

      // Unknown transport outcome is provisional evidence, so a later
      // correlated response can establish the real result.
      const provisional = firstReceipt && event.dispatchCertainty === 'unknown' &&
        event.outcome.terminal === 'unknown' && event.outcome.effect === 'unknown' &&
        !event.resultRef && !event.findings?.length && !event.registeredObservationRefs?.length &&
        event.outcome.outputRefs.every(item => item.source === 'host_observed') &&
        !(event.observations ?? []).some(item => item.source !== 'host_observed') &&
        !Object.values(event.outcome.usage).some(amount => amount !== null && amount > 0);
      const localEvidence = event.controllerSetupDeliveryOnly===true || ordinarySetupFailure || ambiguousSetup || unknownTarget ||
        resolved || setupReleased || recoveryBinding !== undefined ||
        (unresolved && isControllerSetupFailure(event, true));
      const recordedSetup = entry.setupReceipt;
      const repeatedSetup = recordedSetup && repeatsControllerSetup(recordedSetup, event, legacyEvidence);
      if (localEvidence) entry.setupReceipt ??= event;
      const nonTransfer = inheritedSource !== undefined && event.controllerUntransferredFrom === inheritedSource;
      const contradiction = !provisional && !repeatedSetup &&
        (recordedSetup && event.late ? !sameRecord(outcomeReport(recordedSetup), outcomeReport(event)) :
          !localEvidence && contradictsNonTransfer(event));
      if (contradiction) entry.executed = true;

      entry.restoreRequired ||= unresolved || ambiguousSetup ||
        (nonTransfer && confirmsControllerRestoreRefusal(event)) ||
        (entry.restoreResolved && contradiction);
      if (entry.restoreRequired) {
        // Retiring a known attachment and permitting a recovery probe have
        // different evidence requirements. Conflicts preserve only the fence.
        entry.forwarded = !entry.restoreResolved || entry.restoreUnresolved || entry.executed;
        if (firstReceipt) entry.restoreBlocked ||= !localEvidence && !nonTransfer;
        else if (unresolved && localEvidence && !entry.executed) entry.restoreBlocked = false;
      } else if (nonTransfer) {
        entry.forwarded = true;
      }
      if (entry.forwarded && contradiction && entry.inherited) entry.inherited.contradicted = true;
      if (contradiction && entry.recovery) entry.recovery.contradicted = true;
    }
  }

  return {
    observe,
    /** @param {ControllerRoute} route @returns {{attemptId:string,binding:string,restoreRequired?:true,recoveryOnly?:true}|{blocked:true,reason?:'missing_recovery_target'}|undefined} */
    continuation(route) {
      const release = candidate(route, true);
      if (!release) return;
      const {attemptId, binding} = release.confirmation;
      // This is the journal projection only; capability/authority are rechecked
      // at actual dispatch and the adapter negotiates native support.
      const recovery=Boolean(release.recoveryOnly || latest?.forwarded && latest.restoreRequired);
      const routeChoice=nativeRoute(binding===undefined?'unknown':recovery?(release.contradicted||latest?.restoreBlocked?'conflict':'known'):'none',
        !release.contradicted,true,true);
      if(binding===undefined)return {blocked:true,reason:'missing_recovery_target'};
      if(routeChoice==='FENCE')return {blocked:true};
      if(routeChoice==='PROBE')return {attemptId,binding,restoreRequired:true,...(release.recoveryOnly&&{recoveryOnly:true})};
      if(routeChoice==='REUSE')return {attemptId,binding};
    },
    /** Validation-only basis for a relation saved under an earlier writer's
     * interpretation. It says nothing about releasing the unresolved target.
     * @param {DispatchRoute|undefined} route */
    retrospectiveRouteFence(route) {
      return Boolean(candidate(route, true)?.retrospectiveRestriction);
    },
    /** @param {string} attemptId */
    hasEligiblePredecessor(attemptId) { return dispatches.get(attemptId)?.inheritedEligible===true; },
    /** @param {string} attemptId */
    retrospectiveSetupFence(attemptId) {
      const entry = dispatches.get(attemptId);
      return Boolean(entry && entry === latest && !entry.blocked && !entry.inheritedBlocked &&
        entry.inherited?.retrospectiveRestriction && !entry.release);
    },
    /** @param {DispatchRoute|undefined} route @param {string} source */
    verifiesRoute(route, source) {
      const release = candidate(route, true);
      return Boolean(release?.confirmation.binding && !release.contradicted && !latest?.restoreBlocked &&
        compatibleRestoreApproval(release.route, route) &&
        release.confirmation.attemptId === source && candidate(route) !== release);
    },
    /** @param {string} attemptId @param {string} source @param {boolean} late @param {boolean} [absent] */
    verifiesCompletedReplacement(attemptId, source, late, absent) {
      const entry=dispatches.get(attemptId);
      return Boolean(entry && entry===latest && (late ? entry.pendingReplacement : !entry.settled) && (absent || !entry.addressedStop) && !entry.release && !entry.recovery &&
        !entry.scopeInvalidated && !entry.inheritedScopeInvalidated && entry.inheritedEligible && entry.restoreRequired &&
        entry.inherited?.confirmation.attemptId===source);
    },
    /** @param {Omit<ControllerReceipt,'eventId'|'receivedAt'>} event @param {boolean} [historical] */
    verifiesSetupSettlement(event,historical=false) {
      const entry=dispatches.get(event.outcome.attemptId);
      const pending=entry?.pendingSetup;
      if(!entry || entry!==latest || !pending || entry.scopeInvalidated || entry.inheritedScopeInvalidated ||
          entry.release || entry.recovery || entry.preSettlementContradicted || entry.completedReplacement) return false;
      const {primary}=pending;
      const local=primary.outcome.diagnostics[0]?.code;
      if(!event.late || event.statusLookup || event.controllerStop || event.controllerUntransferredFrom ||
          event.controllerCompletedReplacementFrom || !isPrePromptFailure(event) ||
          event.outcome.terminal!==(local==='CANCELLED'?'cancelled':'failed') ||
          !sameRecord(event.outcome.diagnostics[0],primary.outcome.diagnostics[0]) || event.outcome.diagnostics.length!==2) return false;
      const source=event.controllerRestoreResolvedFrom??event.controllerRestoreUnresolvedFrom;
      const resolved=event.controllerRestoreResolvedFrom!==undefined;
      const unresolved=event.controllerRestoreUnresolvedFrom!==undefined;
      const released=event.controllerSetupReleased===true;
      const delivery=event.controllerSetupDeliveryOnly===true;
      const recovery=event.controllerRecoveryBinding;
      if((!delivery && !resolved && !unresolved && !released && recovery===undefined) ||
          recovery!==undefined && (delivery||released||unresolved || recovery!==false && (!validBindingValue(recovery) || recovery===entry.inherited?.confirmation.binding) ||
            entry.restoreRequired&&!resolved) ||
          delivery&&(resolved||unresolved||released) || resolved&&unresolved || unresolved&&released ||
          event.controllerPriorRetired!==(resolved?true:undefined) ||
          source!==undefined&&(!entry.inheritedEligible || entry.inherited?.confirmation.attemptId!==source) ||
          released&&entry.restoreRequired&&!resolved)return false;
      const observations=[...pending.bodies,...event.observations??[]];
      if(!observations.some(body=>body.ref==='host:cleanup-detached:'+event.outcome.attemptId && setupCleanupNote(body,event.outcome.attemptId)))
        return false;
      const attested={...event,observations};
      if(delivery)return witnessedSetupDelivery(attested,legacyEvidence);
      if(recovery!==undefined || unresolved && event.outcome.diagnostics.at(-1)?.code==='CANCELLED')
        return !legacyEvidence&&historical&&recovery!==undefined?structuralRecoveryClaim(attested):witnessedSetupRestriction(attested,legacyEvidence);
      if(released || resolved)return legacyEvidence?.(attested,undefined,undefined,'current_disposition',entry.inheritedEligible)!=='disputed_setup' &&
        witnessedSetupDisposition(attested,legacyEvidence);
      // A scoped, incomplete acquisition may only preserve a restrictive
      // recovery target, never create a reusable binding.
      return unresolved && confirmsControllerRestoreRefusal(attested) && witnessedSetupDisposition(attested,legacyEvidence,true);
    },
    /** @param {string} attemptId @param {string} source @param {boolean} requiresPriorRestriction */
    verifiesRestoreEvidence(attemptId, source, requiresPriorRestriction) {
      const entry = dispatches.get(attemptId);
      return Boolean(entry && entry === latest && !entry.scopeInvalidated && !entry.inheritedScopeInvalidated && !entry.release &&
        entry.inheritedEligible && !entry.executed && entry.inherited?.confirmation.attemptId === source &&
        (!requiresPriorRestriction || entry.restoreRequired));
    },
    /** @param {string} attemptId @param {string|undefined} binding @param {boolean} retiredPrior */
    verifiesSetupEvidence(attemptId, binding, retiredPrior) {
      const entry = dispatches.get(attemptId);
      return Boolean(entry?.route && entry === latest && !entry.scopeInvalidated && !entry.inheritedScopeInvalidated &&
        !entry.release && !entry.recovery && !entry.executed && !entry.restoreResolved && !entry.restoreUnresolved &&
        (!entry.restoreRequired || retiredPrior) &&
        (binding === undefined || binding !== entry.inherited?.confirmation.binding));
    },
    /** @param {string} attemptId @param {string} source @param {boolean} historical */
    verifies(attemptId, source, historical) {
      const entry = dispatches.get(attemptId);
      return Boolean(entry && !entry.executed && entry.inherited?.confirmation.binding &&
        entry.inherited.confirmation.attemptId === source && compatibleRestoreApproval(entry.inherited.route, entry.route) &&
        (historical || entry.inheritedEligible));
    },
  };
}

/** @param {readonly Event[]} events @param {Iterable<Attempt>} attempts @param {LegacyControllerEvidenceReader} [legacyEvidence] */
function replayControllerOwnership(events, attempts, legacyEvidence) {
  const controllers = new Set();
  for (const attempt of attempts) {
    if (attempt.attemptId === attempt.actionId) controllers.add(attempt.attemptId);
  }
  const ownership = controllerOwnership(legacyEvidence);
  for (const event of events) {
    ownership.observe(event, event.kind === 'attempt.dispatched' && controllers.has(event.attemptId));
  }
  return ownership;
}

/** @param {readonly Event[]} events @param {Iterable<Attempt>} attempts @param {ControllerRoute} route @param {LegacyControllerEvidenceReader} [legacyEvidence] */
export function releasedController(events, attempts, route, legacyEvidence) {
  const continuation = controllerContinuation(events, attempts, route, legacyEvidence);
  return continuation && !('blocked' in continuation) && !continuation.recoveryOnly ? continuation : undefined;
}

/** @param {readonly Event[]} events @param {Iterable<Attempt>} attempts @param {ControllerRoute} route @param {LegacyControllerEvidenceReader} [legacyEvidence] */
export function controllerContinuation(events, attempts, route, legacyEvidence) {
  return replayControllerOwnership(events, attempts, legacyEvidence).continuation(route);
}

/** Validate a local receipt using the basis captured before its dispatch.
 * @param {Attempt} attempt @param {Extract<Event,{kind:'attempt.outcome'}>} event
 * @param {number} generation @param {boolean} preserveAfterStop
 * @param {ReturnType<typeof controllerOwnership>} ownership @param {boolean} [historical]
 */
export function validControllerNonTransfer(attempt, event, generation, preserveAfterStop, ownership, historical = false) {
  if (event.controllerUntransferredFrom === undefined) return true;
  const {outcome} = event;
  // R7 admitted a narrower set of structural checks than current admission.
  // Preserve those records while observe() independently marks their release
  // as contradicted, so historical evidence can never authorize reuse.
  const invalidReceipt = historical && !outcome.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED')
    ? event.controllerBinding !== undefined || event.dispatchCertainty !== 'not_sent' ||
      outcome.effect !== 'none' || outcome.outputRefs.length > 0 || event.resultRef !== undefined
    : contradictsNonTransfer(event);
  if (attempt.actionId !== attempt.attemptId || attempt.status !== 'dispatched' || !attempt.route ||
      attempt.generation !== generation || event.late || event.statusLookup || invalidReceipt) return false;
  const code = outcome.diagnostics[0]?.code;
  const addressedStop = !event.controllerStop && preserveAfterStop &&
    (attempt.cancellation === 'client' || attempt.cancellation === 'user');
  const deadline = outcome.terminal === 'failed' && code === 'DEADLINE_EXCEEDED' &&
    ((event.controllerStop && !attempt.cancellation) || addressedStop);
  const stopped = outcome.terminal === 'cancelled' && code === 'CANCELLED' && addressedStop;
  const restoreRefused = event.controllerStop && !attempt.cancellation && confirmsControllerRestoreRefusal(event);
  return (deadline || stopped || restoreRefused) && ownership.verifies(attempt.attemptId, event.controllerUntransferredFrom, historical);
}

/**
 * @param {Attempt} attempt @param {Omit<ControllerReceipt,'eventId'|'receivedAt'>} event @param {number} generation
 * @param {ReturnType<typeof controllerOwnership>} ownership @param {boolean} cancelled
 * @param {LegacyControllerEvidenceReader} [readEvidence] @param {boolean} [historical]
 */
export function validControllerRestoreEvidence(attempt, event, generation, ownership, cancelled, readEvidence,historical=false) {
  if(event.controllerSetupSettled!==undefined) return event.controllerSetupSettled===true &&
    attempt.status==='terminal' && attempt.actionId===attempt.attemptId && attempt.route!==undefined &&
    attempt.generation===generation && (attempt.cancellation ? cancelled : true) &&
    ownership.verifiesSetupSettlement(event,historical);
  if (event.controllerCompletedReplacementFrom !== undefined) {
    const source=event.controllerCompletedReplacementFrom;
    const ref='host:completed-replacement:'+attempt.attemptId;
    const body=event.observations?.find(item=>item.ref===ref);
    const pointer=event.outcome.outputRefs.find(item=>item.ref===ref);
    const code=event.outcome.diagnostics[0]?.code;
    const local=event.outcome.terminal==='unknown' && event.outcome.effect==='unknown' &&
      event.outcome.diagnostics.length===1 && !event.resultRef && !event.findings?.length &&
      ((event.controllerStop || event.late) && !attempt.cancellation && code==='DEADLINE_EXCEEDED' ||
       cancelled && attempt.cancellation && code==='CANCELLED' && !event.controllerStop);
    // The result may already have crossed invoke() while close() still owns
    // the transport. Keep the actual result, including its validated ref.
    const absent=body && sameRecord(body.value,{priorAttemptId:source,completed:true,closed:true,absent:true});
    const completed=event.outcome.terminal==='completed' && (cancelled && attempt.cancellation && !event.controllerStop || absent && !attempt.cancellation && !event.controllerStop);
    return Boolean(attempt.status===(event.late?'terminal':'dispatched') && attempt.route && attempt.attemptId===attempt.actionId &&
      attempt.generation===generation && !event.statusLookup && !event.controllerBinding &&
      !event.controllerUntransferredFrom && !event.controllerRestoreResolvedFrom && !event.controllerRestoreUnresolvedFrom &&
      !event.controllerPriorRetired && !event.controllerSetupReleased && event.controllerRecoveryBinding===undefined &&
      !event.controllerSetupDeliveryOnly && event.dispatchCertainty==='sent' && (local || completed) &&
      pointer?.source==='host_observed' && pointer.kind==='output' && pointer.providerRef===undefined &&
      body?.source==='host_observed' && body.provenance?.kind==='host_transport' &&
      body.provenance.sourceId===attempt.attemptId && !body.provenance.exit && !body.native && !body.summary &&
      !body.captureState && !body.artifact && !body.reportedContext && !body.providerRef && body.completeness==='complete' &&
      (absent || sameRecord(body.value,{priorAttemptId:source,completed:true,closed:true})) &&
      ownership.verifiesCompletedReplacement(attempt.attemptId,source,Boolean(event.late),Boolean(absent)));
  }
  const unresolved = event.controllerRestoreUnresolvedFrom;
  const resolved = event.controllerRestoreResolvedFrom;
  const source = unresolved ?? resolved;
  const recovery = event.controllerRecoveryBinding;
  const released = event.controllerSetupReleased;
  const retired = event.controllerPriorRetired;
  if (retired !== undefined && (retired !== true || resolved === undefined)) return false;
  if (source === undefined && recovery === undefined && released === undefined) return true;
  const setupEvidence = recovery !== undefined || released !== undefined;
  const currentDisposition=readEvidence?.(event,undefined,undefined,'current_disposition',ownership.hasEligiblePredecessor(attempt.attemptId));
  // Provider-owned recognition of a current scoped restriction is mandatory
  // when its interpreter is available. Legacy structural replay retains the
  // already recorded restrictive event, never derives a new release.
  const restriction=readEvidence?.(event,undefined,undefined,'current_restriction');
  const typedClaim=recovery!==undefined&&(event.observations?.some(body=>body.provenance?.coordinationOnly)||
    event.outcome.outputRefs.some(pointer=>pointer.coordinationOnly));
  if(restriction==='disputed_setup'||(typedClaim||restriction==='recovery_disposition')&&
      !(readEvidence?witnessedSetupRestriction(event,readEvidence):historical&&structuralRecoveryClaim(event)))return false;
  if(currentDisposition==='disputed_setup'||currentDisposition==='setup_disposition'&&!witnessedSetupDisposition(event,readEvidence))return false;

  if ((released || resolved) && recovery===undefined && !unresolved && event.outcome.diagnostics.length===2 &&
      ['PERMISSION_DENIED','CAPABILITY_UNAVAILABLE','PROVIDER_START_FAILED','PROTOCOL_ERROR','RESOURCE_LIMIT'].includes(event.outcome.diagnostics[1].code) &&
      ['DEADLINE_EXCEEDED','CANCELLED'].includes(event.outcome.diagnostics[0].code) &&
      !witnessedSetupDisposition(event,readEvidence)) return false;
  if (setupEvidence && (unresolved !== undefined || recovery !== undefined && released !== undefined ||
      recovery !== undefined && recovery !== false && !validBindingValue(recovery) || released !== undefined && released !== true)) return false;
  return !(unresolved !== undefined && resolved !== undefined) &&
    attempt.actionId === attempt.attemptId && attempt.route !== undefined && attempt.generation === generation &&
    (event.late ? attempt.status === 'terminal' : attempt.status === 'dispatched') &&
    (attempt.cancellation ? cancelled :
      (event.late || event.controllerStop)) &&
    !event.statusLookup && event.controllerUntransferredFrom === undefined &&
    (unresolved ? isPrePromptFailure(event) : isControllerSetupFailure(event, true)) &&
    (!event.outcome.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED') ||
      unresolved !== undefined && confirmsControllerRestoreRefusal(event)) &&
    (source === undefined || ownership.verifiesRestoreEvidence(attempt.attemptId, source,
      resolved !== undefined && !retired && !setupEvidence)) &&
    (!setupEvidence || ownership.verifiesSetupEvidence(attempt.attemptId, recovery === false ? undefined : recovery, resolved !== undefined));
}

/** @param {Operation} state @param {Omit<ControllerReceipt,'eventId'|'operationId'|'receivedAt'>} event
 * @param {LegacyControllerEvidenceReader} [legacyEvidence] */
export function admitsControllerRestoreEvidence(state, event, legacyEvidence) {
  const attempt = state.attempts.find(item => item.attemptId === event.outcome.attemptId);
  return Boolean(attempt && (state.status === 'active' || state.status === 'waiting' || state.status === 'cancelled') &&
    validControllerRestoreEvidence(attempt, {...event,operationId:state.operationId}, state.generation, replayControllerOwnership(state.events, state.attempts, legacyEvidence),
      state.status === 'cancelled',legacyEvidence));
}

/** An outcome report has its own identity apart from its journal envelope and
 * a release confirmation. The caller must reconcile any binding first.
 * @param {Extract<Event,{kind:'attempt.outcome'}>} event */
function outcomeReport(event) {
  const { eventId: _id, receivedAt: _time, controllerBinding: _binding, ...report } = event;
  return report;
}

/** Shared technical classification of a report against its actual prior Attempt.
 * Exact previously recorded event detection remains the caller's responsibility.
 * No authority, effects, or admission decisions are made here.
 * @param {Attempt} prior @param {Extract<Event,{kind:'attempt.outcome'}>} event
 * @param {boolean} cancelled @param {number} generation
 */
export function classifyOutcomeReport(prior,event,cancelled,generation) {
  if(prior.status==='terminal'&&sameRecord(prior.outcome,event.outcome)&&prior.dispatchCertainty===event.dispatchCertainty){
    return event.observations?.length||event.registeredObservationRefs?.length||event.findings?.length||event.resultRef||
      event.controllerRestoreResolvedFrom||event.controllerRestoreUnresolvedFrom||
      event.controllerRecoveryBinding!==undefined||event.controllerSetupReleased||event.controllerSetupSettled?
      {kind:/** @type {const} */('observations'),eventName:'attempt.late_outcome',reasonCode:'OBSERVATIONS_RECEIVED'}:
      {kind:/** @type {const} */('duplicate')};
  }
  const resolved=resolveOutcome(prior,event);
  if(!resolved)return {kind:/** @type {const} */('discrepancy'),eventName:'attempt.outcome_discrepancy',reasonCode:'IDENTITY_CONFLICT'};
  return {kind:/** @type {const} */('resolved'),resolved,
    eventName:prior.status==='terminal'||cancelled||prior.generation!==generation?'attempt.late_outcome':'attempt.outcome',
    reasonCode:event.outcome.diagnostics[0]?.code??event.outcome.terminal.toUpperCase()};
}

/**
 * Subject and next technical route for transitions that can stop, defer or
 * resume work. IDs stay in the event's dedicated correlation fields.
 * @param {Event} event
 * @returns {{details?: Readonly<Record<string, string>>}}
 */
function diagnosticContext(event) {
  switch (event.kind) {
    case 'action.deferred':
      return { details: { subject: 'action', next: 'retry_when_capacity_allows' } };
    case 'action.rejected':
      return { details: { subject: 'action', next: 'controller_replan', ...(event.category && {category:event.category}) } };
    case 'controller.invalid_proposal':
      return { details: { subject: 'decision', next: 'controller_correction',
        category: event.category ?? 'unknown', stage: event.category === 'invalid_json' || event.category === 'non_object' || event.category === 'depth' ? 'parser' : event.category === 'schema_invalid' ? 'decoder' : event.category === 'admission_invalid' ? 'admission' : 'unknown' } };
    case 'action.cancelled':
      return { details: { subject: 'action', next: 'inspect' } };
    case 'attempt.cancel_requested':
      return { details: { subject: 'attempt', next: 'await_terminal_or_unknown' } };
    case 'operation.waiting':
      return { details: { subject: event.waiting.kind === 'question' ? 'question' :
        event.waiting.reason.attemptId ? 'attempt' : 'operation', next: 'explicit_resume' } };
    case 'operation.continued':
    case 'operation.recovered':
      return { details: { subject: 'operation', next: 'controller_dispatch' } };
    case 'operation.cancelled':
      return { details: { subject: 'operation', next: 'inspect' } };
    case 'attempt.outcome':
      return { details: { subject: 'attempt', next: 'inspect' } };
    default:
      return {};
  }
}

/**
 * Technical reason for a recorded journal transition. Both the reducer and
 * durable export use this one mapping. Exceptional late/discrepancy
 * diagnostics are transient classifications, not stored journal kinds.
 * @param {Event} event
 * @returns {string}
 */
export function journalReasonCode(event) {
  switch (event.kind) {
    case 'attempt.reserved': return 'RESERVED';
    case 'attempt.dispatched': return 'DISPATCH_STARTED';
    case 'attempt.cancel_requested':
    case 'action.cancelled':
    case 'operation.cancelled': return 'CANCELLED';
    case 'attempt.outcome': return event.outcome.diagnostics[0]?.code ?? event.outcome.terminal.toUpperCase();
    case 'controller.responded': return 'ACCEPTED';
    case 'controller.released': return 'CONTROLLER_SESSION_RELEASED';
    case 'findings.published': return 'FINDINGS_RECORDED';
    case 'controller.invalid_proposal': return event.reason.code;
    case 'action.rejected':
    case 'action.deferred': return event.code;
    case 'operation.waiting': return event.waiting.kind === 'question' ? 'USER_INPUT' : event.waiting.reason.code;
    case 'operation.continued': return 'USER_INPUT';
    case 'operation.recovered': return 'RECOVERED';
    case 'operation.finished': return 'ASSESSMENT_RECORDED';
  }
}

/** Shared registration of first accepted bodies. Existing bodies are never
 * rewritten; exact reused refs remain addressable in the original event.
 * @param {readonly Observation[]} known @param {readonly Observation[]} samples */
export function registerObservations(known,samples) {
  const byRef=new Map(known.map(item=>[item.ref,item]));
  const durable=new Set(byRef.keys());
  /** @type {Observation[]} */ const observations=[];
  const reused=new Set();
  /** @type {string[]} */ const conflicts=[];
  for(const sample of samples){
    const prior=byRef.get(sample.ref);
    if(prior){
      if(!sameRecord(prior,sample))conflicts.push(sample.ref);
      else if(durable.has(sample.ref))reused.add(sample.ref);
    }else{
      byRef.set(sample.ref,sample);
      observations.push(sample);
    }
  }
  return {observations,registeredObservationRefs:[...reused],conflicts};
}

/** @typedef {Pick<Extract<Event,{kind:'attempt.outcome'}>,'outcome'|'observations'|'registeredObservationRefs'|'dispatchCertainty'|'late'>} ReceiptBodies */

/** @param {readonly Event[]} events @param {ReceiptBodies} receipt @param {number} throughRevision */
function registeredBodies(events,receipt,throughRevision){
  const wanted=new Set(receipt.registeredObservationRefs??[]);
  /** @type {Observation[]} */ const bodies=[];
  if(!wanted.size)return bodies;
  for(let i=0;i<throughRevision;i++){
    const event=events[i];
    if(event.kind==='findings.published'&&event.attemptId===receipt.outcome.attemptId)
      for(const body of event.observations??[])if(wanted.has(body.ref))bodies.push(body);
  }
  return bodies;
}

/** @param {readonly Event[]} events @param {ReceiptBodies} receipt @param {number} [throughRevision] */
export function validRegisteredObservationRefs(events,receipt,throughRevision=events.length){
  const refs=receipt.registeredObservationRefs;
  if(!refs?.length)return true;
  const unique=new Set(refs);
  return !receipt.late&&receipt.dispatchCertainty!=='not_sent'&&unique.size===refs.length&&
    !(receipt.observations??[]).some(item=>unique.has(item.ref))&&
    registeredBodies(events,receipt,throughRevision).length===refs.length;
}

/**
 * Validate an optional link against the original completed receipt, not a
 * later observation or an arbitrary equal-text message. The adapter's explicit
 * result identity is selected by Application while it receives the reply.
 * @param {ReceiptBodies | undefined} receipt
 * @param {RejectedResultReference} result
 * @param {readonly Event[]} [events] @param {number} [throughRevision]
 */
export function validRejectedResult(receipt, result, events=[], throughRevision=events.length) {
  if (!receipt || receipt.late || receipt.dispatchCertainty === 'not_sent' ||
      receipt.outcome.terminal !== 'completed') return false;
  const matches = (receipt.observations ?? []).filter(item => item.ref === result.ref);
  if(!matches.length&&receipt.registeredObservationRefs?.includes(result.ref))
    matches.push(...registeredBodies(events,receipt,throughRevision).filter(item=>item.ref===result.ref));
  if (matches.length !== 1) return false;
  const item = matches[0];
  if (item.source !== 'model_claim' || item.provenance?.kind !== 'model' || item.summary ||
      item.completeness === 'unavailable' || item.value === undefined) return false;
  const attemptId = receipt.outcome.attemptId;
  if (!item.providerRef) {
    return item.ref === 'controller-output:' + attemptId &&
      item.provenance.sourceId === attemptId && result.representation === 'declared_value';
  }
  const pointers = receipt.outcome.outputRefs.filter(pointer => pointer.ref === item.ref);
  return pointers.length === 1 && pointers[0].source === 'model_claim' &&
    pointers[0].kind === 'output' &&
    result.representation === (typeof item.value === 'string' ? 'reported_text' : 'declared_value');
}

/**
 * A model-result link is Host-owned receipt metadata, not a finding, Decision
 * or successful-effect assertion. A late receipt may point to a previously
 * captured observation of the same attempt, never to a different attempt.
 * @param {readonly Event[]} events
 * @param {ReceiptBodies & {resultRef?:string}} receipt
 * @param {number} [throughRevision]
 */
export function validModelResult(events, receipt, throughRevision = events.length) {
  if (receipt.resultRef === undefined) return true;
  if (receipt.dispatchCertainty === 'not_sent') return false;
  const matches = (receipt.observations ?? []).filter(item => item.ref === receipt.resultRef);
  // Ordinary receipts contain their selected result. Scan only the prior
  // prefix for a late pointer whose body has already been committed.
  if(!matches.length&&receipt.registeredObservationRefs?.includes(receipt.resultRef))
    matches.push(...registeredBodies(events,receipt,throughRevision).filter(item=>item.ref===receipt.resultRef));
  if (!matches.length && receipt.late) {
    for (let i=0;i<throughRevision;i++) {
      const prior=events[i];
      if ((prior.kind==='attempt.outcome'&&prior.outcome.attemptId===receipt.outcome.attemptId)||
          (prior.kind==='findings.published'&&prior.attemptId===receipt.outcome.attemptId)) {
        matches.push(...(prior.observations ?? []).filter(item=>item.ref===receipt.resultRef));
      }
    }
  }
  if (matches.length!==1) return false;
  const item=matches[0];
  if (item.source!=='model_claim' || item.provenance?.kind!=='model' || item.summary || item.artifact) return false;
  // A synthetic output is created by the Host from ProviderResult.output.
  // Native correlation is selected at acceptance and must have the exact
  // canonical outcome membership; equal text alone is never a proof.
  // Previously written synthetic unavailable result links remain readable.
  if (!item.providerRef) return item.provenance.sourceId===receipt.outcome.attemptId &&
    (item.ref==='attempt-output:'+receipt.outcome.attemptId || item.ref==='controller-output:'+receipt.outcome.attemptId);
  if(item.completeness==='unavailable'||item.value===undefined)return false;
  const pointers=receipt.outcome.outputRefs.filter(pointer=>pointer.ref===item.ref);
  return pointers.length===1 && pointers[0].source==='model_claim' && pointers[0].kind==='output';
}

/** @param {Operation} state @param {Event} incoming @param {string} [finalSourceCandidate] Host-owned finalization candidate, not an accepted relation.
 * @param {LegacyControllerEvidenceReader} [legacyEvidence] @returns {Transition} */
export function applyEvent(state, incoming, finalSourceCandidate, legacyEvidence) {
  let event = incoming;
  const attemptId = incoming.kind === 'attempt.outcome' ? incoming.outcome.attemptId
    : incoming.kind === 'action.cancelled'
      ? state.attempts.find(item => item.actionId === incoming.actionId && item.status !== 'terminal')?.attemptId
      : 'attemptId' in incoming ? incoming.attemptId : undefined;
  const attempt = state.attempts.find(item => item.attemptId === attemptId);
  const actionId = attempt?.actionId ?? ('actionId' in event ? event.actionId : undefined);
  const decisionId = event.kind === 'controller.responded' ? event.decision.decisionId :
    event.kind === 'controller.invalid_proposal' ? event.decisionId : undefined;
  const duplicate = /** @type {const} */ ({ kind: 'duplicate', state });

  /** @param {ReasonCode} code @returns {Transition} */
  function reject(code) {
    return {
      kind: 'rejected', state, reason: {
        code, operationId: state.operationId, attemptId, actionId,
        dispatchCertainty: attempt?.dispatchCertainty, effect: attempt?.outcome?.effect,
      },
    };
  }

  /** @param {Partial<Operation>} patch @param {string} reasonCode @param {Intent[]} [intents]
   * @param {string} [eventName] @returns {Transition} */
  function apply(patch, reasonCode, intents = [], eventName = event.kind) {
    if (identityCollision) return reject('IDENTITY_CONFLICT');
    const revision = state.revision + 1;
    const events = [...state.events, event];
    // Validate against the already required journal copy. Do not reread loaded
    // event getters or turn absent provenance into a finalization gate.
    if (event.kind === 'operation.finished') {
      const candidate = event.sourceDecisionId ?? finalSourceCandidate;
      if (candidate !== undefined) {
        const source = acceptedAssessmentSource(events, event.assessment, candidate, events.length - 1);
        if (event.sourceDecisionId !== undefined && !source) return reject('INVALID_PROPOSAL');
        if (source && event.sourceDecisionId === undefined) events[events.length - 1] = { ...event, sourceDecisionId: candidate };
      }
    }
    return {
      kind: 'applied', state: { ...state, ...patch, revision, events }, intents,
      diagnostic: {
        schemaVersion: 1, eventId: event.eventId, receivedAt: event.receivedAt, sequence: revision,
        level: eventName.endsWith('discrepancy') || eventName.endsWith('invalid_proposal') ? 'warn' : 'info', component: 'core', eventName,
        reasonCode: eventName === event.kind ? journalReasonCode(event) : reasonCode,
        operationId: state.operationId, attemptId, actionId, decisionId,
        // Taxonomy is technical only; never persist questions, proposals or tool bodies.
        ...diagnosticContext(event),
      },
    };
  }

  /** @param {Attempt} updated */
  const updateAttempt = updated => ({ attempts: state.attempts.map(item => item === attempt ? updated : item) });
  if (event.operationId !== state.operationId) return reject('INVALID_PROPOSAL');
  // Index only the incoming addresses and check them in the existing event-ID
  // scan. An exact event or report retry can still reuse its original body.
  /** @type {Map<string, import('./finding.js').ContextIdentity> | undefined} */
  let incomingIdentities;
  let identityCollision = someContextIdentity(incoming, (ref, owner, body) =>
    ref === state.request.requestId || !registerContextIdentity(incomingIdentities ??= new Map(), ref, owner, body));
  if (!identityCollision && incoming.kind === 'operation.continued') {
    identityCollision = someUserContextIdentity(incoming.input, ref =>
      ref === state.request.requestId || !registerContextIdentity(incomingIdentities ??= new Map(), ref, undefined, false));
  }
  /** @param {string} ref @param {string | undefined} owner @param {boolean} body */
  const conflicts = (ref, owner, body) => contextIdentityConflict(incomingIdentities?.get(ref), owner, body);
  if (incomingIdentities && !identityCollision) {
    identityCollision = someUserContextIdentity(state.request, ref => conflicts(ref, undefined, false));
  }
  const confirmation = controllerConfirmation(event);
  /** @type {string|undefined} */ let recordedBinding;
  /** @type {Extract<Event,{kind:'operation.cancelled'}>|undefined} */ let releaseStop;
  let nonTransferRecorded = false;
  let lookingForStop = false;
  const prior = state.events.find(item => {
    if (item.eventId === event.eventId) return true;
    if (confirmation) {
      const recorded = controllerConfirmation(item);
      if (recorded?.attemptId === confirmation.attemptId) recordedBinding ??= recorded.binding;
    }
    if (event.kind === 'controller.released' && !releaseStop) {
      if (item.kind === 'attempt.dispatched' && item.attemptId === attemptId) lookingForStop = true;
      if (item.kind === 'operation.continued' || item.kind === 'operation.recovered') lookingForStop = false;
      if (lookingForStop && item.kind === 'operation.cancelled') releaseStop = item;
    }
    if (event.kind === 'controller.released' && item.kind === 'attempt.outcome' && item.outcome.attemptId === attemptId &&
        (item.controllerUntransferredFrom !== undefined || item.controllerRecoveryBinding !== undefined ||
          item.controllerSetupReleased !== undefined || item.controllerSetupDeliveryOnly === true)) nonTransferRecorded = true;
    if (incomingIdentities && !identityCollision) {
      identityCollision = someContextIdentity(item, conflicts) || (item.kind === 'operation.continued' &&
        someUserContextIdentity(item.input, ref => conflicts(ref, undefined, false)));
    }
    return false;
  });
  if (prior && sameRecord(prior, event)) return duplicate;
  if (recordedBinding !== undefined && confirmation) {
    if (recordedBinding !== confirmation.binding) return reject('IDENTITY_CONFLICT');
    // Normalize a redundant confirmation for storage and exact-ID retry.
    // For exact-ID retries recordedBinding comes only from the earlier prefix.
    if (event.kind === 'attempt.outcome') {
      const { controllerBinding: _binding, ...outcome } = event;
      event = outcome;
    }
  }
  if (prior) return sameRecord(prior, event) ? duplicate : reject('IDENTITY_CONFLICT');

  switch (event.kind) {
    case 'attempt.reserved': {
      if (attempt) return reject('IDENTITY_CONFLICT');
      const pendingReasoning = pendingControllerReasoning(state);
      if (event.actionId === event.attemptId) {
        if (event.reasoningDecisionId !== pendingReasoning?.decisionId) return reject('INVALID_PROPOSAL');
      } else if (event.reasoningDecisionId !== undefined) return reject('INVALID_PROPOSAL');
      if (workerAuthorityWithdrawn(state.events,event.actionId)) return reject('CANCELLED');
      if (state.status !== 'active' && (event.actionId === event.attemptId ||
          !acceptedWorkerAllowed(state, event.actionId))) {
        return reject(state.status === 'cancelled' ? 'CANCELLED' : 'INVALID_PROPOSAL');
      }
      const resources = resourceSnapshot(state);
      if (resources.remaining === 0 || resources.active >= state.limits.maxConcurrentInvocations) {
        return reject('RESOURCE_LIMIT');
      }
      return apply({ attempts: [...state.attempts, {
        attemptId: event.attemptId, actionId: event.actionId, generation: state.generation,
        reservedAt: event.receivedAt, reasoningDecisionId: event.reasoningDecisionId,
        status: 'reserved', dispatchCertainty: 'not_sent',
      }] }, 'RESERVED');
    }
    case 'attempt.dispatched':
      if (!attempt || attempt.status !== 'reserved') return reject('INVALID_PROPOSAL');
      if (state.status === 'cancelled' || attempt.cancellation ||
          (attempt.actionId !== attempt.attemptId && workerAuthorityWithdrawn(state.events,attempt.actionId))) return reject('CANCELLED');
      if (state.status === 'finished') return reject('INVALID_PROPOSAL');
      if (event.route?.authorityRef !== undefined && event.route.authorityRef !== state.authorityRef) return reject('IDENTITY_CONFLICT');
      if (event.controllerRouteFrom !== undefined && (attempt.actionId !== attempt.attemptId ||
          !replayControllerOwnership(state.events, state.attempts, legacyEvidence).verifiesRoute(event.route, event.controllerRouteFrom))) return reject('INVALID_PROPOSAL');
      return apply(updateAttempt({
        ...attempt, status: 'dispatched', dispatchedAt: event.receivedAt, route: event.route, dispatchCertainty: 'unknown',
      }), 'DISPATCH_STARTED');
    case 'attempt.cancel_requested':
      if (!attempt) return reject('INVALID_PROPOSAL');
      if (attempt.cancellation || attempt.status === 'terminal') return duplicate;
      return apply(updateAttempt({ ...attempt, cancellation: event.source }), 'CANCELLED',
        attempt.status === 'dispatched' ? [{ kind: 'cancel', attemptId: attempt.attemptId, source: event.source }] : []);
    case 'controller.released':
      if (nonTransferRecorded || !validControllerRelease(attempt, event, releaseStop)) return reject('INVALID_PROPOSAL');
      return recordedBinding === undefined ? apply({}, 'CONTROLLER_SESSION_RELEASED') : duplicate;
    case 'attempt.outcome': {
      if (!attempt) return reject('INVALID_PROPOSAL');
      if (event.controllerBinding !== undefined && !validControllerBinding(attempt,event,state.generation,state.status === 'cancelled' &&
        state.events.findLast(item => item.kind === 'operation.cancelled')?.preserveControllerSession === true)) return reject('INVALID_PROPOSAL');
      if (attempt.status === 'terminal') {
        const report = outcomeReport(event);
        if (state.events.some(item => item.kind === 'attempt.outcome' && item.outcome.attemptId === attemptId &&
          sameRecord(outcomeReport(item), report))) return duplicate;
      }
      if (identityCollision) return reject('IDENTITY_CONFLICT');
      if (event.controllerUntransferredFrom !== undefined &&
          !validControllerNonTransfer(attempt, event, state.generation, state.status === 'cancelled' &&
          state.events.findLast(item => item.kind === 'operation.cancelled')?.preserveControllerSession === true,
          replayControllerOwnership(state.events, state.attempts, legacyEvidence))) return reject('INVALID_PROPOSAL');
      if ((event.controllerSetupSettled !== undefined || event.controllerCompletedReplacementFrom !== undefined || event.controllerRestoreResolvedFrom !== undefined || event.controllerRestoreUnresolvedFrom !== undefined ||
           event.controllerRecoveryBinding !== undefined || event.controllerSetupReleased !== undefined ||
           event.controllerPriorRetired !== undefined) &&
          !admitsControllerRestoreEvidence(state, event, legacyEvidence)) {
        return reject('INVALID_PROPOSAL');
      }
      if (!validSetupDelivery(attempt,event,state.generation,state.status==='cancelled',legacyEvidence)) return reject('INVALID_PROPOSAL');
      if (!validOutcomeOrigin(attempt,event) || !validRegisteredObservationRefs(state.events,event) || !validModelResult(state.events,event)) return reject('INVALID_PROPOSAL');
      if (event.findings?.length || event.observations?.some(body => body.summary)) {
        const refs = evidenceRefs(state.request.requestId, state.events);
        const author = attempt.route?.profileId;
        if (!author || event.dispatchCertainty === 'not_sent') return reject('INVALID_PROPOSAL');
        for (const body of event.observations ?? []) {
          if (!body.summary) refs.rawObservations.add(body.ref);
          else if (body.summary.author !== author || body.summary.coveredObservationRefs.some(ref => !refs.rawObservations.has(ref))) {
            return reject('INVALID_PROPOSAL');
          }
        }
        if (event.findings?.length) {
          recordObservationRefs(refs, event);
          if (admitFindings(refs, event.findings, '$.findings', author)) return reject('INVALID_PROPOSAL');
        }
      }
      const report=classifyOutcomeReport(attempt,event,state.status==='cancelled',state.generation);
      if(report.kind==='duplicate')return duplicate;
      if(report.kind!=='resolved')return apply({},report.reasonCode,[],report.eventName);
      const resolved=report.resolved;
      if ((attempt.status === 'reserved' && resolved.dispatchCertainty !== 'not_sent') ||
          (resolved.dispatchCertainty === 'not_sent' && resolved.outcome.effect !== 'none')) {
        return reject('INVALID_PROPOSAL');
      }
      /** @type {Partial<Operation>} */
      const patch = updateAttempt({
        ...attempt, ...resolved, status: 'terminal', endedAt: event.receivedAt,
      });
      if (state.waiting?.kind === 'technical' && state.waiting.reason.attemptId === attempt.attemptId) {
        patch.waiting = { kind: 'technical', reason: {
          ...state.waiting.reason, dispatchCertainty: resolved.dispatchCertainty, effect: resolved.outcome.effect,
        } };
      }
      return apply(patch,report.reasonCode,[],report.eventName);
    }
    case 'findings.published': {
      if(!attempt?.route||!canPublishFindings(state,event.attemptId))return reject('CANCELLED');
      if (identityCollision) return reject('IDENTITY_CONFLICT');
      if(!admitPublication(evidenceRefs(state.request.requestId,state.events),event,attempt.route.profileId))
        return reject('INVALID_PROPOSAL');
      return apply({},'FINDINGS_RECORDED');
    }
    case 'controller.invalid_proposal':
      if (state.status !== 'active' || attempt?.actionId !== event.attemptId ||
          attempt.status !== 'terminal' || attempt.outcome.terminal !== 'completed' ||
          attempt.generation!==state.generation || attempt.cancellation) return reject('INVALID_PROPOSAL');
      if (event.result) {
        const receipt = state.events.find(item => item.kind === 'attempt.outcome' &&
          item.outcome.attemptId === event.attemptId && !item.late);
        if (receipt?.kind !== 'attempt.outcome' || !validRejectedResult(receipt, event.result,state.events)) {
          return reject('INVALID_PROPOSAL');
        }
      }
      return apply({}, event.reason.code);
    case 'controller.responded': {
      if (event.decision.operationId !== state.operationId) return reject('INVALID_PROPOSAL');
      const known = state.events.find(item => item.kind === 'controller.responded' &&
        item.decision.decisionId === event.decision.decisionId);
      if (known?.kind === 'controller.responded') {
        return known.attemptId === event.attemptId && sameRecord(known.decision, event.decision)
          ? duplicate : reject('IDENTITY_CONFLICT');
      }
      if (state.status !== 'active') return reject(state.status === 'cancelled' ? 'CANCELLED' : 'INVALID_PROPOSAL');
      if (attempt && (attempt.generation!==state.generation || attempt.cancellation)) return reject('CANCELLED');
      return apply({}, 'ACCEPTED');
    }
    case 'action.cancelled': {
      if (state.events.some(item => item.kind === 'action.cancelled' && item.actionId === event.actionId)) return duplicate;
      const current = state.attempts.find(item => item.actionId === event.actionId && item.status !== 'terminal');
      if (!current || current.cancellation) return apply({}, 'CANCELLED');
      const attempts = state.attempts.map(item => item === current ? { ...item, cancellation: event.source } : item);
      return apply({ attempts }, 'CANCELLED', current.status === 'dispatched'
        ? [{ kind: 'cancel', attemptId: current.attemptId, source: event.source }] : []);
    }
    case 'action.rejected':
    case 'action.deferred':
      return apply({}, event.code);
    case 'operation.waiting':
      if (state.status !== 'active') return reject('INVALID_PROPOSAL');
      return apply({ status: 'waiting', waiting: event.waiting }, event.waiting.kind === 'question' ? 'USER_INPUT' : event.waiting.reason.code);
    case 'operation.continued':
      if (state.status !== 'waiting' && state.status !== 'finished' && state.status !== 'cancelled') return reject('INVALID_PROPOSAL');
      if(state.status==='cancelled'&&(!event.trusted||event.trusted.authorityRef!==state.authorityRef||
        state.attempts.some(item=>item.status!=='terminal'&&!item.cancellation)))return reject('CANCELLED');
      return apply({
        ...resumeAuthority(event.trusted), status: 'active', waiting: undefined, cancellation:undefined, generation: state.generation + 1,
        transcriptRefs: [...state.transcriptRefs, event.input.requestId],
      }, 'USER_INPUT');
    case 'operation.recovered':
      if (state.status !== 'active' && !controllerFailureWaiting(state)) return reject('INVALID_PROPOSAL');
      return apply({ ...resumeAuthority(event.trusted), generation: state.generation + 1 }, 'RECOVERED');
    case 'operation.finished':
      if (state.status !== 'active') return reject('INVALID_PROPOSAL');
      if (state.attempts.some(item => item.status !== 'terminal')) return reject('INVALID_PROPOSAL');
      return apply({ status: 'finished', assessment: event.assessment }, 'ASSESSMENT_RECORDED');
    case 'operation.cancelled': {
      if (event.preserveControllerSession && event.source !== 'user' && event.source !== 'client') return reject('INVALID_PROPOSAL');
      if (state.status === 'cancelled') return duplicate;
      if (state.status === 'finished') return reject('INVALID_PROPOSAL');
      /** @type {Intent[]} */
      const intents = [];
      const attempts = state.attempts.map(item => {
        if (item.status === 'terminal' || item.cancellation) return item;
        if (item.status === 'dispatched') {
          intents.push({ kind: 'cancel', attemptId: item.attemptId, source: event.source });
        }
        return { ...item, cancellation: event.source };
      });
      return apply({ status: 'cancelled', cancellation: event.source, waiting: undefined, attempts }, 'CANCELLED', intents);
    }
  }
}

/** @param {ResumeAuthority | undefined} trusted */
function resumeAuthority(trusted) {
  return trusted ? { authorityRef: trusted.authorityRef, limits: { ...trusted.limits } } : {};
}
