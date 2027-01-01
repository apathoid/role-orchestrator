import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,appendFileSync} from 'node:fs';
import {acquiredObligation,combineObligations,controllerAdmission,nativeRoute,permitsNewReuse,primaryInputDisposition,refineDelivery} from '../../src/core/controller-lifecycle.js';

// Frozen reference data from the independent C36-R24 package. Only input
// columns feed the actual functions. The expected output is never consulted
// by the projection. Every function below is called by the production path.
const {seeds,axes,fields,outputs,expected}=JSON.parse(readFileSync(new URL('../fixtures/c36r24-lifecycle-matrix.json',import.meta.url)));
let facts=[];
for(const name of Object.keys(seeds))for(const terminal of axes.terminal)for(const local of axes.local)for(const capability of axes.capability)for(const authority of axes.authority){
  facts.push(['M'+String(facts.length+1).padStart(4,'0'),name,terminal,local,capability,authority]);
}
const oracle=new Map(expected.map((index,i)=>[facts[i][0],outputs[index]]));
assert.equal(oracle.size,4176);
assert.equal(facts.length,oracle.size);
const capabilities={full:[true,true],new_only:[false,true],restore_close_no_new:[true,false],new_restore_no_close:[false,true],new_close_no_restore:[false,true],unavailable:[false,false]};
function observed(input){
  const current=acquiredObligation(input.acquisition,input.disposition);
  const obligation=combineObligations(input.prior,input.retired,current,input.target==='same');
  const stop=input.terminal==='stop';
  const primary=primaryInputDisposition(input.delivery,stop);
  const grant=permitsNewReuse(input.release_candidate,input.terminal,input.delivery,input.native_result==='completed',input.prompt_ended);
  const [restoreAndClose,freshAvailable]=capabilities[input.capability];
  const admission=controllerAdmission(input.authority,input.local);
  const route=admission==='ADMITTED'?nativeRoute(obligation,grant||input.untransferred,restoreAndClose,freshAvailable):admission;
  const prompt=['PROBE','REUSE','FRESH'].includes(route);
  return [obligation,primary,stop,route,grant&&route==='REUSE',route==='REUSE',Number(prompt&&primary==='due'),Number(prompt)];
}
for(const [name,seed] of Object.entries(seeds))test('R24 production lifecycle projection / '+name,()=>{
  const matched=facts.filter(row=>row[1]===name);
  assert.equal(matched.length,144);
  for(const [id,,...values] of matched){
    const input={...seed,...Object.fromEntries(Object.keys(axes).map((axis,i)=>[axis,values[i]]))};
    const actual=observed(input);
    if(process.env.C36_R24_FACTS)appendFileSync(process.env.C36_R24_FACTS,JSON.stringify({id,test_id:'R24 production lifecycle projection / '+name,...Object.fromEntries(fields.map((field,i)=>[field,actual[i]]))})+'\n');
    assert.deepEqual(actual,oracle.get(id),id);
  }
});
// Production delivery refinement is monotonic. A conflicting later report
// cannot replace the accepted earlier delivery, regardless of terminal cause.
for(const earlier of ['unknown','not_sent','sent'])for(const later of ['unknown','not_sent','sent'])test(`R24 delivery refinement ${earlier}/${later}`,()=>{
  const expected=earlier==='unknown'?later:later==='unknown'||earlier===later?earlier:undefined;
  assert.equal(refineDelivery(earlier,later),expected);
});
