import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {withOwnedRun,root} from '../../scripts/owned-run.mjs';
import {catalogDirectory,projectCatalogList,bindCatalogDiscovery} from '../../src/application/catalog-projection.js';
import {decodeConfiguration,loadExtensions} from '../../src/main/index.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';

const long='a'.repeat(17000);
const profile=id=>({kind:'profile',value:{profileId:id,providerId:'fixture',model:'fake'}});
const role=id=>({kind:'role',value:{id,instructions:'Steer',preferredProfiles:['allowed']}});
const skill=id=>({kind:'skill',value:{id,description:'Metadata'}});
const tool=id=>({kind:'tool',value:{id,description:'Tool',effect:'read',resource:'fixture'}});
const bytes=x=>Buffer.byteLength(JSON.stringify(x));

for(const kind of ['profile','skill'])for(const mode of ['text','mcp']){
  test('C36R20 F06 CLI '+kind+' '+mode+' continues beyond an impossible entry',{timeout:30000},
    t=>withOwnedRun('C36R20-catalog',async (cwd,run)=>{
      const trace=join(cwd,'wire.jsonl'),file=join(cwd,'config.json');
      await writeFile(trace,'');
      const ids=kind==='profile'?[long,'z-last']:[long,...Array.from({length:420},(_,n)=>'middle-'+String(n).padStart(3,'0')+'-fixture-name-20'),'z-last'];
      const entry={provider:'fixture',model:'fake'};
      const config={schemaVersion:1,controllerProfile:'primary',
        profiles:{primary:entry,...kind==='profile'&&Object.fromEntries(ids.map(id=>[id,entry]))},
        providers:{fixture:{adapter:'acp',controllerIntent:'text',mcpBridge:mode==='mcp',
          launch:{command:process.execPath,args:[join(root,'tests/fixtures/c36r20-catalog-peer.js'),trace,mode,kind]}}},
        ...(kind==='skill'&&{plugins:[{id:'fixture-skills',module:join(root,'tests/fixtures/skills-plugin.js')}],
          skills:ids.map(id=>({id,source:'fixture-skills'}))}),
        resources:{maxInvocationsPerOperation:40},storage:{directory:'store'}};
      await writeFile(file,JSON.stringify(config));
      const decoded=await decodeConfiguration(JSON.stringify(config));
      assert.equal(decoded.kind,'accepted');
      const ext=await loadExtensions(decoded.value,{directory:cwd,clock:{now:Date.now},ids:{newId:()=> 'fixture'}});
      try{
        const registered=(await ext.catalog.list()).filter(e=>e.kind===kind);
        const identifier=e=>e.value.profileId??e.value.id;
        assert.equal(registered.length,kind==='profile'?3:422);
        const big=registered.find(e=>identifier(e)===long),tail=registered.find(e=>identifier(e)==='z-last');
        assert.equal(big.value.unavailable,kind==='skill'?'source_unavailable':undefined);
        assert.equal(tail.value.unavailable,undefined);
      }finally{await ext.close();}
      const outcome=run(process.execPath,[join(root,'src/main/cli.js'),'run','--config',file,'--format','json','measure'],
        {cwd,timeout:25000,maxBuffer:40*1024*1024});
      assert.equal(outcome.status,0,outcome.stderr);
      const wire=(await readFile(trace,'utf8')).trim().split('\n').map(JSON.parse);
      assert.equal(JSON.parse(outcome.stdout).assessment?.answer,'probe-done');
      const pages=mode==='mcp'?wire[0].pages:wire.filter(r=>r.type==='category').map(r=>r.page);
      const positive=mode==='mcp'?wire[0].positive:wire.at(-1).page;
      assert.equal(positive?.items?.[0]?.id,'z-last');
      if(mode==='mcp')assert.equal(wire[0].lookup,'catalog_list');
      else{
        const directory=wire[0].directory,members=directory[kind==='profile'?'profiles':'skills'];
        if(kind==='profile')assert.deepEqual(members,['primary','z-last']);
        const key=kind==='profile'?'profiles':'skills';
        assert.equal(directory.omitted?.[key],(kind==='profile'?3:421)-members.length);
      }
      assert.equal(pages[0].kind,'available',JSON.stringify(pages[0]));
      assert.equal(pages[0].oversized,1);
      const total=kind==='profile'?3:422;
      let seen=0;
      const all=[];
      for(const page of pages){
        assert.ok(page.bytes<=(mode==='mcp'?16384:8192));
        assert.equal(page.total,total);
        assert.equal(page.represented,page.items.length);
        seen+=page.represented;
        assert.equal(page.omitted,total-seen);
        assert.equal(page.nextCursor?.index,seen===total?undefined:seen);
        all.push(...page.items);
      }
      assert.equal(seen,total);
      assert.deepEqual(all[0],{kind:'oversized',entryKind:kind,index:0,bytes:all[0].bytes});
      assert.ok(all[0].bytes>16384);
      assert.equal(all.slice(1).at(-1).id,'z-last');
      assert(!JSON.stringify(wire).includes(long));
      t.diagnostic('CATALOG '+JSON.stringify({kind,mode,total,first:pages[0].items[0],pages:pages.map(({bytes,represented,omitted,oversized,nextCursor})=>({bytes,represented,omitted,oversized,nextIndex:nextCursor?.index})),typed:positive.items[0].id,compact:mode==='text'?{profiles:wire[0].directory.profiles?.length,skills:wire[0].directory.skills?.length,omitted:wire[0].directory.omitted}:undefined}));
    }));
}

for(const [kind,make] of [['profile',profile],['skill',skill],['tool',tool],['role',role]]){
  test('C36R20 F06 ordinal, bounds, and canonical suffix / '+kind,()=>{
    const entries=[make(long),make('z-last'),profile('allowed')];
    const query={categories:[kind],limit:1};
    const first=projectCatalogList(entries,query,{maxBytes:8192});
    const ordinal=first.items?.[0];
    assert.equal(first.kind,'available');
    assert.equal(first.oversized,1);
    assert.deepEqual(ordinal,{kind:'oversized',entryKind:kind,index:0,bytes:ordinal.bytes,
      ...(kind==='role'&&{pairsQuery:{categories:['role'],detail:'pairs'}})});
    assert.equal(first.nextCursor.index,1);
    assert.deepEqual(projectCatalogList(entries,query,{maxBytes:bytes(first)}),first);
    const smaller=projectCatalogList(entries,query,{maxBytes:bytes(first)-1});
    if(kind==='role'){
      assert.ok(bytes(smaller)<=bytes(first)-1);
      assert.equal(smaller.items[0].index,0); // bare ordinal when optional pair guidance no longer fits
      assert.equal(smaller.items[0].pairsQuery,undefined);
    }else assert.deepEqual(smaller,{kind:'unavailable',reason:'budget'});
    assert.deepEqual(projectCatalogList(entries,{...query,cursor:first.nextCursor,detail:'full'}),
      {kind:'unavailable',reason:'invalid_cursor'});
    assert.deepEqual(projectCatalogList([...entries,make('y-new')],{...query,cursor:first.nextCursor}),
      {kind:'unavailable',reason:'invalid_cursor'});
    const next=projectCatalogList(entries,{...query,cursor:first.nextCursor});
    assert.equal(next.items[0].id,kind==='profile'?'allowed':'z-last');
    if(kind==='role'){
      const pairPage=projectCatalogList(entries,ordinal.pairsQuery,{maxBytes:8192});
      assert.equal(pairPage.items[0].kind,'oversized');
      assert.deepEqual(pairPage.items[1],{kind:'pair',roleId:'z-last',profileId:'allowed'});
    }
  });
}

test('C36R20 F06 compact fallback tests later IDs against the same budget with honest omissions',()=>{
  const all=[...['profile','skill','tool'].flatMap((kind,n)=>{
    const make=[profile,skill,tool][n];
    return [make('a'.repeat(17000)),make('b'.repeat(17000)),make('z-last')];
  }),profile('allowed')];
  const directory=catalogDirectory(all,8192);
  assert.deepEqual(directory,{kind:'available',roles:[],profiles:['allowed','z-last'],skills:['z-last'],tools:['z-last'],
    omitted:{profiles:2,skills:2,tools:2}});
  assert.ok(bytes(directory)<=8192);
});

test('C36R20 F06 ordinal is not authorization and current scope invalidates cursor',async()=>{
  let visible=true;
  const entries=[profile(long),profile('z-last')];
  const bridge=await startMcpBridge({kind:'controller',signal:new AbortController().signal,
    catalogDiscovery:bindCatalogDiscovery(()=>entries.filter(e=>visible||e.value.profileId!=='z-last'),()=>true)});
  let seq=0;
  async function call(args){
    const res=await fetch(bridge.url,{method:'POST',headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
      body:JSON.stringify({jsonrpc:'2.0',id:++seq,method:'tools/call',params:{name:bridge.catalogToolName,arguments:args}})});
    assert.equal(res.status,200);
    return JSON.parse((await res.json()).result.content[0].text);
  }
  try{
    const query={categories:['profile'],limit:1};
    const first=await call(query);
    assert.equal(first.items[0].index,0);
    assert.equal(first.nextCursor.index,1);
    assert.equal((await call({...query,cursor:first.nextCursor})).items[0].id,'z-last');
    visible=false;
    assert.deepEqual(await call({...query,cursor:first.nextCursor}),{kind:'unavailable',reason:'invalid_cursor'});
    const remaining=await call(query);
    assert.equal(remaining.total,1);
    assert.equal(remaining.nextCursor,undefined);
    assert(!JSON.stringify(remaining).includes('z-last'));
    assert.equal((await call({ids:[{kind:'profile',id:'z-last'}]})).unknown[0].status,'unknown');
    assert.equal((await call({ids:[{kind:'profile',index:0}]})).kind,'rejected');
  }finally{bridge.close();}
});


test('C36R20 F06 exact incremental compact packing agrees with serialized envelope accounting',()=>{
  const keys=['a	'.repeat(100),'b\"'.repeat(30),'c🪙'.repeat(15),'d\\'.repeat(10),'e','f','g','h','i','j','k','l','z-last'];
  const all=[...keys.map(profile),...keys.map(skill),...keys.map(tool)];
  // Slow, independent reference: serialize the actual tentative wire
  // projection, not the internal zero counters (R21 exact-envelope rule).
  function projected({omitted,...body}){
    const remaining=Object.fromEntries(Object.entries(omitted).filter(([,n])=>n));
    return Object.keys(remaining).length?{...body,omitted:remaining}:body;
  }
  function expected(maxBytes){
    const sorted=keys.toSorted();
    const full={kind:'available',roles:[],profiles:sorted,skills:sorted,tools:sorted};
    if(bytes(full)<=maxBytes)return full;
    let packed={kind:'available',roles:[],profiles:[],skills:[],tools:[],
      omitted:{roles:0,profiles:sorted.length,skills:sorted.length,tools:sorted.length}};
    for(const category of ['profiles','skills','tools'])for(const id of sorted){
      const candidate={...packed,[category]:[...packed[category],id],
        omitted:{...packed.omitted,[category]:packed.omitted[category]-1}};
      if(bytes(projected(candidate))<=maxBytes)packed=candidate;
    }
    const final=projected(packed);
    return bytes(final)<=maxBytes?final:{kind:'unavailable',reason:'budget'};
  }
  for(const budget of [64,128,255,256,257,511,512,513,1023,1024,1025,2048,8192]){
    assert.deepEqual(catalogDirectory(all,budget),expected(budget));
  }
});

test('C36R20 F06 adjacent impossible Unicode/escape-heavy IDs page exactly once each',()=>{
  const keys=['a🪙'.repeat(4000),'b\"'.repeat(6000),'c','d','z-last'];
  for(const budget of [8192,16384]){
    const query={categories:['skill'],limit:64};
    const all=keys.map(skill);
    let cursor,seen=0;
    const delivered=[];
    do{
      const page=projectCatalogList(all,{...query,cursor},{maxBytes:budget});
      assert.equal(page.kind,'available');
      assert.ok(bytes(page)<=budget);
      seen+=page.items.length;
      assert.equal(page.omitted,keys.length-seen);
      cursor=page.nextCursor;
      assert.equal(cursor?.index,seen===keys.length?undefined:seen);
      delivered.push(...page.items);
    }while(cursor);
    assert.deepEqual(delivered.map(r=>r.id??r.index),[0,1,'c','d','z-last']);
    assert.equal(delivered.filter(e=>e.kind==='oversized').length,2);
  }
});
