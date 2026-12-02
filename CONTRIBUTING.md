# Contributing to Role Orchestrator

Start with the [architectural contract](AGENTS.md), [reasoning guidance](.agents/REASONING.md), [current status](docs/roadmap/STATUS.md) and applicable [active plan](docs/roadmap/IMPLEMENTATION_PLAN.md). Product behavior belongs to the [subject specification](docs/README.md); the sole product acceptance matrix is [tests/ACCEPTANCE_MATRIX.md](tests/ACCEPTANCE_MATRIX.md). Historical plans are not required development workflows.

## Development environment

Production is JavaScript ESM with Node.js 24. JSDoc and checkJs verify types; TypeScript is a development dependency, not a runtime or compilation requirement.

```sh
nix develop --no-update-lock-file
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run check:package
npm run check:removal
nix flake check --no-update-lock-file
```

Run commands from the repository root. See [engineering commands](scripts/README.md) and [Nix and CI](docs/NIX_AND_CI.md) for specific suites, historical comparisons, resource probes and distribution checks.

## Repository organization

- src/: product, including provider adapters and public interfaces.
- docs/: current product specification and user guides.
- .agents/: development guidance; not the runtime harness.
- tests/: test suites, fixtures and the single acceptance matrix.
- scripts/: engineering checks, comparison probes and packaging utilities.
- docs/roadmap/: current status/plan, native acceptance and historical engineering records.
- .github/workflows/: independent static, regression, comparative, resource and distribution checks.

Runtime must not import or package tests/, scripts/, .agents/, devDependencies or historical development/. The installed npm/Nix package is checked without the engineering harness, not by imposing runtime workspace isolation. All required regression tests remain available in the checkout.

## Changes and evidence

Respect model-first, provider-first and provider-agnostic ownership. Update applicable subject docs, executable tests and the single matrix when changing a public contract; document significant decisions and rejected alternatives in DECISIONS or an ADR and meaningful product changes in CHANGELOG. Record actual verification, exact SHA, CI evidence, open obligations and next agreed action in STATUS. Avoid duplicate truth and unnecessary reporting for internal refactoring.

English is the primary language for current product and engineering documentation; existing historical records retain their original language. New permanent documentation and changelog entries use English.

CI categories run independently. The local root npm test command composes the five mandatory regression suites; CI checks each component and Linux PTY. Missing or empty required suites fail. A native test that was not run remains UNVERIFIED. Full engineering success requires mandatory successful checks on the same tested revision. Fixture/SDK success does not establish real provider or graphical client compatibility. Record relevant failures and scope limits; do not change authority or unrelated behavior merely to obtain a green run.
