import { maxLyricFileBytes } from "./lrc";
import { isSinglePhraseCue, isVocalLine, type LyricLine, lyricLaneKey, type Lyrics } from "./lyric-timeline";
import { normalizedLyricsSchema } from "./normalized-lyrics";

const jsonLyrics = normalizedLyricsSchema(Number.MAX_SAFE_INTEGER);

export function parseLyricJson(source: string, durationMs: number): Lyrics {
  if (new TextEncoder().encode(source).byteLength > maxLyricFileBytes) throw new Error("Choose a lyric file under 128 KiB.");
  let input: unknown;
  try {
    input = JSON.parse(source.replace(/^\ufeff/, ""));
  } catch {
    throw new Error("The lyric file contains invalid JSON.");
  }
  const result = jsonLyrics.safeParse(input);
  if (!result.success) throw new Error("Choose a normalized JSON file with timed or plain lyrics.");
  const lyrics = result.data;
  const annotations = lyrics.kind === "timed" ? lyrics.untimedAnnotations ?? [] : [];
  const ids = new Set([...lyrics.lines, ...annotations].map((line) => line.id));
  if (!ids.size) throw new Error("The lyric file does not contain any lyrics.");
  if (ids.size !== lyrics.lines.length + annotations.length) throw new Error("Each lyric line needs a unique ID.");
  if (annotations.some(({ text }) => !text.trim())) throw new Error("Every lyric line needs text.");
  if (lyrics.kind === "plain") {
    if (lyrics.lines.some(({ text }) => !text.trim())) throw new Error("Every lyric line needs text.");
    return lyrics;
  }
  if (!Number.isFinite(durationMs) || durationMs <= 0) throw new Error("Wait for the recording to load before importing timed lyrics.");
  if (!lyrics.lines.some(isVocalLine)) throw new Error("Timed lyrics need at least one vocal line.");

  const nextStartsByLane = new Map<string, number>();
  const previousStartsByLane = new Map<string, number>();
  let previousStart = -1;
  const limits = [...lyrics.lines].reverse().map((line) => {
    const lane = lyricLaneKey(line);
    const limit = nextStartsByLane.get(lane) ?? durationMs;
    nextStartsByLane.set(lane, line.startMs);
    return limit;
  }).reverse();
  for (const [index, line] of lyrics.lines.entries()) {
    const lane = lyricLaneKey(line);
    if (line.startMs < previousStart) throw new Error("Lyric lines must have increasing start times in each voice and be ordered across voices.");
    if (line.startMs <= (previousStartsByLane.get(lane) ?? -1)) throw new Error("Lyric lines in a voice must have increasing start times.");
    const lineEnd = Math.min(limits[index] ?? durationMs, durationMs);
    if (line.startMs >= durationMs || (line.endMs !== undefined && (line.endMs <= line.startMs || line.endMs > lineEnd))) {
      throw new Error("A lyric line has invalid or overlapping times for this recording.");
    }
    previousStart = line.startMs;
    previousStartsByLane.set(lane, line.startMs);
    if (line.kind === "line") {
      if (!line.text.trim()) throw new Error("Every lyric line needs text.");
      continue;
    }
    let priorWord = line.startMs - 1;
    const limit = line.endMs ?? lineEnd;
    for (const [wordIndex, word] of line.words.entries()) {
      const nextWord = line.words[wordIndex + 1]?.startMs ?? limit;
      if (!word.text.trim()) throw new Error("Every word cue needs text.");
      if (word.startMs <= priorWord || word.startMs >= limit ||
          (word.endMs !== undefined && (word.endMs <= word.startMs || word.endMs > nextWord || word.endMs > limit))) {
        throw new Error("A word cue has invalid or overlapping times within its line.");
      }
      priorWord = word.startMs;
    }
  }
  const normalizeWordTiming = (line: LyricLine): LyricLine => {
    if (line.kind !== "words" || !isSinglePhraseCue(line.words)) return line;
    const { words, ...bounds } = line;
    return { ...bounds, kind: "line", text: words[0].text };
  };
  const [first, ...rest] = lyrics.lines;
  return { ...lyrics, lines: [normalizeWordTiming(first), ...rest.map(normalizeWordTiming)] };
}
