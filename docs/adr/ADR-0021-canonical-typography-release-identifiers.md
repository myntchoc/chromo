# ADR-0021 — Canonical typography release identifiers

- **Status** — Accepted for implementation, 2026-12-11.
- **Context and requirements** — Cross-provider album resolution must retain the identity of the actual typography edition. Existing operator-managed aliases identify Spotify, Apple, YouTube and hash-pinned artwork, while release groups and barcodes are not represented.
- **Decision and rationale** — Extend the validated reference union with canonicalized MusicBrainz release MBIDs, exact Discogs release IDs, checksum-validated UPC/EAN values, and local audio SHA-256 hashes. Bind optional track title, ISRC, track/disc numbers and duration to the matching audio hash. Keep a MusicBrainz release-group MBID as edition metadata for disambiguation. Preserve provider namespaces in the existing reference table. Only an explicitly reviewed exact-release alias links directly to an edition.
- **Alternatives** — Matching album and artist strings alone can conflate editions. Mapping a release-group identifier to a single artwork edition risks cross-edition typography leakage.
- **Security, licensing, performance, cost and rollback** — Identifier validation occurs at the shared schema boundary. No artwork or audio bytes are stored by these identifiers. Rollback requires removing the additive reference kinds from the schema after dependent imports are retired.
- **Verification** — See [knowledge-engine reconnaissance](../typography/knowledge-engine.md) and shared reference validation tests.
