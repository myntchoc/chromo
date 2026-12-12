import { expect, it } from "vitest";
import { resolvePreviewYoutubeArtwork } from "../server/preview-youtube-artwork";

const playlistId = "OLAK5uy_testalbum_123456";
const albumId = "MPREb_testalbum";
const videoId = "playlist-ID";
const coverUrl = "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj";

const runs = (text: string, link?: string) => ({ runs: [{ text, ...(link && {
  navigationEndpoint: { browseEndpoint: { browseId: link } },
}) }] });
const row = (id: string, title: string, link?: string) => ({ musicResponsiveListItemRenderer: {
  playlistItemData: { videoId: id },
  flexColumns: [runs(title), runs("Artist"), runs("Example", link)].map((text) =>
    ({ musicResponsiveListItemFlexColumnRenderer: { text } })),
} });
const layout = (section: object, header?: object) => ({ contents: { twoColumnBrowseResultsRenderer: {
  tabs: header ? [{ tabRenderer: { content: { sectionListRenderer: { contents: [header] } } } }] : [],
  secondaryContents: { sectionListRenderer: { contents: [section] } },
} } });
const playlist = layout({ musicPlaylistShelfRenderer: { contents: [row(videoId, "Track", albumId)] } });

function fixture(albumPlaylist = playlistId) {
  const album = layout({ musicShelfRenderer: { contents: [row("album---VID", "Track")] } }, {
    musicResponsiveHeaderRenderer: {
      title: runs("Example"), straplineTextOne: runs("Artist"),
      buttons: [{ endpoint: { playlistId: albumPlaylist } }],
      thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: coverUrl, width: 544 }] } } },
    },
  });
  const fetcher: typeof fetch = async (target, init) => {
    if (String(target) === coverUrl) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
    const { browseId } = JSON.parse(String(init?.body));
    return Response.json(browseId === `VL${playlistId}` ? playlist : album);
  };
  return fetcher;
}

it("uses the verified album header and retains the playlist video identity", async () => {
  const result = await resolvePreviewYoutubeArtwork(playlistId, new AbortController().signal, fixture());
  expect(result?.videoIds).toEqual([videoId]);
  expect(result?.artwork).toMatchObject({
    reference: { provider: "youtube", id: playlistId }, artist: "Artist", title: "Example",
    license: "preview-experiment", url: coverUrl,
  });
});

it("rejects an album header whose play target is a different playlist", async () => {
  await expect(resolvePreviewYoutubeArtwork(playlistId, new AbortController().signal, fixture("OLAK5uy_another_album")))
    .resolves.toBeUndefined();
});
