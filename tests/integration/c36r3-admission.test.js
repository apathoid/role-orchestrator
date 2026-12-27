import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { createCodexProvider } from '../../src/adapters/cli/codex-provider.js';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';

for (const transport of ['cli', 'acp']) for (const cause of ['control', 'deadline', 'revoke']) {
  test(`${transport} last synchronous callback ${cause}`, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'c36r3-admission-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, 'wire');
    let now = 0, reached = false;
    const authority = createAuthorityGrant({ reference: 'fixture-authority', origin: 'user', profileIds: ['primary'] });
    const promptReporter = (_i, phase) => {
      if (phase !== (transport === 'cli' ? 'launch_attempted' : 'send_attempted')) return;
      reached = true;
      if (cause === 'deadline') now = 1001;
      if (cause === 'revoke') authority.revoke();
    };
    const script = `let n=0;process.stdin.on('data',x=>n+=x.length);process.stdin.on('end',()=>{require('node:fs').writeFileSync(${JSON.stringify(file)},String(n));console.log(JSON.stringify({type:'turn.failed',error:{message:'fixture'}}))})`;
    const launch = transport === 'cli' ? { command: process.execPath, args: ['-e', script] } :
      { command: process.execPath, args: [resolve('tests/fixtures/c36r3-admission-agent.js'), file] };
    const options = { providerId: 'fixture', environment: {}, configuration: { launch }, promptReporter };
    const provider = transport === 'cli' ? createCodexProvider(options) : createAcpProvider(options);
    const f = setup({ maxInvocations: 1, authority, provider, invocationTimeoutMs: 1000, now: () => now, schedule: () => () => {} });
    try {
      const state = await (await f.api.submit(request())).completion;
      const wire = await readFile(file, 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
      const sent = transport === 'cli' ? Number(wire || 0) : wire.split('\n').filter(x => x === 'prompt').length;
      const attempt = state.attempts[0];
      t.diagnostic(JSON.stringify({ reached, wire: transport === 'cli' ? sent : wire.trim().split('\n'), certainty: attempt.dispatchCertainty, effect: attempt.outcome.effect, diagnostic: attempt.outcome.diagnostics }));
      assert.ok(reached);
      const starts = f.events.filter(event => event.eventName === 'controller.ready');
      if (cause === 'control') {
        assert.ok(sent > 0);
        if (transport === 'acp') {
          assert.equal(sent, 1);
          assert.equal(starts.length, 1);
          const dispatch = state.events.find(event => event.kind === 'attempt.dispatched');
          assert.equal(starts[0].eventId, 'controller.ready:' + dispatch.eventId);
        }
        return;
      }
      assert.equal(sent, 0);
      assert.equal(starts.length, 0);
      assert.equal(attempt.dispatchCertainty, 'not_sent');
      assert.equal(attempt.outcome.effect, 'none');
      assert.equal(attempt.outcome.diagnostics[0]?.code, cause === 'deadline' ? 'DEADLINE_EXCEEDED' : 'REVOKED');
    } finally { await f.api.close(); }
  });
}
