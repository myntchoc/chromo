# ADR-0017 — Multilingual text and webfont delivery

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Keep connected scripts readable through lyric changes and allow licensed on-demand faces.
- **Decision and rationale** — Check Unicode coverage, shape in the browser, and render whole complex-script cues with line-level emphasis. Use bundled or system reading faces plus on-demand script-specific catalog faces. Validate content hashes before registering catalog webfonts.
- **Alternatives** — Custom canvas layout would need standalone shaping and loses browser accessibility benefits. Full CJK packs remain large until licensed subsets are available.
- **Security, licensing, performance, cost and rollback** — Font licenses and notices travel with publication. Over-budget or failed faces use the reading stack. Revert to the previous client to remove dynamic delivery.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
