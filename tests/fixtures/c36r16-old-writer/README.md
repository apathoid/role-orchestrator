# C36 R16 legacy receipt compatibility control

`known-restriction-shutdown-fresh-success.json` is the unmodified snapshot
produced by the R15 writer at commit
`40ecb48c81daa97aeb61699843acb87b7a0af46f`, Node 24.24.0, its locked
ACP SDK 2.12.1 and the actual R15 synthetic SDK lifecycle peer. The
absolute `/tmp/role-orchestrator-check-runs/tmp/p1audit-old-*` path is the
isolated synthetic run's cwd, not a user's workspace. It was intentionally
not normalized. The test only reads the path as an opaque binding.

To reproduce the semantic history in a disposable checkout, archive that
commit (including its locked dependencies) and use the
`tests/integration/c36r15-acp-lifecycle.test.js` test helper. Add an optional
`closeAt` field to the helper's `run` options; replace its existing
`await api.cancel(id)` with:

```js
if (closeAt === 'shutdown') await api.close();
else await api.cancel(id);
```

Append and run this test in that disposable old checkout (the destination
is an explicitly selected output file outside the owned temporary run):

```js
test('old writer fresh after non-addressed cancellation', linux, () =>
  withOwnedRun('p1audit-old', async cwd => {
    const { run } = await scenario(cwd);
    completed(await run('resume'), 'S1', 'new');
    const stopped = await run('resume', {
      failure:'missing-stop-set', stopAt:'setter-held'
    });
    assert.equal(stopped.state.status,'cancelled');
    const held = await run('resume', {
      failure:'initialize-stop', stopAt:'initialize', closeAt:'shutdown'
    });
    assert.equal(held.state.status,'cancelled');
    const next = await run('resume');
    completed(next,'S3','new');
    await writeFile(process.env.SNAPSHOT_DEST,
      encodeSnapshot(next.persisted,legacyAcpControllerEvidence));
  }));
```

R15 accepted the restriction of S2 after addressed Stop, then incorrectly
allowed S3 after non-addressed cancellation before restoration. The
historical S3 successful prompt and close must remain readable and form a
genuine later completed line. This fixture is not permission to reproduce
the old writer's faulty admission decision in a new operation.
