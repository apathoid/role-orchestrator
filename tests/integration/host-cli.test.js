import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { spawn as spawnProcess } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { withOwnedRun } from '../../scripts/owned-run.mjs';

const entry = fileURLToPath(new URL('../../src/main/cli.js', import.meta.url));

test('CLI validates arguments, accepts Unicode stdin outside Git and isolates JSON stdout', () =>
  withOwnedRun('C10-cli', async (cwd, spawn) => {
    const config = join(cwd, 'config.json');
    await writeFile(config, JSON.stringify({
      schemaVersion: 1, controllerProfile: 'primary', profiles: { primary: { provider: 'test', model: 'fixture' } },
      providers: { test: { adapter: 'host-fixture' } }, storage: { directory: 'state' },
      plugins: [{ id: 'host-fixture', module: fileURLToPath(new URL('../fixtures/host-plugin.js', import.meta.url)) }],
    }));
    const call = (args, input) => spawn(process.execPath, [entry, ...args], { cwd, input });
    assert.match(call(['--help']).stdout, /export-diagnostics/);
    for (const [args, input] of [[['inspect'], undefined], [['run', '--invented'], undefined], [['run'], '  \n']]) {
      const result = call(args, input);
      assert.equal(result.status, 2, result.stderr);
      assert.equal(result.stdout, '');
    }
    const run = call(['run', '--config', config, '--format', 'json'], 'Привет, мир 🌍');
    assert.equal(run.status, 0, run.stderr);
    const { operationId, assessment } = JSON.parse(run.stdout);
    assert.equal(assessment.answer, 'Ответ: Привет, мир 🌍');
    for (const mode of ['compact','detailed','debug']) {
      const presented = call(['run','Привет, мир 🌍','--config',config,'--format','json','--presentation',mode]);
      assert.equal(presented.status,0,presented.stderr);
      const view = JSON.parse(presented.stdout);
      assert.equal(view.assessment.answer, assessment.answer);
      assert.ok(view.operationId && view.operationId.length > 8);
      const displayed = mode === 'debug' ? 'Operation ' + view.operationId : view.operationId.slice(0,8);
      assert.ok(presented.stderr.includes('Role Orchestrator · ' + mode + ' · ' + displayed));
      if (mode !== 'debug') assert.ok(!presented.stderr.includes('Role Orchestrator · ' + mode + ' · ' + view.operationId));
      assert.match(presented.stderr,/✓ Operation complete\n  1 Controller attempt · 0 Worker attempts · 0 recorded findings/);
    }
    const raw = '\x1b[2JПривет 🌍\nLine\x1b]52;c;SECRET\x07\x9b31m!';
    const redirected = call(['run','tty-control','--config',config]);
    assert.equal(redirected.stdout, raw + '\n');
    const json = call(['run','tty-control','--config',config,'--format','json']);
    assert.equal(JSON.parse(json.stdout).assessment.answer,raw);
    const question = call(['run','tty-question','--config',config]);
    assert.equal(question.stdout,raw+'\n');
    const inspect = call(['inspect', operationId, '--config', config, '--format', 'json']);
    assert.equal(JSON.parse(inspect.stdout).status, 'finished');
    assert.notEqual(call(['inspect', operationId.slice(0,8), '--config', config, '--format', 'json']).status, 0,
      'the presentation prefix is not an administrative Operation ID');
    const trace = call(['trace', operationId, '--config', config, '--format', 'json']);
    assert.equal(JSON.parse(trace.stdout).redacted, true);
    assert.doesNotMatch(trace.stdout, /Привет/);
    const exported = call(['export-diagnostics', operationId, '--output', 'trace.json', '--config', config]);
    assert.equal(exported.status, 0, exported.stderr);
    const diagnose = call(['diagnose', '--config', config, '--format', 'json']);
    assert.equal(JSON.parse(diagnose.stdout).state, 'accessible');
    const trusted = JSON.parse(await readFile(config, 'utf8'));
    trusted.permissions = { standing: [{ profileId: 'primary', resource: 'fixture:read', optionId: 'deny', kind: 'deny' }] };
    await writeFile(config, JSON.stringify(trusted));
    const standing = call(['run', 'permission', '--config', config, '--format', 'json']);
    assert.equal(standing.status, 0, standing.stderr);
    assert.equal(JSON.parse(standing.stdout).assessment.answer, 'deny');
    assert.doesNotMatch(standing.stderr, /Permission requested|Permission unavailable/);

  }));

test('C11.5 diagnose reports unknown capabilities without opening providers or state', () =>
  withOwnedRun('C11-diagnose', async (cwd, spawn) => {
    const stateDirectory = join(cwd, 'uncreated-state');
    const marker = join(cwd, 'provider-opened');
    const module = join(cwd, 'must-not-load.mjs');
    await writeFile(module, 'import { writeFile } from "node:fs/promises"; await writeFile(' +
      JSON.stringify(marker) + ', "loaded");');
    const config = join(cwd, 'config.json');
    await writeFile(config, JSON.stringify({
      schemaVersion: 1, controllerProfile: 'primary',
      profiles: { primary: { provider: 'test', model: 'fixture' } },
      providers: { test: { adapter: 'fixture', launch: { command: '/definitely/missing/executable' } } },
      plugins: [{ id: 'fixture', module }],
      storage: { directory: stateDirectory },
    }));
    const result = spawn(process.execPath, [entry, 'diagnose', '--config', config, '--format', 'json'], { cwd });
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.state, 'not_created');
    assert.equal(data.capabilities.status, 'unknown');
    assert.equal(data.sideEffects, 'none');
    assert.equal(data.providers[0].launch, 'unavailable');
    await assert.rejects(readFile(marker, 'utf8'), { code: 'ENOENT' });
    await assert.rejects(readdir(join(stateDirectory, 'diagnostics')), { code: 'ENOENT' });
  }));

test('C11 review P3: diagnose distinguishes directories from files and cwd-dependent commands', () =>
  withOwnedRun('C11-diagnose-types', async (cwd, spawn) => {
    const stateFile = join(cwd, 'state-is-file');
    const directoryCommand = join(cwd, 'command-is-dir');
    const commandFile = join(cwd, 'command-is-file');
    const config = join(cwd, 'config.json');
    await writeFile(stateFile, 'not a directory');
    await mkdir(directoryCommand);
    await chmod(directoryCommand, 0o755);
    await writeFile(commandFile, '#!/bin/sh\\nexit 0\\n');
    await chmod(commandFile, 0o755);
    /** @param {string} command @param {string} storage */
    function diagnose(command, storage = stateFile) {
      const definition = {
        schemaVersion: 1, controllerProfile: 'primary',
        profiles: { primary: { provider: 'test', model: 'fixture' } },
        providers: { test: { adapter: 'host-fixture', launch: { command } } },
        storage: { directory: storage },
      };
      // Tests are subprocess based: no provider is loaded or run by diagnose.
      return writeFile(config, JSON.stringify(definition)).then(() => {
        const reply = spawn(process.execPath, [entry, 'diagnose', '--config', config, '--format', 'json'], { cwd });
        assert.equal(reply.status, 0, reply.stderr);
        return JSON.parse(reply.stdout);
      });
    }
    const bad = await diagnose(directoryCommand);
    assert.equal(bad.state, 'not_directory');
    assert.equal(bad.providers[0].launch, 'unavailable');
    assert.equal((await diagnose(commandFile)).providers[0].launch, 'executable');
    assert.equal((await diagnose('./command-is-file')).providers[0].launch, 'cwd_dependent');
    assert.equal((await diagnose(commandFile, cwd)).state, 'accessible');
  }));

test('C17R configured capture reaches local sink only and leaves CLI machine output unchanged',()=>withOwnedRun('C17R-cli-private',async(cwd,spawn)=>{
  const config=join(cwd,'config.json');
  const spec={schemaVersion:1,controllerProfile:'primary',profiles:{primary:{provider:'test',model:'fixture'}},
    providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[fileURLToPath(new URL('../fixtures/acp-contract-agent.js',import.meta.url)),'controller-contract']}}},
    storage:{directory:'state'},diagnostics:{captureBodies:true,promptCaptureMaxBytes:262144}};
  await writeFile(config,JSON.stringify(spec));
  const result=spawn(process.execPath,[entry,'run','fixture task','--config',config,'--format','json','--presentation','debug'],{cwd});
  assert.equal(result.status,0,result.stderr);
  const parsed=JSON.parse(result.stdout);
  assert.equal(parsed.status,'finished');
  assert.equal(parsed.assessment.answer,'# Result\nПроверка 🧪\n{"value":1}');
  assert.doesNotMatch(result.stdout,/adapter\.prompt\.capture|serializedPromptBytes|Controller Invocation \(sectioned JSON\)/);
  assert.doesNotMatch(result.stderr,/Controller Invocation \(sectioned JSON\)/);
  const diagnosticDirectory=join(cwd,'state','diagnostics');
  const files=(await readdir(diagnosticDirectory)).filter(name=>/^diagnostics-[a-f0-9-]+\.ndjson(?:\.\d+)?$/u.test(name));
  assert.ok(files.length>0);
  const events=(await Promise.all(files.map(name=>readFile(join(diagnosticDirectory,name),'utf8')))).flatMap(body=>body.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)));
  const capture=events.find(e=>e.eventName==='adapter.prompt.capture');
  assert.equal(capture.operationId,parsed.operationId);
  assert.match(capture.details.prompt,/Controller Invocation \(sectioned JSON\)/);
  assert.equal(capture.details.captureCompleteness,'complete_before_redaction');
  assert.equal(capture.details.captureLimitBytes,262144);
}));

test('C24 CLI lists shared settings and skills without a Store, applies explicit flags and forwards file references',()=>withOwnedRun('C24-cli',async(cwd,spawn)=>{
  const native=fileURLToPath(new URL('../fixtures/c24-native-agent.js',import.meta.url));
  const config=join(cwd,'config.json');
  const skillDir=join(cwd,'.agents','skills','c24-cli');
  await mkdir(skillDir,{recursive:true});
  const skill=join(skillDir,'SKILL.md');
  await writeFile(skill,'---\nname: c24-cli\ndescription: CLI skill\n---\nInstructions\n');
  const spec={schemaVersion:1,controllerProfile:'primary',profiles:{primary:{provider:'test',model:'fixture',features:{reasoningEffort:'shared',approvalMode:'approval'}}},
    providers:{test:{adapter:'acp',launch:{command:process.execPath,args:[native,'controller']},featureBindings:{reasoningEffort:{kind:'configOption',id:'arbitrary-thought-id'},approvalMode:{kind:'configOption',id:'opaque-approval'}}}},
    features:{reasoningEffort:{shared:{default:'low',options:[{id:'low',nativeValue:'native-low'},{id:'high',nativeValue:'native-high'}]}},approvalMode:{approval:{default:'review',options:[{id:'review',nativeValue:'native-review'},{id:'open',nativeValue:'native-open'}]}}},storage:{directory:'state'}};
  await writeFile(config,JSON.stringify(spec));
  const call=args=>spawn(process.execPath,[entry,...args,'--config',config,'--format','json'],{cwd});
  const settings=call(['settings']);
  assert.equal(settings.status,0,settings.stderr);
  const {readUserSettings}=await import('../../src/main/index.js');
  assert.deepEqual(JSON.parse(settings.stdout),JSON.parse(JSON.stringify(await readUserSettings(JSON.stringify(spec),cwd,cwd))));
  const skills=call(['skills']);
  assert.equal(skills.status,0,skills.stderr);
  assert.ok(JSON.parse(skills.stdout).commands.some(x=>x.path===skill));
  await assert.rejects(readFile(join(cwd,'c24-wire.jsonl')),{code:'ENOENT'});
  const {stat}=await import('node:fs/promises');
  await assert.rejects(stat(join(cwd,'state')),{code:'ENOENT'});
  const path=join(cwd,'not-created file.txt');
  const runArgs=['run','task','--request-id','c24-r2-skill-delivery','--profile','primary','--reasoning-effort','high','--agent-skill','c24-cli','--attachment',path];
  const run=call(runArgs);
  assert.equal(run.status,0,run.stderr);
  const result=JSON.parse(run.stdout);
  assert.equal(result.status,'finished');
  const read=async()=> (await readFile(join(cwd,'c24-wire.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  const first=(await read())[0];
  assert.equal(first.settings['arbitrary-thought-id'],'native-high');
  assert.equal(first.userSelectedSkills[0].path,skill);
  const {pathToFileURL}=await import('node:url');
  assert.equal(first.blocks.find(x=>x.type==='resource_link').uri,pathToFileURL(path).href);
  const other=join(cwd,'other');await mkdir(join(other,'.agents','skills','c24-cli'),{recursive:true});
  await writeFile(join(other,'.agents','skills','c24-cli','SKILL.md'),'---\nname: c24-cli\ndescription: Other workspace skill\n---\nOther');
  const resume=spawn(process.execPath,[entry,'resume',result.operationId,'follow-up','--approval-mode','open','--agent-skill','c24-cli','--config',config,'--format','json'],{cwd:other});
  assert.equal(resume.status,0,resume.stderr);
  assert.equal((await read()).at(-1).settings['opaque-approval'],'native-open');
  assert.ok((await read()).at(-1).userSelectedSkills.every(item=>item.path===skill));
  assert.equal(call(['resume',result.operationId,'--reasoning-effort','low']).status,2);
  const {rename}=await import('node:fs/promises');
  await rename(skill,skill+'.moved');
  const count=(await read()).length;
  // C24-R3 T26: same Store, different trusted defaults, removed skill file.
  spec.features.reasoningEffort.shared.default='high';
  spec.features.approvalMode.approval.default='open';
  await writeFile(config,JSON.stringify(spec));
  const redelivery=call(runArgs);
  assert.equal(redelivery.status,0,redelivery.stderr);
  assert.equal(JSON.parse(redelivery.stdout).operationId,result.operationId);
  assert.equal((await read()).length,count);
  const changed=call(runArgs.map(arg=>arg==='task'?'different task':arg));
  assert.notEqual(changed.status,0);
  assert.match(changed.stderr,/IDENTITY_CONFLICT/);
  const changedSkill=call(runArgs.map(arg=>arg==='c24-cli'?skill:arg));
  assert.notEqual(changedSkill.status,0);
  assert.match(changedSkill.stderr,/IDENTITY_CONFLICT/);
}));


test('C33-R1 CLI final text and JSON preserve answer and separate unknown effect',()=>withOwnedRun('C33R1-cli-effect',async(cwd,spawn)=>{
  const config=join(cwd,'config.json');
  await writeFile(config,JSON.stringify({schemaVersion:1,controllerProfile:'primary',
    roles:{'fixture-worker':{instructions:'Fixture Worker',preferredProfiles:['primary']}},
    profiles:{primary:{provider:'test',model:'fixture'}},providers:{test:{adapter:'host-fixture'}},
    storage:{directory:'state'},
    plugins:[{id:'host-fixture',module:fileURLToPath(new URL('../fixtures/host-plugin.js',import.meta.url))}]}));
  const args=[entry,'run','c33r1-final-unknown','--config',config,'--presentation','compact'];
  const exact='Exact final 🧪\nNo Host rewrite';
  const text=spawn(process.execPath,args,{cwd});
  assert.equal(text.status,0,text.stderr);
  assert.equal(text.stdout,exact+'\n');
  assert.match(text.stderr,/unknown/i);
  const json=spawn(process.execPath,[...args,'--format','json'],{cwd});
  assert.equal(json.status,0,json.stderr);
  const state=JSON.parse(json.stdout);
  assert.equal(state.status,'finished');assert.equal(state.assessment.answer,exact);
  assert.equal(state.attempts.length,4);
  assert.equal(state.attempts.find(a=>a.actionId==='slow').effect,'unknown');
}));


// A reducer-generated scoped prefix is a valid interrupted Operation,
// not a mocked CLI response. The historical profile no longer exists.
test('C33-R2 actual CLI local resume publishes correlated settlement and exact final',()=>withOwnedRun('C33R2-cli-local',async(cwd,spawn)=>{
  const {createOperationStateStore}=await import('../../src/adapters/state/operation-store.js');
  const config=join(cwd,'config.json'),directory=join(cwd,'state');
  // If the executor is invoked, the launch cannot succeed.
  await writeFile(config,JSON.stringify({schemaVersion:1,controllerProfile:'primary',
    profiles:{primary:{provider:'test',model:'fixture'}},
    providers:{test:{adapter:'acp',launch:{command:'/definitely/missing/role-orchestrator-fixture'}}},
    storage:{directory:'state'}}));
  const {seedAcceptedFinal}=await import('../fixtures/c33-local-prefix.js');
  const {id,exact,assessment,prefix}=await seedAcceptedFinal(directory,cwd);
  const store=createOperationStateStore(directory);await store.open();
  try{
    const args=[entry,'resume',id,'--config',config,'--presentation','detailed'];
    const json=spawn(process.execPath,[...args,'--format','json'],{cwd});
    assert.equal(json.status,0,json.stderr);
    const view=JSON.parse(json.stdout);
    assert.equal(view.operationId,id);assert.deepEqual(view.assessment,assessment);
    assert.equal(view.status,'finished');assert.equal(view.attempts.length,4);
    assert.equal(view.attempts.find(a=>a.actionId==='reserved').dispatchCertainty,'not_sent');
    assert.equal(view.attempts.find(a=>a.actionId==='reserved').effect,'none');
    assert.equal(view.attempts.find(a=>a.actionId==='dispatched').effect,'unknown');
    assert.match(json.stderr,/Unknown effects\/outcomes remain/);
    assert.equal((json.stderr.match(/Role Orchestrator · detailed/g)??[]).length,1);
    assert.match(json.stderr,/Action cancelled/);
    assert.match(json.stderr,/reported effect=unknown/);
    assert.doesNotMatch(json.stderr,/Invocation dispatched/);
    const finished=await store.load(id);
    assert.deepEqual(finished.events.slice(0,prefix.events.length),prefix.events);
    assert.equal(finished.generation,prefix.generation);
    assert.equal(finished.events.filter(e=>e.kind==='action.cancelled').length,3);
    const text=spawn(process.execPath,args,{cwd});
    assert.equal(text.status,0,text.stderr);assert.equal(text.stdout,exact+'\n');
    assert.match(text.stderr,/Unknown effects\/outcomes remain/);
    assert.doesNotMatch(text.stderr,/Action cancelled|reported effect=unknown|Invocation dispatched/);
    assert.deepEqual(await store.load(id),finished);
    await store.assertOperationIdle(id);
  }finally{await store.releaseOperation(id);await store.close();}
}));

for(const mode of ['compact','detailed','debug'])test('C34R3 CLI publication visible during Controller and Worker work: '+mode,{timeout:15000},()=>withOwnedRun('C34R3-cli-'+mode,async cwd=>{
  const config=join(cwd,'config.json');
  await writeFile(config,JSON.stringify({schemaVersion:1,controllerProfile:'primary',profiles:{primary:{provider:'test',model:'fixture'},worker:{provider:'test',model:'fixture'}},
    roles:{'fixture-worker':{instructions:'Fixture Worker',preferredProfiles:['primary','worker']}},
    providers:{test:{adapter:'host-fixture'}},storage:{directory:'state'},plugins:[{id:'host-fixture',module:fileURLToPath(new URL('../fixtures/host-plugin.js',import.meta.url))}]}));
  const child=spawnProcess(process.execPath,[entry,'run','r3-publish','--config',config,'--format','json','--presentation',mode],{cwd,stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='',ended=false;
  child.stdout.on('data',data=>{stdout+=data;});child.stderr.on('data',data=>{stderr+=data;});
  const done=once(child,'close').then(result=>{ended=true;return result;});
  try{
    for(const id of ['r3-controller','r3-worker']){
      const deadline=Date.now()+5000;
      while(!stderr.includes('R3 durable '+id)){
        assert.ok(!ended,'native work ended before publication visibility: '+stderr);
        assert.ok(Date.now()<deadline,'publication did not reach CLI: '+stderr);
        await delay(10);
      }
      assert.equal(ended,false);
      await writeFile(join(cwd,id+'.release'),'');
    }
    const [code]=await done;
    assert.equal(code,0,stderr);
    const result=JSON.parse(stdout);assert.equal(result.assessment.answer,'R3 final');
    for(const id of ['r3-controller','r3-worker'])assert.equal(stderr.split('R3 durable '+id).length-1,1);
    assert.ok(!stderr.includes('R3 rejected body'));
    assert.ok(!stdout.includes('R3 durable'));
  }finally{if(!ended)child.kill('SIGKILL');await done;}
}));


test('C34R5 attached CLI receives live publication once on the existing owner without replay', {timeout:20000},()=>withOwnedRun('C34R5-cli-attached',async cwd=>{
  const config=join(cwd,'config.json');
  await writeFile(config,JSON.stringify({schemaVersion:1,controllerProfile:'primary',
    profiles:{primary:{provider:'test',model:'fixture'},worker:{provider:'test',model:'fixture'}},
    roles:{'fixture-worker':{instructions:'Fixture Worker',preferredProfiles:['primary','worker']}},
    providers:{test:{adapter:'host-fixture'}},storage:{directory:'state'},
    plugins:[{id:'host-fixture',module:fileURLToPath(new URL('../fixtures/host-plugin.js',import.meta.url))}]}));
  const args=[entry,'run','r3-publish','--request-id','r5-attached-publication','--config',config,'--format','json','--presentation','compact'];
  const {readInitialOperationId,operationDirectory,createOperationStateStore}=await import('../../src/adapters/state/operation-store.js');
  const {readDescriptor}=await import('../../src/hosts/local-control.js');
  const directory=join(cwd,'state');
  function launch(){
    const child=spawnProcess(process.execPath,args,{cwd,stdio:['ignore','pipe','pipe']});
    const result={child,stdout:'',stderr:'',ended:false};
    child.stdout.on('data',data=>{result.stdout+=data;});
    child.stderr.on('data',data=>{result.stderr+=data;});
    result.done=once(child,'close').then(value=>{result.ended=true;return value;});
    return result;
  }
  async function seen(view,text){
    const deadline=Date.now()+5000;
    while(!view.stderr.includes(text)){
      assert.ok(!view.ended,'CLI closed before '+text+': '+view.stderr);
      assert.ok(Date.now()<deadline,'Missing '+text+': '+view.stderr);
      await delay(10);
    }
  }
  const owner=launch();let attached;
  try{
    await seen(owner,'R3 durable r3-controller');
    const id=await readInitialOperationId(directory,'r5-attached-publication');
    assert.ok(id);assert.ok(await readDescriptor(operationDirectory(directory,id)));
    attached=launch();
    await seen(attached,'Role Orchestrator · compact · '+id.slice(0,8));
    assert.equal(owner.ended,false);assert.equal(attached.ended,false);
    await writeFile(join(cwd,'r3-controller.release'),'');
    await Promise.all([seen(owner,'R3 durable r3-worker'),seen(attached,'R3 durable r3-worker')]);
    assert.equal(owner.ended,false);assert.equal(attached.ended,false);
    await writeFile(join(cwd,'r3-worker.release'),'');
    const [[firstCode],[secondCode]]=await Promise.all([owner.done,attached.done]);
    assert.equal(firstCode,0,owner.stderr);assert.equal(secondCode,0,attached.stderr);
    const first=JSON.parse(owner.stdout),second=JSON.parse(attached.stdout);
    assert.deepEqual(second,first);assert.equal(first.operationId,id);assert.equal(first.assessment.answer,'R3 final');
    assert.equal(attached.stderr.split('R3 durable r3-worker').length-1,1);
    assert.doesNotMatch(attached.stderr,/R3 durable r3-controller|R3 rejected body/);
    const store=createOperationStateStore(directory);await store.open();
    try{
      const state=await store.load(id);
      assert.equal(state.attempts.length,3);
      assert.deepEqual(state.events.filter(e=>e.kind==='findings.published').flatMap(e=>e.findings.map(f=>f.findingId)),['r3-controller','r3-worker']);
    }finally{await store.close();}
  }finally{
    for(const view of [owner,attached].filter(Boolean))if(!view.ended)view.child.kill('SIGKILL');
    await Promise.all([owner.done,attached?.done]);
  }
}));
