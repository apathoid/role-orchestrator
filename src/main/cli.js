#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { access, stat } from 'node:fs/promises';
import { constants, fstatSync } from 'node:fs';
import { delimiter, isAbsolute, resolve } from 'node:path';
import { createCliInput } from '../hosts/cli-input.js';
import { pollAttachedInputs } from '../hosts/attached-input.js';
import { cliOwner } from '../hosts/cli-owner.js';
import { cliPresentation } from '../hosts/cli-presentation.js';
import { callControl, openControl, readDescriptor } from '../hosts/local-control.js';
import { runCli } from '../hosts/cli.js';
import { dispatchCommand, hostError, HostError, isAdministrativeAction, operationTrace } from '../hosts/commands.js';
import { cliConfiguration, cliStoreSelection, configurationPath, executionControlRef } from './cli-config.js';
import { knownConfigurationSecrets } from './configuration-secrets.js';
import { operationDirectory, probeScopedOperation, readInitialOperationId, readScopedOperation } from '../adapters/state/operation-store.js';
import { controlStreams } from '../hosts/control-streams.js';

const cwd = process.cwd();
/** @type {(()=>void)|undefined} */
let deferredSummary;
function sharedTerminal(){
  if(!process.stdout.isTTY||!process.stderr.isTTY)return false;
  try{const a=fstatSync(1),b=fstatSync(2);return a.dev===b.dev&&a.ino===b.ino&&a.rdev===b.rdev;}catch{return false;}
}

/**
 * A static launch-path hint, not a promise that spawn will succeed.
 * Relative commands (including relative PATH entries) may resolve in a
 * different workspace when an actual provider attempt is started.
 * @param {string} command
 * @returns {Promise<'executable' | 'unavailable' | 'cwd_dependent'>}
 */
async function executable(command) {
  if (!isAbsolute(command) && command.includes('/')) return 'cwd_dependent';
  const entries = isAbsolute(command) ? [] : (process.env.PATH ?? '').split(delimiter);
  const candidates = isAbsolute(command) ? [command]
    : entries.filter(dir => isAbsolute(dir)).map(dir => resolve(dir, command));
  for (const candidate of candidates) {
    try {
      if (!(await stat(candidate)).isFile()) continue;
      await access(candidate, constants.X_OK);
      return 'executable';
    } catch { /* Not a currently executable regular file at this location. */ }
  }
  return entries.some(dir => !isAbsolute(dir)) ? 'cwd_dependent' : 'unavailable';
}

/** @param {string} directory */
async function diagnoseState(directory) {
  try {
    if (!(await stat(directory)).isDirectory()) return 'not_directory';
    await access(directory, constants.R_OK | constants.W_OK | constants.X_OK);
    return 'accessible';
  } catch (error) {
    return error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'
      ? 'not_created' : 'unavailable';
  }
}

process.exitCode = process.argv[2] === 'acp' ? await (await import('./acp.js')).runAcpStdio(process.argv.slice(3))
  : await runCli(process.argv.slice(2), { cwd, stdin: process.stdin, stdout: process.stdout, stderr: process.stderr },
  async invocation => {
    if(invocation.command.action==='skills')return (await import('../adapters/configuration/agent-skills.js')).discoverAgentSkills(cwd);
    const administrative = isAdministrativeAction(invocation.command.action);
    const configured = administrative && invocation.stateDirectory !== undefined
      ? undefined : await cliConfiguration(invocation.config, invocation.stateDirectory).catch(error => {
        if (administrative && error instanceof HostError) {
          throw new HostError(error.code, error.message + '; specify --state-dir to select an existing State Store');
        }
        throw error;
      });
    const { stateDirectory, stateDirectorySource } = configured ??
      cliStoreSelection(configurationPath(invocation.config), invocation.stateDirectory);
    if (invocation.command.action === 'diagnose') {
      if (!configured) throw new HostError('INVALID_CONFIGURATION', 'Configuration is required');
      const providers = await Promise.all(Object.entries(configured.providers).map(async ([providerId, provider]) => ({
        providerId, adapter: provider.adapter, launch: provider.launch
          ? await executable(provider.launch.command) : 'adapter_default',
      })));
      const state = await diagnoseState(stateDirectory);
      // diagnose is a static inspection: neither provider sessions nor probes
      // are started, and missing state directories remain untouched.
      return {
        configuration: configured.path, stateDirectory, stateDirectorySource, state,
        runtime: { node: process.version, platform: process.platform, architecture: process.arch },
        capabilities: { status: 'unknown', reason: 'not_negotiated_without_provider_session' },
        providers, sideEffects: 'none',
        launchProbe: 'static_file_type_and_permissions_only',
      };
    }
    if(invocation.command.action==='settings') {
      if(!configured)throw new HostError('INVALID_CONFIGURATION','Configuration is required');
      const {readUserSettings}=await import('./runtime.js');
      return readUserSettings(configured.configuration,configured.configurationDirectory,cwd,invocation.command.controllerProfile);
    }
    const stop = new AbortController();
    const interrupt = () => stop.abort();
    process.on('SIGINT', interrupt);
    const interactive = Boolean(process.stdin.isTTY && process.stderr.isTTY && !invocation.stdin);
    const input = createCliInput(process.stdin,process.stderr,interactive,interrupt);
    const clients = cliOwner(input);
    const mode = invocation.presentation ?? (interactive && invocation.format === 'text' && ['run','resume'].includes(invocation.command.action) ? 'compact' : undefined);
    const renderer = cliPresentation(mode,input.print,input.printChunk,input.resetPresentation);
    input.setSourceResolver(renderer.sourceFor);
    input.setSourceToneResolver(renderer.toneFor);
    const deferSummary=invocation.format==='text'&&['run','resume'].includes(invocation.command.action)&&!invocation.output&&sharedTerminal();
    /** @param {unknown} result */
    const finishPresentation=result=>{deferredSummary=renderer.finish(result,deferSummary);};
    try {
      const configurationRef = configured && executionControlRef(configured.configuration, configured.configurationDirectory);
      /** @param {(id: string) => Promise<unknown>} cancel */
      const onAccepted = cancel => /** @param {string} id */ id => {
        const cancelForeground = () => { void cancel(id).catch(() => {}); };
        if (stop.signal.aborted) cancelForeground();
        else stop.signal.addEventListener('abort', cancelForeground, { once: true });
      };
      const startsWork = invocation.command.action === 'run' || invocation.command.action === 'resume';
      const target=invocation.command.action==='run'?await readInitialOperationId(stateDirectory,invocation.command.requestId):invocation.command.operationId;
      const descriptorDirectory=target===undefined?undefined:operationDirectory(stateDirectory,target);
      {
        const descriptor = descriptorDirectory===undefined?undefined:await readDescriptor(descriptorDirectory).catch(error => {
          if (administrative) throw new HostError('STORE_UNAVAILABLE', 'Cannot read control descriptor in State Store ' + stateDirectory);
          throw error;
        });
        if (descriptor) {
          const cancel = onAccepted(id => callControl(descriptor, configurationRef, {
            action: 'cancel', operationId: id, requestId: randomUUID(), cancellationSource: 'client',ownerRequestId:invocation.command.requestId,
          }));
          /** @type {string | undefined} */
          let reconnectKey;
          let registered = false;
          for (let connection = 0; connection < 2; connection++) {
            const watch = new AbortController();
            /** @type {Promise<void> | undefined} */
            let polling;
            try {
              const result = await callControl(descriptor, configurationRef, invocation.command, (id,key) => {
                if (!registered) { registered = true; cancel(id); renderer.accepted(id); }
                if (!interactive) return;
                if (!key) {
                  void input.report('Interaction ownership unavailable for '+id+'; observing existing work only.');
                  return;
                }
                reconnectKey = key;
                if (polling) return;
                polling = pollAttachedInputs({operationId:id,ownerRequestId:invocation.command.requestId,answerKey:key,
                  signal:AbortSignal.any([watch.signal,stop.signal]),ask:input.ask,print:input.report,
                  call:(command,signal)=>callControl(descriptor,configurationRef,command,undefined,undefined,{signal})});
              }, invocation.launch, startsWork && (mode || interactive) ? {interactive,reconnectKey,notice:mode ? notice=>renderer.notice(notice) : undefined,onGap:count=>{void input.report('[Delivery gap] '+count+' notices not confirmed at finish');}} : undefined);
              if (result !== undefined) { finishPresentation(result); return result; }
              if (registered) throw new HostError('CONTROL_RESPONSE_LOST','Original live owner unavailable; work was not replayed');
              break;
            } catch(error) {
              if (connection !== 0 || !reconnectKey || stop.signal.aborted || hostError(error).code !== 'CONTROL_RESPONSE_LOST') throw error;
              const current = descriptorDirectory===undefined?undefined:await readDescriptor(descriptorDirectory);
              if (current?.token !== descriptor.token || current.path !== descriptor.path) throw error;
              void input.report('Control connection lost; reconnecting the original work binding without replay.');
            } finally { watch.abort(); await polling; }
          }
        }

        /** @type {Awaited<ReturnType<typeof openControl>> | undefined} */
        let owner;
        /** @type {Awaited<ReturnType<typeof import('./runtime.js').openRuntime>> | undefined} */
        let runtime;
        try {
          if (administrative) {
            const { action, operationId } = invocation.command;
            if (!operationId) throw new HostError('INVALID_ARGUMENT', 'An operation id is required');
            let operation;
            try {
              if (action === 'cancel') {
                operation=await readScopedOperation(stateDirectory,operationId);
                if(!operation)throw new HostError('INVALID_PROPOSAL','Unknown Operation');
                await probeScopedOperation(stateDirectory,operationId);
              } else {
                // Atomic snapshots can be observed without acquiring writer
                // ownership. The live endpoint remains preferred above.
                operation = await readScopedOperation(stateDirectory, operationId);
              }
            } catch (error) {
              const issue = hostError(error);
              if (issue.code === 'STATE_STORE_IN_USE') throw error;
              throw new HostError(issue.code, issue.message + ' (State Store: ' + stateDirectory + ')');
            }
            if (action === 'cancel') return { operationId, status: 'no_live_execution' };
            if (!operation) throw new HostError('INVALID_PROPOSAL', 'Unknown operation in State Store ' + stateDirectory);
            if (action === 'inspect') return operation;
            // Optional enrichment is offline-only; a live owner uses its own
            // values. A broken or removed config cannot block the export.
            const masking = configured ?? await cliConfiguration(invocation.config, invocation.stateDirectory).catch(() => undefined);
            return operationTrace(operation, knownConfigurationSecrets(masking?.providers ?? {}));
          }
          if (!configured || !configurationRef) throw new HostError('INVALID_CONFIGURATION', 'Configuration is required');
          const { configuration, configurationDirectory } = configured;
          const { openRuntime } = await import('./runtime.js');
          runtime = await openRuntime({ configuration, configurationDirectory, stateDirectory,
            permissions: { handleRequest:clients.handlePermission }, interactions: { available:clients.available,handleRequest:clients.handleInteraction }, launch: invocation.launch,
            operationOwnership:{
              acquired:async id=>{try{await owner?.bindOperation(id);}catch{process.stderr.write('CONTROL_UNAVAILABLE: Operation descriptor could not be published\n');}},
              released:async id=>{try{await owner?.unbindOperation(id);}catch{/* stale address is not ownership */}},
            },
          });
          if(startsWork)owner=await openControl(stateDirectory,configurationRef,(command,accepted,stillOwned)=>dispatchCommand(/** @type {NonNullable<typeof runtime>} */ (runtime).api,command,accepted,stillOwned??true),
            invocation.launch,{...controlStreams(()=>runtime?.api),pending:clients.pending,respond:clients.respond,
              ownerAccepted:(id,requestId,enabled)=>clients.accept(id,requestId,true,enabled),ownerDetached:clients.detach},
            {directoryForOperation:id=>operationDirectory(stateDirectory,id),initialOperation:id=>readInitialOperationId(stateDirectory,id)}).catch(error=>{
              if(!['EPERM','EAFNOSUPPORT','ENOSYS'].includes(error?.code))throw error;
              process.stderr.write('CONTROL_UNAVAILABLE: local socket transport unavailable\n');return undefined;
            });
          const api = runtime.api;
          const cancel = onAccepted(id => api.cancel(id, 'client',true,invocation.command.requestId));
          let detach = () => {};
          /** @type {(()=>void) & {finish?:()=>Promise<number>}} */
          let subscription = ()=>{};
          try {
            const result = await dispatchCommand(api, invocation.command,id=>{
              cancel(id);
              if (!startsWork) return;
              renderer.accepted(id);
              clients.accept(id,invocation.command.requestId,false,interactive);
              const streams = controlStreams(()=>api);
              subscription = mode ? streams.subscribe(id,notice=>renderer.notice(notice)) : ()=>{};
              detach = ()=>{subscription();clients.detach(id,invocation.command.requestId);};
            });
            const omitted = await subscription.finish?.() ?? 0;
            if (omitted) void input.report('[Delivery gap] '+omitted+' notices not confirmed at finish');
            finishPresentation(result);
            return result;
          } finally { detach(); }
        } finally {
          try { await runtime?.close(); } finally { await owner?.close(); }
        }
      }
    } finally { renderer.close(); input.close(); process.removeListener('SIGINT', interrupt); }
  },()=>deferredSummary?.());
