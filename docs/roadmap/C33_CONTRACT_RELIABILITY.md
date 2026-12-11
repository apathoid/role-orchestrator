# C33 — Reliability & Contract Consistency

## 1. Assignment and baseline

Implement only independently established violations of existing Role Orchestrator contracts. Preserve the model's natural autonomy and native provider capabilities. Prefer fewer mechanisms and one authoritative interpretation of existing state, not a universal reliability layer.

- Repository: apathoid/role-orchestrator.
- Branch: `feature/contract-reliability`.
- Implementation baseline B: `1772c804c4e8cfc8c2157054b2b9c7f194ef1141` (actual post-C32 merge master, PR #16).
- Planning HEAD: the final planning commit on this branch before implementation; record its exact SHA at the first implementation checkpoint. Do not confuse it with B.
- Scope C33.0–C33.8; acceptance A218–A234 in the [sole matrix](../../tests/ACCEPTANCE_MATRIX.md).
- Baseline exact-SHA CI: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48571488886), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48571489162), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48571488890), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48571489001), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48571488986), all SUCCESS at planning audit. Historical C32 reference: 1098 root tests, 15 Linux PTY at de5fdc733ca5f21000549cc715e1bf068e3bd9be. Retrieve actual B job counts and exits rather than inheriting those counts.
- Prior C32 A217 remains PARTIAL / OPEN; C32.4 NO CHANGE. See [STATUS](STATUS.md).

### Scope and priorities

| Scope | Objective | Preliminary priority |
| --- | --- | --- |
| C33.0 | Independent contract and defect audit | Required |
| C33.1 | Durable cancellation recovery | P1 |
| C33.2 | Final Assessment preservation | P1/P2 |
| C33.3 | Worker technical context integrity | P2, P1 if demonstrated impact |
| C33.4 | Active correction presentation | P2 |
| C33.5 | ACP capability negotiation consistency | P2 |
| C33.6 | Context reference preflight accuracy | P2 |
| C33.7 | Regression and comparative verification | Required |
| C33.8 | Documentation and closure | Required |

Priorities are provisional, not verified production severity. Investigate C33.1 and C33.2 together; retain distinct responsibilities. Other corrections can be local. The executor owns order, strategy and delegation. No prescribed runtime workflow or extra agent roles.

## 2. Immutable boundaries and ownership

Read [AGENTS](../../AGENTS.md), [.agents/REASONING](../../.agents/REASONING.md), applicable [engineering guidance](../../.agents/engineering/README.md), [architecture](../ARCHITECTURE.md), [contracts](../CONTRACTS.md), [execution](../EXECUTION.md), [context and recovery](../CONTEXT_AND_RECOVERY.md), [providers](../PROVIDERS_AND_CONFIGURATION.md), [ACP](../ACP.md), [decisions](../DECISIONS.md), [STATUS](STATUS.md) and acceptance matrix. Historical C16/C18/C22/C24/C28/C30/C31/C32 plans are evidence, not alternative normative specifications.

| Owner | Responsibility |
| --- | --- |
| Core | Portable RO state, authority, resource and transition invariants; no SDK/process/OS knowledge |
| Application | Coordinate accepted Decisions, reservation/dispatch/recovery/finalization, projections and port binding |
| Provider adapters | Native negotiation, session/process ownership, transport, permission relay, actual cancellation/cleanup |
| Store adapter | Durable publication/CAS of RO-owned state; no interpretation of model strategy |
| Hosts | CLI/ACP client-facing transport, result and technical-fact presentation, request correlation |
| Composition | Runtime creation and shutdown; no second scheduler |
| Model | Task interpretation, tool/skill choice, strategy, relevance, Findings, delegation, wait, sufficiency and Assessment |

Model-first: Host cannot determine task relevance, significance of results, workflow or semantic completion. Provider-first (D27): expose native capabilities through the minimum bridge; do not inventory native tools, classify commands, emulate permissions, create native session replacements or guarantee external effects. Native tools, skills, scripts, project instructions, files, VCS and subagents remain independent of RO Catalog. No workspace discovery gate, read-only simulation, sandbox, Git dependency, source fingerprint or environment/OS classification. Use existing platform-neutral ports and lifecycle primitives; no new OS assumptions. Existing platform-specific integration tests do not establish universal OS support.

No extra cancellation registry, pending Assessment journal, global recovery lock, second scheduler, generic reliability layer, cross-Operation scan, automatic replay of unknown effects, mandatory retry/Controller turn, semantic Host summary, generic capability registry, second ContextPort or admission gate. Do not change arbitrary role/skill instructions or C32 guidance to increase usage. No new required capabilities inferred from user text/role/provider name. Do not change normative combinations of Decision fields implicitly. No mandatory Store migration or event rewrite. Do not rewrite model Assessment fields. No provider safety bypass.

Out of scope: intermediate Findings publication, new Worker publication interfaces, supports guidance/usage optimization, retrieval accessibility/efficiency and semantic deduplication, snapshot-write optimization, persistent native sessions, Worker lifecycle redesign within active Controller, universal provider repair or broad scheduler/Store refactor. Investigate separately (proposed C34) if evidence warrants. If a substantial public contract change is unavoidable, document the ambiguity and propose it separately; continue independent in-scope work.

## 3. C33.0 — Independent contract and defect audit

Inspect actual B and applicable contracts, code and tests. The native C32 reviews and planning static inspection provide hypotheses, not reproduced defects. For each C33.1–C33.6 record contract and owner, trigger/reachability, expected versus actual, root cause, impact, reproducer, minimal correction and regression risk. Use CONFIRMED (reproduced), NOT A DEFECT (contract satisfied), UNVERIFIED (insufficient evidence), OUT OF SCOPE (new contract needed). Separate production, fixture and documentation problems; prove valid runtime path or valid durable historical prefix, not invented invalid state. Compact evidence suffices for trivial cases; do not create an obligatory reporting workflow or inject engineering instructions into runtime. Reuse existing tests if adequate; a justified NO CHANGE is valid. For every confirmed defect establish RED on B, GREEN with equivalent assertions on candidate; retain failed evidence.

## 4. C33.1 — Durable cancellation recovery

### Evidence and contract

At B, [orchestrator.js:1932–1937](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/application/orchestrator.js#L1932-L1937) commits controller.responded before individual action.cancelled events and runtime aborts. [acceptedWorkerAllowed](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/core/operation.js#L143-L150) consults admissions and action.cancelled/rejected, not Decision.cancellations. Core attempt.reserved (active case) and attempt.dispatched also need examination. A valid crash gap can potentially allow recovered work whose authority was already withdrawn; reproduce before classifying.

An admitted cancellation intent withdraws authority for new dispatch of that Action, even when technical settlement is incomplete. Distinguish model cancellation accepted, no new dispatch, provider cancel requested/acknowledged where supported, terminal outcome, known/unknown effects and actual resource detach. These are meanings of existing facts, not six mandatory states or a new protocol. A request to cancel is not proof of physical termination. An unacknowledged Store write is not proof of absence or presence of a durable Decision.

### Implementation

Audit core operation.js (acceptedWorkerAllowed, applyEvent, reservation/dispatch, cancellation); application orchestrator.js (planRound, admitted/recoverableWorkers, runRecoveredWorkers, settleOrphans, recoverAttempts, reservationAvailability/reserve, dispatchWorker, invoke/open/actual ProviderPort.invoke, serialization); action-round.js and dependency graph; Store validation/replay/CAS; late outcome attribution and resource ownership. Consider C30 foreground vs attachment fences, shutdown, explicit management authority and independent runtimes. Map the real last RO-controlled handoff; ensure no new unauthorized invoke after accepted cancellation at that boundary, including awaits and actual dispatch call. Do not promise atomicity with provider external work. Already transferred work follows actual native contract.

Prefer A: interpret existing controller.responded Decision.cancellations as authoritative withdrawal along with existing technical cancellation records. Centralize the technical invariant only where justified; avoid duplicate scans per Action/Attempt. Option C: complete missing local action.cancelled transitions during ordinary addressed recovery if required for attribution, orphan settlement or diagnostics. Idempotent, no extra external call solely to reconstruct a fact. Option B: use existing atomic Store/reducer mechanism if simpler, only if compatible with old partial prefixes; atomic new writes alone do not repair old data. No registry. Do not invent provider acknowledgement or set effect none without evidence. Distinguish not_sent reserved Attempts from uncertain dispatched Attempts. Preserve authorized unrelated Actions, after_terminal vs after_model_acceptance, retry with fresh Action ID, and original provenance. Do not globally cancel or reauthorize work.

Before changing reducer validation, inspect historical snapshot validation/replay. New admission/dispatch enforcement must not retroactively reject historical events that were valid under previous behavior or erase historical unauthorized dispatch facts. Test old completed histories and old partial prefixes, including a dispatch previously allowed after cancellation intent. Preserve read compatibility without rewriting journals; separate replay/observation from permission for a new effect using existing mechanisms where feasible. Handle known failed commit vs lost acknowledgement using existing scoped confirmation semantics, never blind retry. Preserve resource ownership through actual detach and pending writes.

### Verification (T33-01–14, R33-T01/02/08)

| ID | Boundary and expected observation |
| --- | --- |
| T33-01 | Store failure after controller.responded before first cancellation; accepted withdrawal retained |
| T33-02 | Failure between several action.cancelled commits; all withdrawn Actions fenced |
| T33-03 | No reserved Attempt; no new reservation |
| T33-04 | Reserved Attempt; no invoke, correct dispatch certainty |
| T33-05 | Dispatched Attempt; no replay, retain uncertainty |
| T33-06 | Independent authorized peer continues |
| T33-07 | Late provider report preserves attribution/outcome contract |
| T33-08 | Repeated recovery after partial settlement is idempotent |
| T33-09 | Worker waiting for resource slot; no unauthorized dispatch |
| T33-10 | Cancellation during provider.open; fence actual invoke |
| T33-11 | Both dependency types preserve their distinct semantics |
| T33-12 | Repeated cancellation, no duplicate effects |
| T33-13 | Explicit retry using fresh Action ID retains contract |
| T33-14 | Concurrent independent Operation unaffected |
| R33-T01 | Real before-publication vs after-publication/lost-ACK failure; no guessed durable fact |
| R33-T02 | Historical replay (including old partial and fully recorded previously permitted histories), no migration or new unauthorized effects |
| R33-T08 | Long history/many Decisions and Actions, count scans and compare cost |

Use real Store/valid prefix, deterministic barriers, public resume path. Inspect actual ProviderPort open/invoke/cancel/close counts, events, reason/attribution, effects, resources and independent progress. Test the final controllable dispatch boundary rather than only recovery candidate filtering. Close only owned resources.

## 5. C33.2 — Final Assessment preservation

### Evidence and contract

At B, [orchestrator.js:1938–1975](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/application/orchestrator.js#L1938-L1975) finishes immediately when assessment and no live pending work; otherwise waits for cancelled task completions and can loop to another Controller reserve. [Core operation.finished](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/core/operation.js#L510-L513) requires all Attempts terminal. The model owns assessment; Host owns technical settlement. Reproduce loss of accepted result and unnecessary inference in the unequivocal cancellation-only completion case.

| Decision combination | Scope |
| --- | --- |
| finalAssessment without live work | Preserve existing direct completion |
| finalAssessment + cancellation of all remaining work, no waitPolicy | Preserve exact accepted Assessment after required settlement |
| finalAssessment + all_requested / next_completion | Audit current wait and handback semantics; no new interpretation if ambiguous |
| finalAssessment + cancellations + waitPolicy | No Host-defined precedence; preserve proven current behavior |
| finalAssessment + pending work without applicable wait/cancel | Preserve current admission rejection |
| explicit nextController without Assessment | Preserve model-owned continuation |
| finalAssessment + nextController; finalAssessment + additions/clarification | Preserve existing incompatible fields |

Do not impose a new restriction on finalAssessment + waitPolicy. The normative contract allows wait or cancellation, and waitPolicy selects delivery to the Controller. Decoder acceptance alone does not establish finalization precedence. Record ambiguity and limit mandatory production correction to unequivocal cases; separate proposal if change is needed.

### Implementation

Use the accepted controller.responded as source of exact canonical Assessment after normal evidence binding. At technical settlement boundary, re-read authoritative state and determine eligibility for existing operation.finished under current contract, before reserving another Controller. Reuse same interpretation during ordinary explicit recovery, not a new lifecycle manager, second pending Assessment journal or scheduler. Core governs technical transition; Application coordinates. Do not use empty runtime pending or pending.size as sole truth: durable admissions, reserved/dispatched Attempts, terminal outcomes, current authority and existing resource obligations matter. Do not re-launch withdrawn work. Existing resource budgets govern provider calls; purely local finalization cannot require extra inference allowance. Retain ownership until existing cleanup/detach obligations end; terminal receipt is not a guarantee of detach.

Distinguish five gaps: provider receipt but no admitted Decision; admitted Decision before cancellation; partial settlement; all terminal before operation.finished; durable finished before client response. Do not turn unadmitted provider text/outcome into Assessment. Preserve full accepted value and author, overall, requirements, evidence/finding refs, unresolved questions and exact answer. Scope recovery to the still-applicable accepted Decision; respect operation.continued/new accepted user input, subsequent authoritative model Decisions, operation.finished and whole-Operation cancellation; do not finalize new work from old response or change already recorded terminal outcomes. Preserve C16/C18 recovery, explicit continuation, C30 exact request redelivery and no implicit work on history load. Do not make read-only redelivery acquire writer/start provider. No new automatic recovery mode.

Do not classify outcomes as semantically material or use unknown effect as automatic reason for inference. Additional Controller calls only when already model-selected or required by a demonstrated existing contract. Keep technical facts separate from model assessment, including user-visible unknown effects via existing CLI/ACP result/diagnostic/notice mechanisms as applicable. Audit actual receiving path, not just Store. Preserve exact answer and stop reason. If current presentation cannot expose a required fact without a new public contract, document and propose a narrow change separately rather than hiding it, altering the answer or inventing a new UI. Do not claim universal physical stop or semantic success from terminal outcome.

### Verification

| ID | Scenario and invariant |
| --- | --- |
| T33-15 | Direct assessment, one Controller invocation |
| T33-16 | Final + cancellation of one active Worker, same accepted value |
| T33-17 | All remaining Workers cancelled, no additional inference |
| T33-18 | Concurrent Worker completion, no lost outcome/Assessment |
| T33-19 | Cancellation unknown outcome, no hidden uncertainty |
| T33-20 | Unconfirmed cleanup, ownership and diagnostics retained |
| T33-21 | Crash after accepted assessment before settlement, normal resume |
| T33-22 | Crash after terminal receipts before finished, exact result |
| T33-23 | Repeated recovery, no repeated finalization/inference |
| T33-24 | New accepted user continuation, old Assessment cannot finish new work |
| T33-25 | All allowed waitPolicy combinations, document proven behavior/ambiguity |
| T33-26 | Explicit nextController remains model-owned |
| T33-27 | Final with live uncancelled work and no wait remains invalid |
| T33-28 | Lost final response and exact request redelivery, no work replay |
| R33-T03 | Empty local pending with durable nonterminal Attempt; no premature finish |
| R33-T04 | Final accepted at last permitted invocation; no inference/extra quota required |
| R33-T05 | Unknown effect arrives after acceptance; visible technical fact, exact model answer |

Check concurrent actual Stop/shutdown/close, stale Stop, late reports, resource retention and existing request identity. Do not change cancellation source or classify unknown as completed merely to finalize.

## 6. C33.3 — Worker technical context integrity

At B, [coordinationFacts](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/application/controller-context.js#L41-L68) returns unresolvedAttempts, effectUncertainties and cancellations; [handoffContext](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/application/handoff.js#L137-L171) includes host:operation-state automatically only for first/third. Terminal failed + possible effect can be omitted. Verify normative mandatory handoff minimum and actual receiving Invocation.

Prefer adding the missing condition for effectUncertainties. Do not expand facts, add semantic filtering, guidance or mandatory investigation/revalidation/approval. Use existing priority over optional budgets and dedup for explicitly selected host:operation-state. Keep facts as host_observed, not model evidence. Do not expand scoped history access. Reuse existing dispatch-boundary context recomputation after provider.open; exact workerRequestHash must describe the same materialized context sent, not a stale copy. Confirm C33.1 withdrawal/provenance interpretation is consistent with technical facts. Measure added bytes for long histories; no separate optimization project.

T33-29 unresolved-only; 30 terminal unknown effect; 31 terminal possible effect; 32 cancellation-only; 33 all nonempty combinations; 34 all empty (no new automatic record); 35 explicit selection (one record); 36 tight optional budget (mandatory facts retained); 37 state changes during open (same hash/delivery); 38 unselected history remains inaccessible. Check actual Invocation and rendered Worker prompt; retain C32 guidance and request-hash regressions.

## 7. C33.4 — Active correction presentation

At B, [renderInvocationPrompt](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/adapters/invocation-prompt.js#L34-L36) recognizes host:decision-error only as final context record with host_observed source. ACP [provider.js:697–701](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/adapters/acp/provider.js#L697-L701) appends host:ordered-input and host:user-content-delivery. Application [orchestrator.js:1397–1406](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/application/orchestrator.js#L1397-L1406) can also append host:user-content-projection. Correction information may remain present but lose intended section. Fix shared positional fragility rather than only ACP ordering.

Establish origin, active Invocation identity, historical/duplicate possibilities, reserved-ref handling and trusted source provenance. Prefer extraction by existing guaranteed unique active identity, not arbitrary matching ref/text/source; if guarantee absent, pass explicit correction within existing internal delivery functions or preserve a documented boundary order if genuinely simpler across all producers. No public ProviderPort expansion solely for renderer. Preserve exact content and provenance, exactly once in dedicated section, history order and byte accounting; no historical/provider-authored imitation becomes active. Do not change correction counters/retry policy, arbitrary instructions or literal input, C32 author wire contracts.

T33-39 legacy; 40 ACP intent_text ordered input; 41 ACP intent_mcp attachments; 42 optional fallback delivery metadata; 43 CLI legacy/text; 44 no active correction; 45 historical/resolved correction; 46 provider lookalike; 47 literal role/skill instructions; 48 exact prompt component bytes. R33-T06 Application host:user-content-projection alone and with ACP metadata. Assert actual receiving SDK prompt/CLI stdin, preserve C32 V01–V10 and exact source attribution; structured ProviderPort path unaffected.

## 8. C33.5 — ACP capability negotiation consistency

B [provider.js:133–150](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/adapters/acp/provider.js#L133-L150) checks effective client FS/terminal and potential externalTools MCP; [581–588](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/adapters/acp/provider.js#L581-L588) uses configured toolBridge when HTTP MCP unavailable. Reproduce configured terminal handler + client no terminal/no FS + externalTools binding + MCP enabled + agent no HTTP MCP + explicitly required tools.bridge. Check whether workload prompt is sent despite unavailable bridge.

Respect normative tools.bridge scope (integration bridge, not provider-native tools). Distinguish configured prerequisites, invocation-specific availability, negotiated support and actual delivery; unknown before negotiation is not unsupported. Use existing per-invocation terminal/fs values and actual negotiated external-tools bridge; verify binding semantics (including empty or unavailable tools), and separately context.retrieval. Do not count ControllerIntent submit_decision or retrieval itself as external tools automatically. No universal registry or Core ACP branching. Do not add required capabilities or assume task semantics, permissions or successful future calls. Absent optional MCP must preserve prefer_mcp -> intent_text fallback, no refusal of ordinary native work. Explicit missing required capability gets existing specific reason before workload prompt when known. Preserve native permissions, resource cleanup, session configuration, actual negotiated scope.

| Effective client FS/terminal | External-tools binding | HTTP MCP | Required bridge | Expected (verify existing contract) |
| --- | --- | --- | --- | --- |
| Yes | No | No | Yes | Allowed through client |
| Yes | Yes | No | Yes | Allowed through client |
| No | Yes | Yes | Yes | Allowed through actual bridge |
| No | Yes | No | Yes | CAPABILITY_UNAVAILABLE |
| No | No | Yes | Yes | Unavailable absent other bridge |
| No | No | No | No | Ordinary invocation allowed |
| Configured only | No | No | Yes | Unavailable |
| Configured only | Yes | Yes | Yes | Allowed through actual bridge |

T33-49 terminal; 50 read FS only; 51 write FS only; 52 configured but client unavailable; 53 external MCP negotiated; 54 external MCP not negotiated; 55 effective client plus unavailable MCP; 56 original reproducer; 57 only RO ControllerIntent MCP; 58 only retrieval; 59 required retrieval no HTTP MCP; 60 optional fallback; 61 no MCP or requirement; 62 native permission semantics; 63 cleanup on refusal. R33-T07 ordinary provider-native tools work without RO bridge; no Catalog gate. Use real ACP SDK initialize/session.new/session.prompt fixture exchange, inspect advertised client capabilities, actual MCP servers/tools and calls, not just ReasonCode. Do not provoke safety bypass.

## 9. C33.6 — Context reference preflight accuracy

Native C32 scenario: host:user-skill:request-1 available by Controller fetch, preflight not_in_snapshot, Worker handoff complete, Worker fetch available. Static evidence: [controller-preflight.js](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/application/controller-preflight.js) checks evidenceRefs + attachments/live observations; [operationHistory](https://github.com/apathoid/role-orchestrator/blob/1772c804c4e8cfc8c2157054b2b9c7f194ef1141/src/application/controller-context.js#L70-L157) includes broader user skill metadata, Decisions and other records. Reproduce end-to-end before correcting.

Identity, evidence eligibility, context selection, read authority, payload availability and delivery/completeness are distinct properties, not six new subsystems. Inspect operationHistory, evidenceRefs, scopedEvidenceAliases, bindControllerPreflight, handoffContext, ContextPort.list/fetch, user skill metadata, attachments, generated records and current-scope disclosure. Do not make evidence-valid everything addressable or claim readable payload from an identity. A record may be readable by Controller yet not eligible as Finding support; Worker only receives model-selected records and mandatory technical facts per existing scope. Never grant or disclose cross-Operation authority. Native user skill metadata is a RO input record; do not read/validate installed skills or inventory environment.

Preferred solution order:
1. Reuse an existing cheap authoritative source of selectable identities if available, independently of evidence admission.
2. If snapshot knowledge is incomplete, refrain from false not_in_snapshot; use existing unchecked/unavailable advisory representation or omit unsupported availability claim within current schema. Retain useful verified evidence feedback; no false positive availability.
3. Only if demonstrated necessary, small invocation-local projection of identities from existing source, no payload copies; no brittle string-prefix exception list, global index, second ContextPort or full history materialization per proposal/ref.

Preserve registration -> replacement -> native completion -> final admission; preflight remains bounded, read-only, advisory, invocation-local and non-authoritative. Existing 512 reference/128 item checks yield unchecked, not execution quota. Preserve once-built historical index and monotonic live suffix processing, exact aliases/ambiguity, same-Decision Findings support and existing evidence validators. Do not add automatic retrieval, waits, freshness gates, admission veto or permissions. Distinguish snapshot fact from current availability after a new observation. Compare short/long history, one/many refs, repeated replacement, live growth; avoid repeated full passes, serialized bodies or fetch inside preflight.

T33-64 ordinary observation; 65 Finding; 66 same-Decision Finding; 67 user skill metadata; 68 attachment; 69 generated technical record under actual contract; 70 truly absent or honestly unchecked; 71 known ref unavailable payload; 72 unauthorized cross-Operation ref; 73 ambiguous native alias; 74 repeated replacements; 75 record becomes available after preflight; 76 context-only ref not eligible as Finding support; 77 long history and many refs. Reproduce Controller fetch -> advisory receipt -> actual Worker handoff -> Worker fetch. Include same-scope Decisions/Assessments/questions where currently selectable, explicit missing/ambiguous cases, and no new reference-existence disclosure. No extra inference to satisfy preflight.

## 10. C33.7 — Regression, fault injection and comparative verification

T33 and R33-T identifiers above describe coverage, not required separate test count. Reuse existing fixture families; link exact test paths/cases for retained coverage. Prefer tests/integration/orchestrator.test.js, operation-store.test.js, c16-controller-reliability.test.js, c17-decision-recovery.test.js, controller-contract.test.js, c18-controller-proposals.test.js, handoff.test.js, context.test.js, mcp-context.test.js, host-acp.test.js and tests/contracts/acp-provider.test.js where applicable. Audit existing tests rather than assuming paths or adding redundant suites.

For confirmed bugs: RED on B and GREEN on same valid reproducer; no weakened assertions. Use existing injected Store failures (before publication, after publication/lost acknowledgement), Promise barriers, real durable prefix/reopen and public recovery path. No timing sleeps, production test hooks, guessed failures or testing-only public API. Preserve all prior tests. Verify adjacent lifecycle contracts: dependencies, reservation, last controllable dispatch boundary, late outcomes, ownership and cleanup, request replay and continuation, ordinary final/clarification/independent background work, C30-R9.2 stale Stop (open/invoke/artifact capture), both Worker completions with exact artifact bytes and attribution, independent peer. Close the C32-R2 stale Stop while waiting for resource slot gap without scheduler redesign.

Retain C28/C30/C31/C32: original history, literal role/skill instructions, C32-R1 guidance, C32.4 NO CHANGE, provider-native tools/permission semantics, optional retrieval/findings/delegation, evidence aliases, exact handoff budgets/hash, native proposal lifecycle, independent runtimes, no source/VCS/environment checks. R33-T09 direct execution without Git or Catalog skills, including native skills discovered naturally when present; no assumption that any particular system tool is available.

Compare B/candidate with matched fixtures/config/initial snapshot/dependency lock, record commands/versions/exit and exact SHA. Measure Controller/Worker Invocations, provider open/invoke/cancel/close, Store commits, recovery duration, history traversals (including long cancellation-heavy history), preflight cost (short/long, one/many refs, replacements, live suffix), actual prompt bytes, unique facts/coverage, retained slots and cleanup. Count technical operations; justify added durable commits or bytes by necessary facts. Do not prescribe numerical improvement thresholds or infer real-model efficiency from fixture timings. No new cache/index without measured need. A small coherent extraction may be better than additional branches in orchestrator.js; no general refactor.

Use Node.js 24 and existing locked toolchain. Run npm run check, npm test and existing relevant targeted/comparative/resource/package checks via established scripts/CI. All five workflows (Static checks, Regression, Comparative checks, Resource checks, Distribution) must succeed at exact final SHA including documentation follow-up; retain Nix, NixOS evaluation, Linux PTY, strict checkJs/import boundaries and packaging. Baseline historical PASS not final PASS. If environment unavailable, record UNVERIFIED rather than invent results.

### Native acceptance

Use [native acceptance](NATIVE_ACCEPTANCE.md) C33 N33-01–08. Run actual compatible executors where authorized and feasible; no forced usage quota or costly model trial merely to satisfy count. Keep C32 A217 distinct. Real ordinary runs cannot prove Store fault-boundary recovery; use deterministic engineering tests for that. Native evidence must record exact SHA, provider/model/client/version/config as safely shareable, actual negotiated capabilities, task and observations; no credentials/private logs in Git. Mark unexecuted native scenarios UNVERIFIED; give reproducible user procedure. No safety refusal/approval bypass.

## 11. C33.8 — Documentation and closure

Update only applicable normative subject docs for confirmed contract clarifications (EXECUTION, CONTRACTS, CONTEXT_AND_RECOVERY, PROVIDERS_AND_CONFIGURATION, ACP), DECISIONS for material architecture choices, CHANGELOG for user-visible changes, STATUS, active plan, acceptance evidence and native results. Keep English for new records; preserve historical material. No AGENTS.md changes or new normative obligations just to report work. Do not duplicate specifications; no new production interface merely to fit plan. Acceptance A218–A234 is planned, not PASS; a disproved hypothesis can close its applicable criterion with evidence, but an unverified necessary check cannot. Do not mark A217 closed.

Report baseline/planning/implementation/final HEADs, dispositions and evidence, root causes, selected and rejected alternatives with owner/state/lifetime, files changed, old-history compatibility, RED/GREEN and fault-injection boundaries, all regression/comparative commands/counts/exits, exact SHA CI, native evidence/gaps, acceptance mapping and remaining risks. Explicitly identify production NO CHANGE, unresolved contract ambiguity, new fields/interfaces if any and out-of-scope candidates. No PR, merge or release without separate authorization.

## 12. Executor handoff

Implement C33.0–C33.8 on feature/contract-reliability from the planning commit, B as above. Independently validate the hypotheses and baseline; use the smallest coherent existing-contract corrections. Preserve all prior invariants. Complete applicable A218–A234; retain native gaps truthfully. Scope is correction of existing behavior, not a new coordination layer. The executor chooses order and delegation. Deliver a reviewable implementation and evidence; do not merge/open PR/release.


## C33-R1 — Review remediation and engineering evidence (2026-12-10)

B: `1772c804c4e8cfc8c2157054b2b9c7f194ef1141`; planning: `ee7a5ea731fda236a4fe40b41d9d7361595b36dc`; reviewed C: `6ba737338cb01ee99c98942684850e0fbcea3c28`. P1 correction checkpoint: `13f2cb40d063261bf3dc343e023bbf87691289ca`. No new runtime or product acceptance IDs.

| Review | Disposition and contract |
|---|---|
| P1-01 | CONFIRMED / corrected. Under the existing writer, an authorized, already accepted final can settle and finish without resolving the Controller/profile/settings. Existing operation management authorization is required; denied/revoked/foreign authority is not converted into execution permission. |
| P1-02 | CONFIRMED / corrected. Local terminal settlement and applicable finalization precede optional provider status lookup. Ordinary nonfinal recovery still negotiates and performs lookup. Unknown effect remains unknown. |
| P2-01 | CONFIRMED / corrected for proven immediate-final semantics. With waitPolicy, recover only if every admitted Action already had a terminal Attempt and every reservation was terminal at Decision admission. Later receipts do not justify skipping a model-owned continuation. New Controller reservation or user input fences old final. Ambiguous cases retain ordinary flow; no Host wait policy invention. |
| P2-02 | NO CHANGE to attribution. Durable Decision is withdrawal authority; cancellation journal record reports action cancellation, terminal Attempt retains original receipt/certainty. A later technical record must not rewrite a terminal Attempt. Three actual scoped Store failure tests cover first/middle cancellation and lost acknowledgement, terminal receipt before recovered record and another failed recovery. |
| P2-03 | Existing presentation contract retained. Exact Assessment independent of scoped technical notices; notices mode without negotiated support intentionally emits no notices, historical redelivery does not replay native activity. Actual host CLI/ACP fixture checks added; native visibility separate. |
| P2-04 | NO CHANGE production; actual ACP SDK four delivery modes and CLI stdin ordered-input receiving tests added. |
| P2-05 | NO CHANGE production; actual ACP negotiated external/client/retrieval/control bridge matrix, workload refusal and owned MCP endpoint close. |
| P2-06 | Matched B/C/R comparison added, see results below. No new global index or scheduler. |
| P2-07 | Expanded deterministic faults, historical snapshots and stale-work queue tests. Question waiting cannot authorize a new reservation; stale correlation is exercised during an active continuation, rather than changing the waiting contract. |
| P2-08 | Evidence and applicable subject documentation recorded; no claim that unexecuted scenarios pass. |

RED: tests-only `9f1efecc99902ae2a7249d1270cd758b8cbd3668`, [integration job](https://github.com/apathoid/role-orchestrator/actions/runs/48589733737/job/149305983531), 918/920: held lookup entered despite final; retired Controller resolution reached instead of management authorization. GREEN: P1 checkpoint [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48590439897), 920 integration and 136 Provider contracts passed, [static](https://github.com/apathoid/role-orchestrator/actions/runs/48590440148), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48590439849), [resource](https://github.com/apathoid/role-orchestrator/actions/runs/48590440302), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48590440083) all SUCCESS. B/C/R historical comparison independently proves recovery from a B-generated previously permitted dispatch after durable withdrawal. C33 initial RED `c8d937b9f9b04ee24e45f2e664f8493f64185288` was tests-only; C33 review C had all five workflows green (1104 root, 15 PTY). The original C33 cancellation/final standalone RED run was cancelled, not a PASS.

### Traceability and boundaries

The following groups link the existing T33/R33-T requirements and supplemental C33R1-E01–E30 to executable tests. A group is evidence of the listed cases, not a blanket PASS for every subcombination.

| Requirements | Tests and observed boundary |
|---|---|
| A219–A221; T33-01–08,12,14; R33-T01/02; E15–19 | `tests/integration/resume.test.js`: C33 durable withdrawal with/without final, C33-R1 cancellation publication first-before/second-before/first-after (PASS at 2d9befa7a08e), retained action attribution, exact terminal receipts, repeated failure/recovery. New scoped Decision before-publication/lost-ACK tests; C18R.4 lost ACK and admitted Worker recovery remain. Comparative historical prefix generated by B reducer and decoded by C/R, no extra Worker call, historical event prefix unchanged. |
| A220–A221/A230–A231; T33-09–11,13–14; E05–06,20,28 | Existing `delegation.test.js` independent/shared slot/dependency/replanning; `host-acp.test.js` C30-R9/R9.1 close/open/invoke/capture and stale correlation; new active-continuation queued Worker test with independent peer and original stale request ID. Exact withdrawal-at-open/queue fault combinations not all independently reproduced. |
| A222–A223; T33-15–28; R33-T03–05; E01–14,21 | `resume.test.js` retired Controller, management denial, held status lookup, actual operation.finished write failure, exact final; immediate final with already-terminal unseen result (normal/recovery PASS at 2d9befa7a08e); live wait continuation (new); `delegation.test.js` C33 last allowance; `host-cli.test.js` and `host-acp.test.js` final/unknown-effect receiving tests. Ordinary historical read and explicit user continuation preserved. All waitPolicy combinations and every whole-Operation cancel/finalization ordering not independently exhausted. |
| A224; T33-29–38 | C33 targeted isolated effect-uncertainty cases in `tests/integration/context.test.js`; `handoff.test.js` retains selection, dedup and budget regressions; existing exact Worker hash/dispatch-boundary regressions; same-prefix comparative Worker context bytes. No new guidance, disclosure or optional-budget dependence. |
| A225; T33-39–48; R33-T06; E22–23 | `tests/contracts/acp-provider.test.js` C33-R1 ordered input legacy/intent_text/intent_mcp/fallback actual session.prompt PASS 4/4 at 2d9befa7a08e; exact active record, delivered prompt and reporter bytes. `codex-provider.test.js` CLI stdin receiving; existing C33 provenance/lookalike and literal instructions renderer checks. |
| A226–A227; T33-49–63; R33-T07; E24–25 | `acp-provider.test.js` actual C33 required bridge HTTP refusal and C33-R1 nine-row external bridge matrix PASS at 2d9befa7a08e, including refusal before session.new and close of owned HTTP server; prior actual FS/terminal/native permission tests retained. No native tool inventory gate. |
| A228–A229; T33-64–77 | Existing C33 `c18-controller-proposals.test.js`, `controller-contract.test.js`, `handoff.test.js`, `mcp-context.test.js` and context tests; advisory identity subset vs unchecked missing determination, no change to admission. Not every proposed context-ref category independently reproduced end-to-end. |
| A232; R33-T08; E26–27 | `scripts/c33r1-contract-comparison.mjs`, actual B/C/R reducer/ProviderPort/renderer/Store fixture, identical npm lock. See measured results. Full-runtime traversal, allocation and real-model cost not inferred. |
| A227/A231; R33-T09 | Existing non-Git CLI/ACP integration and independent runtimes; native natural tool discovery separately UNVERIFIED. |
| A233–A234; E29–30 | Exact-SHA workflow evidence and recorded gaps. Engineering, native, and model-quality evidence remain separate. |

### Matched comparative evidence

[controller-context job](https://github.com/apathoid/role-orchestrator/actions/runs/48592911110/job/149317620247) at `2d9befa7a08eff6b9206a98bbe9e14c699a8ed9f`, Node v24.21.0, single deterministic synthetic execution per case. Same B-generated snapshot, same lockfile, provider fixture and limits.

| Metric | B | C | R |
|---|---:|---:|---:|
| Direct commits / provider invocations | 6 / 1 | 6 / 1 | 6 / 1 |
| Direct rendered prompt bytes | 15380 | 15380 | 15380 |
| Historical recovery loads / commits | 9 / 7 | 5 / 4 | 2 / 3 |
| Historical recovery open / invoke / close | 1 / 1 / 1 | 0 / 0 / 0 | 0 / 0 / 0 |
| Historical recovery lookup | 1 | 1 | 0 |
| Historical recovery rendered bytes | 17603 | 0 | 0 |
| Historical recovery ms (one sample) | 7.288 | 2.646 | 2.202 |
| Negative admission lookup numeric event accesses, 100 missing-ID probes, 511 events | 51100 | 51100 | 51100 |
| Preflight initial / repeat event accesses, 511 events / 500 probes | 511 / 0 | 511 / 0 | 511 / 0 |
| Isolated effect-uncertainty Worker context bytes | 199 | 465 | 465 |

C and R retain additional mandatory effect facts; at 127/511 events all versions serialize 2701/9949 bytes for this selected history. No wall-time threshold, token savings, model-quality claim or full-runtime scan claim. Dedicated measurements of every requested long-history final+wait/live observation/cleanup permutation remain incomplete.

### Fault and acceptance disposition

F03–F07/F10: observed scoped Store cancellation publication tests at 2d9befa7a08e; F11: existing partial recovery with independent peer; F12: matched historical reducer prefix and recovery above; F01/F02: new scoped Store tests plus prior C18 lost-ACK tests; F14: active continuation queue test (exact stale request correlation). F08/F09/F13 adjacent existing resource/open/close/finalization tests are retained, but exact combined fault interleavings not all independently verified. E01–10: P1 GREEN and cancellation tests; E11–12: immediate unseen-result tests PASS; E13: live-wait continuation tests added; E14: conservative no new wait semantics; E15–20: fault/historical/queue evidence above; E21–25: receiving tests and negotiation matrix; E26–27: measured subset only; E28–30: final regression, exact final SHA and recorded gaps. Native N33-01–08 all UNVERIFIED (no authorized actual model/client environment here). C32 A217 PARTIAL / OPEN, C32.4 NO CHANGE. No PR, merge or release authorization.

The earlier extended integration run at 2d9befa7a08e passed 926 of 927 (one timed-out fixture attempting reservation in question waiting). That invalid fixture was replaced, not counted as coverage. Provider contracts 141/141 passed. Final CI must be observed on the exact final commit; do not inherit an earlier green SHA.

Evidence checkpoint `b37c35a4c58ac4593f5bd6ad4fa3b555682bbef7`: [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48594904803) SUCCESS, 1125/1125 root tests (14 foundation, 31 core, 141 provider contracts, 935 integration, 4 acceptance) and 15/15 Linux PTY; no failures, cancellations or skips. This includes the scoped Decision before-publication/lost-ACK tests, live wait continuation, stale correlation with queued Worker, and actual CLI/ACP fixture final/unknown-effect receiving tests. [Static](https://github.com/apathoid/role-orchestrator/actions/runs/48594904874), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48594905026) and [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48594904826) SUCCESS. [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48594905033) FAILURE because installed DECISIONS linked relatively to the deliberately unshipped roadmap. Documentation follow-up corrects the installed link to a pinned GitHub revision without changing packaging policy and adds applicable subject contract clarifications. No runtime/test changes in that follow-up; its exact-SHA CI must nevertheless be verified independently.


## C33-R2 — Residual finalization and recovery boundaries (2026-12-10)

Remediation baseline R1: `6b4fb884dc512b2abbba37abbf8cd21ce6b07e82`. B, planning HEAD and C are unchanged. R1 exact-HEAD CI: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48595895996), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48595895984), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48595895979), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48595895919), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48595896122), all SUCCESS. No new product acceptance IDs.

| Review | Disposition |
|---|---|
| P1-01 | CONFIRMED, corrected. Applicable accepted final recovery with retained same-runtime Workers uses existing foreground ownership and Worker completion promises, waits outside mutation serialization, then rereads the authoritative state and settles under management authority. No fresh Controller resolution, provider lookup, generation or inference solely for settlement. A retained late writer alone is not a reason to require execution; its ownership and cleanup remain intact. |
| P2-01 | CONFIRMED, corrected. Reconstruct closure before final admission from terminal Attempts, accepted durable cancellation and technical rejection/cancellation records. All admitted reservations must have terminal receipts. Deferred alone is not closure. An earlier finished boundary excludes completed-generation work; question continuation does not discard potentially live background work. Later receipts do not prove earlier closure. Newer user input or Controller reservation still fences older final. |
| P2-02 | Corrected local acceptance notification ordering, not a new presentation policy. Correlated acceptance precedes settlement events; acceptance is not a success notification. Existing CLI final summary already preserved uncertainty. Actual redirected/JSON/interactive PTY receiving and atomic publication/Stop tests pass. No separate baseline RED run for this ordering correction; old ordering established by source inspection. No Host production changes. |
| P2-03 | CONFIRMED measurement defect, corrected. The old missing-ID probe short-circuited admission and did not measure withdrawal. Keep it explicitly as negative admission lookup; add admitted active, early/late cancelled and large cancellation set probes and actual reducer reserve/dispatch plus Application final+wait recovery. |
| P2-04 | COVERAGE GAP addressed at actual active, queued and opening boundaries, before publication and after lost ACK. Re-read under the existing writer. Confirm missing technical cancellation records before abort on explicit recovery; if no new record confirmed the visible revision and a live task still needs abort, confirm the exact revision with existing Store commit. Failed confirmation propagates without abort. No separate RED checkpoint for the additional repeated-ACK confirmation case. Ordinary acknowledged admission retains immediate abort semantics. |
| P3-01 | Documentation and A218–A234 evidence updated. Native N33-01–08 remain UNVERIFIED; prior A217 remains PARTIAL / OPEN; C32.4 NO CHANGE. |

Only production change: `src/application/orchestrator.js` (+48/-11 vs R1). Use the existing foreground only where real Worker obligations remain; no synthetic running lifecycle solely for UI, separate registry, new persistence fields, state machine, scheduler, provider policy or semantic Host classification. No new runtime interface or dependency. Existing writer/late-writer ownership, actual terminal outcomes and effect certainty remain authoritative.

### Reproductions and traceability

Tests-only RED `66827f4372beb57b457e0e3aa3ebddf7dd23e83a`, [integration job](https://github.com/apathoid/role-orchestrator/actions/runs/48601649484/job/149349634071): five failures, retained Worker recovery after record-before or Decision-after lost ACK crossed retired Controller resolution or held lookup; final+wait after rejected Action without Attempt at last allowance did not finish. Two additional cases (Decision not published, uninterrupted immediate final) passed on R1. Production GREEN `b5076e78ac96d8672c3645c35f47b10828a94064`, [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48602692373). Comparator fixture required correction to preserve reasoningDecisionId; later fixture comparisons normalized optional undefined fields through durable snapshots, and reducer access counting corrected the regex with nonzero assertions. These intermediate failures are not counted as coverage. Full green production checkpoint `a8a4c60e31dcdafb8be33aa43a91dc18ab0c98c5`: 1144 root, 15 PTY, all five workflows. Additional actual queue and PTY tests are included in the verified implementation checkpoint below.

| Supplemental scenarios | Verified engineering boundary (all retained and new assertions pass) |
|---|---|
| R33R2-T01–03 | `tests/integration/resume.test.js`: actual scoped Store failure/lost ACK, retained Worker, same-runtime resume with retired configuration or held lookup; exact Assessment and no extra calls. |
| T04–06 | Same file: retained late writer with independent peer, cleanup receipt and retained slot; concurrent duplicate resume, denied/revoked authority, correlated Stop and whole cancellation; Decision-before-publication ordinary recovery retains execution and lookup. |
| T07–11 | Same file: cancelled unreserved and rejected Actions, earlier finished generation and question/active continuation semantics; existing R1 live-wait continuation and new normal/fault immediate-final pairs at last allowance. Deferred alone is not treated as closure. |
| T12–14 | `tests/integration/host-cli.test.js`, `tests/pty/cli.test.js`, shared real Store fixture `tests/fixtures/c33-local-prefix.js`; exact answer, operation ID and final, unknown effect, technical stderr/progress; no new Invocation or redelivery activity; `resume.test.js` pre-aborted admission, acceptance once before actual publication, held atomic commit and stale/correlated Stop. |
| T15–18 | `resume.test.js`: no false withdrawal on unpublished Decision, after-publication lost ACK, retry failures and exact revision confirmation; actual active/opening Worker and real concurrency slot queue, dependent and independent peer. No extra invocation of withdrawn work, no forced external termination claim. |
| T19–21 | Matched B/C/R1/R2 comparator below, admitted withdrawal and actual reserve/dispatch plus final+wait; resource and existing comparative suites. |
| T22–24 | Exact implementation checkpoint regression and all five workflows, applicable subject documents, status and sole acceptance matrix; documentation-only follow-up requires independent exact-HEAD CI. Native gap remains separate. |

### Matched comparative evidence

[controller-context job](https://github.com/apathoid/role-orchestrator/actions/runs/48605409697/job/149362832690), R2 `6728b8367cc3a7d50aa73fc3a7a48e3278135006`, Node v24.21.0. `scripts/c33r1-contract-comparison.mjs`: actual B/C/R1/R2 reducers and Application/ProviderPort/Store fixtures; same npm and flake locks, B-generated snapshots. Single deterministic samples, no real-model or wall-time savings claims.

| Metric | B | C | R1 | R2 |
|---|---:|---:|---:|---:|
| Direct loads / commits / Invocations | 4 / 6 / 1 | 4 / 6 / 1 | 4 / 6 / 1 | 4 / 6 / 1 |
| Direct prompt bytes | 15380 | 15380 | 15380 | 15380 |
| Historical recovery loads / commits | 9 / 7 | 5 / 4 | 2 / 3 | 2 / 3 |
| Historical recovery invoke / lookup | 1 / 1 | 0 / 1 | 0 / 0 | 0 / 0 |
| Final+wait closed, 64 rounds, loads / commits | 8 / 6 | 8 / 6 | 8 / 6 | 2 / 1 |
| Final+wait closed Invocations / prompt bytes | 1 / 66413 | 1 / 66413 | 1 / 66413 | 0 / 0 |
| Final+wait closed loaded event accesses | 48390 | 48857 | 51475 | 2617 |
| Negative admission, 100 probes / 511 events | 51100 | 51100 | 51100 | 51100 |
| Active withdrawal accesses, 100 probes / 585 events | 110000 | 110000 | 110000 | 110000 |
| Early/late cancelled accesses | 1600 / 103600 | 1500 / 103500 | 1500 / 103500 | 1500 / 103500 |
| Large cancellation set gap accesses | 103500 | 103500 | 103500 | 103500 |
| Actual active reserve / dispatch accesses | 1821 / 1172 | 1821 / 1758 | 1821 / 1758 | 1821 / 1758 |
| Actual withdrawn gap reserve / dispatch | applied / applied | rejected / rejected | rejected / rejected | rejected / rejected |

Active/large-set probes perform 6600 membership checks and 12800 cancellation-item accesses in C/R1/R2, zero in B. B permits the withdrawn gap; C/R1/R2 deny it. Active dispatch adds one 586-event pass over B for the existing withdrawal fence, unchanged in R2; rejected gap reserve/dispatch accesses are 1041/1040 in C/R1/R2 versus 1561/1040 in B. Preflight initial/repeat accesses remain 511/0, selected Worker context 9949 bytes. Loaded-event measurements include fixture serialization; not a full-runtime profiler. No new cache/index warranted by the measured scope.

### Verified checkpoint and closure

Implementation/test checkpoint `6728b8367cc3a7d50aa73fc3a7a48e3278135006`: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48605409896), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48605409742), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48605409697), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48605409745), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48605409825), 5/5 SUCCESS. 1145/1145 root tests (14 foundation, 31 core, 141 provider contracts, 955 integration, 4 acceptance), 16/16 Linux PTY; no failures, cancellations or skips. Engineering closure recommended on observed contract evidence, not exhaustive enumeration of theoretical interleavings. Original cancelled standalone RED is not retroactively called a PASS. Exact Store publication boundaries are deterministic faults, not real provider process termination experiments. No native model/client/NixOS runtime trials authorized/available; follow existing N33 procedures. Local environment lacks usable Git checkout/Nix/Node 24; locked CI provides evidence instead. No C34 work or PR/merge/release.


## C33-R2.1 — Final targeted contract verification (2026-12-10)

Remediation baseline `f48d79fd8320c87b669a6025b65cf6577c78be96` (all five exact-SHA workflows SUCCESS, 1145 root and 16 Linux PTY). The independent R2 review identified two residual hypotheses. This is a targeted R2 follow-up, not a new cluster or expanded product scope.

| Finding | Disposition |
|---|---|
| P2-01 | CONFIRMED / FIXED. A deferred historical Action can be explicitly reselected by an admitted waitPolicy after user continuation. Excluding its admission entirely from final applicability suppresses model-owned continuation, both uninterrupted and after lost ACK. Keep historical identities and technical closure facts in the existing local reconstruction; reset only the relevant work at finished boundaries and include explicit Action wait targets. No automatic reactivation of unrelated historical work, no new admission or generation registry. |
| P2-02 | CONFIRMED / FIXED, raised to P1 on reproduction. Acknowledged first cancellation record or operation.recovered confirms the withdrawal prefix; failure of a subsequent technical record previously prevented abort of the named live Workers. Apply existing runtime stop immediately after sufficient acknowledgement, retaining technical record restoration and STORE_UNAVAILABLE. Visibility alone is insufficient; exact-revision confirmation remains necessary if no acknowledged successor exists and a live stop remains. Provider.cancel is not proof of external termination. |

### RED/GREEN and boundaries

Tests-only RED `c6ea5abeb294c192eccc649af43e4e1aaff30066`, [integration job](https://github.com/apathoid/role-orchestrator/actions/runs/48617001948/job/149404560047): all four new cases failed at their intended assertions. Production GREEN `8b43864e58b13900c04759170755fa71906b4a67`, [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48617684281/job/149407017136): unchanged reproducers PASS; 959/959 integration.

| Scenario | Verified assertions in tests/integration/resume.test.js |
|---|---|
| R33R21-T01 (two variants) | Actual scoped Store and public submit/continuation/resume, prior model-acceptance dependency defers two historical Actions without Attempts or withdrawal; explicit wait reselects only one. Existing Catalog port holds it before reservation. All Attempts are terminal at preliminary final admission. Both uninterrupted and Decision lost-ACK recovery preserve the subsequent Controller turn after the historical result; exact preliminary Assessment is not incorrectly finalized, no replay of terminal work or automatic dispatch of untouched historical Action. |
| R33R21-T02 | Two live Workers, Decision publication loses ACK, no initial abort. Explicit same-runtime resume confirms first cancellation record, second record fails. Both live signals are aborted, actual provider cancellation occurs once per Attempt, partial technical record and STORE_UNAVAILABLE remain truthful. Subsequent resume completes exact accepted final without lookup or new inference; unknown effects and independent peer preserved. |
| R33R21-T03 | Nonfinal lost-ACK Decision, acknowledged operation.recovered, first cancellation record fails. Named Worker is stopped despite failure; next ordinary resume restores records and retains negotiated lookup and model-owned continuation. Independent peer unchanged. |

All existing R2 controls remain in the full regression: unpublished Decision, failed exact-revision confirmation, repeated lost ACK, denied/revoked authority, cancelled/rejected historical Actions, live wait and last allowance, correlated Stop, late writer and queue/opening boundaries. No new persisted fields, dependencies, public interfaces or provider/Host policies. Only production file: src/application/orchestrator.js (+48/-21 vs R2). Scope C33.3–C33.6 unchanged.

### Comparative and CI evidence

At production checkpoint `8b43864e58b13900c04759170755fa71906b4a67`, [controller-context job](https://github.com/apathoid/role-orchestrator/actions/runs/48617684402/job/149407018730) (Node 24.21.0) preserves the R2 matched measures. Compare the exact R2 [baseline job](https://github.com/apathoid/role-orchestrator/actions/runs/48606700498/job/149367517606).

| Metric | R2 | R2.1 |
|---|---:|---:|
| Direct loads / commits / Invocations | 4 / 6 / 1 | 4 / 6 / 1 |
| Direct prompt bytes | 15380 | 15380 |
| Historical recovery loads / commits / Invocations / lookup | 2 / 3 / 0 / 0 | 2 / 3 / 0 / 0 |
| Final+wait closed history (64 rounds) loads / commits / Invocations / lookup | 2 / 1 / 0 / 0 | 2 / 1 / 0 / 0 |
| Final+wait closed loaded event accesses / additional prompt bytes | 2617 / 0 | 2617 / 0 |

The reconstruction uses one existing event traversal and transient sets of historical Action identities, relevant work and closure facts. Processing explicit wait targets adds local membership operations, not a second event pass or persistent index. The comparator retains all existing probes and additionally pins R2 and checks equal deterministic direct/historical/closed-wait counts against R2.1. No universal wall-time, allocation, token or model-quality guarantee. Allocation and wait-target-specific CPU costs are not separately profiled.

Production checkpoint CI: [Static](https://github.com/apathoid/role-orchestrator/actions/runs/48617684257), [Regression](https://github.com/apathoid/role-orchestrator/actions/runs/48617684281), [Comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48617684402), [Resource](https://github.com/apathoid/role-orchestrator/actions/runs/48617684419), [Distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48617684460) all SUCCESS. 1149/1149 root (14 foundation, 31 core, 141 provider contracts, 959 integration, 4 acceptance), 16/16 Linux PTY, zero failed/cancelled/skipped. Comparative and documentation follow-up require their own exact-HEAD CI. A218–A234 engineering disposition retained with targeted evidence, N33-01–08 UNVERIFIED, C32 A217 PARTIAL / OPEN, C32.4 NO CHANGE. No actual native model/client observations, no PR, merge or release authorization.


## C33-R2.2 — Historical Action recovery consistency (2026-12-10)

Remediation baseline `36f19ff938bb5d41af7fd916f22079f3ff2a7b3a`: all five exact-SHA workflows SUCCESS ([static](https://github.com/apathoid/role-orchestrator/actions/runs/48618646970), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48618646752), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48618646680), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48618646857), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48618646975)). Previous R2.1 findings independently accepted. This follow-up closes the remaining P2-01 restart gap without expanding C33 scope.

**P2-01 — CONFIRMED / FIXED.** The previous recovery candidate projection only considered admissions after the most recent finished boundary. A historical Action explicitly reselected by an admitted waitPolicy remained authorized but could be excluded from recoverable work. An orphan reserved/not_sent Attempt would then be settled as failed/not_sent with PROVIDER_DISCONNECTED instead of executing the existing reservation; unreserved work selected by an earlier Decision could disappear after a subsequent wait target. Both are violations of existing recovery/coordination contracts, not reasons to extend model requirements.

Only production change: `src/application/orchestrator.js`, `recoverableWorkers()` (+27/-6). One ordered event traversal builds transient known/candidate maps and the existing model-acceptance set. Clear relevant candidates, not historical identities, at operation.finished; admit new work and include explicit Action wait targets that resolve to known admitted identities and are not rejected in that Decision. A later wait selection is not cancellation. Map identity deduplicates candidates while preserving first selection order. Existing acceptedWorkerAllowed, terminal, dependency, unsent reservation, resource and dispatch checks remain in place. No new persisted fields, scheduler, registry, coordinator, dependency, public interface or provider/Host policy. Final applicability, confirmed withdrawal ordering, C33.3–C33.6 unchanged.

### Actual restart RED/GREEN

Tests-only RED `af1397904ec86ca3c4283a9477d58b743bd6b21e`, [integration job](https://github.com/apathoid/role-orchestrator/actions/runs/48624046786/job/149429793373): 959/961 passed; both new targeted tests failed at the actual ProviderPort.invoke assertion (no historical Worker invoked). Production GREEN `37339806c87c06e1275057d48e5ddb5af798215e`, [integration job](https://github.com/apathoid/role-orchestrator/actions/runs/48624737066/job/149432256566): 961/961 passed without weakening assertions.

Both tests in `tests/integration/resume.test.js` fork `tests/fixtures/historical-action-crash.js` with the real scoped Store, public submit/continuation, actual model Decisions and deterministic barriers. The parent kills the child using SIGKILL after the underlying durable commit reaches the chosen boundary, waits for process exit, then opens a new Store and orchestrator without the old in-memory tasks. No graceful shutdown or manually fabricated snapshot is used for these tests.

| Scenario | Durable prefix and verified result |
|---|---|
| R33R22-T01 | First generation admits and defers historical/untouched without reservation or cancellation, then finishes. User continuation accepts the prerequisite and explicitly selects historical. Child pauses after Store commits its reservation, before the Application receives the return or dispatches. Prefix: active, reserved/not_sent, charge 5, remaining 1, no dispatch. New runtime invokes historical exactly once using the original Attempt ID and existing reservation/charge, then one Controller Invocation obtains the final Assessment; charge 6, remaining 0. No second reservation, false failure, unrelated historical execution or prefix rewrite. |
| R33R22-T02 | In the new generation, historical waits on an explicitly selected after_terminal predecessor gate before reservation. Gate has actually reached provider invocation and is held; quick completes and a subsequent Decision selects other without withdrawing historical. Other completes; a later Controller technical failure is durably recorded and the child stops at operation.waiting. Prefix: waiting, gate dispatched/unknown, no historical reservation, charge 9, remaining 1. New runtime settles gate as unknown without replay, executes only historical exactly once, retains the original technical wait and does not retry Controller; charge 10, remaining 0. No automatic reactivation of untouched or terminal work. |

Both verify actual ProviderPort invocation logs (including durable fixture file), exact prior event prefix, attribution, one reservation/dispatch for the recovered Action, terminal completed/sent/none, finite cumulative budget and idle scoped writer. T02 deliberately uses the Controller-local technical wait to make previously selected work independently observable without another model Decision that could mask the defect. A separate active-only T02 crash variant was not run. The initial T02 used a generic next Catalog-call barrier; on the first documentation HEAD (`e17f5dc391524be8a6dcaf267b49f9368527a33e`) [integration](https://github.com/apathoid/role-orchestrator/actions/runs/48625661318/job/149435556713) exposed nondeterministic selection of the wrong Catalog caller before restart. The fixture is corrected to hold the actual model-authored predecessor gate, not to weaken any recovery assertion or change production. The comparator copies the exact corrected restart tests into the archived R2.1 source and requires both baseline failures to be missing actual Worker invocation; full current regression independently checks GREEN. Existing C12R.1 restart and C33/C33-R1/R2/R2.1 controls remain in the full regression: terminal and dispatched orphan no replay, withdrawal, rejection, unmet after_model_acceptance, resource budget, scope, late writer ownership and correlated cancellation. No additional combined historical negative-control matrix is claimed.

### Comparative and CI evidence

Matched comparator pins R2.1 and retains B/C/R1/R2 comparisons, identical package/flake locks and existing deterministic equality checks. [Controller-context job](https://github.com/apathoid/role-orchestrator/actions/runs/48624736975/job/149432255657) at production checkpoint `37339806c87c06e1275057d48e5ddb5af798215e`. Node 24 CI.

| Metric | R2.1 | R2.2 |
|---|---:|---:|
| Direct loads / commits / Invocations / lookup | 4 / 6 / 1 / 0 | 4 / 6 / 1 / 0 |
| Direct prompt bytes | 15380 | 15380 |
| Historical recovery loads / commits / Invocations / lookup | 2 / 3 / 0 / 0 | 2 / 3 / 0 / 0 |
| Final+wait closed history (64 rounds) loads / commits / Invocations / lookup | 2 / 1 / 0 / 0 | 2 / 1 / 0 / 0 |
| Final+wait closed loaded event accesses / additional prompt bytes | 2617 / 0 | 2617 / 0 |
| Reselected reserved Action, 1 round: loads / commits / Invocations | 8 / 7 / 1 | 12 / 8 / 2 |
| Reselected reserved Action, 1 round: loaded event accesses / prompt bytes | 685 / 19006 | 1233 / 20412 |
| Reselected reserved Action, 64 rounds: loads / commits / Invocations | 8 / 7 / 1 | 12 / 8 / 2 |
| Reselected reserved Action, 64 rounds: loaded event accesses / prompt bytes | 12781 / 67875 | 25929 / 78765 |

The added matched reducer-prefix probe observes baseline terminalization of historical-attempt as failed/not_sent versus R2.2 completed/sent with the exact same ID; only R2.2 invokes that Worker. Both leave untouched unselected and do zero lookups. The four additional loads, one additional commit, one open/invoke/close and corresponding context bytes are the actual restored Worker execution, not a new obligatory Controller inference or duplicate reservation. Counts include Application/Store fixture serialization and do not isolate the candidate scan. One reconstruction pass replaces the previous reverse boundary search, suffix admissions traversal and full acceptance traversal. Transient maps retain known identities and relevant work, with space proportional to historical admissions/current candidates; accepted IDs remain a set. Existing per-candidate authority/Attempt/dependency checks are unchanged; per-target admission rejection membership uses the current Decision admissions. No separate heap/CPU profile or universal wall-time claim, no new cache/index warranted.

Verified implementation checkpoint: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48624736837), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48624737066), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48624736975), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48624736971), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48624737038), all five SUCCESS. 1151/1151 root (14 foundation, 31 core, 141 provider contracts, 961 integration, 4 acceptance), 16/16 Linux PTY, zero failed/cancelled/skipped. Documentation follow-up requires separate exact-HEAD CI. A218–A234 engineering PASS retained with targeted evidence, especially A221/A230/A232–A234. N33-01–08 UNVERIFIED, C32 A217 PARTIAL / OPEN, C32.4 NO CHANGE. No actual native model/client observations; CI with locked Node 24/Nix used instead of local Node 22 without Nix. Recommend engineering closure after independent confirmation of this targeted fix, not expansion to hypothetical interleavings. No C34, PR, merge or release authorization.


## C33-R2.3 — Accepted execution obligations recovery (2026-12-10)

Remediation baseline `7e208a1b29e3ec1178e2c51c3eb2363a85db9090` independently accepted for R2.2, exact-HEAD five workflows SUCCESS, 1151 root and 16 Linux PTY. Remaining P2-01: an authorized reserved historical predecessor was lost on restart because its original admission preceded the finished boundary and its ID was not a direct wait target.

**P2-01 — CONFIRMED / FIXED.** The problem is not the dependency's historical origin but the divergence between an actual durable unsent reservation and the candidate projection used both by settleOrphans and runRecoveredWorkers. The actual dependency path is authorized by the existing model-authored after_terminal edge; the baseline settles that reservation as failed/not_sent (PROVIDER_DISCONNECTED), then executes the dependent after that terminal failure. Do not reinterpret after_terminal as semantic success or change dependency execution.

Only production change: `src/application/orchestrator.js`, `recoverableWorkers()`, +10/-0. Build a transient set of existing Worker Attempt IDs whose status is reserved, dispatch certainty not_sent and cancellation absent. In the existing ordered event traversal, include the known Action at its matching reservation event; operation.finished still clears candidates. The existing final eligibility checks (acceptedWorkerAllowed, terminal Attempts, model acceptance) remain authoritative; settleOrphans retains its resource and cancellation checks and reservationAvailability retains existing identity/charge and actual dispatch authority. No dependency graph expansion, new registry, lifecycle, schema, public interface, dependency or provider/Host policy. A reservation is an additional durable fact of relevant work, not new authority.

### Actual restart RED/GREEN

Tests-only checkpoint `ad414944c7da8981f6ae0a2135537b0077fdd911`, [integration RED](https://github.com/apathoid/role-orchestrator/actions/runs/48633741915/job/149464334475): 961/963 passed; both new cases failed at the actual ordered ProviderPort.invoke assertion, observed historical alone rather than gate then historical. Production checkpoint `f5411c8b929b101f441f8812125a1f15878f2da0`, [integration GREEN](https://github.com/apathoid/role-orchestrator/actions/runs/48634464812/job/149466951538): 963/963, both reproducers unchanged.

Both tests reuse the real child process `tests/fixtures/historical-action-crash.js` and scoped Store; parent SIGKILLs the child at a committed boundary and opens a new runtime. Initial generation admits first, gate, historical and untouched; the latter three defer on explicit model acceptance, historical also depends on gate via after_terminal. After finish and user continuation, Controller explicitly accepts first and selects historical, never directly selects gate. Gate's existing reservation is produced through normal model-authored dependency execution. No new admission of gate, no historical/untouched reservation, no gate dispatch or external invocation before crash.

| Scenario | Durable prefix and verified result |
|---|---|
| R33R23-T01 | Active prefix at gate reservation commit, before dispatch. Charge 5/7; remaining 2. New runtime uses original gate Attempt ID once, records completed/sent/none, then invokes historical once after gate outcome, then one Controller Invocation. Charge 7/7, original prefix and Action definitions preserved; exact final Assessment and writer release. |
| R33R23-T02 | Gate holds at actual ProviderPort.open on its own explicitly authorized profile, with reserved/not_sent persisted; quick and other finish, Controller switches wait target to other, and later enters its own technical wait. Child pauses after committed waiting boundary. Charge 9/10; remaining 1. New runtime dispatches gate with original ID and charge, then historical once, no Controller retry. Charge 10/10; original technical wait retained, writer released. |

Both assert durable reservation/dispatch counts, exact prefix, actual invocation order/log, outcome attribution and finite budget. No second reservation, false failure or execution of untouched. No extra combined historical negative matrix (R33R23-T03): the new candidate source includes only existing noncancelled unsent reservations in the current lifecycle, not general historical admissions. Retain the full C12R.1/C33/R1/R2/R2.1/R2.2 negative controls, including actual dispatched orphan without replay (R2.2 T02), terminal and cancelled/rejected work, unmet model acceptance, resource limits, independent Operations, authority, late writer cleanup and whole-Operation/correlated Stop. These controls are not claimed as an exhaustive new cross-product.

### Adjacent boundary audit

- Admitted/unreserved and dependency pending: R2.2 selection reconstruction unchanged. runActionRound retains the model graph and pending task deduplication; no unreserved historical dependency becomes independently recoverable just because it exists.
- Reserved: snapshot ledger matches reservation/dispatch/outcome facts; the additional candidate comes only from a matching event in the current unfinished lifecycle. Both settlement and execution consume recoverableWorkers. hasRecoverableWorkers already recognizes nonterminal orphan Worker obligations; reservationAvailability reuses existing unsent identity without charge. The existing current grant/configuration, handoff and dispatch checks still apply.
- Dispatched/terminal/withdrawn: no additional candidate from these Attempt states, acceptedWorkerAllowed retains Decision/record withdrawal and rejection checks; existing orphan settlement and lookup remain. Cancellation ordering unchanged.
- Technical waiting, continuation and finish: T02 tests waiting without Controller retry; T01 tests active continuation. A finished boundary clears candidates and the reducer prohibits finishing with nonterminal Attempts. Question continuation does not clear pending work.
- Same-runtime and finalization: retained pending tasks/liveAttempts prevent duplicate invocation via existing paths. acceptedFinalAssessment already accounts for all reservations at admission and its closure rules are unchanged. Existing regression tests retained; no new native run, no claim of exhaustive fault/interleaving coverage. The general recovery path still applies provider handoff/authority/resource checks at execution, not a guarantee of successful recovery when the current configuration cannot execute the reservation.

### Comparative and CI evidence

Matched comparator retains all prior versions and pins R2.2; identical package/flake lockfiles. [Controller-context job](https://github.com/apathoid/role-orchestrator/actions/runs/48634464868/job/149466951267) at `f5411c8b929b101f441f8812125a1f15878f2da0`, Node 24.21.0.

| Metric | R2.2 | R2.3 |
|---|---:|---:|
| Direct loads / commits / Invocations / lookup | 4 / 6 / 1 / 0 | 4 / 6 / 1 / 0 |
| Direct prompt bytes | 15380 | 15380 |
| Historical final loads / commits / Invocations / lookup | 2 / 3 / 0 / 0 | 2 / 3 / 0 / 0 |
| Final+wait closed loads / commits / Invocations / lookup | 2 / 1 / 0 / 0 | 2 / 1 / 0 / 0 |
| Final+wait closed event accesses, 64 rounds | 2617 | 2617 |
| Historical reselection loads / commits / Invocations / lookup | 12 / 8 / 2 / 0 | 12 / 8 / 2 / 0 |
| Historical reselection event accesses / prompt bytes, 64 rounds | 25929 / 78765 | 25929 / 78765 |
| Reserved predecessor loads / commits / Invocations / lookup, 1 or 64 rounds | 12 / 10 / 2 / 0 | 16 / 11 / 3 / 0 |
| Reserved predecessor event accesses / prompt bytes, 1 round | 1316 / 20758 | 1933 / 22146 |
| Reserved predecessor event accesses / prompt bytes, 64 rounds | 25508 / 79112 | 38725 / 89984 |

Same original gate-attempt ID, baseline failed/not_sent with PROVIDER_DISCONNECTED vs corrected completed/sent. Exactly two new reservations (historical and Controller) in both variants; no additional Controller or lookup. Additional one open/invoke/close, one commit (dispatch), four loads and corresponding context bytes reflect restored Worker execution. No added traversal of history; one linear pass over Attempt ledger builds temporary unsent IDs, space proportional to noncancelled reserved Workers; membership during the existing event traversal. Existing per-candidate authority/dependency/Attempt checks and repeated settlement calls are not newly introduced. Measurements include fixture serialization and actual execution, not isolated allocation/CPU measurements; no heap profile or universal wall-time claim. No new cache/index warranted.

Verified implementation checkpoint: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48634464955), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48634464812), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48634464868), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48634464802), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48634464892), all five SUCCESS. 1153/1153 root (14 foundation, 31 core, 141 provider contracts, 963 integration, 4 acceptance), 16/16 Linux PTY. Documentation follow-up requires separate exact-HEAD CI. A218–A234 engineering PASS retained with targeted evidence, especially A221/A230/A232–A234. N33-01–08 UNVERIFIED, C32 A217 PARTIAL / OPEN, C32.4 NO CHANGE. Recommend engineering closure after targeted independent confirmation. No C34, PR, merge or release authorization.

## C33-R3 — Execution & Recovery Semantic Parity (2026-12-11)

Remediation baseline `685ec4e69dbeb16b0306513a639b851f9e2db8e3`; C33 scope and A218–A234 unchanged. User-supplied native review identified three hypotheses (operation `df5cbf00-6b0f-4163-aa24-722618204ff7`, Findings audit-unreserved-wait, audit-final-withdrawal, audit-terminal-edge); the fourth came from source audit. Native observations are not proof of a fault boundary. All four were independently reproduced on the baseline.

Tests-only `4a56e036e7d320d4cdc8254ec2ae993e5d84adaf` initially exposed three expected failures, two snapshot representation assertions, and an unrelated pre-existing R2.1 Catalog barrier timeout. The tests-only correction `3594d760a2e6ef4e969ee71153a2ffb946f229a1` compares durable snapshots and orders the two initial load requests so the intended historical task reaches the barrier first. The same behavioral assertions then produced exactly four intended failures ([RED](https://github.com/apathoid/role-orchestrator/actions/runs/48861512488/job/150253382209)). Production checkpoint `dd70bf19e8d89f5775b43ea7c7b0383edad71266` passes unchanged eight R3 scenarios ([GREEN](https://github.com/apathoid/role-orchestrator/actions/runs/48862059386/job/150255342297)), 971/971 integration, 1161/1161 root (14 foundation, 31 core, 141 provider contracts, 971 integration, 4 acceptance), 16/16 Linux PTY. All five workflows SUCCESS: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48862059442), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48862059386), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48862059370), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48862059334), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48862059379). The follow-up adds adjacent controls and requires its own exact-SHA CI.

| Finding / scenario | Disposition and contract evidence |
| --- | --- |
| P1-01 / R33R3-T01 | CONFIRMED / FIXED. Ordinary final admission previously treated empty pending/nonterminal sets as closure even when the Decision explicitly selected an authorized unreserved historical Action. Matched ordinary and lost-ACK cases preserve the subsequent Worker invocation and Controller Assessment; no automatic restoration of untouched historical work. Ordinary checks applicable selected nonterminal work after acknowledged withdrawal; do not replace the ordinary fast path with the conservative durable-history reconstruction. |
| P1-02 / R33R3-T02 | CONFIRMED / FIXED. Reconstruction now incorporates the final Decision's own cancellation set before testing admission-boundary closure. With no reservation, withdrawal closes the selected Action even before its technical cancellation record. The original exact Assessment finishes at the exhausted budget, no additional model call. Nonterminal reservations still require actual settlement and late outcomes cannot prove earlier closure. |
| P2-01 / R33R3-T03 | CONFIRMED / FIXED. An actual restarted reserved/not_sent predecessor, with original identity and charge, previously committed failed/not_sent during Catalog rejection but returned false. The existing dispatch/recordAction/defer boolean now denotes a confirmed terminal Attempt, whether execution was sent or locally settled. Both provider failure and Catalog rejection release after_terminal, not after_model_acceptance; no Attempt means false. Await the acknowledged transition, propagate Store errors, use no extra loads or commits. |
| P2-02 / R33R3-T04 | CONFIRMED / FIXED. Resolve target identity and exclude rejected admissions of the corresponding Decision from selected recovery targets and historical final applicability. Do not revoke an earlier accepted Action or a valid existing reservation. Matched conflict cases preserve rejection attribution and avoid dispatch of the original Action on the rejected selection. |
| R33R3-T05 | Additional controls in resume.test.js: retired Controller management-only recovery, later valid reselection after identity conflict, idempotent same-content admission and rejected-without-Attempt predecessor under both wait policies. Retain prior C12R.1/C33/R1/R2/R2.1/R2.2/R2.3 controls. Follow-up exact-SHA regression is the evidence for these added cases. |

### Adjacent boundary audit and limitations

Only orchestrator.js and action-round.js change production. No Core, Store, Provider, Host, persisted schema or model-facing change. A specific rejected admission is not technical Action rejection; the latter, durable withdrawal, current terminal Attempt and later Controller/user fences retain their existing meaning. Recovery candidates still include earlier authorized unsent reservations and previously selected work; the last Decision rejection filter does not change candidate authority globally. Actual dispatch is still subject to authority, scope, cancellation and resources. A known nonterminal reservation is not terminal evidence; no new Attempt is constructed from a rejection without a reservation. The completion signal is used by both dependency and next_completion paths; all_requested still awaits the selected promises and propagates storage failure. Existing explicit model acceptance, unknown-effect preservation, independent work, queue and stale Stop, late writers, exact redelivery, and delivery/context tests remain unchanged.

This is targeted parity of confirmed boundaries, not a proof of every possible interleaving. Durable final applicability deliberately remains conservative where the history cannot establish an applicable closure; no new persisted execution-obligation registry or speculative reconstruction of in-memory pending tasks. T01/T04 actual SIGKILL at Decision publication were not separately repeated; their public scoped Store lost-ACK paths and the actual T03 process restart are distinct evidence. The extra cross-product of prior live reservations with later rejected attempt targets, or every possible terminal publication fault, was not independently exercised. Existing controls and unchanged authority/replay paths support the narrow change; no exhaustive claim.

### Matched comparative verification

`scripts/c33r1-contract-comparison.mjs` archives the exact R2.3 baseline and replays the eight unchanged behavioral reproducers, requiring four expected assertion failures and four passes. Existing B/C/R1/R2/R2.1/R2.2/R2.3 comparisons remain. [Actual R3 comparison](https://github.com/apathoid/role-orchestrator/actions/runs/48862059370/job/150255342354), Node 24.21.0:

| Scenario | Store loads R2.3/R3 | Commits R2.3/R3 | Invocations R2.3/R3 | Lookups R2.3/R3 |
| --- | --- | --- | --- | --- |
| Direct | 4/4 | 6/6 | 1/1 | 0/0 |
| Historical final recovery | 2/2 | 3/3 | 0/0 | 0/0 |
| Final+wait closed history | 2/2 | 1/1 | 0/0 | 0/0 |
| Historical reselection | 12/12 | 8/8 | 2/2 | 0/0 |
| Reserved predecessor | 16/16 | 11/11 | 3/3 | 0/0 |

Direct prompt bytes 15380 unchanged. At 64 rounds, loaded-event reads unchanged: 2617 closed final, 25929 historical reselection, 38725 reserved predecessor; corresponding prompt bytes 0, 78765, 89984 unchanged. Open/cancel/close counts also match. These measured fixture paths do not imply zero overhead for every conceivable journal; no extra Store read/commit, provider lookup, or prompt introduced by the fix. Newly restored legitimate work is not overhead.

Native evidence: see [N33](NATIVE_ACCEPTANCE.md); user-supplied observations are functional/partial only, exact runtime SHA unconfirmed. No new paid or native trials, no private diagnostics in Git. C32 A217 PARTIAL / OPEN, C32.4 NO CHANGE. Recommend engineering closure after exact follow-up CI and independent review, not expansion into C34. No PR, merge or release authorization.

Follow-up verification: an intermediate comparator edit `b8a4e8c5f12cd77548a3fd6817cac68b7a8a9d59` accidentally expanded a literal regex end anchor during text replacement; corrected in `4f3cac1ea573c795ef2fc85c5fec9df7baf59e1a` with no production change. On that exact SHA [controller-context comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48862890153/job/150258495029) passed the archived R3 RED (four expected failures, four passes) and all nine matched comparisons. [Integration](https://github.com/apathoid/role-orchestrator/actions/runs/48862890543/job/150258371998) was 977/978: all 15 R3 cases passed, but the retained R1 stale foreground Stop queue fixture assumed that the Action named first must win the last slot. Its actual trace shows slow invoked first, so the intended slow queue barrier was unreachable. The fixture now holds whichever Worker actually invokes first and verifies stale Stop, unchanged independent peer, genuine queued Worker, exact durable outcome/artifact, and ownership with the observed queued identity. This is a test-only ordering correction, not a scheduler or production behavior change. The updated exact SHA must pass all five workflows; the failed run is retained as evidence, not counted as GREEN.

## C33-R3.1 — Terminal Dependency Consistency & Engineering Closure (2026-12-11)

Remediation baseline `8e64ed1c3c850c0ec1cd64c2f40217dfb133ac79`, independently accepted R3 fixes, 1168/1168 root, 978/978 integration, 16/16 Linux PTY, five exact-SHA workflows SUCCESS. Scope A218–A234 unchanged. Residual P2-01: **CONFIRMED / FIXED** on actual Application boundaries, not only the original component simulation.

### Evidence and minimal solution

- Tests-only `bf7d2b5f9642c81c70368b920fcaefd6f8175d23`: [RED](https://github.com/apathoid/role-orchestrator/actions/runs/48872646427/job/150292956904), 980/982 integration, exactly two expected missing-invocation assertions (slow-first within recovery and across shared rounds). Both gate-first controls passed.
- Tests-only `e7015d69e68ab76bf0d05a13e0929f5b9a534c4b`: [RED](https://github.com/apathoid/role-orchestrator/actions/runs/48873253984/job/150295109673), three intended failures including a predecessor selected only in a later round. That third case demonstrates why a local terminal set and capture of existing pending promises alone are insufficient.
- Production checkpoint `b6e636633816641b46712ce3cd466620b52bbc7b`: [GREEN](https://github.com/apathoid/role-orchestrator/actions/runs/48873852057/job/150297205985), all six R3.1 cases and 984/984 integration pass. The late-selection fixture uses the actual scoped Store for the ownership assertion; its matching positive assertion is replayed with that final fixture on the archived exact baseline. [Archived RED](https://github.com/apathoid/role-orchestrator/actions/runs/48873852229/job/150297206493) confirms three expected failures and two passes, with identical behavioral assertions and no infrastructure failure.
- Root regression 1174/1174 (14 foundation, 31 core, 141 provider contracts, 984 integration, 4 acceptance); Linux PTY 16/16. Zero failures, cancellations or skips. Node 24.21.0, unchanged lockfiles. All five workflows SUCCESS at implementation checkpoint: [static](https://github.com/apathoid/role-orchestrator/actions/runs/48873852269), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/48873852057), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/48873852229), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/48873851958), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/48873851997). Documentation follow-up must have its own exact-SHA CI.

| Scenario | Actual evidence |
| --- | --- |
| R33R31-T01 — two predecessor orders after restart | Actual child process, durable admitted Decision, reserved/not_sent gate, SIGKILL and reopened scoped Store. Missing gate profile produces CAPABILITY_UNAVAILABLE, failed/not_sent, effect none, same Attempt ID and charge, one technical rejection. Witness invocation establishes that the gate completion promise has settled (including pending deletion); slow awaits the witness. Both orders now invoke historical exactly once after both terminal receipts, retain untouched historical isolation, and release ownership. |
| R33R31-T02 — shared rounds, both orders | Ordinary Controller rounds, next_completion and later acknowledged withdrawal of dispatched gate. Witness in the dependent's round consumes the shared gate completion before slow can finish. Both orders preserve actual unknown effect, one gate Attempt and one dependent invocation, no false deferral. |
| R33R31-T02 — later-selected predecessor | An earlier unreserved historical gate is not in the dependent's round snapshot or pending map. The model selects it in a later Decision; it completes and is withdrawn while slow waits. Dependent invokes once after both receipts; exactly one same-revision confirmation for the previously unobserved terminal fact. Scoped writer is released. |
| R33R31-T03 — confirmation fault | Identical later-selection scenario with Store refusing that same-revision acknowledgement. STORE_UNAVAILABLE propagates; no dependent reservation, invocation, synthetic outcome, false deferral or extra Controller invocation; writer released. |
| Retained controls | Existing C33-R3 rejection-without-Attempt (both wait policies), explicit model acceptance, ordinary terminal failure, unknown effects, cancellation and scoped recovery tests pass. No broad repeat of the C33 audit or exhaustive interleaving claim. |

Root cause: a round's initial terminal set is a snapshot while pending is shared and deletes completed tasks. A delayed edge therefore could lose acknowledged completion and reenter dispatch, whose authority check correctly rejects the withdrawn or technically rejected predecessor. A terminal receipt and permission to execute again are separate facts.

The chosen small combination (C) updates the existing round-local terminal set on true completion before pending deletion, borrows existing completion promises for each consumer's edges before the first wait, and retains their errors. False remains nonterminal; a removed false task retains the existing fresh-dispatch check. The late-selection reproducer requires the existing Application boundary as well: when dispatchWorker's normal read reveals an already terminal Attempt, re-read under mutation serialization and acknowledge that exact revision with the existing commit path before reporting true. This is a rare evidence-only confirmation, not new execution authority. No provider lookup/open/invoke, new event, preparation or reservation is required for it. Aborted work remains fenced; ordinary admission and dispatch authority checks remain in place. No global or persistent completion registry, new scheduler, Core/Store/Host/Provider changes, or model-facing/schema change. Retained per-edge promises are bounded by the consumer's unresolved edges and released with its task; the round-local terminal set grows only with observed terminal Actions. No new history traversal.

### Comparative and closure

The existing comparator archives the exact R3 baseline, replays the final five matched Application reproducers, and retains all older comparisons. At Node 24.21.0, all nine matched R3/R3.1 fixtures agree on loads, commits, open/invoke/cancel/close/lookup, prompt bytes and loaded-event accesses:

| Scenario | Loads | Commits | Invocations | Lookups |
| --- | --- | --- | --- | --- |
| Direct | 4/4 | 6/6 | 1/1 | 0/0 |
| Historical final recovery | 2/2 | 3/3 | 0/0 | 0/0 |
| Final+wait closed history | 2/2 | 1/1 | 0/0 | 0/0 |
| Historical reselection | 12/12 | 8/8 | 2/2 | 0/0 |
| Reserved predecessor | 16/16 | 11/11 | 3/3 | 0/0 |

Direct prompt bytes 15380 unchanged; 64-round loaded-event accesses 2617 / 25929 / 38725 and prompt bytes 0 / 78765 / 89984 unchanged in the respective historical paths. The actual late-selection boundary deliberately adds one serialized read and same-revision confirmation (proved by the new test), not a new inference or journal event. A failed confirmation is a Store error; visibility alone is not acknowledgement. These measurements do not imply zero allocation or timing overhead on all possible histories.

A218–A234 engineering PASS at the implementation checkpoint. Native dispositions are unchanged (N33-01/04/08 reported functional evidence, N33-06 PARTIAL, remaining UNVERIFIED, exact candidate native acceptance UNVERIFIED in the relevant part). No new paid or native trials; no mandatory user experiments. C32 A217 PARTIAL / OPEN, C32.4 NO CHANGE. No proven remaining material contract violation in this targeted work. Recommend final independent review and engineering closure of C33, then PR only with separate authorization. Do not start C34, merge, or release. Do not reopen C33 for merely hypothetical interleavings, exhaustive combinations, native gaps or speculative optimization.
