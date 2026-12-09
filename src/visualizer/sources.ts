import type { LyricSourceFormat, RecordingEvidence, UnisonCredit } from "../../shared/lyric-lookup";
import type { LyricProviderId, Preferences } from "../../shared/contracts";
import { isVocalLine, type LyricLine, type Lyrics, lineStart, lineText, lyricTierRank, lyricsTier, soundingLineIndex, vocalLinesByLane, wordTimedLines } from "../../shared/lyric-timeline";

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
    const before = soundingLineIndex(lane, beforeMs);
    return before < 0 || soundingLineIndex(lane, positionMs) !== before;
  });
}
