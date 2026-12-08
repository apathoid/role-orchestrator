<a name="javascript-nix-и-ci"></a>
# JavaScript, Nix and CI

Root npm/checkJs/regression suites and Nix packaging are independent of the historical development/ tree. Actual check results and native gaps are recorded in operational STATUS. Native acceptance remains separate.

<a name="язык-и-manifest"></a>
## Language and manifest

Production source uses JavaScript .js with ESM (type: module), Node.js 24. Use JSDoc @typedef, @template, import(...) and checkJs, strict, noEmit for port types. TypeScript compiler is static-check tooling only; runtime requires neither TypeScript/tsx nor generation of dist/. External JSON/protocols still require runtime validation: JSDoc does not validate received data.

package.json pins @agentclientprotocol/sdk 2.12.1 for ACP v1. Codex ACP and Codex CLI are external, user-configured executors, not runtime or development dependencies of RO. Contract fixtures use the SDK directly; install checks verify the SDK without bundled Codex. Specific imports and native distinctions remain in adapters. package-lock.json fixes the actual dependency tree, including the SDK's required Zod peer.

The manifest contains ESM, Node engines, metadata and distribution allowlist. private: true prevents accidental npm publication during development, not local/Nix installation. It exports the implemented JavaScript contracts through src/main/index.js. The role-orchestrator executable entrypoint is declared in bin. JavaScript import and execution need no compilation.

<a name="flake-и-устанавливаемый-продукт"></a>
## Flake and installed product

The root contains flake.nix and flake.lock resolved by actual Nix on a CI runner. Nixpkgs input is pinned to an exact upstream revision; lock records its resolution with an actual narHash. Do not fabricate lock hashes. When changing a dependency, update the lock explicitly and verify reproducibility.

The flake provides Node 24 devShell, package, apps, metadata and CLI smoke checks. Linux and Darwin x86_64/aarch64 outputs are declared; this is not a claim of native verification on each platform. CI verifies Linux.

Commands after installing Nix with nix-command and flakes enabled:

```sh
nix develop
nix flake check --no-update-lock-file
```

Ordinary CI uses the committed lock without updating it. For an intentional Nixpkgs upgrade, change the pinned input, resolve with actual Nix, commit the new flake.lock and run checks. CI does not update dependencies.

Flake outputs:

| Output | Purpose |
|---|---|
| `packages.<system>.role-orchestrator` | Reproducible installable product |
| `packages.<system>.default` | Same derivation |
| `apps.<system>.role-orchestrator` and `.default` | Actual package CLI, not a placeholder wrapper |
| `devShells.<system>.default` | Development tooling |
| `checks.<system>` | Metadata and package/CLI smoke; root regression suites and CI are separate engineering checks |

Package uses buildNpmPackage with Node 24, actual package-lock.json and computed npmDepsHash. Direct JS uses dontNpmBuild = true unless actual asset building is required. Manifest declares bin and derivation sets meta.mainProgram. CLI smoke exercises the wrapper.

Product source closure MUST exclude tests, engineering scripts, coding instructions, checkout node_modules, runs and CI evidence (in the source tree these are in tests/scripts/.agents). Runtime dependencies are not borrowed from the development harness. Verify platform-specific transitive binaries, install scripts and dynamic linking on NixOS. If a provider requires a separate binary, use the adapter/explicit configuration; do not download it secretly at runtime or require Codex for ordinary core use.

State, logs, secrets and user configuration MUST reside outside the read-only Nix store. Working directory remains the user's chosen directory, not the installation directory. The wrapper does not reset cwd or remove access to environment tools. No .git requirement in the user's directory.

<a name="установка"></a>
## Installation

From a checkout:

```sh
nix build .#role-orchestrator
nix run .#role-orchestrator -- --help
nix profile add .#role-orchestrator
```

For NixOS, add the project flake to system configuration inputs and include `inputs.role-orchestrator.packages.${pkgs.stdenv.hostPlatform.system}.role-orchestrator` in environment.systemPackages. For Home Manager add the same package to home.packages. No separate NixOS service/module is required: the product runs as a user process. For private repositories configure access through ordinary Nix mechanisms; do not put tokens in flake/lock/log.

Nix build and immutable store do not change the architectural prohibition on Host isolation. The Orchestrator does not create a Nix environment for every task or automatically launch models via nix develop. The user may run the installed product in their chosen environment. Git transport for obtaining the flake is not a runtime core dependency on the user's project VCS.

## GitHub CI

Five independent workflows under .github/workflows run on push, pull_request and workflow_dispatch without path filters or cross-category dependencies. Permissions remain contents: read; actions are pinned to full commit SHAs. Every job uses the pinned Nix devShell, npm ci --ignore-scripts --no-audit --no-fund, checkout persist-credentials:false, full history, and checks committed lock immutability.

| Workflow | Mandatory scope |
|---|---|
| static.yml | npm run check (specification/links/identifiers, checkJs and import boundaries) |
| regression.yml | foundation, core, provider contracts, integration, acceptance and actual Linux PTY |
| comparative.yml | Controller context, presentation, transport and interaction; fixed historical revisions and all baseline argument variants |
| resources.yml | MCP retention/retrieval, operation scale, ACP capture/permissions; GC and diagnostic timer inventory |
| distribution.yml | npm package/removal, public import, repeatable archive and checksum; Nix flake, installed package, NixOS evaluation and store metadata |

The local npm test remains the sequential composition of all five required regression suites. CI runs those same components independently, without a second duplicate aggregate run. The static specification checker verifies correspondence. Required suites must be present and nonempty. Integration preserves its exit status and exact test-failure diagnostics. Comparative/resource commands preserve original arguments and assertion/measurement semantics. See [engineering commands](https://github.com/apathoid/role-orchestrator/blob/master/scripts/README.md).

The previous combined release-evidence-<commit> artifact is split into npm-release-evidence-<commit> (archive/manifest) and nix-release-evidence-<commit> (store path-info and tested revision). These represent different evidence scopes, not a signed release, native certification or proof that a separately built npm archive was the installed artifact. No auto-publication.

Full engineering PASS requires all mandatory jobs successful on the same explicitly identified tested revision. PASS/FAIL/RUNNING/CANCELLED/SKIPPED/MISSING/UNVERIFIED are distinct; skipped, absent or cancelled checks do not count as PASS. A PR synthetic merge SHA and head SHA are not interchangeable. Use native GitHub Actions/checks and applicable branch rules; stable job names permit targeted reruns. If required-check settings are inaccessible, do not infer absence or weaken protection.

Native model/Zed tests are separately opt-in with explicit access and budget; lack of credentials must not become PASS or disclose secrets in an external PR. CI does not auto-merge, auto-publish or modify the user's project. CI timeouts are engineering constraints, not product invocation deadlines.

<a name="первичные-справочники"></a>
## Primary references

- [TypeScript checkJs](https://www.typescriptlang.org/tsconfig/checkJs.html) and [JSDoc reference](https://www.typescriptlang.org/docs/handbook/jsdoc-supported-types.html).
- [Nix flakes](https://nix.dev/concepts/flakes) and [nix profile add](https://nix.dev/manual/nix/2.30/command-ref/new-cli/nix3-profile-add.html).
- [Nixpkgs buildNpmPackage](https://github.com/NixOS/nixpkgs/blob/master/doc/languages-frameworks/javascript.section.md).

Exact SDK/API details are checked in adapter implementation; existence of an npm dependency does not establish provider availability.

<a name="c129--граница-nixos-проверки"></a>
## C12.9 — NixOS verification boundary

bash scripts/check-nixos-evaluation.sh uses actual pinned nixpkgs lib.nixosSystem to verify that NixOS environment.systemPackages accepts packages.x86_64-linux.role-orchestrator. CI also executes nix flake check, nix build, nix run, nix profile add and a controlled CLI scenario outside Git through scripts/check-nix-install.sh. This verifies Linux Nix build, evaluation and installed artifact, but **not** actual NixOS system boot, driver/dynamic linking on a user's machine or a real ACP/CLI LLM. Native NixOS operation remains **UNVERIFIED** until run on an appropriate NixOS host.
