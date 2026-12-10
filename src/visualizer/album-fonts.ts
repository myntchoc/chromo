import { lineText, type Lyrics } from "../../shared/lyric-timeline";
import { lyricLanguage } from "./lyric-layout";
import type { ThemeRecipe } from "./palette";

export const albumFonts = {
  "serif-italic": { name: "Instrument Serif Italic", family: '"Instrument Serif", Georgia, serif', style: "italic", face: 'italic 400 60px "Instrument Serif"' },
  serif: { name: "Instrument Serif", family: '"Instrument Serif", Georgia, serif', style: "normal", face: '400 60px "Instrument Serif"' },
  bold: { name: "Archivo Black", family: '"Archivo Black", system-ui, sans-serif', style: "normal", face: '400 60px "Archivo Black"' },
  sans: { name: "DM Sans", family: '"DM Sans Variable", system-ui, sans-serif', style: "normal", face: '400 60px "DM Sans Variable"' },
};

export type AlbumFont = keyof typeof albumFonts;
export const recipeFonts: Record<ThemeRecipe, AlbumFont> = { "blue-hour": "serif-italic", "paper-sun": "serif", afterimage: "bold" };


const lyricText = (lyrics: Lyrics) => lyrics.kind === "none" ? [] :
  lyrics.lines.map((line) => "kind" in line ? lineText(line) : line.text);

export function albumFontSample(title: string, lyrics: Lyrics) {
  return [...new Set([title, ...lyricText(lyrics)].join(" "))].slice(0, 256).join("");
}

export async function preloadReadingFaces(title: string, lyrics: Lyrics) {
  const sample = albumFontSample(title, lyrics);
  const japanese = lyricLanguage(title) === "ja" || (lyrics.kind !== "none" && lyrics.lines.some((line) =>
    /^ja(?:-|$)/i.test(lyricLanguage("kind" in line ? lineText(line) : line.text, line.language) ?? "")));
  await Promise.all([
    document.fonts.load('400 60px "Noto Sans"', sample),
    /\p{Script=Arabic}/u.test(sample) ? document.fonts.load('400 60px "Noto Sans Arabic"', sample) : undefined,
    japanese ? import("@fontsource/noto-sans-jp/400.css").then(() => document.fonts.load('400 60px "Noto Sans JP"', sample)) : undefined,
  ]);
}
