# Engineering commands

Run these commands from the repository root with Node.js 24 and the committed dependency locks. The pinned Nix devShell is the CI reference toolchain:

```sh
nix develop --no-update-lock-file
npm ci --ignore-scripts --no-audit --no-fund
npm run check
npm test
npm run check:package
npm run check:removal
```

Historical ACP comparisons with strict dependency checks (C15 presentation/transcript, C24 text-only, C30 session comparison in C20 scale) install the archived revision's own locked runtime dependencies in the existing temporary run directory, before measurement, with lifecycle scripts disabled. The current side and shared protocol fixtures use the current SDK. Reports identify both SDK versions; cross-version timings are not source-only causal measurements. Historical red/green assertions and revision pins remain unchanged. Other source-only probes deliberately share the current dependency tree.

The engineering scripts are not part of the installed product. They use actual source, historical Git revisions, subprocesses or fixtures as appropriate. Do not equate synthetic comparison or actual SDK fixtures with native model/client acceptance.

| Category | Entrypoints and modes |
|---|---|
| Static | check-specification.mjs (includes check-ci-suites.mjs), check-javascript.mjs, check-boundaries.mjs |
| Regression | run-suite.mjs core/contracts/integration/acceptance/native; npm test also runs foundation; Linux PTY: node --test tests/pty/cli.test.js (requires script) |
| Controller comparison | c17-prompt-comparison.mjs, c17r-preparation-benchmark.mjs, c21-model-facing-comparison.mjs, c28-context-comparison.mjs, c34r1-knowledge-comparison.mjs (both with --expose-gc) |
| Historical C27 | c27-context-comparison.mjs; retain the historical experiment and pinned contract. Executed indirectly by the C21 comparison using the pinned C27 revision; do not duplicate or reinterpret that historical assertion. |
| Presentation | c15-presentation-benchmark.mjs (also --c15r), c15r-transcript-probe.mjs |
| Transport | c15r-gui-r1-transport-benchmark.mjs (also --r2), c24-text-only-probe.mjs (also explicit baseline 25ec07792bedf182df3bc46966d013da1b90aa81) |
| Interaction | c15r6-interaction-baseline.mjs, c15r6r-validation-probe.mjs, c15r6r-final-cancel-probe.mjs |
| Resources | c18n-mcp-memory-probe.mjs (includes C26), c18nr-correction-probe.mjs, c20-scale-probe.mjs, c20r-acp-capture-probe.mjs (includes C25) (all with --expose-gc) |
| Distribution | check-document-links.mjs (installed root), check-package.mjs (also --removal), check-nix-install.sh, check-nixos-evaluation.sh, prepare-release.mjs |
| Shared ownership helper | owned-run.mjs |

For the exact invocation, environment, arguments, diagnostics and artifact boundaries, see the five workflows under [GitHub Actions](../.github/workflows) and [Nix and CI](../docs/NIX_AND_CI.md). Use full Git history for historical comparisons. Run resource probes independently of other resource-heavy work. Measurements are not automatic performance guarantees; assertions retain their existing exit semantics. Native acceptance is opt-in and must be recorded separately.

The suite consistency checker parses YAML with the existing yaml dependency. It recognizes the current unconditional direct npm/Nix commands and the integration logging wrapper with exit propagation; unsupported suite command forms, conditional/masked/multiplied suites and aggregate drift fail explicitly. This verifies declarations, not actual Actions execution. The wrapper form is intentionally narrow; a future shell refactor requires review rather than silently accepting it. Foundation fixtures reproduce the prior comment-only false PASS and test drift and control-flow negatives.

Document link validation covers inline local links, ATX headings, explicit name/id anchors, duplicate suffixes and percent-encoded paths/fragments; fenced code, inline code examples and external targets are ignored. It is not a general Markdown parser or network/GitHub-renderer verification. Reference-style links, Setext, link titles and complex nested syntax are outside the supported subset. Foundation fixtures check active/installed navigation, missing files/anchors and root escapes. Existing historical-document checks remain separate.
