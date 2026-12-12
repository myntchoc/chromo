import { applePlaylistAlbumReference, type ExportedPlaylist, type PlaylistEntry } from "./playlists";
import { releaseReference, type ReleaseReference } from "./typography";

export function playlistTypographyReference(entry: PlaylistEntry | undefined): ReleaseReference | undefined {
  if (entry?.availability !== "listed") return;

  const album = entry.albumReference;
  if (album && album.provider !== entry.source) return;
  const linkedAlbum = entry.source === "apple" ? applePlaylistAlbumReference(entry.appleMusicUrl, entry.id) : undefined;
  if (album?.provider === "apple" && linkedAlbum &&
      (album.id !== linkedAlbum.id || album.storefront !== linkedAlbum.storefront)) return;

  return releaseReference.safeParse(album ?? linkedAlbum ?? { provider: entry.source, id: entry.id }).data;
}

export function youtubeAlbumTypographyReference(origin: ExportedPlaylist["origin"]): ReleaseReference | undefined {
  if (origin?.provider !== "youtube" || !/^OLAK5uy_[\w-]{33}$/.test(origin.id)) return;
  return origin;
}
