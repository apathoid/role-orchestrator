/** @import {Outcome} from './contracts.js' */
import { arrayOf, count, decode, id, invalid, jsonValue, measurement, oneOf, optional, record } from './decode.js';

// Providers opt tool descriptors into eviction with ascending, invocation-local
// ordinals. A high-water mark fences retired refs without retaining tombstones.
export const transientToolRefPrefix = 'transient-tool:';

/** @type {import('./decode.js').Decoder<number>} */
const exitCode = (value, path) => typeof value === 'number' && Number.isSafeInteger(value)
  ? value : invalid(path, 'an integer exit code');
const completeness = oneOf('complete', 'truncated', 'unavailable');
const captureState = optional(oneOf('evicted', 'never_captured'));
const source = oneOf('user', 'host_observed', 'provider_reported', 'model_claim');
const sourceKind = oneOf('user', 'model', 'provider_tool', 'provider_report', 'host_transport');
const exit = record({ kind: oneOf('agent_exit', 'tool_exit'), code: exitCode });
const processFinality = optional((value, path) => value === true ? /** @type {const} */ (true) : invalid(path, 'true'));

/** @type {Record<ReturnType<typeof sourceKind>, ReturnType<typeof source>>} */
const sources = {
  user: 'user', model: 'model_claim', provider_tool: 'provider_reported',
  provider_report: 'provider_reported', host_transport: 'host_observed',
};

const provenanceFields = record({
  kind: sourceKind, sourceId: id, receivedAt: measurement, exit: optional(exit), processFinality, coordinationOnly:processFinality,
});
/** @type {import('./decode.js').Decoder<Provenance>} */
const provenance = (input, path) => {
  const { processFinality, coordinationOnly, ...fields } = provenanceFields(input, path);
  return {...fields,...(processFinality&&{processFinality}),...(coordinationOnly&&{coordinationOnly})};
};
const artifactFields = record({ ref: id, size: count, originalSize: count, truncated: (input, path) => typeof input === 'boolean' ? input : invalid(path, 'a boolean') });
/** @type {import('./decode.js').Decoder<ArtifactReference>} */
const artifact = (input, path) => {
  const value = artifactFields(input, path);
  if (!/^sha256:[a-f0-9]{64}$/u.test(value.ref)) invalid(path + '.ref', 'a SHA-256 reference');
  if (value.originalSize < value.size || value.truncated !== (value.size < value.originalSize)) {
    invalid(path, 'consistent artifact sizes and truncation');
  }
  return value;
};
const summaryFields = { coveredObservationRefs: arrayOf(id) };
const summary = record({ author: id, ...summaryFields });
const summaryReport = record({ kind: oneOf('model_summary'), text: id, ...summaryFields });
const reportedContext = optional(record({
  location: optional(id), version: optional(id), reportedAt: optional(measurement),
}));
// A small optional provider-event snapshot, not an ontology or a second source
// of evidence. Identification fields from an earlier same-call report must
// retain explicit attribution. The original captured value is unchanged.
const nativeFields = /** @type {const} */ (['eventKind', 'nativeToolCallId', 'title', 'kind', 'status', 'namespace']);
/** @typedef {typeof nativeFields[number]} NativeField */
/** @typedef {'title' | 'kind'} InheritedNativeField */
/** @typedef {NativeField | 'contentKinds' | 'capturedValueBytes' | 'inheritedFields' | 'metadata'} NativeOmission */
/** @typedef {Partial<Record<NativeField, string>> & {inheritedFields?: InheritedNativeField[], omittedFields?: NativeOmission[], contentKinds?:string[], capturedValueBytes?:number}} NativeMetadata */

/** @param {unknown} input @param {boolean} stored @returns {NativeMetadata | undefined} */
function readNativeMetadata(input, stored) {
  if (input === undefined) return undefined;
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
    return {omittedFields: ['metadata']};
  }
  /** @type {NativeMetadata} */
  const native = {};
  /** @type {Set<NativeOmission>} */
  const omitted = new Set();
  for (const field of nativeFields) {
    const descriptor = Object.getOwnPropertyDescriptor(input, field);
    if (!descriptor || ('value' in descriptor && descriptor.value === undefined)) continue;
    if ('value' in descriptor && typeof descriptor.value === 'string' && descriptor.value.length <= 1024) {
      native[field] = descriptor.value;
    } else omitted.add(field);
  }
  const content=Object.getOwnPropertyDescriptor(input,'contentKinds');
  if(content&&(!('value' in content)||content.value!==undefined)){
    const kinds='value' in content?content.value:undefined;
    /** @type {string[]} */ const values=[];
    let valid=Array.isArray(kinds)&&kinds.length<=8;
    if(valid)for(let i=0;i<kinds.length;i++){
      const field=Object.getOwnPropertyDescriptor(kinds,String(i));
      if(!field||!('value' in field)||typeof field.value!=='string'||!field.value||field.value.length>128){valid=false;break;}
      values.push(field.value);
    }
    if(valid)native.contentKinds=[...new Set(values)];
    else omitted.add('contentKinds');
  }
  const bytes=Object.getOwnPropertyDescriptor(input,'capturedValueBytes');
  if(bytes&&(!('value' in bytes)||bytes.value!==undefined)){
    if('value' in bytes&&Number.isSafeInteger(bytes.value)&&bytes.value>=0)native.capturedValueBytes=bytes.value;
    else omitted.add('capturedValueBytes');
  }
  // Attribution is source metadata, not a receiver omission diagnostic.
  // Validate it independently; malformed attribution must never expose an
  // identification value as if it were newly reported.
  const inherited = Object.getOwnPropertyDescriptor(input, 'inheritedFields');
  if (inherited && (!('value' in inherited) || inherited.value !== undefined)) {
    const values = 'value' in inherited ? inherited.value : undefined;
    /** @type {Set<InheritedNativeField>} */
    const fields = new Set();
    let valid = Array.isArray(values) && values.length <= 2;
    if (valid) for (let i = 0; i < values.length; i++) {
      const descriptor = Object.getOwnPropertyDescriptor(values, String(i));
      const field = descriptor && 'value' in descriptor ? descriptor.value : undefined;
      if ((field !== 'title' && field !== 'kind') || fields.has(field)) {
        valid = false;
        break;
      }
      fields.add(field);
    }
    if (valid) {
      const accepted = [...fields].filter(field => native[field] !== undefined);
      if (accepted.length) native.inheritedFields = accepted;
    } else {
      omitted.add('inheritedFields');
      for (const field of /** @type {const} */ (['title', 'kind'])) {
        if (native[field] !== undefined) {
          delete native[field];
          omitted.add(field);
        }
      }
    }
  }
  // Only the persisted accepted record may carry the receiver's omission
  // markers. An adapter supplies source fields, not Host capture diagnostics.
  if (stored) {
    const descriptor = Object.getOwnPropertyDescriptor(input, 'omittedFields');
    if (descriptor && 'value' in descriptor && Array.isArray(descriptor.value)) {
      const values = descriptor.value;
      if (values.length > nativeFields.length + 4) omitted.add('metadata');
      else for (const field of values) {
        if (field === 'metadata' || field === 'inheritedFields' || field === 'contentKinds' || field === 'capturedValueBytes' || nativeFields.some(name => name === field)) omitted.add(field);
        else omitted.add('metadata');
      }
    } else if (descriptor && (!('value' in descriptor) || descriptor.value !== undefined)) omitted.add('metadata');
  }
  if (omitted.size) native.omittedFields = [...omitted];
  return Object.keys(native).length ? native : undefined;
}
/** @type {import('./decode.js').Decoder<NativeMetadata | undefined>} */
const adapterNative = input => readNativeMetadata(input, false);
/** @type {import('./decode.js').Decoder<NativeMetadata | undefined>} */
const storedNative = input => readNativeMetadata(input, true);

const itemFields = record({
  ref: id, source, completeness, captureState, value: optional(jsonValue), provenance: optional(provenance), providerRef: optional(id),
  artifact: optional(artifact), summary: optional(summary), reportedContext, native: storedNative,
});

/** @typedef {{ref: string, size: number, originalSize: number, truncated: boolean}} ArtifactReference
 * @typedef {{kind: 'user' | 'model' | 'provider_tool' | 'provider_report' | 'host_transport',
 *   sourceId: string, receivedAt?: number, exit?: {kind: 'agent_exit' | 'tool_exit', code: number}, processFinality?: true, coordinationOnly?:true}} Provenance
 * @typedef {{ref: string, source: ReturnType<typeof source>, completeness: ReturnType<typeof completeness>,
 *   captureState?: ReturnType<typeof captureState>, value?: unknown, provenance?: Provenance, providerRef?: string, artifact?: ArtifactReference, summary?: ReturnType<typeof summary>,
 *   reportedContext?: ReturnType<typeof reportedContext>, native?: NativeMetadata}} Observation
 * @typedef {Observation & {receivedSequence?: {revision: number, index: number}, attemptId?: string,
 *   kind?: 'finding', excerpt?: string, unavailableReason?: 'missing' | 'budget' | 'payload' | 'ambiguous' | 'duplicate_inline' | 'evicted' | 'never_captured' | 'retention' | 'integrity_error' | 'denied' | 'closed' | 'invalid_offset', duplicateOf?: string,
 *   outputKind?: Outcome['outputRefs'][number]['kind'], omittedMetadataFields?: string[],
 *   resultAttribution?: {actionId: string, profileId?: string, reports: readonly {eventId: string, terminal: Outcome['terminal'], effect: Outcome['effect'], dispatchCertainty: import('./operation.js').DispatchCertainty, late?: true}[], reportsTotal?: number}}} ContextItem
 * @typedef {{ref: string, sourceId: string, completeness: Observation['completeness'], captureState?: Observation['captureState'], value?: unknown, reportedContext?: Observation['reportedContext'], native?: Omit<NativeMetadata, 'omittedFields'>} & (
 *   {kind: 'agent_exit', exitCode: number, processFinality?: true} |
 *   {kind: 'provider_tool', exitCode?: number} |
 *   {kind: 'host_transport', processFinality?: true,coordinationOnly?:true} |
 *   {kind: 'model' | 'provider_report'}
 * )} AdapterObservation
 * @typedef {AdapterObservation | Omit<Observation, 'provenance' | 'providerRef' | 'artifact' | 'summary' | 'native'> | ReturnType<typeof summaryReport>} ProviderObservation
 */

/** @type {import('./decode.js').Decoder<Observation>} */
export const contextItem = (input, path) => {
  const value = itemFields(input, path);
  const origin = value.provenance;
  if (value.captureState && (value.completeness !== 'unavailable' || value.value !== undefined ||
      value.artifact || origin?.kind !== 'provider_tool')) {
    invalid(path + '.captureState', 'an unavailable provider tool payload');
  }
  if (origin && sources[origin.kind] !== value.source) invalid(path + '.source', 'the source for the provenance kind');
  if (origin?.exit && origin.kind !== (origin.exit.kind === 'agent_exit' ? 'host_transport' : 'provider_tool')) {
    invalid(path + '.provenance.exit.kind', 'an exit scoped to the observed process or reported tool');
  }
  if(origin?.coordinationOnly && (origin.kind!=='host_transport'||origin.exit||value.summary||value.native||value.artifact))invalid(path+'.provenance.coordinationOnly','a local coordination observation');
  if (origin?.processFinality && !isClosedLocalProcess(value)) invalid(path + '.provenance.processFinality', 'a scoped local process close');
  if (value.artifact && (value.value !== undefined || value.summary ||
      value.completeness !== (value.artifact.truncated ? 'truncated' : 'complete'))) {
    invalid(path + '.artifact', 'a standalone artifact with consistent completeness');
  }
  if (value.summary && (origin?.kind !== 'model' || origin.sourceId !== value.summary.author ||
      typeof value.value !== 'string' || !value.value.trim() || value.completeness !== 'complete' ||
      !validCoverage(value.summary.coveredObservationRefs))) {
    invalid(path + '.summary', 'an attributed model summary with unique observation references');
  }
  const { native, captureState: capture, ...rest } = value;
  const fields = capture ? {...rest,captureState:capture} : rest;
  return native && (origin?.kind === 'provider_tool' || origin?.kind === 'provider_report')
    ? { ...fields, native } : fields;
};

/** @param {readonly string[]} refs */
function validCoverage(refs) {
  return refs.length > 0 && new Set(refs).size === refs.length;
}

/** @param {unknown} input */
export function decodeSummaryReport(input) {
  const result = decode(summaryReport, input);
  return result.kind === 'accepted' && validCoverage(result.value.coveredObservationRefs) ? result.value : undefined;
}

/** @param {Omit<Observation, 'source' | 'provenance'>} item @param {Provenance} origin @returns {Observation} */
export function observation(item, origin) {
  return { ...item, source: sources[origin.kind], provenance: origin };
}

const adapterFields = { ref: id, sourceId: id, completeness, captureState, value: optional(jsonValue), reportedContext, native: adapterNative };
const adapterObservation = record({
  ...adapterFields, kind: oneOf('agent_exit', 'provider_tool', 'model', 'provider_report', 'host_transport'), exitCode: optional(exitCode), processFinality, coordinationOnly:processFinality,
});
const legacyObservation = record({ ref: id, source, completeness, value: optional(jsonValue), reportedContext });

/** @param {ProviderObservation} input @param {number} receivedAt @returns {Observation | undefined} */
export function receiveProviderObservation(input, receivedAt) {
  if (input && Object.hasOwn(input, 'kind')) {
    const parsed = decode(adapterObservation, input);
    if (parsed.kind === 'rejected') return undefined;
    const { kind, sourceId, exitCode, processFinality, coordinationOnly, reportedContext, native, captureState: capture, ...fields } = parsed.value;
    const item = { ...fields, ...(capture && {captureState:capture}), ...(reportedContext && { reportedContext }),
      ...(native && (kind === 'provider_tool' || kind === 'provider_report') && { native }) };
    if (processFinality && (kind !== 'host_transport' && kind !== 'agent_exit' ||
        !isClosedLocalProcess(observation(item, {kind:'host_transport', sourceId,
          ...(exitCode !== undefined && {exit:{kind:'agent_exit', code:exitCode}})})))) return undefined;
    if(coordinationOnly && kind!=='host_transport')return undefined;
    const finality = {...(processFinality&&{processFinality}),...(coordinationOnly&&{coordinationOnly})};
    if (kind === 'agent_exit') {
      return exitCode === undefined ? undefined : observation(item, {
        kind: 'host_transport', sourceId, receivedAt, exit: { kind: 'agent_exit', code: exitCode }, ...finality,
      });
    }
    if (exitCode !== undefined && kind !== 'provider_tool') return undefined;
    if (capture && (kind !== 'provider_tool' || capture === 'evicted' ||
        fields.completeness !== 'unavailable' || fields.value !== undefined)) return undefined;
    return observation(item, {
      kind, sourceId, receivedAt, ...finality,
      ...(exitCode === undefined ? {} : { exit: { kind: 'tool_exit', code: exitCode } }),
    });
  }
  const parsed = decode(legacyObservation, input);
  if (parsed.kind === 'rejected') return undefined;
  const { source, reportedContext, ...fields } = parsed.value;
  const item = reportedContext ? { ...fields, reportedContext } : fields;
  // An opaque legacy payload supplies no verified process or tool identity.
  return observation(item, { kind: source === 'model_claim' ? 'model' : 'provider_report', sourceId: item.ref, receivedAt });
}

/** @param {Observation} body */
export function isClosedLocalProcess(body) {
  if (body.source !== 'host_observed' || body.provenance?.kind !== 'host_transport' ||
      body.completeness !== 'complete' || body.captureState || body.artifact || body.summary || body.reportedContext || body.native) return false;
  const value = body.value;
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !('reason' in value) || !['exited', 'cancelled'].some(reason => value.reason === reason) ||
      !('cancelRequested' in value) || value.cancelRequested !== true ||
      !('errors' in value) || !value.errors || typeof value.errors !== 'object' || Array.isArray(value.errors) ||
      Object.entries(value.errors).some(([key, code]) => !['stdin', 'stdout', 'stderr'].includes(key) || typeof code !== 'string') ||
      !('exitCode' in value) || !('signal' in value) || Object.keys(value).length !== ('teardown' in value ? 6 : 5) ||
      ('teardown' in value && value.teardown !== 'after_exchange' && value.teardown !== 'cancellation_deadline')) return false;
  return value.exitCode === null
    ? !body.provenance.exit && typeof value.signal === 'string' && /^SIG[A-Z0-9]+$/u.test(value.signal)
    : value.signal === null && Number.isSafeInteger(value.exitCode) &&
      body.provenance.exit?.kind === 'agent_exit' && body.provenance.exit.code === value.exitCode;
}

/** @param {Outcome} outcome @param {readonly Observation[]} observations @returns {Outcome} */
export function attributeProviderOutputRefs(outcome, observations) {
  return {
    ...outcome,
    outputRefs: outcome.outputRefs.map(ref => {
      const item = observations.find(item => item.ref === ref.ref);
      const isExit = ref.kind === 'agent_exit' || ref.kind === 'tool_exit';
      if (isExit && item?.provenance?.exit?.kind === ref.kind) {
        return { ...ref, source: ref.kind === 'agent_exit' ? 'host_observed' : 'provider_reported' };
      }
      const source = item?.source ?? ref.source;
      return {
        ...ref,
        source: item?.source === 'host_observed' && item.provenance?.kind === 'host_transport'
          ? 'host_observed' : source === 'model_claim' ? 'model_claim' : 'provider_reported',
        kind: isExit ? 'observation' : ref.kind,
      };
    }),
  };
}
