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
| `/api/song-overrides` | GET, PATCH | Reads or patches Clerk-scoped source, timing, and theme overrides for the bundled demos. |
| `/api/email/test` | POST | Disabled by default. Local-only, fixed test message to the configured recipient, restricted to one configured Clerk user. |
| `/api/playlists/capabilities` | GET | Reports which import options are configured for the verified session and origin. Returns booleans only and makes no database or provider requests. |
| `/api/playlists/import` | POST | Read-only YouTube, Apple Music, or authorized Spotify playlist metadata for one configured Clerk test user in local or protected preview. Personal Apple Music imports also require explicit runtime opt-in and a per-request Music User Token. |
| `/api/playlists/apple/authorize` | POST | Returns the separate, origin-restricted MusicKit web developer token to the allowed test user on the canonical origin. |
| `/api/playlists/youtube/authorize` | POST | Returns the Google Web OAuth client ID when private YouTube imports are enabled for the allowed test user on the canonical origin. |
| `/api/playlists/spotify/authorize` | POST | Returns a Spotify authorization URL for the same allowed user and the configured canonical callback origin. Spotify access tokens stay server-side. |
| `/api/lyrics/capabilities` | GET | Returns which lyric providers the verified session can use. Reports booleans without contacting any catalog or database. |
| `/api/lyrics/lookup` | POST | Optional LRCLIB lookup for one configured Clerk test user in local or protected preview. It accepts recording metadata only and holds no persistent lyrics cache. |
| `/api/lyrics/unison` | POST | Separately opted-in exact ISRC lookup for the configured Clerk test user in local or protected preview. The server sends only the ISRC upstream and returns a normalized, attributed result. The client requests untimed translations and romanization with `?include=untimed-annotations`. |
| Other `/api` paths | Any | JSON 404. |

Playlist providers can return a continuation with a partial response. The browser resubmits the playlist URL and provider-specific cursor to the same authenticated endpoint. The server constructs the next provider request using the validated playlist link and cursor. It keeps the original Apple storefront and checks that resumed YouTube items belong to the requested playlist. For Spotify, a single-use cursor resumes a server-side encrypted authorization and the server verifies that the playlist version matches. See [ADR-0010](../adr/ADR-0010-spotify-import-continuations.md).

Apple Music clients can request `?include=apple-artwork` on each import batch to receive validated song artwork references. Requests without the parameter retain the previous response shape. Artwork references are metadata only.

Private YouTube imports use Google's popup authorization code model and only accept the `youtube.readonly` scope. The same-origin request carries the Clerk bearer and Google's recommended popup request header. Chromo exchanges the code against Google's token endpoint and keeps the client secret and provider access token server-side. The existing encrypted cursor table supports these continuations under a separate provider namespace. It retains its original database name and receives no Google refresh token. [Google authorization code model](https://developers.google.com/identity/oauth2/web/guides/use-code-model)

The personal Apple Music path accepts `Music-User-Token` only for library playlist requests on the canonical origin. It forwards the token in the header of fixed-origin Apple Music API requests and requires it again for every batch. The site loads MusicKit from Apple's CDN after the access check, then starts consent on the listener's next click. The SDK can reuse earlier consent. Chromo keeps the Music User Token in memory for the request sequence and keeps library IDs separate from catalog IDs. [Apple user authentication](https://developer.apple.com/documentation/applemusicapi/user-authentication-for-musickit) · [Apple library tracks](https://developer.apple.com/documentation/applemusicapi/fetch-a-relationship-on-this-resource-by-name-5l22w)

The browser uses the Clerk publishable key. Functions handle the database URL, Clerk secret, and Resend key. Clerk verifies the signature and token time bounds. The server checks the configured issuer, exact origin and authorized party, and optional session audience. It uses the verified subject as the database key. Endpoints accept explicit bearer auth and omit cookie auth. Preference updates reject unknown fields and bodies over 4 KiB.

Fresh authenticated requests get a minimal Clerk subject profile on identity checks and writes. Preference revisions serialize concurrent saves and preserve fields absent from a patch. Two writes to the same preference use the last committed value.

The email route reserves an audit row before submission. Concurrent requests reuse the recorded state. Resend acceptance returns HTTP 202. An unknown outcome stays pending for human reconciliation before a new test run. Clerk manages its authentication messages.

## Browser playback and storage

The native audio element supplies position, duration, and playback events for demo and user-selected recordings. The lyric renderer evaluates the selected timeline at that position. User-selected cover files and embedded artwork are sampled in the browser. Demo themes are bundled, and the local design preview can load separately held mascot and artwork exports. [Asset policy](../ASSETS.md)

Provider imports keep ordered metadata in the current tab. Local files must be paired explicitly with exported playlist rows. The optional YouTube embed has independent controls and supplies no audio or timing to the lyric renderer. The application keeps Spotify and Apple Music imports as metadata. [Implementation status](../IMPLEMENTATION_STATUS.md)

Guest preferences stay in browser storage. Account preferences and bundled demo overrides use Neon. Imported media, lyric files, and temporary online lyric results stay in the current browser session. Product webhooks and account deletion are deferred. [Data model](DATA_MODEL.md)
