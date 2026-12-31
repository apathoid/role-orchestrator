import { providerEvidenceRef } from '../../application/evidence-identity.js';

export const maxStderrBytes = 64 * 1024;

/** The stored ACP stderr prefix is a diagnostic capture from the local pipe.
 * Its text does not identify a session or establish anything about execution.
 * @param {Parameters<import('../../core/operation.js').LegacyControllerEvidenceReader>[0]} event
 * @param {import('../../core/contracts.js').Outcome['outputRefs'][number]} pointer
 * @param {import('../../core/observation.js').Observation} body
 */
export function isSetupStderr(event, pointer, body) {
  const attemptId = event.outcome.attemptId;
  const alias = 'acp-stderr';
  if (body.providerRef !== alias || body.ref !== providerEvidenceRef(event.operationId, attemptId, alias) ||
      pointer.ref !== body.ref || (pointer.providerRef !== undefined && pointer.providerRef !== alias) ||
      body.source !== 'provider_reported' || pointer.source !== body.source || pointer.kind !== 'output' ||
      body.provenance?.kind !== 'provider_report' || body.provenance.sourceId !== attemptId || body.provenance.exit ||
      body.completeness === 'unavailable' || body.artifact || body.summary || body.captureState || body.reportedContext || body.native) return false;
  const value = body.value;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
      !('text' in value) || typeof value.text !== 'string' || !value.text.length ||
      !('receivedBytes' in value) || typeof value.receivedBytes !== 'number' || !Number.isSafeInteger(value.receivedBytes)) return false;
  const prefixBytes = Math.min(value.receivedBytes, maxStderrBytes);
  if (value.text.length > prefixBytes || (body.completeness === 'complete' && value.receivedBytes > maxStderrBytes) ||
      !value.text.isWellFormed()) return false;
  const encoded = Buffer.byteLength(value.text);
  // capturePrefix retains exactly min(receivedBytes, cap) bytes even when
  // finality was incomplete. A decoded U+FFFD accounts for 1–3 original bytes
  // (invalid, clipped or literal); all other scalars have a fixed byte length.
  if (encoded < prefixBytes) return false;
  if (encoded === prefixBytes) return true;
  let minBytes = encoded;
  for (let i = value.text.indexOf('\uFFFD'); i !== -1; i = value.text.indexOf('\uFFFD', i + 1)) minBytes -= 2;
  return minBytes <= prefixBytes;
}
