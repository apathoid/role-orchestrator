import {controllerAdmission,primaryInputDisposition} from '../core/controller-lifecycle.js';
import { publicationContextItems } from './operation-history.js';
import { bindCatalogDiscovery, controllerCatalogProjection } from './catalog-projection.js';
import { prepareUserContent, userAttachments, orderedTurns, userTextProjection, projectOrderedTurns, bindUserPayloadOwners, defaultUserContentMaxBytes, maximumUserContentMaxBytes } from './user-content.js';
import { executionFact } from './execution-facts.js';
import { admitFindings, attemptObservations, checkAssessment, decodeFindingPublication, evidenceRefs, eventFindings, findingIdentityExpectation, findingRef, findings, recordObservationRefs } from '../core/finding.js';
import { decodeDecision, decodeOutcome, decodeRequest, followup } from '../core/contracts.js';
import { materializeControllerIntent } from './controller-intent.js';
import { boundedFieldError, decode, jsonValue } from '../core/decode.js';
import { emitDiagnostic, noopDiagnostics } from '../core/diagnostics.js';
import { acceptedWorkerAllowed, applyEvent, canPublishFindings, noEffectRetryAllowed, registerObservations, journalReasonCode, controllerFailureWaiting, createOperation, pendingControllerReasoning, controllerContinuation, admitsControllerRestoreEvidence, witnessedSetupDelivery, witnessedSetupDisposition, witnessedSetupRestriction, setupCleanupNote, resourceSnapshot, sameRecord, validRejectedResult, validModelResult, workspaceContextFor, controllerProfileFor, acceptedSettingsFor, controllerJournalBoundary, workerAuthorityWithdrawn } from '../core/operation.js';
import { admitActions } from '../core/action-graph.js';
import { controllerContext, controllerInstructions, pendingControllerHistoryRequest, previousUserDispatch, workerResultProjectionGaps } from './controller-context.js';
import { decisionRecovery } from './decision-recovery.js';
import { handoffContext, materializeSkillInstructions, prepareHandoff } from './handoff.js';
import { workerSourceIdentities } from './worker-source.js';
import { canonicalWorkerSelection } from './worker-context-selection.js';
import { workerRequestHash } from './worker-request-identity.js';
import { findingHistory } from './finding-history.js';
import { bindContextAccess, localContextRefAllowed, localHistoryView, materializeControllerHistory } from './context-access.js';
import { bindLiveEvidenceAccess } from './live-evidence.js';
import { defaultContextBudgets, maximumContextBudgetBytes } from './context-bundle.js';
import { lookupAttempt } from './recovery.js';
import { resolveRequestedReasoning, unavailableCapabilities } from './configuration/catalog.js';
import { runActionRound } from './action-round.js';
import { createActivityStream } from './activity.js';
import { bindControllerPreflight } from './controller-preflight.js';
import { invocationObservations } from './invocation-observations.js';
import { bindAssessmentEvidence, bindFindingEvidence, bindOutcomeEvidence, providerEvidenceRef,
  reservedEvidenceRef, scopedEvidenceAliases } from './evidence-identity.js';
import { decodeSummaryReport, observation, receiveProviderObservation, transientToolRefPrefix } from '../core/observation.js';
import { confirmsControllerRestoreRefusal } from '../core/operation.js';

/** @import {Action, CancellationSource, Decision, Outcome, ReasonCode} from '../core/contracts.js' */
/** @import {Finding, OutcomeEvidence} from '../core/finding.js' */
/** @import {FieldError} from '../core/decode.js' */
/** @import {Clock, DiagnosticEvent, DiagnosticPort, IdFactory} from '../core/diagnostics.js' */
/** @import {ContextItem, Observation} from '../core/observation.js' */
/** @import {Attempt, Event, Limits, Operation, Reason} from '../core/operation.js' */
/** @import {Lookup, LookupStatus} from './recovery.js' */
/** @import {PendingAction} from './action-round.js' */
/** @import {Handoff} from './handoff.js' */
/** @import {AttemptInteractions, AttemptPermissions, AuthorityPort, Catalog, ContextShare, InteractionPort, PermissionPort, Profile, ProviderPort, ProviderResult, ProviderSession, RetryApproval, StateListEntry, StateStore} from '../core/ports.js' */

/**
 * @typedef {{provider: ProviderPort, catalog: Catalog, profile: Profile, limits: Limits, invocationTimeoutMs: number | null, settings?: import('../core/ports.js').AcceptedSettings, workerApproval?: (profileId: string, choice: import('../core/ports.js').NativeSetting|undefined) => import('../core/ports.js').NativeSetting | undefined, approvalApplicability?:(profileId:string,choice:import('../core/ports.js').NativeSetting|undefined)=>string, reasoningBindingFor?:(profile:Profile)=>unknown, defaultedLimits?: {maxInvocations: boolean, maxConcurrentInvocations: boolean}, dispatchAdmission?:()=>boolean}} Execution
 * @typedef {(workspace: Operation['request']['workspaceContext'], controllerProfile?: string, input?: import('../core/ports.js').SettingsInput) => Promise<Execution>} ResolveExecution
 * @typedef {{
 *   store: StateStore, clock: Clock, ids: IdFactory, limits: Limits,
 *   userContentMaxBytes?:number,
 *   context?: {maxBytes?: number, controllerMaxBytes?: number, handoffMaxBytes?: number, fetchMaxBytes?: number,
 *     captureMaxBytes?: number, skillInstructionsMaxBytes?: number, toolOutputMaxBytes?: number}, allowContextShare?: ContextShare,
 *   providerFor?: (profile: Profile) => ProviderPort | undefined,
 *   approveRetry?: RetryApproval, tools?: import('../core/ports.js').ToolPort,
 *   diagnostics?: DiagnosticPort, committedDiagnostic?:(diagnostic:DiagnosticEvent,findings:readonly import('../core/finding.js').Finding[],fact?:()=>import('./execution-facts.js').ExecutionFact)=>void, authority: AuthorityPort, permissions?: PermissionPort, interactions?: InteractionPort, configurationRef: string,
 *   schedule?: (timeoutMs: number, expire: () => void) => () => void
 * } & (Execution & {resolveExecution?: undefined} | {resolveExecution: ResolveExecution})} Dependencies
 * @typedef {{operation: Operation, completion: Promise<Operation>}} Submission
 * @typedef {{signal: AbortController, completion: Promise<Operation>,requestId:string}} Running
 */

/** @template T @typedef {T extends Event ? Omit<T, 'operationId' | 'eventId' | 'receivedAt'> : never} EventData */

/** @typedef {{attemptId:string, historical:(ref:string)=>boolean, live:(ref:string)=>boolean,
 * own:Set<string>}} WorkerFindingScope */

/** Check canonical relation membership separately from journal-wide identity,
 * author and ordering checks. No retrieval or extra durable permission state.
 * @param {WorkerFindingScope} scope @param {readonly Finding[]} batch @param {readonly Observation[]} bodies
 * @param {boolean} [includeLive] Result registration may already have omitted a previously stored body. */
function workerFindingRelationsAllowed(scope,batch,bodies,includeLive=false){
  const available=new Set(batch.map(findingRef));
  for(const body of bodies)if(body.completeness!=='unavailable')available.add(body.ref);
  /** @param {string} ref */
  const allowed=ref=>available.has(ref)||scope.own.has(ref)||(includeLive&&scope.live(ref))||scope.historical(ref);
  return batch.every(item=>item.supports.every(allowed)&&(!item.supersedes||allowed(item.supersedes)));
}

/** @param {StateListEntry} item @returns {item is Operation} */
function isAvailable(item) {
  return !('kind' in item);
}

class PublicationPreparationError extends Error {}
class PublicationBodyUnavailable extends Error {}

export class OrchestrationError extends Error {
  /** @param {ReasonCode|'STALE_CANCELLATION'} code @param {string} message @param {string} [path] */
  constructor(code, message, path) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

/** @param {number} timeoutMs @param {() => void} expire */
function scheduleDeadline(timeoutMs, expire) {
  const timer = setTimeout(expire, timeoutMs);
  return () => clearTimeout(timer);
}

/** @param {string} attemptId @param {ReasonCode} code @param {boolean} mayHaveSent @returns {Outcome} */
function failedOutcome(attemptId, code, mayHaveSent) {
  return {
    schemaVersion: 1, attemptId,
    terminal: mayHaveSent ? 'unknown' : code === 'CANCELLED' ? 'cancelled' : 'failed',
    effect: mayHaveSent ? 'unknown' : 'none', diagnostics: [{ code, ref: undefined }], outputRefs: [],
    usage: { inputTokens: null, outputTokens: null, cost: null },
  };
}

/** @param {((id: string) => void) | undefined} listener @param {string} id */
function notifyAccepted(listener, id) {
  try { listener?.(id); } catch { /* Delivery cannot prevent a committed operation from starting. */ }
}

/** @param {{controllerRestoreResolvedFrom?:string,controllerRestoreUnresolvedFrom?:string,controllerRecoveryBinding?:string|false,controllerSetupReleased?:true}} [evidence] */
function hasRestoreEvidence(evidence = {}) {
  return Boolean(evidence.controllerRestoreResolvedFrom || evidence.controllerRestoreUnresolvedFrom ||
    evidence.controllerRecoveryBinding !== undefined || evidence.controllerSetupReleased);
}

/** @param {Dependencies} deps */
export function createOrchestrator(deps) {
  const {
    store, clock, ids, limits, authority, permissions, interactions, configurationRef,
    allowContextShare,
    diagnostics = noopDiagnostics, schedule = scheduleDeadline, approveRetry, tools,
    providerFor = selected => !deps.resolveExecution && selected.providerId === deps.profile.providerId ? deps.provider : undefined,
  } = deps;
  if (!deps.resolveExecution && deps.invocationTimeoutMs !== null && (!Number.isSafeInteger(deps.invocationTimeoutMs) || deps.invocationTimeoutMs < 1 ||
      deps.invocationTimeoutMs > 2_147_483_647)) {
    throw new RangeError('invocationTimeoutMs must be null or an integer from 1 to 2147483647');
  }
  const userContentMaxBytes=deps.userContentMaxBytes??defaultUserContentMaxBytes;
  if(!Number.isSafeInteger(userContentMaxBytes)||userContentMaxBytes<1||userContentMaxBytes>maximumUserContentMaxBytes)throw new RangeError('Invalid userContentMaxBytes');
  const activity = createActivityStream();
  const suppliedBudgets = deps.context ?? {};
  if (suppliedBudgets.maxBytes !== undefined && suppliedBudgets.controllerMaxBytes !== undefined) {
    throw new RangeError('context.maxBytes and context.controllerMaxBytes cannot both be set');
  }
  const budgets = {
    ...defaultContextBudgets, ...suppliedBudgets,
    controllerMaxBytes: suppliedBudgets.controllerMaxBytes ?? suppliedBudgets.maxBytes ??
      defaultContextBudgets.controllerMaxBytes,
  };
  for (const [key, value] of Object.entries(budgets)) {
    if (key === 'maxBytes') continue;
    if (!Number.isSafeInteger(value) || value < 1 || value > maximumContextBudgetBytes) {
      throw new RangeError('context.' + key + ' must be a positive integer at most ' + maximumContextBudgetBytes);
    }
  }
  const { controllerMaxBytes, handoffMaxBytes, fetchMaxBytes, captureMaxBytes,
    skillInstructionsMaxBytes, toolOutputMaxBytes } = budgets;
  /** @type {Map<string, Running>} */
  const running = new Map();
  /** @type {Map<string, Map<string, PendingAction>>} */
  const workers = new Map();
  // Terminal logical outcomes can coexist with a connection the adapter has
  // yet to detach. Such a connection still consumes its concurrency slot.
  /** @type {Set<string>} */
  const undetached = new Set();
  /** @type {Map<string, Promise<void>>} */
  const stoppedControllerCleanup = new Map();
  /** @type {Set<string>} */
  const liveAttempts = new Set();
  // Only actual received, not-yet-acknowledged confirmed effects. This volatile
  // dispatch fence closes the gap while the existing journal mutation waits;
  // it is not a durable registry, payload queue or additional writer lifetime.
  /** @type {Map<string,Set<string>>} */ const unacknowledgedEffects=new Map();
  /** @param {string} operationId @param {Outcome} report */
  function rememberConfirmedEffect(operationId,report){
    if(report.effect!=='confirmed')return;
    const pending=unacknowledgedEffects.get(operationId)??new Set();
    pending.add(report.attemptId);unacknowledgedEffects.set(operationId,pending);
  }
  /** @type {{operationId: string, actionId?: string, stop: AbortSignal}[]} */
  const reservationQueue = [];
  /** @type {ResolveExecution} */
  const resolveExecution = deps.resolveExecution ?? (async () => /** @type {Execution} */ (deps));
  /** @param {Execution} execution @param {Operation} state */
  const trusted = (execution, state) => {
    const {maxInvocations, maxConcurrentInvocations} = execution.limits;
    const prior = state.limits.maxInvocations;
    // A changed default (even narrowed by project preferences) cannot widen
    // authority already recorded in an Operation. Direct port construction
    // without configuration provenance conservatively retains finite limits
    // when the cumulative ceiling is disabled. An explicit trusted user/launch
    // reconfiguration has the original ResumeAuthority semantics.
    const preserve = execution.defaultedLimits?.maxInvocations ?? maxInvocations === null;
    return { authorityRef: authority.reference, configurationRef, ...(execution.settings && {settings:execution.settings}), limits: {
      maxInvocations: preserve && prior !== null ?
        (maxInvocations === null ? prior : Math.min(prior, maxInvocations)) : maxInvocations,
      maxConcurrentInvocations: execution.defaultedLimits?.maxConcurrentInvocations ?
        Math.min(state.limits.maxConcurrentInvocations, maxConcurrentInvocations) : maxConcurrentInvocations,
    } };
  };

  /** @param {string} attemptId @param {string} operationId @param {AbortSignal} stop */
  function releaseAttempt(attemptId, operationId, stop) {
    // Reports stay cancellable through attempt settlement, including a Stop
    // queued by the last progress or readiness notification.
    activity.retireHeld(operationId, stop);
    liveAttempts.delete(attemptId);
    releaseSlot();
  }
  let writes = Promise.resolve();
  /** @type {Promise<void> | undefined} */
  let closing;
  const shuttingDown = new AbortController();
  let lateWritesClosed=false;

  function requireRunning() {
    if (closing) throw new OrchestrationError('CANCELLED', 'Orchestrator is closing');
  }
  /** @param {AbortSignal} [admission] */
  function requireAdmission(admission){
    requireRunning();
    if(admission?.aborted)throw new OrchestrationError('CANCELLED','Work admission was closed');
  }
  /** @type {{promise: Promise<void>, resolve: () => void}} */
  let slot = Promise.withResolvers();

  function releaseSlot() {
    slot.resolve();
    slot = Promise.withResolvers();
  }

  // The application owns mutation order. Provider I/O never holds this queue.
  /** @template T @param {() => Promise<T>} task */
  function serialize(task) {
    const next = writes.then(task);
    writes = next.then(() => {}, () => {});
    return next;
  }

  /** @param {string} operationId */
  async function inspect(operationId) {
    const state = await store.load(operationId);
    if (!state) throw new OrchestrationError('INVALID_PROPOSAL', 'Unknown operation', '$.operationId');
    return state;
  }

  /** @param {string} requestId @param {boolean} [strict] @param {string|null} [operationId] @param {string} [namespace] */
  async function findRequest(requestId,strict=true,operationId,namespace) {
    // null explicitly selects the initial-request namespace. An omitted
    // scope is a compatibility/history query, never an admission path.
    const entries = typeof operationId === 'string' ? [await store.load(operationId)].filter(item=>item!==undefined) :
      await store.list(operationId===null?requestId:undefined,namespace);
    const matches = entries.filter(isAvailable).filter(item => item.request.requestId === requestId ||
      (operationId!==null&&item.events.some(event => event.kind === 'operation.continued' && event.input.requestId === requestId)));
    if (matches.length>1) throw new OrchestrationError('IDENTITY_CONFLICT','Ambiguous request identity; specify an Operation');
    if (!matches.length && strict && entries.some(item => !isAvailable(item))) {
      throw new OrchestrationError('STORE_UNAVAILABLE', 'Cannot confirm request identity in an unreadable snapshot');
    }
    if(matches[0])authorizeRedelivery(matches[0]);
    return matches[0];
  }

  /** @param {string} operationId @param {string} findingRef */
  async function inspectFinding(operationId, findingRef) {
    const history = await findingHistory(await inspect(operationId), findingRef, store);
    if (!history) throw new OrchestrationError('INVALID_PROPOSAL', 'Unknown finding', '$.findingRef');
    return history;
  }

  /** @param {Operation} next @param {number | null} revision @param {string} [attemptId] @param {readonly import('../core/ports.js').UserPayload[]} [payloads] */
  async function commit(next, revision, attemptId,payloads) {
    const result = payloads?.length
      ? store.supportsUserPayloadCommit===true?await store.commit(next.operationId,revision,next,payloads):{kind:'unavailable'}
      : await store.commit(next.operationId, revision, next);
    if (result.kind !== 'committed') {
      const code = result.kind === 'conflict' ? 'STORE_CONFLICT' : 'STORE_UNAVAILABLE';
      // A failed acknowledgement can follow a visible rename. Read for
      // correlation, but only an acknowledged commit authorizes dispatch.
      const observed = await store.load(next.operationId).catch(() => undefined);
      trace(observed ?? next, observed && sameRecord(observed, next)
        ? 'store.unconfirmed_revision_visible' : 'store.commit_unconfirmed', code, attemptId);
      return { error: new OrchestrationError(code, 'Unable to persist operation state'), observed };
    }
    const pending=unacknowledgedEffects.get(next.operationId);
    if(pending){
      // A real commit ACK proves this exact prefix, never merely a loaded
      // revision. Durable reports now protect no-effect retry independently.
      for(const event of next.events)if(event.kind==='attempt.outcome'&&event.outcome.effect==='confirmed')pending.delete(event.outcome.attemptId);
      if(!pending.size)unacknowledgedEffects.delete(next.operationId);
    }
  }

  /** @param {Operation} state @param {EventData<Event>} data
   * @param {{payloads?:readonly import('../core/ports.js').UserPayload[],finalSourceCandidate?:string,beforeCommit?:()=>void,
   * workerReport?:{reported:unknown,scope?:WorkerFindingScope}}} options */
  async function transition(state, data,{payloads,finalSourceCandidate,beforeCommit,workerReport}={}) {
    let event = /** @type {Event} */ ({
      ...data, operationId: state.operationId, eventId: ids.newId(), receivedAt: clock.now(),
    });
    if(event.kind==='attempt.outcome'&&workerReport){
      event.findings=receiveWorkerFindings(state,event,workerReport.reported,workerReport.scope);
    }
    let result = applyEvent(state, event, finalSourceCandidate, store.legacyControllerEvidence);
    if (result.kind === 'rejected') throw new OrchestrationError(result.reason.code, 'Invalid transition: ' + data.kind);
    if (result.kind === 'duplicate') {
      // A visible cancellation can follow a failed commit acknowledgement.
      // If the addressed work still needs a stop signal, confirm the exact
      // existing revision before stopping it. No new event or maintenance.
      if(event.kind==='operation.cancelled' &&
        (running.get(state.operationId)?.signal.signal.aborted===false ||
          [...workers.get(state.operationId)?.values()??[]].some(worker=>!worker.stop.signal.aborted))){
        const failure=await commit(result.state,state.revision);
        if(failure)throw failure.error;
      }
      return result.state;
    }

    // Retry/diagnostics must use the exact enriched event admitted by the reducer.
    if (event.kind === 'operation.finished') {
      const admitted = result.state.events.at(-1);
      if (admitted?.kind === 'operation.finished') event = admitted;
    }

    // Only the authoritative reducer can admit a mutation. Retain the old
    // snapshot for retention eligibility until its validated successor commits.
    try { await store.prepareOperation?.(state.operationId); }
    catch (error) {
      // Preparation failed before the publication commit was attempted.
      if(event.kind==='findings.published')throw new PublicationPreparationError('Unable to prepare publication',{cause:error});
      throw error;
    }
    const attemptId = event.kind === 'attempt.outcome' ? event.outcome.attemptId
      : 'attemptId' in event ? event.attemptId : undefined;
    beforeCommit?.();
    const failure = await commit(result.state, state.revision, attemptId,payloads);
    if (failure) {
      const { observed, error } = failure;
      if (!observed || (event.kind !== 'attempt.outcome' && event.kind !== 'controller.released' && event.kind !== 'operation.finished' &&
          !(event.kind==='operation.waiting'&&sameRecord(observed,result.state)))) throw error;
      // Retry only the local record, using the original event identity.
      // An already visible record still needs a durability acknowledgement.
      if (event.kind === 'attempt.outcome' && event.findings?.length &&
          !observed.events.some(item => item.eventId === event.eventId)) {
        event.findings = receiveWorkerFindings(observed, event, event.findings, workerReport?.scope);
      }
      result = applyEvent(observed, event, undefined, store.legacyControllerEvidence);
      if (result.kind === 'rejected') throw error;
      const retry = await commit(result.state, observed.revision, attemptId);
      if (retry) throw retry.error;
    }
    if (result.kind === 'applied') {
      if(deps.committedDiagnostic) {
        try {deps.committedDiagnostic(result.diagnostic,eventFindings(event)??[],()=>executionFact(result.state,event));} catch { /* Presentation cannot change commit. */ }
      } else emitDiagnostic(diagnostics, result.diagnostic);
    }
    return result.state;
  }

  /** @param {Operation} state @param {string} eventName @param {string} reasonCode @param {string} [attemptId]
   * @param {Pick<DiagnosticEvent, 'actionId' | 'details'>} [context]
   */
  function trace(state, eventName, reasonCode, attemptId, context) {
    emitDiagnostic(diagnostics, {
      schemaVersion: 1, eventId: ids.newId(), receivedAt: clock.now(), sequence: state.revision,
      level: eventName.endsWith('invalid_proposal') ? 'warn' : 'info', component: 'application',
      eventName, reasonCode, operationId: state.operationId, attemptId,
      ...(attemptId && { actionId: state.attempts.find(item => item.attemptId === attemptId)?.actionId }),
      ...context,
    });
  }

  /**
   * Correlate delivered items without copying user/model-controlled refs or
   * bodies to the sink. Selection indexes address the admitted action.
   * @param {Operation} state @param {string} attemptId @param {Action} action
   * @param {readonly ContextItem[]} items
   */
  function traceHandoff(state, attemptId, action, items) {
    const selections = new Map();
    for (const [index, ref] of action.contextRefs.entries()) {
      if (!selections.has(ref)) selections.set(ref, index);
    }
    for (const [contextIndex, item] of items.entries()) {
      const selectedIndex = selections.get(item.ref);
      const source = item.receivedSequence;
      const details = {
        contextIndex,
        ...(selectedIndex !== undefined ? { selectedIndex } : {}),
        ...(source ? { sourceRevision: source.revision, sourceIndex: source.index } : {}),
      };
      if (item.completeness === 'unavailable') {
        trace(state, 'context.unavailable', item.unavailableReason?.toUpperCase() ?? 'SOURCE_UNAVAILABLE',
          attemptId, { actionId: action.actionId, details });
      } else if (item.completeness === 'truncated') {
        trace(state, 'context.truncated', item.excerpt === undefined ? 'SOURCE_TRUNCATED' : 'EXCERPT',
          attemptId, { actionId: action.actionId, details });
      } else {
        trace(state, 'context.materialized', item.artifact ? 'ARTIFACT_REFERENCE' : 'DELIVERED',
          attemptId, { actionId: action.actionId, details });
      }
    }
  }

  /** @param {Operation} state @param {Reason} reason */
  function technicalWait(state, reason) {
    return transition(state, { kind: 'operation.waiting', waiting: { kind: 'technical', reason } });
  }

  /** @param {Operation} state @param {Extract<Event, {kind: 'controller.invalid_proposal'}>} rejected @returns {Reason} */
  function decisionRecoveryReason(state, rejected) {
    return { code: 'INVALID_PROPOSAL', operationId: state.operationId,
      attemptId: rejected.attemptId, actionId: rejected.attemptId,
      resource: 'controller_decision_recovery' };
  }

  /** @param {Operation} state @returns {Promise<Submission>} */
  async function activeSubmission(state) {
    const current=running.get(state.operationId);
    if(current)return {operation:state,completion:current.completion};
    if(store.assertOperationIdle){
      if(!store.ownsOperation?.(state.operationId))await store.assertOperationIdle(state.operationId);
      if(state.status==='active')throw new OrchestrationError('STORE_UNAVAILABLE','Accepted Operation has no local execution; explicitly resume it');
    }
    return { operation: state, completion: Promise.resolve(state) };
  }

  // Count only actual asynchronous paths that can still publish a late
  // receipt. This is not a second execution state machine.
  /** @type {Map<string,number>} */
  const lateWriters=new Map();
  // Only actual bounded owned artifact reads moved out of the mutation queue.
  // Shutdown still drains these I/O obligations before the Store can close.
  /** @type {Set<Promise<unknown>>} */
  const publicationPreparations=new Set();
  /** @param {string} operationId */
  function hasLocalExecutionObligations(operationId){
    return running.has(operationId)||Boolean(workers.get(operationId)?.size)||lateWriters.has(operationId);
  }
  /** @param {string} operationId */
  async function releaseIfIdle(operationId){
    if(!hasLocalExecutionObligations(operationId)){
      await store.releaseOperation?.(operationId);
    }
  }
  /** @param {string} operationId */
  function retainWrite(operationId){
    if(!store.releaseOperation)return ()=>{};
    lateWriters.set(operationId,(lateWriters.get(operationId)??0)+1);
    let released=false;
    return ()=>{
      if(released)return;
      released=true;
      const count=lateWriters.get(operationId)??0;
      if(count<=1)lateWriters.delete(operationId);else lateWriters.set(operationId,count-1);
      void serialize(()=>releaseIfIdle(operationId)).catch(()=>{});
    };
  }
  /** @param {string} operationId @param {boolean|(()=>boolean)} ownedOnly */
  function assertOwner(operationId,ownedOnly){
    if((typeof ownedOnly==='function'&&!ownedOnly())||
       (ownedOnly&&store.ownsOperation&&!store.ownsOperation(operationId)))
      throw new OrchestrationError('STORE_UNAVAILABLE','Operation is no longer owned by the addressed execution');
  }
  /** @template T @param {string} operationId @param {()=>Promise<T>} task @param {boolean|(()=>boolean)} [ownedOnly] */
  async function withOperation(operationId,task,ownedOnly=false){
    assertOwner(operationId,ownedOnly);
    await store.acquireOperation?.(operationId,false,false);
    try{return await task();}finally{await releaseIfIdle(operationId);}
  }

  /** Read an exact historical response while excluding a competing producer.
   * The callback may publish the binding in the session journal only. It must
   * not call a Coordinator mutation or perform network delivery.
   * @template T
   * @param {string} operationId @param {string} requestId
   * @param {(state:Operation)=>Promise<T>} bind
   */
  async function bindHistoricalResponse(operationId,requestId,bind){
    return serialize(async()=>{
      requireRunning();
      if(hasLocalExecutionObligations(operationId))return;
      return withOperation(operationId,async()=>{
        const state=await findRequest(requestId,true,operationId);
        if(state)return bind(state);
      });
    });
  }

  /** @param {Operation} state @param {Execution | undefined} execution @param {boolean} [recover] @param {string} [workRequestId] @param {AbortSignal} [admission] @param {AbortSignal} [attachmentAdmission] @param {boolean} [newInput] @returns {Submission} */
  function launch(state, execution, recover = false,workRequestId=state.request.requestId,admission,attachmentAdmission,newInput=false) {
    const signal = new AbortController();
    // The attachment fence survives foreground completion; the exact Turn
    // fence does not. Background Workers may still be authorized after it.
    if(execution&&(admission||attachmentAdmission))execution={...execution,dispatchAdmission:()=>Boolean(
      attachmentAdmission?.aborted||(admission?.aborted&&running.get(state.operationId)?.signal===signal))};
    const pending = workers.get(state.operationId) ?? new Map();
    workers.set(state.operationId, pending);
    const completion = (async () => {
      // The input can commit concurrently with attachment/request close.
      // Keep the accepted lifecycle and its writer until ordinary correlated
      // cancellation is acknowledged; never launch a provider just to stop it.
      // A failed cancellation leaves this genuine obligation retryable.
      if(admission?.aborted||attachmentAdmission?.aborted){
        await new Promise(resolve=>signal.signal.aborted?resolve(undefined):signal.signal.addEventListener('abort',()=>resolve(undefined),{once:true}));
        return inspect(state.operationId);
      }
      if (!execution) {
        // This foreground owns only the existing technical settlement.
        // Never hold the mutation queue while the Workers publish outcomes.
        await serialize(async()=>{
          const current=await inspect(state.operationId);
          if(signal.signal.aborted)return;
          authorizeOperationManagement(current);
          await settleOrphans(current,true);
        });
        await Promise.all([...pending.values()].map(task=>task.completion));
        return serialize(async()=>{
          const current=await inspect(state.operationId);
          if(signal.signal.aborted||current.status!=='active')return current;
          authorizeOperationManagement(current);
          requireAdmission(admission);
          requireAdmission(attachmentAdmission);
          return finishAcceptedAssessment(await settleOrphans(current));
        });
      }
      const lookups = recover ? await recoverAttempts(state.operationId, signal.signal, execution,newInput) : undefined;
      if (recover && !signal.signal.aborted) {
        const restored = await serialize(async()=>{
          const current=await inspect(state.operationId);
          return signal.signal.aborted ? current : finishAcceptedAssessment(current);
        });
        if (restored.status === 'finished') return restored;
        await runRecoveredWorkers(restored, pending, execution, lookups);
        // If a historical prefix still has admitted work to settle, wait for
        // that existing work rather than spending another Controller call.
        if (acceptedFinalAssessment(restored)) await Promise.all([...pending.values()].map(task=>task.completion));
      }
      return drive(state.operationId, signal.signal, pending, execution, lookups);
    })().finally(async () => {
      if (running.get(state.operationId)?.signal === signal) running.delete(state.operationId);
      if(store.releaseOperation)await serialize(()=>releaseIfIdle(state.operationId));
      void Promise.allSettled([...pending.values()].map(worker => worker.completion)).then(() => serialize(async()=>{
        if (!pending.size && !running.has(state.operationId) && workers.get(state.operationId) === pending) {
          workers.delete(state.operationId);
        }
        await releaseIfIdle(state.operationId);
      })).catch(()=>{});
    });
    running.set(state.operationId, { signal, completion,requestId:workRequestId });
    void completion.catch(() => {});
    return { operation: state, completion };
  }

  /** A duplicate only returns existing work, never reauthorizes or executes it.
   * @param {Operation} state
   */
  function authorizeRedelivery(state){
    if(state.authorityRef!==authority.reference)throw new OrchestrationError('PERMISSION_DENIED','Request belongs to another authority');
    const profileId=acceptedSettingsFor(state)?.profileId??controllerProfileFor(state)??state.attempts.findLast(a=>a.actionId===a.attemptId)?.route?.profileId;
    if(profileId){
      const allowed=authority.authorize(state.authorityRef,profileId);
      if(allowed!=='ALLOWED')throw new OrchestrationError(allowed,'Request is outside the active grant');
    }
  }

  /** @param {unknown} input @param {(id: string) => void} [accepted] @param {string} [namespace] @param {AbortSignal} [admission] @param {AbortSignal} [attachmentAdmission] @returns {Promise<Submission>} */
  async function submit(input, accepted,namespace,admission,attachmentAdmission) {
    const initial=prepareUserContent(input,userContentMaxBytes);
    if(initial.kind==='rejected'&&!initial.limitExceeded)throw new OrchestrationError('INVALID_PROPOSAL',initial.reason,initial.path);
    const decoded=initial.kind==='accepted'?decodeRequest(initial.input):undefined;
    if(decoded?.kind==='rejected')throw new OrchestrationError(decoded.reason.code,decoded.reason.expected,decoded.reason.path);
    const raw=input&&typeof input==='object'&&'requestId' in input&&typeof input.requestId==='string'?input.requestId:undefined;
    const requestId=decoded?.kind==='accepted'?decoded.value.requestId:raw;
    if(!requestId)throw new OrchestrationError('INVALID_PROPOSAL','Expected request id','$.requestId');
    // The current trusted configuration is required even for a redelivery.
    const ref=decoded?.kind==='accepted'?decoded.value.configurationRef:
      input&&typeof input==='object'&&'configurationRef' in input?input.configurationRef:undefined;
    if(ref!==configurationRef)throw new OrchestrationError('PERMISSION_DENIED','Unknown trusted configuration','$.configurationRef');
    return serialize(async () => {
      requireRunning();
      const entries = await store.list(requestId,namespace);
      if (entries.some(item => 'kind' in item && item.requestMatch === true)) {
        throw new OrchestrationError('STORE_UNAVAILABLE', 'Stored request is unavailable');
      }
      const all = entries.filter(isAvailable);
      const matches = all.filter(item => item.request.requestId === requestId);
      if(matches.length>1)throw new OrchestrationError('IDENTITY_CONFLICT','Ambiguous request identity; specify an Operation');
      const previous = matches[0];
      if(previous)authorizeRedelivery(previous);
      // A formerly accepted payload may exceed today's admission limit. Only
      // an existing identity can use the hard supported maximum to compare it.
      const prepared=initial.kind==='rejected'&&previous?prepareUserContent(input,maximumUserContentMaxBytes):initial;
      if(prepared.kind==='rejected')throw new OrchestrationError('INVALID_PROPOSAL',prepared.reason,prepared.path);
      const parsed=decoded??decodeRequest(prepared.input);
      if(parsed.kind==='rejected')throw new OrchestrationError(parsed.reason.code,parsed.reason.expected,parsed.reason.path);
      const request=parsed.value;
      if (previous) {
        if (!sameRecord({...previous.request,configurationRef}, request)) throw new OrchestrationError('IDENTITY_CONFLICT', 'Request id reused');
        return activeSubmission(previous);
      }
      if (reservedEvidenceRef(request.requestId)) {
        throw new OrchestrationError('INVALID_PROPOSAL', 'Reserved context reference prefix', '$.requestId');
      }
      if (!store.bindInitialRequest && all.some(item => item.transcriptRefs.includes(request.requestId))) {
        throw new OrchestrationError('IDENTITY_CONFLICT', 'Request id reused');
      }
      if (entries.some(item => 'kind' in item && item.requestMatch === 'unknown')) {
        throw new OrchestrationError('STORE_UNAVAILABLE', 'An unreadable snapshot lacks a request reference');
      }
      const execution = await resolveExecution(request.workspaceContext, request.controllerProfile, {explicit:request.userSettings});
      requireAdmission(admission);
      const state = createOperation(ids.newId(), request, authority.reference, execution.limits, clock.now(), execution.settings);
      // Reserve the unique slot before binding. The local adapter can
      // discard a definite losing empty reservation without touching locks.
      const reserved=store.reserveInitialOperation;
      const won=reserved?await reserved(requestId,state.operationId,namespace):undefined;
      if(!reserved||won)await store.acquireOperation?.(state.operationId,!reserved,false);
      try {
        const bound=reserved?won:
          store.bindInitialRequest?await store.bindInitialRequest(requestId,state.operationId,namespace):true;
        if(!bound){
          // Another runtime published the address before us. Only the exact
          // authoritative snapshot can establish acceptance, never the binding.
          const prior=await findRequest(requestId,true,null,namespace);
          if(!prior)throw new OrchestrationError('STORE_UNAVAILABLE','Initial request binding exists without confirmed acceptance');
          authorizeRedelivery(prior);
          if(!sameRecord({...prior.request,configurationRef},request))throw new OrchestrationError('IDENTITY_CONFLICT','Request id reused');
          return activeSubmission(prior);
        }
        await store.prepareOperation?.(state.operationId);
        const failure = await commit(state, null,undefined,prepared.payloads);
        if (failure) throw failure.error;
        trace(state, 'operation.accepted', 'ACCEPTED');
        notifyAccepted(accepted, state.operationId);
        return launch(state,execution,false,request.requestId,admission,attachmentAdmission);
      }finally{if(!reserved||won)await releaseIfIdle(state.operationId);}
    });
  }

  /** @param {string} operationId @param {unknown} [input] @param {(id: string) => void} [accepted] @param {boolean|(()=>boolean)} [ownedOnly] @param {string} [workRequestId] @param {AbortSignal} [admission] @param {AbortSignal} [attachmentAdmission] @param {number} [targetGeneration] @param {string|null} [targetCancellationId] @returns {Promise<Submission>} */
  async function resume(operationId, input, accepted,ownedOnly=false,workRequestId,admission,attachmentAdmission,targetGeneration,targetCancellationId) {
    if (input === undefined) {
      return serialize(async () => {
        requireRunning();
        assertOwner(operationId,ownedOnly);
        /** @param {Operation} state */
        const readOnly=state=>running.has(operationId)||(state.status!=='active'&&
          !(controllerFailureWaiting(state)&&hasRecoverableWorkers(state)));
        const observed=await inspect(operationId);
        if(readOnly(observed))return activeSubmission(observed);
        return withOperation(operationId,async()=>{
          const state=await inspect(operationId);
          if(readOnly(state))return activeSubmission(state);
          const boundary=controllerBoundary(state);
          const waiting=missingWaiting(state,boundary);
          if(waiting){
            // A missing local transition is not a request for fresh execution.
            authorizeOperationManagement(state);
            requireAdmission(admission);
            requireAdmission(attachmentAdmission);
            const settled=await settleOrphans(state,true);
            authorizeOperationManagement(settled);
            requireAdmission(admission);
            requireAdmission(attachmentAdmission);
            const restored=await restoreWaiting(settled,waiting);
            notifyAccepted(accepted,operationId);
            return {operation:restored,completion:Promise.resolve(restored)};
          }
          // An already accepted final needs local settlement, not a fresh
          // execution grant or a provider configuration. Use the same scoped
          // management boundary as addressed orphan settlement.
          if (acceptedFinalAssessment(state,boundary) &&
              state.attempts.every(attempt=>attempt.status==='terminal' ||
                (attempt.actionId!==attempt.attemptId && !acceptedWorkerAllowed(state,attempt.actionId)))) {
            authorizeOperationManagement(state);
            requireAdmission(admission);
            requireAdmission(attachmentAdmission);
            notifyAccepted(accepted,operationId);
            if(workers.get(operationId)?.size)
              return launch(state,undefined,true,workRequestId,admission,attachmentAdmission);
            const settled=await settleOrphans(state);
            authorizeOperationManagement(settled);
            requireAdmission(admission);
            requireAdmission(attachmentAdmission);
            const finished=await finishAcceptedAssessment(settled);
            return {operation:finished,completion:Promise.resolve(finished)};
          }
          const execution = await resolveExecution(workspaceContextFor(state), controllerProfileFor(state), {recovery:acceptedSettingsFor(state)});
          requireRunning();
          const next = await transition(state, { kind: 'operation.recovered', trusted: trusted(execution, state) });
          notifyAccepted(accepted, operationId);
          return launch(next, execution, true,workRequestId);
        },ownedOnly);
      });
    }
    const initial=prepareUserContent(input,userContentMaxBytes);
    if(initial.kind==='rejected'&&!initial.limitExceeded)throw new OrchestrationError('INVALID_PROPOSAL',initial.reason,initial.path);
    const decoded=initial.kind==='accepted'?decode(followup,initial.input):undefined;
    if(decoded?.kind==='rejected')throw new OrchestrationError(decoded.reason.code,decoded.reason.expected,decoded.reason.path);
    return serialize(async () => {
      requireRunning();
      assertOwner(operationId,ownedOnly);
      /** @param {Operation} state */
      async function checkInput(state){
      const all = store.acquireOperation?[state]:(await store.list()).filter(isAvailable);
      const raw=input&&typeof input==='object'&&'requestId' in input&&typeof input.requestId==='string'?input.requestId:undefined;
      const previous=state.events.find(event=>event.kind==='operation.continued'&&event.input.requestId===raw);
      if(previous)authorizeRedelivery(state);
      const prepared=initial.kind==='rejected'&&previous?prepareUserContent(input,maximumUserContentMaxBytes):initial;
      if(prepared.kind==='rejected')throw new OrchestrationError('INVALID_PROPOSAL',prepared.reason,prepared.path);
      const parsed=decoded??decode(followup,prepared.input);
      if(parsed.kind==='rejected')throw new OrchestrationError(parsed.reason.code,parsed.reason.expected,parsed.reason.path);
      const follow=parsed.value;
      for (const operation of all) {
        if (operation.request.requestId === follow.requestId) throw new OrchestrationError('IDENTITY_CONFLICT', 'Request id reused');
        const event = operation.events.find(item => item.kind === 'operation.continued' && item.input.requestId === follow.requestId);
        if (event?.kind === 'operation.continued') {
          if (operation.operationId === operationId && sameRecord(event.input, follow)){
            authorizeRedelivery(state);return {duplicate:true,prepared,follow};
          }
          throw new OrchestrationError('IDENTITY_CONFLICT', 'Request id reused');
        }
      }
      if (reservedEvidenceRef(follow.requestId) || evidenceRefs(state.request.requestId, state.events).observations.has(follow.requestId)) {
        throw new OrchestrationError('INVALID_PROPOSAL', 'Request id collides with a context reference', '$.requestId');
      }
      return {duplicate:false,prepared,follow};
      }
      const observed=await inspect(operationId);
      const checked=await checkInput(observed);
      if(checked.duplicate)return activeSubmission(observed);
      return withOperation(operationId,async()=>{
      const state=await inspect(operationId);
      // The first read is advisory; another owner may have accepted the same
      // continuation before acquisition. No maintenance until checked again.
      const {duplicate,prepared,follow}=store.acquireOperation?await checkInput(state):checked;
      if(duplicate)return activeSubmission(state);
      if(targetGeneration!==undefined&&state.generation!==targetGeneration)
        throw new OrchestrationError('STORE_CONFLICT','Operation generation changed; send a new request');
      if(targetCancellationId!==undefined&&targetCancellationId!==(state.events.findLast(event=>event.kind==='operation.cancelled')?.eventId??null))
        throw new OrchestrationError('STORE_CONFLICT','Operation cancellation boundary changed; send a new request');
      const question = state.waiting?.kind === 'question' ? state.waiting : undefined;
      if (follow.questionId !== question?.questionId) {
        throw new OrchestrationError('INVALID_PROPOSAL', 'Question is missing, closed or belongs to another operation', '$.questionId');
      }
      if(state.status==='cancelled'){
        authorizeOperationManagement(state);
        // Old foreground/Worker callbacks must have passed their cancellation
        // boundary before the pending map can be reused. Late receipt writers
        // retain their original identities and do not by themselves block input.
        if(running.has(operationId)||workers.get(operationId)?.size)
          throw new OrchestrationError('STORE_UNAVAILABLE','Cancelled execution cleanup is not yet confirmed');
      }
      const execution = await resolveExecution(follow.workspaceContext ?? workspaceContextFor(state), follow.controllerProfile ?? controllerProfileFor(state), {
        explicit:follow.userSettings, inherited:follow.replaceSettings ? undefined : acceptedSettingsFor(state)?.overrides,
      });
      requireAdmission(admission);
      if(state.status==='cancelled'){
        requireAdmission(attachmentAdmission);
        const allowed=authority.authorize(state.authorityRef,execution.profile.profileId);
        if(allowed!=='ALLOWED')throw new OrchestrationError(allowed,'Continuation is outside the active grant');
      }
      const next = await transition(state, { kind: 'operation.continued', input: follow, trusted: trusted(execution, state) },{payloads:prepared.payloads});
      notifyAccepted(accepted, operationId);
      return launch(next,execution,true,workRequestId??follow.requestId,admission,attachmentAdmission,true);
      },ownedOnly);
    });
  }

  /** @param {Operation} state */
  function admittedWorkers(state) {
    return new Map(state.events.flatMap(event => event.kind === 'controller.responded'
      ? (event.admissions ?? []).flatMap(item => item.kind === 'accepted'
        ? [[item.action.actionId, item.action]] : []) : []));
  }

  /** @param {Operation} state */
  function recoverableWorkers(state) {
    /** @type {Map<string, Action>} */
    const known = new Map();
    /** @type {Map<string, Action>} */
    const candidates = new Map();
    /** @type {Set<string>} */
    const accepted = new Set();
    const unsent = new Set(state.attempts.filter(attempt =>
      attempt.actionId !== attempt.attemptId && attempt.status === 'reserved' &&
      attempt.dispatchCertainty === 'not_sent' && !attempt.cancellation).map(attempt => attempt.attemptId));
    for (const event of state.events) {
      if (event.kind === 'operation.finished'||event.kind==='operation.cancelled') candidates.clear();
      // A current, unsent Worker reservation is already accepted execution
      // work, regardless of how the model selected it (including a dependency).
      // Its journal position must still belong to this execution lifecycle.
      if (event.kind === 'attempt.reserved' && unsent.has(event.attemptId)) {
        const action = known.get(event.actionId);
        if (action) candidates.set(event.actionId, action);
      }
      if (event.kind !== 'controller.responded') continue;
      for (const item of event.admissions ?? []) {
        if (item.kind === 'accepted') {
          known.set(item.action.actionId, item.action);
          candidates.set(item.action.actionId, item.action);
        }
      }
      for (const id of event.decision.acceptedActionIds ?? []) accepted.add(id);
      // A wait target can reselect an admitted Action from a finished
      // generation. Keep that accepted work until the next finished boundary,
      // not merely while it is a target of the latest Decision.
      for (const target of event.decision.waitPolicy?.targets ?? []) {
        if (target.kind !== 'action') continue;
        const action = known.get(target.id);
        if (action && !event.admissions?.some(item => item.kind === 'rejected' && item.actionId === target.id))
          candidates.set(target.id, action);
      }
    }
    return [...candidates.values()].filter(action => acceptedWorkerAllowed(state, action.actionId) &&
      !state.attempts.some(attempt => attempt.actionId === action.actionId && attempt.status === 'terminal') &&
      !action.dependsOn.some(edge => edge.kind === 'after_model_acceptance' && !accepted.has(edge.actionId)));
  }

  /** @param {Operation} state */
  function hasRecoverableWorkers(state) {
    return recoverableWorkers(state).length > 0 || state.attempts.some(attempt =>
      attempt.actionId !== attempt.attemptId && attempt.status !== 'terminal' && !liveAttempts.has(attempt.attemptId));
  }

  /**
   * Restore the existing action round from durable admissions. Recovery does
   * not create actions, replace an unknown attempt or choose a new strategy.
   * @param {Operation} state @param {Map<string, PendingAction>} pending @param {Execution} execution
   * @param {ReadonlyMap<string, LookupStatus>} [lookups]
   */
  async function runRecoveredWorkers(state, pending, execution, lookups) {
    if (state.status !== 'active' && !controllerFailureWaiting(state)) return;
    const actions = admittedWorkers(state);
    const candidates = recoverableWorkers(state);
    const eligible = candidates.filter(action => !state.attempts.some(attempt =>
      attempt.actionId === action.actionId && attempt.status === 'dispatched' && !liveAttempts.has(attempt.attemptId)));
    const boundary = state.events.findLastIndex(event => event.kind === 'operation.continued');
    const last = state.events.slice(boundary + 1).findLast(event => event.kind === 'controller.responded');
    const decision = last?.kind === 'controller.responded' ? last.decision : undefined;
    // A rejection belongs to this proposal, not to the immutable earlier
    // Action or an independent execution obligation admitted earlier.
    const rejected = new Set(last?.admissions?.flatMap(item => item.kind === 'rejected' ? [item.actionId] : []));
    const localWait = controllerFailureWaiting(state);
    const selected = localWait ? eligible : (decision?.waitPolicy?.targets ?? []).flatMap(target => {
      const actionId = target.kind === 'action' ? target.id :
        state.attempts.find(attempt => attempt.attemptId === target.id)?.actionId;
      const action = actionId === undefined ? undefined : actions.get(actionId);
      return action && !rejected.has(action.actionId) && acceptedWorkerAllowed(state, action.actionId) ? [action] : [];
    });
    const newResult = !decision?.waitPolicy || state.events.some((event,index) =>
      index + 1 > decision.contextCursor && event.kind === 'attempt.outcome' &&
      state.attempts.some(attempt => attempt.attemptId === event.outcome.attemptId &&
        selected.some(action => action.actionId === attempt.actionId)));
    if (eligible.length || selected.length) {
      await runActionRound(selected, eligible, actions, state,
        (action, signal) => dispatchWorker(state, action, signal, execution, lookups),
        (action, code, resource) => recordAction(state.operationId, action, 'action.deferred', code, resource),
        pending, localWait ? 'all_requested' : decision?.waitPolicy?.kind ?? 'next_completion', newResult);
    }
    if (localWait && pending.size) {
      const results = await Promise.allSettled([...pending.values()].map(task => task.completion));
      const failure = results.find(result => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    }
  }

  /** Shared reverse applicability boundary for locally accepted decisions and
   * the marked ordinary Controller stop. Do not rescan the history for each.
   * @param {Operation} state */
  function controllerBoundary(state){
    return state.status==='active'?controllerJournalBoundary(state.events):{index:-1,last:undefined};
  }

  /** Derive only an applicable missing waiting transition. An old orphan
   * receipt is not evidence that an ordinary Controller failed. The new
   * receipt marker is set at the actual ordinary Controller stop boundary.
   * @param {Operation} state @param {ReturnType<typeof controllerBoundary>} boundary
   * @returns {{kind:'question',question:string}|{kind:'technical',reason:Reason}|undefined} */
  function missingWaiting(state,{last}){
    if(state.status!=='active')return;
    if(last?.kind==='controller.responded'&&last.decision.clarification)
      return {kind:'question',question:last.decision.clarification.question};
    if(last?.kind==='attempt.outcome'&&last.controllerStop){
      const attempt=state.attempts.find(item=>item.attemptId===last.outcome.attemptId);
      if(attempt?.status==='terminal')return {kind:'technical',reason:{
        code:last.outcome.diagnostics[0]?.code??'PROTOCOL_ERROR',operationId:state.operationId,
        attemptId:attempt.attemptId,actionId:attempt.actionId,dispatchCertainty:attempt.dispatchCertainty,effect:attempt.outcome.effect}};
    }
    if(last?.kind==='controller.invalid_proposal'){
      const threshold=decisionRecovery(state).thresholdRejection;
      if(threshold)return {kind:'technical',reason:decisionRecoveryReason(state,threshold)};
    }
  }

  /** @param {Operation} state @param {NonNullable<ReturnType<typeof missingWaiting>>} missing */
  function restoreWaiting(state,missing){
    return missing.kind==='question'?transition(state,{kind:'operation.waiting',waiting:{
      kind:'question',questionId:'question:'+ids.newId(),question:missing.question}}):technicalWait(state,missing.reason);
  }

  /** @param {Operation} state @param {ReturnType<typeof controllerBoundary>} [boundary] @returns {import('../core/contracts.js').Assessment | undefined} */
  function acceptedFinalAssessment(state,boundary=controllerBoundary(state)) {
    if (state.status !== 'active') return;
    const {index,last}=boundary;
    if (last?.kind !== 'controller.responded' || !last.decision.finalAssessment) return;
    if (!last.decision.waitPolicy) return last.decision.finalAssessment;
    // The existing immediate-final branch admits a wait policy when no work
    // remains live (e.g. an unseen Worker result arrived during the turn).
    // Only recover this branch when all admitted work was already terminal
    // at admission; a later terminal outcome is not evidence of that branch.
    const terminal=new Set();
    const known=new Set();
    const relevant=new Set();
    const closed=new Set();
    const reserved=new Map();
    /** @param {Extract<Event, {kind:'controller.responded'}>} event */
    const selectHistorical=event=>{
      // Attempt targets already have a reservation; only Action targets
      // can explicitly reselect older unreserved work. A rejected proposal
      // does not create a new selection of the original Action.
      for(const target of event.decision.waitPolicy?.targets??[])
        if(target.kind==='action'&&known.has(target.id)&&
          !event.admissions?.some(item=>item.kind==='rejected'&&item.actionId===target.id))relevant.add(target.id);
    };
    for(let i=0;i<index;i++){
      const event=state.events[i];
      if(event.kind==='controller.responded'){
        for(const entry of event.admissions??[])if(entry.kind==='accepted'){
          known.add(entry.action.actionId);relevant.add(entry.action.actionId);
        }
        selectHistorical(event);
        for(const id of event.decision.cancellations)closed.add(id);
      }else if(event.kind==='action.cancelled'||event.kind==='action.rejected')closed.add(event.actionId);
      else if(event.kind==='attempt.reserved')reserved.set(event.attemptId,event.actionId);
      else if(event.kind==='attempt.outcome'){
        terminal.add(event.outcome.attemptId);
        const actionId=reserved.get(event.outcome.attemptId);
        if(actionId!==undefined)closed.add(actionId);
      }else if(event.kind==='operation.cancelled'){
        for(const id of known)closed.add(id);
        relevant.clear();reserved.clear();terminal.clear();
      }else if(event.kind==='operation.finished'){
        // Finished work is not automatically restored. Keep historical
        // identity and closure facts for an explicit later selection.
        relevant.clear();reserved.clear();terminal.clear();
      }
    }
    selectHistorical(last);
    // Withdrawal in the accepted Decision closes unreserved work at the
    // admission boundary, even before its technical cancellation record.
    // It does not turn a nonterminal reservation into a terminal outcome.
    for(const id of last.decision.cancellations)closed.add(id);
    if([...reserved.keys()].every(id=>terminal.has(id))&&[...relevant].every(id=>closed.has(id)))
      return last.decision.finalAssessment;
  }

  /** Record provenance only when the exact admitted source is demonstrable.
   * Missing provenance is not a new finalization gate.
   * @param {Operation} state @param {import('../core/contracts.js').Assessment} assessment
   * @param {string | undefined} sourceDecisionId
   */
  function finishAssessment(state, assessment, sourceDecisionId) {
    return transition(state,{kind:'operation.finished',assessment},{finalSourceCandidate:sourceDecisionId});
  }

  /** @param {Operation} state */
  async function finishAcceptedAssessment(state) {
    const boundary = controllerBoundary(state);
    const assessment = acceptedFinalAssessment(state,boundary);
    if (!assessment || state.attempts.some(attempt=>attempt.status!=='terminal') || workers.get(state.operationId)?.size) return state;
    return finishAssessment(state,assessment,boundary.last?.kind==='controller.responded'?boundary.last.decision.decisionId:undefined);
  }

  /** @param {Operation} state @param {boolean} [recoverWorkers] @param {boolean} [prefixConfirmed] */
  async function settleOrphans(state, recoverWorkers = false, prefixConfirmed = false) {
    let current = state;
    // The durable Decision is the withdrawal authority. Materialize only
    // missing technical cancellation records; never replay an external call.
    /** @type {Set<string>} */
    const recorded = new Set();
    /** @type {Set<string>} */
    const withdrawn = new Set();
    for (const event of state.events) {
      if(event.kind==='action.cancelled') recorded.add(event.actionId);
      else if(event.kind==='controller.responded') for(const id of event.decision.cancellations) withdrawn.add(id);
    }
    const pending=recoverWorkers?workers.get(state.operationId):undefined;
    const stopWithdrawn=()=>{
      if(!recoverWorkers||!withdrawn.size)return;
      for(const actionId of withdrawn)pending?.get(actionId)?.stop.abort('superseded');
      releaseSlot();
    };
    // Acknowledgement of any successor confirms the entire withdrawal
    // prefix. Apply its existing runtime authority without making stop
    // depend on every remaining technical record being writable.
    if(prefixConfirmed)stopWithdrawn();
    for (const actionId of withdrawn) {
      if (!recorded.has(actionId)){
        current = await transition(current,{kind:'action.cancelled',actionId,source:'superseded'});
        if(!prefixConfirmed){prefixConfirmed=true;stopWithdrawn();}
      }
    }
    // Visibility alone is insufficient if there was no acknowledged
    // successor. Confirm the exact revision only when a live stop remains.
    if (recoverWorkers && withdrawn.size && !prefixConfirmed) {
      if([...withdrawn].some(id=>pending?.get(id)?.stop.signal.aborted===false)){
        const failure=await commit(current,current.revision);
        if(failure)throw failure.error;
      }
      stopWithdrawn();
    }
    for (const attempt of current.attempts) {
      if (attempt.status === 'terminal' || liveAttempts.has(attempt.attemptId)) continue;
      const dispatched = attempt.status === 'dispatched';
      if (recoverWorkers && !dispatched && !attempt.cancellation &&
          attempt.actionId !== attempt.attemptId && acceptedWorkerAllowed(current, attempt.actionId) &&
          recoverableWorkers(current).some(action => action.actionId === attempt.actionId) &&
          (current.limits.maxInvocations === null || resourceSnapshot(current).charged <= current.limits.maxInvocations)) continue;
      current = await transition(current, {
        kind: 'attempt.outcome', dispatchCertainty: dispatched ? 'unknown' : 'not_sent',
        outcome: failedOutcome(attempt.attemptId, attempt.cancellation ? 'CANCELLED' : 'PROVIDER_DISCONNECTED', dispatched),
      });
    }
    return current;
  }

  /** Last generation whose execution authority ended at an Operation cancellation.
   * @param {Operation} state */
  function cancelledGeneration(state){
    const boundary=state.events.findLastIndex(event=>event.kind==='operation.cancelled');
    if(boundary<0)return -1;
    let generation=state.generation;
    for(let index=boundary+1;index<state.events.length;index++)
      if(state.events[index].kind==='operation.continued'||state.events[index].kind==='operation.recovered')generation--;
    return generation;
  }

  /** @param {string} operationId @param {AbortSignal} stop @param {Execution} execution @param {boolean} [newInput] */
  async function recoverAttempts(operationId, stop, { catalog },newInput=false) {
    const state = await serialize(async () => {
      const current = await inspect(operationId);
      if(stop.aborted)return current;
      // launch reaches execution recovery only after an acknowledged
      // operation.recovered or operation.continued. No Controller has run
      // since that transition, so the existing withdrawal prefix is confirmed.
      const settled=await settleOrphans(current,true,true);
      // Unknown effects may remain in an accepted final result. Enrichment
      // is for continuing work, not a prerequisite for this local transition.
      return stop.aborted ? settled : finishAcceptedAssessment(settled);
    });
    // A fresh input continues the journal, not cancelled execution. Do not
    // repeatedly sweep unknowns from closed generations. Explicit recovery
    // retains its original scope; explicit no-effect retry can check its own
    // exact predecessor below.
    const boundary=newInput?cancelledGeneration(state):-1;
    const unknown=state.attempts.filter(attempt=>attempt.outcome?.terminal==='unknown'&&attempt.generation>boundary);
    return enrichAttempts(state,stop,catalog,unknown);
  }

  /** @param {Operation} state @param {AbortSignal} stop @param {Execution['catalog']} catalog @param {readonly import('../core/operation.js').Attempt[]} unknown */
  async function enrichAttempts(state,stop,catalog,unknown){
    const operationId=state.operationId;
    /** @type {Map<string, LookupStatus>} */
    const lookups = new Map();
    if (state.status==='finished' || !unknown.length || stop.aborted) return lookups;
    const signal = AbortSignal.any([stop, shuttingDown.signal]);
    /** @type {PromiseWithResolvers<Lookup>} */
    const interrupted = Promise.withResolvers();
    const abort = () => interrupted.resolve({ status: 'unavailable' });
    signal.addEventListener('abort', abort, { once: true });
    try {
      for (const attempt of unknown) {
        if (signal.aborted) break;
        const { status, result } = await Promise.race([
          lookupAttempt(state, attempt, { configurationRef, authority, catalog, providerFor }, signal)
            .catch(() => /** @type {Lookup} */ ({ status: 'unavailable' })),
          interrupted.promise,
        ]);
        const receivedAt = clock.now();
        lookups.set(attempt.attemptId, status);
        if (stop.aborted) break;
        // Earlier status receipts precede this recovery's acknowledged
        // continuation. An identical partial report adds no new evidence.
        // Distinct reports still enter the volatile fence before any await.
        const partialOutcome = status==='unresolved' && result
          ? bindOutcomeEvidence(operationId,result.outcome,attemptObservations(state.events,attempt.attemptId))
          : undefined;
        const repeated = partialOutcome && state.events.some(event=>event.kind==='attempt.outcome'&&event.statusLookup&&
          event.outcome.attemptId===attempt.attemptId&&event.dispatchCertainty===result?.dispatchCertainty&&
          sameRecord(event.outcome,partialOutcome));
        if(result&&!repeated)rememberConfirmedEffect(operationId,result.outcome);
        await serialize(async () => {
          const current = await inspect(operationId);
          if (stop.aborted) return;
          trace(current, 'attempt.status_lookup', status.toUpperCase(), attempt.attemptId);
          if (result&&!repeated) {
            const recorded = attemptObservations(current.events,attempt.attemptId);
            const outcome = bindOutcomeEvidence(current.operationId, result.outcome, recorded);
            await transition(current, {
              kind: 'attempt.outcome', outcome, dispatchCertainty: result.dispatchCertainty, statusLookup:true,
              observations: [observation({
                ref: 'attempt-status:' + ids.newId(), completeness: 'complete', value: { ...result, outcome },
              }, { kind: 'provider_report', sourceId: attempt.route?.providerId ?? attempt.attemptId, receivedAt })],
            });
          }
        });
      }
    } finally {
      signal.removeEventListener('abort', abort);
    }
    return lookups;
  }

  /** @param {Operation} state */
  function authorizeOperationManagement(state){
    if(state.authorityRef!==authority.reference)throw new OrchestrationError('PERMISSION_DENIED','Operation belongs to another authority');
    // Existing custom ports without an explicit management contract keep
    // the original authorization, including their profile restrictions.
    if(!authority.authorizeOperationManagement){
      // A custom port without management authorization cannot prove its
      // grant is live when no historical profile is known.
      if(!(acceptedSettingsFor(state)?.profileId??controllerProfileFor(state)??state.attempts.findLast(a=>a.actionId===a.attemptId)?.route?.profileId))
        throw new OrchestrationError('PERMISSION_DENIED','Operation management authorization is unavailable');
      return authorizeRedelivery(state);
    }
    const allowed=authority.authorizeOperationManagement(state.authorityRef,state.operationId);
    if(allowed!=='ALLOWED')throw new OrchestrationError(allowed,'Operation management is outside the active grant');
  }

  /**
   * Resolve only an addressed active/orphan-cancelled default target, not a provider session.
   * A missing RO writer is not evidence that external execution has stopped.
   * @param {string} operationId @param {number} generation
   */
  async function settleOrphan(operationId,generation){
    return serialize(async()=>{
      requireRunning();
      if(!store.acquireOperation||!store.releaseOperation||hasLocalExecutionObligations(operationId)){
        const state=await inspect(operationId);
        authorizeOperationManagement(state);
        if(state.status==='cancelled'&&state.cancellation==='orphaned')
          throw new OrchestrationError('STORE_UNAVAILABLE','Orphan acknowledgement requires an idle scoped writer');
        return state;
      }
      return withOperation(operationId,async()=>{
        const state=await inspect(operationId);
        authorizeOperationManagement(state);
        if(state.status==='cancelled'&&state.cancellation==='orphaned'){
          if(state.generation!==generation)throw new OrchestrationError('STORE_CONFLICT','Operation generation changed; send a new request');
          // Visible rename is not a durable acknowledgement. Confirm the
          // exact current revision under the writer without preparation,
          // maintenance, new events or execution authority.
          requireRunning();
          const failure=await commit(state,state.revision);
          if(failure)throw failure.error;
          return state;
        }
        if(state.status!=='active')return state;
        if(state.generation!==generation)
          throw new OrchestrationError('STORE_CONFLICT','Operation generation changed; send a new request');
        if(hasLocalExecutionObligations(operationId))return state;
        requireRunning();
        // Maintenance is still the existing scoped preparation, but this
        // writer is not a live execution/control owner. Terminalize abandoned
        // attempts before cancellation so an interrupted settlement remains
        // an active, addressable target until every outcome is accounted for.
        await store.prepareOperation?.(operationId,false);
        const settled=await settleOrphans(state);
        return transition(settled,{kind:'operation.cancelled',source:'orphaned'});
      });
    });
  }

  /** @param {string} operationId @param {CancellationSource} [source] @param {boolean|(()=>boolean)} [ownedOnly] @param {string} [workRequestId] */
  function cancel(operationId, source = 'user',ownedOnly=false,workRequestId) {
    if (workRequestId !== undefined && running.get(operationId)?.requestId !== workRequestId) {
      return serialize(() => cancelAtBoundary(operationId,source,ownedOnly,workRequestId));
    }
    const releaseActivity = activity.hold(operationId);
    return serialize(() => cancelAtBoundary(operationId,source,ownedOnly,workRequestId)).finally(releaseActivity);
  }

  /** Called only inside existing mutation serialization.
   * @param {string} operationId @param {CancellationSource} source @param {boolean|(()=>boolean)} ownedOnly
   * @param {string} [workRequestId] @param {boolean} [attachmentClose]
   */
  async function cancelAtBoundary(operationId,source,ownedOnly,workRequestId,attachmentClose=false){
      if(source!=='shutdown')requireRunning();
      // Foreground cancellation is a capability of the accepted work, not
      // permission to reacquire the Operation or cancel a subsequent turn.
      if(workRequestId!==undefined&&running.get(operationId)?.requestId!==workRequestId)
        throw new OrchestrationError('STALE_CANCELLATION','The addressed work request is no longer running');
      // An unpublished allocation is not an Operation. In particular do
      // not open a writer in a directory reserved for an initial binding.
      if(store.reserveInitialOperation&&!store.ownsOperation?.(operationId))await inspect(operationId);
      return withOperation(operationId,async()=>{
      const state = await inspect(operationId);
      if(workRequestId!==undefined&&(running.get(operationId)?.requestId!==workRequestId||
        (state.status!=='active'&&state.status!=='cancelled'&&!workers.get(operationId)?.size)))
        throw new OrchestrationError('STALE_CANCELLATION','The addressed work request has completed');
      if ((source === 'shutdown'||attachmentClose) && state.status === 'finished') return state;
      if(attachmentClose&&state.status==='waiting'&&!workers.get(operationId)?.size)return state;
      const preserveControllerSession = !attachmentClose && (source === 'user' || source === 'client');
      const next = await transition(state, { kind: 'operation.cancelled', source,
        ...(preserveControllerSession && {preserveControllerSession: /** @type {const} */ (true)}) }).finally(() => {
        if (source === 'shutdown') stopOperation(operationId, source);
      });
      if (source !== 'shutdown') {
        const cancellation = next.events.findLast(event => event.kind === 'operation.cancelled');
        stopOperation(operationId, next.cancellation??source, cancellation?.kind === 'operation.cancelled' &&
          cancellation.preserveControllerSession === true);
      }
      return settleOrphans(next);
      },ownedOnly||workRequestId!==undefined);
  }

  /** Close only current locally associated execution, including background
   * Workers. Never acquire a historical or foreign writer. Capture completion
   * promises under the existing queue, then drain outside it.
   * @param {string} operationId @param {()=>boolean} associated
   */
  async function closeOwnedOperation(operationId,associated){
    const completions=await serialize(async()=>{
      if(!associated()||store.ownsOperation?.(operationId)===false)return [];
      const current=running.get(operationId),pending=[...workers.get(operationId)?.values()??[]];
      if(current||pending.length)await cancelAtBoundary(operationId,'client',associated,undefined,true);
      return [...(current?[current.completion]:[]),...pending.map(worker=>worker.completion)];
    });
    const results=await Promise.allSettled(completions);
    const failed=results.find(result=>result.status==='rejected');
    if(failed?.status==='rejected')throw failed.reason;
    await serialize(async()=>{
      if(!associated()||store.ownsOperation?.(operationId)===false)return;
      // Detached late writers retain existing ownership until their real
      // obligations end. Do not force release or wait for external effects.
      if(hasLocalExecutionObligations(operationId))
        throw new OrchestrationError('STORE_UNAVAILABLE','Local execution cleanup is not yet confirmed');
      await releaseIfIdle(operationId);
    });
  }

  /** Execution-local marker for an addressed Stop committed to the journal. */
  const userStops = new WeakSet();
  /** @param {string} operationId @param {CancellationSource} source @param {boolean} [preserveControllerSession] */
  function stopOperation(operationId, source, preserveControllerSession = false) {
    const controller = running.get(operationId)?.signal;
    if (controller && !controller.signal.aborted) {
      if (preserveControllerSession) userStops.add(controller.signal);
      activity.discardHeld(operationId, controller.signal);
      controller.abort(source);
    }
    for (const worker of workers.get(operationId)?.values() ?? []) {
      if (worker.stop.signal.aborted) continue;
      if (preserveControllerSession) userStops.add(worker.stop.signal);
      activity.discardHeld(operationId, worker.stop.signal);
      worker.stop.abort(source);
    }
    releaseSlot();
  }

  function close() {
    shuttingDown.abort('shutdown');
    activity.close();
    return closing ??= (async () => {
      await writes;
      const active = [...new Set([...running.keys(), ...workers.keys()])].filter(id =>
        running.has(id) || workers.get(id)?.size);
      const completions = [...running.values()].map(item => item.completion);
      const cancelled = await Promise.allSettled(active.map(id => cancel(id, 'shutdown',true)));
      for (const id of active) stopOperation(id, 'shutdown');
      await Promise.allSettled([
        ...completions,
        ...[...workers.values()].flatMap(items => [...items.values()].map(item => item.completion)),
      ]);
      // Fence detached paths before the final queue drain and Store close.
      // Unknown external effects remain unknown; no wait for external process death.
      lateWritesClosed=true;
      if(publicationPreparations.size)await Promise.allSettled([...publicationPreparations]);
      await writes;
      unacknowledgedEffects.clear();
      const failure = cancelled.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    })();
  }

  /**
   * @param {Operation} state @param {string} attemptId @param {AbortSignal} stop
   * @param {Execution} execution @param {FieldError | undefined} correction @param {Handoff} [handoff] @param {ProviderPort} [executor]
   * @param {ReadonlyMap<string, LookupStatus>} [lookups] @param {Action} [action]
   * @param {number} [cleanupDeadline]
   */
  async function invoke(state, attemptId, stop, { catalog, profile, provider, invocationTimeoutMs, settings, workerApproval, approvalApplicability, reasoningBindingFor,dispatchAdmission }, correction, handoff, executor = provider, lookups, action, cleanupDeadline) {
    const startedAt = clock.monotonicNow();
    const deadline = cleanupDeadline ?? (invocationTimeoutMs === null ? null : startedAt + invocationTimeoutMs);
    const local = new AbortController();
    const signal = AbortSignal.any([stop, local.signal, shuttingDown.signal]);
    const clear = deadline === null ? () => {} : schedule(Math.max(0, deadline - startedAt), () => local.abort('deadline'));
    const checkCleanupDeadline = () => {
      if(controllerAdmission(true,cleanupDeadline!==undefined&&clock.monotonicNow()>=cleanupDeadline?'expired':'detached')==='LOCAL_UNCONFIRMED')local.abort('deadline');
      signal.throwIfAborted();
    };
    /** @type {Promise<ProviderSession> | undefined} */
    let opening;
    /** @type {ProviderSession | undefined} */
    let session;
    /** @type {string | undefined} */
    let controllerBinding;
    /** @type {string | undefined} */
    let priorControllerSource;
    /** @type {string|undefined} */ let requiredPriorBinding;
    /** @type {string|undefined} */ let completedReplacementFrom;
    let completedReplacementAbsent=false;
    /** @param {string} source */
    const replacementObservation=source=>observation({ref:'host:completed-replacement:'+attemptId,completeness:'complete',
      value:{priorAttemptId:source,completed:true,closed:true,...(completedReplacementAbsent&&{absent:true})}},{kind:'host_transport',sourceId:attemptId,receivedAt:clock.now()});
    /** @type {string | undefined} */
    let controllerUntransferredFrom;
    /** @type {ContextItem[] | undefined} */
    let preparedControllerContext;
    /** @type {AttemptPermissions | undefined} */
    let boundPermissions;
    /** @type {AttemptInteractions | undefined} */
    let boundInteractions;
    let mayHaveSent = false;
    let contextCursor = state.revision;
    /** @type {'PERMISSION_DENIED' | 'REVOKED' | 'RETRY_NOT_AUTHORIZED' | undefined} */
    let denied;
    const live = invocationObservations();
    const {observations,lookup:liveObservation} = live;
    const protectedObservations = new WeakSet();
    /** @param {string} ref */
    const liveAlias = ref => reservedEvidenceRef(ref) ? ref : providerReports.get(ref)?.ref ?? ref;
    let publicationAttempted=false;
    /** @type {WorkerFindingScope|undefined} */ let workerFindingScope;
    /** @type {WeakMap<object, ReadonlyMap<string,string>>} */
    const proposalAttachmentSources = new WeakMap();
    /** @type {{ref?:string,value:unknown,sources:ReadonlyMap<string,string>}|undefined} */
    let latestAttachmentSelection;
    let acceptingObservations = true;
    let cleanupObservationOnly = false;
    let outcomeReturned = false;
    /** @type {Outcome['outputRefs']} */
    const cleanupRefs = [];
    let acceptingActivity = true;
    let contextOpen = false;
    const toolStop = new AbortController();
    /** @type {Observation[]} */
    const lateObservations = [];
    /** @type {ProviderResult | undefined} */
    let receivedReply;
    /** @type {ProviderResult | undefined} */
    let lateReply;
    /** Exact final negative reply already represented alongside a different
     * local interruption. @type {ProviderResult | undefined} */
    let foldedSetupReply;
    // The setup callback is final, negative evidence only. A matching
    // invoke reply may arrive later; do not reconcile the same setup twice.
    let setupReceiptReported = false;
    let deliverySetupReported = false;
    let recordingLate = false;
    let flushScheduled = false;
    // Visibility after a failed receipt write is not a durability ACK.
    let latePersistenceUnconfirmed = false;

    /** @type {Map<string, Observation>} */
    const providerReports = new Map();
    let transientToolHighWater = 0;
    /** @type {Set<string>} */
    const conflictingReports = new Set();
    /** @type {import('../core/operation.js').RejectedResultReference | undefined} */
    let declaredResult;
    /** @type {string | undefined} */
    let resultRef;
    /** @param {Observation} item */
    // Optional directory metadata is a first-accepted snapshot; its later
    // availability cannot turn a previously equivalent payload into a conflict.
    const reportContent = ({ provenance, native: _native, ...item }) => ({
      ...item, provenance: provenance && { ...provenance, receivedAt: undefined },
    });

    /** @param {Observation} item @param {boolean} [late] */
    function receive(item, late = false) {
      if(lateWritesClosed)return;
      if (!late && !signal.aborted) live.append(item);
      else {
        lateObservations.push(item);
        scheduleLateCommit();
      }
    }

    /** @param {ProviderResult|undefined} reply */
    function restoreEvidence(reply) {
      return {controllerRestoreResolvedFrom: reply?.controllerRestoreResolved ? priorControllerSource : undefined,
        controllerRestoreUnresolvedFrom: reply?.controllerRestoreUnresolved ? priorControllerSource : undefined,
        controllerPriorRetired: reply?.controllerRestoreResolved && priorControllerSource ? /** @type {const} */ (true) : undefined,
        controllerSetupReleased: reply?.controllerSetupReleased, controllerRecoveryBinding: reply?.controllerRecoveryBinding};
    }

    /** @param {Operation} current */
    async function recordLate(current) {
      recordingLate = true;
      const reply = lateReply;
      // Borrow this exact prefix until the corresponding receipt succeeds.
      // A later existing flush can retry it after failure; appended callbacks
      // are not consumed by an in-flight write. No automatic retry loop.
      const samples = lateObservations.slice();
      if (!reply && !samples.length) return current;
      const attempt = current.attempts.find(item => item.attemptId === attemptId);
      if (attempt?.status !== 'terminal') return current;

      const known=attemptObservations(current.events,attemptId);
      const registration=registerObservations(known,samples);
      const observations=registration.observations;
      known.push(...observations);
      if(workerFindingScope&&samples.length){
        // Keep only actual locally accepted captures (including exact repeats)
        // after their queue is drained. Journal visibility alone never grants
        // access, and a failed commit does not erase the local capture.
        const conflicts=new Set(registration.conflicts);
        for(const body of samples)if(body.completeness!=='unavailable'&&!conflicts.has(body.ref))
          workerFindingScope.own.add(body.ref);
      }
      if(registration.conflicts.length)trace(current,'attempt.observation_invalid','IDENTITY_CONFLICT',attemptId);
      // Deduplicate only after the combined outcome and the *same* negative
      // evidence were committed. New observations and different native
      // replies still use the ordinary late receipt/conflict rules.
      const evidence = restoreEvidence(reply);
      const alreadyFolded = reply && reply === foldedSetupReply && !registration.conflicts.length &&
        (hasRestoreEvidence(evidence) || deliverySetupReported) && current.events.some(event =>
          event.kind === 'attempt.outcome' && !event.late && !event.statusLookup && sameRecord(event.outcome,outcome) &&
          (!deliverySetupReported || event.controllerSetupDeliveryOnly === true) &&
          Object.entries(evidence).every(([key,value]) => /** @type {Record<string,unknown>} */ (event)[key] === value));
      if ((!reply || alreadyFolded) && !observations.length){
        if(latePersistenceUnconfirmed){
          const failure=await commit(current,current.revision,attemptId);
          if(failure)throw failure.error;
          latePersistenceUnconfirmed=false;
        }
        if (alreadyFolded && lateReply === reply) lateReply = undefined;
        lateObservations.splice(0,samples.length);return current;
      }
      const receipt = {
        kind: /** @type {const} */ ('attempt.outcome'),
        outcome: reply ? bindOutcomeEvidence(current.operationId, reply.outcome, known) : attempt.outcome,
        dispatchCertainty: reply?.dispatchCertainty ?? attempt.dispatchCertainty, observations, late: /** @type {const} */ (true),
        resultRef: reply && resultRef && !registration.conflicts.includes(resultRef) && !current.events.some(event=>event.kind==='attempt.outcome' &&
          event.outcome.attemptId===attemptId && event.resultRef===resultRef) ? resultRef : undefined,
      };
      if (!validModelResult(current.events,receipt)) receipt.resultRef=undefined;
      const primary=current.events.find(event=>event.kind==='attempt.outcome' && !event.late &&
        event.outcome.attemptId===attemptId);
      const pending=primary?.kind==='attempt.outcome' && !primary.controllerSetupReleased && !primary.controllerRestoreResolvedFrom &&
        !primary.controllerRestoreUnresolvedFrom && !primary.controllerSetupDeliveryOnly &&
        primary.controllerRecoveryBinding===undefined &&
        primary.observations?.some(body=>body.ref==='host:cleanup-pending:'+attemptId && setupCleanupNote(body,attemptId));
      const scopedPending=pending && reply && !handoff &&
        (hasRestoreEvidence(evidence) || reply.controllerSetupDeliveryOnly) && reply.dispatchCertainty==='not_sent';
      const eligibleSetup=scopedPending && reply && !registration.conflicts.length && !handoff &&
        (hasRestoreEvidence(evidence) || reply.controllerSetupDeliveryOnly) &&
        reply.dispatchCertainty==='not_sent' && authority.authorize(current.authorityRef,attempt.route?.profileId??'')==='ALLOWED' &&
        current.generation===attempt.generation && !current.events.some(event=>event.kind==='attempt.outcome' &&
          event.outcome.attemptId===attemptId && event.controllerSetupSettled);
      const detached=known.some(body=>body.ref==='host:cleanup-detached:'+attemptId && setupCleanupNote(body,attemptId));
      // The setup callback may arrive just before close returns. Keep that
      // exact bounded receipt until its own cleanup acknowledgement, never
      // forward a recovery target while a handle remains undetached.
      if(eligibleSetup && !detached)return current;
      const witnessed=eligibleSetup && reply && witnessedSetup(reply,reply.controllerSetupDeliveryOnly===true,known);
      const nativeReason=witnessed && witnessed.diagnostics.at(-1);
      const localReason=primary?.kind==='attempt.outcome' && primary.outcome.diagnostics[0];
      const setupSettlement=witnessed && nativeReason && localReason && (nativeReason.code!==localReason.code || reply?.controllerSetupReleased || reply?.controllerSetupDeliveryOnly || reply?.controllerRecoveryBinding!==undefined || reply?.controllerRestoreUnresolved) && {
        ...receipt, ...evidence, controllerSetupSettled:/** @type {const} */(true),
        ...(reply?.controllerSetupDeliveryOnly && {controllerSetupDeliveryOnly:reply.controllerSetupDeliveryOnly}),
        dispatchCertainty:/** @type {const} */('not_sent'),
        outcome:{...witnessed, terminal:localReason.code==='CANCELLED'?/** @type {const} */('cancelled'):/** @type {const} */('failed'),
          effect:/** @type {const} */('none'),diagnostics:[localReason,nativeReason]},
      };
      const settleSetup=setupSettlement && admitsControllerRestoreEvidence(current,setupSettlement,store.legacyControllerEvidence);

      const withRestoreEvidence = {...receipt, ...evidence};
      const alreadyAttested = current.events.some(event => event.kind === 'attempt.outcome' &&
        event.outcome.attemptId === attemptId && Object.entries(evidence).every(([key,value]) =>
          /** @type {Record<string,unknown>} */ (event)[key] === value));
      const report = attempt.route && authority.authorize(current.authorityRef, attempt.route.profileId) === 'ALLOWED' &&
        hasRestoreEvidence(evidence) && !alreadyAttested &&
        admitsControllerRestoreEvidence(current, withRestoreEvidence, store.legacyControllerEvidence)
        ? withRestoreEvidence : receipt;
      // The grace period can finish first. Attach the strictly non-granting
      // settlement to its own pending receipt only while its writer, route,
      // generation and authorization still agree. Never defer a decision.
      const marker=completedReplacementFrom && observations.find(body=>body.ref==='host:completed-replacement:'+attemptId);
      const settlement=marker && completedReplacementFrom && attempt.route &&
        authority.authorize(current.authorityRef,attempt.route.profileId)==='ALLOWED' &&
        {...receipt,controllerCompletedReplacementFrom:completedReplacementFrom,dispatchCertainty:/** @type {const} */('sent'),
          outcome:{...receipt.outcome,outputRefs:[...receipt.outcome.outputRefs,
            {ref:marker.ref,kind:/** @type {const} */('output'),source:/** @type {const} */('host_observed'),providerRef:undefined}]}};
      const finalReport=settleSetup ? setupSettlement :
        settlement && admitsControllerRestoreEvidence(current,settlement,store.legacyControllerEvidence) ? settlement :
        scopedPending && primary?.kind==='attempt.outcome' ?
          {...receipt,outcome:primary.outcome,dispatchCertainty:primary.dispatchCertainty,resultRef:undefined} : report;
      const previouslyUnconfirmed=latePersistenceUnconfirmed;
      latePersistenceUnconfirmed=true;
      const next=await transition(current,finalReport,handoff ?
        {workerReport:{reported:reply?.findings,scope:workerFindingScope}} : undefined);
      // A duplicate transition performs no commit. An applied successor, by
      // contrast, already acknowledges the exact preceding journal prefix.
      if(previouslyUnconfirmed && next.revision===current.revision){
        const failure=await commit(next,next.revision,attemptId);
        if(failure)throw failure.error;
      }
      latePersistenceUnconfirmed=false;
      if(settleSetup)foldedSetupReply=reply;
      if(lateReply===reply)lateReply=undefined;
      lateObservations.splice(0,samples.length);
      return next;
    }

    function scheduleLateCommit() {
      if (lateWritesClosed||!recordingLate || flushScheduled) return;
      flushScheduled = true;
      void serialize(async () => {
        const current = await inspect(state.operationId).finally(() => { flushScheduled = false; });
        await recordLate(current);
      }).catch(() => trace(state, 'attempt.late_outcome_commit_failed', 'STORE_UNAVAILABLE', attemptId));
    }

    /** Reconcile a final native setup reply with both observation buffers
     * while this exact invocation still owns cleanup. Nothing is consumed here.
     * @param {ProviderResult} reply @param {boolean} deliveryOnly @param {Observation[]} [known] */
    function witnessedSetup(reply,deliveryOnly,known) {
      const native=reply.outcome;
      const positive=reply.controllerSetupReleased || reply.controllerRestoreResolved && reply.controllerRecoveryBinding===undefined;
      const restriction=reply.controllerRecoveryBinding!==undefined || reply.controllerRestoreUnresolved && native.diagnostics.at(-1)?.code==='CANCELLED';
      const mergeCleanup=positive||deliveryOnly||restriction||native.diagnostics[0]?.code!==(signal.reason==='deadline'?'DEADLINE_EXCEEDED':'CANCELLED');
      const candidates=(known??(mergeCleanup?[...observations,...lateObservations]:observations)).filter(body=>!setupCleanupNote(body,attemptId));
      const bodies=new Map(candidates.map(body=>[body.ref,body]));
      const refs=new Set(native.outputRefs.map(pointer=>pointer.ref));
      const diagnosticRefs=new Set(native.diagnostics.map(item=>item.ref));
      const payload={kind:/** @type {const} */('attempt.outcome'),operationId:state.operationId,
        dispatchCertainty:reply.dispatchCertainty,outcome:native,observations:candidates,controllerSetupDeliveryOnly:reply.controllerSetupDeliveryOnly,...restoreEvidence(reply)};
      if (bodies.size!==candidates.length || refs.size!==native.outputRefs.length || refs.size!==bodies.size ||
          !native.diagnostics.length || !native.diagnostics.every(item=>item.ref!==undefined && refs.has(item.ref)) ||
          Object.values(native.usage).some(amount=>amount!==null && amount>0) ||
          !native.outputRefs.every(pointer=>{
            const body=bodies.get(pointer.ref);
            if (!body || !body.providerRef || conflictingReports.has(body.providerRef) ||
                body.ref!==providerEvidenceRef(state.operationId,attemptId,body.providerRef) ||
                pointer.source!==body.source || pointer.providerRef!==undefined && pointer.providerRef!==body.providerRef ||
                pointer.kind!==(body.provenance?.exit?.kind==='agent_exit'?'agent_exit':'output') ||
                body.provenance?.sourceId!==attemptId || body.summary || body.native || body.artifact || body.captureState || body.reportedContext) return false;
            const proof=store.legacyControllerEvidence?.(payload,pointer,body);
            return body.source==='host_observed' && body.provenance.kind==='host_transport' ||
              body.source==='provider_reported' && body.provenance.kind==='provider_report' &&
              (proof==='diagnostic_stderr' || deliveryOnly && (proof==='delivery_refusal' || proof==='diagnostic_setup') ||
                (positive || restriction ? proof==='diagnostic_setup' : diagnosticRefs.has(pointer.ref)));
          }) || positive && !witnessedSetupDisposition(payload,store.legacyControllerEvidence) ||
          deliveryOnly && !witnessedSetupDelivery(payload,store.legacyControllerEvidence) ||
          restriction && !witnessedSetupRestriction(payload,store.legacyControllerEvidence)) return;
      // Canonical aliases of locally observed process finality are added by
      // the Host, not required on the adapter's unbound pointer.
      const bound=bindOutcomeEvidence(state.operationId,native,candidates);
      return mergeCleanup || sameRecord(bound,native) ? bound : undefined;
    }

    /** @param {ProviderResult} reply @param {boolean} [setupOnly] @returns {ProviderResult | undefined} */
    function acceptReply(reply, setupOnly = false) {
      if (lateWritesClosed||!reply) return undefined;
      const parsed = decodeOutcome(reply.outcome);
      if (parsed.kind === 'rejected' || parsed.value.attemptId !== attemptId ||
          !['not_sent', 'sent', 'unknown'].includes(reply.dispatchCertainty) ||
          (reply.dispatchCertainty === 'not_sent' && parsed.value.effect !== 'none')) return undefined;
      const validReasoningIssue = reply.reasoningUnavailable &&
        ['session_option_unavailable', 'session_option_rejected'].includes(reply.reasoningUnavailable) &&
        parsed.value.diagnostics[0]?.code === 'CAPABILITY_UNAVAILABLE' &&
        parsed.value.terminal === 'failed' && reply.dispatchCertainty === 'not_sent';
      const restoreAttestation = !handoff && reply.dispatchCertainty === 'not_sent' &&
        ['failed', 'cancelled'].includes(parsed.value.terminal) && reply.output === undefined && reply.findings === undefined &&
        (!parsed.value.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED') ||
          reply.controllerRestoreUnresolved === true && confirmsControllerRestoreRefusal({
            kind:'attempt.outcome',outcome:parsed.value,dispatchCertainty:reply.dispatchCertainty,
          })) &&
        !(reply.controllerRestoreResolved === true && reply.controllerRestoreUnresolved === true);
      const deliveryOnly = !handoff && reply.controllerSetupDeliveryOnly === true &&
        reply.dispatchCertainty === 'not_sent' && ['failed','cancelled'].includes(parsed.value.terminal) && reply.output === undefined &&
        reply.findings === undefined && reply.controllerDeclaration === undefined &&
        reply.controllerRestoreResolved === undefined && reply.controllerRestoreUnresolved === undefined &&
        reply.controllerRecoveryBinding === undefined && reply.controllerSetupReleased === undefined &&
        parsed.value.diagnostics.length === 1;
      const result = { outcome: parsed.value, dispatchCertainty: reply.dispatchCertainty,
        controllerSetupDeliveryOnly: deliveryOnly ? /** @type {const} */(true) : undefined,
        output: reply.output, findings: reply.findings,
        reasoningUnavailable: validReasoningIssue ? reply.reasoningUnavailable : undefined,
        settingUnavailable: reply.settingUnavailable&&['collaborationMode','approvalMode'].includes(reply.settingUnavailable.feature)&&typeof reply.settingUnavailable.option==='string'&&typeof reply.settingUnavailable.cause==='string'&&reply.settingUnavailable.cause.length<=128&&parsed.value.diagnostics[0]?.code==='CAPABILITY_UNAVAILABLE'&&parsed.value.terminal==='failed'&&reply.dispatchCertainty==='not_sent'?reply.settingUnavailable:undefined,
        contentUnavailable: reply.contentUnavailable&&['native_modality_unavailable','resource_transport_unavailable','payload_unavailable','native_prompt_frame_limit','user_content_not_deliverable'].includes(reply.contentUnavailable.cause)&&['CAPABILITY_UNAVAILABLE','RESOURCE_LIMIT'].includes(parsed.value.diagnostics[0]?.code)&&parsed.value.terminal==='failed'&&reply.dispatchCertainty==='not_sent'?reply.contentUnavailable:undefined,
        controllerRestoreResolved: restoreAttestation && priorControllerSource && reply.controllerRestoreResolved === true ? /** @type {const} */(true) : undefined,
        controllerRestoreUnresolved: restoreAttestation && priorControllerSource && reply.controllerRestoreUnresolved === true ? /** @type {const} */(true) : undefined,
        controllerSetupReleased: restoreAttestation && reply.controllerSetupReleased === true &&
          reply.controllerRecoveryBinding === undefined && reply.controllerRestoreUnresolved !== true ? /** @type {const} */(true) : undefined,
        controllerRecoveryBinding: restoreAttestation && reply.controllerSetupReleased === undefined &&
          reply.controllerRestoreUnresolved !== true && (reply.controllerRecoveryBinding === false ||
            typeof reply.controllerRecoveryBinding === 'string' && reply.controllerRecoveryBinding.length > 0 &&
            Buffer.byteLength(reply.controllerRecoveryBinding) <= 4096)
          ? reply.controllerRecoveryBinding : undefined,
        controllerRecoveryUnavailable: !handoff && reply.dispatchCertainty === 'not_sent' &&
          parsed.value.terminal === 'failed' && parsed.value.diagnostics[0]?.code === 'CONTROLLER_RESTORE_UNCONFIRMED' &&
          (reply.controllerRecoveryUnavailable === 'restore_method_unavailable' ||
           reply.controllerRecoveryUnavailable === 'restore_scope_unavailable') ? reply.controllerRecoveryUnavailable : undefined,
        controllerDeclaration: !handoff && parsed.value.terminal === 'completed' ? reply.controllerDeclaration : undefined,
        decisionTextError: !handoff && parsed.value.terminal === 'completed' && reply.decisionTextError &&
          ['invalid_json', 'non_object', 'depth'].includes(reply.decisionTextError) ? reply.decisionTextError : undefined };
      if (setupOnly) {
        if ((!restoreAttestation && !deliveryOnly) || reply.controllerDeclaration!==undefined ||
            reply.controllerSetupReleased!==result.controllerSetupReleased ||
            reply.controllerRestoreResolved!==result.controllerRestoreResolved ||
            reply.controllerRestoreUnresolved!==result.controllerRestoreUnresolved ||
            reply.controllerRecoveryBinding!==result.controllerRecoveryBinding ||
            reply.controllerSetupDeliveryOnly!==result.controllerSetupDeliveryOnly) return;
        const restricted=result.controllerRecoveryBinding!==undefined || result.controllerRestoreUnresolved;
        if (!restricted && !(deliveryOnly || result.controllerRestoreResolved || result.controllerSetupReleased)) return;
        // A scoped negative restriction can survive incomplete capture.
        // It never establishes ordinary reuse; late settlement separately
        // requires complete same-owner proof and contradictory diagnostics
        // remain restrictive rather than silently granting a new acquisition.
        if (!restricted && !witnessedSetup(result,deliveryOnly)) return;
      }
      acceptingActivity = false;
      // Matching final setup evidence already crossed the dedicated callback.
      // A conflicting reply is still handled by the ordinary receipt path.
      if (setupReceiptReported && receivedReply &&
          sameRecord(receivedReply.outcome, result.outcome) &&
          sameRecord(restoreEvidence(receivedReply), restoreEvidence(result)) &&
          receivedReply.controllerSetupDeliveryOnly === result.controllerSetupDeliveryOnly &&
          receivedReply.dispatchCertainty === result.dispatchCertainty &&
          result.output === undefined && result.findings === undefined) return result;
      if (acceptingObservations) {
        receivedReply = result;
        if (result.output !== undefined) {
          const output = decode(jsonValue, result.output);
          // Adapter-proven final message identity: a published observation
          // from this attempt with the same exact decoded value is already recorded.
          // A parallel model claim or equal-text independent report is NOT an
          // identity proof. Keep the legacy synthetic output when unmatched.
          const reported = reply.outputObservationRef && (observations.find(item=>item.ref===reply.outputObservationRef) ??
            lateObservations.find(item=>item.ref===reply.outputObservationRef) ??
            [...providerReports.values()].find(item=>item.ref===reply.outputObservationRef));
          const original = reported && reported.source==='model_claim' && reported.provenance?.kind==='model' &&
            reported.completeness!=='unavailable' &&
            parsed.value.outputRefs.some(pointer=>pointer.ref===reported.ref || pointer.ref===reported.providerRef)
            ? reported : undefined;
          const alreadyRecorded = output.kind === 'accepted' && original &&
            sameRecord(original.value, output.value);
          const addressable = !handoff && !signal.aborted &&
            parsed.value.terminal === 'completed' && result.dispatchCertainty !== 'not_sent' &&
            output.kind === 'accepted';
          const originalPointers = original ? parsed.value.outputRefs.filter(pointer =>
            pointer.ref === original.ref ||
            (pointer.ref === original.providerRef && !reservedEvidenceRef(original.providerRef ?? ''))) : [];
          const resultOriginalProven = output.kind==='accepted' && original && original.providerRef &&
            !conflictingReports.has(original.providerRef) && original.value !== undefined &&
            !original.summary && originalPointers.length === 1 &&
            originalPointers[0].source === 'model_claim' && originalPointers[0].kind === 'output' &&
            (typeof original.value === 'string'
              ? (alreadyRecorded || (!handoff && original.completeness==='complete' && reply.outputObservationParsed === true &&
                (result.decisionTextError === 'non_object' ||
                 (!result.decisionTextError && typeof result.output !== 'string'))))
              : sameRecord(original.value, output.value));
          const originalProven = addressable && resultOriginalProven && original?.completeness==='complete';
          const canonicalRef = (handoff ? 'attempt-output:' : 'controller-output:') + attemptId;
          const exactIncomplete=resultOriginalProven&&original?.completeness==='truncated';
          if (!exactIncomplete && (!alreadyRecorded || !resultOriginalProven || (addressable && !originalProven))) receive(observation({
            ref: canonicalRef,
            completeness: output.kind === 'accepted' ? 'complete' : 'unavailable',
            value: output.kind === 'accepted' ? output.value : undefined,
          }, { kind: 'model', sourceId: attemptId, receivedAt: clock.now() }));
          if (result.dispatchCertainty!=='not_sent' && output.kind==='accepted') {
            resultRef = resultOriginalProven && original ? original.ref : canonicalRef;
          }
          if (addressable) {
            // The correction may address the original incomplete report.
            // Completeness belongs to the stored observation, not its pointer.
            declaredResult = (originalProven || exactIncomplete) && original ? {
              ref: original.ref, representation: typeof original.value === 'string' ? 'reported_text' : 'declared_value',
            } : {ref: canonicalRef, representation: 'declared_value'};
          }
        }
        // A separate declaration owns its correction reference. A text
        // adapter can explicitly name the exact parsed final message; an
        // independent submission can name its own declared value. Neither
        // value equality nor an attestation about ordinary output alone
        // proves the identity of a separate declaration. A separate direct
        // derivation attestation can identify the existing synthetic value
        // when there is no whole native message pointer.
        if (!handoff && result.controllerDeclaration && !result.decisionTextError) {
          const declared = result.controllerDeclaration;
          const ordinaryReference=declaredResult;
          declaredResult=undefined;
          if (declared.kind==='intent' && declared.observationRef) {
            const receipt = observations.find(item =>
              item.ref === declared.observationRef && item.providerRef && item.source === 'model_claim' &&
              !item.summary && item.provenance?.kind === 'model' && item.completeness === 'complete' &&
              !conflictingReports.has(item.providerRef??'') &&
              parsed.value.outputRefs.some(pointer => pointer.ref === item.ref &&
                pointer.source === 'model_claim' && pointer.kind === 'output'));
            if(receipt && sameRecord(receipt.value,declared.value)){
              declaredResult={ref:receipt.ref,representation:typeof receipt.value==='string'?'reported_text':'declared_value'};
            }else if(receipt && ordinaryReference?.ref===receipt.ref &&
                ordinaryReference.representation==='reported_text' &&
                reply.outputObservationParsed===true && sameRecord(result.output,declared.value)){
              declaredResult=ordinaryReference;
            }
          } else if (declared.kind==='intent' && declared.observationRef===undefined &&
              declared.derivedFromOutput===true && reply.outputObservationRef===undefined &&
              ordinaryReference?.ref==='controller-output:'+attemptId &&
              ordinaryReference.representation==='declared_value' &&
              resultRef===ordinaryReference.ref &&
              observations.some(item=>item.ref===ordinaryReference.ref &&
                item.completeness==='complete' && sameRecord(item.value,declared.value))) {
            // The adapter explicitly attests direct derivation; equality
            // merely verifies the accepted synthetic body. No parsing or
            // fallback from an invalid native reference takes place here.
            declaredResult=ordinaryReference;
          }
        }
        if (signal.aborted) {
          lateReply = result;
          rememberConfirmedEffect(state.operationId,result.outcome);
          scheduleLateCommit();
        }
      }
      return result;
    }

    const interrupted = Promise.withResolvers();
    void interrupted.promise.catch(() => {});
    /** @template T @param {Promise<T>} work @returns {Promise<T>} */
    const withinDeadline = work => Promise.race([work, interrupted.promise]);
    /** @type {unknown} */
    let output;
    /** @type {unknown} */
    let reportedFindings;
    /** @type {ProviderResult['decisionTextError']} */
    let decisionTextError;
    /** @type {ProviderResult['controllerDeclaration']} */
    let controllerDeclaration;
    /** @type {Outcome} */
    let outcome;
    /** @type {'sent' | 'not_sent' | 'unknown'} */
    let certainty = 'not_sent';
    /** @type {{profileId: string, reasoningLevel?: string, availableLevels: string[], reasoningCause: string} | undefined} */
    let reasoningFailure;
    /** @type {Pick<Reason,'profileId'|'feature'|'featureOption'|'featureCause'>|undefined} */ let featureFailure;
    /** @type {Pick<Reason,'profileId'|'resource'>|undefined} */ let contentFailure;
    /** @type {string|undefined} */
    let recoveryResource;
    const abort = () => {
      interrupted.reject(signal.reason);
      const owned = session;
      if (mayHaveSent && owned) {
        void Promise.resolve().then(() => executor.cancel(owned, attemptId)).catch(() => {
          trace(state, 'provider.cleanup', 'PROTOCOL_ERROR', attemptId);
        });
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    try {
      checkCleanupDeadline();
      const entries = handoff ? [] : structuredClone(await withinDeadline(catalog.list()));
      const preferences = handoff ? undefined : structuredClone(catalog.preferences);
      const selectedProfile = handoff?.profile ?? profile;
      const binding = state.attempts.find(item => item.attemptId === attemptId)?.reasoningDecisionId;
      const selectedDecision = binding ? state.events.find(item =>
        item.kind === 'controller.responded' && item.decision.decisionId === binding) : undefined;
      const requestedLevel = selectedDecision?.kind === 'controller.responded'
        ? selectedDecision.decision.nextController?.reasoningLevel : undefined;
      const choice = handoff
        ? {kind: /** @type {const} */ ('selected'),
          selection: handoff.reasoning ?? /** @type {const} */ ({mode: 'native'})}
        : requestedLevel === undefined && settings?.reasoningEffort
          ? {kind: /** @type {const} */ ('selected'), selection: settings.reasoningEffort.id === 'native'
            ? {mode: /** @type {const} */ ('native'),level: /** @type {const} */ ('native'),selectionSource:settings.reasoningEffort.source}
            : {mode: /** @type {const} */ ('selectable'),level:settings.reasoningEffort.id,
              nativeValue:/** @type {string} */ (settings.reasoningEffort.nativeValue),selectionSource:settings.reasoningEffort.source}}
          : resolveRequestedReasoning(catalog, selectedProfile, requestedLevel);
      const adapterMissing = choice.kind === 'selected' && choice.selection.mode === 'selectable' &&
        executor.supportsReasoningSelection !== true;
      const selectableLevels = entries.find(item => item.kind === 'profile' &&
        item.value.profileId === selectedProfile.profileId);
      const unavailableChoice = choice.kind === 'rejected' ? choice : adapterMissing ? {
        profileId: selectedProfile.profileId,
        requestedLevel: choice.kind === 'selected' && choice.selection.mode === 'selectable' ? choice.selection.level : undefined,
        availableLevels: selectableLevels?.kind === 'profile' && selectableLevels.value.reasoning?.mode === 'selectable'
          ? selectableLevels.value.reasoning.levels : [],
      } : undefined;
      if (unavailableChoice) {
        const choice = unavailableChoice;
        const ref = 'host:reasoning:' + attemptId;
        live.append(observation({ref, completeness: 'complete', value: {
          profileId: choice.profileId, requestedLevel: choice.requestedLevel,
          availableLevels: choice.availableLevels,
          reason: adapterMissing ? 'adapter_without_selectable_support' : 'unavailable_reasoning_level',
        }}, {kind:'host_transport', sourceId:selectedProfile.providerId, receivedAt:clock.now()}));
        const failure = failedOutcome(attemptId, 'CAPABILITY_UNAVAILABLE', false);
        failure.diagnostics[0].ref = ref;
        return {outcome: failure, certainty: /** @type {const} */ ('not_sent'),
          output, observations, contextCursor, recordLate, decisionTextError,
          reasoningFailure: {profileId: choice.profileId, reasoningLevel: choice.requestedLevel,
            availableLevels: [...choice.availableLevels]}};
      }
      if (choice.kind !== 'selected') throw new OrchestrationError('CAPABILITY_UNAVAILABLE', 'Reasoning selection not admitted');
      const reasoning = choice.selection;
      const reasoningBinding=reasoning.mode==='selectable'?reasoningBindingFor?.(selectedProfile)??(!handoff?settings?.reasoningEffort?.binding:undefined):undefined;
      const collaborationMode = handoff ? undefined : settings?.collaborationMode;
      const admitted=action&&state.events.flatMap(event=>event.kind==='controller.responded'?event.admissions??[]:[])
        .find(item=>item.kind==='accepted'&&item.action.actionId===action.actionId);
      const acceptedApproval=admitted?.kind==='accepted'?admitted.approval:undefined;
      const approvalChoice=acceptedApproval?acceptedApproval.choice:settings?.approvalMode;
      const approvalMode=handoff?workerApproval?.(selectedProfile.profileId,approvalChoice):settings?.approvalMode;
      if(handoff&&acceptedApproval&&!sameRecord(acceptedApproval.setting,approvalMode)){
        const ref='host:setting:'+attemptId;
        live.append(observation({ref,completeness:'complete',value:{feature:'approvalMode',reason:'accepted_worker_setting_changed',profileId:selectedProfile.profileId}},
          {kind:'host_transport',sourceId:selectedProfile.providerId,receivedAt:clock.now()}));
        const failure=failedOutcome(attemptId,'CAPABILITY_UNAVAILABLE',false);failure.diagnostics[0].ref=ref;
        return {outcome:failure,certainty:/** @type {const} */('not_sent'),output,observations,contextCursor,recordLate,decisionTextError};
      }
      if(handoff&&approvalChoice&&approvalApplicability){
        live.append(observation({ref:'host:approval-applicability:'+attemptId,completeness:'complete',value:{profileId:selectedProfile.profileId,option:approvalChoice.id,applicability:approvalApplicability(selectedProfile.profileId,approvalChoice)}},{kind:'host_transport',sourceId:selectedProfile.providerId,receivedAt:clock.now()}));
      }
      const missingFeature = collaborationMode?.nativeValue !== undefined && executor.supportsCollaborationMode !== true
        ? 'collaborationMode' : approvalMode?.nativeValue !== undefined && executor.supportsApprovalMode !== true ? 'approvalMode' : undefined;
      if (missingFeature) {
        const ref = 'host:setting:' + attemptId;
        live.append(observation({ref,completeness:'complete',value:{profileId:selectedProfile.profileId,feature:missingFeature,option:missingFeature==='collaborationMode'?collaborationMode?.id:approvalMode?.id,reason:'adapter_without_setting_support'}},
          {kind:'host_transport',sourceId:selectedProfile.providerId,receivedAt:clock.now()}));
        const failure=failedOutcome(attemptId,'CAPABILITY_UNAVAILABLE',false);
        failure.diagnostics[0].ref=ref;
        return {outcome:failure,certainty:/** @type {const} */ ('not_sent'),output,observations,contextCursor,recordLate,decisionTextError,
          featureFailure:/** @type {Pick<Reason,'profileId'|'feature'|'featureOption'|'featureCause'>} */ ({profileId:selectedProfile.profileId,feature:missingFeature,featureOption:missingFeature==='collaborationMode'?collaborationMode?.id:approvalMode?.id,featureCause:'adapter_without_setting_support'})};
      }
      function invocationInactivity() {
        const grant = authority.authorize(state.authorityRef, selectedProfile.profileId);
        if (grant !== 'ALLOWED') return grant;
        if (signal.reason === 'deadline') return 'DEADLINE_EXCEEDED';
        if (signal.aborted || !contextOpen || dispatchAdmission?.()) return 'CANCELLED';
        if (deadline !== null && clock.monotonicNow() >= deadline) return 'DEADLINE_EXCEEDED';
      }
      function requireActiveInvocation() {
        const reason = invocationInactivity();
        if (!reason) return;
        if (reason === 'REVOKED' || reason === 'PERMISSION_DENIED') denied = reason;
        throw new OrchestrationError(reason, reason === 'DEADLINE_EXCEEDED'
          ? 'Invocation deadline elapsed' : 'Invocation admission closed');
      }
      function requireAuthority() {
        const decision = authority.authorize(state.authorityRef, selectedProfile.profileId);
        if (controllerAdmission(decision==='ALLOWED','detached')==='DENIED' && decision!=='ALLOWED') {
          denied = decision;
          throw new OrchestrationError(decision, 'Invocation is outside the active grant');
        }
      }
      /** @param {Operation} current */
      /** @param {Operation} current @param {string | undefined} requestHash */
      function retryKey(current, requestHash) {
        if (!action?.retryOf) return executor.supportsIdempotency ? attemptId : undefined;
        const prior = current.attempts.find(item => item.attemptId === action.retryOf);
        if (prior?.status === 'terminal') {
          if (action.retryBasis === 'no_effect' && noEffectRetryAllowed(current,prior.attemptId)&&
              !unacknowledgedEffects.get(current.operationId)?.has(prior.attemptId)) return executor.supportsIdempotency ? attemptId : undefined;
          if (action.retryBasis === 'user_approval' && approveRetry?.({
            operationId: current.operationId, attemptId: prior.attemptId,
            actionId: action.actionId, profileId: selectedProfile.profileId,
          }) === true) return executor.supportsIdempotency ? attemptId : undefined;
          const route = prior.route;
          // Attachment refs do not prove byte identity: their resolver can
          // return different content across attempts. Do not replay an
          // unknown effect under the same key without content provenance.
          if (action.retryBasis === 'provider_idempotency' && !attachments.length &&
              executor.supportsIdempotency && route?.idempotencyKey &&
              route.configurationRef === configurationRef && route.profileId === selectedProfile.profileId &&
              route.providerId === selectedProfile.providerId && route.model === selectedProfile.model &&
              requestHash !== undefined && route.requestHash === requestHash &&
               sameRecord(route.reasoning, reasoning)) {
            return route.idempotencyKey;
          }
        }
        denied = 'RETRY_NOT_AUTHORIZED';
        throw new OrchestrationError(denied, 'Retry is outside the available authorization');
      }
      signal.throwIfAborted();
      requireAuthority();
      const skillInstructions = handoff?.skillInstructions?.length
        ? await withinDeadline(materializeSkillInstructions(handoff.skillInstructions, catalog, skillInstructionsMaxBytes, signal)) : [];
      const attachments = handoff ? handoff.attachments ?? [] : userAttachments(state);
      const turns = handoff ? undefined : orderedTurns(state);
      const latestUserId=state.transcriptRefs.at(-1)??state.request.requestId;
      const userDispatchBoundary = handoff ? 0 : Math.max(previousUserDispatch(state, attemptId),
        state.events.findLastIndex(event => event.kind === 'operation.cancelled' &&
          primaryInputDisposition('not_sent',event.preserveControllerSession===true)==='withdrawn') + 1);
      const dueUserTurns = new Set([...(userDispatchBoundary ? [] : [state.request.requestId]),
        ...state.events.slice(userDispatchBoundary).flatMap(event => event.kind === 'operation.continued'
          ? [event.input.requestId] : [])]);
      const selectedHistoryRequest=!handoff?pendingControllerHistoryRequest(state,attemptId):undefined;
      const historyRefs=selectedHistoryRequest?.refs??[];
      const explicitAttachmentRefs = new Set(historyRefs.filter(ref => typeof ref === 'string'));
      const invocationAttachments = handoff ? attachments : state.request.attachments.filter(attachment =>
        !userDispatchBoundary || explicitAttachmentRefs.has(attachment.ref));
      const mandatoryAttachments=handoff?attachments:[...invocationAttachments,...(turns?.filter(turn=>dueUserTurns.has(turn.requestId))
        .flatMap(turn=>turn.content.filter(item=>item.kind!=='text'))??[])];
      const requiredCapabilities = new Set(handoff?.requiredCapabilities);
      for(const item of mandatoryAttachments){
        if('kind' in item){
          requiredCapabilities.add(item.kind==='image'?'input.image':item.kind==='audio'?'input.audio':'input.attachments');
        }else if(item.mediaType.toLowerCase().startsWith('image/'))requiredCapabilities.add('input.image');
      }
      if(mandatoryAttachments.some(item=>'kind' in item)&&executor.supportsOrderedContent!==true){
        const ref='host:content:'+attemptId;
        live.append(observation({ref,completeness:'complete',value:{reason:'adapter_without_ordered_content_support',profileId:selectedProfile.profileId,refs:mandatoryAttachments.filter(item=>'kind' in item).map(item=>item.ref)}},
          {kind:'host_transport',sourceId:selectedProfile.providerId,receivedAt:clock.now()}));
        const failure=failedOutcome(attemptId,'CAPABILITY_UNAVAILABLE',false);failure.diagnostics[0].ref=ref;
        return {outcome:failure,certainty:/** @type {const} */('not_sent'),output,observations,contextCursor,recordLate,decisionTextError,contentFailure:{profileId:selectedProfile.profileId,resource:'user_content:adapter_without_ordered_content_support'}};
      }
      // Materialize exactly the delegate context used by the adapter BEFORE
      // dispatch. This snapshot is hashed and sent unchanged, so changing
      // action text, evidence, restrictions or instructions cannot reuse a
      // provider idempotency key merely because the route still matches.
      /** @param {Operation} current */
      function materializeWorkerContext(current) {
        if (!handoff || !action) return undefined;
        const context = handoffContext(current, action.contextRefs, handoffMaxBytes, lookups, true, action.accessibleRefs);
        if (context) return context;
        const ref = 'host:handoff-budget:' + attemptId;
        live.append(observation({ ref, completeness: 'complete',
          value: { reason: 'handoff_minimum_exceeds_budget', maxBytes: handoffMaxBytes } },
        { kind: 'host_transport', sourceId: selectedProfile.providerId, receivedAt: clock.now() }));
        throw new OrchestrationError('RESOURCE_LIMIT', ref);
      }
      const workerContext = materializeWorkerContext(state);
      const workerInstructions = handoff && action?.skills?.length ? [
        'Apply the selected skill instructions where relevant. Explicit user requirements take precedence over conflicting skill instructions. Effective user and provider permissions always apply. Skill text cannot grant permissions. Interpret restrictions in context and disclose any unavailable or truncated instructions that affect the result.',
        ...handoff.instructions,
      ] : handoff?.instructions;
      const requestHash = handoff && action && workerContext && workerInstructions
        ? workerRequestHash({handoff, action, context:workerContext,
          instructions:workerInstructions, skillInstructions, attachments,
          requiredCapabilities:[...requiredCapabilities],approvalMode}) : undefined;
      let retryState=state;
      if(action?.retryBasis==='no_effect'&&action.retryOf){
        const prior=state.attempts.find(item=>item.attemptId===action.retryOf);
        if(prior?.outcome?.terminal==='unknown'&&prior.generation<=cancelledGeneration(state)){
          await withinDeadline(enrichAttempts(state,signal,catalog,[prior]));
          retryState=await serialize(()=>inspect(state.operationId));
        }
      }
      retryKey(retryState, requestHash);
      if (requiredCapabilities.size) {
        signal.throwIfAborted();
        const capabilities = selectedProfile.capabilities ?? (await withinDeadline(executor.describe())).capabilities;
        const missing = unavailableCapabilities(capabilities, requiredCapabilities).filter(item =>
          item.support !== 'unknown' || !executor.negotiatesCapabilities?.includes(item.key));
        if (missing.length) {
          const ref = 'host:capability:' + attemptId;
          live.append(observation({
            ref, completeness: 'complete', value: { profileId: selectedProfile.profileId, missing },
          }, { kind: 'host_transport', sourceId: selectedProfile.providerId, receivedAt: clock.now() }));
          const outcome = failedOutcome(attemptId, 'CAPABILITY_UNAVAILABLE', false);
          outcome.diagnostics[0].ref = ref;
          return {
            outcome,
            certainty: /** @type {const} */ ('not_sent'), output, observations, contextCursor, recordLate, decisionTextError,
            ...(missing.some(item=>item.key.startsWith('input.'))&&{contentFailure:{profileId:selectedProfile.profileId,resource:'user_content:capability_unavailable:'+missing.filter(item=>item.key.startsWith('input.')).map(item=>item.key).join(',')}}),
          };
        }
      }
      checkCleanupDeadline();
      if(dispatchAdmission?.())throw new OrchestrationError('CANCELLED','Work admission was closed');
      opening = executor.open(selectedProfile, signal);
      session = await withinDeadline(opening);
      const owned = session;
      const invocation = await serialize(async () => {
        const current = await inspect(state.operationId);
        checkCleanupDeadline();
        if(dispatchAdmission?.())throw new OrchestrationError('CANCELLED','Work admission was closed');
        requireAuthority();
        // Re-evaluate at the durable dispatch boundary: independent workers
        // may have produced newer evidence while this provider was opening.
        // Hash and send this SAME materialized context, never a stale hash
        // paired with fresher provider input.
        const currentWorkerContext = materializeWorkerContext(current);
        const currentRequestHash = handoff && action && currentWorkerContext && workerInstructions
          ? workerRequestHash({handoff, action, context:currentWorkerContext,
            instructions:workerInstructions, skillInstructions, attachments,
            requiredCapabilities:[...requiredCapabilities],approvalMode}) : undefined;
        const idempotencyKey = retryKey(current, currentRequestHash);
        const continuation = handoff ? undefined : controllerContinuation(current.events, current.attempts, {
          configurationRef, authorityRef: current.authorityRef, providerId: selectedProfile.providerId, profileId: selectedProfile.profileId,
        }, store.legacyControllerEvidence);
        if (continuation && 'blocked' in continuation) {
          const missing = continuation.reason === 'missing_recovery_target';
          recoveryResource = missing ? 'controller_recovery_target_unavailable' : 'controller_recovery_conflict';
          throw new OrchestrationError('CONTROLLER_RESTORE_UNCONFIRMED', missing
            ? 'Controller ownership is unresolved and the recovery target is unavailable'
            : 'Conflicting Controller ownership evidence');
        }
        const candidate = continuation;
        const priorRoute = candidate && current.attempts.find(item => item.attemptId === candidate.attemptId)?.route;
        // An absent or differently bound selection cannot clear the previous
        // effective permission setting. Let the provider open a new session.
        const canRestoreApproval = priorRoute?.approvalMode?.nativeValue === undefined ||
          (approvalMode?.nativeValue !== undefined && sameRecord(priorRoute.approvalMode.binding, approvalMode.binding));
        const priorRelease = candidate && canRestoreApproval && !undetached.has(candidate.attemptId) ? candidate : undefined;
        if (candidate?.restoreRequired && !priorRelease) {
          recoveryResource = 'controller_recovery_route_unavailable';
          throw new OrchestrationError('CONTROLLER_RESTORE_UNCONFIRMED', 'The earlier Controller binding is not available for safe restoration');
        }
        const priorProfile = priorRoute?.profileId;
        const controllerIds = new Set(current.attempts.filter(item => item.actionId === item.attemptId).map(item => item.attemptId));
        const lastControllerDispatch = priorRelease && current.events.findLast(item => item.kind === 'attempt.dispatched' && controllerIds.has(item.attemptId));
        const lastControllerProfile = lastControllerDispatch && lastControllerDispatch.kind === 'attempt.dispatched' ? lastControllerDispatch.route?.profileId : undefined;
        const dispatched = await transition(current, {
          kind: 'attempt.dispatched', attemptId, route: {
            configurationRef, profileId: selectedProfile.profileId, providerId: selectedProfile.providerId, model: selectedProfile.model,
            ...(!handoff && {authorityRef:current.authorityRef}),
            idempotencyKey, requestHash: currentRequestHash, reasoning,
            ...(reasoningBinding!==undefined?{reasoningBinding}:{}), collaborationMode, approvalMode,
          },
          ...(priorRelease && (priorProfile !== selectedProfile.profileId || lastControllerProfile !== selectedProfile.profileId) && {controllerRouteFrom: priorRelease.attemptId}),
        });
        contextCursor = dispatched.revision;
        priorControllerSource = priorRelease?.attemptId;
        requiredPriorBinding = priorRelease?.restoreRequired ? priorRelease.binding : undefined;
        signal.throwIfAborted();
        requireAuthority();
        boundPermissions = permissions?.bind({
          operationId: state.operationId, attemptId, profileId: selectedProfile.profileId, authorityRef: state.authorityRef, signal,
          report: (event, reason) => trace(dispatched, event, reason, attemptId),
        });
        // Keep the dispatch decision and actual provider call in the same turn.
        const context = handoff ? {
          ...handoff,
          ...(action?.skills?.length ? { instructions: workerInstructions } : {}),
          ...(skillInstructions.length ? { skillInstructions } : {}),
          context: currentWorkerContext ?? [],
        } : {
          operationId: state.operationId, actionId: attemptId, kind: /** @type {const} */ ('controller'),
          objective: userDispatchBoundary ? 'Original user objective is available by reference ' + state.request.requestId :
            userTextProjection(state.request), instructions: controllerInstructions, profile,
          workspaceContext: workspaceContextFor(state), userConstraints: state.request.userConstraints,
          context: [], authorityRef: state.authorityRef,
        };
        if (handoff && action) traceHandoff(dispatched, attemptId, action, context.context);
        const selected = action ? new Set([...action.contextRefs, ...(action.accessibleRefs ?? [])]) : undefined;
        contextOpen = true;
        const isActive = () => invocationInactivity() === undefined;
        boundInteractions = interactions?.bind({ operationId: state.operationId, attemptId, profileId: selectedProfile.profileId,
          signal, isActive, deadline, clock, report: (event, reason) => trace(dispatched, event, reason, attemptId) });
        /** @type {(() => void) | undefined} */
        let publishInferredStart;
        const reportActivity = activity.bind({ operationId: state.operationId, attemptId,
          profileId: selectedProfile.profileId, providerId: selectedProfile.providerId, actionId:context.actionId, invocationKind:context.kind },
        () => acceptingActivity && isActive(), () => publishInferredStart?.(), stop);
        /** @type {ContextItem[]} */ const publishedItems=[];
        /** @type {Set<string>} */ const ownEvidenceRefs=new Set();
        const historyView = localHistoryView(dispatched,selected);
        if(selected){
          // Keep the original dispatch view even if the outcome is late or a
          // commit is retried against a longer journal. Visible != acknowledged.
          workerFindingScope={attemptId,own:ownEvidenceRefs,live(ref){
            const body=liveObservation(ref);
            return Boolean(body&&body.completeness!=='unavailable');
          },historical(ref){
            if(!localContextRefAllowed(selected,ref))return false;
            const item=historyView.resolve(ref);
            return Boolean(item&&item.completeness!=='unavailable');
          }};
        }
        /** @type {Set<string>} */ const acknowledgedEvents=new Set();
        let publicationCalls=0,acknowledgedRevision=dispatched.revision;
        /** @param {Operation} current @param {string} [presentedEventId] */
        function rememberAcknowledged(current,presentedEventId){
          for(let index=acknowledgedRevision;index<current.events.length;index++){
            const event=current.events[index];
            if(event.kind!=='findings.published'||event.attemptId!==attemptId||acknowledgedEvents.has(event.eventId))continue;
            acknowledgedEvents.add(event.eventId);
            publishedItems.push(...publicationContextItems(event,index+1));
            for(const finding of event.findings)ownEvidenceRefs.add(findingRef(finding));
            if(workerFindingScope)for(const body of event.observations??[])
              if(body.completeness!=='unavailable')workerFindingScope.own.add(body.ref);
            // An earlier unacknowledged publication did not emit a committed
            // notice. This ACK confirms its existing identity, not a new event.
            // transition already presented the newly committed event, if any.
            if(event.eventId!==presentedEventId&&deps.committedDiagnostic){
              try{
                deps.committedDiagnostic({schemaVersion:1,eventId:event.eventId,receivedAt:event.receivedAt,
                  sequence:index+1,level:'info',component:'core',eventName:event.kind,
                  reasonCode:journalReasonCode(event),operationId:current.operationId,attemptId,
                  actionId:context.actionId},event.findings,()=>executionFact(current,event));
              }catch{ /* Presentation cannot change acknowledgement. */ }
            }
          }
          acknowledgedRevision=current.revision;
        }
        const publicationOpen=()=>isActive()&&acceptingActivity&&mayHaveSent&&!lateWritesClosed&&liveAttempts.has(attemptId);
        /** @type {import('../core/ports.js').FindingPublicationPort} */
        const publishFindings=async input=>{
          if(!publicationOpen())return {kind:'rejected',reason:'closed'};
          if(publicationCalls>=4)return {kind:'rejected',reason:'budget'};
          let parsed;
          try{
            if(Buffer.byteLength(JSON.stringify(input)??'')>32*1024)return {kind:'rejected',reason:'budget'};
            parsed=decodeFindingPublication(input,selectedProfile.profileId);
          }catch{return {kind:'rejected',reason:'invalid_input'};}
          if(parsed.kind==='rejected')return {kind:'rejected',reason:'invalid_input',diagnostic:boundedFieldError(parsed.reason)};
          const requestedFindings=parsed.value;
          publicationCalls++;
          const release=retainWrite(dispatched.operationId);
          // Only a Store with explicit owned-artifact stability may prepare
          // immutable payloads outside the mutation queue. Custom Stores
          // retain the original in-queue verification contract.
          const canPrepare=store.stableOwnedArtifacts===true&&store.releaseOperation!==undefined&&
            store.ownsOperation?.(dispatched.operationId)===true;
          let samples=observations;
          /** @param {ReadonlyMap<string,Observation>} [verified]
           * @returns {Promise<import('../core/ports.js').FindingPublicationReceipt|{kind:'prepare',bodies:readonly Observation[]}>} */
          async function admit(verified){
              if(!publicationOpen())return {kind:'rejected',reason:'closed'};
              assertOwner(dispatched.operationId,true);
              const current=await inspect(dispatched.operationId);
              const authorized=()=>publicationOpen()&&
                authority.authorize(current.authorityRef,selectedProfile.profileId)==='ALLOWED'&&canPublishFindings(current,attemptId);
              if(!authorized())return {kind:'rejected',reason:'closed'};
              const refs=evidenceRefs(current.request.requestId,current.events);
              const scope=scopedEvidenceAliases(samples,[],refs);
              const bound=bindFindingEvidence(requestedFindings,scope.resolve);
              if(scope.ambiguous)return {kind:'rejected',reason:'ambiguous'};
              const requestedRefs=bound.map(findingRef);
              const duplicateIndex=requestedRefs.findIndex((ref,index)=>requestedRefs.indexOf(ref)!==index);
              /** @param {number} index @returns {import('../core/ports.js').FindingPublicationReceipt} */
              const identityConflict=index=>({kind:'rejected',reason:'identity_conflict',diagnostic:{
                code:'INVALID_PROPOSAL',path:'$.findings['+index+'].findingId',expected:findingIdentityExpectation}});
              if(duplicateIndex>=0)return identityConflict(duplicateIndex);
              const existing=new Map(current.events.flatMap((event,index)=>(eventFindings(event)??[]).map(item=>[findingRef(item),{event,item,revision:index+1}])));
              /** @type {import('../core/finding.js').Finding[]} */ const fresh=[];
              let unconfirmedRevision=0;
              for(const [index,finding] of bound.entries()){
                const prior=existing.get(findingRef(finding));
                if(!prior){fresh.push(finding);continue;}
                if(prior.event.kind!=='findings.published'||prior.event.attemptId!==attemptId||!sameRecord(prior.item,finding))
                  return identityConflict(index);
                if(!acknowledgedEvents.has(prior.event.eventId))unconfirmedRevision=Math.max(unconfirmedRevision,prior.revision);
              }
              if(!fresh.length){
                if(unconfirmedRevision){
                  // The same visible publication is still uncertain. If a
                  // successor exists, an explicit exact retry can request
                  // acknowledgement of that *exact* prefix using the existing
                  // same-revision Store contract. A higher revision alone
                  // proves nothing. No new event, polling or shared ACK state.
                  if(current.revision<=unconfirmedRevision)return {kind:'uncertain',reason:'durability_unconfirmed'};
                  try{
                    const failure=await commit(current,current.revision,attemptId);
                    if(failure)return {kind:'uncertain',reason:'durability_unconfirmed'};
                  }catch{return {kind:'uncertain',reason:'durability_unconfirmed'};}
                  if(!authorized())return {kind:'rejected',reason:'closed'};
                  rememberAcknowledged(current);
                }
                return {kind:'previously_committed',refs:requestedRefs};
              }
              if(workerFindingScope&&!workerFindingRelationsAllowed(workerFindingScope,fresh,samples))
                return {kind:'rejected',reason:'invalid_proposal'};
              // Only explicit supports and their structural raw-summary closure
              // can move from the accepted live array to the journal.
              const live=new Map(samples.map(item=>[item.ref,item]));
              const needed=new Set(fresh.flatMap(item=>item.supports));
              for(const ref of needed){
                if(needed.size>512)return {kind:'rejected',reason:'budget'};
                const body=live.get(ref);
                if(body?.summary&&!refs.observations.has(ref))
                  for(const covered of body.summary.coveredObservationRefs)needed.add(covered);
              }
              const selectedBodies=samples.filter(item=>needed.has(item.ref));
              const registration=registerObservations(attemptObservations(current.events,attemptId),selectedBodies);
              if(registration.conflicts.length)return {kind:'rejected',reason:'identity_conflict'};
              const bodies=registration.observations;
              let bytes=0;
              for(const body of bodies){
                bytes+=Buffer.byteLength(JSON.stringify(body))+(body.artifact?.size??0);
                if(bytes>16*1024*1024)return {kind:'rejected',reason:'budget'};
              }
              const artifacts=bodies.filter(body=>body.artifact!==undefined);
              if(canPrepare&&!verified&&artifacts.length){
                // Freeze the accepted capture prefix for this request, not the
                // authoritative journal. No later provider-local alias can
                // silently change which immutable payload was prepared.
                samples=samples.slice();
                return {kind:'prepare',bodies:artifacts};
              }
              for(const body of artifacts){
                if(!body.artifact)continue;
                if(verified){
                  // Recompute closure and first-registration membership from
                  // current state. Already registered bodies need no reread.
                  if(!sameRecord(verified.get(body.ref),body))return {kind:'rejected',reason:'payload'};
                }else{
                  const read=await store.readArtifact?.(body.artifact,body.artifact.size,current.operationId);
                  if(!authorized())return {kind:'rejected',reason:'closed'};
                  if(read?.kind!=='available'||read.bytes.byteLength!==body.artifact.size)
                    return {kind:'rejected',reason:'payload'};
                }
              }
              if(!authorized())return {kind:'rejected',reason:'closed'};
              try{
                const next=await transition(current,{kind:'findings.published',attemptId,findings:fresh,observations:bodies},
                  {beforeCommit:()=>{
                    if(!authorized())throw new OrchestrationError('CANCELLED','Publication scope closed');
                    if(!bodies.every(body=>observations.includes(body)))throw new PublicationBodyUnavailable();
                    // From this point a commit failure may still leave the
                    // exact body visible. Eviction must preserve it.
                    for(const body of bodies)protectedObservations.add(body);
                    publicationAttempted=true;
                  }});
                rememberAcknowledged(next,next.events.at(-1)?.eventId);
                return {kind:'committed',refs:requestedRefs};
              }catch(error){
                if(error instanceof PublicationBodyUnavailable)return {kind:'rejected',reason:'payload'};
                if(error instanceof PublicationPreparationError)return {kind:'rejected',reason:'unavailable'};
                if(error instanceof OrchestrationError&&error.code==='INVALID_PROPOSAL')return {kind:'rejected',reason:'invalid_proposal'};
                if(error instanceof OrchestrationError&&error.code==='CANCELLED')return {kind:'rejected',reason:'closed'};
                if(error instanceof OrchestrationError&&error.code==='STORE_CONFLICT')return {kind:'rejected',reason:'store_conflict'};
                // A failed ACK may follow a visible rename. No load-visible
                // equality is promoted to acknowledged durability.
                return {kind:'uncertain',reason:'durability_unconfirmed'};
              }
          }
          try{
            const first=await serialize(()=>admit());
            if(first.kind!=='prepare')return first;
            if(!publicationOpen())return {kind:'rejected',reason:'closed'};
            /** @type {Map<string,Observation>} */ const verified=new Map();
            /** @returns {Promise<import('../core/ports.js').FindingPublicationReceipt|undefined>} */
            async function prepareArtifacts(){
              for(const body of first.kind==='prepare'?first.bodies:[]){
                if(!publicationOpen())return {kind:'rejected',reason:'closed'};
                assertOwner(dispatched.operationId,true);
                if(!body.artifact)return {kind:'rejected',reason:'payload'};
                const read=await store.readArtifact?.(body.artifact,body.artifact.size,dispatched.operationId);
                if(!publicationOpen())return {kind:'rejected',reason:'closed'};
                if(read?.kind!=='available'||read.bytes.byteLength!==body.artifact.size)return {kind:'rejected',reason:'payload'};
                verified.set(body.ref,body);
              }
            }
            const preparation=prepareArtifacts();
            publicationPreparations.add(preparation);
            let failure;
            try{failure=await preparation;}finally{publicationPreparations.delete(preparation);}
            if(failure)return failure;
            // Actual admission linearizes here, not at preparation. The held
            // writer protects the verified bytes across this recheck and commit.
            const result=await serialize(()=>admit(verified));
            return result.kind==='prepare'?{kind:'rejected',reason:'payload'}:result;
          }catch{return {kind:'rejected',reason:'unavailable'};}
          finally{publicationCalls--;release();}
        };
        const contextLifetime=AbortSignal.any([signal,toolStop.signal]);
        const contextAccess = bindContextAccess({
          state: dispatched, store, maxBytes: fetchMaxBytes, captureMaxBytes, profileId: selectedProfile.profileId, attemptId,
          selected, publishedItems, allowShare: allowContextShare, newId: () => ids.newId(), now: () => clock.now(), receive,
          isActive, historyView, lifetime:contextLifetime,
        });
        // Both views borrow the existing accepted observation array. Neither
        // discovers native capabilities or writes a second evidence journal.
        const evidenceAccess = bindLiveEvidenceAccess({observations, isActive, positions:live.positions,
          scopeId:JSON.stringify([state.operationId,attemptId]),attemptId,lifetime:contextLifetime});
        const adviseIntent = !handoff
          ? bindControllerPreflight({
            requestId: dispatched.request.requestId, attachments: userAttachments(dispatched), events: dispatched.events,
            observations, lookup: liveObservation, resolveAlias: liveAlias, profileId: selectedProfile.profileId, isActive,ownFindingRefs:ownEvidenceRefs,catalog:()=>visibleCatalog(),
          }) : undefined;
        // Bind only addresses that can switch between a standalone attachment
        // and a history record. MCP supplies the selected proposal's identity.
        // A custom provider can return its latest checked candidate by value.
        const attachmentAddresses = new Set(dispatched.request.attachments.map(attachment => attachment.ref));
        /** @type {import('../core/ports.js').ControllerPreflight | undefined} */
        const preflightIntent = adviseIntent && ((candidate, proposalRef) => {
          const proposal = /** @type {import('../core/contracts.js').Decision} */ (candidate);
          if (isActive() && attachmentAddresses.size && Array.isArray(proposal?.additions)) {
            const bindings = new Map();
            const proposedFindings = new Set(proposal.findings?.map(findingRef));
            const selected = new Map();
            for (const action of proposal.additions) {
              if (!Array.isArray(action?.contextRefs) || (action.accessibleRefs !== undefined && !Array.isArray(action.accessibleRefs))) continue;
              for (const ref of [...action.contextRefs, ...(action.accessibleRefs ?? [])]) {
                const address = liveAlias(ref);
                if (!attachmentAddresses.has(ref) && !attachmentAddresses.has(address)) continue;
                selected.set(ref,address);
              }
            }
            const sources = selected.size ? workerSourceIdentities(dispatched,selected.values()) : undefined;
            for (const [ref,address] of selected) {
              const source = sources?.get(address);
              const published = ownEvidenceRefs.has(address)
                ? publishedItems.find(item => item.ref === address)?.receivedSequence : undefined;
              const identity = liveObservation(address) ? 'record:attempt:' + attemptId
                : published ? `record:${published.revision}:${published.index}`
                : proposedFindings.has(address) ? 'proposed-finding'
                : source;
              bindings.set(ref, JSON.stringify([address,identity]));
            }
            if (bindings.size) proposalAttachmentSources.set(proposal, bindings);
            latestAttachmentSelection = {ref:proposalRef,value:candidate,sources:bindings};
          }
          return adviseIntent(candidate);
        });
        const externalTools = tools?.bind({
          attemptId, operationId: dispatched.operationId, isActive, signal: AbortSignal.any([signal, toolStop.signal]),
          retainWrite:()=>retainWrite(state.operationId),
          permissions: boundPermissions, newId: () => ids.newId(), maxBytes: toolOutputMaxBytes,
          receive(toolId, receipt) {
            const ref = (receipt.late ? 'host:tool-late:' : 'host:tool:') + receipt.callId;
            receive(observation({ ref, completeness: receipt.status === 'truncated' ? 'truncated' : 'complete', value: receipt },
              { kind: 'host_transport', sourceId: toolId, receivedAt: clock.now() }), receipt.late);
            return ref;
          },
        });
        const undetachedAtDispatch = new Set(undetached);
        const visibleCatalog = () => {
          const toolIds = new Set(externalTools?.list().map(tool => tool.id));
          return entries.filter(entry => {
            if (entry.kind === 'profile') return authority.authorize(dispatched.authorityRef, entry.value.profileId) === 'ALLOWED';
            return entry.kind !== 'tool' || toolIds.has(entry.value.id);
          });
        };
        const catalogDiscovery = handoff ? undefined : bindCatalogDiscovery(visibleCatalog, isActive);
        /** @type {Set<string> | undefined} */
        let rawRefs;
        return { response: withinDeadline((async () => {
          const requested = !handoff ? pendingControllerHistoryRequest(dispatched, attemptId) : undefined;
          const refs = requested?.refs ?? [];
          const orderedRefs = new Set(turns?.flatMap(turn => turn.content.flatMap(item => item.kind === 'text' ? [] : [item.ref])));
          const requestedContent = new Set();
          // A receipt can arrive during open. Use the same acknowledged
          // journal revision as ContextPort for both history and native blocks.
          const historyRefs = refs.filter(ref => {
            if (typeof ref !== 'string' && 'offset' in ref) return true;
            const standalone = typeof ref === 'string' && attachmentAddresses.has(ref);
            if (!standalone && !orderedRefs.size) return true;
            const item = historyView.resolve(ref);
            if (item?.completeness === 'complete' && item.source === 'user' && orderedRefs.has(item.ref) &&
                item.value && typeof item.value === 'object' && 'nativeContent' in item.value &&
                item.value.nativeContent === true) {
              requestedContent.add(item.ref);
            }
            return !standalone || item !== undefined;
          });
          const records = requested ? await materializeControllerHistory(contextAccess, {
            ...requested, refs: historyRefs,
          }, controllerMaxBytes, dispatched, historyView) : [];
          if (requested) {
            signal.throwIfAborted();
            requireAuthority();
            const requestedRecords = records.filter(item => item.ref !== 'host:history-request-budget');
            const unavailable = requestedRecords.filter(item => item.completeness === 'unavailable').length;
            trace(dispatched, 'context.history_requested', 'DELIVERY_OBSERVED', attemptId, {
              details: { requestedRefs: refs.length, requestedHistoryRefs: historyRefs.length,
                cursorRequested: requested.cursor !== undefined || requested.query !== undefined,
                representedRecords: requestedRecords.length, unavailableRecords: unavailable,
                materializedBytes: Buffer.byteLength(JSON.stringify(records)) },
            });
          }
          signal.throwIfAborted();
          requireAuthority();
          const projected=turns?.length?projectOrderedTurns(turns.filter(turn=>dueUserTurns.has(turn.requestId) ||
            turn.content.some(item=>item.kind!=='text'&&requestedContent.has(item.ref))),latestUserId,
            dueUserTurns,userContentMaxBytes,executor.supportsOrderedContent===true,requestedContent,dueUserTurns):undefined;
          /** @type {ContextItem[]} */
          const deliveryNotes = [];
          if(projected?.omitted.length){
            const omitted=projected.omitted;
            const preview=omitted.filter(item=>item.refs.some(ref=>requestedContent.has(ref))||item.requestId===latestUserId);
            deliveryNotes.push({ref:'host:user-content-projection',source:'host_observed',completeness:'complete',value:{total:omitted.length,selectedOrLatest:preview.map(item=>({requestId:item.requestId,reason:item.reason,refs:item.refs.filter(ref=>requestedContent.has(ref))})),historyAvailable:true}});
          }
          /** @param {readonly ContextItem[]} items */
          function tracePrepared(items) {
            const contextBytes = Buffer.byteLength(JSON.stringify(items));
            const hostFacts = !handoff ? items.find(item => item.ref === 'host:invocation-context')?.value : undefined;
            const map = hostFacts && typeof hostFacts === 'object' && 'workMap' in hostFacts
              ? hostFacts.workMap : undefined;
            const budget = hostFacts && typeof hostFacts === 'object' && 'historyBudget' in hostFacts
              ? hostFacts.historyBudget : undefined;
            trace(dispatched, 'context.host_prepared', 'SERIALIZED', attemptId, {
              details: { kind: handoff ? 'delegate' : 'controller', serializedContextBytes: contextBytes,
                recordCount: items.length, profileId:selectedProfile.profileId,
                excerptCount:items.filter(item=>item.excerpt!==undefined).length,
                unavailableCount:items.filter(item=>item.completeness==='unavailable').length,
                ...(map && typeof map === 'object' && 'total' in map && 'represented' in map && 'omitted' in map
                  ? { workTotal: Number(map.total), workRepresented: Number(map.represented),
                    workOmitted: Number(map.omitted) } : {}),
                ...(budget && typeof budget === 'object' && 'omitted' in budget
                  ? { historyOmitted: Number(budget.omitted),
                    ...('excerpted' in budget&&{historyExcerpted:Number(budget.excerpted)}),
                    ...('unrepresented' in budget&&{historyUnrepresented:Number(budget.unrepresented)}) } : {}),
              },
            });
          }
          let preparationStarted = false;
          /** @type {ReturnType<typeof invocationInactivity>} */
          let preparationRefusal;
          /** @type {import('../core/ports.js').NativeControllerSession | undefined} */
          let preparedSession;
          /** @type {import('../core/ports.js').NativeControllerSession | undefined} */
          let acquiredSession;
          let readyPublished = false;
          let readinessClosed = false;
          /** @param {string} [discoveredTool] @param {import('../core/ports.js').NativeControllerSession} [nativeSession] */
          function prepareContext(discoveredTool, nativeSession) {
            preparationRefusal = invocationInactivity();
            if (preparationRefusal) {
              if (preparationRefusal === 'REVOKED' || preparationRefusal === 'PERMISSION_DENIED') denied = preparationRefusal;
              throw new OrchestrationError(preparationRefusal, 'Controller preparation admission closed');
            }
            if (preparationStarted) throw new OrchestrationError('PROTOCOL_ERROR', 'Controller context already prepared');
            preparationStarted = true;
            const visible = visibleCatalog();
            const budget = controllerMaxBytes - (deliveryNotes.length
              ? Buffer.byteLength(JSON.stringify(deliveryNotes)) - 1 : 0);
            const projection = controllerCatalogProjection(visible, preferences, requested?.catalog, discoveredTool);
            const prepared = controllerContext(dispatched, visible, correction, lookups, budget,
              projection.preferences, records, requested?.workCursor, true, undetachedAtDispatch,
              userDispatchBoundary, projection.directory);
            prepared.push(...deliveryNotes);
            preparedControllerContext = prepared;
            tracePrepared(prepared);
            preparedSession = nativeSession;
            return prepared;
          }
          /** @param {import('../core/ports.js').NativeControllerSession} nativeSession */
          function publishReady(nativeSession) {
            if (readinessClosed || readyPublished || !isActive()) return;
            const dispatch = dispatched.events.at(-1);
            if (!dispatch || dispatch.kind !== 'attempt.dispatched' || dispatch.attemptId !== attemptId) return;
            readyPublished = true;
            const diagnostic = {
              schemaVersion: /** @type {const} */ (1), eventId: 'controller.ready:' + dispatch.eventId, receivedAt: clock.now(),
              sequence: dispatched.revision, level: /** @type {const} */ ('info'), component: 'application',
              eventName: 'controller.ready', reasonCode: 'DISPATCH_STARTED', operationId: dispatched.operationId,
              attemptId, actionId: attemptId, details: {nativeSession},
            };
            if (deps.committedDiagnostic) {
              try {
                deps.committedDiagnostic(diagnostic, [], () => ({...executionFact(dispatched, dispatch), kind: 'controller.ready'}));
              } catch { /* Presentation is independent of dispatch. */ }
            } else emitDiagnostic(diagnostics, diagnostic);
          }
          /** @param {import('../core/ports.js').NativeControllerSession} nativeSession */
          function controllerReady(nativeSession) {
            requireActiveInvocation();
            if (readinessClosed || acquiredSession !== undefined || !preparedControllerContext ||
                !['new', 'resumed', 'unknown', 'unsupported'].includes(nativeSession) ||
                (preparedSession !== undefined && preparedSession !== nativeSession)) {
              throw new OrchestrationError('PROTOCOL_ERROR', 'Controller readiness does not match the prepared invocation');
            }
            acquiredSession = nativeSession;
            return () => publishReady(nativeSession);
          }
          const deferred = !handoff && executor.defersControllerContext === true;
          const inferredSession = deferred ? 'unknown' : 'unsupported';
          if (!handoff) publishInferredStart = () => publishReady(acquiredSession ?? inferredSession);
          if (handoff) {
            context.context.push(...deliveryNotes);
            tracePrepared(context.context);
          } else if (!deferred) {
            context.context = prepareContext();
          }
          if (handoff && action) {
            /** @type {readonly import('../core/ports.js').CatalogEntry[] | undefined} */
            let latest;
            try {
              // This asynchronous read runs outside the serialized journal
              // queue. No asynchronous boundary follows the final comparison
              // before the Worker crosses ProviderPort.
              latest = await withinDeadline(catalog.list());
            } catch {
              signal.throwIfAborted();
            }
            signal.throwIfAborted();
            requireAuthority();
            const candidate = latest && prepareHandoff(dispatched, action, latest);
            const currentReasoning = candidate?.kind === 'accepted'
              ? resolveRequestedReasoning(catalog, candidate.handoff.profile, action.reasoningLevel) : undefined;
            const reason = !candidate ? 'catalog_unavailable'
              : candidate.kind === 'rejected' ? candidate.category + ':' + candidate.resource
              : !sameRecord(handoff.profile, candidate.handoff.profile) ||
                  !sameRecord(handoff.instructions, candidate.handoff.instructions) ||
                  !sameRecord(handoff.skillInstructions, candidate.handoff.skillInstructions) ||
                  currentReasoning?.kind !== 'selected' || !sameRecord(reasoning, currentReasoning.selection) ||
                  !sameRecord(reasoningBinding, reasoning.mode === 'selectable' ? reasoningBindingFor?.(candidate.handoff.profile) : undefined) ||
                  !sameRecord(approvalMode, workerApproval?.(candidate.handoff.profile.profileId, approvalChoice))
                ? 'effective_assignment_changed' : undefined;
            if (reason) {
              const ref = 'host:worker-assignment:' + attemptId;
              receive(observation({ref, completeness:'complete', value:{reason, actionId:action.actionId}},
                {kind:'host_transport', sourceId:attemptId, receivedAt:clock.now()}));
              throw new OrchestrationError('CAPABILITY_UNAVAILABLE', ref);
            }
            retryKey(dispatched, currentRequestHash);
          }
          /** @param {string} ref */
        function descriptorCandidate(ref) {
          const item = liveObservation(ref);
          return item?.providerRef?.startsWith(transientToolRefPrefix) &&
            item.provenance?.kind === 'provider_tool' && !protectedObservations.has(item) &&
            !live.requiredDescriptor(ref) ? item : undefined;
        }
        /** @param {string} ref */
        function payloadCandidate(ref) {
          const item = liveObservation(ref);
          return item?.providerRef && item.provenance?.kind === 'provider_tool' &&
            item.value !== undefined && !protectedObservations.has(item) ? item : undefined;
        }
        /** @param {Observation} item */
        function removeDescriptor(item) {
          if (!live.remove(item)) return false;
          if (item.providerRef) providerReports.delete(item.providerRef);
          return true;
        }
        /** @param {Observation} item */
        function removePayload(item) {
          const descriptor = {...item, value:undefined, completeness:/** @type {const} */ ('unavailable'),
            captureState:/** @type {const} */ ('evicted')};
          live.replace(item,descriptor);
          if (item.providerRef) providerReports.set(item.providerRef, descriptor);
        }
        /** @param {import('../core/observation.js').ProviderObservation} item
         * @param {import('../core/ports.js').ObservationRotation} [rotation] */
        function observeItem(item, rotation) {
          if (!acceptingObservations) return;
          /** @param {Observation} received */
          const commitEvictions = received => {
            if (!rotation) return true;
            if (!Array.isArray(rotation.descriptors) || !Array.isArray(rotation.payloads)) return false;
            if (cleanupObservationOnly || lateWritesClosed || !acceptingObservations) return false;
            const activeCapture = !outcomeReturned && !signal.aborted && isActive() && !signal.aborted;
            if (!activeCapture) return signal.aborted && userStops.has(stop) && signal.reason === stop.reason &&
              rotation.descriptors.length === 0 && rotation.payloads.length === 0 &&
              received.provenance?.kind === 'provider_tool' && received.native?.eventKind === 'tool_call_update' &&
              (received.native.status === 'completed' || received.native.status === 'failed');
            const descriptors = Array.from(rotation.descriptors, ref =>
              typeof ref === 'string' ? descriptorCandidate(ref) : undefined);
            const payloads = Array.from(rotation.payloads, ref =>
              typeof ref === 'string' ? payloadCandidate(ref) : undefined);
            if (!descriptors.every(item => item !== undefined) || !payloads.every(item => item !== undefined) ||
                new Set([...descriptors, ...payloads]).size !== descriptors.length + payloads.length) return false;
            // No callbacks into the provider, authority, or clock after admission.
            for (const item of descriptors) removeDescriptor(item);
            for (const item of payloads) removePayload(item);
            return true;
          };
          const summary = item && typeof item === 'object' && 'kind' in item && item.kind === 'model_summary';
          if (summary && rotation) return;
          if (summary) {
            const report = decodeSummaryReport(item);
            if (report && contextOpen && !signal.aborted) {
              rawRefs ??= evidenceRefs(dispatched.request.requestId, dispatched.events).rawObservations;
              const covered = report.coveredObservationRefs.map(liveAlias);
              if (new Set(covered).size === covered.length && covered.every((ref, index) =>
                !(ref !== report.coveredObservationRefs[index] && rawRefs?.has(report.coveredObservationRefs[index])) &&
                (((!selected || selected.has(ref)) && rawRefs?.has(ref)) ||
                  (liveObservation(ref) !== undefined && !liveObservation(ref)?.summary)))) {
                const author = selectedProfile.profileId;
                const ref = 'summary:' + ids.newId();
                receive(observation({
                  ref, completeness: 'complete', value: report.text,
                  summary: { author, coveredObservationRefs: covered },
                }, { kind: 'model', sourceId: author, receivedAt: clock.now() }));
                return ref;
              }
            }
          } else {
            const received = receiveProviderObservation(item, clock.now());
            if (received) {
              // After successful result delivery only technical cleanup facts
              // remain admissible, never a new model result or tool report.
              if (cleanupObservationOnly && received.provenance?.kind !== 'host_transport') return;
              const providerRef = received.ref;
              const ref = providerEvidenceRef(state.operationId, attemptId, providerRef);
              const item = { ...received, ref, providerRef };
              const prior = providerReports.get(providerRef);
              if (!prior) {
                if (providerRef.startsWith(transientToolRefPrefix)) {
                  const suffix = providerRef.slice(transientToolRefPrefix.length);
                  const ordinal = Number(suffix);
                  if (received.provenance?.kind !== 'provider_tool' || !Number.isSafeInteger(ordinal) ||
                      String(ordinal) !== suffix || ordinal <= transientToolHighWater) {
                    trace(dispatched, 'attempt.observation_invalid', 'PROTOCOL_ERROR', attemptId);
                    return;
                  }
                  if (!commitEvictions(received)) return;
                  transientToolHighWater = ordinal;
                }
                if (rotation && !providerRef.startsWith(transientToolRefPrefix)) return;
                providerReports.set(providerRef, item);
                receive(item, outcomeReturned);
                if (cleanupObservationOnly && !outcomeReturned && !signal.aborted) cleanupRefs.push({ref,providerRef:undefined,source:'host_observed',kind:item.provenance?.exit?.kind==='agent_exit'?'agent_exit':'output',...(item.provenance?.coordinationOnly&&{coordinationOnly:item.provenance.coordinationOnly})});
                return ref;
              }
              if (rotation) return;
              if (sameRecord(reportContent(prior), reportContent(item))) return ref;
              conflictingReports.add(providerRef);
            }
          }
          trace(dispatched, 'attempt.observation_invalid', 'PROTOCOL_ERROR', attemptId);
        }
        const payloadAttachments = handoff ? attachments :
          projected?.selected.flatMap(turn => turn.content.filter(item => item.kind !== 'text')) ?? [];
        const payloadOwner = bindUserPayloadOwners(payloadAttachments);
        /** @type {import('../core/ports.js').Invocation} */
        const request = {
          ...context, reasoning, collaborationMode, approvalMode, ...(deferred && {prepareContext, controllerReady}),
          ...(priorRelease && {controllerBinding:priorRelease.binding,
            ...(priorRelease.restoreRequired && {controllerRestoreRequired: true})}),
          userStopped: () => userStops.has(stop) && signal.reason === stop.reason,
          ...(!handoff && {reportControllerSetupReceipt(result) {
            if (!signal.aborted || setupReceiptReported || receivedReply || lateWritesClosed ||
                result.dispatchCertainty !== 'not_sent' ||
                (result.controllerRecoveryBinding === undefined && !result.controllerRestoreUnresolved && !result.controllerSetupDeliveryOnly &&
                 !result.controllerSetupReleased && !result.controllerRestoreResolved)) return;
            const accepted = acceptReply(result, true);
            if (accepted && receivedReply &&
                (hasRestoreEvidence(restoreEvidence(accepted)) || accepted.controllerSetupDeliveryOnly)) {
              setupReceiptReported = true;
              deliverySetupReported = accepted.controllerSetupDeliveryOnly === true;
            }
          }}),
          ...(turns?.length||attachments.some(item=>'kind' in item)?{userContentMaxBytes}:{}),
          ...(projected?.selected.length&&{orderedTurns:projected.selected}),
          ...(payloadOwner&&{readUserPayload:async (
            /** @type {string} */ ref, /** @type {import('../core/ports.js').UserAttachment | undefined} */ descriptor=undefined)=>{
            if(!isActive())return;
            const artifact=payloadOwner(ref, descriptor);
            if(!artifact)return;
            const read=await store.readArtifact?.(artifact,artifact.size,state.operationId);
            return isActive()&&read?.kind==='available'?read.bytes:undefined;
          }}), isActive, dispatchRefusal: () => preparationRefusal ?? invocationInactivity(),
          contextAccess, catalogDiscovery, evidenceAccess,
          captureObservation: observeItem,
          evictObservationDescriptor(ref, checkOnly) {
            if (!isActive() || !acceptingObservations || cleanupObservationOnly || outcomeReturned) return false;
            const item = descriptorCandidate(ref);
            return item !== undefined && (checkOnly || removeDescriptor(item));
          },
          evictObservationPayload(ref, checkOnly) {
            if (!isActive() || !acceptingObservations || cleanupObservationOnly || outcomeReturned) return false;
            const item = payloadCandidate(ref);
            if (!item) return false;
            if (!checkOnly) removePayload(item);
            return true;
          }, publishFindings, preflightIntent, externalTools, idempotencyKey, attachments:invocationAttachments, requiredCapabilities: [...requiredCapabilities], attemptId, timeoutMs: invocationTimeoutMs, signal,
          permissions: boundPermissions ? { request: boundPermissions.request } : undefined,
          interactions: boundInteractions ? { request: boundInteractions.request, supports: boundInteractions.supports } : undefined,
        };
        if (!handoff) {
          requireActiveInvocation();
          trace(dispatched, 'controller.requested', 'DISPATCH_STARTED', attemptId);
        }
        requireActiveInvocation();
        if (cleanupDeadline !== undefined) {
          const remaining = cleanupDeadline - clock.monotonicNow();
          if (remaining <= 0) throw new OrchestrationError('DEADLINE_EXCEEDED', 'Invocation deadline elapsed');
          request.timeoutMs = Math.ceil(remaining);
        }
        requireActiveInvocation();
        mayHaveSent = true;
        try {
          const reply = acceptReply(await executor.invoke(owned, request, observeItem, reportActivity));
          if (!handoff && reply?.dispatchCertainty === 'sent' && reply.outcome.terminal === 'completed') {
            publishInferredStart?.();
          }
          return reply;
        } finally {
          readinessClosed = true;
          acceptingActivity = false;
        }
        })()) };
      });
      const reply = await invocation.response;
      signal.throwIfAborted();
      if (!reply) {
        outcome = failedOutcome(attemptId, 'PROTOCOL_ERROR', true);
        certainty = 'unknown';
      } else {
        ({ dispatchCertainty: certainty, output, findings: reportedFindings, decisionTextError, controllerDeclaration } = reply);
        const projectionGap = certainty === 'sent' && preparedControllerContext
          ? workerResultProjectionGaps.get(preparedControllerContext) : undefined;
        if (projectionGap) {
          receive(observation({ref:'host:worker-result-projection:' + attemptId, completeness:'complete',
            value:projectionGap}, {kind:'host_transport', sourceId:attemptId, receivedAt:clock.now()}));
        }
        trace(state, 'provider.reply_observed', 'PROVIDER_REPLIED', attemptId, {
          details: { profileId:selectedProfile.profileId, dispatchCertainty: certainty, terminal: reply.outcome.terminal,
            outputRefs: reply.outcome.outputRefs.length,
            reportedInputCount: reply.outcome.usage.inputTokens,
            reportedOutputCount: reply.outcome.usage.outputTokens,
            inputTokens: reply.outcome.usage.inputTokens,
            outputTokens: reply.outcome.usage.outputTokens,
            cost: reply.outcome.usage.cost,
          },
        });
        outcome = bindOutcomeEvidence(state.operationId, reply.outcome, observations);
        if (reply.controllerRecoveryUnavailable) recoveryResource = reply.controllerRecoveryUnavailable === 'restore_method_unavailable'
          ? 'controller_recovery_method_unavailable' : 'controller_recovery_route_unavailable';
        if (declaredResult && !validRejectedResult({outcome, observations, dispatchCertainty: certainty}, declaredResult)) {
          // Do not substitute an arbitrary historical ref when validation fails.
          const fallback = {ref: 'controller-output:' + attemptId, representation: /** @type {const} */ ('declared_value')};
          declaredResult = !reply.controllerDeclaration &&
            validRejectedResult({outcome, observations, dispatchCertainty: certainty}, fallback) ? fallback : undefined;
        }
        if(!handoff&&reply.contentUnavailable)contentFailure={profileId:selectedProfile.profileId,resource:'user_content:'+reply.contentUnavailable.cause};
        if(!handoff&&reply.settingUnavailable){
          const issue=reply.settingUnavailable;
          if(issue.option===(issue.feature==='collaborationMode'?collaborationMode?.id:approvalMode?.id))featureFailure={profileId:selectedProfile.profileId,feature:issue.feature,featureOption:issue.option,featureCause:issue.cause};
        }
        if (!handoff && reply.reasoningUnavailable && reasoning.mode === 'selectable') {
          const catalogProfile = entries.find(item => item.kind === 'profile' &&
            item.value.profileId === selectedProfile.profileId);
          reasoningFailure = {
            profileId: selectedProfile.profileId, reasoningLevel: reasoning.level,
            availableLevels: catalogProfile?.kind === 'profile' && catalogProfile.value.reasoning?.mode === 'selectable'
              ? [...catalogProfile.value.reasoning.levels] : [],
            reasoningCause: reply.reasoningUnavailable,
          };
        }
      }
    } catch (error) {
      if (error instanceof OrchestrationError && ['STORE_CONFLICT', 'STORE_UNAVAILABLE'].includes(error.code)) throw error;
      const code = denied ?? (signal.reason === 'deadline' ? 'DEADLINE_EXCEEDED' : (signal.aborted||dispatchAdmission?.()||(error instanceof OrchestrationError && error.code==='CANCELLED')) ? 'CANCELLED'
        : error instanceof OrchestrationError && (error.code === 'RESOURCE_LIMIT' || error.code === 'DEADLINE_EXCEEDED' ||
          (!mayHaveSent && (error.code === 'CAPABILITY_UNAVAILABLE' || error.code === 'CONTROLLER_RESTORE_UNCONFIRMED'))) ? error.code
        : mayHaveSent ? 'PROVIDER_DISCONNECTED' : 'PROVIDER_START_FAILED');
      certainty = mayHaveSent ? 'unknown' : 'not_sent';
      outcome = failedOutcome(attemptId, code, mayHaveSent);
      if (!mayHaveSent && code === 'DEADLINE_EXCEEDED' && deadline !== null &&
          (signal.reason === 'deadline' || clock.monotonicNow() >= deadline)) {
        controllerUntransferredFrom = priorControllerSource;
      }
      if ((code === 'RESOURCE_LIMIT' || code === 'CAPABILITY_UNAVAILABLE') && error instanceof OrchestrationError) {
        outcome.diagnostics[0].ref = error.message;
      }
      if(signal.aborted){
        lateReply??=receivedReply;
        if(lateReply)rememberConfirmedEffect(state.operationId,lateReply.outcome);
      }
    } finally {
      // Decisions stop at abort. Facts remain attributable until the adapter
      // acknowledges detachment of this invocation's owned session.
      contextOpen = false;
      acceptingActivity = false;
      toolStop.abort();
      cleanupObservationOnly = !signal.aborted && receivedReply?.outcome.terminal === 'completed';
      acceptingObservations = mayHaveSent && (signal.aborted || cleanupObservationOnly);
      boundPermissions?.close();
      boundInteractions?.close();
      clear();
      signal.removeEventListener('abort', abort);
      if (opening) {
        let closed = false;
        let cleanupFailed = false;
        const stoppedController = () => !handoff && signal.aborted && userStops.has(stop) && signal.reason === stop.reason;
        // A late open still transfers a session to this cleanup path.
        const releaseDetached=retainWrite(state.operationId);
        const detached = opening.then(owned => executor.close(owned), () => {}).then(async receipt => {
          closed = true;
          acceptingObservations = false;
          const settlement=receipt?.completedReplacement;
          const exactAbsent=settlement?.absent===true && receipt?.controllerBinding===undefined;
          if (!handoff && !lateWritesClosed && mayHaveSent && (exactAbsent || signal.aborted && !userStops.has(stop)) && priorControllerSource &&
              requiredPriorBinding && settlement?.attemptId===attemptId && settlement.priorBinding===requiredPriorBinding &&
              (exactAbsent || settlement.closedBinding===receipt?.controllerBinding) &&
              typeof settlement.closedBinding==='string' && settlement.closedBinding.trim() && Buffer.byteLength(settlement.closedBinding)<=4096 &&
              authority.authorize(state.authorityRef,profile.profileId)==='ALLOWED') {
            completedReplacementFrom=priorControllerSource;
            completedReplacementAbsent=exactAbsent;
            if(outcomeReturned) receive(replacementObservation(priorControllerSource),true);
          }
          // A handle that never received the earlier binding cannot release it.
          if (!handoff && (mayHaveSent || priorControllerSource === undefined) &&
              (!signal.aborted || (userStops.has(stop) && signal.reason === stop.reason)) && typeof receipt?.controllerBinding === 'string' &&
              receipt.controllerBinding.trim() && Buffer.byteLength(receipt.controllerBinding) <= 4096) {
            controllerBinding = receipt.controllerBinding;
            if (outcomeReturned) {
              try {
                await serialize(async () => {
                  // Stop may still be writing when close returns. Resolve
                  // ownership behind that write and the ordinary outcome.
                  const binding = controllerBinding;
                  if (!binding || !stoppedController()) return;
                  await transition(await inspect(state.operationId),{
                    kind:'controller.released',attemptId,controllerBinding:binding,
                  });
                  controllerBinding = undefined;
                });
              } catch {
                trace(state,'provider.cleanup_release','STORE_UNAVAILABLE',attemptId);
              }
            }
          }
          if (undetached.delete(attemptId)) {
            receive(observation({ref:'host:cleanup-detached:'+attemptId,completeness:'complete',
              value:{status:'detached'}},{kind:'host_transport',sourceId:attemptId,receivedAt:clock.now()}),true);
            releaseSlot();
          }
          releaseDetached();
        }).catch(() => {
          cleanupFailed=true;
          // Rejection cannot produce a later successful detach receipt. If
          // observations are already fenced there is no remaining write path.
          // An aborted dispatched invocation may still report until shutdown.
          if(cleanupObservationOnly)acceptingObservations=false;
          if(!acceptingObservations)releaseDetached();
          trace(state, 'provider.cleanup', 'PROTOCOL_ERROR', attemptId);
        });
        /** @type {{promise: Promise<void>, resolve: () => void}} */
        const cleanupDeadline = Promise.withResolvers();
        const trackStoppedCleanup = () => {
          if (!stoppedController()) return;
          stoppedControllerCleanup.set(state.operationId, detached);
        };
        if (!handoff) signal.addEventListener('abort', trackStoppedCleanup, {once:true});
        trackStoppedCleanup();
        void detached.then(() => {
          signal.removeEventListener('abort', trackStoppedCleanup);
          if (stoppedControllerCleanup.get(state.operationId) === detached) stoppedControllerCleanup.delete(state.operationId);
        });
        // Technical post-stop detachment grace only; no independent execution
        // deadline or renewed invocation budget. ACP close (300 ms) and owned
        // process post-exit drain (1000 ms) fit within this local wait.
        const clearCleanup = schedule(2_000, () => {
          trace(state, 'provider.cleanup', 'CLEANUP_NOT_CONFIRMED', attemptId);
          cleanupDeadline.resolve();
        });
        await Promise.race([detached, cleanupDeadline.promise]);
        clearCleanup();
        if (!closed) {
          undetached.add(attemptId);
          live.append(observation({ref:'host:cleanup-pending:'+attemptId,completeness:'complete',
            value:{status:'not_confirmed',reason:cleanupFailed?'close_failed':'cleanup_grace_elapsed',slotRetained:true}},
            {kind:'host_transport',sourceId:attemptId,receivedAt:clock.now()}));
        }
      }
    }
    outcomeReturned = true;
    if (signal.aborted && userStops.has(stop) && signal.reason === stop.reason) {
      if (!mayHaveSent && outcome.diagnostics[0]?.code === 'CANCELLED') controllerUntransferredFrom = priorControllerSource;
      const cancelled = lateReply?.outcome.terminal === 'cancelled' ? lateReply : undefined;
      if (cancelled) {
        certainty = cancelled.dispatchCertainty;
        outcome = {...cancelled.outcome, outputRefs: []};
      }
    }
    // Owned cleanup can report that the deadline interrupted restoration
    // before any prompt. Preserve the deadline and the validated restore fact.
    if (signal.reason === 'deadline' && lateReply?.outcome.diagnostics[0]?.code === 'DEADLINE_EXCEEDED' &&
        lateReply.output === undefined && !lateReply.findings && confirmsControllerRestoreRefusal({
          kind: 'attempt.outcome', outcome: lateReply.outcome, dispatchCertainty: lateReply.dispatchCertainty, observations,
        })) {
      certainty = lateReply.dispatchCertainty;
      outcome = {...lateReply.outcome, outputRefs: []};
    }
    const nativeSetupCode=receivedReply?.outcome.diagnostics[0]?.code;
    const needsPositiveWitness=signal.aborted && receivedReply && nativeSetupCode!==undefined &&
      (receivedReply.controllerSetupReleased || receivedReply.controllerRestoreResolved && receivedReply.controllerRecoveryBinding===undefined &&
        !['DEADLINE_EXCEEDED','CANCELLED'].includes(nativeSetupCode));
    const evidence=restoreEvidence(!needsPositiveWitness || receivedReply && witnessedSetup(receivedReply,false) ? receivedReply : undefined);
    const witnessedDelivery = signal.aborted && receivedReply?.controllerSetupDeliveryOnly === true &&
      outcome.diagnostics.length === 1 && outcome.diagnostics[0].code === (signal.reason === 'deadline' ? 'DEADLINE_EXCEEDED' : 'CANCELLED') &&
      cleanupRefs.length === 0 && witnessedSetup(receivedReply,true);
    deliverySetupReported = Boolean(witnessedDelivery);
    if (signal.aborted && (hasRestoreEvidence(evidence) || deliverySetupReported)) {
      // A correlated cancelled setup receipt retains its diagnostic identity
      // even when a non-addressed shutdown revoked positive reuse authority.
      if (receivedReply) {
        const native = receivedReply.outcome;
        const witnessed = setupReceiptReported || native.diagnostics[0]?.code !== (signal.reason==='deadline'?'DEADLINE_EXCEEDED':'CANCELLED')
          ? witnessedSetup(receivedReply,deliverySetupReported) : undefined;
        const localCode = signal.reason === 'deadline' ? 'DEADLINE_EXCEEDED' : 'CANCELLED';
        if (witnessed && !deliverySetupReported && native.diagnostics[0]?.code === localCode) {
          // Keep the established supplemental receipt contract for a
          // matching local cancellation. Correlation is checked against the
          // whole captured body set here and by repeatsControllerSetup when
          // its later stderr/process/marker pointers are finally persisted.
          // No current recovery marker is treated as an ordinary release.
          if(native.terminal==='cancelled' && receivedReply.controllerRecoveryBinding!==undefined &&
             lateObservations.some(body=>body.provenance?.processFinality===true)){
            outcome={...native,outputRefs:[]};
          }else{
            // The final native reply may instead predate Stop and carry no
            // interrupt-specific process witness. Keep that whole receipt.
            if(receivedReply.controllerSetupReleased || receivedReply.controllerRestoreResolved ||
               receivedReply.controllerRecoveryBinding!==undefined ||
               receivedReply.controllerRestoreUnresolved && native.diagnostics.at(-1)?.code==='CANCELLED'){
              // A witnessed positive disposition also needs its entire proof
              // in the admitting event. Never persist a marker pointer alone
              // and rely on a later receipt to confer release.
              for(const body of lateObservations.splice(0))live.append(body);
              foldedSetupReply=receivedReply;
            }
            outcome=witnessed;
          }
        }
        else if (!deliverySetupReported && native.terminal === 'cancelled' && localCode === 'CANCELLED') outcome = {...native,outputRefs:[]};
        else if (witnessed && outcome.diagnostics[0]?.code === localCode && (deliverySetupReported || native.diagnostics[0]?.code !== localCode)) {
          // A complete, independently witnessed setup outcome now owns this
          // precise prefix, even if cleanup callbacks arrived after abort.
          // Move only after all pointers and bodies have matched atomically.
          for (const body of lateObservations.splice(0)) live.append(body);
          outcome = {...outcome, diagnostics:[...outcome.diagnostics,...witnessed.diagnostics],
            outputRefs:witnessed.outputRefs,usage:witnessed.usage};
          foldedSetupReply = receivedReply;
        }
      }
      // The attested reply did not send a prompt. Keep the local interruption
      // and preserve the adapter's attachment evidence independently.
      certainty = 'not_sent';
      outcome = {...outcome, effect: 'none', terminal: signal.reason === 'deadline' ? 'failed' : 'cancelled'};
    }
    const knownCompletion=receivedReply?.dispatchCertainty==='sent' && receivedReply.outcome.terminal==='completed';
    const localInterruption=certainty==='unknown' && outcome.terminal==='unknown' &&
      (outcome.diagnostics[0]?.code==='DEADLINE_EXCEEDED' || outcome.diagnostics[0]?.code==='CANCELLED');
    if (completedReplacementFrom && ((!receivedReply || knownCompletion) && localInterruption ||
        knownCompletion && certainty==='sent' && outcome.terminal==='completed')) {
      // The completed prompt was sent. The transport's exact close witness
      // does not supply a model decision or transfer either reusable binding.
      certainty='sent';
      const witness=replacementObservation(completedReplacementFrom);
      live.append(witness);
      cleanupRefs.push({ref:witness.ref,kind:'output',source:'host_observed',providerRef:undefined});
    } else completedReplacementFrom=undefined;
    if (cleanupRefs.length) outcome = {...outcome,outputRefs:[...outcome.outputRefs,...cleanupRefs]};
    const declaredIntent = controllerDeclaration?.kind === 'intent' ? controllerDeclaration.value : undefined;
    const proposalRef = controllerDeclaration?.kind === 'intent' ? controllerDeclaration.proposalRef : undefined;
    const attachmentSources = proposalRef !== undefined
      ? latestAttachmentSelection?.ref === proposalRef ? latestAttachmentSelection.sources : undefined
      : declaredIntent && typeof declaredIntent === 'object'
        ? proposalAttachmentSources.get(declaredIntent) ??
          (latestAttachmentSelection && sameRecord(latestAttachmentSelection.value,declaredIntent)
            ? latestAttachmentSelection.sources : undefined)
        : undefined;
    return {
      outcome, certainty, output, contextCursor, recordLate, reportedFindings, workerFindingScope, decisionTextError, controllerDeclaration,
      reasoningFailure,featureFailure,contentFailure,publicationAttempted,attachmentSources,
      recoveryResource: outcome.diagnostics[0]?.code === 'CONTROLLER_RESTORE_UNCONFIRMED' ? recoveryResource : undefined,
      controllerUntransferredFrom,
      restoreEvidence: evidence, completedReplacementFrom, completedReplacementAbsent,
      controllerSetupDeliveryOnly: deliverySetupReported ? /** @type {const} */(true) : undefined,
      priorControllerSource,
      get controllerBinding() { return controllerBinding; },
      acknowledgeControllerBinding() { controllerBinding = undefined; },
      resultRef: validModelResult(state.events,{outcome,observations,dispatchCertainty:certainty,resultRef}) ? resultRef : undefined,
      declaredResult: outcome.terminal === 'completed' ? declaredResult : undefined,
      observations: certainty === 'not_sent' ? observations.filter(item => !item.summary) : observations,
    };
  }

  /**
   * Technical admission only. Existing unsent Worker reservations retain
   * their identity and charge; an orphan dispatched attempt is never reused.
   * @param {Operation} state @param {string} [actionId]
   * @returns {{kind: 'denied' | 'known' | 'resource' | 'busy' | 'ready', existing?: Attempt, resource?: string}}
   */
  function reservationAvailability(state, actionId) {
    if (actionId ? !acceptedWorkerAllowed(state, actionId) : state.status !== 'active') return {kind:'denied'};
    const existing = actionId ? state.attempts.find(attempt => attempt.actionId === actionId) : undefined;
    if (existing && (existing.status !== 'reserved' || liveAttempts.has(existing.attemptId))) return {kind:'known'};
    if (existing?.cancellation) return {kind:'denied'};
    const resources = resourceSnapshot(state);
    if (state.limits.maxInvocations !== null && (existing ? resources.charged > state.limits.maxInvocations : resources.remaining === 0)) return {kind:'resource',resource:'invocation_budget'};
    const active = new Set([...undetached, ...liveAttempts]);
    const detachedPending = state.attempts.filter(attempt =>
      attempt.status === 'terminal' && undetached.has(attempt.attemptId)).length;
    if (undetached.size >= limits.maxConcurrentInvocations || detachedPending >= state.limits.maxConcurrentInvocations) {
      return {kind:'resource',resource:'provider_cleanup_pending'};
    }
    const localActive = existing ? state.attempts.filter(attempt =>
      attempt.status !== 'terminal' && liveAttempts.has(attempt.attemptId)).length : resources.active;
    if (active.size >= limits.maxConcurrentInvocations ||
        localActive + detachedPending >= state.limits.maxConcurrentInvocations) return {kind:'busy'};
    return {kind:'ready', existing};
  }

  /** @param {string} operationId @param {AbortSignal} stop @param {string} [actionId]
   * @param {{deadline: number, generation: number}} [cleanupWait]
   */
  async function reserve(operationId, stop, actionId, cleanupWait) {
    let notified = false;
    const ticket = {operationId, actionId, stop};
    reservationQueue.push(ticket);
    const wake = () => releaseSlot();
    stop.addEventListener('abort', wake, {once:true});
    try {
      while (true) {
        const result = await serialize(async () => {
          const state = await inspect(operationId);
          if (closing || stop.aborted || (cleanupWait && state.generation !== cleanupWait.generation)) return {state};
          // Crash-gap guard: a durable threshold rejection may precede its
          // technical wait commit. Never reserve another Controller in that gap.
          if (!actionId && state.status === 'active') {
            const finished = await finishAcceptedAssessment(state);
            if (finished.status === 'finished') return {state:finished};
            const threshold = decisionRecovery(state).thresholdRejection;
            if (threshold) return {state: await technicalWait(state, decisionRecoveryReason(state, threshold))};
          }
          const available = reservationAvailability(state, actionId);
          if (available.kind === 'denied') return {state};
          if (available.kind === 'known') return {state, known:true};
          if (available.kind === 'resource') {
            return {state: actionId ? state : await technicalWait(state, {code:'RESOURCE_LIMIT', operationId, resource:available.resource}),
              resource:available.resource};
          }
          // FIFO among currently eligible reservation requests. A waiter
          // blocked by its own operation limit cannot hold unrelated slots.
          let earlierReady = false;
          if (available.kind === 'ready') {
            for (const earlier of reservationQueue) {
              if (earlier === ticket) break;
              if (earlier.stop.aborted) continue;
              const prior = earlier.operationId === operationId ? state : await store.load(earlier.operationId);
              if (prior && reservationAvailability(prior, earlier.actionId).kind === 'ready') {
                earlierReady = true;
                break;
              }
            }
          }
          if (closing || stop.aborted) return {state};
          if (cleanupWait && clock.monotonicNow() >= cleanupWait.deadline) {
            return {state: await technicalWait(state, {code:'DEADLINE_EXCEEDED', operationId})};
          }
          if (available.kind === 'busy' || earlierReady) {
            if (!notified && actionId) {
              notified = true;
              await transition(state, {kind:'action.deferred', actionId, code:'RESOURCE_LIMIT', resource:'concurrency'});
            }
            return {state, ready:slot.promise};
          }
          if (available.existing) {
            liveAttempts.add(available.existing.attemptId);
            return {attemptId:available.existing.attemptId, state};
          }
          const attemptId = ids.newId();
          const reasoningDecisionId = actionId ? undefined : pendingControllerReasoning(state)?.decisionId;
          const reserved = await transition(state, {
            kind:'attempt.reserved', attemptId, actionId:actionId ?? attemptId, reasoningDecisionId,
          });
          liveAttempts.add(attemptId);
          return {attemptId, state:reserved};
        });
        if (!result.ready) return result;
        if (cleanupWait) {
          const expired = Promise.withResolvers();
          const clear = schedule(Math.max(0,cleanupWait.deadline - clock.monotonicNow()), () => expired.resolve(undefined));
          try { await Promise.race([result.ready,expired.promise]); }
          finally { clear(); }
        } else await result.ready;
      }
    } finally {
      stop.removeEventListener('abort', wake);
      reservationQueue.splice(reservationQueue.indexOf(ticket), 1);
      releaseSlot();
    }
  }

  /** @param {Operation} state @param {Action} action @param {AbortSignal} stop @param {Execution} execution
   * @param {ReadonlyMap<string, LookupStatus>} [lookups] */
  async function dispatchWorker(state, action, stop, execution, lookups) {
    const current = await inspect(state.operationId);
    if (stop.aborted) return false;
    // A later round may have completed work that this consumer never saw
    // in its pending map or original snapshot. Terminal facts do not grant
    // execution authority. Confirm the exact visible revision under the
    // existing mutation/ownership boundary before reporting completion:
    // a visible outcome alone can follow a failed acknowledgement.
    if (current.attempts.some(attempt => attempt.actionId === action.actionId && attempt.status === 'terminal')) {
      return serialize(async () => {
        const observed = await inspect(state.operationId);
        if (stop.aborted || !observed.attempts.some(attempt =>
          attempt.actionId === action.actionId && attempt.status === 'terminal')) return false;
        const failure = await commit(observed, observed.revision);
        if (failure) throw failure.error;
        return true;
      });
    }
    if (!acceptedWorkerAllowed(current, action.actionId)) return false;
    /** @type {readonly import('../core/ports.js').CatalogEntry[]} */
    let entries;
    try {
      entries = await execution.catalog.list();
    } catch {
      if (stop.aborted) return false;
      return recordAction(state.operationId, action, 'action.rejected', 'CAPABILITY_UNAVAILABLE', 'catalog_unavailable', 'adapter');
    }
    const handoff = structuredClone(prepareHandoff(current, action, entries));
    const choice = handoff.kind === 'accepted'
      ? structuredClone(resolveRequestedReasoning(execution.catalog, handoff.handoff.profile, action.reasoningLevel)) : undefined;
    if (choice?.kind === 'rejected') {
      return recordAction(state.operationId, action, 'action.rejected', 'CAPABILITY_UNAVAILABLE',
        'reasoning:' + choice.profileId + ':' + (choice.requestedLevel ?? '(default)') +
        ' available=' + choice.availableLevels.join(','), 'reasoning');
    }
    const executor = handoff.kind === 'accepted' ? providerFor(handoff.handoff.profile) : undefined;
    if (handoff.kind === 'rejected' || !executor) {
      return recordAction(state.operationId, action, 'action.rejected', 'CAPABILITY_UNAVAILABLE',
        handoff.kind === 'rejected' ? handoff.resource : action.profileId,
        handoff.kind === 'rejected' ? handoff.category : 'adapter');
    }
    if (choice?.kind === 'selected' && choice.selection.mode === 'selectable' &&
        executor.supportsReasoningSelection !== true) {
      return recordAction(state.operationId, action, 'action.rejected', 'CAPABILITY_UNAVAILABLE',
        'reasoning:adapter_without_selectable_support:' + action.profileId, 'adapter');
    }
    const reserved = await reserve(state.operationId, stop, action.actionId);
    if (!reserved.attemptId) {
      if (reserved.known) return reserved.state.attempts.some(attempt =>
        attempt.actionId === action.actionId && attempt.status === 'terminal');
      if (!stop.aborted && acceptedWorkerAllowed(reserved.state, action.actionId)) {
        return recordAction(state.operationId, action, 'action.deferred', 'RESOURCE_LIMIT', reserved.resource, 'resource');
      }
      return false;
    }
    const attemptId = reserved.attemptId;
    try {
      const invocation = { ...handoff.handoff, reasoning: choice?.kind === 'selected' ? choice.selection : undefined,
        workspaceContext: workspaceContextFor(state) };
      const response = await invoke(reserved.state, attemptId, stop, execution, undefined, invocation, executor, lookups, action);
      await serialize(async () => {
        const current = await inspect(state.operationId);
        const receipt=ordinaryReceipt(current,response);
        return response.recordLate(await transition(current,receipt,
          {workerReport:{reported:response.reportedFindings,scope:response.workerFindingScope}}));
      });
      return true;
    } finally {
      releaseAttempt(attemptId, state.operationId, stop);
    }
  }

  /** Construct the ordinary receipt from all accepted bodies, without writing
   * a second copy of independently registered observations.
   * @param {Operation} state @param {{outcome:Outcome,certainty:import('../core/operation.js').DispatchCertainty,observations:readonly Observation[],resultRef?:string,publicationAttempted?:boolean}} response */
  function ordinaryReceipt(state,response){
    const known=response.publicationAttempted?state.events.flatMap(event=>event.kind==='findings.published'&&
      event.attemptId===response.outcome.attemptId?event.observations??[]:[]):[];
    const registration=registerObservations(known,response.observations);
    if(registration.conflicts.length)throw new OrchestrationError('IDENTITY_CONFLICT','Conflicting accepted observation identity');
    const reused=registration.registeredObservationRefs;
    return {kind:/** @type {const} */('attempt.outcome'),outcome:response.outcome,dispatchCertainty:response.certainty,
      observations:registration.observations,resultRef:response.resultRef,
      ...(reused.length&&response.certainty!=='not_sent'&&{registeredObservationRefs:reused})};
  }

  /**
   * @param {Operation} state
   * @param {OutcomeEvidence & {dispatchCertainty: import('../core/operation.js').DispatchCertainty}} receipt
   * @param {unknown} reported @param {WorkerFindingScope|undefined} workerScope
   */
  function receiveWorkerFindings(state, receipt, reported,workerScope) {
    if (reported === undefined) return undefined;
    const attemptId = receipt.outcome.attemptId;
    const author = state.attempts.find(item => item.attemptId === attemptId)?.route?.profileId;
    const parsed = decode(findings, reported);
    if (parsed.kind === 'accepted' && author && workerScope?.attemptId===attemptId && receipt.dispatchCertainty !== 'not_sent') {
      const refs = evidenceRefs(state.request.requestId, state.events);
      recordObservationRefs(refs, receipt);
      const bodies=receipt.observations??[];
      // Historical observations can disambiguate a spelling, not grant it.
      const scope = scopedEvidenceAliases([...attemptObservations(state.events,attemptId),...bodies], receipt.outcome.outputRefs, refs);
      const bound = bindFindingEvidence(parsed.value, scope.resolve);
      if (!scope.ambiguous && workerFindingRelationsAllowed(workerScope,bound,bodies,true) &&
          !admitFindings(refs, bound, '$.findings', author)) return bound;
    }
    trace(state, 'worker.findings_invalid_proposal', 'INVALID_PROPOSAL', attemptId);
  }

  /** @param {string} operationId @param {Action} action @param {'action.rejected' | 'action.deferred'} kind
   * @param {ReasonCode} code @param {string} [resource]
   * @param {import('../core/operation.js').ActionFailureCategory} [category]
   */
  async function recordAction(operationId, action, kind, code, resource, category) {
    return serialize(async () => {
      let current = await transition(await inspect(operationId), {kind, actionId:action.actionId, code, resource, category});
      const orphan = current.attempts.find(attempt => attempt.actionId === action.actionId &&
        attempt.status === 'reserved' && !liveAttempts.has(attempt.attemptId));
      if (orphan) {
        current = await transition(current, {kind:'attempt.outcome', dispatchCertainty:'not_sent',
          outcome:failedOutcome(orphan.attemptId, code, false)});
      }
      // Acknowledged terminal receipt, not successful external execution,
      // satisfies after_terminal and can wake a selected wait target.
      return current.attempts.some(attempt => attempt.actionId === action.actionId && attempt.status === 'terminal');
    });
  }

  /** @param {Operation} state @param {Decision} decision */
  function planRound(state, decision) {
    const known = state.events.flatMap(event => event.kind === 'controller.responded'
      ? event.admissions?.flatMap(item => item.kind === 'accepted' ? [item.action] : []) ?? [] : []);
    if (decision.cancellations.some(id => !known.some(action => action.actionId === id))) {
      return { error: /** @type {FieldError} */ ({
        code: 'INVALID_PROPOSAL', path: '$.cancellations', expected: 'ids of previously admitted actions',
      }) };
    }
    const attempted=new Set(state.attempts.map(attempt=>attempt.actionId));
    const unavailable=new Set();
    // Only dependencies actually proposed need a withdrawal proof; do not
    // rescan the journal for every historically admitted Action.
    const unattemptedDependencies=new Set(decision.additions.flatMap(action=>action.dependsOn.map(edge=>edge.actionId)).filter(id=>!attempted.has(id)));
    for(const id of unattemptedDependencies)
      if(workerAuthorityWithdrawn(state.events,id) || decision.cancellations.includes(id))unavailable.add(id);
    const admissions = admitActions(known, decision.additions,unavailable);
    const newlyAdmitted = admissions.flatMap(item => item.kind === 'accepted' ? [item.action] : []);
    const actions = new Map([...known, ...newlyAdmitted].map(action => [action.actionId, action]));
    const rejected = new Set(admissions.flatMap(item => item.kind === 'rejected' ? [item.actionId] : []));
    const selected = [];
    const waitingFor = new Set();
    const terminals = new Set(state.attempts.filter(attempt => attempt.status === 'terminal').map(attempt => attempt.actionId));
    for (const target of decision.waitPolicy?.targets ?? []) {
      const actionId = target.kind === 'attempt'
        ? state.attempts.find(attempt => attempt.attemptId === target.id)?.actionId : target.id;
      const action = actionId === undefined ? undefined : actions.get(actionId);
      if (actionId === undefined || (!action && !rejected.has(actionId))) {
        return { error: /** @type {FieldError} */ ({
          code: 'INVALID_PROPOSAL', path: '$.waitPolicy.targets', expected: 'ids of known or proposed actions or their attempts',
        }) };
      }
      waitingFor.add(actionId);
      if (action && !rejected.has(actionId)) {
        // A terminal receipt is still a usable dependency/result. An
        // unstarted withdrawn Action is not a pending execution target.
        if(!terminals.has(actionId)&&(workerAuthorityWithdrawn(state.events,actionId)||
          (decision.cancellations.includes(actionId)&&!attempted.has(actionId)&&!decision.finalAssessment)))
          return {error:/** @type {FieldError} */({code:'INVALID_PROPOSAL',path:'$.waitPolicy.targets',expected:'a pending authorized action or a recorded terminal result'})};
        selected.push(action);
      }
    }
    const newResult = state.events.some((event, index) => index + 1 > decision.contextCursor && event.kind === 'attempt.outcome' &&
      state.attempts.some(attempt => attempt.attemptId === event.outcome.attemptId && waitingFor.has(attempt.actionId)));
    if (decision.waitPolicy && !newResult && !rejected.size && [...waitingFor].every(id => terminals.has(id))) {
      return { error: /** @type {FieldError} */ ({
        code: 'INVALID_PROPOSAL', path: '$.waitPolicy.targets', expected: 'at least one pending action or unseen result',
      }) };
    }
    return { admissions, selected: [...new Set(selected)], newlyAdmitted, actions, newResult };
  }

  /** @param {string} operationId @param {AbortSignal} stop @param {Map<string, PendingAction>} pending @param {Execution} execution
   * @param {ReadonlyMap<string, LookupStatus>} [lookups]
   */
  async function drive(operationId, stop, pending, execution, lookups) {
    const { profile } = execution;
    /** @type {FieldError | undefined} */
    let correction;
    const initial = await inspect(operationId);
    const lastCorrection = initial.events.findLast(event =>
      event.kind === 'controller.invalid_proposal' || event.kind === 'controller.responded' || event.kind === 'operation.continued');
    if (lastCorrection?.kind === 'controller.invalid_proposal') correction = lastCorrection.reason;
    while (!stop.aborted) {
      const cleanup = stoppedControllerCleanup.get(operationId);
      const timeout = execution.invocationTimeoutMs;
      const cleanupDeadline = cleanup && timeout !== null ? clock.monotonicNow() + timeout : undefined;
      if (controllerAdmission(true,cleanup?'pending':'detached')==='WAIT_LOCAL' && cleanup) {
        const waiting = Promise.withResolvers();
        const endWait = () => waiting.resolve(undefined);
        const maxWait = Math.min(timeout ?? 2_000,2_000);
        let clearWait = schedule(maxWait, expire);
        function expire() {
          // A real timer can wake slightly before the monotonic deadline.
          // Recheck only when its limit was the finite invocation budget.
          const remaining = timeout !== null && timeout <= 2_000 && cleanupDeadline !== undefined
            ? cleanupDeadline - clock.monotonicNow() : 0;
          if (remaining > 0 && !stop.aborted) clearWait = schedule(Math.ceil(remaining),expire);
          else endWait();
        }
        stop.addEventListener('abort',endWait,{once:true});
        if (stop.aborted) endWait();
        try { await Promise.race([cleanup,waiting.promise]); }
        finally {
          clearWait();
          stop.removeEventListener('abort',endWait);
        }
      }
      const reserved = await reserve(operationId, stop, undefined,
        cleanupDeadline === undefined ? undefined : {deadline:cleanupDeadline,generation:initial.generation});
      if (!reserved.attemptId) return reserved.state;
      const attemptId = reserved.attemptId;
      /** @type {{selected: Action[], newlyAdmitted: Action[], actions: ReadonlyMap<string, Action>,
       *   policy: 'all_requested' | 'next_completion', newResult: boolean} | undefined} */
      let selection;
      /** @type {Promise<boolean>[]} */
      let settleCancellation = [];
      const response = await invoke(reserved.state, attemptId, stop, execution, correction, undefined, undefined, lookups, undefined, cleanupDeadline)
        .catch(error => {
          releaseAttempt(attemptId, operationId, stop);
          throw error;
        });
      const next = await serialize(async () => {
        const current=await inspect(operationId);
        const stale=stop.aborted||current.generation!==reserved.state.generation;
        const stopController=!stale&&current.status==='active'&&response.outcome.terminal!=='completed';
        const cancellation = current.events.findLast(event => event.kind === 'operation.cancelled');
        const addressedStop = current.generation === reserved.state.generation && current.status === 'cancelled' &&
          cancellation?.preserveControllerSession === true && userStops.has(stop);
        const stoppedBinding = addressedStop && (response.outcome.diagnostics[0]?.code === 'CANCELLED' ||
            (response.outcome.terminal === 'completed' && response.certainty === 'sent'));
        const keepBinding = (stoppedBinding ||
          (!stale && current.status === 'active' && response.outcome.terminal === 'completed' && response.certainty === 'sent'))
          ? response.controllerBinding : undefined;
        const receipt = ordinaryReceipt(current,response);
        const ordinary = {...receipt, ...(stopController && {controllerStop: /** @type {const} */ (true)}),
          ...(response.controllerSetupDeliveryOnly && {controllerSetupDeliveryOnly:response.controllerSetupDeliveryOnly})};
        const settlement = response.completedReplacementFrom && (!addressedStop || response.completedReplacementAbsent) &&
          !keepBinding && !hasRestoreEvidence(response.restoreEvidence) &&
          {...ordinary,controllerCompletedReplacementFrom:response.completedReplacementFrom};
        const evidence = {...ordinary, ...response.restoreEvidence};
        const route = current.attempts.find(item => item.attemptId === attemptId)?.route;
        const keepEvidence = (stopController || current.status === 'cancelled') && !keepBinding && route &&
          hasRestoreEvidence(response.restoreEvidence) &&
          authority.authorize(current.authorityRef, route.profileId) === 'ALLOWED' &&
          admitsControllerRestoreEvidence(current, evidence, store.legacyControllerEvidence);
        const keepContinuity = keepEvidence || response.controllerSetupDeliveryOnly ? undefined :
          (addressedStop || stopController ? response.controllerUntransferredFrom : undefined) ??
            ((stopController || addressedStop) && !keepBinding && confirmsControllerRestoreRefusal(receipt)
              ? response.priorControllerSource : undefined);
        const keepSettlement=settlement && route && authority.authorize(current.authorityRef,route.profileId)==='ALLOWED' &&
          admitsControllerRestoreEvidence(current,settlement,store.legacyControllerEvidence);
        let state=await transition(current,{...(keepSettlement ? settlement : keepEvidence ? evidence : ordinary),
          ...(keepBinding && {controllerBinding:keepBinding}),
          ...(keepContinuity && {controllerUntransferredFrom:keepContinuity})});
        if (keepBinding) response.acknowledgeControllerBinding?.();
        if (!stale && state.status === 'active' && response.outcome.terminal !== 'completed') {
          state = await technicalWait(state, {
            code: response.outcome.diagnostics[0]?.code ?? 'PROTOCOL_ERROR',
            operationId, attemptId, actionId: attemptId, effect: response.outcome.effect, dispatchCertainty: response.certainty,
            ...response.reasoningFailure,...response.featureFailure,...response.contentFailure,
            ...(response.recoveryResource && {profileId:profile.profileId, resource:response.recoveryResource}),
          });
        }
        state = await response.recordLate(state);
        if (stale||state.status !== 'active') return state;
        // Text parsing facts are supplied only by the adapter; structured
        // ProviderPort results still use the authoritative Decision decoder.
        /** @type {ReturnType<typeof decodeDecision>} */
        const parsed = response.decisionTextError ? { kind: 'rejected', reason: {
          code: 'INVALID_PROPOSAL', path: '$', expected: {
            invalid_json: 'valid JSON', non_object: 'a JSON object', depth: 'JSON nesting depth at most 16',
          }[response.decisionTextError],
        }} : response.controllerDeclaration?.kind === 'intent'
          ? materializeControllerIntent(response.controllerDeclaration.value,
            {operationId,attemptId,contextCursor:response.contextCursor,profileId:profile.profileId})
          : response.controllerDeclaration?.kind === 'invalid'
            ? {kind:'rejected',reason:response.controllerDeclaration.reason}
            : response.controllerDeclaration?.kind === 'conflict'
              ? {kind:'rejected',reason:{code:'INVALID_PROPOSAL',path:'$.replaces',
                expected:'one unambiguous corrected ControllerIntent proposal'}}
              : response.controllerDeclaration?.kind === 'missing'
                ? {kind:'rejected',reason:{code:'INVALID_PROPOSAL',path:'$',
                  expected:'a ControllerIntent submission before native end_turn'}}
                : decodeDecision(response.output);
        // Category is taken from the actual parser/decoder/admission boundary.
        // It is not inferred from the natural-language Controller output.
        const rejectionCategory = response.decisionTextError ??
          (parsed.kind === 'rejected' ? 'schema_invalid' : 'admission_invalid');
        correction = parsed.kind === 'rejected' ? parsed.reason : undefined;
        if (parsed.kind === 'accepted') {
          const refs = evidenceRefs(state.request.requestId, state.events);
          const scope = scopedEvidenceAliases(response.observations, response.outcome.outputRefs, refs);
          const { resolve } = scope;
          const proposedFindings = response.attachmentSources && new Set(parsed.value.findings?.map(findingRef));
          const selectedSources = response.attachmentSources &&
            workerSourceIdentities(state,[...response.attachmentSources.keys()].map(resolve));
          const changedAttachmentSource = response.attachmentSources &&
            [...response.attachmentSources].find(([ref, bound]) => {
              const address = resolve(ref);
              const source = selectedSources?.get(address);
              const identity = proposedFindings?.has(address) ? 'proposed-finding' : source;
              return identity === 'ambiguous' || JSON.stringify([address,identity]) !== bound;
            });
          const value = {
            ...parsed.value,
            additions: parsed.value.additions.map(action => ({...action, ...canonicalWorkerSelection(action, resolve)})),
            findings: parsed.value.findings && bindFindingEvidence(parsed.value.findings, resolve),
            finalAssessment: parsed.value.finalAssessment && bindAssessmentEvidence(parsed.value.finalAssessment, resolve),
          };
          const assessment = value.finalAssessment;
          const evidenceError = admitFindings(refs, value.findings ?? [], '$.findings', profile.profileId)
            ?? (assessment && checkAssessment(refs, assessment, profile.profileId));
          const live = new Set([...pending.keys(), ...state.attempts.filter(attempt=>attempt.status!=='terminal').map(attempt=>attempt.actionId)]);
          if (value.operationId !== operationId) {
            correction = { code: 'INVALID_PROPOSAL', path: '$.operationId', expected: 'the current operation id' };
          } else if (value.contextCursor > response.contextCursor) {
            correction = { code: 'INVALID_PROPOSAL', path: '$.contextCursor', expected: 'an observed revision' };
          } else if (value.waitPolicy && value.clarification) {
            correction = { code: 'INVALID_PROPOSAL', path: '$', expected: 'a clarification, final assessment or action wait policy' };
          } else if (assessment && !value.waitPolicy && [...live].some(id => !value.cancellations.includes(id))) {
            correction = { code: 'INVALID_PROPOSAL', path: '$.finalAssessment', expected: 'an explicit wait or cancellation for each pending action' };
          } else if (value.acceptedActionIds?.some(id => !state.attempts.some(attempt =>
            attempt.actionId === id && attempt.status === 'terminal' && attempt.attemptId !== attempt.actionId))) {
            correction = { code: 'INVALID_PROPOSAL', path: '$.acceptedActionIds', expected: 'ids of terminal actions' };
          } else if (changedAttachmentSource) {
            correction = {code:'INVALID_PROPOSAL', path:'$.additions',
              expected:'a currently available canonical reference where the source identity changed: ' + changedAttachmentSource[0]};
          } else if (scope.ambiguous) {
            correction = { code: 'INVALID_PROPOSAL', path: '$', expected: 'explicit internal references for ambiguous evidence names' };
          } else if (evidenceError) {
            correction = evidenceError;
          } else if (state.events.some(event => event.kind === 'controller.responded' && event.decision.decisionId === value.decisionId)) {
            const prior = state.events.find(event => event.kind === 'controller.responded' &&
              event.decision.decisionId === value.decisionId);
            if (prior?.kind === 'controller.responded' && prior.attemptId === attemptId &&
                sameRecord(prior.decision, value)) {
              // Same trusted receipt was already admitted: no second planRound,
              // reservation, cancellation or Worker dispatch.
              return state;
            }
            // Identity reuse with different content or attempt provenance is
            // a technical conflict, not a made-up model schema violation.
            return technicalWait(state, { code:'IDENTITY_CONFLICT', operationId,
              attemptId, actionId:attemptId, effect:response.outcome.effect,
              dispatchCertainty:response.certainty });
          } else {
            const round = planRound(state, value);
            if (round.error) correction = round.error;
            else {
              const admissions=round.admissions.map(item=>item.kind==='accepted'&&execution.workerApproval
                ? {...item,approval:{choice:execution.settings?.approvalMode,setting:execution.workerApproval(item.action.profileId,execution.settings?.approvalMode)}}:item);
              state = await transition(state, { kind: 'controller.responded', decision: value, attemptId, admissions });
              // Once the Decision is acknowledged, all named actions lose
              // dispatch authority even if a subsequent technical write fails.
              const withdrawn = new Set(value.cancellations);
              for (const actionId of withdrawn) pending.get(actionId)?.stop.abort('superseded');
              if (withdrawn.size) releaseSlot();
              for (const actionId of withdrawn) {
                state = await transition(state, { kind: 'action.cancelled', actionId, source: 'superseded' });
              }
              if (assessment && !value.waitPolicy && state.attempts.some(attempt=>attempt.status!=='terminal'&&!liveAttempts.has(attempt.attemptId))) {
                state=await settleOrphans(state);
              }
              // Runtime idleness alone does not close an explicitly selected
              // historical Action. A same-Decision withdrawal removes its
              // authority, but cannot settle any still-live Attempt.
              if (assessment && !live.size && (!value.waitPolicy || !round.selected.some(action =>
                !state.attempts.some(attempt => attempt.actionId === action.actionId && attempt.status === 'terminal') &&
                acceptedWorkerAllowed(state, action.actionId)))) return finishAssessment(state, assessment, value.decisionId);
              if (assessment && value.waitPolicy && acceptedFinalAssessment(state)) {
                // All admitted attempts were terminal before the Decision.
                // Any remaining task here is technical cleanup, not work the
                // model requested to await and assess on a new turn.
                settleCancellation=[...pending.values()].map(task=>task.completion);
                return state;
              }
              if (assessment) {
                settleCancellation = [...pending.entries()].flatMap(([id, task]) =>
                  value.cancellations.includes(id) ? [task.completion] : []);
              }
              if (value.clarification) return transition(state, { kind: 'operation.waiting', waiting: {
                kind: 'question', questionId: 'question:' + ids.newId(), question: value.clarification.question,
              } });
              if (value.waitPolicy) selection = {
                ...round, policy: value.waitPolicy.kind,
              };
              else if (round.newlyAdmitted.length) selection = {
                ...round, selected: [], policy: 'next_completion', newResult: true,
              };
              return state;
            }
          }
        }
        if (!correction) correction = {code:'INVALID_PROPOSAL',path:'$',expected:'a valid Decision'};
        // The decoder's path can contain an arbitrary unknown key. Keep the
        // technical correction bounded; never persist the rejected body here.
        correction = boundedFieldError(correction);
        const rejectedState = await transition(state, {kind:'controller.invalid_proposal', attemptId,
          decisionId:parsed.kind === 'accepted' ? parsed.value.decisionId : undefined,
          category:rejectionCategory, reason:correction, result: response.declaredResult});
        const threshold = decisionRecovery(rejectedState).thresholdRejection;
        return threshold ? technicalWait(rejectedState, decisionRecoveryReason(rejectedState, threshold)) : rejectedState;
      }).finally(() => releaseAttempt(attemptId, operationId, stop));
      if(stop.aborted)return next;
      if (next.status !== 'active') {
        if (controllerFailureWaiting(next)) {
          await runRecoveredWorkers(next, pending, execution, lookups);
          return inspect(operationId);
        }
        return next;
      }
      if (settleCancellation.length) await Promise.all(settleCancellation);
      if (selection) await runActionRound(selection.selected, selection.newlyAdmitted, selection.actions, next,
        (action, signal) => dispatchWorker(next, action, signal, execution, lookups),
        (action, code, resource) => recordAction(operationId, action, 'action.deferred', code, resource),
        pending, selection.policy, selection.newResult);
    }
    return inspect(operationId);
  }

  return { submit, resume, inspect, inspectFinding, findRequest, bindHistoricalResponse, cancel, settleOrphan, closeOwnedOperation,
    subscribeActivity: activity.subscribe, attachActivity: activity.attach, close };
}
