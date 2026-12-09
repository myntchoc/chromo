import { maxLyricFileBytes, parseLocalLyrics } from "../../shared/lrc";
import { type LyricLine, type Lyrics, lyricTierRank, lyricsTier, type WordCue } from "../../shared/lyric-timeline";
import type { LyricCandidate } from "./sources";

export type EmbeddedLyricTag =
  | { kind: "text"; text: string }
  | { kind: "sylt"; milliseconds: boolean; segments: { text: string; timestamp?: number }[] };

function plainText(text: string): Lyrics | undefined {
  const lines = text.split(/\r\n|\n|\r/).flatMap((line, index) => line.trim() ? [{ id: `embedded-${index}`, text: line.trim() }] : []);
  return lines.length ? { kind: "plain", lines } : undefined;
}

function timedSyllables(tag: Extract<EmbeddedLyricTag, { kind: "sylt" }>, durationMs: number): Lyrics | undefined {
  const source = tag.segments.map(({ text }) => text).join("");
  const plain = plainText(source);
  if (!tag.milliseconds || !/[\r\n]/.test(source)) return plain;

  const lines: LyricLine[] = [];
  let previous = -1;
  let words: WordCue[] = [];
  function finish() {
    const last = words.at(-1);
    if (last) last.text = last.text.trimEnd();
    const [first, ...rest] = words;
    if (first) {
      const cue = { id: `embedded-${lines.length}`, startMs: first.startMs };
      const complete = rest.length > 0 && words.every(({ text, startMs }, index) => {
        const token = text.trim();
        return /[\p{L}\p{N}]/u.test(token) && !/\s/.test(token) && startMs > (words[index - 1]?.startMs ?? -1);
      });
      lines.push(complete ? { ...cue, kind: "words", words: [first, ...rest] }
        : { ...cue, kind: "line", text: words.map(({ text }) => text).join("") });
    }
    words = [];
  }
  for (const segment of tag.segments) {
    const { timestamp } = segment;
    if (timestamp === undefined || !Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp >= durationMs || timestamp < previous) {
      return plain;
    }
    previous = timestamp;
    const chunks = segment.text.split(/\r\n|\n|\r/);
    if (chunks.filter((chunk) => chunk.trim()).length > 1) return plain;
    for (const [index, chunk] of chunks.entries()) {
      if (index) finish();
      const word = words.at(-1);
      if (!chunk.trim()) {
        if (word) word.text += chunk;
        continue;
      }
      // SYLT puts word-separating whitespace before a word's first syllable.
      if (!word || /^\s/.test(chunk) || /\s$/.test(word.text)) {
        words.push({ text: word ? chunk : chunk.trimStart(), startMs: timestamp });
      } else {
        word.text += chunk;
      }
    }
  }
  finish();
  const [first, ...rest] = lines;
  return first && rest.every((line, index) => line.startMs > (lines[index]?.startMs ?? -1))
    ? { kind: "timed", lines: [first, ...rest] } : plain;
}

export function embeddedLyricCandidate(tags: readonly EmbeddedLyricTag[], durationMs: number, playbackAssetId: string): LyricCandidate | undefined {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return;
  let best: LyricCandidate | undefined;
  for (const tag of tags) {
    let lyrics: Lyrics | undefined;
    if (tag.kind === "sylt") {
      lyrics = timedSyllables(tag, durationMs);
    } else {
      try {
        lyrics = parseLocalLyrics(tag.text, durationMs);
      } catch {
        // Tag text stays readable if a timestamp is incompatible with the selected recording.
        lyrics = plainText(tag.text.replace(/\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\]|<\d{1,3}:[0-5]\d(?:\.\d{1,3})?>|^\[(?:ar|al|ti|au|by|length|re|ve|offset):.*\]$/gim, ""));
      }
    }
    if (!lyrics || (best && lyricTierRank[lyricsTier(best.lyrics)] >= lyricTierRank[lyricsTier(lyrics)])) continue;
    best = {
      id: "embedded-lyrics", provider: "embedded", label: "Embedded lyrics", playbackAssetId, complete: true, lyrics,
      evidence: "embedded-file", format: tag.kind === "sylt" ? "sylt" : lyrics.kind === "timed" ? "lrc" : "plain",
    };
  }
  return best;
}

export function boundedLyricText(text: string) {
  return text.length <= maxLyricFileBytes && new TextEncoder().encode(text).byteLength <= maxLyricFileBytes;
}
