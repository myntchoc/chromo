import { expect, it, vi } from "vitest";
import { edition } from "../shared/typography";
import { lookupMusicBrainzRelease } from "../server/typography-musicbrainz";

const release = edition.parse({
  key: "fixture.release", title: "Fixture Release", artist: "Fixture Artist", edition: "Standard",
  artworkHash: null, references: [{ provider: "barcode", id: "4006381333931" }],
  evidence: "Fixture with an edition-specific barcode.",
});
const result = {
  id: "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30", title: release.title,
  barcode: "4006381333931", "artist-credit": [{ name: release.artist }],
  date: "2026-12-11", country: "PH",
};

function options(releases = [result], count = releases.length) {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ count, releases }));
  return {
    fetcher,
    access: { mode: "noncommercial", contact: "https://example.com/contact" },
    rateLimitGate: vi.fn(async () => true),
    missStore: { has: vi.fn(async () => false), save: vi.fn(async () => {}) },
  };
}

it("proposes a matching barcode, artist and title without granting an edition mapping", async () => {
  const input = options([result, { ...result, id: "af390a37-46c8-4c87-903a-acee23a78529", title: "Other release" }]);
  const outcome = await lookupMusicBrainzRelease(release, input);
  expect(outcome).toMatchObject({ status: "proposed", candidates: [{ id: result.id, country: "PH" }] });
  expect(input.rateLimitGate).toHaveBeenCalledWith("musicbrainz", 1_000, expect.any(AbortSignal));
  const [url, request] = input.fetcher.mock.calls[0] ?? [];
  expect(String(url)).toBe("https://musicbrainz.org/ws/2/release/?query=barcode%3A4006381333931&fmt=json&limit=25");
  expect(request).toMatchObject({ redirect: "error", headers: { "user-agent": "Chromo/0.1 (https://example.com/contact)" } });
});

it("keeps duplicate-barcode editions and truncated results ambiguous", async () => {
  const another = { ...result, id: "af390a37-46c8-4c87-903a-acee23a78529", country: "GB" };
  await expect(lookupMusicBrainzRelease(release, options([result, another]))).resolves.toMatchObject({
    status: "ambiguous", truncated: false, candidates: [{ id: result.id }, { id: another.id }],
  });
  await expect(lookupMusicBrainzRelease(release, options([result], 26))).resolves.toMatchObject({
    status: "ambiguous", truncated: true,
  });
});

it("skips network calls on policy denial, a warm miss, or a denied reservation", async () => {
  const input = options();
  await expect(lookupMusicBrainzRelease(release, { ...input, access: {} })).resolves.toMatchObject({ status: "blocked" });
  expect(input.missStore.has).not.toHaveBeenCalled();
  input.missStore.has.mockResolvedValueOnce(true);
  await expect(lookupMusicBrainzRelease(release, input)).resolves.toEqual({ status: "none" });
  expect(input.rateLimitGate).not.toHaveBeenCalled();
  input.rateLimitGate.mockResolvedValueOnce(false);
  await expect(lookupMusicBrainzRelease(release, input)).resolves.toEqual({ status: "blocked", reason: "request-limit" });
  expect(input.fetcher).not.toHaveBeenCalled();
});

it("records confirmed misses and keeps service failures eligible for a later lookup", async () => {
  const input = options([]);
  input.fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(lookupMusicBrainzRelease(release, input)).resolves.toEqual({ status: "failed", reason: "request-failed" });
  expect(input.missStore.save).not.toHaveBeenCalled();
  await expect(lookupMusicBrainzRelease(release, input)).resolves.toEqual({ status: "none" });
  expect(input.missStore.save).toHaveBeenCalledOnce();
});
