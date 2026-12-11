import { z } from "zod";
import { appleMusicTrackUrl, applePlaylistAlbumReference, applePlaylistArtwork, type ExportedPlaylist, type PlaylistLink } from "../shared/playlists";
import { maxPlaylistPagesPerRequest, playlistBatchBudgetMs, type PlaylistImport, type PlaylistImportError } from "./playlist-import";

const appleOrigin = "https://api.music.apple.com";
const pageSize = 250;
const shortText = z.string().trim().min(1).max(300);
const playlistMetadata = z.object({
  data: z.array(z.object({
    id: shortText,
    type: z.enum(["playlists", "library-playlists"]),
    attributes: z.object({ name: shortText }),
  })).max(1),
});
const tracksPage = z.object({
  data: z.array(z.object({
    id: shortText,
    type: shortText,
    attributes: z.nullish(z.object({
      name: shortText.optional(),
      artistName: shortText.optional(),
      albumName: shortText.optional(),
      durationInMillis: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
      isrc: z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/).optional(),
      url: z.unknown().optional(),
      artwork: z.unknown().optional(),
    })),
  })).max(pageSize),
  next: z.string().min(1).max(2048).optional(),
});
type AppleResponse = { kind: "ok"; payload: unknown } | { kind: "error"; code: PlaylistImportError };
type AppleLink = Extract<PlaylistLink, { provider: "apple" }>;

async function appleRequest(target: URL, token: string, fetcher: typeof fetch, signal: AbortSignal, musicUserToken?: string): Promise<AppleResponse> {
  try {
    const response = await fetcher(target, {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        ...(musicUserToken ? { "music-user-token": musicUserToken } : {}),
      },
      redirect: "error",
      signal,
    });
    if (response.ok) return { kind: "ok", payload: await response.json() };
    if (response.status === 401) return { kind: "error", code: "provider_credentials_rejected" };
    if (response.status === 403) return { kind: "error", code: "playlist_forbidden" };
    if (response.status === 404) return { kind: "error", code: "playlist_not_found" };
    if (response.status === 429) return { kind: "error", code: "provider_rate_limited" };
  } catch {
    return { kind: "error", code: "provider_unavailable" };
  }
  return { kind: "error", code: "provider_unavailable" };
}

function nextOffset(next: string, tracksPath: string, offset: number) {
  if (!next.startsWith(`${tracksPath}?`)) return null;
  const url = URL.parse(next, appleOrigin);
  if (!url || url.origin !== appleOrigin || url.pathname !== tracksPath || url.hash) return null;
  const values = url.searchParams.getAll("offset");
  const value = values[0];
  if (values.length !== 1 || !value || !/^\d{1,9}$/.test(value)) return null;
  const parsed = Number(value);
  return parsed > offset ? parsed : null;
}

export async function importApplePlaylist(
  link: AppleLink, token: string, fetcher = fetch, signal = AbortSignal.timeout(8000), offset = 0, musicUserToken?: string,
): Promise<PlaylistImport> {
  const library = link.collection === "library";
  if (library !== Boolean(musicUserToken)) return { kind: "error", code: "playlist_forbidden" };
  const yieldAt = Date.now() + playlistBatchBudgetMs;
  const id = encodeURIComponent(link.id);
  const rootPath = library ? `/v1/me/library/playlists/${id}` : `/v1/catalog/${encodeURIComponent(link.storefront)}/playlists/${id}`;
  const trackTypes = library ? ["library-songs", "library-music-videos"] : ["songs", "music-videos"];
  const root = new URL(rootPath, appleOrigin);
  const result = await appleRequest(root, token, fetcher, signal, musicUserToken);
  if (result.kind === "error") return result;
  const metadata = playlistMetadata.safeParse(result.payload);
  if (!metadata.success) return { kind: "error", code: "provider_unavailable" };
  const resource = metadata.data.data[0];
  if (!resource) return { kind: "error", code: "playlist_not_found" };
  if (resource.id !== link.id || resource.type !== (library ? "library-playlists" : "playlists")) {
    return { kind: "error", code: "provider_unavailable" };
  }

  const tracksPath = `${rootPath}/tracks`;
  const playlist: ExportedPlaylist = {
    title: resource.attributes.name,
    origin: { provider: "apple", id: link.id, storefront: link.storefront },
    entries: [],
  };
  const partialOrError = (code: PlaylistImportError): PlaylistImport => playlist.entries.length
    ? { kind: "imported", playlist, completion: "partial", issue: code }
    : { kind: "error", code };
  for (let page = 0; page < maxPlaylistPagesPerRequest; page++) {
    const target = new URL(tracksPath, appleOrigin);
    target.searchParams.set("limit", String(library ? 100 : pageSize));
    if (offset) target.searchParams.set("offset", String(offset));
    const response = await appleRequest(target, token, fetcher, signal, musicUserToken);
    if (response.kind === "error") return partialOrError(response.code);
    const parsed = tracksPage.safeParse(response.payload);
    if (!parsed.success) return partialOrError("provider_unavailable");
    for (const track of parsed.data.data) {
      const supported = trackTypes.includes(track.type);
      const listed = supported && Boolean(track.attributes?.name);
      const song = track.type === "songs" || track.type === "library-songs";
      const appleMusicUrl = listed && !library ? appleMusicTrackUrl(track.attributes?.url, track.id, link.storefront) : undefined;
      playlist.entries.push({
        source: "apple", id: track.id, title: track.attributes?.name ?? "Unavailable track",
        artist: track.attributes?.artistName, album: track.attributes?.albumName,
        durationMs: track.attributes?.durationInMillis, isrc: track.attributes?.isrc,
        appleMusicUrl,
        albumReference: song ? applePlaylistAlbumReference(appleMusicUrl, track.id, link.storefront) : undefined,
        appleArtwork: listed && song ? applePlaylistArtwork.safeParse(track.attributes?.artwork).data : undefined,
        availability: !supported ? "unsupported" : listed ? "listed" : "unavailable",
      });
    }
    if (!parsed.data.next) return { kind: "imported", playlist, completion: "complete" };
    const advanced = nextOffset(parsed.data.next, tracksPath, offset);
    if (advanced === null || !parsed.data.data.length) return partialOrError("provider_unavailable");
    offset = advanced;
    if (Date.now() >= yieldAt) break;
  }
  return { kind: "imported", playlist, completion: "partial", continuation: { provider: "apple", offset } };
}
