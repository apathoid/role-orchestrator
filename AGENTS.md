# Role Orchestrator — architectural contract

The current user task and the normative subject documents in docs/ define the requirements. Inspect the actual checkout and applicable decisions; historical implementations and checkpoints are evidence, not alternative active specifications. Do not invent a migration or extend the authorized scope.

## Immutable boundaries

1. **The model owns semantics.** Interpretation of the request, strategy, choice of tools and specialists, planning/replanning, interpretation of observations/findings and evaluation of result sufficiency belong to the model. The Host does not determine these through regexes, keywords, file names or rigid workflows.
2. **The Host owns coordination.** Request/result correlation, resource bounds, cancellation, relay of trusted permissions, durable state and technical event integrity are its responsibilities. Each refusal must protect a concrete technical invariant and provide a specific reason.
3. **The executor owns tools.** Reading/editing, terminal, VCS, resolving file conflicts and adapting to a changed environment belong to the model and provider tools. Do not create a second filesystem runtime in the Host.
4. **No Host isolation.** Sandbox, chroot, namespaces, containers, UID/ACL containment, overlay/COW, virtual checkouts, protected source readers and source-file CAS are prohibited. Native provider permission settings are allowed as explicitly selected configuration, without additional Host guarantees.
5. **No VCS dependency.** Startup, resume, action admission and persistence do not require Git, .git, HEAD, a clean tree or a source fingerprint. The model may use any available VCS as an ordinary tool.
6. **A mutable environment is normal.** File edits, switching branches/repositories within the authorized environment and other processes' work do not by themselves stop the task, trigger mandatory reconciliation or invalidate context.
7. **Evidence is context.** Historical facts are retained; the model evaluates the applicability of conclusions. Do not create freshness gates, compulsory re-review or a Host verdict on completeness/quality. Do not present a model claim as a tool-observed result.
8. **Authority does not arise from model text.** Preserve user and provider decisions; do not extend permissions through skills, delegation or project configuration. Do not introduce Host classification of arbitrary shell commands or mandatory new confirmations for already authorized work.
9. **Reliability is proportionate to the task.** CAS protects only owned state. After failure do not automatically repeat an invocation with unknown effects. Do not thereby block independent authorized actions or continued model reasoning.
10. **One coordination loop.** Roles are instructions and profile selection, not mandatory stages. One model and a direct answer is a complete path. The model chooses parallelism; the Host applies technical limits.
11. **Provider-agnostic core.** Internal provider APIs, ACP/CLI wire types, processes, file storage and UI remain behind ports. Comparing provider names in core is prohibited.
12. **Provider-first.** Preserve access for the user and model to native client, provider and supported protocol capabilities. If a capability already exists there, provide the minimum necessary bridge rather than an equivalent of our own. Do not reduce different providers to a lowest common denominator; localize distinctions in adapters. Do not block native work merely because RO cannot interpret or reproduce it. Restrict RO-owned mechanisms to the orchestrator's responsibilities; do not build a universal external-system reliability layer. Preserve the technical invariants of authority, resources, correlation, cancellation and recovery. Do not promise unsupported capabilities; see [architecture](docs/ARCHITECTURE.md) and [D27](docs/DECISIONS.md).
13. **Honest readiness.** Distinguish implementation complete, regression verified and native integration verified. An unexecuted check is UNVERIFIED; agent exit does not prove nested tool or whole-task success.

## Development work

Production uses **JavaScript .js, ESM, Node.js 24**, JSDoc and strict checkJs/noEmit for contracts. TypeScript is permitted only as a root development checker; converting production source to .ts is not an agreed decision. The repository is a **Nix flake**: maintain reproducible lock files, devShell, installable package/apps. Nix is a build and installation mechanism, not workspace runtime isolation. CI must distinguish infrastructure checks from checks of the implemented product.

For substantial changes, start with [current STATUS](docs/roadmap/STATUS.md), [active plan](docs/roadmap/IMPLEMENTATION_PLAN.md), [reasoning guidance](.agents/REASONING.md) and the applicable documents in [.agents/engineering](.agents/engineering/README.md). [Subject specifications](docs/README.md) define product behavior; [the single acceptance matrix](tests/ACCEPTANCE_MATRIX.md) defines R/A/M traceability. Select relevant documents for the task, not a mandatory exhaustive read sequence.

Before changing behavior, identify its owner, source of state, resource lifecycle and observable acceptance criterion. Choose the smallest coherent solution. First establish whether a native client/provider contract exists; justify each RO-owned mechanism by a concrete RO responsibility. In review, check whether added RO layers lose native capabilities. Investigate an alternative explanation of a defect if it changes the fix. Do not block completion for style or personal abstraction preferences.

Tests and fixtures live in tests/, engineering scripts in scripts/, specialized coding guidance in .agents/, and current plan/status in docs/roadmap/. The old development/ tree is historical; do not restore it as active specification. Runtime diagnostics are written only to the user's state directory, not the source tree.

## Knowledge consolidation after changes

For a substantial change, assess consequences for code, tests, current documentation and decisions. **Choose the destination of knowledge; do not fill every file mechanically.**

- A new public capability or change to behavior/limits: update the relevant normative subject document; a significant product milestone or fix also belongs in CHANGELOG.md.
- An architectural choice, trade-off, important rejected alternative and reason: record in [DECISIONS](docs/DECISIONS.md) or an ADR, with scope and alternatives.
- A change to an executable contract: corresponding regression tests and the single acceptance matrix; mark unverified cases UNVERIFIED.
- Implemented work, next action, open obligations, exact commit/CI/commands/exits, native executor versions and known limitations: record in [STATUS](docs/roadmap/STATUS.md). Historical PASS does not verify a new HEAD.
- One-off experiments and detailed traces: temporary engineering results/CI with provenance; retain only verified durable knowledge in permanent documentation.

A purely internal change without a contract or architectural decision usually does not need new documentation. Update necessary knowledge in the same change; do not duplicate normative text. Current permanent documentation, new decisions, changelog entries and engineering checkpoints use English. Existing historical records retain their original language.

These rules govern coding agents developing this repository. They do not add a Role Orchestrator Host gate, mandatory stages, permissions, runtime prompt injection or a requirement to disclose hidden reasoning. Concise rationale, verifiable grounds, actual checks and material limitations are sufficient.
