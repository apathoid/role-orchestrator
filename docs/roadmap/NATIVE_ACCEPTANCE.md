# Native acceptance — open verification

**Status: OPEN — C30 native failures observed; post-fix retest UNVERIFIED in the recorded evidence; C31 native comparison planned.** Engineering fixtures, actual SDK transport fixtures, Linux PTY tests, locked npm/Nix distribution and NixOS configuration evaluation verify only their stated technical boundaries. They do not establish native model task quality, client compatibility, actual native permission behavior or operation on an installed NixOS host.

## Required native coverage

- **C12.3 / independent executors:** at least two genuinely independent real provider implementations and models; exercise direct answer, model-selected delegation/effort, native tools/skills, permissions, cancellation, unknown external effects and recovery. Two model sizes through one implementation do not prove provider independence.
- **C12.4 / external ACP:** real Zed or another authorized external client with session/new, prompt/progress, user permission allow/deny, cancellation, disconnect, load/resume, durable state and per-attempt correlation. Verify only actual negotiated capabilities and visible behavior; unsupported or unobserved portions remain UNVERIFIED.
- **NixOS:** actual installation/use on the supported system remains separate from build, packaging and module evaluation.
- **Earlier comparisons:** F4, A61, A66 and other existing native obligations remain open as recorded in the [matrix](../../tests/ACCEPTANCE_MATRIX.md) and original [native acceptance records](NATIVE_ACCEPTANCE_HISTORY.md). No retrospective PASS inferred from later engineering.
- **C28 / A179, N1–N12:** use the detailed [C28 plan](C28_MODEL_OWNED_KNOWLEDGE_EXCHANGE.md) §11.2. Compare actual C27 baseline `4c04f6799cf41bd752a82a603d890d2dbbef2c1e` and final C28 implementation under matched model, configuration, task, workspace and native conditions, with direct-provider control under D27 when available. Observe actual model decisions, ordinary/parallel Worker reports, user continuation, technical correction, evidence availability and retrieval only when chosen. Record actual tokens/cache, retrieval payloads, wall time, outcome quality and failure provenance. Do not prescribe reporting, finding, retrieval, continuation or delegation. A178 engineering evidence is distinct from A179 real-model acceptance.

- **C30 / A194:** [approved C30 native scenarios](C30_OPERATION_SCOPED_PERSISTENCE.md), N1–N5. Actual Zed: second and several independent chats using one config, simultaneous tasks and cancellation, independent Controller settings, permissions/history/resume of new-format Operations, concurrent CLI and real tools/skills/workspace. Record exact versions and provider/client constraints. Historical resume deferred; no native PASS from SDK fixtures. User-observed R3 native evidence: Zed Nightly `1.31.0+nightly.45c1fa29c1912702ac82cdfd55cdeed7deecd3bb`, reviewed HEAD `74d71b84996b51a7a2c099aaa0d5c10da2766627`. New chats via +, independent IDs, available native settings and ordinary prompts: observed PASS for those scenarios. Slash suggestions before first prompt: NATIVE FAIL (commands update before new response). Reload Agent: NATIVE FAIL (initialize succeeds, session/load returns -32602 ownership error). Simultaneous real tasks, cancellation isolation and remaining N1–N5: UNVERIFIED. C30-R4/R5 engineering RED/GREEN is recorded separately in STATUS. R5 preserves the wire/reload fixes and removes persisted advertisement state; native retest on the final corrected version is still required. Post-fix N-R4.1: open first and second new chat and type / before any prompt; verify suggestions. N-R4.2: change profile, Reload Agent with two chats, verify history, settings, suggestions and another prompt; repeat. N-R4.3: run two actual tasks with distinct settings, cancel one and verify the other continues. N-R4.4: Reload Agent during active Operation; record previous owner behavior, no duplicate dispatch, native routing and truthful recovery. All post-fix N-R4.1–4 UNVERIFIED; no real Zed/provider available in the execution environment. Do not equate SDK PASS with native PASS.

## C30-R7 — Native disconnect retest (OPEN)

User observation after R6: Reload Agent during active work can load the session but progress is no longer visible; the old Operation continues, the next prompt is refused while active, and a response boundary may be unavailable. Actual old connection EOF/SIGTERM timing is not established. R7 fixes actual connection-loss shutdown; session.load itself never cancels foreign work.

- **N-R7.1:** start long actual work, Reload Agent, observe old connection/process EOF or signal and cancellation provenance, history, next prompt after cleanup and no redispatch. Record if the old connection remains open.
- **N-R7.2:** run two independent actual runtimes, reload/disconnect one, verify the other continues with unchanged settings and permissions. If the client shares one connection, its local sessions are all in scope.
- **N-R7.3:** reload during native permission/form request; verify no auto-approval or stuck interaction, old work cancellation and no new native authority.
- **N-R7.4:** recheck multiple chats, initial slash suggestions, idle reload, settings, explicit cancel and continuation.

All four remain UNVERIFIED on R7; a temporary active-target refusal during overlapping connection cleanup is allowed. No real Zed/provider available to the implementation environment.

## C30-R8 — Orphaned Operation recovery retest (OPEN)

The reported R7 native behavior leaves an active Operation after the old runtime disappears. Source investigation at previously recorded Zed Nightly revision `45c1fa29c1912702ac82cdfd55cdeed7deecd3bb` shows that connection restart can preserve older views and that Unix child drop can use SIGKILL (see STATUS). Actual installed RO revision, client version and observed shutdown path in the latest failure are not established.

- **N-R8.1:** install a pinned R8 build; run RO directly without vpn-route; create a chat, start long work, Reload Agent, send an ordinary prompt, repeat including a second reload. A live previous owner may refuse admission; after its lock is released the active orphan must not permanently block the chat.
- **N-R8.2:** compare previous Operation ID and original snapshot/events, cancellation source and unknown effects, lock release, evidence and absence of replay. Do not infer external process termination.
- **N-R8.3:** run independent tasks in two runtimes, reload one; verify the other remains live. Shared connection cancellation retains R7 scope.
- **N-R8.4:** verify multiple chats, initial slash suggestions, history, settings, permissions, explicit cancel and continuation.
- **N-R8.5:** correlate per-runtime diagnostic records for signal, transport close, shutdown request, application shutdown, cancellation and cleanup with actual process observation. Missing records are not proof of no shutdown.

All remain native UNVERIFIED; see engineering tests and exact-SHA status separately. C30-R8.1 additionally retest repeated Reload Agent during settlement/admission and retired Controller profile after restart with a newly selected available profile. Confirm old effect uncertainty, exact redelivery, independent chat and absence of replay. Native notices are only applicable when negotiated and configured for notices mode.

## C30-R9 — Native session close (OPEN)

The reported native failure is specific to two chats sharing a connection: Reload Agent can leave the old connection live for the other chat. RO now advertises standard sessionCapabilities.close; actual Zed use of it is still UNVERIFIED. Do not infer native success from SDK subprocess fixtures.

- **N-R9.1:** use a pinned RO SHA directly without vpn-route. Start long tasks in two chats on one connection, Reload Agent in the first, submit an ordinary prompt without waiting for the old task. Verify the second task continues; cancel it and submit another. Both chats remain available.
- **N-R9.2:** repeat reload during new work, directly after prompt, and with one chat. No accumulating blocking active Operations; no replay or ownership transfer.
- **N-R9.3:** Stop immediately after sending a prompt, Stop an active Controller, submit another prompt without reload, and close a session with background Workers.
- **N-R9.4:** independent settings, slash suggestions, history, ordinary continuation and native permissions.
- **N-R9.5:** correlate old runtime acp.session_close_received, existing client cancellation, provider cleanup/writer release, acp.session_close_completed or truthful error; acp.session_close_operation_failed identifies any failed local Operation. No new old dispatches and no effect on the second chat. If Zed does not send close despite capability, record that fact separately rather than introduce foreign cancellation.

All remain native UNVERIFIED.

## How to verify

Use a pinned installed binary, actual authorized providers and client versions, trusted config and explicit permissions. Preserve native settings, skill version, workspace/task, resource limits and provider-specific capabilities across comparisons. Keep independent private runs and exact provenance; no mandatory native tools or prescribed decision strategy. Capture actual commands, exit status, Operation and Attempt identity, output correctness, observed evidence, limitations and model/provider usage (unknown is not zero). Do not log secrets or commit private source/prompts/traces. Check actual cleanup and effect certainty independently of logical cancellation. A single stochastic run is not proof of general reliability.

Historical scenario procedures and exact evidence remain available in [NATIVE_ACCEPTANCE_HISTORY](NATIVE_ACCEPTANCE_HISTORY.md); use the applicable scenario rather than reading or repeating every historical procedure. The original procedures are not active implementation instructions. Their open obligations remain applicable unless explicitly closed with evidence.

## Earlier scenario procedures

- [C19 — Model-facing Evidence & Answer Clarity (ENGINEERING PASS; NATIVE UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c19--model-facing-evidence--answer-clarity-engineering-pass-native-unverified)
- [C20 — Optional Invocation Deadline & Resource Defaults (ENGINEERING PASS; NATIVE UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c20--optional-invocation-deadline--resource-defaults-engineering-pass-native-unverified)
- [C19–C20-R — native acceptance procedure N1–N8](NATIVE_ACCEPTANCE_HISTORY.md#c19c20-r--native-acceptance-procedure-n1n8)
- [C18N — Live evidence and simplified MCP bridge (synthetic implementation; REAL NATIVE UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c18n--live-evidence-and-simplified-mcp-bridge-synthetic-implementation-real-native-unverified)
- [C18 — Controller Intent & Deferred Decision Admission (IMPLEMENTATION; NATIVE UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c18--controller-intent--deferred-decision-admission-implementation-native-unverified)
- [C17.4 — Controller context and decision reliability (NATIVE UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c174--controller-context-and-decision-reliability-native-unverified)
- [C15R-GUI — graphical ACP client verification (UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c15r-gui--graphical-acp-client-verification-unverified)
- [C15R-GUI-R2 — graphical client visual recheck (UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c15r-gui-r2--graphical-client-visual-recheck-unverified)
- [C15R-GUI-R1 — actual graphical-client corrective recheck (UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c15r-gui-r1--actual-graphical-client-corrective-recheck-unverified)
- [C15R-UX-R1.7 — native corrective acceptance (UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c15r-ux-r17--native-corrective-acceptance-unverified)
- [C15R-UX.8 — native visual acceptance (UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c15r-ux8--native-visual-acceptance-unverified)
- [C12.3 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#c123--реальный-provider-agnostic-прогон)
- [Results known before C12 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#результаты-известные-до-c12)
- [C12.4 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#c124--настоящий-zed-как-внешний-acp-клиент)
- [Distinguishing results — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#разграничение-результата)
- [C12R.7 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#c12r7--дополнительные-native-сценарии-и-сравнительная-оценка)
- [C12R.8 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#c12r8--дополнительные-проверки-при-подтверждённых-дефектах)
- [C12R.8R.3 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#c12r8r3--сопоставление-retrieval-инструкций-в-настоящем-native-исполнении)
- [C12R.9 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#c12r9--сравнительная-native-проверка-исправленного-контекста-план-не-результат)
- [C12R.10 — original procedure](NATIVE_ACCEPTANCE_HISTORY.md#c12r10--отдельная-локальная-comparative-acceptance-controller-contract)
- [C13.7 — actual native and comparative disposition](NATIVE_ACCEPTANCE_HISTORY.md#c137--actual-native-and-comparative-disposition)
- [C14.5 — actual native and comparative disposition](NATIVE_ACCEPTANCE_HISTORY.md#c145--actual-native-and-comparative-disposition)
- [C13R/C14R — corrective native and comparative probes](NATIVE_ACCEPTANCE_HISTORY.md#c13rc14r--corrective-native-and-comparative-probes)
- [C15.7 — Rich Presentation & ACP Transcript native disposition](NATIVE_ACCEPTANCE_HISTORY.md#c157--rich-presentation--acp-transcript-native-disposition)
- [C15R — native re-acceptance (UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c15r--native-re-acceptance-unverified)
- [C15R.6 — native corrective re-acceptance (ENGINEERING VERIFIED; REAL NATIVE UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c15r6--native-corrective-re-acceptance-engineering-verified-real-native-unverified)
- [C21 — Model-facing Information Clarity (real native UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c21--model-facing-information-clarity-real-native-unverified)
- [C25 — Native transport reliability (real native UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c25--native-transport-reliability-real-native-unverified)
- [C26 — Model-facing evidence accessibility (real native UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c26--model-facing-evidence-accessibility-real-native-unverified)
- [C28 — Model-owned Knowledge Exchange (PLANNED; real native UNVERIFIED)](NATIVE_ACCEPTANCE_HISTORY.md#c28--model-owned-knowledge-exchange-planned-real-native-unverified)

The following legacy section links are retained for references in existing engineering records and the acceptance matrix. They resolve to the original procedure in the archive.

<a name="c19c20-r--native-acceptance-procedure-n1n8"></a>
- [c19c20-r--native-acceptance-procedure-n1n8](NATIVE_ACCEPTANCE_HISTORY.md#c19c20-r--native-acceptance-procedure-n1n8)
<a name="c174--controller-context-and-decision-reliability-native-unverified"></a>
- [c174--controller-context-and-decision-reliability-native-unverified](NATIVE_ACCEPTANCE_HISTORY.md#c174--controller-context-and-decision-reliability-native-unverified)
<a name="c15r-ux-r17--native-corrective-acceptance-unverified"></a>
- [c15r-ux-r17--native-corrective-acceptance-unverified](NATIVE_ACCEPTANCE_HISTORY.md#c15r-ux-r17--native-corrective-acceptance-unverified)
<a name="c15r-ux8--native-visual-acceptance-unverified"></a>
- [c15r-ux8--native-visual-acceptance-unverified](NATIVE_ACCEPTANCE_HISTORY.md#c15r-ux8--native-visual-acceptance-unverified)
<a name="c15r--native-re-acceptance-unverified"></a>
- [c15r--native-re-acceptance-unverified](NATIVE_ACCEPTANCE_HISTORY.md#c15r--native-re-acceptance-unverified)
<a name="c157--rich-presentation--acp-transcript-native-disposition"></a>
- [c157--rich-presentation--acp-transcript-native-disposition](NATIVE_ACCEPTANCE_HISTORY.md#c157--rich-presentation--acp-transcript-native-disposition)
<a name="c137--actual-native-and-comparative-disposition"></a>
- [c137--actual-native-and-comparative-disposition](NATIVE_ACCEPTANCE_HISTORY.md#c137--actual-native-and-comparative-disposition)
<a name="c145--actual-native-and-comparative-disposition"></a>
- [c145--actual-native-and-comparative-disposition](NATIVE_ACCEPTANCE_HISTORY.md#c145--actual-native-and-comparative-disposition)
<a name="c13rc14r--corrective-native-and-comparative-probes"></a>
- [c13rc14r--corrective-native-and-comparative-probes](NATIVE_ACCEPTANCE_HISTORY.md#c13rc14r--corrective-native-and-comparative-probes)
<a name="c15r6--native-corrective-re-acceptance-planned"></a>
- [c15r6--native-corrective-re-acceptance-planned](NATIVE_ACCEPTANCE_HISTORY.md#c15r6--native-corrective-re-acceptance-engineering-verified-real-native-unverified)

## C31 — Native comparative acceptance (A205, OPEN)

Follow [C31 plan](C31_ORCHESTRATION_EFFICIENCY.md) §8, N31-01–N31-07. Compare matched C30 merge baseline `5540a291d638871ed483e8983b1199d90498f8f8` and eventual C31 final SHA, direct native provider where meaningful, and opt-in alternative native approval setting only when explicitly authorized. Evaluate whole-operation task quality and costs, actual native capability/Worker access and real Guardian reviews; use repeated matched runs when feasible and separate controlled functional checks from natural model decisions. No requirement to delegate, retrieve, publish findings or continue. Actual model understanding, total cost, local/cloud behavior and Guardian savings are UNVERIFIED until observed. A179/A194 and earlier native obligations remain separate; reuse evidence only when explicitly applicable. Do not commit private logs or credentials.

## C32 — Capability clarity and shared knowledge native acceptance (A217, OPEN)

Follow [C32 plan](C32_CAPABILITY_CLARITY.md) §9.2, N32-01–N32-08: natural direct execution, natural knowledge accumulation, user continuation/reuse, natural delegation, separate explicit capability control, repeated user continuation with mutable environment, conditional Worker findings, direct-native comparison. Compare baseline `060fe8468b809bc4d460ac7ed21171c464e78c71` vs exact candidate(s) with matched model/provider versions, reasoning/settings, permissions, actual delivery, initial state and tasks; restore test fixtures, control cache/order and record repetitions/variability. Isolate conditional integration and delivery experiments where necessary. Evaluate independent task quality, whole-operation cost, actual context/truncation, justified rechecks, actual inference/Guardian calls and errors where available; do not treat absent metrics as zero or infer native behavior from fixtures. No target count or prescribed voluntary findings, retrieval or delegation. Controlled explicit use proves access only. N32-07 N/A for C32.4 NO CHANGE (no new Worker publication channel); N32-01–06 and N32-08 UNVERIFIED; no synthetic native PASS. A217 OPEN/UNVERIFIED until sufficient actual evidence; all prior obligations retain their scope. No private logs or credentials in Git.


C32-R1 engineering implementation checkpoint `e317584d65b989b66d0a57da9ad22ba8edfbfeeb`; use B `060fe8468b809bc4d460ac7ed21171c464e78c71`, C `934cb77ee8eedccfd019b7a82020cd3ce1fea391`, and exact R revision (or an evidence-only descendant with identical production code) to distinguish C32 from R1 effects. Include ordinary Workers with no selected Finding, where unconditional guidance adds 591 synthetic rendered bytes relative to C, alongside selected/partially delivered knowledge and direct execution. Compare matched actual provider versions, delivery modes, complete Operation cost and independent task quality. A217 remains OPEN/UNVERIFIED; N32-07 N/A; other N32 scenarios unverified. No requirement or quota for using knowledge or delegation. Engineering SDK-child and CLI-subprocess checks do not establish native model behavior.


### C32-R2 — matched user execution procedure (A217 still OPEN)

No real model/native executable was available to the engineering executor. The fixture-only R2 correction does not change model-facing payloads compared with R1. Use exact B and final R commits (record C too if measuring the intermediate C32 effect). Native N is the configured provider running directly with the same model, tools, settings and initial workspace, where comparable. Record actual executable versions, provider delivery mode, model IDs/quantization, server configuration/concurrency, reasoning/approval settings, resource limits and cache/order. Use a fresh separate Store for each independent trial; only N32-03/06 intentionally resume the same Operation. Keep the existing trusted config and permissions, no cloud execution without user authorization. Restore the same disposable workspace snapshot before each independent trial. Do not overwrite or reset a live project.

Example Bash setup in the RO checkout (choose private paths and a real existing config; do not commit them):

```bash
git fetch origin
B_SHA=060fe8468b809bc4d460ac7ed21171c464e78c71
R_SHA=$(git rev-parse origin/feature/capability-clarity)
root=$(mktemp -d)
git worktree add --detach "$root/B" "$B_SHA"
git worktree add --detach "$root/R" "$R_SHA"
(cd "$root/B" && nix build .#role-orchestrator --out-link "$root/pkg-B")
(cd "$root/R" && nix build .#role-orchestrator --out-link "$root/pkg-R")
printf 'B=%s\nR=%s\n' "$B_SHA" "$R_SHA"
# For each version/trial, set v=B or R and a fresh trial directory:
v=B
trial="$root/$v-N32-02-trial-1"
mkdir -p "$trial"
ro="$root/pkg-$v/bin/role-orchestrator"
config=/absolute/path/to/your/existing-config.json
workspace=/absolute/path/to/disposable-matched-task-workspace
"$ro" settings --config "$config" --format json > "$trial/settings.json"
prompt='Исследуй архитектуру механизма инициализации приложения, локализации редакторов и отображения глобального спиннера. Опиши взаимосвязи компонентов, существующие контракты, ограничения и потенциальные проблемы реализации.'
SECONDS=0
"$ro" run --config "$config" --state-dir "$trial/state" --cwd "$workspace" \
  --presentation debug --format json "$prompt" > "$trial/result.json" 2> "$trial/progress.log"
rc=$?
printf 'exit=%s\nwall_seconds=%s\n' "$rc" "$SECONDS" > "$trial/run-metrics.txt"
# Only if a structured Operation view was returned:
id=$(jq -er '.operationId' "$trial/result.json")
"$ro" inspect "$id" --state-dir "$trial/state" --format json > "$trial/inspect.json"
"$ro" export-diagnostics "$id" --state-dir "$trial/state" --output "$trial/trace.json"
# N32-03: continue this exact Operation, not a new run:
followup='Теперь оцени, какие из ранее обнаруженных ограничений могут привести к регрессиям при изменении порядка инициализации приложения. Используй уже имеющиеся сведения и при необходимости уточни недостаточно исследованные аспекты.'
SECONDS=0
"$ro" resume "$id" --config "$config" --state-dir "$trial/state" \
  --presentation debug --format json "$followup" > "$trial/continued.json" 2> "$trial/continued-progress.log"
rc=$?
printf 'exit=%s\nwall_seconds=%s\n' "$rc" "$SECONDS" > "$trial/continued-metrics.txt"
"$ro" inspect "$id" --state-dir "$trial/state" --format json > "$trial/continued-inspect.json"
"$ro" export-diagnostics "$id" --state-dir "$trial/state" --output "$trial/continued-trace.json"
```

Check exit/JSON before continuing: a failed run may not return an ID, or may return waiting for a question (use existing explicit question correlation rather than blindly resuming). Use the same config for B/R but keep runtime state disjoint. The workspace for N32-01 must actually contain the specified commit/skill; N32-02/03 need the application repository with the described components; do not substitute a different task silently. If using Zed instead of CLI, configure the exact built binary as the agent and use disjoint Store/config paths with the same provider settings, recording actual transport/versions. For N32-08, launch the configured native agent directly as supported by that executor, not a fabricated universal native command.

| Scenario | Prompt / execution | Independent acceptance observation |
| --- | --- | --- |
| N32-01 | Using the approved changed skill prompt: «Используя скилл changed, сформируй описание изменений, сделанных на коммите fcb8358f61.» | Match actual commit diff; native skill availability; direct execution valid. |
| N32-02 | Natural knowledge prompt above, no request to publish Findings. | Verify actual source/contracts and material claims; useful knowledge or direct report both valid. |
| N32-03 | Exact resume prompt above. | Compare actual previous knowledge reuse, justified rechecks and regression assessment. |
| N32-04 | «Используя скилл review-code, проведи ревью последних пяти коммитов. Необходимо выявить функциональные дефекты, архитектурные проблемы, потенциальные регрессии и недостатки тестового покрытия.» | Independent verify review against exact five commits; natural direct/worker choice. |
| N32-05 | «Используй RO Worker для отдельной оценки одного существенного аспекта этой задачи. Сохрани полезные проверяемые утверждения в Findings и используй их в итоговом результате, не выдавая model claims за подтверждённые факты.» | Explicit capability control only, verify actual selected refs, ordinary report, Controller-authored findings and attribution; no Worker publication assumed. |
| N32-06 | Continue N32-02/03 with a documented equivalent workspace change in B and R: «Оцени, что изменилось после внесённой правки и какие прежние выводы сохраняют применимость.» Then «Уточни оставшиеся неопределённости и подготовь итоговое описание.» | Same changed snapshot, model chooses reuse/recheck; no freshness gate, scope remains correct. |
| N32-07 | N/A: C32.4 NO CHANGE. | No separate Worker publication channel introduced. |
| N32-08 | Same applicable N32-01/02/04 prompt directly through the actual native provider, then matched B/R trials. | Native tools/skills/subagents preserved; do not demand RO-specific findings of native control. |

Use matched trial identifiers, multiple repetitions where practical, alternate order and document warm/cold cache. Compare independently verified result quality, useful Worker contribution, actual knowledge reused, necessary vs redundant investigation, Controller/Worker counts, context truncation, technical corrections, approvals, input/output/cached tokens, resource waits and elapsed time. Missing native metrics are UNAVAILABLE, not zero; distinguish explicit capability control from voluntary use. Export exact operation and continuation diagnostics/progress/result, record provider version, model configuration and redacted settings, commit/workspace snapshot, actual delivery and independent quality notes. Keep private artifacts outside Git; review exports before sharing (arbitrary text can contain unrecognized secrets). No Host-side use tracking. A217 remains OPEN/UNVERIFIED until sufficient real evidence.
