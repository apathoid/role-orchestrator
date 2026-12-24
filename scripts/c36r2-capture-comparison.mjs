import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { cpus, release } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { root, withOwnedRun } from './owned-run.mjs';

const baseline = 'ea1c7c7ff572d92db77d5a55e15fdbda9c9c463a';
const test = 'tests/contracts/acp-provider.test.js';
const peer = 'tests/fixtures/acp-contract-agent.js';
const modules = ['src/adapters/acp/provider.js', 'src/application/orchestrator.js'];
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');

assert.equal(process.platform, 'linux', 'This engineering measurement samples Linux /proc');
const ticksPerSecond = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
assert.ok(ticksPerSecond > 0);

function run(cwd, label) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    let sampledHostRssMaxBytes = 0, samples = 0, sampledCpuSeconds = 0, output = '';
    const child = spawn(process.execPath, [
      '--test', '--test-isolation=none', '--test-reporter=tap',
      '--test-name-pattern=C36R2 F04 ACP impossible bodies', test,
    ], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    const sampler = setInterval(() => {
      try {
        const stat = readFileSync('/proc/' + child.pid + '/stat', 'utf8').split(') ').at(-1).split(' ');
        const status = readFileSync('/proc/' + child.pid + '/status', 'utf8');
        const rss = Number(status.match(/VmRSS:\s+(\d+)/)?.[1] ?? 0) * 1024;
        sampledHostRssMaxBytes = Math.max(sampledHostRssMaxBytes, rss);
        sampledCpuSeconds = Math.max(sampledCpuSeconds, (Number(stat[11]) + Number(stat[12])) / ticksPerSecond);
        samples++;
      } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ESRCH') {
          child.kill();
          reject(error);
        }
      }
    }, 20);
    const deadline = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearInterval(sampler);
      clearTimeout(deadline);
      resolve({
        label, code, signal, wallMs: Math.round(performance.now() - start),
        sampledCpuSeconds, sampledHostRssMaxBytes, samples,
        smallBodyLoss: /-\s+nativeToolCallId: 'small-\d+'/.test(output),
        testCount: Number(output.match(/# tests (\d+)/)?.[1] ?? 0),
        outputTail: output.slice(-1500),
      });
    });
  });
}

await withOwnedRun('C36R2-capture-comparison', async directory => {
  const archived = join(directory, 'baseline');
  mkdirSync(archived);
  const archive = join(directory, 'baseline.tar');
  git('archive', '--output=' + archive, baseline);
  execFileSync('tar', ['-xf', archive, '-C', archived]);
  assert.deepEqual(readFileSync(join(archived, 'package-lock.json')), readFileSync(join(root, 'package-lock.json')));
  symlinkSync(join(root, 'node_modules'), join(archived, 'node_modules'), 'dir');
  for (const path of [test, peer]) cpSync(join(root, path), join(archived, path));

  console.log(JSON.stringify({
    node: process.version, platform: process.platform, release: release(), cpu: cpus()[0]?.model,
    head: git('rev-parse', 'HEAD'), baseline, workingTree: git('status', '--short'),
    fixtureHashes: Object.fromEntries([test, peer].map(path => [path, hash(join(root, path))])),
    moduleHashes: Object.fromEntries(modules.map(path => [path, {
      baseline: hash(join(archived, path)), candidate: hash(join(root, path)),
    }])),
    workload: '500000-byte protected body, 399 small updates, 340 oversized updates',
    warmup: 'one per revision', order: 'A B B A',
    measurement: '20ms sampled Host RSS and CPU, excluding SDK peer; baseline fails before completion',
  }));

  const results = [];
  for (const label of ['A warmup', 'B warmup', 'A', 'B', 'B', 'A']) {
    const historical = label.startsWith('A');
    const result = await run(historical ? archived : root, label);
    console.log(JSON.stringify(result));
    assert.equal(result.testCount, 1);
    assert.ok(result.samples > 0);
    assert.equal(result.code, historical ? 1 : 0);
    assert.equal(result.smallBodyLoss, historical);
    if (!label.endsWith('warmup')) results.push(result);
  }
  for (const label of ['A', 'B']) {
    const rows = results.filter(result => result.label === label);
    const summary = { label };
    for (const key of ['wallMs', 'sampledCpuSeconds', 'sampledHostRssMaxBytes']) {
      const values = rows.map(row => row[key]).sort((a, b) => a - b);
      summary[key] = { values, median: (values[0] + values[1]) / 2, range: values[1] - values[0] };
    }
    console.log(JSON.stringify({ summary }));
  }
});
