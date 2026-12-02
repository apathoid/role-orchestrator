# Getting started

Role Orchestrator runs in your chosen working directory and uses the configured provider's native execution environment. It does not create a sandbox or require Git in the workspace.

## Install

Prerequisites: a trusted RO checkout, Nix with flakes and nix-command enabled (or Node.js 24 for direct development), and an available, authenticated provider agent.

From the checkout:

```sh
nix build .#role-orchestrator
nix run .#role-orchestrator -- --help
nix profile add .#role-orchestrator
role-orchestrator --help
```

For NixOS or Home Manager, add the flake as an input and use the package for your host system in environment.systemPackages or home.packages. See [Nix and CI](NIX_AND_CI.md). The flake exposes Linux and Darwin outputs; output availability is not native verification on each platform.

From source with Node.js 24, use the locked installation:

```sh
npm ci --ignore-scripts --no-audit --no-fund
node src/main/cli.js --help
```

The manifest is private to prevent accidental npm publication. Do not assume a published npm registry release.

## Choose a provider and model

Create a trusted user configuration as described in [configuration](CONFIGURATION.md). Replace example model IDs and agent paths with actual values. Configure authentication and permissions in the native agent; do not put secrets into project files.

```sh
role-orchestrator diagnose --config /path/to/config.json --format json
role-orchestrator settings --config /path/to/config.json --format json
role-orchestrator run --config /path/to/config.json "Describe the contents of this workspace"
```

Diagnosis checks configuration, state location and configured executable paths without opening a native session or creating a missing Store. It cannot certify native provider availability.

For an interactive ACP client, register the executable with arguments `acp --config /path/to/config.json`; see [ACP integration](ACP.md).

## Continue and inspect

Use [the CLI guide to obtain the full Operation ID](CLI.md#operation-id-and-scripted-use): debug presentation can show it at acceptance, whereas compact/detailed show a short display prefix and JSON reports it when the command returns an Operation view. Use [CLI operation management](CLI.md) to inspect, resume, cancel or export diagnostics. Keep the same configuration/State Store when accessing prior work. Avoid blind retries after unknown external effects.

Native model, client and NixOS verification is separate from Linux CI; see [capabilities](CAPABILITIES.md).
