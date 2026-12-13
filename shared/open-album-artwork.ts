import { z } from "zod";
import { assetHash } from "./typography";

export const publisherAlbumUrl = z.string().max(480).regex(
  /^https:\/\/(?:[a-z0-9-]{1,63}\.)+[a-z]{2,24}\/album\/[a-z0-9-]{1,200}$/,
);

export const archiveArtworkUrl = z.string().regex(
  /^https:\/\/archive\.org\/download\/[A-Za-z0-9_.-]{1,180}\/(?:[a-z0-9_.-]|%20){1,540}\.(?:jpe?g|png|webp)$/i,
);
export const commonsArtworkUrl = z.string().max(800).regex(
  /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[a-f0-9]\/[a-f0-9]{2}\/(?:[a-zA-Z0-9_.(),-]|%[A-Fa-f0-9]{2})+\.(?:jpe?g|png|webp)$/,
);

const licensedAlbumArtwork = z.strictObject({
  reference: z.strictObject({ provider: z.literal("musicbrainz-release"), id: z.uuid() }),
  title: z.string().min(1).max(500),
  artist: z.string().min(1).max(500),
  url: z.union([archiveArtworkUrl, commonsArtworkUrl]),
  source: z.string().max(800).regex(
    /^https:\/\/(?:archive\.org\/details\/[A-Za-z0-9_.-]{1,180}|commons\.wikimedia\.org\/wiki\/File:[^?#\s]+)$/,
  ),
  license: z.enum(["CC0-1.0", "CC-BY-4.0"]),
  attribution: z.string().trim().min(1).max(240).optional(),
  sha1: z.string().regex(/^[a-f0-9]{40}$/),
  lettering: z.strictObject({
    title: z.string().min(1).max(180).optional(),
    artist: z.string().min(1).max(180).optional(),
  }).optional(),
}).refine((artwork) => artwork.license === "CC0-1.0" ||
  (artwork.attribution && commonsArtworkUrl.safeParse(artwork.url).success &&
    artwork.source.startsWith("https://commons.wikimedia.org/")), { path: ["attribution"] });

export const youtubeAlbumPlaylist = z.string().regex(/^OLAK5uy_[A-Za-z0-9_-]{10,80}$/);
export const youtubePublicPlaylist = z.string().regex(/^PL[A-Za-z0-9_-]{11,78}$/);
export const youtubeArtworkPlaylist = z.union([youtubeAlbumPlaylist, youtubePublicPlaylist]);
export const youtubeAlbumVideo = z.string().regex(/^[A-Za-z0-9_-]{11}$/);
export const youtubeArtworkTrackLookup = z.strictObject({ playlistId: youtubeArtworkPlaylist.optional(), videoId: youtubeAlbumVideo });
export const youtubeAlbumBrowseId = z.string().regex(/^MPRE[A-Za-z0-9_-]{5,75}$/);
export const youtubeAlbumArtworkUrl = z.string().max(600).regex(
  /^https:\/\/yt3\.googleusercontent\.com\/[A-Za-z0-9_-]+=[A-Za-z0-9_-]+$/,
);
export const youtubeAlbumArtwork = z.strictObject({
  reference: z.strictObject({ provider: z.literal("youtube"), id: youtubeAlbumPlaylist }),
  title: licensedAlbumArtwork.shape.title,
  artist: licensedAlbumArtwork.shape.artist,
  source: z.string().regex(/^https:\/\/music\.youtube\.com\/browse\/MPRE[A-Za-z0-9_-]{5,75}$/),
  url: youtubeAlbumArtworkUrl,
  license: z.null(),
  sha1: licensedAlbumArtwork.shape.sha1,
  lettering: licensedAlbumArtwork.shape.lettering,
});
export const openAlbumArtwork = z.union([licensedAlbumArtwork, youtubeAlbumArtwork]);

export const openAlbumTypography = z.strictObject({
  reference: z.strictObject({ provider: z.literal("open-album-artwork"), id: assetHash }),
  sha256: assetHash,
});

export const openAlbumTrack = z.object({
  title: z.string().trim().min(1).max(500),
  durationMs: z.number().int().positive().max(86_400_000).optional(),
});
export const openAlbumProgram = z.array(openAlbumTrack).min(1).max(256);

export const openAlbumArtworkPayload = z.object({
  artwork: openAlbumArtwork.nullable(),
  program: openAlbumProgram.optional(),
  videoIds: z.array(youtubeAlbumVideo).min(1).max(100).optional(),
  artworkOnlyVideoIds: z.array(youtubeAlbumVideo).min(1).max(100).optional(),
  typography: openAlbumTypography.optional(),
});

export const maxOpenAlbumArtworkBytes = 4 * 1024 * 1024;
