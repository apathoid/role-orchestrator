<a name="продукт-и-функциональные-требования"></a>
# Product and functional requirements

<a name="назначение"></a>
## Purpose

Role Orchestrator gives the user one task and execution history while working with multiple available models/agents. Multiple executors may provide specialization, independent opinions, division of workload and a choice of suitable tools and cost. Executor count is not itself a quality metric.

An ordinary coding agent remains the owner of its tools. The Orchestrator adds inter-invocation coordination, model-selected executors, delivery of bounded relevant context, resource management, observability and progress persistence. It requires no provider-specific subagents.

The target user experience is interaction with models as close as possible to direct use of the selected native provider: free-form input, attachments, links and context actions available in the client, native settings and interactions. Role Orchestrator should be as unobtrusive as possible where orchestration is unnecessary and useful where it is needed. This is a product development principle, not a claim that the current version fully supports all such capabilities. Implementation boundaries are defined in [architecture](ARCHITECTURE.md#ownership-principles-and-provider-first); actual readiness is established by existing checks and STATUS.

<a name="термины"></a>
## Terms

| Term | Meaning |
|---|---|
| Host | Application that receives the request and makes infrastructure decisions |
| Controller | Model selecting subsequent actions and evaluating results; Router/Planner may be responsibilities of this same invocation |
| Provider | External executor/model service; the adapter translates its protocol into the core contract |
| Profile | Named assignment of provider + model + invocation parameters |
| Role | Instructions about the executor's objective/responsibilities; neither authority nor a stage |
| Tool | Capability to perform a specific operation, usually provider-owned |
| Skill | Contextual instructions for a selected task, without independent execution or granting authority |
| Plugin | Explicitly connected trusted code registering a supported extension type |
| Operation | One user task including continuation, results and resources |
| Attempt | One dispatch to a provider with a unique identity and observable outcome |
| Workspace context | Specified environment/working directory; not a file snapshot or VCS identity |
| Observation / finding | Received message or observation / model conclusion with grounds |

<a name="обязательные-требования"></a>
## Mandatory requirements

| ID | Observable behavior |
|---|---|
| R01 | Accept a request with text, attachments/links and workspace when needed; support tasks without files |
| R02 | Controller can provide a direct answer without mandatory Explorer/Planner/Reviewer invocations |
| R03 | Controller chooses roles, profiles, tools, sequencing, parallelism and replanning |
| R04 | Delegation conveys objective, criteria, constraints and context; result returns to the parent operation |
| R05 | Action dependencies are respected; duplicate messages do not cause repeated dispatch |
| R06 | As results arrive, actions can be added, unstarted actions cancelled and future assignments changed |
| R07 | Selected executor tools are available according to user/provider settings; no automatic role-based sandbox |
| R08 | User/provider permissions are preserved; model, skill and project config cannot extend them |
| R09 | Workspace changes by themselves do not cause stopping, re-review, loss of findings or progress reset |
| R10 | Core starts and recovers without Git or a repository; executor performs VCS discovery |
| R11 | Context retains observations, model conclusions, uncertainties and results with provenance |
| R12 | Model may reuse/challenge a finding, request new data or report a partial result |
| R13 | Host does not assign semantic PASS based on exit 0, agent count or filled fields |
| R14 | Cancellation stops new dispatches, is delivered to active executors and preserves known/unknown outcomes |
| R15 | Restart recovers context and usage; unknown effects are not replayed automatically |
| R16 | Limits account for the entire operation, including child and failed invocations; unavailable metrics are marked unknown |
| R17 | Configuration is validated before use; profiles/roles do not embed provider names in core logic |
| R18 | Generic ACP and CLI/headless adapters implement one port; at least two different real executors establish portability |
| R19 | External ACP Host supports client-agreed sessions, prompt, progress, permission and cancel; CLI provides the same product semantics |
| R20 | Skills, provider plugins and tool extensions are connected explicitly and cannot register bypasses of core invariants |
| R21 | Diagnostics explain each dispatch, wait, rejection, cancellation and recovery with concrete IDs and reasons |
| R22 | Diagnostic sink loss does not break execution; loss of required durable commit is not presented as confirmed dispatch/result |
| R23 | Process/session resources have an owner and cleanup; late events are retained without restarting cancelled work |
| R24 | SDK/protocol errors, permission denial, tool failure, model assessment and unknown outcome are distinguishable |
| R25 | Installed product, public APIs and usage documentation are independent of test tooling, coding instructions and original checkout; source Git may contain them without runtime dependence |
| R26 | Behavior is preserved across multiple operations; a local problem in one does not block independent tasks |
| R27 | User sees profile, meaningful progress, limitations and grounds for conclusions; user acceptance is distinct from model assessment |
| R28 | A user's clarification answer continues the same operation with retained usage; a new task has a new ID |
| R29 | Production source is JavaScript ESM; JSDoc/checkJs protect contracts without mandatory application transpilation |
| R30 | Repository provides a Nix flake; the product installs and runs through packages/apps on Nix/NixOS without development or writes to the Nix store |
| R31 | GitHub CI verifies currently available properties; implemented behavior requires regression and Nix package checks; unexecuted native checks are not PASS |

<a name="адаптивный-reasoning-effort-реализовано-native-приёмка-ещё-не-завершена"></a>
### Adaptive reasoning effort (implemented; native acceptance remains open)

| ID | Observable behavior |
|---|---|
| R32 | Controller selects a profile and allowed reasoning level for each new specialist invocation; trusted mapping unifies provider names for levels, native/absent field preserves previous config v1 behavior |
| R33 | Controller selects its own next-turn effort and may explicitly continue without delegation/external event; unsupported self-selection is shown to the user, and setting confirmation is not a gate |

Exact contract: [reasoning effort](REASONING_EFFORT.md). R32–R33 are implemented and covered by automated C11R tests; actual Codex CLI/ACP/Zed and application of the setting by specific models remain UNVERIFIED pending native acceptance.

<a name="качество-и-исключения"></a>
## Quality and exclusions

Core MUST be testable without an external model, network, project files or installed VCS. This is a testability requirement, not an imitation of LLM reasoning ability. Production transport MUST NOT replace unknown outcomes with synthetic success.

The product excludes its own execution isolation, guaranteed protection against arbitrary code of the same user, source file locking/CAS, a Git consistency manager, automatic project rollback, universal shell-command danger analysis, global finding freshness, compulsory multiple agents and migration of previous systems.

Context volume, concurrency, timeout and cost parameters are configurable according to actual resources. Stage count and the need for review are not constrained by an arbitrary architectural quota. If the user requires a particular check, lack of its confirmation is reflected in the requirement assessment; the Host does not invent a mandatory route to obtain it.

R25 requires independence of the **installed product** from the test harness, scripts, internal instructions and original Git checkout. Tests and maintenance tooling remain in the source repository and mandatory CI. Actual A scenarios, execution results and M01–M04 are tracked in the sole acceptance matrix; readiness does not follow from the number of passing unit tests.
