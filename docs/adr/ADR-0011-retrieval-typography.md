# ADR-0011 — Retrieval-based typography

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Replace automatic local matching against four bundled faces.
- **Decision and rationale** — Use a versioned catalog and compare visual descriptors from OCR regions. Associate candidates with the album role only when the OCR text agrees with release metadata. When the worker can measure the title's proportions consistently across two ink thresholds, it can configure the licensed Archivo display face. This is cover-inspired styling and carries no typeface attribution. Reviewed faces and qualified visual substitutes take precedence. Fall back to procedural casing or neutral typography when the measurements are inconclusive.
- **Alternatives** — A fixed classifier would require retraining for catalog growth. A vector database adds infrastructure before a large-catalog bottleneck is measured.
- **Security, licensing, performance, cost and rollback** — Approved artwork only. Feature costs scale with the candidate catalog. Revert the client and worker to the prior versions together.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
