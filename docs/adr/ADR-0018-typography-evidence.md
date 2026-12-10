# ADR-0018 — Verified typography and custom lettering

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Preserve typeface attribution independently of web rendering rights and logos.
- **Decision and rationale** — Keep attributed evidence per edition and role with review status, source type and URL, retrieval and review dates, evidence summary, lettering treatment, access/retention status, and reviewer or review mechanism. Preserve immutable claim revisions and link each correction to the prior claim. Keep typeface identity independent of modified lettering treatment and web-delivery rights. Expose conflicts. Deliver approved wordmarks only for their exact text from normalized raster or restricted SVG outlines.
- **Alternatives** — Nearest-neighbor similarity and submitted feedback are insufficient to verify identity. Mutating one claim row would erase review history. Publishing original SVG files would expose broader parse and resource behavior.
- **Security, licensing, performance, cost and rollback** — Use source-hash approvals and public delivery grants. Withdraw outdated claims or remove a lettering entry from the active manifest to roll back.
- **Verification** — The local importer creates idempotent immutable revisions and verifies that an official attribution remains verified when its artwork treatment was modified. See [implementation and evaluation](../typography/implementation.md), [knowledge-engine status](../typography/knowledge-engine.md), and [operations](../typography/runbook.md).
