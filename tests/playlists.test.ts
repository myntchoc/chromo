import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { importApplePlaylist } from "../server/apple-playlists";
import { importSpotifyPlaylist, spotifyAuthorization, spotifyRedirect } from "../server/spotify-playlists";
import { importYoutubePlaylist } from "../server/youtube-playlists";
import { playlistTypographyReference, youtubeAlbumTypographyReference } from "../shared/playlist-typography";
import { consumeSpotifyImport, prepareSpotifyImport, rememberSpotifyImport, spotifyRefreshSnapshot, trustedSpotifyAuthorization } from "../src/studio/spotify-authorization";
import { applePlaylistAlbumReference, playlistImportResult, type PlaylistImportResult, parsePlaylistExport, parsePlaylistLink, playlistEntryUrl, playlistOriginUrl } from "../shared/playlists";
import { readSessionToken } from "../src/session-token";
import { matchesExportDuration } from "../src/studio/local-audio-duration";

const id = "PL0123456789_abcdef";
const youtube = `https://music.youtube.com/playlist?list=${id}`;

it("recovers the exact Apple album from a legacy track link without accepting a mismatched track", () => {
  const track = "https://music.apple.com/us/album/brat/1739079974?i=1739079976";
  expect(applePlaylistAlbumReference(track, "1739079976")).toEqual({ provider: "apple", id: "1739079974", storefront: "us" });
  expect(applePlaylistAlbumReference(track, "1739079976", "jp")).toBeUndefined();
  expect(applePlaylistAlbumReference(track, "1750468119")).toBeUndefined();
  expect(applePlaylistAlbumReference(`${track}&i=1739079976`, "1739079976")).toBeUndefined();
  expect(applePlaylistAlbumReference("https://music.apple.com/us/song/360/1739079976", "1739079976")).toBeUndefined();
});

it("prefers the original source album and rejects contradictory edition references", () => {
  const apple = {
    source: "apple", id: "1739079976", title: "360", availability: "listed",
    appleMusicUrl: "https://music.apple.com/us/album/brat/1739079974?i=1739079976",
  } as const;
  const album = { provider: "apple", id: "1739079974", storefront: "us" } as const;
  expect(playlistTypographyReference(apple)).toEqual({ provider: "apple", id: album.id });
  expect(playlistTypographyReference({ ...apple, albumReference: album })).toEqual({ provider: "apple", id: album.id });
  expect(playlistTypographyReference({ ...apple, albumReference: { ...album, id: "1739079975" } })).toBeUndefined();
  expect(playlistTypographyReference({ ...apple, albumReference: { ...album, storefront: "jp" } })).toBeUndefined();

  const spotify = { provider: "spotify", id: "2lIZef4lzdvZkiiCzvPKj7" } as const;
  expect(playlistTypographyReference({ ...apple, albumReference: spotify })).toBeUndefined();
  expect(playlistTypographyReference({
    source: "spotify", id: "a".repeat(22), title: "360", availability: "listed", albumReference: spotify,
  })).toEqual(spotify);
  const video = { source: "youtube", id: "M7lc1UVf-VE", title: "Sample", availability: "listed" } as const;
  expect(playlistTypographyReference(video)).toEqual({ provider: "youtube", id: video.id });
  expect(playlistTypographyReference({ ...video, availability: "unavailable" })).toBeUndefined();
});

it("looks up a reviewed YouTube Music album without treating arbitrary playlists as album editions", () => {
  const album = { provider: "youtube", id: "OLAK5uy_m5n8aTO9Pq_okaD4q_Ww5I2pvg2B3cTOA" } as const;
  expect(youtubeAlbumTypographyReference(album)).toEqual(album);
  expect(youtubeAlbumTypographyReference({ provider: "youtube", id })).toBeUndefined();
  expect(youtubeAlbumTypographyReference({ ...album, id: album.id.slice(0, -1) })).toBeUndefined();
});

describe("playlist URLs and exports", () => {
  it("recognizes Spotify, YouTube and both Apple collection types", () => {
    expect(parsePlaylistLink("https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M?si=ref")).toEqual({
      provider: "spotify", id: "37i9dQZF1DXcBWIGoYBM5M",
    });
    expect(parsePlaylistLink(youtube)).toEqual({ provider: "youtube", id });
    expect(parsePlaylistLink("https://music.apple.com/JP/playlist/example/pl.abcdef")).toEqual({
      provider: "apple", id: "pl.abcdef", storefront: "jp", collection: "catalog",
    });
    expect(parsePlaylistLink("https://music.apple.com/us/playlist/p.library")).toMatchObject({ collection: "library" });
  });

  it("rejects a radio mix, other origins and credentials in a URL", () => {
    expect(() => parsePlaylistLink("https://music.youtube.com/watch?list=RD0123456789abcdef")).toThrow(/mixes/);
    expect(() => parsePlaylistLink("https://youtube.com.invalid/playlist?list=PL0123456789_abcdef")).toThrow(/playlist link/);
    expect(() => parsePlaylistLink("https://name@www.youtube.com/playlist?list=PL0123456789_abcdef")).toThrow(/HTTPS/);
    expect(() => parsePlaylistLink("https://www.youtube.com:8080/playlist?list=PL0123456789_abcdef")).toThrow(/HTTPS/);
  });

  it("builds refresh links from the original provider and storefront", () => {
    expect(playlistOriginUrl({ provider: "youtube", id })).toBe(youtube);
    expect(parsePlaylistLink(playlistOriginUrl({ provider: "apple", id: "pl.fixture", storefront: "jp" }))).toEqual({
      provider: "apple", id: "pl.fixture", storefront: "jp", collection: "catalog",
    });
  });

  it("links listed entries to their provider without sending listeners to an unrelated recording", () => {
    const spotify = { provider: "spotify", id: "a".repeat(22) } as const;
    const apple = { provider: "apple", id: "pl.fixture", storefront: "jp" } as const;
    const video = { source: "youtube", id: "A1b2C3d4E5f", title: "Fixture", availability: "listed" } as const;
    const song = { source: "apple", id: "421", title: "Fixture", availability: "listed" } as const;
    expect(playlistEntryUrl(video, { provider: "youtube", id })).toBe("https://www.youtube.com/watch?v=A1b2C3d4E5f");
    expect(playlistEntryUrl({ ...video, id: "short" }, { provider: "youtube", id })).toBeUndefined();
    expect(playlistEntryUrl({ ...video, source: "spotify", id: "b".repeat(22) }, spotify)).toBe(`https://open.spotify.com/track/${"b".repeat(22)}`);
    expect(playlistEntryUrl({ ...video, source: "spotify", id: "b".repeat(22), availability: "unavailable" }, spotify)).toBeUndefined();
    expect(playlistEntryUrl({ ...song, appleMusicUrl: "https://music.apple.com/jp/album/fixture/420?i=421&src=fixture" }, apple))
      .toBe("https://music.apple.com/jp/album/fixture/420?i=421");
    expect(playlistEntryUrl({ ...song, appleMusicUrl: "https://music.apple.com/jp/song/fixture/421" }, apple))
      .toBe("https://music.apple.com/jp/song/fixture/421");
    for (const appleMusicUrl of [
      "https://example.test/jp/song/fixture/421",
      "https://music.apple.com/us/song/fixture/421",
      "https://music.apple.com/jp/album/fixture/420?i=422",
      "https://music.apple.com/jp/album/fixture/420?i=421&i=422",
    ]) {
      expect(playlistEntryUrl({ ...song, appleMusicUrl }, apple)).toBeUndefined();
    }
    expect(playlistEntryUrl(song, spotify)).toBeUndefined();
  });

  it("keeps duplicates, order and unavailable rows, and rejects malformed exports", () => {
    const exportFile = { title: "Sample", entries: [
      { source: "youtube", id: "a", title: "First", availability: "listed" },
      { source: "youtube", id: "b", title: "Missing", availability: "unavailable" },
      { source: "youtube", id: "a", title: "First", availability: "listed" },
    ] };
    expect(parsePlaylistExport(JSON.stringify(exportFile))).toEqual(exportFile);
    expect(() => parsePlaylistExport(JSON.stringify({ ...exportFile, entries: [{ id: "a" }] }))).toThrow(/format/);
  });

  it("checks the selected file against the exported recording duration within two seconds", () => {
    expect(matchesExportDuration(9, 9_000)).toBe(true);
    expect(matchesExportDuration(11, 9_000)).toBe(true);
    expect(matchesExportDuration(6.999, 9_000)).toBe(false);
    expect(matchesExportDuration(12, 9_000)).toBe(false);
    expect(matchesExportDuration(Infinity, 9_000)).toBe(false);
    expect(matchesExportDuration(0)).toBe(false);
    expect(matchesExportDuration(9)).toBe(true);
  });
});

const playlistTitle = { items: [{ snippet: { title: "Remote sample" } }] };
const videoId = "A1b2C3d4E5f";
const video = { id: "entry-1", snippet: {
  title: "Available", videoOwnerChannelTitle: "Example channel", resourceId: { videoId },
} };
const missing = { id: "entry-2", snippet: { title: "Deleted video" } };
const checkedVideo = { id: videoId, contentDetails: { duration: "PT3M4S" }, status: { embeddable: true } };

describe("YouTube playlist metadata adapter", () => {
  it("follows nextPageToken, preserves repeated positions and represents missing rows", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items: [video, missing], nextPageToken: "page-2" }))
      .mockResolvedValueOnce(Response.json({ items: [checkedVideo] }))
      .mockResolvedValueOnce(Response.json({ items: [{ ...video, id: "entry-3" }] }));
    const result = await importYoutubePlaylist(id, "test_key", transport);
    expect(result).toMatchObject({ kind: "imported", completion: "complete", playlist: { title: "Remote sample", entries: [
      { id: videoId, availability: "listed", channel: "Example channel", durationMs: 184_000, youtubeVideo: { embedAllowed: true } },
      { id: "entry-2", availability: "unavailable" },
      { id: videoId, availability: "listed", durationMs: 184_000, youtubeVideo: { embedAllowed: true } },
    ] } });
    expect(String(transport.mock.calls[3]?.[0])).toContain("pageToken=page-2");
    expect(new URL(String(transport.mock.calls[2]?.[0])).searchParams.get("id")).toBe(videoId);
    expect(transport).toHaveBeenCalledTimes(4);
    expect(String(transport.mock.calls[0]?.[0])).not.toContain("test_key");
    expect(transport.mock.calls[0]?.[1]).toMatchObject({ headers: { "x-goog-api-key": "test_key" }, redirect: "error" });
  });

  it("checks playback for a playlist page that arrives after the batching target", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const transport = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json(playlistTitle))
        .mockImplementationOnce(async () => {
          clock.mockReturnValue(4001);
          return Response.json({ items: [video] });
        })
        .mockResolvedValueOnce(Response.json({ items: [checkedVideo] }));
      await expect(importYoutubePlaylist(id, "test_key", transport)).resolves.toMatchObject({
        kind: "imported", completion: "complete",
        playlist: { entries: [{ id: videoId, durationMs: 184_000, youtubeVideo: { embedAllowed: true } }] },
      });
    } finally {
      clock.mockRestore();
    }
  });

  it("preserves a single publisher recording link without treating unrelated links as an edition", async () => {
    const expected = "https://example.bandcamp.com/album/studio-recording";
    const other = "https://example.bandcamp.com/album/live-recording";
    const alias = "https://music.example.org/album/studio-recording";
    const rows = [
      `Download this recording (MP3, WAV):\n${expected}\nDownload the score: https://example.org/score`,
      `You might also like ${expected}`,
      `Download this recording: ${expected}\nBuy this album: ${other}`,
      `Download this recording: ${expected}`,
      `Download the entire Studio Recording: ${alias.replace("https:", "http:")}`,
      `Download the audio files (mp3, wav): ${expected}`,
    ];
    const ids = rows.map((_, index) => `A1b2C3d4E5${index}`);
    const items = ids.map((videoId, index) => ({
      ...video, id: `entry-${index}`, snippet: { ...video.snippet, resourceId: { videoId } },
    }));
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items }))
      .mockResolvedValueOnce(Response.json({ items: rows.map((description, index) => ({
        id: ids[index], snippet: { description }, status: { embeddable: true, privacyStatus: index === 3 ? "unlisted" : "public" },
      })) }));
    const result = await importYoutubePlaylist(id, "test_key", transport);
    expect(result.kind === "imported" && result.playlist.entries.map((row) => row.youtubeVideo?.publisherAlbumUrl))
      .toEqual([expected, undefined, undefined, undefined, alias, expected]);
  });

  it("corroborates a named publisher download against the video title and album URL", async () => {
    const album = "https://kimikoishizaka.bandcamp.com/album/j-s-bach-open-goldberg-variations-bwv-988-piano";
    const title = "Goldberg Variations Complete (J.S. Bach BWV 988), with score, Kimiko Ishizaka piano";
    const caption = "Download the Goldberg Variations (mp3, wav):";
    const unrelated = "https://example.bandcamp.com/album/live-recording";
    const cases = [
      { title, description: `${caption} ${album}`, expected: album },
      { title: "A different performance", description: `${caption} ${album}`, expected: undefined },
      { title, description: `${caption} ${unrelated}`, expected: undefined },
      { title, description: `${caption} ${album}\nBuy this album: ${unrelated}`, expected: undefined },
    ];
    const ids = cases.map((_, index) => `A1b2C3d4E5${index}`);
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items: cases.map(({ title }, index) => ({
        ...video, id: `entry-${index}`, snippet: { ...video.snippet, title, resourceId: { videoId: ids[index] } },
      })) }))
      .mockResolvedValueOnce(Response.json({ items: cases.map(({ description }, index) => ({
        id: ids[index], snippet: { description }, status: { embeddable: true, privacyStatus: "public" },
      })) }));

    const result = await importYoutubePlaylist(id, "test_key", transport);
    expect(result.kind === "imported" && result.playlist.entries.map((row) => row.youtubeVideo?.publisherAlbumUrl))
      .toEqual(cases.map(({ expected }) => expected));
  });

  it("keeps corroborated public Art Track artist and album metadata without claiming an edition", async () => {
    const steveLacy = {
      videoId: "vz9ztA6XMC0", title: "Static", channel: "Steve Lacy",
      channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", artist: "Steve Lacy", album: "Gemini Rights",
      label: "L-M Records/RCA Records", date: "2022-07-15",
    };
    const theMarias = {
      videoId: "AG_Yk-aPoPc", title: "Ride", channel: "The Marías - Topic",
      channelId: "UCbbbbbbbbbbbbbbbbbbbbbb", artist: "The Marías", album: "Submarine",
      label: "Atlantic Records", date: "2024-05-31",
    };
    const description = ({ title, artist, album, label, date }: typeof steveLacy) =>
      `Provided to YouTube by ${label}\n\n${title} · ${artist}\n\n${album}\n\n℗ ${date.slice(0, 4)} ${label}\n\nReleased on: ${date}\n\nAuto-generated by YouTube.`;
    const staticDescription = description(steveLacy);
    const cases: (typeof steveLacy & {
      description: string;
      expected?: { artist: string; album: string };
      mismatchedOwner?: boolean;
      mismatchedTitle?: boolean;
      privacyStatus?: string;
      liveBroadcastContent?: string;
    })[] = [
      { ...steveLacy, description: staticDescription, expected: { artist: steveLacy.artist, album: steveLacy.album } },
      { ...theMarias, description: description(theMarias).replaceAll("\n", "\r\n"),
        expected: { artist: theMarias.artist, album: theMarias.album } },
      { ...steveLacy, description: staticDescription, channel: "Unofficial Steve Lacy - Topic" },
      { ...steveLacy, description: staticDescription, mismatchedOwner: true },
      { ...steveLacy, description: staticDescription, mismatchedTitle: true },
      { ...steveLacy, description: staticDescription.replace("Static ·", "Helmet ·") },
      { ...steveLacy, description: staticDescription.replace("Steve Lacy\n", "Steve Lacy · Artist Two\n") },
      { ...steveLacy, description: staticDescription.replace("Gemini Rights", "https://example.org/fake") },
      { ...steveLacy, description: `${staticDescription}\n\n${description(theMarias)}` },
      { ...steveLacy, description: staticDescription.replace("Auto-generated by YouTube.", "Fan upload") },
      { ...steveLacy, description: staticDescription, privacyStatus: "unlisted" },
      { ...steveLacy, description: staticDescription, liveBroadcastContent: "live" },
    ];
    const ids = cases.map(({ videoId }, index) => index < 2 ? videoId : `A1b2C3d4E${String(index).padStart(2, "0")}`);
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items: cases.map(({ title, channel, channelId }, index) => ({
        id: `entry-${index}`, snippet: {
          title, videoOwnerChannelTitle: channel, videoOwnerChannelId: channelId, resourceId: { videoId: ids[index] },
        },
      })) }))
      .mockResolvedValueOnce(Response.json({ items: cases.map((sample, index) => ({
        id: ids[index], contentDetails: { duration: "PT2M36S" },
        status: { embeddable: true, privacyStatus: sample.privacyStatus ?? "public" },
        snippet: {
          title: sample.mismatchedTitle ? "Another Title" : sample.title,
          channelId: sample.mismatchedOwner ? theMarias.channelId : sample.channelId,
          channelTitle: sample.channel, description: sample.description, liveBroadcastContent: sample.liveBroadcastContent,
        },
      })) }));

    const result = await importYoutubePlaylist(id, "test_key", transport);
    expect(result.kind).toBe("imported");
    if (result.kind !== "imported") throw new Error("Expected a successful import");
    expect(result.playlist.entries.map(({ artist, album }) => ({
      ...(artist && { artist }), ...(album && { album }),
    }))).toEqual(cases.map(({ expected }) => expected ?? {}));
    expect(result.playlist.entries.some((entry) => entry.albumReference || entry.youtubeVideo?.publisherAlbumUrl)).toBe(false);
    expect(new URL(String(transport.mock.calls[1]?.[0])).searchParams.get("fields")).toContain("videoOwnerChannelId");
    expect(new URL(String(transport.mock.calls[2]?.[0])).searchParams.get("fields")).toContain("snippet(title,channelId,channelTitle");
  });

  it("distinguishes quota exhaustion from a forbidden playlist", async () => {
    const error = (reason: string) => Response.json({ error: { errors: [{ reason }] } }, { status: 403 });
    await expect(importYoutubePlaylist(id, "test_key", vi.fn<typeof fetch>().mockResolvedValue(error("quotaExceeded"))))
      .resolves.toEqual({ kind: "error", code: "provider_rate_limited" });
    await expect(importYoutubePlaylist(id, "test_key", vi.fn<typeof fetch>().mockResolvedValue(error("playlistItemsNotAccessible"))))
      .resolves.toEqual({ kind: "error", code: "playlist_forbidden" });
  });

  it("returns preserved metadata as partial when following a page fails", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items: [video], nextPageToken: "page-2" }))
      .mockResolvedValueOnce(Response.json({ items: [checkedVideo] }))
      .mockRejectedValueOnce(new DOMException("Cancelled", "AbortError"));
    await expect(importYoutubePlaylist(id, "test_key", transport)).resolves.toMatchObject({ kind: "imported", completion: "partial", issue: "provider_unavailable",
      playlist: { entries: [{ id: videoId }] } });
  });

  it("rejects a resumed page whose entries belong to another playlist", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items: [{ ...video, snippet: { ...video.snippet, playlistId: "PLdifferentPlaylist" } }] }));
    await expect(importYoutubePlaylist(id, "test_key", transport, undefined, "page-from-another-list"))
      .resolves.toEqual({ kind: "error", code: "provider_unavailable" });
  });

  it("keeps video timing, embedding, and live status separate from playlist availability", async () => {
    const ids = ["B1b2C3d4E5f", "C1b2C3d4E5f", "D1b2C3d4E5f", "E1b2C3d4E5f", "F1b2C3d4E5f"];
    const items = ids.map((videoId, index) => ({ id: `entry-${index}`, snippet: { title: `Video ${index}`, resourceId: { videoId } } }));
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items }))
      .mockResolvedValueOnce(Response.json({ items: [
        { id: ids[0], contentDetails: { duration: "P1DT2H3M4S" }, status: { embeddable: false } },
        { id: ids[1], snippet: { liveBroadcastContent: "live" }, contentDetails: { duration: "PT3H" }, status: { embeddable: true } },
        { id: ids[2], snippet: { liveBroadcastContent: "upcoming" }, contentDetails: { duration: "P0D" } },
        { id: ids[3], contentDetails: { duration: "unknown" } },
      ] }));
    const result = await importYoutubePlaylist(id, "test_key", transport);
    expect(result).toMatchObject({ kind: "imported", completion: "complete", playlist: { entries: [
      { id: ids[0], availability: "listed", durationMs: 93_784_000, youtubeVideo: { embedAllowed: false } },
      { id: ids[1], availability: "listed", durationMs: undefined, youtubeVideo: { broadcast: "live", embedAllowed: true } },
      { id: ids[2], availability: "listed", durationMs: undefined, youtubeVideo: { broadcast: "upcoming" } },
      { id: ids[3], availability: "listed", durationMs: undefined, youtubeVideo: {} },
      { id: ids[4], availability: "unavailable" },
    ] } });
    expect(new URL(String(transport.mock.calls[2]?.[0])).searchParams.get("id")).toBe(ids.join(","));
  });

  it("keeps listed videos and marks playback checks incomplete when the detail lookup is rate limited", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(playlistTitle))
      .mockResolvedValueOnce(Response.json({ items: [video, missing] }))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    const result = await importYoutubePlaylist(id, "test_key", transport);
    expect(result).toMatchObject({ kind: "imported", completion: "partial", issue: "provider_rate_limited", playlist: { entries: [
      { id: videoId, availability: "listed", durationMs: undefined, youtubeVideo: { embedAllowed: undefined } },
      { id: "entry-2", availability: "unavailable" },
    ] } });
  });
});

describe("Apple Music catalog metadata adapter", () => {
  const link = { provider: "apple", id: "pl.fixture", storefront: "jp", collection: "catalog" } as const;
  const root = { data: [{ id: link.id, type: "playlists", attributes: { name: "Catalog mix" } }] };
  const track = {
    id: "catalog-1", type: "songs", attributes: { name: "First song", artistName: "Artist", albumName: "Album",
      durationInMillis: 198_000, isrc: "JPABC2601234" },
  };
  const linked = { ...track, id: "421", attributes: { ...track.attributes, url: "https://music.apple.com/jp/album/fixture/420?i=421" } };
  const path = "/v1/catalog/jp/playlists/pl.fixture/tracks";
  const fixtureToken = "signed.fixture.token";

  it("retains song artwork metadata without loading images or treating video artwork as an album cover", async () => {
    const artwork = { url: "https://is3-ssl.mzstatic.com/image/thumb/Music/fixture/{w}x{h}bb.jpg", width: 1200, height: 1200 };
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(root)).mockResolvedValueOnce(Response.json({
      data: [
        { ...track, attributes: { ...track.attributes, artwork: { ...artwork, bgColor: "123456" } } },
        { ...track, attributes: { ...track.attributes, artwork: { ...artwork, url: artwork.url.replace(".mzstatic.com", ".example") } } },
        { ...track, type: "music-videos", attributes: { ...track.attributes, artwork } },
      ],
    }));
    const result = await importApplePlaylist(link, fixtureToken, transport);
    if (result.kind !== "imported") throw new Error("Expected an Apple playlist");
    const parsed = playlistImportResult.parse({ playlist: result.playlist, completion: result.completion });
    expect(parsed.playlist.entries.map(({ appleArtwork }) => appleArtwork)).toEqual([artwork, undefined, undefined]);
    expect(parsed.playlist.entries.map(({ availability }) => availability)).toEqual(["listed", "listed", "listed"]);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("retains a canonical Apple link when supplied, with no link on a malformed catalog row", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(root)).mockResolvedValueOnce(Response.json({
      data: [linked, { ...track, attributes: { ...track.attributes, url: 7 } }],
    }));
    await expect(importApplePlaylist(link, fixtureToken, transport)).resolves.toMatchObject({
      kind: "imported", completion: "complete", playlist: { entries: [
        { id: "421", appleMusicUrl: linked.attributes.url },
        { id: "catalog-1", availability: "listed", appleMusicUrl: undefined },
      ] },
    });
  });

  it("uses the requested storefront, safely follows offset pages and keeps duplicate positions", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(root))
      .mockResolvedValueOnce(Response.json({ data: [
        track, { id: "absent", type: "songs" }, { id: "other", type: "unknown-resource", attributes: { name: "Other resource" } },
      ], next: `${path}?offset=3` }))
      .mockResolvedValueOnce(Response.json({ data: [track] }));
    const result = await importApplePlaylist(link, fixtureToken, transport);
    expect(result).toMatchObject({ kind: "imported", completion: "complete", playlist: {
      title: "Catalog mix", origin: { provider: "apple", id: link.id, storefront: "jp" }, entries: [
        { source: "apple", id: "catalog-1", availability: "listed", durationMs: 198_000, album: "Album", isrc: "JPABC2601234" },
        { id: "absent", availability: "unavailable" },
        { id: "other", availability: "unsupported" },
        { id: "catalog-1", availability: "listed" },
      ],
    } });
    const urls = transport.mock.calls.map(([url]) => new URL(String(url)));
    expect(urls.map((url) => url.pathname)).toEqual(["/v1/catalog/jp/playlists/pl.fixture", path, path]);
    expect(urls[2]?.searchParams.get("offset")).toBe("3");
    expect(urls.every((url) => url.origin === "https://api.music.apple.com" && !url.href.includes(fixtureToken))).toBe(true);
    expect(transport.mock.calls[0]?.[1]).toMatchObject({ headers: { authorization: `Bearer ${fixtureToken}` }, redirect: "error" });
  });

  it("resumes a long catalog playlist at the returned offset in the same storefront", async () => {
    const transport = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname !== path) return Response.json(root);
      const offset = Number(url.searchParams.get("offset") ?? "0");
      return Response.json({ data: [track], next: offset < 20 ? `${path}?offset=${offset + 1}` : undefined });
    });
    const first = await importApplePlaylist(link, fixtureToken, transport);
    expect(first).toMatchObject({ kind: "imported", completion: "partial", continuation: { provider: "apple", offset: 20 } });
    if (first.kind !== "imported" || first.continuation?.provider !== "apple") throw new Error("Expected Apple resume offset");
    expect(first.playlist.entries).toHaveLength(20);

    const next = await importApplePlaylist(link, fixtureToken, transport, undefined, first.continuation.offset);
    expect(next).toMatchObject({ kind: "imported", completion: "complete", playlist: {
      origin: { provider: "apple", id: link.id, storefront: "jp" }, entries: [{ id: track.id }],
    } });
    expect(new URL(String(transport.mock.calls.at(-1)?.[0])).searchParams.get("offset")).toBe("20");
  });

  it.each([
    "https://untrusted.example/next",
    "/v1/catalog/us/playlists/pl.fixture/tracks?offset=1",
    "/v1/catalog/jp/playlists/pl.other/tracks?offset=1",
    "/v1/catalog/jp/playlists/pl.fixture/tracks?offset=0",
  ])("does not follow a continuation outside the next offset for this playlist (%s)", async (next) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(root))
      .mockResolvedValueOnce(Response.json({ data: [track], next }));
    await expect(importApplePlaylist(link, fixtureToken, transport)).resolves.toMatchObject({
      kind: "imported", completion: "partial", playlist: { entries: [{ id: "catalog-1" }] },
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("reports a missing storefront result without searching other catalogs", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(importApplePlaylist(link, fixtureToken, transport)).resolves.toEqual({ kind: "error", code: "playlist_not_found" });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(String(transport.mock.calls[0]?.[0])).toContain("/catalog/jp/");
  });

  it("distinguishes expired credentials and excludes personal-library links", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(importApplePlaylist(link, fixtureToken, transport))
      .resolves.toEqual({ kind: "error", code: "provider_credentials_rejected" });
    await expect(importApplePlaylist({ ...link, collection: "library" }, fixtureToken, transport))
      .resolves.toEqual({ kind: "error", code: "playlist_forbidden" });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

it("rejects a stalled session token read on cancellation even when the token arrives later", async () => {
  let deliver: ((token: string) => void) | undefined;
  const token = new Promise<string>((resolve) => { deliver = resolve; });
  const controller = new AbortController();
  const read = readSessionToken(() => token, controller.signal);
  const rejection = expect(read).rejects.toMatchObject({ name: "TimeoutError" });
  controller.abort(new DOMException("Deadline expired", "TimeoutError"));
  await rejection;
  deliver?.("late-fixture-token");
});

describe("Spotify authorization transaction", () => {
  const id = "37i9dQZF1DXcBWIGoYBM5M";
  const client = "abcdef0123456789abcdef0123456789";
  const origin = "http://127.0.0.1:8788";
  function tabStorage() {
    const values = new Map<string, string>();
    return {
      setItem: (key: string, value: string) => { values.set(key, value); },
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => { values.delete(key); },
    };
  }

  it("uses exact redirect URIs and consumes a matching PKCE callback only once", async () => {
    const redirected = spotifyRedirect(origin);
    if (!redirected) throw new Error("Expected IPv4 loopback redirect");
    expect(redirected).toBe("http://127.0.0.1:8788/import/spotify");
    expect(spotifyRedirect("http://localhost:8788")).toBeNull();
    const { transaction, challenge } = await prepareSpotifyImport(id, "sess_fixture");
    expect(challenge).toBe(createHash("sha256").update(transaction.verifier).digest("base64url"));
    const url = spotifyAuthorization(client, redirected, transaction.state, challenge);
    const authorized = trustedSpotifyAuthorization({ url }, transaction.state, challenge);
    expect(authorized.searchParams.get("redirect_uri")).toBe(redirected);
    expect(authorized.searchParams.get("scope")).toBe("playlist-read-private playlist-read-collaborative");
    const browser = tabStorage();
    rememberSpotifyImport(transaction, browser);
    const callback = new URLSearchParams({ state: transaction.state, code: "fixture-code" });
    expect(consumeSpotifyImport(callback, "sess_fixture", browser)).toEqual({
      url: `https://open.spotify.com/playlist/${id}`,
      spotifyGrant: { code: "fixture-code", verifier: transaction.verifier },
    });
    expect(() => consumeSpotifyImport(callback, "sess_fixture", browser)).toThrow(/no longer active/);
  });

  it("keeps a public album link through Spotify authorization without private playlist scopes", async () => {
    const albumUrl = "https://open.spotify.com/album/2lIZef4lzdvZkiiCzvPKj7";
    const album = parsePlaylistLink(`${albumUrl}?si=reference`);
    expect(album).toEqual({ provider: "spotify", id: "2lIZef4lzdvZkiiCzvPKj7", resource: "album" });
    const { transaction, challenge } = await prepareSpotifyImport(album.id, "sess_fixture", undefined, "album");
    const url = spotifyAuthorization(client, `${origin}/import/spotify`, transaction.state, challenge, "album");
    expect(trustedSpotifyAuthorization({ url }, transaction.state, challenge).searchParams.has("scope")).toBe(false);
    const browser = tabStorage();
    rememberSpotifyImport(transaction, browser);
    const callback = new URLSearchParams({ state: transaction.state, code: "fixture-code" });
    expect(consumeSpotifyImport(callback, "sess_fixture", browser).url).toBe(albumUrl);
  });

  it("binds authorization to the started session, state, and expiry and rejects an unexpected destination", async () => {
    const { transaction, challenge } = await prepareSpotifyImport(id, "sess_fixture");
    const browser = tabStorage();
    const callback = new URLSearchParams({ state: transaction.state, code: "fixture-code" });
    rememberSpotifyImport(transaction, browser);
    expect(() => consumeSpotifyImport(callback, "sess_other", browser)).toThrow(/does not match/);
    rememberSpotifyImport(transaction, browser);
    expect(() => consumeSpotifyImport(callback, "sess_fixture", browser, transaction.issuedAt + 601_000)).toThrow(/does not match/);
    rememberSpotifyImport(transaction, browser);
    callback.set("state", "wrong-state");
    expect(() => consumeSpotifyImport(callback, "sess_fixture", browser)).toThrow(/does not match/);
    expect(() => trustedSpotifyAuthorization({ url: "https://untrusted.example/authorize" }, transaction.state, challenge)).toThrow(/could not be verified/);
  });

  it("restores previous refresh metadata only for the matching, single-use callback", async () => {
    const previous = {
      playlist: {
        title: "Previous playlist", origin: { provider: "spotify", id },
        entries: [{ source: "spotify", id: "missing", title: "Missing", availability: "unavailable" }],
      },
      completion: "partial",
    } satisfies PlaylistImportResult;
    const { transaction } = await prepareSpotifyImport(id, "sess_fixture", previous);
    const browser = tabStorage();
    const denied = new URLSearchParams({ state: transaction.state, error: "access_denied" });
    expect(() => rememberSpotifyImport({ ...transaction, playlistId: "0".repeat(22) }, browser)).toThrow();
    rememberSpotifyImport(transaction, browser);
    expect(spotifyRefreshSnapshot(denied, "sess_other", browser)).toBeUndefined();
    expect(spotifyRefreshSnapshot(denied, "sess_fixture", browser, transaction.issuedAt + 601_000)).toBeUndefined();
    const mismatched = new URLSearchParams({ state: "wrong-state" });
    expect(spotifyRefreshSnapshot(mismatched, "sess_fixture", browser)).toBeUndefined();
    expect(spotifyRefreshSnapshot(denied, "sess_fixture", browser)).toEqual(previous);
    expect(() => consumeSpotifyImport(denied, "sess_fixture", browser)).toThrow(/declined/);
    expect(spotifyRefreshSnapshot(denied, "sess_fixture", browser)).toBeUndefined();
  });
});

describe("Spotify playlist metadata adapter", () => {
  const id = "37i9dQZF1DXcBWIGoYBM5M";
  const client = "abcdef0123456789abcdef0123456789";
  const redirect = "http://127.0.0.1:8788/import/spotify";
  const grant = { code: "fixture-code", verifier: "a".repeat(43) };
  const token = { access_token: "fixture-access-token", token_type: "Bearer" };
  const metadata = { id, name: "Fixture Spotify playlist" };
  const entry = { item: { type: "track", id: "track-1", name: "First track", explicit: true, artists: [{ name: "Fixture artist" }] } };
  const itemsPath = `https://api.spotify.com/v1/playlists/${id}/items`;

  it("exchanges the code on the server and follows verified offsets without dropping repeat or missing entries", async () => {
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(token))
      .mockResolvedValueOnce(Response.json(metadata))
      .mockResolvedValueOnce(Response.json({ offset: 0, items: [
        { item: { ...entry.item, external_ids: { isrc: "US-ABC-24-12345" } } }, { item: null },
        { item: { id: "episode-1", name: "Podcast episode", type: "episode" } },
        { is_local: true, item: { id: null, name: "Spotify local file", type: "track" } },
      ], next: `${itemsPath}?offset=4` }))
      .mockResolvedValueOnce(Response.json({ offset: 4, items: [{ item: { ...entry.item, external_ids: { ean: "0123456789" } } }], next: null }));
    const result = await importSpotifyPlaylist(id, client, redirect, grant, transport);
    expect(result).toMatchObject({ kind: "imported", completion: "complete", playlist: {
      origin: { provider: "spotify", id },
      entries: [
        { id: "track-1", availability: "listed", explicit: true, isrc: "USABC2412345" },
        { id: `${id}:1`, availability: "unavailable" },
        { id: "episode-1", availability: "unsupported" },
        { id: `${id}:3`, availability: "unsupported" },
        { id: "track-1", availability: "listed", isrc: undefined },
      ],
    } });
    expect(String(transport.mock.calls[0]?.[0])).toBe("https://accounts.spotify.com/api/token");
    expect(String(transport.mock.calls[0]?.[1]?.body)).toContain("code_verifier=");
    expect(String(transport.mock.calls[3]?.[0])).toContain("offset=4");
    expect(transport.mock.calls[3]?.[1]).toMatchObject({ headers: { authorization: "Bearer fixture-access-token" }, redirect: "error" });
    expect(JSON.stringify(result)).not.toContain("fixture-access-token");
  });

  it("imports album tracks in order and keeps the exact source edition for typography", async () => {
    const albumId = "2lIZef4lzdvZkiiCzvPKj7";
    const path = `https://api.spotify.com/v1/albums/${albumId}`;
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(token))
      .mockResolvedValueOnce(Response.json({ id: albumId, name: "BRAT", tracks: {
        offset: 0, next: `${path}/tracks?offset=2`, items: [entry.item, null],
      } }))
      .mockResolvedValueOnce(Response.json({ offset: 2, next: null,
        items: [{ ...entry.item, id: "second-track", name: "Second track" }],
      }));
    const result = await importSpotifyPlaylist(albumId, client, redirect, grant, transport, undefined, undefined, "album");
    expect(result).toMatchObject({ kind: "imported", completion: "complete", playlist: {
      origin: { provider: "spotify", id: albumId, resource: "album" },
      entries: [
        { id: "track-1", album: "BRAT", albumReference: { provider: "spotify", id: albumId } },
        { id: `${albumId}:1`, availability: "unavailable", albumReference: undefined },
        { id: "second-track", albumReference: { provider: "spotify", id: albumId } },
      ],
    } });
    expect(String(transport.mock.calls[1]?.[0])).toBe(path);
    expect(String(transport.mock.calls[2]?.[0])).toBe(`${path}/tracks?limit=50&offset=2`);
    if (result.kind !== "imported") throw new Error("Expected album import");
    for (const recording of result.playlist.entries.filter((track) => track.availability === "listed")) {
      expect(playlistTypographyReference(recording)).toEqual({ provider: "spotify", id: albumId });
    }
  });

  it("returns distinct expired authorization and inaccessible playlist results", async () => {
    const expired = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 400 }));
    await expect(importSpotifyPlaylist(id, client, redirect, grant, expired)).resolves.toEqual({
      kind: "error", code: "spotify_reauthorize",
    });
    const forbidden = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(token)).mockResolvedValueOnce(Response.json(metadata))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(importSpotifyPlaylist(id, client, redirect, grant, forbidden)).resolves.toEqual({
      kind: "error", code: "playlist_forbidden",
    });
  });

  it("keeps earlier rows as a partial import without following an unexpected continuation origin", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(token)).mockResolvedValueOnce(Response.json(metadata))
      .mockResolvedValueOnce(Response.json({ offset: 0, items: [entry], next: "https://untrusted.example/next?offset=1" }));
    await expect(importSpotifyPlaylist(id, client, redirect, grant, transport)).resolves.toMatchObject({
      kind: "imported", completion: "partial", playlist: { entries: [{ id: "track-1" }] },
    });
    expect(transport).toHaveBeenCalledTimes(3);
  });
});
