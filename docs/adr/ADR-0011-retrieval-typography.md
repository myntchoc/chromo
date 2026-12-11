# ADR-0011 — Retrieval-based typography

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Replace automatic local matching against four bundled faces.
- **Decision and rationale** — Use a versioned catalog and compare visual descriptors from OCR regions. Associate candidates with the album role only when the OCR text agrees with release metadata. Use the browser's procedural or neutral result when evidence is weak.
- **Alternatives** — A fixed classifier would require retraining for catalog growth. A vector database adds infrastructure before a large-catalog bottleneck is measured.
- **Security, licensing, performance, cost and rollback** — Approved artwork only. Feature costs scale with the candidate catalog. Revert the client and worker to the prior versions together.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
