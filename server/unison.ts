import { z } from "zod";
import { version } from "../package.json";
import {
  recordingIsrc, unisonEntityTag, unisonLookupResponse, type UnisonLookupRequest, type UnisonLookupResult,
} from "../shared/lyric-lookup";
import { maxLyricFileBytes, parseLocalLyrics } from "../shared/lrc";
import { parseTtml } from "../shared/ttml";
import { readBoundedJson } from "./read-json";
import { retryAfterSeconds } from "./retry-after";

const record = z.object({
  success: z.literal(true),
  data: z.object({
    id: z.number().int().positive(),
    videoId: z.string(),
    isrc: recordingIsrc.nullish(),
    matchedBy: z.string().optional(),
    song: z.string(),
    artist: z.string(),
    duration: z.number().positive().nullish(),
    submitter: z.object({ displayName: z.string(), keyId: z.string() }),
    format: z.enum(["ttml", "lrc", "plain"]),
    lyrics: z.string().min(1).max(maxLyricFileBytes),
  }),
});

function comparable(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function createUnisonLookup(fetcher = fetch, now = Date.now) {
  let retryAt = 0;
  let active = false;
  return async function lookup(input: UnisonLookupRequest, signal: AbortSignal): Promise<UnisonLookupResult> {
    if (retryAt > now()) return { kind: "rate_limited", retryAfterSeconds: Math.ceil((retryAt - now()) / 1000) };
    if (active) return { kind: "rate_limited", retryAfterSeconds: 1 };
    active = true;
    try {
      const url = new URL("https://unison.betterlyrics.org/lyrics");
      url.searchParams.set("isrc", input.isrc);
      signal.throwIfAborted();
      const response = await fetcher(url, {
        headers: { accept: "application/json", "User-Agent": `Chromo/${version} (https://github.com/myntchoc/chromo)`,
          ...(input.cache?.etag && { "if-none-match": input.cache.etag }) },
        redirect: "error", signal,
      });
      signal.throwIfAborted();
      if (response.status === 504) return { kind: "timeout" };
      const noStore = response.headers.get("cache-control")?.split(",")
        .some((directive) => directive.trim().toLowerCase() === "no-store");
      if (response.status === 304) {
        const requested = input.cache?.etag;
        const returned = response.headers.get("etag");
        const agrees = returned === null || returned.replace(/^W\//, "") === requested?.replace(/^W\//, "");
        return requested && agrees && !noStore ? { kind: "unchanged" } : { kind: "unavailable" };
      }

      if (response.status === 429) {
        const seconds = retryAfterSeconds(response.headers.get("retry-after"), now()) ?? 60;
        retryAt = now() + seconds * 1000;
        return { kind: "rate_limited", retryAfterSeconds: seconds };
      }
      if (response.status === 404 || response.status === 410) return { kind: "no_match" };
      if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) return { kind: "unavailable" };
      const body = await readBoundedJson(response, 1024 * 1024);
      signal.throwIfAborted();
      if (response.status === 503 && z.object({ code: z.literal("LOOKUP_PENDING") }).safeParse(body).success) {
        const seconds = retryAfterSeconds(response.headers.get("retry-after"), now()) ?? 5;
        retryAt = now() + seconds * 1000;
        return { kind: "pending", retryAfterSeconds: seconds };
      }
      if (!response.ok) return { kind: "unavailable" };

      const parsed = record.safeParse(body);
      if (!parsed.success) return { kind: "unavailable" };
      const data = parsed.data.data;
      if (data.matchedBy !== "isrc" || data.isrc !== input.isrc || comparable(data.song) !== comparable(input.title) ||
        comparable(data.artist) !== comparable(input.artist) ||
        (data.duration !== undefined && data.duration !== null && Math.abs(data.duration * 1000 - input.durationMs) > 2000)) {
        return { kind: "no_match" };
      }
      const lyrics = data.format === "ttml" ? parseTtml(data.lyrics, input.durationMs) : data.format === "lrc"
        ? parseLocalLyrics(data.lyrics, input.durationMs)
        : { kind: "plain", lines: data.lyrics.split(/\r?\n/).filter((text) => text.trim())
          .map((text, index) => ({ id: `unison-${index}`, text })) };
      const etag = !noStore && input.cache ? unisonEntityTag.safeParse(response.headers.get("etag")) : undefined;
      const result = unisonLookupResponse.safeParse({
        kind: "match", id: data.id, lyrics, credit: { videoId: data.videoId, ...data.submitter },
        format: data.format, evidence: data.duration == null ? "isrc" : "isrc-duration",
        ...(etag?.success && { etag: etag.data }),
      });
      return result.success ? result.data : { kind: "unavailable" };
    } catch (error) {
      const cause = signal.aborted ? signal.reason : error;
      return { kind: cause instanceof DOMException && cause.name === "TimeoutError" ? "timeout" : "unavailable" };
    } finally {
      active = false;
      retryAt = Math.max(retryAt, now() + 250);
    }
  };
}

export const lookupUnison = createUnisonLookup();
