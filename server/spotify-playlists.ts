import { z } from "zod";
import { recordingIsrc } from "../shared/lyric-lookup";
import { type ExportedPlaylist, maxLivePlaylistEntries, playlistAlbumReference, type SpotifyGrant } from "../shared/playlists";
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
  explicit: z.boolean().optional(),
  external_ids: z.object({ isrc: z.unknown().optional() }).nullish(),
  restrictions: z.object({ reason: z.string().optional() }).optional(),
});
const spotifyPage = z.object({
  offset: z.number().int().nonnegative(),
  items: z.array(z.object({ item: item.nullish(), track: item.nullish(), is_local: z.boolean().optional() })).max(pageSize),
  next: z.string().max(2048).nullable(),
});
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
  expires_in: z.number().int().positive().optional(),
});

type SpotifyReply = { kind: "ok"; payload: unknown } | { kind: "error"; code: PlaylistImportError };
type SaveCursor = (state: SpotifyImportState) => Promise<string>;

export function spotifyRedirect(origin: string): string | null {
  const url = new URL("/import/spotify", origin);
  return url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1") ? url.href : null;
}

export function spotifyAuthorization(clientId: string, redirect: string, state: string, challenge: string) {
  const url = new URL("/authorize", accounts);
  url.search = new URLSearchParams({
    response_type: "code", client_id: clientId, redirect_uri: redirect,
    scope: "playlist-read-private playlist-read-collaborative", state,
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

export async function importSpotifyPlaylist(
  id: string, clientId: string, redirect: string, grant: SpotifyGrant, fetcher = fetch,
  signal = AbortSignal.timeout(8000), saveCursor?: SaveCursor,
): Promise<PlaylistImport> {
  const startedAt = Date.now();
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
  if (!decoded.success) return { kind: "error", code: "provider_unavailable" };
  const expiresAt = startedAt + Math.min(maxImportAgeMs, (decoded.data.expires_in ?? 0) * 1000);
  return readSpotifyPlaylistBatch(id, { accessToken: decoded.data.access_token, expiresAt, offset: 0 },
    fetcher, signal, saveCursor);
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
      const track = row.item ?? row.track;
      const unsupported = row.is_local || (track?.type !== undefined && track.type !== "track");
      const listed = !unsupported && track?.type === "track" && track.id && track.name &&
        track.is_playable !== false && !track.restrictions?.reason;
      const artist = track?.artists?.map(({ name }) => name).join(", ").slice(0, 300);
      playlist.entries.push({
        source: "spotify", id: track?.id ?? `${id}:${offset + position}`, title: track?.name ?? "Unavailable track",
        artist: artist || undefined, album: track?.album?.name, durationMs: track?.duration_ms, explicit: track?.explicit,
        albumReference: listed ? playlistAlbumReference.safeParse({ provider: "spotify", id: track.album?.id }).data : undefined,
        isrc: listed ? recordingIsrc.safeParse(track.external_ids?.isrc).data : undefined,
        availability: unsupported ? "unsupported" : listed ? "listed" : "unavailable",
      });
    }
    if (page.data.next === null) {
      complete = true;
      break;
    }
    const next = URL.parse(page.data.next);
    const nextOffsets = next?.searchParams.getAll("offset") ?? [];
    const nextOffset = nextOffsets[0];
    if (next?.origin !== api || next.pathname !== itemsPath || next.username || next.password || next.hash ||
      nextOffsets.length !== 1 || !nextOffset || !/^\d{1,9}$/.test(nextOffset) ||
      Number(nextOffset) !== offset + page.data.items.length || !page.data.items.length) return partialOrError("provider_unavailable");
    offset = Number(nextOffset);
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
