import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { final } from './application.js';
import { assessment, outcome } from './core.js';

export const manifest = { id: 'host-fixture', version: '1', apiVersion: 1, exports: ['createProvider'] };

export function createProvider({ providerId }) {
  const started=new Map();
  async function publishWhileWorking(invocation, activity, id) {
    const input={findings:[{findingId:id,subject:'fixture',claim:'R3 durable '+id}]};
    const first=await invocation.publishFindings(input);
    if(first.kind!=='committed')throw Error('Unexpected first publication: '+JSON.stringify(first));
    const retry=await invocation.publishFindings(input);
    if(retry.kind!=='previously_committed')throw Error('Unexpected retry: '+JSON.stringify(retry));
    const conflict=await invocation.publishFindings({findings:[{...input.findings[0],claim:'R3 rejected body'}]});
    if(conflict.kind!=='rejected')throw Error('Unexpected identity acceptance');
    activity?.({kind:'reasoning',nativeKind:'agent_thought_chunk',payload:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'R3 continues '+id}}});
    while(true){
      try{await access(join(invocation.workspaceContext.cwd,id+'.release'));break;}
      catch(error){if(error.code!=='ENOENT')throw error;await delay(10,undefined,{signal:invocation.signal});}
    }
  }
  return {
    async describe() { return { providerId, maxConcurrency: null, capabilities: {} }; },
    async open() { return { sessionId: crypto.randomUUID() }; },
    async invoke(_session, invocation, observe, activity) {
      if (invocation.kind === 'delegate') {
        if(invocation.objective==='r3-publish-worker')await publishWhileWorking(invocation,activity,'r3-worker');
        if(invocation.objective==='c33r1-slow'){
          started.get(invocation.operationId).resolve();
          await new Promise(resolve=>{if(invocation.signal.aborted)resolve();else invocation.signal.addEventListener('abort',resolve,{once:true});});
          return {dispatchCertainty:'unknown',outcome:outcome(invocation.attemptId,{terminal:'unknown',effect:'unknown'})};
        }
        if(invocation.objective==='c33r1-fast')await started.get(invocation.operationId).promise;
        if (invocation.objective === 'quick-relay') {
          while (true) {
            try { await access(join(invocation.workspaceContext.cwd, 'relay-ready')); break; }
            catch (error) { if (error.code !== 'ENOENT') throw error; await delay(10, undefined, { signal: invocation.signal }); }
          }
        }
        const ref = observe({ ref: 'worker-output', kind: 'model', sourceId: invocation.attemptId,
          completeness: 'complete', value: 'Worker completed' });
        return { dispatchCertainty: 'sent', outcome: outcome(invocation.attemptId, {
          outputRefs: [{ ref, source: 'model_claim', kind: 'output' }],
        }), output: 'Worker completed', ...(invocation.objective==='notice-worker' && {findings:[{findingId:'notice-finding',author:invocation.profile.profileId,claim:'Model-authored notice',subject:'fixture',supports:[ref],uncertainties:['fixture uncertainty']} ]}) };
      }
      // Original Request remains the objective even after Stop. The fixture
      // simulates the model choosing the latest literal accepted input.
      const latestRef=invocation.context.find(item=>item.ref==='host:invocation-context')?.value?.userTurns?.latest?.ref;
      const presented=invocation.context.find(item=>item.ref===latestRef)?.value;
      const historical=typeof presented!=='string' && latestRef
        ? await invocation.contextAccess?.fetch(latestRef) : undefined;
      const latest=typeof presented==='string' ? presented
        : historical?.kind==='available' ? historical.item.value : invocation.objective;
      if (typeof latest === 'string' && latest.startsWith('hold')) {
        activity?.({kind:'reasoning',nativeKind:'agent_thought_chunk',payload:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Fixture native hold'}}});
        await new Promise(resolve => {
          if (invocation.signal.aborted) resolve();
          else invocation.signal.addEventListener('abort', resolve, { once: true });
        });
        if(latest==='hold unknown effect'){
          return {dispatchCertainty:'unknown',outcome:outcome(invocation.attemptId,{terminal:'unknown',effect:'unknown'})};
        }
      }
      const original = invocation.context[0].value;
      if(latest==='r3-publish'){
        if(invocation.context.some(item=>item.value==='Worker completed'))
          return final(invocation,{finalAssessment:assessment({author:invocation.profile.profileId,answer:'R3 final',overall:'complete'})});
        await publishWhileWorking(invocation,activity,'r3-controller');
        return final(invocation,{finalAssessment:undefined,additions:[{kind:'delegate',actionId:'r3-worker',roleId:'fixture-worker',profileId:'worker',objective:'r3-publish-worker',expectedResult:'Worker report',contextRefs:[],dependsOn:[]}],waitPolicy:{kind:'all_requested',targets:[{kind:'action',id:'r3-worker'}]}});
      }
      const unsafe = '\x1b[2JПривет 🌍\nLine\x1b]52;c;SECRET\x07\x9b31m!';
      if (latest === 'tty-question') return final(invocation, {finalAssessment:undefined,clarification:{question:unsafe}});
      if (latest === 'tty-control') return final(invocation, {finalAssessment:assessment({author:invocation.profile.profileId,answer:unsafe,overall:'complete'})});
      if (original === 'clarify' && latest === 'clarify') {
        return final(invocation, { finalAssessment: undefined, clarification: { question: 'What scope?' } });
      }
      if(latest==='c33r1-final-unknown'){
        if(!started.has(invocation.operationId)){
          started.set(invocation.operationId,Promise.withResolvers());
          const additions=['fast','slow'].map(actionId=>({kind:'delegate',actionId,roleId:'fixture-worker',profileId:invocation.profile.profileId,
            objective:'c33r1-'+actionId,expectedResult:'Result',contextRefs:[],dependsOn:[]}));
          return final(invocation,{finalAssessment:undefined,additions,waitPolicy:{kind:'next_completion',targets:[{kind:'action',id:'fast'}]}});
        }
        started.delete(invocation.operationId);
        return final(invocation,{cancellations:['slow'],finalAssessment:assessment({author:invocation.profile.profileId,answer:'Exact final 🧪\nNo Host rewrite',overall:'complete'})});
      }
      if (latest === 'relay-clarify') {
        if (invocation.context.some(item => item.value === 'Worker completed')) {
          return final(invocation, { finalAssessment: undefined, clarification: { question: 'While the worker runs?' } });
        }
        const actions = [['quick', 'primary', 'quick-relay'], ['slow', 'relay', 'slow-relay']].map(([actionId, profileId, objective]) => ({
          kind: 'delegate', actionId, roleId: 'fixture-worker', profileId, objective, expectedResult: 'Worker result', contextRefs: [], dependsOn: [],
          ...(actionId === 'slow' && { requiredCapabilities: ['tools.bridge'] }),
        }));
        return final(invocation, { finalAssessment: undefined, additions: actions,
          waitPolicy: { kind: 'next_completion', targets: actions.map(({ actionId }) => ({ kind: 'action', id: actionId })) } });
      }
      if ((latest === 'delegate'||latest==='notice-delegate') && !invocation.context.some(item => item.value === 'Worker completed')) {
        return final(invocation, { finalAssessment: undefined, additions: [{
          kind: 'delegate', actionId: 'delegated', roleId: 'fixture-worker', profileId: invocation.profile.profileId, objective: latest==='notice-delegate'?'notice-worker':'Do the work',
          expectedResult: 'Worker result', contextRefs: [], dependsOn: [],
        }], waitPolicy: { kind: 'all_requested', targets: [{ kind: 'action', id: 'delegated' }] } });
      }
      let answer = latest === 'cwd' ? invocation.workspaceContext?.cwd : latest === 'delegate' ? 'Delegated result' : latest==='notice-delegate'?'Notice final': 'Ответ: ' + latest;
      if (latest === 'settings') answer = JSON.stringify([invocation.profile.profileId, invocation.timeoutMs]);
      if (latest === 'partial-markdown') answer = '### Partial answer\n**original** [link](https://example.test) 🌍';
      if (latest === 'permission'||latest === 'permission-paged') {
        const options=latest==='permission-paged'
          ?Array.from({length:30},(_,i)=>({
            id:'option-'+(i+1),kind:i===29?'allow':'deny',
            label:i===29?'Allow all paths':'Deny '+(i+1),
            scope:i===29?'always':'once',
          }))
          :[{ id: 'allow', kind: 'allow' }, { id: 'deny', kind: 'deny' }];
        const permission = await invocation.permissions.request({
          providerRequestId: 'fixture', resource: 'fixture:read', options,
        });
        answer = permission.kind === 'selected' ? permission.option : permission.kind;
      }
      return final(invocation, { finalAssessment: assessment({
        author: invocation.profile.profileId, answer, overall: latest === 'partial'||latest === 'partial-markdown' ? 'partial' : latest === 'unresolved' ? 'unresolved' : 'complete',
      }) });
    },
    async cancel() {},
    async close() {},
  };
}
