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


## C29-R — Repository preservation and verification corrections (2026-12-02)

Correction baseline: `0da53cb983d4d57e1599b5ceec7d2a6edbc80603`. Independent C29 review: architecture APPROVED, implementation CHANGES REQUESTED (P1.1, P2.1–P2.5, P3.2; P3.1 nonblocking). No new product criteria or runtime authorization. Original baseline all 14 jobs SUCCESS: [static](https://github.com/apathoid/role-orchestrator/actions/runs/46817341619), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46817341601), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46817341630), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46817341566), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46817341576). Wall time 127 s (788 s total job duration), 925/925 root, 15/15 PTY.

### P1.1 — Current C27 obligations, not historical equality

Sources: [C27 plan](C27_MODEL_FACING_CONTEXT_EFFICIENCY.md), [C28 plan](C28_MODEL_OWNED_KNOWLEDGE_EXCHANGE.md), [R/A/M matrix](../../tests/ACCEPTANCE_MATRIX.md), original comparator at `scripts/c27-context-comparison.mjs`, current `scripts/c28-context-comparison.mjs`. The C21 script's historical detached worktree at `4c04f6799cf41bd752a82a603d890d2dbbef2c1e` continues to run the original C27 comparator. It cannot certify current production behavior. The C28 plan explicitly changes default delivery in A159, retains C27 explicit selection and all scope/identity/resource invariants. Compare the actual C27 assertions grouped by contract, not each line of measurement code:

| C27 obligation / original comparator evidence | Applicability and current verification | Disposition |
|---|---|---|
| A155–A156 transport-specific shape example, literal user/role/skill content and instruction structure | `tests/integration/controller-contract.test.js`, "C27 actual ControllerIntent example follows the selected transport and negotiated MCP alias" checks text, MCP actual alias/schema/receipt, literal content, legacy and Worker; `tests/contracts/acp-provider.test.js`, "C27 ACP SDK delivers the negotiated collision-safe Intent example" and "C18.3 ACP native text fallback works without HTTP MCP negotiation" exercise actual wire/fallback. | COVERED |
| A157 schema annotations, A158 Catalog overlap; comparator schemaResearch, catalogResearch and trusted resolve | Both were research NO CHANGE; historical Ajv equality and reconstructed candidate Catalog remain reproducible, not runtime adoption of an alternative schema. C27-to-current Git source diff has no configuration Catalog, ControllerIntent decoder/schema or prompt renderer change; current real MCP inputSchema/alias tests above, C22 retrieval diagnostics/short-page and C26 tools/list bounded page tests in c18n-live-evidence and c18-controller-proposals retain direct wire facts. No renewed speculative schema/compact-Catalog optimization or native compatibility claim. | HISTORICAL / KEEP |
| A159 default WorkMap and high/low relation coverage, 12 same-snapshot equality assertions | C28 intentionally excludes default historical rows and detailed activity. Current C28 comparator checks zero default map rows, explicit requested map equality modulo checked resultRefs, exact receipt links and selected values on same valid snapshots. `context-continuity.test.js` covers explicit WorkMap cursor bounds, cancellation/effect, growing journal, stable traversal and file-store restart; `history-directory.test.js` covers distinct history cursor and late observation positions. | AMENDED default / COVERED explicit |
| A160 ingress identity, independent equal payloads, duplicate marker and exact canonical/positional requests (C27 requestFixture both/reverse/full/excerpt/omission/ranges) | Existing `context-continuity.test.js` C12R.9.1 requires same attempt/provider identity/provenance/bytes and preserves other sources/attempts; positional refs and no-MCP continuation tests exercise admitted requests. `evidence-addressing.test.js` distinguishes reused aliases across attempts. Gap: current suite did not directly assert C27 full self-alias suppression plus independent equal-body access together on the C28 default-selection path. Added four actual Controller continuation variants in `c28-knowledge-exchange.test.js`: canonical-first, position-first, ranges, fetch-excerpt. Explicitly request independent source instead of relying on superseded default selection. Verify same canonical/position source, exact saved value/bytes/provenance, complete-only coalescence, two distinct partial projections, exact counts, no implicit retrieval/delegation, and preserved durable JSON. | ADD TEST |
| A160 range/completeness/omission, no budget refill | `context-chunks.test.js`: exact UTF-8 bytes at multiple budgets, retention/truncation/reopen, MCP/positional range, bounded independent fetch/Controller budgets, materialization vs presentation omission equations, exact saturated payload, C26-R2 byte/value and detached source metadata. `c28-knowledge-exchange.test.js` selected range does not replace ordinary whole; new ranges/partial variants retain original source completeness and body. C28-R2 attribution enrichment is optional after bodies; `c28-r2-knowledge-delivery.test.js` AB and comparator test both priority orders and exact byte bounds. | COVERED + ADD TEST |
| A161 actual stable-prefix relocation and measurements, old decoded equality | Prompt rendering file is unchanged from C27; `controller-contract.test.js` C17.1 and C27 verify rendered identity/content including literal delimiters, `c17-prompt-diagnostics.test.js` verifies actual byte/hash sections, C28 comparator checks current same-snapshot delivery across transports. Historical prefix length and cache experiments remain historical measurements, not mandatory new cache or identical-default-history guarantees; native caching benefit remains UNVERIFIED. | KEEP / HISTORICAL |
| A162 unchanged lifecycle, C26 evidence, technical admission and recovery | Current `c18-controller-proposals.test.js` actual replacement/finality/transport limits, `c18-orchestrator.test.js` C18.2/C18R receipt/crash gap and C22 advisory cases, `c18n-live-evidence.test.js` C26 exact refs/range/alias, `context-chunks.test.js` HM/LB/HV, `c20-resource-lifetime.test.js`, permissions and durable/retry/resume suites, current C28-R2/R3 actual SDK correction and recovery. No new runtime constraint. | COVERED |
| A163 same-input measurements and all relations, A164 autonomy | C28 comparator uses identical accepted snapshots across C27 and later pinned baselines, original history equality, exact selected values and receipt relation tests, separate bounded attribution, late/recovery and correction. Old full inline equality is intentionally not an invariant. Current C28 bare continuation/no findings/retrieval, ordinary/direct result and explicit history without delegation, controller-contract missing history without MCP/Workers; new fixtures assert zero Workers. Native quality A179 and C27 comparative native remain UNVERIFIED. | AMENDED measurement / COVERED engineering |

C27 historical scripts and baseline constants unchanged. No extra comparator runner. Existing general omission tests and actual explicit alias cases address distinct boundaries; the old C27 equality of synthetic projections, old default visibility of independent unselected intermediate reports, and exact old prompt byte counts are not current contracts. New test checkpoint `5d38b7b083a831249edbbf7ac537dc50c99dd405`: integration [#46820218123](https://github.com/apathoid/role-orchestrator/actions/runs/46820218123) failed at the final full-object assertion after decode for all four new fixtures. Actual decoded optional properties (`artifact`, `reportedContext`, `summary`, provenance `exit`) were undefined rather than absent; all prior current invocation checks passed. Compare the full JSON record before/after persisted codec instead (JSON does not represent undefined), retaining exact values, provenance and identities. No production defect established by this test harness difference. Re-run on the corrected SHA; do not mark the failed checkpoint PASS.

### P2.1 and P2.5 — Engineering check reliability

The exact old suite regex on baseline and review mutation (echo with command only in YAML comment) returned the same sorted five suites; reproduced independently. Parse workflow with the existing yaml dependency. Count only direct complete Nix/npm run declarations or the exact existing integration logging/exit-propagation shell form. A changed unsupported command form is a review error, not interpreted as success; no second suite registry. Reject duplicates on either side, drift, obvious conditional/soft-fail/needs/matrix or custom shell/cwd on mandatory suites. The deliberate strict recognition of the existing integration wrapper makes changes to that wrapper require reviewing the checker; it is not a shell interpreter. Foundation tests mutate actual YAML for comment/name/removed/duplicate/drift, heredoc/early exit, masked failure and conditional cases. First corrected checker commit `b033ee265fcb7e5c9e69dcf463c5046033f31264`: all five workflows SUCCESS ([static](https://github.com/apathoid/role-orchestrator/actions/runs/46819625407), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46819625341), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46819625326), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46819625239), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46819625302)). Actual workflow completion remains separate from static declaration.

Markdown syntax inventory of README/CHANGELOG and main subject docs found inline local links, ATX headings, explicit legacy anchors (including Cyrillic), code spans and fenced examples; no reference definitions, Setext candidates or local link titles in that surveyed set. Fix heading suffix collisions (e.g. repeat, repeat-1, repeat -> repeat-2), skip inline code spans, retain the full fragment after the first hash rather than silently accepting a malformed suffix. Fixtures cover actual local/relative/same-document, Unicode/encoded links, explicit anchors, punctuation/formatting, repeated headings, fenced and inline code, external URLs, missing file/anchor, encoded root escape and missing installed repo-only paths. Active-doc link validation uses the subset checker once; original broad link-existence checks for other/historical docs and all JSON/fence checks remain. No remote links checked, no claim of general GitHub rendering, no new Markdown dependency. npm/Nix installed-document checks remain in their actual distribution paths.

### P2.2, P2.3, P2.4 and P3.2 — Semantics and preservation evidence

Compare baseline subject documents and decisions at `e207a4fc9a417c12a49007e8c2b0d2db0faf6ecd` with C29-R. This is a risk-focused executor review of conditions, ownership, prohibitions, exceptions and provenance, not a proof of complete translation equivalence or a new normative registry.

| Mechanism / baseline source | Current normative source and preservation result |
|---|---|
| AGENTS boundaries 1–3, 10–12; D02/D27 | AGENTS 1–3, 10–12 and ARCHITECTURE ownership/minimal coordination. Model retains semantics/parallelism; Host only technical coordination and concrete refusal reasons; executor owns native tools. One-model direct path remains; no Core provider-name branches or lowest-common-denominator emulation. Native capability check is engineering, not runtime gate. |
| AGENTS 4–6, 8; R07–R10, provider config authority | AGENTS 4–6, 8; ARCHITECTURE workspace/state and PROVIDERS tools/authority. No workspace isolation, source CAS, Git precondition or reconciliation on mutation. Trusted grants/permissions preserved; project preferences only narrow/select authorized settings; absent Host visibility is not denial or proof of safety. |
| AGENTS 7; CONTEXT_AND_RECOVERY evidence and C28/R/R2/R3 | Original journal, distinct model_claim/provider_reported/host_observed, exact ref and source completeness remain; applicability belongs to model. Clarify EXECUTION earlier C12R.9 WorkMap/default availability in place: C28 default policy selects knowledge/current technical facts, detailed intermediate activity/full map rows are explicit access. No mandatory finding/retrieval, no Host summary or consumption watermark; linked dispatch revision is technical boundary, optional report attribution is not merged authoritative outcome. |
| D25/D26, C18/C18R/C18N/C22, CONTRACTS final correction | CONTRACTS and EXECUTION clarify pending vs canonical admission, explicit known-lineage last-wins by registration order, recoverable conflict, advisory preflight, registered flag not approval, trusted native completion and attempt identity; no automatic native termination, second admission, new authority, parser repair or suppression of ordinary native work. Existing correction signature excludes optional diagnostics and counts only final rejection, 5 identical/10 total; C28-R3 direct derivation remains optional trusted proof. |
| AGENTS 9; CONTRACTS lifecycle and recovery; CONTEXT_AND_RECOVERY unknown effects and C23 | CAS owned state only; unknown not replayed, independent work continues. Lookup only supported/authorized; offline reads atomic snapshot without writer reservation, no guarantee latest. Offline cancel checks ownership separately; loss/refusal after dispatch no fallback. |
| C20 resource defaults, C25 native transport | CONTRACTS resource introduction now states 5/null/null and links normative provider config; finite deadline optional, no independent startup/tool/interaction/recovery/watchdog, native policies independent, cleanup confirmation separate. Retain actual slots until detach, typed SDK receive resource limit distinct from aggregate capture and effect certainty. Old 2/40/180000 explicitly historical in provider config. |
| C24/R3, REASONING_EFFORT selection/continuation | Native/user settings remain logical trusted selections, no silent fallback, no mandatory confirmation. Clarify pre-dispatch reservation crash gap (C24-R3) by linking original accepted-selection contract; new user turn supersedes pending selection, historical routes unchanged. |
| AGENTS 13, R18/R19/R30–R31 | CAPABILITIES, PRODUCT, NIX_AND_CI and native acceptance separate synthetic, actual SDK/PTY, package/Nix evaluation and real provider/client/system acceptance; native UNVERIFIED retained. |

All thirteen original AGENTS boundaries individually checked against English counterpart. D27 negative guarantees (no equalization, emulation, invented native support or universal external reliability layer; authority/correlation/resource/cancel/recovery still mandatory) retained. No translation-induced production change authorized. These checks cover named high-risk mechanisms, not exhaustive sentence equivalence; repeat independent review remains required.

User guides reviewed against CLI parseCli grammar, ACP options and config v1: `run`, `resume`, settings, skill/attachment options, inspect/cancel/trace/export, state-dir, provider launch and negotiated features. Minimal config example validated via existing decodeConfiguration in integration suite. `src/hosts/cli-presentation.js` acceptance uses short prefix in compact/detailed, full debug on stderr, no header without mode; `src/hosts/cli.js` emits JSON operationView after execute, `commands.js` forwards exact ID, local-store uses digest of entire ID and exact comparison. GETTING_STARTED links CLI detail: debug best-effort initial header, top-level operationId in structured returned view (including waiting; not guaranteed for errors); prefix not resolved. Existing host-cli fixture now asserts actual headers/JSON and short-ID refusal; no native model required. CHANGELOG top current link points to master STATUS; historical introductory link explicitly labeled historical, old entries remain. P3.1 NO CHANGE: retain historical probe paths, index now identifies C26 coverage in C18N and C25 in C20R.

### Required checks and remaining verification

Managed GitHub connection lacks administration read access; prior master metadata protected:false and rulesets listing empty, detailed branch protection HTTP 403. No new permissions or user evidence since review; do not repeat inaccessible admin queries or infer inherited rules/merge queue absent. Owner must verify Settings > Branches and Rules > Rulesets, applicable inherited/merge-queue rules; if old required specification-and-nix exists, replace with applicable mandatory job checks without weakening policy. If none, no new policy required. UNVERIFIED, not an engineering runtime failure. No protection changes or merge.

Local Git DNS unavailable and local Node is 22, not project Node 24; full locked test/Nix commands run in CI only. Independent review baseline APPROVED architecture / CHANGES REQUESTED implementation; corrective repeat review pending. No new native evidence. Evidence here is scoped to identified revisions; the corrected checkpoint results follow.


### Corrected engineering verification

At `aaa0e27226d13c47e191fa1720cb481860e3dd4d`, all 14 jobs in the five mandatory workflows succeeded on one SHA. Actual test logs:

| Suite | Tests | Result |
|---|---:|---|
| Foundation | 12 | PASS (8 new checker tests) |
| Core | 31 | PASS |
| Provider contracts | 134 | PASS |
| Integration | 757 | PASS (4 current C27/C28 cases and 1 documented-config test added; existing CLI fixture strengthened) |
| Acceptance | 4 | PASS |
| Total root constituent suites | 938 | PASS |
| Linux PTY | 15 | PASS |

| Workflow | Exact run | Result |
|---|---|---|
| Static | [46820765342](https://github.com/apathoid/role-orchestrator/actions/runs/46820765342) | SUCCESS; 218 local links/anchors, original identifiers |
| Regression | [46820765326](https://github.com/apathoid/role-orchestrator/actions/runs/46820765326) | SUCCESS; all constituent suites and PTY |
| Comparative | [46820765334](https://github.com/apathoid/role-orchestrator/actions/runs/46820765334) | SUCCESS; current and historical assertions |
| Resources | [46820765446](https://github.com/apathoid/role-orchestrator/actions/runs/46820765446) | SUCCESS |
| Distribution | [46820765369](https://github.com/apathoid/role-orchestrator/actions/runs/46820765369) | SUCCESS; both installed packages 19 Markdown files, 88 local links |

First creation 05:56:09 UTC to last workflow completion 05:58:31 UTC: 142 s, 817 s unrounded sum of runner durations. Original C29 reviewed baseline 127 s / 788 s runner time; different runner/cache/queue conditions and small sample preclude a performance claim. Foundation 38 s including setup and integration 85 s at corrected checkpoint; no evidence of a disproportionate regression attributable to new checks. No threshold introduced.

C27 explicit history fixtures now pass all assertions, including full persisted JSON after snapshot codec. The first failing checkpoint is retained in history rather than relabelled PASS. No production defect identified by the new fixtures. The new checker cases prove the original false PASS and corrected rejection; the Markdown fixtures demonstrate missing targets, anchors and installed-package exclusions. Exact real provider quality remains UNVERIFIED.

Final Git tree comparison at this checkpoint, including mode and blob SHA: 20 changed paths from reviewed C29 baseline (documentation, engineering scripts and tests only), 62 from original implementation baseline; zero changes to src/, historical comparative scripts, lock files or product acceptance matrix from either. No changes to any workflow, package manifest, flake or dependency from reviewed C29. All three archived roadmap blobs equal their planning-HEAD originals. Five independent workflows retained.

Executor disposition: P1.1 and P2.1–P2.5 corrections implemented and engineering verified, P3.1 justified NO CHANGE, P3.2 corrected. E20 repeat independent review and E13 required-check configuration remain open; E07/E22 preservation evidence is supplied for review rather than declared independently certified. Native acceptance remains separate and UNVERIFIED. This final documentation follow-up records the tested implementation SHA instead of attempting a self-referential hash; its own exact-SHA engineering verification is available in GitHub Actions. No master merge.


## C29-R2 — Final regression coverage corrections (2026-12-02)

Baseline `8776b9b050ad3f3ca5929595d5703a83f7aceec2`: repeat independent review APPROVED architecture, documentation and CI organization, MINOR CHANGES REQUESTED on two regression coverage gaps. Baseline 5/5 workflows, 14/14 jobs, 938/938 root, 15/15 PTY; [static](https://github.com/apathoid/role-orchestrator/actions/runs/46821176441), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46821175665), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46821175758), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46821175715), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46821175718). No new product acceptance criteria.

P2.1 / A160: retain the original four current C27/C28 fixtures and the pinned historical comparator unchanged. Add three actual admitted Controller continuation fixtures using the real scoped ContextPort, exact original canonical and journal-position addresses, independent equal-body source, and the existing materializer. Calibration uses actual serialized fetched bytes and measured mandatory envelope, not assumed ID lengths. Packing case materializes both full aliases, then final optional packing must excerpt the target and retain the non-equivalent self marker. One-omitted case gives exactly one full materialization plus one byte, verifies the other selection is not counted, and checks its available partial final presentation. Tiny budget retains literal user/mandatory Host data, exact omission accounting and overflow; neither payload fits. All cases compare persisted JSON after snapshot decoding, exact source identity/provenance, verify both addresses remain fetchable, and finish in three Controller turns without delegation or forced retry. The first corrected checkpoint `f32f62c4159ed2f278ee6a82449b4d4207e36f35` passed all 14 jobs ([regression](https://github.com/apathoid/role-orchestrator/actions/runs/46827834287), 116 s wall time). A final small-source variant within the one-omitted test additionally proves positive presentation omission: one complete materialized item, one materialization omission, zero presented records, one presentation omission, mandatory overflow, and exact original fetch/history. The final implementation checkpoint below verifies all variants. No production defect established.

P2.2: RED reproduced on test-only commit `e5fb688aa848e153fd6681d3f36886a96018ec18`, [regression #46827411227](https://github.com/apathoid/role-orchestrator/actions/runs/46827411227/job/143275791858), foundation failed with "Missing expected exception" on simultaneous removal of contracts from aggregate and CI; matching additional suite test passed. Move the existing mandatory suite list to check-ci-suites.mjs and reuse it in check-specification.mjs for test-file existence. After equivalence, assert membership of every mandatory suite; do not constrain the overall suite count. Test simultaneous contracts/core omission, agreed additional suite and unilateral addition; retain all original negative tests. No new registry, workflow or dependency.

P3.1/P3.2: justified NO CHANGE; existing exact integration wrapper recognition and documented Markdown subset remain. The checker is not a shell interpreter or security boundary. No new administrative access: required checks remain UNVERIFIED, no protection settings changed. Native acceptance remains UNVERIFIED. Local environment Node 22, no Nix and GitHub DNS unavailable; locked Node 24/Nix verification uses actual CI. The exact corrected checkpoint is recorded below; do not reuse baseline PASS. Focused review and required checks remain necessary before acceptance; no merge.


Final implementation checkpoint `fdc4772049098bde30533a6cdae42760cb30fa4c`: all five workflows and 14 jobs SUCCESS, including the additional presentation-omission variant. Actual logs: foundation 14, core 31, contracts 134, integration 760, acceptance 4 (943/943 root, +5 tests versus C29-R); Linux PTY 15/15. All earlier regression checks retained. No test failures or skips reported in the corrected root suites.

| Workflow | Exact run | Result |
|---|---|---|
| Static | [46828208545](https://github.com/apathoid/role-orchestrator/actions/runs/46828208545) | SUCCESS |
| Regression | [46828208533](https://github.com/apathoid/role-orchestrator/actions/runs/46828208533) | SUCCESS |
| Comparative | [46828208430](https://github.com/apathoid/role-orchestrator/actions/runs/46828208430) | SUCCESS |
| Resources | [46828208348](https://github.com/apathoid/role-orchestrator/actions/runs/46828208348) | SUCCESS |
| Distribution | [46828208527](https://github.com/apathoid/role-orchestrator/actions/runs/46828208527) | SUCCESS |

Wall time 118 s (06:53:34–06:55:32 UTC); sum of job durations 783 s. Git tree: seven changed files versus C29-R2 baseline; two engineering checker files, two test files and three roadmap files. Versus original C29 baseline, no changes to src/, product acceptance matrix, license, lock files or historical comparators; three historical archive blobs match the planning-HEAD originals. Five workflows and dependencies unchanged from C29-R2 baseline. No runtime or normative product contract changes. Executor disposition R2-01–R2-07: satisfied; R2-08 verified at implementation checkpoint, this documentation-only follow-up requires its own CI; R2-09 recorded here and in STATUS/IMPLEMENTATION_PLAN. Focused independent review and required-check verification remain open. No merge.
