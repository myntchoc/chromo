import { describe, expect, it, vi } from "vitest";
import { resolveYoutubeAlbumArtwork } from "../server/youtube-album-artwork";

const playingId = "A1b2C3d4E5f";
const catalogId = "B1b2C3d4E5f";
const artistId = "UCabcdefghijklmnopqrstuv";
const albumId = "MPREfixture01";
const playlistId = "OLAK5uy_fixtureAlbum01";
const coverUrl = "https://yt3.googleusercontent.com/cover=w544-h544";
const column = (...runs: { text: string; navigationEndpoint?: { browseEndpoint: { browseId: string } } }[]) =>
  ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs } } });
const linked = (text: string, browseId: string) => ({ text, navigationEndpoint: { browseEndpoint: { browseId } } });
const track = (id: string, album = albumId) => ({ musicResponsiveListItemRenderer: {
  playlistItemData: { videoId: id }, flexColumns: [column({ text: "Track" }),
    column(linked("Artist", artistId), linked("Release", album), { text: "3:15" })],
} });
function tabs(contents: unknown[]) {
  return [{ tabRenderer: { content: { sectionListRenderer: { contents } } } }];
}
function browse(contents: unknown[], shelf: unknown) {
  return Response.json({ contents: { twoColumnBrowseResultsRenderer: {
    tabs: tabs(contents), secondaryContents: { sectionListRenderer: { contents: [shelf] } },
  } } });
}
function setup({ channel = artistId, member = catalogId, unlisted = false, ambiguous = false } = {}) {
  return vi.fn<typeof fetch>(async (target, init) => {
    const url = new URL(String(target));
    if (url.href === coverUrl) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
    if (url.pathname.endsWith("/player")) return Response.json({
      videoDetails: { videoId: playingId, title: "Track", author: "Artist", channelId: channel,
        lengthSeconds: "195", isPrivate: false, isLiveContent: false },
      microformat: { microformatDataRenderer: { unlisted } },
    });
    if (url.pathname.endsWith("/search")) return Response.json({ contents: { tabbedSearchResultsRenderer: {
      tabs: tabs([{ musicShelfRenderer: { contents: ambiguous
        ? [track(catalogId), track(catalogId, "MPREanotherAlbum")] : [track(catalogId)] } }]),
    } } });
    const { browseId } = JSON.parse(String(init?.body));
    if (browseId === `VL${playlistId}`) return browse([], { musicPlaylistShelfRenderer: { contents: [track(member)] } });
    if (browseId === albumId) return browse([{ musicResponsiveHeaderRenderer: {
      title: { runs: [{ text: "Release" }] }, straplineTextOne: { runs: [linked("Artist", artistId)] },
      buttons: [{ playNavigationEndpoint: { playlistId } }],
      thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: coverUrl, width: 544 }] } } },
    } }], { musicShelfRenderer: { contents: [track(member)] } });
    return browse([], { musicPlaylistShelfRenderer: { contents: [track("C1b2C3d4E5f")], continuations: [{}] } });
  });
}

describe("YouTube Music recording artwork", () => {
  it("resolves a recording beyond the first page of an unrelated mixed playlist", async () => {
    const fetcher = setup();
    const cover = await resolveYoutubeAlbumArtwork(
      { playlistId: "PLunrelatedPlaylist12", videoId: playingId }, AbortSignal.timeout(2000), fetcher,
    );
    expect(cover).toMatchObject({ artwork: { title: "Release", url: coverUrl }, videoIds: [playingId] });
  });

  it("accepts a separate publisher channel only when the original video belongs to the album", async () => {
    const publisher = "UCzyxwvutsrqponmlkjihgfe";
    const cover = (fetcher: typeof fetch) => resolveYoutubeAlbumArtwork(
      { videoId: playingId }, AbortSignal.timeout(2000), fetcher,
    );
    expect(await cover(setup({ channel: publisher }))).toBeUndefined();
    expect(await cover(setup({ channel: publisher, member: playingId }))).toMatchObject({ videoIds: [playingId] });
  });

  it("avoids ambiguous releases and skips collection lookup for an unlisted video", async () => {
    const first = setup({ ambiguous: true });
    const second = setup({ unlisted: true });
    for (const fetcher of [first, second]) {
      expect(await resolveYoutubeAlbumArtwork({ videoId: playingId }, AbortSignal.timeout(2000), fetcher)).toBeUndefined();
    }
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
