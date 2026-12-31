/** @typedef {{descriptors: readonly string[], payloads: readonly string[]}} ObservationRotation */
/** @import {ArtifactReference, ContextItem, ProviderObservation} from './observation.js' */
/** @import {Outcome, Request} from './contracts.js' */
/** @import {Operation} from './operation.js' */

/**
 * @typedef {'supported' | 'unsupported' | 'unknown'} Support
 * @typedef {{support: Support, source: 'configured' | 'negotiated', detail?: string}} Capability
 * @typedef {{providerId: string, maxConcurrency: number | null, capabilities: Readonly<Record<string, Capability>>}} ProviderDescription
 * @typedef {{mode: 'native'} | {mode: 'selectable', levels: readonly string[], defaultLevel: string,
 *   capability?: Capability}} ReasoningCatalog
 * @typedef {{mode: 'native', level?: 'native', selectionSource?: 'model' | 'default' | 'user'} | {mode: 'selectable', level: string, nativeValue: string,
 *   selectionSource: 'model' | 'default' | 'user'}} ReasoningSelection
 * @typedef {{id:string, source:'user'|'default', nativeValue?:string|boolean, binding?:unknown}} NativeSetting
 * @typedef {{profileId:string,providerId:string,model:string,configurationRef:string,
 *   overrides?:import('./contracts.js').UserSettings,approvalMappingsRef?:string,reasoningEffort?:NativeSetting,collaborationMode?:NativeSetting,approvalMode?:NativeSetting}} AcceptedSettings
 * @typedef {{explicit?:import('./contracts.js').UserSettings,inherited?:import('./contracts.js').UserSettings,recovery?:AcceptedSettings}} SettingsInput
 * @typedef {{kind: 'selected', selection: ReasoningSelection} |
 *   {kind: 'rejected', profileId: string, requestedLevel?: string, availableLevels: readonly string[]}} ReasoningResolution
 * @typedef {{profileId: string, providerId: string, model: string, capabilities?: Readonly<Record<string, Capability>>,
 *   reasoning?: ReasoningCatalog, unavailable?: string}} Profile
 * @typedef {{sessionId: string}} ProviderSession
 * @typedef {Request['attachments'][number]|import('./contracts.js').ContentAttachment} UserAttachment
 * @typedef {{requestId:string,text:string,content:readonly import('./contracts.js').ContentSegment[],required?:boolean}} OrderedTurn
 * @typedef {{inputSchema: Record<string, unknown>, list: (input: unknown) => unknown}} CatalogDiscovery
 * @typedef {'new' | 'resumed' | 'unknown' | 'unsupported'} NativeControllerSession
 * A provider opting into deferred Controller preparation receives an empty
 * initial context and calls prepareContext once, after negotiation and directly
 * before rendering and sending. Pass the Catalog lookup name only when available
 * to this invocation. Repeated or closed calls throw. A preparation error must
 * leave the native prompt unsent. Providers using context directly omit the flag.
 * The optional session fact describes final native negotiation. When reporting
 * readiness, validate the same fact after rendering. Recheck admission after
 * validation, then initiate the native send and call the returned publisher
 * synchronously before processing live output.
 * timeoutMs is nullable metadata. A call that waited for stopped Controller
 * cleanup receives the remaining positive milliseconds rounded up at handoff.
 * The owner signal enforces the invocation deadline.
 * @typedef {{attemptId: string, operationId: string, actionId: string, kind: 'controller' | 'delegate',
 *   objective: string, expectedResult?: string, continuationReference?: string, controllerBinding?: string, controllerRestoreRequired?: boolean, instructions: readonly string[], profile: Profile, workspaceContext?: Request['workspaceContext'],
 *   attachments?: readonly UserAttachment[], orderedTurns?:readonly OrderedTurn[], userContentMaxBytes?:number, readUserPayload?:(ref:string, descriptor?:UserAttachment)=>Promise<Uint8Array|undefined>, requiredCapabilities?: readonly string[], reasoning?: ReasoningSelection, collaborationMode?: NativeSetting, approvalMode?: NativeSetting,
 *   userConstraints: readonly string[], skillInstructions?: readonly SkillInstructions[], context: readonly ContextItem[], prepareContext?: (discoveredTool?: string, nativeSession?: NativeControllerSession) => readonly ContextItem[], controllerReady?: (nativeSession: NativeControllerSession) => void | (() => void), authorityRef: string, timeoutMs: number | null,
 *   signal: AbortSignal, userStopped?: () => boolean, reportControllerSetupReceipt?: (result: Pick<ProviderResult, 'outcome' | 'dispatchCertainty' | 'controllerRecoveryBinding' | 'controllerRestoreResolved' | 'controllerRestoreUnresolved' | 'controllerSetupReleased' | 'controllerSetupDeliveryOnly'>) => void, isActive?: () => boolean, dispatchRefusal?: () => 'REVOKED' | 'PERMISSION_DENIED' | 'DEADLINE_EXCEEDED' | 'CANCELLED' | undefined, contextAccess?: ContextPort, catalogDiscovery?: CatalogDiscovery, evidenceAccess?: LiveEvidencePort, captureObservation?: (item: ProviderObservation, rotation: ObservationRotation) => string | undefined, evictObservationPayload?: (ref: string, checkOnly?: true) => boolean, evictObservationDescriptor?: (ref: string, checkOnly?: true) => boolean, publishFindings?: FindingPublicationPort, preflightIntent?: ControllerPreflight, externalTools?: AttemptTools, idempotencyKey?: string, permissions?: Pick<AttemptPermissions, 'request'>, interactions?: Pick<AttemptInteractions, 'request' | 'supports'>,
 *   controllerDelivery?: 'intent_text' | 'intent_mcp', controllerDecisionToolName?: string}} Invocation
 * @typedef {{kind: 'reasoning' | 'user_message' | 'tool' | 'plan' | 'finding', payload: unknown,
 *   nativeId?: string, nativeKind?: string}} ProviderActivity
 * Activity callbacks may explicitly accept a borrowed payload only if they synchronously copy or discard it without mutation or retention.
 * @typedef {((item: ProviderActivity) => void) & {acceptsBorrowedPayload?: true}} ActivityCallback
 * @typedef {ProviderActivity & {operationId: string, attemptId: string, profileId: string, providerId: string,
 *   source: 'provider_activity', sequence: number, actionId?:string, invocationKind?:'controller'|'delegate'}} ActivityEvent
 * @typedef {{operationId: string, attemptId?: string}} ActivityScope
 * @typedef {ActivityEvent | {kind: 'gap', operationId: string, attemptId?: string, droppedCount: number,
 *   reason: 'overflow', sequenceRange?: {first: number, last: number}}} ActivityNotice
 * @typedef {(event: ActivityNotice) => void | Promise<void>} ActivityListener
 * Adapter-owned result identity: outputObservationRef names the exact report already
 * emitted for this attempt, with its recorded completeness. The linked report
 * can be truncated if the adapter returns that exact captured value.
 * outputObservationParsed:true additionally attests that output/decisionTextError
 * were derived by parsing that complete reported text, not another message.
 * Omit for unproven correlation; built-in adapters do not identify failed
 * intermediate messages as final results.
 * A separate controllerDeclaration may name its own exact observationRef;
 * a text adapter may name the same complete parsed native message explicitly.
 * Without that declaration pointer, ordinary output identity alone is not
 * proof of the separate declaration's source, even for equal JSON values.
 * controllerDeclaration.derivedFromOutput:true is an optional adapter
 * attestation that the intent value was derived directly from the same
 * complete assembled output, when neither native observation pointer is
 * available. It permits correlation only to the existing complete synthetic
 * Controller output, never a conflicting, incomplete or independent report.
 * It does not change outputObservationParsed or require a new observation.
 * This is optional technical provenance, not a capability or an admission field.
 * controllerRestoreResolved attests that the adapter established absence or
 * safe abandonment of the specific binding supplied to this call.
 * controllerRestoreUnresolved attests that the supplied binding may have been
 * acquired and release remains unconfirmed. Both apply to a correlated not_sent
 * failure. Neither establishes a reusable detached binding or authorizes a retry.
 * controllerSetupDeliveryOnly is an independent final not_sent setup receipt
 * with no disposition of the prior target. The owner validates its complete
 * scoped observations before relying on it across an interruption.
 * controllerSetupReleased attests release of a session acquired before setup failed.
 * controllerRecoveryBinding is an opaque target for recovering a distinct acquired
 * session whose release remains unconfirmed, or false if acquisition may
 * have occurred and no bounded recovery target can be recorded.
 * Either may accompany confirmed retirement of the supplied prior binding.
 * @typedef {{outcome: Outcome, output?: unknown, outputObservationRef?: string, outputObservationParsed?: true, findings?: unknown, dispatchCertainty: 'not_sent' | 'sent' | 'unknown',
 *   controllerRestoreResolved?: true, controllerRestoreUnresolved?: true, controllerSetupDeliveryOnly?: true,
 *   controllerSetupReleased?: true, controllerRecoveryBinding?: string | false,
 *   controllerRecoveryUnavailable?: 'restore_method_unavailable'|'restore_scope_unavailable',
 *   reasoningUnavailable?: 'session_option_unavailable' | 'session_option_rejected',
 *   settingUnavailable?: {feature:'collaborationMode'|'approvalMode',option:string,cause:string},
 *   contentUnavailable?: {cause:'native_modality_unavailable'|'resource_transport_unavailable'|'payload_unavailable'|'native_prompt_frame_limit'|'user_content_not_deliverable',ref?:string},
 *   decisionTextError?: 'invalid_json' | 'non_object' | 'depth',
 *   controllerDeclaration?: {kind:'intent',value:unknown,observationRef?:string,derivedFromOutput?:true,proposalRef?:string} |
 *     {kind:'missing'|'conflict'} | {kind:'invalid',reason:import('./decode.js').FieldError}}} ProviderResult
 * @typedef {{
 *   describe: () => Promise<ProviderDescription>,
 *   supportsIdempotency?: true,
 *   supportsReasoningSelection?: true,
 *   supportsCollaborationMode?: true,
 *   supportsApprovalMode?: true,
 *   supportsOrderedContent?: true,
 *   defersControllerContext?: true,
 *   negotiatesCapabilities?: readonly string[],
 *   open: (profile: Profile, signal: AbortSignal) => Promise<ProviderSession>,
 *   invoke: (session: ProviderSession, request: Invocation, observe: (item: ProviderObservation) => string | undefined, activity?: ActivityCallback) => Promise<ProviderResult>,
 *   lookupStatus?: (query: {operationId: string, attemptId: string, profile: Profile, signal: AbortSignal}) =>
 *     Promise<Pick<ProviderResult, 'outcome' | 'dispatchCertainty'> | undefined>,
 *   cancel: (session: ProviderSession, attemptId: string) => Promise<void>,
 *   close: (session: ProviderSession) => Promise<void | {controllerBinding?: string, completedReplacement?: {attemptId:string, priorBinding:string, closedBinding:string, absent?:true}}>
 * }} ProviderPort
 *
 * @typedef {'corrupt_snapshot' | 'unsupported_version' | 'io'} SnapshotUnavailableReason
 * @typedef {{kind: 'unavailable', ref: string, reason: SnapshotUnavailableReason, requestMatch?: true | 'unknown'}} UnavailableSnapshot
 * @typedef {Operation | UnavailableSnapshot} StateListEntry
 * @typedef {{bytes:Uint8Array,reference:ArtifactReference}} UserPayload
 * @typedef {{kind: 'committed'} | {kind: 'conflict'} | {kind: 'unavailable'}} CommitResult
 * @typedef {{
 *   open: (retention?: ArtifactRetention) => Promise<void>,
 *   load: (operationId: string) => Promise<Operation | undefined>,
 *   legacyControllerEvidence?:import('./operation.js').LegacyControllerEvidenceReader,
 *   supportsUserPayloadCommit?:true,
 *   stableOwnedArtifacts?:true,
 *   acquireOperation?: (operationId: string, create?: boolean, prepare?: boolean) => Promise<void>,
 *   prepareOperation?: (operationId: string, publishControl?: boolean) => Promise<void>,
 *   releaseOperation?: (operationId: string) => Promise<void>,
 *   ownsOperation?: (operationId: string) => boolean,
 *   assertOperationIdle?: (operationId: string) => Promise<void>,
 *   bindInitialRequest?: (requestId: string, operationId: string, namespace?: string) => Promise<boolean>,
 *   reserveInitialOperation?: (requestId: string, operationId: string, namespace?: string) => Promise<boolean>,
 *   commit: (operationId: string, expectedRevision: number | null, next: Operation, payloads?:readonly UserPayload[]) => Promise<CommitResult>,
 *   list: (requestId?: string, namespace?: string) => Promise<readonly StateListEntry[]>,
 *   close: () => Promise<void>,
 *   writeArtifact?: ArtifactStore['writeArtifact'],
 *   readArtifact?: ArtifactStore['readArtifact'],
 *   readArtifactSlice?: ArtifactStore['readArtifactSlice'],
 *   artifactPresence?: ArtifactStore['artifactPresence']
 * }} StateStore
 * @typedef {{maxAgeMs?: number, maxBytes?: number}} ArtifactRetention
 * @typedef {'present' | 'missing' | 'retention'} ArtifactPresence
 * @typedef {{kind: 'available', bytes: Uint8Array} | {kind: 'unavailable', reason?: 'retention'} | {kind: 'integrity_error'}} ArtifactRead
 * @typedef {{
 *   writeArtifact: (bytes: Uint8Array, maxBytes: number, operationId?: string) => Promise<ArtifactReference>,
 *   readArtifact: (reference: ArtifactReference, maxBytes: number, operationId?: string) => Promise<ArtifactRead>,
 *   readArtifactSlice?: (reference: ArtifactReference, offset: number, length: number, operationId?: string) => Promise<ArtifactRead>,
 *   artifactPresence: (reference: ArtifactReference, operationId?: string) => Promise<ArtifactPresence>
 * }} ArtifactStore
 *
 * @typedef {{id: string, version?: string, description?: string, resources?: readonly string[], unavailable?: string,
 *   instructions?: string}} SkillMetadata
 * @typedef {{id: string, version?: string, status: 'complete' | 'truncated' | 'unavailable',
 *   instructions?: string, reason?: string}} SkillInstructions
 * @typedef {{kind: 'profile', value: Profile} |
 *   {kind: 'role', value: {id: string, instructions: string, purpose?: string, preferredProfiles?: readonly string[]}} |
 *   {kind: 'skill', value: SkillMetadata} |
 *   {kind: 'tool', value: Omit<ToolMetadata, 'inputSchema'>}} CatalogEntry
 * @typedef {{
 *   list: () => Promise<readonly CatalogEntry[]>,
 *   preferences?: Readonly<{roleId?: string, skillIds: readonly string[]}>,
 *   loadSkill?: (id: string, maxBytes: number, signal: AbortSignal) => Promise<SkillInstructions>,
 *   resolve: (kind: CatalogEntry['kind'], id: string) => Promise<CatalogEntry | undefined>,
 *   selectReasoning?: (profileId: string, level?: string) => ReasoningResolution
 * }} Catalog
 * @typedef {{id: string, description: string, resource: string, effect: 'read' | 'write',
 *   inputSchema: Record<string, unknown>}} ToolMetadata
 * @typedef {{attemptId: string, operationId: string, callId: string, signal: AbortSignal}} ToolScope
 * @typedef {ToolMetadata & {invoke: (input: unknown, scope: ToolScope) => Promise<unknown>,
 *   cancel?: (scope: ToolScope) => void | Promise<void>, permissionPreviewFields?: readonly string[]}} ToolDefinition
 * @typedef {{status: 'completed' | 'failed' | 'truncated' | 'invalid_input' | 'denied' | 'unavailable' | 'closed' | 'unknown' | 'budget',
 *   effect: 'none' | 'possible' | 'unknown', output?: unknown, callId?: string, ref?: string}} ToolResult
 * @typedef {ToolResult & {callId: string, toolId: string, attemptId: string, late?: true}} ToolReceipt
 * @typedef {{list: () => ToolMetadata[], call: (id: string, input: unknown) => Promise<ToolResult>}} AttemptTools
 * @typedef {{bind: (scope: {attemptId: string, operationId: string, signal: AbortSignal, isActive: () => boolean,
 *   permissions?: Pick<AttemptPermissions, 'request'>, newId: () => string, maxBytes: number,
 *   retainWrite?: () => () => void,
 *   receive: (toolId: string, receipt: ToolReceipt) => string}) => AttemptTools}} ToolPort
 * @typedef {'closed' | 'invalid_cursor' | 'invalid_ref' | 'invalid_offset' | 'missing' | 'payload' | 'evicted' | 'never_captured' | 'budget' | 'native_identity_scope' | 'unknown_correlation'} LiveEvidenceUnavailableReason
 * @typedef {Pick<import('./observation.js').Observation, 'ref' | 'source' | 'completeness' | 'providerRef' | 'provenance' | 'reportedContext' | 'artifact' | 'summary' | 'native' | 'captureState'> & {omittedMetadataFields?: string[], hasCapturedValue?: boolean, preview?:import('./directory-query.js').DirectoryPreview}} LiveEvidenceItem
 * @typedef {(LiveEvidenceItem & {index:number}) | {kind:'unavailable',reason:'budget'|'evicted',index:number}} LiveEvidenceListItem
 * @typedef {{kind:'available',cursor:number|import('./directory-query.js').LiveQueryCursor,total:number,items:LiveEvidenceListItem[],resumeCursor:number|import('./directory-query.js').LiveQueryCursor,nextCursor?:number|import('./directory-query.js').LiveQueryCursor,scanned?:number} |
 *   {kind:'unavailable',reason:LiveEvidenceUnavailableReason}} LiveEvidenceList
 * @typedef {{kind:'value',item:LiveEvidenceItem,value:unknown}} LiveEvidenceValue
 * @typedef {{kind:'chunk',item:LiveEvidenceItem,format:'utf8'|'json',offset:number,totalBytes:number,
 *   base64:string,nextOffset?:number} | {kind:'unavailable',reason:LiveEvidenceUnavailableReason}} LiveEvidenceChunk
 * @typedef {LiveEvidenceValue | LiveEvidenceChunk} LiveEvidenceFetch
 * Native correlation is opt-in by a trusted adapter that owns one native identity scope
 * for the whole invocation. A live position is never a historical or citation ref.
 * @typedef {{list:(cursor?:number|'tail'|import('./directory-query.js').LiveQueryCursor,scope?:{invocationScoped?:true},query?:import('./directory-query.js').DirectoryQuery)=>LiveEvidenceList,
 *   fetch:(ref:string|{index:number},range?:{offset:number,maxBytes?:number})=>LiveEvidenceFetch}} LiveEvidencePort
 * @typedef {{kind:'committed'|'previously_committed',refs:string[]} | {kind:'rejected'|'uncertain',reason:string,diagnostic?:import('./decode.js').FieldError}} FindingPublicationReceipt
 * @typedef {(input:unknown)=>Promise<FindingPublicationReceipt>} FindingPublicationPort
 * @typedef {{kind:'checked',issues:{path:string,expected:string,availability?:'not_in_snapshot'|'ambiguous'}[],
 *   omittedCount:number,advisory:true} | {kind:'unchecked',reason:'budget'|'closed'|'unavailable',advisory:true}} PreflightResult
 * @typedef {(intent:unknown, proposalRef?:string)=>PreflightResult} ControllerPreflight
 * @typedef {{
 *   list: (cursor?: import('./directory-query.js').HistoryListCursor, query?:import('./directory-query.js').DirectoryQuery) => ContextList,
 *   fetch: (ref: string | ContextPosition, sourceOperationId?: string, range?: {offset: number, maxBytes?: number}) => Promise<ContextFetch>,
 *   captureArtifact: (bytes: Uint8Array) => Promise<string | undefined>,
 *   recheckSharedRead?: (ref:string|ContextPosition,sourceOperationId:string)=>'allowed'|'denied'|'closed'
 * }} ContextPort
 * @typedef {{kind: 'available', item: ContextItem, bytes?: Uint8Array} |
 *   {kind: 'chunk', item: ContextDirectoryItem & {provenance?: ContextItem['provenance'], artifact?: ContextItem['artifact']},
 *     format: 'utf8' | 'json' | 'binary', offset: number, totalBytes: number, base64: string, nextOffset?: number} |
 *   {kind: 'unavailable', reason: 'denied' | 'missing' | 'payload' | 'ambiguous' | 'retention' | 'evicted' | 'never_captured' | 'budget' | 'integrity_error' | 'closed' | 'invalid_offset'}} ContextFetch
 * @typedef {NonNullable<ContextItem['receivedSequence']>} ContextPosition
 * @typedef {Pick<ContextItem, 'source' | 'completeness' | 'attemptId' | 'receivedSequence' |
 *   'providerRef' | 'kind' | 'outputKind' | 'unavailableReason' | 'captureState' | 'native' | 'omittedMetadataFields'> & {ref: string | ContextPosition, reportedLocation?: string, scanIndex?:number, preview?:import('./directory-query.js').DirectoryPreview}} ContextDirectoryItem
 * @typedef {number | {revision: number, index: number}} HistoryCursor
 * @typedef {{kind: 'available', cursor: {revision: number, index: number, queryKey?:string,viewKey?:string}, items: ContextDirectoryItem[], nextCursor?: {revision: number, index: number,queryKey?:string,viewKey?:string},scanned?:number} |
 *   {kind: 'unavailable', reason: 'closed' | 'invalid_cursor' | 'budget' | 'native_identity_scope' | 'unknown_correlation'}} ContextList
 * @typedef {(share: {sourceOperationId: string, targetOperationId: string, ref: string, profileId: string}) => boolean} ContextShare
 * @typedef {(retry: {operationId: string, attemptId: string, actionId: string, profileId: string}) => boolean} RetryApproval
 * @typedef {{reference: string, authorize: (reference: string, profileId: string) =>
 *   'ALLOWED' | 'PERMISSION_DENIED' | 'REVOKED',
 *   authorizeOperationManagement?: (reference: string, operationId: string) => 'ALLOWED' | 'PERMISSION_DENIED' | 'REVOKED'}} AuthorityPort
 * @typedef {{kind: 'input', nativeKind: string, providerRequestId: string, payload: unknown}} InteractionRequest
 * @typedef {InteractionRequest & {requestId: string, operationId: string, attemptId: string, profileId: string, deadlineAt: number | null}} PendingInteraction
 * @typedef {{kind: 'answered', payload: unknown} | {kind: 'unavailable' | 'cancelled' | 'timed_out' | 'invalid'} |
 *   {kind: 'error', code: number, message: string, data?: unknown}} InteractionResult
 * @typedef {{requestId: string, operationId: string, attemptId: string, providerRequestId: string, payload: unknown}} InteractionReply
 * @typedef {{supports: (kind: InteractionRequest['kind']) => boolean,
 *   request: (input: InteractionRequest, requestSignal?: AbortSignal) => Promise<InteractionResult>, close: () => void}} AttemptInteractions
 * @typedef {{bind: (scope: {operationId: string, attemptId: string, profileId: string, signal: AbortSignal,
 *   isActive: () => boolean, deadline: number | null, clock: import('./diagnostics.js').Clock,
 *   report?: (event: string, reason: string) => void}) => AttemptInteractions}} InteractionPort
 * @typedef {{id: string, kind: 'allow' | 'deny', label?: string, scope?: 'once' | 'always'}} PermissionOption
 * @typedef {{source: 'provider_reported', title?: string, kind?: string, nativeToolCallId?: string,
 *   locations?: readonly {path: string, line?: number}[], details?: string | Readonly<Record<string, unknown>>}} PermissionAction
 * @typedef {{providerRequestId: string, resource: string, options: readonly PermissionOption[], action?: PermissionAction}} PermissionRequest
 * @typedef {{kind: 'selected', option: string} | {kind: 'denied' | 'cancelled' | 'unavailable' | 'invalid'}} PermissionResult
 * @typedef {{request: (request: PermissionRequest) => Promise<PermissionResult>, close: () => void}} AttemptPermissions
 * @typedef {{
 *   bind: (attempt: {operationId?: string, attemptId: string, authorityRef: string, profileId: string, signal: AbortSignal,
 *     report?: (event: 'permission.requested' | 'permission.resolved' | 'permission.expired', reason: string) => void
 *   }) => AttemptPermissions
 * }} PermissionPort
 */

export {};
