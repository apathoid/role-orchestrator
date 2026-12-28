import { reportPrompt } from '../prompt-diagnostics.js';
import { randomUUID } from 'node:crypto';
import { unavailableCapabilities } from '../../application/configuration/catalog.js';
import { startMcpBridge } from '../mcp-bridge.js';
import { prepareCodexLaunch, supportsCodexReasoningBinding } from './codex-launch.js';
import { startCodexProcess } from './codex-output.js';
import { renderCodexPrompt } from './codex-prompt.js';
import { receiveCodexResult, unstartedCodexResult } from './codex-result.js';

/** @import {ProviderConfig} from '../../application/configuration/decode-config.js' */
/** @import {Capability, Profile, ProviderPort, ProviderSession} from '../../core/ports.js' */

const interactiveApprovalDetail = 'Codex CLI headless mode has no host channel for interactive approval.';

/** @type {Readonly<Record<string, Capability>>} */
const baseCapabilities = Object.freeze({
  'input.text': { support: 'supported', source: 'configured' },
  'input.image': { support: 'unsupported', source: 'configured', detail: 'This adapter accepts text only.' },
  'input.attachments': { support: 'unsupported', source: 'configured', detail: 'This adapter cannot transfer attachments.' },
  'output.decision': { support: 'supported', source: 'configured', detail: 'Validated JSON in the final model message.' },
  'tools.command_exit': { support: 'supported', source: 'configured', detail: 'Provider-reported command exits when available.' },
  'tools.visibility': { support: 'unknown', source: 'configured', detail: 'Command events provide partial tool visibility.' },
  'context.retrieval': { support: 'unsupported', source: 'configured', detail: 'Only the supplied context is available to the model.' },
  'tools.bridge': { support: 'unsupported', source: 'configured', detail: 'Codex CLI headless mode exposes no host tool bridge.' },
  'permissions.interactive': { support: 'unsupported', source: 'configured', detail: interactiveApprovalDetail },
  cancel: { support: 'supported', source: 'configured' },
  usage: { support: 'supported', source: 'configured', detail: 'Token counts when reported; cost is unknown.' },
  'session.resume': { support: 'unsupported', source: 'configured', detail: 'This adapter opens a fresh CLI process for each call.' },
  'attempt.status': { support: 'unsupported', source: 'configured' },
});

/**
 * Compose a Codex CLI endpoint from trusted configuration.
 * Each ProviderPort session owns at most one process.
 * @param {{providerId: string, configuration: ProviderConfig, environment?: NodeJS.ProcessEnv, promptReporter?:import('../prompt-diagnostics.js').PromptReporter}} options
 * @returns {ProviderPort}
 */
export function createCodexProvider({ providerId, configuration, environment = process.env, promptReporter }) {
  const bridgeEnabled = configuration.mcpBridge === true;
  /** @type {Readonly<Record<string, Capability>>} */
  const capabilities = bridgeEnabled ? { ...baseCapabilities,
    'context.retrieval': { support: 'supported', source: 'configured', detail: 'Invocation MCP channel.' },
    'tools.bridge': { support: 'supported', source: 'configured', detail: 'Configured external MCP tools, subject to a bound Host permission broker.' },
  } : baseCapabilities;
  /** @type {Map<ProviderSession, {profile: Pick<Profile, 'profileId' | 'model'>, invoked: boolean, closing: boolean, stop: AbortController, attemptId?: string, bridgeStartup?: Promise<Awaited<ReturnType<typeof startMcpBridge>>>,
   *   process?: ReturnType<typeof startCodexProcess>}>} */
  const sessions = new Map();
  return {
    defersControllerContext: true,
    ...(supportsCodexReasoningBinding(configuration)?{supportsReasoningSelection: /** @type {const} */(true)}:{}),
    async describe() {
      return { providerId, maxConcurrency: null, capabilities: Object.fromEntries(
        Object.entries(capabilities).map(([key, value]) => [key, { ...value }]),
      ) };
    },
    async open(profile, signal) {
      signal.throwIfAborted();
      if (profile.providerId !== providerId) throw new Error('Profile belongs to a different provider');
      const session = Object.freeze({ sessionId: randomUUID() });
      sessions.set(session, { profile: { profileId: profile.profileId, model: profile.model }, invoked: false, closing: false, stop: new AbortController() });
      return session;
    },
    async invoke(session, request, observe, activity) {
      const state = sessions.get(session);
      if (!state || state.closing || state.invoked || request.profile.providerId !== providerId ||
        request.profile.profileId !== state.profile.profileId || request.profile.model !== state.profile.model) {
        return unstartedCodexResult(request.attemptId, 'PROTOCOL_ERROR');
      }
      state.invoked = true;
      state.attemptId = request.attemptId;
      request = { ...request, signal: AbortSignal.any([request.signal, state.stop.signal]) };
      const dispatchRefusal = () => request.dispatchRefusal?.() ??
        ((request.signal.aborted || (!request.dispatchRefusal && request.isActive?.() === false)) ? 'CANCELLED' : undefined);
      const initialRefusal = dispatchRefusal();
      if (initialRefusal) return unstartedCodexResult(request.attemptId, initialRefusal);
      if(request.reasoning?.mode==='selectable'&&!supportsCodexReasoningBinding(configuration)){
        const result=unstartedCodexResult(request.attemptId,'CAPABILITY_UNAVAILABLE');
        result.outcome.diagnostics[0].ref=observe({ref:'codex-reasoning-binding',kind:'host_transport',sourceId:request.attemptId,completeness:'complete',value:{reason:'unsupported_explicit_binding'}});
        return result;
      }
      const required = new Set(request.requiredCapabilities);
      for (const { mediaType } of request.attachments ?? []) {
        required.add(mediaType.toLowerCase().startsWith('image/') ? 'input.image' : 'input.attachments');
      }
      const missing = unavailableCapabilities({
        ...capabilities,
        ...(!request.contextAccess && { 'context.retrieval': { support: 'unsupported', source: 'configured' } }),
        ...(!request.externalTools && { 'tools.bridge': { support: 'unsupported', source: 'configured',
          detail: bridgeEnabled ? 'No external tools are bound to this invocation.' : baseCapabilities['tools.bridge'].detail } }),
      }, required);
      if (missing.length) {
        const result = unstartedCodexResult(request.attemptId, 'CAPABILITY_UNAVAILABLE');
        const ref = observe({ ref: 'codex-capability', kind: 'host_transport', sourceId: request.attemptId,
          completeness: 'complete', value: { profileId: state.profile.profileId, missing } });
        result.outcome.diagnostics[0].ref = ref;
        return result;
      }

      /** @type {Awaited<ReturnType<typeof startMcpBridge>> | undefined} */
      let mcp;
      const controllerDelivery = request.kind === 'controller' && configuration.controllerIntent ? 'intent_text' : undefined;
      try {
        if (bridgeEnabled && (request.contextAccess || request.evidenceAccess || request.publishFindings || request.externalTools)) {
          mcp = await (state.bridgeStartup = startMcpBridge({ ...request, controllerDelivery }));
        }
        const preparationRefusal = dispatchRefusal();
        if (preparationRefusal) return unstartedCodexResult(request.attemptId, preparationRefusal);
        const preparationStarted=performance.now();
        /** @type {Record<string,number>} */
        let componentSizes={};
        const context = request.prepareContext?.() ?? request.context;
        const promptedRequest = {...request, context, controllerDelivery: /** @type {'intent_text' | undefined} */ (controllerDelivery)};
        const prompt = renderCodexPrompt(promptedRequest, interactiveApprovalDetail, Boolean(mcp?.contextListToolName),
          promptReporter?sizes=>{componentSizes=sizes;}:undefined, mcp);
        reportPrompt(promptReporter,request,'prepared',{transport:'codex-cli',preparationMs:performance.now()-preparationStarted,...componentSizes},prompt);
        const launch = prepareCodexLaunch(configuration, {
          model: state.profile.model, cwd: request.workspaceContext?.cwd, prompt, mcpUrl: mcp?.url,
          reasoning: request.reasoning,
        }, environment);
        const sendStarted=performance.now();
        reportPrompt(promptReporter,request,'launch_attempted',{transport:'codex-cli'});
        const publishReady = request.kind === 'controller' ? request.controllerReady?.('unsupported') : undefined;
        const launchRefusal = dispatchRefusal();
        if (launchRefusal) return unstartedCodexResult(request.attemptId, launchRefusal);
        const process = startCodexProcess(launch, { timeoutMs: null, signal: request.signal,
          onStart: () => { if (!request.signal.aborted) publishReady?.(); },
          onFrame: activity ? event => {
            if (request.signal.aborted || !['item.started', 'item.updated', 'item.completed'].includes(event.type)) return;
            const item = event.item;
            if (!item || typeof item !== 'object' || !('type' in item)) return;
            const nativeId = 'id' in item && typeof item.id === 'string' ? item.id : undefined;
            const nativeKind = event.type;
            if (item.type === 'reasoning') activity({ kind: 'reasoning', nativeKind, nativeId, payload: event });
            else if (item.type === 'todo_list') activity({ kind: 'plan', nativeKind, nativeId, payload: event });
            else if (['command_execution', 'file_change', 'mcp_tool_call', 'web_search', 'collab_tool_call'].includes(String(item.type))) {
              activity({ kind: 'tool', nativeKind, nativeId, payload: event });
            }
          } : undefined,
        });
        state.process = process;
        const finished=await process.finished;
        reportPrompt(promptReporter,request,'reply',{transport:'codex-cli',elapsedMs:performance.now()-sendStarted,
          providerTurnObserved:finished.execution.sent,stopReason:finished.execution.terminal??null,
          nativeSessionId:finished.execution.threadId??null,observedToolCompletions:finished.execution.toolCompletions,
          reportedInputCount:finished.execution.usage.inputTokens,reportedOutputCount:finished.execution.usage.outputTokens});
        const result = receiveCodexResult(finished, request, observe);
        if (controllerDelivery && result.outcome.terminal === 'completed' && result.decisionTextError === undefined) {
          result.controllerDeclaration = {kind:'intent',value:result.output,
            ...(result.outputObservationParsed===true&&result.outputObservationRef&&{observationRef:result.outputObservationRef})};
        }
        return result;
      } catch (error) {
        if (state.process) throw error;
        const refusal = dispatchRefusal();
        if (refusal) return unstartedCodexResult(request.attemptId, refusal);
        const result = unstartedCodexResult(request.attemptId, 'PROVIDER_START_FAILED');
        const ref = observe({ ref: 'codex-launch', kind: 'host_transport', sourceId: request.attemptId,
          completeness: 'complete', value: { message: error instanceof TypeError ? error.message : 'MCP or process startup failed.' } });
        result.outcome.diagnostics[0].ref = ref;
        return result;
      } finally {
        mcp?.close();
      }
    },
    async cancel(session, attemptId) {
      const state = sessions.get(session);
      if (state?.attemptId !== attemptId) return;
      state.stop.abort();
      state.process?.cancel();
    },
    async close(session) {
      const state = sessions.get(session);
      if (!state) return;
      state.closing = true;
      state.stop.abort();
      const bridge = await state.bridgeStartup?.catch(() => undefined);
      bridge?.close();
      await state.process?.close();
      sessions.delete(session);
    },
  };
}
