import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { root, withOwnedRun } from './owned-run.mjs';

const baseline = '62be24593450bb02e007fd93383fff8fb476c0ad';
const fixture = 'tests/integration/c35-r6-recovery.test.js';

await withOwnedRun('C35R7-acp-recovery-comparison', async directory => {
  const archived = join(directory, 'baseline');
  await mkdir(archived);
  execFileSync('tar', ['-xf', '-', '-C', archived], {
    input: execFileSync('git', ['archive', baseline], { maxBuffer: 32 * 1024 * 1024 }),
  });
  for (const lock of ['package-lock.json', 'flake.lock'])
    assert.deepEqual(await readFile(join(archived, lock)), await readFile(join(root, lock)));
  await symlink(join(root, 'node_modules'), join(archived, 'node_modules'), 'dir');
  await copyFile(join(root, fixture), join(archived, fixture));

  function measure(label, cwd) {
    const report = execFileSync(process.execPath, [
      '--test', '--test-isolation=none', '--test-name-pattern=cost inventory|owner first', fixture,
    ], { cwd, env: { ...process.env, RO_C35R7_MEASURE: label }, encoding: 'utf8', timeout: 60000 });
    const lines = report.split('\n').filter(line => line.startsWith('C35R7_COST '));
    const metrics = lines.map(line => JSON.parse(line.slice('C35R7_COST '.length)));
    assert.equal(metrics.length, 10, report);
    for (const sample of metrics) console.log('C35R7_COMPARISON ' + JSON.stringify({ label, ...sample }));
    return metrics;
  }

  const before = measure('baseline', archived);
  const after = measure('candidate', root);
  for (const base of before) {
    const next = after.find(item => item.case === base.case && item.checkpoint === base.checkpoint);
    assert.ok(next, base.case);
    assert.equal(next.providerCalls, base.providerCalls, base.case);
    assert.equal(next.commits, base.commits, base.case);
    if (base.case.startsWith('race')) {
      assert.equal(base.stopReason, 'refusal');
      assert.equal(next.stopReason, 'end_turn');
      assert.equal(next.readings, base.readings + 1);
    } else if (base.case === 'first exact' && base.checkpoint === 'c') {
      assert.equal(next.journalConfirmations, base.journalConfirmations + 1);
      assert.equal(next.bindingsChanged, base.bindingsChanged + 1);
      assert.equal(next.loads, base.loads + 1);
    } else {
      assert.deepEqual(next, base);
    }
  }
});
