# Current engineering status

## C29 — Repository Organization & CI Architecture (IN PROGRESS; partial implementation verified)

- Branch: `feature/repository-organization`; implementation baseline `e207a4fc9a417c12a49007e8c2b0d2db0faf6ecd`; planning HEAD `da2814cde1780d27014b3e2cec499f955c3f5abd`.
- [Approved plan](C29_REPOSITORY_ORGANIZATION_AND_CI_ARCHITECTURE.md), engineering-only C29-E01–E24. No runtime change or merge authorization.
- Latest fully verified implementation checkpoint: `7d9eade2fb32c48b4b5e6a47c8bae5b8f6ba13a5`. All 14 jobs across five workflows succeeded: [static](https://github.com/apathoid/role-orchestrator/actions/runs/46816771176), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46816771269), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46816771168), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46816771225), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46816771204). Root suites 925/925, PTY 15/15; npm and Nix installed document navigation PASS. Baseline monolithic [CI](https://github.com/apathoid/role-orchestrator/actions/runs/46808220657) succeeded.
- C29 engineering acceptance is not established by that intermediate result. See the [implementation record](C29_IMPLEMENTATION_RECORD.md) for precise scope, comparisons and outstanding checks. Each later revision needs its own full engineering verification.
- Required-check transition: repository rulesets listing returned an empty array, but master branch-protection details were inaccessible (HTTP 403). Required-check configuration remains UNVERIFIED; do not infer absence, weaken protection or merge.

## Open obligations

- Native acceptance remains separate and open. No fixture, package build, synthetic comparison or prior engineering PASS closes a real-provider/client scenario. See [current native acceptance](NATIVE_ACCEPTANCE.md), the [sole product acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md), and original [native procedures and gaps](NATIVE_ACCEPTANCE_HISTORY.md).
- C28-R3 final independent review and A179/N1–N12 remain UNVERIFIED. Exact earlier code checkpoint `78ee502bab79052f193f4a39b1dc8b1fe4404e9e`, [CI #46700827553](https://github.com/apathoid/role-orchestrator/actions/runs/46700827553), root 925/925 and PTY 15/15, recorded at that revision only; see [historical status](STATUS_HISTORY.md) and [C28 correction record](C28_MODEL_OWNED_KNOWLEDGE_EXCHANGE.md#18-c28-r3--final-controller-correction-identity-verification).
- Prior native obligations (including F4, A61, A66, independent real providers, Zed, NixOS and model-quality/resource comparisons) remain as recorded unless supported by explicit later evidence. No closure inferred from a subsequent cluster. No private native logs in Git.
- **Next agreed action:** verify the thematic documentation follow-up on its exact SHA, obtain independent preservation review and confirm required-check transition. No master merge without separate authorization.

## History and normative sources

[History index](HISTORY.md) links the original Russian/mixed-language checkpoints, detailed plans and native records. They preserve original dates, scope and outcomes, not current instructions. Product contracts live in [subject specifications](../README.md); engineering guidance in [AGENTS](../../AGENTS.md). Historical PASS is not current HEAD PASS.
