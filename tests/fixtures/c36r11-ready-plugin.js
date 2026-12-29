import { final } from './application.js';
import { assessment, outcome } from './core.js';

export const manifest = { id: 'ready-fixture', version: '1', apiVersion: 1, exports: ['createProvider'] };

export function createProvider({providerId}) {
  return {
    ...(providerId !== 'ordinary' && {defersControllerContext: true}),
    async describe() { return {providerId, maxConcurrency: null, capabilities: {}}; },
    async open() { return {sessionId: 'private-fixture-session'}; },
    async cancel() {},
    async close() {},
    async invoke(_session, invocation, _observe, activity) {
      const modern = providerId === 'modern';
      const deferredReady = providerId === 'late' || providerId === 'unused';
      invocation.prepareContext?.(undefined, modern ? 'new' : undefined);
      if (invocation.objective === 'refuse') {
        return {dispatchCertainty: 'not_sent', outcome: outcome(invocation.attemptId, {terminal: 'failed', effect: 'none',
          diagnostics: [{code: 'PROVIDER_START_FAILED'}]})};
      }
      if (modern) {
        const publish = invocation.controllerReady('new');
        publish();
        publish();
      }
      const delayedPublish = deferredReady ? invocation.controllerReady('unknown') : undefined;
      if (invocation.objective === 'live' || deferredReady || invocation.context.some(item => item.value === 'live')) {
        activity?.({kind: 'reasoning', nativeKind: 'agent_thought_chunk',
          payload: {sessionUpdate: 'agent_thought_chunk', content: {type: 'text', text: 'Fixture active'}}});
        await new Promise(resolve => setImmediate(resolve));
        if (providerId === 'late') delayedPublish?.();
      }
      return final(invocation, {finalAssessment: assessment({author: invocation.profile.profileId, answer: 'Fixture answer 🌍'})});
    },
  };
}
