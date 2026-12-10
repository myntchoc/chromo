# ADR-0016 — Edition identity, profile snapshots and durable jobs

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Keep playback independent of recognition and prevent cross-edition contamination.
- **Decision and rationale** — Use operator-reviewed aliases and hash-specific artwork identity. Deduplicate job versions, claim with leases, and store versioned profile snapshots in Neon. Resolve reviewed edition typography before inference, and do not start whole-artwork OCR when an unambiguous reviewed title attribution exists. Reuse completed recognition for other roles and keep unknown releases on the existing worker path. Pages and the browser use bounded caching and safe provisional values.
- **Alternatives** — Album strings alone would merge editions. Per-track inference repeats cost and forces artwork processing through playback.
- **Security, licensing, performance, cost and rollback** — Only operator inputs create jobs and cross-provider aliases. Skipping title recognition can defer other roles because current jobs are whole-artwork tasks. Migrations are additive and rollback can reuse prior manifests and model versions.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
