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

Session load recovers accepted turns and durable operation facts; transient activity is not invented. Existing explicit operation selection/continuation metadata requires a client that supports it. A native provider session is not the same thing as an RO durable operation. Restart the RO ACP process after configuration or version changes; use the same Store to access its saved sessions.

## Configure ACP providers

Set a provider with adapter acp and a real stdio launch command in [configuration](CONFIGURATION.md). Provider settings and permissions remain native. Feature bindings must reference real native options. A static diagnosis cannot negotiate them.

See [provider contracts](PROVIDERS_AND_CONFIGURATION.md), [architecture](ARCHITECTURE.md) and [public contracts](CONTRACTS.md) for precise correlation, negotiation, resource, transport and recovery behavior. Actual SDK and subprocess fixtures are engineering evidence; real Zed, model quality and native integration remain separately UNVERIFIED until observed.
