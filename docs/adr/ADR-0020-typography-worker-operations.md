# ADR-0020 — Isolated inference and operating costs

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Keep untrusted parsing and CPU-heavy recognition out of the Pages and playback path.
- **Decision and rationale** — Use a replaceable native CLI worker with a container build definition, private mounts, job leases, per-run budget and local PGlite verification.
- **Alternatives** — On-request inference creates variable playback cost. A managed remote model or a second primary database is unnecessary for the measured local path.
- **Security, licensing, performance, cost and rollback** — Use a restricted worker role, explicit grants, fixed source hashes, no arbitrary remote downloads and bounded queues. Stop scheduled runs to roll back the service. Verify hosted limits and costs before release.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
