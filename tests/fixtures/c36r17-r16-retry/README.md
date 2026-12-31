These are unmodified waiting Operation snapshots captured from Node 24.24.0
running commit `d286c4b92c59a4fad39ecb473cc0accda76bc899` (R16). Use
the `scenario` in that revision's `tests/integration/retry.test.js`,
with provider idempotency enabled, confirmed original effect, and no
attachments. Save the JSON of the public submit completion before resume.
For `r16-duplicate.json`, change only the original inline selection to
`['request-1', 'request-1']`. The two providers receive the same packed
context, but the original route hashes differ. The permanent test loads
the original bytes into a fresh Operation Store and resumes through the
Application API; it does not regenerate or migrate either hash.
