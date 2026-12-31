import { eventFindings, findingRef, observationOwner } from '../core/finding.js';

/** Bounded identity projection of the same addressable records as operationHistory.
 * It retains positions and origin only, never the bodies of records.
 * @param {import('../core/operation.js').Operation} state
 * @param {Iterable<string>} refs
 * @param {number} [throughRevision]
 * @returns {Map<string,string>}
 */
export function workerSourceIdentities(state, refs, throughRevision=state.events.length) {
  const wanted=new Set(refs);
  /** @type {Map<string,string>} */ const records=new Map();
  if (!wanted.size) return records;
  const eventCount=Math.min(throughRevision,state.events.length);
  /** @param {string} ref @param {string} identity */
  function add(ref,identity) {
    if (!wanted.has(ref)) return;
    records.set(ref,records.has(ref)?'ambiguous':identity);
  }
  /** @param {Pick<import('../core/contracts.js').Request,'requestId'|'content'|'agentSkill'>} turn @param {number} revision */
  function turnRecords(turn,revision) {
    add(turn.requestId,`record:${revision}:0`);
    for(const [index,item] of (turn.content??[]).entries()) if(item.kind!=='text') add(item.ref,`record:${revision}:${index+1}`);
    if(turn.agentSkill) add('host:user-skill:'+turn.requestId,`record:${revision}:${(turn.content?.length??0)+1}`);
  }
  turnRecords(state.request,0);
  const observedOwners=new Map();
  for(let index=0;index<eventCount;index++){
    const event=state.events[index];
    if(event.kind==='attempt.outcome'||event.kind==='findings.published')
      for(const item of event.observations??[]) if(wanted.has(item.ref)) observedOwners.set(item.ref,observationOwner(event));
  }
  const owners=new Map();
  for(let index=0;index<eventCount;index++) {
    const event=state.events[index];
    const revision=index+1;
    let offset=0;
    if(event.kind==='findings.published') {
      for(const item of event.observations??[]) if(wanted.has(item.ref)) {
        add(item.ref,`record:attempt:${event.attemptId}`);
        owners.set(item.ref,event.attemptId);
      }
      for(const [i,item] of event.findings.entries()) add(findingRef(item),`record:${revision}:${(event.observations?.length??0)+i}`);
      continue;
    }
    if(event.kind==='attempt.outcome') {
      for(const item of event.observations??[]) if(wanted.has(item.ref)) {
        add(item.ref,`record:attempt:${event.outcome.attemptId}`);
        owners.set(item.ref,event.outcome.attemptId);
      }
      offset=event.observations?.length??0;
    } else if(event.kind==='controller.responded') {add('decision:'+event.decision.decisionId,`record:${revision}:0`);offset=1;}
    else if(event.kind==='operation.waiting'&&event.waiting.kind==='question') add(event.waiting.questionId,`record:${revision}:0`);
    else if(event.kind==='operation.finished') add('assessment:'+event.eventId,`record:${revision}:0`);
    else if(event.kind==='operation.continued') turnRecords(event.input,revision);
    const findings=eventFindings(event);
    for(const [i,item] of (findings??[]).entries()) add(findingRef(item),`record:${revision}:${offset+i}`);
    if(event.kind==='attempt.outcome') {
      for(const {ref} of event.outcome.outputRefs) {
        if (!wanted.has(ref)) continue;
        if(owners.get(ref)===event.outcome.attemptId) continue;
        owners.set(ref,event.outcome.attemptId);
        if(observedOwners.get(ref)===event.outcome.attemptId) continue;
        add(ref,`record:attempt:${event.outcome.attemptId}`);
      }
    }
  }
  const attachmentCounts=new Map();
  for(const [index,item] of state.request.attachments.entries()) if(wanted.has(item.ref)) {
    const previous=attachmentCounts.get(item.ref);
    attachmentCounts.set(item.ref,previous===undefined?index:-1);
  }
  for(const [ref,index] of attachmentCounts) if(!records.has(ref))
    records.set(ref,index<0?'ambiguous':`attachment:${index}`);
  return records;
}
