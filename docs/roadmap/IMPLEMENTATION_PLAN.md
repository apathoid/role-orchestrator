# Active implementation plan

**C36-R16** starts at `40ecb48c81daa97aeb61699843acb87b7a0af46f` on `feature/native-controller-continuity`. It addresses the expanded C36 review: negative Controller acquisition evidence during shutdown, attachment close and late provider completion; native compaction tracking; scoped handoff preparation and oversized Catalog role discovery. Follow the [R16 acceptance criteria](../../tests/ACCEPTANCE_MATRIX.md#c36-r16-verification) and [engineering status](STATUS.md#c36-r16-engineering-verification). Keep crash-before-receipt, independently authorized route changes, aggregate mandatory input bounds and installed-provider verification explicit; do not extend the agreed safety or authority policies by inference.

**C36-R15** starts at `d53f33b21135055253e6a4fe166fa1a7b37c3785` on `feature/native-controller-continuity`. It addresses pre-prompt ACP Stop diagnostics, unresolved first and replacement session acquisition, and correlated historical replay. Follow the [R15 criteria](../../tests/ACCEPTANCE_MATRIX.md#c36-r15-verification) and [engineering status](STATUS.md#c36-r15-engineering-verification). Native acceptance and original C36 checkpoint coverage have separate evidence requirements.

**C36-R13** starts at `9ddcbe33fbd32f9cce01ecf823c8e796ff088d4d` on `feature/native-controller-continuity`. It covers mixed journal replay, recovery of unresolved ACP session acquisition, and live activity when Stop is refused. The [R13 acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r13-verification) tracks the external criteria. The original C36 checkpoints require separate acceptance evidence.

**C36-R12** starts at `1041742586f416281305211fa5f604241ecfd24b` on `feature/native-controller-continuity`. It covers restoration ownership after setup failure, R10 and R11 journal compatibility, and ordering of live start before accepted activity. Track the [R12 acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r12-verification), [engineering status](STATUS.md#c36-r12-engineering-verification) and [native acceptance](NATIVE_ACCEPTANCE.md#c36-r12-native-acceptance). The original C36 checkpoints require their own criterion-level evidence.

**C36-R11** starts at `06625ce614ecf9a7188b18b1c64fc108ef76edfb` on `feature/native-controller-continuity`. It covers restoration restrictions through compatible setup failures and exactly one live Controller start on evidenced execution. Track [R11 acceptance](../../tests/ACCEPTANCE_MATRIX.md#c36-r11-verification), [engineering status](STATUS.md#c36-r11-engineering-verification) and [native acceptance](NATIVE_ACCEPTANCE.md#c36-r11-native-acceptance) separately. Original C36 checkpoint coverage remains subject to criterion-level verification.

**C36-R10** starts at `f7c22e3e04d0e219e0f7e98e255f06b8aa62c832` on `feature/native-controller-continuity`. It covers ACP restore ownership, Stop during configuration, safe fallback for session-local incompatibility and direct CLI start publication. Track the [R10 acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r10-verification), [engineering status](STATUS.md#c36-r10-engineering-verification) and [native acceptance](NATIVE_ACCEPTANCE.md#c36-r10-native-acceptance) independently.

**C36-R9** starts at `6496bc5680afb05ac1ecd64a9c51d29053e3f7f5` on `feature/native-controller-continuity`. It covers compatible Controller routing, safe native setup fallback, release after Stop, outer ACP attachment replay, session-aware presentation and delivery from a single dispatch snapshot. Follow the [R9 acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r9-verification), [engineering status](STATUS.md#c36-r9-engineering-verification) and [native acceptance](NATIVE_ACCEPTANCE.md#c36-r9-native-acceptance) through independent review and exact-SHA push workflows.

**C36-R8** starts at `261aa0f9f7915cc33783d00b3b01c34a9154c346` on `feature/native-controller-continuity`. Its scope is explicit history delivery, selected user bytes, Controller release eligibility after contradictory receipts, and ownership replay cost. Track the [single acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md), [engineering status](STATUS.md) and [native acceptance](NATIVE_ACCEPTANCE.md).

**C36-R7** on `feature/native-controller-continuity` starts at `9d462ef644d887d2f957f379bfc87effb85760bb`. It covers confirmed Controller session ownership across a local pre-invoke refusal, explicit Controller history delivery, user address ownership, remaining timeout metadata, Worker handoff cost and matched comparison CI. Track [R7 acceptance](../../tests/ACCEPTANCE_MATRIX.md#c36-r7-verification), [engineering verification](STATUS.md#c36-r7-engineering-verification) and [native acceptance](NATIVE_ACCEPTANCE.md#c36-r7-controller-continuity) independently.

**C36-R6** established Controller reservation after Stop cleanup, late ACP status under tool ID saturation, persisted outcome pointer ownership and exact Worker source selection. See [R6 acceptance](../../tests/ACCEPTANCE_MATRIX.md#c36-r6-verification).

**C36-R5** was implemented from `9fdefb473a1d01b2717f36d480a47f1844cd256b`. It addresses late Controller close during Stop persistence, bounded terminal ACP observations, receipt identity and Worker source selection. Track [R5 acceptance](../../tests/ACCEPTANCE_MATRIX.md#c36-r5-verification) and [engineering verification](STATUS.md#c36-r5-engineering-verification).

**C36-R4** was implemented from `a730201da6977c61a09a02f2fe3b2371522c4719`. Track [R4 acceptance](../../tests/ACCEPTANCE_MATRIX.md#c36-r4-verification) and [engineering verification](STATUS.md#c36-r4-engineering-verification).

**C36-R3 v2** was implemented on `feature/native-controller-continuity` from `f193e1f708917f7dd70c731b3d283201789c5b16`. It covers final native dispatch admission, stable context reference resolution, ACP capture rejection and attachment diagnostics, and compatible Controller continuation after addressed Stop. Track the [R3 acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r3-v2-verification), [engineering status](STATUS.md#c36-r3-v2-engineering-verification) and native acceptance independently.

## Prior C36-R2 scope

**C36-R2 · Observation Integrity & Dispatch Consistency** started on `feature/native-controller-continuity` from `ea1c7c7ff572d92db77d5a55e15fdbda9c9c463a`. It covers accepted summary dependencies, final ProviderPort admission, live advisory reference checks, joint ACP capture budgeting, Worker handoff packing and explicit user original addresses. Use the [R2 acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r2-verification) and [engineering status](STATUS.md#c36-r2-engineering-verification) for verification.

## Prior C36-R1 scope

**C36-R1** addresses the extended review of Native Controller Continuity & Context Delivery Efficiency on `feature/native-controller-continuity`. The R1 implementation baseline is `52fc177f23fb0d4d8195d7833716533ee01a1c43`. The original C36 comparison baseline remains `9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd`.

The [C36 plan](C36_NATIVE_CONTROLLER_CONTINUITY.md) records the underlying CP1–CP3 scope. The [engineering status](STATUS.md) and [subject contracts](../README.md) record the R1 implementation and evidence. The product keeps model-selected delegation and a direct one-call path. For development, the current trusted invocation catalog applies to any delegated work.

Track C36R1-T01–T36, A285–A356 and E01–E32 in the [sole acceptance matrix](../../tests/ACCEPTANCE_MATRIX.md#c36-r1-verification) and [native acceptance](NATIVE_ACCEPTANCE.md#c36-r1-native-rerun) separately. Require matched comparisons, resource and regression evidence and five successful push workflows on the exact final implementation SHA. Preserve earlier open items. No PR, merge or release.

The [C35 plan](C35_CONTEXT_EFFICIENCY_CONTINUITY.md) and [previous active scope](https://github.com/apathoid/role-orchestrator/blob/9d0f32a4616dc871f97ee3a0a6cf473ab60dc8dd/docs/roadmap/IMPLEMENTATION_PLAN.md) are historical.
