/** Assemble one native result independently of the history window.
 * The adapter supplies observed message/tool boundaries and history admission,
 * while this state owns the result byte limit and terminal result identity.
 * @param {{attemptId:string, limit:number, fallbackSourceId:()=>string,
 *   nextMessageRef:()=>string, publish:(item:import('../../core/observation.js').AdapterObservation)=>string|undefined}} options
 */
export function createCurrentResult({attemptId, limit, fallbackSourceId, nextMessageRef, publish}) {
  let output = '';
  let pendingText = '';
  /** @type {string|undefined} */ let finalMessageRef;
  /** @type {string|null|undefined} */ let messageId;
  let resultBytes = 0;
  let lastCodeUnit = NaN;
  let resultTruncated = false;
  let historyMissedText = false;
  /** @type {string|undefined} */ let resultLimitRef;
  let resultLimitReported = false;
  /** @type {string|undefined} */ let boundaryLimitRef;
  let boundaryLimitReported = false;
  /** @type {string|undefined} */ let currentResultIssue;

  function flushMessage(complete = true) {
    if (!pendingText) return;
    const completedMessage = pendingText === output && complete && !resultTruncated && !historyMissedText;
    const ref = publish({ ref: nextMessageRef(), sourceId: messageId ?? fallbackSourceId(), kind: 'model',
      completeness: complete ? 'complete' : 'truncated', value: pendingText });
    finalMessageRef = completedMessage ? ref : undefined;
    pendingText = '';
  }
  /** Reset only at a boundary already defined by the native contract. */
  function resetResult() {
    output = '';
    resultBytes = 0;
    lastCodeUnit = NaN;
    resultTruncated = false;
    historyMissedText = false;
    currentResultIssue = undefined;
    finalMessageRef = undefined;
  }
  /** @param {string} text */
  function appendResult(text) {
    if (resultTruncated || !text) return;
    finalMessageRef = undefined;
    // A surrogate pair may straddle two native chunks. Count the UTF-8
    // bytes of the assembled text, without repeatedly encoding the prefix.
    const high = lastCodeUnit;
    const low = text.charCodeAt(0);
    const joinedPair = high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
    const bytes = Buffer.byteLength(text) - (joinedPair ? 2 : 0);
    if (resultBytes + bytes > limit) {
      resultTruncated = true;
      if (!resultLimitReported) {
        resultLimitReported = true;
        resultLimitRef = publish({ref:'acp-result-limit',sourceId:attemptId,kind:'host_transport',
          completeness:'complete',value:{reason:'current_result_limit',limitBytes:limit,firstAcceptedBytes:resultBytes}});
      }
      currentResultIssue = resultLimitRef;
      return;
    }
    output += text;
    lastCodeUnit = text.charCodeAt(text.length - 1);
    resultBytes += bytes;
  }
  /** @param {boolean} complete */
  function finishMessage(complete) {
    flushMessage(complete && !historyMissedText && !resultTruncated);
    // Only when history lost part of this message, retain its independently
    // captured representation. Ordinary fragmented results keep the existing
    // application declared-value fallback; do not duplicate complete history.
    if (historyMissedText && output && !finalMessageRef) {
      const ref = publish({ref:'acp-current-result',sourceId:messageId ?? fallbackSourceId(),
        kind:'model',completeness:complete && !resultTruncated?'complete':'truncated',value:output});
      if (complete && !resultTruncated) finalMessageRef = ref;
    }
    historyMissedText = false;
  }

  return {
    /** @param {string} text @param {string|null} id @param {boolean} retained */
    receive(text, id, retained) {
      if (id !== messageId) {
        flushMessage(!historyMissedText && !resultTruncated);
        messageId = id;
        resetResult();
      }
      appendResult(text);
      if (retained) pendingText += text;
      else if (text) historyMissedText = true;
    },
    flush() { flushMessage(!historyMissedText && !resultTruncated); },
    /** @param {boolean} knownIdentity */
    newAnonymousTool(knownIdentity) {
      if (messageId !== null) return;
      if (knownIdentity) resetResult();
      else if (output || resultTruncated) {
        resultTruncated = true;
        if (!boundaryLimitReported) {
          boundaryLimitReported = true;
          boundaryLimitRef = publish({ref:'acp-result-boundary-limit',sourceId:attemptId,kind:'host_transport',
            completeness:'complete',value:{reason:'anonymous_tool_identity_unavailable',limitBytes:limit}});
        }
        currentResultIssue = boundaryLimitRef;
      }
    },
    finish: finishMessage,
    get output() { return output; },
    get bytes() { return resultBytes; },
    get truncated() { return resultTruncated; },
    get issue() { return currentResultIssue; },
    get ref() { return finalMessageRef; },
  };
}
