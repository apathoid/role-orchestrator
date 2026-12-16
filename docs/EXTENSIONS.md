<a name="расширения-role-orchestrator"></a>
# Role Orchestrator extensions

## Trusted extensions and skill instructions

<a name="подключение"></a>
### Loading extensions

A plugin is a trusted ESM module with process privileges. Its factory receives the endpoint identifier, endpoint configuration and cleanup registration function. The Host retains ownership of the operation journal, permissions and budget.

Specify the module in trusted JSON configuration. An absolute path is used directly. A relative path beginning with `./` or `../` is resolved from the supplied trusted `directory`. Node.js resolves an npm package name relative to the Role Orchestrator installation.

The following configuration adds a text Worker and a skill. The Controller in this example uses a separate configured profile.

```json
{
  "schemaVersion": 1,
  "providers": {
    "codex": {
      "adapter": "codex-cli",
      "launch": { "command": "codex" },
      "mcpBridge": true
    },
    "echo": { "adapter": "example-review" }
  },
  "profiles": {
    "controller": { "provider": "codex", "model": "your-codex-model" },
    "text-worker": { "provider": "echo", "model": "literal-text" }
  },
  "controllerProfile": "controller",
  "plugins": [{ "id": "example-review", "module": "./review-plugin.mjs" }],
  "skills": [{ "id": "review-guide", "source": "example-review" }]
}
```

In a programmatic Host, pass the result of `decodeConfiguration` to `loadExtensions`. `directory` specifies the trusted configuration directory and optional `projectText` supplies project preferences.

```js
import { randomUUID } from 'node:crypto';
import { decodeConfiguration, loadExtensions } from 'role-orchestrator';

export async function configureExtensions(trustedJson, directory, projectText) {
  const decoded = await decodeConfiguration(trustedJson);
  if (decoded.kind === 'rejected') throw new Error(JSON.stringify(decoded.reason));
  return loadExtensions(decoded.value, {
    directory,
    projectText,
    clock: { now: Date.now, monotonicNow: () => performance.now() },
    ids: { newId: randomUUID },
  });
}
```

`extensions.selection` contains the resolved effective configuration or a preferences error. `await extensions.selectController()` returns the selected `profile` and `provider`, or the reason for unavailability. The Host may explicitly select an allowed profile via `selectController(profileId)`. Pass `profile`, `provider`, `extensions.catalog`, `extensions.providerFor` and, when available, `extensions.tools` to `createOrchestrator` together with the other Host ports. The trusted grant determines permitted profiles. After operations using the registry have stopped, call `await extensions.close()`.

To disable a plugin, set `enabled: false` or remove its record from trusted configuration and construct a new registry. Recorded findings, observations and outcomes remain available in the original store. New invocations of an unavailable profile receive a specific refusal.

<a name="минимальная-фабрика"></a>
### Minimal factory

Create `review-plugin.mjs` alongside the trusted configuration. The manifest declares `id`, distribution `version`, major API `apiVersion: 1` and the names of used exports. `providers.<id>.adapter` selects a plugin by manifest ID. `providerId` in `describe()` matches the supplied endpoint identifier.

```js
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export const manifest = {
  id: 'example-review',
  version: '1.0.0',
  apiVersion: 1,
  exports: ['createProvider', 'loadSkill'],
};

export function createProvider({ providerId }) {
  return {
    async describe() {
      return {
        providerId,
        maxConcurrency: null,
        capabilities: {
          'input.text': { support: 'supported', source: 'configured' },
          'output.decision': { support: 'unsupported', source: 'configured' },
        },
      };
    },
    async open(profile, signal) {
      signal.throwIfAborted();
      if (profile.providerId !== providerId) throw new Error('Unexpected provider');
      return { sessionId: randomUUID() };
    },
    async invoke(_session, { attemptId, objective, signal }) {
      const cancelled = signal.aborted;
      return {
        dispatchCertainty: cancelled ? 'not_sent' : 'sent',
        outcome: {
          schemaVersion: 1,
          attemptId,
          terminal: cancelled ? 'cancelled' : 'completed',
          effect: 'none',
          diagnostics: cancelled ? [{ code: 'CANCELLED' }] : [],
          outputRefs: [],
          usage: { inputTokens: null, outputTokens: null, cost: null },
        },
        output: cancelled ? undefined : objective,
      };
    },
    async cancel() {},
    async close() {},
  };
}

export async function loadSkill({ id, content, signal }) {
  if (id !== 'review-guide') return undefined;
  const version = '1';
  if (content === 'metadata') {
    return { id, version, description: 'Check a result and its evidence', resources: ['review.txt'] };
  }
  const instructions = await readFile(new URL('./review.txt', import.meta.url), { encoding: 'utf8', signal });
  return { version, instructions };
}
```

A real adapter factory registers resources via `onClose(fn)` as they are acquired, before initialization completes. A session owns its invocations. The adapter correlates events with `attemptId`, responds to `signal` and `cancel(session, attemptId)`, and `close(session)` confirms detach. If an invocation may have reached an external service and its outcome is unknown, return an outcome with unknown effect. For a structured Controller result, use the Decision v1 contract. [Execution contracts](CONTRACTS.md)

<a name="инструкции-skill"></a>
### Skill instructions

Put the instructions as plain text in `review.txt`. The catalog receives metadata only. The Controller adds `review-guide` to delegation `skills` to load text for that invocation. Increase the source version when changing its text. A mismatch between catalog and read version, missing resource or truncation by a limit is reported explicitly to the executor.

For a selected Worker the Host delivers role instructions and structured `skillInstructions` (id, version, status, text/reason) separately. Inline text from the trusted Catalog is its own source and is not duplicated via a loader; otherwise the loader is used, and a missing/inconsistent source is explicitly unavailable. The Controller receives metadata only. The same materialized instructions are hashed and delivered to CLI/ACP; a historical hash before the delivery correction does not establish prompt equivalence. Controller native skill discovery is unchanged. `Action.skills` refers **exclusively to the Host-managed Catalog**. An identifier absent from that catalog does not establish absence of a provider-native skill, project file, instruction, script or terminal tool. Native work requires no Host catalog registration; the Host does not scan project directories or replace execution tools. Only an incorrectly specified **explicit** Host Catalog ID produces a specific `CAPABILITY_UNAVAILABLE`, not a conclusion about provider-native capabilities.

On refusal of an explicitly selected unregistered skill, the Controller receives `CAPABILITY_UNAVAILABLE`, category `skill`, resource (ID) and a short explanation in bounded action context: native capabilities are independent of Host Catalog. Registered source unavailability remains a distinct material/metadata status; required provider capability failure and permission denial have their own technical reasons. The Host does not remove unknown IDs from Decisions or seek replacements.

`resources` references describe source resources. They do not themselves grant file access. Explicit user requirements take precedence over conflicting skill instructions. User and provider authority always apply. The model interprets the meaning of constraints.

## External tools and native interactions

<a name="внешние-инструменты"></a>
### External tools

Declare a `tool` export in the manifest and enable its ID in the trusted `tools` list. The definition contains `id`, `description`, `resource`, `effect` (`read` or `write`), object JSON Schema `inputSchema` and `invoke(input, scope)`. Optional `cancel(scope)` requests cancellation. `scope` contains `operationId`, `attemptId`, `callId` and `signal`. `invoke` returns a JSON value. The result receives a correlated observation reference, and exceeding a limit yields explicit truncation status.

Before invoking, the Host checks the schema and requests permission for `resource` through the attempt-correlated permission broker. If permission is unavailable or refused, the invocation does not start. If an MCP bridge is present, the model sees the schema via `tools/list` and invokes the registered tool via `tools/call`. Built-in context tools use only permissions and references of the live attempt. Native terminal, editing and VCS belong to the provider.

Plugin authors may specify `permissionPreviewFields: ['version', 'target']` for fields safe to show the user. The broker receives JSON in `action.details` with allowed top-level scalar values in `arguments`. Other fields and nested values are hidden with a `redacted` indicator. Fields that do not fit within 4 KiB are omitted entirely with a `truncated` indicator. Values are hidden by default. The preview is for the permission request recipient and does not change arguments passed to `invoke`.

An interrupted running invocation initially receives unknown status and effect. If it later returns a result in the running Host, the journal retains a separate observation with the same `callId` and `late: true`. It is available on history reads and delivered in context on permitted continuation. The effect remains unknown; receiving the result does not itself trigger a new turn.

### Optional transient model activity

ProviderPort.invoke accepts an optional fourth callback, `activity`. A trusted adapter may report a native event as `activity?.({ kind: 'reasoning', payload: nativeData, nativeId })`; do not call this with inferred findings, synthetic thinking, or ambiguous final-message content. Programmatic hosts use `api.subscribeActivity({ operationId }, listener)` (optionally an attemptId), for example in the existing submit accepted callback before dispatch. The callback receives the coordinator-bound envelope or gap; unsubscribe on consumer teardown. See [Contracts](CONTRACTS.md#model-activity-transient). This does not persist events or change provider results, permissions or task state.

### Local control live notices and interactions

The existing local-control v1 JSON-line endpoint accepts optional `payload.stream: "live"` on run/resume, with `notice` frames `{requestId,notice:{channel:"activity"|"execution",event}}` alongside the existing accepted/outcome/error. `subscribe` with operationId is a scoped, connection-lifetime observer (accepted + live notices, disconnect to detach, no replay). `pending` with operationId returns current pending input requests. `answer` with operationId and payload `{ownerRequestId,answerKey,reply}` requires the binding returned only in the accepted interactive work response and matching operation/attempt/native request; the broker permits only manual answers. A repeated identical control request uses existing requestId dedup. The same token/configurationRef/launch checks apply; ACP owner still rejects local run/resume. Observer subscription confers no answer binding, and handler-owned native requests cannot be answered through this route. No second daemon or writer. `api.subscribeExecution(scope,listener)`, `api.pendingInteractions(operationId)` and `api.respondInteraction(reply)` are available independently of CLI/ACP presentation. Local notice receiver also bounds queued callbacks; overflow is `channel:"gap"` with droppedCount/reason. Disconnect detaches notices, not execution. The last original owner disconnect settles its pending input unavailable; reconnect of the same live work request requires original answerKey in payload.reconnectKey, preserves original interactive capability, and restores only future input. Observer duplicate receives no key. Interactive input-only clients need no stream subscription. On lost/rejected reply, inspect pending state; no new automatic answer or inference of acceptance from disappearance. Terminal response failure remains CONTROL_RESPONSE_LOST, inspect or safe same-binding reconnect, never automatic new dispatch. Close the subscription socket explicitly; owner shutdown closes observers without waiting for their completion.

Execution notices may carry committed finding records beside the redacted event. Normal finish drains already queued presentation for a bounded 250 ms per subscriber and may report channel gap (finish_unconfirmed); disconnect closes immediately. Final/interaction replies remain separate. No replay of dropped notices. Standard ACP notice is negotiated separately from explicit extension relay; no changes to opaque extension payloads or permissions.

## Controller control and evidence channels

### C18 — Internal decision control tool versus extensions

`submit_decision` is a built-in, attempt-scoped MCP **Controller-only** control tool when opted-in and negotiated. It is not added to `AttemptTools`, `externalTools.list()`, the RO Tool Catalog, or an extension permission resource. Its bounded call/input capacity is separate from the original general-purpose MCP bridge (`context_list/context_fetch` and configured external tools). It never bypasses native permissions, creates a Worker, suppresses other native providers' tools or authorizes new effects. The URL/token identifies a currently active Controller attempt to the extent an HTTP bearer is secret; it cannot prove that the root model rather than an authorized native subagent initiated a call.

### C18R — Collision-free MCP tool namespace

The Controller-only built-in `submit_decision` is not a reserved **external ToolPort ID**: already configured external tools with that ID remain reachable. If present, the invocation-scoped MCP bridge advertises its control tool under the first free `role_orchestrator_submit_decision` / `role_orchestrator_submit_decision_N` alias and reflects that exact name in the Controller's model-facing instructions. Native callers use the advertised name, never a silently shadowed external handler. Tool authorization remains with the original ToolPort; RO does not infer model strategy from names or prohibit provider-native tools. Workers never receive the built-in Controller capability.

### C18N — Built-in discovery namespace and ordinary MCP request lifetime

Optional invocation-scoped RO `evidence_list/evidence_fetch` exposes accepted observations with canonical refs. It is **not** an extension ToolPort, Host-native skill inventory, or a substitute for the provider's terminal/files/subagents. The built-ins `context_list/context_fetch`, `evidence_list/evidence_fetch` and `submit_decision` select distinct deterministic aliases on collision, never shadow a configured external ID; actual names are advertised via MCP and the receiving invocation prompt. The external extension's declared `effect` does not select different request deduplication or replay policies.

Ordinary MCP requests retain only **active** ID correlation. Identical concurrent requests share one pending invocation, conflicting concurrent requests return a technical protocol error, and completed-state eviction permits a later identical or changed ID to execute as a new request. This intentionally trades away arbitrary completed-ID exactly-once to avoid indefinite payload retention and a cumulative 64-call barrier. The extension's original permissions, callId/late receipts, cancellation, unknown-effect provenance and no blind Host replay remain authoritative. `submit_decision` is not ordinary traffic: its request identity, proposal lineage and durable Decision path remain separate and stricter.

### C18N-R — Registered names and real External ToolPort throughput

The registration contract now accepts the syntactically valid external IDs `context_list`, `context_fetch`, `evidence_list`, `evidence_fetch` and `submit_decision`. The existing MCP bridge assigns each active RO built-in a deterministic free alias; an external tool ID is never silently shadowed. This uses the original `compileExternalTool` + `ToolPort` permission/schema route, not only a synthetic bridge catalog. The historical per-invocation **32-call cumulative** External ToolPort quota was removed; no substitute count quota was introduced. Input/output byte limits, authorization, permission decisions, cancellation, late ToolReceipts and truthful effect/provenance retain their prior contract. Ordinary transport replay remains at-most active correlated and is **not** exactly-once once the active request is freed. Actual ToolReceipts remain accepted observations even when completed transport state is discarded.

## Native input and capabilities

<a name="c24--native-shortcuts-и-optional-input-bridge"></a>
### C24 — Native shortcuts and optional input bridge

Discovery reads only bounded YAML frontmatter (32 KiB) from actual `~/.agents/skills/*/SKILL.md` and `<cwd>/.agents/skills/*/SKILL.md`; project names take precedence, malformed/ambiguous metadata does not become a gate. An explicit shortcut or exact discovered absolute path preserves user provenance; SKILL.md contents are not copied into Host instructions and may change. This is neither a registry of allowed skills nor a provider inventory. Registered `--skill` retains its existing separate contract. Third-party ProviderPort implementations without new optional capabilities continue ordinary work; adapters may add native bindings and ordered delivery without adding core branches based on provider name.

### C24 adapter capabilities and input bridge

Only available, authorized ordered-content adapters contribute connection-level ACP capabilities. A supported declaration qualifies; an unknown declaration qualifies only where the adapter explicitly negotiates that capability, consistent with invocation admission. No discovery session is created. Mandatory current input is never silently downgraded; optional historical omissions are reported. Native input uses the configured decoded user-content ceiling and an independent fixed external ACP receive-frame ceiling (91,575,640 bytes, the former maximum). It is not a sufficient bound for every possible JSON serialization; transport can refuse a frame before request identity is available. Provider output reception is independent. Outgoing provider requests use the actual transport. Adapter-specific typed content fields override conflicting opaque metadata. Adapter-reported `contentUnavailable` is optional technical provenance, for pre-send CAPABILITY_UNAVAILABLE/RESOURCE_LIMIT failures, not model semantics. No provider capability is synthesized for legacy adapters.

### C24-R3 transport correction

The configured decoded input ceiling remains; the external ACP host receive-frame ceiling is independent of the current decoded limit, so lowering admission does not itself block delivery of formerly accepted frames. Provider output reception retains its independent limit. ACP outgoing requests use the actual SDK transport without an estimated frame rejection based on the input ceiling. This permits separately accepted turns, literal objective and model-selected history to coexist; it does not promise that any external provider accepts arbitrary prompt sizes. Optional historical failures preserve per-ref observed cause in the existing delivery report, without failing unrelated native blocks. Canonical typed URI wins over metadata; C24 historical URI compatibility applies when typed URI is absent.

### C31 — Scoped MCP read discovery metadata

When the original bounded tools/list page has room, context_list/context_fetch and evidence_list/evidence_fetch (under their actually advertised aliases) carry MCP `annotations.readOnlyHint: true`. This is optional descriptive metadata, not trusted permission, authorization, an approval exemption, evidence of success or a change to native policy. Preserve original descriptions, schemas, page order and external tool annotations at the transport boundary. The proposal registration tool submit_decision is not read-only; its receipt, admission and native turn completion boundaries remain distinct.

C34 publication is an optional Invocation port for trusted ProviderPort adapters; it is not an external ToolPort or Controller proposal. The existing MCP adapter exposes the actual collision-safe `publish_findings` alias only when the port is present, with readOnlyHint false. Batch retrieval aliases are read-only descriptions, not authorization or approval exemptions. Native or external tools with the same IDs remain reachable. No arbitrary external tool replay guarantee changes.

### Finding publication discoverability (C34-R3)

Publication preserves model-authored working knowledge during an active Invocation. New notes can also accompany ordinary results. A model-chosen findingId such as note-1 becomes finding:note-1; use returned canonical references to access or refer to saved notes. Saved notes do not depend on later citation. Exact retries are scoped; identity conflicts are rejected with generic correction guidance. MCP publication declares readOnlyHint false, destructiveHint false and openWorldHint false for append-only owned journal work. No idempotentHint is asserted across Invocation/authority boundaries. Annotations are descriptive, not permissions; native approval policy remains authoritative.


### Controller control tool discovery metadata (C34-R5)

The actual collision-free RO `submit_decision` alias advertises `readOnlyHint: false`, `destructiveHint: false`, `openWorldHint: false` when these optional MCP ToolAnnotations fit the already bounded discovery page. Proposal registration mutates only the invocation-local registry; it does not execute proposed Actions or admit a Decision. Arbitrary repeated calls are not generally idempotent, so no idempotentHint is asserted. Existing read hints are fitted first; omit the control hints if the remaining envelope cannot hold them. Page order, schemas, external tool metadata and aliases remain unchanged. The control tool remains available only through the existing Controller MCP negotiation. Receipt/replacement, advisory preflight, native continuation and end_turn, admission and authority checks are unchanged. Metadata neither authorizes calls nor bypasses provider approval/review. Native policy remains authoritative.

### C35-R1 — Directory capabilities

Advertise scoped relatedTo with the corresponding canonical/positional address in existing evidence_list/context_list schemas. Use historical directory query in optional nextController.contextRequest for non-MCP transport. Retain explicit source retrieval, query-bound cursors, original native tool results and collisions. No new tool, native hook or mandatory invocation is introduced. Model-facing descriptions must distinguish captured facts from missing metadata, previews from original payloads and exact pagination from a positional fetch ref.

## C35-R2 — Historical retrieval integrity and contract consolidation

`context_list` accepts the returned `viewKey` and `queryKey` in its historical cursor. Omit the cursor or use 0 for a fresh traversal. A local view is usable only in the issuing Invocation; a scope-bound portable view requires the same selection. Pass the whole cursor and the same query. The non-MCP `nextController.contextRequest` path has the same rules; a local cursor cannot transfer to a later turn. Record positions for fetch/relatedTo are not cursor offsets. See [context/recovery](CONTEXT_AND_RECOVERY.md#c35-r2--historical-retrieval-integrity-and-contract-consolidation). No new tool or required retrieval.

### C35-R3 — Consolidated live evidence cursor positions (supersedes R2.1 guidance)

For optional `evidence_list`, numeric cursors and each directory row's `index` are absolute accepted observation positions in unfiltered traversal. Structured `query` cursor `index` is an offset in its query-bound captured window, never a row index. `nextCursor` continues an incomplete window and `resumeCursor` permits continuation after exhaustion or later additions. A sparse empty page with nextCursor is not a negative result: `scanned` counts positions examined. Copy returned cursors unchanged with the identical query. `query.nativeToolCallId` is the single exact native-ID filter and requires trusted invocation-local identity; the former top-level `nativeToolCallId` is unknown and rejected, never silently translated. Use `query.direction:"newest"`, not `tail + query`, for recent matches. Native identity provenance, capture completeness, metadata omissions, canonical refs, previews and original fetch remain distinct. Retrieval is optional; the model chooses when and what to read.


### C35-R4 model-facing query boundary

The same optional structured `query` (there is no legacy top-level native-ID filter) accepts nonempty strings through 1024 UTF-16 code units in the runtime decoder. MCP JSON Schema omits `maxLength` on query strings because its unit is Unicode code points and could otherwise misrepresent native supplementary-character identities. The runtime rejects oversize input without truncation. For canonical `relatedTo`, an uncached first lookup may inspect the entire captured prefix; `scanned` counts matching traversal only, not pre-traversal anchor resolution. Returned cursors and trust scope remain unchanged; models choose when to retrieve, and captured payloads require explicit original fetch.
