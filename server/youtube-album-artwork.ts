import { z } from "zod";
import { youtubeAlbumArtwork, youtubeAlbumArtworkUrl, youtubeAlbumBrowseId, youtubeAlbumPlaylist, youtubeAlbumVideo } from "../shared/open-album-artwork";
import { imageDigest, readCoverBytes } from "./open-album-image";
import { readBoundedJson } from "./read-json";

const run = z.object({
  text: z.string(),
  navigationEndpoint: z.object({ browseEndpoint: z.object({ browseId: z.string().optional() }).optional() }).optional(),
});
const textElement = z.object({ runs: z.array(run).min(1).max(20) });
const row = z.object({ musicResponsiveListItemRenderer: z.object({
  playlistItemData: z.object({ videoId: youtubeAlbumVideo }),
  flexColumns: z.array(z.object({ musicResponsiveListItemFlexColumnRenderer: z.object({
    text: textElement.partial().optional(),
  }) })).min(1).max(10),
}) });
const section = z.object({ contents: z.array(z.unknown()).max(20) });
const tabs = z.array(z.object({ tabRenderer: z.object({
  content: z.object({ sectionListRenderer: section.partial() }).optional(),
}).optional() })).max(10);
const layout = z.object({ contents: z.object({ twoColumnBrowseResultsRenderer: z.object({
  tabs, secondaryContents: z.object({ sectionListRenderer: section }),
}) }) });
const searchResults = z.object({ contents: z.object({ tabbedSearchResultsRenderer: z.object({ tabs }) }) });
const shelf = z.object({ contents: z.array(row).min(1).max(100), continuations: z.undefined().optional() });
const playlistPage = z.object({ contents: z.array(z.unknown()).min(1).max(100) });
const searchShelf = z.object({ contents: z.array(z.unknown()).max(40) });
const searchRow = z.object({ musicResponsiveListItemRenderer: z.object({
  navigationEndpoint: z.object({ browseEndpoint: z.object({ browseId: youtubeAlbumBrowseId }) }),
  flexColumns: row.shape.musicResponsiveListItemRenderer.shape.flexColumns,
}) });
const header = z.object({ musicResponsiveHeaderRenderer: z.object({
  title: textElement, straplineTextOne: textElement, buttons: z.array(z.unknown()).max(20),
  thumbnail: z.object({ musicThumbnailRenderer: z.object({ thumbnail: z.object({
    thumbnails: z.array(z.object({ url: youtubeAlbumArtworkUrl, width: z.number().int().positive().max(2048) })).min(1).max(12),
  }) }) }),
}) });

const plain = (element: Partial<z.infer<typeof textElement>> | undefined) => element?.runs?.map(({ text }) => text).join("").trim();
const columns = (item: z.infer<typeof row>) => item.musicResponsiveListItemRenderer.flexColumns.map(
  (column) => column.musicResponsiveListItemFlexColumnRenderer.text,
);
const namedShelves = (contents: unknown[], key: string) =>
  contents.flatMap((value) => value && typeof value === "object" && key in value ? [(value as Record<string, unknown>)[key]] : []);

function albumPlaylistTargets(value: unknown, depth = 0): string[] {
  if (!value || typeof value !== "object" || depth > 12) return [];
  const target = "playlistId" in value ? youtubeAlbumPlaylist.safeParse(value.playlistId).data : undefined;
  return [...(target ? [target] : []), ...Object.values(value).flatMap((child) => albumPlaylistTargets(child, depth + 1))];
}

const albumName = (name: string | undefined) => name?.normalize("NFKC").toLowerCase().trim() ?? "";
const tabsContents = (source: z.infer<typeof tabs>) =>
  source.flatMap(({ tabRenderer }) => tabRenderer?.content?.sectionListRenderer.contents ?? []);
const browseReference = (text: Partial<z.infer<typeof textElement>> | undefined) =>
  text?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId;

export async function resolveYoutubeAlbumArtwork(
  { playlistId, videoId }: { playlistId: string; videoId?: string },
  signal: AbortSignal, fetcher = fetch,
) {
  async function musicRequest(action: "browse" | "search", input: Record<string, string>) {
    const response = await fetcher(`https://music.youtube.com/youtubei/v1/${action}?prettyPrint=false`, {
      method: "POST", credentials: "omit", redirect: "error", signal,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ ...input, context: { client: {
        clientName: "WEB_REMIX", clientVersion: "1.20260213.01.00", hl: "en", gl: "US",
      } } }),
    });
    if (!response.ok) { await response.body?.cancel(); return; }
    return readBoundedJson(response, 768 * 1024);
  }
  const browse = async (browseId: string) =>
    layout.safeParse(await musicRequest("browse", { browseId })).data?.contents.twoColumnBrowseResultsRenderer;
  const playlist = await browse(`VL${playlistId}`);
  if (!playlist) return;
  const [playlistShelf, ...otherLists] = namedShelves(playlist.secondaryContents.sectionListRenderer.contents, "musicPlaylistShelfRenderer");
  const list = videoId ? playlistPage.safeParse(playlistShelf).data : shelf.safeParse(playlistShelf).data;
  if (!list || otherLists.length) return;

  const playlistRows = list.contents.flatMap((item) => row.safeParse(item).data ?? []).map((item) => ({
    id: item.musicResponsiveListItemRenderer.playlistItemData.videoId,
    columns: columns(item),
  }));
  const officialPlaylist = youtubeAlbumPlaylist.safeParse(playlistId).success;
  const linkedAlbums = playlistRows.map(({ columns }) => youtubeAlbumBrowseId.safeParse(browseReference(columns[2])).data);
  const selected = videoId ? playlistRows.findIndex(({ id }) => id === videoId) : -1;
  const linkedTrackAlbum = linkedAlbums[selected];
  let albumId = linkedAlbums[0];
  let copiedTitle: string | undefined;
  let copiedArtist: string | undefined;
  if (officialPlaylist) {
    if (!albumId || linkedAlbums.some((link) => link !== albumId)) return;
  } else if (videoId) {
    if (!linkedTrackAlbum) return;
    albumId = linkedTrackAlbum;
  } else {
    // A mixed playlist is resolved one track at a time using its explicit provider album links.
    if (linkedAlbums.some((link) => link && link !== albumId)) return;
    if (playlistRows.length < 2) return;
    const [title] = namedShelves(tabsContents(playlist.tabs), "musicResponsiveHeaderRenderer").flatMap((value) => {
      const name = plain(z.object({ title: textElement }).safeParse(value).data?.title);
      return name && name.length <= 150 ? [name] : [];
    });
    const artist = plain(playlistRows[0]?.columns[1]);
    copiedArtist = browseReference(playlistRows[0]?.columns[1]);
    if (!title || !artist || artist.length > 150 || !copiedArtist || playlistRows.filter(
      ({ columns }) => browseReference(columns[1]) === copiedArtist,
    ).length <= playlistRows.length / 2) return;
    copiedTitle = title;
    const results = searchResults.safeParse(await musicRequest("search", {
      query: `${title} ${artist}`, params: "EgWKAQIYAWoKEAMQBBAJEAoQBQ%3D%3D",
    })).data;
    if (!results) return;
    const matches = namedShelves(tabsContents(results.contents.tabbedSearchResultsRenderer.tabs), "musicShelfRenderer")
      .flatMap((value) => searchShelf.safeParse(value).data?.contents ?? [])
      .flatMap((item) => searchRow.safeParse(item).data?.musicResponsiveListItemRenderer ?? [])
      .filter((item) => albumName(plain(item.flexColumns[0]?.musicResponsiveListItemFlexColumnRenderer.text)) === albumName(title));
    const ids = [...new Set(matches.map((item) => item.navigationEndpoint.browseEndpoint.browseId))];
    if (ids.length !== 1) return;
    [albumId] = ids;
  }
  if (!albumId) return;

  const album = await browse(albumId);
  if (!album) return;
  const headers = tabsContents(album.tabs)
    .flatMap((value) => header.safeParse(value).data?.musicResponsiveHeaderRenderer ?? []);
  const [albumHeader] = headers;
  const [trackShelf, ...otherShelves] = namedShelves(album.secondaryContents.sectionListRenderer.contents, "musicShelfRenderer");
  const tracks = shelf.safeParse(trackShelf).data;
  if (headers.length !== 1 || !albumHeader || !tracks || otherShelves.length) return;
  const targets = [...new Set(albumPlaylistTargets(albumHeader.buttons))];
  const officialId = officialPlaylist ? playlistId : targets.length === 1 ? targets[0] : undefined;
  if (!officialId || !targets.includes(officialId)) return;
  let videoIds = playlistRows.map(({ id }) => id);
  if (officialPlaylist) {
    if (tracks.contents.length !== playlistRows.length || tracks.contents.some((item, index) => {
      const title = plain(columns(item)[0]);
      return !title || title !== plain(playlistRows[index]?.columns[0]);
    })) return;
  } else if (linkedTrackAlbum) {
    const title = albumName(plain(albumHeader.title));
    videoIds = playlistRows.flatMap(({ id, columns: rowColumns }, index) =>
      linkedAlbums[index] === linkedTrackAlbum && albumName(plain(rowColumns[2])) === title ? [id] : []);
    if (!videoId || !videoIds.includes(videoId)) return;
  } else {
    if (tracks.contents.length !== playlistRows.length) return;
    if (albumName(copiedTitle) !== albumName(plain(albumHeader.title)) ||
        copiedArtist !== browseReference(albumHeader.straplineTextOne)) return;
    const prefix = `${albumName(plain(albumHeader.straplineTextOne))} - `;
    const trackTitle = (text: string | undefined) => {
      const title = albumName(text);
      return title.startsWith(prefix) ? title.slice(prefix.length) : title;
    };
    const albumVideos = new Map(tracks.contents.map((item) =>
      [item.musicResponsiveListItemRenderer.playlistItemData.videoId, trackTitle(plain(columns(item)[0]))]));
    const copiedTracks = playlistRows.map(({ id, columns: rowColumns }) =>
      ({ id, title: trackTitle(plain(rowColumns[0])), artist: browseReference(rowColumns[1]) }));
    const albumTitles = [...albumVideos.values()].sort();
    const copiedTitles = copiedTracks.map(({ title }) => title).sort();
    if (albumTitles.some((title, index) => !title || title !== copiedTitles[index]) ||
        new Set(copiedTracks.filter(({ id, title }) => albumVideos.get(id) === title).map(({ id }) => id))
          .size <= copiedTracks.length / 2) return;
    videoIds = copiedTracks.filter(({ id, title, artist }) => albumVideos.get(id) === title || artist === copiedArtist)
      .map(({ id }) => id);
  }

  const covers = albumHeader.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails;
  const cover = covers.reduce((best, next) => next.width > best.width ? next : best);
  const bytes = await readCoverBytes(cover.url, signal, fetcher);
  if (!bytes) return;
  const artwork = youtubeAlbumArtwork.safeParse({
    reference: { provider: "youtube", id: officialId }, title: plain(albumHeader.title),
    artist: plain(albumHeader.straplineTextOne), source: `https://music.youtube.com/browse/${albumId}`,
    url: cover.url, license: null, sha1: await imageDigest("SHA-1", bytes),
  }).data;
  if (artwork) return { artwork, bytes, videoIds };
}
