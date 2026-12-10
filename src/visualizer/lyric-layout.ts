import { isVocalLine, lineText, type LyricLine, type Lyrics, type WordCue } from "../../shared/lyric-timeline";
import type { ThemeRecipe } from "./palette";

export type LyricDensity = "display" | "dense" | "reading";

const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;
const words = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : undefined;
const contextualLetters = /(?=\p{Letter})[^\p{Script_Extensions=Latin}\p{Script_Extensions=Greek}\p{Script_Extensions=Cyrillic}\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Hangul}]/u;
const alphabeticWord = /(?=\p{Letter})[\p{Script_Extensions=Latin}\p{Script_Extensions=Greek}\p{Script_Extensions=Cyrillic}]/u;
const directionAndJoining = /[\p{Bidi_Control}\u200c\u200d]/u;
const cueKinds = new WeakMap<LyricLine, LyricLine["kind"]>();

export function renderedCueKind(line: LyricLine): LyricLine["kind"] {
  if (line.kind === "line") return "line";
  const cached = cueKinds.get(line);
  if (cached) return cached;
  const text = lineText(line);
  let kind: LyricLine["kind"] = "line";
  if (graphemes && words && !contextualLetters.test(text) && !directionAndJoining.test(text)) {
    const clusters = graphemes.segment(text);
    const lexicalWords = words.segment(text);
    let boundary = 0;
    const safe = line.words.every(({ text: piece }) => {
      const cluster = clusters.containing(boundary);
      const word = lexicalWords.containing(boundary);
      const splitsAlphabeticWord = word?.isWordLike && word.index !== boundary && alphabeticWord.test(word.segment);
      const safeStart = cluster?.index === boundary && !splitsAlphabeticWord;
      boundary += piece.length;
      return safeStart;
    });
    if (safe) kind = "words";
  }
  cueKinds.set(line, kind);
  return kind;
}

export function lyricDensity(text: string): LyricDensity {
  let count = 0;
  // Older browsers can count code points here because the renderer never slices the lyric.
  for (const _ of graphemes?.segment(text) ?? text) {
    if (++count > 112) return "reading";
  }
  return count > 34 ? "dense" : "display";
}

const outsideLatin = /(?=\p{Letter})[^\p{Script_Extensions=Latin}]/u;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;

export function lyricLanguage(text: string, language?: string): string | undefined {
  return language ?? (kana.test(text) ? "ja" : undefined);
}

export function needsReadingFontForText(text: string): boolean {
  return outsideLatin.test(text);
}

export function needsReadingFont(lyrics: Lyrics, title: string): boolean {
  if (needsReadingFontForText(title)) return true;
  if (lyrics.kind === "plain") return lyrics.lines.some(({ text }) => needsReadingFontForText(text));
  return lyrics.kind === "timed" && lyrics.lines.some((line) => isVocalLine(line) && needsReadingFontForText(lineText(line)));
}

function phraseEase(progress: number) {
  // Resolve the handoff's cubic-bezier(.2, .8, .2, 1) against media time.
  let low = 0;
  let high = 1;
  for (let step = 0; step < 10; step++) {
    const t = (low + high) / 2;
    const x = 0.6 * t * (1 - t) + t ** 3;
    if (x < progress) low = t;
    else high = t;
  }
  const t = (low + high) / 2;
  const rest = 1 - t;
  return 2.4 * t * rest ** 2 + 3 * t ** 2 * rest + t ** 3;
}

export function lyricCueIndent(recipe: ThemeRecipe, recordingId: string, cueId: string, index: number): number {
  if (recipe === "paper-sun") return 0;
  const key = `${recordingId}:${recipe}:${cueId}:${index}`;
  let hash = 2166136261;
  for (let offset = 0; offset < key.length; offset++) hash = Math.imul(hash ^ key.charCodeAt(offset), 16777619);
  return ((hash >>> 0) % 3) * (recipe === "blue-hour" ? 0.3 : 0.45);
}

export function lyricLift(
  recipe: ThemeRecipe, density: LyricDensity, positionMs: number, active?: LyricLine, next?: LyricLine,
): number {
  if (recipe !== "blue-hour" || !active || density !== "display") return 0;
  const end = Math.min(active.endMs ?? Infinity, next?.startMs ?? Infinity);
  const span = Math.min(320, (end - active.startMs) * 0.35);
  const elapsed = positionMs - active.startMs;
  if (elapsed < 0 || elapsed >= span) return 0;
  return elapsed === 0 ? 10 : 10 * (1 - phraseEase(elapsed / span));
}

export function lyricUnderline(positionMs: number, word?: WordCue, next?: WordCue): number {
  if (!word) return 0.035;
  const end = Math.min(word.endMs ?? Infinity, next?.startMs ?? Infinity);
  const span = Math.min(160, (end - word.startMs) * 0.5);
  if (span <= 0) return 0.035;
  const elapsed = Math.max(0, positionMs - word.startMs);
  return 0.035 + 0.025 * Math.max(0, 1 - elapsed / span);
}
