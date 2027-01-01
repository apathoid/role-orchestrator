import { providerEvidenceRef } from '../../application/evidence-identity.js';
import { isClosedLocalProcess } from '../../core/observation.js';
import { isSetupStderr } from './setup-diagnostic.js';

/** @import {LegacyControllerEvidenceReader} from '../../core/operation.js' */
/** @import {Outcome} from '../../core/contracts.js' */
/** @import {Observation} from '../../core/observation.js' */

/** The old ACP process record comes from the local process owner's close event.
 * It says nothing about the provider's native session or the ability to replace it.
 * @param {Parameters<LegacyControllerEvidenceReader>[0]} event
 * @param {Outcome['outputRefs'][number]} pointer @param {Observation} body */
function confirmsLocalProcessFinality(event, pointer, body) {
  const providerRef = body.provenance?.processFinality ? pointer.providerRef : 'acp-process';
  return providerRef !== undefined && body.providerRef === providerRef && pointer.ref === body.ref &&
    pointer.source === body.source && body.provenance?.sourceId === event.outcome.attemptId &&
    (pointer.providerRef === undefined || pointer.providerRef === providerRef) &&
    pointer.kind === (body.provenance?.exit?.kind === 'agent_exit' ? 'agent_exit' : 'output') &&
    body.ref === providerEvidenceRef(event.operationId, event.outcome.attemptId, providerRef) && isClosedLocalProcess(body);
}

/** Interpret the structured evidence earlier ACP writers actually saved.
 * Core separately determines whether the receipt concerns a compatible
 * inherited attachment. The diagnostic message is never interpreted.
 * @type {LegacyControllerEvidenceReader}
 */
export function legacyAcpControllerEvidence(event, pointer, body, projection, hasPredecessor) {
  if(projection==='pending_restriction'){
    // A current correlated restriction with an unsettled final receipt may
    // fence the line, never supply a usable address or release a predecessor.
    const marker=event.observations?.find(row=>row.providerRef!==undefined &&
      row.ref===providerEvidenceRef(event.operationId,event.outcome.attemptId,row.providerRef) &&
      row.source==='host_observed' && row.provenance?.kind==='host_transport' &&
      row.provenance.sourceId===event.outcome.attemptId && !row.provenance.exit && row.completeness==='complete' &&
      !row.summary && !row.captureState && !row.reportedContext && !row.native && !row.artifact &&
      row.value && typeof row.value==='object' &&
      (row.providerRef==='acp-recovery-disposition'&&'phase' in row.value&&row.value.phase==='recovery_only' ||
       restoreCancellationWitness(row.providerRef,row.value)==='current'));
    return marker?'ambiguous_setup':undefined;
  }
  if(projection==='current_restriction'){
    const alias='acp-recovery-disposition';
    const ref=providerEvidenceRef(event.operationId,event.outcome.attemptId,alias);
    const claims=event.observations?.filter(row=>row.providerRef===alias||row.ref===ref||row.provenance?.coordinationOnly)??[];
    const points=event.outcome.outputRefs.filter(row=>row.providerRef===alias||row.ref===ref||row.coordinationOnly);
    if(!claims.length&&!points.length)return;
    const [claimed]=claims,[point]=points;
    return claims.length===1&&points.length===1&&point.ref===claimed.ref&&legacyAcpControllerEvidence(event,point,claimed)==='recovery_disposition'?'recovery_disposition':'disputed_setup';
  }
  if(projection==='current_disposition'){
    const ref=providerEvidenceRef(event.operationId,event.outcome.attemptId,'acp-setup-disposition');
    const claims=event.observations?.filter(row=>(row.providerRef==='acp-setup-disposition'||row.ref===ref)&&
      row.value&&typeof row.value==='object'&&('phase' in row.value||'targetRelation' in row.value))??[];
    // A missing referenced disposition body cannot become positive setup
    // evidence just by removing the observation. Older untagged receipts
    // with an actual body retain their historical path.
    if(!claims.length)return event.outcome.outputRefs.some(p=>p.ref===ref)&&
      !event.observations?.some(b=>b.ref===ref)?'disputed_setup':undefined;
    const [claimed]=claims;
    if (hasPredecessor===false && claimed.value && typeof claimed.value==='object' &&
        'targetRelation' in claimed.value && claimed.value.targetRelation!=='initial') return 'disputed_setup';
    const point=event.outcome.outputRefs.find(row=>row.ref===claimed.ref);
    return claims.length===1&&point&&legacyAcpControllerEvidence(event,point,claimed)==='setup_disposition'?'setup_disposition':'disputed_setup';
  }
  if (pointer && body) {
    if (confirmsLocalProcessFinality(event, pointer, body)) return 'process_finality';
    const alias = body.providerRef;
    const value = body.value;
    const native=event.outcome.diagnostics.at(-1);
    // Initial setup and rejected new have the same auth error as an acquired
    // session's setter. Only the matching Host phase proves non-acquisition.
    if (alias==='acp-error' && native && (native.code==='PERMISSION_DENIED' || (native.code==='PROVIDER_START_FAILED'||native.code==='CANCELLED') && (event.controllerSetupReleased || event.controllerPriorRetired || event.controllerSetupDeliveryOnly)) &&
        pointer.ref===body.ref && body.ref===providerEvidenceRef(event.operationId,event.outcome.attemptId,alias) &&
        (pointer.providerRef===undefined || pointer.providerRef===alias) && body.source==='provider_reported' &&
        pointer.source===body.source && pointer.kind==='output' && body.provenance?.kind==='provider_report' &&
        body.provenance.sourceId===event.outcome.attemptId && !body.provenance.exit && ['complete','truncated'].includes(body.completeness) &&
        !body.artifact && !body.captureState && !body.summary && !body.native && !body.reportedContext &&
        value && typeof value==='object' && !Array.isArray(value) && (Object.keys(value).length===2 || event.controllerSetupDeliveryOnly && Object.keys(value).length===3 && 'phase' in value && value.phase==='before_acquisition') &&
        'code' in value && (native.code==='PERMISSION_DENIED' ? value.code===-32000 : native.code==='CANCELLED'?value.code===-32800:typeof value.code==='number' && value.code!==-32000) && 'message' in value && typeof value.message==='string' &&
        Buffer.byteLength(value.message)<=4096) {
      if (native.ref!==pointer.ref) {
        const logPointer=event.outcome.outputRefs.find(item=>item.ref===native.ref);
        const log=logPointer && event.observations?.find(item=>item.ref===logPointer.ref);
        if (!logPointer || !log || !isSetupStderr(event,logPointer,log)) return;
      }
      const phaseRef=providerEvidenceRef(event.operationId,event.outcome.attemptId,'acp-setup-phase');
      const phase=event.observations?.find(item=>item.ref===phaseRef);
      const data=phase?.value;
      if (!event.controllerSetupReleased && !event.controllerPriorRetired && phase?.providerRef==='acp-setup-phase' && phase.source==='host_observed' &&
          phase.provenance?.kind==='host_transport' && phase.provenance.sourceId===event.outcome.attemptId &&
          phase.completeness==='complete' && !phase.native && !phase.summary && !phase.artifact && !phase.captureState &&
          !phase.reportedContext && event.outcome.outputRefs.some(point=>point.ref===phaseRef &&
            point.source===phase.source && point.kind==='output' && (point.providerRef===undefined || point.providerRef===phase.providerRef)) &&
          !phase.provenance.exit && data && typeof data==='object' && !Array.isArray(data) && 'phase' in data &&
          (Object.keys(data).length===1 && data.phase==='before_acquisition' ||
           Object.keys(data).length===2 && data.phase==='new_rejected' && 'rpcCode' in data && data.rpcCode===-32000) &&
          !event.observations?.some(item=>item.providerRef?.startsWith('acp-controller-continuity-')) &&
          (data.phase!=='new_rejected'||authRefusalDrift(event))) return 'delivery_refusal';
      if(methodRefusalWitness(data)==='current' && value.code!==-32601)return;
      if (event.controllerSetupReleased || event.controllerPriorRetired || event.controllerSetupDeliveryOnly) return 'diagnostic_setup';
    }
    if (alias==='acp-error' && event.controllerRecoveryBinding!==undefined && native &&
        body.source==='provider_reported' && pointer.ref===body.ref && body.ref===providerEvidenceRef(event.operationId,event.outcome.attemptId,alias) &&
        body.provenance?.kind==='provider_report' && body.provenance.sourceId===event.outcome.attemptId &&
        pointer.source===body.source && pointer.kind==='output' && (pointer.providerRef===undefined||pointer.providerRef===alias) &&
        !body.provenance.exit && ['complete','truncated'].includes(body.completeness) &&
        !body.artifact && !body.captureState && !body.summary && !body.native && !body.reportedContext &&
        value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).length===2 &&
        'code' in value && typeof value.code==='number' && 'message' in value && typeof value.message==='string' &&
        Buffer.byteLength(value.message)<=4096 &&
        (native.ref===pointer.ref || event.outcome.outputRefs.some(point=>point.ref===native.ref &&
          event.observations?.some(row=>row.ref===point.ref && isSetupStderr(event,point,row))))) return 'diagnostic_setup';
    if (alias && body.ref === providerEvidenceRef(event.operationId,event.outcome.attemptId,alias) &&
        pointer.ref === body.ref && (pointer.providerRef === undefined || pointer.providerRef === alias) &&
        body.source === 'host_observed' && pointer.source === body.source && pointer.kind === 'output' &&
        body.provenance?.kind === 'host_transport' && body.provenance.sourceId === event.outcome.attemptId &&
        !body.provenance.exit && !body.provenance.processFinality && !body.summary && !body.native && !body.artifact &&
        !body.reportedContext && !body.captureState && body.completeness === 'complete' &&
        value && typeof value === 'object' && !Array.isArray(value)) {
      if(alias==='acp-recovery-disposition' && event.controllerRecoveryBinding!==undefined &&
          Object.keys(value).length===3 && 'phase' in value && value.phase==='recovery_only' &&
          'binding' in value && value.binding===event.controllerRecoveryBinding &&
          'priorRetired' in value && value.priorRetired===Boolean(event.controllerPriorRetired) &&
          !event.controllerSetupReleased && !event.controllerRestoreUnresolvedFrom) return 'recovery_disposition';
      if (event.controllerRestoreUnresolvedFrom && native?.code==='CANCELLED' && native.ref===pointer.ref &&
          restoreCancellationWitness(alias,value)!==undefined)
        return 'restore_cancelled';
      if (alias==='acp-setup-phase' && methodRefusalWitness(value)==='current' && event.controllerSetupDeliveryOnly) return 'delivery_refusal';
      // A correlated authRequired response to session/new proves that the
      // new invocation did not acquire a session. The adapter's complete
      // attempt-scoped phase record survives optional RPC diagnostic loss.
      // It neither certifies retirement of an old session nor grants reuse.
      // The exact structured refusal is also a diagnostic basis when the
      // predecessor has separately been retired. The disposition reader
      // below independently verifies that retirement and local finality.
      if(alias==='acp-setup-phase' && event.controllerPriorRetired && !event.controllerSetupReleased &&
          native?.code==='PERMISSION_DENIED' && native.ref===pointer.ref && Object.keys(value).length===2 &&
          'phase' in value && value.phase==='new_rejected' && 'rpcCode' in value && value.rpcCode===-32000) return 'diagnostic_setup';
      if(alias==='acp-setup-phase' && event.controllerSetupDeliveryOnly &&
          native?.code==='PERMISSION_DENIED' && Object.keys(value).length===2 &&
          'phase' in value && value.phase==='new_rejected' && 'rpcCode' in value && value.rpcCode===-32000 &&
          !event.controllerSetupReleased && !event.controllerPriorRetired &&
          event.controllerRecoveryBinding===undefined && !event.controllerRestoreResolvedFrom &&
          !event.controllerRestoreUnresolvedFrom && authRefusalDrift(event)) return 'delivery_refusal';
      if (alias==='acp-initial-setup' && native && Object.keys(value).length===3 &&
          'phase' in value && value.phase==='before_session_request' && 'code' in value && value.code===native.code &&
          'diagnosticRef' in value && (value.diagnosticRef===null ? native.ref===pointer.ref :
            value.diagnosticRef===native.ref && native.ref!==pointer.ref)) return 'initial_refusal';
      if(event.controllerSetupReleased && native?.code==='PROTOCOL_ERROR' && native.ref===pointer.ref &&
          alias==='acp-setup-binding-limit' && Object.keys(value).length===3 &&
          'phase' in value && value.phase==='new_acquired' && 'limit' in value && value.limit===4096 &&
          'bindingBytes' in value && typeof value.bindingBytes==='number' && Number.isSafeInteger(value.bindingBytes) &&
          value.bindingBytes>value.limit) return 'diagnostic_binding_limit';
      if (event.controllerSetupReleased && native?.ref===pointer.ref && native.code==='CAPABILITY_UNAVAILABLE' &&
          'phase' in value && (value.phase==='new'||value.phase==='restored') && alias==='acp-setting-failure-'+value.phase &&
          'profileId' in value && typeof value.profileId==='string' && value.profileId.length>0 &&
          'feature' in value && typeof value.feature==='string' && ['model','sessionMode','reasoningEffort','collaborationMode','approvalMode'].includes(value.feature) &&
          'cause' in value && typeof value.cause==='string' && ['native_value_changed','native_mode_changed','native_selector_missing','native_selector_type','native_value_not_confirmed','native_option_unavailable','native_mode_unavailable','legacy_mode_readback_unavailable','native_request_rejected','unsupported_binding','conflicting_active_bindings','native_value_type'].includes(value.cause) &&
          Object.keys(value).length===('option' in value?5:4) && (!('option' in value) || typeof value.option==='string')) return 'diagnostic_setup';
      if (alias==='acp-setup-disposition' && native?.ref && native.ref!==pointer.ref && (Object.keys(value).length===4 && native.code==='PERMISSION_DENIED' || Object.keys(value).length===5 && 'processRef' in value || Object.keys(value).length===7 && 'processRef' in value && 'phase' in value && 'targetRelation' in value) &&
          'code' in value && value.code===native.code && 'diagnosticRef' in value && value.diagnosticRef===native.ref &&
          'priorRetired' in value && 'acquiredReleased' in value &&
          value.priorRetired===Boolean(event.controllerPriorRetired) &&
          value.acquiredReleased===Boolean(event.controllerSetupReleased) && (value.priorRetired || value.acquiredReleased)) {
        if ('processRef' in value) {
          const processPointer=event.outcome.outputRefs.find(item=>item.ref===value.processRef);
          const process=event.observations?.find(item=>item.ref===value.processRef);
          const data=process?.value;
          // Actual local exit is necessary for the new scoped setup marker;
          // cancellation is not. Keep the historical reader for old auth
          // markers without inventing evidence they did not record.
          if (!processPointer || !process || process.providerRef!=='acp-process' ||
              process.ref!==providerEvidenceRef(event.operationId,event.outcome.attemptId,'acp-process') ||
              process.provenance?.sourceId!==event.outcome.attemptId || processPointer.source!==process.source ||
              processPointer.kind!==(process.provenance.exit?.kind==='agent_exit'?'agent_exit':'output') ||
              (processPointer.providerRef!==undefined && processPointer.providerRef!==process.providerRef) ||
              !data || typeof data!=='object' || Array.isArray(data) || !('cancelRequested' in data) ||
              typeof data.cancelRequested!=='boolean' ||
              !isClosedLocalProcess({...process,value:{...data,cancelRequested:true}})) return;
        }
        if ('phase' in value && 'targetRelation' in value && 'processRef' in value) {
          // Current writer's technical disposition is distinct from optional
          // diagnostic text. All phase/retirement witnesses must still name
          // the same attempt and have canonical, complete host pointers.
          if (typeof value.targetRelation!=='string' || !['same','distinct','initial'].includes(value.targetRelation) ||
              value.targetRelation==='initial' && value.priorRetired ||
              value.targetRelation==='same' && (!value.priorRetired || !value.acquiredReleased)) return;
          /** @param {string} ref */
          function phaseBody(ref){
            const name=providerEvidenceRef(event.operationId,event.outcome.attemptId,ref);
            const row=event.observations?.find(item=>item.ref===name);
            const point=event.outcome.outputRefs.find(item=>item.ref===name);
            if(!row||!point||row.providerRef!==ref||row.source!=='host_observed'||point.source!==row.source||
                point.kind!=='output'||point.providerRef!==undefined&&point.providerRef!==ref||
                row.provenance?.kind!=='host_transport'||row.provenance.sourceId!==event.outcome.attemptId||
                row.provenance.exit||row.provenance.processFinality||row.completeness!=='complete'||row.summary||row.native||
                row.artifact||row.reportedContext||row.captureState)return;
            return row.value;
          }
          // The diagnostic may be omitted by bounded capture. In that case the
          // canonical process pointer is the fallback diagnostic, not proof
          // of acquisition. Required structured diagnostics still have to
          // validate; a tagged disposition cannot repair a contradictory body.
          const diagnosticPointer=event.outcome.outputRefs.find(item=>item.ref===native.ref);
          const diagnosticBody=event.observations?.find(item=>item.ref===native.ref);
          if(!diagnosticPointer||!diagnosticBody)return;
          if(native.ref===value.processRef){
            if(!['PERMISSION_DENIED','PROVIDER_START_FAILED','CANCELLED','DEADLINE_EXCEEDED'].includes(native.code))return;
          }else{
            const diagnosticProof=legacyAcpControllerEvidence(event,diagnosticPointer,diagnosticBody);
            if(!['diagnostic_setup','diagnostic_binding_limit','diagnostic_stderr'].includes(diagnosticProof??''))return;
          }
          let retired=false;
          for(const method of ['resume','load']){
            const name='acp-controller-continuity-'+method;
            if(!event.observations?.some(item=>item.providerRef===name))continue;
            const data=phaseBody(name);
            if(!data||typeof data!=='object'||Array.isArray(data)||!('method' in data)||data.method!==method||
                !('reason' in data)||!('isolation' in data))return;
            if(data.reason==='method_unavailable'&&data.isolation==='method_not_run'&&Object.keys(data).length===3)continue;
            if(retired)return;
            if(data.reason==='session_missing'&&data.isolation==='session_inactive'&&Object.keys(data).length===3 ||
                data.reason==='restored_configuration_unavailable'&&typeof data.isolation==='string'&&['close_confirmed','session_inactive'].includes(data.isolation)&&
                Object.keys(data).length===4&&'cause' in data&&typeof data.cause==='string'&&['native_selector_missing','native_option_unavailable','native_mode_unavailable','legacy_mode_readback_unavailable'].includes(data.cause)) retired=true;
            else return;
          }
          if(value.targetRelation==='same'&&retired || Boolean(value.priorRetired)!==(retired||value.targetRelation==='same'))return;
          const phase=phaseBody('acp-setup-phase');
          if(value.phase==='acquired_released'&&value.acquiredReleased&&!event.observations?.some(item=>item.providerRef==='acp-setup-phase'))return 'setup_disposition';
          if(value.phase==='new_refused'&&!value.acquiredReleased&&retired&&phase&&typeof phase==='object'&&
              'phase' in phase&&phase.phase==='new_rejected'&&'rpcCode' in phase&&
              (phase.rpcCode===-32000&&Object.keys(phase).length===2 ||
               methodRefusalWitness(phase)!==undefined))return 'setup_disposition';
          return;
        }
        // The current close witness supplements, never overrules, native
        // phase evidence. An acquired/released B cannot also have been
        // rejected by new. If B was not acquired, the old scoped evidence
        // must independently establish A retired and that new was refused.
        if (value.acquiredReleased) {
          if (event.observations?.some(item=>item.providerRef==='acp-setup-phase')) return;
        } else if (legacyAcpControllerEvidence({...event,controllerStop:true,late:undefined,
            outcome:{...event.outcome,terminal:'failed',diagnostics:[native]}})!=='retired') return;
        return 'setup_disposition';
      }
      if ('method' in value && Object.keys(value).length === 3 && 'reason' in value &&
          'isolation' in value && value.isolation === 'not_established' &&
          alias === 'acp-controller-continuity-' + value.method &&
          event.outcome.diagnostics.some(item => item.ref === pointer.ref &&
            (item.code === 'PERMISSION_DENIED' && (value.method === 'resume' || value.method === 'load') && value.reason === 'authorization_required' ||
             item.code === 'CONTROLLER_RESTORE_UNCONFIRMED' && value.method === 'restore' && value.reason === 'restore_method_unavailable')))
        return 'delivery_refusal';
      // Earlier in-process SDK contracts can return a distinct cancellation
      // RequestError instead of the local setupInterrupted identity. Its
      // bounded host diagnostic may complete the same negative receipt, not
      // assert a release or confer native ownership.
      if (alias === 'acp-error' && Object.keys(value).length === 2 &&
          'message' in value && typeof value.message === 'string' &&
          value.message.isWellFormed() && Buffer.byteLength(value.message) <= 4096 &&
          'code' in value && value.code === -32800 &&
          event.outcome.diagnostics.some(item =>
            item.code === 'CONTROLLER_RESTORE_UNCONFIRMED' && item.ref === pointer.ref))
        return 'diagnostic_setup';
      if (alias === 'acp-setup-phase' && Object.keys(value).length === 1 &&
          'phase' in value && value.phase === 'before_acquisition') return 'diagnostic_setup';
      if ('method' in value && (value.method === 'resume' || value.method === 'load') &&
          alias === 'acp-controller-continuity-' + value.method && Object.keys(value).length === 3 &&
          'reason' in value && typeof value.reason==='string' && ['restore_interrupted','restore_reply_unavailable','invalid_restoration_response','restoration_rejected'].includes(value.reason) &&
          (value.reason==='restore_interrupted' || native?.code==='CONTROLLER_RESTORE_UNCONFIRMED' && native.ref===pointer.ref) &&
          'isolation' in value && value.isolation === 'not_established') return 'diagnostic_setup';
    }
    return isSetupStderr(event, pointer, body) ? 'diagnostic_stderr' : undefined;
  }
  // The earlier single-code classifier must not reinterpret a current, fully
  // witnessed retirement as a disputed legacy replacement merely because the
  // local interruption precedes the native denial in the same receipt.
  if (event.outcome.diagnostics.length===2 &&
      (event.controllerSetupReleased || event.controllerPriorRetired) && event.outcome.outputRefs.some(pointer=>{
        const body=event.observations?.find(item=>item.ref===pointer.ref && item.providerRef==='acp-setup-disposition');
        return body && legacyAcpControllerEvidence(event,pointer,body)==='setup_disposition';
      })) return;
  const [diagnostic] = event.outcome.diagnostics;
  const cancelled = event.outcome.terminal === 'cancelled' && diagnostic?.code === 'CANCELLED';
  const lateStop = event.late && cancelled;
  if ((!event.controllerStop && !lateStop) || event.late && !lateStop || event.statusLookup ||
      event.controllerUntransferredFrom || event.controllerRestoreUnresolvedFrom ||
      event.controllerRecoveryBinding !== undefined || event.controllerSetupReleased ||
      event.dispatchCertainty !== 'not_sent' || event.outcome.effect !== 'none' ||
      event.outcome.diagnostics.some(item => item.code === 'CONTROLLER_RESTORE_UNCONFIRMED')) return;
  const bodies = event.observations ?? [];
  const pointers = new Map(event.outcome.outputRefs.map(pointer => [pointer.ref, pointer]));
  if (pointers.size !== event.outcome.outputRefs.length || new Set(bodies.map(body => body.ref)).size !== bodies.length) return;
  const attemptId = event.outcome.attemptId;
  /** @param {string} providerRef @param {Outcome['outputRefs'][number]|undefined} pointer */
  function names(providerRef, pointer) {
    return pointer && pointer.ref === providerEvidenceRef(event.operationId, attemptId, providerRef) &&
      (pointer.providerRef === undefined || pointer.providerRef === providerRef);
  }
  /** @param {typeof bodies[number]} body @param {'host_observed'|'provider_reported'} source */
  function scopedBody(body, source) {
    return body.source === source && body.provenance?.sourceId === attemptId &&
      !body.provenance.exit && !body.artifact && !body.summary && !body.native && !body.reportedContext && !body.captureState &&
      body.providerRef !== undefined && body.ref === providerEvidenceRef(event.operationId, attemptId, body.providerRef);
  }
  /** @param {typeof bodies[number]} body @param {'host_observed'|'provider_reported'} source */
  function correlated(body, source) {
    const pointer = pointers.get(body.ref);
    return scopedBody(body, source) && (pointer?.providerRef === undefined || pointer.providerRef === body.providerRef) &&
      pointer?.source === source && pointer.kind === 'output';
  }
  let retired = false;
  let peerCancelled = false;
  const peerCancellationClaim = !event.late && cancelled && event.outcome.diagnostics.length === 1 &&
    ['resume','load'].some(method => diagnostic.ref === providerEvidenceRef(event.operationId, attemptId, 'acp-controller-continuity-' + method));
  let conflictingContinuity = ['acp-controller-continuity-resume', 'acp-controller-continuity-load'].some(providerRef => {
    const pointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, providerRef));
    return pointer !== undefined && (!names(providerRef, pointer) || pointer.source !== 'host_observed' || pointer.kind !== 'output' ||
      !bodies.some(body => body.ref === pointer.ref && body.providerRef === providerRef));
  });
  const methods = new Set();
  for (const body of bodies.filter(item => item.providerRef?.startsWith('acp-controller-continuity-'))) {
    const value = body.value;
    if (!correlated(body, 'host_observed') || body.provenance?.kind !== 'host_transport' || body.completeness !== 'complete' ||
        !value || typeof value !== 'object' || Array.isArray(value) ||
        !('method' in value) || !('reason' in value) || !('isolation' in value) ||
        (value.method !== 'resume' && value.method !== 'load') ||
        body.providerRef !== 'acp-controller-continuity-' + value.method || methods.has(value.method) || retired || peerCancelled) {
      conflictingContinuity = true;
      break;
    }
    methods.add(value.method);
    const fields = Object.keys(value).length;
    const absence = fields === 3 && value.reason === 'session_missing' && value.isolation === 'session_inactive';
    const abandoned = fields === 4 && value.reason === 'restored_configuration_unavailable' &&
      (value.isolation === 'close_confirmed' || value.isolation === 'session_inactive') &&
      'cause' in value && typeof value.cause === 'string' &&
      ['native_selector_missing', 'native_option_unavailable', 'native_mode_unavailable',
        'legacy_mode_readback_unavailable'].includes(value.cause);
    if (absence || abandoned) retired = true;
    else if (peerCancellationClaim && body.ref === diagnostic.ref &&
        restoreCancellationWitness(body.providerRef,value)!==undefined) peerCancelled = true;
    else if (fields !== 3 || value.reason !== 'method_unavailable' || value.isolation !== 'method_not_run') {
      conflictingContinuity = true;
      break;
    }
  }
  const priorRetired = retired || event.controllerPriorRetired || event.controllerRestoreResolvedFrom !== undefined;
  /** @param {string} alias */
  const canonical = alias => providerEvidenceRef(event.operationId, attemptId, alias);
  /** @param {string} alias */
  const claims = alias => {
    const ref = canonical(alias);
    return pointers.has(ref) || bodies.some(body => body.ref === ref || body.providerRef === alias);
  };
  const phaseAlias = 'acp-setup-phase';
  const phaseRef = canonical(phaseAlias);
  const phases = bodies.filter(body => body.ref === phaseRef || body.providerRef === phaseAlias);
  const [phase] = phases;
  const phaseValue = phases.length === 1 && phase.providerRef === phaseAlias && correlated(phase, 'host_observed') &&
    phase.provenance?.kind === 'host_transport' && phase.completeness === 'complete' &&
    phase.value && typeof phase.value === 'object' ? phase.value : undefined;
  const earlyPhase = phaseValue && 'phase' in phaseValue && Object.keys(phaseValue).length === 1 &&
    phaseValue.phase === 'before_acquisition';
  const replacementScope = phaseValue && 'phase' in phaseValue && phaseValue.phase === 'before_acquisition' &&
    'scope' in phaseValue && Object.keys(phaseValue).length === 2 ? phaseValue.scope : undefined;
  const replacementPhase = replacementScope === 'replacement' || replacementScope === 'replacement_same_process';
  const methodRefusal = methodRefusalWitness(phaseValue);
  const rejection = phaseValue && 'phase' in phaseValue && 'rpcCode' in phaseValue &&
    (Object.keys(phaseValue).length === 2 && phaseValue.rpcCode!==-32601 || methodRefusal!==undefined) && phaseValue.phase === 'new_rejected' ? phaseValue.rpcCode : undefined;
  if (claims(phaseAlias) && !earlyPhase && !replacementPhase && rejection !== -32000 && rejection !== -32603 && rejection !== -32800 && rejection!==-32601)
    return 'disputed_setup';
  if (replacementPhase && (!retired || conflictingContinuity || !event.controllerPriorRetired || !event.controllerRestoreResolvedFrom))
    return 'disputed_setup';
  if (replacementScope === 'replacement_same_process' && claims('acp-process-before-fallback')) return 'disputed_setup';
  if (replacementScope === 'replacement') {
    // This marker is emitted *inside the replacement process*. It cannot
    // describe A, and the old unscoped marker cannot stand in for it. The
    // predecessor process pointer corroborates handoff to a new process.
    const ref = canonical('acp-process-before-fallback');
    const oldProcess = bodies.find(item => item.ref === ref);
    const oldPointer = pointers.get(ref);
    const result = oldProcess?.value;
    const exited = result && typeof result === 'object' && !Array.isArray(result) &&
      'reason' in result && (result.reason === 'exited' || result.reason === 'cancelled') &&
      'signal' in result && 'exitCode' in result && (result.signal === null ? Number.isSafeInteger(result.exitCode) &&
      oldProcess?.provenance?.exit?.code === result.exitCode : result.exitCode === null &&
      typeof result.signal === 'string' && !oldProcess?.provenance?.exit);
    if (!exited || !oldProcess || oldProcess.providerRef !== 'acp-process-before-fallback' || !names(oldProcess.providerRef, oldPointer) ||
        oldPointer?.source !== 'host_observed' || oldProcess.source !== oldPointer.source ||
        oldPointer.kind !== (oldProcess.provenance?.exit?.kind === 'agent_exit' ? 'agent_exit' : 'output') ||
        oldProcess.provenance?.sourceId !== attemptId || oldProcess.provenance.kind !== 'host_transport' ||
        oldProcess.completeness !== 'complete' || oldProcess.artifact || oldProcess.captureState || oldProcess.summary ||
        oldProcess.native || oldProcess.reportedContext) return 'disputed_setup';
  }
  const beforeAcquisition = replacementPhase || earlyPhase && !conflictingContinuity && methods.size === 0 && !priorRetired;
  // Only for validating already recorded relations. Earlier readers could
  // prove A retired without understanding these newer restrictions on B.
  const recordedRetirement = projection === 'recorded_retirement' && retired && !conflictingContinuity &&
    !event.late && !event.controllerPriorRetired && !claims(phaseAlias) && !claims('acp-error');
  const authorizationRejected = !conflictingContinuity && rejection === -32000;

  // Older catches could record the same observation during initialize and
  // after acquisition. Transport errors change provenance when the channel
  // closes. The diagnostic message and process exit cannot identify the phase.
  const denied = event.outcome.terminal === 'failed' && diagnostic?.code === 'PERMISSION_DENIED';
  const startFailed = event.outcome.terminal === 'failed' && diagnostic?.code === 'PROVIDER_START_FAILED';
  const protocolFailed = event.outcome.terminal === 'failed' && diagnostic?.code === 'PROTOCOL_ERROR';
  const reports = bodies.filter(body => body.source === 'provider_reported');
  const errors = bodies.filter(body => body.providerRef === 'acp-error');
  const stderr = reports.filter(body => body.providerRef === 'acp-stderr');
  const [error] = errors;
  const [log] = stderr;
  const value = error?.value;
  const errorPointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, 'acp-error'));
  const logPointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, 'acp-stderr'));
  const diagnosticIsStderr = names('acp-stderr', logPointer) && logPointer?.source === 'provider_reported' &&
    logPointer.kind === 'output' && logPointer.ref === diagnostic?.ref;
  const validStderr = logPointer && stderr.length === 1 && isSetupStderr(event, logPointer, log);

  // Older writers already distinguished a peer-cancelled restore from a
  // local Stop. Only the diagnostic's complete attempt-scoped restore
  // observation identifies this case, not the primary CANCELLED code, a
  // process exit, or a stderr message. Core binds it to the eligible
  // predecessor and never upgrades the restriction to ordinary reuse.
  if (peerCancellationClaim) {
    // Validation-only projection: these earlier writers did not recognize
    // this restriction when they saved relations for a subsequent attempt.
    if (projection === 'recorded_retirement') return;
    if (!peerCancelled || conflictingContinuity || priorRetired || claims(phaseAlias) || claims('acp-error') ||
        claims('acp-process-before-fallback') || claims('acp-setting-failure-new') ||
        bodies.some(body => body.source !== 'host_observed' && !(validStderr && body === log)))
      return 'disputed_setup';
    return 'unconfirmed_restore';
  }

  // These older setup failures did not persist the disposition of a native
  // session. Only use the diagnostic's scoped pointer, not its text or code
  // alone. A limit on a response is not evidence that the peer never acted.
  const settingClaim = claims('acp-setting-failure-new');
  if (settingClaim && (earlyPhase || replacementPhase || rejection !== undefined || diagnostic?.code !== 'CAPABILITY_UNAVAILABLE'))
    return 'disputed_setup';
  const alias = diagnostic?.code === 'RESOURCE_LIMIT' ? 'acp-receive-limit' :
    diagnostic?.code === 'CAPABILITY_UNAVAILABLE' ? 'acp-setting-failure-new' : undefined;
  if (alias && event.outcome.terminal === 'failed' && event.outcome.diagnostics.length === 1) {
    const ref = providerEvidenceRef(event.operationId, attemptId, alias);
    const witness = pointers.get(ref);
    if (diagnostic.ref === ref || claims(alias)) {
      if (diagnostic.ref !== ref) return 'disputed_setup';
      // R10–R12 recorded configuration diagnostics via observe(), not
      // publish(): the primary diagnostic, rather than outputRefs, points to
      // the body. If an output pointer exists it must agree independently.
      const row = bodies.find(item => item.ref === ref);
      const data = row?.value;
      if (conflictingContinuity || !row || !scopedBody(row, 'host_observed') || row.providerRef !== alias ||
          (witness || alias === 'acp-receive-limit') && !correlated(row, 'host_observed') ||
          row.provenance?.kind !== 'host_transport' || row.completeness !== 'complete' ||
          !data || typeof data !== 'object' || Array.isArray(data) || !('phase' in data)) return 'disputed_setup';
      if (alias === 'acp-setting-failure-new') {
        // The writer had a usable new ID here, but the earlier journal
        // attests neither to its address nor to its subsequent release.
        if (data.phase !== 'new' || !('profileId' in data) || typeof data.profileId !== 'string' ||
            !('cause' in data) || typeof data.cause !== 'string' || !('feature' in data) || typeof data.feature !== 'string')
          return 'disputed_setup';
        return recordedRetirement ? 'retired' : 'ambiguous_replacement';
      }
      if (data.phase !== 'exchange' || Object.keys(data).length !== 3 ||
          !('reason' in data) || data.reason !== 'incoming_message_limit' ||
          !('limitBytes' in data) || typeof data.limitBytes !== 'number' ||
          !Number.isSafeInteger(data.limitBytes) || data.limitBytes < 1 || authorizationRejected) return 'disputed_setup';
      if (beforeAcquisition || recordedRetirement) return retired ? 'retired' : undefined;
      return priorRetired ? 'ambiguous_replacement' : 'ambiguous_setup';
    }
  }

  // The current writer distinguishes the configured peer's assertion from
  // a generic rejected RPC. What happened to the predecessor is independent.
  // Never reinterpret historical first-new records by adding this assertion.
  if(methodRefusal==='current'){
    if(conflictingContinuity || error && (!correlated(error,'provider_reported') ||
        !value || typeof value!=='object' || !('code' in value) || value.code!==-32601) ||
        log && !validStderr || reports.some(body=>body!==error && body!==log))return 'disputed_setup';
    return retired?'retired':undefined;
  }
  if(methodRefusal==='historical'&&!conflictingContinuity&&retired)return 'retired';

  // A correlated internal/cancellation reply to new does not prove that the
  // requested resource was never created, even if an optional body is lost.
  if (rejection === -32603 || rejection === -32800) return 'ambiguous_replacement';
  if (authorizationRejected && !denied) return 'disputed_setup';

  // An unusable new result and a protocol mismatch at initialize could both
  // have only local process evidence. An addressed Stop's late receipt can
  // have that same gap. Core must correlate the late report to the Stop.
  if ((protocolFailed || lateStop) && event.outcome.diagnostics.length === 1 && !errorPointer &&
      reports.every(item => item === log)) {
    const processPointer = pointers.get(providerEvidenceRef(event.operationId, attemptId, 'acp-process'));
    if (names('acp-process', processPointer) && processPointer?.source === 'host_observed' &&
        (processPointer.kind === 'output' || processPointer.kind === 'agent_exit') &&
        (processPointer.ref === diagnostic?.ref || diagnosticIsStderr)) {
      const process = bodies.find(item => item.ref === processPointer.ref);
      if (!process || diagnosticIsStderr && !validStderr) return 'disputed_setup';
      if (conflictingContinuity || process.providerRef !== 'acp-process' ||
          process.source !== 'host_observed' || process.provenance?.kind !== 'host_transport' ||
          process.provenance.sourceId !== attemptId ||
          processPointer.kind !== (process.provenance.exit?.kind === 'agent_exit' ? 'agent_exit' : 'output') ||
          process.completeness !== 'complete' || process.artifact || process.summary || process.native || process.reportedContext ||
          process.captureState) return 'disputed_setup';
      if (!beforeAcquisition && lateStop && (!confirmsLocalProcessFinality(event, processPointer, process) ||
          !process.value || typeof process.value !== 'object' ||
          !('teardown' in process.value) || process.value.teardown !== 'cancellation_deadline')) return;
      if (beforeAcquisition || recordedRetirement && protocolFailed) return retired ? 'retired' : undefined;
      return lateStop || priorRetired ? 'ambiguous_replacement' : 'ambiguous_setup';
    }
  }
  if ((lateStop || protocolFailed) && claims('acp-process') && (priorRetired || beforeAcquisition)) return 'disputed_setup';
  if (lateStop) return;
  if ((cancelled || denied || startFailed) && event.outcome.diagnostics.length === 1 &&
      names('acp-error', errorPointer) && errorPointer?.kind === 'output' &&
      ['host_observed', 'provider_reported'].includes(errorPointer.source) &&
      (diagnostic?.ref === errorPointer.ref || diagnosticIsStderr)) {
    const source = errorPointer.source === 'host_observed' ? 'host_observed' : 'provider_reported';
    if (conflictingContinuity || errors.length !== 1 || !correlated(error, source) ||
        error.provenance?.kind !== (source === 'host_observed' ? 'host_transport' : 'provider_report') ||
        error.completeness === 'unavailable' ||
        !(value && typeof value === 'object' && !Array.isArray(value) &&
          'message' in value && typeof value.message === 'string' && 'code' in value) ||
        stderr.length > 0 && !validStderr || reports.some(body => body !== error && body !== log) ||
        diagnosticIsStderr && !validStderr) return 'disputed_setup';

    const code = value.code;
    const matchesCode = denied ? code === -32000 : cancelled ? code === -32800 :
      code === -32603 || source === 'host_observed' && code === null;
    if (!matchesCode && !(beforeAcquisition && startFailed && Number.isSafeInteger(code) && code !== -32000 && code !== -32800))
      return 'disputed_setup';
    // R13 put the authorization phase in the error body.
    const earlyDenial = Object.keys(value).length === 3 && 'phase' in value && value.phase === 'before_acquisition';
    if (denied && (earlyDenial && source === 'provider_reported' || authorizationRejected && Object.keys(value).length === 2))
      return retired ? 'retired' : undefined;
    if (Object.keys(value).length !== 2) return 'disputed_setup';
    if (beforeAcquisition) return retired ? 'retired' : undefined;
    return priorRetired ? 'ambiguous_replacement' : 'ambiguous_setup';
  }
  // A new writer may have no optional RPC error body. Its complete
  // correlated phase is the diagnostic source in that case, rather than a
  // local process exit. Do not repair a disputed, partial or older record.
  if(authorizationRejected && denied && !claims('acp-error') &&
      (diagnostic.ref===phaseRef || diagnosticIsStderr && validStderr) &&
      reports.every(body=>body===log && validStderr))
    return retired?'retired':undefined;
  if (authorizationRejected || (beforeAcquisition || priorRetired) && (startFailed || cancelled || denied) && claims('acp-error'))
    return 'disputed_setup';
  return retired && !conflictingContinuity ? 'retired' : undefined;
}

// Keep the historical entry point used by standalone snapshot diagnostics.
export {legacyAcpControllerEvidence as legacyAcpControllerRetirement};

/** A new refusal can follow a method-not-run assertion, but it does not
 * resolve a different acquisition/release claim. Inspect exact canonical
 * continuity records, including any pointer whose body did not survive.
 * @param {Parameters<LegacyControllerEvidenceReader>[0]} event */
function authRefusalDrift(event){
  const aliases=['acp-controller-continuity-resume','acp-controller-continuity-load',
    'acp-recovery-disposition','acp-setup-disposition','acp-setup-binding-limit',
    'acp-setting-failure-new','acp-setting-failure-restored','acp-process-before-fallback'];
  for(const alias of aliases){
    const ref=providerEvidenceRef(event.operationId,event.outcome.attemptId,alias);
    const bodies=event.observations?.filter(body=>body.ref===ref||body.providerRef===alias)??[];
    const pointers=event.outcome.outputRefs.filter(point=>point.ref===ref||point.providerRef===alias);
    if(!bodies.length&&!pointers.length)continue;
    const method=alias==='acp-controller-continuity-resume'?'resume':alias==='acp-controller-continuity-load'?'load':undefined;
    const [body]=bodies,[point]=pointers;
    if(!method||bodies.length!==1||pointers.length!==1||!body||!point||body.ref!==ref||body.providerRef!==alias||
        point.ref!==ref||point.providerRef!==undefined&&point.providerRef!==alias||point.kind!=='output'||
        point.source!=='host_observed'||body.source!==point.source||body.provenance?.kind!=='host_transport'||
        body.provenance.sourceId!==event.outcome.attemptId||body.completeness!=='complete'||body.artifact||
        body.captureState||body.summary||body.native||body.reportedContext||body.provenance.exit||body.provenance.processFinality||
        !body.value||typeof body.value!=='object'||Array.isArray(body.value)||Object.keys(body.value).length!==3||
        !('method' in body.value)||body.value.method!==method||!('reason' in body.value)||body.value.reason!=='method_unavailable'||
        !('isolation' in body.value)||body.value.isolation!=='method_not_run')return false;
  }
  return true;
}

/**
 * The current writer records the same protocol assertion for first and
 * replacement acquisition. Older writers only used it to classify a new
 * request following a separately witnessed retirement. Preserve that
 * historical interpretation without assigning an address or release to B.
 * @param {unknown} data @returns {'current'|'historical'|undefined}
 */
function methodRefusalWitness(data) {
  if (!data || typeof data!=='object' || Array.isArray(data) || !('phase' in data) || data.phase!=='new_rejected' ||
      !('rpcCode' in data) || data.rpcCode!==-32601 || !('method' in data) || data.method!=='session/new')return;
  const fields=Object.keys(data).length;
  if(fields===4 && 'assertion' in data && data.assertion==='method_not_run')return 'current';
  if(fields===3)return 'historical';
}

/** Current cancellation evidence explicitly records a continuing attachment
 * obligation. Historical cancellation receipts remain readable, but the
 * pending-receipt fence is only assigned from a current writer's assertion.
 * @param {string|undefined} alias @param {unknown} data
 * @returns {'current'|'historical'|undefined}
 */
function restoreCancellationWitness(alias,data){
  if(!data||typeof data!=='object'||Array.isArray(data)||!('method' in data)||
      (data.method!=='resume'&&data.method!=='load')||alias!=='acp-controller-continuity-'+data.method||
      !('reason' in data)||data.reason!=='cancelled'||!('isolation' in data)||data.isolation!=='not_established')return;
  const fields=Object.keys(data).length;
  if(fields===4&&'assertion' in data&&data.assertion==='attachment_unresolved')return 'current';
  if(fields===3)return 'historical';
}
