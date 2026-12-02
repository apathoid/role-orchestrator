# C29 implementation record

This is engineering evidence for C29, not an additional normative specification or acceptance matrix. The [approved plan](C29_REPOSITORY_ORGANIZATION_AND_CI_ARCHITECTURE.md) defines the criteria. No master merge.

## Baseline and verified intermediate checkpoints

| Revision | Result and scope |
|---|---|
| `e207a4fc9a417c12a49007e8c2b0d2db0faf6ecd` | [Monolithic baseline CI #46808220657](https://github.com/apathoid/role-orchestrator/actions/runs/46808220657) SUCCESS |
| `d148078b8be9100e3bc616502e684209c460dac7` | Five independent workflows SUCCESS: [static](https://github.com/apathoid/role-orchestrator/actions/runs/46813347224), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46813347217), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46813347216), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46813347215), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46813347264) |
| `10232ed36a6206c249e18e8deee7d79a79b00b2d` | Five independent workflows SUCCESS with public English guides, engineering entrypoints and packaging changes; exact links in [STATUS](STATUS.md) |

## Inventory and preservation

The baseline had one `specification-and-nix` job. Its [immutable workflow](https://github.com/apathoid/role-orchestrator/blob/e207a4fc9a417c12a49007e8c2b0d2db0faf6ecd/.github/workflows/ci.yml) and [manifest](https://github.com/apathoid/role-orchestrator/blob/e207a4fc9a417c12a49007e8c2b0d2db0faf6ecd/package.json) preserve exact commands, modes, pins and prerequisites. Current [scripts index](../../scripts/README.md) and workflows group the same properties. Mapping:

| Baseline execution | Destination |
|---|---|
| Specification links, checkJs, import boundaries | static-contracts |
| Foundation, core, provider contracts, integration with exact failure output, acceptance, Linux PTY and explicit native readiness caveat | foundation-core, provider-contracts, integration, acceptance, linux-pty |
| Full root suite duplicate | Same five constituent npm commands above, each once; local aggregate retained and checked for equivalence |
| C28 same-snapshot, C17 deterministic, C21 A/B/C, C17R preparation/diagnostics | controller-context |
| C15 default and --c15r, C15R actual SDK transcript, graphical R1/R2 and --r2 | presentation-transport |
| C15R.6 permission/form, R6R pattern subprocess/bounded worker, final cancellation, C24 no-feature and C24-R2 pinned baseline | interaction |
| C18N ordinary MCP, C18N-R ToolPort/preflight (GC) | mcp-resources |
| C20 timer inventory and durable scale (GC) | operation-scale |
| C20-R ACP capture scale (actual SDK, GC) | acp-resources |
| Package/removal, contents/public import, reproducible npm archive/checksum | npm-distribution |
| Nix flake/build, installed package outside checkout, NixOS evaluation, Nix store archive metadata | nix-distribution |

Every job uses baseline Nix/Node 24 devShell and locked npm install with ignore-scripts, pinned action commits, full history, no persisted checkout credentials, independent concurrency and lock immutability verification. Resource probes do not compete on the same runner. Preserve failure semantics; timer inventory remains diagnostic. No native credentials required. C27 comparator is invoked indirectly by the existing C21 script through a detached worktree at `4c04f6799cf41bd752a82a603d890d2dbbef2c1e`; its historical equality contract is not reinterpreted as a post-C28 default-context requirement. NO CHANGE to this indirect invocation, the stable script paths and the explicit npm/Nix allowlists; moving or deduplicating those mechanisms adds risk without a demonstrated benefit. NO CHANGE to direct Node setup: Nix remains the verified equivalent toolchain. No new dependencies, runtime stages or CI scheduler.

## Actual CI measurements (GitHub Jobs API, UTC, 2026-12-02)

| Metric | Baseline #46808220657 | Split + guides at 10232ed3 |
|---|---:|---:|
| Full feedback wall time (run creation to last workflow completion) | 371 s | 119 s |
| Queue delay from run creation to job start | 3 s | 3–4 s |
| Setup from job start through locked npm installation | 27 s | 25–35 s per job; 423 s total |
| Sum of job durations (unrounded runner time) | 368 s (6.13 min) | 786 s (13.10 min) |
| Jobs | 1 | 14 |

First split checkpoint also succeeded in 142 s. The old duplicate root aggregate took 91 s in the baseline job. Time to static result fell from 35 s after creation (baseline static step end 04:13:22) to 45 s (static workflow completion); these are different boundaries and not proof of faster static execution. The value is independent completion, targeted reruns and shorter full feedback, not universal cost reduction. Parallel jobs repeat setup and increase summed runner time (approximately 2.14x in this sample); billing depends on account/runner rounding and cache. This is a small observed sample on GitHub runners, not controlled cache/hardware benchmarking. No performance threshold or guarantee. Further final-revision measurements require actual completed runs.

## Documentation inventory

Public README, user guides, contributing and engineering entrypoints are English. Current subject specifications preserve R/A/M IDs, original contracts and later amendments; normative translation and anchor review must be completed before claiming C29 acceptance. Original status (391763 bytes), plan (101359 bytes) and native record (86995 bytes) are retained at original blob identity in same-directory archives; historical cluster plans keep their paths. Current status, active plan and native navigation are separate English entrypoints. No historical closure is inferred.

## Outstanding verification

Required master branch-protection details return HTTP 403 (rulesets listing empty); required-check transition UNVERIFIED. Local checkout DNS unavailable, so CI provides actual engineering execution. Independent preservation review has not yet been obtained; executor self-review is not independent review. Real native scenarios remain UNVERIFIED and outside C29 runtime-change scope. Later revisions require their own exact-SHA results; no intermediate PASS transfers automatically.

## Documentation transition regression

At `fe17a57a14386f9939a39fb309dec8e884f2098d`, [regression #46815390873](https://github.com/apathoid/role-orchestrator/actions/runs/46815390873) failed in acceptance `handoff preserves permanent knowledge and all four executable regression suites`: the assertion required a Russian `Следующий шаг` label in STATUS. The test retains the same nonempty next-action requirement with the English `Next agreed action:` marker; other assertions and product matrix are unchanged. Static, comparative, resources and distribution succeeded on that SHA. This is a genuine failed checkpoint, not an accepted revision; the updated test requires GREEN on a subsequent revision.
