# R17 peer-cancelled restore: old Store controls

These JSON files are unmodified Store projections from isolated Linux child-process
runs using the actual pinned ACP SDK 2.12.1 and Node 24.24.0. Temporary workspace
paths are intentionally not normalized. No installed model was involved.

The R16 writer at `d286c4b92c59a4fad39ecb473cc0accda76bc899` first created
S1, completed a prompt and received its close acknowledgment. On the next
turn the peer attached S1 and replied to resume with RequestError.requestCancelled()
before prompt. Every turn opened and closed the disk Store.

- `peer-cancel-pending`: after that correlated cancellation.
- `peer-cancel-fresh-complete`: the old writer then created, prompted and closed S2.
- `legacy-cancel-replacement-*`: independent R16 runs of the same prefix; old
  writer allocated S2, then the setter refused and close failed (`deny-set`), or
  the new reply was lost, cancelled locally, or cancelled by the peer
  (`new-eof`, `new-stop`, `new-cancel`). In `then-recovered` the old writer
  subsequently restored the known S2 address and completed the turn.
- `legacy-cancel-recovered-stopped` is a **mixed-writer** snapshot: after the
  same R16 prefix, an R17 reader issued the restricted resume(S1), received
  the native response and a successful close(S1) during addressed Stop at
  the setter, and persisted the exact S1 binding. Its synthetic peer recorded
  detachment separately. This history must not be confused with a second
  unresolved owner or a close of some other target.

The integration tests ensure disk reopen, a lossless history prefix and current
admission. Historical readability never authorizes fresh acquisition when
the compatible scope still has one or more unresolved targets.
