import { isVocalLine, lineText, type LyricLine, type Lyrics } from "../../shared/lyric-timeline";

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
