import {final} from './application.js';
import {outcome} from './core.js';

export const manifest = {id:'r14-activity-peer', version:'1', apiVersion:1, exports:['createProvider']};
const work = actionId => ({actionId, kind:'delegate', roleId:'review', profileId:'worker',
  objective:actionId, contextRefs:[], dependsOn:[], expectedResult:'Fixture report'});
const thought = text => ({kind:'reasoning', payload:{sessionUpdate:'agent_thought_chunk', content:{type:'text', text}}});

export function createProvider({providerId}) {
  const operations = new Map();
  return {
    defersControllerContext:true,
    async describe() { return {providerId, maxConcurrency:3, capabilities:{}}; },
    async open(profile) { return {sessionId:profile.model, model:profile.model}; },
    async close() {},
    async cancel() {},
    async invoke(handle, invocation, _observe, activity) {
      let state = operations.get(invocation.operationId);
      if (!state) {
        state = {round:0, workerEntered:Promise.withResolvers(), releaseWorker:Promise.withResolvers()};
        operations.set(invocation.operationId, state);
      }
      if (invocation.kind === 'delegate') {
        if (invocation.actionId === 'slow') {
          activity(thought('worker started'));
          state.workerEntered.resolve();
          await Promise.race([state.releaseWorker.promise, new Promise(resolve =>
            invocation.signal.addEventListener('abort', resolve, {once:true}))]);
          activity(thought('worker finished'));
        } else await state.workerEntered.promise;
        return {dispatchCertainty:'sent', outcome:outcome(invocation.attemptId), output:'Fixture report'};
      }

      const round = ++state.round;
      const native = round === 1 ? 'new' : 'resumed';
      invocation.prepareContext(undefined, native);
      if (invocation.objective === 'refuse') {
        return {dispatchCertainty:'not_sent', outcome:outcome(invocation.attemptId,
          {terminal:'failed', effect:'none', diagnostics:[{code:'PROVIDER_START_FAILED'}]})};
      }
      const ready = invocation.controllerReady(native);
      ready();
      ready();
      activity(thought(`controller progress ${round} on ${handle.model}`));
      if (round === 1) return final(invocation, {finalAssessment:undefined, additions:['slow', 'fast'].map(work),
        waitPolicy:{kind:'next_completion', targets:['slow', 'fast'].map(id => ({kind:'action', id}))}});
      if (round === 2) {
        state.releaseWorker.resolve();
        return final(invocation, {finalAssessment:undefined, waitPolicy:{kind:'all_requested', targets:[{kind:'action', id:'slow'}]}});
      }
      return final(invocation);
    },
  };
}
