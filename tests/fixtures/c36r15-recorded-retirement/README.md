# Recorded R14 continuation over an R10 replacement ambiguity

These are byte copies of the Store files written by R14 `d53f33b21135055253e6a4fe166fa1a7b37c3785` with Node 24 and ACP SDK 2.12.1. The input Store is the committed byte-exact R10 fixture `../c36r12-ownership/resume-missing-invalid-config.json`. The R14 `tests/fixtures/c36r14-acp-lifecycle-peer.js` provided the real process/SDK connection. The old writer was started with the same configuration, authority and provider/profile identity, model `second`, and fake cwd `/tmp`. A different local Store and deterministic fake host clock/IDs were used for each sequence.

Each sequence begins after A was retired, B was created and rejected at configuration, and the R10 journal did not attest release of B. R14 admitted another `session/new`, returning fixture session `S1` (a distinct opaque binding from the previous workspace). The new setting was rejected before prompt in both sequences:

| Store file | Extra R14 native wire actions | Recorded fact |
|---|---|---|
| `released.json` | initialize, new S1, set S1 (deny), close S1 | setup released |
| `released-later.json` | preceding actions, initialize, new S2, set S2, prompt S2, close S2 (refused) | later completed turn without a reusable binding |
| `unresolved.json` | initialize, new S1, set S1 (deny), close S1 (refused) | recovery target S1 |
| `unresolved-again.json` | preceding actions, initialize, resume S1, set S1 (deny), close S1 (refused) | explicit unresolved source is the preceding R14 attempt |
| `unresolved-later.json` | preceding actions, initialize, resume S1, set S1, prompt S1, close S1 | later completed turn with a reusable binding |

No live provider accounts or user sessions were used. All prompts, IDs, workspace names and results are fixture data. The snapshots are not migrated or rewritten. R15 must admit the already recorded history without treating a subsequent setup-only receipt as evidence that B was released. A genuinely completed later turn remains the new lineage.

The `cross-profile-*` copies repeat the respective sequences with `compatible` selected instead of the prior `primary` profile, keeping the provider, authority and configuration reference unchanged. R14's first new dispatch has no `controllerRouteFrom` marker because its reader considered the predecessor retired. Retaining a retrospective unknown-target fence on replay must not require a binding transfer marker for this same-provider model/profile switch; no reusable binding may be inferred from its absence.
