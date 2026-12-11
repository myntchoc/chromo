# ADR-0014 — Same-text candidate reranking

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Separate visual proximity from typeface identity.
- **Decision and rationale** — Retrieve by versioned stroke, distribution and proportion features. Rerank at most 12 candidates by same-text mask overlap, stroke structure, proportions and spacing. Test a bounded set of variable-axis coordinates. Reject weak and ambiguous scores across families.
- **Alternatives** — A semantic embedding alone loses same-letter detail. Exhaustive variation and projective transforms are more expensive and risk false agreement.
- **Security, licensing, performance, cost and rollback** — Use only analysis-licensed fonts and approved artwork. The held-out synthetic set gives limited estimates and scores are similarity values. Switch the resolver and worker model versions together for rollback.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
