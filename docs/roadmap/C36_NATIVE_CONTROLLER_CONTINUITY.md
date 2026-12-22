# C36 — Native Controller Continuity & Context Delivery Efficiency

**Implementation brief · PLANNED · no product verification yet**

Branch `feature/native-controller-continuity`. Immutable implementation and comparison baseline `9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd` (merged C35). Start from the planning commit on that branch. Record the resolved planning SHA before editing. Preserve unrelated work. No PR, merge or release.

Maximize knowledge available to the model while minimizing repeated delivery costs and preserving the model's ability to decide. A supported native Controller session can carry context across Invocations of one Operation. The Operation remains usable with a fresh process, no continuity, no MCP or a different provider. A single direct answer remains a complete execution path.

Read [AGENTS](../../AGENTS.md), [engineering guidance](../../.agents/engineering/README.md), [current status](STATUS.md), [subject contracts](../README.md), [D27](../DECISIONS.md), the [sole acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md) and [native procedures](NATIVE_ACCEPTANCE.md#c36-native-acceptance). C36 defines future deltas. Existing product contracts apply elsewhere. Preserve unresolved C35 evidence, including A283/A284. Never count fixture success as native acceptance.

## Delivery and ownership

| Checkpoint | Scope | Demonstrate before declaring it complete |
|---|---|---|
| CP1 | C36.0–4 | Stable evidence under pressure, per-action eligibility, usable discovery, strict scoped handoff |
| CP2 | C36.5–7 | Actual delivery receipts, explicit original retrieval, independent next-turn controls and shared help |
| CP3 | C36.8–13 | Negotiated continuation, replay and lifecycle isolation, measured end-to-end effects, verified distribution |

Start the C36.8 capability investigation during C36.0. Settle the minimal capability handoff before C36.3 decides what to omit. CP1 and CP2 must work with fresh execution. Integrate and recheck all three together. These are engineering checkpoints only. Proceed through them without waiting for intermediate approval.

For this implementation use actual delegation under the separately provided trusted catalog. Assign substantive investigation, implementation or verification with explicit scope, ownership and expected evidence. Avoid simultaneous edits to shared contracts. Obtain independent review of the integrated diff and verify findings before closing them. Record assignments, results and gaps without credentials, private configuration, payloads or hidden reasoning. This development instruction creates no runtime policy or catalog defaults.

| Owner | Contract and boundary |
|---|---|
| Core and existing action graph | Decision structure, dependencies, authoritative action outcomes and identities. No wire types, provider names or scheduling heuristics. |
| Application | One coordinator, journal and dispatch path. Own scoped snapshots, projections, confirmed delivery facts and eligibility. Use existing ports and small pure transformations. |
| Provider port and adapters | Exchange optional technical capabilities, binding and preparation outcome. Adapter owns protocol negotiation, process/session lifecycle, replay separation and normalized facts. |
| Store | Persist accepted facts and opaque references with existing Operation ownership, CAS and retention. Keep native history with the provider. |
| External ACP and CLI | Preserve agreed permissions, user input, progress, correlation and cancellation. Map independent native streams to their correct outer destinations. |

Audit `controller-context.js`, `handoff.js`, `context-access.js`, `live-evidence.js`, `delivery.js`, `worker-request-identity.js`, preflight, recovery, configuration, directory projection and actual adapter call sites. Factor genuinely shared history, attribution or coordination projections out of Controller-specific code when needed. Keep `orchestrator.js` focused on coordination. Avoid a second scheduler, generic lock manager, global memory service or duplicate provider implementation. Document typed inputs, output, failure, lifecycle and the sole state owner at each changed boundary. Use production Node 24 JavaScript ESM and strict JSDoc/checkJs.

The Host handles authority, transport, limits and correlation. Leave intent, relevance, tool choice, planning, delegation, retries of work and sufficiency to the model. No workflow detection, prompt keyword rules, semantic ranking, mandatory discovery, summaries, model-memory estimates, extra inference, context-window emulation or special cases by provider ID in application/core. Preserve native skills, files, scripts, plugins and subagents without requiring RO registration. No workspace scans, fingerprints, Git checks, automatic isolation, injected environment conventions or universal repair layer. Use portable lifecycle and path APIs. No dependence on shell utilities, signal numbers, procfs or a particular filesystem for new behavior.

No migration project or parallel legacy mode. Define each intentional contract change, update affected fixtures and examples, reject incompatible inputs explicitly and preserve existing data. An optional field absent from an otherwise valid old record means unknown or absent according to its contract. Never invent delivery, grants or successful continuation from absence. Publish decisions and consequences with implementation.

## C36.0 — Establish the baseline

At the fixed baseline reproduce observable defects with focused failing tests. Characterize existing intentional behavior and proposals separately. Record fixture inputs, limits, versions, commands, actual receiving boundary, expected and actual bytes, result and provenance. Run the same case against the candidate. Keep a negative control where a suspected optimization cannot safely apply.

| Leads from prior discussion | Reproduction target |
|---|---|
| F36-01 / 02 | C35 native trace reported 1,045,808 history bytes, 354 omitted updates and no coverage warning to the next Controller. Reconstruct the capped stream and inspect the next actual prompt. |
| F36-03 / 04 / 05 | At 400 attempts inspect 68,960 bytes of operation state, a packed 66,726-byte handoff against 65,536, and a selected user message taking handoff to 70,169 bytes. |
| F36-06 / 07 / 08 | Check original duplicated as objective and history, 72 KiB delivered for 16 KiB of Worker reports, and 6,647 added bytes per synthetic catalog presentation. |
| F36-09 / 10 / 11 | Prove dispatch outside role profiles with a counting provider, measure 3,021 common instruction bytes, trace native session creation on successive calls. |
| F36-12 | Prior missing-intent recovery reportedly cost two extra calls and about 221 seconds. Measure valid completion, retries and time with controlled and real providers separately. |

These observations are leads from specific runs. Reproduction failures require explanation. Map C28–C35 invariants and deliberate presentation changes, especially A123, A176 and A261, before adjusting old tests. Preserve literal provenance, required new input, explicit retrieval and cancellation. Add RED/GREEN coverage at the real consumer, including error paths and negative authority checks.

## C36.1 — Observation coverage and bounded retention

Separate provider output, RO capture, persistence, authorized discovery, selection and final presentation. RO can attest only to observed traffic. A provider may omit data. Once the only copy of an earlier result is gone, metadata cannot reconstruct it. Keep native execution and the user's live stream independent of RO historical capture.

1. Trace ACP updates through history arrays, provider reports, tool state, live evidence, publication, durable observation registration and subsequent listing/fetch. Measure retained references across all copies. Keep independent result, permission, cancellation, accounting and correlation channels operable past saturation.
2. Within the existing per-Invocation capture boundary, prefer a bounded metadata index plus FIFO retention of recent eligible native tool payloads. Keep identity, provenance, order, known kind/status, correlation and availability when supplied. Budget metadata, payloads and bookkeeping explicitly in bytes and count. Bound keys, fragments and cursors. Summarize overflow with honest scoped counts or unknown coverage. Do not retain an unbounded tombstone list or increase the cap silently.
3. Admit a payload only if it can fit after eligible eviction. Remove oldest evictable payloads first without interpreting content or refreshing age on reads. A single impossible item must not empty the window. Keep its bounded descriptor when possible. Distinguish never captured, partially captured, evicted, stored, unavailable and unknown from a presentation excerpt or a delivery omission. Preserve stable refs and pagination positions. No array renumbering, alias reuse, silent stale reads or payload synthesis.
4. Limit eviction to transient uncommitted capture. Respect immutable registrations, in-flight reads and publication acknowledgements. Test the same ref before and after a Finding cites it, including concurrent publication, failure and retry. A support link cannot pin arbitrary bytes forever or silently change the value for an accepted ref. Use existing immutable storage where already required. If no eligible space remains, report loss. Release references on eviction, cancellation, disconnect and completion.
5. Present compact coverage to the next Controller and authorized Workers, including live/historical lists, fetch and pages. Never leak counts, identifiers or provenance outside scope. Keep totals for updates, distinct calls and final outcomes separate. Preserve legitimate A/B/A updates, identical calls, partial patches, fragmented text and repeated IDs in different streams. Suppress only proven duplicate transport events.
6. Compare equal-budget prefix capture, prefix plus metadata, metadata only, hybrid FIFO and oversized-item handling. At 1 MiB test just under, exact and over, 160 × 16 KiB, long mixed streams, one oversized item and index exhaustion. Measure exact old/recent answers, usable references, failed reads, RAM including retained buffers, CPU, disk, writes, cleanup and latency. Investigate existing Artifact Store limits, typed authorization, live value requirements, retention, partial writes and recovery. No blanket spill, hidden transcript or automatic tool re-execution. Report whether metadata alone actually answers content-dependent questions.

## C36.2 — Explicit Worker eligibility

Treat registered role `preferredProfiles` as the allowed set for RO Worker assignments. A missing role, no allowed profiles, missing profile, disallowed pair or removed registration cannot dispatch. Absent or empty `preferredProfiles` grants no delegation for that role. Order implies no priority. A profile may appear in several roles. No roles still permits a direct answer. Align configuration decoder, JSON Schema, public examples and breaking-change notes. Do not infer a role, grant every profile, silently substitute, or apply this restriction to the Controller or native delegation.

Use one technical predicate for directory projection, advisory preflight, admission, retry, recovery and authoritative dispatch against current configuration. Keep a recognizable invalid Worker request representable through decoding. Isolate refusal by action ID with reason and known effect. Preserve valid siblings, existing dependency rules, aliases, cancellation, wait resolution, idempotency and accounting. Test mixed valid, ineligible, unavailable and failed Workers with dependants. A malformed envelope or ambiguous graph retains its own structural error. The Controller sees unfulfilled assignments and decides whether to reassign or accept the result.

## C36.3 — On-demand Catalog

Start with variant A. When Controller discovery is actually usable, show a concise purpose, permitted counts for profiles, roles, skills and tools, delegation benefits and cost, native independence and how to query. Avoid sending the full catalog every turn. Measure discoverability, correct first choices and round trips. Registration provides no guarantee of successful execution.

Implement one read-only `catalog_list` over existing Catalog list/resolve contracts. Accept multiple categories and multiple typed IDs together, summary/full detail, bounded pages and deterministic continuation. Define order, duplicates, same ID across kinds, unknown/denied entries, stale cursors and an entry larger than a page. Project usable role/profile pairs and permitted model-facing details only. Strip commands, secrets, private settings and unauthorized resources. Listing cannot execute tools, load skill bodies or change authority.

With no usable bridge, include a compact actionable directory with valid pairs and available identifiers in the first prompt. Preserve direct delegation without a compulsory lookup turn. Where even this exceeds budget, expose omissions and allow bounded explicit selection via the next-context path. Test absent, failed and newly negotiated MCP, empty, small and large catalogs. A configured bridge alone cannot justify omitting necessary details.

## C36.4 — Scoped Worker context and strict handoff

`contextRefs` selects inline candidates and permits retrieval. Optional `accessibleRefs` adds retrieval-only access. Resolve action evidence aliases for both arrays before admission and identity calculation. Preserve canonical scoped identities. The union plus the Worker's own acknowledged publications under existing rules defines access. Validate aliases, provenance and post-await authority. Apply the same scope to list, fetch, preview, filter, pagination, counts, support links, artifacts and coverage. Reuse `context_list`, `context_fetch`, `context_fetch_many` and range reads. Check positional refs, `relatedTo`, `recordKind` and cross-Operation access explicitly. A ref embedded in another value confers no authority. Missing retrieval cannot expand inline delivery or access. Expose actual limitations before delegation.

Enforce `Buffer.byteLength(JSON.stringify(invocation.context), 'utf8') <= handoffMaxBytes` at dispatch. Include envelopes, escaping, separators, selected original messages, technical state, coverage, scope information and omission notices. Keep grants in authorized state independent of projection. Bound intermediate allocation and history traversal. Replace growing attempt arrays with bounded facts and counts while retaining relevant uncertainty, failures and current constraints. Distinguish this budget from complete wire bytes and independent output limits.

If required minimum data cannot fit, return a precise per-action failure before dispatch. Preserve access to omitted permitted originals where available. Include effective selection, access, order where meaningful and canonical identity in duplicate/retry comparisons. Test missing vs empty, overlapping refs, changed grants, alias collisions, Unicode, escaped data, very long IDs, exact fit ±1 byte, and 0, 10, 100, 300, 380, 381, 400, 1,000 and 10,000 attempts. Verify output and peak work separately.

## C36.5 — Incremental Worker results

Use immutable journal positions, existing attempt outcomes and the delivery boundary. For each newly available Worker outcome present identity, status, effect certainty, address and the report when it fits to the next eligible Controller. Keep failures and non-delivery visible. Distinguish a descriptor, partial body, complete body and explicit selection. Measure what survived final packing at the adapter. A proposed bundle, reservation, model cursor, accepted Decision or successful session resume alone proves no delivery.

Keep a bounded representation of the last confirmed delivery and gaps. Prove that a later position cannot hide an earlier omission, that partial delivery remains discoverable and that a late commit after the snapshot remains new. Prefer reconstructible facts to an ever-growing per-ref delivery ledger. Use WorkMap and explicit history for older bodies. No automatic full re-send after normal delivery, restart or session loss. Preserve existing recovery of invalid proposals and uncertain sends. Exercise four or more Controller calls, two or more Workers, out-of-order results, exhausted budgets, no MCP and explicit rereads. Report unique and repeated body bytes separately.

## C36.6 — User input, retrieval and independent next-turn control

**First delivery.** For each accepted user message deliver the full required content once, on its first normal Controller transmission. Retain the immutable original and expose initial/latest refs, chronology and counts. Keep distinct equal-text messages. Reconcile `Invocation.objective`, literal history, ordered blocks and adapter text by trusted identity. Preserve request identity, constraints, attachment order, origin, selected agent skills, consent and unsupported-content diagnostics. Do not truncate mandatory text into optional history or bypass hard transport limits. A hard failure is explicit.

Separate acceptance, reservation, packing, attempted send, confirmed transmission and terminal outcome. Keep primary delivery pending on proven `not_sent`. A possibly sent prompt with no acknowledgement remains uncertain under existing recovery. No exactly-once claim about the provider. Neither restart, correction, compaction, provider/model change nor lost session automatically resends old user bodies. Give a fresh Controller enough technical direction and reachable references to ask for them.

**Selection.** Add `recordKind: "user"` to the existing historical query, intersected with existing filters, cursor identity and Worker access. Include original accepted messages only. Exclude attachment and skill descriptors, technical derivatives and model-authored copies. Preserve `source: "user"` semantics. Keep live tool discovery separate. An explicit authorized `nextController.contextRequest.refs` request wins over exclusions such as previously delivered literal refs. Deduplicate within that transmission only. Preserve existing native attachment selection rules.

**Large original experiment.** Select a 70,000-byte original with `fetchMaxBytes` 65,536 and `controllerMaxBytes` 262,144, independently of the executor's own config. Compare existing byte-offset fetch against direct bounded materialization from the accepted source for one explicit next-turn request. If the packed original fits, deliver it in one selected turn without an extra model round trip. Keep individual fetch and total delivery limits. If it cannot fit, provide honest byte coverage and a usable continuation, including without MCP. Verify exact reconstruction for UTF-8 boundaries and escapes, stale offsets, multiple refs, unavailable attachments and interruption. Avoid reading arbitrary full artifacts, an additional journal traversal per ref or a cycle that returns only the same directory entry.

**Three decisions.** Keep the next invocation trigger, the requested context and reasoning level independent. Extend existing `nextController` consistently in decoder, preflight, MCP schema, fallback, instructions, journal, recovery and dispatch. Permit `waitPolicy` with `nextController.contextRequest` and optional `reasoningLevel` without `continue`. Apply the selection on the next eligible turn after the wait resolves. Preserve independent `continue: true` with either or both options. Keep wait plus immediate continue invalid. Selection or effort alone creates no trigger. Preserve terminal/clarification exclusions, valid action-based triggers, unsupported effort feedback and defaults. Test each dimension alone and combined, consumed once for its intended attempt across duplicate Decisions, restart, cancellation and changed authority. A request cannot grant access or schedule a hidden invocation.

## C36.7 — Shared capability instructions

Build small shared semantic fragments beside current model-facing descriptions. Compose the prompt, MCP descriptions and read-only `ro_help` from the same authoritative contract and actual capability projection. Distinguish role, current transport, permissions, scope and limits. Support several topics together, bounded output, paging, unknown topics and collisions. Cover completion, history, Findings, live evidence, original input, Worker selection, effort, context and catalog where available. Explain practical use concisely. Keep mandatory completion and essential fallback syntax self-contained without help.

No task advice, new permissions, raw config, implicit publication, tool dispatch or new RO knowledge record for a pure help read. Preserve actual provider observations and diagnostics under the existing correlation contract. Do not hide lookalike tools or resolve C35 mirror ambiguity by name.

## C36.8 — Establish native capabilities before relying on them

Inspect the pinned ACP SDK (baseline 2.12.1), protocol version, negotiated flags and actual adapter behavior. Distinguish standard, unstable, unavailable and provider-specific support. Record a table by tested provider/version for new, resume, load, close, cancel, configuration/mode/model updates, MCP rebinding and compaction. Check whether a session survives process termination and what close actually destroys. Exercise Codex ACP and OpenCode independently where authorized, alongside generic SDK peers and a fresh-only provider. Keep names confined to evidence, tests and adapters.

Use two prompts and a new process with a changed bridge. Compare direct provider and RO traces for text, ordered attachments, permissions, native/project skills, RO tool discovery and invocation, cancellation, replay timing, late events and settings. Test unknown/missing session, unsupported method, refusal, auth failure and disconnect. Distinguish advertised support, observed behavior and assumptions. Record the chosen minimal port delta, alternatives and unsupported cases before enabling reuse. Do not assume the provider has preserved model context merely because it accepted a session ID.

## C36.9 — Native Controller continuation

1. **Binding.** Retain one current opaque Controller binding per Operation under existing writer/CAS ownership. Bind to the trusted provider/session scope and generation with enough technical compatibility evidence for restart. No tokens, runtime endpoints, workspace fingerprints, second transcript or cross-Operation reuse. Workers remain independent. Switching away and back cannot resurrect an obsolete branch. Late completion updates only its originating attempt.
2. **Lifecycle.** Preserve a separate process per Invocation. Trace Decision receipt through actual prompt completion, cancellation, detachment and cleanup. Prefer awaiting the existing owner completion promise with cancellation and deadline. Add a narrow session-specific guard only if a proven race remains. Never acquire a second active owner of an undetached session. No global lock or indefinite wait. Local process exit alone cannot establish remote quiescence. Respect provider busy responses and expose uncertainty if release cannot be established. Keep other Operations and unrelated Workers runnable.
3. **Negotiation.** Prefer supported `session/resume`, then safe `session/load` with isolated replay, then `session/new` when applicable. Distinguish unsupported, missing, incompatible, rejected, unauthorized, transport failure and ambiguous execution. No blind chain of fallback calls. A definitive pre-send failure can permit a fresh session under current authority. Never silently change selected model, permissions or provider. A timeout or error after possible dispatch does not prove non-execution. No automatic replay.
4. **Preparation.** Establish one immutable dispatch snapshot. Supply a minimal provider-neutral one-shot preparation function or equivalent negotiated phase. The adapter reports actual technical capabilities and continuation result. Application chooses the projection from that same snapshot. Recheck authority, cancellation and deadline after awaits and before send, including a failed preparation. Do not hold the coordinator queue during provider I/O, pack two full prompts, mix journal revisions or let the adapter select task knowledge. Preserve CLI and non-negotiating ports.
5. **Isolation.** Separate historical traffic from current live events at the protocol boundary. No new Observations, Findings, live evidence, tool effects, Decisions, grants, permissions, user-visible progress, compaction or final answer from replay. If separation cannot be established, disable that continuation path. Preserve real new events with identical content. Namespace native session, attempt, request, tool and permission IDs so reused IDs cannot join unrelated histories or grant access.
6. **Rebinding.** Re-establish current model, approval mode, effort and other explicit options via supported contracts. Invalidate old bridge access and pending permissions. Verify actual current tool discovery separately from a successful call, including cached descriptors, pagination, stale credentials and changed capabilities. Respect native permissions. Never inject test calls into ordinary execution. Preserve a correct no-bridge path and report genuine required-capability failures.

## C36.10 — Incremental context and compaction

| Category | Fresh or continued session |
|---|---|
| Always current | Invocation identity, response contract, authority, effective capabilities, pending actions, new technical events, known gaps and bounded uncertainty |
| Newly due | First user delivery, new Worker outcomes and new Findings under their respective budgets |
| Historical | Original refs and counts, status and WorkMap, bounded earlier Decisions and Findings where applicable, explicit selected records and retrieval routes |

Use concise self-describing fields. Reuse snapshot indexes and existing coverage. Measure added bytes and traversals. Fresh execution needs a usable contract after total context loss. Incremental omission requires a category-specific technical fact. No universal cursor asserting the model has read everything. No prompt text claiming the provider remembers specific facts.

Where the negotiated protocol supports it, normalize native compaction notifications, including start, patches, omitted fields, explicit clears, ordered chunks, replacement, completion, missing summary, unknown events and interruption according to the actual SDK. Preserve native summaries as attributed provider data. No RO-generated substitute, forced reset, automatic transcript injection or compaction simulation in production. Test replay and a single outer ACP session multiplexing several independent native sessions. Keep lifecycle, IDs, accounting and capability routing separate, including concurrent Workers. Never label Worker compaction as a reset of the Controller or whole external chat. Preserve supported native behavior when RO cannot project an event. No capability or notification is required for basic correctness.

## C36.11 — Instruction efficiency

Audit the actual model-visible prompt, schema, MCP pages, fallback and adapter wrapping. Compare A current full, B proven duplicate removal, C full first then short plus help, D minimal self-contained completion plus optional help. Test unavailable or truncated descriptions, tool collisions, new and continued sessions, lost context, small models and invalid intent recovery. Measure bytes, valid first Decision, correction cost, tool selection, usable Findings, missed capabilities, task quality and total inference. Keep only changes with evidence of benefit and preserved correctness. Retain the fuller form if evidence is inconclusive.

## C36.12 — Integrated adversarial verification

Cover each case below with a deterministic test or a documented reason for the missing boundary. Use real SDK traffic for temporal claims, actual serialized dispatch for byte claims, and positive and negative controls for every scope check. Include normal completion and failures immediately before and after each durable or external boundary.

| Cases in order | Faults and observations |
|---|---|
| E01–04 | Resume after compaction, partial history, smaller window, different capabilities. Check current contracts and explicit retrieval without memory claims. |
| E05–08 | Rejected proposal, ambiguous send, Worker after snapshot, partially packed delivery. Preserve correction, uncertainty and undisclosed results. |
| E09–12 | Lost instructions, Stop followed by input, configuration change, changed user goal. Preserve original access, withdrawal and current grants without classifying intent. |
| E13–16 | Deleted session, crashed process, disconnect in resume, Stop during restore. Check safe fallback boundaries, cleanup and absence of duplicate sends. |
| E17–20 | Model change after Stop, bridge loss, repeated request ID, late previous outcome. Verify exact current selection and original attribution. |
| E21–24 | Decision replay, missing artifact, long Operation, concurrent chats. Check zero duplicate effects, explicit absence, bounded state and isolation. |
| E25–28 | Changed role set, reused tool ID, compaction without summary, unsupported compaction. Recheck authority, correlation and ordinary behavior. |
| E29–32 | Oversized original, explicit no-MCP reread, selected user handoff overflow, provider switch and return. Verify first delivery, bounded progress and no obsolete binding. |

Retain C28 history/WorkMap, C30 persistence, C31 direct execution, C32 discoverability, C33 consistency, C34 publication and C35 correlation, cancellation, redelivery and recovery guarantees. Explain each superseded expectation with its successor test. No weakened assertions, blanket skips or changes to unrelated local tools.

## C36.13 — Measurement, documentation and completion

Compare matched A baseline, B optimized fresh, C continued with full presentation, D continued incremental and E direct native provider where comparable. Keep experimental variants in engineering harnesses. Use identical input, model, effort, permissions, data, tool availability and documented provider state. Alternate order (e.g. ABBA), separate warm and cold samples, report repetitions and variability. Exercise 1, 10, 25, 50 and 100 turns, several Invocations per request, 0, 1, 5, 10 and 25 Worker reports, long reports, empty roles, small and large catalogs, with and without MCP. Include >1 MiB capture, many unknown effects, repeated Stop, session loss, model switch, replay, compaction, parallel Workers, concurrent Operations and a short follow-up to a long plan. Include one trivial direct request. Separate synthetic scale from authorized native runs.

Measure prompt and actual wire bytes by category, provider-reported input/output/cache usage where available, calls including corrections and retrieval, useful answers requiring exact originals, first valid completion, extra reading, time to first useful output and total latency. Report CPU, RSS, heap, external buffers, persisted bytes, I/O, journal scans, serialization, open handles and cleanup. Unknown metrics remain unknown. Assess quality with explicit task-specific expected results and missed constraints. A smaller prompt alone cannot establish an improvement. Explain trade-offs and remove unsupported optimizations.

- Run focused RED/GREEN, then the pinned Node 24 devShell and locked install from CI. Run `npm run check`, `npm test`, `node --test tests/pty/cli.test.js` on Linux, `npm run check:package`, `npm run check:removal`, `nix flake check --no-update-lock-file --print-build-logs` and existing installation and NixOS evaluation checks. Preserve lock integrity. Extend the existing resource and comparative workflows with reproducible C36 probes where appropriate.
- Update applicable subject contracts, schemas, examples, architecture decisions, changelog, matrix, status and native evidence in English with each behavioral change. Keep raw experiments outside permanent docs. Record checkpoint SHAs, commands, exits, test counts, failures and limitations. Verify all five push workflows on the exact final implementation SHA, including any follow-up edits. Report that SHA and run links externally to avoid a self-referential commit.
- Account for A285–A356 and N36-01–21 separately. Mark unsupported or unexecuted native scenarios UNVERIFIED with reasons. Report implemented, regression-verified and native-verified scope separately, remaining risks and delegation outcomes. Never promote engineering evidence to native acceptance. No PR, merge or release.
