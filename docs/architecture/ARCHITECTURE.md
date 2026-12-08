# Chromo architecture

The product interface is designed in Figma. This repository runs one React/Vite application on Cloudflare Pages with same-origin Pages Functions. The checkout before the foundation contained documentation only. [ADR-0001](../adr/ADR-0001-runtime.md) records the framework selection.

```mermaid
flowchart LR
  Browser["React/Vite browser"] -->|"Clerk sign-in and session"| Clerk
  Browser -->|"Same-origin bearer token"| API["Cloudflare Pages Functions"]
  API -->|"Token verification / JWKS"| Clerk
  API -->|"Owner-scoped SQL via Neon HTTP"| Postgres["Neon PostgreSQL"]
  API -->|"One locally authorized fixed test email"| Resend
```

## API contract

| Route | Method | Behavior |
| --- | --- | --- |
| `/api/health` | GET | Public JSON with status and package version. |
| `/api/me` | GET | Verifies the bearer session and ensures a minimal profile for its Clerk subject. |
| `/api/preferences` | GET | Returns saved preferences or defaults with revision 0 and a null timestamp. |
| `/api/preferences` | PATCH | Validates a partial JSON object and atomically upserts and increments the caller's revision. |
| `/api/email/test` | POST | Disabled by default. Local-only, fixed test message to the configured recipient, restricted to one configured Clerk user. |
| Other `/api` paths | Any | JSON 404. |

The browser uses the Clerk publishable key. Functions handle the database URL, Clerk secret, and Resend key. Clerk verifies the signature and token time bounds. The server checks the configured issuer, exact origin and authorized party, and optional session audience. It uses the verified subject as the database key. Endpoints accept explicit bearer auth and omit cookie auth. Preference updates reject unknown fields and bodies over 4 KiB.

Fresh authenticated requests get a minimal Clerk subject profile on identity checks and writes. Preference revisions serialize concurrent saves and preserve fields absent from a patch. Two writes to the same preference use the last committed value.

The email route reserves an audit row before submission. Concurrent requests reuse the recorded state. Resend acceptance returns HTTP 202. An unknown outcome stays pending for human reconciliation before a new test run. Clerk manages its authentication messages.

## Later phases

Playback, mascot SVGs, stripes, playlist/lyrics providers, album-theme processing, and product webhooks are outside this milestone. The user-supplied data model remains a blueprint for future playlist, lyric and visual-theme tables. [Data model](DATA_MODEL.md)
