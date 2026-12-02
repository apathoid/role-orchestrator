# C29 — Repository Organization & CI Architecture

Approved implementation plan (including independent architecture review P1.1–P1.5, P2.1–P2.8 and the user's English documentation requirement).

- Repository: `apathoid/role-orchestrator`
- Branch: `feature/repository-organization`
- Research and implementation baseline: `e207a4fc9a417c12a49007e8c2b0d2db0faf6ecd` (master at branch creation).
- Planning HEAD: recorded in the handoff, not a self-referencing commit.
- Engineering acceptance: C29-E01–E24 below. Existing product R/A/M criteria remain unchanged.
- Status: implementation NOT STARTED; C29 verification UNVERIFIED. Do not merge without user authorization.
- Scope: engineering-only; no runtime behavior change. The earlier prospective numbering for persistent native sessions/resource ownership in C28 is not authorization for those tasks; this C29 is repository organization.

## 1. Objective and execution discretion

Make the repository understandable to a new user, maintainable for contributors and navigable by agents. Consolidate current knowledge rather than reducing knowledge; improve verification throughput rather than lowering assurance. Make English the primary language of current documentation; preserve Russian historical records. Separate active specification, guidance, current status and history. Reorganize scripts and CI around observable properties. Improve time to relevant results and eliminate proven duplicate execution without reducing coverage.

C29.0–C29.9 are engineering work areas, not a fixed sequence or runtime workflow. The executor may parallelize, combine related work, revisit earlier work, choose commits and delegate as appropriate. Do not require a fixed number of Workers, invocations or intermediate gates. Prefer the smallest coherent organization. Suggested filenames/job boundaries are design directions, not a requirement to create every file. Research items may conclude NO CHANGE with evidence. Complete all applicable acceptance criteria; do not broaden scope.

## 2. Normative boundaries (review P1.1–P1.3, P2.3)

Read AGENTS.md, .agents/REASONING.md and applicable engineering guidance, current roadmap and relevant normative sources. Preserve all thirteen AGENTS architectural boundaries, not just abbreviated summaries, and D27/other applicable decisions. Recheck baseline changes if branch has advanced. Product semantics come from the agreed normative contracts and authorized amendments; implementation and tests are evidence, not automatic normative authority. If code and specification diverge, distinguish an agreed but undocumented change, stale text, implementation defect and unresolved conflict. Never legitimize a defect by rewriting the contract. Preserve unresolved obligations and report them; do not invent a new product decision.

- Model owns interpretation, strategy, plan, tools, skill/subagent choice, delegation, evidence relevance/sufficiency and acceptance. One model/direct execution is complete; no fixed workflows, extra scheduler, semantic routing or mandatory reporting/retrieval/review.
- Host owns technical coordination, trusted authorization, scope, resource accounting, identity/correlation, persistence, lifecycle, cancellation and recovery of its own effects. Preserve write intent and provenance; no permissions from model text or skills; no automatic replay of unknown effects; independent authorized work must not be blocked by unrelated failure.
- Provider owns native capabilities and tools. Use the minimal bridge; do not equalize capabilities, block native work because RO cannot interpret it, or build general external reliability, fallback, discovery or reconciliation mechanisms. Provider-specific facts remain in adapters/qualified documentation, not Core policy.
- Real mutable workspace; no Host isolation, second file runtime, virtual checkout, source CAS, Git/HEAD/clean-tree/fingerprint requirements or freshness/reconciliation gates. Native tools discover and use the environment naturally.
- Preserve model-owned knowledge exchange C28, bounded technical delivery and scoped addressability of original observations/history. No Host summaries, semantic selection, automatic retrieval, consumption inference from delivery, new memory or reporting obligations. Evidence is not a Host quality verdict.
- Distinguish implementation complete, regression verified, actual SDK fixtures and native integration verified. UNVERIFIED is not PASS.

Scope permits Markdown, documentation organization, engineering instructions, CI, scripts/test infrastructure, equivalent test organization, and explicit packaging allowlists. No production source, runtime prompts/harness, Controller/Worker behavior, model-facing contract, provider adapters, configuration schema, CLI/API semantics, runtime dependencies, lifecycle, resource policy or license changes. Record discovered product defects separately; do not fix them without separate authorization.

Engineering harness is for coding agents working on this repository, not a runtime prompt or universal policy. Native agents may discover AGENTS.md and other files in real workspaces. Do not hide, filter or inject these documents through Host, or move engineering instructions into .agents/skills or other native skill-discovery locations merely for organization. Preserve natural native discovery and existing skills convention. Runtime invariance concerns product mechanisms and model opportunities, not identical model decisions when the repository content changes. Keep engineering checks, Nix build and CI timeouts distinct from runtime constraints.

## 3. Language policy

English is the primary language for current product and engineering documentation. Rewrite README.md and CONTRIBUTING.md in English. Translate/modernize AGENTS.md, .agents/REASONING.md and applicable current Russian engineering guidance; retain sound existing English files. Current docs/ subject specification, navigation, user guides, CAPABILITIES, NIX_AND_CI, current STATUS, active IMPLEMENTATION_PLAN, current NATIVE_ACCEPTANCE and scripts/README should be English. Current applicable decisions and amendments must be accessible in English, with original historical rationale addressable. Do not create two independently normative language versions. Preserve IDs and technical names.

Keep existing CHANGELOG entries and historical records/plans/research/evidence in their original language (including Russian); no mandatory full translation of tests/ACCEPTANCE_MATRIX.md, code comments, fixtures, traces, old plans or output strings. New permanent documentation, decisions, CHANGELOG entries and engineering checkpoints should be in English. Never translate runtime prompts or user-visible runtime output in C29. Translation is semantic consolidation, not word-for-word substitution: preserve MUST/MUST NOT, MAY, conditions, alternatives, exceptions, negative guarantees, owners, error/lifecycle semantics and epistemic qualifiers. Examples must not become requirements. Do not rename API fields/commands. Review translation of normative content against original and later approved decisions.

English headings may change GitHub anchors. Preserve IDs/links and historical context; update current references, retain old anchors where useful or use immutable links for historical references. Do not rewrite historical facts for language uniformity.

## 4. Target information architecture

Organize by purpose:
- Public: root README, docs/README navigation and practical guides (GETTING_STARTED, CONFIGURATION, CLI, ACP, possibly docs/guides/).
- Current normative specification: PRODUCT, ARCHITECTURE, CONTRACTS, EXECUTION, CONTEXT_AND_RECOVERY, PROVIDERS_AND_CONFIGURATION, REASONING_EFFORT, DIAGNOSTICS, EXTENSIONS, DECISIONS in docs/; split only where real subject boundaries warrant.
- Engineering: CONTRIBUTING, AGENTS, .agents/engineering, NIX_AND_CI, scripts/README, tests/ACCEPTANCE_MATRIX.
- Operational: docs/roadmap/STATUS, IMPLEMENTATION_PLAN, NATIVE_ACCEPTANCE, roadmap index.
- Historical: completed C*.md, meaningful records, CHANGELOG, history index and optionally docs/roadmap/history/{status,plans,acceptance}/. Prefer retaining existing C*.md paths if this avoids broken references.

Use existing documents where adequate. Current contracts are the single normative source; summaries/indexes link to them, not independently maintained alternative contracts.

## 5. C29.0 — Repository Inventory & Preservation Baseline

Inventory all repository Markdown including hidden engineering directories, and all engineering scripts/check scenarios. For significant documents record path, purpose, audience, normative/historical/operational role, authority, language, distribution, unique knowledge, links/anchors, problems and disposition (KEEP/UPDATE/TRANSLATE/REORGANIZE/ARCHIVE/MERGE). Identify product requirements, exact invariants, negative guarantees, public contracts, exceptions, decisions, acceptance criteria and open obligations. Account for D18 through C27/C28 and all applicable amendments; later numbering alone never proves supersession.

Inventory concrete execution scenarios, not only script names: commands, arguments, modes, environment (Node/npm/Nix/OS/tools), prerequisites, fixture/production path, assertions, failure semantics, measurements, historical SHA, dependencies, artifacts and duration. Include indirect execution via npm test/check, subprocesses, helpers and shell commands. Preserve --ignore-scripts, checkout persist-credentials:false, full Git history where needed, --expose-gc, PTY command availability, lock-file verification, timer inventory diagnostic and native readiness notice. Preserve c15r/--r2 variants and C24-R2 explicit baseline argument. Distinguish diagnostic observations from gates; do not convert the former automatically.

Record baseline SHA, exact test suite composition, CI results and job/step conditions, npm/Nix package contents, lock state, native gaps, required checks/rulesets if accessible and current doc sizes. Historical run [#46638389024](https://github.com/apathoid/role-orchestrator/actions/runs/46638389024) before C28: 405s total, 101s repeated npm test, 72s integration, 29s provider contracts; not a comparable C29 baseline by itself. Use several comparable runs if available.

Create a proportionate preservation register mapping materially changed contracts/knowledge and execution scenarios to destination, disposition, superseding decision if any and supporting evidence. Not an entry per paragraph, not a new permanent source of truth; retain as C29 evidence, no maintenance obligation after C29. No automatic semantic equivalence validator or permanent registry.

## 6. C29.1 — Public Documentation & Product Presentation

Rewrite README in English for first-time readers. Recommended sections: introduction, why RO, key features, how it works, design principles, getting started, clients/providers, use cases, documentation, honest maturity/status, contributing and actual license status. Do not claim a license that is not present; licensing out of scope. Present RO as coordination of one or more models, optional delegation, direct execution, real environment, native tools, own coordination/recovery and agnosticism. RO should be unobtrusive when orchestration is not needed and useful when it is. Do not market it as a new coding agent, mandatory role pipeline, sandbox or automated quality arbiter.

Add a concise conceptual diagram (e.g. Mermaid) showing Controller direct native execution and optional Workers; label as example, not mandatory workflow or exact call graph. Add badges for actual workflows after implementation. Use real screenshots only if verified and available; no fabricated demos or guaranteed quality/cost gains. Verify all examples against real CLI/config and qualify actual client/provider support. Remove detailed ControllerIntent/Store/recovery/iteration reports and stale links from README only after preserving unique relevant knowledge in proper sources.

Provide practical English guides for installation (Nix, prerequisites, first run), configuration (providers/profiles/roles/features/effort/modes/skills/state), CLI (commands, interaction, continuation, inspect/cancel/diagnostics), ACP (client configuration, negotiated capabilities, limitations). Reuse appropriate existing files; guides explain use, not alternate normative contracts. Do not equate fixtures with full Zed/native compatibility. Create concise docs index by audience/purpose without a mandatory reading sequence.

Update CAPABILITIES with normative references and verification scope: implemented, regression/fixture verified, native verified or UNVERIFIED, provider/client dependent. Not a second STATUS or an exhaustive whitelist of capabilities; undocumented native behavior is not automatically prohibited.

## 7. C29.2 — Operational Knowledge & Development History (P2.1)

Rewrite active STATUS in English as a current entry point: current state/work, latest verified checkpoint with exact SHA and CI links, verification status/limits, open issues/obligations, outstanding native acceptance, next agreed action, historical index. Do not bury active obligations in archive or infer closure from later stages. Preserve previous results with their original provenance; historical PASS is never current HEAD PASS.

Rewrite active IMPLEMENTATION_PLAN in English to point to the current detailed C29 plan and open obligations rather than repeat all completed plans. Keep one active detailed plan. Preserve meaningful historical plans, decisions, negative results, native gaps and comparisons in accessible history. Existing C*.md can remain at their paths. Do not require indefinite archival of every intermediate report or trace; use immutable commit/path/section references for important Git-held information and account for CI artifact expiry. Preserve substantial historical knowledge in repository without relying exclusively on Git for normal development. Distinguish durable knowledge from its original reporting form. Align with D16; explicitly document a narrow engineering-only amendment if retention policy changes. Do not resurrect obsolete implementation as current specification.

Separate NATIVE_ACCEPTANCE active English procedures/open obligations from historical observations. Explain actual provider/client prerequisites, real native vs synthetic/actual SDK fixtures, model/client/SDK/config version recording, evidence adequacy and UNVERIFIED. No mandatory real-model run for every repository change. Preserve A179/N1–N12 and earlier open native obligations unless actual closure evidence exists.

Restructure CHANGELOG only as useful; preserve old Russian entries, chronology, meaningful changes and addressable evidence. New C29 and later entries English. No invented public releases/versions.

## 8. C29.3 — Normative Specification Consolidation (P1.1, P1.2)

Audit and consolidate current docs/ subject files listed in section 4 into English descriptions organized by mechanism, not chronological appendices. For each mechanism identify original and amended semantics, exact obligations/exceptions, ownership, decisions and relevant checks; preserve history separately. No independent alternative normative copy, no size target. Brief public descriptions and full technical contracts can coexist.

Particular areas:
- Controller execution and optional delegation; direct one-model path; no fixed workflow.
- C18/C18N/C22 intent, admission, proposal lifecycle, validation/correction, replacement/correlation and later amendments.
- C27/C28 knowledge exchange, exact report vs observation identity, derived technical delivery vs consumption, optional native attestation and original scoped retrieval/WorkMap, no host summaries, automatic retrieval or mandatory reports.
- Evidence provenance, historical applicability owned by model, trusted authoritative state vs claims, no freshness gate.
- Mutable real environment, no VCS dependence or Host file runtime; provider-owned tools/permissions.
- Authority, scope, resource ownership, cancellation/recovery and unknown effects; independent actions.
- Configuration-scoped state, native features, adapter-local distinctions, optional native capabilities, honest readiness.

Preserve all thirteen AGENTS boundaries and exact D27, including non-lowest-common-denominator capability transparency and proportional reliability; the above list is not a substitute. Use section 2 authority rules for inconsistencies. Do not hide unresolved contradictions by choosing new semantics. Preserve IDs R/A/M and ADR identifiers.

DECISIONS: improve navigation; Active/Amended/Superseded/Historical labels optional and based on explicit provenance, not chronology. Preserve rationale and rejected alternatives. Current applicable decision and amendments must be understandable in English; Russian historical text may remain with clear status and source links. No two independently authoritative translations. Review translation for obligation strength, negative guarantees, exception scope, owner and failure semantics.

## 9. C29.4 — Engineering Harness & Documentation Validation (P1.3, P2.3)

Rewrite CONTRIBUTING in English: development environment, repository organization, commands, CI categories, public contract changes, docs/test updates, evidence/review and architecture decisions. Remove C12-specific entry requirements; link AGENTS rather than duplicate it.

Translate and update AGENTS, preserving all thirteen boundaries, engineering reasoning/verification and knowledge consolidation rules. Remove stale greenfield and C12 transition claims, stale A01–A164 range, contradictory history navigation. Keep compact current entry points and describe what each source contains; no mandatory giant read set or task-specific document/workflow routing. Small changes remain proportionate. Review .agents/REASONING and engineering instructions, preserve hard invariants and epistemic labels; update stale links/greenfield references, translate applicable Russian guidance, do not rewrite sound English text just for style. No runtime injection or relocation into skill discovery paths.

Preserve tests/ACCEPTANCE_MATRIX.md as sole normative product acceptance matrix. Baseline R01–R33, A01–A179, M01–M04; verify actual baseline. No criterion ID, condition or scope change. Separate history if useful; no mandatory full translation. C29 uses engineering criteria outside matrix.

Refactor check-specification.mjs by purpose (not necessarily separate scripts): docs/Markdown/JSON/link integrity, exact required identifier sets and R-to-A mappings, manifest/lock, mandatory nonempty suite availability, historical C12 obligations. Preserve strict existing checks or equivalently verify their purpose; do not weaken contiguous IDs or allow missing requirements/suites. Existing regex C12 headings and table shapes may rely on text format; preserve historical checks despite translation. Investigate GitHub-compatible anchor checks including duplicate headings, explicit anchors, code fences, link fragments; use existing reliable parsing if proportionate, otherwise explicitly inspect changed anchors and state limits. Include new documentation entrypoints and packaging navigation. No complex parser, semantic equivalence engine or permanent preservation registry.

## 10. C29.5 — Engineering Scripts Organization & Refactoring (P1.4, P2.5)

Organize scripts by actual property, e.g. scripts/checks, comparative/{controller,presentation,transport,interaction}, resources/{mcp,operation-store,acp}, distribution, lib and run-suite.mjs; use actual dependencies to decide, not a forced tree. Add English scripts/README with local commands, prerequisites and evidence scope.

Inventory every family and every execution mode:
| Family | Area |
|---|---|
| c15-presentation-benchmark | Presentation, including --c15r |
| c15r-transcript-probe | Transcript/history |
| c15r-gui-r1-transport-benchmark | R1/R2 transport incl --r2 |
| c15r6-interaction-baseline | Permissions/forms |
| c15r6r-validation-probe | Bounded validation |
| c15r6r-final-cancel-probe | Cancellation |
| c17-prompt-comparison | Controller context |
| c17r-preparation-benchmark | Preparation overhead |
| c18n-mcp-memory-probe | Retention, retrieval, later C26 assertions |
| c18nr-correction-probe | ToolPort correction |
| c20-scale-probe | Durable operation scale, timer inventory |
| c20r-acp-capture-probe | Capture/permission resources including C25 |
| c21-model-facing-comparison | Model-facing comparisons |
| c24-text-only-probe | Provider transparency including explicit C24-R2 baseline |
| c27-context-comparison | Context efficiency |
| c28-context-comparison | Knowledge exchange |

Distinguish current regression assertions, comparative assertions against fixed baseline, measurements (not automatic performance PASS), historical reproductions. Preserve required assertion/failure semantics and measurement methods; no weaker thresholds, no arbitrary new thresholds, no moving required assertions to optional metrics. Equivalence requires same contract, inputs, negative cases, actual production path/transport, observed assertions, relevant baseline, prerequisites and failure semantics. Positive test alone does not replace historical red/green. Preserve all immutable SHA, provenance, red/green cases, Git access and exact relevant argument variants.

Investigate c27-context-comparison missing direct CI invocation: compare unique vs overlapping coverage with C21/C28, historical-only assertions and legitimately amended C28 expectations. Do not blindly add whole script or discard C27 contract. Preserve original experiment and make current obligations verifiable.

Account for direct/dynamic imports, exports (e.g. boundaryViolations), subprocess entrypoints, cwd/import.meta.dirname, argv/env, fixtures, output/evidence names/formats, resource ownership/cleanup and historical checkout setup. Preserve run-suite.mjs recursive discovery, unknown-suite rejection, nonempty-required suites and correct exit status. Check tests that import engineering helpers. Reuse owned-run.mjs and existing utilities; extract helpers only for real common responsibility. No universal benchmark framework, test DSL or scheduler.

Preserve npm ci, npm run check, npm test, test:foundation/core/contracts/integration/acceptance/native, check:package and check:removal. Consider check:comparative, check:resources, test:pty if useful; same checks as CI, not a parallel inventory. Update package scripts, imports, workflows, docs. Historical commands remain reproducible or explicitly tied to original SHA.

## 11. C29.6 — Independent CI Workflows (P1.4, P1.5, P2.4, P2.6, P2.8)

Replace monolithic ci.yml with five independently triggered thematic workflows:
| Workflow | Scope |
|---|---|
| static.yml | Specification, links/anchors, checkJs, boundaries, metadata/lock, suite availability |
| regression.yml | Foundation/core, provider contracts, integration, acceptance, actual Linux PTY |
| comparative.yml | Controller context, client presentation, transport, interaction |
| resources.yml | MCP retention/retrieval, durable operation scale, ACP capture/permissions |
| distribution.yml | npm and Nix packaging, installation, distribution evidence |

Use actual dependencies and useful feedback granularity to choose jobs; not a mandatory runner per script. Independent categories must not wait on others. Preserve push/pull_request/workflow_dispatch semantics, minimum permissions, full-SHA-pinned actions, locked installation with ignore-scripts, persist-credentials:false, necessary full history, proportionate CI timeout, isolated concurrency groups (obsolete same-workflow cancellation allowed). No path skipping of mandatory categories, no masking failures via continue-on-error. Matrix fail-fast false where independent jobs. Retain integration exact failure diagnostics and appropriate failure exits. Preserve timer inventory as diagnostic, not new runtime gate. Keep explicit native readiness caveat.

Investigate direct Node 24 setup for non-Nix checks: exact Node/npm version, locked dependency installation, OS/tools, PTY, Git history, subprocess/historical fixtures and resource stability. The baseline devShell only adds Node 24, not proof of equivalence. Retain Nix where necessary; no compulsory Nix removal. Do not change runtime dependencies. Common composite/reusable setup only if beneficial, no shared prerequisite job/global failure. Caches are optimization, not correctness.

Regression: separate useful jobs e.g. foundation/core, contracts, integration, acceptance, PTY. Baseline npm test chains five already individually executed suites. Confirm equivalence (including execution ordering/shared-state effects and failure semantics); remove repeated CI run only after proof. Keep npm test functional and fail semantics; explicitly update NIX_AND_CI engineering contract to full equivalent suites rather than duplicate aggregate execution. Use simple consistency check for npm test vs CI coverage so future suite additions cannot silently disappear; no separate registry/scheduler. Consider same issue for npm run check without weakening its components.

Comparative: preserve history and each invocation/argument, run independent of regressions if prerequisites sufficient. Resources: preserve GC and controlled conditions; no competing resource-heavy probes on same runner where methodology affected. No relaxation of thresholds to compensate for new environment.

Distribution: prefer two independent directions (npm package and Nix package), each with own evidence. Preserve npm pack/allowlist, public imports, installed CLI, clean install outside Git/dev environment, absence of engineering harness and runtime dev dependencies. Preserve repeated pack byte reproducibility, checksum and manifest. Nix flake check, reproducible build, installed CLI outside checkout, Nix install/profile/run checks, NixOS systemPackages evaluation, store metadata. Preserve actual existing prepare-release semantics (archive reproducibility/integrity within toolchain, not signed or native release certification). Evidence must state exact SHA, artifact/digest and scope; do not claim a separately rebuilt artifact was the one tested. If actual artifact identity is asserted, verify it. Use existing GitHub artifacts; third aggregation job only if concrete consumer need. Investigate release-evidence-<commit> compatibility and document any change; no auto-publish or new release framework.

Verify committed lock files in every relevant job that could mutate them; a clean lock in another runner is not evidence. Preserve original lock integrity check. Do not treat successful distribution as full engineering PASS.

Required checks: inspect actual rulesets/branch protection and stable unique job names. Baseline master metadata protected:false, earlier detailed protection API returned 403; full rules remain UNVERIFIED. Do not assume absence. Ensure removed specification-and-nix is not still required; all necessary checks remain required where rules apply. Required upstream jobs must not be replaced only by skipped dependent aggregate. Account for PR synthetic merge SHA vs head SHA, and merge_group only if merge queue used. If permissions prevent inspection/change, state precise owner actions/blocker, do not weaken protection or claim completion. Do not merge without user authorization.

Document PASS/FAIL/RUNNING/CANCELLED/SKIPPED/MISSING/UNVERIFIED; skipped or absent checks are not PASS. Overall engineering PASS requires all mandatory successful checks on one explicitly identified tested revision, not mixed SHA or historical results. Use native GitHub Actions/checks/rules, no custom aggregator. Independent failure and addressable rerun are success goals.

## 12. C29.7 — Distribution, References & Compatibility (P2.7)

Synchronize explicit npm and Nix documentation allowlists in package.json and flake.nix; verify actual packed/installed content, including new guides and README references. Do not include all docs indiscriminately or engineering archive, roadmap, .agents, scripts/tests. R25: installed product/public API/use documentation independent of checkout and engineering harness. Verify local links/anchors in installed npm and Nix docs, not only checkout; link to repository-only history/contributing externally where appropriate. Preserve user docs locally; no dependency on engineering materials for normal usage. Investigate simple reduction of allowlist duplication; NO CHANGE acceptable if unification complicates Nix/reproducibility.

Check current relative paths, translated anchors, historical and immutable links, outdated greenfield/model-first-core links, installed navigation, script entrypoints. Update active references, preserve historical meaning. Run npm run check, npm test, npm run check:package, npm run check:removal, nix flake check --no-update-lock-file and new relevant entrypoints. Verify imports, subprocess and resource cleanup. Compare final diff against implementation baseline: no unintended production source, runtime prompts, provider adapters, schema, public exports, CLI/API, runtime graph, native discovery, authority/lifecycle changes. Manifest/flake changes limited to engineering and distributed docs; no hiding documentation from model.

## 13. C29.8 — Independent Preservation & Regression Review

Review beyond syntax/diff summary:
- Knowledge and translation: all exact invariants, restrictions, exceptions, negative guarantees, rejected alternatives, provenance, open obligations, native gaps; verify translations against original + amendments, especially modality, owner, conditions and examples. No code-defect legitimization or alternative normative contract.
- Engineering harness: can agent find active task, applicable contract, decision rationale, history, commands and evidence without reading whole archive? No task routing/automatic injection. Optional navigation probes are research, not proof of all models or mandatory runtime behavior.
- Regression: map baseline concrete execution scenarios to Preserved/Relocated/Refactored/Consolidated/Historical/Investigation; Historical alone does not authorize removal of mandatory checks. Verify FAIL on broken contract where necessary with controlled negative probes outside final changes. Preserve command variants, historical baselines and error semantics. No coverage reduction by counting tests alone.
- CI independence: static/integration/comparative/resource/Nix failure leaves independent categories/jobs available; matrix failure doesn't cancel independent jobs; obsolete run cancellation doesn't cross workflows; rerun targeted category; required-check skip/cancel/SHA semantics.
- Security: minimal permissions, pinned Actions, checkout credentials, secrets/fork PR boundaries, opt-in native credentials. No privilege expansion.
- Scope: no runtime behavior changes, artificial environment, extra Host work, native replacement, mandatory workflows or disproportionate engineering infrastructure. Review must not block on style/abstract preference alone. Document genuine unresolved issues and blockers.

## 14. C29.9 — Comparative CI Efficiency Evaluation

Compare old/new CI under comparable production implementation, runner conditions, Node/npm and dependency cache. Use multiple comparable runs if available; state limitations (historical before-C28 not automatically comparable). Do not build permanent benchmark workflows for one-off measurements. Measure time to static/core/contracts/integration/comparative/resource/distribution results, full engineering wall time, runner-minutes, queue/setup, duplicate execution and rerun scope. Separate queue delay, job duration and total time to result. Historical 405s and preliminary 115s estimate are not acceptance thresholds; no artificial speedup target. Earlier relevant feedback may justify higher total runner minutes; report actual tradeoff.

Compare current STATUS/active plan/navigation sizes, accessibility of history, stale links, independent duplicate normative contracts and whether English-speaking users can use the product without Russian historical sources. Size is diagnostic only. Report baseline/final tested SHA, change scope and language transition, preserved obligations, suite/workflow results, comparative metrics, independent review, open issues and limitations in English; avoid duplicate huge report.

## 15. Engineering acceptance

| ID | Criterion |
|---|---|
| C29-E01 | Sufficient inventory of documents, scripts and CI execution scenarios |
| C29-E02 | Presentable current English README for new users |
| C29-E03 | Accurate English practical user guides |
| C29-E04 | Current CONTRIBUTING independent of historical stages |
| C29-E05 | Current status and active plan separated from historical reporting |
| C29-E06 | Meaningful history preserved and addressable without indefinite reporting obligation |
| C29-E07 | Normative contracts consolidated without legitimizing implementation defects |
| C29-E08 | Decisions, scope, provenance and negative guarantees preserved |
| C29-E09 | AGENTS/.agents current; runtime harness and native skill discovery unchanged |
| C29-E10 | All product requirements and existing acceptance criteria preserved |
| C29-E11 | Mandatory assertions, invocation variants, prerequisites and failure semantics preserved or equivalently reorganized |
| C29-E12 | Proven duplicate CI execution removed; local mandatory suites and CI consistent |
| C29-E13 | Independent thematic workflows; required check obligations preserved |
| C29-E14 | Historical SHA and comparative reproducibility preserved |
| C29-E15 | Correct FAIL and targeted diagnostics; skipped/cancelled/missing not PASS |
| C29-E16 | npm/Nix packages retain needed docs, usable navigation and distribution boundaries |
| C29-E17 | Current links, anchors and engineering entrypoints work |
| C29-E18 | Runtime mechanisms, model capabilities, native contracts and responsibility boundaries unchanged |
| C29-E19 | Comparative CI evaluation includes queue/setup/wall time/runner-minutes and limits |
| C29-E20 | Independent review finds no unresolved material knowledge/coverage defects; not style gates |
| C29-E21 | Main current documentation available in English |
| C29-E22 | Translation preserves normative semantics, constraints and exceptions |
| C29-E23 | Russian historical records preserved; new CHANGELOG and engineering records English |
| C29-E24 | No new permanent duplicate truth, runtime gates or disproportionate engineering infrastructure |

Evidence may be review, source comparison, existing assertions, package inspection, actual CI or measurements as appropriate. Do not automate every criterion as a gate.

## 16. Non-goals and definition of done

Non-goals: product features/runtime change; persistent provider sessions/context optimization; code-generated normative docs; automatic document classification/selection/indexing; permanent preservation registry; universal benchmark framework or CI coordinator; automatic ruleset management; release certification/publication; license change; docs website; compulsory native LLM benchmarks; whole-repository or historical translation; parallel bilingual normative spec; arbitrary size/speed/coverage targets.

Complete all applicable E01–E24, current English docs, preserved normative semantics and history, open obligations, unchanged runtime, full mandatory regression and package checks, each required workflow PASS for the same final tested SHA, verified required-check transition, independent review, comparative measurements and honest limitations/native gaps. No historical PASS for current SHA. If repository settings, measurements or other verification are inaccessible, report exact blocker and affected criterion UNVERIFIED/INCOMPLETE; implementation may be recorded separately but not falsely accepted. Do not merge without authorization.

## 17. Review traceability

P1.1 authority/defects: 2,8; P1.2 precise boundaries: 2,8; P1.3 engineering/runtime distinction: 2,9,12; P1.4 concrete execution contracts: 5,10,11; P1.5 checks/SHA/skip: 11,13. P2.1 history proportionality: 7; P2.2 register lifecycle: 5,9; P2.3 navigation autonomy: 6,9; P2.4 npm test contract: 11; P2.5 script dependencies: 10; P2.6 simpler distribution evidence: 11; P2.7 installed docs: 12; P2.8 proportionate jobs: 11,14. English policy: 3 and applicable work areas.
