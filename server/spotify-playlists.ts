import { z } from "zod";
import { recordingIsrc } from "../shared/lyric-lookup";
import { type ExportedPlaylist, maxLivePlaylistEntries, playlistAlbumReference, type PlaylistEntry, type SpotifyGrant } from "../shared/playlists";
import { maxPlaylistPagesPerRequest, playlistBatchBudgetMs, type PlaylistImport, type PlaylistImportError } from "./playlist-import";

const accounts = "https://accounts.spotify.com";
const api = "https://api.spotify.com";
const pageSize = 50;
const maxImportAgeMs = 10 * 60 * 1000;

const text = z.string().trim().min(1).max(300);
const spotifyMetadata = z.object({ id: text, name: text, snapshot_id: text.optional() });
const item = z.object({
  id: text.nullish(), name: text.optional(), type: z.string().optional(),
  artists: z.array(z.object({ name: text })).max(50).optional(),
  album: z.object({ name: text, id: z.unknown().optional() }).optional(),
  duration_ms: z.number().int().positive().optional(),
  is_playable: z.boolean().optional(),
  explicit: z.boolean().optional(), is_local: z.boolean().optional(),
  external_ids: z.object({ isrc: z.unknown().optional() }).nullish(),
  restrictions: z.object({ reason: z.string().optional() }).optional(),
});
const spotifyPage = z.object({
  offset: z.number().int().nonnegative(),
  items: z.array(z.object({ item: item.nullish(), track: item.nullish(), is_local: z.boolean().optional() })).max(pageSize),
  next: z.string().max(2048).nullable(),
});
const spotifyAlbumPage = spotifyPage.extend({ items: z.array(item.nullable()).max(pageSize) });
const spotifyAlbum = z.object({ id: text, name: text, tracks: spotifyAlbumPage });

export const spotifyImportState = z.strictObject({
  accessToken: z.string().regex(/^[A-Za-z0-9._~-]{1,2048}$/),
  expiresAt: z.number().int().positive(),
  snapshotId: text,
  offset: z.number().int().positive().max(maxLivePlaylistEntries),
});
export type SpotifyImportState = z.infer<typeof spotifyImportState>;
const tokenEnvelope = z.object({
  access_token: spotifyImportState.shape.accessToken,
  token_type: z.literal("Bearer"),
  scope: z.string().optional(),
  expires_in: z.number().int().positive().optional(),
});

type SpotifyReply = { kind: "ok"; payload: unknown } | { kind: "error"; code: PlaylistImportError };
type SaveCursor = (state: SpotifyImportState) => Promise<string>;

export function spotifyRedirect(origin: string): string | null {
  const url = new URL("/import/spotify", origin);
  return url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1") ? url.href : null;
}

export function spotifyAuthorization(clientId: string, redirect: string, state: string, challenge: string, resource?: "album" | "playback") {
  const url = new URL("/authorize", accounts);
  url.search = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: redirect,
    ...(resource === "playback" ? { scope: "streaming user-read-private user-read-email user-modify-playback-state" }
      : resource !== "album" ? { scope: "playlist-read-private playlist-read-collaborative" } : {}), state,
    code_challenge_method: "S256", code_challenge: challenge,
  }).toString();
  return url.href;
}

async function request(target: URL, options: RequestInit, fetcher: typeof fetch): Promise<SpotifyReply> {
  try {
    const response = await fetcher(target, { ...options, redirect: "error" });
    if (response.ok) return { kind: "ok", payload: await response.json() };
    if (response.status === 401 || (response.status === 400 && target.origin === accounts)) {
      return { kind: "error", code: "spotify_reauthorize" };
    }
    if (response.status === 403) return { kind: "error", code: "playlist_forbidden" };
    if (response.status === 404) return { kind: "error", code: "playlist_not_found" };
    if (response.status === 429) return { kind: "error", code: "provider_rate_limited" };
  } catch {
    return { kind: "error", code: "provider_unavailable" };
  }
  return { kind: "error", code: "provider_unavailable" };
}

export async function exchangeSpotifyGrant(clientId: string, redirect: string, grant: SpotifyGrant,
  fetcher: typeof fetch, signal: AbortSignal) {
  const token = await request(new URL("/api/token", accounts), {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: clientId, redirect_uri: redirect,
      code: grant.code, code_verifier: grant.verifier,
    }),
    signal,
  }, fetcher);
  if (token.kind === "error") return token;
  const decoded = tokenEnvelope.safeParse(token.payload);
  if (!decoded.success) return { kind: "error", code: "provider_unavailable" } as const;
  return { kind: "ok", token: decoded.data } as const;
}

export async function importSpotifyPlaylist(
  id: string, clientId: string, redirect: string, grant: SpotifyGrant, fetcher = fetch,
  signal = AbortSignal.timeout(8000), saveCursor?: SaveCursor, resource?: "album",
): Promise<PlaylistImport> {
  const startedAt = Date.now();
  const result = await exchangeSpotifyGrant(clientId, redirect, grant, fetcher, signal);
  if (result.kind === "error") return result;
  if (resource === "album") return readSpotifyAlbum(id, result.token.access_token, fetcher, signal);
  const expiresAt = startedAt + Math.min(maxImportAgeMs, (result.token.expires_in ?? 0) * 1000);
  return readSpotifyPlaylistBatch(id, { accessToken: result.token.access_token, expiresAt, offset: 0 },
    fetcher, signal, saveCursor);
}

function spotifyEntry(
  track: z.infer<typeof item> | null | undefined, fallbackId: string, local?: boolean, album = track?.album,
): PlaylistEntry {
  const unsupported = local || track?.is_local || (track?.type !== undefined && track.type !== "track");
  const listed = !unsupported && track?.type === "track" && track.id && track.name &&
    track.is_playable !== false && !track.restrictions?.reason;
  const artist = track?.artists?.map(({ name }) => name).join(", ").slice(0, 300);
  return {
    source: "spotify", id: track?.id ?? fallbackId, title: track?.name ?? "Unavailable track",
    artist: artist || undefined, album: album?.name, durationMs: track?.duration_ms, explicit: track?.explicit,
    albumReference: listed ? playlistAlbumReference.safeParse({ provider: "spotify", id: album?.id }).data : undefined,
    isrc: listed ? recordingIsrc.safeParse(track.external_ids?.isrc).data : undefined,
    availability: unsupported ? "unsupported" : listed ? "listed" : "unavailable",
  };
}

function spotifyNextOffset(link: string, path: string, offset: number, count: number) {
  const next = URL.parse(link);
  const offsets = next?.searchParams.getAll("offset") ?? [];
  const nextOffset = offsets[0];
  if (next?.origin !== api || next.pathname !== path || next.username || next.password || next.hash ||
    offsets.length !== 1 || !nextOffset || !/^\d{1,9}$/.test(nextOffset) || !count || Number(nextOffset) !== offset + count) return;
  return Number(nextOffset);
}

async function readSpotifyAlbum(id: string, token: string, fetcher: typeof fetch, signal: AbortSignal): Promise<PlaylistImport> {
  const yieldAt = Date.now() + playlistBatchBudgetMs;
  const auth = { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal };
  const path = `/v1/albums/${encodeURIComponent(id)}`;
  const response = await request(new URL(path, api), auth, fetcher);
  if (response.kind === "error") return response;
  const metadata = spotifyAlbum.safeParse(response.payload);
  if (!metadata.success || metadata.data.id !== id || metadata.data.tracks.offset !== 0) {
    return { kind: "error", code: "provider_unavailable" };
  }
  const { name, tracks } = metadata.data;
  const playlist: ExportedPlaylist = { title: name, origin: { provider: "spotify", id, resource: "album" }, entries: [] };
  const partialOrError = (code: PlaylistImportError): PlaylistImport => playlist.entries.length
    ? { kind: "imported", playlist, completion: "partial", issue: code }
    : { kind: "error", code };
  const itemsPath = `${path}/tracks`;
  let page = tracks;
  for (let index = 0; index < maxPlaylistPagesPerRequest; index++) {
    playlist.entries.push(...page.items.map((track, position) =>
      spotifyEntry(track, `${id}:${page.offset + position}`, undefined, { name, id })));
    if (page.next === null) return { kind: "imported", playlist, completion: "complete" };
    // shortcut: albums use one bounded batch until album-specific cursor support is needed.
    if (index + 1 === maxPlaylistPagesPerRequest) break;
    if (Date.now() >= yieldAt) return partialOrError("provider_unavailable");
    const offset = spotifyNextOffset(page.next, itemsPath, page.offset, page.items.length);
    if (offset === undefined) return partialOrError("provider_unavailable");
    const target = new URL(itemsPath, api);
    target.searchParams.set("limit", String(pageSize));
    target.searchParams.set("offset", String(offset));
    const batch = await request(target, auth, fetcher);
    if (batch.kind === "error") return partialOrError(batch.code);
    const next = spotifyAlbumPage.safeParse(batch.payload);
    if (!next.success || next.data.offset !== offset) return partialOrError("provider_unavailable");
    page = next.data;
  }
  return { kind: "imported", playlist, completion: "partial", reachedImportLimit: true };
}

export async function readSpotifyPlaylistBatch(
  id: string, state: SpotifyImportState | { accessToken: string; expiresAt: number; offset: 0; snapshotId?: never },
  fetcher = fetch, signal = AbortSignal.timeout(8000), saveCursor?: SaveCursor,
): Promise<PlaylistImport> {
  const yieldAt = Date.now() + playlistBatchBudgetMs;
  const auth = { headers: { authorization: `Bearer ${state.accessToken}`, accept: "application/json" }, signal };
  const path = `/v1/playlists/${encodeURIComponent(id)}`;
  const itemsPath = `${path}/items`;
  const meta = new URL(path, api);
  meta.searchParams.set("fields", "id,name,snapshot_id");
  const metadata = await request(meta, auth, fetcher);
  if (metadata.kind === "error") return metadata;
  const details = spotifyMetadata.safeParse(metadata.payload);
  if (!details.success || details.data.id !== id) return { kind: "error", code: "provider_unavailable" };
  const snapshotId = details.data.snapshot_id;
  if (state.snapshotId && snapshotId !== state.snapshotId) return { kind: "error", code: "playlist_changed" };

  const playlist: ExportedPlaylist = { title: details.data.name, origin: { provider: "spotify", id }, entries: [] };
  const partialOrError = (code: PlaylistImportError): PlaylistImport => playlist.entries.length && !state.snapshotId
    ? { kind: "imported", playlist, completion: "partial", issue: code }
    : { kind: "error", code };
  let offset = state.offset;
  let complete = false;
  for (let index = 0; index < maxPlaylistPagesPerRequest; index++) {
    const target = new URL(itemsPath, api);
    target.searchParams.set("limit", String(pageSize));
    target.searchParams.set("offset", String(offset));
    target.searchParams.set("fields",
      "offset,next,items(is_local,item(id,name,type,artists(name),album(id,name),duration_ms,is_playable,restrictions(reason),explicit,external_ids(isrc)))");
    const response = await request(target, auth, fetcher);
    if (response.kind === "error") return partialOrError(response.code);
    const page = spotifyPage.safeParse(response.payload);
    if (!page.success || page.data.offset !== offset) return partialOrError("provider_unavailable");
    for (const [position, row] of page.data.items.entries()) {
      playlist.entries.push(spotifyEntry(row.item ?? row.track, `${id}:${offset + position}`, row.is_local));
    }
    if (page.data.next === null) {
      complete = true;
      break;
    }
    const nextOffset = spotifyNextOffset(page.data.next, itemsPath, offset, page.data.items.length);
    if (nextOffset === undefined) return partialOrError("provider_unavailable");
    offset = nextOffset;
    if (offset >= maxLivePlaylistEntries || Date.now() >= yieldAt) break;
  }
  if (snapshotId && saveCursor && (offset > 0 || !complete)) {
    const updated = await request(meta, auth, fetcher);
    if (updated.kind === "error") return partialOrError(updated.code);
    const revision = spotifyMetadata.safeParse(updated.payload);
    if (!revision.success || revision.data.id !== id) return partialOrError("provider_unavailable");
    if (revision.data.snapshot_id !== snapshotId) return { kind: "error", code: "playlist_changed" };
  }
  if (complete) return { kind: "imported", playlist, completion: "complete" };
  if (saveCursor && snapshotId && offset < maxLivePlaylistEntries) {
    if (Date.now() >= state.expiresAt) return partialOrError("spotify_reauthorize");
    try {
      signal.throwIfAborted();
      const cursor = await saveCursor({ ...state, snapshotId, offset });
      return { kind: "imported", playlist, completion: "partial", continuation: { provider: "spotify", cursor } };
    } catch {
      // Keep the verified rows when the handoff cannot be stored.
      return { kind: "imported", playlist, completion: "partial", issue: "provider_unavailable" };
    }
  }
  return { kind: "imported", playlist, completion: "partial", ...(offset >= maxLivePlaylistEntries && { reachedImportLimit: true }) };
}
