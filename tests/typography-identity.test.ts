import { expect, it } from "vitest";
import { releaseReference } from "../shared/typography";

it("accepts exact external release identifiers and local audio hashes", () => {
  expect(releaseReference.parse({
    provider: "musicbrainz-release", id: "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30",
  }).provider).toBe("musicbrainz-release");
  expect(releaseReference.parse({
    provider: "musicbrainz-release-group", id: "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30",
  }).provider).toBe("musicbrainz-release-group");
  expect(releaseReference.parse({ provider: "discogs-release", id: "12345" }).id).toBe("12345");
  expect(releaseReference.parse({ provider: "barcode", id: "4006381333931" }).id).toBe("4006381333931");
  expect(releaseReference.parse({ provider: "audio", id: "a".repeat(64) }).provider).toBe("audio");
});

it("rejects malformed canonical identifiers and invalid EAN checksums", () => {
  expect(releaseReference.safeParse({ provider: "musicbrainz-release", id: "brat" }).success).toBe(false);
  expect(releaseReference.safeParse({ provider: "discogs-release", id: "0" }).success).toBe(false);
  expect(releaseReference.safeParse({ provider: "barcode", id: "4006381333932" }).success).toBe(false);
  expect(releaseReference.safeParse({ provider: "audio", id: "not-a-hash" }).success).toBe(false);
});
