# Capabilities and verification boundaries

This page is navigation, not a new normative specification, operational status or an exhaustive capability whitelist.

| Implemented capability | Normative contract | Verification scope |
|---|---|---|
| Model-owned direct execution, optional delegation and one coordinator | [PRODUCT](PRODUCT.md), [EXECUTION](EXECUTION.md) | Synthetic core/integration; live-model acceptance separate |
| Runtime authority, grants and permissions | [PROVIDERS_AND_CONFIGURATION](PROVIDERS_AND_CONFIGURATION.md) | Contract/CLI/ACP fixtures; native permissions pending |
| Durable operation, recovery and unknown effects | [CONTEXT_AND_RECOVERY](CONTEXT_AND_RECOVERY.md) | File-backed regression; live provider failure pending |
| Model-owned knowledge exchange and explicit evidence access | [CONTEXT_AND_RECOVERY](CONTEXT_AND_RECOVERY.md), [CONTRACTS](CONTRACTS.md) | C28 same-snapshot/SDK/integration fixtures; A179 native comparison UNVERIFIED |
| CLI, Generic ACP, external ACP host and Plugin API | [ARCHITECTURE](ARCHITECTURE.md), [CONTRACTS](CONTRACTS.md) | Process/SDK/PTY fixtures; real Zed pending |
| Adaptive Controller/Worker reasoning | [REASONING_EFFORT](REASONING_EFFORT.md) | A44–A54 automated; native effort pending |
| Logical settings, Agent Skills and ordered user input | [PROVIDERS_AND_CONFIGURATION](PROVIDERS_AND_CONFIGURATION.md), [CONTRACTS](CONTRACTS.md) | ACP SDK/subprocess and integration fixtures; actual Zed/LLM UNVERIFIED |
| Diagnostics and bounded export | [DIAGNOSTICS](DIAGNOSTICS.md) | Synthetic failure/race tests; native traces pending |
| Installable npm/Nix package | [NIX_AND_CI](NIX_AND_CI.md) | Linux CI distribution checks; exact revision in operational status |

Native capabilities and settings depend on actual provider/client support and negotiation. Undocumented native behavior is not automatically prohibited. Do not infer native model quality, Zed behavior or actual NixOS operation from fixture or packaging success. See [decisions](DECISIONS.md), [current status](https://github.com/apathoid/role-orchestrator/blob/master/docs/roadmap/STATUS.md) and the [native acceptance record](https://github.com/apathoid/role-orchestrator/blob/master/docs/roadmap/NATIVE_ACCEPTANCE.md).
