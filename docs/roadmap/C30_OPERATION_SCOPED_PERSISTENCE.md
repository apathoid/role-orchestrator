# C30 — Operation-scoped Persistence & Independent Runtimes

Approved implementation plan, including architecture review P1.1–P1.7, P2.1–P2.6, P3.1 and the subsequent user instruction: **keep it simple**.

- Repository: `apathoid/role-orchestrator`
- Branch: `feature/operation-scoped-persistence`
- Implementation baseline: `d9b745e04f3eafbfb519e22fd27176b9f129b971` (master at branch creation).
- Planning HEAD: recorded in handoff, not in this self-referencing document.
- Acceptance: A180–A194 in the [sole product matrix](../../tests/ACCEPTANCE_MATRIX.md).
- Implementation and verification status: see [STATUS](STATUS.md). No merge or release authorization.

## 1. Goal, approved decisions and proportionality

The immediate user problem is opening a second independent RO chat in the same graphical client with the same configuration. Remove the store-wide execution ownership that prevents this. Independent chats must be able to run tasks concurrently, choose settings independently and close/cancel independently. Preserve ordinary CLI and programmatic use.

**Independent Operations should not need coordination with each other.** Separate the mutable state RO owns instead of building a more sophisticated shared transaction system. Do not incur recurring overhead to guard against hypothetical misuse. Prefer a documented limitation or a precise local error to complex automatic recovery, coordination or compatibility. Users own concurrent edits to their real workspace, Git operations, external services and unsupported mixed-version use. RO owns the integrity of its own admitted requests, state and trusted technical contracts.

Approved product changes (only these supersede conflicting earlier specifications):

- Store selection remains configuration-scoped (C23); Store is a namespace, not exclusive execution owner. Independent Operation persistence, a minimal Operation writer lock and separate ACP session journals. No new runtime/session count limit.
- Artifact retention maxBytes becomes Operation-local for deletable bytes; maxAgeMs uses that Operation's last event. Duplicate bytes across Operations are acceptable. Preserve protected accepted embedded user content and existing active/waiting/unknown-effect protections. Document actual retention timing and aggregate disk growth.
- Request identity: keep crypto.randomUUID(); scope continuation IDs to their Operation and ACP turns to their session; preserve initial CLI/API redelivery and conflict/authority semantics within the selected Store. No global allocation/reservation of random UUIDs.
- Preserve old State Store data and read-only access. Historical execution resume/continuation is deferred; no automatic migration or dual-write. Previously accepted historical initial requests must not silently start again. Explicitly document the unsupported historical execution path.

These are requirements for the result, not a prescription to implement every suggested component. A new component needs a concrete RO invariant or demonstrated defect that simpler existing means cannot satisfy. Reuse existing primitives; avoid building generalized mechanisms for edge cases. Where an unsupported or ambiguous request cannot be executed safely, a local explicit error is sufficient; no automatic repair is required. Do not weaken existing authority, accepted-data integrity or unknown-effect protection just to simplify.

## 2. Architectural boundaries

Read AGENTS.md, .agents/REASONING.md, applicable engineering guidance, current STATUS and relevant normative documents: ARCHITECTURE, DECISIONS (especially D05, D06, D27), CONTRACTS, EXECUTION, CONTEXT_AND_RECOVERY, PROVIDERS_AND_CONFIGURATION, DIAGNOSTICS, EXTENSIONS, PRODUCT. Historical plans are evidence, not competing specifications. C30 authorizes the above targeted amendments; all other existing contracts remain.

Model-first: no change to Controller/Worker semantics, strategy, role/profile/tool/skill choice, delegation, parallelism, findings, evidence assessment, correction, C27/C28 knowledge exchange, or direct answer without delegation. No mandatory retrieval/reporting/review, automatic summaries, semantic gating, extra invocation, or internal storage/ownership instructions in prompts.

Provider-first: retain native tools, subagents, client UI, skills, multimodal input, settings, permissions, interaction and extension relay. Providers own inference capacity, native sessions/tools; no lowest-common-denominator capability reduction or host emulation. Core remains provider/client/storage agnostic. Keep real mutable workspace and natural discovery of project/global skills, files and scripts; no workspace lock, Git dependency/fingerprint, source CAS, sandbox, COW, worktree manager or reconciliation.

Host owns authority, own persistence, correlation, budgets, cancellation and recovery. No second Coordinator, daemon, runtime pool, global registry/scheduler/queue, shared inference slots, heartbeat/TTL/watchdog, automatic takeover, universal external reliability/retry or new execution timeouts. No persistent provider sessions in C30. Do not monitor arbitrary external processes. Unsupported provider/client behavior remains that owner's responsibility.

Executor chooses order, decomposition, delegation and specific implementation. Work areas below are not mandatory runtime stages. Conditional research may conclude NO CHANGE with evidence. Stop adding mechanisms once the concrete invariant is satisfied. Do not turn the plan into a new permanent harness or policy engine.

## 3. C30.0 — Verify baseline and minimum necessary change

Reproduce the second independent ACP runtime failing STATE_STORE_IN_USE with the same configuration and Store, using actual subprocess/SDK fixtures. Verify the first and second chats, including simultaneous prompts, rather than only opening a Store. Reproduce in actual Zed if available. Inventory the mutable resources currently protected by the global writer and their actual owner/lifetime; distinguish existing operation/session/runtime-local resources (NO CHANGE if already safe).

Start with src/adapters/state/local-store.js, artifact-retention.js, ndjson-diagnostics.js, src/application/orchestrator.js, context/evidence and ordered input paths, src/core/ports.js, src/main/runtime.js, acp.js, cli.js, src/hosts/acp.js, acp-history.js, local-control.js and actual public API callers. Trace actual code and tests. Specifically inspect global store.list() admission, activeSubmission, launch/cancel/close, late observations, sessionWrites, durable user payloads, and control descriptors. Do not remove the old lock before replacing its necessary protection.

Establish actual baseline for representative startup/admission/commit and resource cost using existing fixtures. No new benchmark framework. Record RED for the reproduced defect; material new race tests should fail before their fix where practical.

## 4. C30.1–C30.2 — Independent persistence and minimal ownership (P1.2)

Keep existing config-path/default directory, storage.directory and --state-dir. Do not assign random separate Stores to every chat. Illustrative new layout: operations/<safe-operation-key>/ containing snapshot, artifacts, temporary files, writer lock and optional control descriptor; separate sessions/ and independent diagnostics. A versioned writable subdirectory may separate incompatible legacy layout. Names are not contracts.

Address load/commit by Operation ID. Preserve validated atomic snapshot publication, revision CAS, confirmed vs unconfirmed commit, exact identity read-back and durable payload publication. Explicit list/history may still enumerate; ordinary commit/startup must not scan other Operations. Reuse StateStore and extend its technical ports only if necessary. Core does not know file paths/SQLite; custom and in-memory adapters retain their declared guarantees.

Keep randomUUID, safe opaque path keys and exclusive no-overwrite creation (e.g. nonrecursive mkdir for the unique directory). A random unbound ID collision may generate a new ID; an already bound ID may not change. No global UUID registry.

Move existing native writer lock (prefer node:sqlite BEGIN IMMEDIATE where sufficient) to the specific Operation. Acquire before mutation/recovery/dispatch; two concurrent owners of one Operation are rejected locally or handled by an existing authorized attach. No wait queue or automatic takeover. Stable lock-file identity; do not delete/recreate an active lock. Verify physical aliases and multiple instances in one process. Do not block read-only access.

Hold ownership only while the host can mutate the journal or dispatch work: pending commits, Controller, independently accepted Workers and actual late callbacks. Current launch removes running before all Workers settle; do not release based only on running/status. Reuse actual lifecycle; drain or fence old write paths before release, with no second lifecycle machine. Do not hold a lock merely because a chat is open. Do not require confirmation of arbitrary external process termination: a surviving process without an RO mutation path is an external uncertainty, not a new host responsibility. Preserve existing late-observation and unknown-effect contracts. If a valid callback may still commit, maintain ownership until that path ends. Crash releases native lock but does not prove external effects stopped.

## 5. C30.3 — Artifacts and evidence (P1.3, P1.4)

Scope artifact bytes, publication, read/slice/presence, verified cache, retention markers, staged user-pending markers and temporary cleanup to Operation. Reuse digest addressing inside each Operation. The current ArtifactStore accepts a hash without Operation ID: bind access to existing trusted Operation/source scope or minimally extend ports. Audit every caller, including runtime.readUserPayload, ContextPort, provider capture, replay, selected Worker context and user input commits. Preserve hashes, model-facing refs, byte ranges, receipts, provenance, source/capture completeness and existing access checks. No global hash lookup or fallback to another Operation with identical bytes; same hash may have different availability.

Preserve authorized cross-Operation reads through existing sourceOperationId and ContextShare, with original source provenance, no automatic copying or lifetime manager. Preserve C27/C28 optional explicit retrieval and workMap. Keep accepted embedded user bytes for replay/continuation independently of ordinary retention; publish required payload before confirmed snapshot. Unaccepted staged cleanup remains local.

Apply agreed local retention to deletable artifacts under appropriate ownership at existing safe maintenance points. Protect active/waiting and possible/unknown effects; distinguish missing, retention, integrity errors. Republish identical bytes restores refs in that source scope only. No global blob registry, reference counting, background GC or unrelated startup cleanup. Document when closed historical Operations are not visited; user may explicitly manage storage. maxBytes is not a hard aggregate disk quota. Do not invent a maintenance command unless needed to preserve an actual contract.

## 6. C30.4 — Request identity and redelivery (P1.1, P1.6, P2.2, P2.5)

| Identity | Scope |
|---|---|
| Operation/session ID | Selected Store |
| Initial CLI/API request ID | Selected Store, initial-request namespace |
| Continuation request ID | Target Operation |
| ACP turn | Session + request ID, exact Operation/turn association |
| Decision/Action/Attempt, provider-native and control IDs | Existing technical scopes |

Preserve canonical request identity, changed-payload conflict, trusted authority/config checks, accepted settings and redelivery of formerly accepted input under reduced input limit. Keep initial/continuation collision and reserved context/evidence-ref protections within one Operation; unrelated continuation must not reserve a Store-wide initial ID. Different semantic-equivalent requests with different IDs remain independent.

Current public runtime findRequest(requestId) and ACP prompt/load use global lookup. Make addressability consistent: known Operation + request ID for continuation; session + request ID for ACP; initial request ID for initial CLI/API. Preserve compatible lookup where unambiguous or explicitly report ambiguity/unsupported scope; never choose the first arbitrary match. Audit direct API IDs versus ACP-generated identity strings and preserve authority/membership; no implicit grant via ID. New-format ordinary admission/continuation must not scan all Operations. A damaged unrelated new-format Operation must not block a new request.

Initial redelivery before caller knows operationId is the only required Store-wide request lookup. Use existing durable addressability if sufficient. Otherwise choose the simplest addressable initial binding (e.g. one independent file per externally supplied initial request identity, or equivalent existing native storage). A tiny SQLite index is an alternative only if it demonstrably reduces complexity; do not implement both, a generalized registry or a global transaction layer. Use native no-overwrite publication; wx alone may expose incomplete contents. Preserve existing durable sync guarantees on supported local FS. Binding is address metadata, not proof of acceptance or a second execution journal. Include only needed identity/fingerprint/authority metadata. Do not add state-machine states, background repair, heartbeat, TTL or global sweeps.

Order binding/ownership, authoritative snapshot+payload commit, accepted callback and dispatch so concurrent duplicate or lost response cannot cause duplicate dispatch. Recover an incomplete binding only when nonacceptance is provable under correct ownership; otherwise report a local uncertainty/error and require explicit user action. Missing or damaged snapshot alone is not proof of nonexecution. No automatic replay. Do not implement elaborate automatic recovery of rare broken bindings. Use exact accepted journal as truth.

For active redelivery, current activeSubmission resolves completion when running is absent locally. Foreign live ownership must not be reported as completed. Return explicit active/ownership result, or existing compatible authorized attach; no cross-process Promise system. Preserve local duplicate completion and terminal historical response. Review crash/restart and foreign-owner paths. Legacy lookup addressed below.

## 7. C30.5–C30.6 — ACP session and native settings (P1.5)

Session and Operation are distinct. First prompt in a new session creates a new Operation; subsequent ordinary prompt retains existing continuation; explicit newOperation/continueOperationId/supersedeOperationId keep membership and authority. One session can contain several Operations. Preserve journal cwd, ordered turns/fingerprints, accepted settings, response boundaries and history. Each new session has its own identity and journal; do not share UI settings.

The existing sessionWrites Map serializes only inside one host. Atomic rename is not enough for two writers of the same session. Prevent lost updates by minimal session ownership or existing equivalent; explicitly reject concurrent writable load of identical sessionId if unsupported. Different sessions never contend. Do not implement collaborative sessions. Use actual ACP SDK connection lifecycle; do not invent a tab-close notification, Zed heuristic or heartbeat. If individual tab closure is not observable, document connection-scoped ownership and its release on real disconnect. Read-only history needs no unnecessary write lock. Avoid blocking lock-order cycles.

**C30-R4 superseding amendment:** the preceding connection-scoped ownership option is retained as historical design context, but no longer applies. Native Zed Reload Agent showed an actual incompatibility (new connection loads while the previous connection is open). Use the existing same-session SQLite file only for a short addressed mutation, not for load/replay/connection lifetime. Read the latest journal under lock, retain unrelated concurrent changes, confirm pending identity before dispatch, and explicitly reject conflicting writes/preferences. Unchanged load is read-only; local admission plus actual Operation ownership is necessary for native routing. No takeover, invocation migration, retries, extra database or coordination. Initial available commands follow the successful new/load response at the outgoing SDK transport; history replay still precedes load response. Operation persistence, locks and all prior accepted limitations remain unchanged. See STATUS and NATIVE_ACCEPTANCE for observed native failures, exact reviewed Host comparison and post-fix acceptance.

**C30-R5 amendment:** after confirmed local admission, distinguish journal membership acknowledgement from execution. Report a failed publication, retain existing foreground/cancel/progress, and publish membership and response boundary once at ordinary completion; report unconfirmed history separately from actual result, reject contradictory immutable identity. Disconnect after failed membership releases the wait to existing shutdown. A raced duplicate does not acquire local authority. Default follows latest accepted initial turn in durable request order (not actual cross-client admission chronology or membership append order); resolve only relevant newer pending initial identities by exact lookup, confirm missing selected membership before continuation, and refuse unresolved binding. Explicit continuation of older work does not switch default. Full successful skill list (including empty) after response needs no journal write; old flags ignored. R4 short locks and all Operation contracts unchanged. Comparative investigation uses five interleaved exact R3/R4/current samples per runner; no production optimization without reproducible material degradation.

Preserve durable ACP turn identity, fingerprint and accepted settings. Address intended target before dispatch if needed to avoid global lookup; distinguish planned binding from accepted membership (current load validates operationId belongs to session). Preserve exact association for continuation as well as initial request. On crash between session save, Operation acceptance, attachment and response boundary, recover only provable facts from authoritative journal. No auto-run on load or speculative replay. An ambiguous incomplete historical turn may be explicitly unavailable.

Keep C24 settings and capabilities: session-specific Controller profile, reasoning, approval/collaboration mode, skills, input, interactions, client/native tool relay. Configuration defaults, session selection and accepted turn settings remain distinct. Changing A does not alter B or an accepted invocation; next prompt uses committed settings. Do not emulate mid-invocation change or block an actually supported native feature. New runtime can read edited config while old runs with old configuration; no hot reload/synchronization. Preserve permissions, exact route and provider-native IDs scoped by existing attempt/session/authority, no shared broker. Test actual UI via native acceptance.

**C30-R7 amendment (native acceptance correction):** Loss of an ACP connection initiates shutdown of its runtime and cancellation of locally owned active work. Loading the same session through another connection does not itself cancel or take over an Operation. Supersedes only the R5 disconnect wait workaround: start idempotent runtime shutdown before draining Turns; allow addressed already-accepted membership and boundary publication after connection loss, without new admission. Preserve existing shutdown provenance, provider cleanup and Operation fences, including background Workers. Overlapping loads are permitted; a prompt may be refused until active work is cancelled. No active reconnect or Zed-specific heuristics. Actual Zed disconnect timing remains unverified.

**C30-R8 amendment:** Address only the blocking active implicit ACP target on a new ordinary prompt; use existing scoped writer, shared local obligations predicate, authority and generation recheck, and settle Attempts before the existing cancellation event with source orphaned. No native dispatch, control owner publication, automatic recovery on load/redelivery, global scan or active reconnect. Publish the new initial identity only after settlement; recheck canonical identity before settlement and preserve the winning pending record at publication. No universal cross-Store transaction; overlapping foreign work and stale active generation are refused. Existing knowledge, retention and unknown-effect contracts remain. Add best-effort runtime lifecycle diagnostics; R7 shutdown policy unchanged.

## 8. C30.7–C30.8 — Addressable management and recovery (P2.1, P2.3)

New CLI run is independent; remove automatic routing to arbitrary Store owner. Preserve initial redelivery, explicit authorized reconnect/attach and compatibility/authority semantics. Resume by Operation ID, acquire ownership or return precise busy/unknown result. Do not transfer execution automatically. Keep CLI flags, Operation ID, machine/TTY output, progress and input.

Use existing Local Control endpoint per runtime, with minimal addressable owner information per Operation if necessary. No endpoint per Operation unless justified, no global discovery. Descriptor is an address not ownership proof. Validate target Operation, owner/token/request/answer correlation; stale endpoint or prior owner's cleanup cannot modify another Operation or delete new descriptor. If result unknown after dispatch, no retry/fallback. Cancel exact live target; offline cancel keeps existing no snapshot mutation and no_live_execution only after validated snapshot and observed writer absence (not a reservation). Unavailable endpoint is not proof of no execution.

Inspect/trace/export preserve C23 read-only validated snapshot access with active/absent owner or unavailable endpoint, explicit Store and invalid/missing config; no provider initialization, lock or maintenance, no newest-revision promise. Use existing recovery for targeted Operation only under ownership. No global startup recovery, automatic unknown-effect replay or workspace/external-process checks. Cancellation provenance, actual attempts and accepted settings/budgets remain. Shutdown/crash A must not cancel B, close its provider/broker, mutate its journal or release its lock. Fix actual ownership leaks; do not add global lifecycle tracking.

Existing Coordinator-wide concurrency limit remains per runtime; Operation limits/cumulative usage remain per Operation including children, failed invocations and existing trusted resume rules. Independent runtimes may sum their allowances; shared inference capacity belongs to provider/user. Keep C19/C20 and existing transport/resource bounds. No new execution timeouts or artificial runtime/session count limit.

## 9. C30.9 — Diagnostics (P2.4)

Reuse NDJSON sink with independent runtime streams (or Operation streams if simpler), avoiding shared rotation; preserve actual provenance, bounded best-effort delivery, redaction and capture limits. Explicit trace/export may scan available streams at user request; do not add a global index on every invocation. No global logging service or background cleanup. Document actual retainedFiles/maxFileBytes scope and accumulation of closed-runtime logs; no false total quota, no saving secrets for later masking. Retain available diagnostic history across runtime changes, distinguish streams, no fabricated causal ordering. Fix concrete descriptor/SQLite/socket/temp/cache/queue leaks; prefer explicit user maintenance to new infrastructure. Any unexpected public retention change beyond agreed artifact policy must be agreed, not silently imposed.

## 10. C30.10–C30.11 — Legacy and platform compatibility (P1.7, P2.5, P2.6)

Preserve old files and IDs, read-only snapshot/artifact/session history and available diagnostics. Prefer physical separation of incompatible writable layouts, reusing old readers; no automatic migration, dual-write, copy of all history or new migration framework. Existing old writers can perform global cleanup; a version marker read only by new RO is insufficient. Verify old file matching; document normal upgrade (stop old writers, keep/backup old data, no mixed-version execution guarantee). Users own unsupported simultaneous mixed-version use; do not police them with permanent global locks. Historical resume/continuation deferred; explicitly reject before write/dispatch. Do not silently convert legacy continuation to new task; an explicitly new task is separate. Preserve read-only history without rewriting old session.

Preserve historical initial redelivery when addressed to same logical Store: if new binding absent, check exact legacy initial identity (including filename digest when body unreadable), authority and canonical request where available. Return authorized stored result or explicit historical-layout error; uncertainty must not cause dispatch. Reuse existing reader/on-demand lookup, not permanent synchronization or automatic migration. Old unreadable records with unknown identity may make legacy absence unprovable; retain truthful legacy-only limitation, explain explicit new Store selection as user-controlled separation if needed. No blanket rejection due to unrelated new-format corruption. Measure the unavoidable legacy lookup cost; prefer the simplest safe solution; escalate only if an actual conflicting public guarantee cannot be preserved.

Test same-process and independent-process public runtime, explicit shared directory, aliases; supported Linux local FS with existing native file semantics. No universal NFS/distributed locking or FS detection gates. Preserve JS ESM Node24/JSDoc checkJs, Nix/npm, current package/import boundaries and C29 CI. No added dependency without concrete need.

## 11. C30.12–C30.13 — Focused regression and cost checks

Reuse existing integration tests/fixtures, real child processes and actual ACP SDK. Prioritize user-visible defect and own-state races, not hypothetical external misbehavior. No fixed count of test files, exhaustive combinatorial matrix or new framework. Use deterministic barriers for material races; test real process death where needed. Keep all existing mandatory suites; only replace superseded store-wide ownership/retention/request-scope assertions. Preserve old integrity assertions at new scope.

| Coverage | Required observable checks |
|---|---|
| Runtime independence (A180–A183) | Two ACP processes same config/store, simultaneous prompts, CLI/API coexistence, same-process instances, path aliases; independent commits; same Operation concurrent resume rejected; CAS/atomic publication, injected UUID collision, late Worker/commit/callback and reacquire after crash. |
| Identity (A184) | Same initial request duplicate/conflict including two racing callers before operationId; continuation duplicate and same ID in two Operations; findRequest scoped, ACP scoped and trusted; binding/commit/ACK interruption cannot replay; foreign active not completed; unrelated corrupt new record not blocking. |
| Artifacts (A185) | Same hash in separate Operations, local cleanup/retention, protected accepted bytes and unknown effects, atomic publish, scoped cache/slice/hash, authorized/denied cross-read, exact refs and missing reasons. |
| ACP (A186–A187, A190) | Distinct sessions independent journal, profiles/features, change settings during another prompt, accepted vs next turn; same-session independent load and short mutation locking prevent lost updates (R4); actual reconnect/load and crash gaps; permission/interaction/native scope. |
| Management (A188–A189) | CLI independent run, target cancel/resume/inspect, stale descriptor/cleanup and lost response, offline read without config, shutdown/SIGKILL A leaves B, no unknown-effect replay. |
| Diagnostics/legacy (A191–A192) | Independent rotation/resources, trace/export; old data unchanged and readable, historical execution explicit refusal, matching legacy redelivery not redispatched, corrupt legacy identity truthful, same digest across layouts. |
| Preservation (A193) | Direct Controller/no delegation, C27/C28 exact original refs/selected context/ordinary results/no-findings, optional retrieval, native tool/skill/subagent and multimodal routes, real mutable workspace, no added model obligations, no new timeouts. |

Compare representative single-runtime baseline and candidate using same deterministic workload: startup, admission, commit/artifact, memory/FD and repeated open/close; record actual storage/diagnostic tradeoffs. Check at least two active runtimes, several chats and larger saved history where practical. Larger 10/50/100-runtime stress cases are optional evidence, not release gates, product limits or required real model runs. Use existing probes only as applicable; no arbitrary numeric performance target. Compare same-snapshot model-facing delivery and exact retrieval, not only token length. No new mandatory prompts, refs, ownership metadata, retrieval or Controller invocation. If a check is unavailable record UNVERIFIED. No promise of native quality from fixtures.

## 12. C30.14 — Native acceptance (A194)

Use actual installed RO, Zed and authorized real provider where available; record exact revision, versions, configuration/OS and limitations. Do not require a fixed model strategy or use native fixture success as actual Zed PASS.

- N1: open first and second chats using one config; open several more, close/reopen without restarting Zed.
- N2: start independent tasks while first active, see independent progress, cancel one and continue others; independent CLI run while chat active.
- N3: select different Controller profiles and supported settings; change one, verify accepted and next turn settings, unaffected other chat.
- N4: independent permission/question routing, restore new-format session history after restart, eligible Operation resume after owner ends, administrative access.
- N5: real skills/native tools and ordered user input, same real workspace, new runtime after config change, real provider/client constraints distinguished from RO.

Record PASS/FAIL/UNVERIFIED per exercised scenario; no private traces/secrets in Git. Native readiness remains separate from engineering. Prior C28 native obligations remain open.

## 13. C30.15–C30.17 — Acceptance, documentation and completion

Use A180–A194 in the sole matrix. A03 retains scoped duplicate protection; A127's single physical Store writer/automatic Store attach is superseded only in that respect by C30; preserve C23 path selection, offline access and C24–C28 guarantees. Record exact changes to affected earlier criteria, not historical PASS as current proof.

Keep C29 workflows (static, regression, comparative, resources, distribution), mandatory test suite coverage, PTY and Nix/npm checks. Do not add unrelated CI infrastructure. Report actual RED/GREEN, exact tested SHA, job results and native gaps. Planning is not implementation or verified readiness.

On implementation update affected normative docs (D05/C23 amendment in DECISIONS, ARCHITECTURE, CONTRACTS, CONTEXT_AND_RECOVERY, PROVIDERS_AND_CONFIGURATION, DIAGNOSTICS, EXECUTION if affected) and practical CLI/ACP/configuration/capabilities/README as necessary; CHANGELOG records agreed public changes. New permanent documentation in English. Do not duplicate specifications or rewrite historical plans. Proposed decision D29: Store identity defines persistence namespace, not exclusive execution ownership; own state protected at Operation/session scope, no coordination of independent model activity. Record actual decision/implementation, not a proposed mechanism as already implemented. Preserve unresolved obligations in STATUS.

Definition of done: second chat defect removed and parallel independent work verified; minimal own-state protection, scoped identity and local artifacts, independent settings and cancellation, existing model/native opportunities intact; legacy data accessible read-only, no surprise dispatch; all applicable engineering checks and focused independent review recorded; native status separately reported. No new infrastructure simply to cover rare user misuse. Report changed/unchanged components, rejected complexity, public changes, remaining limitations/user responsibilities, measurements and exact SHA. Do not merge to master without authorization.

Review traceability: P1.1/P1.6 §6; P1.2 §4/8; P1.3/P1.4 §5; P1.5 §7; P1.7 §10; P2.1 §8; P2.2 §6; P2.3 §8; P2.4 §9; P2.5 §6/10; P2.6 §10; P3.1 §1/2/11. The final user simplicity constraint applies throughout, not as an extra subsystem.
