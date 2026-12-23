# Active implementation plan

**C36-R1** addresses the extended review of Native Controller Continuity & Context Delivery Efficiency on `feature/native-controller-continuity`. The R1 implementation baseline is `52fc177f23fb0d4d8195d7833716533ee01a1c43`. The original C36 comparison baseline remains `9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd`.

The [C36 plan](C36_NATIVE_CONTROLLER_CONTINUITY.md) records the underlying CP1–CP3 scope. The [engineering status](STATUS.md) and [subject contracts](../README.md) record the R1 implementation and evidence. The product keeps model-selected delegation and a direct one-call path. For development, the current trusted invocation catalog applies to any delegated work.

Track C36R1-T01–T36, A285–A356 and E01–E32 in the [sole acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r1-verification) and [native acceptance](NATIVE_ACCEPTANCE.md#c36-r1-native-rerun) separately. Require matched comparisons, resource and regression evidence and five successful push workflows on the exact final implementation SHA. Preserve earlier open items. No PR, merge or release.

The [C35 plan](C35_CONTEXT_EFFICIENCY_CONTINUITY.md) and [previous active scope](https://github.com/apathoid/role-orchestrator/blob/9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd/docs/roadmap/IMPLEMENTATION_PLAN.md) are historical.
