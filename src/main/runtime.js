import { historicalOutcomeReports } from '../core/snapshot.js';
import { createHash, randomUUID } from 'node:crypto';
import { emitDiagnostic } from '../core/diagnostics.js';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { createOperationStateStore } from '../adapters/state/operation-store.js';
import { loadProjectPreferences } from '../adapters/configuration/project-file.js';
import { createAuthorityGrant } from '../application/configuration/authority.js';
import { decodeConfiguration } from '../application/configuration/decode-config.js';
import { createInteractionBroker } from '../application/interactions.js';
import { createPermissionBroker } from '../application/configuration/permissions.js';
import { createOrchestrator } from '../application/orchestrator.js';
import { describeUserSettings, resolveFeatureChoices, workerApproval, workerApprovalApplicability } from '../application/configuration/user-settings.js';
import { defaultUserContentMaxBytes, userAttachments, bindUserPayloadOwners, bindHistoricalUserPayloadOwners } from '../application/user-content.js';
import { sameRecord } from '../core/operation.js';
import { createEventStream } from '../application/events.js';
import { createBoundedDelivery } from '../application/delivery.js';
import { operationTrace } from '../hosts/commands.js';
import { loadExtensions } from './extensions.js';
import { knownConfigurationSecrets } from './configuration-secrets.js';
import { createNdjsonSink, defaultDiagnosticMaxFileBytes, defaultDiagnosticQueueMaxBytes } from '../adapters/state/ndjson-diagnostics.js';

/** @import {DiagnosticPort} from '../core/diagnostics.js' */
/** @import {AuthorityPort} from '../core/ports.js' */

import { RuntimeError } from './runtime-error.js';
import { discoverAgentSkills, selectAgentSkill } from '../adapters/configuration/agent-skills.js';

/**
 * @typedef {{
 *   configuration: string, configurationDirectory?: string, stateDirectory?: string,
 *   project?: {cwd?: string, path?: string}, launch?: unknown,
 *   diagnostics?: DiagnosticPort, authority?: AuthorityPort,
 *   operationOwnership?: NonNullable<Parameters<typeof createOperationStateStore>[1]>,
 *   acp?: NonNullable<Parameters<typeof loadExtensions>[1]['acp']>,
 *   permissions?: Omit<Parameters<typeof createPermissionBroker>[0], 'authority' | 'ids'>,
 *   interactions?: Omit<Parameters<typeof createInteractionBroker>[0], 'ids'>
 * }} RuntimeOptions
 */

/** @param {RuntimeOptions} options @param {() => Promise<void>} [onStoreOpen] */
export async function openRuntime(options, onStoreOpen) {
  // The persisted operation journal is authoritative; diagnostic I/O is best effort.
  // Create the sink only after resolving the state directory.
  const config = await decodeConfiguration(options.configuration);
  if (config.kind === 'rejected') {
    throw new RuntimeError(config.reason.code, config.reason.constraint, config.reason.path);
  }
  const location = options.stateDirectory ?? config.value.storage?.directory;
  if (!location || (!isAbsolute(location) && !options.configurationDirectory)) {
    throw new RuntimeError('INVALID_CONFIGURATION', 'State directory requires an absolute path or a configuration directory', '/storage/directory');
  }
  const directory = resolve(options.configurationDirectory ?? '/', location);
  const redaction = knownConfigurationSecrets(config.value.providers);
  const secretValues = redaction.secrets;
  const diagnostics = createEventStream(options.diagnostics ?? createNdjsonSink({
    directory: resolve(directory, 'diagnostics'),
    maxFileBytes: config.value.diagnostics?.maxFileBytes,
    retainedFiles: config.value.diagnostics?.retainedFiles,
  }), { secrets: secretValues, captureBodies: config.value.diagnostics?.captureBodies,
    maxPrivateRecordBytes: Math.min(config.value.diagnostics?.maxFileBytes ?? defaultDiagnosticMaxFileBytes, defaultDiagnosticQueueMaxBytes) });
  if (config.value.diagnostics?.captureBodies) {
    try { process.stderr.write('Warning: diagnostic prompt capture is enabled; arbitrary prompt text may contain sensitive data.\n'); } catch { /* Best effort warning. */ }
  }
  const store = createOperationStateStore(directory,options.operationOwnership);
  const clock = { now: Date.now, monotonicNow: () => performance.now() };
  const ids = { newId: randomUUID };
  const configurationRef = 'config:' + createHash('sha256').update(options.configuration).digest('hex');
  const authority = options.authority ?? createAuthorityGrant({
    reference: 'local-user', origin: 'user', profileIds: Object.keys(config.value.profiles),
  });
  await mkdir(directory, { mode: 0o700, recursive: true });
  await store.open(config.value.storage?.artifactRetention);
  /** @type {Awaited<ReturnType<typeof loadExtensions>> | undefined} */
  let extensions;
  try {
    await onStoreOpen?.();
    const registry = extensions = await loadExtensions(config.value, {
      directory: options.configurationDirectory, clock, ids, diagnostics,
      privateDiagnostics:{emit:diagnostics.emitPrivate,flush:()=>{}}, launchOptions: options.launch, acp: options.acp,
    });
    const { selection, catalog } = registry;
    /** @param {typeof selection} resolved */
    function requireConfiguration(resolved) {
      if (resolved.kind === 'rejected') {
        throw new RuntimeError('INVALID_CONFIGURATION', resolved.source + ': ' + resolved.constraint, resolved.path);
      }
      return resolved.value;
    }
    const base = requireConfiguration(selection);
    /** @param {import('../core/contracts.js').Request['workspaceContext']} workspace */
    async function workspaceConfiguration(workspace) {
      const project = await loadProjectPreferences(options.project?.path !== undefined
        ? options.project : { cwd: workspace?.cwd ?? options.project?.cwd });
      if (project.kind === 'unavailable') throw new RuntimeError('INVALID_CONFIGURATION', 'Cannot read project preferences', project.path);
      return project.kind === 'available' ? requireConfiguration(registry.resolveProject(project.text)) : base;
    }
    /** @param {import('../core/contracts.js').Request['workspaceContext']} workspace
     * @param {string} [controllerProfile] @param {import('../core/contracts.js').UserSettings} [overrides]
     */
    async function settings(workspace, controllerProfile, overrides) {
      return describeUserSettings(await workspaceConfiguration(workspace),catalog,authority,registry.providerFor,controllerProfile,overrides);
    }
    /** @param {import('../core/contracts.js').Request['workspaceContext']} workspace @param {string} [controllerProfile]
     * @param {import('../core/ports.js').SettingsInput} [input]
     */
    async function resolveExecution(workspace, controllerProfile, input={}) {
      const selectedConfig = await workspaceConfiguration(workspace);
      const requested=input.recovery?.profileId??controllerProfile;
      if (requested !== undefined) {
        const decision = authority.authorize(authority.reference, requested);
        if (decision !== 'ALLOWED') throw new RuntimeError(decision, 'Controller profile is outside the active grant', '/controllerProfile');
      }
      const selected = await registry.selectController(requested ?? selectedConfig.controllerProfile);
      if (selected.kind === 'unavailable') {
        throw new RuntimeError('CAPABILITY_UNAVAILABLE', selected.reason, '/controllerProfile');
      }
      const resolved=resolveFeatureChoices(selectedConfig,selected.profile.profileId,input.recovery?.overrides??input.explicit,input.inherited);
      if(resolved.kind==='rejected')throw new RuntimeError('CAPABILITY_UNAVAILABLE','Unknown logical user setting',resolved.path);
      const {choices,overrides}=resolved;
      /** @type {import('../core/ports.js').AcceptedSettings|undefined} */
      let accepted={
        profileId:selected.profile.profileId,providerId:selected.profile.providerId,model:selected.profile.model,configurationRef,
        ...(Object.keys(overrides).length&&{overrides}),...choices,
      };
      if(input.recovery) {
        if(!accepted)throw new RuntimeError('CAPABILITY_UNAVAILABLE','Accepted settings missing','/userSettings');
        const {configurationRef:_current,...effective}=accepted;
        const {configurationRef:_historical,approvalMappingsRef:_legacyMappings,...historical}=input.recovery;
        if(!sameRecord(effective,historical))throw new RuntimeError('CAPABILITY_UNAVAILABLE','Accepted Controller settings are no longer compatible','/userSettings');
        accepted=input.recovery;
      }
      return {
        catalog: registry.projectCatalog(selectedConfig), profile: selected.profile, provider: selected.provider,
        settings:accepted, reasoningBindingFor:(/** @type {import('../core/ports.js').Profile} */ profile)=>selectedConfig.providers[profile.providerId]?.featureBindings?.reasoningEffort,
        workerApproval:(/** @type {string} */ profileId,/** @type {import('../core/ports.js').NativeSetting|undefined} */ choice)=>workerApproval(selectedConfig,profileId,choice),
        approvalApplicability:(/** @type {string} */ profileId,/** @type {import('../core/ports.js').NativeSetting|undefined} */ choice)=>workerApprovalApplicability(selectedConfig,profileId,choice),
        limits: {
          maxInvocations: selectedConfig.resources.maxInvocationsPerOperation,
          maxConcurrentInvocations: selectedConfig.resources.maxConcurrentInvocations,
        },
        defaultedLimits: {
          maxInvocations: selectedConfig.defaultedResourceCeilings.maxInvocationsPerOperation,
          maxConcurrentInvocations: selectedConfig.defaultedResourceCeilings.maxConcurrentInvocations,
        },
        invocationTimeoutMs: selectedConfig.resources.invocationTimeoutMs,
      };
    }
    // Validate explicit project preferences at startup, but do not require
    // their default provider to be executable just to inspect/select settings.
    if (options.project) await workspaceConfiguration(undefined);
    const permissions = createPermissionBroker({
      standing: config.value.permissions?.standing, ...options.permissions, authority, ids,
    });
    const interactions = createInteractionBroker({ ...options.interactions, ids });
    const coordinator = createOrchestrator({
      store, resolveExecution, providerFor: registry.providerFor,
      clock, ids, authority, permissions, interactions: options.interactions ? interactions : undefined, configurationRef, diagnostics, committedDiagnostic:diagnostics.emit, tools: registry.tools,
      userContentMaxBytes:config.value.input?.maxBytes??defaultUserContentMaxBytes,
      context: base.context, limits: {
        maxInvocations: base.resources.maxInvocationsPerOperation,
        maxConcurrentInvocations: base.resources.maxConcurrentInvocations,
      },
    });
    // Runtime-local technical diagnostics, independent of Operation
    // revisions. No bodies, synchronous flush or extra lifecycle hooks.
    let lifecycleSequence=0;
    /** @param {string} eventName @param {string} reasonCode @param {'info'|'error'} [level] @param {Readonly<Record<string,string|number|boolean|null>>} [details] */
    function lifecycle(eventName,reasonCode,level='info',details){
      emitDiagnostic(diagnostics,{schemaVersion:1,eventId:ids.newId(),receivedAt:clock.now(),
        sequence:++lifecycleSequence,level,component:'runtime',eventName,reasonCode,...(details&&{details})});
    }
    /** @type {Promise<void> | undefined} */
    let closing;
    function close() {
      return closing ??= (async()=>{
        lifecycle('runtime.shutdown_requested','SHUTDOWN');
        try{
          lifecycle('application.shutdown_started','SHUTDOWN');
          try{await coordinator.close();}
          finally{try{await registry.close();}finally{await store.close();}}
          lifecycle('runtime.cleanup_completed','COMPLETED');
        }catch(error){
          lifecycle('runtime.cleanup_failed','SHUTDOWN_FAILED','error');
          throw error;
        }finally{
          try { await diagnostics.flush(); } catch { /* Best effort. */ }
          diagnostics.close();
        }
      })();
    }
    const { submit, resume, inspect, inspectFinding, findRequest, bindHistoricalResponse, cancel, settleOrphan, closeOwnedOperation, subscribeActivity } = coordinator;
    /**
     * Share one FIFO so readiness and provider activity reach presentation in
     * emission order. Streams only enqueue; the consumer runs asynchronously.
     * @param {import('../core/ports.js').ActivityScope} scope
     * @param {(notice: import('../hosts/local-control.js').ControlNotice) => void | Promise<void>} listener
     */
    function subscribePresentation(scope, listener) {
      /** @type {ReturnType<typeof createBoundedDelivery<Exclude<import('../hosts/local-control.js').ControlNotice,{channel:'gap'}>, Extract<import('../hosts/local-control.js').ControlNotice,{channel:'gap'}>>>} */
      const delivery = createBoundedDelivery(listener,
        (/** @type {Extract<import('../hosts/local-control.js').ControlNotice,{channel:'gap'}> | undefined} */ prior, _dropped, count) =>
          (/** @type {const} */ ({channel:'gap', droppedCount:(prior?.droppedCount ?? 0)+count, reason:'overflow'})));
      const activity = coordinator.attachActivity(scope, {close:delivery.close,
        enqueue: (event, bytes) => delivery.enqueue({channel:'activity', event}, bytes),
        omit: (event, count) => delivery.omit({channel:'activity', event}, count)});
      const execution = diagnostics.attach(scope, {close:delivery.close,
        enqueue: (notice, bytes) => delivery.enqueue({channel:'execution', ...notice}, bytes)});
      const detach = () => { activity(); execution(); };
      return Object.assign(() => { detach(); delivery.close(); },
        { finish: () => { detach(); return delivery.finish(); } });
    }
    /** @param {string} operationId */
    const trace = async operationId => operationTrace(await inspect(operationId), redaction);
    const api = Object.freeze({ submit, resume, inspect, inspectFinding, findRequest, bindHistoricalResponse, cancel, settleOrphan, closeOwnedOperation, lifecycle, settings,
      historyReports: (/** @type {import('../core/operation.js').Operation} */ operation) =>
        historicalOutcomeReports(operation, store.legacyControllerEvidence),
      ownsOperation:store.ownsOperation,
      async inputCapabilities(){
        const entries=await catalog.list();
        const candidates=entries.flatMap(entry=>{
          if(entry.kind!=='profile'||entry.value.unavailable||
            authority.authorize(authority.reference,entry.value.profileId)!=='ALLOWED')return [];
          const executor=registry.providerFor(entry.value);
          return executor?.supportsOrderedContent===true?[{capabilities:entry.value.capabilities??{},executor}]:[];
        });
        // Use the same support/negotiation contract as invocation admission.
        /** @param {string} key */
        const supports=key=>candidates.some(({capabilities,executor})=>capabilities[key]?.support==='supported'||
          (capabilities[key]?.support==='unknown'&&executor.negotiatesCapabilities?.includes(key)));
        return {image:supports('input.image'),audio:supports('input.audio'),embeddedContext:supports('input.attachments')};
      },
      async readUserPayload(/** @type {string} */ operationId, /** @type {string} */ ref){
        const operation=await inspect(operationId);
        const payload=bindUserPayloadOwners(userAttachments(operation))?.(ref);
        if(!payload)return;
        const result=await store.readArtifact(payload,payload.size,operationId);
        if(result.kind==='available')return result.bytes;
      },
      async historicalUserPayloadReader(/** @type {string} */ operationId){
        const owner=bindHistoricalUserPayloadOwners(await inspect(operationId));
        return async (/** @type {string} */ requestId,/** @type {number} */ index,/** @type {string} */ ref,/** @type {string} */ kind)=>{
          const payload=owner(requestId,index,ref,kind);
          if(!payload)return;
          const result=await store.readArtifact(payload,payload.size,operationId);
          if(result.kind==='available')return result.bytes;
        };
      },
      skills: (/** @type {string} */ cwd) => discoverAgentSkills(cwd),
      selectSkill: (/** @type {string} */ cwd, /** @type {string} */ selection) => selectAgentSkill(cwd,selection),
      trace,
      subscribe: diagnostics.subscribe, subscribeExecution: (/** @type {import('../core/ports.js').ActivityScope} */ scope, /** @type {import('../application/events.js').EventListener} */ listener) => diagnostics.subscribe(listener, scope), subscribeActivity, pendingInteractions: interactions.pending,
      subscribePresentation, respondInteraction: interactions.respond, configurationRef, close });
    return { api, coordinator, permissions, interactions, configurationRef, directory, catalog, close, lifecycle };
  } catch (error) {
    try { await extensions?.close(); }
    finally {
      try { await diagnostics.flush(); } catch { /* Best effort. */ }
      diagnostics.close();
      await store.close();
    }
    throw error;
  }
}

/** @param {RuntimeOptions} options */
export async function openOrchestrator(options) {
  return (await openRuntime(options)).api;
}

/** Read the same user descriptors without acquiring a State Store writer.
 * @param {string} configuration @param {string} directory @param {string} cwd @param {string} [controllerProfile]
 */
export async function readUserSettings(configuration,directory,cwd,controllerProfile) {
  const config=await decodeConfiguration(configuration);
  if(config.kind==='rejected')throw new RuntimeError(config.reason.code,config.reason.constraint,config.reason.path);
  const project=await loadProjectPreferences({cwd});
  if(project.kind==='unavailable')throw new RuntimeError('INVALID_CONFIGURATION','Cannot read project preferences',project.path);
  const registry=await loadExtensions(config.value,{directory,clock:{now:Date.now,monotonicNow:()=>performance.now()},ids:{newId:randomUUID},projectText:project.kind==='available'?project.text:undefined});
  try {
    if(registry.selection.kind==='rejected')throw new RuntimeError('INVALID_CONFIGURATION',registry.selection.constraint,registry.selection.path);
    const authority=createAuthorityGrant({reference:'local-user',origin:'user',profileIds:Object.keys(config.value.profiles)});
    return await describeUserSettings(registry.selection.value,registry.catalog,authority,registry.providerFor,controllerProfile);
  }finally{await registry.close();}
}
