import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { createOperationStateStore } from '../../src/adapters/state/operation-store.js';
import { final, setup } from './application.js';
import { request, outcome } from './core.js';

const [, , directory, boundary, cwd, layout, capture] = process.argv;
const durable = layout==='scoped'?createOperationStateStore(directory):createLocalStateStore(directory);
await durable.open();
const pause = (operationId, delivered = false) => {
  process.send({ operationId, delivered });
  return new Promise(() => {});
};
let operationId,workersStarted=0;
const { api } = setup({
  ...(boundary==='orphan_workers'&&{maxConcurrentInvocations:3,maxInvocations:5}),
  ...(boundary==='orphan_after_outcome'&&{idPrefix:'settlement-crash-'}),
  store: {
    ...durable,
    async commit(id, revision, next) {
      operationId = id;
      const event = next.events.at(-1);
      if (event?.kind === 'attempt.reserved' && boundary === 'before_reservation') return pause(id);
      if (event?.kind === 'attempt.outcome' && boundary === 'after_result_before_outcome_commit') return pause(id);
      const result = await durable.commit(id, revision, next);
      if (result.kind !== 'committed') throw new Error('Fixture commit failed');
      if (event?.kind === 'attempt.reserved' && boundary === 'after_reservation') return pause(id);
      if (event?.kind === 'attempt.dispatched' && boundary === 'after_dispatch_record') return pause(id);
      if (event?.kind === 'attempt.outcome' && (boundary === 'after_outcome_commit'||boundary==='orphan_after_outcome')) return pause(id);
      if (event?.kind === 'operation.finished' && boundary === 'after_terminal_commit') return pause(id);
      return result;
    },
  },
  async open() {
    if (boundary === 'before_dispatch_record') await pause(operationId);
  },
  async respond(invocation,count) {
    if(boundary==='orphan_workers'){
      if(invocation.kind==='controller'){
        const additions=['one','two'].map(actionId=>({kind:'delegate',actionId,roleId:'fixture-worker',profileId:'primary',objective:actionId,expectedResult:'Worker result',contextRefs:[],dependsOn:[]}));
        return final(invocation,{finalAssessment:undefined,additions,waitPolicy:{kind:'all_requested',targets:additions.map(a=>({kind:'action',id:a.actionId}))}});
      }
      await appendFile(join(directory,'external-effects'),'effect\n',{flush:true});
      if(++workersStarted===2)return pause(operationId);
      return new Promise(()=>{});
    }
    await appendFile(join(directory, 'external-effects'), 'effect\n', { flush: true });
    if(capture==='artifact'&&count===1){
      // Capture must reach a real committed outcome before the crash.
      // Continue once to leave a separate genuinely dispatched unknown attempt.
      if(!await invocation.contextAccess.captureArtifact(Buffer.from('orphan artifact 🧪')))throw Error('Artifact capture failed');
      return {dispatchCertainty:'sent',outcome:outcome(invocation.attemptId),
        controllerDeclaration:{kind:'intent',value:{nextController:{continue:true}}}};
    }
    return boundary === 'after_provider_dispatch' ? pause(operationId) : final(invocation);
  },
});
// A live IPC channel keeps the child alive at the selected boundary.
process.on('message', () => {});
if(boundary==='orphan_after_outcome'){
  const prior=await durable.load(cwd);
  await api.settleOrphan(cwd,prior.generation);
  throw Error('Settlement did not pause after outcome');
}else{
  const submitted = await api.submit(request(cwd ? { workspaceContext: { cwd } } : undefined));
  const completed = await submitted.completion;
  if (boundary === 'after_delivery') await pause(completed.operationId, true);
}
