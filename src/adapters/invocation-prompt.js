/** @import {Invocation} from '../core/ports.js' */

import { decisionContract } from '../application/decision-instructions.js';
import { controllerIntentContract, controllerIntentMcpContract, controllerIntentMcpDelivery } from '../application/controller-intent-instructions.js';

/** @param {Invocation} request @param {string} transportDetail
 * @param {(sizes:Record<string,number>)=>void} [measure] */
export function renderInvocationPrompt(request, transportDetail, measure) {
  const { kind, operationId, attemptId, actionId, profile: { profileId }, objective,
    instructions, skillInstructions, userConstraints, context, expectedResult, continuationReference } = request;
  const decisionToolName = request.controllerDecisionToolName ?? 'submit_decision';
  const output = kind === 'controller' ? request.controllerDelivery === 'intent_mcp'
    ? controllerIntentMcpDelivery.replaceAll('submit_decision', decisionToolName)
    : request.controllerDelivery === 'intent_text'
      ? 'Return exactly one model-owned ControllerIntent JSON object as the final Controller message, with no Markdown fences. Intermediate native tools are allowed.'
      : 'Return exactly one JSON object as the final Controller message, with no Markdown fences. Intermediate progress and native tool calls are allowed.' :
    'Return the requested result in your final message. Plain text or the structured text specified by the task is accepted.';
  const prefix = output + '\n' + transportDetail;
  if (kind !== 'controller') {
    return prefix + '\n\nInvocation (JSON):\n' + JSON.stringify({
      kind, operationId, attemptId, actionId, profileId, objective,
      instructions, skillInstructions, userConstraints, context, expectedResult, continuationReference,
    });
  }
  // Split only the text presentation, never the Invocation or the authority
  // of its contents. JSON framing keeps arbitrary data inside its own record.
  const intentMode = request.controllerDelivery === 'intent_text' || request.controllerDelivery === 'intent_mcp';
  const referenceAt = instructions.indexOf(decisionContract);
  const before = referenceAt < 0 ? [] : instructions.slice(0, referenceAt);
  // Authorship belongs to the selected wire reference; arbitrary instructions
  // are literal records, not input to a natural-language rewrite.
  const after = referenceAt < 0 ? instructions : instructions.slice(referenceAt + 1);
  // Active correction is an invocation-local Host projection, not a
  // positioned historical record or a provider report. Delivery metadata
  // may follow it without changing its identity or provenance.
  const correctionIndex = context.findLastIndex(item => item.ref === 'host:decision-error' &&
    item.source === 'host_observed' && item.completeness === 'complete' &&
    item.receivedSequence === undefined && item.provenance === undefined);
  const correction = correctionIndex < 0 ? undefined : context[correctionIndex];
  const history = context.flatMap((item,index) => {
    if(index===correctionIndex)return [];
    if(item.provenance?.kind==='user' && item.completeness==='complete' &&
      item.receivedSequence?.revision===0 && item.receivedSequence.index===0 && item.value===objective) {
      return [{...item,value:{literalTextAt:'Invocation.objective'}}];
    }
    return [item];
  });
  const sections = [
    prefix,
    'Controller Invocation (sectioned JSON):',
    '## Original objective and user constraints\n' + JSON.stringify({objective, userConstraints, expectedResult, continuationReference}),
    '## Role instructions before Decision reference\n' + jsonRecords(before),
    (intentMode ? '## ControllerIntent reference\n' + (request.controllerDelivery === 'intent_mcp'
      ? controllerIntentMcpContract(decisionToolName) : controllerIntentContract) : '## Decision v1 reference\n' + decisionContract),
    '## Remaining role instructions and materialized skills\n' + JSON.stringify({instructions: after, skillInstructions}),
    // Identity is technical data, not an instruction. Keep the relative user,
    // role, reference and skill order intact, then bind the identity before history.
    '## Invocation identity\n' + JSON.stringify({kind, operationId, attemptId, actionId, profileId}),
    '## Orchestration context and history (RO-managed Catalog is not native capability inventory)\n' + jsonRecords(history),
    ...(correction ? ['## Active technical correction\n' + JSON.stringify(correction)] : []),
  ];
  if (measure) {
    try {
      const sizes=sections.map(section=>Buffer.byteLength(section,'utf8'));
      measure({transportPrefixBytes:sizes[0],sectionMarkerBytes:sizes[1],identityBytes:sizes[6],
        objectiveBytes:sizes[2],instructionBytes:sizes[3]+sizes[4]+sizes[5],historyBytes:sizes[7],
        correctionBytes:sizes[8]??0,separatorBytes:(sections.length-1)*2});
    } catch { /* Observation cannot change the emitted prompt. */ }
  }
  return sections.join('\n\n');
}

/** @param {readonly unknown[]} records */
function jsonRecords(records) {
  return '[\n' + records.map(record => JSON.stringify(record)).join(',\n') + '\n]';
}

/** @param {string} message @returns {Pick<import('../core/ports.js').ProviderResult, 'output' | 'decisionTextError'>} */
export function parseDecisionText(message) {
  /** @type {unknown} */
  let value;
  try {
    value = JSON.parse(message);
  } catch {
    return { output: message, decisionTextError: 'invalid_json' };
  }
  // Preserve deeply nested input as text, never recursively admit arbitrary JSON.
  if (!withinDecisionDepth(value, 16)) return { output: message, decisionTextError: 'depth' };
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { output: value, decisionTextError: 'non_object' };
  }
  return { output: value };
}

/** @param {unknown} value @param {number} remaining @returns {boolean} */
function withinDecisionDepth(value, remaining) {
  return value === null || typeof value !== 'object' ||
    (remaining > 0 && Object.values(value).every(item => withinDecisionDepth(item, remaining - 1)));
}
