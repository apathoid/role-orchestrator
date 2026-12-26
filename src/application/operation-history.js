import { userTextProjection } from './user-content.js';
import { eventFindings, findingRef, observationOwner } from '../core/finding.js';
import { observation } from '../core/observation.js';
/** @import {ContextItem} from '../core/observation.js' */
/** @import {Operation} from '../core/operation.js' */
/** @import {LookupStatus} from './recovery.js' */

/** Keep the latest matching rows in traversal order with an exact total.
 * @template T @param {Iterable<T>} rows @param {number} limit */
function latestFacts(rows, limit) {
  /** @type {T[]} */ const items = [];
  let total = 0;
  for (const row of rows) {
    items[Number.isFinite(limit) ? total % limit : total] = row;
    total++;
  }
  const start = total > limit ? total % limit : 0;
  return { items: start ? [...items.slice(start), ...items.slice(0, start)] : items, total };
}

/** @param {Operation} state @param {ReadonlyMap<string, LookupStatus>} [lookups] @param {number} [limit] */
export function coordinationFactWindow(state, lookups, limit=Infinity) {
  function* unresolved() {
    for (const attempt of state.attempts) {
      if (attempt.outcome?.terminal !== 'unknown' &&
          (attempt.status === 'terminal' || attempt.dispatchCertainty === 'not_sent')) continue;
      yield { attemptId: attempt.attemptId, actionId: attempt.actionId,
        profileId: attempt.route?.profileId, providerId: attempt.route?.providerId,
        idempotencyKeyAvailable: Boolean(attempt.route?.idempotencyKey),
        dispatchCertainty: attempt.dispatchCertainty, effect: attempt.outcome?.effect ?? 'unknown',
        statusLookup: lookups?.get(attempt.attemptId) ?? 'not_checked' };
    }
  }
  function* uncertain() {
    for (const attempt of state.attempts) {
      if (attempt.status !== 'terminal' || attempt.outcome?.terminal === 'unknown' ||
          (attempt.outcome?.effect !== 'unknown' && attempt.outcome?.effect !== 'possible')) continue;
      yield { attemptId: attempt.attemptId, actionId: attempt.actionId,
        terminal: attempt.outcome.terminal, effect: attempt.outcome.effect,
        dispatchCertainty: attempt.dispatchCertainty };
    }
  }
  function* cancelled() {
    for (const event of state.events) {
      if (event.kind === 'action.cancelled') yield { actionId: event.actionId, source: event.source };
    }
    for (const attempt of state.attempts) {
      if (attempt.cancellation) yield { attemptId: attempt.attemptId, actionId: attempt.actionId, source: attempt.cancellation };
    }
  }
  const unresolvedAttempts = latestFacts(unresolved(), limit);
  const effectUncertainties = latestFacts(uncertain(), limit);
  const cancellations = latestFacts(cancelled(), limit);
  return {
    facts: { unresolvedAttempts: unresolvedAttempts.items, effectUncertainties: effectUncertainties.items,
      cancellations: cancellations.items },
    totals: { unresolvedAttempts: unresolvedAttempts.total, effectUncertainties: effectUncertainties.total,
      cancellations: cancellations.total },
  };
}

/** @param {Operation} state @param {ReadonlyMap<string, LookupStatus>} [lookups] */
export function coordinationFacts(state, lookups) {
  return coordinationFactWindow(state, lookups).facts;
}

/** The same first-registration projection is used for history and the
 * invocation-local acknowledged own-publication view.
 * @param {Extract<import('../core/operation.js').Event,{kind:'findings.published'}>} event
 * @param {number} revision @returns {ContextItem[]} */
export function publicationContextItems(event,revision){
  const bodies=event.observations??[];
  return [...bodies.map((item,index)=>({...item,attemptId:event.attemptId,receivedSequence:{revision,index}})),
    ...event.findings.map((item,index)=>({...observation({ref:findingRef(item),completeness:'complete',value:item},
      {kind:'model',sourceId:item.author,receivedAt:event.receivedAt}),
      kind:/** @type {const} */('finding'),attemptId:event.attemptId,receivedSequence:{revision,index:bodies.length+index}}))];
}

/** @typedef {{item:ContextItem,laterOutput:boolean}} ReplacedPointer */
/** @param {Operation} state @param {number} [throughRevision] @param {boolean} [projectText]
 * @param {Map<string,ReplacedPointer>} [replacedPointers] @returns {ContextItem[]} */
export function operationHistory(state, throughRevision = state.events.length,projectText=false,replacedPointers) {
  const events = throughRevision === state.events.length ? state.events : state.events.slice(0, throughRevision);
  /** @type {ContextItem[]} */
  const items = [
    { ...observation({ ref: state.request.requestId, completeness: 'complete', value: projectText?userTextProjection(state.request):state.request.text },
      { kind: 'user', sourceId: state.request.requestId, receivedAt: state.acceptedAt }),
    receivedSequence: { revision: 0, index: 0 } },
  ];
  appendUserContent(state.request,0,state.acceptedAt);
  const observedOwners = new Map(events.flatMap(event => event.kind === 'attempt.outcome'||event.kind==='findings.published'
    ? (event.observations ?? []).map(item => [item.ref, observationOwner(event)])
    : []));
  /** @type {Map<string, string>} */
  const owners = new Map();
  for (const [index, event] of events.entries()) {
    const revision = index + 1;
    let offset = 0;
    if(event.kind==='findings.published'){
      const published=publicationContextItems(event,revision);
      items.push(...published);
      for(const item of event.observations??[])owners.set(item.ref,event.attemptId);
      continue;
    }
    if (event.kind === 'attempt.outcome') {
      const attemptId=event.outcome.attemptId;
      for (const [index, item] of (event.observations ?? []).entries()) {
        items.push({ ...item, attemptId, receivedSequence: { revision, index } });
        owners.set(item.ref, attemptId);
      }
      offset = event.observations?.length ?? 0;
    } else if (event.kind === 'controller.responded') {
      append('decision:' + event.decision.decisionId, event.decision, 'model', event.decision.decisionId);
      offset = 1;
    } else if (event.kind === 'operation.waiting' && event.waiting.kind === 'question') {
      append(event.waiting.questionId, event.waiting.question, 'model', event.waiting.questionId);
    } else if (event.kind === 'operation.finished') {
      append('assessment:' + event.eventId, event.assessment, 'model', event.assessment.author);
    } else if (event.kind === 'operation.continued') {
      append(event.input.requestId, projectText?userTextProjection(event.input):event.input.text, 'user', event.input.requestId);
      appendUserContent(event.input,revision,event.receivedAt);
    }

    const findings = eventFindings(event);
    if (findings) {
      const attemptId = event.kind === 'attempt.outcome' ? event.outcome.attemptId
        : event.kind === 'controller.responded' ? event.attemptId : undefined;
      for (const [index, item] of findings.entries()) {
        items.push({
          ...observation({ ref: findingRef(item), completeness: 'complete', value: item },
            { kind: 'model', sourceId: item.author, receivedAt: event.receivedAt }),
          kind: 'finding', attemptId, receivedSequence: { revision, index: offset + index },
        });
      }
    }

    if (event.kind === 'attempt.outcome') {
      offset += findings?.length ?? 0;
      /** @type {ReplacedPointer | undefined} */
      let lastReplaced;
      for (const { ref, providerRef, source, kind } of event.outcome.outputRefs) {
        if (owners.get(ref) === event.outcome.attemptId) continue;
        owners.set(ref, event.outcome.attemptId);
        // Reserve the event-local position even when a later observation
        // supersedes this output-only placeholder in the current projection.
        const position = offset++;
        if(lastReplaced)lastReplaced.laterOutput=true;
        const replaced=observedOwners.get(ref)===event.outcome.attemptId;
        if(replaced&&!replacedPointers)continue;
        /** @type {ContextItem} */
        const item={ref,...(providerRef===undefined?{}:{providerRef}),source,outputKind:kind,
          completeness:'unavailable',unavailableReason:'payload',attemptId:event.outcome.attemptId,
          receivedSequence:{revision,index:position}};
        if(replaced){
          lastReplaced={item,laterOutput:false};
          replacedPointers?.set(revision+':'+position,lastReplaced);
        }else items.push(item);
      }
    }

    /** @param {string} ref @param {unknown} value @param {'user' | 'model'} kind @param {string} sourceId */
    function append(ref, value, kind, sourceId) {
      items.push({
        ...observation({ ref, value, completeness: 'complete' }, { kind, sourceId, receivedAt: event.receivedAt }),
        receivedSequence: { revision, index: 0 },
      });
    }
  }
  /** User-content identity is an addressable historical record, not evidence
   * or an artifact fetch that encodes a picture as ordinary text.
   * @param {Pick<import('../core/contracts.js').Request,'requestId'|'content'|'agentSkill'>} turn
   * @param {number} revision @param {number} [receivedAt]
   */
  function appendUserContent(turn,revision,receivedAt){
    for(const [index,item] of (turn.content??[]).entries()){
      if(item.kind==='text')continue;
      items.push({...observation({ref:item.ref,completeness:'complete',value:{kind:item.kind,requestId:turn.requestId,
        mediaType:item.mediaType,uri:item.uri,size:item.payload?.size,nativeContent:true}},
        {kind:'user',sourceId:turn.requestId,receivedAt}),receivedSequence:{revision,index:index+1}});
    }
    if(turn.agentSkill)items.push({...observation({ref:'host:user-skill:'+turn.requestId,completeness:'complete',value:turn.agentSkill},
      {kind:'user',sourceId:turn.requestId,receivedAt}),receivedSequence:{revision,index:(turn.content?.length??0)+1}});
  }
  // Stores other than the local snapshot adapter must not expose either
  // record when handed an ambiguous legacy history.
  /** @type {Map<string, ContextItem>} */
  const indexed = new Map();
  for (const item of items) {
    indexed.set(item.ref, indexed.has(item.ref)
      ? { ref: item.ref, source: 'host_observed', completeness: 'unavailable', unavailableReason: 'ambiguous',
        receivedSequence: indexed.get(item.ref)?.receivedSequence }
      : item);
  }
  return [...indexed.values()];
}

/**
 * Project ordinary report attribution only onto selected items. Receipt facts
 * are intentionally not the authoritative (possibly merged) Attempt outcome.
 * @param {Operation} state
 * @param {Map<string,number>} [latestReceiptRevision] invocation-local delivery boundary facts
 */
export function resultAttribution(state,latestReceiptRevision){
  const attempts=new Map(state.attempts.map(attempt=>[attempt.attemptId,attempt]));
  /** @type {Map<string,NonNullable<ContextItem['resultAttribution']>>} */
  const links=new Map();
  for(const [index,event] of state.events.entries()){
    if(event.kind!=='attempt.outcome'||!event.resultRef)continue;
    const attempt=attempts.get(event.outcome.attemptId);
    if(!attempt)continue;
    latestReceiptRevision?.set(event.resultRef,index+1);
    const prior=links.get(event.resultRef);
    links.set(event.resultRef,{actionId:attempt.actionId,profileId:attempt.route?.profileId,
      reports:[...(prior?.reports??[]),{eventId:event.eventId,terminal:event.outcome.terminal,
        effect:event.outcome.effect,dispatchCertainty:event.dispatchCertainty,late:event.late}]});
  }
  return links;
}
