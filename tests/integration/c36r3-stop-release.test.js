import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalStateStore } from '../../src/adapters/state/local-store.js';
import { createAuthorityGrant } from '../../src/main/index.js';
import { final, setup } from '../fixtures/application.js';
import { request } from '../fixtures/core.js';
import { decodeSnapshot, encodeSnapshot } from '../../src/core/snapshot.js';

for (const {realGrace,fault} of [
  {realGrace:false}, {realGrace:true}, {realGrace:false,fault:'before_commit'}, {realGrace:false,fault:'lost_ack'},
]) {
  test('C36R5-T03/T04/T06 close after grace while Stop commit is pending, real grace=' + realGrace + ', fault=' + (fault??'none'),
    {timeout:10000}, async () => {
      const directory = await mkdtemp(join(tmpdir(), 'ro-c36r5-stop-'));
      const local = createLocalStateStore(directory);
      const closing = Promise.withResolvers();
      const close = Promise.withResolvers();
      const stopWriting = Promise.withResolvers();
      const allowStop = Promise.withResolvers();
      const graceElapsed = Promise.withResolvers();
      let expireGrace;
      let stopWrites = 0;
      const fixture = setup({
        store:{...local,async commit(id,revision,snapshot,...args) {
          if (snapshot.events.at(-1)?.kind === 'operation.cancelled') {
            stopWrites++;
            stopWriting.resolve();
            await allowStop.promise;
            if (stopWrites === 1 && fault === 'before_commit') return {kind:'unavailable'};
            const result = await local.commit(id,revision,snapshot,...args);
            if (stopWrites === 1 && fault === 'lost_ack' && result.kind === 'committed') return {kind:'unavailable'};
            return result;
          }
          return local.commit(id,revision,snapshot,...args);
        }},
        schedule(ms,run) {
          if (ms !== 2000) return () => {};
          expireGrace = () => { run(); graceElapsed.resolve(); };
          const timer = realGrace ? setTimeout(expireGrace,ms) : undefined;
          return () => clearTimeout(timer);
        },
        provider:{
          async describe() { return {providerId:'fixture',maxConcurrency:1,capabilities:{}}; },
          async open() { return {}; },
          async invoke(_handle,invocation) { return final(invocation); },
          async cancel() {},
          async close() {
            closing.resolve();
            await close.promise;
            return {controllerBinding:'close-before-stop-ack'};
          },
        },
      });
      try {
        await local.open();
        const first = await fixture.api.submit(request());
        await closing.promise;
        const stop = fixture.api.cancel(first.operation.operationId).then(state=>state,error=>error);
        await stopWriting.promise;
        if (!realGrace) expireGrace();
        await graceElapsed.promise;
        // Drain ready continuations while the Store commit remains blocked.
        await new Promise(resolve => setImmediate(resolve));
        close.resolve();
        await new Promise(resolve => setImmediate(resolve));
        allowStop.resolve();
        const stopped = await stop;
        const endStatus = fault === 'before_commit' ? 'finished' : 'cancelled';
        if (fault) assert.equal(stopped.code,'STORE_UNAVAILABLE');
        else assert.equal(stopped.status,'cancelled');
        assert.equal(stopWrites,1);
        const completed = await first.completion;
        assert.equal(completed.status,endStatus);
        await fixture.api.close();
        await local.close();

        const storeUrl = new URL('../../src/adapters/state/local-store.js',import.meta.url).href;
        const fixtureUrl = new URL('../fixtures/application.js',import.meta.url).href;
        execFileSync(process.execPath,['--input-type=module','--eval',`
          import assert from 'node:assert/strict';
          import {createLocalStateStore} from ${JSON.stringify(storeUrl)};
          import {setup} from ${JSON.stringify(fixtureUrl)};
          const [directory,id,endStatus,fault] = process.argv.slice(1);
          const store = createLocalStateStore(directory);
          const fixture = setup({store,idPrefix:'r5-reopened-'});
          await store.open();
          try {
            const saved = await store.load(id);
            assert.equal(saved.status,endStatus);
            assert.equal(saved.attempts[0].outcome.terminal,'completed');
            assert.equal(saved.attempts[0].dispatchCertainty,'sent');
            assert.equal(saved.events.some(event => event.kind === 'controller.responded'),endStatus==='finished');
            assert.equal(saved.events.filter(event => event.kind === 'operation.cancelled').length,
              endStatus==='cancelled' ? 1 : 0);
            const bindings = fault==='lost_ack' ? [] : ['close-before-stop-ack'];
            assert.deepEqual(saved.events.flatMap(event => event.controllerBinding ? [event.controllerBinding] : []),
              bindings);
            const follow = await fixture.api.resume(id,{requestId:'r5-follow-up',text:'Continue'});
            assert.equal((await follow.completion).status,'finished');
            assert.equal(fixture.invocations[0].controllerBinding,bindings[0]);
          } finally {
            await fixture.api.close();
            await store.close();
          }
        `,directory,completed.operationId,endStatus,fault??''],{timeout:4000});
      } finally {
        allowStop.resolve();
        close.resolve();
        await fixture.api.close();
        await local.close();
        await rm(directory,{recursive:true,force:true});
      }
    });
}

for (const {ended,stopWaiting} of [
  {ended:false,stopWaiting:false}, {ended:false,stopWaiting:true},
  {ended:true,stopWaiting:false}, {ended:true,stopWaiting:true},
]) {
  test('Late Controller release, ended=' + ended + ', waiting follow-up cancelled=' + stopWaiting, {timeout: 6000}, async () => {
    const entered = Promise.withResolvers();
    const stopped = Promise.withResolvers();
    const closing = Promise.withResolvers();
    const release = Promise.withResolvers();
    const waiting = Promise.withResolvers();
    let expireGrace;
    const sent = [];
    const f = setup({
      maxInvocations: 5,
      maxConcurrentInvocations: 2,
      schedule(ms, expire) {
        if (ms === 2000 && !expireGrace) expireGrace = expire;
        else if (ms === 2000) waiting.resolve();
        return () => {};
      },
      provider: {
        async describe() { return {providerId:'fixture',maxConcurrency:2,capabilities:{}}; },
        async open() { return {}; },
        async invoke(handle, invocation) {
          sent.push(invocation);
          if (sent.length === 1) {
            handle.first = true;
            entered.resolve();
            return ended ? final(invocation) : stopped.promise;
          }
          return final(invocation);
        },
        async cancel() {
          const first = sent[0];
          stopped.resolve({...final(first), outcome:{...final(first).outcome,
            terminal:'cancelled',effect:'unknown',diagnostics:[{code:'CANCELLED'}]}});
        },
        async close(handle) {
          if (!handle.first) return;
          closing.resolve();
          await release.promise;
          return {controllerBinding:'confirmed-native-session'};
        },
      },
    });
    try {
      const first = await f.api.submit(request());
      await entered.promise;
      if (ended) await closing.promise;
      await f.api.cancel(first.operation.operationId);
      await closing.promise;
      expireGrace();
      const cancelled = await first.completion;
      assert.equal(cancelled.status,'cancelled');
      assert.equal(cancelled.attempts[0].outcome.terminal,ended?'completed':'cancelled');
      assert.equal(cancelled.events.some(event => event.kind === 'controller.responded'),false);
      const follow = await f.api.resume(cancelled.operationId,{requestId:'follow-up',text:'Continue'});
      await waiting.promise;
      assert.equal(sent.length,1);
      const neighbor = await f.api.submit(request({requestId:'neighbor'}));
      assert.equal((await neighbor.completion).status,'finished');
      assert.equal(sent.length,2);
      if (stopWaiting) {
        await f.api.cancel(cancelled.operationId);
        assert.equal((await follow.completion).status,'cancelled');
        assert.equal(sent.length,2);
      }
      release.resolve();
      const next = stopWaiting
        ? await f.api.resume(cancelled.operationId,{requestId:'third-turn',text:'Try again'})
        : follow;
      const finished = await next.completion;
      assert.equal(finished.status,'finished');
      assert.equal(sent.length,3);
      assert.equal(sent[2].controllerBinding,'confirmed-native-session');
      const receipts = finished.events.filter(event => event.kind === 'controller.released');
      assert.equal(receipts.length,1);
      assert.equal(receipts[0].attemptId,cancelled.attempts[0].attemptId);
      assert.deepEqual(finished.attempts[0].outcome,cancelled.attempts[0].outcome);
      assert.equal(decodeSnapshot(encodeSnapshot(finished)).kind,'accepted');
    } finally {
      release.resolve();
      await f.api.close();
    }
  });
}

for (const changedAuthority of [false, true]) {
  test('C36R3-T43 Controller binding after Store reopen, changed authority=' + changedAuthority, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ro-c36r3-authority-'));
    const createFixture = async (reference, idPrefix) => {
      const store = createLocalStateStore(directory);
      await store.open();
      const fixture = setup({
        idPrefix,
        store,
        authority: createAuthorityGrant({reference, origin:'user', profileIds:['primary']}),
        provider: {
          async describe() { return {providerId:'fixture', maxConcurrency:1, capabilities:{}}; },
          async open() { return {}; },
          async invoke(_handle, invocation) {
            sent.push(invocation);
            return final(invocation);
          },
          async close() { return {controllerBinding:'detached-session'}; },
        },
      });
      return {...fixture, store};
    };
    const sent = [];
    try {
      const first = await createFixture('authority-a', 'first-');
      let finished;
      try {
        finished = await (await first.api.submit(request())).completion;
        assert.equal(finished.status, 'finished');
        assert.ok(finished.events.some(event => event.controllerBinding === 'detached-session'));
      } finally {
        await first.api.close();
        await first.store.close();
      }
      const reference = changedAuthority ? 'authority-b' : 'authority-a';
      const next = await createFixture(reference, 'next-');
      try {
        const resumed = await (await next.api.resume(finished.operationId,{requestId:'follow-up',text:'Continue'})).completion;
        assert.equal(resumed.status, 'finished');
        assert.equal(sent.length, 2);
        assert.equal(sent[1].authorityRef, reference);
        assert.equal(sent[1].controllerBinding, changedAuthority ? undefined : 'detached-session');
      } finally {
        await next.api.close();
        await next.store.close();
      }
    } finally {
      await rm(directory, {recursive:true, force:true});
    }
  });
}

for (const lostAcknowledgement of [false,true]) {
  test('C36R4-T08 detached release survives Store failure and process reopen, lost ACK=' + lostAcknowledgement,
    {timeout:10000}, async () => {
      const directory = await mkdtemp(join(tmpdir(),'ro-c36r4-release-'));
      let armed = false;
      let renamed = false;
      let faults = 0;
      let expireGrace;
      const closing = Promise.withResolvers();
      const release = Promise.withResolvers();
      const acknowledged = Promise.withResolvers();
      const fail = () => {
        armed = false;
        faults++;
        throw new Error('Injected release commit failure');
      };
      const store = createLocalStateStore(directory, {
        ...fs,
        async rename(from,to) {
          if (armed && !lostAcknowledgement) fail();
          await fs.rename(from,to);
          if (armed) renamed = true;
        },
        async open(path,...args) {
          const file = await fs.open(path,...args);
          if (path === directory) {
            const sync = file.sync.bind(file);
            file.sync = async () => {
              if (armed && renamed) fail();
              await sync();
            };
          }
          return file;
        },
      });
      const fixture = setup({
        store:{...store,async commit(id,revision,snapshot,...args) {
          const result = await store.commit(id,revision,snapshot,...args);
          if (result.kind === 'committed' && snapshot.events.at(-1)?.kind === 'controller.released') {
            acknowledged.resolve();
          }
          return result;
        }},
        schedule(ms,expire) {
          if (ms === 2000) expireGrace ??= expire;
          return () => {};
        },
        provider:{
          async describe() { return {providerId:'fixture',maxConcurrency:1,capabilities:{}}; },
          async open() { return {}; },
          async invoke(_handle,invocation) { return final(invocation); },
          async cancel() {},
          async close() {
            closing.resolve();
            await release.promise;
            return {controllerBinding:'detached-after-fault'};
          },
        },
      });
      try {
        await store.open();
        let cancelled;
        try {
          const first = await fixture.api.submit(request());
          await closing.promise;
          await fixture.api.cancel(first.operation.operationId);
          expireGrace();
          cancelled = await first.completion;
          assert.equal(cancelled.status,'cancelled');
          assert.equal(cancelled.attempts[0].outcome.terminal,'completed');
          assert.equal(cancelled.events.some(event => event.kind === 'controller.released'),false);
          armed = true;
          release.resolve();
          await acknowledged.promise;
          assert.equal(faults,1);
        } finally {
          release.resolve();
          await fixture.api.close();
          await store.close();
        }
        const args = [directory,cancelled.operationId,JSON.stringify(cancelled.attempts[0].outcome)];
        const storeUrl = new URL('../../src/adapters/state/local-store.js',import.meta.url).href;
        const fixtureUrl = new URL('../fixtures/application.js',import.meta.url).href;
        execFileSync(process.execPath,['--input-type=module','--eval',`
          import assert from 'node:assert/strict';
          import {createLocalStateStore} from ${JSON.stringify(storeUrl)};
          import {setup} from ${JSON.stringify(fixtureUrl)};
          const [directory,id,outcome] = process.argv.slice(1);
          const store = createLocalStateStore(directory);
          const fixture = setup({store,idPrefix:'reopened-'});
          await store.open();
          try {
            const saved = await store.load(id);
            assert.equal(saved.events.filter(event => event.kind === 'controller.released').length,1);
            assert.deepEqual(saved.attempts[0].outcome,JSON.parse(outcome));
            const result = await (await fixture.api.resume(id,{requestId:'reopened-follow-up',text:'Continue'})).completion;
            assert.equal(result.status,'finished');
            assert.equal(fixture.invocations.length,1);
            assert.equal(fixture.invocations[0].controllerBinding,'detached-after-fault');
          } finally {
            await fixture.api.close();
            await store.close();
          }
        `,...args],{timeout:4000});
      } finally {
        await rm(directory,{recursive:true,force:true});
      }
    });
}
