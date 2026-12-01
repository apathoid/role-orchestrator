# C28 — Model-owned Knowledge Exchange

**Согласованный план реализации для агента-исполнителя.**

- Repository: `apathoid/role-orchestrator`
- Branch: `feature/model-owned-knowledge-exchange`
- Implementation baseline: `4c04f6799cf41bd752a82a603d890d2dbbef2c1e` (master после merge C27, PR #10).
- Acceptance: A165–A179, [единственная матрица](../../tests/ACCEPTANCE_MATRIX.md).
- Status: PLANNED; implementation, engineering verification и native acceptance ещё не выполнены. Planning HEAD фиксируется в handoff, не самоссылочным коммитом.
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
