# C32 — Model-facing Capability Clarity & Knowledge Lifecycle

Approved implementation scope following the capability discussion, two architecture reviews and user clarifications.

- Repository: apathoid/role-orchestrator
- Branch: feature/capability-clarity
- Implementation baseline: 060fe8468b809bc4d460ac7ed21171c464e78c71 (merged C31 and ACP dependency refresh, PR #15).
- Planning HEAD: recorded in the handoff, not self-referenced here.
- Scope: C32.0–C32.6; A206–A217 in the [sole acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md); native scenarios N32-01–N32-08.
- [Current status](STATUS.md); [native acceptance](NATIVE_ACCEPTANCE.md). No master merge or release authorization.

## 1. Goal and authorized decisions

Make RO unobtrusive where orchestration is unnecessary and useful where the model chooses it. Make existing RO capabilities sufficiently understandable and accessible for informed model decisions, not more frequently used for their own sake. Explain purpose, practical benefits, technical constraints, actual availability and lifecycle, not how to solve the user's task. A substantive recommendation to preserve knowledge as findings when the model considers it beneficial is allowed; the model alone decides usefulness, content, timing, reuse, delegation and strategy. Do not equate optional with unimportant or repeat disclaimers mechanically. A direct answer and native-only execution are complete paths.

Controller and Worker use a common execution architecture; share contracts for shared functions, preserve differences justified by responsibility, authority, lifecycle or actual provider capabilities. Findings and operation-scoped knowledge exchange are RO-owned capabilities, not native capability emulation. Prefer an existing suitable native contract; otherwise consider reuse of existing RO-owned interfaces and transport. No mandatory Worker-specific mechanism, new public contract or large refactor is authorized. A justified NO CHANGE is a successful research outcome. Do not fill scope by inventing work.

Required preparation: AGENTS.md, .agents/REASONING.md, applicable .agents/engineering guidance, current STATUS and normative subject documents ARCHITECTURE, DECISIONS (D01/D02/D04/D09/D27, C28, D29/C30), CONTRACTS, EXECUTION, CONTEXT_AND_RECOVERY, PROVIDERS_AND_CONFIGURATION, EXTENSIONS, PRODUCT, DIAGNOSTICS, NIX_AND_CI and C31 plan. Historical plans are evidence, not alternative specifications. Respect Node.js 24, JS ESM, JSDoc strict checkJs/noEmit and reproducible npm/Nix contracts. Executor owns implementation order, decomposition, tools and delegation; these development scenarios are not product workflow.

## 2. Boundaries and owners

- Model owns task interpretation, strategy, selection of tools/profiles/roles, meaning and usefulness of knowledge, evidence sufficiency, assessment and applicability to mutable environments.
- Native provider/client own their actual tools, settings, skills, subagents, project instructions, files, scripts, permissions and native context. No scanning/registering/classifying real environment, workspace isolation, Git dependency, source CAS, freshness/reconciliation gate, native subagent management or native memory/compaction emulation. No OS-specific runtime changes or provider/model-name branching in Core. Do not restrict one provider to another's feature set.
- RO owns its coordination, technical correlation, trusted authority, resource bounds, cancellation/recovery, durable accepted records and scoped delivery. No semantic classification, automatic delegation, model-consumption tracking, ranking/merging by meaning, automatic extraction from reasoning or text, freshness checks, semantic quality gates, mandatory retrieval/reporting/continuation/review, usage quotas, prescribed workflow or adaptive nudges based on prior use/model size. No new reliability/retry layer, policy/Guardian override, security setting changes, new permissions or required capabilities. Preserve explicit existing requiredCapabilities and native permission behavior.
- Existing Application owns common purpose/knowledge presentation and existing mode-specific references; adapters own actual capability negotiation, transport and rendering. Core remains provider-agnostic. StateStore remains owner of accepted records; ContextPort/LiveEvidencePort remain scoped views, packer owns byte accounting. No new scheduler, persistent state owner, registry, background process, universal prompt builder or general model-to-host communication layer. Preserve C28/C30/C31, current resource defaults, C31 projection/deduplication, canonical history, retention, recovery, ordinary results, finality and external plugin compatibility. No assessment deduplication extension, persistent native sessions, global findings or automatic delivery selection.
- Discoverability follows availability, not frequency of use. Preserve existing native and RO namespaces; instructions must not prefer native subagents or RO Workers universally. Do not add technical obligations through text, examples or hidden dependencies.

## 3. C32.0 — Baseline & model-facing contract audit (P1)

Confirm actual checkout, baseline, accepted configuration and provider/client versions. Baseline push workflows independently observed SUCCESS: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48125854888), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48125854766), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48125854784), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48125854683), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48125854552). Planning and implementation CI are separate. ACP SDK 2.12.1; bundled Codex executors removed. Use actually installed native executor versions, not historical pinned packages.

Inspect actual Invocation payload and rendered native prompt/tool schemas, not just string constants. Trace controller-context.js, decision-instructions.js, controller-intent-instructions.js, handoff.js, invocation-prompt.js, orchestrator.js, context-access.js, live-evidence.js, evidence-identity.js, controller-preflight.js, core/ports.js, core/finding.js, MCP bridge, ACP and Codex CLI adapters and relevant tests. Cover legacy, intent_text, intent_mcp with actual alias, MCP-to-text fallback, structured ProviderPort plugin path; Worker ordinary, selected Role/Host Skills, selected findings/results and native execution. Identify instruction origin, recipient, actual delivery, purpose, lifecycle, restrictions, discoverability, contradictions and duplication. Distinguish core contract, adapter support, actual model-facing availability, and native usability; separate read, submission and live evidence access. Record concrete deficiency, affected path, smallest fix and alternate explanation. No runtime audit.

Baseline code observations (reconfirm before change):
- controller-context.js lines 21, 27–28 describe delegates and findings primarily technically; native observations omitted from default history already explained. Practical benefit and connection to continuity are less explicit (qualitative assessment, not proven causal defect).
- Decision/ControllerIntent examples show direct completion. Their effect on strategy is unverified.
- ports.js ProviderResult.findings and orchestrator.js receiveWorkerFindings already implement optional Worker findings; inspected ACP and Codex CLI ordinary result paths do not offer model-facing publication.
- invocation-prompt.js lines 28–34 rewrites authorship phrases across remaining instructions; matching baseline phrases work today but prose-dependent contract and possible unrelated instruction mutation are concrete risks.
- orchestrator.js lines 1353–1370 binds contextAccess to both kinds, evidenceAccess and preflightIntent only to Controller. receiveWorkerFindings (1749–1765) uses operation-wide evidenceRefs with attempt-local alias binding; context-access.js restricts Worker history fetch/list to selected refs. Existence/citation/read authority are distinct, not established vulnerabilities.
- Prior model observations suggest possible influence of guidance, examples or submission friction; low voluntary use is not itself a defect. Native archives need not be present; do not claim new experiment results from prior reports.

Deliver audit with per-mode snapshots (redact secrets), actual interface matrix and change rationale. Preserve information accessibility; eliminate only proven technical redundancy.

## 4. C32.1 — Findings purpose & knowledge lifecycle (P1)

Refine existing common guidance, not a new block on top of it. Describe model-selected, addressable, reusable claims within an Operation; provenance/author, supporting references, uncertainty and supersedes revision. Finding is model_claim, not Host-confirmed fact; distinguish provider_report and host_observed. Explain practical value: prior native sessions and detailed native tool history may not be available in subsequent Invocations, including a different profile; accepted findings may carry selected knowledge across them, reduce unnecessary repeat investigation or help exchange knowledge. Distinguish persistence, accessibility, bounded automatic delivery, optional scoped retrieval and actual use. Scope, budgets, retention and available transport limit delivery; no guarantee of full history, current accuracy, payload existence or use. The provider owns native context; findings complement, not replace native history/memory, summaries, ordinary reports or final answer. The model decides whether to verify earlier claims and which knowledge to preserve; do not prescribe categories, counts, publication time or duplicate ordinary output.

Suggested semantic basis (not a verbatim required addition):

> Findings preserve model-selected, reusable claims within an Operation. They can carry conclusions, supporting references and uncertainties across Invocations, where previous native session history may not be available. Consider preserving knowledge as findings when it may improve subsequent reasoning or knowledge exchange. You determine what is worth preserving, revising or reusing. Findings complement ordinary results; their availability and delivery follow existing context bounds and scoped access contracts.

Controller can include findings with intermediate or final Decision without another Invocation. Explain the meaning and use of received findings to Workers independently of publication support: a Worker receiving selected findings can use them as model claims even when it cannot publish. Describe publication only when the actual mechanism is available; distinguish read/use, publication, scoped retrieval and live evidence. Do not imply that lack of RO publication restricts ordinary work or native tools. Preserve actual finding schema, identity, author binding, supports, uncertainties, supersedes, reference resolution and admission. No forced evidence or semantic proof requirements.

Acceptance: clearly conveys value and lifecycle across real delivered modes; direct/final without findings and final with findings both valid, no extra continuation; no new state or selection policy.

## 5. C32.2 — Worker capability & delegation clarity (P1)

Explain additional execution contexts using selected available profiles, optional roles and scoped context; possible specialization, concurrency within available resources, action dependencies and separate assessment. Distinguish separate invocation from filesystem or process isolation; no guarantee of independent errors, cheaper model by name, simultaneous execution, time savings or availability of native subagents. Additional inference, context, coordination and resource waits may incur costs. Direct execution, available native subagents and RO Workers can be used independently or jointly; the model chooses whether benefits justify costs. No mandatory native-first lookup, explanation of non-use, fixed counts, task taxonomy, role assignment, workflow or parallelism heuristic. Native capability ownership stays with provider; RO Workers extend cross-profile coordination rather than replace native subagents.

Suggested semantic basis:

> RO Workers provide additional execution contexts using selected available profiles, optional roles and scoped context. They can provide specialization, concurrent execution within available resources, or an independent assessment, with additional execution and coordination costs. Direct execution, available native subagents and RO Workers may be used independently or together. You determine which capabilities best serve the task. Worker reports are available through existing bounded history and scoped retrieval contracts.

Integrate with current C31 guidance. Preserve delegate Action, Catalog profileId/roleId and distinct skill namespaces, contextRefs, expectedResult, dependencies, wait/acceptance/result contracts. Do not remove technical information to reduce size. The model interprets and assesses reports. No automatic delegate, scheduling or resource change.

Acceptance: model sees purpose, realistic constraints and actual technical chain; all existing execution approaches remain valid.

## 6. C32.3 — Contract presentation & delivery consistency (P1; examples P2)

Eliminate dependence of authorship rules on exact phrases in arbitrary natural-language instructions. Baseline renderer maps remaining instructions with replacements for 'author (your profileId),' and 'Set the assessment author to your profileId.'; do not merely update the replacement strings. Prefer common mode-independent guidance with technical authorship in already-existing references: legacy Decision v1 supplies current profile author; intent text/MCP omit Host-bound identity and nested author. Renderer selects actual reference/transport, not rewrites unrelated prose. Preserve role/profile/skill and arbitrary custom instruction content and ordering (including text matching old replacements, before/after reference, and structured plugin paths); test actual applicable inputs, not invented new contract. No generic prompt framework. Preserve assessment requirement/evidence instructions and precise author rules. Inspect any consumers of controllerInstructions/decisionContract outside renderer.

Legacy full Decision v1 unchanged; intent_text semantic ControllerIntent; intent_mcp actual alias and intent/replaces envelope, pending registration/replacement and trusted native completion; fallback shows text contract, not unavailable submission. Native structured ProviderPort route remains compatible; output and user-facing answer formatting unchanged. Preserve existing wire schemas, permissive MCP input/authoritative decoder, defaults, config negotiation, correction, and dynamic collision-safe aliases. No new protocol or admission semantics.

Examples: default NO CHANGE unless concrete presentation difficulty is established. If necessary add only a minimal mode-correct shape-only example (e.g. optional findings with finalAssessment) to demonstrate a technical property, not recommended workflow. Preserve direct-completion example; no comprehensive strategy cookbook, fabricated usable refs or suggested values that override actual data. Intent may omit optional arrays where actual decoder permits; legacy requires canonical fields including author and arrays. Test all examples against actual contracts including MCP envelope/alias. Never assume examples solve model limitations.

Acceptance: actual rendered modes and plugin paths preserve all contract information and arbitrary instructions without fragile replacement; no invented mechanism or new obligations.

## 7. C32.4 — Shared model knowledge contracts (P2, mandatory research; conditional implementation)

### 7.1 Existing flow and question

Controller Decision/ControllerIntent -> submission/binding -> existing Controller admission -> controller.responded -> Operation history. Worker ProviderResult.findings -> receiveWorkerFindings -> attempt.outcome -> same history and existing Controller context / selected Worker context. Shared Finding semantics already exist. Worker native ordinary output must remain a full result. Do not make every Worker a Controller or design a Worker-specific knowledge store/schema/lifecycle. Investigate actual model-facing availability, including external ProviderPort plugins, and whether a shared technical path can be exposed with proportionate changes.

Trace ProviderResult.findings, decode/admitFindings, attribution, evidence identity and alias resolution, resultRef, normal and late attempt outcomes, scope and retrieval, LiveEvidencePort, ControllerIntent submission, pending proposals, MCP bridge and actual adapter versions. Distinguish native structured result from ability to publish an optional separate model-authored batch while leaving ordinary output untouched. Native structured output replacing the entire result is not sufficient. MCP negotiation alone does not establish a suitable semantic contract.

### 7.2 Decision gate

Evaluate A: existing suitable optional native channel -> minimal adapter mapping; B: reuse existing RO contracts and transport; C: minimal internal adaptation of common technical mechanism without a new public contract or lifecycle; D: NO CHANGE; E: separate architectural proposal if justified. Prefer A when it preserves the contracts naturally; B/C allowed because RO owns operation knowledge exchange. No lowest-common-denominator requirement. A new public tool (including publish_findings), materially changed submission contract/ControllerIntent, new persisted state, new publication semantics or broad refactoring is not authorized by C32. If needed, document concrete design alternatives and trade-offs for separate approval, keep ordinary Worker results and conclude C32.4 NO CHANGE for implementation. A generic ModelIntent or public generalized submission layer is not a goal. Do not overstate future support.

Before implementing any path, show the model explicitly authors findings, the shared Finding schema and existing admission/storage suffice, ordinary output and native execution remain independent, and all authority, scope, resource and lifecycle invariants below hold. Establish concrete need, actual supported versions/transport and cost. No blanket port extension. Document chosen decision before change and keep guidance-only work separately reviewable (e.g. distinct commits). No obligation to force an implementation.

### 7.3 Shared semantics versus coordination

Reuse Finding shape, reference identity, technical validation, attribution, attempt correlation and existing result admission. Reuse transport only if applicable. Controller submit_decision is not merely JSON transfer: pending lineage/replaces, conflict handling, advisory ControllerPreflight, native-completion barrier and later admission protect Controller proposals. Do not generalize its registry or copy its replacement, retry, preflight or finalization semantics to Worker by default. Inspect what is truly common; preserve Controller behavior unchanged. A Worker must not submit additions/cancellations/wait/acceptance/continuation/final assessment or get authority through model text. Do not expose Controller-specific tool merely for its findings field. Do not add mandatory finalization, new inference call, forced JSON envelope, Markdown parsing, extraction from reasoning/native summary, auto-synthesis, or separate knowledge publication writer. Prefer existing ProviderResult.findings as adapter/Application boundary; accepted data through existing attempt.outcome, no parallel journal.

Model-facing input may bind trusted attempt/profile attribution consistently with applicable contract; canonical Finding.author must match actual executing profile. Preserve existing finding identity, unique IDs, canonical refs, batch validation and supersedes. Do not silently rewrite semantic content or present findings as verified facts. Third-party providers returning existing canonical findings continue to work.

### 7.4 Reference integrity, data access and admission

These are distinct contracts. Current admission checks operation-wide existence and valid attempt aliases; selected Worker historical context limits data access. Do not claim admission already enforces read scope or treat mere valid reference as evidence of actual access. Reconfirm current behavior in normal and late paths. Do not introduce a blanket rule limiting references to prompt contents or require evidence refs for each claim; existing technical semantics allow empty arrays. Conversely do not broaden Worker history, resolve/read unselected data, traverse transitive refs, expose arbitrary record existence/metadata through new registration/preflight feedback, or weaken cross-operation sharing. Review canonical/alias ambiguity, supersedes and concurrent attempts. A change to allowed reference semantics or authority requires separate explicit justification against a concrete technical invariant; not automatically in scope. No Host evaluation of whether the model read a reference, its quality, truth, freshness or sufficiency.

Workers already may receive selected context and use scoped ContextPort. Investigate whether these and native refs suffice. If needed, consider binding the existing read-only LiveEvidencePort to current Worker invocation observations only, without automatically enabling ControllerPreflight. Must preserve current isActive/authority/close semantics, correlation and byte bounds, no second journal, no cross-attempt/Operation scope, no required lookup, no guarantee of capture or later persistence. Expose actual tool names and only available capabilities; no new permission policy or automatic requiredCapabilities. Validate docs' actual scope before making changes; no new registry. Investigate disclosure from diagnostics as well as payload retrieval; an existing trusted provider-return contract is not permission to expose operation-wide existence checks to an untrusted caller.

### 7.5 Independence and lifecycle invariants

Ordinary result is independent of optional findings end-to-end, not only after decode. No findings, unsupported optional transport, declined native approval, invalid batch, registration failure, repeated/conflicting requests or auxiliary-channel cleanup errors must not by themselves fail an otherwise successful ordinary result, force retry/correction or re-execute work with possible external effects. Preserve actual native failures and trusted explicit required capability behavior; do not fabricate completion or hide failed work. Do not silently switch provider/profile/mode or weaken native permission settings. If a candidate cannot preserve independence using existing lifecycle, choose NO CHANGE / separate proposal.

Distinguish receipt/registration, admission/commit, and trusted native completion. Do not announce registration as accepted durable knowledge or dispatch/finish; do not publish pending data early. Preserve existing completed/cancelled/failed/unknown and late outcome semantics (including findings already permitted through current provider result/late paths), attempt ownership and C30 independent runtimes. No added mandatory finalize/wait/cleanup loop or resource defaults. Reuse applicable correlation/bounds and collision-safe alias logic; keep ordinary result if a findings batch is rejected as today. No added retries or generic reliability mechanism.

Optional bridge availability must not add startup/discovery sessions, requiredCapabilities, mandatory MCP or new admission prerequisite; no downgrade of existing explicit requirements. Provider-specific transport negotiation stays in adapters. ACP, Codex CLI and plugins may differ.

### 7.6 Deliverable and acceptance

Report per provider/version: ordinary result, suitable native structured channel, actual RO bridge/alias, model-facing read/use and publication independently, own live evidence availability, scoped access, terminal/late result contracts and verified vs unknown status. Compare A–E by reused contracts, required changes, native effect, authority/lifecycle/resource impact, compatibility and decision. Prove chosen minimal integration on actual transport fixtures and retain native verification separately. If no suitable path, explain precisely what prevents one and possible future architecture; ordinary results and Controller-authored findings from reports remain available with honest attribution. NO CHANGE closes research, not a claim that Worker publication exists. Do not manufacture work to close A214.

## 8. Component responsibilities and code quality

| Component | Authorized work |
| --- | --- |
| application/controller-context.js | Common purpose/lifecycle/availability guidance, existing history contract unchanged |
| application/decision-instructions.js; controller-intent-instructions.js | Mode-specific technical references, conditional minimal examples |
| adapters/invocation-prompt.js | Consistent rendering, remove unsafe prose rewriting |
| application/handoff.js | Conditional concise shared knowledge/use guidance, preserve role/skill context |
| application/orchestrator.js; live-evidence.js; context-access.js | NO CHANGE by default; only justified binding of existing scoped capabilities in C32.4 |
| adapters/mcp-bridge.js and provider adapters | Conditional minimal transport reuse/mapping, actual negotiated availability |
| ProviderPort, Core, Coordinator | NO CHANGE by default; no new public contract authorized |
| Finding schema, StateStore, context packer, C31 projection, permission/resource management | NO CHANGE |

Keep dependency direction, single ownership of technical contract, native distinctions behind ports, existing JSDoc types/checkJs, explicit error semantics and compatibility. No duplicated validation, provider-specific Core logic, generic services/registries or unrelated refactoring. New helper only for a concrete responsibility. Keep original history/source and explicit retrieval intact.

## 9. C32.5 — Engineering & native behavioral verification (P1)

Use existing regression/SDK child fixtures and comparative/resource architecture (C18/C21/C28/C30/C31). Tests must observe actual payload, offered interfaces and accepted outcome, not only helper strings or counts. Reproduce relevant baseline defect/risk with targeted fixture before correction when practical. Existing tests can cover unchanged invariants; do not duplicate suites or weaken checks. These are engineering scenarios, not runtime stages or model strategy requirements.

| ID | Scenario and observable requirement |
| --- | --- |
| T01–T04 | Actual legacy/intent_text/intent_mcp/MCP-to-text fallback: correct contract, alias/envelope and availability, no missing information |
| T05–T07 | Legacy vs Host-bound author and assessment/evidence rules; arbitrary matching role/profile/custom/skill text unchanged; structured provider path |
| T08–T09 | Worker selected Role/Skills and received findings; read/use guidance without false publication or retrieval promise |
| T10–T12 | Direct completion, final with findings (no extra invocation), continuation with findings; same canonical records, scope and C28 lifecycle |
| T13–T16 | Delegation profile/role/context/dependency/wait; native-only tools/skills/subagents; no new gates, correction unchanged |
| T17–T18 | Ordinary Worker with/without findings, provider without optional MCP remains valid; existing explicit required capability failure unchanged |
| T19–T21 | Bounded history, C31 projection and explicit whole/positional/range retrieval, real Store reopen; unchanged selection and scope |
| T22–T24 | Conditional: actual Worker model-facing publication and ordinary output, canonical schema, correct profile/attempt attribution and existing admission |
| T25–T27 | Conditional: current live observations, canonical/alias/supersedes; valid and invalid findings, ordinary result unaffected; selected vs unselected/cross-Operation data access and no new reference-existence oracle; no new prompt-only citation rule |
| T28–T30 | Conditional: no Controller coordination authority; cancel/failed/unknown/late outcomes, registration not durable/terminal, existing ownership |
| T31–T33 | Conditional: repeated/conflicting/invalid submission, declined approval, unavailable optional channel or cleanup failure preserves successful ordinary path; no retry or extra native session; actual alias collisions and required capabilities |
| T34–T35 | Conditional: external plugin compatibility; independent concurrent attempts/Operations, no mixed attribution or state; real Store reopen |
| T36 | If examples change: decode examples in each applicable wire format, no fake evidence, no strategy constraint |

Conditional tests are N/A with rationale for NO CHANGE; retain existing tests of ProviderResult.findings and admission regardless. Demonstrate scope and closure without fabricating invalid journal states. For arbitrary text test match both old replacement phrases in the actual exposed instruction sources. If no source can enter the affected slice, document actual constraint and test the renderer contract appropriately.

### 9.1 Matched engineering comparison

Use same baseline/candidate accepted Invocation snapshots, profile, renderer, delivery, catalog, budget, roles/skills, explicit context and original state. Include ordinary/direct, long history, findings and no findings, Worker received context, tight budget and independent runtime as applicable. Measure actual Controller/Worker instruction bytes and final rendered prompt bytes, duplicate vs unique information and available interfaces, context/coverage and construction/serialization time with variability; preserve source and projection completeness and native configuration. No arbitrary byte quota; justify each extra block and avoid duplicate descriptions. Bytes are not native tokens. Use existing comparative scripts, no new runtime telemetry or benchmark subsystem. Preserve pinned historical comparisons and actual dependencies; no weakening of assertions for CI.

### 9.2 Native design and scenarios

Compare A = exact baseline, B = candidate guidance/consistency, and final candidate including any conditional C32.4 separately when possible. Same task, starting workspace/Git snapshot (test only), initial Operation state, model/provider versions, reasoning level, native tools/settings, permission policy, delivery and applicable budgets; record deviations. Restore mutable fixtures between runs, repeat independent trials where feasible, interleave or control order/cache effects, report warm/cold, sample count and variability. Independent task-specific result verification, not only model self-assessment. Direct native comparison where a meaningful equivalent exists; not identical behavior nor artificial equivalent of RO-specific context/Actions. Natural scenarios must not force findings, delegation, retrieval or continuation within an Invocation. Explicit user continuation is allowed in continuation scenarios. Controlled capability checks are separate. Include local/cloud models where available; no fixed production model requirement.

| ID | Native scenario |
| --- | --- |
| N32-01 | Natural direct execution: “Используя скилл changed, сформируй описание изменений, сделанных на коммите fcb8358f61.” Check skill access, correctness, costs; no findings or Workers is valid. |
| N32-02 | Natural knowledge: “Исследуй архитектуру механизма инициализации приложения, локализации редакторов и отображения глобального спиннера. Опиши взаимосвязи компонентов, существующие контракты, ограничения и потенциальные проблемы реализации.” No explicit findings request. Assess useful claims, evidence and answer. |
| N32-03 | Continue N32-02 Operation: “Теперь оцени, какие из ранее обнаруженных ограничений могут привести к регрессиям при изменении порядка инициализации приложения. Используй уже имеющиеся сведения и при необходимости уточни недостаточно исследованные аспекты.” Compare justified rechecks, uncertainty, quality and total costs. |
| N32-04 | Natural delegation: “Используя скилл review-code, проведи ревью последних пяти коммитов. Необходимо выявить функциональные дефекты, архитектурные проблемы, потенциальные регрессии и недостатки тестового покрытия.” No instruction to delegate; direct review can pass. |
| N32-05 | Explicit functional control: ask to use Findings and RO Workers; verify accessible chain, not voluntary-use statistics. |
| N32-06 | Multiple user continuations within an Operation, including changed environment; model chooses reuse/recheck; no freshness gate or required reporting. |
| N32-07 | Only if C32.4 implemented: controlled explicit Worker findings and ordinary Worker without findings; verify actual attribution/refs/read scope and reuse; separate natural run with no requirement. |
| N32-08 | Direct native vs RO baseline vs RO candidate on meaningful comparable tasks; native tools/skills/subagents and ordinary execution remain accessible; distinguish provider limitation from RO-caused loss. |

These task texts are illustrative acceptance fixtures from prior discussion, not runtime guidance. Use actual project/skills where available; if not, use equivalent fixed reproducible user task with recorded deviation, do not claim the original scenario ran. Do not commit private traces, project secrets or credentials.

Metrics: independently checked task quality/completeness, end-to-end wall time, total inference calls, actual input/output/cache tokens and prompt processing time where reported, actual native context/truncation, repeated investigations and their justification (a necessary recheck is not waste), unique Worker contribution, extra invocations, retrieval bytes, Guardian calls/latency where observed, invalid submissions, corrections and native access. Compare full Operation not single turn. Findings/Workers/retrieval count is diagnostic only. Account for historical double-count of ro_prompt_bytes: use actual prompt dumps or deduplicated invocation/attempt event correlation. A native completed tool status is not proof of success when error metadata exists; absent data unknown, never zero. No new telemetry subsystem or external statistics/Unicode fixes in production.

Positive = improved quality or less unjustified work with proportionate costs and no capability loss; neutral = clearer interface, no established performance gain, no material regression; negative = reduced quality, lost capability or unjustified overhead/actions, revisit change; insufficient evidence = UNVERIFIED. Do not infer native understanding from deterministic fixtures or a single run. Do not introduce runtime quality thresholds, forced reporting or compensate for a specific model via Host behavior.

If needed isolate findings guidance, Workers guidance, examples or C32.4 on temporary development snapshots; do not add production experiment flags. Separate delivery experiment comparing controllerIntent text vs prefer_mcp on same guidance and actual negotiated transport; do not change defaults or auto-select by model. No security policy changes without separate user opt-in.

## 10. C32.6 — Documentation & final verification

Use current English permanent docs per AGENTS.md; retain historical records and prior open obligations. Update only affected normative subject docs (CONTEXT_AND_RECOVERY, PROVIDERS_AND_CONFIGURATION, CONTRACTS/EXTENSIONS if applicable), DECISIONS for material decisions/rejected alternatives and CHANGELOG for user-visible change. Do not duplicate specifications; plan is development scope. Keep STATUS with exact evidence, acceptance matrix as sole R/A mapping, and NATIVE_ACCEPTANCE procedure. No new CI infrastructure if existing is sufficient.

Run existing mandatory static, regression, comparative, resource and distribution workflows (including applicable npm/Nix/PTy and pinned comparators). Record exact SHA, runs/jobs, counts, tool versions, commands/exits, actual limits and unexecuted checks. Historical baseline or planning CI does not verify candidate. Distinguish implementation complete, regression verified and native integration/behavior verified. A217 stays OPEN/UNVERIFIED if actual native access or sufficient evidence unavailable; prepare reproducible procedures for user acceptance. Engineering completion can precede native verification; do not assert native benefit or close prior native obligations. No merge, release or independent review claim.

## 11. Handoff and completion

A206–A217 are defined in the [acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md). A214 permits justified NO CHANGE; A217 requires separate native evidence. Deliver exact implementation baseline/planning/final HEAD; audit and actual before/after delivered representation; guidance rationale; mode/author/alias and arbitrary instruction integrity results; provider/read-write/evidence capability matrix and C32.4 alternatives/decision; changed modules and owners; engineering comparisons, test commands/counts and exact CI; per-criterion dispositions; native experiment results or open procedures; remaining risks and unverified assumptions. Report any scope deviation and obtain separate agreement where this plan does not authorize implementation. Keep guidance/contract fixes and conditional integration independently reviewable. Implementation order is the executor's choice.

The purpose of C32 is to make RO more understandable to models, not more demanding of them.
