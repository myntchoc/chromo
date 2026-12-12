import type { LyricSourceFormat, RecordingEvidence, UnisonCredit } from "../../shared/lyric-lookup";
import type { LyricProviderId, Preferences } from "../../shared/contracts";
import { activeWordIndex, isVocalLine, type LyricLine, type Lyrics, lineStart, lineText, lyricTierRank, lyricsTier, lyricsWithDisplayEnds, soundingLineIndex, vocalLinesByLane, wordTimedLines } from "../../shared/lyric-timeline";

export type LyricCandidate = {
  id: string;
  provider: string;
  label: string;
  playbackAssetId: string;
  complete: boolean;
  lyrics: Lyrics;
  evidence: RecordingEvidence | "demo" | "user-file" | "embedded-file";
  format?: LyricSourceFormat | "sylt";
  credit?: UnisonCredit;
};

const timingRank = { none: 0, plain: 1, partial: 2, line: 3, mixed: 3, word: 3 };
const phraseEntryWindowMs = 150;
const evidenceRank: Record<LyricCandidate["evidence"], number> = {
  demo: 3, "isrc-duration": 3, "metadata-duration": 2, isrc: 1, "user-file": 1, "embedded-file": 1,
};

export function canUseLyrics(candidate: LyricCandidate, playbackAssetId: string, disabled: readonly LyricProviderId[]): boolean {
  return candidate.playbackAssetId === playbackAssetId && candidate.complete && candidate.lyrics.kind !== "none" &&
    !disabled.some((provider) => provider === candidate.provider);
}

export function selectLyrics({
  candidates,
  playbackAssetId,
  pin,
  preferences,
}: {
  candidates: readonly LyricCandidate[];
  playbackAssetId: string;
  pin?: string;
  preferences: Pick<Preferences, "preferWordSync" | "providerPriority" | "disabledLyricProviders">;
}): LyricCandidate | undefined {
  const eligible = candidates.filter((candidate) => canUseLyrics(candidate, playbackAssetId, preferences.disabledLyricProviders));
  const pinned = eligible.find((candidate) => candidate.id === pin);
  if (pinned) return pinned;
  const order = (provider: string) => {
    const index = preferences.providerPriority.indexOf(provider);
    return index < 0 ? preferences.providerPriority.length : index;
  };
  const rank = preferences.preferWordSync ? lyricTierRank : timingRank;
  const results = eligible.map((candidate) => {
    const tier = lyricsTier(candidate.lyrics);
    const wordCoverage = preferences.preferWordSync && tier === "mixed" && candidate.lyrics.kind === "timed"
      ? wordTimedLines(candidate.lyrics) / candidate.lyrics.lines.filter(isVocalLine).length : 0;
    return { candidate, rank: rank[tier], evidence: evidenceRank[candidate.evidence], wordCoverage, order: order(candidate.provider) };
  });
  return results.sort((left, right) =>
    right.rank - left.rank || right.evidence - left.evidence ||
    right.wordCoverage - left.wordCoverage || left.order - right.order)[0]?.candidate;
}

export function toLineLyrics(lyrics: Extract<Lyrics, { kind: "timed" }>): Lyrics {
  const toLine = (line: LyricLine): LyricLine => ({
    kind: "line",
    id: line.id,
    text: lineText(line),
    startMs: lineStart(line),
    endMs: line.endMs,
    lane: line.lane,
    language: line.language,
  });
  const [first, ...rest] = lyrics.lines;
  return { ...lyrics, lines: [toLine(first), ...rest.map(toLine)] };
}

export function atLyricBoundary(lyrics: Lyrics, beforeMs: number, positionMs: number): boolean {
  if (lyrics.kind !== "timed") return true;
  if (positionMs < beforeMs) return true;
  return vocalLinesByLane(lyrics.lines).every((lane) => {
    const after = soundingLineIndex(lane, positionMs);
    const cue = lane[after];
    if (!cue) return true;
    if (cue.kind === "line") return after !== soundingLineIndex(lane, beforeMs) && positionMs - cue.startMs <= phraseEntryWindowMs;
    const firstWord = cue.words[0].startMs;
    // A long gap between clock samples can land inside the first word instead of at its start.
    return beforeMs < firstWord && positionMs - firstWord <= phraseEntryWindowMs &&
      (positionMs < firstWord || activeWordIndex(cue, positionMs) === 0);
  });
}

export function playbackLyrics(lyrics: Lyrics, format: LyricCandidate["format"], durationMs: number): Lyrics {
  if (format === "json") return lyricsWithDisplayEnds(lyrics, durationMs, "voice");
  return format === "lyricsfile" || (lyrics.kind === "timed" && lyrics.untimedTranscript)
    ? lyricsWithDisplayEnds(lyrics, durationMs, "source") : lyrics;
}
