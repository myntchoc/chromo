# ADR-0012 — Font catalog and licensing

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Register externally sourced faces without making every identified font deliverable.
- **Decision and rationale** — Compile pinned local files into separate analysis and delivery outputs. Keep grants, notices, coverage, source hashes, axes and OpenType features. Publish current catalog entries through PostgreSQL independently of the application build.
- **Alternatives** — Bundling or direct third-party hotlinks lose per-asset control. A storage bucket is an option once the measured footprint justifies it.
- **Security, licensing, performance, cost and rollback** — The operator reviews licenses and conversion rights. Delivery checks the active registry and hashes. Restore the prior catalog manifest or retire a face to roll back.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
