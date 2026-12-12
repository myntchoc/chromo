import { z } from "zod";
import { publisherAlbumUrl } from "./open-album-artwork";

export const playlistProvider = z.enum(["spotify", "youtube", "apple"]);
export type PlaylistProvider = z.infer<typeof playlistProvider>;

export const playlistCapabilities = z.strictObject({
  spotify: z.boolean(),
  youtubePublic: z.boolean(),
  youtubePrivate: z.boolean(),
  appleCatalog: z.boolean(),
  appleLibrary: z.boolean(),
});
export type PlaylistCapabilities = z.infer<typeof playlistCapabilities>;

export type PlaylistLink =
  | { provider: "spotify"; id: string; resource?: "album" }
  | { provider: "youtube"; id: string }
  | { provider: "apple"; id: string; storefront: string; collection: "catalog" | "library" };

export function parsePlaylistLink(input: string): PlaylistLink {
  const url = input.length <= 2048 ? URL.parse(input.trim()) : null;
  if (url?.protocol !== "https:" || url.username || url.password || url.port) {
    throw new Error("Enter a valid HTTPS playlist URL.");
  }
  if (url.hostname === "open.spotify.com") {
    const match = /^\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(playlist|album)\/([a-z0-9]{22})\/?$/i.exec(url.pathname);
    if (match?.[2]) return { provider: "spotify", id: match[2],
      ...(match[1]?.toLowerCase() === "album" && { resource: "album" }) };
    throw new Error("Use a Spotify playlist or album link.");
  }
  if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname)) {
    const id = url.searchParams.get("list");
    if (!id || !/^\/(?:playlist|watch)\/?$/.test(url.pathname)) {
      throw new Error("Use a YouTube or YouTube Music playlist link.");
    }
    if (/^(?:RD|UL|LM|WL|LL)/.test(id)) {
      throw new Error("YouTube Music mixes, radio and personal collections are unsupported. Try a standard playlist.");
    }
    if (/^[a-z0-9_-]{13,80}$/i.test(id)) return { provider: "youtube", id };
    throw new Error("The YouTube playlist ID is invalid.");
  }
  if (url.hostname === "music.apple.com") {
    const match = url.pathname.match(/^\/([a-zA-Z]{2})\/playlist\/(?:[^/]+\/)?(pl\.[a-zA-Z0-9.-]+|p\.[a-zA-Z0-9-]+)\/?$/);
    if (match?.[1] && match[2]) {
      const id = match[2];
      return { provider: "apple", id, storefront: match[1].toLowerCase(), collection: id.startsWith("p.") ? "library" : "catalog" };
    }
    throw new Error("Use an Apple Music playlist link that contains its storefront.");
  }
  throw new Error("Use a playlist link from Spotify, YouTube Music, YouTube or Apple Music.");
}

const shortText = z.string().trim().min(1).max(300);
export const applePlaylistArtwork = z.object({
  url: z.string().max(2048).regex(
    /^https:\/\/(?:is\d+(?:-ssl)?|a\d+)\.mzstatic\.com\/image\/thumb\/[^\s\\?#{}]+\/\{w\}x\{h\}[a-z0-9]*\.(?:jpe?g|png|webp)$/i,
  ),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
});
const appleAlbumReference = z.strictObject({
  provider: z.literal("apple"),
  id: z.string().regex(/^\d{1,30}$/),
  storefront: z.string().regex(/^[a-z]{2}$/),
});
export const playlistAlbumReference = z.discriminatedUnion("provider", [
  z.strictObject({ provider: z.literal("spotify"), id: z.string().regex(/^[A-Za-z0-9]{22}$/) }),
  appleAlbumReference,
]);

const playlistEntries = z.array(z.strictObject({
  source: playlistProvider,
  id: shortText,
  title: shortText,
  artist: shortText.optional(),
  album: shortText.optional(),
  albumReference: playlistAlbumReference.optional(),
  durationMs: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  isrc: z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/).optional(),
  appleMusicUrl: z.string().max(2048).optional(),
  appleArtwork: applePlaylistArtwork.optional(),
  channel: shortText.optional(),
  youtubeVideo: z.strictObject({
    publisherAlbumUrl: publisherAlbumUrl.optional(),
    embedAllowed: z.boolean().optional(),
    broadcast: z.enum(["live", "upcoming"]).optional(),
  }).optional(),
  explicit: z.boolean().optional(),
  availability: z.enum(["listed", "unavailable", "unsupported"]),
}).refine((entry) => !entry.albumReference || entry.source === entry.albumReference.provider));
const exportedPlaylist = z.strictObject({
  title: shortText,
  origin: z.discriminatedUnion("provider", [
    z.strictObject({ provider: z.literal("apple"), id: shortText, storefront: z.string().regex(/^[a-z]{2}$/) }),
    z.strictObject({ provider: z.literal("youtube"), id: shortText }),
    z.strictObject({ provider: z.literal("spotify"), id: z.string().regex(/^[A-Za-z0-9]{22}$/), resource: z.literal("album").optional() }),
  ]).optional(),
  entries: playlistEntries.max(5000),
});

export type ExportedPlaylist = z.infer<typeof exportedPlaylist>;
export type PlaylistEntry = ExportedPlaylist["entries"][number];
export const maxPlaylistExportBytes = 1024 * 1024;

export const savedPlaylistId = z.uuid();
export const savedPlaylist = z.strictObject({ key: savedPlaylistId, playlist: exportedPlaylist });
export type SavedPlaylist = z.infer<typeof savedPlaylist>;
export const savedPlaylistsPage = z.strictObject({
  items: z.array(savedPlaylist).max(10),
  after: savedPlaylistId.optional(),
});

export function playlistOriginUrl(origin: NonNullable<ExportedPlaylist["origin"]>): string {
  const id = encodeURIComponent(origin.id);
  switch (origin.provider) {
    case "spotify": return `https://open.spotify.com/${origin.resource ?? "playlist"}/${id}`;
    case "youtube": return `https://music.youtube.com/playlist?list=${id}`;
    case "apple": return `https://music.apple.com/${origin.storefront}/playlist/${id}`;
  }
}

export function appleMusicTrackUrl(value: unknown, id: string, storefront: string): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || !/^\d+$/.test(id)) return;
  const url = URL.parse(value);
  if (url?.origin !== "https://music.apple.com" || url.username || url.password) return;
  const path = /^\/([a-z]{2})\/(song|album|music-video)\/(?:[^/]+\/)?(\d+)\/?$/.exec(url.pathname);
  if (!path || path[1] !== storefront) return;
  if (path[2] === "album") {
    const track = url.searchParams.getAll("i");
    if (track.length !== 1 || track[0] !== id) return;
    return `${url.origin}${url.pathname}?i=${id}`;
  }
  if (path[3] === id) return `${url.origin}${url.pathname}`;
}

export function applePlaylistAlbumReference(trackUrl: string | undefined, trackId: string, storefront?: string) {
  const link = trackUrl ? URL.parse(trackUrl) : null;
  const album = link && /^\/([a-z]{2})\/album\/(?:[^/]+\/)?(\d+)\/?$/.exec(link.pathname);
  if (!album?.[1] || !appleMusicTrackUrl(trackUrl, trackId, storefront ?? album[1])) return;
  return appleAlbumReference.safeParse({ provider: "apple", id: album[2], storefront: album[1] }).data;
}

export function playlistEntryUrl(entry: PlaylistEntry, origin: ExportedPlaylist["origin"]): string | undefined {
  if (entry.availability !== "listed" || origin?.provider !== entry.source) return;
  if (origin.provider === "apple") return appleMusicTrackUrl(entry.appleMusicUrl, entry.id, origin.storefront);
  if (origin.provider === "spotify" && /^[A-Za-z0-9]{22}$/.test(entry.id)) return `https://open.spotify.com/track/${entry.id}`;
  if (origin.provider === "youtube" && /^[A-Za-z0-9_-]{11}$/.test(entry.id)) return `https://www.youtube.com/watch?v=${entry.id}`;
}

export function parsePlaylistExport(text: string): ExportedPlaylist {
  try {
    return exportedPlaylist.parse(JSON.parse(text.replace(/^\ufeff/, "")));
  } catch {
    throw new Error("The file does not match the Chromo playlist export format.");
  }
}

const spotifyCode = z.string().regex(/^[A-Za-z0-9._~-]{1,2048}$/);
const spotifyVerifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const spotifyGrant = z.strictObject({ code: spotifyCode, verifier: spotifyVerifier });
export type SpotifyGrant = z.infer<typeof spotifyGrant>;
export const youtubeReadScope = "https://www.googleapis.com/auth/youtube.readonly";
const youtubeGrant = z.strictObject({ code: z.string().regex(/^[!-~]{1,2048}$/) });
export const spotifyAuthorizationRequest = z.strictObject({
  resource: z.literal("album").optional(),
  state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export const maxLivePlaylistEntries = 10_000;
export const playlistPublisherAlbumHeader = "x-chromo-publisher-album";
export const playlistStatusHeader = "x-chromo-playlist-status";
export const playlistLimitHeader = "x-chromo-playlist-limit";
const importCursor = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const playlistContinuation = z.union([
  z.strictObject({ provider: z.literal("apple"), offset: z.number().int().positive().max(999_999_999) }),
  z.strictObject({ provider: z.literal("youtube"), pageToken: z.string().min(1).max(1024) }),
  z.strictObject({ provider: z.literal("youtube"), cursor: importCursor }),
  z.strictObject({ provider: z.literal("spotify"), cursor: importCursor }),
]);
export type PlaylistContinuation = z.infer<typeof playlistContinuation>;
const playlistImportFailure = z.enum([
  "playlist_not_found", "playlist_forbidden", "playlist_changed", "provider_credentials_rejected",
  "spotify_reauthorize", "youtube_reauthorize", "provider_rate_limited", "provider_unavailable",
]);
export type PlaylistImportError = z.infer<typeof playlistImportFailure>;
export const playlistImportRequest = z.strictObject({
  url: z.string().max(2048),
  spotifyGrant: spotifyGrant.optional(),
  youtubeGrant: youtubeGrant.optional(),
  continuation: playlistContinuation.optional(),
});
export const playlistImportResult = z.strictObject({
  playlist: exportedPlaylist.extend({ entries: playlistEntries.max(maxLivePlaylistEntries) }),
  completion: z.enum(["complete", "partial"]),
  continuation: playlistContinuation.optional(),
  issue: playlistImportFailure.optional(),
});
export type PlaylistImportResult = z.infer<typeof playlistImportResult>;
