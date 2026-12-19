import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { root, withOwnedRun } from './owned-run.mjs';

const baseline = 'a5b2f35932045a7ce12617726e96c70b76c5b3bd';
const fixtures = ['tests/integration/c35-r6-recovery.test.js', 'tests/integration/operation-store.test.js',
  'tests/integration/host-acp.test.js'];

await withOwnedRun('C35R8-recovery-comparison', async directory => {
  const archived = join(directory, 'baseline');
  await mkdir(archived);
  execFileSync('tar', ['-xf', '-', '-C', archived], {
    input: execFileSync('git', ['archive', baseline], { maxBuffer: 32 * 1024 * 1024 }),
  });
  for (const lock of ['package-lock.json', 'flake.lock'])
    assert.deepEqual(await readFile(join(archived, lock)), await readFile(join(root, lock)));
  await symlink(join(root, 'node_modules'), join(archived, 'node_modules'), 'dir');
  for (const fixture of fixtures) await copyFile(join(root, fixture), join(archived, fixture));

  function measure(label, cwd) {
    const report = spawnSync(process.execPath, [
      '--test', '--test-name-pattern=C35-R8 late response ID during initial|C35-R8 scoped snapshot|C35-R8 session/load', ...fixtures,
    ], { cwd, env: { ...process.env, RO_C35R8_MEASURE: '1' }, encoding: 'utf8', timeout: 60000 });
    assert.ifError(report.error);
    assert.equal(report.status, label === 'baseline' ? 1 : 0, report.stdout + report.stderr);
    const metrics = report.stdout.split('\n').filter(line => line.startsWith('C35R8_'));
    assert.equal(metrics.length, 7, report.stdout + report.stderr);
    const samples = Object.fromEntries(metrics.map(line => {
      const sample = JSON.parse(line.slice(line.indexOf(' ') + 1));
      console.log(label, line);
      return [sample.phase ?? 'ACP', sample];
    }));
    assert.match(report.stdout, label === 'baseline' ? /fail 3/u : /pass 3/u);
    return samples;
  }

  const before = measure('baseline', archived);
  const after = measure('candidate', root);
  assert.equal(before.ACP.stopReason, 'refusal');
  assert.equal(after.ACP.stopReason, 'end_turn');
  assert.ok(after.ACP.replyBytes > 0);
  assert.equal(after.ACP.loads, before.ACP.loads);
  assert.equal(after.ACP.lists, before.ACP.lists);
  assert.equal(after.ACP.journalConfirmations, before.ACP.journalConfirmations + 1);
  for (const sample of [before.ACP, after.ACP])
    assert.equal(sample.commits + sample.providerCalls + sample.invocations + sample.journalChanges, 0);
  assert.equal(before['held release'].result, 'closed');
  assert.equal(after['held release'].result, 'fulfilled');
  for (const phase of ['open writer', 'peer reader', 'reacquired']) {
    for (const metric of ['artifactOpens','artifactCloses','reads','bytesRead','directoriesOpened','directoriesClosed'])
      assert.equal(after[phase][metric], before[phase][metric], phase + ' ' + metric);
  }
  assert.equal(after['held release'].bytesRead, after['peer reader'].bytesRead);
  assert.equal(before['user payload held release'].available, false);
  assert.deepEqual(after['user payload held release'], {
    ...after['user payload after release'], phase: 'user payload held release',
  });
  assert.deepEqual(after['user payload after release'], before['user payload after release']);
  assert.equal(after['user payload held release'].payloadBytes, 4);
  assert.equal(after['user payload held release'].bytesRead, 4);
  assert.equal(after['user payload held release'].opens, 1);
});
