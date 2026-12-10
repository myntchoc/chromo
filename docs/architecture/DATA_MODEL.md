# Chromo PostgreSQL data model

The [Drizzle schema](../../server/db/schema.ts) and checked-in SQL migrations define the database. Dates use PostgreSQL `timestamptz`.

| Table | Key and ownership | Fields |
| --- | --- | --- |
| `user_profiles` | Clerk subject primary key | Creation timestamp. |
| `user_preferences` | Clerk subject primary key and foreign key with cascade delete | Revision, prefer word sync, provider priority, global lyric offset in milliseconds, reduced motion, theme intensity, high contrast, reading-font preference, disabled lyric providers, update timestamp. |
| `user_song_overrides` | Clerk subject primary key and foreign key with cascade delete | Field-level demo song settings stored as a JSON object. |
| `spotify_import_cursors` | Hashed cursor primary key | Encrypted Spotify and private YouTube continuation state and expiry. |
| `webhook_events` | UUID primary key and unique provider/event ID | Provider, event type, receive/process timestamps and outcome. Table reserved for signed webhooks. |
| `email_events` | UUID primary key, unique idempotency key and provider message ID. Profile deletion nulls the subject reference. | Template identifier, status, creation and update timestamps. |

Application queries scope preferences to the verified Clerk subject. The schema enforces the offset and theme intensity bounds, JSON array type, audit event enums, references, and uniqueness. Clerk session tokens, email bodies, provider webhook bodies, and recipient addresses stay out of these tables. The continuation table stores only a cursor hash, expiry, and encrypted provider state. [Continuation ADR](../adr/ADR-0010-spotify-import-continuations.md) Deletion policy and account lifecycle webhooks need approval before live user onboarding.

## Migration order

1. `drizzle/0000_foundation.sql` creates all four starter tables.
2. `drizzle/0001_lyric_readability.sql` adds high contrast and reading-font preferences.
3. `drizzle/0002_lyric_source_preferences.sql` adds disabled providers.
4. `drizzle/0003_account_song_overrides.sql` adds the bundled demo overrides.
5. `drizzle/0004_spotify_import_cursors.sql` adds the encrypted continuation table.

Playlist rows, local audio, downloaded cover previews, and normalized lyrics use browser-side models. Stored song overrides apply only to bundled demos.

The migration runner verifies the selected Neon project's endpoint and branch over the management API before connecting. It holds a session advisory lock while Drizzle applies SQL and journals migrations. Rehearse against an isolated development branch and use a forward fix or a verified restore point when needed. [Deployment runbook](../setup/DEPLOYMENT_RUNBOOK.md)
