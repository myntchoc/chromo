import { maxPlaylistExportBytes, savedPlaylist, savedPlaylistId } from "../shared/playlists";
import { version } from "../package.json";
import { preferencesPatch, type UserId } from "../shared/contracts";
import { type LyricCapabilities, lyricLookupRequest, unisonLookupRequest } from "../shared/lyric-lookup";
import { parsePlaylistLink, type PlaylistCapabilities, playlistImportRequest, playlistLimitHeader, playlistPublisherAlbumHeader, playlistStatusHeader, spotifyAuthorizationRequest } from "../shared/playlists";
import { publisherAlbumUrl, youtubeArtworkPlaylist, youtubeArtworkTrackLookup } from "../shared/open-album-artwork";
import { neonTypographyProviderRateGate } from "./db/typography-provider-state";
import { resolveOpenAlbumArtwork } from "./open-album-artwork";
import { resolveYoutubeAlbumArtwork } from "./youtube-album-artwork";
import { musicBrainzAccess } from "./typography-musicbrainz";
import { saveSongOverrides } from "../shared/song-overrides";
import { importApplePlaylist } from "./apple-playlists";
import { neonTypographyRepository } from "./db/typography";
import { handleTypography, typographyPrivatePaths, typographyPublicPaths } from "./typography-api";
import { authenticate } from "./auth";
import { neonRepository, type Repository, type SavedPreferences } from "./db/repository";
import { resendTestMailer, type TestMailer } from "./email";
import { appleMusicWebToken, type AuthEnv, type Env, type MailEnv, lyricLookupOwner, youtubeLyricLookupOwner, parseAuthEnv, parseDatabaseEnv, parseMailEnv, parsePlaylistImportEnv } from "./env";
import { lookupLrclib } from "./lrclib";
import { lookupLrcRed, lrcRedContact } from "./lrc-red";
import { readBoundedJson } from "./read-json";
import { consumePlaylistCursor, savePlaylistCursor } from "./playlist-import-cursor";
import { importSpotifyPlaylist, readSpotifyPlaylistBatch, spotifyAuthorization, type SpotifyImportState, spotifyImportState, spotifyRedirect } from "./spotify-playlists";
import { lookupUnison } from "./unison";
import { exchangeYoutubeCode, readAuthorizedYoutubePlaylist, youtubeImportState } from "./youtube-authorization";
import { importYoutubePlaylist } from "./youtube-playlists";

export interface ApiServices {
  authenticate(request: Request, env: AuthEnv): Promise<UserId | null>;
  repository(url: string): Repository;
  mailer(env: MailEnv): TestMailer;
  typography?: typeof neonTypographyRepository;
  playlistFetch?: typeof fetch;
  openArtworkRateGate?: typeof neonTypographyProviderRateGate;
  lookupLyrics?: typeof lookupLrclib;
  lookupUnison?: typeof lookupUnison;
  lookupLrcRed?: typeof lookupLrcRed;
}

const services: ApiServices = {
  authenticate,
  repository: neonRepository,
  mailer: resendTestMailer,
};

const methods = new Map([
  ...Array.from(typographyPublicPaths, (path): [string, string[]] => [path, ["GET"]]),
  ["/api/typography/override", ["GET", "PATCH"]],
  ["/api/typography/feedback", ["POST"]],
  ["/api/health", ["GET"]],
  ["/api/me", ["GET"]],
  ["/api/preferences", ["GET", "PATCH"]],
  ["/api/song-overrides", ["GET", "PATCH"]],
  ["/api/email/test", ["POST"]],
  ["/api/playlists/saved", ["GET", "PUT", "DELETE"]],
  ["/api/playlists/capabilities", ["GET"]],
  ["/api/playlists/import", ["POST"]],
  ["/api/playlists/open-artwork", ["POST"]],
  ["/api/lyrics/capabilities", ["GET"]],
  ["/api/lyrics/lookup", ["POST"]],
  ["/api/lyrics/unison", ["POST"]],
  ["/api/playlists/spotify/authorize", ["POST"]],
  ["/api/playlists/apple/authorize", ["POST"]],
  ["/api/playlists/youtube/authorize", ["POST"]],
]);

export async function handleApi(
  request: Request, env: Env, api = services, waitUntil?: (task: Promise<unknown>) => void,
): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);
  const path = url.pathname;
  const youtubeArtworkEnabled = env.ENABLE_YOUTUBE_ALBUM_ARTWORK === "true" && url.origin === env.APP_URL &&
    (env.APP_ENV === "preview" || env.APP_ENV === "production");
  const headers = new Headers({
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-request-id": requestId,
  });
  const error = (status: number, code: string) =>
    Response.json({ error: { code, requestId } }, { status, headers });
  const json = (body: object, status = 200) => Response.json(body, { status, headers });

  const allowedMethods = methods.get(path);
  const mail = path === "/api/email/test" ? parseMailEnv(env) : null;
  if (!allowedMethods || (path === "/api/email/test" && !mail)) return error(404, "not_found");
  if (!allowedMethods.includes(request.method)) {
    headers.set("allow", allowedMethods.join(", "));
    return error(405, "method_not_allowed");
  }
  if (path === "/api/health") return json({ status: "ok", version });
  if (typographyPublicPaths.has(path)) {
    const database = parseDatabaseEnv(env);
    if (!database.success) return error(503, "typography_unavailable");
    try {
      const queue = env.TYPOGRAPHY_RECOGNITION_QUEUE;
      return await handleTypography(
        request, (api.typography ?? neonTypographyRepository)(database.data.DATABASE_URL), headers, undefined,
        queue ? async (jobId) => { await queue.send(jobId); } : undefined,
        env.TAVILY_API_KEY && waitUntil ? { key: env.TAVILY_API_KEY, waitUntil } : undefined, youtubeArtworkEnabled,
      );
    } catch {
      console.warn(JSON.stringify({ event: "typography_request_failed", requestId, path }));
      return error(503, "typography_unavailable");
    }
  }
  if (!request.headers.has("authorization")) return error(401, "authentication_required");

  const auth = parseAuthEnv(env);
  if (!auth.success) return error(503, "authentication_unavailable");
  const origin = request.headers.get("origin");
  if (!auth.data.ALLOWED_ORIGINS.includes(url.origin) || (origin !== null && origin !== url.origin)) {
    return error(403, "origin_not_allowed");
  }
  try {
    const owner = await api.authenticate(request, auth.data);
    if (!owner) return error(401, "authentication_required");
    if (mail && !mail.success) return error(503, "email_unavailable");
    if (mail?.success && owner !== mail.data.EMAIL_TEST_USER_ID) return error(403, "forbidden");

    if (path === "/api/playlists/open-artwork") {
      const config = parsePlaylistImportEnv(env);
      const allowed = config?.owner === owner;
      const publicArtwork = config?.publicYouTubeForAll;
      if (!allowed && !(youtubeArtworkEnabled && publicArtwork)) return error(403, "forbidden");
      const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") return error(415, "unsupported_media_type");
      const input = await readBoundedJson(request, 512);
      const playlist = youtubeArtworkPlaylist.safeParse(input);
      const youtube = youtubeArtworkTrackLookup.safeParse(input).data ?? (playlist.success ? { playlistId: playlist.data } : undefined);
      const database = parseDatabaseEnv(env);
      const lookupSignal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
      if (youtube) {
        if (!youtubeArtworkEnabled) return error(404, "not_found");
        const cover = await resolveYoutubeAlbumArtwork(youtube, lookupSignal, api.playlistFetch)
          .catch(() => undefined);
        if (!cover) return json({ artwork: null });
        const typography = database.success ? await (api.typography ?? neonTypographyRepository)(database.data.DATABASE_URL)
          .registerOpenArtwork(cover.artwork, AbortSignal.any([request.signal, AbortSignal.timeout(4_000)]), api.playlistFetch, cover.bytes)
          .catch(() => undefined) : undefined;
        return json({ artwork: cover.artwork, videoIds: cover.videoIds, artworkOnlyVideoIds: cover.artworkOnlyVideoIds, typography });
      }
      if (!allowed) return error(403, "forbidden");
      const access = musicBrainzAccess.safeParse({
        mode: env.TYPOGRAPHY_MUSICBRAINZ_ACCESS, contact: env.TYPOGRAPHY_MUSICBRAINZ_CONTACT,
      });
      if (!access.success || !database.success) return error(503, "provider_not_configured");
      const link = publisherAlbumUrl.safeParse(input);
      if (!link.success) return error(400, "invalid_album_link");
      const release = await resolveOpenAlbumArtwork(link.data, {
        contact: access.data.contact,
        rateLimitGate: (api.openArtworkRateGate ?? neonTypographyProviderRateGate)(database.data.DATABASE_URL),
        signal: lookupSignal,
        fetcher: api.playlistFetch,
      });
      const artwork = release?.artwork;
      if (!artwork && lookupSignal.aborted) return error(503, "artwork_lookup_timeout");
      const typography = artwork && await (api.typography ?? neonTypographyRepository)(database.data.DATABASE_URL)
        .registerOpenArtwork(artwork, AbortSignal.any([request.signal, AbortSignal.timeout(4_000)]), api.playlistFetch)
        .catch(() => undefined);
      return json({ artwork: artwork ?? null, program: release?.program, typography });
    }

    if (path === "/api/playlists/capabilities" || path === "/api/playlists/import" || path === "/api/playlists/spotify/authorize" ||
      path === "/api/playlists/apple/authorize" || path === "/api/playlists/youtube/authorize") {
      const config = parsePlaylistImportEnv(env);
      const canonical = url.origin === auth.data.APP_URL;
      const redirect = canonical ? spotifyRedirect(url.origin) : null;
      const allowed = config?.owner === owner;
      const publicYouTube = config?.publicYouTubeForAll || (canonical && config?.publicYouTubePreview);
      const musicKitToken = () => canonical && config?.allowAppleLibrary && config.appleToken && appleMusicWebToken(env, url.origin);
      if (path === "/api/playlists/capabilities") {
        return json({
          spotify: Boolean(allowed && config?.spotifyClientId && redirect),
          youtubePublic: Boolean((allowed || publicYouTube) && config?.youtubeKey),
          youtubePrivate: Boolean(allowed && canonical && config?.youtubeOAuth),
          appleCatalog: Boolean(allowed && config?.appleToken),
          appleLibrary: Boolean(allowed && musicKitToken()),
        } satisfies PlaylistCapabilities);
      }
      if (!config) return error(503, "provider_not_configured");
      if (!allowed && !(publicYouTube && path === "/api/playlists/import")) return error(403, "forbidden");
      const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") return error(415, "unsupported_media_type");
      const body = await readBoundedJson(request, 4096);
      if (path === "/api/playlists/apple/authorize") {
        if (!canonical) return error(403, "origin_not_allowed");
        const developerToken = musicKitToken();
        return developerToken ? json({ developerToken }) : error(503, "provider_not_configured");
      }
      if (path === "/api/playlists/youtube/authorize") {
        if (!canonical) return error(403, "origin_not_allowed");
        return config.youtubeOAuth ? json({ clientId: config.youtubeOAuth.clientId }) : error(503, "provider_not_configured");
      }
      if (path === "/api/playlists/spotify/authorize") {
        if (!config.spotifyClientId) return error(503, "provider_not_configured");
        if (!redirect) return error(400, "spotify_redirect_unavailable");
        const start = spotifyAuthorizationRequest.safeParse(body);
        if (!start.success) return error(400, "invalid_spotify_authorization");
        return json({ url: spotifyAuthorization(config.spotifyClientId, redirect, start.data.state, start.data.challenge, start.data.resource) });
      }
      const payload = playlistImportRequest.safeParse(body);
      if (!payload.success) return error(400, "invalid_playlist");
      let link: ReturnType<typeof parsePlaylistLink>;
      try {
        link = parsePlaylistLink(payload.data.url);
      } catch {
        return error(400, "invalid_playlist");
      }
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
      const { spotifyGrant: grant, youtubeGrant, continuation } = payload.data;
      const youtubeCursor = continuation?.provider === "youtube" && "cursor" in continuation ? continuation.cursor : undefined;
      if (!allowed && (link.provider !== "youtube" || youtubeGrant || youtubeCursor)) return error(403, "forbidden");
      const appleLibrary = link.provider === "apple" && link.collection === "library";
      const musicUserToken = request.headers.get("music-user-token");
      let result: Awaited<ReturnType<typeof importYoutubePlaylist>> | null = null;
      if (grant && link.provider !== "spotify") return error(400, "invalid_playlist");
      if (youtubeGrant && (link.provider !== "youtube" || continuation)) return error(400, "invalid_playlist");
      if (continuation && continuation.provider !== link.provider) return error(400, "invalid_playlist");
      if (!appleLibrary && musicUserToken !== null) return error(400, "invalid_playlist");
      if (appleLibrary) {
        if (!config.allowAppleLibrary || !config.appleToken) return error(503, "provider_not_configured");
        if (url.origin !== auth.data.APP_URL) return error(403, "origin_not_allowed");
        if (!musicUserToken) return error(400, "apple_authorization_required");
        if (!/^[!-~]{1,4096}$/.test(musicUserToken) || musicUserToken.includes(",")) {
          return error(400, "invalid_apple_authorization");
        }
      }
      if (link.provider === "spotify" && config.spotifyClientId) {
        if (!redirect) return error(400, "spotify_redirect_unavailable");
        if (continuation && (grant || link.resource === "album")) return error(400, "invalid_playlist");
        const database = parseDatabaseEnv(env);
        const binding = { namespace: "spotify-import-v1", owner, playlistId: link.id } as const;
        const saveCursor = database.success ? (state: SpotifyImportState) =>
          savePlaylistCursor(api.repository(database.data.DATABASE_URL), binding, state) : undefined;
        if (continuation?.provider === "spotify") {
          if (!database.success) return error(503, "database_unavailable");
          const state = await consumePlaylistCursor(api.repository(database.data.DATABASE_URL), binding, continuation.cursor, spotifyImportState);
          if (!state) return error(422, "spotify_reauthorize");
          result = await readSpotifyPlaylistBatch(link.id, state, api.playlistFetch, signal, saveCursor);
        } else {
          if (!grant) return error(400, "spotify_reauthorize");
          result = await importSpotifyPlaylist(link.id, config.spotifyClientId, redirect, grant, api.playlistFetch, signal, saveCursor, link.resource);
        }
      } else if (link.provider === "youtube" && (youtubeGrant || youtubeCursor)) {
        if (!config.youtubeOAuth) return error(503, "provider_not_configured");
        if (url.origin !== auth.data.APP_URL || origin !== url.origin ||
          request.headers.get("x-requested-with") !== "XmlHttpRequest") return error(403, "origin_not_allowed");
        const database = parseDatabaseEnv(env);
        const binding = { namespace: "youtube-import-v1", owner, playlistId: link.id } as const;
        const saveCursor = database.success ? (state: { expiresAt: number }) =>
          savePlaylistCursor(api.repository(database.data.DATABASE_URL), binding, state) : undefined;
        if (youtubeGrant) {
          const exchange = await exchangeYoutubeCode(youtubeGrant.code, url.origin, config.youtubeOAuth, api.playlistFetch, signal);
          result = "code" in exchange ? { kind: "error", code: exchange.code }
            : await readAuthorizedYoutubePlaylist(link.id, exchange.state, api.playlistFetch, signal, saveCursor);
        } else if (youtubeCursor) {
          if (!database.success) return error(503, "database_unavailable");
          const state = await consumePlaylistCursor(api.repository(database.data.DATABASE_URL), binding, youtubeCursor, youtubeImportState);
          if (!state) return error(422, "youtube_reauthorize");
          result = await readAuthorizedYoutubePlaylist(link.id, state, api.playlistFetch, signal, saveCursor);
        }
      } else if (link.provider === "youtube" && config.youtubeKey) {
        result = await importYoutubePlaylist(link.id, config.youtubeKey, api.playlistFetch, signal,
          continuation?.provider === "youtube" && "pageToken" in continuation ? continuation.pageToken : undefined);
      } else if (link.provider === "apple" && config.appleToken) {
        result = await importApplePlaylist(link, config.appleToken, api.playlistFetch, signal,
          continuation?.provider === "apple" ? continuation.offset : undefined, musicUserToken ?? undefined);
      }
      if (!result) return error(503, "provider_not_configured");
      if (result.kind === "imported") {
        const { playlist, completion, continuation: next, issue } = result;
        // Older clients validate playlist entries with a strict schema.
        const extended = request.headers.get(playlistStatusHeader) === "extended";
        const omitArtwork = link.provider === "apple" && url.searchParams.get("include") !== "apple-artwork";
        const omitAlbum = link.provider === "youtube" && request.headers.get(playlistPublisherAlbumHeader) !== "1";
        const entries = extended && !omitArtwork && !omitAlbum ? playlist.entries : playlist.entries.map((entry) => ({
          ...entry,
          availability: !extended && entry.availability === "unsupported" ? "unavailable" : entry.availability,
          ...(omitArtwork && { appleArtwork: undefined }),
          ...(omitAlbum && entry.youtubeVideo?.publisherAlbumUrl && {
            youtubeVideo: { ...entry.youtubeVideo, publisherAlbumUrl: undefined },
          }),
        }));
        if (result.reachedImportLimit) headers.set(playlistLimitHeader, "reached");
        return json({ playlist: { ...playlist, entries }, completion, continuation: next, issue });
      }
      const status = {
        playlist_not_found: 404, playlist_forbidden: 403, playlist_changed: 409, provider_credentials_rejected: 502,
        provider_rate_limited: 429, provider_unavailable: 502, spotify_reauthorize: 422, youtube_reauthorize: 422,
      };
      return error(status[result.code], result.code);
    }

    if (path === "/api/lyrics/capabilities") {
      const youtube = url.searchParams.get("source") === "youtube";
      const youtubeOwner = youtube ? youtubeLyricLookupOwner(env) : undefined;
      return json({
        lrclib: (youtube ? youtubeOwner : lyricLookupOwner(env, "lrclib")) === owner,
        unison: !youtube && lyricLookupOwner(env, "unison") === owner,
        ...(lrcRedContact.safeParse(env.LRC_RED_CONTACT_EMAIL).success &&
          { "lrc-red": youtubeLyricLookupOwner(env) === owner }),
      } satisfies LyricCapabilities);
    }

    if (path === "/api/lyrics/lookup" || path === "/api/lyrics/unison") {
      const unison = path === "/api/lyrics/unison";
      const youtube = !unison && url.searchParams.get("source") === "youtube";
      const allowedOwner = youtube ? youtubeLyricLookupOwner(env) : lyricLookupOwner(env, unison ? "unison" : "lrclib");
      if (!allowedOwner) return error(503, "provider_not_configured");
      if (owner !== allowedOwner) return error(403, "forbidden");
      const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (type !== "application/json") return error(415, "unsupported_media_type");
      const body = await readBoundedJson(request, 4096);
      if (unison) {
        const query = unisonLookupRequest.safeParse(body);
        if (!query.success) return error(400, "invalid_recording");
        const result = await (api.lookupUnison ?? lookupUnison)(query.data,
          AbortSignal.any([request.signal, AbortSignal.timeout(6000)]));
        if (result.kind === "match" && result.lyrics.kind === "timed" && result.lyrics.untimedAnnotations &&
          url.searchParams.get("include") !== "untimed-annotations") {
          return json({ ...result, lyrics: { ...result.lyrics, untimedAnnotations: undefined } });
        }
        if ("retryAfterSeconds" in result) headers.set("retry-after", String(result.retryAfterSeconds));
        return json(result, result.kind === "rate_limited" ? 429 : result.kind === "pending" ? 503 : result.kind === "timeout" ? 504 : 200);
      }
      const query = lyricLookupRequest.safeParse(body);
      if (!query.success) return error(400, "invalid_recording");
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(6000)]);
      const useLrcRed = youtube && url.searchParams.get("provider") === "lrc-red";
      const contact = useLrcRed ? lrcRedContact.safeParse(env.LRC_RED_CONTACT_EMAIL).data : undefined;
      if (useLrcRed && !contact) return error(503, "provider_not_configured");
      const result = contact
        ? await (api.lookupLrcRed ?? lookupLrcRed)(query.data, contact, signal)
        : await (api.lookupLyrics ?? lookupLrclib)(query.data, signal);
      if (result.kind === "rate_limited") headers.set("retry-after", String(result.retryAfterSeconds));
      return json(result, result.kind === "rate_limited" ? 429 : result.kind === "timeout" ? 504 : 200);
    }

    const database = parseDatabaseEnv(env);
    if (!database.success) return error(503, "database_unavailable");
    if (typographyPrivatePaths.has(path)) {
      return await handleTypography(request, (api.typography ?? neonTypographyRepository)(database.data.DATABASE_URL), headers, owner);
    }
    const repository = api.repository(database.data.DATABASE_URL);
    if (path === "/api/me") {
      const createdAt = await repository.ensureProfile(owner);
      return json({ userId: owner, profileCreatedAt: createdAt.toISOString() });
    }
    if (path === "/api/playlists/saved") {
      if (request.method === "GET") {
        const after = url.searchParams.get("after");
        if (after !== null && !savedPlaylistId.safeParse(after).success) return error(400, "invalid_playlist_cursor");
        const items = await repository.listSavedPlaylists(owner, after ?? undefined);
        return json({ items: items.slice(0, 10), after: items.length > 10 ? items[9]?.key : undefined });
      }
      if (request.method === "DELETE") {
        const key = savedPlaylistId.safeParse(url.searchParams.get("key"));
        if (!key.success) return error(400, "invalid_playlist_id");
        await repository.deleteSavedPlaylist(owner, key.data);
      } else {
        const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
        if (contentType !== "application/json") return error(415, "unsupported_media_type");
        const item = savedPlaylist.safeParse(await readBoundedJson(request, maxPlaylistExportBytes + 128));
        if (!item.success) return error(400, "invalid_saved_playlist");
        await repository.savePlaylist(owner, item.data);
      }
      return new Response(null, { status: 204, headers });
    }
    if (path === "/api/song-overrides") {
      if (request.method === "GET") return json(await repository.getSongOverrides(owner));
      const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") return error(415, "unsupported_media_type");
      const patch = saveSongOverrides.safeParse(await readBoundedJson(request, 4096));
      if (!patch.success) return error(400, "invalid_song_overrides");
      return json(await repository.saveSongOverrides(owner, patch.data.changes, patch.data.initialize));
    }
    if (mail?.success) {
      const key = `chromo/test/${mail.data.EMAIL_TEST_RUN_ID}`;
      const reservation = await repository.reserveTestEmail(owner, key);
      if (!reservation.created) return json({ status: reservation.status });
      const result = await api.mailer(mail.data).send(key);
      if (result.kind === "unknown") return error(502, "email_outcome_unknown");
      if (result.kind === "rejected") {
        await repository.recordTestEmail(key, { status: "failed" });
        return error(502, "email_rejected");
      }
      await repository.recordTestEmail(key, { status: "accepted", messageId: result.messageId });
      return json({ status: "accepted" }, 202);
    }
    const preferenceView = url.searchParams.get("view");
    function preferenceResponse(saved: SavedPreferences) {
      if (preferenceView === "studio") return json(saved);
      const { disabledLyricProviders: _disabled, ...readability } = saved;
      if (preferenceView === "readability") return json(readability);
      const { highContrast: _contrast, preferReadingFont: _font, ...original } = readability;
      return json(original);
    }
    if (request.method === "GET") return preferenceResponse(await repository.getPreferences(owner));

    const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json") return error(415, "unsupported_media_type");
    const patch = preferencesPatch.safeParse(await readBoundedJson(request, 4096));
    if (!patch.success) return error(400, "invalid_preferences");
    return preferenceResponse(await repository.updatePreferences(owner, patch.data));
  } catch {
    console.error(JSON.stringify({ event: "api_failure", route: path, requestId }));
    return error(500, "internal_error");
  }
}
