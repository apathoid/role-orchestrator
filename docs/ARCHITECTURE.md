<a name="архитектура-и-владение"></a>
# Architecture and ownership

## Ownership and source boundaries

<a name="принципы-владения-и-provider-first"></a>
### Ownership principles and provider-first

The model owns communicated knowledge and reports (C28); the Host delivers them and necessary technical state within existing budgets, rather than reconstructing all native history by default. Original observations and technical relationships remain addressable through existing scope/WorkMap/ContextPort. Absence of a finding does not require reporting, retrieval or automatic history reconstruction.

- **Model-first:** the model owns task semantics, strategy, choice of tools and executors, delegation and result assessment.
- **Provider-first:** client and provider remain the owners of their native capabilities; RO primarily connects their supported contracts and adds only its own orchestration responsibilities.
- **Provider-agnostic:** native API and protocol differences remain behind ports, do not become special branches in Core, and do not require artificial equalization of executor capabilities.

RO may teach effective use of its capabilities and recommend practices that improve knowledge preservation, coordination and continuity. Recommendations describe practical use of available interfaces; the model retains task strategy, knowledge selection, timing, tool choice and result assessment. Such guidance establishes no mandatory workflow, usage quota, semantic admission rule or additional Host enforcement.

When designing a capability, first establish whether a suitable native client/provider contract exists. If so, use the minimal technical bridge: preserve material data, order, authorship and request/attempt association within the applicable contract. Client user actions (such as file selection, clipboard or editor context) need no RO equivalent; the model and provider determine how to use the received data. Working with the real environment, native tools and modes does not require registration of their semantics in the Host.

If a direct native contract is insufficient for RO responsibilities, extend existing ports and lifecycle minimally, with a specific justification. Do not create a general feature engine, additional scheduler, mandatory discovery/reconciliation, native feature emulation or universal provider reliability layer merely for uniformity. A native contract of one executor may be available independently of support by others.

Provider-first is not blind passthrough: existing authority, permission, resource, request identity, correlation, persistence, cancellation and unknown-effect/recovery contracts remain mandatory. RO's own errors are corrected; external failures and unconfirmed capabilities are represented truthfully, without hidden substitution of settings or promises of others' guarantees. A restriction must protect a concrete technical invariant or follow the actual transport/executor contract, not compensate for presumed model deficiencies. Not all possible protocol extensions need to be supported in advance.

In engineering verification, compare affected user scenarios directly through the provider and through RO where applicable and available. The goal is to determine whether functionality is lost specifically due to RO, not to require identical model behavior, execution time or complete correspondence to every native feature. Verify preservation of RO's execution lifecycle and ordinary path without new required actions. Unexecuted native checks remain UNVERIFIED. These are development criteria, not runtime stages or gates.

<a name="границы-исходников-новой-реализации"></a>
### Source boundaries

| Layer | Location | Owns | Does not know |
|---|---|---|---|
| Core | `src/core/` | operation/attempt contracts, technical dispatch decisions, resources, dependencies, cancel | Node fs/process, ACP wire, Git, model-specific SDK |
| Application | `src/application/` | submit/resume/inspect/cancel use cases, catalog, context assembly, configuration, port binding | semantic task-solving strategy |
| Adapters | `src/adapters/` | provider protocols, local state, diagnostics, configured tool bridge | compulsory review/change product stages |
| Hosts | `src/hosts/` | CLI and ACP client-facing transport, permission and result presentation | rules for semantic conclusion validity |
| Composition | `src/main/` | instance creation, process resources, shutdown | a second scheduler of its own |

JavaScript (.js), ESM and Node.js 24 are the implementation baseline. Contracts use JSDoc and TypeScript checker in allowJs, checkJs, strict, noEmit mode; this is development tooling, not the source language or a mandatory execution stage. No transpilation to dist/ is required. Core uses portable structures/Promise/AbortSignal through declared ports; UUID, time, storage and process execution are injected. Node 24 support is recorded in engines; exact dependency versions and SDK compatibility are checked against the actual toolchain. The user-provided ACP dependency versions are preserved in package.json; do not substitute them without justification. One product package; no monorepo/microservices/DI framework is required.

<a name="владение-состоянием"></a>
### State ownership

| Data/resource | Owner / writer | Termination/recovery |
|---|---|---|
| Operation snapshot | Coordinator through StateStore, one writer per Operation | atomic revision commit; recovery by ID |
| Attempts and resource reservations | Same operation snapshot | one reservation per attempt; late outcome updates accounting without dispatch |
| Pending model proposals | Coordinator, associated with decisionId | ID dedup; replan only unstarted work; started work is cancelled explicitly |
| Observations and findings | Append-only logical records in snapshot/artifacts | model assessment added separately; raw data not rewritten |
| Provider process/session | Specific adapter | cancel, close, terminate owned process; do not kill unrelated processes |
| Client ACP session | Host session registry | disconnect is not operation completion; disconnect policy is explicit |
| Diagnostic buffers | Diagnostic adapter | bounded flush/drop; failure does not alter task-state semantics |

StateStore revision protects writes of its own data. There is no connection with Git revision or source-file contents. Independent runtimes may share a physical Store, including path aliases. Each Operation owns its snapshot, artifacts, temporary files and SQLite writer lock; another writer of that Operation receives STATE_STORE_IN_USE. ACP session journal reads are independent of connection lifetime. C30-R4 supersedes connection-scoped session ownership: only actual addressed journal mutations hold the session-local SQLite writer lock, reread latest state, validate the change and publish atomically. Concurrent mutation can fail explicitly; no lost updates or automatic takeover. New CLI runs are independent; only addressed operations and initial redelivery can contact a live owner. Other Operations, workspaces and external editors are not locked. See D29; scalable distributed coordination is outside the current implementation.

Addressed CLI commands to a live Operation owner (cancel, inspect, resume or initial redelivery) use a minimal local control endpoint: Unix-domain socket on supported POSIX platforms, an appropriate local adapter on another declared platform. The endpoint is served by the owning Host process, not a second coordinator/Store writer. New run is independent; explicit resume may acquire the addressed Operation writer when actual mutation is required. Offline cancel reports no live execution only after validating the addressed snapshot and observing writer absence; unknown attempts remain available for recovery. An ordinary CLI process does not start a hidden permanent daemon.

Run/resume to a live owner use its trusted configuration and launch preferences. Compatibility accounts for original config bytes and the normalized logical configurationDirectory; the historical configurationRef in state is unchanged. Explicit incompatible launch overrides yield a specific rejection. Cancel/inspect/trace/export-diagnostics address the selected Store and Operation, not the client configuration fingerprint; explicit --state-dir requires no valid config. Without an endpoint or with connection unavailable before request dispatch, inspect/trace/export read an atomically published validated snapshot without writer lock/runtime/maintenance, including while a writer is active; this is not a promise of the newest revision. Only offline cancel checks an existing snapshot and then observes writer ownership; busy or indeterminate state is not absence of a live writer. Authorization refusal, protocol/command error or lost response do not authorize offline fallback. Observed writer absence relates to the moment of checking, not a reservation. Internal pending/answer/reconnect/subscribe and identity/token checks retain their original restrictions.

Local-control v1 is retained with one endpoint per runtime and address descriptors published only under the addressed Operation writer lock. No Store-wide startup owner or wait-for-owner loop. Ownership is retained while pending writes, Workers and accepted late callbacks can mutate the Operation; descriptor cleanup occurs under ownership. Each acquisition publishes a fresh token on the same runtime endpoint; stale or foreign addressed work is rejected, including a request whose ownership changed before admission. Foreground cancellation must match the running work request, not merely an Operation ID. Exact redelivery, terminal-result reads and rejected/duplicate transitions do not trigger maintenance; a race is rechecked under an acquired writer, then the existing reducer validates the transition before preparation. Foreground stale cancellation is distinct from failure to persist cancellation; a failed commit does not imply the provider stopped. During shutdown new work is rejected, and already accepted work follows the existing drain/cancellation rules. External ACP Host accepts addressed inspect, trace, export and cancel; live execution work requires the corresponding ACP session. Historical snapshots, blobs and session journals are read-only; historical resume is deferred. Stop old writers before upgrade; no mixed-version execution guarantee or automatic fallback/replay.

Local-control contract: version, requestId, action, operationId when present, payload; response contains the same requestId and outcome/error. Endpoint descriptor is kept only in the owned state directory and includes random session token and process identity; access is restricted by ordinary user directory permissions. Token is not logged. Incompatible token/version is rejected. This protects the control channel against accidental/foreign access, not a sandbox or guarantee against a malicious process of the same user. Client attach/loss does not repeat a request without requestId dedup. Owner lives while there is active work or a served Host session; shutdown removes only its own endpoint/descriptor and releases the Store.

<a name="workspace-и-полномочия"></a>
### Workspace and authority

Workspace descriptor contains the working directory and descriptive label if provided. Directory is not normalized to the Git root. Adapter's cwd existence check relates to starting a particular process; lost cwd does not mean loss of all history. The model receives an error and may choose another authorized context.

Do not monitor background file changes for task admission. VCS/change data obtained by the model is valid as observations. Changes to directory contents do not automatically revoke authority. Explicit access to a new resource outside the current policy goes through the existing permission mechanism; it is not determined by the project fingerprint.

Host guarantees limits only where it controls dispatch, a registered tool endpoint or permission response. Instructions such as "do not modify source files" are conveyed to the model and provider; they do not become proven filesystem confinement. The user sets the native permission profile. Do not enable/weaken it through hidden task classification.

## Model-owned execution

<a name="исполнение"></a>
### Execution

One runtime instance owns its coordinator, provider sessions and selected State Store; independent instances can operate in different Stores, including within one API process. The Controller is an assigned model profile invoked through the same ProviderPort as specialists. "One model" means one profile and no mandatory specialists; subsequent turns of that profile are allowed. A Controller invocation may use native tools if permitted by its actual profile.

```mermaid
flowchart TD
  H["CLI / ACP Host / API"] --> A["Application composition"]
  A --> C["Core coordinator"]
  C --> P["ProviderPort"]
  P --> X["ACP / CLI adapters"]
  C --> S["StateStore port"]
  S --> F["Local durable store"]
  C --> K["Context and catalog"]
  A --> D["Diagnostic sinks"]
```

Arrows denote calls; port implementations are injected by the composition root. Core does not import infrastructure implementations.

<a name="минимальный-цикл"></a>
### Minimal coordination loop

1. Host accepts user request/event and persists the operation.
2. Context builder assembles model context and available catalog.
3. Controller proposes actions, final result or clarification.
4. Coordinator checks form, IDs, dependencies, available profile, trusted configuration, cancel and resources. It does not evaluate plan quality.
5. For allowed dispatch, persist attempt/reservation, call adapter and receive events/outcome.
6. Deliver available results to Controller according to the selected wait policy. The loop continues until final answer, actual waiting for user/resource or cancellation.

Checking one proposal does not block all actions: rejection and reason return to the model; independent already authorized actions continue. Atomic groups are allowed only if required by a demonstrated specific contract, not by default.

### C18 — One Controller Decision lifecycle across transports

The provider adapter chooses delivery before prompt based on configured/negotiated capability. `ControllerIntent` is model-authored; technical binding fills only trusted correlation, observed revision, and profile attribution, then invokes the existing canonical Decision v1 decoder and unchanged application admission. MCP `submit_decision` is a local proposal mailbox with a native-completion barrier, **not** a new scheduler, persistent source of truth, Host plan or early dispatch mechanism. The ordinary provider-native tool surface continues for the entire native turn. The Operation journal, independent Workers, authority and resource bounds are unchanged.

## Native sessions and live delivery

<a name="внешняя-acp-сессия"></a>
### External ACP session

ACP v1 runs through role-orchestrator acp --config FILE [--state-dir DIR] and reserves stdout for protocol. Sessions persist in the state directory. session/load replays stored conversation and accepts a new absolute cwd without Git discovery or source comparison. Ordered text/image/audio/resource/link blocks are supported; delivery depends on negotiated native capabilities. Standard configOptions are returned in new/load responses. Available Agent Skill shortcuts are sent after the matching response has been forwarded to transport, without a separate native discovery session or timer. Stored history still precedes load response. Successful discovery advertises the complete current list (including empty) without any session journal mutation. Session selection does not modify the accepted generation. Client MCP servers are not accepted. Files and terminal are relayed through nested ACP only with explicit --relay-client-tools and corresponding client capabilities.

The originating connection retains its locally admitted Operation association for permissions and client tools after returning a clarification, while actual Operation ownership and Attempt scope remain valid. History membership alone does not grant another connection a route. Every call checks connection and attempt activity. Actual ACP connection loss ends event and permission delivery and initiates shutdown of its runtime, including cancellation of locally owned active work under existing limits and durability contracts. Accepted journal publication may finish; no new work is admitted after shutdown begins. Explicit session/cancel addresses the active work request of that session. Loading history in another connection does not itself cancel or take over execution and never dispatches work.

An ordinary prompt continues the latest accepted initial Operation in durable session request order when finished, waiting or cancelled; a cancelled target with new input continues the same Operation under current trusted authorization without restoring prior execution authority (C35). Membership publication/recovery order and explicit continuation of an older Operation do not change default selection. Resolve only relevant newer pending initial identities by exact scoped lookup, and refuse unavailable binding rather than guess. An active target with a valid owner requires completion or an explicit new Operation; an ownerless active implicit default permits addressed orphan settlement. An orphan-cancelled implicit default requires addressed same-revision acknowledgement (see ACP). A foreign-owned explicit continuation is refused by the existing Operation writer. The client can set in _meta.roleOrchestrator a stable requestId for redelivery, continueOperationId to continue the named operation, newOperation: true for a separate task, or supersedeOperationId to replace the named active operation of its session. Continuation with another cwd preserves previously recorded context and history.

### Live activity and interaction boundary (C13)

The existing Coordinator binds optional ProviderPort activity and native input interaction to the admitted Attempt. Activity is a bounded ephemeral view, not observation, finding or model context; execution notices are a separately bounded delivery view over existing diagnostic facts. Neither owns operation scheduling or model semantics. An interaction broker correlates a live native request to the configured trusted answer owner and existing invocation deadline; permission and Controller clarification remain independent. Local control v1 and ACP hosts consume these APIs using the same single owner and session/operation bindings. ACP capability declaration, negotiated route and trusted authority are separate. No workspace/VCS identity check, filesystem/process isolation, second state writer, durable stream, model reporting call, time-budget change or mandatory retrieval is introduced. Native support remains per transport; absent native events stay absent.

### C14 — presentation consumers

CLI and ACP consume C13 ActivityStream/Execution Events and authoritative operation snapshot. Renderer does not participate in orchestration, context, evidence, model selection, scheduling or outcome. One terminal input owner per foreground work request; attached peer uses existing local-control binding and pending delivery registry, not a new execution lifecycle. Prompt-scoped ACP subscription does not alter operation lifetime/route: background permission/form remain possible if the existing route/client supports them. Do not declare an absent native channel available.

### C13R/C14R — corrective presentation boundary
Normal consumer finish is a bounded transport drain after execution, not coordinator work. Committed finding records can flow to scoped subscribers directly from existing journal commit, without a separate state/index or diagnostic sink body. Native activity source metadata and interaction identity use the existing attempt/operation correlation; standard ACP notices are capability-gated presentation, not history or model context. C15 defaults instead to attributed standard agent_message_chunk; the user transcript is recovered from ordered session.requests and exact journal boundaries, not a second execution store. No dispatch/publication reorder; the accepted callback and committed-event projection feed scoped consumers. Native widgets and actionable routes remain independent. See [corrective roadmap](https://github.com/apathoid/role-orchestrator/blob/da2814cde1780d27014b3e2cec499f955c3f5abd/docs/roadmap/C13R_C14R_INTERACTION_RELIABILITY.md).

A connection may host multiple independent attached sessions. Native ACP `session/close` closes only the addressed attachment: stop admission, cancel locally admitted ongoing work including background Workers, drain existing technical obligations and detach local presentation/native routes. The same journal remains reloadable. Closing a historical or foreign-owned attachment cannot cancel another connection's execution. RPC request cancellation is bound to its exact Turn. Actual transport loss still shuts down the runtime; no inter-process session takeover or persisted session lease. See [ACP integration](ACP.md#native-session-close-c30-r9).

## Distribution and engineering

<a name="поставка-и-инженерная-инфраструктура"></a>
### Distribution and engineering infrastructure

The boundary of the installed application is defined by import direction and npm/Nix file allowlists, not physical placement of source tests. src/ does not import tests/, scripts/, .agents/ or coding-agent documentation. JavaScript ESM runs directly; JSDoc/checkJs participate only in development. Engineering-directory reorganization does not change Controller, ProviderPort, authority, state or the lifecycle of the user's operation.
