Waiting Application result saved before resume on Node 24.24.0, exact R17
`1eae6b79d650e501dbcc2c26362238ba2e0ec289`. Use the fixture in
`tests/integration/retry.test.js` with a filesystem Store, confirmed original
effect, provider idempotency, one concurrent invocation, and original
`skills: ['s', 's']`; the skill text is `instruction for s`. This is the
original, not a reconstruction of its historical proof. Resume through a
fresh Store must not replace the old request hash or send a replacement.
