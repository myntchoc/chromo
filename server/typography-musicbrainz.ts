import { z } from "zod";
import { type ReleaseEdition, releaseReference } from "../shared/typography";
import { readBoundedJson } from "./read-json";
import type { DiscoveryMissStore, ProviderRateLimitGate } from "./typography-knowledge-providers";

const releaseId = z.string().transform((id, context) => {
  const parsed = releaseReference.safeParse({ provider: "musicbrainz-release", id });
  if (parsed.success) return parsed.data.id;
  context.addIssue({ code: "custom", message: "Invalid MusicBrainz release identifier" });
  return z.NEVER;
});
const searchResults = z.object({
  count: z.int().nonnegative(),
  offset: z.literal(0).default(0),
  releases: z.array(z.object({
    id: releaseId,
    title: z.string().min(1).max(500),
    barcode: z.string().nullish(),
    "artist-credit": z.array(z.object({ name: z.string(), joinphrase: z.string().default("") })).min(1).max(50),
    date: z.string().max(10).optional(),
    country: z.string().max(2).optional(),
    disambiguation: z.string().max(500).optional(),
  })).max(25),
});

export const musicBrainzLookupEvidence = z.object({
  status: z.enum(["proposed", "ambiguous"]),
  provider: z.literal("musicbrainz"),
  method: z.literal("barcode-title-artist"),
  verification: z.literal("unreviewed"),
  barcode: z.string(),
  candidates: z.array(z.object({
    id: releaseId, title: z.string(), artist: z.string(),
    date: z.string().optional(), country: z.string().optional(), disambiguation: z.string().optional(),
  })).max(25),
  truncated: z.boolean(),
  checkedAt: z.iso.datetime(),
});

export type MusicBrainzLookupEvidence = z.infer<typeof musicBrainzLookupEvidence>;
type Candidate = MusicBrainzLookupEvidence["candidates"][number];

export type MusicBrainzEvidenceStore = {
  read(fingerprint: string): Promise<MusicBrainzLookupEvidence | undefined>;
  save(fingerprint: string, observation: MusicBrainzLookupEvidence): Promise<void>;
};

type ReleaseLookup =
  | { status: "blocked"; reason: "access-policy" | "missing-barcode" | "ambiguous-barcode" | "request-limit" }
  | { status: "failed"; reason: "request-failed" | "invalid-response" }
  | { status: "none" }
  | MusicBrainzLookupEvidence;

export const musicBrainzAccess = z.object({
  mode: z.enum(["noncommercial", "commercial-approved"]),
  contact: z.url({ protocol: /^https$/ }).max(200),
});
const normalized = (value: string) => value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

export async function lookupMusicBrainzRelease(
  edition: ReleaseEdition,
  options: {
    access: unknown;
    rateLimitGate: ProviderRateLimitGate;
    missStore: DiscoveryMissStore;
    evidenceStore?: MusicBrainzEvidenceStore;
    fetcher?: typeof fetch;
  },
): Promise<ReleaseLookup> {
  const access = musicBrainzAccess.safeParse(options.access);
  if (!access.success) return { status: "blocked", reason: "access-policy" };
  const barcodes = [...new Set([
    ...edition.references.flatMap((ref) => ref.provider === "barcode" ? [ref.id] : []),
    ...edition.observedBarcodes ?? [],
  ])];
  const [barcode] = barcodes;
  if (!barcode) return { status: "blocked", reason: "missing-barcode" };
  if (barcodes.length > 1) return { status: "blocked", reason: "ambiguous-barcode" };
  const fingerprint = JSON.stringify(["musicbrainz-release-search-v3", access.data.mode, edition.key, barcode,
    normalized(edition.title), normalized(edition.artist), edition.edition, edition.artworkHash]);
  try {
    const known = await options.evidenceStore?.read(fingerprint);
    if (known) return known;
    if (await options.missStore.has(fingerprint)) return { status: "none" };
    const signal = AbortSignal.timeout(5_000);
    if (!await options.rateLimitGate("musicbrainz", 1_000, signal)) {
      return { status: "blocked", reason: "request-limit" };
    }
    signal.throwIfAborted();
    const url = new URL("https://musicbrainz.org/ws/2/release/");
    url.search = new URLSearchParams({ query: `barcode:${barcode}`, fmt: "json", limit: "25" }).toString();
    const response = await (options.fetcher ?? fetch)(url, {
      signal, redirect: "error",
      headers: { accept: "application/json", "user-agent": `Chromo/0.1 (${access.data.contact})` },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: "failed", reason: "request-failed" };
    }
    const parsed = searchResults.safeParse(await readBoundedJson(response, 512 * 1024));
    if (!parsed.success || parsed.data.count < parsed.data.releases.length) {
      return { status: "failed", reason: "invalid-response" };
    }
    const candidates = new Map<string, Candidate>();
    for (const item of parsed.data.releases) {
      const artist = item["artist-credit"].map(({ name, joinphrase }) => name + joinphrase).join("");
      if (item.barcode !== barcode || normalized(item.title) !== normalized(edition.title) ||
          normalized(artist) !== normalized(edition.artist)) continue;
      candidates.set(item.id, {
        id: item.id, title: item.title, artist, date: item.date, country: item.country, disambiguation: item.disambiguation,
      });
    }
    const truncated = parsed.data.count > parsed.data.releases.length;
    if (!candidates.size && !truncated) {
      await options.missStore.save(fingerprint, 60 * 60 * 1_000);
      return { status: "none" };
    }
    const observation: MusicBrainzLookupEvidence = {
      provider: "musicbrainz", method: "barcode-title-artist", verification: "unreviewed", barcode,
      status: candidates.size === 1 && !truncated ? "proposed" : "ambiguous",
      candidates: [...candidates.values()], truncated, checkedAt: new Date().toISOString(),
    };
    await options.evidenceStore?.save(fingerprint, observation);
    return observation;
  } catch {
    return { status: "failed", reason: "request-failed" };
  }
}
