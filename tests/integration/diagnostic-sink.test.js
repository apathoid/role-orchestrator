import assert from 'node:assert/strict';
import { appendFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { createNdjsonSink } from '../../src/adapters/state/ndjson-diagnostics.js';
import { withOwnedRun } from '../../scripts/owned-run.mjs';

const streamFile = /^diagnostics-[a-f0-9-]+\.ndjson(?:\.\d+)?$/u;

const event = n => ({
  schemaVersion: 1, eventId: String(n), receivedAt: n, sequence: n,
  level: 'info', component: 'fixture', eventName: 'test.event',
  operationId: 'op', reasonCode: 'OBSERVED',
});

test('C11.2 NDJSON rotation caps disk usage and maintains per-file JSON records', () =>
  withOwnedRun('C11-sink', async directory => {
    const sink = createNdjsonSink({ directory, maxFileBytes: 230, retainedFiles: 2 });
    for (let i = 0; i < 20; i++) sink.emit(event(i));
    await sink.flush();
    const files = (await readdir(directory)).filter(x => streamFile.test(x));
    assert.ok(files.length > 0 && files.length <= 3);
    for (const file of files) {
      const body = await readFile(join(directory, file), 'utf8');
      assert.ok(Buffer.byteLength(body) <= 230);
      for (const line of body.trim().split('\n')) assert.equal(JSON.parse(line).schemaVersion, 1);
    }
  }));

test('C11.2 overflow and slow writer do not block emit or hang flush', () =>
  withOwnedRun('C11-slow-sink', async directory => {
    const pending = Promise.withResolvers();
    const errors = [];
    const sink = createNdjsonSink({ directory, queueSize: 1, flushDeadlineMs: 5,
      stderr: { write: x => errors.push(x) }, writeLine: () => pending.promise });
    sink.emit(event(1));
    sink.emit(event(2));
    sink.emit(event(3));
    assert.ok(sink.stats().dropped >= 1);
    await sink.flush();
    assert.ok(errors.some(x => x.includes('dropped=')));
    pending.resolve();
  }));

test('C11.2 unavailable path and failed disk writer are isolated', () =>
  withOwnedRun('C11-disk-sink', async directory => {
    const errors = [];
    const sink = createNdjsonSink({ directory, stderr: { write: x => errors.push(x) },
      writeLine: async () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } });
    sink.emit(event(1));
    await sink.flush();
    assert.deepEqual(sink.stats(), { dropped: 0, failed: 1 });
    assert.ok(errors.length);
    const file = join(directory, 'unusable');
    await writeFile(file, 'regular file, not a directory');
    const invalid = createNdjsonSink({ directory: join(file, 'child'), stderr: { write: x => errors.push(x) } });
    invalid.emit(event(2));
    await invalid.flush();
    assert.equal(invalid.stats().failed, 1);
    assert.ok(errors.some(x => x.includes('failed=')));
  }));

test('C11 review P2-1: ten thousand disk failures produce bounded stderr and one final total', () =>
  withOwnedRun('C11-mass-error', async directory => {
    const lines = [];
    const sink = createNdjsonSink({ directory, queueSize: 10_100,
      stderr: { write: line => { lines.push(line); return true; } },
      writeLine: async () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } });
    for (let i = 0; i < 10_000; i++) sink.emit(event(i));
    await sink.flush();
    await sink.flush();
    assert.deepEqual(sink.stats(), { dropped: 0, failed: 10_000 });
    assert.ok(lines.length <= 2, 'stderr lines must not scale with the failure count');
    assert.equal(lines.filter(line => line.includes('flush summary')).length, 1);
    assert.match(lines.at(-1), /failed=10000/);
  }));

test('C11 review P2-1: backpressured stderr does not accumulate further warnings', () =>
  withOwnedRun('C11-stderr-backpressure', async directory => {
    let writes = 0;
    const sink = createNdjsonSink({ directory, queueSize: 11,
      stderr: { write: () => { writes++; return false; } },
      writeLine: async () => { throw Error('disk full'); } });
    for (let i = 0; i < 10; i++) sink.emit(event(i));
    await sink.flush();
    assert.equal(writes, 1);
    assert.equal(sink.stats().failed, 10);
  }));


test('C30 A191: independent sinks rotate only their own streams and preserve older logs', () =>
  withOwnedRun('C30-diagnostic-streams', async directory => {
    await writeFile(join(directory, 'diagnostics.ndjson'), 'legacy\n');
    await writeFile(join(directory, 'diagnostics.ndjson.1'), 'legacy archive\n');
    let firstPath;
    const first = createNdjsonSink({ directory, maxFileBytes: 230, retainedFiles: 2, flushDeadlineMs: 5000,
      writeLine: async (path, line) => { firstPath = path; await appendFile(path, line, { mode: 0o600 }); } });
    const second = createNdjsonSink({ directory, maxFileBytes: 230, retainedFiles: 2, flushDeadlineMs: 5000 });
    for (let i = 0; i < 10; i++) {
      first.emit({ ...event(i), operationId: 'first' });
      second.emit({ ...event(i), operationId: 'second' });
    }
    await first.flush();
    assert.ok(firstPath);
    const firstBase = basename(firstPath);
    const before = new Map();
    for (const file of (await readdir(directory)).filter(name => name === firstBase || name.startsWith(firstBase + '.'))) {
      before.set(file, await readFile(join(directory, file), 'utf8'));
    }
    assert.ok(before.size > 0);
    for (let i = 10; i < 20; i++) second.emit({ ...event(i), operationId: 'second' });
    await second.flush();
    assert.deepEqual(first.stats(), { dropped: 0, failed: 0 });
    assert.deepEqual(second.stats(), { dropped: 0, failed: 0 });

    const streams = new Map();
    for (const file of (await readdir(directory)).filter(name => streamFile.test(name))) {
      const content = await readFile(join(directory, file), 'utf8');
      assert.ok(Buffer.byteLength(content) <= 230);
      const events = content.trim().split('\n').map(line => JSON.parse(line));
      const base = file.replace(/\.ndjson\.\d+$/u, '.ndjson');
      const stream = streams.get(base) ?? { files: 0, operations: new Set(), ids: [] };
      stream.files++;
      for (const record of events) {
        stream.operations.add(record.operationId);
        stream.ids.push(record.eventId);
      }
      streams.set(base, stream);
    }
    assert.equal(streams.size, 2);
    for (const stream of streams.values()) {
      assert.ok(stream.files >= 1 && stream.files <= 3);
      assert.equal(stream.operations.size, 1);
      const [operationId] = stream.operations;
      assert.ok(stream.ids.includes(operationId === 'first' ? '9' : '19'));
    }
    assert.deepEqual(new Set([...streams.values()].flatMap(stream => [...stream.operations])), new Set(['first', 'second']));
    for (const [file, content] of before) {
      assert.equal(await readFile(join(directory, file), 'utf8'), content);
    }
    assert.equal(await readFile(join(directory, 'diagnostics.ndjson'), 'utf8'), 'legacy\n');
    assert.equal(await readFile(join(directory, 'diagnostics.ndjson.1'), 'utf8'), 'legacy archive\n');
  }));
