import { parseDocument } from "yaml";
import { z } from "zod";
import packageInfo from "../package.json" with { type: "json" };
import { type LrclibLookupResult, type LyricLookupRequest, type LyricSourceFormat, lrclibLookupResponse } from "../shared/lyric-lookup";
import { isSinglePhraseCue, lineText, type LyricLine, lyricDisplayEnd, type Lyrics, lyricTierRank, lyricsTier, separateOverlaps, type WordCue } from "../shared/lyric-timeline";
import { maxLyricFileBytes, parseLocalLyrics } from "../shared/lrc";
import { readBoundedJson } from "./read-json";
import { retryAfterSeconds } from "./retry-after";

const providerText = z.string().max(maxLyricFileBytes).nullish();
const record = z.object({
  id: z.number().int().positive(), trackName: z.string(), artistName: z.string(),
  albumName: z.string(), duration: z.number(), instrumental: z.boolean(),
  plainLyrics: providerText, syncedLyrics: providerText, lyricsfile: providerText,
});
const ms = z.number().int().nonnegative();
const lyricLine = z.object({
  text: z.string().trim().min(1).max(4000), start_ms: ms.optional(), end_ms: ms.optional(),
  words: z.array(z.object({
    text: z.string().min(1).max(500), start_ms: ms, end_ms: ms.optional(),
  })).max(500).optional(),
});
const lyricsfile = z.object({
  version: z.literal("1.0"), lines: z.array(lyricLine).max(1600).optional(),
  plain: z.string().max(maxLyricFileBytes).optional(),
});

function normalize(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

function wordTimeline(line: z.infer<typeof lyricLine>, startMs: number, recordingEnd: number): [WordCue, ...WordCue[]] | undefined {
  const words = line.words;
  if (!words?.length || isSinglePhraseCue(words) || normalize(words.map(({ text }) => text).join("")) !== normalize(line.text)) return;
  const cues: WordCue[] = [];
  for (const [index, word] of words.entries()) {
    const next = words[index + 1]?.start_ms;
    const limit = Math.min(line.end_ms ?? recordingEnd, next ?? recordingEnd);
    if (word.start_ms < startMs || word.start_ms >= limit ||
      (word.end_ms !== undefined && (word.end_ms <= word.start_ms || word.end_ms > limit))) return;
    cues.push({ text: word.text, startMs: word.start_ms, endMs: word.end_ms });
  }
  const [first, ...rest] = cues;
  return first ? [first, ...rest] : undefined;
}

export function normalizeLyricsfile(content: string, durationMs: number): Lyrics | undefined {
  try {
    const doc = parseDocument(content, { schema: "core", version: "1.2", uniqueKeys: true });
    if (doc.errors.length || doc.warnings.length) return;
    const result = lyricsfile.safeParse(doc.toJS({ maxAliasCount: 0 }));
    if (!result.success) return;
    const { lines, plain } = result.data;
    const timed: LyricLine[] = [];
    let previousStart = -1;
    for (const [index, line] of (lines ?? []).entries()) {
      const startMs = line.start_ms;
      if (startMs === undefined || startMs < previousStart || startMs >= durationMs ||
        (line.end_ms !== undefined && (line.end_ms <= startMs || line.end_ms > durationMs))) {
        const fallback = plain || lines?.map(({ text }) => text).join("\n");
        return fallback ? { kind: "plain", lines: fallback.split(/\r?\n/).filter((text) => text.trim())
          .map((text, index) => ({ id: `lrclib-plain-${index}`, text })) } : undefined;
      }
      const id = `lrclib-${index}`;
      const words = wordTimeline(line, startMs, durationMs);
      timed.push(words ? { kind: "words", id, startMs, endMs: line.end_ms, words }
        : { kind: "line", id, startMs, endMs: line.end_ms, text: line.text });
      previousStart = startMs;
    }
    const [first, ...rest] = separateOverlaps(timed, (line) => lyricDisplayEnd(timed, line, durationMs)) ?? [];
    if (first) {
      const lyrics = { kind: "timed", lines: [first, ...rest] } satisfies Lyrics;
      const textLines = (plain ?? "").split(/\r?\n/).filter((text) => text.trim())
        .map((text, index) => ({ id: `lrclib-plain-${index}`, text }));
      return withUntimedTranscript(lyrics, { kind: "plain", lines: textLines }) ?? lyrics;
    }
    return plain ? parseLocalLyrics(plain, durationMs) : undefined;
  } catch {
    return;
  }
}

function transcript(lyrics: Lyrics) {
  const lines = lyrics.kind === "timed" ? lyrics.untimedTranscript?.map(({ text }) => text) ?? lyrics.lines.map(lineText)
    : lyrics.kind === "plain" ? lyrics.lines.map(({ text }) => text) : [];
  const comparable = lines.map((line) => normalize(line).replace(/[^\p{Letter}\p{Number}\p{Mark}]/gu, "")).filter(Boolean);
  return { lines: comparable, text: comparable.join("") };
}

function containsLines(candidate: ReturnType<typeof transcript>, reference: ReturnType<typeof transcript>) {
  let matched = 0;
  for (const line of reference.lines) {
    if (line === candidate.lines[matched]) matched += 1;
  }
  return matched === candidate.lines.length;
}

function isExcerpt(candidate: ReturnType<typeof transcript>, reference: ReturnType<typeof transcript>) {
  // Ignore minor editorial differences and compare only recognizable excerpts.
  if (!candidate.text.length || candidate.text.length >= reference.text.length * 0.75) return false;
  return reference.text.includes(candidate.text) || containsLines(candidate, reference);
}

function withUntimedTranscript(lyrics: Lyrics, reference: Lyrics | undefined): Lyrics | undefined {
  if (lyrics.kind !== "timed" || reference?.kind !== "plain") return;
  if (reference.lines.length > 1600 || reference.lines.some(({ text }) => text.length > 4000)) return;
  const timed = transcript({ kind: "timed", lines: lyrics.lines });
  const plain = transcript(reference);
  if (timed.lines.length !== lyrics.lines.length || timed.lines.length >= plain.lines.length ||
      timed.text.length >= plain.text.length * 0.75 || !containsLines(timed, plain)) return;
  return { ...lyrics, untimedTranscript: reference.lines };
}

function selectedLyrics(value: z.infer<typeof record>, durationMs: number) {
  const choices: { lyrics: Lyrics; format: LyricSourceFormat }[] = [];
  if (value.lyricsfile) {
    const lyrics = normalizeLyricsfile(value.lyricsfile, durationMs);
    if (lyrics && lyrics.kind !== "none") choices.push({ lyrics, format: "lyricsfile" });
  }
  for (const source of [value.syncedLyrics, value.plainLyrics]) {
    if (!source) continue;
    try {
      const lyrics = parseLocalLyrics(source, durationMs);
      if (lyrics.kind !== "none") choices.push({ lyrics, format: lyrics.kind === "plain" ? "plain" : "lrc" });
    } catch {
      // The provider may still have a usable untimed representation.
    }
  }
  const comparable = choices.map((choice) => ({ choice, transcript: transcript(choice.lyrics) }));
  // Only use the longer transcript as evidence when it contains the same lyric text.
  const complete = comparable.filter((candidate) =>
    !comparable.some((reference) => isExcerpt(candidate.transcript, reference.transcript)));
  return comparable.flatMap((candidate) => {
    if (complete.includes(candidate)) return [candidate.choice];
    for (const reference of complete) {
      const lyrics = withUntimedTranscript(candidate.choice.lyrics, reference.choice.lyrics);
      if (lyrics) return [{ ...candidate.choice, lyrics }];
    }
    return [];
  })
    .sort((left, right) => lyricTierRank[lyricsTier(right.lyrics)] - lyricTierRank[lyricsTier(left.lyrics)])[0];
}

export function createLrclibLookup(fetcher = fetch, now = Date.now) {
  let retryAt = 0;
  let active = false;
  return async function lookup(input: LyricLookupRequest, signal: AbortSignal): Promise<LrclibLookupResult> {
    if (retryAt > now()) return { kind: "rate_limited", retryAfterSeconds: Math.ceil((retryAt - now()) / 1000) };
    if (active) return { kind: "rate_limited", retryAfterSeconds: 1 };
    active = true;
    const target = new URL("https://lrclib.net/api/get");
    target.search = new URLSearchParams({
      track_name: input.title, artist_name: input.artist,
      duration: String(input.durationMs / 1000),
    }).toString();
    if (input.album) target.searchParams.set("album_name", input.album);
    try {
      signal.throwIfAborted();
      const response = await fetcher(target, {
        headers: { accept: "application/json", "User-Agent": `Chromo/${packageInfo.version} (https://github.com/myntchoc/chromo)` },
        redirect: "error", signal,
      });
      signal.throwIfAborted();
      if (response.status === 504) return { kind: "timeout" };
      if (response.status === 429 || response.status === 503) {
        const delay = retryAfterSeconds(response.headers.get("retry-after"), now());
        if (response.status === 429 || delay !== undefined) {
          const seconds = delay ?? 60;
          retryAt = now() + seconds * 1000;
          return { kind: "rate_limited", retryAfterSeconds: seconds };
        }
      }
      if (response.status === 404) return { kind: "no_match" };
      if (!response.ok || !response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
        return { kind: "unavailable" };
      }
      const parsed = record.safeParse(await readBoundedJson(response, 1024 * 1024));
      signal.throwIfAborted();
      if (!parsed.success) return { kind: "unavailable" };
      const value = parsed.data;
      if (normalize(value.trackName) !== normalize(input.title) ||
        normalize(value.artistName) !== normalize(input.artist) ||
        (input.album !== undefined && normalize(value.albumName) !== normalize(input.album)) ||
        Math.abs(value.duration * 1000 - input.durationMs) > 2000) return { kind: "no_match" };
      if (value.instrumental) return { kind: "instrumental", id: value.id };
      const source = selectedLyrics(value, input.durationMs);
      const result = lrclibLookupResponse.safeParse({ kind: "match", id: value.id, ...source, evidence: "metadata-duration" });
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

export const lookupLrclib = createLrclibLookup();
