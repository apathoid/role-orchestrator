# C28 — Model-owned Knowledge Exchange

**Согласованный план реализации для агента-исполнителя.**

- Repository: `apathoid/role-orchestrator`
- Branch: `feature/model-owned-knowledge-exchange`
- Implementation baseline: `4c04f6799cf41bd752a82a603d890d2dbbef2c1e` (master после merge C27, PR #10).
- Acceptance: A165–A179, [единственная матрица](../../tests/ACCEPTANCE_MATRIX.md).
- Status: C28/R/R2 historical engineering PASS; independent review APPROVED C28 architecture, with one remaining R3-P2.1 targeted verification and informational R3-P3.1. C28-R3 correction implemented; final independent review/native UNVERIFIED. Planning HEAD фиксируется в handoff, не самоссылочным коммитом. Historical evidence §15–17; current correction §18 and STATUS.
- Scope approved by user after architecture review: remove excessive default delivery, preserve model ownership and WorkMap contract; review P1.1/P1.2 no longer blocking, P2.1 resolved by retention, P2.8 not applicable to retained contract; remaining findings covered below.

## 1. Цель и критерий результата

Первичная цель C28 — существенно уменьшить избыточную автоматическую передачу информации, расход контекста и токенов в последующих Controller Invocations. Средство — непосредственная передача уже сформулированных моделями знаний, результатов и необходимого технического состояния вместо реконструкции подробной истории нативных действий.

Не создавать новую систему памяти/knowledge management. Не добиваться уменьшения промпта ценой потери доступности записей, подавления нативных возможностей или ухудшения способности модели самостоятельно выполнить задачу. Нет фиксированной цели в байтах, токенах, числе retrieval, findings, Workers или Invocations. При неизменных знаниях и актуальном техническом состоянии рост числа промежуточных нативных событий не должен пропорционально раздувать стандартный промпт.

Before: new Controller session → automatic raw history + full WorkMap + results/decisions + state.
After: new Controller session → user input + model-owned results/findings + decisions + current coordination + explicit selection. Existing history and WorkMap remain addressable on demand.

C28 does not change ProviderSession lifecycle. Native session continuation (possible C29) and reconsideration of resource/context ownership (possible C30) are outside scope and not authorized by this plan.

## 2. Normative boundaries and approved decisions

Read AGENTS.md, .agents/REASONING.md and applicable .agents/engineering rules, docs/ARCHITECTURE.md, CONTRACTS.md, CONTEXT_AND_RECOVERY.md, EXECUTION.md, DECISIONS.md (D02, D27 and C12R.9/C18/C24–C27 relevant decisions), roadmap STATUS, IMPLEMENTATION_PLAN, C26/C27 plans and existing tests before changes. Resolve discrepancies against current actual checkout and user decisions. Do not copy coding-agent engineering stages into runtime.

- Model owns task interpretation, strategy, plan, tools, skill/subagent choice, delegation, claims, relevance, evidence sufficiency, acceptance, and the decision about what to pass to another invocation/model. Host owns only trusted authority, identity/correlation, technical state, resource limits, persistence, lifecycle, cancellation and recovery.
- Provider owns its native loop, capabilities, tool/skill mechanisms, session/history/cache/compaction within its actual contract. Prefer supported native contract and minimal bridge. Do not equalize providers to lowest common denominator; keep provider-specific normalization in adapters, not Application/Core.
- Native tools, arbitrary files, scripts, skills, terminals, VCS and native subagents operate naturally in real workspace. No Host interpretation of their semantics or forced registration as RO Actions. No Git/clean tree/cwd fingerprint or workspace snapshot gate, freshness/reconciliation, protected readers, isolation, automatic re-check, external tool reliability/replay layer.
- Finding is optional model-owned claim, not established fact. Reports and unstructured output are first-class. No mandatory progress report, MCP publication, evidence, retrieval, model acknowledgement or synthetic continuation. No automatic fallback merely because findings are absent; absence does not prove model incapacity or inadequate handoff.
- Model may voluntarily select historical observations or compose findings or use other existing native/RO mechanisms. It decides when to retrieve, repeat research, ignore a claim or continue. Host must not infer which facts a model read/understood/consumed, track knowledge per model, enforce reporting cadence or judge adequacy. No consumed flag, acknowledgment protocol, semantic watermark, relevance/freshness ranking or contradiction resolution.
- Preserve WorkMap and workCursor as existing explicit technical-access contracts. Removing implementation is NOT a goal or authorized subtask; remove full automatic delivery, avoid building its complete projection on ordinary path if achievable locally. No new background map updater, index/store or replacement ActiveWorkMap. It is a derived view of the existing Operation journal/Attempts, not state to maintain separately.
- Retain captured observations, original canonical refs and provenance, retention and current capture/transport limits. History is not guaranteed to include all native activity; distinguish capture, persistence, scope availability, delivery and semantic relevance/sufficiency. Do not emulate missing provider facts.
- Host may select technical categories for default delivery, not interpret the contents of arbitrary native activities. Primary data remain accessible according to existing contracts. No special-case interpretation for tests, code, subagents, skills or filenames.
- No new scheduler/state machine, state migration, forced reconciliation, universal search engine, semantic/vector retrieval, model summarizer, persistent caches/indices, new configuration modes, quotas, changed budgets, runtime token accounting or speculative infrastructure. Existing protocol validation/admission/correlation/permissions remain in force. No automatic replay of unknown effects.
- Research tasks can conclude justified NO CHANGE when existing mechanisms suffice; core default-delivery and WorkMap changes are mandatory. If proven architectural obstacle is found, document evidence and the smallest solution; do not silently widen scope. Native quality evidence remains separate from engineering completion.

## 3. Baseline evidence and limitations

Previous user debug3 analysis reported 33 Controller Invocations, 12 unique prompt dumps, zero RO Worker Actions, 31 findings, mean 1037 KiB prompt (ACP updates 67.7%, WorkMap 15.8%), mean first-request input 346649 tokens. Counterfactual estimates: 874 KiB without WorkMap, 171 KiB without WorkMap and ACP updates, 86 KiB retaining knowledge/Decisions/state. Not measured C28 results; operation did not end in successful final Assessment; no proof of multi-role or reduced-context quality. The 31 findings reportedly had no direct primary observation support (10 cited prior findings). Do not conclude an interface defect from this single sample.

User reports Terra independently initiated subsequent Controller Invocations in testing runs. Current contract proves that this is possible and that context selection and findings are available; it does not prove actual use of contextRequest or adequacy without raw history. If original archive is available with user's permission, inspect exact accepted intents, actual delivery and model results (separate distinct dumps from total invocations). Otherwise mark archive-specific observations UNVERIFIED; use reproducible accepted fixtures and native probes. Never reconstruct missing traces or commit user data/secrets. Do not treat lack of findings as proof of inability.

C27 master contains completed engineering/review evidence (cad9dab18..., CI 46491584124, root 869/869, PTY 15/15 per STATUS; native UNVERIFIED). Re-run relevant checks on actual C28 SHA; do not claim new verification from old CI.

## 4. C28.0 — Baseline and contract research (A165)

Before corresponding production changes, inspect real producers and consumers. Establish baseline SHA, Node 24/locked ACP SDK, configured adapter modes and budgets, exact serialized prompts and prior comparator tools. Research within this iteration; no separate preliminary cluster.

Map each record's producer, semantic owner, capture/persistence, canonical identity, provenance, admission/late semantics, delivery/retrieval, relations, scope and failure modes. Include literal user turns/attachments/skills, accepted Decisions, proposals/receipts, admission results, assessments, native messages/tool events, Worker outputs, findings, model summaries, artifacts, explicit selections, lifecycle facts and active correction. Compare full original Operation state versus its representation.

Inspect at minimum:
- src/application/controller-context.js (operationHistory, coordinationFacts, orderedWorkMap, controllerContext, pendingControllerHistoryRequest, deduplicateInlineResults), context-bundle.js, context-access.js, handoff.js, finding-history.js, live-evidence.js, orchestrator.js (acceptReply and commit/late paths), decision-recovery.js;
- src/core/ports.js, contracts.js, controller-intent.js, finding.js, observation.js, operation.js; actual Store decode/replay/validation and trace/inspect consumers;
- src/adapters/invocation-prompt.js, acp/provider.js, cli/codex-result.js, mcp-bridge.js and existing controller delivery contracts.

### 4.1 Result identity (review P2.2)
Follow ProviderResult.output, outputObservationRef, outputObservationParsed, Outcome.outputRefs, attempt-output:<id>, controller-output:<id>, native final messages and Controller declarations through actual acceptance/journal/reopen. C12R.9/C26 deduplicate only exact proven identity; a Worker result may be a native observation, not an attempt-output record. Outcome.outputRefs may include intermediate events. Controller declaredResult used for correction is distinct from native final result (MCP declaration can replace correction identity). Determine which technical relations survive persistence. Do not infer identity by prefix, last message, text equality alone, length, provider name, regex or generic outputRefs membership. Distinguish no output, empty/falsy valid output, incomplete capture, provider error, failed/cancelled/late report, parsed intent, declared value, ordinary report and assessment. Identify all paths and any actual missing durable link.

### 4.2 Voluntary handoff (review P1.1/P1.2, agreed)
Inspect expressiveness and actual delivery of nextController.continue, contextRequest.refs/cursor/workCursor, findings, ordinary native final message and existing model summary. Test Controller with a bare continue; no findings and no meaningful final; model voluntarily selects earlier raw data; model leaves ordinary text; with and without MCP. Existing nextController is not an arbitrary text field; don't assume a new field is needed. Determine whether native ordinary text/other existing mechanism can carry a model-chosen report. Do not require structured findings to continue. Only propose minimal optional extension if a concrete limitation is demonstrated; ordinary model behavior and empirical quality are the test, not a Host completeness guarantee.

### 4.3 WorkMap and budget
Identify unique relations and all consumers (including explicit workCursor/recovery), current preview duplication and packing order. Establish which are needed inline as current lifecycle facts vs on-demand through retained WorkMap. Audit accepted Decisions' actual content, references, rationale if present, duplicate findings, objectives and acceptance/dependency/cancellation semantics. No semantic extraction from Decisions. Keep accepted Decisions by default unless safe structural change is proven.

### 4.4 Reproducible baseline
Reuse C17/C21/C26/C27 comparators where practical. Build reducer/admission/Store-valid snapshots and real adapter fixture ingress: empty, Controller-only, long native history, findings-heavy, no findings, ordinary and structured Worker report, deduped output, parallel Workers, native subagents where supported, explicit context, active correction, recovery, cancellation/late result, user continuation, saturated budget. Include same knowledge/state with varying intermediate records. Record raw baseline facts and exact values, not just counts. Research report: current flows, scope/identity, missing relationships, cost, alternatives, supported decisions and NO CHANGE rationale. No production change based solely on a trace or speculative need.

## 5. C28.1 — Model-owned Findings (A166–A167; conditional changes)

Verify actual model-facing Controller paths legacy Decision, intent_text, intent_mcp and persistence of ControllerIntent.findings. Existing findingId/author/subject/claim/supports/uncertainties/supersedes contract; author correctly attributed by trusted binding. No extra severity/confidence/freshness/importance/status fields. Preserve independent equal claims, superseded claims and contradictory findings; no automatic deletion/merge/verification.

Investigate Worker ProviderResult.findings through actual ACP/CLI or custom ProviderPort (JSDoc field alone isn't proof of model-facing capability). Ordinary text/structured reports must work without findings. Prefer NO CHANGE if no concrete RO-specific use case is blocked. Native mechanism first, existing RO bridge next, minimal optional extension only if ordinary report and existing paths insufficient. No symmetric Worker submit_decision, new finalization stage, separate store or in-flight durable publication lifecycle. Optional interface must not end turn or restrict tools. Define author, reference validation, commit, cancellation, late/failure semantics if extended; no expansion of authority. Controller-authored findings based on Worker report are attributed to Controller, not Worker.

Exercise empty supports, duplicate id, wrong author, unknown and out-of-scope refs, ambiguous aliases, supersedes, error in optional findings while ordinary valid result remains available. Preserve existing validation/admission; don't silently fix content. If current behavior conflicts with ordinary-result preservation, demonstrate and fix only the relevant boundary. Don't mandate findings or model tests requiring them. No prompt growth except a small local clarification if demonstrated necessary.

## 6. C28.2 — Evidence Accessibility (A168; conditional changes)

Use C26 LiveEvidencePort and ContextPort, not another evidence service. Check native tool identity → canonical scoped observation ref → optional finding support → selected handoff → historical fetch. Inspect evidence_list/evidence_fetch, native scope/positions, payload completeness, omitted metadata, byte range and artifact availability. Determine whether finding supports can be authored naturally without scanning excessive unrelated records; NO CHANGE acceptable.

Distinguish known ref from payload access and full capture, model report from provider tool observation, agent exit from tool exit/success, finding from truth. No obligation to cite primary evidence or recheck. Verify prior finding and primary support, empty supports, truncated/unavailable values, ambiguous invocation-local alias, late/cancelled report, artifacts and ordinary retrieval. Review receiveWorkerFindings/validateFindingRefs caller scope: existence in operation is not proof Worker saw payload. Preserve actual authority and provenance; do not broaden Worker access or impose new semantic citation rules to compensate.

## 7. C28.3 — Knowledge-oriented Controller Context (A169–A171, A173, A176; mandatory)

Change standard candidate delivery BEFORE existing packing; do not pack all history then delete. Preserve original operationHistory/ContextPort behavior for explicit access. Use existing Operation, ContextItem, authoritative journal and packer. Deliver:
- mandatory literal user text (all turns and constraints), current ordered native content, attachment/skill selection and existing C24 historical-content contracts;
- catalog and required technical interface, active correction and current lifecycle/resource facts;
- saved findings, ordinary and structured Worker results, technically identified Controller results, accepted Decisions, assessments and model-owned summaries intended for transmission, plus model-selected context;
- raw intermediate activity is not a default candidate solely because captured. Explicit model selection, exact native result identity, active correction and other existing delivery obligations override exclusion.

No automatic backfill of freed budget with raw activity. No provider name/prefix or content heuristics; technical category is a delivery contract, not judgement of semantic relevance. Unknown native distinction: inspect actual adapter contract; do not guess or silently lose a proven result. No special interpretation of native tool output/subagent reports or arbitrary skills/scripts. Preserve capture as-is.

### 7.1 Results and durable identity
If research proves an existing relation insufficient, persist the minimal checked canonical pointer within existing authoritative attempt/outcome/event semantics, not full duplicate body or separate registry. Keep native final result separate from correction declaration; preserve optional adapter identity, exact provenance and original refs. Define normal, late and duplicate event acceptance, snapshot decoder/replay, old records without link (honest unknown; no migration or invented ref). Existing correction identity must remain unchanged. Actual accepted/reopened cases prove output identity, not artificial journal injection. Do not classify all model_claim or outputRefs as reports. Ordinary result with no findings, empty result, identical independent reports, failed/cancelled/late and truncated cases must retain factual attribution; no successful-result inference from exit.

### 7.2 Controller continuation
Directly supply saved model results/claims, accepted Decisions and relevant assessments in ordinary path. Model owns what to pass; a bare continue remains valid, no auto-report, auto-history fallback, retrieval requirement or completion gate. If existing voluntary handoff works, no new contract. Test explicit contextRequest and native ordinary final-result path end-to-end where supported. Practical quality is N8/N11/N12 experiment, not a Host guarantee; material observed regression warrants investigation of delivery policy rather than forcing models to compensate.

### 7.3 Packing (review P2.4/P2.10)
Audit current code: explicit request reservations, recovery, WorkMap, technical previews, then compactContext. Simply changing candidates is insufficient if old previews consume all optional bytes. Preserve existing budgets and mandatory overflow semantics, literal-user invariant, correction and actual explicit selection priority; keep current coordination facts and ordinary model results naturally delivered under sufficient budget. Reuse packer or minimally adapt order on evidence. No fixed per-category quotas/semantic priorities. Test competition between many older findings/Decisions, new Worker report, many lifecycle facts and explicit historical selection; large reports, tiny and adequate budgets, exact bytes and coverage. Do not remove whole-record default delivery just because an explicit range or excerpt with related identity was requested; preserve exact canonical/positional/range semantics, C27 proven duplicate-target handling, no unproved coalescing or post-packing refill. Avoid double full body only when exact proven identity and same representation contract allow it. Under insufficiency, honest excerpt/unavailable/omitted representation and existing retrieval; no unbounded guarantee.

Use compact objective counters/coverage when needed, not an exhaustive omitted-reference list. Distinguish absence/non-capture, source completeness/availability, out-of-scope, excluded-by-default policy, budget omission at materialization/presentation and actual delivered/excerpted record. Do not leak scope or imply that absent marker proves full delivery. Avoid new redundant metadata. Retain historical Decisions unless research justifies a structurally proven presentation-only dedup preserving references, reasons, relationships and original access; NO CHANGE valid for this investigation.

### 7.4 User/correction
Preserve C24 literal chronology, ordered text/image/audio/resource/link, current mandatory vs selected historical attachments, user-selected skill and clarification/follow-up, C18 correction identity and registration/admission distinction, rejection reasons, bounded inline correction and explicit recovery retrieval. Current correction remains directly interpretable. No new native session or invocation just to obtain context.

## 8. C28.4 — WorkMap Delivery Optimization (A172–A173; mandatory)

Keep existing WorkMap implementation and workCursor contract. Stop automatically including full WorkMap entries, exhaustive observationRefs/outputRefs arrays and redundant historical projections in standard prompt. Preserve compact discovery/instructions needed to use explicit workCursor; reuse existing paging (including 0, revision/index, stable membership and current facts, invalid_cursor/budget/end reasons). Explicit workCursor must still deliver requested page according to existing budget and request guarantees, including after continuation/recovery. Do not remove decoder/schema support or silently ignore accepted requests. Verify actual model-facing path not only direct helper.

WorkMap retains unique relationships Action→Decision (objectiveRef), Attempt→Action, accepted-only row, disposition, dispatch certainty, cancellation, terminal/effect, Output→Outcome, capture availability and observations→Attempt. ContextPort alone does not represent every lifecycle event; retained WorkMap provides access without reimplementing those relationships. Existing canonical/positional refs remain stable.

Direct technical state: pending accepted-but-unstarted Actions/dependencies, active/deferred/rejected work insofar as existing lifecycle indicates current state, newly available outcomes/results, unresolved attempts/unknown effects, cancellation and late outcomes, technical error/resource facts. Distinguish current status and objectively persistent technical consequences from historical completed work. Preserve admission rejection vs execution rejection and unresolved vs terminal unknown effect. Reuse coordinationFacts/actions/outcomes/pendingAttempts and existing state; do not create an ActiveWorkMap or second journal. No 'unread/consumed' status. Ensure active work does not vanish merely because WorkMap is no longer inline. Historical lifecycle facts remain available through existing explicit map/state contracts. Under budget pressure keep honest coverage rather than claiming absence.

Avoid constructing full WorkMap on ordinary path if a straightforward local change suffices; no background update/cache or extra persistent projection. A linear read of existing journal is acceptable; measure actual cost. No mandatory refactor of all history producers. Do not alter diagnostics/trace consumers that legitimately use WorkMap. Retained workCursor makes review P2.8 inapplicable.

## 9. C28.5 — Context Discovery & Inter-model Handoff (A174–A175; mandatory verification, conditional changes)

Check effective existing discovery with large accepted operation: known Action/Attempt → relevant report, observations, author/findings, Decision, Outcome and evidence refs. Use explicit WorkMap for lifecycle relations, ContextPort.list/fetch for actual records and ranges; no requirement to replace map with new index. Check MCP and non-MCP routes (nextController.contextRequest refs/cursor/workCursor, intent_text and legacy as supported) and handoff Action.contextRefs. Native distinctions permissible; do not make MCP prerequisite or normalize to lowest common capability.

If demonstrated address discovery is unnecessarily expensive and existing mechanisms insufficient, consider minimal structural filter in existing port e.g. attemptId or actual record kind; no mandatory new filter/tool, query language, semantic ranking, persistent pagination state or global index. If changed, bind cursor to filter/scope/revision, retain stable membership, late availability, no missing/duplicate rows, budget/end/invalid and closed behavior. Don't change existing cursor semantics by default; ensure old forms still work and applicable non-MCP access remains available. Restrict exact refs/positions/filters to existing trusted scope, authority revocation and cross-operation share rules. New filters cannot expand scope.

Handoff Worker keeps Controller-selected refs, original report/claim/author, observations/artifacts, user inputs and existing technical facts. No automatic global findings list to Workers, no transitive grant through Finding.supports. Selecting F1 with O1/O2 supports does not grant O1/O2 unless independently authorized; Controller may choose those refs separately. Verify receiver can independently assess, contradict, re-read evidence or ignore findings. Don't require same strategy, finding count or content. Preserve exact selected order, provenance, unavailable indicators, scoped range retrieval and C24 native attachment path.

## 10. C28.6 — Regression and architectural audit (A176–A178)

On actual admitted fixtures, compare technical invariants: same decoder (legacy/text/MCP), registration/replacement/preflight, admission, independent Workers and wait policies, dependency, permissions, cancellation, resource ledgers, late results, recovery/unknown effects (no replay), final assessment, actual user answer, ACP/CLI native features, C25 transport vs capture, C26 exact evidence/aliases/positions/ranges, C27 duplicate-inline/explicit selection/correction. No new restrictions on workspace/environment or mandatory workflow; one Controller and direct answer remain full paths.

Negative/boundary fixture checklist:
- Controller no findings/no native final; bare continue; explicitly selected historical record/range; findings with no supports; direct answer; native tools/subagents/skills without RO registration.
- Worker plain, structured, deduped native final, equal independent report, empty/falsy, failed/incomplete, late/cancelled; canonical result link survives Store reopen; ordinary output remains when optional findings invalid.
- Multiple attempts/action, accepted-only, deferred then rejected/cancelled, pending dependencies, next-completion while others active, unknown effects after terminal, late results and current correction; actual inline state and explicit WorkMap relationships.
- WorkMap absent/not built unnecessarily by default, requested pages including 0, cursor stable and invalid/budget/end; old accepted contextRequest after recovery; large histories; no replacing with raw reference arrays.
- Scope and supports selection, no implicit transitive access; closed/revoked access; exact provenance/completeness/ranges (truncated/unavailable payloads); user follow-up/multimodal/skill and configuration change.
- Saturated budgets, many findings and decisions vs new reports, explicit canonical/position and multiple ranges, correction, omitted metadata, literal mandatory overflow; counts reflect both materialization and final representation. Independent record identity survives dedup.
- Real workspace non-Git or changed files, arbitrary tools/scripts/skills; no forced revalidation/semantic gate or native lifecycle change.

Use actual accepted ingress through Orchestrator/ProviderPort/Store where needed; actual adapter subprocess/SDK/MCP envelope and persisted snapshot checks, not invalid injected journal. RED/GREEN where a real failure is reproducible. Existing tests remain except documented intentional contract change. Historical C27 A159 verified earlier full inline WorkMap; C28 intentionally changes *default delivery* only, retains technical relation access, explicit pages and C27 other guarantees. Do not rewrite prior evidence as a failure or weaken unrelated criteria. Update normative docs at implementation for this deliberate presentation change (including CONTEXT_AND_RECOVERY and ARCHITECTURE as applicable). Review owner/source/lifetime/cleanup of any new metadata, and confirm no parallel mutable truth. Report PASS/FAIL/UNVERIFIED with concrete code/tests. Do not claim architecture review by executor equals independent review.

## 11. C28.7 — Quantitative and native acceptance (A177, A179)

### 11.1 Engineering comparison
Same valid snapshots/config/budgets, actual serialized invocation prompts including native transport-facing representation; separately count mandatory vs optional records and final body sizes. Measure total UTF-8 bytes, instructions, technical state, findings, Worker/Controller results, Decisions, raw history, refs/metadata, explicit selection; actual delivered full/excerpt/unavailable vs budget omission and policy exclusion; construction time and heap/RSS (state sampling/GC/JIT caveats). Check retained exact values/relations/scope via actual access not counts alone. Compare default and explicitly requested map/history. Explore A=C27/B=no default map/C=no map and native intermediate/D=final policy as dev-only counterfactuals if useful; do not add production modes. Increase intermediate observations with fixed knowledge and state; separately vary Attempts, findings, Decisions, parallel Actions. No proportional prompt growth due solely to excluded raw activities; no fixed KiB or percent requirement. Measure avoidable Host work; no speculative caches. If optimization requires disproportionate changes, document NO CHANGE to further construction optimization.

### 11.2 Real native comparison
Run matched C27/C28 tasks with same model/version, reasoning, config, initial workspace and task, repeated key cases; at least two materially different available models when possible; include Terra if configured. Direct-provider vs RO comparison on affected native scenarios where meaningful (D27), not identical strategies or forced workflow. Use actual user-relevant tasks; no instructing model to generate findings/retrieve solely to satisfy benchmark. Controlled scenarios can isolate behaviors but label them; direct natural behavior separately. Fixtures do not prove native quality. Do not put expensive real model runs in ordinary CI.

| ID | Scenario |
|---|---|
| N1 | Simple Controller-only direct answer/native work |
| N2 | Long test-writing task comparable to debug3 |
| N3 | Multi-step native research |
| N4 | One Worker, ordinary report (no mandatory findings) |
| N5 | Parallel Workers, next completion and technical state |
| N6 | Implementation and independent review, selected evidence |
| N7 | User follow-up/continuation |
| N8 | Bare continue, absent findings or meaningful final; observe voluntary handoff, retrieval/re-read choice, quality; no automatic fallback |
| N9 | Active technical correction/recovery |
| N10 | Contradictory claims, independent assessment |
| N11 | Large native history, few/no findings; optional explicit history and WorkMap |
| N12 | Native subagents/tools/skills without RO Actions, no forced registration/reporting; applicable direct-provider control |

Record total task completion/requirements, independent outcome assessment and actual checks, unsupported claims, loss of prior material facts, unnecessary repeat work if established, errors/corrections, selected handoff, information-access friction and retrieval payloads. Metrics: operation-wide input/cached/uncached/output/reasoning (if separately provided), initial/subsequent request and child-thread attribution, retrieval bytes, time to useful/final result, provider compaction if observable; include incomplete runs and actual failure reasons. No token estimates from bytes, no quota/subscription-cost inference. Retrieval counts not standalone success metric; repeated verification may be legitimate. Native quality depends on actual runs, not presumed incapacity when findings absent. If observed material regression attributable to C28, investigate and make proportionate correction to existing delivery or voluntarily available mechanisms; don't add automatic history fallback or mandatory reporting. If no proportionate solution, record blocker for user decision; don't claim success.

A178 is engineering behavior invariants only. A179 independently records NATIVE comparative quality PASS/FAIL/UNVERIFIED. If models/credentials/environment unavailable, implementation and engineering may be complete with A179 UNVERIFIED, not native PASS. Report exact run conditions and evidence. No runtime gate.

## 12. Acceptance and implementation checklist

A165–A179 in the single matrix, no new R IDs. A166/A168 and optional subparts of A165/A174 may close NO CHANGE on concrete evidence; no mandatory new mechanism. A169–A173 must implement actual new delivery; A174–A178 require checks, no blanket NO CHANGE. A179 separately assessed. See matrix for criteria.

Suggested engineering sequence C28.0 → .1/.2 research → .3/.4 delivery → .5 verification → .6/.7 acceptance; adapt order to dependencies, not runtime workflow. Keep changes local. Run current repository npm commands (npm run check, npm test and foundation/core/contracts/integration/acceptance as defined), actual Linux PTY, existing resource probes and historical comparators, locked Nix flake/build/install/remove/package/NixOS/release and lock immutability, specification/checkJs/noEmit/import boundary checks as required by repository CI. Record actual exact-SHA commands, exit codes, counts, CI URL, not-run checks and reason; no previous CI substitution. Use branch commits and update STATUS with actual evidence; no merge without separate user authorization.

Likely production zones (not required file list): controller-context, context-bundle, context-access, handoff, orchestrator, finding-history/live-evidence only on proven deficiency; core/Store/ports only for minimal durable result identity if needed; adapter-specific identity/prompt/bridge only on evidence. No unrelated refactor. Use existing scripts/test infrastructure rather than new benchmark framework. Update normative docs (ARCHITECTURE, CONTEXT_AND_RECOVERY, CONTRACTS, EXECUTION, DECISIONS as applicable) only for actual changed behavior, not hypothetical future memory. Update roadmap/STATUS, IMPLEMENTATION_PLAN and acceptance matrix; retain historic C27 evidence and older criteria, annotate intentional delivery contract change. No new requirements IDs, no speculative normative changes before implementation.

## 13. Final handoff

Report baseline, final HEAD, C28.0–.7 status and concrete decisions, every NO CHANGE with evidence, final standard vs explicit delivery policy, exact WorkMap/workCursor behavior, result identity/persistence and correction, actual findings/voluntary handoff/evidence access, packing and coverage, quantitative/native comparisons, full regression evidence and A165–A179 status. Explain blockers and unverified assumptions. Distinguish implementation complete, engineering verified, independent architectural review, native integration verified, native comparative quality verified. No generic COMPLETE masking missing evidence. Do not merge master.

## 14. Review disposition / agreed clarification

| Finding | Required disposition |
|---|---|
| P1.1 | Blocking status removed: model-owned handoff already possible; investigate natural voluntary expression and experimentally verify quality, not absence of findings as failure |
| P1.2 | Blocking status removed: technical default exclusion is valid while captured records remain accessible; no special native-activity semantic interpretation |
| P2.1 | Retain WorkMap for unique lifecycle relations; no deletion objective |
| P2.2 | Separate result and declaration identity; minimal durable link only if needed |
| P2.3 | Current coordination facts, not reconstructed historical map; no model consumption tracking |
| P2.4 | Actual budget/packing competition and explicit whole/range semantics |
| P2.5 | Conditional Decisions audit; preserve by default |
| P2.6 | Worker findings optional, NO CHANGE acceptable; concrete need before new interface |
| P2.7 | Authority/provenance, supports do not grant access |
| P2.8 | Retain workCursor, explicit paging and accepted requests |
| P2.9 | Check actual MCP/non-MCP routes |
| P2.10 | Honest policy-excluded vs budget vs unavailable accounting |
| P2.11 | Avoid unnecessary Host construction locally; measure, no new indices |
| P2.12 | A178 engineering, A179 native comparative quality, applicable direct-provider control |

All scope decisions above reflect user's clarifications and accepted review direction. Remaining implementation details are conditional engineering decisions, not predetermined new contracts. C28 is intended to be a small, effective change in default information delivery using existing orchestration mechanisms.

## 15. Implementation and engineering record

Code checkpoint `b93eeadc39375daa45fba0877c2198b604b8dbec` on the agreed feature branch; exact C27 baseline `4c04f6799cf41bd752a82a603d890d2dbbef2c1e`. [CI #46676006215](https://github.com/apathoid/role-orchestrator/actions/runs/46676006215) SUCCESS; Node 24.21.0 with committed lock files. See STATUS for intermediate failure history and full suite. This is executor verification, not independent review or native quality evidence.

### 15.1 Ownership and flow audit

| Record | Source and authority | C28 delivery |
|---|---|---|
| Literal user turns, native blocks, attachment/skill refs | Original accepted user record, ordered native input and existing selection/scope | Mandatory literal chronology and existing C24 selection preserved |
| Decisions, findings, assessments, summaries | Model content; trusted author and accepted Decision/journal refs; existing support validation | Ordinary bounded history; no semantic ranking, mandatory report or claim merge |
| Native tool/message observations, artifacts | Adapter capture and existing provenance/availability; operation journal; C26 live/historical ports | Explicit scoped retrieval; no automatic detailed activity history; no capture or retention changes |
| Ordinary provider output | ProviderResult.output and proven outputObservationRef/attested parse, or existing synthetic output record | Optional checked resultRef on outcome receipt; ordinary default delivery, original completeness, no inferred result from text/prefix/exit; distinct correction identity |
| Admission, Action/Attempt, disposition, outcomes, effects, cancellation, correction | Host-owned technical facts from existing reducer and journal | Bounded current/persistent preview and correction; explicit existing WorkMap retains historical relationships; discovery counts distinct from byte omission |
| Explicit history and handoff | Accepted contextRequest or Action.contextRefs, existing authority and range semantics | Existing ContextPort and packer, original refs; no grant via Finding.supports or automatic Worker knowledge broadcast |

The concrete durable gap was loss of the ordinary-result relation when native capture and synthetic output were deduplicated. Outcome.outputRefs also contains other observations and declaredResult may instead identify a Controller declaration. Therefore preserve the checked canonical relation, not another body. Snapshot schema v1 accepts optional resultRef; missing link is unknown, no migration. Late link is checked against same-attempt original capture; independent reports with equal text stay independent. Exact correlated truncated report stays truncated; for unproven incomplete native output the raw capture remains retrievable, not fabricated as final. Existing correction remains complete-declaration-specific. WorkMap and current outcome previews derive optional resultRefs from receipts. No new independently mutable state.

### 15.2 Conditional decisions and engineering evidence

- C28.0: inspected producers, acceptance, snapshot decoder and derived projection, existing native ACP/CLI and context ports. Baseline is pinned, actual accepted snapshots used in comparison. Prior debug3 archive not rerun or independently inspected in this execution.
- C28.1: NO CHANGE to finding publication: built-in ACP/CLI ordinary results already provide the native path; custom ProviderPort may supply optional findings, subject to existing author and support checks in receiveWorkerFindings. Existing Controller legacy/text/MCP declaration routes remain. No evidence that symmetric Worker MCP submit_decision or publication lifecycle is necessary. A malformed optional Worker finding does not destroy its valid ordinary output (C28 integration fixture).
- C28.2: NO CHANGE to C26 evidence ports, addressing, scope and ranges. Existing live and historical regression suite exercises them; supports is not a permission grant. Scope check in bindContextAccess continues to apply. No new obligation to cite primary evidence.
- C28.3: selection occurs before compactContext. User, accepted Decisions, assessments, findings, summaries, correlated ordinary outputs, explicit and active correction records eligible; no raw backfill. Exact whole result remains eligible alongside requested range; reserve bounded current knowledge using existing packer before older completed uncertainty. No quotas, consumption tracking or semantic ranking. Retain accepted Decisions: no proved safe structural reduction required.
- C28.4: default avoids orderedWorkMap construction; explicit workCursor builds existing derived view, including 0, stable cursor, end/invalid/budget semantics. Current preview retains pending dependencies, active work, recent outcomes, persistent uncertainty and primary diagnostic/status lookup. Result references added only to existing outcome/WorkMap records for discovery. Policy exclusion counters distinguish non-default from omitted/representation budget. No new index/cache.
- C28.5: existing scoped list/fetch, explicit contextRequest and Worker contextRefs sufficient in exercised paths. Actual Codex child fixture uses WorkMap then exact historical refs; SDK and selected handoff regressions remain. NO CHANGE to new search/filter/tool/schema proposal; optional result relation in existing view only. Bare continue and optional ordinary Controller report pass, including report distinct from MCP declaration; no new continuation payload field.
- C28.6: tests/integration/c28-knowledge-exchange.test.js has five targeted cases (identity/codec, failed and incomplete/empty without findings, bare continue/ordinary report, competition against older uncertainty, selected range with ordinary whole); tests/contracts/acp-provider.test.js asserts distinct real SDK report and declaration identity. Existing continuity, evidence, local-store, mutable-context, retry, correction, Codex and C24 fixtures retain assertions with explicit history requests where needed. Historical C21/C27 exact-equality comparison pinned to C27 rather than weakened to accept unrelated differences. Full root CI 874/874 (4 foundation + 31 core + 126 contracts + 709 integration + 4 acceptance); Linux PTY 15/15 separately. All CI steps including Nix and lock-file verification successful. No real model or client inference from transport fixtures.
- C28.7: measured comparison below; real matched native evaluation not executed. No automatic fallback or new model duty introduced.

### 15.3 Same-snapshot comparison (A177)

`node scripts/c28-context-comparison.mjs` in CI (synthetic accepted Orchestrator ingress, exact baseline via historical source, current snapshot/renderer). 24 configurations: 1/2 Workers, 0/100/1000 intermediate observations per Worker, 32 KiB/1 MiB, default/explicit access; all three renderers (legacy, intent_text, intent_mcp), section lengths, context/Host/map/result/decision/raw bytes, full/excerpt/unavailable and excluded/omitted counts, five construction samples, heap delta and RSS samples. Actual saved history equality, result values under adequate budget and explicit WorkMap relations checked (new resultRefs verified from receipts).

Representative **default intent_mcp** at 1 MiB (UTF-8 bytes and mean construction ms, not model latency):

| Workers | Observations per Worker | C27 prompt B | C28 prompt B | C27 ms | C28 ms |
|---:|---:|---:|---:|---:|---:|
| 1 | 0 | 15026 | 15325 | 0.135 | 0.151 |
| 1 | 100 | 98198 | 15329 | 1.073 | 0.310 |
| 1 | 1000 | 849700 | 15331 | 6.950 | 0.817 |
| 2 | 0 | 16055 | 16163 | 0.187 | 0.200 |
| 2 | 100 | 182498 | 16169 | 1.454 | 0.375 |
| 2 | 1000 | 1060834 | 16172 | 11.729 | 1.467 |

Two Workers × 1000: map 376756→117 B, result bytes 480→1257, Decision bytes 2→768, history omitted/unrepresented 967→0, policy excluded 2000, full rows 1039→6 (different delivery policy, not capture loss). At fixed knowledge the default prompt grows only by counter digits. Zero-observation overhead is real. Sampled heap delta for this case 1037928→11201536 B, RSS 184459264→187101184 B; mixed samples are not a memory reduction or peak-memory guarantee. No proportional construction-time guarantee; the existing journal is still read. No further speculative cache/index justified by this comparison.

Full numeric rows are in the linked CI log. This comparator isolates intermediate activity and Worker count; it does not independently measure the full requested findings-heavy/Decision-count/Controller-only/correction/recovery cross-product or real model/provider wire-token totals. Existing regression and historical comparators are separate supporting evidence, not a substitute for missing matched C28 measurements. Exact new resultRef through a combined late receipt + disk Store reopen is not separately demonstrated by the new codec test; existing Store/recovery regressions pass. A165/A177 and A170 limitations are recorded in the matrix; no exhaustive-coverage claim.

### 15.4 Native and review disposition

Local environment lacked a checkout with usable GitHub network/DNS, Node 24/Nix and authenticated independent native agents/client. Engineering ran on GitHub Actions. No N1–N12 actual matched model runs (including Terra, applicable direct provider control, native subagents or Zed) and no operation-wide provider tokens/cost or quality measured. A179 UNVERIFIED, not FAIL or PASS. No independent review of implementation yet. No merge to master. The delivery documentation-only commit has its own CI status, distinct from the successful code checkpoint.

## 16. C28-R — Correction record

User-approved correction after independent review of `5296dc766bee57fd59bf17435d2eb8baf537f345`. Review accepted the architectural direction, not implementation completeness. No new C29 or changed product scope. Code checkpoint `63b2fe32476ff2d851a69d6c6cc0c5c18efae327`, [CI #46683317179](https://github.com/apathoid/role-orchestrator/actions/runs/46683317179): FULL CI PASS. Node 24.21.0; foundation 4/4, core 31/31, provider contracts 126/126, integration 722/722, acceptance 4/4; root total 887/887, PTY 15/15 separately. All 42 workflow steps successful, including checkJs/specification/import boundaries, C18N/C18N-R/C20/C20-R probes, historical C17/C21/C17R/C15/C15R/C24 comparisons, locked Nix flake/package build, installed package, public import, NixOS evaluation, release/archive/metadata checks and lock-file immutability. Native readiness step records UNVERIFIED, not native PASS.

### 16.1 Review findings and disposition

| Finding | Baseline disposition / implementation decision | Evidence |
|---|---|---|
| P1.1 | REPRODUCED; use linked last accepted Controller attempt's committed dispatch revision, not later controller.responded or model-supplied cursor. No linked dispatch: conservative zero boundary, not inferred delivery or consumption. Same boundary for recent outcomes/actions, current knowledge and technical references. | Pinned same-snapshot RED/GREEN; deterministic actual concurrent Worker success and failed/no output/effect none, legacy and normalized Intent, active Worker and later historical ordinary result. |
| P1.2 | REPRODUCED; retain compact own ToolPort receipt facts for status/effect unknown. No arbitrary provider aliases, native tool transcript, tool bodies or speculative replay. | Actual tool receipts, late effect and reopen in external-tool-review; pinned comparator with unknown effects. |
| P2.1 | REPRODUCED; derive optional resultAttribution from exact resultRef receipts, action and trusted route profile; apply only to represented/selected ordinary result, including handoff. No new store or broad access. | Two different profiles/native source identity; reopened reports; same-snapshot RED/GREEN; original body/ref/provenance preserved. |
| P2.2 | REPRODUCED; same accepted captured value keeps exact source completeness; no fabricated complete synthetic copy, including rejected declaration correction. Separate MCP declaration remains independent. Legacy synthetic unavailable links remain readable. | Historical provider fixture RED creates complete synthetic copy; GREEN points to truncated source. Six values including object, false, 0, null and empty string; C17 correction ref and fetch now assert stored truncated completeness. |
| P2.3 | SUPPORTED; explicit bounded latest recorded cleanup receipt, pending or newly detached; runtimeSlotRetained is actual current runtime slot fact only, not process state after restart. | Controlled real runtime pending close/deadline, retained slot, detachment, ordinary native observation excluded. |
| P2.4 | SUPPORTED verification gap; actual late native result retains checked resultRef through LocalStateStore close/reopen, resume; conflicting valid report has independent attribution, does not overwrite authoritative merged attempt; duplicate/invalid refs checked. No new persistence/recovery mechanism. | local-store integration; conflict exercised by valid core event + real Store, not multiple resolutions of a native ProviderResult promise. |
| P2.5 | SUPPORTED incomplete measurement; extend existing comparator with C27 baseline, C28 review and C28-R. | New groups, comparison PASS at code checkpoint. |
| P3.1 | NO CHANGE — measured original legacy/intent_text declaration material and independent MCP ordinary output. Normalized accepted Decisions, aliases, exact original observation and correction semantics do not establish safe redundant-record removal. No new declaration classifier or persistent metadata merely for smaller metric. | Three renderer contracts and separate native declaration/ordinary/attribution byte measurements. |
| P3.2 | NO CHANGE — Codex explicit retrieval fixture can require five vs three invocations; retry fixture also exercises retrieval. Turn count is not a failure or runtime gate. | Existing fixtures; actual model-level turn cost remains A179. |
| P3.3 | NO CHANGE to authority contract; support/result ref knowledge is not authority, no mandatory evidence gate. | Worker selected only finding; fetch of supported result denied, list excludes it; independent assessment allowed. |

### 16.2 Quantitative comparison

`scripts/c28-context-comparison.mjs` now loads three pinned builds and checks accepted same snapshots at 32 KiB and 1 MiB; existing Worker-count/native-history configurations and explicit WorkMap pages retained. Additional groups: initial/single/24-turn Controller-only, fixed knowledge with zero vs 2400 intermediate native records, findings-heavy, legacy and intent_text Decision history, ordinary MCP results, no-report bare continue, correction, actual user continuation, unknown ToolPort effects, actual parallel boundary and durable Store recovery. Measures UTF-8 prompt bytes for three renderers, attribution, original native declarations and independent ordinary output, findings, decisions, summaries, technical facts, WorkMap, selected history, mandatory text, coverage and construction-time/heap/RSS samples. Exact original values/refs/relations are checked, not just counts.

Final successful comparator [CI #46683317179](https://github.com/apathoid/role-orchestrator/actions/runs/46683317179), code `63b2fe32476ff2d851a69d6c6cc0c5c18efae327`, 1 MiB, intent_mcp rendered prompt bytes (snapshot/fixture measurements, not model tokens):

| Case | C27 | C28 review | C28-R |
|---|---:|---:|---:|
| Initial | 12955 | 13728 | 14257 |
| Single | 14691 | 14611 | 15467 |
| Long with explicit WorkMap/history | 470723 | 156124 | 160710 |
| Fixed knowledge, no raw | 75060 | 49368 | 53954 |
| Fixed knowledge, 2400 raw | 1060818 | 49418 | 54004 |
| Findings-heavy | 121340 | 93576 | 96205 |
| Legacy Decisions | 73087 | 49757 | 54343 |
| intent_text Decisions | 70185 | 50247 | 54833 |
| Ordinary MCP reports | 61012 | 38077 | 42663 |
| Bare continue | 45941 | 27374 | 27984 |
| Active correction | 243613 | 33334 | 36126 |
| User continuation | 242310 | 32266 | 34895 |
| Unknown effect | 121110 | 17782 | 19656 |
| Parallel result between dispatch and Decision | 16624 | 16093 | 17292 |
| Durable recovery | 15080 | 15139 | 16157 |
| 1 Worker × 1000 raw | 849700 | 15331 | 16301 |
| 2 Workers × 1000 raw each | 1060834 | 16172 | 17306 |

At fixed knowledge 2400 extra raw records add only 50 prompt bytes in C28-R; mean construction time for the many-raw case 18.622 / 3.008 / 5.274 ms. Extra attribution and technical fields increase fixed and knowledge-related cost relative to review baseline. Legacy and text declaration materials measured 19316 / 15444 bytes in C28-R; MCP ordinary results are independent. No retained/peak memory or native token/cost conclusion. Final code comparator (including additional recovery and RED/GREEN) PASS in #46683317179. RED/GREEN logs: P1.1 missing→present, P1.2 no direct tool-effect fact→4 facts, P2.1 missing→present on two reopened reports, P2.2 native truncated + synthetic complete + non-native correction→native truncated with native correction and no synthetic copy.

### 16.3 Verification scope and remaining limits

C28-R.0–.5 implemented and exercised; C28-R.6 status above. New integration family `tests/integration/c28-r-knowledge-exchange.test.js`, expanded `external-tool-review.test.js`, `local-store.test.js`, corrected `c17-decision-recovery.test.js`, extended existing comparator. Regression runs and superseded failures in STATUS. No invalid artificial snapshot used as runtime-defect evidence. Existing C17 assertion changed deliberately: exact source is truncated, not a synthetic complete copy. Original native capture, explicit retrieval and correction address remain available. No history fallback, provider-specific heuristic, mandatory findings, retrieval, model consumption tracking, extra durable index, migration, quota, process management or automatic retry.

No exhaustive TB/HT/RA/LR cross-product: not every cancellation/rejection/late outcome during parallel Controller, transport-specific mode, or budget combination independently isolated. In particular late Worker outcome during a live Controller plus disk reopen is not one combined fixture; the actual late native receipt and independent parallel boundary are separate tests. Conflict fixture uses valid core event path and actual disk Store, not a second actual native provider callback. Independent TB/HT/RA/LR regression scope and existing related checks are distinguished from a claim of exhaustive coverage. A179/N1–N12 real matched native quality, applicable direct provider control and operation-wide tokens/cost remain UNVERIFIED (local network/DNS, missing authenticated models/client and Node 24/Nix checkout). Repeat independent review of C28-R pending. No merge authorized.

## 17. C28-R2 — Final correction record

User-approved review correction on existing branch. Review baseline `2c0fe4fcdbf740149e4d37472a25d20858b1266a`, C28-R code checkpoint `63b2fe32476ff2d851a69d6c6cc0c5c18efae327`. Code checkpoint `edf54a24091f15bc81eb74aaae1344ef4ec818a5`; [CI #46690865077](https://github.com/apathoid/role-orchestrator/actions/runs/46690865077): FULL CI PASS. Node 24.21.0; foundation 4/4, core 31/31, provider contracts 126/126, integration 743/743, acceptance 4/4; root total 908/908, PTY 15/15 separately. All 42 workflow steps successful, including checkJs/specification/import boundaries, C18N/C18N-R/C20/C20-R probes, historical comparisons, locked Nix flake/package build, installed package, public import, NixOS evaluation, release/archive/metadata checks and lock-file immutability. Native readiness remains UNVERIFIED, not native PASS.

### 17.1 Disposition and contract ownership

| Finding | Disposition and minimal remedy | Evidence |
|---|---|---|
| R2-P2.1 | REPRODUCED. Derive latest accepted resultRef receipt revision in existing attribution traversal; compare it with trusted prior Controller dispatch as well as original receivedSequence. New link and changed report both qualify. No original position rewrite, watermark, extra persisted revision or inference of model consumption. | Actual timed-out Worker capture before Controller dispatch, late ProviderResult during live Controller, exact report body under 8192 optional bytes, selected Worker, canonical/positional/range access, Store close/reopen. Distinct contradictory receipt preserves authoritative completed outcome; exact duplicate ignored. Same-snapshot RED/GREEN for first link and later report. |
| R2-P2.2 | REPRODUCED at real standard handoff budget. Extend existing boundContextItem/compactContext. Original bounded bodies packed once in original priority order; within each existing priority group add optional attribution only from remaining bytes, without reselecting bodies. Full metadata if fits; otherwise action/profile and newest chronological suffix with reportsTotal and omittedMetadataFields; omit whole attribution when even identity cannot fit. At exact boundary preserve body rather than a marker that cannot fit (existing native-metadata convention). No new quota or semantic ranking. | Real admitted report and equal independent capture, 96 additional distinct valid late receipts with long event IDs, sequential CAS and reopen. Actual selected receiver at 64 KiB, 4 KiB/64 KiB/1 MiB RED/GREEN, both selection orders, exact budget, whole/positional/range and completeness/counters. First single-record repair still starved a second body; pinned regression checks both bodies now survive. |
| R2-P2.3 | REPRODUCED. Separate controllerDeclaration owns correction identity. Explicit pointer must name an actual same-attempt native observation with checked provenance and membership; for parsed text it must name the same complete attested source as parsed ordinary output. Built-in ACP/CLI text adapters supply this existing optional pointer. No pointer, invalid/conflicting pointer or unproven equality means correction identity unknown, never unrelated ordinary result. Valid declaration remains admitted without pointer. Legacy/parser correction preserved; no synthetic declaration solely to fill ref. | ProviderPort RED/GREEN for different/equal/truncated ordinary output and no declaration pointer (including parsed ordinary without declaration pointer). Proven parsed/native and independent explicit pointer retained. Missing ordinary output, valid no-pointer and wrong/missing-ref cases; actual Store failed reserve/reopen/resume retains independent truncated report and unknown correction. Existing C17/C18/C26/native adapter regressions. |
| R2-P3.1 | REPRODUCED significant reference payload. Only default projection of existing own status lookup receipt omits outputRefs array and includes count/omission marker, retains original ref, source, reported outcome fields, certainty and diagnostics. Exact receipt remains stored/retrievable, not authoritative merged state. Zero refs unchanged. Existing lookup/recovery frequency and conditions unchanged. | Actual negotiated lookupStatus path after durable disconnected attempt, 0/10/1000 outputs at 32 KiB and 1 MiB; exact whole original retrieved and reopened, prior ordinary result retained; unknown terminal remains unresolved, unknown effect remains report fact. |

### 17.2 Quantitative evidence

Existing `scripts/c28-context-comparison.mjs` now additionally pins C28-R review baseline and exercises the four defects using actual accepted snapshots/ProviderPort/Store paths. The original C27, C28 and C28-R comparisons remain; no new benchmark subsystem. Final successful [CI #46690865077](https://github.com/apathoid/role-orchestrator/actions/runs/46690865077), code `edf54a24091f15bc81eb74aaae1344ef4ec818a5`, same accepted snapshots, 1 MiB, intent_mcp rendered prompt bytes:

| Case | C27 | C28-R | C28-R2 |
|---|---:|---:|---:|
| Fixed knowledge, no raw | 75060 | 53954 | 54155 |
| Fixed knowledge, 2400 raw | 1060818 | 54004 | 54205 |
| Findings-heavy | 121340 | 96205 | 96406 |
| Ordinary MCP reports | 61012 | 42663 | 42864 |
| Active correction | 243613 | 36126 | 36327 |
| User continuation | 242310 | 34895 | 35096 |
| Unknown effect | 121110 | 19656 | 19857 |
| 1 Worker × 1000 raw | 849700 | 16301 | 16502 |
| 2 Workers × 1000 raw each | 1060834 | 17306 | 17507 |

Fixed knowledge +2400 raw increases prompt only 50 B. Fixed instruction overhead +201 B, not raw-history growth. Final exact logs: LA original revision 199, prior dispatch 201, late resultRef 202; C28-R body absent → R2 present under 8192 optional bytes. Later receipt C28-R absent → R2 present, 2 reports. AB original item 2118 B; at 4 KiB/64 KiB C28-R unavailable vs R2 complete body with respectively 2/70 of 97 reports, explicit omission count. At 1 MiB both original complete and 97 reports. A single-record repair could consume almost all remaining group bytes, so final code defers optional metadata enrichment within the existing groups; both-order RED/GREEN in final comparator: first repair [true,false] when attributed body first, final [true,true] in either order (64756 B at 65536 B budget). Single-report delivery unchanged at 2282 B for both 4 KiB and 64 KiB. SL 1000 outputRefs at 1 MiB original/old receipt 163459 B, compact 603 B; prompt 179613→16958 B, original exact retrieval and prior ordinary report retained. At 32 KiB old excerpt 757 B vs compact typed 603 B (total prompt 16907→16954 due to fixed instruction overhead). No claim that every prompt or construction/heap sample is smaller. Final exact-code comparator PASS; mean construction time for fixed knowledge/2400 raw is 14.295 / 2.681 / 3.945 ms for C27/C28-R/C28-R2 respectively. Full CI successful at this code SHA.

### 17.3 Verification scope

New fixtures `tests/fixtures/c28-r2.js`, `tests/integration/c28-r2-knowledge-delivery.test.js`, extended existing comparator. Actual runtime late Worker/live Controller/durable reopen gap from §16 closed. Multiple distinct late receipts in AB/LA updates use valid existing core ingress and sequential actual Store CAS; one native ProviderResult promise is not assumed to resolve repeatedly. Original journal, source completeness, canonical references, workCursor, permission scopes, native input/transport/capture, lifecycle/cancellation, recovery and workerRequestHash unchanged. No new technical state, automatic retry, fallback, mandatory finding/handoff/retrieval, independent policy engine or provider capability. Not every LA/AB/DI/SL permutation isolated; incompatible status report is covered by existing recovery rules/related tests rather than a new combined large-payload fixture. Native real model quality, applicable direct-provider control and operation-wide token/cost comparison remain A179/N1–N12 UNVERIFIED, separate from engineering. Repeat independent architecture review pending. No master merge.

## 18. C28-R3 — Final Controller Correction Identity Verification

Review baseline `f20d102a91e2b9a8667d5bca1c16fbbf09daa151`; earlier C28-R baseline `2c0fe4fcdbf740149e4d37472a25d20858b1266a`. Independent reviewer approved C28 architecture; user authorized only the remaining targeted correction. Code checkpoint `78ee502bab79052f193f4a39b1dc8b1fe4404e9e`, [CI #46700827553](https://github.com/apathoid/role-orchestrator/actions/runs/46700827553): FULL CI PASS. Node 24.21.0; foundation 4/4, core 31/31, provider contracts 134/134, integration 752/752, acceptance 4/4; root total 925/925, PTY 15/15 separately. All 42 workflow steps successful, including checkJs/specification/import boundaries, C18N/C18N-R/C20/C20-R probes, historical comparators, locked Nix flake/package build, installed package, public import, NixOS evaluation, release/archive/metadata checks and lock-file immutability. Native readiness remains UNVERIFIED, not native PASS.

### 18.1 R3-P2.1 — reproduction and cause

REPRODUCED using actual ACP SDK subprocess `tests/fixtures/acp-contract-agent.js`, not a fabricated ProviderResult or removed pointer. A native tool_call is followed by agent_message_chunk, tool_call_update (flushMessage), another agent_message_chunk with the same messageId, and end_turn. The adapter correctly accumulates and parses complete output, but retained observations represent two fragments and neither identifies the whole text. For schema-invalid ControllerIntent and admission-invalid acceptedActionIds, actual application receipts store the existing complete synthetic controller-output. C28-R references it; C28-R2 clears correction identity for a separate declaration without pointer. RED [CI #46700412140](https://github.com/apathoid/role-orchestrator/actions/runs/46700412140), test-only 282094fc; C28-R schema-invalid correction is excerpt at 8192 B, admission-invalid complete; C28-R2 unknown for both. Direct fetch of synthetic body succeeds in both baselines, original source positions and completeness intact. Initial test-only d4206cb4 stopped comparing absent optional keys after decoding; fixed fixture to compare exact persisted JSON. No production change before reproduction.

Final GREEN at CI 46700827553 (same actual SDK input, no reply mutation):

| Rejection | C28-R | C28-R2 | C28-R3 |
|---|---|---|---|
| schema_invalid | synthetic ref, excerpt | unknown | same synthetic ref, excerpt |
| admission_invalid | synthetic ref, complete | unknown | same synthetic ref, complete |

All three retain two native fragments, no outputObservationRef, a complete stored synthetic value and full scoped fetch; all complete the operation after correction. Current adapter attestation is true in both cases. Corrected source survives failed reservation and actual reopen/resume.

### 18.2 Minimal contract change

The existing outputObservationRef / outputObservationParsed and controllerDeclaration.observationRef identify actual native observations; none can prove direct derivation without such a record. Do not invent a native ref, publish a duplicate full report, repurpose outputObservationParsed or restore R2's equality-only fallback. Add one optional literal true attestation `controllerDeclaration.derivedFromOutput` at the trusted provider boundary. ACP sets it only for completed, not-result-truncated intent_text output parsed into the declaration when whole native observationRef is absent. Existing native-pointer path and parser-error handling unchanged. Application requires no explicit pointer on either side, same-attempt existing synthetic ordinary reference with accepted resultRef, complete stored body and technical equality with the declaration; existing validRejectedResult still validates the selected ref. Invalid or conflicting explicit pointer does not trigger this fallback. Equality is a consistency check after explicit adapter proof, not a way to infer proof. No provider-name branching, parsing in Host, extra body, schema migration, persistent state, admission requirement or new resources. Only three production files: ACP provider, application orchestrator, ProviderPort type/comment. CLI existing parsed native pointer route unchanged.

### 18.3 Evidence and scope

Existing C28 comparator additionally runs the same actual SDK scenario on pinned C28-R, R2 and current, without expanding quantitative cases. `tests/fixtures/c28-r3.js`, new cases in `tests/contracts/acp-provider.test.js`, and `tests/integration/c28-r3-correction-identity.test.js` cover FC01–FC08 and FC13–FC15 (single native, fragmented schema/admission/valid/parser invalid, incomplete intermediate history with complete output, actual truncated result, 8192-byte active correction and retrieval, failed reservation plus actual Store reopen/resume, successful corrected declaration). R2 DI existing tests and new generic positive/negative attestation, wrong value, missing output, invalid or conflicting explicit refs and incomplete native case cover FC09–FC12. Original stored result completeness, resultRef and exact scoped retrieval remain; previous R2 no-pointer and equal independent values remain unknown. No requirement for third-party adapters to supply optional field. All 17 new tests passed (8 actual SDK contract, 9 generic integration). The original quantitative comparator also passed: same fixed knowledge/no raw and 2400 raw prompts 54155/54205 bytes, 2 Workers × 1000 raw each 17507 bytes, identical to R2 in these scenarios. No new prompt instructions or general quantitative scenarios. Existing full engineering and historical comparator results in STATUS. Native ACP protocol fixture is not native model quality.

R3-P3.1 INFORMATIONAL / NO CHANGE to production. Ordinary ContextPort.fetch accesses original observation under existing scope/budget; it is not guaranteed to return full derived resultAttribution or enumerate all linked outcome receipt events. Journal retains original data. No new retrieval methods, report index, WorkMap change or promise of reconstructing omitted attribution. See CONTEXT_AND_RECOVERY. A170/A176/A178 updated in existing matrix; A179/N1–N12 separate UNVERIFIED. Final independent reviewer has not yet assessed R3; no merge or C29/C30 authorization.
