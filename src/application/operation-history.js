import { coordinationOnly } from './observation-visibility.js';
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

/** @typedef {{refs: ReadonlySet<string>, inline: ReadonlySet<string>, replacedAt?: number, probe?: (ref:string,revision?:number,index?:number)=>void}} HistoryScope */

/** @param {HistoryScope | undefined} scope @param {string} ref */
const selected = (scope,ref) => scope === undefined || scope.refs.has(ref);
/** @param {HistoryScope | undefined} scope @param {string} ref */
const inline = (scope,ref) => scope === undefined || scope.inline.has(ref);

/** Admit a projected row, or register its identity without constructing it.
 * A probe receives every surviving registration (including duplicates) in
 * the ordinary traversal; only output pointers have a position argument.
 * @param {HistoryScope | undefined} scope @param {string} ref
 * @param {number} [revision] @param {number} [index] */
function materialized(scope,ref,revision,index){
  if(!selected(scope,ref))return false;
  if(!scope?.probe)return true;
  scope.probe(ref,revision,index);
  return false;
}

/** Does a visible output follow the original slot in the addressed receipt?
 * Retain only identities from that receipt, and register first/duplicate
 * appearances using the same membership/owner traversal as ordinary
 * history. No peer data/metadata or peer ContextItem wrappers are needed.
 * @param {Operation} state @param {number} revision @param {number} index
 * @param {ReadonlySet<string>} peers */
export function hasLaterVisibleOutput(state,revision,index,peers){
  /** @type {Map<string,boolean>} */ const identities=new Map();
  operationHistory(state,revision,false,undefined,{refs:peers,inline:new Set(),
    probe(ref,rev,pos){
      identities.set(ref,!identities.has(ref)&&rev===revision&&pos!==undefined&&pos>index);
    }});
  for(const candidate of identities.values())if(candidate)return true;
  return false;
}

/** Retrieval-only rows need membership, availability and position, not bodies.
 * @param {ContextItem} item @param {string} attemptId
 * @param {{revision:number,index:number}} position @param {HistoryScope} [scope]
 * @returns {ContextItem}
 */
function observedItem(item,attemptId,position,scope){
  if(inline(scope,item.ref))return {...item,attemptId,receivedSequence:position};
  return {ref:item.ref, source:item.source, completeness:item.completeness,attemptId,receivedSequence:position};
}

/** The same first-registration projection is used for history and the
 * invocation-local acknowledged own-publication view.
 * @param {Extract<import('../core/operation.js').Event,{kind:'findings.published'}>} event
 * @param {number} revision @param {HistoryScope} [scope] @returns {ContextItem[]}
 */
export function publicationContextItems(event,revision,scope){
  /** @type {ContextItem[]} */
  const items=[];
  const bodies=event.observations??[];
  for(const [index,item] of bodies.entries())if(selected(scope,item.ref)&&!coordinationOnly(item)&&materialized(scope,item.ref))
    items.push(observedItem(item,event.attemptId,{revision,index},scope));
  for(const [index,item] of event.findings.entries()){
    const ref=findingRef(item);
    if(!materialized(scope,ref))continue;
    items.push({...observation({ref,completeness:'complete',...(inline(scope,ref)&&{value:item})},
      {kind:'model',sourceId:item.author,receivedAt:event.receivedAt}),
      kind:/** @type {const} */('finding'),attemptId:event.attemptId,receivedSequence:{revision,index:bodies.length+index}});
  }
  return items;
}

/** Shared journal visibility for history and derived work references.
 * Test scope membership before reading metadata; a mere missing body is not
 * evidence of privacy. The optional owner index is needed only by history.
 * @param {Operation} state @param {number} [length]
 * @param {HistoryScope} [scope]
 * @param {Map<string,string|undefined>} [observedOwners]
 */
export function privateObservationRefs(state,length=state.events.length,scope,observedOwners){
  /** @type {Set<string>} */
  const privateRefs=new Set();
  for(let i=0;i<length;i++){
    const event=state.events[i];
    if(event.kind==='attempt.outcome'||event.kind==='findings.published'){
      for(const item of event.observations??[]){
        if(selected(scope,item.ref)){
          if(coordinationOnly(item))privateRefs.add(item.ref);
          observedOwners?.set(item.ref,observationOwner(event));
        }
      }
      if(event.kind==='attempt.outcome')for(const point of event.outcome.outputRefs){
        if(selected(scope,point.ref)&&point.coordinationOnly)privateRefs.add(point.ref);
      }
    }
  }
  return privateRefs;
}

/** @typedef {{item:ContextItem,laterOutput:boolean}} ReplacedPointer */
/** Optional Worker scope preserves the same addresses, ordering and ambiguity
 * rules, but retains only selected refs. Position accounting may also require
 * ownership of preceding pointers in the specific receipts of selected
 * output-only rows; never project those rows or their bodies. All auxiliary
 * collections are local to this projection, not a persisted history index.
 * @param {Operation} state @param {number} [throughRevision] @param {boolean} [projectText]
 * @param {Map<string,ReplacedPointer>} [replacedPointers] @param {HistoryScope} [scope] @returns {ContextItem[]}
 */
export function operationHistory(state, throughRevision = state.events.length,projectText=false,replacedPointers,scope) {
  const length=Math.min(throughRevision,state.events.length);
  /** @type {Map<string,ContextItem>} */
  const indexed = new Map();
  // Preserve the first address of ambiguous legacy records without retaining
  // duplicate wrappers or changing insertion order.
  /** @param {ContextItem} item */
  function add(item){
    indexed.set(item.ref,indexed.has(item.ref)
      ? {ref:item.ref,source:'host_observed',completeness:'unavailable',unavailableReason:'ambiguous',
        receivedSequence:indexed.get(item.ref)?.receivedSequence}
      : item);
  }
  if(materialized(scope,state.request.requestId))add(
    { ...observation({ ref: state.request.requestId, completeness: 'complete',
      ...(inline(scope,state.request.requestId)&&{value:projectText?userTextProjection(state.request):state.request.text}) },
      { kind: 'user', sourceId: state.request.requestId, receivedAt: state.acceptedAt }),
    receivedSequence: { revision: 0, index: 0 } });
  appendUserContent(state.request,0,state.acceptedAt);
  /** @type {Map<string,string|undefined>} */
  const observedOwners = new Map();
  const privateRefs=privateObservationRefs(state,length,scope,observedOwners);

  // Position offset includes unselected earlier pointers which actually
  // registered here, even if a later body supersedes one. Retain owner
  // identities for the prefix of each selected ref's first materialized
  // pointer only. A later ambiguous occurrence retains the first address;
  // repeated reports of the same selected ref need no additional prefix.
  const ownerRefs=scope&&new Set(scope.refs);
  if(ownerRefs&&scope){
    /** @type {Map<string,string>} */
    const candidateOwners=new Map();
    const seen=new Set();
    for(let i=0;i<length;i++){
      const event=state.events[i];
      if(event.kind!=='attempt.outcome'&&event.kind!=='findings.published')continue;
      const attemptId=event.kind==='attempt.outcome'?event.outcome.attemptId:event.attemptId;
      for(const item of event.observations??[])if(scope.refs.has(item.ref)){
        candidateOwners.set(item.ref,attemptId);
        seen.add(item.ref);
      }
      if(event.kind!=='attempt.outcome')continue;
      const refs=event.outcome.outputRefs;
      let last=-1;
      for(const [index,{ref}] of refs.entries()){
        if(!scope.refs.has(ref)||candidateOwners.get(ref)===attemptId)continue;
        candidateOwners.set(ref,attemptId);
        if(observedOwners.get(ref)===attemptId){
          // A scoped positional lookup needs offsets for replaced pointers
          // only in the single receipt addressed by its caller.
          if(replacedPointers&&scope.replacedAt===i+1)last=index;
          continue;
        }
        if(seen.has(ref))continue;
        seen.add(ref);last=index;
      }
      for(let index=0;index<=last;index++)ownerRefs.add(refs[index].ref);
    }
  }

  /** @type {Map<string, string>} */
  const owners = new Map();
  for (let index=0;index<length;index++) {
    const event=state.events[index];
    const revision = index + 1;
    let offset = 0;
    if(event.kind==='findings.published'){
      const published=publicationContextItems(event,revision,scope);
      for(const item of published)add(item);
      for(const item of event.observations??[])if(!ownerRefs||ownerRefs.has(item.ref))owners.set(item.ref,event.attemptId);
      continue;
    }
    if (event.kind === 'attempt.outcome') {
      const attemptId=event.outcome.attemptId;
      for (const [index, item] of (event.observations ?? []).entries()) {
        if(!privateRefs.has(item.ref)&&materialized(scope,item.ref))add(observedItem(item,attemptId,{revision,index},scope));
        if(!ownerRefs||ownerRefs.has(item.ref))owners.set(item.ref,attemptId);
      }
      offset = event.observations?.length ?? 0;
    } else if (event.kind === 'controller.responded') {
      append('decision:' + event.decision.decisionId, event.decision, 'model', event.decision.decisionId);
      offset = 1;
    } else if (event.kind === 'operation.waiting' && event.waiting.kind === 'question') {
      if(selected(scope,event.waiting.questionId))append(event.waiting.questionId,
        inline(scope,event.waiting.questionId)?event.waiting.question:undefined, 'model', event.waiting.questionId);
    } else if (event.kind === 'operation.finished') {
      const ref='assessment:'+event.eventId;
      if(selected(scope,ref)){
        if(scope?.probe)scope.probe(ref);
        else append(ref,event.assessment,'model',event.assessment.author);
      }
    } else if (event.kind === 'operation.continued') {
      // Projecting an ordered user turn joins its text blocks into a new
      // string. Check inline membership before touching any of its text.
      append(event.input.requestId, inline(scope,event.input.requestId)
        ? projectText?userTextProjection(event.input):event.input.text : undefined, 'user', event.input.requestId);
      appendUserContent(event.input,revision,event.receivedAt);
    }

    const findings = eventFindings(event);
    if (findings) {
      const attemptId = event.kind === 'attempt.outcome' ? event.outcome.attemptId
        : event.kind === 'controller.responded' ? event.attemptId : undefined;
      for (const [index, item] of findings.entries()) {
        const ref=findingRef(item);
        if(!materialized(scope,ref))continue;
        add({
          ...observation({ ref, completeness: 'complete', ...(inline(scope,ref)&&{value:item}) },
            { kind: 'model', sourceId: item.author, receivedAt: event.receivedAt }),
          kind: 'finding', attemptId, receivedSequence: { revision, index: offset + index },
        });
      }
    }

    if (event.kind === 'attempt.outcome') {
      offset += findings?.length ?? 0;
      /** @type {ReplacedPointer | undefined} */
      let lastReplaced;
      for (const output of event.outcome.outputRefs) {
        const {ref}=output;
        if (ownerRefs&&!ownerRefs.has(ref)) continue;
        if (owners.get(ref) === event.outcome.attemptId) continue;
        owners.set(ref, event.outcome.attemptId);
        // Reserve the event-local position even when a later observation
        // supersedes this output-only placeholder in the current projection.
        const position = offset++;
        if(privateRefs.has(ref)||!selected(scope,ref))continue;
        if(lastReplaced)lastReplaced.laterOutput=true;
        const replaced=observedOwners.get(ref)===event.outcome.attemptId;
        if(replaced&&(!replacedPointers||(scope&&scope.replacedAt!==revision)))continue;
        if(!replaced&&!materialized(scope,ref,revision,position))continue;
        const {providerRef,source,kind}=output;
        /** @type {ContextItem} */
        const item={ref,...(providerRef===undefined?{}:{providerRef}),source,outputKind:kind,
          completeness:'unavailable',unavailableReason:'payload',attemptId:event.outcome.attemptId,
          receivedSequence:{revision,index:position}};
        if(replaced){
          lastReplaced={item,laterOutput:false};
          replacedPointers?.set(revision+':'+position,lastReplaced);
        }else add(item);
      }
    }

    /** @param {string} ref @param {unknown} value @param {'user' | 'model'} kind @param {string} sourceId */
    function append(ref, value, kind, sourceId) {
      if(!materialized(scope,ref))return;
      add({
        ...observation({ ref, ...(inline(scope,ref)&&{value}), completeness: 'complete' }, { kind, sourceId, receivedAt: event.receivedAt }),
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
      if(item.kind==='text'||!materialized(scope,item.ref))continue;
      add({...observation({ref:item.ref,completeness:'complete',...(inline(scope,item.ref)&&{value:{kind:item.kind,requestId:turn.requestId,
        mediaType:item.mediaType,uri:item.uri,size:item.payload?.size,nativeContent:true}})},
        {kind:'user',sourceId:turn.requestId,receivedAt}),receivedSequence:{revision,index:index+1}});
    }
    const skillRef='host:user-skill:'+turn.requestId;
    if(selected(scope,skillRef)&&turn.agentSkill&&materialized(scope,skillRef))add({...observation({ref:skillRef,completeness:'complete',...(inline(scope,skillRef)&&{value:turn.agentSkill})},
      {kind:'user',sourceId:turn.requestId,receivedAt}),receivedSequence:{revision,index:(turn.content?.length??0)+1}});
  }
  return [...indexed.values()];
}

/**
 * Project ordinary report attribution only onto selected items. Receipt facts
 * are intentionally not the authoritative (possibly merged) Attempt outcome.
 * @param {Operation} state
 * @param {Map<string,number>} [latestReceiptRevision] invocation-local delivery boundary facts
 * @param {ReadonlySet<string>} [scope] selected report references
 * @param {number} [maxReportBytes] Worker presentation ceiling. A suffix
 * longer than this cannot fit in any representation of the handoff.
 */
export function resultAttribution(state,latestReceiptRevision,scope,maxReportBytes){
  const wantedAttempts=scope&&new Set();
  if(wantedAttempts&&scope)for(const event of state.events)
    if(event.kind==='attempt.outcome'&&event.resultRef&&scope.has(event.resultRef))wantedAttempts.add(event.outcome.attemptId);
  const attempts=new Map();
  for(const attempt of state.attempts)
    if(!wantedAttempts||wantedAttempts.has(attempt.attemptId))attempts.set(attempt.attemptId,attempt);
  /** @typedef {NonNullable<ContextItem['resultAttribution']>} Attribution */
  /** @typedef {Attribution['reports'][number]} Report */
  /** @type {Map<string,Omit<Attribution,'reports'> & {reports: Report[]}>} */
  const links=new Map();
  /** @typedef {{entries: ({report:Report,bytes:number}|undefined)[],head:number,bytes:number,total:number}} ReportWindow */
  /** @type {Map<string,ReportWindow>} */
  const windows=new Map();
  /** Retain the longest contiguous report suffix which could possibly fit.
   * If a report alone cannot fit, no suffix containing it can fit either.
   * Drop it and every prior report while preserving the original count.
   * @param {string} ref @param {Report} report @param {number} limit
   */
  function retain(ref,report,limit){
    let window=windows.get(ref);
    if(!window){window={entries:[],head:0,bytes:0,total:0};windows.set(ref,window);}
    window.total++;
    // A JSON string is never shorter than its UTF-16 length in UTF-8 bytes.
    // Avoid serializing a known impossible identifier to find its exact size.
    const bytes=report.eventId.length>limit?Infinity:Buffer.byteLength(JSON.stringify(report));
    if(bytes>limit){
      window.entries=[];window.head=0;window.bytes=0;return;
    }
    const charge=bytes+1; // element plus separator; the last separator is free
    while(window.head<window.entries.length&&window.bytes+charge-1>limit){
      const removed=window.entries[window.head];
      if(removed)window.bytes-=removed.bytes;
      window.entries[window.head++]=undefined;
    }
    window.entries.push({report,bytes:charge});
    window.bytes+=charge;
    if(window.head*2>=window.entries.length){
      window.entries=window.entries.slice(window.head);window.head=0;
    }
  }
  for(const [index,event] of state.events.entries()){
    if(event.kind!=='attempt.outcome'||!event.resultRef||(scope&&!scope.has(event.resultRef)))continue;
    const attempt=attempts.get(event.outcome.attemptId);
    if(!attempt)continue;
    latestReceiptRevision?.set(event.resultRef,index+1);
    const prior=links.get(event.resultRef);
    const reports=prior?.reports??[];
    const report={eventId:event.eventId,terminal:event.outcome.terminal,
      effect:event.outcome.effect,dispatchCertainty:event.dispatchCertainty,late:event.late};
    if(maxReportBytes!==undefined)retain(event.resultRef,report,maxReportBytes);
    else reports.push(report);
    links.set(event.resultRef,{actionId:attempt.actionId,profileId:attempt.route?.profileId,reports});
  }
  for(const [ref,window] of windows){
    const link=links.get(ref);
    if(!link)continue;
    link.reports=window.entries.slice(window.head).flatMap(entry=>entry?[entry.report]:[]);
    if(window.total>link.reports.length)link.reportsTotal=window.total;
  }
  return links;
}
