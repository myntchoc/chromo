# ADR-0019 — Personal typography overrides and corrections

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Let an individual change rendering without modifying an album's verified evidence.
- **Decision and rationale** — Scope versioned overrides by account, edition, and role. Device-only local overrides persist for guests. Corrections are separate reports. Preview controls adjust bounded choices and reset restores the automatic resolution.
- **Alternatives** — An automatic community vote could replace verified claims. A learning pipeline has no evaluation evidence yet.
- **Security, licensing, performance, cost and rollback** — Clerk authorizes account changes. Existing playback survives preference failure. Roll back the client or restore a prior preference while retaining the record.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
