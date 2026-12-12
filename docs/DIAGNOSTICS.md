<a name="диагностика-и-эксплуатация"></a>
# Diagnostics and operations

Diagnostics are a product responsibility from the working core onward. They explain where work stands, which technical condition prevents the next action and which component returned a result. Logs do not judge model-work quality.

## Diagnostic events and defaults

<a name="событие"></a>
### Events

Required fields: schemaVersion, eventId, receivedAt, sequence, level, component, eventName, operationId when available, attemptId/actionId/decisionId when available, reasonCode, safe details. Provider times are separate from receivedAt; duration uses a monotonic clock. Client and internal ACP sessions correlate via separate IDs.

| Events | Information provided |
|---|---|
| operation.accepted / waiting / finished / cancelled | Lifecycle and explicit waiting reason |
| controller.requested / responded / invalid_proposal | Decision duration, shape error, model profile |
| action.accepted / rejected / deferred / cancelled | Dependencies, limit, denial; no semantic verdict |
| attempt.reserved / dispatched / outcome / late_outcome | Possible-effect boundary and outcome |
| permission.requested / resolved / expired | Specific subject and response provenance without secrets |
| budget.reserved / settled / exhausted | Usage, reservations, unavailable measurements |
| store.committed / conflict / unavailable / recovered | Owned revision and recovery |
| provider.connected / disconnected / protocol_error / cleanup | Transport and resource ownership |
| context.materialized / truncated / unavailable | Which data are actually available to the model |
| diagnostic.dropped / export.redacted | Limits of diagnostic observability |

For handoff, `context.materialized`, `context.truncated` and `context.unavailable` correlate record position with operationId, actionId and attemptId. `selectedIndex` identifies reference position in accepted action; `sourceRevision` and `sourceIndex` identify journal record if present. Logs contain numeric positions and technical reason. `ARTIFACT_REFERENCE` indicates delivery of an artifact reference. Byte availability is determined on read.

`deferred` when slots are occupied and `rejected` on denial are distinct. Waiting without reasonCode/owner/reference is a diagnostic defect. Do not log model reasoning as mandatory telemetry; visible decisions and outputs suffice when agreed content retention is enabled.

<a name="по-умолчанию"></a>
### Defaults

Human-readable user progress; structured rotating NDJSON sink in state directory; stderr for CLI diagnostics, stdout only for chosen result/ACP protocol. Redact credentials, auth headers, known secret environment values and known sensitive fields before sink delivery. Arbitrary text may contain unrecognized secrets, so full prompts/tool bodies are not logged by default. Body capture requires explicit configuration and warning about data sensitivity, not a promise of perfect redaction.

Diagnostic sink is bounded and best effort. Overflow does not block provider stream: record dropped count and compact warning. Durable task outcome does not go exclusively to this sink; StateStore remains source of truth. Diagnostic file retention and task context retention remain separate.

<a name="реализованные-средства-c10c11"></a>
### Implemented diagnostics

CLI: `role-orchestrator diagnose --config FILE --format json`,
`inspect OPERATION_ID`, `trace OPERATION_ID` and
`export-diagnostics OPERATION_ID --output PATH`. `run`, `resume` and
`cancel` use the same durable state. `--format json` output
is intended for programmatic processing; CLI errors go to stderr.
Export to an existing file is rejected (exclusive creation, mode 0600).

The Operation journal persists in StateStore and remains source of truth.
`trace` displays the last 256 journal events with original indices,
`manifest.format = operation-journal-json-v1`, omission count,
status, budget and attempts. Events retain `eventId`,
technical `reasonCode` and, if available, `decisionId` and
`actionId` via attempt→action relationship. Ordinary technical
reasons use common core mapping. `manifest.missing` lists
missing portions; transient diagnostics cannot be reconstructed from
the journal. `inspect` shows waiting, limits, outcomes and pending
dependencies. The summary is not proof of model correctness.

Technical event files are created in
`<state directory>/diagnostics/diagnostics-<stream UUID>.ndjson` on first write.
Each default runtime sink has its own stream; rotation touches only its
numbered archives. The default file size limit is 1 MiB, retaining up to
three numbered archives **per stream**; `diagnostics.maxFileBytes` and
`diagnostics.retainedFiles` are configurable in trusted config v1.
Older streams (including the historical `diagnostics.ndjson` and its archives)
remain readable as files and are not rotated by new sinks. Closed-runtime logs
accumulate; these settings are not an aggregate disk quota. Users may remove
closed streams explicitly. For manual collection include all relevant stream
files and archives; sequence numbers are stream-local and do not establish
cross-runtime causal ordering. Existing journal-based trace/export boundaries
remain unchanged.
Queue is bounded to 128 events and the byte limit described below; close flush is 1000 ms.
Overflow, write failures and flush timeout do not alter
operation outcome; losses and errors are counted. When stderr is available,
at most one warning and one final summary per flush are written,
regardless of number of failures. On stderr backpressure further
warnings stop, so summary delivery to stderr is not guaranteed.
This journal is best effort, not a transactional/audit store.
For late operation completion following cancellation inspect the
durable operation journal rather than assume replay.

Before sink, programmatic subscription and `trace/export-diagnostics` output,
known secret values referenced through
`providers.*.launch.env.*.fromEnv` and sensitive keys/headers
are redacted. In trace/export this also applies to
event/attempt/action/profile/provider IDs and other string fields. Full bodies
are not delivered by default; `diagnostics.captureBodies = true`
permits them only as an explicitly chosen risk. Redaction cannot
detect every secret in arbitrary human text.
Inspect technical files before sharing.

`diagnose` checks config parsing/validation, Node version,
state directory type and permissions, and type and permissions of declared
provider launch paths. A relative command depending on future
cwd or relative PATH components is marked `cwd_dependent`;
a regular writable file is not an available state directory.
Diagnosis reports `capabilities.status: unknown` without actual
negotiation. It does not invoke a model, load plugins or create a
state directory for an absent path. Do not infer
provider compatibility or capability level from a single
static diagnosis.

Context excerpt is bounded by bytes, including unavailable
records and reference markers. The former 128-record cap was removed in C12R.9 (D18);
if a complete identifier cannot fit the byte budget, it
is not inserted in the prompt. `host:context-budget` reports
unrepresented records. Historical references are not thereby removed
from StateStore and can be found by position via `ContextPort.list`
and requested through `fetch` within its separate budget. The
budget notice and mandatory user text are technical exceptions to the optional
budget; the notice has a small fixed form. Omitted data
are never described as read. Literal
user requests and constraints remain available to the executor.
A large historical StateStore journal does not itself imply
delivery of all history in the prompt. See [current context contract](CONTEXT_AND_RECOVERY.md).

### Runtime shutdown boundaries (C30-R8)

The existing per-runtime diagnostic stream includes best-effort technical events `acp.signal_received` (actual signal), `acp.transport_closed`, `runtime.shutdown_requested`, `application.shutdown_started`, and `runtime.cleanup_completed` or `runtime.cleanup_failed`. These events have a runtime-local sequence independent of Operation revisions and contain no prompt bodies. Application cancellation commits and unconfirmed writes use existing Operation diagnostics. Cleanup records cover the Coordinator, extension registry and Store, before the existing final diagnostic flush; the ACP control endpoint closes separately. No new signal handlers or forced flush at each boundary. An abrupt kill, sink failure or buffering may leave no final record; absence does not prove which lifecycle boundary was reached.

## CLI and operational diagnosis

<a name="команды-целевого-интерфейса"></a>
### CLI commands

- `inspect <operationId>`: status/reason, active actions, pending dependencies, remaining budget, latest outcomes, unknown effects and available result.
- `trace <operationId>`: ordered technical events; explicitly indicate missing log portions.
- `diagnose`: configuration, state directory availability and configured adapter launch paths; no model invocation or Git discovery.
- `export-diagnostics <operationId> --output <path>`: bounded redacted JSON/NDJSON package, provenance manifest and unavailable parts. Export does not alter task state or send data to third parties automatically.

These commands are implemented in Hosts; the programmatic API returns equivalent structures without terminal presentation.

<a name="локализация-проблемы"></a>
### Diagnosing problems

| Symptom | Check | Avoid |
|---|---|---|
| No next invocation | Action decision, dependencies, concurrency, budget, permission | Do not assume Git drift or poor reasoning without events |
| Executor started twice | Decision/action/attempt IDs, redelivery, dispatch log | Do not mask with another global semaphore |
| Resume stopped | Unknown attempt, config capability, store error | Do not replay an unknown effectful invocation |
| Answer present, tool proof absent | Visibility capability and provenance | Do not infer either PASS or FAIL |
| Finding appears lost | contextRefs, truncation, coverage, raw availability | Do not require whole-project re-review |
| Cancel does not terminate process | Adapter owner, cancel ACK, cleanup boundary | Do not kill user processes by matching name |

<a name="c23-диагностика-выбранного-store"></a>
### C23: selected Store diagnostics

`inspect`, `cancel`, `trace` and `export-diagnostics` accept `--state-dir DIR`; explicit selection does not require available/valid config. `diagnose` remains static config check and reports `stateDirectory` and `stateDirectorySource` (`cli_override`, `configuration`, `default_configuration`, `configuration_path`). With an accessible endpoint management commands contact the live owner. If endpoint is absent or unavailable before request dispatch, inspect/trace/export read saved atomic snapshot without writer reservation, even with an active writer; observed revision need not be latest. Offline cancel separately checks writer ownership after snapshot validation. Live owner response error does not permit offline fallback. Live trace/export masks known owner values; offline uses base redaction plus current env values referenced by trusted config when available. Missing config or values does not block export. `manifest.knownValueMasking` reports `available_current_values`, `partial_current_values` or `unavailable`; this describes availability of current values, not a guarantee of no secrets. Historical/changed/unknown values may remain. Inspect exports before third-party sharing. Secrets are not retained for redaction. Atomic no-overwrite export is preserved.

## Provider and Controller diagnostics

<a name="диагностика-reasoning-effort"></a>
### Reasoning effort diagnostics

In `operationTrace` and export, each attempt includes `reasoning.requestedLevel`, `source` (`model`/`default`), `effective` (recorded dispatch route), `configurationRef`, `submission` (delivery fact certainty) and `nativeConfigAcknowledgment` (`adapter_confirmed` only for verified ACP config option; otherwise `not_recorded`). Pending/consumed Controller selection correlates with `decisionId` and `attemptId`. Export does not emit raw model responses and bounds to the latest 256 attempts and 256 events; known secrets are masked, not delivered to model context.

Configured mapping does not establish provider receipt. Dispatch intention is not ACK. ACP config-option acknowledgment does not establish internal reasoning depth or create a blocking gate. If provider does not report status, write `not_recorded` and retain uncertainty rather than interpret as refusal or default execution. Controller's own `CAPABILITY_UNAVAILABLE` remains visible in API/CLI/ACP and inspect without new model invocation.

<a name="c12r-адресные-технические-причины"></a>
### C12R: specific technical reasons

Admission refusal retains category (profile/role/skill/reasoning/adapter) and resource; older reasons without category remain unknown. Rejected Controller Decision retains `controller.invalid_proposal` with attemptId, available decisionId and bounded field/expected, not a copy of the rejected body. Correction recovers from journal after technical recovery; explicit user continuation or new accepted Decision supersedes it. Trace shows technical fields with existing redaction. No new correction loop or budget change.

C12R.5: accumulated ACP output cap is an observed `RESOURCE_LIMIT`, distinct from malformed stop reason (`PROTOCOL_ERROR`). Partial text stays truncated and provider stop reports are separately referenced. A transport failure during reasoning selection is not automatically an explicit selection refusal. Cleanup not confirmed by the adapter retains its slot, records a correlated host observation and reports `provider_cleanup_pending` on blocked reservations; eventual detach adds a late host fact without replay. The original native deep invocation's cause remains unknown without its protocol/process evidence.

<a name="c12r9--технические-границы-контекста"></a>
### C12R.9 — Technical context boundaries

`context.host_prepared` records only UTF-8 JSON bytes of prepared **Host context**, record count and (for Controller) `workTotal/workRepresented/workOmitted`, `historyOmitted`. This is not provider system prompt size or model tokens. `context.history_requested` separately records explicit refs/cursor request, materialized/unavailable counts and bytes delivered without storing bodies. `provider.reply_observed` means observed adapter ProviderPort reply with original `dispatchCertainty`, terminal and actually reported usage or `null`; it does not establish internal ACK, context window or cost without a value. Exact adapter-submitted prompt is measured separately by the relevant transport when available; missing metrics are not estimated from Host bytes. These diagnostic events are best effort, do not change journal and are not storage.

### C12R.10 — Controller transport errors

Text adapters distinguish malformed JSON (`valid JSON`), valid non-object JSON (`a JSON object`) and existing depth bound (`JSON nesting depth at most 16`). The optional ProviderPort `decisionTextError` records only this adapter fact; normal structured results use the same Decision decoder. The existing `INVALID_PROPOSAL` FieldError (`path`, `expected`) reaches correction and journal; no repair, guessed intent, new retry or change to Outcome/effect. Actual provider/transport errors remain distinct. Raw observed text follows existing capture/provenance.

### ACP teardown — C12R.10R follow-up

`acp-stop.value.stopReason` is provider terminal report; `Outcome.terminal` and effect are separate invocation records. `acp-process.value` stores first process-owner stop `reason`, actual `exitCode`/`signal`, `errors` and `cancelRequested` (combined abort signal state, not initiator or proof of causal cancellation). Intentional close of a still-open SDK connection adds first reason `teardown: after_exchange | cancellation_deadline`. Missing field does not prove normal teardown: connection may not have been established or transport may have closed it. `after_exchange` does not mean success; `reason: cancelled`/SIGKILL with completed Outcome does not mean task cancellation. Cancellation initiator comes from existing cancellation provenance. Specific ACP close cause is confirmed at SDK/stdout boundary and excluded from stdout I/O failures only by identity; distinct errors including identical text, stderr and cleanup failures retain ordinary handling. Ownership, deadlines, SIGKILL, detach and unknown effects are unchanged.

### C17 — Controller payload observation

Passive observations, correlated by operation/attempt and profile/provider: `context.host_prepared` reports actual serialized Host context UTF-8 bytes, record/excerpt/unavailable counts, represented/omitted work map/history where available. Separate `adapter.prompt.prepared` reports actual rendered text bytes, SHA-256 of those bytes, component sizes including separators, and preparation time; ACP attachment count is not attachment bytes. ACP send-attempt/reply and Codex launch/observed turn/reply are distinct observations, not confirmation of transmission or of internal model context. Observed native session/thread identifier, stop reason and elapsed are supplied when available. ACP observed tool count counts retained native tool identities; Codex counts observed recognized tool completion events, not verified effects. `provider.reply_observed` reports dispatch certainty and usage (including `reportedInputCount` / `reportedOutputCount`, null = unknown); rejection categories also identify parser/decoder/admission stage. Missing event/field, rotated/dropped log, unsupported usage or unexposed native compaction means unknown. These are not model window/token estimates.

Existing trusted `diagnostics.captureBodies` is off by default. If explicitly enabled, warn operator; text capture is private sink-only, not stream/client/context. Trusted `diagnostics.promptCaptureMaxBytes` (integer 1–1048576, default 16384) limits source UTF-8 bytes, independently of context budgets; only complete lines are retained when truncated, known sensitive-key lines omitted and known credentials (including their JSON-escaped forms) redacted. `captureCompleteness` is unavailable/partial/complete_before_redaction; `captureStartBytes`, `captureEndBytes`, `captureSourceBytes` describe sampled source prefix, `captureStoredBytes` the actual redacted body. A source prefix with no complete line is explicitly unavailable. If redacted body exceeds configured byte limit or its serialized NDJSON record including newline exceeds actual file/queue-per-record limit, store a body-free capture event with `captureUnavailableReason=serialized_record_limit`. Even its metadata can be dropped if the file/queue is too small; existing dropped counters and warning apply. The sink queues at most 128 records / 8 MiB of serialized NDJSON plus one separately bounded in-flight record. Rotation/retention are unchanged and the file cap applies per complete line. Numeric reported token counts and null unknown remain numeric/null. Capture is not promised complete after redaction. `promptSha256` and `serializedPromptBytes` describe original rendered text, not redacted bytes or native hidden/system prompt. Existing rotation, permissions and loss semantics apply; never claim arbitrary secret detection. Capture stays outside durable recovery and cannot alter dispatch, model selection or budget. Do not publish private logs without inspection.

<a name="c24--диагностика-native-settings-и-входного-контента"></a>
### C24 — Native settings and input diagnostics

Accepted logical/native settings and actual route binding retain source; applied/acknowledgment and technical errors do not establish model behavior. Ordered user data has scoped refs and digest/size, without duplicating base64 in ordinary journal. Unavailable/omitted historical content has a technical reason; unsupported mandatory content is refused before workload prompt. Existing capture policy, redaction and C23 offline diagnostics are not replaced with a new service. Native payload quality and actual skill use cannot be inferred from fixture PASS.

### C24 content delivery and current result

For mandatory input delivery refusals use attempt-scoped diagnostics and the known profile with a technical `resource` beginning `user_content:`. Distinguish unsupported ordered adapters, missing input capabilities, native modality/resource transport, unavailable payload and native prompt frame limits. Adapter observations can name the affected reference; no guessed payload identity. ACP and CLI present the current waiting error/question rather than a historical assessment. Historical assessments remain in the durable journal. A refused Worker approval mapping is an attempt-local not-sent failure with `accepted_worker_setting_changed` observation. Do not equate transport acceptance or fixture execution with real-model/native client acceptance.

### C24-R3 delivery provenance

The ACP adapter no longer reports a synthetic native_prompt_frame_limit computed from the decoded input budget. A real adapter-specific pre-send resource refusal may still use the optional technical cause. Historical missing payload vs unavailable native modality/resource transport is preserved per ref in host:user-content-delivery. No guessed provider limitation or suggested semantic alternative.

## Live presentation and persistence

### C13 — delivery is not diagnostic persistence

Programmatic `subscribe` and scoped `subscribeExecution` deliver already-redacted diagnostic snapshots through bounded per-subscriber queues. Overflow yields a local `delivery.gap` (count, reason, known scope), not a journal transition or a new sink/export event. The underlying diagnostic sink retains its own bounds and redaction. Raw provider activity is not automatically captured in diagnostics or durable model context. Activity and interaction native payloads travel only through existing trusted/scoped host paths; no local-control token/answer key in logs. Native input request/settlement notices carry technical correlation/reason, not the answer or full prompt. Wire frame limits, result/evidence retention, raw capture and delivery queue bytes are separate. Codex parses all complete valid frames after raw capture truncation; process observation records truncation and any bounded evidence omission, not PROTOCOL_ERROR merely for raw prefix exhaustion. EVIDENCE_LIMIT reports omitted execution records after accounting for the bounded reserved latest result/error slots; omitted records are not retrievable merely because their omission is counted. CLI presentation finish reports unsuccessful or unfinished Writable callbacks as unconfirmed, not proof of user display. Malformed/oversized/incomplete frames remain protocol errors. A gap does not authorize reconstruction, inference of outcome or replay; inspect remains authoritative.

### Presentation versus diagnostic evidence

Live notices are bounded best effort; a gap is not a replay request. CLI renders committed finding records on scoped delivery; terminal status and explicit inspect are authoritative snapshots, never replay of omitted notices. Debug adds safe technical metadata, no full model prompt or hidden reasoning. ACP SDK 2.4.0 default inline uses compact attributed standard agent_message_chunk for actual scoped lifecycle/finding/gap; explicit notices mode uses standard notice only when the client advertises session.notices, otherwise omit. No fake thought/tool. Inline durable facts are recoverable from the Operation journal, never transient diagnostics or activity. The turn transport reuses bounded delivery (128 slots including gap, 1 MiB, one in flight, bounded finish); producer queues retain their separate existing bounds. Final and interaction response paths are independent of presentation queue. No raw activity persistence added for UI.


C15R: CLI presentation tool cache is bounded to 128 entries / 256 KiB (including actual key and retained display fields), clears on gap/close; no tool bodies or execution state. A visible compact omission of repeated identical display updates is not loss of native observations or debug events. History outcome classification uses the existing validated journal prefix; no diagnostic replay or sink emission. Existing per-consumer bounds and Writable confirmation remain unchanged.

## Verification and distribution

<a name="граница-готовности"></a>
### Readiness boundary

Diagnostics must reproducibly explain failure/cancel/recovery and not alter result when sink is disabled. A native integration report specifies client/agent/protocol versions and actually checked operations. Mock logs are not proof of native compatibility. Do not introduce optional external telemetry collector or dashboard without demonstrated need.

<a name="эксплуатационная-проверка"></a>
### Operational verification

Supported runtime is Node.js 24, JavaScript ESM; Linux x86_64 is
the verified CI environment. Nix flake provides CLI/ACP package and apps.
Native real-executor and Zed/NixOS verification is separate:
CLI/ACP contract fixtures do not establish native
permission, reconnect or cancel success. For diagnostic problems first
correlate `operationId`, `attemptId`, `actionId` and `reasonCode`;
do not automatically replay an invocation with unknown effects.

<a name="provenance-проверок-на-границе-поставки"></a>
### Verification provenance at distribution boundary

Implementation complete means checked code for the declared contract; regression verified means OBSERVED result of specific commands/CI on a specific commit; native integration verified means separately OBSERVED result of a real agent/client scenario with versions. These are independent. The historical branch at `cbd8e70` passed [GitHub Actions run 42868825084](https://github.com/apathoid/role-orchestrator/actions/runs/42868825084); this does not verify a newer structure or a particular model. Current detailed results and open obligations belong to the single STATUS, not this normative description.

### C34 independent Findings

`findings.published` is an acknowledged nonterminal journal mutation, not a provider outcome, Decision or evidence of external execution. An unavailable receipt is not a successful write; an unconfirmed Store acknowledgement can follow a visible revision. Do not infer publication success from an unacknowledged receipt or replay a native turn to recover it. The canonical observation first-registration position remains unchanged when an ordinary receipt references a previously registered observation.

C34-R1 trace projection attributes observations through the shared observation owner for both publication and ordinary outcome events. Native setting provenance survives earlier canonical registration; publication alone does not establish a native execution outcome or invent a setting confirmation.
