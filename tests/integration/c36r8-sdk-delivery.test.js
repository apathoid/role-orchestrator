import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createAcpProvider } from '../../src/adapters/acp/provider.js';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { prepareUserContent } from '../../src/application/user-content.js';
import { operationHistory } from '../../src/application/operation-history.js';
import { setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';

const peer = fileURLToPath(new URL('../fixtures/c36r8-delivery-peer.js', import.meta.url));

for (const mode of ['text', 'mcp']) for (const useRef of [true, false]) {
  test(`C36R8 SDK ${mode} delivers whole aliases and ordered bytes, canonical=${useRef}`, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'c36r8-delivery-'));
    const trace = join(directory, 'wire.jsonl');
    const selection = join(directory, 'selection.json');
    const stateDirectory = join(directory, 'state');
    await mkdir(stateDirectory);
    const store = createLocalStateStore(stateDirectory);
    await store.open();
    t.after(async () => {
      await store.close();
      await rm(directory, {recursive: true, force: true});
    });
    const embedded = {kind: 'resource', mediaType: 'text/plain', encoding: 'utf8', uri: 'fixture:embed',
      data: 'Ordered byte check 🧪', metadata: {resource: {name: 'Embedded'}}};
    const followup = {requestId: 'follow', content: [{kind: 'text', text: 'sdk-follow-up-literal'}, embedded]};
    const ref = prepareUserContent(followup).input.content[1].ref;
    const provider = createAcpProvider({
      providerId: 'fixture', orderedContent: true,
      configuration: {controllerIntent: mode === 'mcp' ? 'prefer_mcp' : 'text', mcpBridge: mode === 'mcp',
        launch: {command: process.execPath, args: [peer, trace, selection, mode]}},
      async resolveAttachment(item) {
        return {type: 'resource_link', uri: 'fixture:standalone', name: item.ref};
      },
    });
    const {api} = setup({store, provider, maxInvocations: 4, context: {controllerMaxBytes: 16384}});
    try {
      const initial = await (await api.submit(request({attachments: [ref, 'finding:sdk-large'].map(
        ref => ({ref, mediaType: 'text/plain'}))}))).completion;
      assert.equal(initial.status, 'finished', JSON.stringify(initial.waiting));
      const position = operationHistory(initial).find(item => item.ref === 'finding:sdk-large').receivedSequence;
      await writeFile(selection, JSON.stringify({position, useRef,
        contentPosition: {revision: initial.revision + 1, index: 2}}));
      const settled = await (await api.resume(initial.operationId, followup)).completion;
      assert.equal(settled.status, 'finished', JSON.stringify(settled.waiting));
      assert.equal(settled.assessment.answer, 'SDK delivery verified');
      const rows = (await readFile(trace, 'utf8')).trimEnd().split('\n').map(JSON.parse);
      assert.equal(rows.length, 3);
      const resource = {type: 'resource', resource: {
        uri: embedded.uri, mimeType: embedded.mediaType, text: embedded.data}};
      assert.deepEqual(rows[1].blocks.filter(block => block.type !== 'text'), [resource]);
      assert.equal(rows[1].followupCopies, 1);
      assert.deepEqual(rows[2].blocks, useRef
        ? [resource, {type: 'resource_link', uri: 'fixture:standalone', name: 'finding:sdk-large'}] : [resource]);
      assert.equal(rows[2].followupCopies, 0);
      assert.deepEqual([rows[2].copiesA, rows[2].copiesB], [1, 1]);
      assert.equal(rows[2].coverage.requestedRefs, useRef ? 4 : 3);
      assert.equal(rows[2].coverage.materializedRecords, 3);
    } finally {
      await api.close();
    }
  });
}
