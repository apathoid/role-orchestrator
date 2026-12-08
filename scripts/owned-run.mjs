import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve, basename, join } from 'node:path';
import { tmpdir } from 'node:os';

export const root = resolve(import.meta.dirname, '..');
// Synthetic test artifacts belong to OS temporary space, never the project or runtime state.
const runs = resolve(tmpdir(), 'role-orchestrator-check-runs');
const tmp = resolve(runs, 'tmp');

export async function withOwnedRun(checkId, run) {
  await mkdir(tmp, { recursive: true });
  const directory = await mkdtemp(join(tmp, checkId + '-'));
  const startedAt = new Date().toISOString();
  const commands = [];
  let status = 'failed';
  try {
    await run(directory, (command, args, options = {}) => {
      const result = spawnSync(command, args, {
        encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL', ...options,
      });
      commands.push({ command, args, exit: result.status, signal: result.signal, error: result.error?.code });
      return result;
    });
    status = 'passed';
  } finally {
    try {
      await writeFile(resolve(runs, basename(directory) + '.json'), JSON.stringify({
        checkId, startedAt, endedAt: new Date().toISOString(), status, commands,
        limitations: 'Synthetic fixtures only. No native provider acceptance.',
      }, null, 2));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

// Install the archived revision's own runtime lock, not the current checkout's
// tree. Setup is outside measured samples and confined to the owned run.
export async function installHistoricalDependencies(directory) {
  const lockPath = join(directory, 'package-lock.json');
  const before = await readFile(lockPath);
  const result = spawnSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: directory, encoding: 'utf8', timeout: 180_000, killSignal: 'SIGKILL',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await readFile(lockPath), before, 'Historical lock changed');
  const lock = JSON.parse(before.toString('utf8'));
  const sdk = lock.packages['node_modules/@agentclientprotocol/sdk']?.version;
  if (sdk) {
    const installed = JSON.parse(await readFile(join(directory, 'node_modules/@agentclientprotocol/sdk/package.json'), 'utf8'));
    assert.equal(installed.version, sdk);
  }
  return sdk ?? null;
}
