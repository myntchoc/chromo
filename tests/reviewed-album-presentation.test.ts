import { expect, test } from "vitest";
import type { ImportedLibrary } from "../src/studio/StudioViews";
import { reviewedAlbumPresentation } from "../src/studio/reviewed-album-presentation";

const album: ImportedLibrary = {
  completion: "complete",
  via: "service",
  playlist: {
    title: "Album - Submarine",
    origin: { provider: "youtube", id: "OLAK5uy_m5n8aTO9Pq_okaD4q_Ww5I2pvg2B3cTOA" },
    entries: [
      "AG_Yk-aPoPc", "-4sgxcdqCpQ", "_dDh0ebqp14", "Kp9g2_SoRHU", "5Y3rAfAafcQ", "MXxdiltmWOM", "thB6wpwJYEk",
      "_T6a7T9HSp0", "rsmtdQNStrc", "RXA6FvsVgc8", "oodQMZLjoBU", "Abumq7iWeWE", "E9pLQF6-ViM", "ZUDBd-md0VE",
    ].map((id) => ({ source: "youtube", availability: "listed", id, title: id })),
  },
};

test("13396cb4: every position contributes to the reviewed recording sequence", () => {
  const { entries } = album.playlist;
  expect(reviewedAlbumPresentation(album)).toBeDefined();
  for (const [index, entry] of entries.entries()) {
    const other = entries[(index + 1) % entries.length];
    if (!other) throw new Error("Expected another recording");
    for (const replacement of [other, { ...entry, source: "apple" as const }, { ...entry, id: entry.id.slice(1) }]) {
      const changed = entries.map((item, row) => row === index ? replacement : item);
      expect(reviewedAlbumPresentation({ ...album, playlist: { ...album.playlist, entries: changed } })).toBeUndefined();
    }
  }
});

test("uses reviewed evidence only for the exact imported original YouTube release", () => {
  const result = reviewedAlbumPresentation(album);
  expect(result?.recordings).toEqual(album.playlist.entries.map(({ id }) => id));
  expect(result?.recordings.every((id) => /^[A-Za-z0-9_-]{11}$/.test(id))).toBe(true);
  expect(result?.typography.family).toBe("Oxanium");
  expect(result?.palette.url).toMatch(/\/38700518243\.jpg$/);
  expect(reviewedAlbumPresentation({ ...album, via: "file" })).toBeUndefined();
  expect(reviewedAlbumPresentation({ ...album, playlist: {
    ...album.playlist,
    entries: [...album.playlist.entries].reverse(),
  } })).toBeUndefined();
  expect(reviewedAlbumPresentation({ ...album, playlist: {
    ...album.playlist,
    origin: { provider: "youtube", id: "OLAK5uy_aDifferentPlaylist" },
  } })).toBeUndefined();
});
