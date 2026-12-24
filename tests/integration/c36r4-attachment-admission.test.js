import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

for (const {time,revoke,expected} of [
  {time:999,revoke:false,expected:'CAPABILITY_UNAVAILABLE'},
  {time:1000,revoke:false,expected:'DEADLINE_EXCEEDED'},
  {time:1001,revoke:false,expected:'DEADLINE_EXCEEDED'},
  {time:1001,revoke:true,expected:'REVOKED'},
]) {
  test('C36R4 attachment resolver refusal at ' + time + ' ms, revoked=' + revoke, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'ro-c36r4-attachment-'));
    t.after(() => rm(directory, {recursive:true, force:true}));
    const wire = join(directory, 'wire');
    const authority = createAuthorityGrant({reference:'fixture-authority', origin:'user', profileIds:['primary']});
    let now = 0;
    const resolved = [];
    const provider = createAcpProvider({
      providerId:'fixture', environment:{},
      configuration:{launch:{command:process.execPath, args:[resolve('tests/fixtures/c36r3-admission-agent.js'),wire]}},
      async resolveAttachment(item) {
        resolved.push(item.ref);
        if (item.ref === 'first') return {type:'resource_link', uri:'fixture:first', name:'First'};
        now = time;
        if (revoke) authority.revoke();
        throw new Error('private resolver detail');
      },
    });
    const fixture = setup({provider, authority, now:()=>now, schedule:()=>()=>{}, maxInvocations:1, invocationTimeoutMs:1000});
    try {
      const {completion} = await fixture.api.submit(request({
        attachments:['first','second'].map(ref => ({ref,mediaType:'text/plain'})),
      }));
      const state = await completion;
      assert.deepEqual(resolved,['first','second']);
      const sent = await readFile(wire,'utf8').catch(error => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
      assert.equal(sent,'');
      const attempt = state.attempts[0];
      assert.equal(attempt.dispatchCertainty,'not_sent');
      assert.equal(attempt.outcome.effect,'none');
      assert.equal(attempt.outcome.diagnostics[0].code,expected);
      assert.equal(JSON.stringify(state).includes('private resolver detail'),false);
      if (expected === 'CAPABILITY_UNAVAILABLE') {
        const diagnostic = state.events.flatMap(event => event.observations ?? [])
          .find(item => item.providerRef === 'acp-user-content');
        assert.equal(diagnostic?.value?.ref,'second');
        assert.equal(diagnostic?.value?.reason,'payload_unavailable');
      }
    } finally {
      await fixture.api.close();
    }
  });
}
