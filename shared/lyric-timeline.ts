export type WordCue = {
  text: string;
  startMs: number;
  endMs?: number;
};

export type LyricLane = { id: string; kind: "vocal" | "background" | "translation" | "romanization" };
type LyricMetadata = { id: string; lane?: LyricLane; language?: string };
export type TextLyricLine = LyricMetadata & { text: string };
export type UntimedLyricAnnotation = TextLyricLine & { lane: { id: string; kind: "translation" | "romanization" } };
export type LyricLine = LyricMetadata & { startMs: number; endMs?: number } & (
  | { kind: "line"; text: string }
  | { kind: "words"; words: readonly [WordCue, ...WordCue[]] }
);

export type Lyrics =
  | {
    kind: "timed";
    lines: readonly [LyricLine, ...LyricLine[]];
    untimedTranscript?: readonly TextLyricLine[];
    untimedAnnotations?: readonly UntimedLyricAnnotation[];
  }
  | { kind: "plain"; lines: readonly TextLyricLine[] }
  | { kind: "none" };

export function lineStart(line: LyricLine): number {
  return line.startMs;
}

export function lineText(line: LyricLine): string {
  return line.kind === "line" ? line.text : line.words.map((word) => word.text).join("");
}

export function isSinglePhraseCue(cues: readonly { text: string }[]): boolean {
  const [cue] = cues;
  if (cues.length !== 1 || !cue) return false;
  const tokens = cue.text.split(/[ \t\r\n]+/u).filter((token) => /[\p{L}\p{N}]/u.test(token));
  return tokens.length > 1 && tokens.some((token) => /\p{L}/u.test(token));
}

export function lyricsTier(lyrics: Lyrics) {
  if (lyrics.kind !== "timed") return lyrics.kind;
  if (lyrics.untimedTranscript) return "partial";
  let hasWords = false;
  let hasLines = false;
  for (const line of lyrics.lines) {
    if (!isVocalLine(line)) continue;
    if (line.kind === "words") hasWords = true;
    else hasLines = true;
    if (hasWords && hasLines) return "mixed";
  }
  return hasWords ? "word" : "line";
}

export const lyricTierRank = { none: 0, plain: 1, partial: 2, line: 3, mixed: 4, word: 5 };

export function wordTimedLines(lyrics: Lyrics): number {
  return lyrics.kind === "timed" ? lyrics.lines.filter((line) => isVocalLine(line) && line.kind === "words").length : 0;
}

export function isVocalLine(line: Pick<LyricMetadata, "lane">) {
  return line.lane?.kind !== "translation" && line.lane?.kind !== "romanization";
}

export function lyricLaneKey(line: LyricMetadata) {
  return line.lane ? `${line.lane.kind}:${line.lane.id}` : "";
}

export function separateOverlaps(lines: LyricLine[], endOf = (line: LyricLine) => line.endMs ?? 0): LyricLine[] | undefined {
  const groups = new Map<string, { start: number; slot: number; earliest: number; ends: number[] }>();
  const separated: LyricLine[] = [];
  for (const line of lines.sort((first, second) => first.startMs - second.startMs)) {
    const key = lyricLaneKey(line);
    const group = groups.get(key) ?? { start: -Infinity, slot: 0, earliest: Infinity, ends: [] };
    const { ends, start, slot: last } = group;
    // The prefix before the last slot stays occupied until its earliest end, or throughout a tie.
    const tied = line.startMs === start;
    let slot = tied || line.startMs < group.earliest ? last : 0;
    let earliest = slot ? group.earliest : Infinity;
    for (let end = ends[slot]; end !== undefined; end = ends[++slot]) {
      if (end <= line.startMs && !(tied && slot === last)) break;
      earliest = Math.min(earliest, end);
    }
    if (slot && line.lane?.kind === "vocal") return undefined;
    if (!ends.length) groups.set(key, group);
    ends[slot] = endOf(line);
    group.earliest = earliest;
    group.start = line.startMs;
    group.slot = slot;
    separated.push(slot === 0 ? line : {
      ...line,
      lane: { kind: line.lane?.kind ?? "vocal", id: `parallel:${key}:${slot}` },
    });
  }
  return separated;
}

const vocalTimelines = new WeakMap<readonly LyricLine[], LyricLine[][]>();

function groupLanes(lines: readonly LyricLine[], vocalOnly: boolean) {
  const grouped = new Map<string, LyricLine[]>();
  for (const line of lines) {
    if (vocalOnly && !isVocalLine(line)) continue;
    const key = lyricLaneKey(line);
    const group = grouped.get(key);
    if (group) group.push(line);
    else grouped.set(key, [line]);
  }
  return grouped;
}

export function vocalLinesByLane(lines: readonly LyricLine[]): readonly (readonly LyricLine[])[] {
  const cached = vocalTimelines.get(lines);
  if (cached) return cached;
  const ordered = [...groupLanes(lines, true).values()].sort((first, second) =>
    Number(first[0]?.lane?.kind === "background") - Number(second[0]?.lane?.kind === "background"));
  vocalTimelines.set(lines, ordered);
  return ordered;
}

export function activeLineIndex(lines: readonly LyricLine[], positionMs: number): number {
  // Normalized lines are ordered by their start. Select the last line that has started.
  let lower = 0;
  let upper = lines.length;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    const line = lines[middle];
    if (line && lineStart(line) <= positionMs) lower = middle + 1;
    else upper = middle;
  }
  return lower - 1;
}

export function lyricDisplayEnd(lane: readonly LyricLine[], line: LyricLine, durationMs: number): number {
  if (line.endMs !== undefined) return line.endMs;
  const lastWord = line.kind === "words" ? line.words.at(-1) : undefined;
  const next = lane[activeLineIndex(lane, lastWord?.startMs ?? line.startMs) + 1];
  return Math.max(next?.startMs ?? durationMs, lastWord?.endMs ?? 0);
}

export function lyricsWithDisplayEnds(lyrics: Lyrics, durationMs: number, scope: "source" | "voice"): Lyrics {
  if (lyrics.kind !== "timed" || lyrics.lines.every(({ endMs }) => endMs !== undefined)) return lyrics;
  const { lines } = lyrics;
  const lanes = scope === "voice" ? groupLanes(lines, false) : undefined;
  const [first, ...rest] = lines;
  const withEnd = (line: LyricLine): LyricLine => {
    if (line.endMs !== undefined) return line;
    let endMs = lyricDisplayEnd(lanes?.get(lyricLaneKey(line)) ?? lines, line, durationMs);
    if (lyrics.untimedTranscript) {
      const lastWord = line.kind === "words" ? line.words.at(-1) : undefined;
      // A partial timeline can skip whole verses between supplied cues.
      endMs = Math.min(endMs, Math.max(line.startMs + 4000, (lastWord?.startMs ?? 0) + 1000, lastWord?.endMs ?? 0));
    }
    return { ...line, endMs };
  };
  return { ...lyrics, lines: [withEnd(first), ...rest.map(withEnd)] };
}

export function soundingLineIndex(lines: readonly LyricLine[], positionMs: number): number {
  const index = activeLineIndex(lines, positionMs);
  const line = lines[index];
  return line && positionMs < (line.endMs ?? Infinity) ? index : -1;
}

export function wordEndMs(line: Extract<LyricLine, { kind: "words" }>, index: number): number {
  return Math.min(line.words[index]?.endMs ?? Infinity, line.words[index + 1]?.startMs ?? Infinity, line.endMs ?? Infinity);
}

export function activeWordIndex(line: LyricLine, positionMs: number): number {
  if (line.kind === "line") return -1;
  return line.words.findIndex((word, index) => word.startMs <= positionMs && positionMs < wordEndMs(line, index));
}
