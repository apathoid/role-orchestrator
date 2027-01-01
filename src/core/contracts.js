import {catalogListRequest} from './catalog-query.js';
import { findings } from './finding.js';
import {contextPositionFields,historyDirectoryQuery,historyListCursor,historyCursorHint} from './directory-query.js';
import { arrayOf, count, decode, id, invalid, jsonValue, measurement, nullable, oneOf, optional, record, text } from './decode.js';

/**
 * All ids are opaque strings scoped by their owning record.
 * @typedef {string} OperationId
 * @typedef {string} ActionId
 * @typedef {string} AttemptId
 * @typedef {string} DecisionId
 * @typedef {string} RequestId
 */

const version = oneOf(1);
const ids = arrayOf(id);
const workspaceContext = optional(record({ cwd: optional(id) }));
export const userSettings = record({ reasoningEffort: optional(id), collaborationMode: optional(id), approvalMode: optional(id) });
/** @typedef {Partial<ReturnType<typeof userSettings>>} UserSettings */
export const agentSkill = record({name:id,path:id,source:oneOf('project','global'),selection:optional(id)});
// Ordered content contains text ranges into the one literal text field, and
// scoped non-text references. Embedded bytes are never in the accepted journal.
const payloadRef=record({ref:(value,path)=>/^sha256:[a-f0-9]{64}$/u.test(id(value,path))?id(value,path):invalid(path,'a SHA-256 reference'),size:count,originalSize:count,truncated:(value,path)=>value===false?false:invalid(path,'false')});
const textRange=record({kind:oneOf('text'),start:count,end:count,metadata:optional(jsonValue)});
const contentAttachment=record({kind:oneOf('image','audio','resource','link'),ref:id,mediaType:id,uri:optional(id),mimeTypeOmitted:optional((value,path)=>value===true?/** @type {const} */(true):invalid(path,'true')),
  payload:optional(payloadRef),encoding:optional(oneOf('utf8','binary')),metadata:optional(jsonValue)});
/** @typedef {ReturnType<typeof contentAttachment>} ContentAttachment */
/** @typedef {ReturnType<typeof textRange>|ContentAttachment} ContentSegment */
/** @type {import('./decode.js').Decoder<ContentSegment>} */
const contentSegment=(value,path)=>value&&typeof value==='object'&&'kind' in value&&value.kind==='text'?textRange(value,path):contentAttachment(value,path);
const requestFields = record({
  schemaVersion: version, requestId: id, text,
  attachments: arrayOf(record({ ref: id, mediaType: id })), content:optional(arrayOf(contentSegment)),
  workspaceContext, controllerProfile: optional(id), userSettings: optional(userSettings), agentSkill:optional(agentSkill),
  userConstraints: arrayOf(text), configurationRef: id,
});
/** @param {ReturnType<typeof requestFields>} value @param {string} path */
export function validateOrderedContent(value,path){
  validateSegments(value,path);
  if(value.content&&value.attachments.length)invalid(path+'.attachments','empty with ordered content');
  return value;
}
/** @param {{text:string,content?:ContentSegment[]}} value @param {string} path */
function validateSegments(value,path){
  if(!value.content)return;
  if(!value.content.length)invalid(path+'.content','nonempty ordered content');
  let end=0;const refs=new Set();
  for(const [index,item] of value.content.entries()){
    const at=path+'.content['+index+']';
    if(item.kind==='text'){
      if(item.start!==end||item.end<item.start||item.end>value.text.length)invalid(at,'contiguous text range');
      end=item.end;
    }else{
      if(!item.ref.startsWith('user-content:')||refs.has(item.ref))invalid(at+'.ref','unique scoped content reference');
      refs.add(item.ref);
      if((item.kind==='link'||item.kind==='resource')&&!item.uri)invalid(at+'.uri','resource URI');
      if(item.kind==='link'?(item.payload!==undefined||item.encoding!==undefined):(!item.payload||!item.encoding||item.payload.size!==item.payload.originalSize))invalid(at,'complete embedded payload or reference');
    }
  }
  if(end!==value.text.length)invalid(path+'.text','literal text exactly covered by content ranges');
}
/** @type {import('./decode.js').Decoder<ReturnType<typeof requestFields>>} */
export const request=(input,path)=>validateOrderedContent(requestFields(input,path),path);

const actionFields = record({
  actionId: id, kind: oneOf('delegate'), objective: text, profileId: id,
  roleId: optional(id), reasoningLevel: optional(id), skills: optional(ids), contextRefs: ids, accessibleRefs: optional(ids), requiredCapabilities: optional(ids),
  dependsOn: arrayOf(record({ actionId: id, kind: oneOf('after_terminal', 'after_model_acceptance') })),
  expectedResult: text, continuationReference: optional(id),
  retryOf: optional(id), retryBasis: optional(oneOf('no_effect', 'provider_idempotency', 'user_approval')),
});

/** @type {import('./decode.js').Decoder<ReturnType<typeof actionFields>>} */
export const action = (input, path) => {
  const value = actionFields(input, path);
  if (value.retryOf && !value.retryBasis) invalid(path + '.retryBasis', 'a retry basis');
  if (value.retryBasis && !value.retryOf) invalid(path + '.retryOf', 'the original attempt id');
  return value;
};

export const assessment = record({
  author: id, overall: oneOf('complete', 'partial', 'unresolved'),
  requirements: arrayOf(record({
    requirementId: id, status: oneOf('fulfilled', 'partial', 'unverified', 'unavailable'),
    observationRefs: ids, findingRefs: ids, reason: optional(id),
  })),
  observationRefs: ids, findingRefs: ids, unresolvedQuestions: arrayOf(text), answer: text,
});

const followupFields = record({ requestId: id, text, content:optional(arrayOf(contentSegment)), questionId: optional(id), workspaceContext, controllerProfile: optional(id), userSettings: optional(userSettings), agentSkill:optional(agentSkill),
  replaceSettings: optional((value,path)=>value===true?/** @type {const} */ (true):invalid(path,'true')) });
/** @type {import('./decode.js').Decoder<ReturnType<typeof followupFields>>} */
export const followup=(input,path)=>{const value=followupFields(input,path);validateSegments(value,path);return value;};
/** A Controller continuation is an instruction for the next invocation, not a new Action kind. */
// These are annotations of the existing object-branch error, not new
// rejection conditions. The position fields and their checks remain shared.
const referenceForm = 'a non-empty reference string or an object {revision, index} (non-negative safe integers)';
const referencePosition = record(contextPositionFields, 'A reference may be ' + referenceForm + '.');
const cursorPosition = record(contextPositionFields,historyCursorHint);
const selectionPosition = record(contextPositionFields,
  'A selection may be ' + referenceForm + ', or an object {ref, offset} where ref has either reference form and offset is a non-negative safe integer.');
/** Journal-prefix page cursor. Legacy nonzero numbers decode for persisted Decisions;
 * the ContextPort rejects them instead of silently reinterpreting a moving offset. */
/** @param {unknown} value @param {string} at */
export const historyCursor = (value, at) => typeof value === 'number' ? count(value, at) : cursorPosition(value, at);
/** A history reference is the same identity used by ContextPort.fetch. */
/** @param {unknown} input @param {string} path */
export const contextReference = (input, path) => typeof input === 'string'
  ? id(input, path) : referencePosition(input, path);
/** @param {unknown} input @param {string} path */
const contextSelection = (input, path) => input && typeof input === 'object' &&
    !Array.isArray(input) && Object.hasOwn(input, 'ref')
  ? record({ref:contextReference,offset:count})(input,path)
  : typeof input === 'string' ? id(input,path) : selectionPosition(input,path);
const contextReferences = arrayOf(contextSelection);
/** @param {ReturnType<typeof contextSelection>} ref */
function contextSelectionKey(ref) {
  const source = typeof ref === 'object' && 'ref' in ref ? ref.ref : ref;
  const parts = typeof source === 'string' ? ['name', source] :
    ['position', source.revision, source.index];
  return JSON.stringify(typeof ref === 'object' && 'ref' in ref ? [...parts, ref.offset] : parts);
}
/** @param {unknown} input @param {string} path */
const contextRequest = (input, path) => {
  const value = record({ refs: optional(contextReferences), cursor: optional(historyListCursor), query:optional(historyDirectoryQuery),workCursor: optional(historyCursor), catalog: optional(catalogListRequest) })(input, path);
  const bound=typeof value.cursor==='object'&&'queryKey' in value.cursor;
  if(bound&&!value.query)invalid(path+'.query','the original directory query for this cursor');
  if(value.query&&value.cursor!==undefined&&value.cursor!==0&&!bound)invalid(path+'.cursor','0 or the returned query-bound cursor');
  if ((!value.refs || value.refs.length === 0) && value.cursor === undefined && value.query===undefined && value.workCursor === undefined && value.catalog === undefined) {
    invalid(path, 'a history, work map or catalog selection');
  }
  if (value.refs && new Set(value.refs.map(contextSelectionKey)).size !== value.refs.length) {
    invalid(path + '.refs', 'unique references');
  }
  return value;
};
/** @param {unknown} input @param {string} path */
const nextController = (input, path) => {
  const value = record({ reasoningLevel: optional(id), continue: optional((value, at) =>
    value === true ? true : invalid(at, 'true')), contextRequest: optional(contextRequest) })(input, path);
  if (!value.continue && !value.reasoningLevel && !value.contextRequest) {
    invalid(path, 'a reasoningLevel, contextRequest or continue: true');
  }
  return value;
};
const proposal = record({
  schemaVersion: version, decisionId: id, operationId: id, contextCursor: count,
  additions: arrayOf(action), cancellations: ids, acceptedActionIds: optional(ids),
  waitPolicy: optional(record({
    kind: oneOf('all_requested', 'next_completion'),
    targets: arrayOf(record({ kind: oneOf('action', 'attempt'), id })),
  })),
  clarification: optional(record({ question: id })), nextController: optional(nextController),
  finalAssessment: optional(assessment), findings: optional(findings),
});

/** @typedef {ReturnType<typeof request>} Request */
/** @typedef {ReturnType<typeof action>} Action */
/** @typedef {ReturnType<typeof assessment>} Assessment */
/** @typedef {ReturnType<typeof proposal>} Decision */

export const reasonCode = oneOf(
  'INVALID_PROPOSAL', 'IDENTITY_CONFLICT', 'CAPABILITY_UNAVAILABLE', 'PERMISSION_DENIED',
  'REVOKED', 'PROVIDER_REFUSED', 'RESOURCE_LIMIT', 'PROVIDER_START_FAILED', 'PROTOCOL_ERROR', 'PROVIDER_DISCONNECTED',
  'CONTROLLER_RESTORE_UNCONFIRMED',
  'DEADLINE_EXCEEDED', 'RETRY_NOT_AUTHORIZED', 'STORE_CONFLICT', 'STORE_UNAVAILABLE', 'CANCELLED',
);
const usage = record({ inputTokens: nullable(count), outputTokens: nullable(count), cost: nullable(measurement) });
const outputRefFields = record({
  ref: id, providerRef: optional(id), source: oneOf('host_observed', 'provider_reported', 'model_claim'),
  coordinationOnly:optional((value,path)=>value===true?/** @type {const} */(true):invalid(path,'true')),
  kind: oneOf('output', 'agent_exit', 'tool_exit', 'observation', 'finding'),
});
/** @type {import('./decode.js').Decoder<Omit<ReturnType<typeof outputRefFields>,'coordinationOnly'>&{coordinationOnly?:true}>} */
const outputRef=(input,path)=>{
  const {coordinationOnly,...fields}=outputRefFields(input,path);
  if(coordinationOnly&&(fields.source!=='host_observed'||fields.kind!=='output'))invalid(path+'.coordinationOnly','an internal host observation pointer');
  return {...fields,...(coordinationOnly&&{coordinationOnly})};
};
export const outcome = record({
  schemaVersion: version, attemptId: id,
  terminal: oneOf('completed', 'failed', 'cancelled', 'unknown'),
  effect: oneOf('none', 'possible', 'confirmed', 'unknown'),
  diagnostics: arrayOf(record({ code: reasonCode, ref: optional(id) })),
  outputRefs: arrayOf(outputRef), usage,
});

/** @typedef {ReturnType<typeof usage>} Usage */
/** @typedef {ReturnType<typeof outcome>} Outcome */
/** @typedef {ReturnType<typeof reasonCode>} ReasonCode */
/** @typedef {'client' | 'user' | 'shutdown' | 'superseded' | 'provider' | 'orphaned'} CancellationSource */

/** @param {unknown} input */
export const decodeRequest = input => decode(request, input);

/** @param {unknown} input */
export const decodeDecision = input => decode(decision, input);

/** @type {import('./decode.js').Decoder<Decision>} */
export const decision = (value, path) => {
  const decision = proposal(value, path);
  if (decision.waitPolicy?.targets.length === 0) invalid(path + '.waitPolicy.targets', 'at least one target');
  if (decision.nextController && (decision.finalAssessment || decision.clarification)) {
    invalid(path + '.nextController', 'no continuation after a final assessment or clarification');
  }
  if (decision.nextController?.continue && decision.waitPolicy) {
    invalid(path + '.nextController.continue', 'no simultaneous wait policy');
  }
  const hasNextTurnTrigger = Boolean(decision.waitPolicy || decision.additions.length ||
    decision.cancellations.length || decision.nextController?.continue);
  if (decision.nextController && !hasNextTurnTrigger) {
    invalid(path + '.nextController.continue',
      'true, a wait policy, an Action addition or a cancellation for the next Controller turn');
  }
  if (decision.finalAssessment && (decision.clarification || decision.additions.length)) {
    invalid(path + '.finalAssessment', 'a final assessment without clarification or additions');
  }
  if (!(decision.clarification || decision.finalAssessment || hasNextTurnTrigger)) {
    invalid(path, 'a decision with an action, wait policy, question or assessment');
  }
  return decision;
};

/** @param {unknown} input */
export const decodeOutcome = input => decode(outcome, input);
