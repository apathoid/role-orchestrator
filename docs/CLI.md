# CLI

Run `role-orchestrator --help` for the installed command grammar and `role-orchestrator acp --help` for the ACP host options. Examples use your trusted configuration and authorized workspace.

## Start and continue work

```sh
role-orchestrator run --config /path/to/config.json --cwd /path/to/workspace "Review the changes"
role-orchestrator run --presentation detailed --format json "Review the changes"
role-orchestrator resume OPERATION_ID
role-orchestrator resume OPERATION_ID "Investigate the remaining issue"
```

Each new run starts independently, even while ACP/CLI runtimes use the same Store. Repeating an initial request ID addresses the original accepted work, not a new task; an incomplete address or incompatible live owner is rejected rather than replayed. A continuation ID belongs to its Operation. Exact redelivery and returning a stored terminal result are read-only, including artifacts and temporary cleanup. Plain resume is technical recovery, not a new user turn. Explicit continuation may carry new accepted settings; a question response can identify its question with `--question ID`. Use the same State Store. Historical-layout operations can be inspected but cannot be resumed or continued. The Controller determines whether work requires delegation or additional context.

Run and explicit continuation support logical profile/settings selection: `--profile ID`, `--reasoning-effort ID`, `--collaboration-mode ID`, `--approval-mode ID`, `--agent-skill NAME_OR_ABSOLUTE_PATH`, and repeatable `--attachment PATH`. The latter passes a file URI, not a copied/read file; native support is provider-dependent. Registered `--skill ID` (run only) and Agent Skill shortcuts are distinct. See [configuration](CONFIGURATION.md).

```sh
role-orchestrator settings --config /path/to/config.json --format json
role-orchestrator skills --format json
role-orchestrator run --profile primary --reasoning-effort high --agent-skill changed --attachment ./notes.md "Review the changes"
```

The last example assumes those logical IDs and skill are actually available.

## Interaction and presentation

Presentation modes compact, detailed and debug only change rendering. Interactive text TTY uses compact by default; non-TTY/headless does not add a stream by default. Activity and technical messages use stderr, stdout preserves the selected final text/JSON. With multiple pending permission/form requests, reply using `#REQUEST_ID OPTION_ID` or `#REQUEST_ID {"field":"value"}`. One pending request may be answered without a label. Native forms support decline/cancel; unsupported complex forms, URL/auth or missing TTY are reported as unavailable. EOF does not grant permission. Ctrl-C cancels foreground work under the existing cancellation contract.

An attached CLI input peer answers only its own pending requests; disconnect does not cancel independent operations. A lost reply is not automatically replayed.

### Operation ID and scripted use

Use the full Operation ID for administrative commands. With active presentation, the acceptance header is best-effort stderr: compact and detailed show the first eight characters for display only; debug shows the full ID. When presentation is inactive, no acceptance header is emitted. A short display prefix is not resolved to the full ID by the Store or administrative API.

```sh
role-orchestrator run --presentation debug "Review the changes"
role-orchestrator run --presentation debug --format json "Review the changes" > result.json
```

Controller progress uses the same live start fact as ACP. A CLI backed by ACP can show `started · new native session` or `started · resumed native session`. A direct Codex CLI Controller reports a plain start after its child process spawns and before live child output. A failed spawn produces no start. A provider port without an explicit start can report it with the first accepted live activity or before a confirmed successful quiet reply. Acquiring the start callback alone does not suppress these signals. Progress uses stderr when enabled, and structured result output remains on stdout.

With the second command, progress (including the full ID in the debug acceptance header) goes to stderr; when the command returns an Operation view, stdout contains JSON with the full top-level `operationId`. This includes a returned waiting state, not only a completed assessment. A command that fails before returning an Operation view need not produce that JSON. For scripts, parse `operationId` from the structured result, for example `jq -r '.operationId' result.json` if jq is installed; do not treat the best-effort human header as a guaranteed machine event.

## Manage a durable operation

```sh
role-orchestrator inspect OPERATION_ID --format json
role-orchestrator cancel OPERATION_ID
role-orchestrator trace OPERATION_ID
role-orchestrator export-diagnostics OPERATION_ID --output trace.json
```

Select `--config FILE` or `--state-dir DIR` as appropriate. Administrative commands with an explicit State Store can access historical work without valid current config. If no live control endpoint is accessible, inspect/trace/export can read a stored snapshot without taking a writer lock; it may not be the latest revision. Offline cancellation has separate ownership checks. Foreground Ctrl-C only addresses its running accepted request; a stale control descriptor or reconnect after ownership change is rejected. Inspect saved state instead of replaying an uncertain request. Do not blindly replay work with unknown external effects.

Trace/export applies base redaction and accessible known current secret values, reports redaction coverage and cannot detect arbitrary secrets in every body. Inspect the exported data before sharing. See [diagnostics](DIAGNOSTICS.md).

## Programmatic interface

Use `openOrchestrator({ configuration, stateDirectory })` with trusted configuration, submit using its issued configurationRef, and await completion for the result. Close the instance when finished. See [public contracts](CONTRACTS.md); the JavaScript API does not require the terminal presentation layer.
