<a name="модельное-исполнение"></a>
# Model execution

## Controller strategy and evidence

<a name="контекст-controller"></a>
### Controller context

The Controller receives the literal request, available attachments, current user constraints, available catalog of profiles/roles/tools/skills, remaining resources, recent results and history references. Instructions explain that it may answer directly, delegate only when useful, independently inspect relevant properties of the environment, treat previous conclusions as potentially stale, and change strategy in light of new information.

The Host does not demand a mandatory `investigate/review/change` classification. Such words may appear in tasks and instructions. Complexity is a model judgment for allocating resources, not a mandatory numeric field or workflow selector.

<a name="адаптивный-reasoning-effort-реализовано-в-host-и-adapters"></a>
### Adaptive reasoning effort (implemented in Host and adapters)

The [selection and continuation contract](REASONING_EFFORT.md) adds specialist profile + unified level selection and one-time selection of the Controller's next effort. The Controller may make another independent turn with existing data, without delegation or a mandatory external event. This is an explicit model decision in the same loop, not automatic polling.

The Host imposes no special restrictions on alternating levels; ordinary resources, cancellation and recovery remain applicable. Unsupported effort for the Controller's own next invocation is shown to the user without silently changing the level. Lack of provider confirmation does not mean lack of support. Contracts and simulated integrations are implemented and checked in CI; native verification of independent behavior of specific models and Zed remains UNVERIFIED.

<a name="c12r9--controller-после-многих-выполненных-поручений"></a>
### C12R.9 — Controller after many completed assignments

The Controller retains one ordinary cycle; the model may finish immediately, create independent Actions or select `nextController.continue` with an optional targeted `contextRequest`. The Host does not replay a Worker or create a separate `history-worker`. The original Operation journal retains all accepted records. C28 supersedes C12R.9's earlier default map delivery: the default context carries selected recorded model knowledge/results, current bounded technical facts and WorkMap discovery counts, not every historical row or intermediate native observation. Full derived WorkMap rows are constructed only for an explicitly requested page (`nextController.contextRequest.workCursor`, beginning at 0). The model may request original records via the existing scoped ContextPort, including without MCP on a chosen next invocation; no automatic retrieval or reporting is required. See [the current C28 delivery policy](CONTEXT_AND_RECOVERY.md#c28--model-owned-knowledge-exchange) and [technical boundary](CONTEXT_AND_RECOVERY.md#c28-r--technical-delivery-boundary-and-receipt-attribution). Delivered data does not authorize new effects. Provider-native facilities remain available independently of Catalog skills.

The optional history budget bounds Host composition, not the provider's context window or complete native prompt; mandatory user text and technical inputs have their existing independent delivery rules; absence of a complete result is made explicit rather than masked by a semantic Host summary. Recovery, cancellation, late results and uncertain effects preserve existing invariants.

### C18N — Choosing evidence in the current Controller turn

A Controller that has received provider-native observations can optionally inspect their canonical refs with the negotiated MCP `evidence_list` and retrieve exact saved values (or bounded byte ranges) with `evidence_fetch`. This is a view of what the adapter and Orchestrator accepted, not a Host verdict about whether a tool succeeded or a task is complete. The model decides whether retrieval, further native calls, a Worker, a direct answer or no citations are appropriate. `observationRefs: []` remains valid.

A `proposal_pending` receipt may include provisional `preflight` reference issues. Registration is invocation-local; only the selected declaration after trusted native completion can enter the canonical Decision v1 admission and durable journal, with the original attempt correlation. The advisory preflight is neither admission nor a veto. See [ControllerIntent](CONTRACTS.md#c18--controllerintent-transport-and-unchanged-canonical-decision-v1) and [receipt diagnostics](CONTRACTS.md#c22--optional-technical-diagnostic-and-receipt-information). It is not the final admission verdict or native turn completion. MCP `finalAssessment.answer` is the exact user-facing answer; repeating it in the native final message is unnecessary (ordinary text or empty is supported). Text Intent and legacy Decision still use a final JSON object. For a pending MCP proposal, the model may continue native tools, discoveries and corrections, including a same-lineage `replaces` using a **proposalRef issued by this invocation**. Results from older Controller invocations remain historical evidence, not valid current `replaces` references. Unrelated native tools, skills, scripts and subagents cannot be suppressed by the receipt.

C18N-R discovery supplies `resumeCursor` after **every** `evidence_list` page, including empty or exhausted snapshots. A later model-selected read from that cursor sees observations appended since the page was read; optional `nextCursor` only signals an already available next page. Oversized optional metadata is explicitly marked, and an unrepresentable entry may appear as an indexed unavailable gap rather than blocking later entries. This changes neither the historic context cursor nor the model's choice to skip discovery.

<a name="локальная-техническая-остановка-controller"></a>
### Local technical Controller stop

A failure of a specific Controller invocation stops further Controller calls until explicit continuation but does not cancel already accepted independent Workers. In `waiting`, only previously accepted authorized actions may run for a local cause, with valid dependencies, authority, cancellation and budgets. Global limits and waiting for a question do not permit new reservations. FIFO applies to technically ready reservation requests, not semantic strategy, and does not interrupt a running invocation. Resources are not released until confirmed detach.

## Execution scenarios

<a name="основные-сценарии"></a>
### Principal scenarios

<a name="прямой-ответ"></a>
### Direct answer

1. The request is persisted and the Controller invoked with context.
2. The model answers without delegation if it has enough information.
3. The Host persists and delivers the result to the client. No mandatory review or VCS discovery.

<a name="исследование-без-изменения-исходников"></a>
### Investigation without source changes

1. The model interprets a prohibition on repairs as a task constraint and passes it to a specialist if needed.
2. The executor uses available tools in its normal environment. It may discover that a necessary command writes temporary files; approval follows the applicable user/provider policy.
3. There is no automatic transition to a Host read-only sandbox. If the user requires a technical guarantee, its availability is determined from the actual native enforcement contract, not the role name.
4. The model relates its conclusion to actual observations and reports limitations.

<a name="работа-с-vcs"></a>
### Working with VCS

1. The user requests analysis of five commits or other history.
2. The model/executor determines which VCS and history are available and the meaning of the selected range.
3. If data is insufficient, it clarifies the range/context or reports the limitation. Orchestrator does not run `git init`, `status`, `rev-parse` or traverse `.git` before starting.
4. Identity of selected objects may be recorded as optional observation metadata. A checkout change does not automatically invalidate them.

<a name="изменение-с-проверкой"></a>
### Changes with verification

1. The model states its intent and uses the existing user/provider permissions; the Host does not require a second confirmation of already granted scope.
2. The executor changes files using its tools. It handles concurrent edits as part of normal work.
3. The model selects a check, specialist or further investigation. A check explicitly required by the user remains a visible requirement.
4. A test failure may lead to diagnosis, a fix or a partial result; the Host does not prescribe a Reviewer -> Fix route based on exit status.
5. The assessment separately records changes, observed checks, conclusions and uncertainties.

<a name="несколько-моделей"></a>
### Multiple models

1. The Controller chooses independent subtasks and suitable profiles and prepares handoffs.
2. The Coordinator launches available actions within concurrency/resources and specified dependencies.
3. With `next_completion`, it returns the first available result and the list of remaining pending actions. The model decides whether to wait, continue or cancel unnecessary work.
4. Disagreement between executors is context, not a majority vote. The Controller may request a discriminating check, narrow the hypothesis or retain uncertainty.
5. The next task may again require only one profile. Agent composition is not fixed.

<a name="изменившаяся-среда"></a>
### Changed environment

1. A user or script changes files, index, branch or project in the workspace.
2. This fact alone causes no Host transition.
3. If a tool reports a conflict, missing file or different context, the adapter delivers an observation. Optional `reportedContext` contains source-reported `location`, `version` or `reportedAt`. History preserves these details with receipt time and provenance. The record remains addressable by the Controller through the existing scope; automatic inline delivery follows C28, while a specialist receives model-selected context references.
4. The model chooses re-reading, a new approach, plan adjustment or clarification. Changes beyond authorized resources are governed by the available permission contract, not a same-repository check.

<a name="уточнение-и-ожидание-пользователя"></a>
### Clarification and waiting for the user

1. The Controller supplies a specific question and options where appropriate.
2. The waiting operation contains a questionId; active actions continue or are cancelled according to an explicit decision. The Host does not interrupt independent work by default.
3. A reply with the questionId is appended to the same history; the budget is retained. Duplicate delivery does not create another turn.

<a name="прерывание-и-resume"></a>
### Interruption and resume

1. Preserve known results and uncertain attempts; do not infer anything from the absence of a diff.
2. On addressed resume, load authoritative state under the existing scoped writer. If an applicable accepted final Assessment needs only local technical settlement, existing operation management authority suffices; do not resolve a new Controller configuration or obtain execution authority solely for settlement. When same-runtime Worker obligations remain, use the existing foreground and await their completion outside mutation serialization, then reread authoritative state. A retained late writer alone does not require execution; preserve its ownership until cleanup. Do not perform a VCS freshness check.
3. Restore missing technical cancellation records from the durable accepted Decision and settle orphan attempts without replaying external effects. Complete a proven local final before optional provider status lookup. For ordinary execution recovery, resolve current authorized configuration/context and retain actual negotiated lookup by attempt ID.
4. Unknown status remains explicit; the Controller chooses any necessary authorized continuation. Automatic replay of an unknown effectful invocation is prohibited. Do not finalize a newer accepted user input or a later Controller reservation with an older Assessment. A final plus wait policy is recovered as immediate completion only when the durable admission boundary establishes that all relevant admitted Actions were technically closed (terminal Attempt, durable withdrawal or technical rejection/cancellation) and all their reservations were terminal; otherwise retain model-owned continuation. Mere deferral or a receipt after admission does not establish closure at admission. Earlier finished generations do not automatically restore old work. Explicitly reselected historical Actions remain relevant, including unreserved work; historical terminal, withdrawn and rejected facts retain their meaning. Potentially live work across question continuation is not excluded.

## Native user controls and acceptance

### C24 — Native user controls

User selects Controller profile/settings before acceptance; no extra Controller turn is introduced. Collaboration remains native Controller-only, approval maps to Workers only where explicitly declared. Model still owns profile/role/reasoning choice for delegates, strategy, tools and contextRefs; historical attachments are not automatically fan-out to Workers. Ordinary text and profiles without templates retain existing admission and recovery lifecycle.

### Acceptance

The Controller assesses each material requirement as fulfilled, partial, unconfirmed or infeasible under available conditions. The Host validates references and shape, not semantic completeness. Technical transport completion is not user acceptance.

The literal request and user constraints, including explicitly requested verification, are available to the Controller on each turn. In the assessment the model specifies requirement ID, status, references and, when needed, a short `reason`. The Host checks authorship against the invocation profile, uniqueness of assessment identifiers and reference existence. On continuation, unresolved statuses from the latest assessment are delivered as model context with a reference to the complete record.

A check need not be repeated solely because evidence is old. But a claim that a check passed after a change requires corresponding observation and ordering. If unavailable, the model reports the lack of confirmation. Synthetic PASS or a mandatory number of reviewing agents must not fill that gap.

<a name="область-интеграционной-приёмки"></a>
### Integration acceptance scope

Public APIs, CLI and the external ACP host may run the same end-to-end synthetic scenario, including direct answer, delegation, tool refusal, cancellation and recovery. Such a PASS confirms Host/adapter lifecycle for that fixture; separate native tests must cover actual versions of two independent executors, Zed session/new/load/resume, permissions and work outside Git. Missing native access is UNVERIFIED, not replaced with fake tool logs.

### C34-R2 — Local waiting and retry recovery

Recover an applicable accepted clarification, or a missing technical wait established by the ordinary Controller stop receipt or existing invalid-decision threshold, using management authority before resolving an execution profile or optional status lookup. Preserve exact accepted question and available technical facts. Do not infer ordinary Controller failure from an orphan outcome; old unmarked reports may not establish that origin. New user continuation and other model-owned transitions retain existing authority and reservation contracts. Restoration of a missing technical wait is a local settlement, not execution recovery, even when execution configuration is available. Preserve eligible unsent Worker reservations; a subsequent explicitly authorized recovery may continue the admitted work with its existing identity. Never re-dispatch an orphaned sent Attempt merely to restore waiting.

A no_effect retry requires established terminal none and no contradictory confirmed effect report for that Attempt. Received confirmed reports awaiting journal acknowledgement also fence this retry within the current runtime, including after dispatch acknowledgement and before actual provider invocation. No retroactive cancellation of an already dispatched native effect is implied. Other retry bases and independent actions remain governed by their existing rules. The optional lookup barrier within an actively recovering Operation is retained; separate Operations and local accepted final/wait settlement need not await it. No provider concurrency guarantee is inferred from independence of objectives.

### Completed native result and cleanup (C34-R3)

ACP may deliver a fully materialized completed ProviderResult before its owned native session/process cleanup finishes. Trusted end_turn alone is not sufficient while proposal finalization is pending. The existing invocation deadline applies until result delivery; existing ProviderPort.close and bounded Application cleanup grace own detachment. A completed result is not proof of detachment. Only technical cleanup evidence may follow successful result delivery; native work and result admission remain closed. Cancelled dependency consumers stop their own traversal across awaited edges; independently admitted or already running predecessors retain their existing authority.

### C35-R1 — Closed generation recovery and dependencies

Explicit new input does not require optional status checks of historical cancelled generations. Local orphan settlement and current-generation recovery remain mandatory where applicable. Only explicit no_effect retry of an exact predecessor can request that predecessor's optional status enrichment; existing timeout, unknown-effect and retry permission rules remain. A permanently withdrawn unstarted prerequisite cannot satisfy after_terminal or after_model_acceptance. Reject its dependent component as unavailable_dependency; preserve unrelated valid admissions and actual historical terminal results. WorkMap retains first durable cancellation source and prior explicit dispositions.

## C35-R2 — Historical retrieval integrity and contract consolidation

No additional scoped retry mechanism: the existing R1 predecessor lookup uses the Worker Invocation deadline/abort and current authority, serializes its receipt at the original Attempt identity, and must pass the confirmed-effect fence before retry dispatch. Concurrent confirmed effects, Store commit refusal and revoked authority cannot be converted into a fresh execution grant by an older no-effect result. Local commit acknowledgement retry preserves the event ID, not another provider lookup. Closed-generation historical status remains optional for explicit continuation. See R2 deterministic verification in the [C35 plan](https://github.com/apathoid/role-orchestrator/blob/master/docs/roadmap/C35_CONTEXT_EFFICIENCY_CONTINUITY.md).
