import assert from 'node:assert/strict';
import test from 'node:test';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {final, setup} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';
import {controllerCatalogProjection, projectCatalogList} from '../../src/application/catalog-projection.js';

const bytes = value => Buffer.byteLength(JSON.stringify(value));
const profile = (profileId, extra = {}) => ({kind:'profile', value:{profileId,providerId:'fixture',model:'fake',...extra}});
const role = (id, preferredProfiles) => ({kind:'role', value:{id,instructions:'Work',preferredProfiles}});

// Count property reads at the two former multiplicative boundaries (entry scans
// and per-pair scans of the role's grant). No timing or host speed assumption.
for (const dense of [false, true]) for (const mode of ['typed', 'pairs', 'no-MCP']) {
  test('C36R17 F04 snapshot work: ' + (dense ? 'dense ' : 'sparse ') + mode, () => {
    const n = 48;
    const names = Array.from({length:n}, (_, i) => 'p' + String(i).padStart(3, '0'));
    let kinds = 0, grantIds = 0;
    const rows = [...names.map(id => profile(id)), ...names.map((p, i) => role('r' + i,
      new Proxy(dense ? [...names].reverse() : [p], {
        get(target, key, recv) {
          if (typeof key === 'string' && /^\d+$/.test(key)) grantIds++;
          return Reflect.get(target, key, recv);
        },
      })))].map(entry => new Proxy(entry, {
        get(target, key, recv) {if (key === 'kind') kinds++; return Reflect.get(target,key,recv);},
      }));
    const grants = dense ? n*n : n;
    if (mode === 'no-MCP') {
      const {directory} = controllerCatalogProjection(rows, {roleId:'r1', skillIds:[]});
      assert.equal(directory.kind,'available');
      assert.ok(bytes(directory) <= 8192);
      assert.deepEqual(directory.roles[0],{id:'r0',profiles:dense ? names : [names[0]]});
      assert.equal(directory.roles.length + (directory.omitted?.roles ?? 0), n);
    } else {
      const pairs = mode === 'pairs';
      const page = projectCatalogList(rows, pairs ? {categories:['role'],detail:'pairs',limit:1}
        : {ids:[{kind:'profile',id:names[0]}],limit:1});
      assert.equal(page.eligiblePairs, grants);
      assert.equal(page.total,pairs ? grants : 1);
      assert.equal(page.represented,1);
      assert.deepEqual(page.items[0],pairs ? {kind:'pair',roleId:'r0',profileId:names[0]}
        : {kind:'profile',id:names[0],providerId:'fixture',model:'fake'});
      assert.ok(bytes(page) <= 16384);
    }
    assert.ok(kinds <= 24*rows.length + 6*grants, 'kind reads ' + kinds + ' for ' + grants + ' grants');
    assert.ok(grantIds <= 3*grants, 'grant element reads ' + grantIds + ' for ' + grants + ' grants');
  });
}

test('C36R17 F04: normalized catalog, typed refusals and currently visible grants agree in both directories', () => {
  const grants = ['q','q','offline','p',null,'broken','absent'];
  const listed = [null, profile('broken',{model:''}), profile('q',{model:''}), profile('q'),
    profile('p'),profile('offline',{unavailable:'not installed'}), profile('p',{unavailable:'duplicate'}),
    role('r',grants),role('r',['offline']),role('empty',undefined),role('malformed','p'),
    {kind:'role',value:{id:'q',preferredProfiles:['p']}}, {kind:'skill',value:{id:'q'}}];
  const query = {categories:['role'],detail:'pairs',limit:1};
  const page = projectCatalogList(listed, query);
  assert.deepEqual(page.counts,{profile:3,role:3,skill:1,tool:0});
  assert.equal(page.duplicates,2);
  assert.equal(page.excluded,4);
  assert.equal(page.eligiblePairs,2);
  assert.equal(page.total,2);
  assert.deepEqual(page.items,[{kind:'pair',roleId:'r',profileId:'p'}]);
  assert.deepEqual(projectCatalogList(listed,{...query,cursor:page.nextCursor}).items,
    [{kind:'pair',roleId:'r',profileId:'q'}]);
  const ids = [{kind:'profile',id:'broken'},{kind:'role',id:'q'},{kind:'profile',id:'absent'},
    {kind:'profile',id:'broken'},{kind:'profile',id:'offline'}];
  const typed = projectCatalogList(listed, {ids,detail:'full'});
  assert.deepEqual(typed.unknown,[{kind:'profile',id:'absent',status:'unknown'},
    {kind:'profile',id:'broken',status:'denied'},{kind:'role',id:'q',status:'denied'}]);
  assert.deepEqual(typed.items,[{kind:'profile',id:'offline',providerId:'fixture',model:'fake',unavailable:'not installed'}]);
  const prefs = {roleId:'r',skillIds:['q','q']};
  const expected = {kind:'available', roles:[{id:'r',profiles:['p','q']}], profiles:['p','q'],skills:['q'],tools:[]};
  assert.deepEqual(controllerCatalogProjection(listed,prefs),{directory:expected,preferences:{roleId:'r',skillIds:['q']}});
  // Mutate the same catalog and preserve pair count + entry IDs while replacing
  // a role's membership. Neither the old cursor nor old preference may survive.
  grants.splice(0,grants.length,'q');
  listed.find(e => e?.kind === 'role' && e.value.id === 'empty').value.preferredProfiles = ['p'];
  assert.deepEqual(projectCatalogList(listed,{...query,cursor:page.nextCursor}),{kind:'unavailable',reason:'invalid_cursor'});
  assert.equal(projectCatalogList(listed,query).eligiblePairs,2);
  grants.splice(0,grants.length,'offline');
  assert.deepEqual(controllerCatalogProjection(listed,prefs),
    {directory:{...expected, roles:[{id:'empty',profiles:['p']}]}, preferences:{roleId:undefined,skillIds:['q']}});
});

for (const dense of [false,true]) test('C36R17 F04 Application: matching bounded inline and real MCP results, ' +
  (dense ? 'dense' : 'sparse'), async () => {
  const n = 72;
  const ids = Array.from({length:n}, (_, i) => 'p' + String(i).padStart(3,'0') + 'x'.repeat(50));
  const records = [...ids.map(id => profile(id)), ...ids.map((p,i) => role('r'+i, dense ? ids : [p]))];
  const query = {ids:[{kind:'profile',id:ids[1]}],limit:1};
  const {api, invocations, respondErrors} = setup({profile:records[0].value,
    catalog:{async list(){return records;},async resolve(){}},
    authority:{reference:'fixture-authority',authorize(){return 'ALLOWED';},authorizeOperationManagement(){return 'ALLOWED';}},
    async respond(inv, number) {
      const directory = inv.context.find(item => item.ref === 'host:invocation-context').value.catalogDirectory;
      assert.ok(bytes(directory) <= 8192);
      if (number === 1) {
        assert.equal(directory.kind,'available');
        assert.ok(directory.roles.some(row => row.profiles.length > 0));
        assert.ok(directory.omitted);
        return final(inv,{finalAssessment:undefined,nextController:{continue:true,contextRequest:{catalog:query}}});
      }
      const inline = directory.selection;
      assert.deepEqual(inline.items,[{kind:'profile',id:ids[1],providerId:'fixture',model:'fake'}]);
      assert.equal(inline.eligiblePairs,dense ? n*n : n);
      assert.equal(inline.total,1);
      const bridge = await startMcpBridge({kind:'controller',catalogDiscovery:inv.catalogDiscovery,signal:inv.signal});
      try {
        const response = await fetch(bridge.url,{method:'POST',
          headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
          body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:bridge.catalogToolName,arguments:query}})});
        assert.equal(response.status,200);
        const wire = JSON.parse((await response.json()).result.content[0].text);
        assert.ok(bytes(wire) <= 16384);
        assert.deepEqual(wire,inline);
      } finally {bridge.close();}
      return final(inv);
    }});
  try {
    const state = await (await api.submit(request())).completion;
    assert.deepEqual(respondErrors,[]);
    assert.equal(state.status,'finished');
    assert.deepEqual(invocations.map(inv => inv.kind),['controller','controller']);
  } finally {await api.close();}
});
