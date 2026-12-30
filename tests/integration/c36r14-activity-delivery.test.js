import assert from 'node:assert/strict';
import test from 'node:test';
import {createActivityStream} from '../../src/application/activity.js';
import {createBoundedDelivery, deliveryMaxBytes} from '../../src/application/delivery.js';

const source = (attemptId, operationId = 'op') => ({operationId, attemptId, profileId:'fixture', providerId:'fixture'});
const publish = (report, payload) => report({kind:'reasoning', payload});
const tick = () => new Promise(resolve => setImmediate(resolve));

for (const held of [false, true]) {
  for (const overflow of [127, 128, 200, 'oversize']) {
    test(`C36R14 T20 audience isolation at ${overflow}, held=${held}`, async () => {
      const stream = createActivityStream();
      const all = [], noisy = [], quiet = [], unrelated = [];
      const subscriptions = [
        stream.subscribe({operationId:'op'}, event => all.push(event)),
        stream.subscribe(source('X'), event => noisy.push(event)),
        stream.subscribe(source('Y'), event => quiet.push(event)),
        stream.subscribe({operationId:'other'}, event => unrelated.push(event)),
      ];
      const x = stream.bind(source('X'), () => true);
      const y = stream.bind(source('Y'), () => true);
      const z = stream.bind(source('Z', 'other'), () => true);
      const release = held ? stream.hold('op') : () => {};
      if (overflow === 'oversize') publish(x, 'x'.repeat(deliveryMaxBytes));
      else for (let i = 1; i <= overflow; i++) publish(x, i);
      publish(y, 'Y');
      publish(z, 'Z');
      await tick();
      if (held) assert.deepEqual([all, noisy, quiet], [[], [], []]);
      assert.deepEqual(unrelated.map(event => event.payload), ['Z']);
      release();
      assert.deepEqual(await Promise.all(subscriptions.map(sub => sub.finish())), [0, 0, 0, 0]);
      assert.deepEqual(quiet.map(event => event.payload), ['Y']);
      const retained = overflow === 'oversize' ? 0 : 127;
      assert.deepEqual(noisy.slice(0, retained).map(event => event.payload),
        Array.from({length:retained}, (_, index) => index + 1));
      if (overflow === 127) assert.equal(noisy.length, 127);
      else {
        const last = overflow === 'oversize' ? 1 : overflow;
        assert.deepEqual(noisy.at(-1), {kind:'gap', operationId:'op', attemptId:'X', reason:'overflow',
          droppedCount:last - retained, sequenceRange:{first:retained + 1, last}});
      }
      const gap = all.at(-1);
      assert.equal(gap.kind, 'gap');
      assert.equal(gap.droppedCount, (overflow === 'oversize' ? 1 : overflow) - retained + 1);
      assert.deepEqual(gap.sequenceRange, overflow === 127 ? {first:1, last:1} : undefined);
      assert.equal(gap.attemptId, overflow === 127 ? 'Y' : undefined);
      stream.close();
    });
  }
}

test('C36R14 T21 held data shares the occupied FIFO and keeps its original admission decision', async () => {
  const stream = createActivityStream(), received = [];
  const handler = Promise.withResolvers(), entered = Promise.withResolvers();
  const subscription = stream.subscribe(source('X'), async event => {
    received.push(event);
    if (event.payload === 1) {
      entered.resolve();
      await handler.promise;
    }
  });
  const report = stream.bind(source('X'), () => true);
  publish(report, 1);
  await entered.promise;
  for (let i = 2; i <= 100; i++) publish(report, i);
  const release = stream.hold('op');
  for (let i = 101; i <= 128; i++) publish(report, i);
  handler.resolve();
  await tick();
  assert.equal(received.length, 100);
  release();
  assert.equal(await subscription.finish(), 0);
  assert.deepEqual(received.slice(0, -1).map(event => event.payload),
    Array.from({length:127}, (_, index) => index + 1));
  assert.deepEqual(received.at(-1).sequenceRange, {first:128, last:128});
  stream.close();
});

for (const extra of [0, 1]) {
  test(`C36R14 T21 held UTF-8 budget with busy listener and ${extra} excess byte`, async () => {
    const stream = createActivityStream(), received = [];
    const handler = Promise.withResolvers(), entered = Promise.withResolvers();
    const subscription = stream.subscribe({operationId:'op'}, async event => {
      received.push(event);
      if (event.sequence === 1) {
        entered.resolve();
        await handler.promise;
      }
    });
    const who = source('X'), report = stream.bind(who, () => true);
    const bytes = (sequence, payload) => Buffer.byteLength(JSON.stringify({
      ...who, source:'provider_activity', sequence, kind:'reasoning', payload,
    }));
    const first = '🌍'.repeat(1000);
    const remaining = deliveryMaxBytes - bytes(1, first) - bytes(2, '');
    const second = '🌍'.repeat(Math.floor(remaining / 4)) + 'x'.repeat(remaining % 4 + extra);
    publish(report, first);
    await entered.promise;
    const release = stream.hold('op');
    publish(report, second);
    // The first callback releases its bytes before Stop admission settles.
    handler.resolve();
    await tick();
    assert.equal(received.length, 1);
    release();
    assert.equal(await subscription.finish(), 0);
    assert.equal(received.length, 2);
    if (extra) assert.deepEqual(received[1].sequenceRange, {first:2, last:2});
    else assert.equal(received[1].payload, second);
    stream.close();
  });
}

test('C36R14 T22 pending gap combines held drops without inventing a continuous range', async () => {
  const stream = createActivityStream(), received = [];
  const sub = stream.subscribe({operationId:'op'}, event => received.push(event));
  const owner = new AbortController();
  const report = stream.bind(source('X'), () => true, undefined, owner.signal);
  const oversize = 'x'.repeat(deliveryMaxBytes);
  publish(report, oversize);
  const release = stream.hold('op');
  publish(report, undefined);
  publish(report, 'dropped after malformed sequence');
  await tick();
  assert.deepEqual(received, []);
  release();
  assert.equal(await sub.finish(), 0);
  assert.deepEqual(received, [{kind:'gap', operationId:'op', droppedCount:2, reason:'overflow'}]);
  stream.close();
});

test('C36R14 T23 nested Stops discard only the invalidated owner and preserve surviving FIFO', async () => {
  const stream = createActivityStream(), received = [], detached = [], late = [];
  const kept = stream.subscribe({operationId:'op'}, event => received.push(event));
  const removed = stream.subscribe({operationId:'op'}, event => detached.push(event));
  const old = new AbortController(), active = new AbortController(), other = new AbortController();
  const oldReport = stream.bind(source('old'), () => true, undefined, old.signal);
  const activeReport = stream.bind(source('active'), () => true, undefined, active.signal);
  const otherReport = stream.bind(source('other'), () => true, undefined, other.signal);
  const outer = stream.hold('op');
  publish(oldReport, 'finished before admission');
  stream.retireHeld('op', old.signal);
  const inner = stream.hold('op');
  publish(activeReport, 'suppressed');
  const joined = stream.subscribe({operationId:'op'}, event => late.push(event));
  removed();
  publish(otherReport, 'survives');
  const completion = kept.finish();
  stream.discardHeld('op', old.signal);
  stream.discardHeld('op', active.signal);
  active.abort();
  publish(activeReport, 'ignored after abort');
  outer();
  outer();
  await tick();
  assert.deepEqual(received, []);
  assert.deepEqual(late, []);
  publish(otherReport, 'after finish');
  inner();
  assert.equal(await completion, 0);
  assert.equal(await joined.finish(), 0);
  assert.deepEqual(received.map(event => event.payload), ['finished before admission', 'survives']);
  assert.deepEqual(late.map(event => event.payload), ['survives', 'after finish']);
  assert.deepEqual(detached, []);
  stream.close();
});

test('C36R14 T23 an accepted Stop subtracts only its own losses from the pending gap', async () => {
  const stream = createActivityStream(), received = [];
  const sub = stream.subscribe({operationId:'op'}, event => received.push(event));
  const cancelled = new AbortController(), independent = new AbortController();
  const x = stream.bind(source('X'), () => true, undefined, cancelled.signal);
  const y = stream.bind(source('Y'), () => true, undefined, independent.signal);
  const release = stream.hold('op');
  for (let i = 0; i < 200; i++) publish(x, i);
  publish(y, 'outside current capacity');
  stream.discardHeld('op', cancelled.signal);
  cancelled.abort();
  release();
  assert.equal(await sub.finish(), 0);
  assert.deepEqual(received, [{kind:'gap', operationId:'op', attemptId:'Y', droppedCount:1,
    sequenceRange:{first:1, last:1}, reason:'overflow'}]);
  stream.close();
});

test('C36R14 T23 refused Stop releases FIFO once across listener reentry and failure', async () => {
  const stream = createActivityStream(), received = [];
  const report = stream.bind(source('X'), () => true);
  const sub = stream.subscribe({operationId:'op'}, event => {
    received.push(event.payload);
    if (event.payload === 'first') {
      const release = stream.hold('op');
      publish(report, 'reentered');
      release();
      throw new Error('listener failure');
    }
  });
  const release = stream.hold('op');
  publish(report, 'first');
  publish(report, 'second');
  release();
  await tick();
  assert.equal(await sub.finish(), 1);
  assert.deepEqual(received, ['first', 'second', 'reentered']);
  stream.close();
});

for (const accepted of [false, true]) {
  test(`C36R14 T23 presentation FIFO during Stop, accepted=${accepted}`, async () => {
    const stream = createActivityStream(), received = [];
    const delivery = createBoundedDelivery(value => received.push(value),
      prior => (prior ?? 0) + 1, (prior, extra) => prior + extra);
    const subscription = stream.attach({operationId:'op'}, {...delivery,
      enqueue: (event, bytes, deferred) => delivery.enqueue(event.payload, bytes, deferred)});
    const owner = new AbortController();
    const report = stream.bind(source('X'), () => true, () => delivery.enqueue('ready', 5), owner.signal);
    const release = stream.hold('op');
    publish(report, 'activity');
    delivery.enqueue('terminal', 8);
    await tick();
    assert.deepEqual(received, ['ready']);
    if (accepted) {
      stream.discardHeld('op', owner.signal);
      owner.abort();
    }
    release();
    assert.equal(await subscription.finish(), 0);
    assert.deepEqual(received, accepted ? ['ready', 'terminal'] : ['ready', 'activity', 'terminal']);
    stream.close();
  });
}

test('C36R14 T23 finish timeout closes a deferred subscription and records omissions once', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const stream = createActivityStream(), received = [];
  const sub = stream.subscribe({operationId:'op'}, event => received.push(event));
  const report = stream.bind(source('X'), () => true);
  const release = stream.hold('op');
  publish(report, 'held');
  publish(report, 'x'.repeat(deliveryMaxBytes));
  const completion = sub.finish();
  assert.equal(sub.finish(), completion);
  t.mock.timers.tick(250);
  assert.equal(await completion, 2);
  release();
  await tick();
  assert.deepEqual(received, []);
  stream.close();
});
