# ADR-0009 — Account sync for bundled demo overrides

- **Status** — Implemented and under development verification. Hosted migration requires release review.
- **Context** — Guests store demo source pins, offsets, and theme overrides in the browser. Signed-in listeners need the same demo settings in separate sessions. Local recordings and imported lyrics are session data.
- **Decision** — Add a Clerk-scoped `/api/song-overrides` resource and a `user_song_overrides` row per account. Accept changes only for bundled demo recordings and their known sources. Apply each field patch atomically with PostgreSQL conflict handling. Keep the account row after a reset so an older browser cannot restore cleared settings through first-time setup.
- **Alternatives** — Replacing the full account preferences document would let simultaneous changes to different songs overwrite each other. A row per setting would add lifecycle and batching logic for a small fixed catalogue.
- **Consequences** — Signed-in settings load from the account, and pending per-field writes can retry from the current browser. The first setup can seed from existing settings already scoped to that account. A later valid write wins for the same field. Guest settings stay in the browser.
- **Security** — Use the same-origin bearer-token boundary and derive the owner from the verified session. Validate bounded patches against the demo catalogue and timing-bounds allowlist. Local media identifiers, cover images, lyric text, imported sources, and remote provider results stay out of account sync.
- **Verification** — Apply the additive migration to isolated local PostgreSQL and verify account isolation, concurrent field writes, reset, and offline retry before any hosted rehearsal.
