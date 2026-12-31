import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import test from 'node:test';
import { withOwnedRun } from '../../scripts/owned-run.mjs';
import { createOperationStateStore, operationDirectory } from '../../src/adapters/state/operation-store.js';
import { legacyAcpControllerEvidence } from '../../src/adapters/acp/legacy-continuity.js';
import { controllerContinuation } from '../../src/core/operation.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';

const fixture = new URL('../fixtures/c36r16-old-writer/known-restriction-shutdown-fresh-success.json',import.meta.url);
const json = value => JSON.parse(JSON.stringify(value));

test('C36R16 legacy non-addressed cancellation preserves readable completed subsequent writer history', () =>
  withOwnedRun('c36r16-legacy-cancellation', async cwd => {
    const raw = await readFile(fixture,'utf8');
    const original = JSON.parse(raw);
    assert.equal(original.status,'finished');
    const receipts = original.events.filter(event => event.kind === 'attempt.outcome');
    const [first, restricted, ...later] = receipts;
    assert.equal(JSON.parse(first.controllerBinding)[1],'S1');
    assert.equal(JSON.parse(restricted.controllerRecoveryBinding)[1],'S2');
    assert.equal(restricted.dispatchCertainty,'not_sent');
    const shutdown = original.events.find(event => event.kind === 'operation.cancelled' && event.source === 'shutdown');
    assert.ok(shutdown);
    assert.equal(shutdown.preserveControllerSession,undefined);
    assert.ok(original.events.indexOf(shutdown) > original.events.indexOf(restricted));
    const completed = later.at(-1);
    assert.equal(completed.outcome.terminal,'completed');
    assert.equal(completed.dispatchCertainty,'sent');
    assert.equal(JSON.parse(completed.controllerBinding)[1],'S3');
    const decoded = decodeSnapshot(raw,legacyAcpControllerEvidence);
    assert.equal(decoded.kind,'accepted');
    assert.deepEqual(json(decoded.value),original);

    const root = join(cwd,'state');
    const directory = operationDirectory(root,original.operationId);
    await mkdir(directory,{recursive:true});
    const destination = join(directory,basename(directory)+'.json');
    await copyFile(fixture,destination);
    const store = createOperationStateStore(root);
    try {
      await store.open();
      const reopened = await store.load(original.operationId);
      assert.deepEqual(json(reopened),original);
      const roundtrip = decodeSnapshot(encodeSnapshot(reopened,legacyAcpControllerEvidence),legacyAcpControllerEvidence);
      assert.equal(roundtrip.kind,'accepted');
      assert.deepEqual(json(roundtrip.value),original);
      const route = reopened.attempts.at(-1).route;
      assert.deepEqual(controllerContinuation(reopened.events,reopened.attempts,route,legacyAcpControllerEvidence),
        {attemptId:completed.outcome.attemptId,binding:completed.controllerBinding});
      assert.equal(await readFile(destination,'utf8'),raw);
    } finally { await store.close(); }
  }));
