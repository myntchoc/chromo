import { z } from "zod";
import { previewAlbumArtwork, previewYoutubeArtworkUrl, previewYoutubeBrowseId, previewYoutubeVideo } from "../shared/open-album-artwork";
import { imageDigest, readCoverBytes } from "./open-album-image";
import { readBoundedJson } from "./read-json";

const run = z.object({
  text: z.string(),
  navigationEndpoint: z.object({ browseEndpoint: z.object({ browseId: z.string().optional() }).optional() }).optional(),
});
const textElement = z.object({ runs: z.array(run).min(1).max(20) });
const row = z.object({ musicResponsiveListItemRenderer: z.object({
  playlistItemData: z.object({ videoId: previewYoutubeVideo }),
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
const shelf = z.object({ contents: z.array(row).min(1).max(100), continuations: z.undefined().optional() });
const header = z.object({ musicResponsiveHeaderRenderer: z.object({
  title: textElement, straplineTextOne: textElement, buttons: z.array(z.unknown()).max(20),
  thumbnail: z.object({ musicThumbnailRenderer: z.object({ thumbnail: z.object({
    thumbnails: z.array(z.object({ url: previewYoutubeArtworkUrl, width: z.number().int().positive().max(2048) })).min(1).max(12),
  }) }) }),
}) });

const plain = (element: Partial<z.infer<typeof textElement>> | undefined) => element?.runs?.map(({ text }) => text).join("").trim();
const columns = (item: z.infer<typeof row>) => item.musicResponsiveListItemRenderer.flexColumns.map(
  (column) => column.musicResponsiveListItemFlexColumnRenderer.text,
);
const namedShelves = (contents: unknown[], key: string) =>
  contents.flatMap((value) => value && typeof value === "object" && key in value ? [(value as Record<string, unknown>)[key]] : []);

function hasPlaylistTarget(value: unknown, playlistId: string, depth = 0): boolean {
  if (!value || typeof value !== "object" || depth > 12) return false;
  if ("playlistId" in value && value.playlistId === playlistId) return true;
  return Object.values(value).some((child) => hasPlaylistTarget(child, playlistId, depth + 1));
}

export async function resolvePreviewYoutubeArtwork(playlistId: string, signal: AbortSignal, fetcher = fetch) {
  async function browse(browseId: string) {
    const response = await fetcher("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false", {
      method: "POST", credentials: "omit", redirect: "error", signal,
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ browseId, context: { client: {
        clientName: "WEB_REMIX", clientVersion: "1.20260213.01.00", hl: "en", gl: "US",
      } } }),
    });
    if (!response.ok) { await response.body?.cancel(); return; }
    return layout.safeParse(await readBoundedJson(response, 768 * 1024)).data?.contents.twoColumnBrowseResultsRenderer;
  }
  const playlist = await browse(`VL${playlistId}`);
  if (!playlist) return;
  const [playlistShelf, ...otherLists] = namedShelves(playlist.secondaryContents.sectionListRenderer.contents, "musicPlaylistShelfRenderer");
  const list = shelf.safeParse(playlistShelf).data;
  if (!list || otherLists.length) return;

  const playlistRows = list.contents.map((item) => ({
    id: item.musicResponsiveListItemRenderer.playlistItemData.videoId,
    columns: columns(item),
  }));
  const links = playlistRows.map(({ columns }) =>
    previewYoutubeBrowseId.safeParse(columns[2]?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId).data);
  const albumId = links[0];
  if (!albumId || links.some((link) => link !== albumId)) return;

  const album = await browse(albumId);
  if (!album) return;
  const headers = album.tabs.flatMap(({ tabRenderer }) => tabRenderer?.content?.sectionListRenderer.contents ?? [])
    .flatMap((value) => header.safeParse(value).data?.musicResponsiveHeaderRenderer ?? []);
  const [albumHeader] = headers;
  const [trackShelf, ...otherShelves] = namedShelves(album.secondaryContents.sectionListRenderer.contents, "musicShelfRenderer");
  const tracks = shelf.safeParse(trackShelf).data;
  if (headers.length !== 1 || !albumHeader || !tracks || otherShelves.length ||
      !hasPlaylistTarget(albumHeader.buttons, playlistId) || tracks.contents.length !== playlistRows.length ||
      tracks.contents.some((item, index) => {
        const title = plain(columns(item)[0]);
        return !title || title !== plain(playlistRows[index]?.columns[0]);
      })) return;

  const covers = albumHeader.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails;
  const cover = covers.reduce((best, next) => next.width > best.width ? next : best);
  const bytes = await readCoverBytes(cover.url, signal, fetcher);
  if (!bytes) return;
  const artwork = previewAlbumArtwork.safeParse({
    reference: { provider: "youtube", id: playlistId }, title: plain(albumHeader.title),
    artist: plain(albumHeader.straplineTextOne), source: `https://music.youtube.com/browse/${albumId}`,
    url: cover.url, license: "preview-experiment", sha1: await imageDigest("SHA-1", bytes),
  }).data;
  if (artwork) return { artwork, bytes, videoIds: playlistRows.map(({ id }) => id) };
}
