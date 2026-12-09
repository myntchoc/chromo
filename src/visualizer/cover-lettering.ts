import { type AlbumFont, albumFonts } from "./album-fonts";

type Silhouette = { aspect: number; ink: Uint8Array };
export type CoverTypeface = { kind: "match"; font: AlbumFont } |
  { kind: "style"; font: AlbumFont; style: "serif" | "sans serif" };
const styleSamples = [
  { style: "serif", font: "serif", families: ["Georgia, serif", '"Times New Roman", serif'] },
  { style: "sans serif", font: "sans", families: ["Arial, sans-serif", "Helvetica, sans-serif"] },
] as const;
const columns = 144;
const rows = 28;

function silhouette(mask: Uint8Array, stride: number, start: number, end: number): Silhouette | undefined {
  let left = stride;
  let right = -1;
  for (let y = start; y < end; y += 1) {
    for (let x = 0; x < stride; x += 1) {
      if (!mask[y * stride + x]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  const width = right - left + 1;
  const height = end - start;
  if (width <= height || height < 8) return;
  const ink = new Uint8Array(columns * rows);
  for (let y = 0; y < rows; y += 1) {
    const sourceY = start + Math.floor((y + 0.5) * height / rows);
    for (let x = 0; x < columns; x += 1) {
      const sourceX = left + Math.floor((x + 0.5) * width / columns);
      ink[y * columns + x] = mask[sourceY * stride + sourceX] ?? 0;
    }
  }
  return { aspect: width / height, ink };
}

function coverSilhouettes(image: ImageData): Silhouette[] {
  const { data, width, height } = image;
  const luma = new Int16Array(width * height);
  const border: number[] = [];
  for (let index = 0; index < luma.length; index += 1) {
    const base = index * 4;
    const value = (data[base + 3] ?? 0) >= 160 ? ((data[base] ?? 0) * 3 + (data[base + 1] ?? 0) * 6 + (data[base + 2] ?? 0)) / 10 : -1;
    luma[index] = value;
    if (value >= 0 && (index % width === 0 || index % width === width - 1 || index < width || index >= (height - 1) * width)) border.push(value);
  }
  const background = border.sort((a, b) => a - b)[Math.floor(border.length / 2)];
  if (background === undefined) return [];

  // shortcut: Compare isolated horizontal lettering over a mostly even background until a broader font catalog is available.
  return [-1, 1].flatMap((polarity) => {
    const mask = Uint8Array.from(luma, (value) => Number(value >= 0 && (value - background) * polarity >= 50));
    const bands: Silhouette[] = [];
    let start = -1;
    for (let y = 0; y <= height; y += 1) {
      const hasInk = y < height && mask.subarray(y * width, (y + 1) * width).includes(1);
      if (hasInk && start < 0) start = y;
      if (hasInk || start < 0) continue;
      if (y - start < height / 2) {
        const band = silhouette(mask, width, start, y);
        if (band) bands.push(band);
      }
      start = -1;
    }
    return bands;
  });
}

function measureMatch(actual: Silhouette, reference: Silhouette): number {
  if (Math.abs(Math.log(actual.aspect / reference.aspect)) > 0.24) return 0;
  let overlap = 0;
  let union = 0;
  for (let index = 0; index < actual.ink.length; index += 1) {
    if (actual.ink[index] || reference.ink[index]) union += 1;
    if (actual.ink[index] && reference.ink[index]) overlap += 1;
  }
  return union ? overlap / union : 0;
}

function template(context: CanvasRenderingContext2D, text: string, face: string) {
  context.font = face;
  const metrics = context.measureText(text);
  const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
    actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = metrics;
  const width = Math.ceil(left + right);
  const height = Math.ceil(ascent + descent);
  if (!Number.isFinite(width + height) || width < 1 || width > 2400 || height < 8 || height > 120) return;
  context.canvas.width = width;
  context.canvas.height = height;
  context.font = face;
  context.fillText(text, left, ascent);
  const pixels = context.getImageData(0, 0, width, height).data;
  const mask = Uint8Array.from({ length: width * height }, (_, index) => Number((pixels[index * 4 + 3] ?? 0) >= 128));
  return silhouette(mask, width, 0, height);
}

export async function matchCoverLettering(image: ImageData, label: string, recognized = false): Promise<CoverTypeface | undefined> {
  const title = label.trim().replace(/\s+/g, " ");
  if (!/^[A-Za-z][A-Za-z0-9 '&.-]{3,35}$/.test(title) || !document.fonts) return;
  const bands = coverSilhouettes(image);
  if (!bands.length) return;
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return;

  const variants = [...new Set([title, title.toUpperCase()])];
  const scoreFace = (face: string) => {
    let score = 0;
    for (const variant of variants) {
      const reference = template(context, variant, face);
      if (!reference) continue;
      for (const band of bands) score = Math.max(score, measureMatch(band, reference));
    }
    return score;
  };
  const options = await Promise.all(Object.keys(albumFonts).filter(isAlbumFont).map(async (font) => {
    const { face } = albumFonts[font];
    const faces = await document.fonts.load(face, variants.join(" ")).catch(() => []);
    return { font, score: faces.length ? scoreFace(face) : 0 };
  }));
  options.sort((a, b) => b.score - a.score);
  const [best, runnerUp] = options;
  if (best && runnerUp && best.score >= 0.72 && best.score - runnerUp.score >= 0.09) return { kind: "match", font: best.font };
  if (!recognized) return;

  // System fonts are reference specimens only. Display typography still uses the bundled catalog.
  const styles = styleSamples.map(({ style, font, families }) => ({
    style, font, score: Math.max(...families.flatMap((family) =>
      ["400", "700"].flatMap((weight) => ["normal", "italic"].map((slant) => scoreFace(`${slant} ${weight} 60px ${family}`))))),
  })).sort((a, b) => b.score - a.score);
  const [first, second] = styles;
  if (first && second && first.score >= 0.74 && first.score - second.score >= 0.13) {
    return { kind: "style", font: first.font, style: first.style };
  }
}

function isAlbumFont(key: string): key is AlbumFont {
  return Object.hasOwn(albumFonts, key);
}
