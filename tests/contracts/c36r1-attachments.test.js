import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAcpProvider } from '../../src/main/index.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

for (const collision of [false, true]) test(collision
  ? 'C36R2 T27 a shared string address delivers both the original text and the selected ACP attachment'
  : 'C36R1-T12 standalone selections are resolved into actual ACP image and resource blocks', {
  skip: process.platform !== 'linux', timeout: 12_000,
}, () => withOwnedRun('C36R1-attachments', async cwd => {
  const attachments = [
    { ref: 'standalone-image', mediaType: 'image/png' },
    { ref: 'standalone-text', mediaType: 'text/plain' },
  ];
  const uri = 'file:///fixture-standalone';
  const blocks = [
    { type: 'image', mimeType: 'image/png', data: 'AA==' },
    { type: 'resource', resource: { uri, mimeType: 'text/plain', text: 'standalone fixture body' } },
  ];
  const resolved = [];
  const profile = { profileId: 'primary', providerId: 'acp', model: 'fixture' };
  const script = fileURLToPath(new URL('../fixtures/c36r1-attachment-agent.js', import.meta.url));
  const provider = createAcpProvider({
    providerId: 'acp', defaultCwd: cwd, configuration: {
      adapter: 'acp', launch: { command: process.execPath, args: [script] },
    },
    async resolveAttachment(attachment, signal) {
      signal.throwIfAborted();
      resolved.push(attachment);
      return blocks[attachments.findIndex(item => item.ref === attachment.ref)];
    },
  });
  const { api } = setup({ profile, provider, maxInvocations: 4 });
  try {
    const text = 'attachment original marker ' + 'x'.repeat(70_000);
    const state = await (await api.submit(request({
      attachments, ...(collision && { requestId: 'standalone-image', text }),
    }))).completion;
    assert.equal(state.status, 'finished', JSON.stringify({waiting:state.waiting, corrections:state.events.filter(item=>item.kind==='controller.invalid_proposal').map(item=>item.reason), resolved}));
    assert.equal(state.assessment.answer, 'Attachment fixture complete');
    assert.deepEqual(resolved, [...attachments, ...attachments]);
    const wire = (await readFile(join(cwd, 'attachment-wire.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(wire.map(item => item.blocks), [blocks, [], blocks]);
    assert.ok(wire.every(item => !item.unavailable.some(ref => attachments.some(attachment => attachment.ref === ref))));
    if (collision) assert.deepEqual(wire.map(item => item.originalCopies), [1, 0, 1]);
  } finally {
    await api.close();
  }
}));
