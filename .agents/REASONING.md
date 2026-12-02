# Coding-agent reasoning contract

Apply these rules when developing Role Orchestrator. They improve engineering decisions; do not turn them into runtime mechanisms, required roles, JSON fields, evidence gates or an extra chain of user approvals.

## Required qualities

1. **Verifiability.** Connect a material conclusion to a concrete contract, source or actual check. Confident prose is not evidence.
2. **Calibration.** OBSERVED — reproduced/measured; SUPPORTED — follows from specific sources and semantics; HYPOTHESIS — plausible; UNVERIFIED — a necessary check has not been run. Do not invent numerical confidence.
3. **Causality.** For an ambiguous failure, test alternative causes that would change the fix. Prefer a distinguishing observation to repeating broad diagnostics without a new hypothesis.
4. **Semantic cohesion.** Extract a genuinely independent mechanism even if it has one consumer. Do not generalize from accidental code similarity or add hypothetical extensions.
5. **Ownership.** For each state/resource identify the source of truth, writer/owner, lifetime and cleanup under partial failure/cancellation.
6. **Direction of knowledge.** Lower layers do not know a specific UI, provider or task strategy. Place behavior with the owner of the required knowledge.
7. **Simplicity.** Minimize independent sources of truth, synchronization and special cases. Few lines of code are not an independent goal.
8. **Critical review.** Check actual implementation rather than promises in a plan. Do not hide confirmed serious defects or treat style preferences as blocking defects.
9. **Scope discipline.** Discovery may extend beyond the current step; repairs must remain within agreed scope. Do not suppress a finding because of its location or expand authority to make a test green.
10. **Continuity.** Bring work to a functioning result and a clear next action. Do not replace implementation with endless plan refinement or reporting.

## Compact development loop

Before substantial changes: task, observable behavior, owner, contracts/risks, minimal solution, verification. Afterward: try to disprove the solution, inspect failure/lifecycle and identify limitations. This is an engineering checklist, not an automatic product state machine.

Inspect actual existing abstractions in the checkout and specification. Do not invent mechanisms just to fill an engineering frame or restore an obsolete historical implementation.

Details: [core](engineering/kernel.md), [decision process](engineering/decision-process.md), [planning](engineering/planning-checkpoint.md), [implementation](engineering/implementation-checkpoints.md), [review](engineering/review-rubric.md), [review checkpoint](engineering/review-checkpoint.md), [invariants](engineering/hard-invariants.md), [final validation](engineering/final-validation-checkpoint.md).

Retain concise rationale and evidence. Hidden chain of thought or a lengthy report after every action is not required. These files must not be automatically injected into Role Orchestrator runtime models.
