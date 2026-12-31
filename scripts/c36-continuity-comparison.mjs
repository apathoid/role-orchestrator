import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, readdir, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, withOwnedRun } from './owned-run.mjs';

const r10 = process.argv[2] === '--r10';
const r11 = process.argv[2] === '--r11';
const r12 = process.argv[2] === '--r12';
const r13 = process.argv[2] === '--r13';
const r14 = process.argv[2] === '--r14';
const r15 = process.argv[2] === '--r15';
const r16 = process.argv[2] === '--r16';
const r17 = process.argv[2] === '--r17';
const r18 = process.argv[2] === '--r18';
const r19 = process.argv[2] === '--r19';
const r20 = process.argv[2] === '--r20';
const r21 = process.argv[2] === '--r21';
const previous = r21 ? {
  variant: 'R20', baseline: '8ed7c85be6610eebc75cf8eb0d749a6fbc3f72e3', label: 'R20 versus checkout, restored path',
} : r20 ? {
  variant: 'R19', baseline: '7c5843d72d4daeb64db74e532f464271feb00b11', label: 'R19 versus checkout, restored path',
} : r19 ? {
  variant: 'R18', baseline: 'a8eb8ca8f7671991dd8ff3d3275937953bc8fe19', label: 'R18 versus checkout, restored path',
} : r18 ? {
  variant: 'R17', baseline: '1eae6b79d650e501dbcc2c26362238ba2e0ec289', label: 'R17 versus checkout, restored path',
} : r17 ? {
  variant: 'R16', baseline: 'd286c4b92c59a4fad39ecb473cc0accda76bc899', label: 'R16 versus checkout, restored path',
} : r16 ? {
  variant: 'R15', baseline: '40ecb48c81daa97aeb61699843acb87b7a0af46f', label: 'R15 versus checkout, restored path',
} : r15 ? {
  variant: 'R14', baseline: 'd53f33b21135055253e6a4fe166fa1a7b37c3785', label: 'R14 versus checkout, restored path',
} : r14 ? {
  variant: 'R13', baseline: 'f68cdfb91e0fb6f9f3e14b39ded8828b8881cb3f', label: 'R13 versus checkout, restored path',
} : r13 ? {
  variant: 'R12', baseline: '9ddcbe33fbd32f9cce01ecf823c8e796ff088d4d', label: 'R12 versus checkout, restored path',
} : r12 ? {
  variant: 'R11', baseline: '1041742586f416281305211fa5f604241ecfd24b', label: 'R11 versus checkout, restored path',
} : r11 ? {
  variant: 'R10', baseline: '06625ce614ecf9a7188b18b1c64fc108ef76edfb', label: 'R10 versus checkout, restored path',
} : r10 ? {
  variant: 'R9', baseline: 'f7c22e3e04d0e219e0f7e98e255f06b8aa62c832', label: 'R9 versus checkout, restored path',
} : process.argv[2] === '--r9' ? {
  variant: 'R8', baseline: '6496bc5680afb05ac1ecd64a9c51d29053e3f7f5', label: 'R8 versus checkout, restored path',
} : process.argv[2] === '--r8' ? {
  variant: 'R7', baseline: '261aa0f9f7915cc33783d00b3b01c34a9154c346', label: 'R7 versus checkout, restored path',
} : process.argv[2] === '--r7' ? {
  variant: 'R6', baseline: '9d462ef644d887d2f957f379bfc87effb85760bb', label: 'R6 versus checkout, restored path',
} : process.argv[2] === '--r6' ? {
  variant: 'R5', baseline: '8acb2df67f1ad53c1496689400edf9ec8d9b69f5', label: 'R5 versus checkout, restored path',
} : process.argv[2] === '--r5' ? {
  variant: 'R4', baseline: '9fdefb473a1d01b2717f36d480a47f1844cd256b', label: 'R4 versus R5, restored path',
} : process.argv[2] === '--r4' ? {
  variant: 'R3', baseline: 'a730201da6977c61a09a02f2fe3b2371522c4719', label: 'R3 versus R4, restored path',
} : process.argv[2] === '--r3' ? {
  variant: 'R2', baseline: 'f193e1f708917f7dd70c731b3d283201789c5b16', label: 'R2 versus R3, restored path',
} : process.argv[2] === '--r2' ? {
  variant: 'R1', baseline: 'ea1c7c7ff572d92db77d5a55e15fdbda9c9c463a', label: 'R1 versus R2, restored path',
} : undefined;
const baseline = previous?.baseline ?? '9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd';
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const dirty = Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim());
const load = (dir, file) => import(pathToFileURL(join(dir, file)).href);
const sizes = process.argv.slice(previous ? 3 : 2).map(Number);
assert.ok(sizes.every(size => Number.isSafeInteger(size) && size >= 1 && size <= 100));
const original = 'Original code: RHODODENDRON.\n' + 'Synthetic project plan.\n'.repeat(300);

await withOwnedRun('C36-continuity-comparison', async directory => {
  const archived = join(directory, 'baseline');
  await mkdir(archived);
  execFileSync('tar', ['-xf', '-', '-C', archived], {
    input: execFileSync('git', ['archive', baseline], { maxBuffer: 32 * 1024 * 1024 }),
  });
  for (const lock of ['flake.lock', 'package-lock.json']) {
    assert.deepEqual(await readFile(join(archived, lock)), await readFile(join(root, lock)));
  }
  await symlink(join(root, 'node_modules'), join(archived, 'node_modules'), 'dir');
  async function loadBuild(dir) {
    const { setup } = await load(dir, 'tests/fixtures/application.js');
    const { request } = await load(dir, 'tests/fixtures/core.js');
    const { createAcpProvider } = await load(dir, 'src/main/index.js');
    const { createOperationStateStore } = await load(dir, 'src/adapters/state/operation-store.js');
    return { setup, request, createAcpProvider, createOperationStateStore };
  }
  const baselineBuild = await loadBuild(archived);
  const checkoutBuild = await loadBuild(root);

  async function measure(variant, turns, sample) {
    const usesBaseline = ['A', previous?.variant].includes(variant);
    const sha = usesBaseline ? baseline : head;
    const { setup, request, createAcpProvider, createOperationStateStore } = usesBaseline ? baselineBuild : checkoutBuild;
    const cwd = join(directory, `${turns}-${variant}-${sample}`);
    await mkdir(cwd);
    const stateDir = join(cwd, 'state');
    const store = createOperationStateStore(stateDir);
    await store.open();
    const endpoint = createAcpProvider({ providerId: 'acp', defaultCwd: cwd, configuration: {
      adapter: 'acp', controllerIntent: 'text',
      launch: { command: process.execPath, args: [join(root, 'tests/fixtures/c36-matched-agent.js'), String(turns)] },
    } });
    const userHistory = new Map();
    const provider = {
      ...endpoint,
      invoke(handle, invocation, observe, activity) {
        if (variant === 'B') invocation = { ...invocation, controllerBinding: undefined };
        if (variant === 'C') {
          // Experimental full user history for this Worker-free, no-MCP workload.
          const prepare = invocation.prepareContext;
          assert.equal(typeof prepare, 'function');
          invocation = { ...invocation, prepareContext(...args) {
            const context = prepare(...args);
            for (const item of context) {
              if (item.source === 'user' && typeof item.value === 'string') userHistory.set(item.ref, item);
            }
            const represented = new Set(context.map(item => item.ref));
            return [
              ...context.map(item => userHistory.get(item.ref) ?? item),
              ...[...userHistory.values()].filter(item => !represented.has(item.ref)),
            ];
          } };
        }
        return endpoint.invoke(handle, invocation, observe, activity);
      },
    };
    const { api } = setup({ store, provider, profile: { providerId: 'acp', profileId: 'primary', model: 'fixture' },
      maxInvocations: turns + 2 });
    const cpu = process.cpuUsage();
    const start = performance.now();
    let firstUsefulMs;
    let footprint = process.memoryUsage();
    let invocations;
    try {
      let result = await (await api.submit(request({ text: original, workspaceContext: { cwd } }))).completion;
      assert.equal(result.assessment?.answer, 'RHODODENDRON', JSON.stringify(result.attempts.map(item => item.outcome?.diagnostics)));
      firstUsefulMs = performance.now() - start;
      for (let index = 1; index < turns; index++) {
        const reread = index === turns - 1;
        result = await (await api.resume(result.operationId, { requestId: 'follow-' + index,
          text: reread ? 'Reread the original. Return the exact code.' : 'Short follow-up ' + index })).completion;
        assert.equal(result.assessment?.answer, reread ? 'RHODODENDRON' : 'ACK', `${variant} follow-up ${index}`);
        const memory = process.memoryUsage();
        footprint = Object.fromEntries(Object.keys(footprint).map(key => [key, Math.max(footprint[key], memory[key])]));
      }
      invocations = result.attempts.length;
    } finally {
      await api.close();
      await store.close();
    }
    const elapsedMs = performance.now() - start;
    const hostCpu = process.cpuUsage(cpu);
    const metrics = { variant, sha, turns, sample, ...(sample === 0 ? { warmup: true } : {}),
      invocations, firstUsefulMs, elapsedMs, hostCpu,
      hostSampledBytes: footprint, wireInBytes: 0, wireOutBytes: 0, promptBytes: 0, newSessions: 0, resumes: 0,
      promptCalls: 0, nativeUsage: null, providerMemory: null, physicalIO: null };
    for (const file of await readdir(cwd)) {
      if (!file.startsWith('wire-')) continue;
      const wire = await readFile(join(cwd, file), 'utf8');
      if (file.endsWith('.out')) {
        metrics.wireOutBytes += Buffer.byteLength(wire);
        continue;
      }
      metrics.wireInBytes += Buffer.byteLength(wire);
      for (const line of wire.trim().split('\n')) {
        const message = JSON.parse(line);
        if (message.method === 'session/new') metrics.newSessions++;
        if (message.method === 'session/resume') metrics.resumes++;
        if (message.method === 'session/prompt') {
          metrics.promptCalls++;
          metrics.promptBytes += message.params.prompt.reduce((total, block) => total + Buffer.byteLength(block.text), 0);
        }
      }
    }
    assert.equal(metrics.promptCalls, invocations);
    assert.equal(invocations, turns + Number(turns > 1 && ['B', 'D', previous?.variant].includes(variant)));
    assert.equal(metrics.resumes, ['C', 'D', previous?.variant].includes(variant) ? invocations - 1 : 0);
    assert.equal(metrics.newSessions, metrics.promptCalls - metrics.resumes);
    metrics.finalStateBytes = 0;
    for (const file of await readdir(stateDir, { recursive: true })) {
      const info = await stat(join(stateDir, file));
      if (info.isFile()) metrics.finalStateBytes += info.size;
    }
    console.log('C36_WIRE ' + JSON.stringify(metrics));
  }

  console.log('C36_SETUP ' + JSON.stringify({ node: process.version, baseline, head, dirty, fixture: 'synthetic ACP v1', comparison: previous?.label ?? 'C35 versus C36',
    originalBytes:Buffer.byteLength(original), samples:2, platform:process.platform, arch:process.arch,
    variantC: 'full user history on the tested workload', missingVariants: ['E direct native'], mcp: false }));
  for (const turns of sizes.length ? sizes : [1, 10, 25, 50, 100]) {
    const order = previous ? [previous.variant,'D'] : ['A','B','C','D'];
    if (r10 || r11 || r12 || r13 || r14 || r15 || r16 || r17 || r18 || r19 || r20 || r21) {
      for (const variant of order) await measure(variant, turns, 0);
    }
    for (const [sample, variants] of [[1, order], [2, [...order].reverse()]]) {
      for (const variant of variants) await measure(variant, turns, sample);
    }
  }
});
