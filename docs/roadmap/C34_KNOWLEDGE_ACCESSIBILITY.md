# C34 — Knowledge Accessibility & Context Efficiency

## 1. Authorization, baseline and goal

- Branch: `feature/knowledge-accessibility`.
- Implementation baseline: `4ea9d86b5d5fd791ef8a8a3d197a566d321a54c2` (merged C33, PR #17).
- Planning HEAD: the final planning commit on this branch before implementation; record its exact SHA at the first implementation checkpoint. Do not attempt to embed a commit's own hash in itself.
- Scope C34.0–C34.7; acceptance A235–A254 in the [sole matrix](../../tests/ACCEPTANCE_MATRIX.md).
- Baseline: all five push workflows reported SUCCESS on the exact merge SHA. Historical C33 implementation evidence: 1174/1174 root (14 foundation, 31 Core, 141 provider contracts, 984 integration, 4 acceptance), 16/16 Linux PTY. Verify actual baseline job counts and commands; no inherited PASS for planning or implementation HEAD.
- User authorizes implementation of all four target mechanisms: conservative historical Assessment deduplication, historical/live batch retrieval, Worker own live evidence, and independent Finding publication with shared observation persistence. Directory filters and additional ref addressing improvements are conditional. No PR, merge or release authorization.

Goal: give Controller and Workers common means to manage and exchange their own working knowledge, with minimal additional entities and no change to the responsibility of the existing coordination loop. Make captured information easier to use; preserve native autonomy and the ordinary path. The model decides what to preserve, cite, retrieve, revise, delegate, verify or disregard. This is development scope, not a workflow imposed on runtime agents.

Read [AGENTS](../../AGENTS.md), [.agents/REASONING](../../.agents/REASONING.md), applicable engineering guidance, [architecture](../ARCHITECTURE.md), [contracts](../CONTRACTS.md), [context and recovery](../CONTEXT_AND_RECOVERY.md), [execution](../EXECUTION.md), [providers](../PROVIDERS_AND_CONFIGURATION.md), [extensions](../EXTENSIONS.md), [diagnostics](../DIAGNOSTICS.md), [decisions](../DECISIONS.md), [STATUS](STATUS.md) and the matrix. C18/C21/C26/C28/C30/C31/C32/C33 records are historical evidence. C34 authorizes a narrow successor to C32.4 NO CHANGE: independent model-authored publication and Worker own evidence, not retroactive revision of C32 evidence or general native emulation.

## 2. Immutable boundaries and ownership

- Model-first: Findings remain model_claim, not Host-certified truth; no scoring, semantic extraction, automatic evidence selection, relevance ranking, freshness gates, compulsory retrieval, review, reporting, supports, or delegation. No draft/confirmed lifecycle.
- Provider-first: use an established native structured publication channel when it actually supports the RO semantics; otherwise a minimal optional RO tool over an existing supported transport (prefer the existing negotiated MCP bridge). No new transport for parity; no lowest-common-denominator capability policy. Native memory, compaction, subagents, reasoning, permissions, tools, files, scripts and skill discovery remain independently available. Never parse ordinary model output to synthesize publication or tool results. No wrapper over native tools merely to inject refs. No new required approval/permission or hidden change of settings.
- Workflow/environment agnostic: no task categories, source-file heuristics, Git, OS, workspace layout, source fingerprint, artificial checkout, filesystem lock, sandbox or Host reconciliation. No catalog registration for ordinary native skills/files/scripts; literal user/role/skill content remains intact. Native work that RO cannot capture or reproduce remains permitted under its original authority.
- Core owns canonical schemas, structural reference integrity and durable event invariants; Application owns trusted Invocation binding, scoped retrieval, admission and existing serialization; adapters own actual capability mapping, wire limits and lifecycle; Store owns durable authoritative Operation state. No provider name switches in Core. Keep one logical Operation journal and existing writer lifecycle.
- Host reliability ends at RO-owned state, resources, identity, correlation and authority. Do not extend publication idempotency to arbitrary external tools or retry uncertain native effects.
- Optional means ordinary-result independence, not merely an optional field. New tools may not introduce mandatory startup/discovery, provider sessions, calls, commits or Invocations. Preserve existing explicit required capabilities and configured fallback; do not silently change native policy or retry unknown work. If a transport cannot expose a capability proportionately without breaking ordinary work, record unsupported/unverified and keep its existing path.
- Out of scope: embeddings/search, semantic compaction, general knowledge database/cache/synchronization/subscription, persistent native sessions, new Worker lifecycle, general Store optimization, separate writer/scheduler/recovery engine, arbitrary external reliability, automatic publication notifications/continuations, forced confirmation or re-review. No new generic abstractions in anticipation of unrelated features.

## 3. C34.0 — Baseline & Capability Audit (A235–A236)

Inspect actual baseline and identify owner, authoritative state, lifetime and observable acceptance for each proposed change. Reproduce relevant inefficiencies before optimizing. Audit:
- Core: finding.js (eventFindings, recordObservationRefs, evidenceRefs, admitFindings), observation.js, operation.js (event admission, validModelResult/validRejectedResult, outcome reduction), snapshot.js (decoder, prefix integrity, summary coverage), ports.js.
- Application: orchestrator.js (receive/receiveProviderObservation, providerReports/conflictingReports, recordLate, receiveWorkerFindings, retainWrite, transition/serialize, dispatch/cancellation/cleanup), controller-context.js (operationHistory, projectDeliveredFindings, deduplicateInlineResults), context-bundle.js, context-access.js, live-evidence.js, evidence-identity.js, finding-history.js, controller-preflight.js, handoff.js, invocation prompt and diagnostic/export consumers.
- Adapters: actual ACP and CLI implementation paths, mcp-bridge.js, StateStore adapters, external ProviderPort compatibility, actual advertisement and wire receiving fixtures.

Already available: inlineFindingRef and duplicate result presentation, ContextPort, LiveEvidencePort, canonical aliases, exact nativeToolCallId filter with trusted scope, tail/resumeCursor, positional and bounded chunk addressing, Decision.findings and ProviderResult.findings, invocation-local pending Controller proposals, C33 advisory preflight. Extend, do not rebuild.

Re-evaluate historical C32 observations: 19–25% duplicate response bytes in some prompts (one duplicate 12,707 of 65,528 bytes), 39 RO retrieval calls including 24 context_fetch, 82 directory entries in six pages, 0/9 supports in natural runs vs 6/6 in explicit controls, loss of structured knowledge before final Decision, Controller-only live evidence. These are historical observations, not current measurements or evidence of model motives. Use identical valid histories, real rendered prompts, existing comparative scripts. Distinguish source-supported, reproduced/measured, disproved and UNVERIFIED.

Capability matrix per ACP legacy, intent_text, intent_mcp, fallback, Codex CLI, external ProviderPort: internal contract, adapter support/negotiation, actual model-facing tool/channel, native identity visibility, author attribution, ordinary-result independence. Record actual executable/version where available, not SDK version as native agent version. C32 recorded no suitable independent structured channel in inspected ACP/Codex paths; reassess relevant facts without speculative new provider implementations. Configured CLI MCP may be required at launch; do not activate auxiliary required startup merely for C34. Prove ordinary execution through actual receiving boundaries, optional bridge absence/denial/failure, collisions, cleanup and native completion.

## 4. C34.1 — Historical Context Deduplication (A237–A238)

Remove duplicate Decision.finalAssessment and separate assessment:<eventId> only in automatic delivered Controller history. Prefer existing post-packing presentation approach, not canonical mutation. A projected finalAssessment may contain inlineAssessmentRef to the separate full Assessment, with explicit presentation meaning. Preserve Decision identity, remaining fields, Assessment requirements, author and evidence refs; no new canonical Decision schema.

Prove the two bodies have common durable provenance, not simply equal answer/JSON/hash or adjacency. Account for accepted Decision, subsequent Decisions, finalAssessment + waitPolicy, cancellation, operation.finished/continued, recovery and continuation boundary. Require complete equality, actual full target in the final prompt (not excerpt/unavailable), no chain/cycle and positive net byte saving including instructions. Otherwise retain originals. C31 A199 was NO CHANGE for lack of authoritative association; establish a safe subset or document justified NO CHANGE per case. If proof needs new persisted correlation or a new historical state machine solely for this optimization, do not add it. Reuse existing facts where cheap and sufficient.

Preserve existing packing priorities, budget/completeness accounting, explicit fetch/positional/range materialization, Worker handoff, active correction, WorkMap, requestHash, literal user input. No refill/repacking or forced retrieval; target is already present. Measure actual rendered bytes separately from stored/capture bytes; avoid new repeated history scans.

T34-D01–D14: direct no duplicates; long continuation; short non-saving body; missing/partial target; equal independent Decisions; same answer/different requirements; final+wait; cancellation/recovery; reopen; successive continuations; explicit retrieval/handoff; simultaneous Finding and Assessment projection; Unicode/escaping; correction/WorkMap. Assert canonical records unchanged and actual receiving representation, not only intermediate objects.

## 5. C34.2 — Evidence Accessibility & Batch Retrieval (A239–A242)

### 5.1 Evidence references

Audit providerEvidenceRef, evidenceAliases, scopedEvidenceAliases, exact nativeToolCallId filter. Establish which IDs are visible to the model, uniqueness scope (Invocation/session/Attempt), one-to-many updates, completeness and lifetime. Use existing refs/aliases and lookup first. Do not select the latest update automatically, guess by tool name/path/text, inject arbitrary metadata, manufacture native tool events or replace native tools with RO wrappers. Expose a canonical ref directly alongside native results only with demonstrated compatible provider delivery. Record transport limitations rather than inventing support.

### 5.2 Historical directory

Current directory: up to 32 entries/8192 bytes per page, 1024 bytes per row. Measure identity overhead, repeated metadata, pages, total delivered bytes and traversals. Prefer simple bounded representation improvement when justified. Optional exact filters on existing type or Attempt ID may be added if useful and cheap. Preserve journal-prefix {revision,index} membership/order; changed filter starts an explicit new traversal or uses the original identical selection, never silently skips rows. No semantic search, new persistent state/index or query language. Leave existing interface if correct filter requires disproportionate changes.

### 5.3 Batch retrieval — required

Provide one model-selected bounded multi-record read for historical and live scopes in supported transports. Evaluate extending context_fetch/evidence_fetch with an unambiguous alternative batch shape vs adding context_fetch_many/evidence_fetch_many. Prefer simplest model-understandable schema and least added advertisement overhead; retain existing single requests unmodified. Do not expose both equivalent variants or a universal tool that conflates live and historical addressing. Reuse scoped single-record resolution/materialization, access checks and original result types. Keep historical sourceOperationId semantics; one source scope per batch is sufficient.

Illustrative shape (not fixed API): {refs:[...]} or ordered per-item requests with ref/range; response {items:[...],processed: n,nextIndex?:n}. Preserve chosen order, exact canonical/positional address, per-item availability, range offset/format/nextOffset, capture vs presentation completeness, duplicate handling (do not repeat reads unnecessarily; do not erase requested ordering), independently valid entries despite per-item failure, active scope and permissions. Treat malformed whole request separately from per-record failure. No implicit reading of supports, related records, later chunks, retries or Host prioritization. No new persistent pagination.

Aggregate bounds: use actual 256 KiB MCP JSON-RPC envelope (escaping, metadata, ID, wrapper); preserve existing single fetch/chunk constraints and transport-specific limits. Bound input length, item count, work and intermediate payload materialization, not only final serialization. Avoid loading all large payloads first or unbounded fan-out. Stop new reads when scope closes; recheck after await before exposing data. Distinguish available, partial/chunk, unavailable and not processed due to aggregate budget. Return exact continuation indication for remaining input; guarantee positive progress or explicit terminal budget failure for oversized first item. Preserve explicit value/chunk semantics, no silent fallback where single-fetch forbids it. Compare same refs/ranges single vs batch (calls, data/completeness, reads, time, peak heap, actual native responses/approvals where available); fewer calls is not proof of reduced inference cost.

### 5.4 Worker own live evidence — required

Confirmed source boundary: orchestrator.js dispatch binds evidenceAccess only when !handoff; use same LiveEvidencePort over Worker's accepted current observations and active lifetime. Do not create a Worker-specific implementation. Keep Worker historical selected scope, cross-Operation sharing policy, no other Invocation live access, no Controller preflight/submit_decision/Action authority. Native tool/file access remains independent of RO selection. Verify actual adapter negotiation, list/fetch/batch advertisement and collision-safe names, not merely internal port. No extra invocation to obtain live evidence.

T34-R01–R22: canonical/alias, ambiguous identity, multiple updates, repeated native IDs across Attempts, missing metadata, historical traversal, optional filter changes, historical batch, live batch, mixed availability, repeated refs/order, aggregate continuation/no progress, large/chunks, Unicode/JSON/binary, cross-operation scope, revocation mid-read, Worker own live, no foreign live access, selected history, actual tool names/collisions, unsupported transport, single compatibility. Add discovery page/boundary tests including existing external tools, large external schemas and actual 4-entry tools/list paging; no previously accessible tool hidden or shadowed.

## 6. C34.3 — Independent Knowledge Publication & Shared Observation Persistence (A243–A248)

### 6.1 Independent publication and minimal public interface

Controller and Worker can explicitly save one or more chosen Findings during an active authorized Invocation without completing an Attempt, accepting a Decision or initiating another inference. Successfully committed Findings remain part of the Operation even if later cancellation, failure or unknown outcome occurs. Ordinary Decision.findings and ProviderResult.findings remain separate supported ways of publishing new records; invalid optional publication must not replace an otherwise valid ordinary result.

Prefer a proven native explicit, structured, model-authored, independently durable RO-compatible channel (true Operation integration, trusted attribution and interprofile access). Otherwise expose an optional common FindingPublicationPort on Invocation with a minimal model-facing tool (illustrative publish_findings) over existing negotiated MCP. Do not reuse submit_decision or durable pending Controller proposals. Unsupported transport keeps existing result path; no new mandatory capability or provider I/O. External providers without the optional port exposure continue unchanged. Actual collision-safe names and schemas must be advertised; no native tools hidden; annotations must not falsely label mutation read-only or bypass approvals.

Reuse canonical Finding schema and existing decoder/admission; transport envelope can bind author from trusted Invocation (operation, Attempt, route/profile, generation); if author is supplied verify exact match, never accept model-selected identity/authority. Reporting profile attribution is not proof of root model vs authorized native subagent; do not infer native subagent identity. Preserve findingId, subject, claim, supports, uncertainties, supersedes, existing defaults and constraints as applicable. Example:
```json
{"findings":[{"findingId":"context-1","subject":"Context retrieval","claim":"Selected records remain addressable after recovery.","supports":["evidence:example"],"uncertainties":["Verified only on the investigated Store implementation."]}]}
```
Return a bounded receipt with canonical refs and truthful outcome (committed, previously acknowledged identical record, rejected/conflict, uncertain durability). Commit success means actual acknowledged durable registration, not schema check or pending proposal. No draft/confirmed/approved/validated lifecycle. Model may supersede or ignore; never mark claims true, current or sufficient.

### 6.2 Shared observation registration: narrow scope

Current observations are accepted in memory; most durable bodies live in attempt.outcome. Publishing a Finding referring to own live observation requires preserving necessary reference records atomically. Keep existing capture, normalization, providerEvidenceRef, receiveProviderObservation/receive, accepted array, providerReports/conflictingReports and artifact capture. Publication receives Findings and refs only, never arbitrary observation bodies from model. No fabricated native observations.

Design independent publication and shared registration jointly, then isolate a regression checkpoint for ordinary/late receipt paths. Separate:
1. Existing capture and first-accepted identity.
2. Common durable observation enumeration/ownership and registration of genuinely new bodies, against authoritative current state.
3. Event-specific execution receipt construction, correlation and reduction.

A small shared helper is sufficient if it covers actual responsibilities. Do not conflate ordinary completion, late reports and publication into a general lifecycle handler, introduce ObservationStore/KnowledgeManager/second writer or alter capture merely for convenience. New canonical record stored once; identical already durable record reused by exact identity, ownership and canonical record comparison; same ref/different content is conflict, never overwrite. Different native calls with identical text remain different records. Multiple Findings may share one observation. Keep live array positions (no removal/reordering after persistence), historical receivedSequence and canonical ref stable. Preserve receivedAt, provider-local identity, original attribution, first accepted metadata, capture completeness.

Example: f1 supports e1/e2 -> atomically store f1,e1,e2; f2 supports e2/e3 -> store f2,e3; ordinary outcome stores remaining e4,e5 only, yet receipt correlation can still refer to e1–e3. Exactly five durable bodies, no duplication. Late report uses the same registration invariants. Test physical journal, not merely projected deduplication.

Supporting closure: only required structural refs from existing accepted records (e.g. model_summary coveredObservationRefs) according to current summary validity/ordering. Respect scope, identity and artifact retention; no semantic search, extra native calls or blanket save of all history. Do not confuse stable ref, metadata, capture completeness and artifact payload availability. Verify artifact ownership/payload integrity and prepareOperation/retention interaction: the commit must not invalidate a necessary previously captured live artifact; do not promise permanent payload availability beyond current retention rules. If a structural obligation cannot be satisfied, return truthful technical rejection without losing ordinary work.

### 6.3 Durable event and exact correlation checkpoint

One new event is justified: illustrative findings.published {operationId,eventId,attemptId,receivedAt,findings,observations}. Include only new canonical records and necessary new supporting observations. Reuse current Operation journal, transition, CAS, writer and replay. No fake attempt.outcome or controller.responded; no requested/validated/pending/failed journal stages. Atomically register batch and new evidence in one authoritative transition. Revision increases; no change to Attempt status/outcome, Action admission, resource ownership, cancellation authority, pending Controller Decision, waitPolicy, dependency, finalization or automatic continuation. A Worker Finding is not a terminal result or dependency satisfaction. One source of truth.

Audit all consumers, including operationHistory, recordObservationRefs/evidenceRefs, validModelResult, validRejectedResult, recordLate, receiveWorkerFindings, findingHistory (recordedOutcome vs actual first registration), snapshot validation, resultAttribution/current knowledge delivery boundaries, WorkMap, diagnostics/notice/export, event discriminators and any prefix reconstruction. Do not merely add a switch case in one path. Maintain distinct facts: provider capture, durable registration, model-selected support, authoritative result correlation, outcome receipt. Previously persisted observation is not automatically a valid ordinary result. Ordinary receipt currently expects exact local body, late receipt can refer to an earlier same-Attempt body. Extend only as necessary to preserve independently proven result membership/adapter pointer, correct author, same Attempt, source, type, completeness and receipt prefix. Never accept arbitrary earlier message by ref/text equality. Apply equivalent rigor to Controller rejected declaration. Establish minimal proof/contract before proceeding; exercise both runtime admission and snapshot/reopen against malformed/foreign/future-prefix links. Keep existing historical positions and output-placeholder behavior, no backwards attribution of first registration to a later outcome.

### 6.4 Admission, scope and idempotency

Use existing admitFindings and reference binding. Validate structure and bounded request outside or inside existing mutation boundary as appropriate; bind trusted Attempt/profile, serialize, reload authoritative state, recheck authority and accepted native lifetime, resolve refs, identify necessary new evidence, validate complete batch, commit atomically, return truthful receipt. This is engineering logic, not model workflow. Snapshot decoder/replay validates same durable invariants (including authority at the event prefix and summary coverage). Existing refs may be eligible without having been delivered/read in current prompt. Separate identity, evidence eligibility, selection, read authority, availability and completeness. Do not require retrieval or proof of prior reading. Avoid new existence oracle via errors without introducing new ACL or narrowing existing valid references. Publication grants no new payload permissions or foreign live access.

Idempotency uses normalized canonical content + same author/Attempt + findingId (not solely MCP request ID). Same ID and identical confirmed record in same authorized Attempt returns existing refs without new event/commit; changed body/supports/author/Attempt conflicts; new ID with supersedes is new claim. Preserve existing Finding ID uniqueness and batch order (earlier elements can be referenced). Mixed identical existing/new batch: existing unchanged, validate new jointly; conflict rejects all new elements, no rollback of previous committed records. Old Decision.findings/ProviderResult.findings continue new-record semantics; do not globally permit duplicates; use findingRefs/contextRefs for reuse.

Lost acknowledgement: existing commit() distinguishes visible rename from acknowledged durability. Do not promote load-visible equal content to committed automatically. Test lost ACK -> visible record -> identical retry -> truthful uncertainty or existing exact-revision durability confirmation; an acknowledged successor may confirm prefix under existing Store contract. Lost response after acknowledged commit must not duplicate. No special retry/recovery loop, no automatic re-invocation. Distinguish failure before write, uncertain persistence, and durable success; scope closed means no new mutation, ordinary inspection/reopen can recover recorded facts without reauthorizing original Invocation.

### 6.5 Authority, cancellation, concurrency and ownership

Use existing current Attempt identity, generation, Operation ownership, serialized mutation, authoritative state recheck, active Invocation and AbortSignal. Define exact admission linearization point and lifetime of admitted mutation. A queued call received before withdrawal but admitted after it is rejected. Accepted Controller cancellation can revoke Worker authority before technical action.cancelled or local signal: check durable state, not only isActive. Reject late/new publications after native completion, revocation or closure; a commit admitted before cancellation follows actual durable state, no rollback or claim AbortSignal undoes write. Accepted model claims survive later failed/cancelled/unknown outcome.

Reuse retainWrite/cleanup obligations if necessary; writer cannot be released while admitted mutation may commit; close drains/fences existing accepted work, no extra unbounded drain. No new global publication lock. Existing serialize queue is runtime-owned; test independent Operations both across runtimes and within one runtime. No provider I/O held while awaiting its publication receipt; provider waits for callback, callback must not wait on a lock held by that native turn. Use deterministic barriers at actual admission/commit/close boundaries. Concurrent Workers different IDs preserved, same IDs no overwrite, shared supports reused, simultaneous outcome/cancellation no lost updates, shutdown correct. Use current state not stale dispatch snapshot for mutation/CAS. Preserve C33 accepted-final, pending Decision, recovery/terminal dependency and resource/cancellation contracts. Recovery via ordinary reopen only; no auto-resume, auto-approval or new inference.

### 6.6 Read-your-own-publication

Current contextAccess is bound to dispatch snapshot; preflight uses original event/accepted ref sets. After acknowledged publication, current Invocation must be able to cite/read own new Findings, use supports/supersedes, Assessment findingRefs and permitted handoff contextRefs, without an extra Invocation. Preserve original contextCursor, selected historical scope, existing preflight advisory status and stable directory traversal membership. Prefer narrow invocation-local view of committed refs bound to authoritative journal, no full payload duplicates, no global snapshot refresh or realtime synchronization. Define exact direct fetch/list/position behavior; new own records must not leak other concurrent records or modify an already-started directory traversal. New Invocations see ordinary scoped history; no automatic continuation/notification. Do not introduce a universal prohibition on future explicit cross-Invocation knowledge exchange; just do not add it here.

### 6.7 Bounds, architectural stop condition

Bound actual wire bytes, batch length, concurrent calls, structural closure work, peak memory and necessary snapshot growth under existing technical limits; no semantic quota or cumulative arbitrary cap. Measure commits, latency, serialization bytes, history traversals, memory, queue delay/cancellation and ordinary result path. No commits/calls/invocations solely for unused publication; tool schema/advertisement overhead must be proportionate. Reuse transient projection/index only if needed; no persistent global index or new generic Store optimization. No per-observation full history scan. If reliable independent publication requires separate store/writer/lifecycle, substantial Store/coordination rewrite or disproportionate cost, stop that part, document concrete counterexample and propose separately. Do not mark A243–A248 complete without actual implementation; do not abandon the approved capability merely because one new event/optional port is needed.

### 6.8 Verification families (scenario IDs, not prescribed test count)

- T34-K01–K12: Controller/Worker mid-Invocation publication, no supports, durable/live supports, batch, earlier batch refs, supersedes, invalid batch/item, spoofed author, ordinary non-use.
- T34-O01–O16: atomic bodies+Finding, shared support, repeated publications, ordinary outcome, late report, repeated/conflicting provider observation, identical distinct bodies, summary closure, artifact/retention, live positions, historical sequence, resultRef after publication, rejected declaration correlation, forged earlier result, snapshot conflict. Add artifact prepare/commit failure and prefix ownership/position cases.
- T34-I01–I14: exact duplicate, changed body, wrong Attempt/profile, same/new request ID, lost receipt, precommit failure, uncertain commit including visible-unconfirmed exact retry, interruption, reopen, repeated recovery, old valid history, unauthorized event in snapshot. Test mixed old/new batch and collision with earlier refs.
- T34-A01–A15: closed scope, cancellation before admission/during commit, accepted withdrawal before signal, revoked authority, native completion, concurrent Workers, conflicting IDs, simultaneous outcome, independent Operation, shutdown, no deadlock, no dependency/waitPolicy/Assessment mutation. Add queued close vs admitted pending write, writer release, same-runtime queue contention.
- T34-C01–C12: own new ref, preflight, Assessment, handoff, subsequent recovery, no foreign scope expansion, original cursor, explicit fetch, bounded delivery, both old Finding channels, ordinary result. Add prior traversal unchanged, positional access and no forbidden cross-operation disclosure.
- T34-P01–P12: actual ACP MCP receipt, aliases/collisions, Worker no Controller control, unsupported provider, fallback, wire limits, large batch/supports, long history, no extra commits unused, bounded concurrency, optional failure not ordinary failure. Add discovery pagination, existing large schemas, provider startup/cleanup/refusal, no additional compulsory calls/permission. Use actual SDK/CLI receiving fixtures and trusted external plugin contract, not just Invocation object tests.

## 7. C34.4 — Model-facing Capability Affordance (A249)

User-approved principle: **minimum sufficient guidance, not minimum possible bytes**. Explain tool purpose via concepts familiar to models. Preserve practically useful meaning, benefits, differences from native capabilities and material limits; remove repetition and internal architecture details, not helpful context. State model choice once; avoid both coercive instructions and repetitive optional/not-required disclaimers that bias against use. No usage targets. Common semantics for Controller and Worker, differences only in actual capabilities, scopes and coordination authority.

Suggested semantic language (not mandatory literal text; fit actual transport and avoid duplicating schemas):

> Findings are your working notes: structured, reusable knowledge you can accumulate while working on an Operation. They can preserve conclusions, discoveries, useful facts, hypotheses and uncertainties across Invocations, profiles and user continuations, including when native conversation history is unavailable. Supporting references connect notes to recorded observations or earlier findings so you or another model can inspect their basis without unnecessarily repeating the original investigation. You can revise a note by publishing a new Finding that supersedes it. Findings complement native memory, context, tools and ordinary results. They remain model-authored claims, not Host-verified facts; delivery/retrieval depends on scope and limits.

Only when actual independent publication is provided: explain that notes can be saved during execution and work continued without waiting for final result/Decision; acknowledged notes survive interruption. Otherwise explain only existing publication/read capabilities. Use the actual tool alias/envelope and trusted author rules, not a generic promise. Supports identify recorded sources, not proof; do not require supports. Historical retrieval is access to recorded earlier work, live evidence is captured current work (not exhaustive native history), batch retrieves several independently chosen records in one call within budget. Explain stable refs vs positional addressing and availability/completeness only where useful.

Workers: independently invoked agents with selected profile/instructions/context, potentially useful for specialization, parallel work or independent assessment, with inference/coordination costs. Direct work, native subagents and RO Workers can complement one another. WorkMap is a view of delegated work, not a prescribed process. Consider symmetric shape-only delegation example only if proven helpful; no fixed roles, number, forced parallelism or task classification.

Prefer one existing findingUseGuidance mechanism; preserve C32-R1 independence from history selection and no new full-history scans. Explain capabilities via actual negotiated advertisement; no publish_findings name in unsupported transport; no prompt substitutions of arbitrary literal role/skill/user text. Keep author/alias/envelope examples consistent with wire. Compare actual rendered prompts and tools/list, schemas/bytes/startup, Controller and Worker with/without publication, ACP legacy/intent_text/intent_mcp/fallback, CLI and external ProviderPort. Native tools, subagents and skills remain unaffected. Judge net usefulness, not text length alone.

## 8. C34.5 — Contract, Resource & Regression Verification (A250–A252)

Preserve C18 native completion/proposal barrier, C21 provenance, C26 evidence addressing and bounds, C28 model-owned continuity, C30 independent runtimes/writer/shutdown, C31 direct execution and context efficiency, C32 literal delivery/optional affordance, C33 cancellation/dependency/finalization/preflight. No new semantic gates or environment requirements. Explicitly exercise native skills outside Catalog, ordinary files/scripts, mutable workspace, no Git, native subagents, absent capture and unavailable retrieval; do not interpret absence of observation as absence of execution.

Use applicable tests/integration context, context-quality, context-continuity, context-chunks, evidence-addressing, c18n-live-evidence, mcp-context, mcp-bridge-limits, handoff, controller-contract, c18-controller-proposals, operation-store, host-acp, contracts/acp-provider and existing Core/snapshot/durable dispatch/retention/fault suites; verify actual paths. Extend by responsibility; no giant redundant file. Use valid realistic histories, actual Store boundaries, fault injection and deterministic barriers, not sleeps or fabricated PASS. Preserve existing assertions except explicit approved contract changes (e.g. Worker own live availability). Reopen older snapshots without mass migration; document downgrade/mixed-version limitations. Node 24, ESM JS, strict checkJs, import boundaries, npm/Nix distribution and Linux PTY remain.

Comparative checkpoints B baseline, D dedup, R retrieval/Worker evidence, K registration/publication, C final affordance; commit checkpoints, not required branches. Matched direct task with no Findings, short/large duplicate, continuation, 20 single vs batch, large live capture, Worker with/without publish, duplicate publication, long history multiple publications, concurrent Workers and independent Operations. Record rendered prompt/context/tool schemas bytes, unique information/coverage, directory pages, tool calls/reads, history scans, commits, snapshot serialization/write amplification, CPU/heap/latency/queue delay, startup/discovery, cancellation and Invocation counts. Distinguish optional overhead from mandatory extra effects; no new commits/inference/provider calls for unused feature; no material unexplained ordinary-path regression. Measure write amplification instead of guessing Store costs; no general Store rewrite. Native token/approval/quality claims require actual native evidence. All five mandatory workflows (Static checks, Regression, Comparative checks, Resource checks, Distribution) SUCCESS on exact final SHA, including evidence-only follow-up if it changes HEAD.

## 9. C34.6 — Comparative Native Acceptance (A253)

See [native acceptance](NATIVE_ACCEPTANCE.md). N direct native, B C33, C C34; use D/R/K where useful. Same provider/model/version, reasoning, permissions, workspace and prompt, limits, explicit continuation relationship; record cache/order and repeated samples where feasible. Do not compare unlike tasks or models as matched. Natural prompts must not mention RO tools; explicit controls are separate functionality tests. Include tasks outside RO source and outside coding to avoid priming by repository docs. No usage frequency KPI. Record actual rendered prompts, advertised names, Operation/Attempt identities, receipts, retrieval coverage, native versions/settings, timing/tokens/cache/approvals if available, failure provenance, quality and limitations. Keep private logs out of Git; use existing diagnostic streams/capture controls. Fault-injection proof remains engineering. Unavailable native checks UNVERIFIED, provide procedure; do not replace with fixtures. Preserve prior A217 and N33 obligations.

## 10. C34.7 — Documentation, closure and executor report (A254)

Update applicable normative docs only after real contract implementation: CONTRACTS, CONTEXT_AND_RECOVERY, PROVIDERS_AND_CONFIGURATION, EXTENSIONS, DECISIONS (narrow C32 successor, exact provenance, batch choice, Worker scope, publication/registration/authority, read-own, resource/compatibility tradeoffs), DIAGNOSTICS, CHANGELOG as appropriate; no duplication or rewriting prior evidence. Permanent records English. Record exact baseline/planning/implementation/final SHA, tests/commands/counts/exits, all CI links, capability matrix, measured vs unverified claims, rejected hypotheses/alternatives, actual interface/schema, canonical registration proof, authority/retention/reopen/fault evidence, comparative metrics, native results and remaining risks. A235–A254 individually dispositioned with evidence; not implemented or necessary unexecuted checks remain OPEN/UNVERIFIED. Conditional optimization justified NO CHANGE is valid, not a substitute for required batch/publication/Worker evidence. No PR/merge/release.

Suggested technical checkpoints: audit; D; R (including own live); design publication and shared registration together; verify ordinary/late registration parity; K durable publication including context continuity, concurrency/recovery; C affordance; verification/closure. Executor owns order and use of tools/delegation. No speculative generalized abstraction. Planning is not implementation or native verification.


## 11. Implementation evidence (2026-12-12)

Branch: `feature/knowledge-accessibility`. Baseline `4ea9d86b5d5fd791ef8a8a3d197a566d321a54c2`; planning HEAD `8053fde5f72c979223cb180845f25cc587040996`.

| Checkpoint | SHA | Disposition |
| --- | --- | --- |
| Common own live port and guidance | `1cfd5a2e334cd154603904d4ef3dfb9e3db3f051` | All five workflows SUCCESS, 1174/1174 root and 16/16 PTY. Earlier exact C33 prompt-byte comparison failed on authorized guidance change; same-invocation comparison isolates actual delta 15307 vs 15380 bytes without relaxing other metrics. |
| Separate fetch-many tools | `2c92c7de0fa0d6417f8a2c1650a665cecbef0395` | All five workflows SUCCESS. |
| Durable registration | `c609dda5b15aeb324176988e63f3e0f3cbfa6473` | New event, receipt membership, prefix validation and projection. |
| Optional publication port | `e66b9cb3a6c9ccc0da950a9af2ee98cafa4ca78e` | Production callback, scope, mutation and negotiated alias. Initial integration failure exposed a callback excluded from stable-data comparison; corrected. |
| Store/reopen/correlation checks | `6a7a4fb6cb12702ee4d73da56979ae221e3a6d12` | Reopen test initially compared optional undefined properties; compare canonical JSON representation. |
| Verified implementation | `ef1058482f14c59519990615a12796ad26387a96` | All five workflows SUCCESS; 1183/1183 root, 993/993 integration, 16/16 PTY, zero failed/cancelled/skipped. |

Exact checkpoint CI: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/48977332373), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/48977332324), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48977332457), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/48977332316), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48977332348). Node 24.21.0, locked npm ci; CI runs test:foundation, test:core, test:contracts, test:integration, test:acceptance and node --test tests/pty/cli.test.js under nix develop. The local execution environment could not resolve github.com; GitHub API and CI were used instead. The evidence follow-up must itself pass exact-HEAD checks.

### Implemented capability matrix

| Path | Own live evidence | Batch retrieval and independent Finding publication |
| --- | --- | --- |
| Controller / Worker ProviderPort | Common scoped callback | Trusted optional publication callback; existing ContextPort/LiveEvidencePort remain independent. Batch is a bridge projection, not a second store. |
| ACP with configured and negotiated HTTP MCP | Available through actual aliases | Actual SDK receiving fixture tests Controller and Worker; existing Controller proposal authority not granted to Worker. |
| Codex CLI with configured MCP bridge | Available through actual aliases | Actual spawned CLI protocol fixture tests Controller and Worker. Existing bridge startup requirement unchanged for ordinary configured runtime path. |
| ACP unsupported/fallback or CLI without bridge | Native capabilities and original result paths remain | No publication tool or batch claim; external ProviderPort may use callbacks directly. |
| Real LLM/provider/client | UNVERIFIED | N34-01–12, see native acceptance; protocol fixtures do not prove model behavior or quality. |

The separate `context_fetch_many` / `evidence_fetch_many` tools accept 1–32 ordered requests. A batch uses actual bounded JSON-RPC response size, returns represented prefix and nextIndex, keeps each single-result shape and does not auto-fetch a suffix. Local exact duplicate reads can reuse a successful result; shared historical scope is checked per read. `publish_findings` accepts selected working notes, binds author to the actual profile, limits input/closure/concurrency, and exposes committed / previously_committed / uncertain / rejected receipts. New `findings.published` events and explicit ordinary `registeredObservationRefs` preserve first-registration identity and necessary support closure without terminalizing an Attempt. Old snapshots remain readable; older readers cannot decode new event/membership fields. Upgrade stopped writers together. Admission occurs under the existing serialize queue after authoritative state and authority checks; preparation failure before commit is a definite rejection; unacknowledged writes remain uncertain. Confirmed publications remain visible without replaying native work. No new semantics for evidence truth, required tool use, or independent approval.

Assessment projection: NO CHANGE. Equal bodies and adjacency are insufficient durable proof because existing reducer/snapshot permit independent finished Assessment records. A new persisted correlation solely for presentation compression would be disproportionate. Additional directory filters and reference decorations are deferred absent a measured need.

### Verified cases and measured limits

- tests/integration/c34-knowledge-publication.test.js: actual local Store atomic shared supports, summary closure and artifact, original positions and own read/list/preflight; repeat/mixed publication, conflict/spoof/malformed batch; reopen and invalid terminal publication; exact prior native result/rejected declaration and forged receipt membership; visible lost ACK, retry, acknowledged successor; concurrent Workers and same-ID conflicts; definite preparation failure with ordinary completion.
- tests/integration/mcp-bridge-limits.test.js: collision-safe aliases, ordered mixed entries, explicit ranges, local duplicate read count, foreign scope rechecks, large-result continuation, invalid batch and closure; matched twenty-record fixture asserts 20 single MCP calls vs 1 batch, 20 underlying reads in each, equal item results. Timing/payload diagnostics are recorded by the test; successful CI tail does not expose their exact values. No native token/cost claim.
- tests/integration/mcp-context.test.js: actual ACP SDK / spawned Codex CLI receiving fixtures use batch, live support, publication, exact duplicate receipt, read-own, ordinary completion and bridge cleanup. Controller and Worker each tested. Worker has no submit_decision capability; normal Controller sees subsequent findings and Worker result. Prior guidance/Worker scope tests retained.
- tests/integration/operation-store.test.js: evidence follow-up adds admitted-publication commit barrier, cross-runtime writer exclusion and independent neighbor progress during cancellation, retained acknowledged note, post-cancellation rejection and writer handover. This specific follow-up requires final exact-SHA verification.

Existing Comparative and Resource workflows pass at the implementation checkpoint; full C34-specific baseline/projection, schema/transport, peak heap, write amplification, startup/queue/fault matrix and complete long-history comparisons are not established. Publication-specific late/fault/authority/retention combinations need remaining scenario-family verification, not a fabricated universal PASS. See the sole A235–A254 acceptance matrix for individual dispositions. Real matched native N34-01–12 remain UNVERIFIED; earlier A217 and N33 remain unchanged. No PR, merge or release performed.


## 12. C34-R1 — Engineering remediation and evidence

Baseline: `f34086ddafdb1b82a70932bfb8b11c6db5b17054` (1184 root, 16 PTY, five green workflows). Verified remediation checkpoint: `12b4fd4b8ec0e4e59189ee1add739aef3ac97855` (1205 root, 16 PTY, zero failures). Exact-checkpoint runs: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/49000674702), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49000674730), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49000674705), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49000674699), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49000674746). Documentation-only follow-up must independently pass the exact-HEAD workflows.

### Findings and dispositions

| Finding | Disposition and evidence |
|---|---|
| P1-01 | FIXED. Tests-only `1528ff8c30ae8` [RED](https://github.com/apathoid/role-orchestrator/actions/runs/48996581690): revoked earlier batch item could escape. `93259fead60ec` [GREEN](https://github.com/apathoid/role-orchestrator/actions/runs/48996943591): existing ContextPort scope rechecked synchronously at delivery, including coalesced requests; fail closed on missing explicit-source recheck capability. |
| P2-01 | OPEN residual existence disclosure. Operation-wide support reference eligibility and truthful publication admission distinguish some existing and missing IDs and conflicts, even when body is out of dispatch-time read scope. Tests establish canonical/alias collision, foreign Operation rejection, denied body access and unchanged ordinary channels. No evidence that this grants forbidden payload access. Concealing all existence would change eligibility or receipt semantics; neither authorized. No new ACL. |
| P2-02 | FIXED. Same RED/GREEN checkpoints: retained Worker remains authorized across a real user continuation; Controller generation binding unchanged. Two continuations, waiting, withdrawal, revocation, terminal and shutdown covered. Shared durable admission and live callback fence, not generation bypass for arbitrary Invocation. |
| P2-03 | FIXED for scoped owned-artifact Store. Tests-only `bd72797a2d57` [RED](https://github.com/apathoid/role-orchestrator/actions/runs/48997558054): same-Coordinator neighbor cancellation blocked during held verification. `54f49a54ae21` adds optional Store stability guarantee, writer-held preparation outside queue, authoritative reload/closure and exact-body recheck before commit. `4c447ddfc98b` [GREEN](https://github.com/apathoid/role-orchestrator/actions/runs/48998216579): 1194 root, 16 PTY, all five workflows. Custom Stores without guarantee retain old serialized path. |
| P2-04 | NO CHANGE. At aggregate limit a single next item may already have been read for sizing; explicit nextIndex denotes undelivered suffix. Actual measured amplification below. A retained payload cache or speculative sizing estimate adds lifecycle/authority complexity without established material net benefit. |
| Additional trace regression | FIXED. `fc684e146072` [RED](https://github.com/apathoid/role-orchestrator/actions/runs/48998960970): published observation with native settings was omitted from trace (not_recorded instead of adapter_confirmed). `94e341c2fd6c` [GREEN](https://github.com/apathoid/role-orchestrator/actions/runs/48999722736): operationTrace uses existing observationOwner for both event kinds without changing provenance or outcome. |

Audit followed direct and indirect journal consumers: Core event application/snapshot/finding/result correlation, Coordinator admission/registration/late and recovery paths, context history/positions/preflight, execution facts, Store persistence/retention, scoped ports and MCP delivery, CLI/ACP projections and trace. Existing Assessment presentation remains NO CHANGE: equal bodies or adjacent events are not durable common provenance. Existing accepted-final applicability is not that proof. No additional event, persisted correlation, Store, coordination loop or mandatory inference.

### Engineering regressions and fault boundaries

- `tests/integration/mcp-context.test.js` and authority integration suites: actual MCP delivery, explicit-source per-item revoked/denied/closed handling, ranges/positions, repeated refs, coalescing, partial results and bounds; existing single-fetch and optional bridge behavior.
- Authority integration suite: actual continuations with live Worker, wait, two successive generations, withdrawn/revoked/terminal/stale callbacks, canonical alias/foreign ref controls; accepted withdrawal prefix fences publication even before technical cancellation record; Core and Snapshot reject forged publication.
- Publication and Store integration suites: exact retry, mixed new/previous IDs, conflicts and concurrent Workers; actual process SIGKILL after acknowledged Controller/Worker publication before outcome, reopening and late result correlation; real atomic rename failure and lost HTTP response, uncertain acknowledgement not treated as committed; duplicate canonical bodies absent. Existing Decision/ProviderResult channels retained.
- Operation Store tests: acknowledged publication survives finished retention; publication-specific late receipt after cancellation; queued versus admitted cancellation and writer handover; held 1 MiB verification permits unrelated Operation progress. Shutdown waits for already-started owned preparation I/O while preventing late admission. Two concurrent requests each verify 15 MiB of shared supporting artifacts (7 + 8 MiB), four reads/30 MiB, exactly two newly registered artifact observation bodies; retry does not reread; >16 MiB request rejected without reading. Tests include peer writer exclusion.
- Intermediate test syntax/type/fixture mistakes were corrected, not counted as production defect evidence. Final green checkpoint includes all corrections. Physical power loss, all filesystem fault permutations and all combinations of native provider behavior are not claimed tested. Generic retention unlink-failure coverage remains; no separate claim of publication-specific failed-unlink injection.

### Matched resource comparison

`scripts/c34r1-knowledge-comparison.mjs`, added at `3aacf74edb51`, runs on archived locked sources and actual Store/MCP boundaries in the existing Comparative workflow. [Observed comparison](https://github.com/apathoid/role-orchestrator/actions/runs/49000318714), controller-context job 150715228234. B = merged C33 `4ea9d86b5d5f`; C = R1 baseline `f34086ddafdb`; R = remediation candidate. Two interleaved rounds, identical synthetic input, controlled provider/transport fixtures. Counts are observed instrumentation, not inferred native tokens or task quality.

| Scenario | B | C | R |
|---|---:|---:|---:|
| Direct ordinary Invocation / commits / writes | 1 / 6 / 6 | 1 / 6 / 6 | 1 / 6 / 6 |
| Direct prompt bytes | 15376 | 15303 | 15303 |
| Direct context bytes | 2005 | 2005 | 2005 |
| Direct snapshot bytes written / read | 17718 / 14618 | 17718 / 14618 | 17718 / 14618 |
| 12 ordinary turns, Invocations / commits | 12 / 72 | 12 / 72 | 12 / 72 |
| 12 ordinary turns, snapshot writes / reads | 72 / 174 | 72 / 174 | 72 / 174 |
| 12 ordinary turns, bytes written / read | 2354366 / 5545699 | 2354366 / 5545699 | 2354366 / 5545699 |
| 12 ordinary turns, loads / loaded event accesses | 92 / 6946 | 92 / 6946 | 92 / 6946 |
| 12 ordinary turns, journal events / observations | 71 / 24 | 71 / 24 | 71 / 24 |
| 12 turns + 24 voluntary publication commits, total commits | n/a | 96 | 96 |
| Publication scenario snapshot bytes written / read | n/a | 3631407 / 8682122 | 3631407 / 8682122 |
| Publication scenario loads / loaded event accesses | n/a | 128 / 18236 | 128 / 18236 |
| Publication scenario journal events / observations | n/a | 95 / 24 | 95 / 24 |

R prompt/context arrays identical to C; 12 ordinary turns final snapshot 64927 bytes and voluntary publication scenario final snapshot 74752 bytes. Publication scenario has 12 Invocations, no new commit on identical retry, 24 actual publication commits and unchanged observation-body count. Ordinary elapsed samples B 328.10/274.05 ms, C 307.99/291.83 ms, R 305.15/291.54 ms; publication C 492.44/433.81 ms, R 437.68/465.76 ms. Instrumented synthetic timings are not performance guarantees. Process heap/RSS samples include archive imports and order effects; isolated peak-memory comparison remains UNVERIFIED.

MCP actual wire responses: 20 single calls and 20 reads (4253 bytes C/R), versus one batch, 20 reads, 2927 bytes and equal items. Two large distinct records at the bound require two requests, three reads and 414522 aggregate bytes over the two responses, each at most 262144. Large external tool schema control: old discovery remains available; B one page/181974 bytes, C two/184295, R two/184344 (+49 versus C). Startup timings logged, not robust latency proof. Same-Coordinator cancellation with verification held: C 1501.82805 ms (did not finish during hold), R 2.987811 ms (finished while held); not a general speedup ratio. Optional preparation is bounded and retains writer; no payload cache or mandatory new reads. Parallel verification of overlapping new requests can reread shared bytes before either registers them; measured, no speculative shared-preparation mechanism.

### R1 acceptance dispositions

These refine A235–A254, not new normative IDs. PASS denotes observed representative engineering coverage, not exhaustive permutations or native quality.

| ID | Status / evidence |
|---|---|
| C34R1-E01 | PASS — five review findings reproduced or classified above; additional trace RED/GREEN. |
| C34R1-E02 | PASS — consumer audit and trace regression above. |
| C34R1-E03 | PASS — delivery-time scope check, coalescing and actual MCP. |
| C34R1-E04 | PASS — revoked/denied/closed payload controls, including read-time revoke. |
| C34R1-E05 | PASS — ordered/duplicate/partial/range/position and actual aggregate wire controls. |
| C34R1-E06 | PASS — existing/missing/conflict and cross-Operation/alias boundaries established. |
| C34R1-E07 | OPEN residual existence disclosure — explicit architectural limitation; no new eligibility restriction. |
| C34R1-E08 | PASS — scoped reads and ordinary eligibility unchanged. |
| C34R1-E09 | PASS — retained Worker after real and repeated continuation. |
| C34R1-E10 | PASS representative negative paths — stale Controller, withdrawal, revoke, terminal, cancel, shutdown and crashed owner; no exhaustive same-action race permutations claimed. |
| C34R1-E11 | PASS — shared durable predicate, forged event/snapshot rejection, runtime ownership. |
| C34R1-E12 | PASS — matched queue hold comparison. |
| C34R1-E13 | PASS — scoped writer-held preparation, revalidation, fallback and shutdown drain. |
| C34R1-E14 | NO CHANGE — measured one sizing reread, documented bound and rationale. |
| C34R1-E15 | PASS — actual SIGKILL/reopen before ordinary outcome, both roles. |
| C34R1-E16 | PASS — publication-specific late receipt/authoritative outcome correlation. |
| C34R1-E17 | PASS — real rename failure, lost HTTP acknowledgement and uncertain commit controls. |
| C34R1-E18 | PASS — exact, mixed, conflict and concurrent publication. |
| C34R1-E19 | PASS — cancellation admission barriers, writer exclusion/handover, shutdown. |
| C34R1-E20 | PASS representative — retention, support closure, canonical positions/reopen. |
| C34R1-E21 | PASS — canonical body counts in tested lifecycle paths. |
| C34R1-E22 | PARTIAL — matched ordinary/publication/disk/MCP/queue evidence and resource checks green; isolated peak heap and complete real native cost comparison not established. |
| C34R1-E23 | PASS at verified code checkpoint above; evidence-only follow-up exact-HEAD CI separately required. |
| C34R1-E24 | Documented — contracts, matrix, measured evidence, explicit OPEN/UNVERIFIED limits and native procedures. |

Native N34-01–12 remain UNVERIFIED (real model/provider/client runs unavailable in execution environment). No native usage target or closure of A217/N33 inferred. No PR, merge or release.

## 13. C34-R2 — Recovery integrity and working-note affordance

Baseline `9b8e821920cd15eb2208155e4cd29638a9317218` (R1 final, 1205 root and 16 Linux PTY); verified code checkpoint `61eb20e4a651bb681b41ee635aa7b3d445172b12`. All five workflows SUCCESS: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/49030518774), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49030518728), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49030518778), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49030518736), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49030518731). Integration 1028/1028, root 1218/1218, Linux PTY 16/16. Documentation follow-up exact-HEAD verification is separate.

### Dispositions and reproducible evidence

| Item | Disposition | Cause, ownership and correction |
| --- | --- | --- |
| F01 | FIXED | Existing accepted Decision could survive a failed waiting commit while resume invoked a Controller again. Coordinator restores applicable exact clarification locally using the same controller boundary as final applicability, before resolving execution. Real Store reopen with retired profile, management-only authority and zero provider calls. |
| F02 | FIXED for new ordinary Controller failure receipts | Failed technical waiting transition previously lost its cause across recovery. Core/Coordinator record optional controllerStop origin on actual ordinary active Controller failure; recover only that fact or established invalid-decision threshold, not an arbitrary orphan outcome. Historical unmarked failures cannot always establish this origin; no retrospective guess. |
| F03 | FIXED in tested boundaries | Lookup replacement could discard known effect facts; prior none could incorrectly authorize retry despite conflicting confirmed receipt. Mark new statusLookup receipts; merge compatible terminal facts, preserve/report discrepancies, reject unsafe no_effect at existing admission/dispatch boundaries. Same Core reducer for snapshots; old unmarked receipt semantics remain readable. Preserve unknown-terminal unresolved lookup contract and other retry bases. |
| F04 | FIXED within live persistence boundary | Draining late samples before acknowledged transition could discard accepted observations and a confirmed report on double failure. Retain the borrowed prefix until success, retry via existing later flush, preserve correlation. Received unacknowledged confirmed effect temporarily fences no_effect in the same runtime even before journal queue admission. No new retry worker, persistent queue or extra writer lifetime. Permanent persistence failure plus process loss cannot guarantee recovery of unrecorded reports. |
| F05 | FIXED with conservative limit | Own acknowledgement does not automatically follow another Invocation's commit. An exact all-existing retry with a later visible prefix can request existing same-revision Store acknowledgement; only success plus still-valid authority advances the own-publication view. No new Finding or observation, no extra commit for already acknowledged retry. Same-revision uncertainty, unsupported/unavailable acknowledgement, or no explicit retry remain conservative. The existing limit is concurrent calls, not cumulative publications. Foreign scope and original cursor membership remain unchanged. |
| F06 | BLOCKED for removing same-Operation barrier; no production scheduling change | Deterministic held lookup with independent B, after_terminal C and no_effect D confirms B/C/D wait while a separate Operation finishes; after release all three run. Local accepted waiting/final settlement needs no provider lookup. Skipping lookup can remove legitimate D eligibility; overlapping it with same-provider execution requires explicit concurrency/lifetime guarantees and changes coordination ordering. No new scheduler or timeout; not a claim that same-Operation delay is necessary for every Action. |
| G01 | IMPLEMENTED | Describe optional independent publication as reusable working notes during execution, preserve ordinary Decision/ProviderResult channels, common knowledge meaning, negotiated aliases, authorship, exact identity, support and acknowledgement limits. No native usage target or new mandatory guidance-driven workflow. |

Tests: `tests/integration/c34r2-recovery.test.js`. Initial tests-only RED `8c9da7d3617f814521733734cf2f13d4ebcaba7a` [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49028579047) reproduces F01/F02 and two lookup effect cases. Initial fix exposed unknown-terminal C28/C30 contract and unnecessary history traversal; corrected `5f2df444b91680dfdf956ee47c6d52c32ff32bed` [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49029321491), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49029321515), all five green. Tests-only RED `02d6f98a794d5b0934ed7a76a2a5edc25edeba80` [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49029670809) observes a duplicate actual retry dispatch and lost late confirmed report after two failed commits. Corrected runtime `f5c81c5a942e2518ecebd740e87496dafbb614cf`, explicit acknowledgement `8382a5f9df35801017351d8f484211a69dbb5c08`, and final code checkpoint above. Intermediate regression failure on the retired-Controller technical test was an optional undefined field versus absent field after decoding, corrected by comparison of serialized state rather than JS property presence. Existing exact receipts, old snapshots, native capability controls and other regression suites retained. No separate C33-origin reproduction for every defect; RED establishes the R1 baseline behavior.

### Matched engineering measurements

Comparative job [controller-context](https://github.com/apathoid/role-orchestrator/actions/runs/49030518778/job/150813147542), two rounds with archived C33, C34, pinned R1 and current R2, same lock files and synthetic workloads. Historical assertions retained. In the 12-turn ordinary fixture R1/R2 both: 12 invocations/opens/closes, 72 commits and snapshot writes, 174 snapshot reads, 92 loads, 6946 loaded event accesses, 2354366 write bytes, 5545699 read bytes, 71 events and 24 observation bodies. In the 12-turn voluntary publication fixture both: 96 commits/writes, 234 reads, 128 loads, 18236 loaded event accesses, 3631407 write bytes, 8682122 read bytes, 24 publication commits and 24 bodies; exact acknowledged retries add no commits. Matched Controller prompt +33 bytes per turn; replacing only R2 guidance with R1 yields identical prompt bytes. MCP publication description 479 to 537 bytes; two discovery pages, wire 184344 to 184402 bytes, schema 184238 to 184296 bytes; existing names and retrieval unchanged. Batch 20 reads/1 call, 2927 wire bytes vs 20 reads/20 calls, 4253 bytes; bounded suffix still 3 reads/2 calls. No claim about native tokens, universal latency or isolated peak heap from process samples. F06 test records heldMs during neighbor completion; numeric diagnostic not surfaced in the successful regression tail, so no wall-time estimate is asserted here. Resource and distribution checks SUCCESS at code checkpoint.

### C34R2-E01–E26 dispositions

| Criteria | Evidence / limit |
| --- | --- |
| E01 | PASS — F01–F06 reproduced or classified. |
| E02 | PARTIAL — exact R1 RED; not every defect replayed against C33. |
| E03–E04 | PASS — exact accepted clarification, retired Controller, management-only local recovery. |
| E05–E06 | PASS representative — marked ordinary failure and existing threshold; no orphan inference; historical unmarked-origin limitation above. Retained existing regressions, not exhaustive recovery race permutations. |
| E07–E10 | PASS representative — conflicting lookup and late confirmed report, pre-dispatch fence, prior none and legacy snapshots, compatible outcome reducer. |
| E11–E12 | PASS within live persistence boundary — double-failure test and subsequent existing flush; permanent Store loss limitation. |
| E13–E15 | PASS representative — real Store lost acknowledgement, other Invocation successor, explicit same-revision confirmation, own view/scope, old cursor and idempotent retry. |
| E16 | PARTIAL — controlled held lookup barrier with same-Operation B/C/D and independent Operation; no reported numerical delay or exhaustive provider concurrency comparison. |
| E17 | BLOCKED — same-Operation scheduling improvement requires further architecture/contract decision; no extra coordination engine. |
| E18–E19 | IMPLEMENTED — optional working-note affordance and neutral ordinary publication. |
| E20–E21 | ENGINEERING PASS representative — existing transport regressions and matched prompt/schema evidence; real model choice UNVERIFIED. |
| E22–E23 | ENGINEERING PASS representative — retained full suites, identity and correlation controls. |
| E24 | PARTIAL — matched engineering comparisons and resource checks green; isolated peak heap/native cost UNVERIFIED. |
| E25 | PASS at code checkpoint; exact documentation-follow-up SHA separately checked. |
| E26 | DOCUMENTED — updated existing matrix, native observations and remaining obligations. |

Prior native observations supplied by the review: N34-02/03/05/06/07/10 reported PASS; N34-04 reported PASS on the tested provider; N34-01/08/09/11/12 UNVERIFIED. Actual tested revisions and raw native evidence not independently established in this execution; R2 real native remains UNVERIFIED. Repeat agreed natural prompts 1–3 as R2-N1 (new Operation), R2-N2 (same Operation), R2-N3 (new Operation in another project), without instructions to use RO tools; optional explicit publication control separately. No closure of C34R1-E07, A217/N33 or other prior native obligations. No PR, merge or release.


## 14. C34-R2.1 — Final Recovery Boundary Verification

Review baseline `e812cbe97399253474e5d9337f38b416c909fa7e`, branch `feature/knowledge-accessibility`. No new coordination loop, provider protocol, schema, writer, retry subsystem or model-facing guidance. Only confirmed defects justify production changes.

| Finding | Disposition and evidence |
| --- | --- |
| P1-01 | CONFIRMED / FIXED in the first regression scenario. Tests-only `323ed85175f99d232a155cda1f70843f91cd5c79` [RED](https://github.com/apathoid/role-orchestrator/actions/runs/49088880012): actual original, retry and independent invocations. `6c881bfab1d18bf0e6f9b2a42e58e14e25b72821` and `c2aa04f4b695fcef78e385bc3942f12c19943ad1` preserve confirmed partial status evidence and deduplicate acknowledged identical reports. At `8bc6d761cf9b1b27da9f19edb6eedd2bf96ccafa` the P1 scenario passed within the integration suite; the only failure was the new P2 reproduction. |
| P2-01 | CONFIRMED. [RED](https://github.com/apathoid/role-orchestrator/actions/runs/49089204182/job/151001806748): real LocalStateStore directory sync failure after rename, followed by failed same-revision confirmation and an already queued flush; only two commit attempts instead of three. Production correction `5ec61dd55dd9664a2987d0f4618fafa53119cf53` retains invocation-local uncertainty until an acknowledged exact revision or applied successor. No new event for same-revision ACK; no automatic retry. GREEN requires the new integration run. |
| P2/P3-02 | NO CHANGE to production based on the existing management/execution authority distinction. First restore the missing local wait, retaining eligible unsent reservations; subsequent explicit authorized execution resume can continue those reservations without new Controller inference. Added seeded durable-journal cases for current and retired profiles, including an orphan and a withdrawal. Results require CI. |
| P3-01 | NO CHANGE to production fence lifetime. Removing a received confirmed identity merely because persistence fails would re-enable unsafe retry in this runtime. Existing acknowledged-prefix cleanup and shutdown boundary remain. Added actual failed-status-persistence / subsequent retry scenario. Results require CI. The volatile fence does not survive process loss; permanent Store failure is not durable preservation. |
| P3-02 | NO CHANGE to production. New actual Controller scenario at `8bc6d761cf9b1b27da9f19edb6eedd2bf96ccafa` passes: uncertain own publication, another Invocation's successor, explicit own retry with exact same-revision acknowledgement, own historical retrieval and advisory preflight, unchanged original cursor and denied foreign access; repeated acknowledged retry adds no commit. |

### Checkpoints and comparative evidence

The intermediate integration run [#49089204182](https://github.com/apathoid/role-orchestrator/actions/runs/49089204182) executed 1031 tests: 1030 pass, one expected RED (P2), no skip/cancellation. Foundation, Core, provider contracts, acceptance and Linux PTY jobs passed. [Static](https://github.com/apathoid/role-orchestrator/actions/runs/49089204239), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49089204161), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49089204152) and [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49089204177) succeeded at that intermediate SHA.

Two matched comparison rounds retained prior R2 counts: ordinary direct 1 invocation/6 commits; 12 ordinary turns 12 invocations, 72 commits/writes, 174 reads, 92 loads, 6946 loaded-event accesses, 2354366 write bytes, 5545699 read bytes, 71 events and 24 observation bodies. Voluntary publication: 96 commits/writes, 234 reads, 128 loads, 18236 loaded-event accesses, 3631407 write bytes, 8682122 read bytes, 95 events and 24 bodies. MCP discovery wire 184402 bytes; no model-facing changes. These measurements precede the P2 correction; no final-SHA performance or native inference claim.

Expanded tests `4e794a47e69c4cfe83dd541c5e028834e01c6bc5`, `c453963d75f50d097b60776babb8f2acf4e3f881` add durable reopen, compatible terminal refinement, failed Store persistence fence, two-stage waiting recovery and duplicate late ProviderResult. These are candidate tests, not PASS claims until the exact run completes.

### R2.1 acceptance dispositions at documentation checkpoint

| Criteria | Disposition |
| --- | --- |
| C34R21-E01 | Classified; two reproduced defects, other production changes not justified by the present audit. |
| E02–E04 | Representative PASS at intermediate SHA for partial confirmation, identical report, contradiction and actual retry refusal; full candidate regression pending. |
| E05 | PARTIAL — durable reopen and same-runtime failed-persistence cases added; candidate CI pending. |
| E06 | CONFIRMED — actual uncertain directory sync and repeated failed acknowledgement, existing definite-failure cases retained. |
| E07–E09 | IMPLEMENTED / candidate verification pending — late prefix correction, exact-revision ACK and duplicate receipt tests; existing bounded cleanup and lifecycle. |
| E10–E12 | NO CHANGE to production; representative added cases pending; no claim of exhaustive live/cancel/recovery interleavings. |
| E13 | PASS at intermediate SHA — Controller own publication and preflight; candidate regression pending. |
| E14 | NO CHANGE to fence lifetime; new runtime scenario pending, permanent Store loss/process loss limitation remains. |
| E15 | No new guidance, scope or coordination contracts in production diff; full candidate regression pending. |
| E16 | PARTIAL — intermediate matched comparison/resource evidence above; final candidate checks pending. |
| E17 | OPEN until all five workflows succeed on exact final HEAD. |
| E18 | Documented to this checkpoint; final evidence and remaining gaps must match actual CI, not inherited PASS. |

A235–A254 and earlier R2 dispositions remain scoped to their recorded evidence. F06 same-Operation lookup barrier and C34R1-E07 reference existence limitation remain open. No new native runs; earlier reported N34 observations and prior native obligations unchanged. Local Git checkout was blocked by DNS and local Node was not the project's Node24; verification uses existing GitHub Actions. No PR, merge or release authorization.


## 15. C34-R3 — Knowledge Usability & Native Presentation Integrity

Baseline `fd2f982c654aa193e3f29778ec82b54d09fbd23e`, existing C34 branch. Scope R3.0–R3.8, A235–A254 and C34R3-E01–E30. Baseline five workflows SUCCESS, 1227 root tests and 16 Linux PTY. No merge, PR or release authorization.

The supplied native reviews report independent publication in explicit controls, but no voluntary publication in natural cloud scenarios. The local-small run reported 9 Invocations, 8 rejected proposals (4 duplicate Finding identities), 5 successful publications, 57m33s and approximately 215605 generated tokens. These motivate usability changes, not a frequency KPI. Actual OpenCode version, tool representation and review-guard cause are not established by the available material. No approval policy is changed; see NATIVE_ACCEPTANCE.

| Item | Disposition and evidence |
| --- | --- |
| R3.1–R3.2 | Implemented at guidance checkpoint `47c35b445205` and diagnostic checkpoint `e803c8d9b073`. Findings are reusable working knowledge; new notes can be preserved during work or with ordinary results. Saved notes survive independently of citation. Canonical example note-1 → finding:note-1. Duplicate ID diagnostics remain generic and retain authoritative rejection and exact retry. No automatic rewriting. |
| R3.3 | Truthful publication mutation annotations: readOnlyHint false, destructiveHint false, openWorldHint false, no idempotentHint (exact retry is scoped). Actual review guard remains UNVERIFIED; no native permission bypass. |
| R3.4 | Existing committedDiagnostic → scoped execution → ACP/CLI path retained. Added subprocess tests with Controller and Worker publication barriers, exact retry, rejected identity, inline/notices/unsupported negotiation, history and CLI modes. Candidate verification pending; no new event bus. |
| R3.5 | Native thought/tool activity is separate from pending proposal and raw result text. Actual SDK fixture publishes and replaces after submission; no unconditional agent_message_chunk forwarding. The user's observed silent periods remain UNVERIFIED. |
| R3.6 | No OpenCode-specific prompt/runtime changes. Exact model/provider wire discovery, JavaScript runtime and review-policy diagnostics require native environment. |
| F07 | CONFIRMED: actual ACP text and MCP held session.close plus deterministic deadline reproduced waiting instead of finished at `d2f9dc17782c`, [provider RED](https://github.com/apathoid/role-orchestrator/actions/runs/49125650802/job/151116744342). Candidate fix `2acb832eeab6` delivers only fully materialized completed result before owned cleanup; existing close holds detachment; `e7f743dbdec8` retains technical cleanup evidence without reopening result admission. Full regression required. |
| F08 | CONFIRMED at traversal seam, [RED](https://github.com/apathoid/role-orchestrator/actions/runs/49124840690/job/151114171845), `05d957a88ee2`. Fix `4535a2888779` checks the consumer stop signal across awaited predecessors and before dispatch, preserving independently authorized tasks. Expanded actual Coordinator historical predecessor/withdrawal test passes in intermediate integration (sole failure unrelated old diagnostic expectation). |
| F09 | CONFIRMED in same RED run: rejected shared snapshot load returns missing even after authority revocation. Fix `aedfa784a805`: recheck scope on rejected snapshot and artifact read/presence/range; existing payload vs missing, denied/closed reasons. Expanded tests pass in intermediate integration; no new ACL or metadata disclosure. |
| F10 | DESIGN LIMITATION / NO CHANGE: real LocalStateStore test interrupts eight distinct 1024-byte captures after blob write before observation registration; eight blobs / 8192 bytes remain after close/reopen and retention maintenance at zero maxBytes. Existing retention selects published attributable blobs, not every unbound blob. Do not remove live/late/uncertain capture solely by reference absence. No broad total-disk guarantee or GC introduced. |

### Acceptance dispositions (candidate, not final PASS)

| Criteria | Disposition |
| --- | --- |
| E01 | F07–F09 reproduced at their stated boundaries; F10 measured; real-client causes and native OpenCode metadata unavailable. |
| E02–E06 | Guidance implemented; ordinary result and during-work affordances, no usage or citation requirement. |
| E07–E10 | Generic diagnostic, example and correction tests; no new identity, persistence, preflight or admission semantics. |
| E11 | UNVERIFIED native review-guard cause. |
| E12–E13 | Truthful annotations, alias test, no permission-policy changes; native effect UNVERIFIED. |
| E14–E18 | ACP/CLI live and replay candidate tests; previous ACK/uncertain controls retained. Attached CLI and subsequent uncertain live-presentation acknowledgement not independently covered by the new subprocess scenarios. |
| E19–E20 | SDK post-proposal activity test; native text boundary unchanged; candidate verification pending. Full A01–A15 cross-product not established. |
| E21–E22 | Exact OpenCode environment UNVERIFIED; no artificial native tool runtime. |
| E23 | F07 reproduced, corrected candidate; exact-head regression required. |
| E24–E25 | Intermediate representative GREEN for F08/F09; exact-head regression required. |
| E26 | Measured F10, NO CHANGE to retention architecture. |
| E27–E29 | OPEN pending exact final CI and comparative checks. Existing prior RED/GREEN controls not waived. |
| E30 | User-reported evidence and retest procedure recorded; final native model/provider/client verification OPEN. |

C34R1-E07 and F06 remain OPEN. Historical Assessment deduplication remains NO CHANGE. No separate knowledge lifecycle, scheduler, Store, permission or presentation system. The implementation uses GitHub API and existing Node24/Nix CI; local checkout unavailable due to DNS. No inference-quality or native overhead claim from synthetic fixtures.


### R3 verified engineering checkpoint

At `42209ed488ca564150538788941d810e179e22c3`, [Static](https://github.com/apathoid/role-orchestrator/actions/runs/49126562574), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49126562564), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49126562530) and [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49126562570) succeeded. [Integration](https://github.com/apathoid/role-orchestrator/actions/runs/49126562551/job/151119639503) 1057/1057 PASS, no skips/cancellations; foundation/Core, acceptance and Linux PTY jobs passed. [Provider contracts](https://github.com/apathoid/role-orchestrator/actions/runs/49126562551/job/151119639561) 142/143 PASS: both new F07 text/MCP held-cleanup cases passed, as did the earlier cleanup-retained slot controls. Sole failure C13 compared one complete observation array to a still-cleaning call; `6051558ffbecaf30731ca06681d40477db6cc7d5` changes the test to await both existing close acknowledgements before the original exact comparisons. No observation assertion removed. Final documentation-inclusive exact SHA CI remains mandatory.

Representative R3 engineering GREEN at 42209ed488ca: F07 result delivery, F08 actual withdrawal/provider calls, F09 failed I/O and scope, F10 measurement, live ACP Controller/Worker publications (inline/negotiated notices/unsupported fallback), history replay and CLI compact/detailed/debug, identity retry/rejection, SDK activity after proposal submission/replacement. R3.4 attached CLI and uncertain-then-acknowledged live notification cross-product, native OpenCode behavior and exhaustive cancellation/cleanup interleavings remain open.

Two matched rounds ([controller-context job](https://github.com/apathoid/role-orchestrator/actions/runs/49126562570/job/151119663338)):

| Metric | R2.1 baseline | R3 checkpoint |
| --- | ---: | ---: |
| Direct rendered prompt bytes | 15336 | 15541 |
| 12 ordinary turns, last prompt bytes | 35032 | 35237 |
| Ordinary Invocations / commits / writes | 12 / 72 / 72 | 12 / 72 / 72 |
| Ordinary snapshot reads / loaded event accesses | 174 / 6946 | 174 / 6946 |
| Ordinary snapshot written/read bytes | 2354366 / 5545699 | 2354366 / 5545699 |
| Publication scenario Invocations / commits / writes | 12 / 96 / 96 | 12 / 96 / 96 |
| Publication scenario snapshot reads / loaded event accesses | 234 / 18236 | 234 / 18236 |
| Publication scenario written/read bytes | 3631407 / 8682122 | 3631407 / 8682122 |
| Observation bodies, both 12-turn workloads | 24 | 24 |
| MCP discovery pages / wire bytes | 2 / 184402 | 2 / 184535 |
| Publication description bytes | 537 | 620 |
| MCP schema bytes | 184296 | 184429 |
| Single/batch retrieval reads | 20 / 20 | 20 / 20 |
| Single/batch calls | 20 / 1 | 20 / 1 |

The +205 bytes per Controller prompt (1.34% direct) and +133 discovery bytes (0.072%) are the measured guidance/annotation overhead. No additional mandatory calls, commits or context body duplication in these matched workloads. No isolated peak heap, real model latency, token-efficiency or whole-system performance claim. Prior comparative RED controls retained; normalization uses the matching historical renderer because a mixed-version renderer duplicated the old Decision contract.

E02–E10, E12–E13, E14–E17, E23–E26 and E28 have representative engineering evidence at the checkpoint; E18–E20 remain partial across all requested native/attached/uncertain cases; E11/E21/native retest remain UNVERIFIED. E27/E29 exact final regression/CI remain OPEN until verified. E30 documentation updated; real-model conclusions remain open.


### R3 final engineering evidence

Exact R3 HEAD `0c54bc90c42e8866e4592952ac93006632913628`: all five workflows SUCCESS ([Static](https://github.com/apathoid/role-orchestrator/actions/runs/49126927973), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49126927985), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49126928001), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49126928032), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49126927971)). Root 1249/1249: foundation 14, Core 31, provider contracts 143, integration 1057, acceptance 4; Linux PTY 16/16, no skipped/failed/cancelled tests. The earlier C13 fixture correction is verified. Native and partially covered delivery/cleanup scenarios listed above remain open; no retrospective native PASS.

## 16. C34-R4 — Model-facing Knowledge Practices & Guided Adoption

Scope R4.0–R4.6; preserve A235–A254 and earlier obligations. Existing branch `feature/knowledge-accessibility`; no PR, merge or release authorization. Control A is exact R3 HEAD `0c54bc90c42e8866e4592952ac93006632913628` with the above verified CI. Candidate B guidance checkpoint `e0429b8fc4bdc12c03399351fb8b664104198144` replaces only existing common Finding guidance and negotiated MCP descriptions. No runtime configuration switch. Candidate C (more explicit recommendation to publish while substantial work remains) is deferred unless B evidence and discovery audit justify it. Neither B nor C is selected as final without native evidence.

Reported prior natural cloud tasks: 38 Findings, zero voluntary independent publications. Reported recent Engee frontend runs: Qwen 4 High 0 initial/4 continuation notes, zero supports and supersedes; Sol 6.2 High 6 initial/4 continuation notes, four continuation notes with 9 supports and 4 supersedes; zero independent publications in both. These are reported historical evidence, not matched A/B runs. H01 final-report mental model and H02 insufficient practical recommendations are the primary hypotheses; H03 extra tool cost, H04 effort to find recorded refs, H05 sufficient native context and H06 native discovery remain alternatives. No extra infrastructure for unconfirmed hypotheses.

### Implementation and engineering protocol

- R4.0: common instructions originate in controller-context, shared with Worker via existing handoff and worker request hash. ACP and Codex render the same literal instructions with negotiated retrievalDetail; text fallback has no MCP promise and Controller can use existing nextController.contextRequest. Decision/ControllerIntent contracts and schemas remain unchanged.
- R4.1/R4.2: B recommends working notes throughout the task, focused discoveries, recorded supports distinct from source file citations, uncertainties and revision with supersedes. Publication while research continues and ordinary-result notes remain equivalent knowledge semantics. Selection, timing and sufficiency belong to the model. Known refs do not require discovery or fetching; select records when their contents are needed, batch when several are useful. No mandatory note cadence, list/fetch/publish sequence or additional admission validation. No shape example added without evidence of need.
- R4.3: audit actual bridge aliases, discovery pages, scopes and rendered Controller/Worker ACP and Codex paths, including fallback. Existing native SDK/CLI and Worker hash regressions retained. Native OpenCode tool representation, discovery overhead, review guard and underlying model settings require actual native diagnostics; no provider-specific instruction or native ref injection.
- R4.4/R4.5: follow [native acceptance protocol](NATIVE_ACCEPTANCE.md#c34-r4-controlled-guidance-experiment). Match prompts, model/version/provider/effort/settings, project revision and initial Operation history. Compare practical note quality, intermediate timing/continued research, evidence reuse, supersedes, final task quality and costs (tool calls, rejected proposals, Invocations, tokens, approvals, elapsed time). Neither note count nor publication count is a usage KPI. Select the least forceful compact effective version; keep A if B adds cost without value, consider C only if justified; conflicting evidence remains inconclusive.
- R4.6: compare exact R3 and current candidate using existing comparative script, ordinary/published 12-turn Store counts, discovery wire/schema/pages and actual Controller/Worker rendered prompt variants. Keep all earlier regression assertions. Engineering tests do not establish native behavior. No production changes to schema, admission, ProviderPort, persistence, scheduler, permissions, native presentation, context selection or hash computation.

| Criterion | Candidate disposition before exact-head CI |
| --- | --- |
| C34R4-E01 | Exact baseline verified; guidance and delivery code audited. |
| E02–E03 | Recommended practices permitted in architecture; model retains ownership. |
| E04–E11 | Candidate B implemented: working notes, recommendation, both preservation paths, evidence/retrieval, focused revision, no quota or required schedule. |
| E12–E13 | Common Controller/Worker literal guidance; negotiated alias and fallback regression controls, candidate CI required. |
| E14 | Engineering discovery paths inspected; actual OpenCode discovery/representation UNVERIFIED. |
| E15–E17 | Existing schema, provenance, scope, receipts and ordinary no-Finding paths retained; candidate regression required. |
| E18 | A exact baseline, separate B checkpoint, no runtime experiment system. |
| E19 | Native quality/cost evaluation prepared; actual matched runs UNVERIFIED. |
| E20 | Short ordinary-path native control prepared, not executed. |
| E21 | Only production description changes; no new runtime mechanism. |
| E22 | OPEN — B experimental, no final selection and no C without evidence. |
| E23 | Matched comparison extended; candidate results pending. |
| E24 | Exact candidate SHA all five workflows required; final selection later requires its own CI. |
| E25 | Protocol and reported historical evidence documented; native outcome UNVERIFIED. |

F06, C34R1-E07, F10 limitation and R3 late cleanup/uncertain publication presentation/attached CLI coverage remain as recorded. R4 is not their corrective scope.


### R4 candidate B engineering evidence

Checkpoint `8ebb6de7717d413751146e7c319d9f71cca4b346`: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/49149703571), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49149703523), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49149703546), and [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49149703631) SUCCESS; [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49149703570) was pending without assigned jobs at evidence capture. Do not infer completion. Root 1250/1250 (14 foundation, 31 Core, 143 provider contracts, 1058 integration, 4 acceptance); Linux PTY 16/16. One additional actual Controller/Worker Invocation/bridge/renderer test verifies aliases, supported delivery and fallback, literal role/skill/constraints, ordinary Worker Finding and completion without publication or required citation. Existing native SDK/CLI and request hash regression tests retained.

Two matched ordinary/publication workload rounds and actual admitted Controller/Worker renderer fixtures: [controller-context job](https://github.com/apathoid/role-orchestrator/actions/runs/49149703546/job/151193539086), logs C34R4_DELIVERY, C34R4_PROMPT_DELTA, C34R1_LIFECYCLE and C34R1_RETRIEVAL.

| Metric | A (R3) | B (R4) |
| --- | ---: | ---: |
| Common Finding guidance bytes | 774 | 1036 |
| Direct Controller prompt bytes | 15541 | 15803 |
| Last prompt, 12 ordinary turns | 35237 | 35499 |
| ACP legacy Controller text fallback | 15821 | 16083 |
| ACP legacy Controller text with knowledge MCP | 16149 | 16654 |
| ACP ControllerIntent text fallback | 15314 | 15576 |
| ACP ControllerIntent text with knowledge MCP | 15642 | 16147 |
| ACP ControllerIntent MCP | 16553 | 17058 |
| ACP Worker text fallback | 1262 | 1524 |
| ACP Worker with knowledge MCP | 1832 | 2337 |
| Codex legacy Controller text fallback | 15838 | 16100 |
| Codex legacy Controller text with knowledge MCP | 16166 | 16671 |
| Codex ControllerIntent text fallback | 15331 | 15593 |
| Codex ControllerIntent text with knowledge MCP | 15659 | 16164 |
| Codex Worker text fallback | 1279 | 1541 |
| Codex Worker with knowledge MCP | 1849 | 2354 |
| Publication description bytes | 620 | 691 |
| Original discovery wire/schema bytes | 184535 / 184429 | 184606 / 184500 |
| Original discovery pages | 2 | 2 |
| Collision fixture knowledge-only pages/wire/schema bytes | 4 / 9464 / 9233 | 4 / 9535 / 9304 |
| Collision fixture ACP Intent MCP pages/wire/schema bytes | 5 / 12680 / 12386 | 5 / 12751 / 12457 |
| Ordinary 12-turn Invocations/commits/writes/reads | 12 / 72 / 72 / 174 | 12 / 72 / 72 / 174 |
| Ordinary snapshot written/read bytes | 2354366 / 5545699 | 2354366 / 5545699 |
| Publication Invocations/commits/writes/reads | 12 / 96 / 96 / 234 | 12 / 96 / 96 / 234 |
| Publication snapshot written/read bytes | 3631407 / 8682122 | 3631407 / 8682122 |
| Durable observations, both 12-turn workloads | 24 | 24 |
| Single/batch retrieval reads, calls, wire bytes | 20/20, 20/1, 4253/2927 | 20/20, 20/1, 4253/2927 |

The common recommendation adds 262 bytes, and available-interface descriptions add 243 more in these actual rendered fixtures. Direct Controller increase 1.69%; short Worker MCP prompt increase 27.57%, fallback 20.76%. This is a material relative increase for a short Worker request, not a proven efficiency improvement. B is retained for the controlled experiment because the additional text explains evidence distinction, focused notes, revision and selective retrieval; acceptance depends on useful native behavior versus cost. No new required structural work, schema/annotation changes or selected context changes. Codex uses text result delivery with or without a knowledge bridge, not ACP Intent MCP. No isolated peak memory or native token-efficiency claim.

E01–E13 and E15–E18/E21 have representative engineering evidence; E14 native discovery, E19 native utility, E20 actual short native control, E22 final selection remain open. E23 matched comparative PASS. E24 is not complete until all five workflows succeed on the exact candidate SHA; any later documentation-inclusive HEAD and final selected version require their own verification. E25 documented to this evidence checkpoint. No final selection or changelog claim of adopted practice before native results.


### R4 final engineering verification and adoption

Exact R4 candidate `fce55b25a95c919823a6f8a404e0df045cebe998` verified all five workflows SUCCESS: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/49150142545), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/49150142624), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/49150142533), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/49150142596), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/49150142511). Root 1250/1250, Linux PTY 16/16. R5 adopts B based on the reported native observations below; R4 experimental selection is superseded, not the historical comparison evidence.

## 17. C34-R5 — Final Consolidation & Control Tool Metadata

Existing branch `feature/knowledge-accessibility`; exact R5 baseline `fce55b25a95c919823a6f8a404e0df045cebe998`, all five baseline workflows SUCCESS, 106 commits ahead of master at the baseline, 0 behind. Scope R5.0–R5.4, C34R5-E01–E26. No PR, merge or release authorization. No new cluster implementation.

| Scope | Implementation |
| --- | --- |
| R5.0 | Verify baseline and classify remaining obligations against A235–A254 and R1–R4. |
| R5.1 | Correct the optional metadata of the existing negotiated control alias. No proposal/admission/lifecycle or native policy change. |
| R5.2 | Adopt R4 B unchanged; no C or additional model-facing guidance. |
| R5.3 | Target attached CLI, uncertain/acknowledged publication, identity, late cleanup, continued native events and unsupported presentation using existing tests/fixtures. |
| R5.4 | Consolidate documentation/acceptance, verify comparative/regression/resource/distribution and exact-SHA CI. |

The approved control hints are readOnlyHint false, destructiveHint false, openWorldHint false, no idempotentHint. The immediate effect is registration in the Invocation's proposal registry, not execution of Actions. Add hints after the original page and existing read hints fit, and omit only new hints when insufficient room. Preserve external metadata and every alias, schema, page/cursor and availability boundary. Native policy, Guardian decisions and approval remain with the provider. See [Extensions](../EXTENSIONS.md#controller-control-tool-discovery-metadata-c34-r5).

**Reported native evidence (review/acceptance, not new executor runs):** cloud models voluntarily published useful intermediate notes with supporting refs and continued research after publication; five recent Controller Invocations completed, zero additional correction Invocations, no forced delegation or unnecessary short-task Finding use observed. Adopt B unchanged. Prior +262 direct Controller and +505 short Worker MCP bytes remain measured cost; structural I/O unchanged. Neither universal benefit nor completed controlled A/B matrix, native token savings or equal local-model efficacy is established. Candidate C not justified. The [native record and N34R5-01](NATIVE_ACCEPTANCE.md#c34-r5-targeted-control-metadata-acceptance) preserve separate readiness.

**Targeted verification:** existing actual R2 Store fault/retry test previously confirmed own historical visibility without a live committed notice for the earlier uncertain record. R5 uses existing invocation-local acknowledgedEvents and the original journal identity: emit the missing committed presentation on actual own ACK only, while excluding the new event already presented by transition. No new lifecycle, state store, record, retries, scope refresh or mandatory calls. Extended test drives real Store and actual execution stream through CLI and ACP inline/notice projections, verifies no false notice, no duplicate, same original identity/position. Matched R4 baseline reproduction and R5 verification use the existing comparative script. Attached CLI test uses real subprocesses and existing owner control socket; ACP unsupported presentation test inspects durable notes after close; real ACP native fixture checks control discovery, continuation after proposal and publication, replacement and end_turn. Existing blocked group signal case checks exact final Assessment and immutable journal prefix through late cleanup. Existing F07–F09 fixes unchanged. Results require CI; no claim of exhaustive delivery or all interleavings.

**Remaining obligations:** F06 same-Operation optional provider lookup barrier OPEN/DEFERRED (independent Operations progress; existing reproducer retained). C34R1-E07 residual reference existence disclosure OPEN; no new access or protected payload path in R5. F10 unbound ordinary artifact retention DESIGN LIMITATION / NO CHANGE, no automatic garbage collection or total disk bound. A237 Assessment deduplication NO CHANGE; reported real prompt has 25 matching Decision/Assessment pairs, 106165 B of matching bodies (~30% of last prompt), not guaranteed net saving. A236 measures the issue, not permission to change A237. Real native OpenCode discovery, native silent intervals, all previously unexecuted N34/N34R4 and earlier acceptance remain UNVERIFIED. No new permission, isolation or scheduling mechanism.

**Deferred work, no assigned cluster or implementation scope:** investigate provenance-safe historical Assessment deduplication; continuity after provider disconnect using existing durable context and native resume; local-model ControllerIntent usability/correction cost; easier supporting ref discovery through existing native correlation; long-running session context and attachment delivery efficiency. These are separate investigations, not R5 gates.

### R5 verification traceability

| ID | Criterion and current disposition |
| --- | --- |
| C34R5-E01 | Exact baseline and initial CI verified. |
| E02–E04 | Exact control hints, not read-only, no idempotentHint; regression required. |
| E05–E08 | Actual owned alias, unchanged external metadata, bounded pagination and original read hints; regression/comparison required. |
| E09 | Controller-only existing capability boundaries; regression required. |
| E10–E12 | Registration/replacement, native continuation/finality and admission/authority/permissions preserved; existing and expanded regressions required. |
| E13 | No Guardian bypass or policy change. |
| E14 | Exact allowed metadata delta in matched comparison; preserve other contracts. |
| E15–E16 | B adopted unchanged; no C, new guidance, mandatory practice or runtime experiment. |
| E17 | Targeted R3 verification extended; exact CI required. |
| E18 | F06/F10/C34R1-E07 disposition retained. |
| E19 | Presentation/durable knowledge representative checks; CI required, native gaps separate. |
| E20 | Historical comparative and regression assertions retained. |
| E21–E22 | A235–A254 semantics retained; documentation consolidated with evidence/readiness. |
| E23 | Subsequent work recorded separately. |
| E24 | Exact final SHA all five workflows required. |
| E25 | N34R5-01 targeted native metadata procedure prepared; actual run UNVERIFIED. |
| E26 | Assess confirmed new blockers using actual regression and review evidence, not assumed completion. |

R5 comparative expectation: unchanged rendered Controller/Worker prompt bytes, schemas, external/builtin names and annotations except exact control alias metadata, exact page membership/cursors, context, invocation/Store/observation counts and bytes. Use exact R4 baseline and retain earlier historical comparisons. Native review and latency improvement remain unverified. Final CI required on documentation-inclusive HEAD. The executor does not merge or release.


### R5 measured engineering evidence

Checkpoint `e5212f9b6969d07a4bb4ce719f81eae0f202cf12`: [controller-context comparison](https://github.com/apathoid/role-orchestrator/actions/runs/49358779514/job/151899889991) SUCCESS, [integration](https://github.com/apathoid/role-orchestrator/actions/runs/49358779505/job/151899908717) 1060/1060 PASS (no skipped, failed or cancelled), Static, Resource and Distribution SUCCESS. Provider contracts failed the newly extended late cleanup prefix assertion: memory versus decoded durable optional-field representation, not a lost record; corrected at `e91340fbc074` to compare two actually loaded durable prefixes. Fresh same-Invocation successor ACK notice assertions extended at `b438f703633d`. Exact final verification remains required.

Matched exact R4/R5 controller-context fixture (two rounds), historical comparisons retained:

| Metric | R4 | R5 |
| --- | ---: | ---: |
| Direct Controller prompt bytes | 15803 | 15803 |
| Last of 12 ordinary prompts | 35499 | 35499 |
| ACP ControllerIntent MCP prompt | 17058 | 17058 |
| ACP Worker MCP prompt | 2337 | 2337 |
| ACP Worker text fallback prompt | 1524 | 1524 |
| Codex ControllerIntent text with knowledge MCP | 16164 | 16164 |
| Codex Worker MCP prompt | 2354 | 2354 |
| Publication description bytes | 691 | 691 |
| Collision fixture ACP Intent MCP discovery pages | 5 | 5 |
| Collision fixture ACP Intent MCP wire/schema bytes | 12751 / 12457 | 12834 / 12540 |
| Collision fixture knowledge-only pages/wire/schema | 4 / 9535 / 9304 | 4 / 9535 / 9304 |
| Original knowledge discovery pages/wire/schema | 2 / 184606 / 184500 | 2 / 184606 / 184500 |
| Ordinary Invocations/commits/writes/reads | 12 / 72 / 72 / 174 | 12 / 72 / 72 / 174 |
| Ordinary snapshot written/read bytes | 2354366 / 5545699 | 2354366 / 5545699 |
| Publication Invocations/commits/writes/reads | 12 / 96 / 96 / 234 | 12 / 96 / 96 / 234 |
| Publication snapshot written/read bytes | 3631407 / 8682122 | 3631407 / 8682122 |
| Durable observations, both workloads | 24 | 24 |
| Single/batch calls, reads and wire bytes | 20/1, 20/20, 4253/2927 | 20/1, 20/20, 4253/2927 |

Exactly +83 bytes for control hints when present; no change in other tool contracts, page membership/cursors, context, prompt bytes or structural I/O. Logs `C34R5_METADATA_DELTA`, `C34R5_ACK_RED`, `C34R5_ACK_GREEN` prove the permitted metadata difference and targeted presentation RED on actual R4 source, GREEN on R5. The tested ACK path is explicit own acknowledgement, not automatic broadcast or recovery of all missed notices. No native Guardian efficacy, latency or peak heap claim.

All previous engineering/native limitations remain as stated. After final documentation-inclusive CI, report exact SHA and actual five workflow results separately; do not infer them from this checkpoint.
