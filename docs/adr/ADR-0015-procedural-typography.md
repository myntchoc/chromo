# ADR-0015 — Procedural typography and material

- **Status** — Implemented for local verification, 2026-12-10.
- **Context and requirements** — Keep expressive title styling available with weak or absent lettering evidence.
- **Decision and rationale** — Compose typographic family, CSS material cues, texture, bounded geometry, alignment and existing lyric animation timing. Resolve rendering effects from cover composition or explicitly reviewed profiles. Keep lyrics readable and separate from title faces.
- **Alternatives** — A separate animation engine would duplicate cue timing. Rasterizing titles would complicate accessible names, legibility and shaping.
- **Security, licensing, performance, cost and rollback** — Material accents preserve the foreground and are removed for high contrast. Keep the existing theme and typography CSS on application rollback.
- **Verification** — See [implementation and evaluation](../typography/implementation.md) and [operations](../typography/runbook.md).
