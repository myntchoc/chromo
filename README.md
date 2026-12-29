# Chromo

Chromo is an album-themed lyric visualizer built with React, Vite, and a same-origin Cloudflare Pages API. The current demo plays original instrumentals and renders authored lyric timing without a streaming account.

Use [production](https://chromo.live) for everyday listening and [hosted dev](https://dev.chromo-dev.pages.dev) to try upcoming changes. Use [local development](#local-development) when editing code. The [environment guide](docs/architecture/ENVIRONMENT_MATRIX.md) explains which environment to use for account tests, provider imports, and release checks.

## Local development

Use Node.js 24.

```sh
npm ci
npm run dev
```

Open [Chromo on localhost](http://localhost:8788). The demo and health endpoint work without provider credentials. Open Try demo or choose a sample from Library, then play or scrub to explore the five lyric timing states. Use Lyrics source to switch between editions, adjust timing, or import matching lyrics. For development sign-in and Neon persistence, configure the isolated provider bindings using the [deployment runbook](docs/setup/DEPLOYMENT_RUNBOOK.md).

In the player, open Album theme and choose Override theme to try a different palette and display typeface for the recording. Use automatic theme to restore the album's own theme. Demo choices stay in the current browser for guests and sync to a Chromo account after sign-in. Choices for local audio stay in the current tab.

Local audio can theme the stage from embedded cover art automatically. A separate image selected in the local audio form takes priority. Lyrics stored in the audio file also appear in **Lyrics source**, where you can pin them or import a separate lyric file. Audio, artwork, and embedded lyric text stay in the browser.

The local audio form fills empty title, artist, and album fields from the selected file. Playlist export values and edits take precedence, including cleared fields. You can review the details and enter the recording’s ISRC separately for lyric lookup.

Library lists the standalone recordings you open in the current tab. Reopen a recording to reuse its imported lyrics, source pin, timing offsets, and theme choice. Choose **Remove** to discard the file and those choices. Reloading or closing the tab also clears them.

After importing a playlist, review the summary and choose **Open library**. The summary shows listed, unavailable, and unsupported entries, duplicates kept, and the reason a partial import stopped when the service provides one. The Spotify mark and original playlist link appear in the Spotify summary and Library.

For UI-only work, run `npm run dev:ui`. The local demo uses generated instrumentals, authored sample lyrics, and color-based cover placeholders in builds made from the public checkout. See the [asset policy](docs/ASSETS.md) for private design exports and font licenses.

## Playlist import

Open Import playlist to load the demo collection or import a [Chromo JSON export](public/examples/playlist.json). The imported rows stay in the current browser session.

If you sign in from Import and return within ten minutes, Chromo restores the validated playlist address in the same tab and waits for you to submit it.
Import shows when a service option is unavailable for the signed-in account. You can still load the demo, use a playlist export, or play local audio.

In a user-supplied JSON export, choose **Use local audio** beside a listed row and confirm the file is the same recording. Chromo checks the supplied duration and rejects conflicting recording codes when the export includes an ISRC. **Play available** opens the first paired row. Each row's file stays in the current tab. Live playlist imports provide metadata browsing. [Spotify Developer Policy](https://developer.spotify.com/policy)

YouTube, Apple Music, and Spotify imports follow additional batches automatically. Spotify needs the database migration below to continue beyond one batch. Library shows the retrieved count and marks partial imports. **Refresh** updates YouTube and Apple Music imports. Personal Apple Music and Spotify refreshes use their respective authorization controls. A failed refresh keeps the previous list. A partial refresh can replace it only when Chromo reaches its import limit and the replacement would not shorten a previously complete list.

To exercise the YouTube metadata adapter, configure the Clerk development instance, set `PLAYLIST_IMPORT_USER_ID` to the approved test user, and add a YouTube Data API v3-restricted `YOUTUBE_DATA_API_KEY` in `.dev.vars`. Run `npm run dev`, sign in, and submit an accessible playlist. [Google setup](https://developers.google.com/youtube/v3/getting-started)

On production, `ENABLE_PUBLIC_YOUTUBE_IMPORT=true` and a configured YouTube Data API key enable public YouTube and YouTube Music playlist imports for every signed-in Chromo account.

Set `ENABLE_YOUTUBE_ALBUM_ARTWORK=true` on the canonical dev and production runtimes to use official YouTube Music covers on public album imports. The player verifies the current recording against the album before using the cover. Deploy the matching recognition worker revision to enable typography from these covers.

Private YouTube imports are off by default. For an authorized test, configure Google Identity Services with a Web OAuth client and the exact `APP_URL` as an authorized JavaScript origin. Enable YouTube Data API v3 and allow the Google test account that can access the playlist. Set `ENABLE_PRIVATE_YOUTUBE_IMPORT=true`, `YOUTUBE_OAUTH_CLIENT_ID`, and `YOUTUBE_OAUTH_CLIENT_SECRET` only in the local or protected preview runtime. In Import, choose **Import a private YouTube playlist**, then **Authorize YouTube**. The request is read-only. The server exchanges the code and discards refresh tokens. An encrypted continuation expires within ten minutes. Abandoned records are cleared on the next continuation save. A long private import uses the existing cursor migration. Live Google consent remains unverified. [Google OAuth setup](https://developers.google.com/identity/oauth2/web/guides/setup) · [Authorization code flow](https://developers.google.com/identity/oauth2/web/guides/use-code-model)

Apple Music catalog links use their original storefront. Set `APPLE_MUSIC_DEVELOPER_TOKEN` in `.dev.vars` or the protected preview runtime along with the same Clerk test-user allowlist. Keep this Apple-signed token out of the browser. [Apple developer tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens)

Personal Apple Music imports are off by default. For an authorized local or protected preview test, set `ENABLE_APPLE_MUSIC_LIBRARY_IMPORT=true` and supply a separate Apple-signed `APPLE_MUSIC_WEB_DEVELOPER_TOKEN` for the same MusicKit integration. Use a short expiry and set its `origin` claim to a list containing only the canonical `APP_URL`. After submitting a personal library link, choose **Authorize Apple Music**. Apple MusicKit may remember consent in the browser. Chromo uses the resulting user token for that import and sends playlist metadata to Library. Live consent remains unverified. [MusicKit on the Web](https://js-cdn.music.apple.com/musickit/v3/docs/iframe.html?id=user-authorization--page)

For Spotify, set `SPOTIFY_CLIENT_ID` in the local or protected preview runtime and use the same Clerk test-user allowlist. Register `/import/spotify` on the exact HTTPS preview origin or at `http://127.0.0.1:8788/import/spotify` for local testing. Match the server's canonical origin and Clerk origin settings to that address. Spotify requires the consenting account to have access to the playlist and meet the app’s current access-tier requirements. Spotify-owned editorial playlists are unavailable through this import. Spotify public album links use the same sign-in and retain the album ID on each listed track without requesting private playlist access. For multi-batch playlist imports, the isolated database must include `0004_spotify_import_cursors.sql`. The app uses a single server-side code exchange and keeps the access token encrypted between batches. Production metadata import is opt-in. Set `ENABLE_SPOTIFY_PLAYLIST_IMPORT=true` only after verifying the deployment’s permitted Spotify access, exact registered callback, and the existing release approval. The Clerk allowlist still applies. Live consent previously passed in protected preview. [Spotify OAuth setup](https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow) · [Development Mode guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide) · [Continuation ADR](docs/adr/ADR-0010-spotify-import-continuations.md)

## Local audio and lyric lookup

Open Import playlist → Play local audio to use an authorized audio file. The player keeps the audio in the browser. The Lyrics source panel accepts matching LRC, TTML, normalized JSON, and plain text. It uses word timing when the timed spans cover the lyric line and keeps missing word end times unknown.

To try overlapping vocals, import the [original duet TTML sample](public/examples/duet.ttml) into a demo track. Seek to about four seconds to see the duet and backing vocals together. **Read lyrics** keeps translated lines alongside the vocal transcript.

By default, Automatic uses timing quality first, then recording evidence and word coverage among mixed results. Turning off **Prefer word-by-word timing** ranks line, mixed, and word timing together and drops the word-coverage preference. Provider order breaks ties. Pin a source to use it for this recording. Expand **Source details** to see how Chromo matched the selected lyrics and where word timing is available.

Try the [Porch Light JSON example](public/examples/lyrics.json) with the bundled recording of that name. A normalized JSON lyric file has `kind` set to `timed` or `plain` and a `lines` array with unique IDs. Timed lines use `kind: "line"` with `text`, or `kind: "words"` with ordered word cues. Times use integer milliseconds from the start of the selected recording. Keep spaces in word cue text, omit unknown end times, and keep cues in chronological order within the audio duration.

The optional LRCLIB lookup sends the supplied title, artist, album, and actual audio duration. To enable it for one test user, set `ENABLE_LRCLIB_LOOKUP=true` and `LYRIC_LOOKUP_USER_ID` in local or protected preview runtime bindings. Enable it only for an authorized use of the lyrics. Results stay in the current playback session. If LRCLIB supplies a recognizable word-timed excerpt and a fuller transcript for the recording, Chromo uses the fuller version and keeps its original timing. [LRCLIB API documentation](https://lrclib.net/docs)

When YouTube lyric sync is enabled for your account, opening an eligible imported public YouTube Music recording automatically sends its title, artist, album, and duration to LRCLIB. Chromo displays matching cues alongside the embedded player and follows its playback position. You can turn off LRCLIB in Settings. If an ordinary playlist is missing the album, try importing the recording's YouTube Music album instead. Enable YouTube lyric sync separately with `ENABLE_PUBLIC_YOUTUBE_LYRIC_SYNC=true` for the existing public YouTube import account, and only for an authorized use of the lyrics. The local-audio lyric lookup settings do not enable YouTube lyric sync.

Set `LRC_RED_CONTACT_EMAIL` to a monitored project address to enable lrc.red for the same YouTube account. Chromo searches by title and artist, compares the duration, and credits the selected source. With **Prefer word-by-word timing** enabled, a verified word-timed result takes priority over line-timed lyrics. [lrc.red API](https://lrc.red/api)

Unison is independently opt-in for the same test account. Set `ENABLE_UNISON_LOOKUP=true` and `LYRIC_LOOKUP_USER_ID` in local or protected preview runtime bindings when your use meets the Unison data license and you have permission to display the lyrics. Enter the ISRC of the exact recording. Chromo sends the ISRC to Unison, checks the returned match, and links to the song and contributor next to the lyrics. A repeat lookup can send Unison's revision tag and reuse the result held in the current tab after Unison confirms it. Settings → Clear cache discards those copies. Both providers can run together without delaying the first usable result. [Unison API and caching](https://docs.betterlyrics.org/unison#caching) · [Unison data license](https://github.com/better-lyrics/unison/blob/master/LICENSE-DATA.md)

## Settings

Under Settings, choose which lyric sources to use and reorder the enabled sources within each timing tier. A disabled source stops participating in lookup and selection. Chromo keeps its existing pin so you can reuse it after re-enabling the source. Imported lyrics remain available. Settings also controls timing priority, default timing offset, motion, contrast, font fallback, and album background intensity. Save locally as a guest or sign in to store settings in the Chromo account. Bundled demo source pins, timing offsets, and theme choices sync for signed-in listeners after the account migration. Retry a failed song sync from Settings. Overrides for local recordings and imported lyrics stay in the current tab.

## Verification

```sh
npm run typecheck
npm run lint
npm test
npm run db:check
npm run build
npm run test:pages
npm run test:pages -- --preview
```

The integration suite uses in-memory PostgreSQL and locally signed Clerk fixtures, with Resend and Neon management HTTP mocked. The Pages smoke runs a separate credential-free build and Wrangler runtime.

Run the browser suite against a fresh local build.

```sh
npx playwright install chromium webkit
npm run test:browser
```

The suite covers demo playback, lyric and theme selection, local playlist pairing, and cover contrast at desktop, tablet, and two mobile widths in both engines. It uses generated audio and artwork. See the [CircleCI setup and cutover guide](docs/setup/CIRCLECI.md) for hosted verification and deployment. On Linux, use `npx playwright install --with-deps chromium webkit` if browser system dependencies are missing.

See the [architecture decisions](docs/adr) and [Figma frame references](docs/FIGMA_IMPLEMENTATION.md).

## Contributing and license

External contributions are closed for now. Approved contributors use the [maintainer workflow](CONTRIBUTING.md). The checked-in code and docs are under the [MIT License](LICENSE). See the [security policy](SECURITY.md) and [asset policy](docs/ASSETS.md).

The [Chromo mascot and favicon](public/licenses/chromo-mascot.txt) are proprietary. Replace `public/favicon.ico` with your own icon before publishing a site or distributing a build unless you have permission to use the artwork.
