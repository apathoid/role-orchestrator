# C27 — Model-facing Interface & Context Efficiency

## 1. Assignment and baseline

Implement C27 independently on `feature/model-facing-context-efficiency`, created from master at `0d93e06c59e120b9fbd9c27f165094e178e3ad92` (merge PR #9, C26). This is the implementation baseline, not the planning HEAD. The latter is the final documentation-only commit on this branch before implementation; record its exact SHA at the start of execution (do not attempt a self-referential commit hash). C26 research HEAD `5b676d3aba13c6bb2a8738cc583724315f4e827f` is an ancestor with identical files. Verify the checkout, baseline and CI; distinguish previous C26 exact-SHA engineering evidence from verification of the merge and C27. No new implementation on the old C26 branch. Acceptance A155–A164 in the [single matrix](../../tests/ACCEPTANCE_MATRIX.md).

This document integrates the original C27 plan and the independent review APPROVE WITH CHANGES (P2.1–P2.6, P3.1–P3.6); no separate C27-RP implementation cluster. Read [AGENTS](../../AGENTS.md), [.agents/REASONING](../../.agents/REASONING.md), applicable engineering instructions, [ARCHITECTURE](../ARCHITECTURE.md), [DECISIONS](../DECISIONS.md) (D25/D26/D27), [CONTRACTS](../CONTRACTS.md), [CONTEXT_AND_RECOVERY](../CONTEXT_AND_RECOVERY.md), [PROVIDERS_AND_CONFIGURATION](../PROVIDERS_AND_CONFIGURATION.md), [STATUS](STATUS.md), [IMPLEMENTATION_PLAN](IMPLEMENTATION_PLAN.md), applicable C18/C18N/C21/C22 and [C26](C26_MODEL_FACING_EVIDENCE_ACCESSIBILITY.md). Actual normative contracts govern; do not infer new runtime behavior from this engineering sequence.

## 2. Motivation and evidence

P1: local small/medium model runs exhibited malformed Intent fields, missing MCP intent wrapper, correction loops and native end_turn without submission. A medium run first submitted at ~42 minutes and spent ~14 more on corrections before cancellation. Cloud plan-review and tests had no observed Intent admission errors. The transport example mismatch is supported by code, but its causal effect on model behavior is unverified. Improve presentation, not semantics or a separate small-model protocol.

P2: user-provided debug2 traces and external codex-usage report (historical research observations; private inputs are not repository fixtures):

| Metric | plan-review | tests |
|---|---:|---:|
| Controller invocations | 7 | 21 |
| RO Workers | 8 | 0 |
| Final Controller prompt UTF-8 bytes | 1,071,259 | 1,061,423 |
| Final WorkMap bytes | 223,119 | 124,881 |
| outputRefs | 1,163 | 638 |
| refs matching records in same prompt | 218 (18.7%) | 618 (96.9%) |
| Recorded total tokens, including native child threads | 54,211,104 | 36,080,675 |
| Recorded uncached input tokens | 6,011,873 | 7,307,345 |
| Cache ratio first Controller LLM requests | 4.93% | 7.27% |
| Cache ratio later Controller requests within session | 98.74% | 99.69% |

In tests, 20 successful Controllers chose continuation; last invocation stopped on provider usage limit, not proven context overflow. ~10.12 MB of unchanged historical records repeated across ~13.04 MB RO prompts; ~97.65% of main Controller uncached input occurred at first requests. Native codex-auto-review contributed ~48.9% of recorded uncached input in tests. Exact billing/quota attribution, native comparator and causal mechanism of cache loss are unknown. Matching refs measure overlap, not safe savings: Outcome membership may be unique. Cloud Catalog measured 10,199 B with seven profiles and two identical capability sets, gross repeated data ~3,940 B before new representation costs. Sequential prompts had observed common prefix 1,425 B. None of these numbers is a production threshold or guarantee of model utility. Repeated history across invocations is distinct from duplication in one representation. No private traces or secrets committed.

## 3. Invariants and scope

Model owns objective interpretation, strategy, tools, skills, delegation, selection/interpretation of evidence, sufficiency, completion and continuation. Host owns trusted authority, coordination, identity/provenance, resource ownership, lifecycle and its own technical representation. Provider owns native tools, permissions within existing contracts, history, compaction, cache and native subagents. Catalog is RO-managed capability information, not native capability inventory. Real files, scripts, terminal, skills, VCS and mutable workspace remain transparent; no new gates, no provider-specific branches in Core/Application, no fixed workflows, no automatic continuation suppression, no mandatory retrieval, no Host semantic selection/summary/ranking or relevance score.

**Accessibility preservation:** previously directly available facts/values must not become less accessible solely due to optimization. Distinguish direct value, unambiguous in-context reference, tool retrieval, new invocation and unavailable. A simple same-Invocation reference may be equivalent only if actual delivered target contains the equivalent value, attribution, scope and relations, and does not introduce disproportionate reconstruction work. Saved data in journal or ports is not evidence of equivalent delivery. No new effectively necessary retrieval or continuation to reconstruct previously available content, including intent_text without MCP. No runtime accessibility classifier or quality gate. Technical facts AND relationships must survive, not just identifiers. Repetition alone is not a defect; retain useful redundancy and self-contained representations where normalization is not justified.

**Mandatory changes:** transport-specific example; audit and eliminate demonstrated redundant RO-owned static explanations; preserve intentional dual Intent structure description and existing fallback. **Mandatory research / conditional production change:** annotation-only schema, compact Catalog, WorkMap, lifecycle previews, historical bodies, stable prompt prefix. NO CHANGE is valid for each conditional item with concrete evidence and rationale, not automatic PASS. Prefer small local changes; no optimization merely to hit bytes, fields removed or tool-call target.

**Out of scope:** persistent sessions, incremental history delivery, native history ownership redesign, repacking/packing engine, modified default or configured budgets, capture limits, new token accounting runtime, new evidence tools/registry/state, new scheduler/lifecycle, migration/compatibility mode, provider-specific schema rewriting/negotiation, native auto-review changes, artificial workspace or native capability suppression. Do not prepare infrastructure for future persistent sessions. Findings outside agreed scope are reported, not silently fixed.

Preserve all existing authority, permission, scope, canonical IDs, exact values, provenance, resource limits, cancellation/recovery, unknown effects, proposal lineage, replacement last-wins, advisory preflight and authoritative admission. Existing C26 evidence contracts A148–A154 retained.

## 4. C27.0 — Baseline and representation audit

Locate actual owners:
- `src/adapters/invocation-prompt.js`, `src/application/controller-intent-instructions.js`, `src/application/decision-instructions.js`: delivery and static contract.
- `src/adapters/mcp-bridge.js`: tool definitions, aliases, tools/list wire limits and existing description fallback.
- `src/application/controller-intent.js`, `controller-preflight.js`, `orchestrator.js`: authoritative registration/admission vs advisory data; no semantic change intended.
- `src/application/configuration/catalog.js`, `controller-context.js`, `context-bundle.js`, `context-access.js`: trusted Catalog vs model projection, orderedWorkMap, historical dedup, existing budgets and history.
- `src/adapters/acp/provider.js`, other actual adapters, `src/core/ports.js`: delivered prompts, native ordered user content, provider-neutral contracts.
- `scripts/c21-model-facing-comparison.mjs`, existing tests/fixtures/resource probes; inspect actual package scripts and CI rather than invent commands.

Freeze reproducible input snapshots, configuration, explicit requests, budget, delivery and runtime versions in engineering comparator. Measure UTF-8 bytes per prompt section, total, descriptions, schema, wire list, Catalog/capabilities, WorkMap/refs, lifecycle categories, historical bodies/coverage, common prefix and construction cost. Cover legacy Decision v1, intent_text, intent_mcp, alias collisions, Worker control, no history, sequential history, parallel delegation, correction/recovery, user continuation, explicit history/workCursor, budget saturation. Reuse actual Operation and adapter fixtures. No runtime metrics engine.

Inventory substantive overlaps by source, owner, identity, delivery conditions, purpose, unique data/relations, cost, and consequences of removing. Distinguish intentional redundancy, exact redundant presentation, overlapping non-equivalent facts, and cross-invocation repetition. Identify baseline failures before fixes and record evidence. Do not reopen C26 without concrete relevant defect.

## 5. C27.1 — Controller interface presentation (mandatory)

### 5.1 Transport-specific example

Current controllerIntentExample is an unwrapped object; renderInvocationPrompt uses the same controllerIntentContract for intent_text and intent_mcp. Keep one shared structure description and make only example delivery-specific:
- intent_text final message: `{"finalAssessment":{"overall":"complete","answer":"Example answer"}}`.
- intent_mcp: arguments `{"intent":{"finalAssessment":{"overall":"complete","answer":"Example answer"}}}` for the actual negotiated tool name (existing controllerDecisionToolName and alias resolution). Clearly label arguments, not final text. Keep shape-only/not-task-strategy qualifier. Do not add a separate wrapper reminder, fictional IDs/refs, findings or prefilled schema. Existing replaces semantics unchanged.
- Legacy Decision and Worker delivery unchanged; no automatic wrapper repair, inferred fields, parser/validator changes or alternate protocol.

Tests: actual rendered prompts and wire definition, normal and collision aliases including external submit_decision, correct example through existing applicable decoder/registration, legacy and Worker unchanged. Verify provider adapter uses the negotiated alias rather than a hard-coded MCP name.

### 5.2 Intentional dual structure description

Retain full shared controllerIntentInputDescription in normal intent_mcp Controller prompt AND submit_decision description, including all allowed fields, values, omission and ownership. intent_text retains full reference in prompt. Do not require duplicating expanded controllerIntentContract (coordination, answer guidance and example) in MCP description. Existing bounded transport fallback may shorten own description; preserve that fallback and full prompt, do not increase resource limits. Reuse common source to prevent drift.

### 5.3 Consolidate only RO-owned static explanations

Inspect all static technical instructions and descriptions, including coordination, native capability vs Catalog boundary, registration vs admission, preflight, retrieval, final answer, correction and independent native tools/skills/subagents. Remove a repetition only when its practical purpose is retained at the point it is needed. Preserve necessary instructions across delivery modes and addressable diagnostics. Avoid case-specific advice based on one model failure or reducing tool calls. Do not rewrite or dedup user objective/constraints, configured role instructions, materialized skills, project instructions, model results, native descriptions or external tool definitions, even if identical. Preserve existing delivery-specific technical transforms without broadening them. No general prompt rewriting. Test repeated arbitrary strings in distinct sections, delivery transforms, normal dual description and bounded fallback separately. Document each removed explanation and surviving location; if a particular repetition is useful retain it.

## 6. C27.2 — Annotation-only ControllerIntent schema (research, conditional)

Current envelope in mcp-bridge: type object, properties intent:{} and replaces:{type:'string'}, required:['intent'], additionalProperties:false. Inner {} deliberately allows malformed declarations to reach existing registration and correction, including invalid replacements. Preserve outer schema and all existing decoder, lineage, registered flags, advisory preflight, authoritative admission and correction behavior.

Research whether inner descriptions with structural applicators (`properties`, `items` only with nonrestrictive subschemas) improve model comprehension without narrowing acceptance of any JSON value. No inner type, required, enum, const, bounds, pattern, restrictive combinators, additionalProperties:false or other assertions. No default, prefilled examples, fake IDs, assumed findings, default completion/status. The schema describes interface, not a template. No second executable contract/schema service, split tools or provider-specific policy.

Compare baseline/candidate at distinct layers: local schema semantics, actual MCP tools/list and tools/call, native harness conversion, actual native delivery to registration, model utility (separate). For pinned supported integrations (including OpenCode and Codex ACP where applicable), investigate generated schema, type/required inference, strictness, rejected values and actual delivery. Positive compatibility confirmation required for affected supported native paths, not absence of contrary evidence. If unavailable, keep intent:{}; do not require proof for arbitrary unsupported clients.

Fixtures: correct Intent; empty, null, scalar, array, unknown fields, malformed nested values/status; valid and invalid same-lineage replacement (including invalidation of prior candidate); unrelated and cross-invocation behavior; existing outer envelope errors remain unchanged. Compare delivery, receipt, diagnostics and authoritative result; malformed reaching RO does not mean accepted. Use actual bridge registration and supported harness probes, not only local validator.

Wire preservation (also applies to all changed RO tool descriptions): large registered external catalog, large descriptions/schemas, aliases, existing pages/membership, near-boundary and saturated responses where baseline succeeds only with shortened RO description, legacy/injected ProviderPort. Compare actual serialized wire envelope, including worst-case existing bounded fallback; no previously deliverable definitions become inaccessible. Preserve all external definitions and names exactly. Do not raise limits, shrink external definitions, change page membership, introduce new fallback/negotiation or provider-specific rewriting. A candidate that cannot preserve previously allowed boundary cases must not ship. Do not interpret finite fixtures as proof for arbitrary clients. If compatibility, wire preservation or proportionality is not established, record NO CHANGE and retain current schema. Native quality evidence separate from engineering completion.

## 7. C27.3 — Compact model-facing Catalog (research, conditional)

Current createCatalog builds profile capability maps; controllerContext projects entries (skill body already omitted). Trusted CatalogPort/list/resolve, reasoning, selection, admission and authority must remain unchanged. Compare self-contained baseline with simple local grouping of identical full maps; consider naturally grouping by provider and equal maps without new ID namespace, or a simple in-context reference only if clearer. Do not assume same provider implies same capabilities. No mandatory capabilitiesRef format, no registry/tool/API, complex inheritance or new persistence. Any added metadata/instructions count against savings.

Exact equivalence includes every capability key, support, source, detail, unknown/absent vs known empty, and any other existing field. Keep model/provider/profile IDs, unavailable reasons, reasoning mode/options/default/source, roles, skills and tools, unique fields and full capability attribution. No secrets or launch settings exposure; no change to native capability independence.

Fixtures: one profile, identical sets, different maps under same provider (injected Catalog), different providers with equal maps, missing vs empty, unsupported/unknown/source/detail differences, unavailable profiles, selectable/native reasoning, legacy/injected Catalog, required capability resolution/admission. Test reconstructibility from one actually delivered projection without extra calls (test-only), including small budget. Compare net bytes and comprehensibility; retain self-contained profiles if normalization causes disproportionate reference resolution, instructions or complexity, or benefit insignificant. Record evidence and NO CHANGE if appropriate.

## 8. C27.4 — WorkMap audit and targeted representation (research, conditional)

Inspect orderedWorkMap/operationWorkMap/controllerContext/minimalWorkRow. WorkMap is a stable addressable ledger, not merely a list of results. outputRefs contains ref, kind, source, completeness, availability; observationRefs are other observations for the Attempt. Outcome membership is not equivalent to Attempt membership. Maintain Action→Decision, Attempt→Action, Record→Attempt, Output→Outcome, record provenance and artifact relationships. No semantic classification of outputs (including intermediate native results) or model-specific strategies.

Audit final actual delivered context by exact identity, scope, attempt, kind, source, completeness, availability, provenance, actual value/excerpt/metadata/artifact and membership. Matching ref is insufficient. WorkMap may be the only available pointer for omitted records. 18.7%/96.9% overlap in previous runs is not removable share. Do not use minimalWorkRow as default merely because it exists; preserve its existing fallback. Investigate only safe removal of repeated metadata while keeping explicit relations, or other simple local representation with all previously available facts. No new chains of indirection. Preserve direct Worker results and unique pointers, even when outputRefs has hundreds of native observations; no new filtering by importance or kind.

Current order reserves explicit history, packs WorkMap/recovery in existing order conditional on explicit workCursor, user/lifecycle previews, then bounded history. A candidate present before packing may be absent/excerpted at delivery. Do not deduplicate against unbounded history or speculative packing. **No additional repacking, iterative search, refill of freed space after dedup, changed priorities or quotas.** A local transformation of final bounded representation with correct existing counters is permissible if simple; do not build runtime equivalence engine. Naturally freed space from smaller pre-packing Catalog may be used by existing packer; not an extra pass. Final prompt can be smaller with unused budget; no forced saturation. If local solution is not safe/proportionate, retain baseline.

Preserve revision-scoped workCursor, stable admission/reservation order (not completion), row identities, totals/represented/omitted/liveTotal, nextCursor, invalid/budget causes, explicit pages and late outcome semantics. Keep actual requested refs/recovery reservation and direct output availability; page retrieval is not equivalent to previous direct presentation.

Fixtures: high and low overlap similar to observed ratios, full/excerpt/metadata-only/omitted/artifact, unique membership despite equal ref, multiple Attempts for Action, independent parallel Workers/late completion, unknown dispatch/effect, cancellation, deferred/unstarted, explicit workCursor including historical revision/invalid/small budget, requested history/correction. Check actual final prompt and coverage of facts/relations, not only rows or reference counts. A negative result is an acceptable research closure.

## 9. C27.5 — Lifecycle and historical representation (research, conditional)

Audit workMap, outcomes, pendingAttempts, actions, cancellations, unresolvedAttempts, effectUncertainties, technicalCoverage, actionEvents for actual overlap. WorkMap not a universal substitute; outcomes may carry diagnostic code and other facts not in current page. Preserve direct visibility of unresolved attempts, unknown dispatch/effect, resource detachment, cancel source, late outcomes, technical wait and rejected/deferred actions under the same budgets/page choices. Do not trade small field savings for cognitive cost. No new interpretation of states or recovery.

Audit native submit_decision observations, submitted/registered/selected Intent, accepted Decision, findings, Assessment and native final result. Identical text does not establish identical technical fact. Preserve identity, scope, authorship, registration/admission status, provenance, original source and relations. Use existing mechanism where applicable; no generic content hash, normalization or semantic equivalence, second registry or resolver. Keep exact strings (UTF-16 code units, lone surrogates distinct from U+FFFD), null/falsy/empty values, JSON and artifacts; retain C26 corrections.

Specific baseline investigation: deduplicateInlineResults in controller-context compares attemptId/providerRef/source/provenance kind+sourceId and serialized value, produces duplicateOf with unavailableReason duplicate_inline before compactContext. Potential bug: target later excerpted/omitted while duplicate metadata survives. This is a supported code path / hypothetical loss, not an observed regression. Reproduce with actual bounded projection, comparing equivalent scenario without dedup where meaningful, varying budget and requested/recovery priority. A target present but excerpted, metadata-only, itself duplicate, out of scope, or missing is not proof of full equivalent value. Distinguish source/native completeness, capture, stored value and delivered representation. A fully delivered captured value may remain truncated relative to native source. Keep original attribution, do not falsely upgrade completeness. Do not create new duplicate chains.

New dedup must preserve previously delivered exact body or simple in-context equivalent final target, retain independent identities/provenance and ContextPort raw retrieval. Explicit requests and recovery must not newly return indirect pointers instead of directly delivered values. If existing defect is demonstrated and a small local fix meets all boundaries, fix with RED/GREEN; otherwise record limitation, do not expand mechanism or add repacking/universal resolver. No unconditional removal of overlapping Intent/Decision/Assessment bodies.

Fixtures: independent equal claims, same provider result with proven identity, different Attempts, rejected/replaced proposal, accepted Decision with distinct admission fields, final answer and follow-up, exact fetch, duplicate target full/excerpt/omitted/metadata/duplicate, requested value and recovery, lossless string/falsy/deep-wide accepted JSON, artifacts, scope, unknown effects, small budget. Report specific safe savings or NO CHANGE.

## 10. C27.6 — Stable prompt prefix (limited research, conditional)

Invocation identity appears early after delivery text and changes per invocation. Compare existing section order with minimal relocation of invariant RO-generated technical text, preserving instruction hierarchy and relative order of user/role/skill content, including intentionally split role instructions before/after Decision reference, current user text and active correction. Verify actual adapter/native sequence including ordered ACP user content, dynamic IDs, transport aliases and section measurements. Do not reorder native tool definitions, move dynamic data between native messages, change session metadata or provider-specific cache keys. Stable UTF-8 prefix is a measurement, not product invariant or proof of native caching; provider system text, native metadata, tools, history and cache behavior may account for loss. Worker control unchanged. Only ship if local and semantically neutral, otherwise defer. No own cache, serialization engine or cross-invocation optimization.

## 11. C27.7 — Engineering regression and architecture audit

Use actual accepted inputs to compare baseline/new normalized Intent, Decision, receipts, proposal lineage/registration and admission, advisory preflight, findings/assessment and exact user answer, action dispatch/dependencies, permission and resource ownership, cancellation/recovery and substantial Operation events (ignore only naturally variable transport IDs/timestamps where appropriate). No new admitted/rejected inputs due to representation; no host repair. Cover legacy, intent_text, intent_mcp, alias collision, Worker and actual registered external tools. Direct answer, native tools/skills/files/scripts/VCS and native subagents, optional delegation/parallelism, continuation without Workers, with and without retrieval, correction and native completion without extra finalize are valid paths. No required model behavior.

Retain A148–A154 and existing regressions: live total/tail/filter/positional fetch/canonical alias scope, exact value/chunk modes and actual envelope fallback, lossless byte reassembly, deep accepted JSON and mutation isolation, historical scope, external tool receipts, rejected-result identity, late effects/cancel. No reimplementation of C26. Existing C25 transport/resource guarantees unchanged.

Measure same-input construction/serialization time, allocations and sampled heap/RSS, history traversals, long history with thousands of observations, same versions and warmed/cold methodology as applicable. Avoid O(rows*history) scans, retained cache/index, full state copies or new resource limits. Document measurement limitations, no generalized SLA.

Audit each invariant with actual PASS/FAIL/UNVERIFIED and code/test evidence, not predetermined answers: model strategy ownership; native delivery/tool availability; no new formal or effective retrieval/continuation; identity-level coverage and technical relations; no user text rewriting; unchanged trusted Catalog/admission/permissions/limits/recovery/session lifecycle; no new persistent state or scheduler. Attempt to falsify changes. FAIL in optional optimization means revert/omit that candidate or fix locally; unresolved required invariant blocks engineering acceptance. Native gaps remain separately UNVERIFIED.

## 12. C27.8 — Quantitative comparison

Reuse/extend existing test comparator and resources probes (not runtime). Compare same Operation snapshot, budgets, configuration, explicit refs/workCursor, delivery. Include empty, sequential, parallel, large, short follow-up, correction, explicit requests and saturated contexts. If private snapshots available locally, replay plan-review/tests without publishing sensitive inputs; otherwise synthetic representative fixtures and replay UNVERIFIED.

Report baseline/new/delta: instructions and Intent reference, tool descriptions/schema and actual wire, Catalog/WorkMap/lifecycle/inline bodies, bundle and final prompt bytes, full/excerpted/omitted counts, refs, common prefix, construction time and peak heap/RSS. Net costs include reference metadata and instructions. Do not promise percentage reduction or force new records into freed space. Existing packing naturally selecting more records is allowed only with no new loss of previous facts.

Additionally compare actual canonical identity and technical relation coverage for each snapshot: preserved, improved, equivalent in-context, degraded or lost; exact value/portion, scope, provenance, completeness and Outcome membership. Compare represented relationships even if both endpoints exist. Check actual final delivery and native transforms, not just pre-packing candidates. New loss of prior availability solely due to optimization rejects candidate even if aggregate counts improve. No semantic scoring or runtime comparator. Bytes are not tokens, quota or task quality.

## 13. C27.9 — Native comparative acceptance (separate, optional for engineering)

When available run matched small/medium C26 vs C27 (e.g. four repetitions per model) on the same skill changed task, same target revision, harness, model/effort, budget, permissions and starting conditions. Collect completion and independent quality, generated tokens, prompt processing, first valid Intent latency, errors/corrections/end_turn, retrieval and invocations, wall time and throughput. User cancellation is not completion; don't interpret tool count alone as quality.

Cloud B vs D is primary C27 comparison: C26/C27 at same 1 MiB configured context. A direct native Codex ACP and C C26 at 256 KiB are separate overhead/budget research, not C27 prerequisites or default changes. Same coding, parallelizable review and short follow-up tasks, same starting repo and prompts/model/effort/approval/native features, no forced strategy or suppression of native subagents/auto-review. External collect_codex_usage.py or equivalent native-log tooling; no runtime usage accounting. Record unique responses, session/role and child threads, input/cached/uncached/output/reasoning (reasoning subset of output), initial vs later requests, compaction, quota observations, missing usage unknown, quality/time/completion. Native baseline is needed for causal cost claims. No exact subscription billing assumption. Separate engineering fixtures, actual harness checks needed to ship optional schema, and native comparative quality; latter not required in CI. If native tests unavailable state UNVERIFIED, keep schema permissive as required in §6.

## 14. Acceptance, delivery and handoff

A155–A164 in the single matrix. A157–A161 may close with justified NO CHANGE; required investigation and preservation tests still apply. A155/A156 required improvements, A162/A164 preservation, A163 measured evidence. Implement only proven minimal changes, no mandatory diff in every module. Use OBSERVED/SUPPORTED/HYPOTHESIS/UNVERIFIED per reasoning contract. Engineering steps are not runtime gates.

Run current applicable full root/core/contracts/integration/acceptance, actual Linux PTY, specification/checkJs/noEmit/import boundaries, resource probes and historical/C21 comparators, locked Nix flake/build/install/package/NixOS/release and lock immutability. Use actual commands from repository and record exits, counts, versions, exact SHA and CI URLs. Baseline RED/GREEN where a defect is reproduced; preserve existing tests, explain intentional presentation snapshot changes, no weakened tests/budgets. Distinguish implementation complete, regression verified, native verified. Historical PASS is not new HEAD PASS. Real models not mandatory in GitHub Actions.

Update STATUS with implementation baseline, planning HEAD, implementation and final HEAD, CI, measured results, findings/NO CHANGE reasons, limitations and native gaps. Update roadmap, matrix observations, and only affected normative CONTRACTS/CONTEXT_AND_RECOVERY/DECISIONS/CHANGELOG as actual implementation warrants; no speculative new D-number or contract now. Preserve earlier evidence; no private traces. Report each stage with source/owner, decision, changed files, concrete tests and measurements, limitations. Separate exact-SHA engineering readiness from independent review and native comparison. No merge to master without separate authorization.

Future separate research: Native Session & Context Ownership, repeated history cost, native provider lifecycle/compaction and fair direct-native comparisons. No infrastructure for it in C27.

## 15. C27-R1 — Review correction engineering record

Review baseline `c79ead6f937d266e0e803745490565b4e3d87260`; P2.1–P2.5 / P3.1–P3.4 are corrective work within the original scope. Exact-SHA results in STATUS.

### Instruction redundancy audit (P3.2)

| Information | Actual owners / locations | Decision and reason |
|---|---|---|
| Requirement.reason | Shared Intent input description and Decision coordination contract | Remove repeated sentence only in Intent reference; legacy Decision retains standalone guidance. |
| Intent structure | Intent reference and normal submit_decision description | Retain intentional dual access; bounded fallback may omit own detailed tool description, not full prompt. |
| Direct answer / delegation | controllerInstructions ownership and decisionCoordinationRules legal combinations | Retain: strategy ownership vs technical field combinations and no mandatory Worker. |
| Accepted terminal Actions | controllerInstructions explicit model acceptance vs decisionCoordinationRules terminal-ID constraint | Retain: semantic acceptance differs from admission and valid field targets. |
| Fresh IDs / retry | controllerInstructions replanning and effect guidance, coordination rules, Action structure | Retain: field pairing/fresh identity vs actual already-dispatched Action ownership and unknown effects. |
| Assessment | Input structure and author binding, controllerInstructions evidence/requirements, assessmentAnswerGuidance | Retain: structure, attribution, evidence sufficiency and exact user-facing answer are distinct. |
| Native tools | controllerInstructions Catalog independence, MCP delivery and short description | Retain: native capabilities vs RO Catalog and continuing native work after proposal registration; own short description must stand alone at wire fallback. |
| Retrieval | controllerInstructions scope/completeness, retrievalDetail actual negotiated names/fallback, list/fetch descriptions and coordination cursor rules | Retain: available path, address/offset/permissions and meaning of results differ; no mandatory retrieval. |
| Proposal lifecycle | MCP delivery, decisionShortDescription and normal tool description, active correction | Retain: registration/replacement/finality vs current rejection-specific facts; fallback remains useful without full tool description. |

No arbitrary instruction/user/skill/native/external text deduplication. No further static removal merely for byte savings.

### Historical reachability and bounded presentation (P2.2–P2.4)

- Ordinary provider ingress: `providerEvidenceRef(operationId,attemptId,providerRef)` plus invocation-local `providerReports` accepts the first observation, returns the same ref for an equivalent report and does not append a conflicting report. `recordLate` excludes already known canonical refs. Outcome binding resolves pointers, not independent observations. Independent Attempts have different identities. `operationHistory` marks conflicting canonical refs ambiguous. Thus no ordinary path was identified producing the original synthetic distinct-ref pair. Local snapshot validation requires unique observation refs and coherent reservation/dispatch/outcome ledger; it does not prove a provider hash for all legacy values. No supported legacy producer or injected Store state generating the original pair has been established. The prior fixture bypasses dispatch and is an invalid snapshot; retained only as projection research, not a basis for a runtime mechanism.
- Canonical and positional addresses can be accepted together by the existing decoder. `materializeControllerHistory` may return the same canonical record twice; positional fallback can instead yield a separate representation under a small fetch budget. Requested ref/position filtering removes overlap with ordinary history, and recovery priority applies only if its source is still in ordinary history. Range selections have separate chunk refs. No validation restriction is introduced.
- Remove C27 post-packing orphan restoration entirely; P2.3 object-identity flaw is not applicable to that removed mechanism. Do not remove historical `deduplicateInlineResults` or change the store, ContextPort, source identity, or budgets. The local self-marker correction uses the existing final selection map, after original packing, only if a directly delivered value and exactly equal remaining metadata are present; never substitutes a value, removes independent metadata or repacks. Partial/omitted target and distinct projections retain baseline behavior. New end-to-end comparator executes the real request path on archived baseline and current revisions; results and any limitations in STATUS.

### Comparison design (P2.5/P3.1/P3.3)

The existing C27 comparator now adds seven actual accepted Controller-only invocations with 170 reports per invocation, canonical/positional requests in both orders, small fetch/packing budgets, whole value plus two independent ranges, repeat/conflicting ingress and equal independent observations. WorkMap Outcome memberships are emitted by the fixture, not inferred from equal refs. Coverage indexes multiple delivered representations per ref; separate actual request summaries track positions, direct values, excerpts, duplicate markers and request/work counters. Sequential prefix pairs use actual consecutive Invocations, including after Worker, correction and follow-up. Catalog research reconstructs the original exact maps; schema research remains local Ajv only. Actual measured results in STATUS; no native cache or quality guarantee.

### Final engineering closure — repeat independent review of C27-R1

Review HEAD `cad9dab18ffdb6943deb643087de3f60c26d4ef5`: architecture APPROVED, prior P2 findings CLOSED, engineering CI [#46491584124](https://github.com/apathoid/role-orchestrator/actions/runs/46491584124) SUCCESS. Final P3 clarifications are documentation-only, not a new cluster or production change. See STATUS for the exact checked PR merge SHA and quantitative fixtures.

**P3.1 — partial duplicate target (DOCUMENTED; baseline behavior preserved).** Two whole-record selections may both materialize a full saved value before packing. The existing inline deduplication creates a self-referencing `duplicateOf` marker; bounded packing may subsequently excerpt the preferred target while retaining the marker. In this case C27 deliberately preserves baseline representation: an unavailable `duplicate_inline` marker and a truncated excerpt can share the same ref. The marker alone does not establish access to a complete saved value; an excerpt is not a full value. An omitted target or a differing metadata projection does not authorize removal either. Exact stored records remain independently addressable via the existing scoped retrieval mechanisms, subject to their existing access, capture, retention and byte limits. No general historical deduplication repair, restoration, resolver, additional packing or required retrieval is part of C27.

Independent review reported the following isolated production-function results for a 3000-character saved string at Review HEAD (optional packing budget, not whole Invocation budget):

| Optional packing budget (B) | Preferred target | Self marker |
|---:|---|---|
| 8000 | Full value | Removed |
| 4000 | Full value | Removed |
| 1600 | Excerpt, 512 characters | Retained |
| 1300 | Excerpt, 512 characters | Retained |
| 1000 | Excerpt, 512 characters | Omitted |
| 700 | Excerpt, 402 characters | Omitted |

These are reviewer measurements, not new executor tests or native evidence; an end-to-end run with these exact parameters was not performed. The already verified actual request fixtures cover full-value alias RED/GREEN in both orders, fetch/packing excerpts, omitted selections, distinct independent observations and byte ranges; isolated reviewer evidence addresses this additional partial-target boundary. No extra fixture is necessary for the agreed documentation-only closure.

**P3.2 — request coverage (DOCUMENTATION CLARIFIED; NO CONTRACT CHANGE).** See [Context and recovery](../CONTEXT_AND_RECOVERY.md) for normative `historyRequestCoverage` semantics. A directly delivered whole-record representation can cover two materialized selections (requested/materialized/presented = 2/2/2 while there is one corresponding physical record). This is selection coverage, not unique object count or a guarantee of full payload delivery. The counter calculation, excerpt/unavailable attribution and budget semantics are unchanged.

**P3.3 — comparator scope (LIMITATION DOCUMENTED).** Engineering-only `coverage()` indexes multiple representations per canonical ref and compares their received position, Attempt, source, provenance, completeness and exact saved value where applicable. It is not a general historical alias resolver: a fallback ref such as `host:history-position:3:0` may not be counted as the original canonical record by its aggregate classification. The aggregate numbers therefore measure canonical representations in these fixtures, not all possible positional representations or universal accessibility. Actual canonical/positional request fixtures separately check position, exact values/excerpts, attribution and ranges; unchanged scenarios compare the whole representation exactly. Neither the comparator nor its assertions are changed, and no new alias registry or runtime accessibility scoring is introduced.

**P3.4 — evidence closure.** The repeat-review checkpoint passed all 41 CI steps, including 12 same-snapshot comparisons, high/low-overlap WorkMap and single-materialization-omission scenarios. See STATUS for the measured results. All A155–A164 engineering criteria close; C27.2/C27.3 justified NO CHANGE, WorkMap/lifecycle unchanged, scoped historical correction and prefix relocation retained. Native C27.9 remains UNVERIFIED. Final documentation commit is checked using the same workflow; its exact SHA/result is reported outside the self-referential STATUS checkpoint. No merge or next cluster authorized.
