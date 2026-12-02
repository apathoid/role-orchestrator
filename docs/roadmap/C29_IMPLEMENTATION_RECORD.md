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

Every job uses baseline Nix/Node 24 devShell and locked npm install with ignore-scripts, pinned action commits, full history, no persisted checkout credentials, independent concurrency and lock immutability verification. Resource probes do not compete on the same runner. Preserve failure semantics; timer inventory remains diagnostic. No native credentials required. C27 comparator is invoked indirectly by the existing C21 script through a detached worktree at `4c04f6799cf41bd752a82a603d890d2dbbef2c1e`; its historical equality contract is not reinterpreted as a post-C28 default-context requirement. NO CHANGE to this indirect invocation, the stable script paths and the explicit npm/Nix allowlist mechanism (the lists themselves now include the new user documentation); moving or deduplicating those mechanisms adds risk without a demonstrated benefit. NO CHANGE to direct Node setup: Nix remains the verified equivalent toolchain. No new dependencies, runtime stages or CI scheduler.

## Actual CI measurements (GitHub Jobs API, UTC, 2026-12-02)

| Metric | Baseline #46808220657 | Split + guides at 10232ed3 |
|---|---:|---:|
| Full feedback wall time (run creation to last workflow completion) | 371 s | 119 s |
| Queue delay from run creation to job start | 3 s | 3–4 s |
| Setup from job start through locked npm installation | 27 s | 25–35 s per job; 423 s total |
| Sum of job durations (unrounded runner time) | 368 s (6.13 min) | 786 s (13.10 min) |
| Jobs | 1 | 14 |

First split checkpoint also succeeded in 142 s. The old duplicate root aggregate took 91 s in the baseline job. Time to static result was 35 s after creation (baseline static step end 04:13:22) versus 45 s (static workflow completion); these are different boundaries and not proof of faster static execution. The value is independent completion, targeted reruns and shorter full feedback, not universal cost reduction. Parallel jobs repeat setup and increase summed runner time (approximately 2.14x in this sample); billing depends on account/runner rounding and cache. This is a small observed sample on GitHub runners, not controlled cache/hardware benchmarking. No performance threshold or guarantee. Further final-revision measurements require actual completed runs.

## Documentation inventory

Public README, user guides, contributing and engineering entrypoints are English. Current subject specifications preserve R/A/M IDs, original contracts and later amendments; the English translation and thematic organization have been implemented; independent semantic preservation review remains required. Original status (391763 bytes), plan (101359 bytes) and native record (86995 bytes) are retained at original blob identity in same-directory archives; historical cluster plans keep their paths. Current status, active plan and native navigation are separate English entrypoints. No historical closure is inferred.

## Outstanding verification

Required master branch-protection details return HTTP 403 (rulesets listing empty); required-check transition UNVERIFIED. Local checkout DNS unavailable, so CI provides actual engineering execution. Independent preservation review has not yet been obtained; executor self-review is not independent review. Real native scenarios remain UNVERIFIED and outside C29 runtime-change scope. Later revisions require their own exact-SHA results; no intermediate PASS transfers automatically.

## Documentation transition regression

At `fe17a57a14386f9939a39fb309dec8e884f2098d`, [regression #46815390873](https://github.com/apathoid/role-orchestrator/actions/runs/46815390873) failed in acceptance `handoff preserves permanent knowledge and all four executable regression suites`: the assertion required a Russian `Следующий шаг` label in STATUS. The test retains the same nonempty next-action requirement with the English `Next agreed action:` marker; other assertions and product matrix are unchanged. Static, comparative, resources and distribution succeeded on that SHA. This is a genuine failed checkpoint, not an accepted revision; the updated test requires GREEN on a subsequent revision.

## Verified documentation and package checkpoint

At `7d9eade2fb32c48b4b5e6a47c8bae5b8f6ba13a5`, all fourteen jobs in five workflows finished successfully on the same SHA: [static](https://github.com/apathoid/role-orchestrator/actions/runs/46816771176), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46816771269), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46816771168), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46816771225), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46816771204). Foundation 4/4, core 31/31, contracts 134/134, integration 752/752, acceptance 4/4 (925/925), Linux PTY 15/15. Static validated 33 requirements, 179 scenarios, 4 migration criteria and 209 local links/anchors. Both npm pack/removal and installed Nix package validated 19 distributed Markdown files and 80 local links. The acceptance assertion described above is GREEN at this revision. The immediately preceding b12c4c9d revision had one successful resource workflow and four cancelled superseded workflows; it is not PASS.

The local-link validation is deliberately limited to repository Markdown syntax in use: inline links, ATX headings, explicit anchors, duplicate heading suffixes, fenced-code exclusion. It does not claim general GitHub-renderer equivalence or remote-link availability. Historical text is not subjected to a new semantic rewriting gate.

### Additional comparable measurement

The second complete split checkpoint with the new documentation checks ran 05:23:35–05:26:02 UTC (147 s workflow wall time, 146 s to last job result), with 3–20 s queue, 25–34 s setup per job, 417 s total setup and 764 s total job duration (12.73 unrounded runner-minutes). The previous split+guides sample was 119 s / 13.10 runner-minutes; baseline was 371 s / 6.13 runner-minutes. Different cache state and job queuing limit causal claims.

| Result | Baseline time to last relevant step (s) | New time to independent completed job(s) (s) |
|---|---:|---:|
| Static | 35 | 52 |
| Foundation/core | 53 | 57 |
| Contracts | 81 | 88 |
| Integration | 141 | 110 |
| Acceptance | 176 | 54 |
| Linux PTY | 175 | 61 |
| Comparative | 346 | 146 |
| Resources | 164 | 51 |
| Distribution | 368 | 79 |

Baseline step timings include preceding serial work and omit final job cleanup; new timings include job cleanup. No universal acceleration or cheaper execution is claimed. Independent jobs are addressable for rerun; an acceptance-only failure was actually observed at fe17a57a while the other workflows passed. Separate workflow concurrency also superseded only earlier runs in their own categories.

### Scope comparison and documentation organization

Git tree comparison against the implementation baseline found zero changes under src/, no change to flake.lock or package-lock.json, no change to tests/ACCEPTANCE_MATRIX.md, and exactly one test file change (STATUS marker assertion). package.json differs only in the distributed files allowlist, not scripts, exports, bin, engines or dependencies. The original STATUS, IMPLEMENTATION_PLAN and NATIVE_ACCEPTANCE blobs are preserved at the *_HISTORY paths. Historical cluster files are unchanged. Current STATUS and active plan replace approximately 392 KB and 101 KB of historical reporting with concise navigation; archived content remains reachable. The follow-up thematic reorganization groups existing translated sections by mechanism (ownership, decisions/correction, context/evidence, recovery/resources, native transport and user interaction); section bodies, literal original heading text and legacy anchors are retained. The next revision must be tested separately.

### Engineering criteria disposition

This is executor evidence, not independent review or final acceptance. The plan remains the sole definition of C29-E01–E24.

| Criteria | Disposition and evidence |
|---|---|
| E01–E06 | Implemented: baseline mapping, public/engineering entrypoints and preserved original history. |
| E07–E08 | Implemented English subject specifications and decision rationale, with thematic organization and retained amendment provenance; independent contract-preservation review UNVERIFIED. |
| E09–E10 | Engineering instructions updated; no native discovery/runtime changes; exact R/A/M checks green and product acceptance matrix unchanged. |
| E11–E12 | Baseline script modes and fixed references retained; original aggregate remains five sequential independent process invocations, already individually run by baseline CI. Same commands now run independently once; consistency check and full regression GREEN on checkpoint. |
| E13 | Five workflows implemented and independently observed. Required-check settings remain UNVERIFIED (HTTP 403). Repository owner must confirm ruleset/branch-protection configuration, remove the obsolete required specification-and-nix check where configured and require applicable replacement job names; do not weaken rules. |
| E14–E15 | Historical comparisons preserved, actual CI GREEN on checkpoint, genuine acceptance RED and targeted diagnostics retained; cancelled runs not PASS. |
| E16–E17 | Actual npm/Nix artifact navigation, distribution exclusions and local links/anchors GREEN on checkpoint; later thematic revision requires fresh checks. |
| E18 | Source, runtime graph, manifest contract, locks and acceptance matrix unchanged; no Host mechanism added. |
| E19 | Actual baseline and multiple split measurements recorded above, with limits. |
| E20 | UNVERIFIED: independent preservation and regression review not obtained. |
| E21–E23 | Main current documentation translated, historical Russian text retained, new records English. E22 semantic equivalence requires independent review. |
| E24 | No new runtime gate, parallel specification, permanent inventory registry, scheduler or benchmark framework. |

No local checkout or local aggregate test invocation was possible because Git access from the execution container failed DNS. CI executed the exact constituent commands, including actual distribution checks and the unchanged comparative/resource probes. Native acceptance remains UNVERIFIED. Do not mark C29 accepted until the final SHA, required-check transition and independent review are verified.
