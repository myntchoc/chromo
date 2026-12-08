# Chromo PostgreSQL foundation

The Drizzle schema and checked-in SQL migration are authoritative for the starter tables. Dates use PostgreSQL `timestamptz`.

| Table | Key and ownership | Fields |
| --- | --- | --- |
| `user_profiles` | Clerk subject primary key | Creation timestamp. |
| `user_preferences` | Clerk subject primary key and foreign key with cascade delete | Revision, prefer word sync, provider priority, global lyric offset in milliseconds, reduced motion, theme intensity, update timestamp. |
| `webhook_events` | UUID primary key and unique provider/event ID | Provider, event type, receive/process timestamps and outcome. Table reserved for signed webhooks. |
| `email_events` | UUID primary key, unique idempotency key and provider message ID. Profile deletion nulls the subject reference. | Template identifier, status, creation and update timestamps. |

Application queries scope preferences to the verified Clerk subject. The schema enforces the offset and theme intensity bounds, JSON array type, audit event enums, references, and uniqueness. No passwords, session tokens, email bodies, provider webhook bodies, or recipient addresses are stored. Deletion policy and account lifecycle webhooks need approval before live user onboarding.

## Migration order

1. `drizzle/0000_foundation.sql` creates all four starter tables.
2. Future product migrations may add playlists, tracks, ordered playlist entries and service recording IDs. One playlist can contain the same service track in multiple positions.
3. Future lyric metadata and overrides are keyed by playback asset, including recording/version evidence and rights. Store raw provider lyrics only under explicit provider permission and retention rules.
4. Future theme profiles are keyed by artwork hash and analysis version. Store derived palettes and visual metadata for permitted artwork. OAuth and import jobs require their own designs.

The migration runner verifies the selected Neon project's endpoint and branch over the management API before connecting. It holds a session advisory lock while Drizzle applies SQL and journals migrations. Rehearse against an isolated development branch and use a forward fix or a verified restore point when needed. [Deployment runbook](../setup/DEPLOYMENT_RUNBOOK.md)
