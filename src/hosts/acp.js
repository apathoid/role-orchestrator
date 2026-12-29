import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { dirname, isAbsolute, join } from 'node:path';
import { agent, methods, PROTOCOL_VERSION, RequestError } from '@agentclientprotocol/sdk';
import { decode, id, invalid as invalidField, optional, record } from '../core/decode.js';
import { hostError } from './commands.js';
import { sameRecord } from '../core/operation.js';
import { userSettings, agentSkill } from '../core/contracts.js';
import { featureKinds } from '../application/configuration/user-settings.js';
import { acpActivity, acpExecutionNotices, acpExecutionInline, acpAccepted, acpProgressGap, acpOwnMessage } from './presentation.js';

import { operationRequestId, operationReply, responseBoundary, historicalReply, replayHistory, turnRange } from './acp-history.js';
import { createBoundedDelivery } from '../application/delivery.js';

/** @import {AgentContext, AgentConnection, ClientCapabilities, Stream, SessionUpdate, SessionConfigOption} from '@agentclientprotocol/sdk' */
/** @import {ActivityListener, ActivityScope} from '../core/ports.js' */
/** @import {PresentationMode, ProgressDisplay} from './presentation.js' */
/** @import {Session} from './acp-history.js' */
/** @import {HostApi} from './commands.js' */
/** @typedef {Awaited<ReturnType<typeof import('../main/runtime.js').openRuntime>>['api']['subscribePresentation']} SubscribePresentation */
/** @typedef {HostApi & {settleOrphan?:import('./commands.js').Coordinator['settleOrphan'],closeOwnedOperation?:import('./commands.js').Coordinator['closeOwnedOperation'],lifecycle?:(event:string,reason:string,level?:'info'|'error',details?:Readonly<Record<string,string|number|boolean|null>>)=>void,ownsOperation?:(id:string)=>boolean,settings: (workspace: import('../core/contracts.js').Request['workspaceContext'], controllerProfile?: string, overrides?:import('../core/contracts.js').UserSettings) => Promise<import('../application/configuration/user-settings.js').UserSettingsView>, skills?: (cwd:string)=>Promise<Awaited<ReturnType<typeof import('../adapters/configuration/agent-skills.js').discoverAgentSkills>>>, selectSkill?: (cwd:string,selection:string)=>Promise<import('../adapters/configuration/agent-skills.js').AgentSkill|undefined>, findRequest: import('./commands.js').Coordinator['findRequest'], bindHistoricalResponse?: import('./commands.js').Coordinator['bindHistoricalResponse'], subscribeActivity: (scope: ActivityScope, listener: ActivityListener) => (() => void) & {finish?: () => Promise<number>}, subscribeExecution?: (scope: ActivityScope, listener: import('../application/events.js').EventListener) => (() => void) & {finish?:()=>Promise<number>}}} AcpApi */
/** @typedef {AcpApi & {subscribePresentation?:SubscribePresentation,historyReports?:import('./acp-history.js').HistoryReports}} AcpPresentationApi */
/** @typedef {{operationId?: string, requestId:string, cancelled: boolean, cancelRequested?:boolean, admission:AbortController, admitted:Promise<void>, failure?:unknown, settled: Promise<void>, stopDisplay?:()=>void}} Turn */

const a = methods.agent;
const c = methods.client;

const turnOptions = record({
  requestId: optional(id), continueOperationId: optional(id), supersedeOperationId: optional(id),
  newOperation: optional((value, path) => typeof value === 'boolean' ? value : invalidField(path, 'a boolean')),
});

/** @param {string} message @param {unknown} [data] */
const invalid = (message, data) => new RequestError(-32602, message, data);

/** @param {AcpPresentationApi} api @param {string} directory @param {Stream} stream @param {PresentationMode} [mode] @param {ProgressDisplay} [progressDisplay] @param {import('./acp-history.js').ReplayContent} [replayContent] @param {{image:boolean,audio:boolean,embeddedContext:boolean}} [inputCapabilities] */
export function serveAcp(api, directory, stream, mode = 'compact', progressDisplay = 'inline', replayContent,inputCapabilities) {
  /** @type {Map<string, Session>} */
  const sessions = new Map();
  /** @type {Map<string, Turn>} */
  const turns = new Map();
  /** @type {Map<string,{settled:Promise<void>,abort:AbortController}>} */
  const loading = new Map();
  /** @type {Map<string,Promise<void>>} */
  const changingSettings = new Map();
  // Presence fences admission. Undefined means a failed close can be
  // explicitly retried; concurrent duplicates share the same promise.
  /** @type {Map<string,Promise<void>|undefined>} */
  const closingSessions=new Map();
  /** Session-local admission signal survives foreground completion while Workers run.
   * @type {Map<string,AbortController>} */
  const attachmentAdmissions=new Map();
  // Failed reload publication fences the old object for mutations, not its
  // already established native association. No new persisted session state.
  /** @type {WeakSet<Session>} */
  const mutationUnavailable=new WeakSet();
  /** @type {Map<string, Promise<void>>} */
  const sessionWrites = new Map();
  // Only locally admitted work may use this connection's native route.
  /** @type {Map<string,string>} */
  const admittedRoutes=new Map();
  /** @type {Map<unknown,()=>Promise<void>>} */
  const afterResponse=new Map();
  /** @type {Set<string>} */
  const legacySessions=new Set();
  const sessionRoot=join(directory,'sessions-v2');
  let initialized = false;
  /** @type {ClientCapabilities} */
  let capabilities = {};
  // Capture the declaration at the wire boundary before the SDK normalizes it.
  // This is not negotiation or authority; only the accepted initialize is retained.
  /** @type {unknown} */
  let rawCapabilities;
  /** @type {Map<unknown, unknown>} */
  const declarations = new Map();
  /** @type {TransformStream<import('@agentclientprotocol/sdk').AnyMessage, import('@agentclientprotocol/sdk').AnyMessage>} */
  const capture = new TransformStream({
    transform(message, controller) {
      if (!initialized && message && typeof message === 'object' && 'method' in message &&
          message.method === a.initialize && 'id' in message && 'params' in message) {
        const params = message.params;
        if (params && typeof params === 'object' && 'clientCapabilities' in params) {
          if (declarations.size >= 8) declarations.delete(declarations.keys().next().value);
          declarations.set(message.id, structuredClone(params.clientCapabilities));
        }
      }
      controller.enqueue(message);
    },
  });

  /** @param {string} sessionId */
  function sessionPath(sessionId) {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(sessionId)) throw invalid('Unknown session');
    return join(sessionRoot,sessionId,'journal.json');
  }
  /** @param {string} code @param {string} message */
  const storageIssue=(code,message)=>new RequestError(-32000,message,{code});
  /** @param {unknown} error */
  function sessionStorageError(error){
    const code=error instanceof Error&&'errcode' in error&&typeof error.errcode==='number'?error.errcode&255:undefined;
    const os=error instanceof Error&&'code' in error?error.code:undefined;
    if(code===5||code===6)return storageIssue('STATE_STORE_IN_USE','Session journal mutation is busy');
    if(code===3||code===8||os==='EACCES'||os==='EPERM'||os==='EROFS')return storageIssue('STORE_UNAVAILABLE','Session journal storage access denied');
    if(code===11||code===26||error instanceof SyntaxError)return storageIssue('STORE_UNAVAILABLE','Session journal storage is corrupt');
    return storageIssue('STORE_UNAVAILABLE','Session journal storage unavailable');
  }
  /** @param {string} sessionId @param {Session['requests'][number]} request @param {Session} session */
  async function storedTurn(sessionId,request,session){
    const id=operationRequestId(sessionId,request.requestId);
    // null is an explicit new-format initial target, not missing metadata.
    if(request.operationId!==undefined||request.targetOperationId!==undefined){
      const target=request.operationId!==undefined?request.operationId:request.targetOperationId;
      const operation=await api.findRequest(id,true,target,sessionId);
      if(operation&&typeof target==='string'&&operation.operationId!==target)throw invalid('Stored turn belongs to a different Operation');
      if(operation&&request.targetOperationId!==undefined){
        const range=turnRange(operation,id);
        if(!range||range.continuing!==(request.targetOperationId!==null))throw invalid('Stored turn identity does not match its target');
      }
      return operation;
    }
    // Historical, incomplete membership is never guessed from an arbitrary
    // Operation. Search only known members and the old initial identity.
    const matches=await Promise.all([...session.operations.map(op=>api.findRequest(id,true,op)),api.findRequest(id,true,null)]);
    const distinct=new Map(matches.filter(item=>item!==undefined).map(item=>[item.operationId,item]));
    if(distinct.size>1)throw invalid('Ambiguous historical turn identity');
    return distinct.values().next().value;
  }

  /** Default follows the last durable initial turn with an exact accepted
   * association, not the order of membership publication. A continuation of
   * an older Operation does not change this selection. Only newer unresolved
   * initial turns require scoped lookups; ordinary history is not replayed.
   * @param {Session} journal
   */
  async function defaultTarget(journal){
    for(let i=journal.requests.length-1;i>=0;i--){
      const request=journal.requests[i];
      if(request.targetOperationId!==null)continue;
      const operation=request.operationId!==undefined?await api.inspect(request.operationId):
        await storedTurn(journal.sessionId,request,journal);
      if(!operation)continue; // a pending turn is not proof of acceptance
      if(operation.request.requestId!==operationRequestId(journal.sessionId,request.requestId))
        throw invalid('Initial Operation association is inconsistent; reload the session');
      return {operation,request};
    }
    if(journal.operations.length)throw invalid('Default Operation association is unavailable; reload the session or explicitly select an Operation');
  }

  /** @param {string} sessionId @param {boolean} [present] */
  async function readSession(sessionId,present=true){
    const file=present?sessionPath(sessionId):join(directory,'client-session-'+sessionId+'.json');
    /** @type {Session} */
    let session;
    try{session=JSON.parse(await readFile(file,'utf8'));}catch(error){
      if(error instanceof Error&&'code' in error&&error.code==='ENOENT')throw invalid('Unknown session');
      throw sessionStorageError(error);
    }
    if (!session||typeof session!=='object'||session.sessionId !== sessionId || !Array.isArray(session.operations) ||
        !session.operations.every(id => typeof id === 'string')) throw invalid('Invalid stored session');
    if (session.controllerProfile !== undefined && typeof session.controllerProfile !== 'string') throw invalid('Invalid stored profile selection');
    if (session.userSettings !== undefined && decode(userSettings,session.userSettings).kind!=='accepted') throw invalid('Invalid stored user settings');
    session.requests ??= [];
    if(!Array.isArray(session.requests)||new Set(session.requests.map(request=>request?.requestId)).size!==session.requests.length||session.requests.some(request=>!request||typeof request.requestId!=='string'||typeof request.fingerprint!=='string'||
      (request.controllerProfile!==undefined&&typeof request.controllerProfile!=='string')||
      (request.userSettings!==undefined&&decode(userSettings,request.userSettings).kind!=='accepted')||
      (request.agentSkill!==undefined&&decode(agentSkill,request.agentSkill).kind!=='accepted')||
      (request.operationId!==undefined&&!session.operations.includes(request.operationId))||
      (request.targetOperationId!==undefined&&request.targetOperationId!==null&&!session.operations.includes(request.targetOperationId))||
      (typeof request.targetOperationId==='string'&&request.operationId!==undefined&&request.operationId!==request.targetOperationId)||
      (request.targetGeneration!==undefined&&(!Number.isSafeInteger(request.targetGeneration)||request.targetGeneration<0||typeof request.targetOperationId!=='string'))||
      (request.targetCancellationId!==undefined&&(typeof request.targetOperationId!=='string'||request.targetGeneration===undefined||
        (request.targetCancellationId!==null&&(typeof request.targetCancellationId!=='string'||!request.targetCancellationId))))||
      (request.questionId!==undefined&&request.questionId!==null&&
        (typeof request.questionId!=='string'||!request.questionId||typeof request.targetOperationId!=='string'))||
      (present&&request.targetOperationId===undefined)))throw invalid('Invalid stored session requests');

    return session;
  }

  /** Short session-local mutation; callback is synchronous and operates on
   * the latest journal. No provider, discovery or replay under SQLite lock.
   * @param {string} sessionId @param {(current:Session)=>void} change
   * @param {{create?:Session,confirm?:boolean|((current:Session)=>boolean),accepted?:boolean}} [options] @returns {Promise<Session>}
   */
  async function mutate(sessionId,change,options={}){
    const previous=sessionWrites.get(sessionId)??Promise.resolve();
    const writing=previous.catch(()=>{}).then(async()=>{
      if(connection.signal.aborted&&!options.accepted)throw invalid('ACP connection closed');
      const file=sessionPath(sessionId),temporary=file+'.'+randomUUID();
      /** @type {DatabaseSync|undefined} */
      let lock;
      try{
        try{lock=new DatabaseSync(join(dirname(file),'.writer.sqlite'),{timeout:0});lock.exec('BEGIN IMMEDIATE');}
        catch(error){throw sessionStorageError(error);}
        const current=options.create??await readSession(sessionId);
        const before=JSON.stringify(current);
        change(current);
        if(connection.signal.aborted&&!options.accepted)throw invalid('ACP connection closed');
        if(options.create||JSON.stringify(current)!==before||
          (typeof options.confirm==='function'?options.confirm(current):options.confirm)){
          try{
            await writeFile(temporary,JSON.stringify(current),{mode:0o600,flag:'wx',flush:true});
            await rename(temporary,file);
            const handle=await open(dirname(file),'r');try{await handle.sync();}finally{await handle.close();}
          }catch(error){throw sessionStorageError(error);}
          finally{await rm(temporary,{force:true}).catch(error=>{throw sessionStorageError(error);});}
        }
        return current;
      }finally{try{lock?.close();}catch(error){throw sessionStorageError(error);}}
    });
    const tail=writing.then(()=>{},()=>{});
    sessionWrites.set(sessionId,tail);
    try{return await writing;}finally{if(sessionWrites.get(sessionId)===tail)sessionWrites.delete(sessionId);}
  }

  /** @param {Session} session @param {Session['requests'][number]} request */
  async function recordPending(session,request){
    const current=await mutate(session.sessionId,latest=>{
      const existing=latest.requests.find(item=>item.requestId===request.requestId);
      if(existing){
        if(existing.fingerprint!==request.fingerprint)throw invalid('Request id reused');
      }else if(typeof request.targetOperationId==='string'&&!latest.operations.includes(request.targetOperationId)){
        throw invalid('Operation belongs to another session');
      }
      // Preserve the original correlations of earlier local pending turns
      // whose publication failed. Append only missing pending records, never
      // overwrite a durable record or accept/dispatch any of these turns.
      const ids=new Set(latest.requests.map(item=>item.requestId));
      for(const pending of session.requests){
        if(pending.operationId!==undefined||ids.has(pending.requestId))continue;
        if(typeof pending.targetOperationId==='string'&&!latest.operations.includes(pending.targetOperationId))continue;
        latest.requests.push(structuredClone(pending));ids.add(pending.requestId);
      }
    },{confirm:true});
    const accepted=current.requests.find(item=>item.requestId===request.requestId);
    if(!accepted)throw invalid('Pending request unavailable');
    // Replace, not a shallow merge: absent old optional fields (notably
    // questionId/skill) are part of the canonical identity.
    session.requests[session.requests.findIndex(item=>item.requestId===request.requestId)]=accepted;
    for(const id of current.operations)if(!session.operations.includes(id))session.operations.push(id);
    return accepted;
  }

  /** @param {Session['requests'][number]} request */
  const pendingIdentity=request=>[request.requestId,request.fingerprint,request.targetOperationId,request.questionId,request.targetGeneration,request.targetCancellationId,
    request.controllerProfile,request.userSettings,request.agentSkill];

  /** Only attach the named accepted request; unrelated concurrent turns and
   * settings are never copied from the connection's cached object.
   * Accepted association/boundary publication may finish after disconnect:
   * it does not admit work or require an open runtime Store.
   * @param {Session} session @param {Session['requests'][number]} request
   * @param {{eventId?:string,check:()=>void}} [recovery]
   */
  async function recordAccepted(session,request,recovery){
    recovery?.check();
    const current=await mutate(session.sessionId,latest=>{
      const existing=latest.requests.find(item=>item.requestId===request.requestId);
      if(!existing||!sameRecord(pendingIdentity(existing),pendingIdentity(request))||!request.operationId||
         (existing.operationId!==undefined&&existing.operationId!==request.operationId))throw invalid('Accepted request identity conflict');
      recovery?.check();
      if(recovery&&(existing.operationId!==request.operationId||!latest.operations.includes(request.operationId)))
        throw invalid('Historical response request membership changed');
      if(recovery&&recovery.eventId===undefined)return;
      attach(latest,existing,request.operationId);
      if(existing.progressDisplay===undefined)existing.progressDisplay=request.progressDisplay;
      if(request.responseEventId!==undefined){
        if(existing.responseEventId!==undefined&&existing.responseEventId!==request.responseEventId)throw invalid('Response boundary conflict');
        existing.responseEventId=request.responseEventId;
      }
      if(recovery&&existing.responseEventId===undefined)existing.responseEventId=recovery.eventId;
    },{confirm:recovery&&recovery.eventId===undefined
      ? latest=>latest.requests.some(item=>item.requestId===request.requestId&&item.responseEventId!==undefined)
      : true,accepted:!recovery});
    const confirmed=current.requests.find(item=>item.requestId===request.requestId);
    if(confirmed?.responseEventId!==undefined)request.responseEventId=confirmed.responseEventId;
  }

  /** @param {NonNullable<Awaited<ReturnType<AcpApi['findRequest']>>>} operation
   * @param {Session} session @param {Session['requests'][number]} request
   * @param {string} durableId @param {()=>void} check
   */
  async function recoverReply(operation,session,request,durableId,check){
    check();
    const observedRange=turnRange(operation,durableId);
    if(!observedRange||operation.operationId!==request.operationId)
      throw invalid('Historical response request association is unavailable');
    await recordAccepted(session,request);
    check();
    const fixedReply=async()=>{
      const eventId=request.responseEventId;
      if(eventId===undefined)return;
      // A newer session-journal acknowledgement can race a stale Operation
      // read. Refresh only when the exact ID is absent from the whole snapshot.
      if(operation.events.some(event=>event.eventId===eventId))
        return historicalReply(operation,durableId,eventId);
      const refreshed=await storedTurn(session.sessionId,request,session);
      check();
      return refreshed&&historicalReply(refreshed,durableId,eventId);
    };
    if(request.responseEventId!==undefined)return fixedReply();
    const candidate=historicalReply(operation,durableId);
    if(request.targetOperationId===undefined)return candidate;
    let enteredBind=false;
    /** @param {typeof operation} current */
    const bind=async current=>{
      enteredBind=true;
      operation=current;
      check();
      const range=turnRange(current,durableId);
      if(!range||range.continuing!==(request.targetOperationId!==null)||
        (range.end===current.events.length&&current.status==='active'))return;
      if(range.continuing){
        const admitted=current.events[range.start-1];
        const preceding=current.events.slice(0,range.start-1);
        const generation=preceding.filter(event=>event.kind==='operation.continued'||event.kind==='operation.recovered').length;
        const cancellation=preceding.findLast(event=>event.kind==='operation.cancelled')?.eventId??null;
        if(admitted.kind!=='operation.continued'||(request.questionId??undefined)!==admitted.input.questionId||
          (request.targetGeneration!==undefined&&request.targetGeneration!==generation)||
          (request.targetCancellationId!==undefined&&request.targetCancellationId!==cancellation))return;
      }
      const exact=historicalReply(current,durableId);
      if(!exact)return;
      await recordAccepted(session,request,{eventId:exact.eventId,check});
      check();
    };
    // A later accepted input seals the historical range. The current turn
    // needs the scoped writer check to exclude an unfinished producer.
    let busy;
    if(candidate){
      try{
        if(observedRange.end<operation.events.length)await bind(operation);
        else await api.bindHistoricalResponse?.(operation.operationId,durableId,bind);
      }catch(error){
        if(enteredBind||journalIssue(error)!=='STATE_STORE_IN_USE')throw error;
        busy=error;
      }
    }
    check();
    // The original producer may have pinned its reply since the first journal
    // read. Confirm that exact binding without choosing a new candidate.
    if(request.responseEventId===undefined)await recordAccepted(session,request,{check});
    check();
    if(request.responseEventId===undefined&&busy)throw busy;
    const confirmed=await fixedReply();
    if(!confirmed&&busy)throw busy;
    return confirmed;
  }

  /** @param {import('../application/configuration/user-settings.js').UserSettingsView} view
   * @param {string} [unavailable] @returns {SessionConfigOption[]}
   */
  function configOptions(view,unavailable) {
    /** @type {SessionConfigOption[]} */
    const options=[];
    const profile=view.controllerProfile;
    const current=profile.current??profile.unavailable;
    if(current===undefined)return options;
    options.push({id:'controllerProfile',name:'Controller profile',category:'model',type:'select',
      ...(profile.unavailable?{description:'Current profile unavailable; select an available profile before prompting.'}:unavailable?{description:'Previous profile unavailable: '+unavailable+'. Current default selected for future prompts.'}:{}),
      currentValue:current,options:[...(profile.current===undefined?[{value:current,name:current+' (unavailable)'}]:[]),...profile.options.map(item=>({value:item.id,name:item.name}))]});
    for(const kind of featureKinds) {
      const descriptor=view[kind];
      if(!descriptor||descriptor.current===undefined)continue;
      options.push({id:kind,type:'select',name:kind==='reasoningEffort'?'Reasoning effort':kind==='collaborationMode'?'Collaboration mode':'Approval mode',
        ...(kind==='reasoningEffort'&&{category:/** @type {const} */('thought_level')}),
        ...(kind==='collaborationMode'&&{category:/** @type {const} */('mode')}),
        ...(descriptor.unavailable&&{description:'Current override is unsupported by the adapter; select an available option.'}),
        currentValue:descriptor.current,options:[...(descriptor.unavailable?[{value:descriptor.current,name:descriptor.current+' (unavailable)'}]:[]),...descriptor.options.map(item=>({value:item.id,name:item.name,
          ...(item.description!==undefined&&{description:item.description})}))]});
    }
    return options;
  }

  /** @param {Session} session */
  const settingsView=session=>api.settings({cwd:session.cwd},session.controllerProfile,session.userSettings);

  /** @param {string} cwd @param {readonly unknown[]} servers */
  function checkSession(cwd, servers) {
    if (!initialized) throw invalid('Initialize the ACP connection first');
    if (!isAbsolute(cwd)) throw invalid('Session cwd must be absolute');
    if (servers.length) throw invalid('Client-supplied MCP servers are unavailable');
  }

  /** @param {AgentContext} client @param {string} sessionId @param {SessionUpdate} update */
  async function sendUpdate(client,sessionId,update) {
    if (connection.signal.aborted) return;
    try {
      await client.notify(c.session.update, {
        sessionId, update,
      });
    } catch (error) {
      if (!connection.signal.aborted) throw error;
    }
  }

  /** @param {AgentContext} client @param {string} sessionId @param {string} text */
  const message=(client,sessionId,text)=>sendUpdate(client,sessionId,{sessionUpdate:'agent_message_chunk',content:{type:'text',text}});

  /** @param {string} sessionId @param {'client' | 'superseded'} [source] */
  async function cancel(sessionId, source = /** @type {const} */ ('client')) {
    const turn = turns.get(sessionId);
    if (!turn) return;
    // Stop fences the exact foreground Turn, not the attachment. Acceptance
    // may already be publishing; retain cancelRequested for its callback.
    if(source==='client')turn.admission.abort('client');
    if (!turn.operationId) { turn.cancelRequested = true; return; }
    try {
      await api.cancel(turn.operationId, source,true,turn.requestId);
    } catch(error) {
      if(hostError(error).code==='STALE_CANCELLATION')return;
      if(source==='client')return reportCancelFailure(sessionId,turn,error);
      throw error;
    }
    turn.cancelled=true;
    turn.stopDisplay?.();
  }

  /** A cancel notification has no response. Report a technical failure through
   * the existing session update channel; do not claim that execution stopped.
   * @param {string} sessionId @param {Turn} turn @param {unknown} error */
  async function reportCancelFailure(sessionId,turn,error){
    const issue=hostError(error);
    await sendUpdate(connection.client,sessionId,acpOwnMessage('Cancellation not confirmed: '+issue.code+'; work may continue',
      {source:'cancellation',reasonCode:issue.code,operationId:turn.operationId,requestId:turn.requestId}));
  }

  /** @param {string} sessionId */
  async function closeSession(sessionId){
    const existing=closingSessions.get(sessionId);
    if(existing)return existing;
    const session=sessions.get(sessionId),load=loading.get(sessionId),settings=changingSettings.get(sessionId);
    if(!session&&!load&&!settings&&!closingSessions.has(sessionId))return;
    closingSessions.set(sessionId,undefined);
    const turn=turns.get(sessionId);
    attachmentAdmissions.get(sessionId)?.abort('client');
    turn?.admission.abort('client');
    turn?.stopDisplay?.();
    load?.abort.abort('client');
    const report=(/** @type {string} */ name,/** @type {string} */ code,/** @type {'info'|'error'} */ level='info')=>{
      try{api.lifecycle?.(name,code,level,{sessionId});}catch{/* best effort */}
    };
    report('acp.session_close_received','CLIENT');
    const task=(async()=>{
      // Only associations created by a local accepted callback are candidates.
      // No durable session-history scan and no foreign ownership acquisition.
      const started=new Set();
      const closeRoutes=()=>Promise.allSettled([...admittedRoutes].filter(([id,attached])=>attached===sessionId&&!started.has(id)).map(async([id])=>{
        started.add(id);
        try{
          if(!api.closeOwnedOperation)throw storageIssue('STORE_UNAVAILABLE','Session execution close is unavailable');
          await api.closeOwnedOperation(id,()=>closingSessions.has(sessionId)&&admittedRoutes.get(id)===sessionId);
        }catch(error){
          try{api.lifecycle?.('acp.session_close_operation_failed',journalIssue(error),'error',{sessionId,operationId:id});}catch{/* best effort */}
          throw error;
        }
      }));
      try{
        // Start all known obligations without waiting for their cleanup.
        // Concurrent durable acceptance can add a new route; its own close
        // must not depend on either success or completion of an older one.
        const first=closeRoutes();
        await turn?.admitted;
        const second=closeRoutes();
        const results=(await Promise.all([first,second])).flat();
        const failed=results.find(result=>result.status==='rejected');
        if(failed?.status==='rejected')throw failed.reason;
        await Promise.all([turn?.settled,load?.settled,settings]);
        if(turn?.operationId&&turn.failure)throw turn.failure;
        for(const [id,attached] of admittedRoutes)if(attached===sessionId)admittedRoutes.delete(id);
        sessions.delete(sessionId);legacySessions.delete(sessionId);attachmentAdmissions.delete(sessionId);
        report('acp.session_close_completed','COMPLETED');
      }catch(error){
        const issue=hostError(error);
        report('acp.session_close_failed',journalIssue(error),'error');
        if(error instanceof RequestError)throw error;
        throw new RequestError(-32000,issue.message,{code:issue.code,path:issue.path});
      }
    })();
    closingSessions.set(sessionId,task);
    try{await task;closingSessions.delete(sessionId);}
    catch(error){closingSessions.set(sessionId,undefined);throw error;}
  }

  /** @param {unknown} error */
  function journalIssue(error){
    const data=error instanceof RequestError?error.data:undefined;
    return data&&typeof data==='object'&&'code' in data&&typeof data.code==='string'?data.code:hostError(error).code;
  }
  /** @param {unknown} error */
  const recoverableJournalFailure=error=>['STATE_STORE_IN_USE','STORE_UNAVAILABLE'].includes(journalIssue(error));
  /** @param {Session} session @param {Session['requests'][number]} request @param {string} operationId */
  function attach(session, request, operationId) {
    request.operationId = operationId;
    if (!session.operations.includes(operationId)) session.operations.push(operationId);
  }

  /** @param {AgentContext} client @param {Session} session */
  async function publishSkills(client,session) {
    if(!api.skills||legacySessions.has(session.sessionId))return;
    try {
      const {commands}=await api.skills(session.cwd);
      if(connection.signal.aborted||closingSessions.has(session.sessionId)||sessions.get(session.sessionId)!==session||mutationUnavailable.has(session))return;
      // Full replacement, including an empty successfully discovered list.
      // Advertisement belongs to this connection, not the shared journal.
      await sendUpdate(client,session.sessionId,{sessionUpdate:'available_commands_update',availableCommands:commands.map(item=>({name:item.name,description:item.description,input:{hint:'Optional instruction'}}))});
    }catch{/* Discovery never prevents an ordinary session. */}
  }
  const app = agent()
    .onRequest(a.initialize, ({ params, requestId }) => {
      if (initialized) throw invalid('ACP connection is already initialized');
      if (params.protocolVersion !== PROTOCOL_VERSION) throw invalid('Unsupported ACP protocol version', { supported: PROTOCOL_VERSION });
      initialized = true;
      capabilities = params.clientCapabilities ?? {};
      rawCapabilities = declarations.get(requestId);
      declarations.clear();
      return {
        protocolVersion: PROTOCOL_VERSION, agentInfo: { name: 'role-orchestrator', version: '0.1.0-dev.0' },
        agentCapabilities: { loadSession: true, sessionCapabilities:{close:{}}, promptCapabilities: replayContent&&inputCapabilities?inputCapabilities:{image:false,audio:false,embeddedContext:false} },
      };
    })
    .onRequest(a.session.new, async ({ params,client,requestId }) => {
      checkSession(params.cwd, params.mcpServers);
      const session = { sessionId: randomUUID(), cwd: params.cwd, operations: [], requests: [] };
      const options = configOptions(await settingsView(session));
      try{
        await mkdir(sessionRoot,{recursive:true,mode:0o700});
        const root=await open(directory,'r');try{await root.sync();}finally{await root.close();}
        await mkdir(dirname(sessionPath(session.sessionId)),{mode:0o700});
        const parent=await open(sessionRoot,'r');try{await parent.sync();}finally{await parent.close();}
      }catch(error){throw sessionStorageError(error);}
      await mutate(session.sessionId,()=>{},{create:session});
      if(connection.signal.aborted)throw invalid('ACP connection closed');
      sessions.set(session.sessionId, session);
      attachmentAdmissions.set(session.sessionId,new AbortController());
      afterResponse.set(requestId,()=>publishSkills(client,session));
      return { sessionId: session.sessionId, configOptions: options };
    })
    .onRequest(a.session.load, async ({ params, client,requestId,signal }) => {
      const { sessionId, cwd } = params;
      checkSession(cwd, params.mcpServers);
      if (closingSessions.has(sessionId)||turns.has(sessionId) || loading.has(sessionId) || changingSettings.has(sessionId)) throw invalid('Session is busy');
      const done=Promise.withResolvers();
      const abort=new AbortController();
      const replaySignal=AbortSignal.any([signal,connection.signal,abort.signal]);
      const checkLoad=()=>{
        if(signal.aborted)throw new RequestError(-32800,'ACP historical delivery cancelled');
        if(replaySignal.aborted)throw invalid('ACP session closed');
      };
      loading.set(sessionId,{settled:done.promise,abort});
      try {
        checkLoad();
        const file = sessionPath(sessionId);
        const present=await stat(dirname(file)).then(value=>{if(!value.isDirectory())throw invalid('Invalid session directory');return true;}).catch(error=>{if(error.code==='ENOENT')return false;if(error instanceof RequestError)throw error;throw sessionStorageError(error);});
        if(!present)legacySessions.add(sessionId);
        else legacySessions.delete(sessionId);
        let session=await readSession(sessionId,present);
        const before=structuredClone(session);
        for (const request of session.requests) {
          checkLoad();
          if (request.operationId) continue;
          const operation = await storedTurn(sessionId,request,session);
          if(operation){
            if(!turnRange(operation,operationRequestId(sessionId,request.requestId)))throw invalid('Stored turn has no accepted input');
            attach(session, request, operation.operationId);
          }
        }
        session.cwd = cwd;
        let view=await settingsView(session);
        checkLoad();
        const unavailable=view.controllerProfile.unavailable;
        if(unavailable&&session.controllerProfile!==undefined) {
          session.controllerProfile=undefined;
          view=await settingsView(session);
        }
        const previousOverrides=session.userSettings??{};
        const changed=featureKinds.flatMap(kind=>previousOverrides[kind]!==undefined&&previousOverrides[kind]!==view.overrides[kind]?[kind+': '+previousOverrides[kind]+' → '+(view[kind]?.current??'not available')]:[]);
        if(session.userSettings!==undefined||Object.keys(view.overrides).length)session.userSettings=view.overrides;
        const options=present?configOptions(view,unavailable):[];
        // Discovery is advisory. Close may have arrived while resolving
        // settings or recovering membership. Do not start a new journal
        // mutation, but allow one already publishing to finish.
        checkLoad();
        if(present){
          // The old object cannot overwrite an uncertain journal, but its
          // confirmed Operation membership still routes existing attempts.
          try{
            if(!sameRecord(before,session)){
              const normalized=session;
              session=await mutate(sessionId,latest=>{
                checkLoad();
                // Preferences are validated outside the lock. Refuse a raced
                // preference change, but retain unrelated turns and boundaries.
                if(latest.cwd!==before.cwd||latest.controllerProfile!==before.controllerProfile||
                   !sameRecord(latest.userSettings??{},before.userSettings??{}))
                  throw storageIssue('STORE_CONFLICT','Session settings changed during load; reload again');
                latest.cwd=normalized.cwd;
                latest.controllerProfile=normalized.controllerProfile;
                latest.userSettings=normalized.userSettings;
                const prior=new Map(before.requests.map(item=>[item.requestId,item]));
                const requests=new Map(latest.requests.map(item=>[item.requestId,item]));
                for(const recovered of normalized.requests){
                  if(!recovered.operationId||prior.get(recovered.requestId)?.operationId)continue;
                  const existing=requests.get(recovered.requestId);
                  if(!existing||!sameRecord(pendingIdentity(existing),pendingIdentity(recovered))||
                    (existing.operationId!==undefined&&existing.operationId!==recovered.operationId))
                    throw storageIssue('STORE_CONFLICT','Session request changed during load; reload again');
                  attach(latest,existing,recovered.operationId);
                }
              });
            }
          }catch(error){
            const previous=sessions.get(sessionId);
            if(previous&&!(error instanceof RequestError&&error.code===-32800))mutationUnavailable.add(previous);
            throw error;
          }
        }
        checkLoad();
        sessions.set(sessionId, session);
        if(!attachmentAdmissions.has(sessionId))attachmentAdmissions.set(sessionId,new AbortController());
        await replayHistory(session,id=>api.inspect(id),async update=>{
          if(!replaySignal.aborted)await sendUpdate(client,sessionId,update);
        },mode,progressDisplay,replaySignal,replayContent,api.historyReports);
        checkLoad();
        if(changed.length)await sendUpdate(client,sessionId,acpOwnMessage('Stored settings no longer available for future prompts: '+changed.join('; '),{source:'history',recovered:true},sessionId));
        checkLoad();
        afterResponse.set(requestId,()=>publishSkills(client,session));
        return { configOptions: options };
      } catch(error){if(!sessions.has(sessionId))legacySessions.delete(sessionId);throw error;}
      finally { loading.delete(sessionId);done.resolve(undefined); }
    })
    .onRequest(a.session.setConfigOption, async ({ params }) => {
      const { sessionId, configId, value } = params;
      const session = sessions.get(sessionId);
      if (!session || closingSessions.has(sessionId)||mutationUnavailable.has(session) || loading.has(sessionId) || changingSettings.has(sessionId)) throw invalid('Session is unavailable or settings are busy; reload the session');
      if(legacySessions.has(sessionId))throw invalid('Historical session is read-only; open a new chat');
      if (typeof value !== 'string') throw invalid('Unknown logical setting value');
      const done=Promise.withResolvers();
      changingSettings.set(sessionId,done.promise);
      try {
        const base=await readSession(sessionId);
        const view=await settingsView(base);
        /** @type {Pick<Session,'controllerProfile'|'userSettings'>} */
        const preferences={controllerProfile:base.controllerProfile,userSettings:base.userSettings};
        if(configId==='controllerProfile') {
          if(!view.controllerProfile.options.some(item=>item.id===value))throw invalid('Unavailable Controller profile');
          preferences.controllerProfile=value;
        } else {
          const kind=featureKinds.find(item=>item===configId);
          if(!kind||!view[kind]?.options.some(item=>item.id===value))throw invalid('Unavailable user setting');
          preferences.userSettings={...view.overrides,[kind]:value};
        }
        const updated=await settingsView({...base,...preferences});
        if(updated.controllerProfile.current===undefined)throw invalid('Unavailable Controller profile');
        preferences.userSettings=updated.overrides;
        if(closingSessions.has(sessionId)||connection.signal.aborted)throw invalid('ACP session closed');
        await mutate(sessionId,latest=>{
          if(latest.cwd!==base.cwd||latest.controllerProfile!==base.controllerProfile||!sameRecord(latest.userSettings??{},base.userSettings??{}))throw storageIssue('STORE_CONFLICT','Session settings changed; reload again');
          Object.assign(latest,preferences);
        });
        Object.assign(session,preferences);
        return {configOptions:configOptions(updated)};
      } finally { changingSettings.delete(sessionId);done.resolve(undefined); }
    })
    .onRequest(a.session.close,async({params})=>{await closeSession(params.sessionId);return {};})
    .onRequest(a.session.prompt, async ({ params, client,signal }) => {
      const { sessionId, prompt } = params;
      const session = sessions.get(sessionId);
      if (!session || closingSessions.has(sessionId)||mutationUnavailable.has(session) || loading.has(sessionId)) throw invalid('Create or load the session before prompting');
      const ordered=prompt.some(block=>block.type!=='text'||block.annotations!==undefined||block._meta!==undefined)||prompt.length>1;
      if(ordered&&!replayContent)throw invalid('Ordered content transport is unavailable');
      if(!prompt.length)throw invalid('A nonempty prompt is required');
      const text=prompt.map(block=>block.type==='text'?block.text:'').join('\n');
      if(!ordered&&!text.trim())throw invalid('A nonempty prompt is required');
      const content=ordered?prompt.map(block=>{
        if(block.type==='text'){const {type,text,...metadata}=block;return {kind:'text',text,metadata};}
        if(block.type==='image'||block.type==='audio'){const {type,data,mimeType,...metadata}=block;return {kind:type,data,mediaType:mimeType,encoding:'binary',metadata};}
        if(block.type==='resource_link'){const {type,uri,mimeType,...metadata}=block;return {kind:'link',uri,mediaType:mimeType,metadata};}
        const {type,resource,...outer}=block;
        const raw=/** @type {Record<string,unknown>} */ (resource);
        const {uri,mimeType,text:body,blob,...metadata}=raw;
        return {kind:'resource',uri,mediaType:mimeType,data:typeof body==='string'?body:blob,encoding:typeof body==='string'?'utf8':'binary',metadata:{outer,resource:metadata}};
      }):undefined;
      // Keep the existing wire fingerprint stable for already recorded ACP
      // request IDs; normalize URI in newly accepted durable input.
      const userInput=content?{content:content.map(item=>{
        if(item.kind!=='image'&&item.kind!=='audio')return item;
        const metadata=/** @type {Record<string,unknown>} */ (item.metadata);
        const {uri,...opaque}=metadata;
        return {...item,metadata:opaque,...(typeof uri==='string'&&uri&&{uri})};
      })}:{text};
      const parsed = decode(turnOptions, params._meta?.roleOrchestrator ?? {});
      if (parsed.kind === 'rejected') throw invalid('Invalid Role Orchestrator turn options', parsed.reason.path);
      const { continueOperationId, supersedeOperationId, newOperation, requestId = randomUUID() } = parsed.value;
      if ((continueOperationId && newOperation) || (continueOperationId && supersedeOperationId)) {
        throw invalid('Choose one turn action');
      }
      const durableRequestId = operationRequestId(sessionId, requestId);
      const fingerprint = createHash('sha256').update(JSON.stringify([content??text, continueOperationId, supersedeOperationId, newOperation])).digest('hex');
      // Snapshot the committed UI preference before any asynchronous work.
      const selectedProfile = session.controllerProfile;
      const selectedSettings = structuredClone(session.userSettings);
      let request = session.requests.find(item => item.requestId === requestId);
      const previous = turns.get(sessionId);
      if (previous) {
        if (request || !supersedeOperationId || previous.operationId !== supersedeOperationId) throw invalid('Session has an active prompt');
        await cancel(sessionId, 'superseded');
        await previous.settled;
        if (closingSessions.has(sessionId)||turns.has(sessionId) || loading.has(sessionId) || sessions.get(sessionId)!==session || mutationUnavailable.has(session)) throw invalid('Session is busy or requires reload');
      } else if (!request && supersedeOperationId) {
        throw invalid('Supersession requires a named active operation in this session');
      }
      const settled = Promise.withResolvers();
      const admitted=Promise.withResolvers();
      /** @type {Turn} */
      const turn = { cancelled: false, settled: settled.promise,admitted:admitted.promise,requestId:durableRequestId,admission:new AbortController() };
      const attachmentAdmission=attachmentAdmissions.get(sessionId)?.signal??connection.signal;
      const admission=AbortSignal.any([turn.admission.signal,attachmentAdmission]);
      turns.set(sessionId, turn);
      /** @type {(() => void) & {finish?:()=>Promise<number>}} */
      let unsubscribe = () => {};
      /** @type {(() => void) & {finish?:()=>Promise<number>}} */
      let unsubscribeExecution = () => {};
      const notices = capabilities.session?.notices != null;
      const ownProgress=progressDisplay==='inline'||notices;
      /** @typedef {{update?:SessionUpdate,count?:number}} TransportItem */
      /** @type {ReturnType<typeof createBoundedDelivery<TransportItem,TransportItem>>|undefined} */
      let transport;
      let subscribed = false;
      let displaying = true;
      const stopDisplay = () => { displaying = false; unsubscribe(); unsubscribeExecution(); transport?.close(); };
      turn.stopDisplay=stopDisplay;
      connection.signal.addEventListener('abort',stopDisplay,{once:true});
      const requestAborted=()=>{
        // Connection loss remains the runtime shutdown path (not client
        // cancellation). RPC abort is scoped to this exact Turn.
        if(connection.signal.aborted||turns.get(sessionId)!==turn)return;
        turn.admission.abort('client');
        void cancel(sessionId).catch(()=>{});
      };
      signal.addEventListener('abort',requestAborted,{once:true});
      if(signal.aborted)requestAborted();
      const checkAdmission=()=>{
        if(connection.signal.aborted||admission.aborted||closingSessions.has(sessionId))
          throw new RequestError(-32800,'ACP prompt admission cancelled');
      };
      try {
        checkAdmission();
        if(legacySessions.has(sessionId))throw invalid('Historical session is read-only; open a new chat');
        const latest=await readSession(sessionId);
        const existing=latest.requests.find(item=>item.requestId===requestId);
        if(existing){
          if(existing.fingerprint!==fingerprint)throw invalid('Request id reused');
          const index=session.requests.findIndex(item=>item.requestId===requestId);
          if(index>=0)session.requests[index]=existing;else session.requests.push(existing);
          request=existing;
        }
        if(request&&request.fingerprint!==fingerprint)throw invalid('Request id reused');
        for(const id of latest.operations)if(!session.operations.includes(id))session.operations.push(id);
        if (!request) {
          if (continueOperationId && !session.operations.includes(continueOperationId)) throw invalid('Operation belongs to another session');
          const selected=continueOperationId||newOperation||supersedeOperationId?undefined:await defaultTarget(latest);
          let prior=continueOperationId?await api.inspect(continueOperationId):selected?.operation;
          /** @type {Awaited<ReturnType<AcpApi['settings']>>|undefined} */
          let view;
          if(!continueOperationId&&(prior?.status==='active'||(prior?.status==='cancelled'&&prior.cancellation==='orphaned'))){
            // Resolve the already selected settings once, before irreversible
            // settlement. The canonical request below still wins over them.
            view=await api.settings({cwd:session.cwd},selectedProfile,selectedSettings);
            // Do not publish a new initial identity until this blocking
            // target is resolved. Recheck known duplicates/conflicts before
            // the addressed mutation, without holding the session writer.
            const current=await readSession(sessionId);
            const canonical=current.requests.find(item=>item.requestId===requestId);
            if(canonical){
              if(canonical.fingerprint!==fingerprint)throw invalid('Request id reused');
              request=canonical;
              session.requests.push(canonical);
              for(const id of current.operations)if(!session.operations.includes(id))session.operations.push(id);
            }else{
              const target=await defaultTarget(current);
              if(target?.operation.operationId!==prior.operationId||target.operation.generation!==prior.generation)
                throw storageIssue('STORE_CONFLICT','Default Operation changed; send a new request');
              if(view.controllerProfile.current===undefined)throw invalid('Selected Controller profile is unavailable; choose an available profile');
              checkAdmission();
              if(api.settleOrphan){
                try{
                  prior=await api.settleOrphan(prior.operationId,prior.generation);
                  if(progressDisplay==='notices'&&notices&&prior.status==='cancelled'&&prior.cancellation==='orphaned'){
                    const unknown=prior.attempts.some(a=>a.status==='dispatched'||a.outcome?.effect==='unknown'||a.outcome?.effect==='possible');
                    void sendUpdate(client,sessionId,{sessionUpdate:'notice',
                      title:'Previous interrupted operation was settled',
                      ...(unknown&&{description:'Some external effects may remain unknown.'}),
                      severity:unknown?'warning':'info',
                      _meta:{roleOrchestratorSource:{source:'execution',operationId:prior.operationId,reasonCode:'CANCELLED',eventName:'operation.cancelled'}}}).catch(()=>{});
                  }
                }catch(error){
                  if(hostError(error).code!=='STATE_STORE_IN_USE'||prior.status!=='active')throw error;
                }
              }else if(prior.status==='cancelled'){
                throw storageIssue('STORE_UNAVAILABLE','Orphan acknowledgement is unavailable');
              }
              if(prior.status==='active')throw invalid('Previous Operation is active; explicitly choose a new Operation or wait for completion');
              checkAdmission();
            }
          }
          if(!request){
            const targetOperationId=prior&&(continueOperationId||prior.status==='waiting'||prior.status==='finished'||prior.status==='cancelled')?prior.operationId:null;
            if(targetOperationId!==null&&selected&&selected.request.operationId===undefined){
              // A relevant initial turn already accepted by the Coordinator
              // may lack journal membership. Confirm that exact association
              // before publishing a continuation that names it.
              selected.request.operationId=targetOperationId;
              await recordAccepted(session,selected.request);
              attach(session,selected.request,targetOperationId);
            }
            // null means known absence; undefined in an older journal means
            // unknown correlation, never permission to bind a different question.
            const questionId=targetOperationId!==null&&prior?.waiting?.kind==='question'?prior.waiting.questionId:null;
            const shortcut=/^\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s|$)/u.exec(text);
            const skill=shortcut&&api.selectSkill?await api.selectSkill(session.cwd,shortcut[1]):undefined;
            view??=await api.settings({cwd:session.cwd},selectedProfile,selectedSettings);
            const selection=view.controllerProfile;
            if(selection.current===undefined)throw invalid('Selected Controller profile is unavailable; choose an available profile');
            checkAdmission();
            request={requestId,fingerprint,targetOperationId,questionId,...(targetOperationId!==null&&prior&&{targetGeneration:prior.generation,targetCancellationId:prior.events.findLast(event=>event.kind==='operation.cancelled')?.eventId??null}),controllerProfile:selection.current,userSettings:view.overrides,...(skill&&{agentSkill:{name:skill.name,path:skill.path,source:skill.source,selection:undefined}})};
            session.requests.push(request);
          }
        }
        let operation = await storedTurn(sessionId,request,session);
        if(request.operationId!==undefined&&!operation)throw invalid('Accepted turn is unavailable; original work was not replayed');
        if(!operation){
          if(typeof request.targetOperationId==='string'&&request.questionId===undefined)
            throw invalid('Pending continuation question correlation is unknown; send a new request');
          // Confirm pending publication and re-read canonical identity if
          // another connection won the race. Never hold a session lock during
          // Operation inspection or execution.
          checkAdmission();
          request=await recordPending(session,request);
          operation=await storedTurn(sessionId,request,session);
        }
        if(request.operationId!==undefined&&!operation)throw invalid('Accepted turn is unavailable; original work was not replayed');
        if(operation&&!turnRange(operation,durableRequestId))throw invalid('Stored turn has no accepted input');
        const historical=operation!==undefined;
        let duplicate=historical;
        if (!operation) {
          if(typeof request.targetOperationId==='string'&&request.questionId===undefined)throw invalid('Pending continuation question correlation is unknown; send a new request');
          const target=request.targetOperationId;
          const prior=target?await api.inspect(target):undefined;
          if(typeof target==='string'&&!prior)throw invalid('Pending continuation target is unavailable; send a new request');
          const workspaceContext = { cwd: session.cwd };
          const delivery = request;
          const continuing=Boolean(prior);
          /** @param {string} id */
          const accepted = id => {
            turn.operationId = id;
            admittedRoutes.set(id,sessionId);
            attach(session, delivery, id);
            admitted.resolve(undefined);
            delivery.progressDisplay=progressDisplay;
            if (subscribed||!displaying||turn.cancelled||connection.signal.aborted) return;
            subscribed = true;
            const canDisplay=()=>displaying&&!turn.cancelled&&!connection.signal.aborted&&turn.operationId===id&&turns.get(sessionId)===turn;
            // One bounded transport consumer for native and own presentation.
            // Producers never await the renderer; only the owning turn drains it.
            transport=createBoundedDelivery(/** @param {TransportItem} item */ async item=>{
              if(item.update&&canDisplay())await client.notify(c.session.update,{sessionId,update:item.update});
            },(prior,_dropped)=>{
              const count=(prior?.count??0)+1;
              return {count,update:acpProgressGap(id,count,'overflow',progressDisplay,notices)};
            });
            /** @param {SessionUpdate|undefined} update */
            const enqueue=update=>{
              if(update&&canDisplay())transport?.enqueue({update},Buffer.byteLength(JSON.stringify({sessionId,update}))+128);
            };
            if(ownProgress)enqueue(acpAccepted(id,durableRequestId,continuing,progressDisplay,false,mode));
            /** @param {import('../core/ports.js').ActivityNotice} event */
            const showActivity = event => {
              if (!canDisplay()) return;
              enqueue(event.kind==='gap'?acpProgressGap(id,event.droppedCount,event.reason,progressDisplay,notices,event.attemptId):
                acpActivity(event,mode,event.invocationKind==='controller'));
            };
            /** @type {import('../application/events.js').EventListener} */
            const showExecution = (event, findings, fact) => {
              if(!canDisplay())return;
              for(const update of progressDisplay==='inline'?acpExecutionInline(event,findings,mode,fact):acpExecutionNotices(event,findings,mode,fact))enqueue(update);
            };
            if (ownProgress && api.subscribePresentation) {
              unsubscribe = api.subscribePresentation({operationId:id}, notice => {
                if (notice.channel==='activity') showActivity(notice.event);
                else if (notice.channel==='execution') showExecution(notice.event,notice.findings,notice.fact);
                else enqueue(acpProgressGap(id,notice.droppedCount,notice.reason,progressDisplay,notices));
              });
            } else {
              unsubscribe = api.subscribeActivity({operationId:id}, showActivity);
              if (ownProgress && api.subscribeExecution) unsubscribeExecution=api.subscribeExecution({operationId:id}, showExecution);
            }
          };
          checkAdmission();
          const submission = prior
            ? await api.resume(prior.operationId, { requestId: durableRequestId, ...userInput, workspaceContext, controllerProfile: request.controllerProfile, userSettings:request.userSettings, agentSkill:request.agentSkill, replaceSettings:true,
              questionId: request.questionId??undefined }, accepted,false,undefined,admission,attachmentAdmission,request.targetGeneration,request.targetCancellationId??null)
            : await api.submit({
              schemaVersion: 1, requestId: durableRequestId, ...userInput, attachments: [], userConstraints: [],
              configurationRef: api.configurationRef, workspaceContext, controllerProfile: request.controllerProfile, userSettings:request.userSettings, agentSkill:request.agentSkill,
            }, accepted,sessionId,admission,attachmentAdmission);
          // A raced redelivery may return an existing submission without
          // local admission. Do not acquire a native route or cancellation
          // capability, and use the exact historical response boundary.
          if(!turn.operationId){duplicate=true;attach(session,delivery,submission.operation.operationId);}
          if (turn.cancelRequested) await cancel(sessionId);
          // Operation admission and session journal acknowledgement are
          // distinct. A failed membership write must not discard the result,
          // stop progress, or remove the locally admitted Turn.
          void submission.completion.catch(()=>{});
          let membershipFailed=false;
          /** @type {unknown} */
          let identityFailure;
          /** @param {string} text @param {unknown} error */
          const reportJournalFailure=(text,error)=>{
            const code=journalIssue(error);
            const detail=error instanceof RequestError?error.message:hostError(error).message;
            const update=acpOwnMessage(text+' ('+code+'): '+detail,
              {source:'history',reasonCode:code,operationId:submission.operation.operationId,requestId:durableRequestId});
            void sendUpdate(client,sessionId,update).catch(()=>{});
          };
          try{if(!duplicate)await recordAccepted(session,delivery);}
          catch(error){
            membershipFailed=true;
            if(!recoverableJournalFailure(error))identityFailure=error;
            reportJournalFailure('Session membership not confirmed; accepted work may continue',error);
          }
          operation=duplicate?submission.operation:await submission.completion;
          // Identity/correlation errors are not transient storage failures.
          // Preserve the live Turn until completion but never repair a
          // contradictory identity or claim that its association succeeded.
          if(identityFailure!==undefined)throw identityFailure;
          const boundary=responseBoundary(operation,durableRequestId);
          if(!duplicate&&(boundary!==undefined||membershipFailed)){
            if(boundary!==undefined)delivery.responseEventId=boundary;
            try{await recordAccepted(session,delivery);}
            catch(error){
              reportJournalFailure('Historical response boundary could not be persisted; recovery may be incomplete',error);
              if(!recoverableJournalFailure(error)&&!connection.signal.aborted)throw error;
            }
          }
        } else {
          attach(session, request, operation.operationId);
        }
        if (!turn.cancelled && !connection.signal.aborted) {
          const [activityLost,executionLost]=await Promise.all([unsubscribe.finish?.(),unsubscribeExecution.finish?.()]);
          const transportLost=await transport?.finish()??0;
          const lost=(activityLost??0)+(executionLost??0)+transportLost;
          if(lost&&ownProgress&&!turn.cancelled&&!connection.signal.aborted){
            // Enqueue on the existing transport before final; never wait for an extra renderer acknowledgement.
            const update=acpProgressGap(operation.operationId,lost,'finish_unconfirmed',progressDisplay,notices);
            if(update)void client.notify(c.session.update,{sessionId,update}).catch(()=>{});
          }
        }
        stopDisplay();
        let recovered;
        if(duplicate){
          const checkDelivery=()=>{
            if(connection.signal.aborted||signal.aborted||closingSessions.has(sessionId)||
              (historical&&turn.cancelRequested))throw new RequestError(-32800,'ACP historical delivery cancelled');
          };
          try{recovered=await recoverReply(operation,session,request,durableRequestId,checkDelivery);}
          catch(error){
            if(!recoverableJournalFailure(error))throw error;
            checkDelivery();
            const code=journalIssue(error);
            await sendUpdate(client,sessionId,acpOwnMessage('Historical response boundary could not be confirmed; recovery may be incomplete',
              {source:'history',reasonCode:code,operationId:operation.operationId,requestId:durableRequestId}));
            throw error;
          }
          checkDelivery();
        }
        if(duplicate&&!recovered){
          await sendUpdate(client,sessionId,acpOwnMessage('Historical response boundary unavailable; original work was not replayed',
            {source:'history',operationId:operation.operationId,requestId:durableRequestId},durableRequestId));
          return {stopReason:'refusal'};
        }
        // A dispatch fence is not a cancellation acknowledgement. Preserve
        // the actual result after stale or failed correlated cancellation.
        // Stop during direct historical delivery cancels only that delivery.
        // A raced submission that resolved to existing work retains its
        // established redelivery result (and no cancellation authority).
        // RPC abort and close retain their own presentation scope.
        const reply=recovered?.reply??operationReply(operation);
        if (reply.text !== undefined&&!closingSessions.has(sessionId)&&!signal.aborted&&!turn.cancelled) await message(client, sessionId, reply.text);
        return { stopReason: reply.stopReason };
      } catch (error) {
        if(turn.operationId)turn.failure=error;
        const issue = hostError(error);
        // ACP session/cancel is an ordinary cancelled prompt response even
        // if no Operation was accepted. Do not mask storage/identity errors
        // or change the SDK's request-abort response semantics.
        if(!turn.operationId&&turn.cancelRequested&&!signal.aborted&&!connection.signal.aborted&&
          (issue.code==='CANCELLED'||(error instanceof RequestError&&error.code===-32800)))
          return {stopReason:'cancelled'};
        if (error instanceof RequestError) throw error;
        throw new RequestError(-32000, issue.message, { code: issue.code, path: issue.path });
      } finally {
        stopDisplay();
        connection.signal.removeEventListener('abort',stopDisplay);
        signal.removeEventListener('abort',requestAborted);
        if(turns.get(sessionId)===turn)turns.delete(sessionId);
        admitted.resolve(undefined);
        settled.resolve(undefined);
      }
    })
    .onNotification(a.session.cancel, ({ params }) => cancel(params.sessionId));

  const writer=stream.writable.getWriter();
  /** @type {WritableStream<import('@agentclientprotocol/sdk').AnyMessage>} */
  const outbound=new WritableStream({
    async write(message){
      await writer.write(message);
      if('id' in message&&!('method' in message)){
        const action=afterResponse.get(message.id);afterResponse.delete(message.id);
        // Do not await notify inside the outgoing writer; it uses this writer.
        if(action&&'result' in message&&!connection.signal.aborted)void action().catch(()=>{});
      }
    },
    close(){afterResponse.clear();return writer.close();},
    abort(reason){afterResponse.clear();return writer.abort(reason);},
  });
  /** @type {AgentConnection} */
  const connection = app.connect({ writable: outbound, readable: stream.readable.pipeThrough(capture) });
  async function drain(){
    while(turns.size)await Promise.allSettled([...turns.values()].map(turn=>turn.settled));
    if(connection.signal.aborted){
      while(closingSessions.size&&[...closingSessions.values()].some(Boolean))
        await Promise.allSettled([...closingSessions.values()].filter(Boolean));
      while(sessionWrites.size)await Promise.allSettled([...sessionWrites.values()]);
      afterResponse.clear();admittedRoutes.clear();attachmentAdmissions.clear();
    }
  }
  void connection.closed.then(drain).catch(()=>{});
  return {
    connection,
    drain,
    /** @param {string | undefined} operationId */
    route(operationId) {
      if (!operationId || connection.signal.aborted || api.ownsOperation?.(operationId)===false) return undefined;
      const sessionId=admittedRoutes.get(operationId);
      if(!sessionId||closingSessions.has(sessionId)||!sessions.get(sessionId)?.operations.includes(operationId))return undefined;
      const turn=turns.get(sessionId);
      if(turn?.operationId===operationId&&turn.cancelled)return undefined;
      return {sessionId,client:connection.client,signal:connection.signal,capabilities,rawCapabilities};
    },
  };
}
