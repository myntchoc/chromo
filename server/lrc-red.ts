import { z } from "zod";
import { version } from "../package.json";
import { lrcRedLookupResponse, recordingIsrc, type LyricLookupRequest, type LrcRedLookupResult } from "../shared/lyric-lookup";
import { maxLyricFileBytes } from "../shared/lrc";
import { parseTtml } from "../shared/ttml";
import { readBoundedJson, readBoundedText } from "./read-json";
import { retryAfterSeconds } from "./retry-after";

export const lrcRedContact = z.email().max(254);
const catalog = z.object({ hits: z.array(z.unknown()).max(100) });
const song = z.object({
  isrc: recordingIsrc, title: z.string(), artist: z.string(), duration: z.number().positive(),
});
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

export function createLrcRedLookup(fetcher = fetch, now = Date.now) {
  let retryAt = 0;
  let active = false;
  return async (query: LyricLookupRequest, email: string, signal: AbortSignal): Promise<LrcRedLookupResult> => {
    if (retryAt > now()) return { kind: "rate_limited", retryAfterSeconds: Math.ceil((retryAt - now()) / 1000) };
    if (active) return { kind: "rate_limited", retryAfterSeconds: 1 };
    active = true;
    const request = (url: URL, accept: string) => fetcher(url, {
      headers: { accept, "User-Agent": `Chromo/${version} (https://chromo.live; ${email})` },
      credentials: "omit", redirect: "error", signal,
    });
    const status = (response: Response): LrcRedLookupResult => {
      if (response.status === 429) {
        const seconds = retryAfterSeconds(response.headers.get("retry-after"), now()) ?? 60;
        retryAt = now() + seconds * 1000;
        return { kind: "rate_limited", retryAfterSeconds: seconds };
      }
      if (response.status === 404) return { kind: "no_match" };
      return { kind: response.status === 504 ? "timeout" : "unavailable" };
    };
    try {
      const url = new URL("https://lrc.red/search.json");
      url.searchParams.set("q", `${query.title} ${query.artist}`);
      const search = await request(url, "application/json");
      if (!search.ok) {
        await search.body?.cancel();
        return status(search);
      }
      const records = catalog.safeParse(await readBoundedJson(search, 128 * 1024)).data;
      if (!records) return { kind: "unavailable" };
      const matching = records.hits.flatMap((value) => song.safeParse(value).data ?? []).filter((item) =>
        normalize(item.title) === normalize(query.title) && normalize(item.artist) === normalize(query.artist) &&
        Math.abs(item.duration * 1000 - query.durationMs) <= 2000);
      const codes = [...new Set(matching.map(({ isrc }) => isrc))];
      if (codes.length !== 1) return { kind: "no_match" };
      const source = await request(new URL(`https://lrc.red/s/${codes[0]}.ttml`), "application/ttml+xml, application/xml, text/xml");
      if (!source.ok) {
        await source.body?.cancel();
        return status(source);
      }
      const xml = await readBoundedText(source, maxLyricFileBytes);
      const lyrics = xml && parseTtml(xml, query.durationMs);
      return lrcRedLookupResponse.safeParse({ kind: "match", lyrics }).data ?? { kind: "no_match" };
    } catch {
      return { kind: signal.reason instanceof DOMException && signal.reason.name === "TimeoutError" ? "timeout" : "unavailable" };
    } finally {
      active = false;
    }
  };
}

export const lookupLrcRed = createLrcRedLookup();
