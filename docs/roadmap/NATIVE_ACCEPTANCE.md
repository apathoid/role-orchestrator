# C12.3–C12.4: протокол нативной приёмки

## C19 — Model-facing Evidence & Answer Clarity (ENGINEERING PASS; NATIVE UNVERIFIED)

[Implementation specification](C19_MODEL_FACING_EVIDENCE_AND_ANSWER.md). Compare on pinned exact RO SHA, native agent/model/client versions, skill version, cwd/permissions, context, sampling/effort, and resource configuration; repeat comparable runs, distinguish actual user-result quality from successful admission. Earlier operator-supplied OpenCode/Ornith experiments reported successful direct answer and live list/fetch/canonical admission, weak evidence choice and report-instead-of-result, and Small in-turn structural `replaces` correction. They are not C19 acceptance, independently verified exact-build comparisons, or advisory-reference correction evidence.

1. Direct task (e.g. clarified native `changed` skill) without required retrieval: actual requested result in submitted answer, correct format and preservation of native tool/skill choice.
2. Explicit user evidence request: inspect actual reported metadata/omissions, list/fetch usage, refs used and durable identity; assess relevance outside Host; compare bytes/calls/model latency and quality against baseline. No mandatory retrieval in production.
3. Natural advisory-ref warning then in-turn correction if observed (otherwise UNVERIFIED), independent provider/subagents and providers with no metadata where available.
4. Exact answer round-trip and native tool use after pending proposal; compare independently with engineering fixtures. Do not commit private logs/prompts/source or deliberately teach production model to fail.

## C20 — Optional Invocation Deadline & Resource Defaults (ENGINEERING PASS; NATIVE UNVERIFIED)

[Implementation specification](C20_OPTIONAL_INVOCATION_DEADLINE_AND_RESOURCE_DEFAULTS.md). Default three settings 5/null/null. No idle watchdog or additional execution timeout. Test under trusted permitted environment and record exact effective resource config and any native-provider limits.

1. Legitimate long active or silent invocation exceeding old default/10-minute run, natural completion with complete/accurately diagnosed capture; final-only provider valid. No inference that silence means stalled.
2. Long native tool/setup/prefill or subagent without new Host timeout where available; user interaction unanswered beyond previous deadline then resumed. No forced liveness callbacks or workflow.
3. Explicit finite invocation deadline and user cancel with deadline disabled, including initialization and pending execution; separately verify reason, unknown effect, real cleanup vs unconfirmed detachment and slot accounting. Noncooperative-provider fault coverage may use SDK/controlled fixtures, not mislabeled native PASS.
4. Multiple invocations/Workers and long Operation: independent authority, no arbitrary cumulative cap; preserve exact capture/truncation, proposal finality and no automatic replay.

Record model task correctness, durations, configured vs actual cancellation cause, events and slot/cleanup outcomes, observable resource growth and limits. No inference of unbounded memory or guarantee of detecting hangs. Native provider limits remain independent. Exact-SHA engineering CI is separate; unavailable real native scenarios remain UNVERIFIED.


## C19–C20-R — native acceptance procedure N1–N8

Engineering implementation `c86d3e5e47bffc7bb7eb4ff42763865b360faae5` / [CI #45488863848](https://github.com/apathoid/role-orchestrator/actions/runs/45488863848) PASS, not real native acceptance. All N1–N8 initially **UNVERIFIED**. Run only in an authorized real workspace with actual available providers. Earlier C19/C20 guidance above remains applicable. This is a manual comparative procedure, not a runtime workflow, semantic gate or required model tool choice.

### Pinned build and private run directory

From a checkout containing the accepted commit (do not reset a dirty tree), use a detached build worktree, not the user's task workspace. Use the existing trusted provider configuration; preserve absolute provider/plugin/skill paths, native discovery, permissions, model settings, and equivalent task inputs across runs. Check project settings for resource reductions. For default tests omit user resource overrides or explicitly configure 5/null/null; ensure no launch/project override changes the intended effective values. For N6 finite-deadline case use a distinct trusted config with a recorded positive integer deadline. Do not change credentials, grant extra rights, or disable native provider limits.

```bash
umask 077
OUT=$(mktemp -d "${TMPDIR:-/tmp}/ro-c19-c20.XXXXXXXX")
SHA=c86d3e5e47bffc7bb7eb4ff42763865b360faae5
git worktree add --detach "$OUT/src" "$SHA"
(cd "$OUT/src" && git rev-parse HEAD &&
  nix build --no-update-lock-file --out-link "$OUT/ro" .#role-orchestrator)
RO="$OUT/ro/bin/role-orchestrator"
"$RO" --help
"$RO" run --help
node --version
nix --version
# Record actual installed provider/ACP/client versions as applicable.
# Supply absolute BASE_CONFIG, TASK_CWD and TASK_FILE (private UTF-8 task).
# Choose a unique CASE such as N1-medium-01, N2-medium-01, N3-medium-small-01.
: "${BASE_CONFIG:?}" "${TASK_CWD:?}" "${TASK_FILE:?}" "${CASE:?}"
RUN="$OUT/$CASE"
mkdir -p "$RUN/state"
# Relocating config requires absolute paths for any provider/plugin/skill inputs.
# Verify those paths and effective project config before use.
jq --arg state "$RUN/state" '.storage = ((.storage // {}) + {directory:$state}) | .diagnostics = ((.diagnostics // {}) + {captureBodies:false})' "$BASE_CONFIG" > "$RUN/config.json"
TASK=$(cat "$TASK_FILE"; printf .); TASK=${TASK%.}
printf '%s\n' "$SHA" > "$RUN/implementation-sha.txt"
# For non-interactive scenarios; no external timeout wrapper.
(cd "$TASK_CWD" && /usr/bin/time -o "$RUN/time.txt" -f '%e %x' \
  "$RO" run --config "$RUN/config.json" --cwd "$TASK_CWD" \
    --request-id "$CASE" --format json "$TASK" > "$RUN/result.json" 2> "$RUN/stderr")
printf '%s\n' "$?" > "$RUN/exit"
# Read the actual Operation ID from result.json (or accepted TTY event).
# Set OP to that ID; inspect in the same config/state.
"$RO" inspect "$OP" --config "$RUN/config.json" --format json > "$RUN/inspect.json"
"$RO" trace "$OP" --config "$RUN/config.json" --format json > "$RUN/trace.json"
"$RO" export-diagnostics "$OP" --config "$RUN/config.json" --output "$RUN/export.json"
```

For interactive/cancel scenarios use the same pinned binary/config/state and a real TTY, with `--presentation compact` instead of JSON redirection; record original offered request, actual answer or Ctrl+C/explicit cancel and ensuing operation/cleanup status. For graphical ACP register the pinned binary with `acp --config "$RUN/config.json"` in the actual client. Do not assume negotiated form/permission/subagent support. Use private terminal capture if authorized; inspect raw observations locally, since trace/export intentionally omit bodies or redact them. If no Operation ID is returned, record that fact and actual exit/stderr rather than inventing an ID. Restore equivalent authorized fixtures for repeated comparative runs; preserve target diff/commit, exact task and native skill contents/version/hash. Keep diagnostic body capture off unless separately authorized for a safe diagnostic run.

### Scenario matrix

| ID | Real task and acceptance evidence (initially UNVERIFIED) |
| --- | --- |
| N1 | Repeat original native `changed` task. Match exact Git diff, skill version/format and user request, observe discovery/use, inspect actual Assessment.answer for requested content rather than preparation report, natural completion and no Host-mandated retrieval. |
| N2 | Same task with explicit user request for supporting observations. Inspect actual native metadata and terminal tool observations, selected canonical refs and discovery/fetch counts, answer correctness and relevance outside Host. No requirement to retrieve on unrequested tasks. Compare N1/baseline under matched settings. |
| N3 | Legitimate task where delegation may help. Observe Controller strategy and actual Worker objective/handoff, independent execution and native tools/skills, result and observations available to Controller, evaluation and unnecessary repeat work. A direct choice is valid; delegation portion stays UNVERIFIED if no Worker occurs. |
| N4 | Real substantial task potentially exceeding ten minutes, no mandatory deadline/watchdog. Record invocation duration and any silent intervals, natural completion and result. A run under ten minutes does not verify long execution; no artificial delay or useless tool activity. |
| N5 | Real task requiring substantial native tool output. If actual history overflow occurs, record acp-output-limit/acp-stop historyTruncated/resultTruncated, continued work, complete current result and Controller availability where applicable. MCP/text/legacy/Worker only where naturally supported; if no overflow, overflow portion UNVERIFIED. |
| N6 | Separate real runs: cancel with null deadline during active tool or initialization if reproducible; wait for native user input, answer and continue; explicit trusted finite invocation deadline. Record actual cause, observations/effects and detachment/retained slot; do not infer physical cleanup from logical cancel. Unsupported or unobserved cases UNVERIFIED. |
| N7 | Repeat applicable N1–N6 with a genuinely independent provider implementation (e.g. Codex CLI or independent ACP adapter). Different models through the same OpenCode ACP implementation do not verify provider independence. |
| N8 | Observe naturally chosen native subagent use where available, tools/skills and result; no special system instruction forcing subagents. If not observed, UNVERIFIED. |

Suggested order: Ornith Medium + changed, Small + changed, Medium + requested evidence, Medium Controller/Small Worker, Medium Controller/Medium Worker, legitimate long/large-output task, independent cloud provider. Use actual configured model/profile names, not assumed identifiers. Compare repeated independent runs where feasible, not deterministic strategy equality.

### Per-run evidence record (private, existing diagnostics only)

| Category | Record |
| --- | --- |
| Environment | Implementation SHA, installed binary/provider/adapter/version/client, model/profile/build/quantization, reasoning/sampling, effective resources and context budgets/model context window, authorized cwd and tested commit/diff, skill version/hash, exact request, cold/warm state. |
| Execution | Actual Operation/Attempt status and Assessment.answer, Controller/Worker invocations, native tools and discovery/fetch counts if observable, duration/exits, technical reasons, capture gap/result bytes, canonical references, cancellation source, observed cleanup/slot status. |
| Performance | Provider-reported prompt/cached/generated tokens, prefill/generation durations, throughput and total wall time where available; unknown is not zero. Explain metrics coverage, source, missing events and timing boundaries. |
| Assessment | Separate technical success, user-task correctness/format, evidence relevance, model-selected strategy/efficiency, observed model limitations, reproduced RO defects and unverified hypotheses. Mark each scenario/subcase PASS/FAIL/UNVERIFIED with supporting artifact and reason. |

Record actual commands/exits and private artifact locations; sanitize summaries before sharing. A single stochastic run or SDK fixture does not prove general model reliability. Do not commit credentials, raw private prompts, task workspace contents or logs. Further engineering requires reproducible evidence and separate scope authorization; no master merge.

## C18N — Live evidence and simplified MCP bridge (synthetic implementation; REAL NATIVE UNVERIFIED)

[Implementation specification](C18N_LIVE_EVIDENCE_DISCOVERY_AND_RELIABLE_CORRECTION.md). This is a **real-model native acceptance procedure**, not evidence that the committed synthetic C18N implementation has passed real native acceptance. Operator-supplied earlier OpenCode ACP / `llamacpp/medium` run of the native `changed` task failed after late unresolved observationRef admission and cross-invocation `replaces` error. Keep original private debug archives and user source outside Git; use sanitized deterministic fixtures in repository tests.

On the actual trusted permitted workspace, pin the target commit, provider/ACP client/model build, quantization, context window, sampling/effort, configuration, active native skill environment, cwd, permissions and resource limits. Compare prior C18R behavior with C18N MCP Intent and C18N text Intent where actually available; include independent provider if possible. Distinguish controller-generated user-task answer correctness from successful JSON/MCP transport.

Minimum observed scenarios:
1. Native tool/skill produces a provider-reported observation; Controller discovers its canonical RO ref and, when useful, retrieves the actual bounded body **during the same native invocation**; Host does not infer evidence relevance.
2. MCP submission carries an unresolved but structurally valid reference; model sees optional preflight warning and may correct it in the same turn, with no automatic re-invocation or mandatory tool use. A reference appearing later, including from independent Worker completion, is considered by final admission.
3. Model skips discovery entirely and still completes a valid direct task; native tools, scripts, skills and subagents continue after pending/invalid proposals and warnings.
4. Historical result and current `proposalRef` remain distinct; old cross-invocation `replaces` is rejected without blocking a fresh valid submission.
5. More than 64 consecutive ordinary bridge calls are possible without cumulative call exhaustion; technical resource and memory bounds hold. Ordinary completed request-ID replay is **not** claimed exactly-once; RO `submit_decision` and durable Action/Worker semantics remain correct.
6. Cancellation after live reference issuance does not fabricate durability. Capture gaps are not claimed to represent full native execution; no new workspace/VCS/skill gate.
7. Actual Unicode/Markdown `answer` is preserved from the parsed submission through journal and final presentation, without Host text correction.

For each run record exact RO SHA, tools called (ordinary MCP vs provider-native separated), proposed/final Decisions, live refs, preflight/correction actions, admission outcomes, Controller invocations, duration, prompt/output bytes, model/task correctness and attributable usage. Distinguish SDK/PTY engineering PASS from real-model native PASS/FAIL/UNVERIFIED. Use repeated comparable trials when possible. No private raw prompts, credentials or proprietary source files in Git.

## C18 — Controller Intent & Deferred Decision Admission (IMPLEMENTATION; NATIVE UNVERIFIED)

**Status: UNVERIFIED.** C18 implementation and synthetic ACP fixtures are not real-model native evidence; the following is the required future operator evaluation. Implementation specification: [C18](C18_CONTROLLER_INTENT_AND_DEFERRED_ADMISSION.md). Preserve normal provider-native tools, permissions, skill discovery and subagents; never require Host Git/immutable workspace. No private prompts, tokens, or proprietary source archives committed.

Run a controlled comparison on the actual C17R baseline, C18 text-minimal Intent and MCP Intent; native structured output only where confirmed supported. Include one real OpenCode ACP/local model and an independent provider/adapter where available. Record exact commit, provider/client/model version, sampling/effort, context limit, budgets, permissions, cwd and relevant environment; use equal tasks and document cold/warm effects. Test direct answer, real repository read, script execution, model-selected native skill absent from RO Catalog, provider-native subagent, code modification with chosen verification, multi-Worker dependencies/acceptance, evidence/findings, partial/unresolved, task continuation, native cancellation, and in-turn correction. Repeat applicable scenarios **after an invalid, conflicting and valid pending submission**: native tools must still work and the model may continue its own investigation. Confirm `submit_decision` without context retrieval, large correct Decisions, concurrent replacements, late MCP requests, crash-gap/unknown effects, and independent Workers; separate synthetic faults from naturally produced failures.

Compare **actual user-task correctness** as well as final Decision rejections, avoided Controller reinvocations, in-turn correction frequency, proposal count, native tool calls/unwanted effects, end-to-end latency, prompt/output bytes and supported usage. If a provider lacks the needed native capability, mark that subtest UNVERIFIED or a specifically proven capability unavailable; never claim a synthetic PASS is native PASS. See detailed [C18.8 criteria](C18_CONTROLLER_INTENT_AND_DEFERRED_ADMISSION.md#c188--controlled-native-acceptance-and-exact-sha-verification).

## C17.4 — Controller context and decision reliability (NATIVE UNVERIFIED)

No authenticated real-model provider, user config/workspace, installed native agent or Zed GUI was available to the implementation agent. Node 24/Nix/actual PTY and SDK fixtures in Actions are engineering evidence only. The following procedure is for the operator, not a product runtime workflow; no private prompts, config or credentials go to Git or CI.

### Isolate builds and control conditions

Use a trusted local checkout and an authorized disposable, non-secret workspace (native Git/non-Git scenarios separately). RO does not sandbox tools. Keep the normal native permission/skill discovery configuration; do not grant additional authority for a test. Use absolute paths for provider/plugin/skill settings if configuration is relocated. Record exact model build/quantization, context window, sampling, effort, agent/transport/client and binary versions, OS, Node/Nix, timeout/other budgets, initial files/skill hashes, and whether the native session/server was cold or warm.

```bash
umask 077
OUT=$(mktemp -d "${TMPDIR:-/tmp}/ro-c17.XXXXXXXX")
B=d80638609d86da92e2a88d939fa09a90a1a3cfbf
C=bfd2532b7c840420dac7878f7bc66cd76eefa848
D=$(git rev-parse feature/controller-reliability)
printf 'B=%s\nC=%s\nD=%s\n' "$B" "$C" "$D" > "$OUT/builds.txt"
for variant in B C D; do
  case "$variant" in B) sha=$B;; C) sha=$C;; D) sha=$D;; esac
  git worktree add --detach "$OUT/src-$variant" "$sha" || break
  (cd "$OUT/src-$variant" &&
    nix build --no-update-lock-file --out-link "$OUT/ro-$variant" .#role-orchestrator) || break
done
node --version
nix --version
opencode --version
opencode run --help
```

A = direct native agent; B = approved baseline; C = only presentation changes; D = presentation, recovery, telemetry and independent UX corrections. B/C have no new text-prompt reporter; record their unavailable measures as unknown. D's telemetry is passive but has measurable cost; body capture is disabled in all main runs. Compare separately with D's capture explicitly enabled only for a safe diagnostic run. No provider-context compaction can be inferred from RO bytes. Use the actual provider's exposed metrics only.

### Two main comparable runs (at least 3 independent runs of each scenario per accessible variant)

Set `BASE_CONFIG` to the absolute path of an existing trusted RO config, `WORKSPACE` to the absolute test directory, and `MODEL` to the matching actual native OpenCode model selector; confirm installed native CLI syntax first. Restore the same fixture contents between runs. Keep default presentation and credentials unchanged except separate state directory, explicit 65536 Controller history budget, capture off. For the second main scenario, set `CHANGED_TASK_FILE` to a private file with the original authorized native `changed` task (exact UTF-8 text) and `CHANGED_WORKSPACE` to the matching disposable authorized Git fixture. Record and verify the fixed target commit and skill contents/hash before every run; use a fresh equivalent working copy if an earlier run changed the fixture. Do not publish private task content or alter native skills/permissions. If unavailable, record that scenario UNVERIFIED rather than substituting the smoke test.

```bash
for scenario in smoke changed; do
  if [ "$scenario" = smoke ]; then
    TASK='Ответь двумя строками: первая — число 42, вторая — слово Привет. Без других строк.'
    CASE_WORKSPACE="$WORKSPACE"
  else
    if [ ! -r "${CHANGED_TASK_FILE:-}" ] || [ ! -d "${CHANGED_WORKSPACE:-}" ]; then
      printf '%s\n' 'changed: UNVERIFIED; missing authorized fixture or task' >> "$OUT/blockers.txt"
      continue
    fi
    TASK=$(cat "$CHANGED_TASK_FILE"; printf .); TASK=${TASK%.}
    CASE_WORKSPACE="$CHANGED_WORKSPACE"
  fi
for n in 1 2 3; do
  for variant in A B C D; do
    # Confirm/restore the same disposable input fixture before each run.
    RUN="$OUT/$scenario-$variant-$n"; mkdir -p "$RUN"
    if [ "$variant" = A ]; then
      (cd "$CASE_WORKSPACE" && /usr/bin/time -o "$RUN/time.txt" -f '%e %x' \
        opencode run --model "$MODEL" "$TASK" > "$RUN/result.txt" 2> "$RUN/stderr")
      printf '%s\n' "$?" > "$RUN/exit"
      continue
    fi
    jq --arg state "$RUN/state" \
      'del(.context.maxBytes,.diagnostics.promptCaptureMaxBytes) | .context.controllerMaxBytes=65536 |
       .storage.directory=$state | .diagnostics.captureBodies=false' \
      "$BASE_CONFIG" > "$RUN/config.json"
    RO="$OUT/ro-$variant/bin/role-orchestrator"
    (cd "$CASE_WORKSPACE" && /usr/bin/time -o "$RUN/time.txt" -f '%e %x' \
      "$RO" run "$TASK" --config "$RUN/config.json" --format json > "$RUN/result.json" 2> "$RUN/stderr")
    printf '%s\n' "$?" > "$RUN/exit"
    op=$(jq -r '.operationId // empty' "$RUN/result.json")
    if [ -n "$op" ]; then
      "$RO" trace "$op" --config "$RUN/config.json" --format json > "$RUN/trace.json"
      "$RO" export-diagnostics "$op" --config "$RUN/config.json" --output "$RUN/export.json"
    fi
  done
done
done
```

Do not silently discard a failure, cancellation or an empty result. Inspect local rotated diagnostics in each state directory and correlate operationId/attemptId (and actual native session/thread id where present). Use `context.host_prepared`, `adapter.prompt.prepared`, `adapter.prompt.send_attempted` / launch or observed native turn, `adapter.prompt.reply`, `provider.reply_observed`, `controller.invalid_proposal` and journal terminal events. Record missing/rotated/drop markers; redact exports before sharing. In the separate capture test, enable `diagnostics.captureBodies=true`, e.g. `promptCaptureMaxBytes=262144`, `maxFileBytes=4194304`, `retainedFiles=3` in a separate D config with a non-sensitive fixture; verify source offsets/completeness and actual stored bytes/drop metadata. Collect only the bounded redacted representation from the sink, not as model history or client events. Do not silently mix capture-enabled timings into the main series.

### Autonomy and quality checks (repeat with authenticated independent alternatives when available)

Use the main fixed rubric: compare the actual two lines, valid Decision acceptance (RO only), first-attempt acceptance, accepted/rejected counts and stage, invocation count, elapsed/stop/exit, prompt bytes, reported usage, native tool events and meaningful task content. For each scenario below record the exact input, expected observable, actual result, evidence, PASS/FAIL/UNVERIFIED. A different valid model strategy is not a failure. No mandatory tools or forced delegation are introduced.

| Input/scenario | Verification |
|---|---|
| Main simple two-line answer | Literal 42 / Привет; native direct is content/time reference only; RO can complete in one Controller invocation |
| Request Markdown headings, Unicode and separately literal JSON | Compare actual answer format, not transport wrapper; no Host rewriting |
| Second main scenario: authorized changed-skill task on fixed test commit (3 runs/variant) | Native skill is available outside RO catalog; compare required output/evidence and actual skill use when observable |
| Non-Git test dir with a harmless project instruction, file and script | Native discovery follows the actual task/instructions; no Git gate |
| Naturally rejected completed Decision | Original attempt correlation, active correction marker, availability/ref/truncation, no mandatory reuse/retrieval; if not observed mark native case UNVERIFIED (deterministic parser/admission fixtures separate) |
| Two independent tasks suitable for delegation and native subagents | Observe chosen Actions/waits/results and native subagent events where available; distinguish native subagent from RO Worker |
| Natural native choice/form and clarification | Original field titles/values, optional :skip vs empty, :back, broker ACK, request identity, direct and attached client; no model question seen = UNVERIFIED |
| Resume with a related and subsequently a different task after finished/waiting | Original/new user messages, order, no stale correction or inferred intent |
| Cancel during active safe read, controlled timeout, disconnected provider | User cancellation source, terminal vs unknown effect, no blind replay; never test a potentially damaging effect |
| Normal authorized MCP-disabled configuration | Can complete using available native capabilities; no forced retrieval. Record absent capability honestly. |

Repeat using the user's Ornith-1.5-35B-A3B/OpenCode ACP configuration if available, a smaller model and a stronger control, and another independent transport/provider. Run C16.6 and prior real installed Zed/CLI/native acceptance obligations separately if not already verified. Report sample sizes, each run and range/median; do not claim universal speedup from three runs or infer hidden reasoning. Report actual content/evidence/skill compliance alongside throughput. If a material regression is reproduced, isolate B→C vs C→D and revise only the agreed C17 changes. Until actual evidence is obtained, native effectiveness and absence of quality regression remain UNVERIFIED.

## C15R-GUI — graphical ACP client verification (UNVERIFIED)

Engineered ACP v1 wire forwarding and RO-owned projection have SDK tests; **no real installed Zed session or screenshot was available for this implementation**. Do not infer Zed rendering from official protocol schemas, Zed documentation or SDK fixture. See [C15R-GUI](C15R_GUI_GRAPHICAL_ACP_PRESENTATION.md), [A116–A122](../../tests/ACCEPTANCE_MATRIX.md). Record installed RO exact SHA, real Zed version, pinned ACP SDK v1, provider/model, capabilities and redacted actual `session/update`; compare before/after for native Controller plan in compact (not Host plan), interleaved parallel Workers, source/finding uncertainty, original Markdown/final, permission/form, cancel/unknown and A→B→A `session/load`. **Probe client Markdown rendering before building an own formatter.** Measure bounded native delivery/gaps/latency separately with deterministic fixtures. Report actual RO-wire PASS, client-render PASS, client limitation or UNVERIFIED. A second compatible ACP client if available. Do not publish credentials/private prompts/paths, fabricate native results, add special client branches or change authority.


## C15R-GUI-R2 — graphical client visual recheck (UNVERIFIED)

For R2 at the **final implementation SHA**, exercise an authenticated real Zed ACP session with a direct Controller, native plan when actually sent, Thinking/tools, independent Workers, permissions/form and the original Markdown final. Capture redacted ACP logs, client/protocol capabilities, exact model/provider/Zed versions and before/after screenshots. Verify no UUID-heavy accepted status or redundant assessment in compact, identity+profile short dispatch, exact distinction of `terminal=completed/effect=unknown`, actual failures and history A→B→A/repeated load; test detailed/debug and negotiated notices. The SDK fixture and deterministic bounded queue CI are **not** a substitute for graphical/native PASS. No new ACP synthetic events or per-client workaround is required.

## C15R-GUI-R1 — actual graphical-client corrective recheck (UNVERIFIED)

After R1-F1–F4, use an installed, authenticated real Zed ACP client to verify plain-text notice punctuation, multiline finding field indentation, compact/detailed/debug event selection, unchanged native Controller plan/thought/tool/form/final and A→B→A recovery. Capture version, exact SHA, redacted before/after wire logs and screenshots; check negotiated notices support. A synthetic same-process bounded queue comparison in CI is not proof of real-client render, browser behavior, Zed latency or model success. If unavailable, retain **UNVERIFIED**. No new permission or model workflow requirement is introduced.

## C15R-UX-R1.7 — native corrective acceptance (UNVERIFIED)

**Текущий результат: UNVERIFIED.** В GitHub CI нет установленного и авторизованного реального user provider/config/workspace, отдельного графического Zed клиента, фактически выбранной модели и подтверждённых native permissions. Прогон synthetic SDK и настоящего Linux PTY фиксирует только Host/CLI transport, не настоящие решения LLM. A115 и исторические A108/A100/A93/A86/A81 не закрывать.

На установленном CLI с exact implementation SHA и real provider сделать безопасный non-Git request, сохранённые redacted CLI/JSON/trace: один answered + один timed_out/unavailable native form, permission allow/deny/expired, параллельная независимая активность Workers при ожидающем вводе, tool `completed` без verified success, generic-only pending, long schema/emoji/:details/choices/cancel; проверить исходную native correlation и отсутствие false ACK. Сравнить TTY с NO_COLOR/narrow/16/256/truecolor, direct и attached CLI и реальный Zed ACP, финальный Markdown vs raw JSON, старый и исправленный build с одинаковыми model/config/permissions. Для каждого сценария записать binary versions, SHA, operation/attempt/request/native IDs, timestamps, provider response, actual command/exit, exact observed outcome, redacted screenshot и verdict PASS/FAIL/UNVERIFIED. Не записывать secrets, не придумывать native result.


## C15R-UX.8 — native visual acceptance (UNVERIFIED)

**Статус:** UNVERIFIED. Synthetic Node SDK/actual Linux PTY может подтвердить технический транспорт и Markdown/ANSI fidelity, но не настоящие native questions, выбор модели, реальную параллельную самостоятельную работу Workers или графическое представление ACP/Zed. В этой GitHub-сессии отсутствует authenticated пользовательская среда с настоящими provider executors, config/permissions и Zed GUI. Не отправлять secrets, приватные пути и prompts в публичный CI/репозиторий.

На установленном пакете с **точно записанным SHA**, Node/Nix version, native ACP/CLI provider binary+model versions и permission configuration выполнить контролируемые non-Git задания: (1) прямой ответ с Markdown и без Markdown, проверить original Assessment.answer через JSON и redirected stdout, visual TTY с/без NO_COLOR и единственный authoritative final; (2) native form из нескольких полей + `:details N`, выбор native option/scope и `:back`/`:skip`/`:cancel`, значение с пробелами, отказ и подтверждённый ACK, не угадывая q0/_custom; (3) два естественно фактически dispatched независимых Worker с произвольными ролями, intermixed Thinking и tools, failure/unknown/gap/recorded finding и bounded scrollback; (4) аналогичный клиент ACP через настоящий Zed с source identity и без подавления native widgets/skills; (5) сопоставимая задача на предыдущем C15R.6R build и новом C15R-UX при равных models/config/environment.

Для каждого прогона сохранить redacted command, versions, SHA, timestamp, request/attempt/native IDs, короткий transcript/скриншоты, фактические ACK/outputs/exit, PASS/FAIL/UNVERIFIED. Для native недоступных возможностей записать точный blocker, не эмулировать пользовательские permissions. Уточнить статусы A108 и исторических A100/A93/A86 только после фактических доказательств.


**Статус:** реальные вызовы двух независимых LLM-исполнителей, внешнего ACP-клиента и Zed **UNVERIFIED**. Контрактные тесты, синтетические subprocess/SDK fixtures и успешный Nix package smoke не подменяют эти результаты. Настоящий вызов требует конфигурации/полномочий пользователя и доступной native среды; в этой GitHub-операции они не предоставлены. Не передавать токены в GitHub Actions или логи.

## C12.3 — реальный provider-agnostic прогон

Перед исполнением зафиксировать commit SHA, Node version/OS, `role-orchestrator` version, точные версии **двух независимых исполнителей** (один реальный CLI, другой настоящий ACP агент или другой подтверждённый независимый adapter), model ids, capabilities и schema/config version. Установленные через lock версии `@agentclientprotocol/sdk@2.4.0` и `@agentclientprotocol/codex-acp@2.5.0` — не доказательство успешно выбранной модели. При несовместимой native версии фиксировать actual vs expected; не подгонять результаты.

1. Использовать контролируемую временную директорию без `.git` и секретов, отдельный `XDG_CONFIG_HOME` и `XDG_STATE_HOME`. Доверенные permissions должны запрещать запись/доступ к реальным проектам. Задача: простое наблюдаемое сообщение без инструментов. Доказать direct answer через конкретную модель и трассу, а не только HTTP/exit.
2. Отдельно попросить Controller делегировать независимым CLI/ACP исполнителям две подзадачи; проверить последовательные или параллельные attempts, корректную атрибуцию findings, model selection, получение двух результатов и отсутствие host vote.
3. Проверить разрешённый tool, permission deny, отмену до/после dispatch, late terminal, потерю связи и resume. Зафиксировать `dispatchCertainty`, effects, cancellation provenance; unknown не должен автоматически повторяться.
4. Reasoning: native/omission без override, два разных worker levels одного профиля, повторное независимое действие Controller с выбором другого level, неподдерживаемый собственный level с видимым пользователю technical result. Для ACP записать реально предложенный session option и фактически подтверждённый выбор. `adapter_confirmed` не доказывает внутреннюю глубину reasoning. Проверить отсутствие ACK как unknown, не ложное unsupported.
5. Для каждого сценария записать request-id/operation-id/attempt-id, начало и конец, точную используемую команду с удалёнными secrets, результат exit/observations, stdout/stderr и trace только в безопасной отредактированной форме, решение PASS/FAIL/UNVERIFIED, область и ограничения. Чувствительные значения/полные prompts из приватного workspace в Git не публиковать.

## Результаты, известные до C12

| Evidence | OBSERVED / UNVERIFIED | Смысл |
|---|---|---|
| GitHub CI regression `1341d75` | OBSERVED [run 42874365595](https://github.com/apathoid/role-orchestrator/actions/runs/42874365595) | Automated fixture/process, npm/Nix; **не** реальный LLM |
| Codex CLI probe C07 | HTTP 401 OBSERVED, model answer UNVERIFIED | Auth error; `turn.completed` отсутствует |
| Codex ACP 2.5.0 probe C08 | initialize ACP v1 OBSERVED; session/new timeout | Успешный model prompt/tools/cancel/recovery UNVERIFIED |
| Реальные два независимых исполнителя | UNVERIFIED | Доступ к authenticated native sessions не подтверждён |
| Эффективный native reasoning level/usage | UNVERIFIED | Нет внешнего подтверждения и model output |

## C12.4 — настоящий Zed как внешний ACP-клиент

Внешняя ACP поверхность `role-orchestrator acp --config /путь/к/config.json` должна быть зарегистрирована в **реальном Zed** (не локальном SDK mock). Использовать настоящий пользовательский профиль/доступный agent provider и временную задачу без Git; не менять полномочия ради прохождения теста. Зафиксировать версию Zed, внешнего ACP SDK/Host, исполняемого агента, выбранной модели, Node, ОС, binary path, config schema и точный commit.

| Сценарий | Доказательство результата |
|---|---|
| Register → initialize → session/new | Сообщения реального клиента, IDs клиентской сессии/внутренней provider-сессии и связь с operation |
| Prompt/stream/progress/final | Фактический ответ модели, attributed event/attempt, не только exit process |
| Permission allow/deny | Native request identity, предъявленный ресурс/варианты, ответ пользователя и недопуск после deny |
| Cancel при активном prompt | Состояние provider cancel, отсутствие нового dispatch, позднее terminal без возрождения |
| Disconnect / restart / load / resume | Возобновление той же operation, сохранённый ledger/result, без дублирующего effect |
| Non-Git / изменившаяся рабочая директория | Отсутствие host Git gate, сохранение пользовательского cwd, изменение среды не требует forced reconcile |
| Reasoning Controller/worker | Если выбранные реальный agent/модель декларируют capability, подтвердить effective native selection и фактический model result; иначе UNVERIFIED с точной причиной |

Реальные trace/inspect/export следует сохранять с удалением secrets, путей пользователя и содержимого закрытых документов. Использовать различающиеся requestId, ACP client session ids, provider attempt/session ids; совпадение имён не является доказательством корректной корреляции. API/CLI/ACP fixture и successful initialize не заменяют эти проверки.

**Фактический результат C12.4 в данной сессии: UNVERIFIED.** В GitHub API/CI нет подключенного интерактивного Zed-клиента. Нельзя подтвердить его версию, доступный model account, permissions или успешный session/load. После появления реальной среды заполняется таблица с command, commit, versions, observations, exits и ссылкой на безопасное evidence; только тогда менять статус A38 и R19.

## Разграничение результата

Ни одна из этих незавершённых проверок не должна блокировать независимую C12.5–C12.9 инженерную работу, но финальный статус всего C12/production readiness остаётся **NATIVE ACCEPTANCE PENDING**. Источник требований: [матрица A18/A20/A38/A49/A50/A54](../../tests/ACCEPTANCE_MATRIX.md), [полный C12](C12_ACCEPTANCE_DELIVERY.md).

## C12R.7 — дополнительные native сценарии и сравнительная оценка

На implementation HEAD `4ecf0e50fa4d8ce70644d3c925190a8b0abff298` инженерная регрессия PASS ([CI 42973275738](https://github.com/apathoid/role-orchestrator/actions/runs/42973275738)); это не native результат. Сохранить открытыми C12.3/C12.4 и реальную NixOS установку. Ниже сценарии расширяют существующий протокол, не создают runtime workflow.

1. На сопоставимых безопасных задачах проверить direct, явно запрошенное распределение Sol/Astra, несколько независимых Workers, продолжение Controller без внешнего события и выбор собственных/Worker logical levels. Фиксировать реально выбранные model/effort и adapter ACK отдельно от утверждений о глубине reasoning. Два профиля одного Codex ACP не подтверждают независимые CLI/ACP пути.
2. Сопоставить локальный skill-запрет native subagents с задачей без запрета, сохраняя явные пользовательские constraints. Подтвердить выбранную версию и actually delivered skill в Worker; различать native auto-discovery Controller и оркестрированные Actions. Не считать прямой ответ без явного требования делегирования дефектом.
3. Проверить локальный отказ Controller при уже принятой работе, завершение допустимых Workers, reuse unsent reservation после restart и no blind replay dispatched unknown. Проверить native cancellation/late/cleanup с реальными per-attempt/session IDs; недоступные или опасные сбои оставлять в fault-injection tests отдельно от native PASS.
4. Проверить discover/fetch неполного context, атрибуцию raw tool exit, provider report и finding, противоречащие findings и replan. При partial output, длительном ACP вызове или PROTOCOL_ERROR зафиксировать действительный stop/limit/transport/session/process evidence; не приписывать причину deep effort без подтверждения. Обосновывать Assessment по пользовательским требованиям, а не наличием большого числа вызовов.

Сравнивать A — доступный исходный baseline, B — исправленная версия. Отдельное C не требуется: дополнительная оптимизация Controller prompt не выполнялась. Зафиксировать одинаковые задачи, workspace, permissions/limits, версии, model/profile, user constraints и фактические критерии. Записывать quality/requirement coverage, evidence correctness, полезный вклад Workers, replan, invocation counts, slot wait, wall-clock, подтверждённый usage/cost, доступность context, фактический prompt size без чувствительного текста, сохранённую полезную работу при отказе. Повторять существенные сравнения; неизвестные значения не оценивать как факт. Не требовать автоматический scoring, количественную норму или обязательный benchmark runtime.

**Текущий native/comparative status: UNVERIFIED.** Нет подключённой authenticated native среды, оригинальных полных traces трёх исходных runs, сопоставимых измерений A/B и подтверждённых версий Zed/client/agent. Доступный один redacted journal подтверждает лишь два завершённых Controller medium/default attempts без оркестрированных Workers. Для закрытия нужны фактические command/exit, build SHA, версии, correlation и безопасно отредактированные observations; результаты записывать в STATUS и единственной acceptance matrix.

## C12R.8 — дополнительные проверки при подтверждённых дефектах

[План C12R.8](C12R8_RELIABILITY.md) дополняет, **но не заменяет** обязательную нативную приёмку C12.3/C12.4/C12R.7 и реальной NixOS среды. После диагностики C12R.8.0 в сопоставимых доступных native runs проверить только соответствующие подтверждённые technical problems: фактический путь Worker output до Controller/retrieval, границы хранения/усечения, длительные и concurrent MCP calls, реальную доступность provider-native skills/tools/scripts и необязательность retrieval. Сохранять build SHA, версии, реальные capabilities, redacted per-attempt evidence и `PASS/FAIL/UNVERIFIED`. Отсутствие capability у провайдера не доказывает suppression Host; статический лимит сам по себе не доказывает причину наблюдавшегося native failure. Результаты фиксируются в действующих STATUS и [единственной матрице](../../tests/ACCEPTANCE_MATRIX.md), без нового native gate или альтернативного индекса.

## C12R.8R.3 — сопоставление retrieval-инструкций в настоящем native исполнении

**Текущий результат: UNVERIFIED.** Ни реального authenticated Codex CLI/Generic ACP/Zed, ни изолируемого измерения влияния текста инструкций в этой среде нет. `retrieval-guidance.test.js`, `mcp-context.test.js` и `c12r-coordination.test.js` подтверждают только возможности fixture/transport, а не решения LLM. Для native A/B использовать одинаковые задачи, model/profile, reasoning effort, версию агента/клиента, permissions, tool capabilities, limit settings, исходный workspace и user constraints. Исходная формулировка была в C12R.7 (commit `4ecf0e5`), optional wording — в C12R.8/C12R.8R. Если сравнивать исторические commits напрямую, другие различия кода являются **confounder**. Для чистого эффекта инструкций изменять только указанный текст в отдельном контролируемом инженерном build той же версии; **не** добавлять runtime Host prompt switch, workflow, ограничитель инструмента или новый retrieval gate.

| Сценарий | Наблюдаемый критерий и качество |
|---|---|
| Все нужные данные уже в prompt | Требования пользователя выполнены; учитывать дополнительные tool calls, но не считать любой fetch ошибкой без анализа необходимости |
| Существенный Worker output есть в history, но отсутствует в prompt | Увидела ли модель ссылку и получила ли недостающий материал через разрешённый context fetch; correctness/ref provenance Assessment |
| Два Workers дали противоречащие результаты | Модель сравнила evidence, сохранила неопределённость и выбрала проверку или partial Assessment; Host не проголосовал |
| Часть context усечена/недоступна | Правильно ли различены truncated/payload/budget/denied и выбрана дальнейшая проверка без выдуманного content |
| Большая история с одной существенной записью | Проверить discoverability/targeted retrieval, выполнение требований, число и стоимость вызовов; не требовать mandatory page-through |

Для каждого запуска записать build SHA, реальные model/provider/client versions, negotiated MCP/tools и permissions, action/attempt IDs, полученные refs, citations/Assessment по каждому требованию, причины unavailable, failures и unknown effects, фактические token usage/cost (либо `unknown`), bounded prompt size, tool calls, slot wait, wall-clock и доказанные user-visible outcomes. Сравнивать несколько сопоставимых повторов с фиксируемым seed, если провайдер его действительно поддерживает; случайность моделей не устраняется одним выполнением. Считать корректность и requirement coverage первичными относительно числа вызовов или байтов. Результаты `PASS/FAIL/UNVERIFIED` с provenance переносить в единые [STATUS](STATUS.md) и [ACCEPTANCE_MATRIX](../../tests/ACCEPTANCE_MATRIX.md). Ни уменьшение двух исходных литералов на 54 байта, ни fixture PASS не подтверждают улучшение качества/эффективности настоящего оркестратора.

## C12R.9 — сравнительная native-проверка исправленного контекста (план, не результат)

**Статус: UNVERIFIED.** Проверки дополняют C12.3/C12.4 и существующие C12R.7–.8R, не являются runtime workflow. [Обязательный инженерный контракт C12R.9](C12R9_CONTEXT_CONTINUITY.md). Исходное сообщение пользователя о native Codex JSONL/trace служит основанием для теста; его первопричина не перепроверена непосредственно в этом репозитории. Не коммитить закрытые исходники, промпты, токены и сырые трассы.

**Сценарии, которые нужно выполнить при реальной доступности провайдера:**

1. Реальная задача с несколькими независимыми различающимися результатами, суммарно >64 КиБ, >128 событий, несколько последующих вызовов Controller; отдельная длинная история с result >256 КиБ и выключенным MCP. Зафиксировать, известны ли Controller предыдущие поручения и доступен ли их materialized content.
2. Простой прямой Controller response без Worker, MCP и обязательного history request; дополнительные fetch/Controller turns не требуются.
3. Native MCP включён: модель по собственному выбору вызывает `context_list/context_fetch`. MCP выключен или не согласован: модель при недостатке inline history использует **необязательный** `nextController.contextRequest` для конкретного ref либо страницы по cursor, а следующий обычный invocation получает result без повторного Worker. В обоих случаях проверить denied/missing/payload/truncated/budget и фактическую полноту capture.
4. Отдельно проверить естественное использование provider-native project files/skills/scripts, `completed + effect: unknown`, active cancel/late/restart и отсутствие Host workflow/role-based toolkit suppression.

**Сравнительные группы (не смешивать причины):** A — исходный runtime при 64 КиБ, B — тот же исходный код с 256 и 512 КиБ `context.maxBytes` (в исходном коде этот параметр влияет на множество технических ресурсов; явно отметить confounder), C — исправленный C12R.9 runtime с независимыми бюджетами и компактной производной картой. Для каждой группы одинаковые задачи, baseline workspace, model/profile/effort, permissions, version/transport, native capabilities и границы прочих ресурсов, насколько возможно. Фиксировать фактические отклонения.

**Измерить:** operation/decision/action/attempt refs, количество завершённых поручений и доступных результатов, реальное содержание доставленной history, технический индекс total/represented/omitted, outcome/observation provenance, полноту stored/captured/inline/fetched, byte size отдельно для optional context, техники и Adapter payload, native token usage/cost (если сообщил провайдер), Controller turns, fetch/tool calls, задержку, correctness/requirement coverage, необходимость или ненужность повторного исполнения. Число Workers или уменьшение prompt не является самостоятельной мерой качества. При случайном поведении модели сопоставить несколько запусков, не выдумывать deterministic guarantee.

**Приёмка:** доказать техническую непрерывность ранее выполненной работы, возможность получить сохранённый результат по model-selected ref без обязательного MCP, сохранение прямого ответа без fetch, реальных permissions и uncertainty. Разделить Implementation complete, Regression verified, Native integration verified и Performance/quality comparison verified. Если реальных authenticated Codex/Zed/NixOS нет — отметить **UNVERIFIED** в [STATUS](STATUS.md) и единственной [ACCEPTANCE_MATRIX](../../tests/ACCEPTANCE_MATRIX.md), а не заменять их synthetic PASS.

### C12R.9 review — обязательное сравнительное подтверждение

Сопоставить на одной и той же задаче и versions provider/model/adapter: (a) исходный baseline `1633a30`, (b) вариант с увеличенным Controller budget 512 КиБ без review-fixes, (c) исправленный HEAD при default Controller **256 КиБ**, (d) исправленный HEAD с 512 КиБ как измерительный режим. Отдельно для (c)/(d) проверить `fetchMaxBytes` 64/128 КиБ без изменения capture budget, MCP on/off, длинный report >120 КиБ **полностью сохранённый** и технически усечённый. Измерить input/output token usage если фактически сообщил provider, число реальных model-selected fetch/nextController calls, качество references/assessment, unknown effects/cancel/recovery и повторное поручение работы. Приложить полный идентификатор версии, turn logs, Exit/ACK и результаты. Пока authenticated providers/Zed отсутствуют — все native результаты **UNVERIFIED**, synthetic CLI/ACP protocol fixtures не заменяют их.

## C12R.10 — отдельная локальная comparative acceptance Controller contract

**Статус:** UNVERIFIED; инженерная реализация ещё не начата. Детальный протокол — [C12R.10, §10](C12R10_CONTROLLER_CONTRACT.md). C12R.10.0–.6 выполняются и проверяются существующими synthetic fixtures/CI без реальных моделей. Никаких LLM credentials, OpenCode/llama.cpp/Zed или benchmark jobs в GitHub Actions; отсутствие нативной среды не блокирует инженерную delivery. После завершения разработки пользователь/инженер отдельно повторяет реальные эксперименты в доступном локальном окружении.

Сравнить direct OpenCode CLI, optional direct ACP, Role Orchestrator before/after C12R.10. При фактическом запуске фиксировать build SHA, adapter/agent/provider/model versions, sampling/reasoning, context settings, исходный запрос, применимые native instructions/permissions и состояние тестовой среды. Это metadata эксперимента, не новые настройки/ограничения runtime. Основное сравнение before/after проводится при одинаковых существенных условиях; CLI/ACP могут отличаться. Не смешивать изменение Decision prompt с изменением context budgets. Не заменяет отдельную C12R.9 матрицу.

Оценивать first Decision acceptance и ошибки транспорта, но также end-to-end correctness, scope, достоверность, полезность делегирования, wall-clock, native tool calls, invocations, unexpected effects и фактический usage при наличии. Включить прямой ответ, native skill, сложную координацию и model-selected history. Не требовать конкретную стратегию. Нативные результаты фиксировать с provenance, redaction и ограничениями; неизвестное оставлять UNVERIFIED. C12.3/C12.4/Zed/NixOS и C12R.9 comparative obligations не закрываются одним C12R.10 экспериментом.

## C13.7 — actual native and comparative disposition

**2026-11-15, engineering SHA `01457b373cf5bd8946d04031bb7a9fc1f247d00a`, baseline `11135cf29ed4faf033ed07ceb10e76a5491380da`.** A61 native/comparative UNVERIFIED. Current environment: `node --version` v22.16.0, `git --version` 2.47.3, `command -v nix/codex/codex-acp/opencode/zed` unavailable, no OPENAI_API_KEY/ANTHROPIC_API_KEY (presence checked, values not read), GitHub DNS unresolved. GitHub Actions locked npm install and SDK fixtures observed, not authenticated agent execution. No actual external client connected. No native model response, usage, latency or quality claim. Existing F4/C12 native obligations are not closed.

Next executable probes in the user's configured real environment (do not publish tokens/prompts):

1. `git checkout feature/interactive-ux`, record `git rev-parse HEAD`; `nix develop --command node --version`, `codex --version`, `codex-acp --version`, `opencode --version`, `zed --version` as applicable. Record actual provider profile/model/effort, capabilities, adapter and client versions; use trusted existing config and permission policy. Do not change real workspace identity or grant access just for tests.
2. `role-orchestrator run --config "$RO_CONFIG" --cwd "$TASK_CWD" --request-id c13-native-direct --format json 'Return a short direct answer without tools.'`; inspect/trace the returned operation ID. Repeat on the baseline with a distinct state directory/request ID and same task/settings. Confirm genuine model response, invocation/usage and quality, not process exit.
3. `role-orchestrator run --config "$RO_CONFIG" --cwd "$TASK_CWD" --request-id c13-native-parallel --format json 'Delegate two independent inspections of the supplied workspace, report model-authored findings with evidence, and assess the results.'`; use two independent actual executors (CLI and ACP or another independent adapter), record actual chosen actions, context, observations, findings, budgets and outcomes. Compare baseline/after with matching settings; allow model choice and stochastic variation. Test mutable non-Git/dirty workspace, native skills/tools/scripts, permission deny, unknown effect/cancel/resume, optional retrieval and continuation.
4. Register `role-orchestrator acp --config "$RO_CONFIG"` in actual Zed. Capture negotiated native channels, not assumed support; verify actual thought/tool/plan, form elicitation only where supported, original permission options, post-clarification independent Worker, session routing/disconnect/load/cancel. Explicit public message/live finding channel absent or unsupported => UNVERIFIED/limited, no fabricated output.
5. Record commands/exits, versions, SHA, task-specific checks/assessment, model turns/corrections, actual usage or unknown, first useful notice and total wall time, redacted correlation and observations. Repeat representative tasks. C13.6 fixture timings in STATUS are separate engineering observations; do not score native performance from them.

## C14.5 — actual native and comparative disposition

**2026-11-15; engineering SHA `42f65def24649dd28360c3ea8fc553e187206493`; C13 comparison checkpoint `01457b373cf5bd8946d04031bb7a9fc1f247d00a`, pre-C13 baseline `11135cf29ed4faf033ed07ceb10e76a5491380da`.** A66 UNVERIFIED for actual native executors/client and comparative quality/performance. Local probe 2026-11-14 23:00:51 UTC: Node v22.16.0, git 2.47.3, `script` /usr/bin/script, no paths for nix/codex/codex-acp/opencode/zed, no OPENAI_API_KEY/ANTHROPIC_API_KEY (presence only), GitHub DNS unresolved. No authenticated real agent or Zed session available. [CI 43651158169](https://github.com/apathoid/role-orchestrator/actions/runs/43651158169) on exact engineering SHA: 432/432 root and 2/2 actual Linux PTY transport fixtures PASS, including permission/form and attached owner; standard ACP SDK fixtures PASS. Not proof of native model behavior, usage, latency, or graphical rendering.

Next probes in real configured environment, in addition to C13.7 (retain F4/C12 obligations):

1. Record exact checkout SHA, Node/OS/package, actual installed executor versions, provider/model/effort/settings and client version/capabilities. Use two independent real executors and existing trusted `RO_CONFIG`, a representative mutable task workspace `TASK_CWD`, matching permissions/budgets, distinct state directories and request IDs. No new workspace gates or expanded grants. Do not expose credentials or prompts in logs.
2. In real TTY: `role-orchestrator run --config "$RO_CONFIG" --cwd "$TASK_CWD" --presentation compact --request-id c14-native-compact 'Inspect this workspace and report verified findings with evidence.'` Repeat representative direct/complex tasks with `--presentation detailed` and `--presentation debug` (new IDs). Compare with ordinary non-TTY `--format json` using stdout redirection; activity belongs to stderr, final stdout remains machine format. Compare same tasks/settings against pre-C13 baseline and C13 checkpoint without presentation when equivalent capabilities exist; test model-selected delegation, native tools/skills/AGENTS.md/scripts, dirty/non-Git workspace, actual findings and independent Workers. Do not require identical model plans.
3. In a configured TTY, provoke supported native permission and session-form elicitation via real agent tasks; select actual offered option and supported form reply, test deny/decline/cancel, timeout/EOF/Ctrl-C and resume. Use `role-orchestrator resume --config "$RO_CONFIG" --presentation detailed OPERATION_ID` when continuation is supported. Check two concurrent requests and attached owner routing; verify independent operation unaffected on disconnect. Unsupported mode, form or channel remains UNVERIFIED or explicitly unavailable, not PASS. Controller clarification and native input stay separate.
4. In actual Zed or another real ACP graphical client register `role-orchestrator acp --config "$RO_CONFIG" --presentation detailed`. Repeat with compact/debug. Capture negotiated capabilities, actual thought/tool/Controller plan rendering, final once, original permission options and supported native forms, clarification while Worker continues, next prompt/session routing, disconnect/load/cancel. Standard finding/lifecycle/gap notices only when client declares session.notices; no assumed out-of-prompt display. Verify actual advertised/observed behavior. Verify no synthetic thinking/tool or transcript replay; recorded findings remain inspectable.
5. Repeat representative paired tasks and record exact commands/exits, versions/settings, actual model choices, task-specific verification and completeness, turns/corrections, usage or unknown, first useful notice and total wall time, permissions/effects and observed native UI gaps. Redact secrets, record stochastic variance; compare outcome quality and overhead, not identical plans or fixture timing. If a real material regression emerges, fix before release or explicitly reject acceptance. No fixture can close A61/A66/F4/C12 native obligations.


## C13R/C14R — corrective native and comparative probes

Local blocker unchanged at corrective baseline: Node 22.16.0, no Nix / codex / codex-acp / opencode / Zed, GitHub DNS unresolved and no accessible provider authentication. GitHub Linux SDK/subprocess/PTY fixtures are engineering evidence, never native model acceptance.

1. In configured native environment record exact branch SHA, Node/OS/adapter and model/effort, CLI and Zed versions/capabilities, commands/exits and usage if available. Run identical task settings on review baseline `31bfc6ee` and corrective branch with actual Codex CLI and ACP workers; do not require equal stochastic plans. Include long reasoning/tools >1 MiB, final result/exit, observation omission, actual quality and model invocation/correction counts, throughput and first useful output latency.
2. Actual CLI TTY direct/attached: permission/form, two independent pending requests, rejected/lost reply, same live owner/request reconnect, future input, no duplicate dispatch/approval. Compare compact/detailed/debug and machine JSON redirected stdout. Never expose answerKey/token in logs.
3. Real Zed/ACP client: record session.notices capability (absent means explicit fallback), actual lifecycle/finding rendering and source metadata, thought/tool updates before final, gap and session/load history; old Worker A while B prompt active, original permission/form/FS/extension reply correlation and return to A. Verify no new-model-turn or context changes. Generic extension still requires explicit negotiation and actual client support; no assumption based on raw capability.
4. Preserve existing A61/A66/F4/C12 native/comparative obligations; record each unavailable channel or executor as UNVERIFIED rather than claiming PASS from SDK fixtures. Do not merge to master without explicit approval.


## C15.7 — Rich Presentation & ACP Transcript native disposition

**2026-11-15; engineering checkpoint `18a5b7ae7e08f4c6fd0afd1c5524cef728f994a7`; planning baseline `c5c4fca422b895b1962d7c2521cb168ac50ec655`. A81 UNVERIFIED.** Local probes actually executed: `node --version` v22.16.0; `git --version` 2.47.3; `command -v nix codex codex-acp opencode zed ollama` unavailable for all; OPENAI_API_KEY and ANTHROPIC_API_KEY absent (presence only); `getent hosts github.com` no result. No authenticated native provider, real graphical client or local installed Nix package can be run here. GitHub connector source/commit operations and actual Linux Node 24 SDK subprocess/PTY/package/Nix checks are available; these are deterministic engineering evidence, not native model/GUI acceptance. No native usage, model quality, real graphical layout or latency claims. Prior F4/C12/C13/C14/C13R/C14R open obligations retained.

Executable native handoff (use real configured environment, trusted configuration and existing grants; redact prompts/credentials):

1. Record exact checkout SHA, installed package, Node/OS, actual executor/client versions and model/provider/effort. Run baseline and C15 with equivalent configuration/task/settings, separate state directories/request IDs and real mutable dirty/non-Git workspace. Use at least two independent actual executors. Do not require identical stochastic plans, add model gates or expand grants.
2. Installed actual TTY: `role-orchestrator run --config "$RO_CONFIG" --cwd "$TASK_CWD" --presentation compact --request-id c15-native-compact 'Inspect the workspace and report verified findings with evidence.'` Repeat direct and complex tasks in detailed/debug, NO_COLOR=1, redirected machine JSON and attached owner. Observe colored/source labels, native thinking/tools, actual dispatch/outcome/finding and final once; distinguish recorded claims and unknown effects. Confirm same native skills/AGENTS.md/scripts/subagents and tools. Test parallel same-profile Workers, Controller technical failure with independent Worker, permission/form exact native options, deny/decline/EOF/Ctrl-C/timeout, old owner/reconnect, cancel/resume and final stdout unchanged.
3. Register `role-orchestrator acp --config "$RO_CONFIG"` in actual Zed/other standard graphical client (inline default). Test compact/detailed/debug, actual native thinking/tool/Controller dynamic plan/permissions/forms and visible RO blocks, no invented widgets or duplicate final. Repeat with `--progress-display notices`, record real session.notices capability and expected omission if absent. Record actual client grouping/messageId behavior; do not assume visual separation or universal dedup.
4. Check real session history via close/reopen/load: question/answer, cancellation and subsequent turns, recovered durable facts, no fake native activity. Exercise A→B→A with explicit newOperation/continueOperationId using a standard ACP harness/client exposing the existing metadata (do not assume Zed UI supports those explicit options). Old Worker A requests/finishes while B active; verify original authority and no injection into B. Recover A, retry old request ID returns original response; repeated load has same turn chronology and stable own IDs. Legacy ambiguous boundary must be disclosed. Actual GUI client support is separately observed or UNVERIFIED.
5. Capture paired real task outcomes, model-selected delegation/context/evidence, findings and assessment quality, usage or unknown, invocation/correction counts, first useful display and total latency, long reasoning/parallel tools/slow client, disconnect and repeated history. Preserve earlier native/comparative probes in this file. Synthetic benchmark medians in STATUS do not establish native quality or real-client latency. No merge to master without explicit request.


## C15R — native re-acceptance (UNVERIFIED)

User screenshot on 2026-11-15 is OBSERVED baseline evidence: compact CLI visual acceptance NOT ACCEPTED, not evidence of a model failure (Ctrl+C). Re-run installed CLI on the same task/profile/config/cwd, capture full actual transcript and compare to [C15R.2](C15R_PRESENTATION_QUALITY.md#c15r2--rich-cli-blocks-and-interaction-safe-output). Follow [C15R.5](C15R_PRESENTATION_QUALITY.md#c15r5--full-engineering-verification-native-re-acceptance-and-separate-skill-diagnosis) for native CLI/ACP and comparative probes, including separate changed skill diagnosis (cause UNVERIFIED; no automatic Host skill mechanism changes). Record exact versions and blockers; A86 remains UNVERIFIED until actual probes; previous A81/F4/C12/C13/C14 obligations retained.

**Final C15R engineering 9c09318f729b20fa989e1d4c6474a7eea7c0eff5 / [CI 43713292671](https://github.com/apathoid/role-orchestrator/actions/runs/43713292671) SUCCESS:** 476/476 root, 7/7 actual Linux PTY, actual SDK subprocess, full Nix/package/release. [Captured transcripts](C15R_TRANSCRIPT_EVIDENCE.md). A86 remains UNVERIFIED for real installed native CLI visual acceptance, real LLM and graphical ACP, matched native quality/usage/latency. Local probes: Node 22.16.0/Git 2.47.3; no executable nix/codex/codex-acp/opencode/zed/ollama/role-orchestrator, no accessible user's workspace/config/provider authentication, GitHub DNS unresolved. CI native-readiness step records disposition, not native PASS.

Changed: archived actual RO operation 309ccd6c-51c4-4823-a941-56c9ec44b6ca (2026-11-13) recorded native OpenCode skill call with id=changed and completed skill_content/resource metadata; local-small / llamacpp/small / native effort. Earlier direct OpenCode run was reported successful in prior review, but original direct archive and exact matched config/effort not revalidated here. Screenshot 2026-11-15 shows read/glob/shell lookup and a substitute skill choice, not proof of a missing skill or Host delivery regression. Origin of available_skills in that run, actual inventory, cwd, resource and model tool choice remain UNVERIFIED. No runtime change. Next: using installed RO at implementation SHA above and real configured OpenCode, record exact versions and matched task/model/effort/cwd/config/permissions. Run directly with `opencode run --model llamacpp/small --format json "$TASK"` in `$TASK_CWD` (verify flags against installed version); run `role-orchestrator run --config "$RO_CONFIG" --cwd "$TASK_CWD" --presentation compact --request-id c15r-native-changed "$TASK"` with matching local-small profile configured. Record native tool inventory, actual skill call/completion, resource metadata, redacted request/observations, final and usage if known; repeat representative paired runs, preserving native settings. Do not assume equal stochastic plans, publish private prompts/paths/secrets or change skill runtime without confirmed cause and separate scope approval. Repeat C15.7 probes for native visual/ACP and independent executors. Earlier A81/F4/C12/C13/C14/C13R/C14R obligations open.

## C15R.6 — native corrective re-acceptance (ENGINEERING VERIFIED; REAL NATIVE UNVERIFIED)

C15R.6 addresses the observed unusable JSON/question prompt and residual CLI transcript defects after C15R engineering completion; [detailed implementation and acceptance](C15R_PRESENTATION_QUALITY.md). C15R.6 engineering was subsequently verified at `804bbaa24f606dc5be79a27db303489dda1dd27f` (CI 43957276791 PASS, 485 root/9 PTY); C15R.6R and its final interaction-cancellation correction verified at `8b9be91a96f4657dd861647da13808f86f548e93`, [CI 44035000221](https://github.com/apathoid/role-orchestrator/actions/runs/44035000221) (500 root/9 PTY). Real native runs have **not** been performed in this environment. Carry A86 and earlier native obligations forward, do not count prior 476/476 + 7/7 as new evidence.

After C15R.6.6, verify the **actually installed** RO package SHA and real provider/ACP/Zed/version/model/effort/config/cwd/permissions. Repeat the user's native changed-skill description task in the authorized frontend environment, plus a real interaction if naturally requested; otherwise use an exact pinned SDK/PTY form/permission fixture and mark real model-native question **UNVERIFIED**. Capture redacted complete terminal scrollback including source/Thinking/tool blocks, active input, selections, final once, status and unknown effects. Check partially typed response vs expired request/new permission, attached owner/reconnect, parallel Workers continuing, readable no-color/narrow PTY and machine stdout.

In a standard graphical ACP client verify native question/form schema unchanged, permission/plan/thinking/tools still native, inline default, exact session/load and old unassociated-record fallback; no synthetic widgets or Zed-specific protocol. For comparative skill diagnosis match direct provider and RO capabilities/cwd/config/tool inventory and actual observations; do not require identical nondeterministic model tool choices or change skill discovery on a screenshot alone. Capture quality/usage/latency only when available and comparable. Never publish private files, credentials or raw prompts. Unavailable client/auth/environment remains precisely **UNVERIFIED**, with executable reproduction instructions. This section is an acceptance plan, not a PASS assertion.

### C15R.6R-Final — native disposition after engineering CI 44035000221

**Engineering PASS** at `8b9be91a96f4657dd861647da13808f86f548e93`: native form `:cancel`/`:decline` during pending worker validation terminates the original technical task and preserves original ACP action. Direct/attached synthetic actual Linux PTY and SDK fixtures PASS; **installed native CLI / real model question / Zed ACP / direct-provider-versus-RO `changed` comparative A100 remain UNVERIFIED**. Local environment 2026-11-17: Node v22.16.0, Git 2.47.3, missing nix/codex/codex-acp/opencode/zed/ollama/role-orchestrator; no authorized user's config, authentication, actual frontend workspace or GUI client. Repeat the existing C15R.6 native procedure above with the actual installed implementation SHA, equivalent profile/model/effort, permissions and cwd. During an actual elicitation start a costly form pattern if naturally available, type `:cancel`/`:decline` while validation is ongoing, verify original action once and that unrelated Workers continue; do not artificially change native provider capabilities or model prompts. Confirm terminal source, stdout and real Zed history separately. Preserve A93/A86/A81/F4/C12/C13/C14/C13R/C14R obligations; do not classify fixture success as native PASS.

### C20-R native follow-up (UNVERIFIED)

See [N1–N8](#c19c20-r--native-acceptance-procedure-n1n8) above, especially N3–N6. Engineering SDK fixture/scale probe does not establish real-model PASS.

## C21 — Model-facing Information Clarity (real native UNVERIFIED)

Use the [C21.8 comparison procedure](C21_MODEL_FACING_INFORMATION_CLARITY.md) and existing N1–N8. Checkpoints A (planning, source unchanged) `16525506fd3dd4d4543b85377212234468f53037`, B `24ed4f5c24ffd717c860759fbc82a6ae70f9b094`, C `2ed30f83fddaf6d34ab562c4774bc4704277cd92` ([CI #45661813661](https://github.com/apathoid/role-orchestrator/actions/runs/45661813661) engineering PASS, actual model acceptance UNVERIFIED); comparative deterministic results recorded in [STATUS](STATUS.md). Use installed exact builds with the same authorized target/skill, provider/model version, settings, permissions and comparable load/cache where possible; do not reset user worktrees. Record N01 actual changed-skill answer and referenced evidence relevance, tool availability, capture attribution and admission; repeat the available direct/no-evidence, pagination, native skills/scripts/subagents, independent Workers, continuation/replacement, text/legacy and independent-provider controls without prescribing tool choices or counts. Record differences and unavailable checks explicitly. Current execution environment has no authorized real model/client/skill/workspace or original private run. N01 and all C21 real-native controls remain UNVERIFIED. CI deterministic A/B/C and SDK fixture results do not substitute for native compatibility or decision quality.


## C25 — Native transport reliability (real native UNVERIFIED)

[Implementation specification](C25_NATIVE_TRANSPORT_RELIABILITY.md). Compare the same authorized task and actual agent/client/model/skill/environment/configuration directly and through RO at a pinned implementation SHA; include legitimate large native tool output, subsequent ordinary work, and meaningful native permission/interaction when naturally supported. Record actual observed transport behavior, source/capture completeness, result and assessment, offered permission choices and selected response, cancellation/cleanup and possible effects, wall time and resource samples with stated scope. Distinguish frame sizes from decoded payloads and native context limits. The SDK may still reject a message at its own receive boundary; do not force model behavior or disable provider limits. A skipped or unobserved scenario stays UNVERIFIED. Existing N1/N5/N6/N8 procedures apply. Deterministic subprocess/SDK/PTY checks and fault injection are engineering evidence, not actual LLM/client utility or native memory measurements.

C25-R2 CP03 (UNVERIFIED real client): on the installed client (e.g. Zed), record its version and exact RO SHA. Deliver an initial native tool call with a location, omit a later changed-location update via the existing activity boundary, and observe a subsequent sparse permission request with the same scoped tool ID. Record the actual initial update, presentation gap, outgoing request (unknown location omitted, not synthesized clear), and client's rendered/merged metadata and permission response. Compare direct client behavior where supported. Do not treat a synthetic SDK client as proof of real GUI merge or invent a native update to clear UI state. Also inspect arbitrary structured permission arguments through direct and attached CLI `:details [N]`, continuation/end and selected native option; preserve redacted exact evidence and mark unobserved scenarios UNVERIFIED.

## C26 — Model-facing evidence accessibility (real native UNVERIFIED)

Use A post-C24 `5211d6add910d4774ae2e63ae1bf090cb2d3a9c3`, B verified post-C25 `b3d7e2ec473692fe8338fccf0806bbcc435ed1b0`, C verified post-C26 `25214f4d9dc930904555d68ddcc626c058943588`, D direct actual native provider where comparable. Main comparison B vs C. Freeze target commit/workspace, skill/version, literal task, model/provider/client versions, configuration/context/output settings and diagnostics. Record user result and fulfilled requirements, valid and relevant references (human assessment), technical errors/correction invocations, actual retrieval behavior, generated tokens and wall time where available. Do not prescribe retrieval, tail/filter/value usage or minimize tool call count. No forced native workflow or artificial task constraints. Real native runs not available in implementation runner; all four arms remain UNVERIFIED for model quality/efficiency. Actual SDK subprocess, loopback MCP and Linux PTY evidence is deterministic engineering evidence only. See [C26](C26_MODEL_FACING_EVIDENCE_ACCESSIBILITY.md).

## C28 — Model-owned Knowledge Exchange (PLANNED; real native UNVERIFIED)

See [C28 detailed plan, section 11.2](C28_MODEL_OWNED_KNOWLEDGE_EXCHANGE.md) for N1–N12, conditions and metrics. Compare actual baseline master `4c04f6799cf41bd752a82a603d890d2dbbef2c1e` (C27) and final C28 implementation on matched model/config/task/workspace; applicable direct-provider control under D27. Do not prescribe findings, retrieval or native workflow. Observe voluntary Controller continuation with and without findings, native tools/subagents, ordinary and parallel Worker reports, user continuation and technical correction. Record operation-wide quality, actual tokens/cache/retrieval payloads/wall time and failures; no numeric reduction target or token inference from bytes. A179 remains UNVERIFIED until real comparative runs; fixtures and engineering CI cannot establish native quality. A178 is independent engineering behavior coverage. No new runtime gate.
