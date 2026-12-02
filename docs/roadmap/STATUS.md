# Current engineering status

## C30 — Operation-scoped Persistence & Independent Runtimes (PARTIAL)

- Branch: `feature/operation-scoped-persistence`; implementation baseline `d9b745e04f3eafbfb519e22fd27176b9f129b971`; planning HEAD in handoff.
- [Approved detailed plan](C30_OPERATION_SCOPED_PERSISTENCE.md), A180–A194. User approved Operation-local artifact maxBytes, scoped continuation IDs with initial redelivery, historical data read-only with resume deferred, and explicit keep-it-simple constraint.
- Partial C30.9 checkpoint: independent default NDJSON sink filenames and per-stream rotation, preserving old log files. Updated sink regression and host CLI/ACP capture readers; documented per-stream bounds and accumulation. No change to StateStore, request identity, ACP session journals or Local Control. The second-chat defect is NOT fixed at this checkpoint.
- Verification: the editing environment cannot clone GitHub (DNS resolution failure), has Node 22.16.0 rather than Node 24, and lacks Nix. Full repository checks, baseline reproduction, resource/comparative checks and native acceptance remain UNVERIFIED. See exact-HEAD Actions separately; no historical PASS is carried forward.
- Next authorized action: complete C30.0–C30.8 and C30.10–C30.17, including remaining C30.9 verification, preserving all agreed invariants. A180–A194 remain open; no merge authorization.
- Previous C29 evidence and unresolved review/required-check obligations below are historical and remain open where not explicitly verified. They do not prevent authorized C30 work on its branch.

## C29-R2 — Final Regression Coverage Corrections

- Branch: `feature/repository-organization`; implementation baseline `e207a4fc9a417c12a49007e8c2b0d2db0faf6ecd`; planning HEAD `da2814cde1780d27014b3e2cec499f955c3f5abd`.
- [Approved plan](C29_REPOSITORY_ORGANIZATION_AND_CI_ARCHITECTURE.md), engineering-only C29-E01–E24. No runtime change or merge authorization.
- C29 reviewed baseline `0da53cb983d4d57e1599b5ceec7d2a6edbc80603`: all 14 jobs SUCCESS, 925/925 root, 15/15 PTY. Corrective implementation checkpoint `aaa0e27226d13c47e191fa1720cb481860e3dd4d`: all 14 jobs SUCCESS, 938/938 root, 15/15 PTY; [static](https://github.com/apathoid/role-orchestrator/actions/runs/46820765342), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46820765326), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46820765334), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46820765446), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46820765369). See [implementation record](C29_IMPLEMENTATION_RECORD.md).
- Independent repeat review of C29-R HEAD `8776b9b050ad3f3ca5929595d5703a83f7aceec2`: architecture, documentation and CI architecture APPROVED; implementation MINOR CHANGES REQUESTED. All 14 jobs SUCCESS, 938/938 root, 15/15 PTY. C29-R2 addresses only alias budget-pressure coverage and preservation of mandatory suites. Native acceptance: UNVERIFIED.
- C29-R2 implementation checkpoint `fdc4772049098bde30533a6cdae42760cb30fa4c`: 5/5 workflows, 14/14 jobs SUCCESS; 943/943 root, 15/15 PTY. [Static](https://github.com/apathoid/role-orchestrator/actions/runs/46828208545), [regression](https://github.com/apathoid/role-orchestrator/actions/runs/46828208533), [comparative](https://github.com/apathoid/role-orchestrator/actions/runs/46828208430), [resources](https://github.com/apathoid/role-orchestrator/actions/runs/46828208348), [distribution](https://github.com/apathoid/role-orchestrator/actions/runs/46828208527). P2.1/P2.2 implemented and verified; P3.1/P3.2 NO CHANGE. See [implementation record](C29_IMPLEMENTATION_RECORD.md). Documentation-only follow-up has its own exact-SHA Actions results.
- Required-check transition: repository rulesets listing returned an empty array, but master branch-protection details were inaccessible (HTTP 403). Required-check configuration remains UNVERIFIED; do not infer absence, weaken protection or merge.

## Open obligations

- Native acceptance remains separate and open. No fixture, package build, synthetic comparison or prior engineering PASS closes a real-provider/client scenario. See [current native acceptance](NATIVE_ACCEPTANCE.md), the [sole product acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md), and original [native procedures and gaps](NATIVE_ACCEPTANCE_HISTORY.md).
- C28-R3 final independent review and A179/N1–N12 remain UNVERIFIED. Exact earlier code checkpoint `78ee502bab79052f193f4a39b1dc8b1fe4404e9e`, [CI #46700827553](https://github.com/apathoid/role-orchestrator/actions/runs/46700827553), root 925/925 and PTY 15/15, recorded at that revision only; see [historical status](STATUS_HISTORY.md) and [C28 correction record](C28_MODEL_OWNED_KNOWLEDGE_EXCHANGE.md#18-c28-r3--final-controller-correction-identity-verification).
- Prior native obligations (including F4, A61, A66, independent real providers, Zed, NixOS and model-quality/resource comparisons) remain as recorded unless supported by explicit later evidence. No closure inferred from a subsequent cluster. No private native logs in Git.
- **Prior C29 outstanding action:** focused independent review of C29-R2, exact-SHA evidence for its documentation follow-up and required-check transition remain to be confirmed; no master merge without separate authorization.

## History and normative sources

[History index](HISTORY.md) links the original Russian/mixed-language checkpoints, detailed plans and native records. They preserve original dates, scope and outcomes, not current instructions. Product contracts live in [subject specifications](../README.md); engineering guidance in [AGENTS](../../AGENTS.md). Historical PASS is not current HEAD PASS.
