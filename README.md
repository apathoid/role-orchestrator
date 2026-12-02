# Role Orchestrator

**Use one model when it is enough. Coordinate multiple models when the task benefits from it.**

[![Static checks](https://github.com/apathoid/role-orchestrator/actions/workflows/static.yml/badge.svg)](https://github.com/apathoid/role-orchestrator/actions/workflows/static.yml)
[![Regression](https://github.com/apathoid/role-orchestrator/actions/workflows/regression.yml/badge.svg)](https://github.com/apathoid/role-orchestrator/actions/workflows/regression.yml)
[![Comparative checks](https://github.com/apathoid/role-orchestrator/actions/workflows/comparative.yml/badge.svg)](https://github.com/apathoid/role-orchestrator/actions/workflows/comparative.yml)
[![Resource checks](https://github.com/apathoid/role-orchestrator/actions/workflows/resources.yml/badge.svg)](https://github.com/apathoid/role-orchestrator/actions/workflows/resources.yml)
[![Distribution](https://github.com/apathoid/role-orchestrator/actions/workflows/distribution.yml/badge.svg)](https://github.com/apathoid/role-orchestrator/actions/workflows/distribution.yml)

Role Orchestrator (RO) is a model-first, provider-first and provider-agnostic coordination layer for AI agents. It lets a Controller solve a task directly or delegate selected work to other models while preserving the native tools and capabilities of the participating providers.

RO is designed to be unobtrusive when orchestration is unnecessary and useful when it is needed. It is not a new coding agent, a mandatory role pipeline or a sandbox.

## What it provides

- **Model-owned execution:** the Controller interprets the task, chooses its strategy, decides whether to delegate, evaluates evidence and determines when the work is complete.
- **Optional delegation:** independently configured profiles and role instructions allow specialist Workers without requiring a fixed sequence or number of agents.
- **Native interaction:** provider tools, skills, reasoning, permissions and supported client features remain available through minimal bridges.
- **Real workspaces:** work in an ordinary directory, a Git repository, another VCS or a context without files. RO does not create virtual checkouts, lock source files or require a clean Git tree.
- **Durable coordination:** operation state, correlated outcomes, explicit continuation, cancellation and recovery of RO-owned state. Unknown external effects are not blindly replayed.
- **Flexible interfaces:** CLI, programmatic JavaScript API, external ACP stdio server, Codex CLI and Generic ACP provider adapters, and Plugin API v1.

## How it works

The following is a conceptual example, not a required workflow or an exact call graph. The Controller may answer directly or use native tools without delegating.

```mermaid
flowchart TD
    U[User / CLI / ACP client] --> R[Role Orchestrator]
    R --> C[Controller]
    C --> T[Native tools and real workspace]
    C -. Optional delegation .-> W[Worker profiles]
    W --> T
    W -. Reports and evidence .-> C
    C --> R
    R --> U
```

The **model** owns interpretation, planning, tool selection and acceptance. The **Host** owns technical coordination, trusted authorization, resource accounting, correlation and its state lifecycle. The **provider** owns native execution and capabilities. See [architecture](docs/ARCHITECTURE.md) for precise boundaries, including provider-first transparency and the absence of Host isolation.

Use RO for repository investigation, implementation and independent review, or any task where a model may benefit from additional specialists. Delegation and evidence retrieval are choices, not compulsory stages. Quality, latency and cost depend on the task, selected models and native capabilities; RO does not guarantee improvement in each case.

## Get started

RO is written in JavaScript ESM and requires Node.js 24. A pinned Nix flake provides a package, apps and a development shell. From a trusted checkout:

```sh
nix run .#role-orchestrator -- --help
nix profile add .#role-orchestrator
role-orchestrator diagnose --config /path/to/config.json
role-orchestrator run --config /path/to/config.json "Explain this project"
```

Configure an available provider and model first. Provider authentication, tools and permissions remain provider-owned. The static diagnosis does not invoke a model or prove native compatibility.

- [Installation and first run](docs/GETTING_STARTED.md)
- [Configuration and profiles](docs/CONFIGURATION.md)
- [CLI usage and operation management](docs/CLI.md)
- [ACP clients and provider agents](docs/ACP.md)
- [All documentation](docs/README.md)

## Project maturity

The Controller, Workers, durable state, CLI, external ACP host, provider adapters and plugin contracts are implemented. The [capability overview](docs/CAPABILITIES.md) distinguishes engineering and actual SDK fixtures from native verification. Real model/provider quality, graphical client behavior and operation on a real NixOS host have separate acceptance obligations; they must not be inferred from green CI.

See [current engineering status](https://github.com/apathoid/role-orchestrator/blob/master/docs/roadmap/STATUS.md) and [GitHub Actions](https://github.com/apathoid/role-orchestrator/actions) for exact revisions and observed checks. This is a development package, not a signed production release.

## Contributing and license

Read [contribution guidance](https://github.com/apathoid/role-orchestrator/blob/master/CONTRIBUTING.md) and the [architectural contract for development agents](https://github.com/apathoid/role-orchestrator/blob/master/AGENTS.md) before substantial changes.

The repository contains the [GNU Affero General Public License, version 3](https://github.com/apathoid/role-orchestrator/blob/master/LICENSE). See the actual license text for its terms.
