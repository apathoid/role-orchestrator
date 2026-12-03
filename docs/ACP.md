# ACP integration

Role Orchestrator can act as an external ACP stdio agent for a client and as a client of a configured Generic ACP provider. These are separate boundaries. ACP support does not require every provider to implement every capability.

## Configure an ACP client

Use the installed executable as a custom stdio agent:

```sh
role-orchestrator acp --config /path/to/config.json
```

In a graphical client such as Zed, configure the executable and arguments separately: command `role-orchestrator` (or its absolute installed path), args `["acp","--config","/path/to/config.json"]`. Use the client's actual custom-agent configuration interface. If the client environment has a different PATH, use an absolute path. Set provider authentication in the appropriate trusted environment.

```sh
role-orchestrator acp --config /path/to/config.json --presentation detailed
role-orchestrator acp --config /path/to/config.json --progress-display notices
```

The default progress mode is inline; notices is an explicit capability-gated alternative, not a guarantee of any particular client's widget or grouping. stdout is reserved for protocol frames. Client tools and extensions can be explicitly enabled with the existing relay options where supported (see `acp --help`); they are not inferred or emulated.

## Native capabilities and continuity

The bridge preserves supported standard native thinking, tool updates, Controller plan, permission/elicitation and final or clarification messages. It does not synthesize native thinking or tool calls. Standard configuration options and skill commands can be exposed at new/load; available logical settings depend on the selected profile. Known slash shortcuts retain provenance; unknown slash text remains ordinary prompt text. Ordered text/image/audio/resource/link input and history projection are subject to existing input and native capability contracts.

Independent ACP processes/chats may share the same config and Store and execute concurrently. Each session has its own journal and selected Controller settings; concurrent writable load of the same session is rejected. Session ownership is connection-scoped and released on actual ACP disconnect after pending journal writes/turns settle; no tab-close heuristic. A pending initial turn has an explicit null target and resolves its initial binding only in that session's namespace; a continuation has its explicit Operation target. Pending turn publication must be confirmed before initial dispatch, including retries after journal I/O failure; the original fingerprint, target, settings and question correlation remain intact. A pending turn records questionId (string for a particular question, null for known absence). Retry never substitutes a newer question; the Coordinator validates the original correlation. An older unresolved continuation lacking this field requires a new user request, while accepted historical turns still replay from their existing response boundary. Load restores provable accepted membership and never dispatches missing work. An unavailable bound initial snapshot can refuse session.load; no partial-recovery guess or automatic re-execution. A confirmed journal update becomes the in-memory session before replay; if the save is uncertain, the previous object cannot be used for prompt/settings mutations or journal writes until successful reload. Its previously established native association remains available to valid background attempts while the connection and session ownership remain valid. No additional authority is granted. Changing one session does not change another or accepted invocation settings. Session load recovers accepted turns and durable operation facts; transient activity is not invented. A foreground cancel is tied to the accepted work request and cannot reacquire an Operation or cancel a later request after logical completion. Stale cancellation is a safe no-op; actual persistence failure is reported via the existing session update as unconfirmed, with possible continuing execution. A repeated explicit cancel of the same still-running owned request can confirm an already visible cancellation snapshot at the same revision and issue the stop signal. Failed reconfirmation remains unconfirmed; no automatic retry, extra cancellation event or maintenance. The notification has no fabricated response. Existing explicit operation selection/continuation metadata requires a client that supports it. A native provider session is not the same thing as an RO durable operation. New ACP processes read the current configuration; already running processes keep their loaded configuration. Use the same Store to access saved sessions. Stop old writers before upgrading. Historical session history remains readable without migration; it has no mutable configOptions. Changing settings, prompting or continuing historical-layout sessions is not supported; open a new chat for new work.

## Configure ACP providers

Set a provider with adapter acp and a real stdio launch command in [configuration](CONFIGURATION.md). Provider settings and permissions remain native. Feature bindings must reference real native options. A static diagnosis cannot negotiate them.

See [provider contracts](PROVIDERS_AND_CONFIGURATION.md), [architecture](ARCHITECTURE.md) and [public contracts](CONTRACTS.md) for precise correlation, negotiation, resource, transport and recovery behavior. Actual SDK and subprocess fixtures are engineering evidence; real Zed, model quality and native integration remain separately UNVERIFIED until observed.
