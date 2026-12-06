# Active implementation plan

**C30 — Operation-scoped Persistence & Independent Runtimes**, including the C30-R4 lifecycle and C30-R5 turn association corrections, is the authorized scope. Read the [detailed agreed plan](C30_OPERATION_SCOPED_PERSISTENCE.md) and [STATUS](STATUS.md).

Immediate goal: independent chats in the same client/configuration without store-wide ownership, artificial limits or extra host work. Keep it simple: independent Operations, minimal own-state locking, local artifact retention, scoped continuation IDs with initial redelivery, legacy read-only access (historical resume deferred). Preserve model-first/provider-first, native tools/settings and real mutable workspace. No global scheduler, registry, migration framework or hypothetical external reliability mechanisms. Conditional research may conclude NO CHANGE. Executor owns implementation order and delegation.

A180–A194 in the [sole acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md) record targeted engineering evidence and open native obligations. See exact checkpoint and final-SHA verification in [STATUS](STATUS.md). See [native acceptance](NATIVE_ACCEPTANCE.md) for separate actual client/provider evidence. Prior C28/C29 obligations remain recorded, not silently closed. No master merge or release authorization.

Previous active C29 instructions are retained at [baseline](https://github.com/apathoid/role-orchestrator/blob/d9b745e04f3eafbfb519e22fd27176b9f129b971/docs/roadmap/IMPLEMENTATION_PLAN.md) and in [history](HISTORY.md), not competing authorization.
