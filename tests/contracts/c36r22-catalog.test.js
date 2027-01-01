import assert from 'node:assert/strict';
import test from 'node:test';
import {catalogDirectory} from '../../src/application/catalog-projection.js';

const bytes = value => Buffer.byteLength(JSON.stringify(value));
const entries = ({roles, profiles, skills, tools}) => [
  ...profiles.map(profileId => ({kind:'profile',value:{profileId,providerId:'fixture',model:'fixture'}})),
  ...roles.map(({id, profiles:preferredProfiles}) => ({kind:'role',value:{id,instructions:'Steer',preferredProfiles}})),
  ...skills.map(id => ({kind:'skill',value:{id}})),
  ...tools.map(id => ({kind:'tool',value:{id,resource:'fixture',description:'Fixture',effect:'read'}})),
];
function* subsets(values) {
  for (let mask = 0; mask < 2 ** values.length; mask++) yield values.filter((_, n) => mask & (1 << n));
}
// Independent specification for small catalogs only. Choose any subset of roles,
// any non-empty subset of grants on each visible role, and any visible IDs.
// Measure final JSON, never intermediate states or the production packing policy.
function* roleSubsets(roles, at=0) {
  if (at === roles.length) { yield []; return; }
  for (const tail of roleSubsets(roles, at+1)) {
    for (const grants of subsets(roles[at].profiles)) {
      yield grants.length ? [{id:roles[at].id, profiles:grants}, ...tail] : tail;
    }
  }
}
function omissions(whole, visible) {
  const count = Object.fromEntries(['roles','profiles','skills','tools'].map(k => [k,whole[k].length-visible[k].length]));
  count.pairs = visible.roles.reduce((n,r) => n + whole.roles.find(all => all.id===r.id).profiles.length-r.profiles.length,0);
  return Object.fromEntries(Object.entries(count).filter(([,n])=>n));
}
function minimumPairBytes(whole) {
  let min = Infinity;
  for (const roles of roleSubsets(whole.roles)) if (roles.length) {
    for (const profiles of subsets(whole.profiles)) for (const skills of subsets(whole.skills)) for (const tools of subsets(whole.tools)) {
      const shown = {kind:'available', roles, profiles, skills, tools};
      const omitted = omissions(whole, shown);
      min = Math.min(min, bytes(Object.keys(omitted).length ? {...shown, omitted} : shown));
    }
  }
  return min;
}
function exercise(whole, label) {
  const min = minimumPairBytes(whole);
  const items = entries(whole).reverse(); // output order does not depend on registration order
  for (const budget of [min-1, min, min+1, min+13, bytes({kind:'available',...whole})]) {
    const actual = catalogDirectory(items, budget);
    assert.equal(!!actual.roles?.length, min<=budget, label+' budget='+budget+' minimum='+min);
    if (actual.kind==='unavailable') continue;
    assert.ok(bytes(actual)<=budget);
    assert.deepEqual(actual.omitted??{}, omissions(whole, actual));
    for (const key of ['profiles','skills','tools']) {
      assert.deepEqual(actual[key], whole[key].filter(id => actual[key].includes(id)).sort());
    }
    const ids = actual.roles.map(r=>r.id);
    assert.deepEqual(ids, whole.roles.map(r=>r.id).filter(id=>ids.includes(id)).sort());
    for (const row of actual.roles) {
      assert.ok(row.profiles.length);
      const grants = whole.roles.find(r=>r.id===row.id).profiles;
      assert.deepEqual(row.profiles, grants.filter(id=>row.profiles.includes(id)).sort());
    }
  }
}

test('C36R22 no-MCP directory exposes direct delegation at the exact final 8 KiB boundary',()=>{
  const shape = id => ({kind:'available',roles:[{id,profiles:['primary']}],profiles:['primary'],skills:[],tools:[],omitted:{roles:1}});
  for (const target of [8191,8192,8193]) {
    const prefix = 'r界🧪"\\';
    const id = prefix + 'x'.repeat(target-bytes(shape(prefix)));
    const source = {roles:[{id:'a'.repeat(17000),profiles:['primary']},{id,profiles:['primary']}],profiles:['primary'],skills:[],tools:[]};
    const directory = catalogDirectory(entries(source),8192);
    assert.equal(bytes(shape(id)),target);
    if (target<=8192) assert.deepEqual(directory,shape(id));
    else assert.deepEqual(directory,{kind:'available',roles:[],profiles:['primary'],skills:[],tools:[],omitted:{roles:2}});
  }
});

test('C36R22 pair reachability matches exhaustive final envelopes for generated catalogs',()=>{
  const huge = 'x'.repeat(123);
  for (const grants of [['p'],['p','q'],['p',huge],['p','q',huge]]) {
    for (const skills of [[],['s'],['s','s"'],[huge]]) for (const tools of [[],['🪙'],['a','b']]) {
      const profiles = [...new Set([...grants,'p'])];
      const roles = [{id:'a'+huge,profiles:[profiles[0]]},{id:'r"\\',profiles:grants}];
      exercise({roles,profiles,skills,tools}, JSON.stringify([grants.length,skills.length,tools.length]));
    }
  }
});

test('C36R22 final omission counts remain truthful at 9/10/11',()=>{
  for (const n of [9,10,11]) {
    const ids = Array.from({length:n}, (_,i)=>'z'+i+'x'.repeat(20));
    exercise({roles:ids.map((id,i)=>({id:i?id:'a',profiles:['p']})),profiles:['p'],skills:[],tools:[]}, 'role count '+n);
    exercise({roles:[{id:'r',profiles:['p']}],profiles:['p',...ids],skills:[],tools:[]}, 'profile count '+n);
    exercise({roles:[{id:'r',profiles:['p']}],profiles:['p'],skills:ids,tools:[]}, 'skill count '+n);
  }
});

test('C36R22 minimum partial row accounts for 9/10/11 omitted grants without inventing identities',()=>{
  for (const n of [9,10,11]) {
    const profiles = ['p',...Array.from({length:n}, (_,i)=>'z'+i+'x'.repeat(50))];
    const whole = {roles:[{id:'r',profiles}],profiles,skills:['s'],tools:[]};
    // Every other grant and the full profile list individually cost more than
    // the savings from eliminating any omission field; 's' is cheaper to show.
    const expected = {kind:'available',roles:[{id:'r',profiles:['p']}],profiles:[],skills:['s'],tools:[],
      omitted:{profiles:n+1,pairs:n}};
    const minimum = bytes(expected);
    assert.equal(catalogDirectory(entries(whole),minimum-1).roles.length,0);
    for (const budget of [minimum, minimum+1]) assert.deepEqual(catalogDirectory(entries(whole),budget),expected);
  }
});
