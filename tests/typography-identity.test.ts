import { expect, it } from "vitest";
import { edition, releaseReference } from "../shared/typography";

it("accepts exact external release identifiers and local audio hashes", () => {
  const mbid = "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30";
  expect(releaseReference.parse({ provider: "musicbrainz-release", id: mbid.toUpperCase() }).id).toBe(mbid);
  expect(releaseReference.parse({ provider: "musicbrainz-release", id: mbid }).id).toBe(mbid);
  expect(releaseReference.parse({ provider: "discogs-release", id: "12345" }).id).toBe("12345");
  expect(releaseReference.parse({ provider: "barcode", id: "4006381333931" }).id).toBe("4006381333931");
  expect(releaseReference.parse({ provider: "audio", id: "a".repeat(64) }).provider).toBe("audio");
});

it("rejects malformed canonical identifiers and invalid EAN checksums", () => {
  expect(releaseReference.safeParse({ provider: "musicbrainz-release", id: "brat" }).success).toBe(false);
  expect(releaseReference.safeParse({
    provider: "musicbrainz-release-group", id: "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30",
  }).success).toBe(false);
  expect(releaseReference.safeParse({ provider: "discogs-release", id: "0" }).success).toBe(false);
  expect(releaseReference.safeParse({ provider: "barcode", id: "4006381333932" }).success).toBe(false);
  expect(releaseReference.safeParse({ provider: "audio", id: "not-a-hash" }).success).toBe(false);
});

it("stores release-group identity as edition metadata rather than an edition alias", () => {
  const parsed = edition.parse({
    key: "brat.standard", title: "BRAT", artist: "Charli xcx", edition: "Standard",
    artworkHash: null, references: [
      { provider: "apple", id: "1739079976" },
      { provider: "audio", id: "a".repeat(64) },
    ],
    evidence: "Operator reviewed standard album mapping.",
    musicBrainzReleaseGroup: "0E1A7C1B-D13B-4F31-B2B2-BD3B7BA27C30",
    localAudio: { sha256: "a".repeat(64), trackTitle: "360", trackNumber: 1, discNumber: 1, durationMs: 188000 },
  });
  expect(parsed.musicBrainzReleaseGroup).toBe("0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30");
  expect(parsed.localAudio?.trackTitle).toBe("360");
  expect(edition.safeParse({
    ...parsed, localAudio: { ...parsed.localAudio, sha256: "b".repeat(64) },
  }).success).toBe(false);
});
