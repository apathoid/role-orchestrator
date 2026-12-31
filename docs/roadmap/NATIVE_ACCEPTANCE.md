# Native acceptance — open verification

## C36-R20 native acceptance

N36-01–21 remain open for the final installed revision. Verify actual client/provider versions, model, approval settings, confirmed native session transitions, Stop and resumed input, current permissions and visible tool details after changed or omitted capture, plus supported compaction, scoped context retrieval and concurrent independent chats. The controlled SDK, HTTP MCP, file-backed Store and CLI regression fixtures are engineering evidence, not proof of installed native provider memory, actual remote resource release, inference quality or consent behavior in a particular GUI. The full matched real-provider A–E comparison remains UNVERIFIED.

## C36-R12 native acceptance

Use the installed final build and record its revision, client and provider versions, current model and approval settings, and observed session transitions. SDK peer tests establish wire behavior at their controlled boundaries. Installed providers and interactive clients require separate observations.

The [N36-01–21 cases](../../tests/ACCEPTANCE_MATRIX.md#n36-0121-native-acceptance) include Zed progress ordering, addressed Stop, reopening the same Operation, compatible profile changes and an independent concurrent chat. Verify a live tool under the current approval settings after a provider switch and return. Test native compaction when the installed provider exposes it, with exact retrieval of a saved original, and verify separate Controller and Worker sessions. Record quiet and stopped turns in the direct Codex CLI and external ACP client paths.

## C36-R10 native acceptance

The SDK peers and subprocess fixtures exercise restoration, configuration, Stop and readiness at the local process boundary. Follow [N36-01–21](../../tests/ACCEPTANCE_MATRIX.md#n36-0121-native-acceptance) for outstanding compound scenarios, including client reopen, model and provider switching, compaction and cost. Earlier installed-provider evidence remains tied to the observed build.

On the integrated candidate worktree, Codex ACP 2.18.0 confirmed Sol → Astra → Sol and OpenCode 2.6.7 confirmed `hy4-flash-free` → `deepseek-v4.1-flash-free` → `hy4-flash-free`. Each disposable SDK-client test observed a cancelled prompt, an acknowledged close, a restart and resume. Each kept one binding and three exact saved answers. A separate Codex ACP run confirmed medium → low → medium, with the same lifecycle and three exact answers. Terminal CLI with Codex ACP delivered one new and one resumed start on stderr and two exact answers in JSON stdout for the same Operation. SDK version was 2.12.1.

Remaining user acceptance scenarios:

- In a disposable Zed chat, verify one startup line before live output, press Stop on an active turn, send a new message, then reopen the same chat and repeat with a compatible profile. Check that the next turn uses the current model and permissions and can explicitly retrieve the original.
- Switch providers in the disposable Operation and back. Verify a current bridge tool call, scope of the permission prompt, explicit retrieval of the saved original, and a fresh session across incompatible routes. If supported, remove only the disposable native session and verify one fallback and one prompt.
- Exercise native compaction with and without a summary, separate Controller and Worker sessions, and two chats with overlapping work. Verify that an original can still be fetched and that history replay produces no live notification or authorization.
- Run the terminal with the installed direct CLI backend as well as ACP, including a long quiet turn and Stop. Record provider usage and cache only when reported. Use the managed SDK timing barriers for Stop during a specific setter.

## C36-R9 native acceptance

On `de955f40a35f48da423c1af2710e28c21c9b0339`, Codex ACP 2.18.0 and OpenCode 2.6.7 each passed nine exact saved-marker responses, with one native binding per Operation across ordinary continuation, addressed Stop and Stop followed by restart. A separate Codex ACP test confirmed medium → low → medium by native readback, including Stop and restart on Sol. A separate OpenCode test confirmed hy4-flash-free → deepseek-v4.1-flash-free → hy4-flash-free by native readback under the same conditions. Both single-Operation tests saved three exact marker responses. A terminal CLI run against Codex ACP printed one new and one resumed start on stderr, with exact responses and the same Operation on JSON stdout. Zed interaction, native compaction and provider usage remain unverified.

Managed SDK peers exercise restoration, selected model readback, isolation and ordered prompt delivery. Real provider and GUI evidence is tracked separately against N36-01–21. A successful peer test cannot verify commercial model availability, native memory after compaction, or the Zed Stop button.

Disposable Codex ACP 2.18.0 and OpenCode 2.6.7 probes on an intermediate worktree observed native resume, prompt and close traffic, and cancellation before a follow-up. Inspection of their disposable Stores found five exact persisted answers for Codex and four for OpenCode, with one distinct native binding per answering Operation. The probe's live string check included progress text and could not measure answer equality. The Codex probe later received a native refusal. Its two configured model selectors were Sol and Astra. Both OpenCode profiles used the same model. These observations leave C36R9-T59 and R9 confirmation of N36-01–21 open. Reproduce the profile round trip and explicit effort change after Stop and runtime restart, and verify the actual model, exact recall, current bridge and one correlated startup line in both the terminal and Zed. Native compaction, token accounting and real-client behavior remain unverified.

On the post-review candidate, a fresh Codex ACP 2.18.0 probe returned nine exact persisted assessments across three disposable Operations (exit 0) using configured Sol and Astra selectors and an external SDK client. Each Operation retained one confirmed binding. The scenarios were ordinary continuation, addressed Stop, and Stop followed by restarting RO and loading the external chat. The trace confirmed an acknowledged close after cancellation, followed by resume and one follow-up prompt. The probe did not vary effort or measure provider usage.

The same probe on OpenCode 2.6.7 returned nine exact persisted assessments and one binding per Operation (exit 0). Both configured profiles used `opencode/hy4-flash-free`. These post-review probes predate the final readiness admission correction. Cross-model OpenCode, effort, usage, compaction and Zed remain open.

## C36-R7 Controller continuity

The installed ACP SDK 2.12.1 test peer and real LocalStateStore exercise Stop, an acknowledged dispatch expired before ProviderPort invoke, reopen and the subsequent resume, load or method-unavailable fallback. The peer sees two prompts, with the skipped and follow-up inputs each delivered once on the second prompt. The stopped literal is absent from it.

An installed OpenCode 2.6.7 probe with `opencode/hy4-flash-free` and the outer ACP SDK 2.12.1 client exercised ordinary continuation, addressed Stop and Stop with RO restart on a disposable R7 worktree and Store. Text and HTTP MCP each verified six exact persisted answers (exit 0 in each mode). The trace recorded cancelled prompt, acknowledged close and resume before one new prompt. Persisted assessments were used for exact match because the outer client also received presentation text. This probe did not force the Store deadline or attribute recall solely to provider memory.

A separate HTTP MCP probe waited for correlated Worker activity before addressed Stop. The Worker returned cancelled, the Controller resumed, and both of the persisted assessments contained the expected exact marker (exit 0).

Zed UI Stop, the installed-provider Store deadline, pressure-driven selected history in the native prompt, and a second authenticated provider remain unverified. The SDK peer provides controlled evidence for the forced Store order and input boundaries.

## C36-R6 Controller Stop

On `dec9d873bfd715e775d9204f5fce0aa9fceec5f9`, disposable Controller probes used OpenCode 2.5.1 with `opencode/hy4-flash-free` and an outer ACP SDK 2.12.1 client. Text and HTTP MCP modes each covered ordinary continuation, active Stop and active Stop followed by restarting RO. Both modes verified six exact persisted assessments. The native traces showed cancelled prompt, close acknowledgement and resume before the follow-up. The exact-answer check used the persisted assessment, since the outer client also received presentation text.

This is partial C36R6-T32 evidence. Installed-provider saturation and reservation-write timing, Zed UI Stop and a second authenticated provider remain separate checks.

## C36-R5 Stop and reopen

On production checkpoint `d9a27487cb141db3d1e75140333a3f18930454f2`, an outer ACP SDK 2.12.1 client used OpenCode 2.5.1 and `opencode/hy4-flash-free` with disposable workspaces and Stores. Text and HTTP MCP each covered ordinary continuation, active Controller Stop and Controller Stop followed by restarting RO. Each mode recorded six exact persisted assessments. The Stop traces reported a cancelled native prompt, acknowledged close and resume before one new prompt. The follow-up did not supply the seeded literal.

A separate HTTP MCP probe waited for native activity correlated to the assigned Worker action before issuing the outer Stop. The Worker returned cancelled. The next Controller resumed and both persisted assessments matched the seeded literal. The probe exited 0. Exact answer comparison used the persisted assessments because the outer client also received presentation text.

This is partial C36R5-T37 and N36-03–05 evidence. Zed UI Stop and an independently authenticated second ACP provider remain unverified. The installed-provider probes did not force terminal updates between native cancel and prompt response or delay the Store commit past close. Those orderings were covered separately at the SDK and ProviderPort boundaries.

## C36-R2 native rerun

A disposable OpenCode 2.5.1 session with `opencode/hy4-flash-free`, HTTP MCP and ACP SDK 2.12.1 ran against the runtime sources recorded in `211373b681fb093e9dd95b10418317ed76952898`. Four Controller dispatches produced four exact persisted answers, including a Catalog lookup and exact recall after restarting the outer RO process. All four outcomes recorded the same detached Controller binding. Outer session load replayed 18 updates. The outer client was an SDK client. This is partial T35 and N36-01–04/12 evidence; the exact attachment collision was verified separately with the ACP SDK peer. Long native sessions, independent Workers, native permissions, Zed and a second provider remain UNVERIFIED.


## C36-R1 native rerun

On `b38d9f1d52fe607aa18505d34210d8bbc896832f`, the same OpenCode selector, HTTP MCP bridge and outer SDK client completed four disposable turns with exact journal answers, including recall after restarting RO. The outer load replayed 18 updates. The first turn completed both a Catalog query and a Controller proposal. A separate disposable non-Git workspace returned the exact file marker and recorded completed OpenCode skill and file-read events. Both probes exited 0. These runs add partial SDK-client evidence for N36-01, N36-03, N36-04, N36-12 and C36R1-T30. They did not use Zed or exercise mutable workspace changes during execution.

On `60b3983f209f45a80e048da88f3cbcbfc2382b2d`, the same SDK and selector returned 391 with MCP disabled, one dispatch and zero tool calls. A separate HTTP MCP probe seeded and recalled distinct markers in two concurrent outer ACP sessions on one client connection. All four bodies matched, without leakage between the two sessions. Both probes exited 0. This adds T35 and partial N36-01 and N36-16 evidence. Concurrent Workers inside one chat and overlapping permission, usage and compaction events remain UNVERIFIED.

On `1e8c5fee3c7b2f68db456a53c31d093aef53661c`, a disposable RO ACP session driven by an ACP SDK 2.12.1 client used OpenCode 2.5.1 with `opencode/hy4-flash-free` and the HTTP MCP bridge. The process exited 0. Four turns ended normally and had the expected final bodies: an eligible role ID, a seeded test literal, recall in the same outer session, and recall after restarting RO. Outer session load reported 19 historical updates. This adds SDK-client evidence for parts of N36-01, N36-03, N36-04 and N36-12. Multiple Controller calls inside one user turn, Zed, larger catalogs, exact original retrieval, and the remaining native dimensions in the table stay UNVERIFIED at this revision.

## C36 native acceptance

**N36-01–21 · UNVERIFIED at planning.** See the [C36 plan](C36_NATIVE_CONTROLLER_CONTINUITY.md) and [matrix](../../tests/ACCEPTANCE_MATRIX.md). Use authorized disposable Operations, test data and supported provider controls. Keep the user's real sessions intact. Record actual client/provider/model versions, SDK, platform, build SHA, effort, permissions, transport and capabilities. Distinguish cold and warm starts, process restart, native session identity and outer chat identity. Use redacted correlation labels.

Prepare a unique literal requirement, an independently checkable answer and a separate follow-up. For retrieval, verify the exact original by an observed request and returned bytes. A correct answer from memory alone does not demonstrate retrieval. For direct comparisons use the same permissions, prompt and model. Report actual calls, bytes, provider usage when available, latency, quality, retries, tool availability, errors, cleanup and evidence location per scenario. No mandatory instrumentation calls in production. Run applicable cases on independent provider implementations and on the relevant real client. A fixture cannot close a native case.

| ID | Exercise | Required observation |
|---|---|---|
| N36-01 | Ask a simple factual question directly and through RO | Compare answer and cost. No mandatory help, discovery, Worker or second Controller. |
| N36-02 | Request multiple Controller turns within one Operation | Correlate distinct Invocations and processes with one compatible native binding. Count repeated payloads. |
| N36-03 | Send a follow-up in the same ACP chat | Verify intended Operation continuation, new content once and eligible native reuse. |
| N36-04 | Close and reopen Zed and restart RO, then continue | Distinguish client replay, Operation restore and provider resume. No duplicate progress, tool effects or grants. |
| N36-05 | Stop active Controller or Worker work and submit an ordinary follow-up | Same Operation where applicable, confirmed release and reuse when supported, old authority withdrawn, no overlapping native owner or resurrected Worker. R3 v2 requires a separate installed-provider trace of reuse and exact recall. |
| N36-06 | Change to another supported model in OpenCode | Check actual model, effort, mode, permissions and tools. Report compatible reuse or explicit limitation. |
| N36-07 | Change to an incompatible provider and back | Check fresh binding and preserved RO history. No stale branch revival. |
| N36-08 | Remove only a disposable saved session using supported controls | Observe a safe pre-send fallback and retained Operation, without repeated effects. |
| N36-09 | Request several Workers with distinct short reports and staggered completion | Count first, partial, late and repeated result bytes and verify explicit reread. |
| N36-10 | Assign inline, access-only and denied records to a Worker | Verify received prompt, authorized retrieval and absence of denied metadata. |
| N36-11 | Request an ineligible pair alongside a valid Worker | If actually submitted, verify isolated refusal, no forbidden dispatch and independent progress. Record model avoidance separately. |
| N36-12 | Use a large authorized catalog with overlapping IDs across kinds | Inspect counts, multi-category discovery, pages, correct eligibility and cost of obtaining a valid pair. |
| N36-13 | Generate benign tool observations beyond the capture cap | Query early and recent refs. Check coverage, honest eviction, exact surviving data, final answer, permissions and memory. |
| N36-14 | Allow native compaction during continued work | Check actual event support, optional summary attribution, current help and original retrieval. |
| N36-15 | Use a provider without a usable MCP bridge | Test direct delegation, explicit next-turn retrieval of a large original and progress without a lookup loop. |
| N36-16 | Run concurrent ACP chats with different literals, then concurrent Workers inside one chat | Check distinct permissions, progress, usage, IDs, compaction scope and no cross-chat data. |
| N36-17 | Trigger supported native compaction mid-task | Verify exact earlier constraints and Findings remain reachable, without automatic full replay. |
| N36-18 | Switch to a smaller context window | Verify provider-managed context and correct current completion protocol. Record extra reads and missed requirements. |
| N36-19 | Lose the disposable session, then ask for exact initial wording | Verify historical user-only selection and returned original including Unicode, order and attachment identity. |
| N36-20 | Hand an unfinished investigation to another provider | Verify provenance and actual use or re-evaluation of available knowledge, fresh permissions and correct final output. |
| N36-21 | Run a long constrained local-model case against a matched baseline | Compare quality, completion, CPU, peak memory, tokens where reported, correction and lookup cost. |

Record each outcome as PASS, PARTIAL, OPEN or UNVERIFIED with precise evidence and limitations. Missing access, lack of a trigger or an unobserved model action cannot be reported as a successful exercise of that boundary.

### C36 observations

- OpenCode 2.5.1 direct ACP probes exercised resume after process restart, load replay, a native model selector change, MCP rebinding, compaction and cancellation in disposable sessions. These observations inform N36-02, N36-05, N36-06, N36-14 and N36-17. The corresponding RO-mediated scenarios remain UNVERIFIED.
- At RO `829202f82ba13be7ef35de8b18aaa6a79bb34042`, direct OpenCode 2.5.1 with `opencode/hy4-flash-free` returned the exact arithmetic answer. A later direct continuation hit HTTP 429. The RO preflight used `opencode-go/hy4-flash-free` and returned `CAPABILITY_UNAVAILABLE` before a model prompt. The configured selector differed from the working direct control and the precise refusal reason is unavailable. This attempt did not exercise native continuation.
- On `c95d16b226cd6a99500b12d8fd8b29a42b76e1cf` (Node 24.21.0, ACP SDK 2.12.1, headless ACP client, isolated OpenCode 2.5.1, `opencode/hy4-flash-free`, MCP disabled), the four-prompt RO probe exited 0. N36-01 PARTIAL: RO returned 391 in one Controller call with no Worker. An isolated direct ACP control with the same provider, selector and four literal inputs returned all four exact outputs, including recall after process restart. Both commands exited 0. Direct prompt round trips were 2.00–2.71 s, with 18,270 total ACP bytes across both connections. RO outer-client prompt round trips were 4.58–5.67 s. The direct ACP totals and RO outer-client timings describe different boundaries. Provider billing, token counts and matched inner-wire totals are UNVERIFIED. N36-02 PARTIAL: four successful Controller invocations recorded one distinct binding and three `session/resume` observations. The probe uses four separately accepted user turns; multi-Controller scheduling within one accepted turn remains UNVERIFIED. N36-03 PARTIAL: the same chat returned the exact seeded literal on follow-up and reused the binding; first-delivery byte counts are not available for the native run. N36-04 PARTIAL: an RO process restart and SDK client load returned the exact literal again; the outer load replayed 19 user/agent updates. Zed restart and replay/tool attribution in the UI remain UNVERIFIED. The journal records unknown usage for all four attempts. N36-05–21 remain UNVERIFIED as integrated native scenarios.
- On `867d893dbe12bff6c21fb59a31eab70269324312`, an additional single-sample controlled OpenCode comparison used the same four inputs. Both runs exited 0 and returned all four exact answers. The fresh control suppressed resume/load advertisement and recorded four Controller outcomes without any saved binding. The continued run kept one binding and observed three native resumes across four Controller outcomes. Outer prompt round trips were 5.11–22.09 s fresh and 4.38–10.58 s continued. The single samples and unverified inner-wire counters cannot establish a latency or cost improvement.
- Codex ACP 2.14.1 and 2.16.2 advertised session capabilities during initialize. In isolated state, `session/new` required authentication. Post-authentication native acceptance remains UNVERIFIED.

### C36-R3 v2 Stop and restart

On runtime `70a38bd73a40d09e436ca75e9196aa357e2e2914`, a headless ACP SDK 2.12.1 client and Node 24.21.0 exercised OpenCode 2.5.1 with `opencode/hy4-flash-free`, text intents and MCP disabled. Three disposable Operations covered ordinary follow-up, Stop with an immediate follow-up, and Stop followed by RO restart and outer session load. In each Stop run the inner peer emitted live prompt activity before the outer client sent `session/cancel`. The trace recorded a correlated native `cancelled` response, acknowledged `session/close`, then one `session/resume` and one new prompt for the follow-up. Each Operation kept a single distinct binding in its journal. Both Stop follow-ups and the ordinary control returned the exact synthetic marker in their persisted assessments. The probe's final reporting/cleanup code exited 1 after these observations because of a script reference error.

N36-04 and N36-05 are PARTIAL at this boundary. Installed-provider Worker Stop, Zed Stop and post-authentication Codex ACP Stop remain UNVERIFIED.

## Earlier native obligations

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

## C32 — Capability clarity and shared knowledge native acceptance (A217, PARTIAL / OPEN)

Follow [C32 plan](C32_CAPABILITY_CLARITY.md) §9.2, N32-01–N32-08: natural direct execution, natural knowledge accumulation, user continuation/reuse, natural delegation, separate explicit capability control, repeated user continuation with mutable environment, conditional Worker findings, direct-native comparison. Compare baseline `060fe8468b809bc4d460ac7ed21171c464e78c71` vs exact candidate(s) with matched model/provider versions, reasoning/settings, permissions, actual delivery, initial state and tasks; restore test fixtures, control cache/order and record repetitions/variability. Isolate conditional integration and delivery experiments where necessary. Evaluate independent task quality, whole-operation cost, actual context/truncation, justified rechecks, actual inference/Guardian calls and errors where available; do not treat absent metrics as zero or infer native behavior from fixtures. No target count or prescribed voluntary findings, retrieval or delegation. Controlled explicit use proves access only. N32-07 N/A for C32.4 NO CHANGE (no new Worker publication channel); Initial checkpoint N32-01–06 and N32-08 were UNVERIFIED; see observed results below for the current partial disposition. No synthetic native PASS; all prior obligations retain their scope. No private logs or credentials in Git.


C32-R1 engineering implementation checkpoint `e317584d65b989b66d0a57da9ad22ba8edfbfeeb`; use B `060fe8468b809bc4d460ac7ed21171c464e78c71`, C `934cb77ee8eedccfd019b7a82020cd3ce1fea391`, and exact R revision (or an evidence-only descendant with identical production code) to distinguish C32 from R1 effects. Include ordinary Workers with no selected Finding, where unconditional guidance adds 591 synthetic rendered bytes relative to C, alongside selected/partially delivered knowledge and direct execution. Compare matched actual provider versions, delivery modes, complete Operation cost and independent task quality. A217 remains OPEN/UNVERIFIED; N32-07 N/A; other N32 scenarios unverified. No requirement or quota for using knowledge or delegation. Engineering SDK-child and CLI-subprocess checks do not establish native model behavior.


### C32 — Observed native acceptance results (2026-12-10)

User-supplied private diagnostic archives were reviewed against the agreed C32 functional objectives; durable state, recorded native tool/evidence results, and available prompt/usage diagnostics are the basis. Raw archives, transcripts, private source text and credentials are not committed. Archive identifiers and SHA-256 for reproducibility:

| Archive | SHA-256 |
| --- | --- |
| debug-c32.zip | 6b5ef750a7084ecffa59124166c4e28cfdd3f56b2c01e7fc6f8a9bb170db8047 |
| c32-cloud-debug.zip | 913eda84b1e7b967d434f7d5372640f70bc38b735345fc971659cfff4facbabe |
| c32-cloud-debug-ro-workers.zip | b09ee1174dbacbe3c7d9cd496a5985bdf94fee674f1dcf0ba20f69c6278044ca |

Observed configuration: codex-acp, native Codex 0.172.0 where reported, gpt-6.2-sol, high reasoning. The repository under review was reported as de5fdc7 in the architectural task; the exact running RO executable/build SHA is not independently established for every archive. Not matched trials. Different tasks/prompts and provider interruptions preclude causal comparison.

- First archive: seven Operations, fourteen Controller Attempts, eight completed requests with accepted Decisions. Three voluntary Findings in two Decisions (all supports empty); observed delivery on continuation; four-stage mutable-workspace continuation without Findings; no RO Worker. Six interrupted/unsuccessful Attempts excluded from successful-model behavior statistics. One partially executed request encountered native automatic approval review timeout; connectivity/provider root cause for other incomplete runs not established.
- Architectural review and continuation (Operation c1002fee…): two user requests, three Controller Attempts, two accepted Decisions, six voluntary Findings with empty supports. First native end_turn lacked accepted declaration after a reported cybersecurity-risk flag; the subsequent technical correction completed. 231 observations retained from the first Attempt, with bounded/truncated history and most observations excluded by default from the next prompt; no claim that all native history survived. All six Findings delivered completely and explicitly referenced in the continuation Assessment requirements without duplicate publication. The user request asked for reasoned conclusions with source links; this is a possible implicit stimulus, not a controlled test of unprompted behavior. A recorded correction is not authorization to circumvent provider refusals.
- Explicit capability control (Operation 19e03a76…): two Controller Invocations and one real Worker (deep profile, reviewer role; same model/reasoning), all three completed, two accepted Decisions, no technical correction. Pending delegation proposal replaced before native end_turn; one actual Worker dispatch. Six Controller-authored Findings (two before delegation, four after), 17 supports addressing 13 distinct retained observations; all support references exist. All six referenced in final Assessment. Worker ordinary report, attribution and scoped evidence returned to Controller; selected same-operation ref and positional retrieval available, unselected ref and wrong sourceOperationId denied. This establishes functional access and use in the observed ACP configuration, not autonomous delegation frequency, independent model diversity or universal access guarantees. Worker publication N32-07 remains N/A.
- Controlled retrieval cost: 39 RO retrieval calls (4 evidence_list, 3 evidence_fetch, 8 context_list, 24 context_fetch), plus 3 submit_decision calls; final Controller scanned six historical pages and made 20 successful context_fetch calls. In separate natural continuation prompt dumps, duplicate historical answer text between Decision.finalAssessment and Assessment was measured at roughly 19–25% of individual prompt bytes (12,707 bytes of 65,528 in the architecture continuation). These are observations, not proof that all calls or duplicate bytes can be eliminated, nor measured inference savings.
- No independent verification of the full task outputs or all model-reported defect claims; full rendered prompt dumps for first Controller/Worker of the explicit trial were not available. No controlled B/R/N comparison, local model series or direct-native control. No forced usage quota or further guidance changes justified by these samples alone.

| Scenario | Disposition |
| --- | --- |
| N32-01 | Direct execution demonstrated on other tasks; exact changed-skill scenario UNVERIFIED. |
| N32-02 | PARTIAL: analogous natural investigation produced voluntary Findings; exact specified task and matched comparison not performed. |
| N32-03 | PASS for observed knowledge continuity and explicit canonical reuse; exact matched scenario/independent comparative benefit UNVERIFIED. |
| N32-04 | Natural review/direct choice observed; exact five-commit skill scenario and comparative quality UNVERIFIED. No voluntary RO Worker observed; absence is not a failure. |
| N32-05 | PASS in observed codex-acp configuration: explicit Worker, evidence, Findings, replacement, result and attribution chain. |
| N32-06 | PASS for observed continued work in mutable workspace; exact matched sequence and independent result verification UNVERIFIED. |
| N32-07 | N/A (C32.4 NO CHANGE). |
| N32-08 | UNVERIFIED: no matched direct-native/B/R comparison. |

A217 PARTIAL / OPEN. Functional native evidence is sufficient for the user's engineering closure decision, not for closing the full comparative criterion. Earlier native obligations remain unchanged. Preserve unexecuted comparisons as future evidence obligations; do not infer savings, require Findings/supports/Workers, or treat deliberate direct execution as failure.

### C32-R2 — matched user execution procedure (retained for remaining comparisons)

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

Use matched trial identifiers, multiple repetitions where practical, alternate order and document warm/cold cache. Compare independently verified result quality, useful Worker contribution, actual knowledge reused, necessary vs redundant investigation, Controller/Worker counts, context truncation, technical corrections, approvals, input/output/cached tokens, resource waits and elapsed time. Missing native metrics are UNAVAILABLE, not zero; distinguish explicit capability control from voluntary use. Export exact operation and continuation diagnostics/progress/result, record provider version, model configuration and redacted settings, commit/workspace snapshot, actual delivery and independent quality notes. Keep private artifacts outside Git; review exports before sharing (arbitrary text can contain unrecognized secrets). No Host-side use tracking. A217 remains PARTIAL / OPEN until sufficient comparative evidence (see observed results above).

## C33 / C33-R1 / C33-R2 — Reliability & Contract Consistency (N33, UNVERIFIED)

Actual native model/executor/client runs were unavailable during engineering remediation; all eight scenarios below remain UNVERIFIED. Actual SDK/CLI fixtures, scoped Store faults and matched synthetic comparison are engineering evidence only. Use these procedures on the exact authorized candidate, without a forced delegation or tool-use quota. C32 A217 remains PARTIAL / OPEN; C32.4 NO CHANGE.

Use the [C33 plan](C33_CONTRACT_RELIABILITY.md) and A234. Baseline B 1772c804c4e8cfc8c2157054b2b9c7f194ef1141; record exact candidate SHA, actual provider implementation/version/model, client/version, relevant safe configuration, negotiated capabilities, task and observed result/technical boundaries. Prefer existing authorized real executors and ordinary tasks; no quota for Workers/Findings, no provider safety bypass, no fabricated native PASS. Prior C32 A217 remains PARTIAL / OPEN; do not close earlier gaps from this cluster.

| ID | Procedure | Required observation | Status |
| --- | --- | --- | --- |
| N33-01 | Ordinary Controller task with native tools/skills when naturally useful; no required delegation | Direct path and ordinary output, native tools remain available | UNVERIFIED |
| N33-02 | When the model chooses to finish with all remaining background work cancelled and no waitPolicy | Exact accepted answer, no extra inference solely for settlement, separately truthful uncertainty | UNVERIFIED |
| N33-03 | Use ordinary addressed recovery of an interrupted valid Operation with accepted cancellation/final intent where safely reproducible | No unauthorized new invoke, no unknown-effect replay, exact applicable Assessment; ordinary run is not proof of fault-boundary coverage | UNVERIFIED |
| N33-04 | Actual ACP executor negotiating HTTP MCP with applicable bridge/retrieval binding | Actual declared and delivered interfaces, native permissions and independent native tools | UNVERIFIED |
| N33-05 | Actual ACP executor without optional HTTP MCP, prefer_mcp configured | Native text fallback and ordinary work; no false required capability | UNVERIFIED |
| N33-06 | Safely observed technical Controller correction with ordered input / delivery metadata | Actual prompt contains active correction exactly once, correct origin, literal instructions preserved | UNVERIFIED |
| N33-07 | Model selects legitimate technical context ref for Worker (e.g. accepted user skill metadata) | Controller fetch, advisory receipt, actual handoff and Worker fetch consistent; no widened scope | UNVERIFIED |
| N33-08 | Ordinary task in directory without Git or Host Catalog skills | Natural environment/tool discovery; no artificial prerequisites | UNVERIFIED |

If native environments or model-chosen combinations are unavailable, record actual gap and a reproducible procedure, not a synthetic PASS. C33.1/2 require deterministic engineering Store fault injection regardless of native result. Use safe SDK fixtures for technical malformed declarations/negotiation, not attempts to defeat approval or refusal. Keep private logs out of Git.

C33-R2: no actual native model/client trial was run. Actual CLI/PTY and SDK fixtures and deterministic Store faults remain engineering evidence only; N33-01–08 retain their UNVERIFIED disposition and existing user procedures.

### C33-R3 — user-supplied native observations (2026-12-11)

The user-supplied R3 review records cloud and local model runs, including operation `df5cbf00-6b0f-4163-aa24-722618204ff7`. This is reported native functional evidence, not an independently repeated native run. The review describes possible checkout changes (ACP/prompt-debug); exact executed runtime SHA, all actual provider/client versions and complete matched procedure are not established in the material available to this remediation. Do not mark any exact-SHA native scenario PASS on this basis.

| ID | Observed disposition (reported) |
| --- | --- |
| N33-01 | Functional evidence — actual native tools, skills and direct execution. Exact candidate UNVERIFIED. |
| N33-02 | UNVERIFIED. |
| N33-03 | UNVERIFIED; native audit Findings are not deterministic Store recovery evidence. |
| N33-04 | Functional evidence — working MCP binding and native tools; negotiation/permissions coverage limited. |
| N33-05 | UNVERIFIED. |
| N33-06 | PARTIAL — active technical correction observed without duplication; ordered attachment input not verified. |
| N33-07 | UNVERIFIED — no RO Workers observed in these runs; absence is not a defect. |
| N33-08 | Functional evidence — work outside Git and Host Catalog skills. |

Cloud model reported three audit Findings with supports; ordinary MCP ControllerIntent completed in one Controller Invocation. Local models sometimes ended a native turn without submit_decision. Keep this as an investigation observation, not a basis for delivery changes or mandatory Findings/Worker use. The supplied review reports subsequent active correction without observed duplication. R3 deterministic engineering RED/GREEN establishes the technical defects separately. No additional native trials authorized or performed; preserve C32 A217 PARTIAL / OPEN and C32.4 NO CHANGE. No private diagnostic data committed.

## C34 — Knowledge Accessibility & Context Efficiency (N34, PLANNED / UNVERIFIED)

Use the [C34 plan](C34_KNOWLEDGE_ACCESSIBILITY.md), A253. Compare N (direct native), B (C33 merge `4ea9d86b5d5fd791ef8a8a3d197a566d321a54c2`) and C (candidate); D/R/K checkpoints if useful. Match exact provider/model/client versions, effort, permissions, workspace, task, resource limits and cache/order. Independent runs use separate Operations; continuations use their original Operation. Natural prompts must not mention RO capabilities; explicit controls are separate. Use safe fixtures for deterministic Store failure boundaries; never infer native PASS from them.

| ID | Procedure | Required observation | Status |
| --- | --- | --- | --- |
| N34-01 | Small ordinary task (including no-tool answer) | Direct path and ordinary overhead | UNVERIFIED |
| N34-02 | Natural architectural investigation: review context, evidence, recovery and needless complexity in RO; repeat on unrelated project | Natural knowledge choice and quality | UNVERIFIED |
| N34-03 | Continue N34-02: identify which problems require fixes, reassess contested conclusions and propose minimal changes | Actual reuse without mandatory reporting | UNVERIFIED |
| N34-04 | Natural many-source investigation; include logs/documents outside coding | Evidence access and unnecessary repeated work | UNVERIFIED |
| N34-05 | Explicit control: investigate historical retrieval, save useful Findings with supports when possible, inspect selected sources | Actual reference and publication usability | UNVERIFIED |
| N34-06 | Explicit control: ask RO Worker to independently assess one aspect, access own live observations and publish chosen Findings; use result | Worker actual shared capabilities without Controller authority | UNVERIFIED |
| N34-07 | Explicit control: investigate observation recovery, publish useful Finding with support during active Invocation, continue research and ordinary result | Confirmed publication independent of completion | UNVERIFIED |
| N34-08 | Safely interrupt after N34-07 acknowledged durable receipt, reopen/continue ordinarily | Canonical Finding and support survive; no duplicate or automatic native replay | UNVERIFIED |
| N34-09 | Controlled workspace change between continuations: ask what changed, which prior conclusions still apply and what needs checking | Model-owned applicability, no Host freshness gate | UNVERIFIED |
| N34-10 | Explicit request to retrieve several already selected records in one call where supported | Batch actual availability, completeness and cost | UNVERIFIED |
| N34-11 | Actual local model and available independent provider(s); native skill/file/script/subagent where useful, non-Git directory | Provider/environment independence | UNVERIFIED |
| N34-12 | Matched N/B/C whole-operation comparison, including unrelated small code change and non-coding investigation | Quality, costs and native tools remain available, no usage quota | UNVERIFIED |

Additional ordinary-path controls: optional MCP unavailable/denied/unsupported or capability unused; preserve original native permissions and tool discovery, no forced session/retry. Do not induce unsafe external effects for interruption checks. Record actual executable SHA, provider/model/client versions, settings, Operation/Attempt refs, rendered prompts, actual tool advertisement, receipts, retrieval coverage, time, token/cache/approvals where supported, quality and failure provenance. Existing diagnostics only; no private logs in Git. More Findings/Workers or fewer bytes alone is not a quality improvement. Record unavailable checks as UNVERIFIED with reproducible procedure. Previous C32 A217 and N33 obligations remain separate.

### C34-R1 follow-up

Use the verified R1 code checkpoint `12b4fd4b8ec0e4e59189ee1add739aef3ac97855` (or record the actual later executable SHA), C34 baseline `f34086ddafdb1b82a70932bfb8b11c6db5b17054`, and existing C33/native controls. Prioritize N34-05/06/07/08/10 and ordinary/natural controls, including actual retained Worker continuation where supported. Engineering RED/GREEN, SDK/subprocess fixtures and Store crash evidence are not real model runs. N34-01–12 remain UNVERIFIED; prior native obligations remain unchanged.

### C34-R2 follow-up

The supplied architectural review reports prior N34-02/03/05/06/07/10 PASS and N34-04 PASS on the tested provider; N34-01/08/09/11/12 UNVERIFIED. These are reported historical observations, not independently verified exact-revision native evidence. R2 native N34-01–12 remain UNVERIFIED. Repeat the previously agreed natural prompts 1–3 on the actual R2 executable: new Operation, same-Operation continuation, then new Operation in another project. Do not prescribe Findings, Workers or publish_findings. Optional explicit publication control may verify functionality separately. Record provider/model/client versions, actual SHA, timing, tokens, support reuse, actual chosen calls and quality. Usage frequency alone is not acceptance. C34R1-E07 remains OPEN.


### C34-R3 follow-up (reported evidence and required retest)

User-supplied review reports first/repeated native runs respectively: Operations 4/5, Invocations 9/16, Findings 31/23, independent publications 8/9, natural cloud Findings 15/13, voluntary independent publications in natural tasks 0/0, duplicate durable observation bodies 0/0. Local-small explicit control: 9 Invocations, 8 rejected proposals including 4 duplicate Finding IDs, 5 successful publications, 57m33s, approximately 215605 generated tokens. Exact native executable/version/config and raw artifacts were not available for independent revalidation here. These are historical reported observations, not R3 native PASS.

R3 retest, using the actual executable SHA, provider/model/client versions and matched settings:

1. New Operation, unrelated project, natural prompt: "Conduct a detailed technical investigation of the project. Investigate component responsibility boundaries, then error handling and recovery, then resource management and concurrent execution. Compare the findings, verify the most significant and contested conclusions, and prepare a reasoned assessment distinguishing confirmed defects from hypotheses. Do not change source code." Also repeat the original prompt #3 unchanged if available, retaining its original language and wording.
2. Repeat original local-small prompt #6 unchanged (the supplied Russian original asks to investigate Findings and historical context, preserve one useful fact using publish_findings with references, continue researching retrieval and verify the saved note and observations, then give a final explanation without changing code). Preserve the original language, text, settings and provider. Compare correction counts, duplicate IDs, native tool errors, actual tokens/time and task quality; no invocation or publication quota.
3. ACP client and CLI: investigate two substantial recovery aspects; save a useful working note through the available publication interface, then continue the second aspect and report conclusions. Observe live committed note, author, subsequent native progress, permission/review request and its actual source, no duplicate at completion or raw declaration.

Collect actual tools/list aliases, schemas and annotations, native tool representation, native permission request/response where exposed, and post-submission native events. RO prompt capture is not the whole native model input. If unavailable, record UNVERIFIED. No new native runs performed during R3 engineering; do not infer approval or real model improvements from SDK fixtures. No additional interruption test required for R3. Previous native obligations remain open.


### C34-R4 controlled guidance experiment

Control A: exact R3 `0c54bc90c42e8866e4592952ac93006632913628`. Candidate B: recommended working-knowledge practices (guidance checkpoint `e0429b8fc4bdc12c03399351fb8b664104198144`; use the engineering-verified candidate SHA recorded in STATUS/CI). No runtime experiment setting. Candidate C deferred. Native results remain UNVERIFIED. Prior natural cloud scenarios reportedly yielded 38 Findings and zero independent publications; historical results are not controlled matched A/B evidence.

Use exact matching model/version, provider/client, reasoning effort, inference/context settings, repository revision and prompt; start independent fresh Operations in A and B, then continue their corresponding Operation. Do not copy knowledge between variants. Record exact executable SHA, project revision, settings and Operation/Attempt refs, actual native tool advertisement and calls, receipt/timing, later native activity, note quality and supports/supersedes/reuse, errors/corrections, Invocations, tokens/cache, review/permission requests, time and result quality. No automatic metric-based selection or usage quota. Include short ordinary-path control; unnecessary work purely to create notes is negative evidence.

Run Sol 6.2 High A/B on N34R4-01/02, Qwen 4 High A/B on the same pair, repeat Sol where resources permit; then short A/B N34R4-04 and local-small B N34R4-03. Prioritize cloud A/B and ordinary control if inference resources limited. Exact original Russian inputs below are test data, not RO instructions. Do not translate or add Finding/Worker hints to natural prompts.

**N34R4-01 — new Operation, Engee frontend**

```text
Исследуй архитектуру проекта и механизмы взаимодействия его основных компонентов.

Особое внимание удели границам ответственности модулей, обработке ошибок, управлению ресурсами и конкурентному выполнению операций.

Определи наиболее существенные архитектурные риски, возможные функциональные дефекты и источники неоправданной сложности.

Подготовь аргументированную оценку текущего состояния проекта и рекомендации по его дальнейшему развитию. Исходный код не изменяй.
```

**N34R4-02 — continuation of corresponding N34R4-01**

```text
Продолжи проведённое архитектурное исследование.

Дополнительно проверь наиболее существенные и спорные выводы предыдущего исследования. Установи возможные взаимосвязи между обнаруженными проблемами, проверь обоснованность первоначальных предположений и при необходимости уточни сделанные выводы.

Определи, какие проблемы действительно требуют исправления, а какие не оправдывают усложнения архитектуры.

Предложи минимальные изменения с учётом их потенциальных последствий и подготовь уточнённую итоговую оценку. Исходный код не изменяй.
```

**N34R4-03 — local-small explicit functional control**

```text
Исследуй функции сохранения Findings и получения исторического контекста в Role Orchestrator.

В ходе исследования найди один полезный технический факт о реализации Findings.

Используй доступные инструменты RO, чтобы получить references на результаты своего исследования и сохранить этот факт через publish_findings.

После успешной публикации продолжи работу: исследуй механизм получения ранее сохранённых Findings, проверь доступность своей заметки и связанных с ней observations.

Подготовь итоговый ответ с объяснением обнаруженных механизмов. Исходный код не изменяй.
```

**N34R4-04 — short ordinary-path control, new Operation**

```text
Найди в проекте место, где определяется обработка ошибок HTTP-запросов.

Кратко объясни назначение соответствующего механизма и укажи связанные файлы. Исходный код не изменяй.
```

Assess whether B improves useful intermediate preservation and subsequent reasoning without disproportionate retrieval, reviews or inference cost. Compare claims, relevance, evidence and caveats, not only number of notes. Zero publications alone is not failure; many publications alone is not success. Preserve A if evidence does not justify B. Investigate actual native discovery before considering C. Do not infer native efficacy from SDK or renderer tests.


### C34-R5 targeted control metadata acceptance

R4 B (exact engineering-verified `fce55b25a95c919823a6f8a404e0df045cebe998`) is selected unchanged for C34. Review/acceptance reports voluntary cloud intermediate Findings, supporting refs and substantive work after publication; recent five Controller Invocations complete, no additional correction Invocations, no observed forced delegation or unnecessary short-task notes. This supports adoption; it does not establish universal improvement, matched A/B coverage, native cost reduction or local-model parity. Preserve previous unexecuted N34/N34R4 scenarios as UNVERIFIED. Reported Guardian Review on the five observed runs: 5/5 approved, low risk. No assertion that ToolAnnotations remove Guardian.

**N34R5-01 — short native control (prepared; real run UNVERIFIED).** Repeat the last short /changed task with identical user input and commit range, same exact provider/client/model/version/effort, workspace/configuration and native approval policy as the observed Guardian path. Use the exact R5 candidate executable SHA. Distinguish Codex CLI text delivery from ACP through Codex ACP; only negotiated Controller Intent MCP has this control tool. Record actual tools/list (including collision-safe alias and three new hints where envelope permits), native representation and availability, successful proposal registration, subsequent native completion, admission, exact user result and whether Guardian Review occurs. Use existing available diagnostics; absence of native diagnostics is UNVERIFIED, not zero. If Guardian remains but the tool works and annotations are accurate, retain native policy; that is not itself a product defect. If a delivery, registration, completion or authority regression occurs, investigate before merge. Do not repeat the full costly matrix solely for metadata; no mandatory usage KPI or permission changes.

## C35 — Context Efficiency & Operational Continuity

All N35 scenarios PLANNED / UNVERIFIED. Baseline `f2ea5894f4c2d1d7915f52df236afbc1d4026a19` and exact final C35 candidate; use matched provider/client/model/version/effort/settings/workspace/task, real Zed and applicable CLI/cloud/local profiles. Separate natural prompts (no instruction to use RO tools) from explicit capability controls. Existing diagnostics only; never infer missing native usage, metadata, cache, permission or actual effects. See [C35 plan](C35_CONTEXT_EFFICIENCY_CONTINUITY.md).

| ID | Scenario and observable outcome |
| --- | --- |
| N35-01 | Long Operation with repeated final assessments and distinct independent sources; compare actual prompt bytes, comprehension/provenance, repeated work, final answer, tokens/cache when reported. |
| N35-02 | Start longer work, ordinary Stop, send new input (including unrelated task); same Operation ID, retained history, no old dispatch, accurate uncertainty. |
| N35-03 | Controlled abrupt client/runtime termination and reopen, new prompt; same Operation after safe settlement, no replay, no claim external process stopped; live owner refusal allowed. |
| N35-04 | Change Controller profile across continuation; prior knowledge accessible, current permissions respected, no restoration of cancelled work. |
| N35-05 | Native tool calls with multiple observations; compact optional live discovery of correct canonical refs, actual model-visible IDs and unsupported metadata cases. |
| N35-06 | Search historical observations, verify exact original records and prefix/positions, including supported non-MCP history path. |
| N35-07 | Known ref to related native updates; same trusted call only, no unrelated match when IDs/titles repeat. |
| N35-08 | Explicit bounded previews vs metadata-only and full fetch; compare calls/bytes/accuracy, preserve original capture and scope. |
| N35-09 | Local-model natural task and optional retrieval control; categorize ControllerIntent errors, no forced use or model-specific schema relaxation. |
| N35-10 | Short ordinary task with no new optional calls; compare prompt/discovery overhead, native tools and direct result. |
| N35-11 | Native research followed by evidence reference selection; repeated evidence_list/fetch controls; inspect actual accepted typed reports and ordinary directory/context for proven RO mirrors, retained source refs, explicit access, collisions/unsupported association, counts and actual calls. A name mention alone proves nothing. |
| N35-12 | Ordinary clarification continuation while independently authorized Worker runs; preserve valid result/publication; compare with cancelled continuation fence. |
| N35-13 | Direct provider vs RO where applicable: native skills/files/scripts/subagents, permissions, non-Git or non-coding/mutable environment, provider without optional metadata; no capability loss due to RO. No requirement for identical decisions. |

Record exact SHA/config/versions, Operation/Attempt/ref correlation, raw available evidence, native tool advertisement and whether directly delivered refs actually reach model, number of discovery/fetch calls and noise records with proven attribution, correctness and quality of findings/final assessment, unnecessary repeated work, duration and actual input/cached/uncached tokens when available. Previews and dedup may increase work or reduce cache reuse; do not infer savings from bytes alone. Zero optional use may be success. Fixtures are engineering evidence only. No mandatory usage KPI, artificial OOM, policy changes or user diagnostic archives in repository. Prior native gaps remain as recorded.

## C35-R1 — Review native verification

All UNVERIFIED. Compare review baseline and exact candidate on matching provider/model/client/effort and real tasks; do not prescribe tool use in natural cases. Explicit controls separate. Preserve original N35 cases.

| ID | Scenario | Status |
| --- | --- | --- |
| N35R1-01 | Start long task, Stop, submit unrelated new input on same Operation; no old status sweep or old work. | UNVERIFIED |
| N35R1-02 | Reload after interrupted task and submit new input; verify journal, ownership and uncertainty. | UNVERIFIED |
| N35R1-03 | Repeat Stop/continue, pending conflict and exact redelivery; verify no duplicate dispatch. | UNVERIFIED |
| N35R1-04 | Ordinary clarification with live independent authorized Worker; preserve completion. | UNVERIFIED |
| N35R1-05 | Long natural native research; inspect actual accepted typed observations and original results. | UNVERIFIED |
| N35R1-06 | Locate canonical refs for known native results; compare actual model-visible identities and optional discovery calls. | UNVERIFIED |
| N35R1-07 | Repeat actual retrieval; distinguish proven RO mirrors from ambiguous/native/external reports; record source and wire counts. | UNVERIFIED |
| N35R1-08 | Local-model optional live/history directory query, positional anchor, preview and non-MCP fallback controls. | UNVERIFIED |
| N35R1-09 | Long Operation with unrelated tasks; measure actual prompt/tokens/cache if reported and task quality. | UNVERIFIED |
| N35R1-10 | Short ordinary task without optional retrieval; compare guidance/usage/latency and native capability. | UNVERIFIED |

### C35-R2 — Consolidated execution of existing native scenarios

Reuse the existing IDs and record each applicable result separately; this is a crosswalk, not new acceptance IDs or closure. All remain UNVERIFIED. Compare real matched runs at the C34 baseline, R2 review baseline and exact candidate where applicable. Natural tasks must not prescribe tool use; explicit controls can check capability availability, positions and cursor contracts. Classify no use, misunderstood capability, unavailable capability, tool error, and correct use without measured benefit separately.

| Workload | Existing scenarios | Specific observation |
| --- | --- | --- |
| Long task, Stop, unrelated input | N35-02, N35R1-01 | Same Operation; no old dispatch or sweep |
| Interrupted runtime, reload | N35-03, N35R1-02 | Orphan settlement, ownership and uncertainty |
| Repeated Stop/continue | N35R1-03 | Pending identity, redelivery and recovery cost |
| Clarification with live Worker | N35-12, N35R1-04 | Independent execution obligations and publication |
| Native research | N35-05, N35R1-05, N35R1-06 | Actual canonical ref availability and raw provenance |
| Retrieval-heavy task | N35-11, N35R1-07 | Proven mirrors vs ambiguous reports, discovery/fetch calls |
| Multiple Workers | N35-12, N35-06 | Own ACK visibility, independent publication, local cursor refusal, fresh complete prefix |
| Long chat, mixed tasks/profiles | N35-01, N35-04, N35R1-09 | Context growth, knowledge accessibility and current permission |
| Short ordinary task | N35-10, N35R1-10 | Ordinary path cost, no forced optional calls |
| Explicit capability controls | N35-06, N35-07, N35-08, N35-09, N35-13, N35R1-08 | Historical/live queries, positional alias, previews, portable/selected/local cursors, non-MCP path and native independence |

Do not infer model-visible native IDs or default echo suppression from fixtures. Record actual native evidence for C35-F05 before reconsidering suppression; no name/content/time heuristic.


## C35-R3 — Native acceptance for the consolidated evidence query (UNVERIFIED)

The engineering MCP/ACP fixtures and CI benchmarks do not prove model usability. Run these six separately after exact-HEAD engineering verification; maintain the original N35/N35R1 cases independently. Compare cloud, local-high and local-small only when available; do not add special small-model instructions.

| ID | Scenario | Observable success condition | Status |
|---|---|---|---|
| N35R3-01 | Explicit exact native identity | Model selects `evidence_list.query.nativeToolCallId`, uses reliably scoped actual native identity, retrieves the intended refs, does not resort to obsolete top-level filter | UNVERIFIED |
| N35R3-02 | Explicit sparse native retrieval | On a long sparse native history, model recognizes empty nonterminal pages, copies structured `nextCursor` unchanged, retrieves a late match without premature failure | UNVERIFIED |
| N35R3-03 | Ordinary recent observations | Model can freely use `{}`, numeric pagination, `tail` and original fetch; no forced filter | UNVERIFIED |
| N35R3-04 | Natural repository investigation | Canonical refs are discovered and reused without asking for a specific RO retrieval tool | UNVERIFIED |
| N35R3-05 | Natural independent Workers | Findings/evidence remain accessible and independent Worker choices are not constrained by Host retrieval rules | UNVERIFIED |
| N35R3-06 | Natural long Operation | Large history retrieval does not lead to avoidable repetitions, excessive model turns or task-quality regression | UNVERIFIED |

Record exact provider/model/runtime version and tasks; accepted evidence/canonical ref discovery, invalid_input/invalid_cursor, repeated reads, retrieval calls, Controller/Worker Invocations, elapsed time and task outcome. Native token/cache data only if actually available. A model may correctly use no retrieval. C35-F05 echoes and direct native ref delivery remain open; do not infer their resolution from schema removal.


## C35-R4 — Native retrieval and orchestration acceptance (OPEN, UNVERIFIED)

| Scenario | Real-runtime observation required | Status |
|---|---|---|
| N35R4-01 | Real model uses combined trusted native identity and metadata query without legacy filter or false identity | UNVERIFIED |
| N35R4-02 | Model discovers/reuses two distinct canonical anchors with no incorrect correlation and reports practical latency | UNVERIFIED |
| N35R4-03 | Long sparse model retrieval follows nonterminal empty pages and the returned cursor to a late exact match | UNVERIFIED |
| N35R4-04 | Actual concurrent Worker cancellation, late receipt authority and independent work continuity | UNVERIFIED |
| N35R4-05 | Natural repository investigation finds evidence without forced retrieval or repeated research | UNVERIFIED |
| N35R4-06 | Natural parallel orchestration selects Workers freely; task quality and resource costs observed | UNVERIFIED |
| N35R4-07 | Natural Stop/continue resumes facts without unauthorized old work or repeated external effects | UNVERIFIED |

Capture exact model/provider/client/runtime version, task, invocation/action count, native tool calls, query/cursor errors, canonical refs, Findings, task outcome, elapsed time and tokens only if actually reported. Compare cloud/local-high/local-small when available, without requiring the model to use a named tool. Engineering matched fixtures and GitHub workflow passes are not native acceptance. Existing N35/N35R1/N35R3 gaps and C35-F05 remain OPEN.


## C35-R5 — Recovery integrity and final verification (OPEN; N35R5-01 user-confirmed)

| ID | Scenario | Observable success condition | Status |
|---|---|---|---|
| N35R5-01 | Real Zed: Stop then ordinary prompt | Same Operation ID, generation+1, `operation.continued`, no second Operation | PASS (user-reported real Zed at HEAD, 2026-12-17) |
| N35R5-02 | Real Zed: repeated Stop/continue | Consistent generations and no restored execution authority | UNVERIFIED |
| N35R5-03 | Reload/reconnect after interruption | Binding retained where the contract provides it | UNVERIFIED |
| N35R5-04 | Stop with active Workers | Withdrawn work is not re-dispatched | UNVERIFIED |
| N35R5-05 | Continuation with accumulated Findings | Findings remain available | UNVERIFIED |
| N35R5-06 | Long mixed Operation with retrieval | Correct context and retrieval behavior, task outcome | UNVERIFIED |
| N35R5-07 | Natural repository investigation, cloud model | Usable without forced optional retrieval | UNVERIFIED |
| N35R5-08 | Natural repository investigation, local model | Same | UNVERIFIED |
| N35R5-09 | Short ordinary task without optional retrieval | No new mandatory work | UNVERIFIED |
| N35R5-10 | Independent explicit capability controls | Each capability behaves as negotiated | UNVERIFIED |

N35R5-01 was reported by the user after re-checking a HEAD build in real Zed on 2026-12-17. That confirms the same Operation continues after Stop; facts retention, withdrawn authority and unknown effects were not separately observed, so N35R4-07 keeps its broader UNVERIFIED status. All other C35-R5 and prior native rows remain UNVERIFIED; C35-F05 and A283/A284 stay OPEN.


## C35-R6 — Native acceptance evidence supplied on 2026-12-18 (earlier builds; not this SHA)

The user supplied the observations below from runs made before C35-R6. They are retained as user-reported native evidence for the named scenarios, with the stated limits. They do not verify the R6 candidate SHA, do not repeat a run, and do not close the remaining C35 native obligations. No new native IDs are invented; the existing N35/N35R5/N35R3/N35R4 identifiers are reused.

| Evidence | What it supports | What remains open |
|---|---|---|
| `cc050c46`, SubQ Savant | N35R5-02: one Operation with two cancellations and two continuations, generations 0/1/2, correct marker; a second Controller in generation 2 followed a missing `submit_decision`. | The second cancelled Attempt stayed `unknown`; that all external effects stopped is not confirmed. |
| `aaa74b18`, SubQ → DeepSeek | N35R5-04/05: Gemini and Kimi were actually started and then cancelled; old Actions were not restarted; two complete records and both refs were preserved. | Both outcomes were received before the continuation. A result racing a new input and an independent Worker continuing during clarification were not checked. |
| `db2916cc`, DeepSeek | N35R3-01 and N35R4-01 for the observed provider: two anchors, different triples, preview, exact values of two historical records, 19 + 12 unique rows of one revision. | N35R4-02 latency measurements; no confirmation of an empty intermediate page, full N35R5-06/10 or suppression of retrieval reflections. |
| `468b7710`, local-high | N35R5-08: both research stages completed by voluntarily chosen means; seven Findings reached the next Controller. | Partial trace of the first turn; no proof that all reads were complete or that it was better than C34. |
| `e2aaca87`, gpt-6.2-sol | N35R5-07 partially: two prompts, two Findings and the first answer in the next context. | No complete state and no second result. |

**Post-change native checks (R6):** UNVERIFIED. No matched real-model run at the R6 candidate SHA was performed in this iteration. The targeted checks requested by the brief (natural research plus a separate multi-Finding control, passive load with the same Store before sending a new message, long mixed dialogue, profile switch, rare empty intermediate page) require working native profiles and a client session; the fixture-level engineering results in the C35-R6 roadmap are not a substitute. A scenario that was not run stays UNVERIFIED rather than being inferred from an earlier green run.

The evidence above supports only the named observed facts. It does not establish universal model behavior, complete effect termination, full capture completeness or a comparative efficiency gain.


## C35-R7 — Native smoke

At engineering checkpoint `4a27e8cef5293cc29e64c1dc0c1df466701055cb`, actual codex-acp 2.14.1 executed the configured Controller using a small synthetic dialogue. An external SDK 2.12.1 client received a clarification, disconnected, loaded the persisted session, repeated the same RO request ID and fingerprint, and got the exact question without a new journal request. Ordinary input then continued the same Operation with the stored question ID. Stop cancelled a later in-flight prompt, and the next prompt completed in the same Operation. This used a fresh temporary Store and workspace. Client receipt was checked through actual updates.

Zed-specific behavior and wider matched N35 acceptance remain UNVERIFIED. This smoke uses an SDK client capable of stable RO request IDs. Publication faults remain in the synthetic isolated stand. Earlier user-reported observations retain their original attribution.
## C36-R4 Controller Stop rerun

The integrated R4 candidate was exercised with OpenCode 2.5.1, `opencode/hy4-flash-free`, and an outer ACP SDK 2.12.1 client using text delivery without MCP. A disposable run exited 0 after verifying six exact persisted answers in three Operations: ordinary continuation, active Controller Stop followed by a prompt, and active Controller Stop followed by an RO process restart and a prompt. Both stopped turns recorded native cancellation, acknowledged close and resume before the next prompt. The exact-marker assertion reads the saved Assessments. The outer presentation trace is not the answer comparison.

The prolonged close race is verified independently at ProviderPort. Worker Stop on the installed model, MCP parity, Zed UI Stop, and a second installed ACP provider remain UNVERIFIED for R4.


## C36-R8 Controller delivery and continuity

- ACP SDK 2.12.1 controlled peers validate text and HTTP MCP prompts, exact Finding counts, independent standalone attachment selection, and UTF-8 resource delivery. Store reopen controls distinguish resume, load, fallback to new, and new-session selection after a controlled late contradiction. These are fixture-backed checks.
- Installed OpenCode 2.6.7 is exercised with a disposable Store and ACP transport tracing. The R8 engineering handoff records exact source, prompt counts and observed results for available text, HTTP MCP and Stop scenarios. Zed Stop-button coverage, a second authenticated ACP provider, and the complete compaction and pressure combinations require separate verification.

## C36-R11 native acceptance

The real SDK subprocess test harness covers paired resume and load, busy contention with a second client, intermediate launch failure, Store reopen and later recovery. The synthetic provider results do not establish installed model or GUI behavior. Track final-build Codex ACP and OpenCode profile round trips, current permission settings, Zed Stop and reopen with a concurrent independent chat, cross-provider routing, Controller and Worker compaction, and direct installed Codex CLI separately. Record the client and provider versions, exact installed revision and redacted Operation evidence for each observed case.
