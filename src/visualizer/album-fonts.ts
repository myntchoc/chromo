import type { ThemeRecipe } from "./palette";

export const albumFonts = {
  "serif-italic": { name: "Instrument Serif Italic", family: '"Instrument Serif", Georgia, serif', style: "italic", face: 'italic 400 60px "Instrument Serif"' },
  serif: { name: "Instrument Serif", family: '"Instrument Serif", Georgia, serif', style: "normal", face: '400 60px "Instrument Serif"' },
  bold: { name: "Archivo Black", family: '"Archivo Black", system-ui, sans-serif', style: "normal", face: '400 60px "Archivo Black"' },
  sans: { name: "DM Sans", family: '"DM Sans Variable", system-ui, sans-serif', style: "normal", face: '400 60px "DM Sans Variable"' },
};

export type AlbumFont = keyof typeof albumFonts;
export const recipeFonts: Record<ThemeRecipe, AlbumFont> = { "blue-hour": "serif-italic", "paper-sun": "serif", afterimage: "bold" };
