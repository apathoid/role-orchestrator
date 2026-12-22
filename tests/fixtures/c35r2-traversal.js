import assert from 'node:assert/strict';
import {setup,final} from './application.js';
import {request,outcome} from './core.js';
import {operationHistory} from '../../src/application/controller-context.js';
const note=id=>({findingId:id,subject:'fixture',claim:'Claim '+id,supports:[]});
const action=id=>({actionId:id,kind:'delegate',profileId:'primary',roleId:'fixture-worker',objective:id,expectedResult:'report',contextRefs:[],dependsOn:[]});
const bytes=value=>Buffer.byteLength(JSON.stringify(value));

// Actual coordinator, publication ACK and model-selected continuation.
// Baseline comparison retains the same workload and expected difference.
export async function publicationTraversal(localBinding=true){
  const entered=Promise.withResolvers(),allowForeign=Promise.withResolvers(),foreign=Promise.withResolvers(),release=Promise.withResolvers(),bPublished=Promise.withResolvers();
  let ready=0,published=0,turn=0,localPage,localNext,localOrdinary,initial,fullPage;
  const query={recordKind:'finding',direction:'oldest',limit:1};
  const metrics={loads:0,lists:0,commits:0,snapshotReadBytes:0,snapshotWriteBytes:0,acknowledged:0,invocations:0,requestBytes:0,responseBytes:0};
  const records=new Map();
  const store={async open(){},async close(){},async load(id){metrics.loads++;const s=records.get(id);if(s!==undefined){metrics.snapshotReadBytes+=Buffer.byteLength(s);return JSON.parse(s);}},
    async list(){metrics.lists++;return [...records.values()].map(s=>{metrics.snapshotReadBytes+=Buffer.byteLength(s);return JSON.parse(s);});},
    async commit(id,revision,next){metrics.commits++;const old=records.get(id);if((old===undefined?null:JSON.parse(old).revision)!==revision)return {kind:'conflict'};
      const s=JSON.stringify(next);metrics.snapshotWriteBytes+=Buffer.byteLength(s);records.set(id,s);return {kind:'committed'};}};
  const start=performance.now(),cpu=process.cpuUsage();
  const env=setup({store,maxInvocations:12,maxConcurrentInvocations:4,async respond(inv){
    metrics.invocations++;
    async function publish(ids){
      const result=await inv.publishFindings({findings:ids.map(note)});
      assert.deepEqual(result,{kind:'committed',refs:ids.map(id=>'finding:'+id)});
      metrics.acknowledged++;
    }
    function list(cursor,query){
      const page=inv.contextAccess.list(cursor,query);
      metrics.requestBytes+=bytes({cursor,query});metrics.responseBytes+=bytes(page);
      return page;
    }
    if(inv.kind==='delegate'){
      if(inv.actionId==='a'){await entered.promise;}
      else{
        if(++ready===2)entered.resolve();
        await allowForeign.promise;
        try{
          if(inv.actionId==='c')await bPublished.promise;
          await publish(['foreign-'+inv.actionId]);
          if(inv.actionId==='b')bPublished.resolve();
          assert.equal((await inv.contextAccess.fetch('finding:foreign-'+inv.actionId)).kind,'available');
          const other=inv.actionId==='b'?'c':'b';
          assert.equal((await inv.contextAccess.fetch('finding:foreign-'+other)).reason,'denied');
          const p=list(0,query);
          assert.deepEqual(p.items.map(x=>x.ref),['finding:foreign-'+inv.actionId]);
          if(localBinding)assert.match(p.cursor.viewKey,/^local:/);
        }finally{if(inv.actionId==='b')bPublished.resolve();if(++published===2)foreign.resolve();}
        await release.promise;
      }
      return {outcome:outcome(inv.attemptId),dispatchCertainty:'sent'};
    }
    if(++turn===1)return final(inv,{finalAssessment:undefined,additions:['a','b','c'].map(action),
      waitPolicy:{kind:'next_completion',targets:['a','b','c'].map(id=>({kind:'action',id}))}});
    if(turn===2){
      try{
        initial=list(0,query);
        assert.equal(initial.items.length,0);
        allowForeign.resolve();await foreign.promise;
        await publish(['own-1','own-2']);
        assert.equal((await inv.contextAccess.fetch('finding:foreign-b')).reason,'missing');
        localPage=list(0,query);localNext=list(localPage.nextCursor,query);
        localOrdinary=list();
        assert.equal(localPage.items[0].ref,'finding:own-1');
        assert.equal(localNext.items[0].ref,'finding:own-2');
        if(localBinding)assert.match(localPage.cursor.viewKey,/^local:/);
        await publish(['own-3']);
        assert.deepEqual(list(localPage.nextCursor,query),localNext);
        assert.deepEqual(list(initial.cursor,query),initial);
        assert.deepEqual(list(localOrdinary.cursor),localOrdinary);
        assert.equal((await inv.contextAccess.fetch('finding:own-3')).kind,'available');
        return final(inv,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{query,cursor:localPage.nextCursor}}});
      }finally{allowForeign.resolve();release.resolve();}
    }
    if(turn===3){
      const delivered=inv.context.find(i=>i.ref.startsWith('host:history-page:'))?.value;
      assert.ok(delivered);
      metrics.carried=delivered.kind;
      if(localBinding){
        assert.deepEqual(delivered,{kind:'unavailable',reason:'invalid_cursor'});
        assert.deepEqual(list(localOrdinary.cursor),{kind:'unavailable',reason:'invalid_cursor'});
      }else{
        assert.equal(delivered.kind,'available');
        assert.notDeepEqual(delivered,localNext,'RED: same cursor has different membership across invocations');
        assert.notDeepEqual(list(localOrdinary.cursor),localOrdinary);
      }
      const fresh=list(0,{...query,limit:32});
      fullPage=fresh;
      assert.equal(fresh.items.length,5);
      assert.equal(fresh.cursor.viewKey,undefined);
      assert.deepEqual(new Set(fresh.items.map(x=>x.ref)),new Set(['finding:foreign-b','finding:foreign-c','finding:own-1','finding:own-2','finding:own-3']));
      return final(inv);
    }
    return final(inv);
  }});
  try{
    const saved=await(await env.api.submit(request())).completion;
    assert.equal(saved.status,'finished',env.respondErrors.map(String).join('\n'));assert.deepEqual(env.respondErrors,[]);
    const expected=operationHistory(saved,fullPage.cursor.revision).filter(i=>i.kind==='finding').map(i=>i.ref);
    assert.deepEqual(fullPage.items.map(i=>i.ref),expected);
    assert.equal(metrics.acknowledged,5-1); // two Workers and two Controller calls
    assert.equal(metrics.invocations,6);
    return {...metrics,events:saved.events.length,elapsedMs:performance.now()-start,cpu:process.cpuUsage(cpu),heapUsed:process.memoryUsage().heapUsed,rss:process.memoryUsage().rss,fullRefs:expected};
  }finally{entered.resolve();allowForeign.resolve();foreign.resolve();release.resolve();bPublished.resolve();await env.api.close();}
}
