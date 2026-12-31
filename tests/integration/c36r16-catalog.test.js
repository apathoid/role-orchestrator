import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv from 'ajv';
import {projectCatalogList} from '../../src/application/catalog-projection.js';
import {startMcpBridge} from '../../src/adapters/mcp-bridge.js';
import {createCatalog, decodeConfiguration} from '../../src/main/index.js';
import {setup, final} from '../fixtures/application.js';
import {request} from '../fixtures/core.js';

const eligible = Array.from({length:180}, (_, i) => 'engine-' + String(i).padStart(3, '0') + 'x'.repeat(90));
const unrelated = Array.from({length:12}, (_, i) => 'unrelated-' + i);
const query = {ids:[{kind:'role', id:'large'}], detail:'pairs'};
const bytes = value => Buffer.byteLength(JSON.stringify(value));

async function catalogFixture() {
  const profiles = Object.fromEntries(['primary', ...eligible, ...unrelated, 'private'].map(id =>
    [id, {provider:'fixture', model:'model'}]));
  profiles.offline = {provider:'offline', model:'model'};
  const decoded = await decodeConfiguration(JSON.stringify({
    schemaVersion:1, providers:{
      fixture:{adapter:'acp',launch:{command:'fixture'}}, offline:{adapter:'acp',launch:{command:'offline'}}},
    profiles, controllerProfile:'primary', roles:{
      large:{instructions:'Large role',preferredProfiles:[...eligible.toReversed(), 'offline', 'private']},
      tiny:{instructions:'Small role',preferredProfiles:['primary']}},
  }));
  assert.equal(decoded.kind, 'accepted');
  let loads = 0;
  const catalog = createCatalog(decoded.value, [], {
    records:[{id:'offline-skill',unavailable:'not installed'}, {id:'online-skill'}],
    async loadSkill(){loads++;},
  }, [], {unavailable:new Map([['offline','offline fixture']])});
  return {catalog, loadCount:() => loads};
}

function grant(allowed) {
  return {reference:'fixture-authority', authorize(_ref, id){return allowed(id) ? 'ALLOWED' : 'REVOKED';},
    authorizeOperationManagement(){return 'ALLOWED';}};
}

function assertPairs(page, expected, offset, budget) {
  assert.equal(page.kind, 'available');
  assert.equal(page.detail, 'pairs');
  assert.equal(page.total, expected.length);
  assert.equal(page.items.length, page.represented);
  assert.ok(page.represented > 0 && page.represented <= 64);
  assert.equal(page.oversized, 0);
  assert.ok(bytes(page) <= budget);
  const end = offset + page.represented;
  assert.deepEqual(page.items, expected.slice(offset,end).map(profileId => ({kind:'pair',roleId:'large',profileId})));
  assert.equal(page.omitted, expected.length - end);
  assert.equal(page.nextCursor?.index, end < expected.length ? end : undefined);
  return end;
}

test('C36R16 F04 Application: discover omitted role by category, then traverse eligible pairs with no MCP or Worker', async () => {
  const {catalog, loadCount} = await catalogFixture();
  let selected, offset = 0;
  const {api, respondErrors, invocations} = setup({catalog, maxInvocations:16,
    authority:grant(id => id !== 'private'),
    respond(inv) {
      const directory = inv.context.find(item => item.ref === 'host:invocation-context').value.catalogDirectory;
      if (!selected) {
        assert.deepEqual(directory.roles, [{id:'tiny', profiles:['primary']}]);
        assert.equal(directory.omitted.roles, 1);
        selected = {categories:['role']};
      } else if (selected.detail !== 'pairs') {
        const role = directory.selection.items.find(item => item.kind === 'oversized');
        assert.equal(role?.entryKind, 'role');
        assert.deepEqual(role.pairsQuery, query);
        selected = {...role.pairsQuery, limit:64};
      } else {
        const page = directory.selection;
        offset = assertPairs(page, eligible, offset, 8192);
        if (!page.nextCursor) return final(inv);
        selected = {...selected, cursor:page.nextCursor};
      }
      return final(inv, {finalAssessment:undefined, nextController:{continue:true, contextRequest:{catalog:selected}}});
    }});
  try {
    const state = await (await api.submit(request())).completion;
    assert.deepEqual(respondErrors, []);
    assert.equal(state.status, 'finished');
    assert.equal(offset, eligible.length);
    assert.ok(invocations.every(inv => inv.kind === 'controller'));
    assert.equal(loadCount(), 0);
  } finally {await api.close();}
});

test('C36R16 F04 MCP: scoped pair pages, live revocation, stale or foreign cursor and unknown/invalid request', async () => {
  const {catalog, loadCount} = await catalogFixture();
  let revoked;
  const {api, respondErrors, invocations} = setup({catalog, authority:grant(id => id !== 'private' && id !== revoked),
    async respond(inv) {
      const bridge = await startMcpBridge({kind:'controller', catalogDiscovery:inv.catalogDiscovery, signal:inv.signal});
      let id = 0;
      const call = async args => {
        const response = await fetch(bridge.url, {method:'POST', headers:{'content-type':'application/json','mcp-protocol-version':'2025-06-18'},
          body:JSON.stringify({jsonrpc:'2.0', id:++id, method:'tools/call', params:{name:bridge.catalogToolName, arguments:args}})});
        assert.equal(response.status, 200);
        return JSON.parse((await response.json()).result.content[0].text);
      };
      try {
        const scan = await call({categories:['role']});
        const found = scan.items.find(item => item.kind === 'oversized');
        assert.deepEqual(found?.pairsQuery, query);
        let cursor, firstCursor, offset = 0;
        do {
          const page = await call({...found.pairsQuery, limit:64, ...(cursor && {cursor})});
          offset = assertPairs(page, eligible, offset, 16384);
          cursor = page.nextCursor;
          firstCursor ??= cursor;
        } while (cursor);
        assert.equal(offset, eligible.length);
        const invalidCursor = {kind:'unavailable', reason:'invalid_cursor'};
        assert.deepEqual(await call({...query, ids:[{kind:'role',id:'tiny'}], cursor:firstCursor}), invalidCursor);
        revoked = eligible[0];
        assert.deepEqual(await call({...query, cursor:firstCursor}), invalidCursor);
        assertPairs(await call(query), eligible.slice(1), 0, 16384);
        const absent = await call({...query, ids:[{kind:'role',id:'missing'}]});
        assert.deepEqual(absent.unknown, [{kind:'role',id:'missing',status:'unknown'}]);
        assert.equal(absent.total, 0);
        const validate = new Ajv().compile(inv.catalogDiscovery.inputSchema);
        const scanPairs = {categories:['role'], detail:'pairs'};
        assert.equal(validate(query), true);
        assert.equal(validate(scanPairs), true);
        const rolePage = await call(scanPairs);
        assert.equal(rolePage.total, eligible.length); // One revoked plus the tiny role's one eligible profile.
        for (const bad of [{detail:'pairs'}, {...query,categories:['role']}, {...query,ids:[...query.ids,...query.ids]},
          {...query, ids:[{kind:'profile',id:'primary'}]}, {...scanPairs,categories:['skill']},
          {...scanPairs,categories:['role','role']}, {...scanPairs,categories:['role','profile']}]) {
          assert.equal(validate(bad), false);
          assert.equal((await call(bad)).reason, 'invalid_input');
        }
      } finally {bridge.close();}
      return final(inv);
    }});
  try {
    const state = await (await api.submit(request())).completion;
    assert.deepEqual(respondErrors, []);
    assert.equal(state.status, 'finished');
    assert.equal(invocations.length, 1);
    assert.equal(loadCount(),0);
  } finally {await api.close();}
});

test('C36R16 F04 pair cursor binds the actual grant, not just unchanged entry IDs; byte boundary is honest', async () => {
  const {catalog} = await catalogFixture();
  const listed = (await catalog.list()).filter(e => e.kind !== 'profile' || e.value.profileId !== 'private');
  const first = projectCatalogList(listed, {...query,limit:1});
  assertPairs(first, eligible, 0, 16384);
  const changed = listed.map(e => e.kind === 'role' && e.value.id === 'large' ?
    {...e,value:{...e.value,preferredProfiles:eligible.slice(1)}} : e);
  assert.deepEqual(projectCatalogList(changed,{...query,cursor:first.nextCursor}), {kind:'unavailable',reason:'invalid_cursor'});
  assert.deepEqual(projectCatalogList(listed,{...query,limit:1},{maxBytes:bytes(first)}),first);
  const smaller = projectCatalogList(listed,{...query,limit:1},{maxBytes:bytes(first)-1});
  assert.ok(bytes(smaller) <= bytes(first)-1);
  assert.ok(smaller.kind === 'unavailable' && smaller.reason === 'budget' || smaller.oversized === 1 && smaller.nextCursor.index === 1);
});

test('C36R16 D01 Application: actionable compact directory omits unavailable IDs; typed lookup preserves reasons', async () => {
  const {catalog, loadCount} = await catalogFixture();
  const subset = (await catalog.list()).filter(e => e.kind === 'skill' || e.kind === 'profile' && ['primary','offline'].includes(e.value.profileId));
  const ids = [{kind:'profile',id:'offline'}, {kind:'skill',id:'offline-skill'}];
  const {api, respondErrors, invocations} = setup({catalog:{...catalog, async list(){return subset;}},
    authority:grant(() => true), respond(inv, n) {
      const directory = inv.context.find(item => item.ref === 'host:invocation-context').value.catalogDirectory;
      if (n === 1) {
        assert.deepEqual(directory.profiles, ['primary']);
        assert.deepEqual(directory.skills, ['online-skill']);
        return final(inv, {finalAssessment:undefined, nextController:{continue:true, contextRequest:{catalog:{ids}}}});
      }
      assert.deepEqual(directory.selection.items.map(({id,unavailable}) => [id,unavailable]),
        [['offline','offline fixture'], ['offline-skill','not installed']]);
      return final(inv);
    }});
  try {
    const state = await (await api.submit(request())).completion;
    assert.deepEqual(respondErrors, []);
    assert.equal(state.status, 'finished');
    assert.equal(invocations.length,2);
    assert.equal(loadCount(),0);
  } finally {await api.close();}
});

test('C36R16 F04 8 KiB selection decomposes a grant still readable whole at 16 KiB', async () => {
  const {catalog} = await catalogFixture();
  const listed = (await catalog.list()).map(e => e.kind === 'role' && e.value.id === 'large'
    ? {...e, value:{...e.value, preferredProfiles:eligible.slice(0,100)}} : e);
  const input = {ids:query.ids};
  const small = projectCatalogList(listed,input,{maxBytes:8192});
  const large = projectCatalogList(listed,input,{maxBytes:16384});
  assert.deepEqual(small.items[0].pairsQuery,query);
  assert.deepEqual(large.items[0].eligibleProfiles,eligible.slice(0,100));
  assertPairs(projectCatalogList(listed,small.items[0].pairsQuery,{maxBytes:8192}),eligible.slice(0,100),0,8192);
});

test('C36R16 F04 bounded category fallback for a role outside typed ID bounds; mixed roles and impossible individual pair', () => {
  const long = 'a'.repeat(1025);
  const escaped = '𝄞'.repeat(1000);
  const entries = [
    {kind:'role',value:{id:long,instructions:'Steer',preferredProfiles:['grant-1', 'grant-2',escaped]}},
    {kind:'role',value:{id:'b',instructions:'Empty',preferredProfiles:[]}},
    {kind:'role',value:{id:'c',instructions:'Steer',preferredProfiles:['grant-2']}},
    ...['grant-1','grant-2',escaped].map(profileId => ({kind:'profile',value:{profileId,providerId:'fixture',model:'fake'}})),
  ];
  const limit = 2600;
  const scan = projectCatalogList(entries, {categories:['role']},{maxBytes:limit});
  assert.deepEqual(scan.items[0].pairsQuery, {categories:['role'], detail:'pairs'});
  const request = scan.items[0].pairsQuery;
  let cursor, items = [];
  do {
    const page = projectCatalogList(entries, {...request,cursor,limit:1}, {maxBytes:limit});
    assert.equal(page.total, 4);
    assert.ok(bytes(page) <= limit);
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  assert.deepEqual(items.map(item => item.kind === 'pair' ? [item.roleId,item.profileId] : [item.entryKind,item.index]), [
    [long,'grant-1'], [long,'grant-2'], ['pair',2], ['c','grant-2'],
  ]);
});
