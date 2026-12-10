# ADR-0018 — Verified typography and custom lettering

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Preserve typeface attribution independently of web rendering rights and logos.
- **Decision and rationale** — Keep attributed evidence per edition and role with review status. Expose conflicts. Deliver approved wordmarks only for their exact text from normalized raster or restricted SVG outlines.
- **Alternatives** — Nearest-neighbor similarity and submitted feedback are insufficient to verify identity. Publishing original SVG files would expose broader parse and resource behavior.
- **Security, licensing, performance, cost and rollback** — Use source-hash approvals and public delivery grants. Withdraw outdated claims or remove a lettering entry from the active manifest to roll back.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
