<a name="провайдеры-конфигурация-и-расширяемость"></a>
# Providers, configuration and extensibility

## Provider capability and authority boundaries

<a name="независимость-от-провайдера"></a>
### Provider independence

Core receives ProviderPort, Profile and capabilities. It does not import ACP SDK, know specific CLI flags or choose fallback by model name. An adapter does not determine the strategy of the entire user task. No mandatory provider-native multi-agent mode.

Under [provider-first](ARCHITECTURE.md#ownership-principles-and-provider-first), adapters expose the chosen executor's native capabilities through supported contracts rather than reproducing their semantics. Prefer a pass-through bridge with minimal adaptation for user input, attachments, resources, contextual actions, modes and native interactions. Client UI, provider internal behavior and the model's ability to use data remain with their respective owners. Do not restrict one executor because another lacks the same capability.

| Category | Detail owner | Implementation contract |
|---|---|---|
| Generic ACP agent | ACP adapter | Initialization/negotiation, provider session, prompt, events, permissions, cancel and cleanup under the verified protocol version |
| CLI/headless | CLI adapter + trusted launch profile | argv without shell interpolation, cwd/env, stdin, structured output or attributed text, exit/deadline, owned process cleanup |
| Text/model API | Additional adapter plugin | Same port; absence of tools is reported honestly; optional integration after principal adapters |

Required shipped adapters: generic ACP and CLI/headless. Claiming provider-agnostic readiness requires real scenarios with two different available executors; subscriptions/binaries depend on the user environment. Mocks verify the port, not real integration.

### Capability negotiation

`tools.bridge` describes bridging through this integration (including effective invocation-specific ACP client FS/terminal or negotiated external-tool MCP as applicable), not an inventory of the executor's native tools. A required ACP bridge must be checked against effective client capabilities and the actual negotiated external-tool binding; RO ControllerIntent/retrieval MCP alone is not an external-tool bridge. Known absence refuses the workload before prompt dispatch and closes any locally created endpoint. Optional MCP transport fallback and independent native tools/permissions remain available. `supported`, `unsupported` and `unknown` retain their configured/negotiated scope; native availability and permissions are determined by the provider/environment. Native subagents do not become Host Actions/Attempts merely by returning results.

Capabilities use explicit `supported | unsupported | unknown`, source `configured | negotiated` and scope. Minimum: input modalities, structured Controller output, tool visibility, permission mediation, cancellation, usage reporting, session continuation, status lookup and allowed concurrency. Do not declare an arbitrary provider read-only merely because its role is Reviewer.

`unknown` does not prohibit every invocation. Check the capability mandatory for the requested operation. Missing streaming, tool details or exact usage permits degradation with honest metadata. Inability to deliver a mandatory image, obtain a required technical guarantee or execute the selected function produces a specific error and catalog of alternatives.

Distinguish acceptance of data by external RO endpoint, delivery by specific adapter, declared native support and the model's ability to use data semantically. Do not infer the last from model name, MIME type or successful transport acknowledgment. Undeclared capability does not prohibit native work; explicit refusal is required when mandatory data cannot be delivered or a required technical contract cannot be met. Do not silently lose content or compensate with Host OCR, conversion, selection of another executor or native mode emulation. This is the direction of integrations, not a declaration that all input types are already supported.

Controller requires structured Decision. Use native structured output when available; for ordinary text use the adapter-declared complete JSON envelope and schema validation. Do not extract hidden semantics from arbitrary output via regex. Workers may return ordinary text with provenance. Controller schema error returns to the model through the common cycle and budget. ControllerIntent is the alternative submission representation described below.

<a name="инструменты-и-полномочия"></a>
### Tools and authority

Native tools remain executor-owned. Host does not provide its own read/edit/git/shell when provider already performs work. External tool extensions are available via explicitly connected bridge (e.g. MCP when transport contract is confirmed); registered tool has ID, input schema, description, effect metadata and permission mechanism. Tools for which Host receives no detailed events are not deemed absent or harmless.

Configured environment availability is an upper bound, not a requirement to list every system executable in each prompt. Catalog describes capabilities; model explores environment with its own tools. Orchestrator does not scan PATH for Git or register arbitrary system binaries.

Provider permission prompt is correlated with attempt/providerRequestId and delivered to user. Existing standing approval applies when relevant. Deny/revoke is retained; late approval for cancelled request is not executed. Programmatic API accepts trusted grant with explicit profile ID set. Grant is checked before session open and invocation dispatch. Bridge gives adapter an attempt-bound request function; trusted client responds with host request ID, attempt ID, native request ID and an offered option. Standing decision applies within profile and resource scope. If adapter cannot control internal tools, its guarantee is described accordingly. Do not emulate enforcement via diff/rollback or mandatory pre-launch fingerprint.

If ACP executor requires client filesystem/terminal tools, adapter uses explicitly provided external client-tool port and negotiated capabilities. This routes actual client tools, not Host file runtime. Without such a client, executor must have its own tools or report specific unavailable capability. Do not advertise a nonexistent bridge or implement a shell/file engine in core for compatibility.

<a name="generic-acp-через-stdio"></a>
### Generic ACP over stdio

Programmatic Host registers `createAcpProvider({ providerId, configuration })` from `role-orchestrator`. The adapter launches an agent process from trusted `launch` in the task cwd on Linux for each Attempt. A Worker opens a fresh ACP v1 session. A Controller may restore a compatible, detached native session within the same Operation, subject to the negotiated continuation and recovery restrictions below; otherwise it opens a fresh session when authorized. `profiles.<id>.model` specifies an ID from the agent's model select option. If selection cannot be confirmed, prompt is not sent. Optional `nativeSettings.mode` specifies a mode declared by agent.

Attachments require trusted `resolveAttachment` and negotiated ACP format. File and terminal RPC are available through explicitly supplied `bridge` handlers.

External ACP Host retains accepted raw clientCapabilities separately from normalized SDK capabilities. Declaration alone grants no authority. Unknown session-scoped extension methods require explicit launch opt-in `--relay-client-extension METHOD` (repeatable) and client declaration `clientCapabilities._meta.roleOrchestratorExtensions: { requests: [...], notifications: [...] }`. Only intersection is forwarded to inner agent. Only extension names prefixed `_` are allowed; standard permission/FS/terminal and administrative methods do not pass through generic relay. Only top-level sessionId is translated under this contract; nested payload is opaque. SDK correlates request/response/error; cancellation and disconnect stop waiting without replay or asserting effect none. Without explicit configuration extension relay is unavailable; `--relay-client-tools` still controls only FS/terminal. Other raw metadata is not advertised as inner-agent support. This is transport opt-in, not new permissions model, native-tool inventory or guarantee of client support. Retrieval uses separately configured HTTP MCP. Native Controller continuation is independent of extension relay and follows the negotiated session and ownership rules below.

<a name="codex-cli-в-headless-режиме"></a>
### Codex CLI headless mode

Operator selects native profile in trusted `providers.<id>.nativeSettings.profile`. Adapter passes name via `--profile`. Codex applies execution policy and preauthorized actions itself. Programmatic orchestrator grant still authorizes launch of selected profile. Controller and Worker, including Reviewer, use profile without automatic native-setting changes.

Native `permissions.interactive` is unavailable in headless CLI. Without explicit MCP configuration, `tools.bridge` is unavailable. Mandatory unavailable capability returns `CAPABILITY_UNAVAILABLE` with reason before launch. Ordinary invocation follows native headless Codex policy. Codex-reported command status `declined` is retained as command refusal. Other tool failures retain provider-reported status. Command completion reports provide partial tool visibility.

## Native interaction and presentation

### Native ACP interaction

SDK 2.4.0 supports typed elicitation/create. Only session-scoped form mode is negotiated when an actual configured interaction owner is available and (for external ACP) the client declares elicitation.form. URL, request-scoped authentication and custom modes are not advertised. The adapter preserves message/requestedSchema/options/metadata; outer relay rewrites only known sessionId and scopes an optional toolCallId by attempt. No host forms framework or semantic answers. Existing permission and clarification are unchanged. Actual native client support beyond SDK fixtures remains UNVERIFIED.

### Native activity (optional)

ACP thought chunks, native plan and tool_call/tool_call_update are delivered to optional activity callback on receipt, separately from parser/observations. Payload retains original typed update and optional native ID. Codex exec JSONL documented item.started/updated/completed for reasoning (native summary), todo_list, command_execution, file_change, mcp_tool_call, web_search and collab_tool_call are delivered after decoding a complete frame before process exit; payload retains native event. No claim that every type is available on a specific agent. Unknown/malformed events and ambiguous agent_message do not become public activity; no Host findings. Accepted findings/assessment remain in execution. Activity does not change capture/result budgets, reconstruct gaps or change provider settings. Codex JSONL incremental parser continues after raw stdout capture limit (1 MiB); frame limit remains 256 KiB, stderr 64 KiB. Execution evidence retained separately: 1 MiB of retained wire-frame bytes, plus the existing latest declared result/error slots (each bounded by the 256 KiB wire-frame limit). No separate arbitrary count cap; each retained envelope is at least 16 bytes, hence at most 65536 prefix entries plus two reserved frames. This bounds wire data, not JS heap bytes. Omission is explicitly reported; omitted evidence is not available for retrieval unless independently retained by an existing evidence path. No reconstruction: valid later frames are read directly from transport. Terminal event, process exit and malformed-frame checks remain. A known FRAME_LIMIT is separately attributed as RESOURCE_LIMIT with a bounded host_transport fact when applicable; parsing later frames does not make the lost frame or final Decision complete. No increase to the CLI frame limit.

### Client presentation flag

CLI run/resume and `role-orchestrator acp --presentation compact|detailed|debug` select renderer only. No provider/model setting changed. ACP maps native thought/tool updates and Controller plan (detailed/debug), Codex completed reasoning summary only. ACP defaults to standard agent_message_chunk for compact attributed RO lifecycle/accepted finding/gap; --progress-display notices selects the existing capability-gated standard notice route (omit when session.notices is absent). No duplicate delivery. CLI styles are trusted ANSI on interactive stderr only, NO_COLOR/dumb/non-TTY plain; native text is streamed, final stdout/JSON unchanged. Explicit live public/finding messages still require actual provider channel, never ambiguous agent output. Native tools/skills/settings/permissions/elicitation are not suppressed by mode. CLI supports session form primitive fields and primitive arrays as explicit JSON, not URL/auth or arbitrary complex forms. Actual graphical rendering/out-of-prompt activity and native providers remain UNVERIFIED.


C15R CLI presentation: compact shows native tool actions and terminal updates without identical repeats; detailed adds meaningful transitions and available display details; debug includes delivered native event identity/sequence. Sparse updates retain prior fields only within actual native tool/attempt identity. Native source and thinking remain incremental, no full response buffering or live status line. Unknown identity/gap/eviction is explicit or uses standalone fallback. Shared human TTY prints the model answer before the summary; JSON and redirected stdout are unchanged. ACP inline default and native widgets/explicit notices are unchanged.

### C15R-UX CLI visual rendering

CLI run/resume may style native sources with a fixed Controller accent (trusted invocationKind) and stable deterministic palette for any Worker roleId; role names never select special permission/capability rules. Human TTY final from actual `Assessment.answer` gets safe Markdown visual formatting only when terminal color styling is active; other text is left as supplied. Embedded control sequences are sanitized for display; source payload/Assessment in state and redirected/machine/JSON stdout are unchanged, and ACP native update protocol is not transformed by CLI. Large Markdown falls back to complete sanitized plaintext. Sources and findings are not synthesized from model reasoning. `:details [N]` shows bounded form/current-field or legacy permission previews; for structured permission details C25-R2 makes arbitrary own JSON fields accessible in explicit pages, including nested/long values. The native schema, answer, grants and provider payload are unchanged. Permission options and form choices display in bounded pages (`:choices N`) without limiting the number of native options. Numeric selection accepts only previously displayed options for that **specific active request/field**, retaining at most 128 recent displayed page offsets; forgotten pages can be displayed again. Initial page 1–20 is presented immediately; additional pages count as shown only after the terminal Writable callback. Explicit `id:<exact native option ID>` remains a deliberate direct choice, distinct from numeric position and checked by the original broker. Automatic permission previews and existing form/legacy previews read a fixed set of technical fields without enumerating all object keys; possible omissions are disclosed. Explicit structured permission `:details [N]` is different: arbitrary keys and values are accessible in page-sized portions, with an explicit continuation/end indication. Wide key enumeration and prefix rescanning occur only on explicit request; page computation is not constant time, and no full rendered cache or new payload limit is used. Original constraints/permissions/typed values are not altered. Native Unicode strings are clipped before sanitization without splitting UTF-16 emoji or a base from a following combining mark. Compact/detailed suppress redundant request/finish technical names, **but not delivered meaningful broker resolution events**: the reason gives an attempt-scoped outcome without requestId or provider ACK; debug retains raw event/reason IDs. Native tool `completed` is neutral and does **not** prove command success. Generic `pending` remains visible immediately even when it is the only event; only repeated identical updates by native identity are suppressed. Native real-model/Zed corrective acceptance remains UNVERIFIED. Actual installed model/Zed fidelity is UNVERIFIED.

### C15R.6 CLI native input

CLI interactive form supports the restricted ACP SDK v2.4.0 stable-v1 form subset (flat primitive fields, single-/multi-select, required/optional, bounded display constraints). It displays original message and provided labels, asks for each field's normal text/typed value and maps numbered choices to actual native values; `:skip` omits an optional field, `:back` edits, `:decline`/`:cancel` return native form actions, `:json {...}` is an explicitly validated low-level fallback. Literal strings such as `cancel` remain text; prefix `::` escapes a literal `:` command. Permission options select numbered displayed positions or `id:<native ID>`; no bare native ID grants. Reply aliases are monotonic per terminal ownership and do not change trusted request identity. Unsupported form variants stay available to native graphical ACP clients; CLI does not infer relationships between field names or alter provider discovery/tools/skills.

C17/C17R text-adapter diagnostics use the existing trusted `diagnostics.captureBodies` option (default off) and optional `diagnostics.promptCaptureMaxBytes` (integer UTF-8 bytes, default 16384, maximum 1048576). Example for a controlled diagnostic run: `{"captureBodies":true,"promptCaptureMaxBytes":262144,"maxFileBytes":4194304,"retainedFiles":3}` as the diagnostics object. File/queue and redacted serialized record limits still apply; large captures can be partial/unavailable. Older configs remain valid; no new requirement for providers/skills, no default context/resource change. See [DIAGNOSTICS](DIAGNOSTICS.md) for actual measurement boundaries and opt-in capture.

## Controller result and optional intent transports

<a name="controller-text-result-границы-acp-v1-и-codex-cli-jsonl"></a>
### Controller text result: ACP v1 and Codex CLI JSONL boundaries

Text adapters represent Controller Invocation in distinct sections: identity, original objective/constraints, instructions and one readable Decision v1 reference, context records and separately supplied technical correction. Arbitrary values remain escaped JSON data; this is a structural boundary, not protection from prompt injection. All previously delivered fields remain; Worker and native structured Invocation are unchanged. User answer format remains model-owned, distinct from outer Decision envelope.

Generic ACP v1 ([ACP SDK v2.12.1](https://github.com/agentclientprotocol/typescript-sdk/tree/v2.12.1)): [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn) specifies `agent_message_chunk` with optional `messageId` (message identity, not finality), separate tool updates and `session/prompt` stopReason. On `end_turn`, adapter delivers accumulated text of the last message; ID change starts new text, new tool call separates accumulation for anonymous Controller chunks, tool updates may interleave chunks. This is the adapter rule, not a universal ACP guarantee about model intent. If no new text follows a tool call, named message remains result; anonymous text cleared by new tool call yields empty text and ordinary INVALID_PROPOSAL correction. Tool-only turn without text also yields empty text. `outputObservationRef` clears along with reset text; previous observations remain. Absence of new message alone does not establish that the retained message was progress.

Codex CLI (`exec --json`): [JSONL event types, rust-v0.167.0](https://github.com/openai/codex/blob/rust-v0.167.0/codex-rs/exec/src/exec_events.rs) define `item.completed` / `agent_message` (text) and `turn.completed` (usage), without a pointer to a separate final message. Adapter selects last completed agent_message only after successful turn and process exit; without new message after tool call prior message remains. If no agent_message accompanies completed turn, result is unavailable: existing PROTOCOL_ERROR, terminal unknown/effect unknown, technical waiting; not INVALID_PROPOSAL correction or tool fallback. Specific Codex CLI binary is configuration-selected, not pinned by npm SDK; 0.167.0 here is wire-contract source, not a verified native run.

Neither transport provides reliable semantic progress/final classification based on tool-call placement. No Decision submission on arrival; only declared result of completed invocation reaches decoder/admission. A separate later message replaces earlier one; tool payload never becomes result. Do not search history for valid JSON or restrict tool order. Actual executor versions and model behavior remain local native acceptance.

### C18 — Optional ControllerIntent delivery

Provider settings may specify `controllerIntent: "text"` or `controllerIntent: "prefer_mcp"`; **absent** retains legacy Decision v1 behavior and does not change Worker output. With `text`, the model returns the full semantic ControllerIntent JSON as the completed Controller final message. In ACP `prefer_mcp`, the adapter checks actual `agentCapabilities.mcpCapabilities.http` **before** prompt dispatch and exposes an invocation-scoped MCP `submit_decision` when negotiated; otherwise it falls back to text ControllerIntent in the **same invocation**, not an extra provider call. The Codex CLI path uses text intent when opted-in, without claiming native structured enforcement or negotiated ACP MCP. `mcpBridge` controls ACP bridge availability; no provider name check is performed in Core.

A valid `submit_decision({intent,replaces?})` yields a `proposalRef` that is **pending**, never an admitted/started Action. Explicit known-lineage replacements can override a previous proposal in registration order, with temporary last-wins only between competing explicit replacements; unrelated proposals produce a model-visible recoverable conflict. Finality occurs only after trusted native `end_turn` and accounting for all previously registered Decision calls. Blank or ordinary native final text is valid in MCP mode and **must not be parsed** for a second Decision; provider-disconnect/cancel/unknown completion cannot admit pending content. The MCP URL is a scoped bearer capability, **not proof of root native agent identity** and not a new authorization channel. Native skills/tools/subagents remain independent of Host Catalog registration and Controller submission.

### C18R — ACP capture, MCP control naming and rejected deliveries

For `controllerIntent:"prefer_mcp"` with negotiated HTTP MCP, `submit_decision` is a separate, bounded control transport. After native `end_turn`, a fully received valid control submission remains eligible even when ordinary ACP event capture exceeded its 1 MiB **aggregate** bound. The adapter records the output limit and truncation; it does **not** claim that incomplete native message text is complete or parsed. For legacy or text ControllerIntent, incomplete native output remains `RESOURCE_LIMIT`. An actual refusal, cancellation, unsupported stop reason or protocol failure still forbids admission.

The built-in tool is advertised under `submit_decision` by default. If external tool metadata contains that name, the bridge deterministically selects `role_orchestrator_submit_decision` or the first free numbered suffix, includes the chosen name in the Controller prompt, and routes both functions distinctly. Existing external tool ID, granted permissions and native operations remain available. A JSON-RPC request id reused with different payload still returns `-32602`; when it is an attributable explicit replacement of a known selected proposal, that observed rejected mutation is forwarded to the invocation-local pending registry. It cannot silently preserve the superseded candidate. Uncorrected request-ID conflict is a technical failure; identical replay is not an additional submission.

## Trusted configuration and native selection

<a name="конфигурация-v1"></a>
### Configuration v1

<a name="выбор-state-store-c23"></a>
### State Store selection (C23)

CLI and ACP choose directory in order: explicit `--state-dir DIR` (relative to process startup cwd), trusted `storage.directory` (relative to logical config directory), then automatic Store. Programmatic API retains `stateDirectory` / `storage.directory` contract, without automatic CLI identity. When storage object is present, directory remains required.

Default config is `$XDG_CONFIG_HOME/role-orchestrator/config.json` (fallback `~/.config/role-orchestrator/config.json`); automatic Store is `$XDG_STATE_HOME/role-orchestrator` (fallback `~/.local/state/role-orchestrator`). Other config paths use `<state-root>/configurations/<safe-basename>-<sha256>`. Hash is computed from normalized absolute logical path, not contents or realpath. Name is bounded to 48 ASCII characters, full hash retained. JSON edits and symlink retargeting do not change Store; distinct logical paths can have separate Stores even with identical contents. Relative XDG paths normalize relative to process startup cwd. `diagnose` reports stateDirectory and stateDirectorySource without creating Store.

Independent runtimes can explicitly share a physical Store; the Store is a persistence namespace, not a global writer. Each Operation and ACP session journal has its own writer protection. History from earlier additional configs is not migrated: select previous directory with `--state-dir`. No discovery or fallback to other Stores. New ACP runtime rereads config; existing runtimes keep their loaded config and independent session preferences. Accepted invocation settings remain unchanged. No hot reload. Stop old writers before upgrade, keep/backup historical data; old history is read-only and historical resume is deferred. No mixed-version execution guarantee, automatic replay or takeover. Concurrent use of one workspace creates no workspace locks and does not coordinate external providers/plugins/tools. Runtime concurrency limits are independent and may sum at a shared provider.

Format is UTF-8 JSON. [Configuration v1 schema](../src/application/configuration/config-v1.schema.json) is used for runtime validation. Trusted user file defines providers/profiles, Controller, resources, history limit, state/diagnostics and installed plugins. Optional project file is read only from explicitly selected cwd or explicitly supplied path; no Git root or ancestor traversal for configuration discovery.

Precedence: built-in defaults < trusted user config < allowed project preferences < explicit trusted launch parameters. Project preferences may select existing profile/role/skill and reduce limits; they cannot add executable plugins, endpoints or secrets, extend permissions or increase limits. Merge follows declared fields, not generic deep merge of arrays. Unknown fields produce an error with JSON path. Absence differs from `null`. Current resource defaults are 5 concurrent invocations, no cumulative invocation limit and no invocation deadline (C20; supersedes 2/40/180000). `.role-orchestrator.json` is read in explicitly selected directory or at explicitly provided path. It may specify `controllerProfile`, `preferredRole`, `preferredSkills` and reduced `resources`. On acceptance and explicit continuation CLI/ACP resolve preferences from operation workspace. Preferences apply to new invocations. Running invocations retain launch parameters. Project concurrency restriction applies to its operation within owner-wide limit.

Example configuration (replace illustrative paths and model):

```json
{
  "schemaVersion": 1,
  "providers": {
    "agent": {
      "adapter": "acp",
      "launch": {"command": "/path/to/agent", "args": [], "env": {}},
      "nativeSettings": {}
    }
  },
  "profiles": {"primary": {"provider": "agent", "model": "configured-model"}},
  "controllerProfile": "primary",
  "roles": {"reviewer": {"instructions": "Review the specified result and grounds for the conclusion.", "preferredProfiles": ["primary"]}},
  "resources": {"maxConcurrentInvocations": 5, "maxInvocationsPerOperation": null, "invocationTimeoutMs": null},
  "context": {"maxBytes": 65536},
  "storage": {"directory": "/path/to/orchestrator-state"},
  "diagnostics": {"level": "info", "maxFileBytes": 10485760, "retainedFiles": 3, "captureBodies": false},
  "plugins": [],
  "skills": [],
  "tools": []
}
```

Numbers in the example are resource settings, not mandatory stage counts. An attempt deadline need not equal operation budget. In `launch.env`, use a reference `{"fromEnv":"VARIABLE_NAME"}` to a trusted process environment variable. Secrets are not retained in snapshot. Diagnostics show configuration source and fingerprint without secret values. Configuration fingerprint is not workspace fingerprint.

On resume, immutable launch snapshot remains available for explaining history; current trusted prohibitions and disabled endpoints apply to new actions. Optional setting change does not invalidate history. Missing selected profile yields local error allowing new model choice.

Optional `storage.artifactRetention` enables Operation-local published-artifact cleanup when preparing that Operation's writer for mutation (not on exact redelivery or terminal-result reads). Set `maxAgeMs`, `maxBytes` or both. Scope is described in [retention rules](CONTEXT_AND_RECOVERY.md#retention).

Trusted user config may specify `permissions.standing` as a list of entries `{ "profileId": "primary", "resource": "fixture:read", "optionId": "deny", "kind": "deny" }`. Each profile/resource pair is unique. Broker checks effective grant and offered options. Standing allow applies on matching option ID and kind. Standing deny remains refusal when matching option is absent. Project preferences cannot set these rules.

<a name="версионирование"></a>
### Versioning

Unknown major config/plugin/schema version is refused with clear reason. Optional field addition is compatible only if old behavior remains. Secrets and live permission tokens are not serialized. No mandatory compatibility with schemas of another product or its history.

<a name="reasoning-effort-в-profiles"></a>
### Reasoning effort in profiles

[Current contract](REASONING_EFFORT.md): config schemaVersion 1, no migration. Shared trusted templates define logical IDs, native values and mandatory default; profiles explicitly reference template. Absence of reference does not restrict native capabilities. Former inline mapping/default are refused.

Example fragment (native values are illustrative):

```json
{
  "features":{
    "reasoningEffort":{
      "standard":{"default":"low","options":[
        {"id":"native"},{"id":"low","nativeValue":"low"},{"id":"high","nativeValue":"high"}
      ]}
    }
  },
  "profiles":{
    "primary":{"provider":"codex","model":"configured-model","features":{"reasoningEffort":"standard"}},
    "reviewer":{"provider":"codex","model":"configured-model","features":{"reasoningEffort":"standard"}},
    "unmanaged":{"provider":"codex","model":"configured-model"}
  }
}
```

Controller or specialist selects **logical identifier**, not direct provider value. Controller may finish immediately, independently continue with `nextController: {continue:true, reasoningLevel:"high"}`, delegate with `Action.reasoningLevel` or change strategy after observations; Host does not rank levels or require external event between independent turns. Catalog/route mapping is trusted; project preferences cannot extend it.

Codex CLI delivers per-invocation value via `-c model_reasoning_effort=<JSON-quoted value>`, without changing `--profile`. Without explicit binding, ACP uses only the specific session's unambiguous published `select` option of category `thought_level`, invokes `session/set_config_option` and checks returned current setting. Without such an option the adapter refuses selectable before prompt. Native retains prior selection/session rules. Plugin providers must declare `supportsReasoningSelection: true` for selectable support (former native path does not require it).

Selected level, adapter submission and available configuration acknowledgment are distinct; missing ACK does not prohibit work. Unsupported Controller level yields visible technical `CAPABILITY_UNAVAILABLE`, no silent fallback. Mapping change does not rewrite past attempts or permit blind replay. Automated tests cover the contract; actual Codex/ACP version and native applied value remain **UNVERIFIED** pending live probe.

<a name="c24--общие-настройки-пользователя"></a>
### C24 — Shared user settings

Schema v1: `features.<kind>.<template>` contains `default` (logical ID) and `options` (id, optional name/description, nativeValue). `profiles.<id>.features.<kind>` references template, `providers.<id>.featureBindings.<kind>` explicitly specifies transport selector. Kinds: reasoningEffort, collaborationMode, approvalMode. Absent feature requires no selector; declared option `{ "id": "native" }` retains native configuration without override. Old inline reasoning mappings are not accepted; no migration.

Example verified on ACP fixture (not actual agent IDs):

~~~json
{
  "schemaVersion": 1,
  "controllerProfile": "primary",
  "providers": {
    "fixture": {
      "adapter": "acp",
      "launch": {"command": "node", "args": ["/path/to/c24-native-agent.js", "controller"]},
      "featureBindings": {
        "reasoningEffort": {"kind":"configOption","id":"arbitrary-thought-id"},
        "collaborationMode": {"kind":"configOption","id":"opaque-collaboration"},
        "approvalMode": {"kind":"configOption","id":"opaque-approval"}
      }
    }
  },
  "profiles": {
    "primary": {"provider":"fixture","model":"fixture","features":{"reasoningEffort":"shared","collaborationMode":"plans","approvalMode":"review"}}
  },
  "features": {
    "reasoningEffort": {"shared":{"default":"low","options":[{"id":"native"},{"id":"low","nativeValue":"native-low"},{"id":"high","nativeValue":"native-high"}]}},
    "collaborationMode": {"plans":{"default":"default","options":[{"id":"default","nativeValue":"native-default"},{"id":"plan","nativeValue":"native-plan"}]}},
    "approvalMode": {"review":{"default":"review","options":[{"id":"review","nativeValue":"native-review"},{"id":"open","nativeValue":"native-open"}]}}
  },
  "input": {"maxBytes":16777216}
}
~~~

ACP configOption binding uses exact ID, optionType (select default, boolean with corresponding nativeValue), observed options and confirmation after setConfigOption. Legacy sessionMode is exact mode ID without assuming readback. Without explicit reasoning binding retain previous unique thought_level selector. Codex CLI retains native argv reasoning contract; explicit supported binding is kind codexConfig/id model_reasoning_effort. Other CLI features/selectors are not emulated. Conflicting active bindings are refused. Native permissions, sandbox and plan belong to provider.

`settings` and ACP configOptions read shared logical descriptor without opening native session. On profile change available options are recomputed; prior explicit ID is carried only if present, otherwise default applies. User reasoning default concerns Controller; models still select reasoning for later turns/Workers. Collaboration is Controller-only; approval passes logical ID to Worker only through its own declared mapping. Unavailable mandatory setting produces specific technical refusal, not fallback. Native compatibility of particular agent version is verified separately.

`input.maxBytes`: trusted decoded ordered input budget, default 16 MiB, maximum 64 MiB. External ACP receive-frame ceiling is fixed at 91,575,640 bytes (the former maximum supported limit, `4 * ceil(64 MiB / 3) + 2 MiB`), independent of the current decoded admission limit. This finite wire ceiling is not a universal bound on JSON expansion, block envelopes, or process memory. Frames above it are rejected by the transport before request identity/admission; same-frame read-only redelivery after lowering `input.maxBytes` is not blocked by that lower setting. Historical projection consumes the same input budget; outgoing provider prompt is not bounded by this calculation. This is a technical limit, not a prohibition on model use of files/tools.

### Effective accepted settings (C24 corrective contract)

Each new accepted generation records its effective Controller profile and logical/native settings, even when the profile was selected by default. Technical recovery checks that effective selection, including settings first recorded by legacy recovery, not a global fingerprint of approval mappings. A newly admitted Worker records only its applicable approval choice and effective mapping (including absence); recovery compares that action's recorded mapping to the current trusted configuration. A changed mapping fails that Worker before provider dispatch, without rejecting unrelated profiles or silently using either stale or changed permission settings. Legacy actions without this record remain legacy; no retrospective mapping is invented. Explicit continuation establishes new accepted settings for new actions. Unavailable current profiles/settings are represented explicitly with available alternatives; a known but currently unavailable project preference remains visible at configuration inspection and can be overridden explicitly by an available authorized profile. Unknown profile IDs, invalid project preferences, resource increases and unavailable preferred skills remain rejected. No implicit profile fallback; execution still checks availability and authority. An explicit configured native (no override) option remains selectable without native selector support. No speculative native probing or policy emulation.

### C24-R3 — accepted Worker and input limits

Snapshot validation checks present Worker approval admission choice against the accepted generation setting, the mapped logical choice against the Action, and recorded dispatch route against the admitted mapping/profile. Legacy records without approval facts remain readable; offline inspection requires no current configuration. The decoded input limit controls new input and historical native projection, not the assembled outgoing provider request. Both use the same normalized segment accounting: UTF-8 bytes of each text block, decoded payload bytes, MIME and URI bytes, and JSON metadata bytes when present (absent = 0, explicit null = 4, empty object = 2). The projection sums only the selected segments; it does not charge newline fallback separators, a fictitious null, base64 expansion or JSON block envelopes. ACP SDK maxMessageBytes is a receive-side contract; no synthetic outgoing frame gate derived from decoded input. Provider transport/model limits remain provider-owned.

C35-R3 retains trusted native identity scope for structured `evidence_list.query.nativeToolCallId`, grounded in ACP's native session per invocation and same-session event acceptance. The generic MCP bridge cannot infer that authority from user/model arguments: adapters without a trusted guarantee retain ordinary live discovery and fetch, but an exact native-ID query reports `native_identity_scope`. This does not negotiate a new provider capability, extend global authority or alter provider adapters. Top-level `evidence_list.nativeToolCallId` was removed as a redundant filter; durable native metadata and permission action identities are unchanged.

## Optional extensions, evidence and resource ownership

<a name="plugins-skills-и-mcp"></a>
### Plugins, skills and MCP

Trusted user config lists modules and available resources. Project may name known profiles/roles and available skills within this list. Temporarily unavailable known profile does not block settings inspection; launch requires an available authorized profile. Project does not load code or grant permissions. See [extension guide](EXTENSIONS.md) for a practical connection example, factory contract, lifecycle and skill format.

Optional `providers.<id>.mcpBridge: true` enables channel for `context_list`, `context_fetch` and configured external tools. Generic ACP passes HTTP endpoint in `session/new` after negotiating `mcpCapabilities.http`. Before negotiation capability is `unknown`. If agent lacks HTTP MCP support, model receives retrieval-unavailable notice; mandatory capability yields specific refusal. Codex CLI receives MCP endpoint in specific `exec` arguments and requires server readiness. With bridge disabled, model receives delivered context only.

Context bridge uses current invocation visibility and limits. Specialist selected refs and cross-operation exchange authority are checked by `ContextPort`. External tools use separate resource decisions of trusted permission broker.

Controller MCP `catalog_list` reads the invocation's Catalog snapshot under current profile authority and tool visibility. A request can combine categories and typed IDs with summary or full projection. Pages follow category order (profile, role, skill, tool), then identifier order. Copy the returned cursor with the same selection. Pages are limited to 16 KiB and signal oversized entries and missing typed IDs. Role entries show eligible profiles. Skill entries expose metadata and keep bodies available through their normal loading path. A role whose complete eligible-profile list exceeds the page bound remains discoverable: request `{ids:[{kind:"role",id:"role-id"}],detail:"pairs"}` and page its individual `{kind:"pair",roleId,profileId}` records. Copy the oversized role descriptor’s `pairsQuery`. Pair detail accepts one typed role ID, or `{categories:["role"],detail:"pairs"}` to enumerate visible pairs when a role ID itself cannot be addressed within the typed-ID limit. Counts and offsets refer to permitted pairs in the selection, while general Catalog counts remain scoped. An individually impossible pair has an explicit oversized descriptor, or a budget refusal if even that descriptor cannot fit. Its cursor binds the query and the visible pair identities, so a change of membership requires restarting the traversal. Neither the oversized descriptor nor these rows grant execution authority. The compact directory does not present known-unavailable profile or skill IDs as usable; typed metadata lookup still explains their unavailability. The projection uses an index of the current visible entries and a temporary membership set for each role, applying the same technical eligibility predicate as Worker assignment. Counts include all currently usable pairs, but a typed lookup retains and sorts only grants of selected roles. No long-lived eligibility cache or authorization is created by a page; each invocation/query uses its actual current scope.

The ACP Controller prompt includes a compact Catalog directory when the current bridge has yet to complete tool discovery. After the bridge serves the full discovery traversal, the ACP prompt carries the bound lookup name and permitted counts. The Codex CLI Controller receives the compact directory at launch, before the child can discover bridge tools. Catalog registration describes a resource and gives no assurance of execution. Native capabilities follow the provider's own configuration and permissions.

To request omitted entries without MCP, put a Catalog query in `nextController.contextRequest.catalog`. The next Controller sees the selected page under `catalogDirectory.selection`, filtered by current authority and tool visibility. The query uses the same categories, typed IDs, detail, limit and cursor as `catalog_list`, with an 8 KiB page bound. Copy the returned cursor with the same selection to request the following page.

For MCP `tools/call` transport response limit is distinct from execution state. If current `AttemptTools` returns result that does not fit MCP response budget, bridge delivers compact `status`, `effect`, `callId` and `ref` when valid, marks `outputUnavailableReason: budget` and MCP `isError: true`. This is **failure to deliver original output**, not refusal before launch; original `ToolReceipt` is unchanged and invocation is not automatically repeated. For nonstandard result lacking complete `ToolResult`, representation is limited to `unavailable/budget` with conservative `effect: unknown` (or known valid effect) and retained `callId/ref` if supplied; not a claim that execution did not occur. If even metadata cannot fit, transport rejects response on size (HTTP 413) rather than replacing provenance. Standard `ToolPort` independently bounds output to 64 KiB by default and ordinarily returns compact `truncated` with original effect; MCP does not duplicate its truncation. Interactive bridge-tool permission does not change native headless CLI policy.

<a name="c12r9--независимые-границы-контекста"></a>
### Independent context boundaries (C12R.9)

Trusted `context` schema v1 supports positive numeric byte settings: `controllerMaxBytes` (262144 default), `handoffMaxBytes` (65536), `fetchMaxBytes` (65536), `captureMaxBytes` (65536), `skillInstructionsMaxBytes` (65536), `toolOutputMaxBytes` (65536). Direct programmatic API uses same fields; each bounded to 16 MiB as technical protection against unbounded allocations. Legacy `context.maxBytes` is **only** alias for `controllerMaxBytes` and cannot coexist with it. Changing Controller budget does not raise fetch, capture, skills, Worker or external-tool limits; where old combined behavior is needed, set necessary boundaries separately and explicitly. These parameters do not define provider context window or token count.

`Action.skills` refers only to explicitly registered Host-managed Catalog IDs. Missing catalog ID does not restrict provider-native tools, skill discovery, `AGENTS.md`, project files, terminal or scripts; erroneous *explicitly selected* Catalog ID is refused only as Host capability. ACP and CLI retain native mechanisms without Host filesystem runtime or mandatory MCP.

### C12R.9 review — scoped chunk response

Native MCP `context_fetch` accepts optional `offset` (safe nonnegative integer) as ordinary argument. `ContextPort` returns origin/provenance and source-completeness metadata with byte `base64`; `nextOffset` permits model to request another portion if desired. No increase to overall MCP call limit, response cap or permissions. Without MCP same request may be expressed via `nextController.contextRequest.refs:[{ref,offset}]`. Legacy calls without `offset` retain behavior. Fully captured and previously truncated artifact are distinguished by receipt size/originalSize/truncated. `controllerMaxBytes=262144`, `fetchMaxBytes=65536`, `captureMaxBytes=65536` are unchanged defaults; storing original 120 KiB requires separately trusted `captureMaxBytes` at least actual size.

<a name="c12r9-review-p2--ограничение-конкретного-транспорта"></a>
### Transport-specific limits (C12R.9 review P2)

MCP `context_fetch` accepts `offset` and optional `maxBytes` for a response. Adapter per-call budget is automatically bounded to half the 256 KiB MCP response maximum, allowing double JSON RPC serialization. Full JSON-RPC envelope check remains mandatory. `fetchMaxBytes=512 KiB` does **not** mean MCP can deliver one 512-KiB chunk; model may request following `nextOffset`. Controller with `controllerMaxBytes=8192`, `fetchMaxBytes=65536` receives smaller portions with correct offset, not repeated request for same undeliverable 64-KiB body. Neither default 256-KiB Controller nor independent trusted budgets are increased.

### C18N — Optional captured-evidence MCP tools and request lifetime

When the existing ACP HTTP MCP negotiation succeeds, an invocation with `evidenceAccess` advertises `evidence_list` and `evidence_fetch` along with any available historical context, external tools and opted-in Controller `submit_decision`. Tools appear only when actually negotiated/available. Conflicting configured external names are preserved; each built-in receives the first free deterministic `role_orchestrator_<name>[_N]` alias and the receiving Controller or Worker sees the **actual** name. This catalog is captured RO evidence, not a provider-native skill/tool/subagent inventory. The general Controller evidence instruction does not mandate retrieval or encode task-specific filename/tool heuristics. Existing text/legacy delivery remains supported without live MCP discovery.

Ordinary `tools/call` requests have bounded input/output bytes, a maximum of four simultaneous executions, active-request correlation and normal signal/close/deadline handling, without a cumulative 64-call cutoff or completed-result retention. Identical concurrent IDs share the active result; conflicting active IDs produce a transport error. A request ID repeated after active state is freed can run again; no exactly-once or effect-based exception is provided. This does not authorize an automatic Host replay after an unknown outcome. `submit_decision` retains stronger request-ID/lineage/finalization guarantees with the separately bounded 128 control-call ceiling and registered-Intent byte ceiling. Its preflight is advisory and bounded; a warning cannot revoke registration. Native provider tools, skills, files, scripts and subagents retain their original permission/runtime behavior.

### C20 resource defaults and time ownership

Omitted resource fields inherit their trusted value or default: 5 concurrent invocations, no cumulative invocation ceiling (`maxInvocationsPerOperation: null`), no hard invocation deadline (`invocationTimeoutMs: null`). Concurrency and finite cumulative limits must be positive safe integers; finite deadlines must be integers in 1..2147483647 ms. Explicit null is disabled, not absence. Project settings may narrow a trusted unlimited field to finite, or reduce a finite ceiling, but cannot widen a finite ceiling with null or a larger value. Trusted launch may override. A finite hard deadline applies to a single invocation from its original owner boundary; no independent adapter/startup/tool/interaction/recovery deadline. Native provider policies remain independent. Activity is presentation only. Configuration is resolved for new submissions and trusted continuation/resume as before; changed trusted defaults do not widen previously saved finite cumulative/concurrency limits, even when a project preference narrows the new default. Explicit trusted user or launch resource settings retain existing ResumeAuthority behavior, including an intentional null cumulative override. The resolver carries only technical provenance of whether a trusted ceiling was defaulted; this is not an additional user configuration field. No automatic activity monitoring.

### ACP result capture (C20-R)

ACP history retains up to 1 MiB of encoded relevant native updates. Current native text has an independent 1 MiB UTF-8 bound. History overflow alone does not reject a complete text/legacy/Worker result after native end_turn; MCP still requires its separate finalized declaration. A result that itself exceeds the bound or lacks a provable anonymous message boundary remains incomplete. Tool IDs are retained within a separate byte budget, not unlimited payload retention. Provider-facing ACP uses the pinned SDK receive default, not an RO override derived from capture. The default is finite and may change with SDK versions; it is not a normative RO maximum. C24's external client-facing receive ceiling and downstream context/artifact bounds remain independent. No changes to resource defaults, timers, provider-native tools or settings.

After history overflow, later tool payload/metadata may be omitted (including previous details used in permission display); actual native request payload, granted options and authority are unchanged. Identity-only retention uses 1 MiB serialized-ID-plus-overhead accounting, not a total heap bound. C25 does not increase current-result, history, identity or delivery bounds. C25-R updates/invalidate existing same-call metadata even when an observation is omitted or deduplicated. A changed field whose value cannot be retained invalidates the old value without discarding unrelated fields. Explicit empty collections clear; nullable/omitted ACP fields follow native update semantics. Own permission request fields take precedence and their updates participate in the same integrity rule. No separate cache or enlarged budget. ACP permission details are structured JSON through the broker and existing relay; legacy string details are still supported. C25-R2 preserves immutable ownership and exact technical correlation with stack-safe processing; actual ACP/attached CLI wire delivery uses temporary ordinary JSON container copies to avoid the observed frozen-array serializer restriction. Client UI rendering remains client-owned. An omitted unknown location after a delivery gap is not an explicit native clear; the actual client's merge/rendering remains client-owned and real GUI behavior is UNVERIFIED. Delivery gaps are presentation-only. ACP skips the redundant adapter activity clone when the trusted coordinator callback accepts borrowed payload; direct consumers still receive a defensive copy.

Typed SDK receive failure carries an actual limitBytes fact without guessing the discarded frame size. Failure classification is independent of dispatch/effect and cancellation; an already trusted terminal result is not revoked by a later receive error during session.close or a reported process cleanup error. A failed group signal is separately observable before actual process close; a known result is returned independently. The existing cleanup grace and pending resource slot still own detachment. At actual close a single non-signalling group-presence check may confirm absence (ESRCH); remaining or inaccessible groups are not released. If the group disappears after that check and rejected close, no later automatic confirmation occurs and the slot may remain held until runtime termination. No retry, polling or new timeout. No retry/reconnect or automatic replay. Exact-SHA engineering evidence and native limitations are in [STATUS](https://github.com/apathoid/role-orchestrator/blob/da2814cde1780d27014b3e2cec499f955c3f5abd/docs/roadmap/STATUS.md).

## Native compatibility evidence

<a name="подтверждённые-границы-нативной-совместимости-10-ноября-2026"></a>
### Historical native compatibility observations (2026-11-10)

Generic ACP v1 implementation pins `@agentclientprotocol/sdk@2.12.1`. RO does not bundle Codex ACP or Codex CLI; install and configure the desired external executable separately through the existing provider launch configuration. No version of a configured external executor is implied by RO's SDK version. Protocol fixtures and Node 24/Linux CI verify message partitioning without `messageId`, model/session option negotiation, permissions, late tool outcomes and shutdown; none establishes real model operation. Historical Codex CLI native probe ended with HTTP 401 without `turn.completed`; for Codex ACP 2.5.0 `initialize` returned ACP v1 but `session/new` ended on deadline. These probes do not establish successful prompt, tool permission, cancel or resume in real Zed. `thought_level` selection is session-specific, not generalized across ACP. Production use requires separate verification of specific versions, settings and credentials; sensitive values are not recorded.

With a compatible detached Controller binding and negotiated close support, ACP prefers advertised `session/resume` and can use advertised `session/load`. ACP sends a fresh request when restoration is unavailable on negotiation or every advertised restoration method returns method-not-found. A correlated inactive-session error can also allow one fresh session. Other restoration failures stop the attempt before the prompt. An error that identifies the requested session does not authorize close or cancel. A confirmed acquisition permits normal close and one fresh-session setup attempt for a proven session-local configuration incompatibility. Replay received during restoration and bridge calls before the current prompt are fenced from live execution.

An addressed user Stop may retain a compatible Controller binding. ACP uses the correlated prompt response, negotiated native close acknowledgement, and owned-process cleanup to establish release. If the known session was opened but its prompt was never sent, native close and cleanup establish release without a prompt response. An interrupted restore without an acknowledged session cannot establish release. A subsequent accepted user turn can restore a released session using a new invocation bridge. The interrupted turn and its pending proposal cannot authorize any new work.

After a restore leaves ownership unconfirmed, the same compatible route remains constrained across later proven pre-prompt failures and Store reopen. Each attempt retains its primary diagnosis, including launch or initialization failures, authorization refusal and native RPC cancellation. An ambiguous outcome of a resume or load request that may have reached the peer does not attest that attachment side effects were undone. A correlated peer cancellation keeps CANCELLED/not_sent; ambiguous rejection, transport loss, unusable reply, and resource receive failure retain their distinct primary diagnoses. For an unsent prompt, the final negative ownership restriction is recorded independently whenever acquisition may have occurred and release is unconfirmed. This also covers a finished adapter result delayed at the outer invoke boundary. A conclusive authentication refusal of acquisition, unsupported method, confirmed absence or confirmed scoped release must not create spurious acquisition knowledge. A separate delivery-only setup receipt can carry the fully witnessed acquisition-auth refusal or unavailable restoration method through delayed outer invoke interruption, preserving proven prompt non-delivery and any already-required recovery fence without creating new acquisition/release evidence. Only the exact canonical attempt-correlated diagnostic classified by the adapter reader qualifies; a final setter refusal with positive close remains separately attributed. Ordinary compatible continuation must probe the known target until positive scoped evidence permits release or replacement; a separately authorized Operation is unaffected. A native authorization rejection is distinct from a possibly acquired cancelled restore. A finished negative setup receipt remains available through the owned handle's close if the outer caller cancels or times out while the outer invoke return is delayed. When all its exact observation pointers and diagnostics are already witnessed, the ordinary receipt retains them, keeps the local Stop/deadline as primary if its reason differs from the native reply, and suppresses only the exact subsequently repeated negative reply after the matching result and restriction are durably recorded. Extra unverified output, missing pointers or conflicting replies follow ordinary late-evidence rules. This preserves neither model authority nor a positive release. The absence of a restoration method leaves the existing restriction in force. A replacement requires a correlated response confirming the requested session is absent, or confirmed release of an acquired session whose local configuration cannot meet the current requirements. Once correlated evidence resolves the restriction, a failed pre-prompt replacement keeps its primary diagnosis without reviving the retired binding on replay. A later attempt requires its own admission. When no earlier acquisition remains unresolved, ordinary fallback for unavailable restoration methods still applies. Acquiring the supplied session and failing setup before prompt preserves the primary failure. If close or correlated absence cannot be confirmed, the adapter reports unresolved ownership, including for an ordinary inherited session. Process exit alone gives no release evidence.

ACP advertises compaction reception and records current-prompt provider patches and ordered summary chunks as invocation-scoped observations. Patches preserve omission, replacement and explicit clears. Capture uses up to 64 KiB of the existing observation budget. A bounded coverage record reports known unfinished compactions and capture omissions. Its interruption coverage is unknown when an ID or status cannot be tracked, including an invalid or oversized ID or exhaustion of the bounded identity set. A summary chunk appends to a known completed compaction without reopening that lifecycle. A first-seen ID starts an in-progress record on a fresh native session. ACP compaction identity is session-scoped, but the live Invocation-local index has no trusted earlier status after a confirmed resume or load. A chunk-only ID on such a restored session retains its summary payload without being counted as definitely interrupted; its interruption coverage is unknown until an explicit current lifecycle patch establishes that ID's status (subject to any other loss). Live, terminal and unresolved identities share the 32-entry, 4096-byte budget (256 UTF-8 bytes per ID). After identity loss, an unfamiliar chunk alone cannot prove a new compaction; explicit current lifecycle patches remain authoritative. Capture omissions are independent of interruption coverage. Compaction tracking retains bounded identities independently of the captured text and never treats replay as current activity. No native session history ledger is created and fresh or replacement sessions retain their own lifecycle.

C34 Worker and Controller use the same own-invocation evidence port. When the existing HTTP MCP bridge is configured/negotiated, the actual `context_fetch_many`, `evidence_fetch_many` and `publish_findings` aliases are advertised only for supplied ports. Existing ACP text/legacy fallback and unconfigured Codex CLI retain their ordinary paths. No additional bridge, native permission policy, session or startup requirement is introduced. Actual native agent support for discovery and tool calls remains a separate verification obligation.


### C35-R4 provider-independent retrieval metadata boundary

Native identity metadata ingress continues to accept at most 1024 JavaScript/UTF-16 code units (including supplementary Unicode consuming two units). Optional MCP query strings carry the same decoder limit; no misleading JSON Schema code-point `maxLength` is published. Provider-native tool calls, authority, permissions, sessions, skills and execution environment are unchanged; no adapter is modified or wrapped by R4. The Invocation-local relatedTo cache is technical and cannot confer trusted native identity scope. Native real-model usability and correlated canonical-ref display remain separately UNVERIFIED.
