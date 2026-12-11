import { isVocalLine, lineText, type Lyrics } from "../../shared/lyric-timeline";

export type LyricDensity = "display" | "dense" | "reading";

const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : undefined;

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
