import { albumFonts, type AlbumFont } from "./album-fonts";
import { fontCovers, type RenderingFont } from "../../shared/typography";
import type { CoverLetteringRegion } from "./cover-ocr";
import { loadPreferredFont } from "./typography";

const bundledFaces = Object.keys(albumFonts) as AlbumFont[];
const maskWidth = 96;
const maskHeight = 24;

function inkMask(image: ImageData, threshold: number, light: boolean) {
  const { data, width, height } = image;
  const ink = new Uint8Array(width * height);
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const offset = i * 4;
      const luminance = ((data[offset] ?? 0) * 54 + (data[offset + 1] ?? 0) * 183 + (data[offset + 2] ?? 0) * 19) / 256;
      if ((data[offset + 3] ?? 0) < 128 || (light ? luminance <= threshold : luminance >= threshold)) continue;
      ink[i] = 1;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      count += 1;
    }
  }
  const w = right - left + 1;
  const h = bottom - top + 1;
  if (h < 6 || w < 8 || count < w * h * 0.07 || count >= w * h * 0.68) return;
  const bits = new Uint8Array(maskWidth * maskHeight);
  for (let y = 0; y < maskHeight; y += 1) {
    for (let x = 0; x < maskWidth; x += 1) {
      bits[y * maskWidth + x] = ink[(top + Math.floor((y + 0.5) * h / maskHeight)) * width +
        left + Math.floor((x + 0.5) * w / maskWidth)] ?? 0;
    }
  }
  return { bits, aspect: w / h, density: count / (w * h) };
}

type Mask = NonNullable<ReturnType<typeof inkMask>>;

function similarity(a: Mask, b: Mask) {
  let best = 0;
  for (const dy of [-1, 0, 1]) {
    for (const dx of [-2, 0, 2]) {
      let overlap = 0;
      let union = 0;
      for (let y = 0; y < maskHeight; y += 1) {
        for (let x = 0; x < maskWidth; x += 1) {
          const p = a.bits[y * maskWidth + x] ?? 0;
          const q = x + dx >= 0 && x + dx < maskWidth ? b.bits[(y + dy) * maskWidth + x + dx] ?? 0 : 0;
          overlap += p & q;
          union += p | q;
        }
      }
      best = Math.max(best, overlap / Math.max(1, union));
    }
  }
  return best * Math.exp(-Math.abs(Math.log(a.aspect / b.aspect)) * 0.55 - Math.abs(a.density - b.density) * 0.20);
}

type Candidate =
  | { kind: "bundled"; font: AlbumFont }
  | { kind: "catalog"; font: RenderingFont };

export type CoverTypeface = Candidate & { letterCase?: "uppercase" | "lowercase" };

function specimenMask(sample: CanvasRenderingContext2D, face: string, text: string) {
  sample.font = face;
  const metrics = sample.measureText(text);
  sample.canvas.width = Math.ceil(metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + 8;
  sample.canvas.height = Math.ceil(metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) + 8;
  sample.font = face;
  sample.fillText(text, metrics.actualBoundingBoxLeft + 4, metrics.actualBoundingBoxAscent + 4);
  return inkMask(sample.getImageData(0, 0, sample.canvas.width, sample.canvas.height), 128, false);
}

export async function classifyCoverTypeface(
  painter: CanvasRenderingContext2D, regions: readonly CoverLetteringRegion[], expected: string,
  catalog: readonly RenderingFont[], signal: AbortSignal,
): Promise<CoverTypeface | undefined> {
  if (!regions.length) return;
  const observed = regions.map(({ text, rect: { left, top, right, bottom } }) => {
    const pixels = painter.getImageData(left, top, right - left, bottom - top);
    const masks = [80, 128, 176].flatMap((threshold) =>
      [inkMask(pixels, threshold, true), inkMask(pixels, threshold, false)].filter((mask): mask is Mask => !!mask));
    return { text, masks };
  });
  if (observed.some(({ masks }) => masks.length === 0)) return;
  const text = observed.map((line) => line.text).join(" ");
  const letterCase = text === text.toUpperCase() && text !== text.toLowerCase() ? "uppercase"
    : text === text.toLowerCase() && text !== text.toUpperCase() ? "lowercase" : undefined;
  const renderedText = letterCase === "uppercase" ? expected.toUpperCase()
    : letterCase === "lowercase" ? expected.toLowerCase() : expected;

  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!context) return;
  const sample = context;
  const candidates: Candidate[] = [
    ...bundledFaces.map((font) => ({ kind: "bundled" as const, font })),
    ...catalog.filter((font) => fontCovers(font, text.normalize("NFC")) && fontCovers(font, renderedText.normalize("NFC")))
      .map((font) => ({ kind: "catalog" as const, font })),
  ];
  const releases: (() => void)[] = [];
  let incomplete = false;
  async function score(candidate: Candidate) {
    signal.throwIfAborted();
    const isBundled = candidate.kind === "bundled";
    const family = isBundled ? albumFonts[candidate.font].family : candidate.font.family;
    let face: string;
    try {
      if (isBundled) {
        if (/[^\p{Script_Extensions=Latin}\p{Script_Extensions=Common}\p{Script_Extensions=Inherited}]/u.test(text)) return;
        face = albumFonts[candidate.font].face;
        if (!(await document.fonts.load(face, text)).length) return;
      } else {
        const { italic, weight, hash } = candidate.font;
        const fontFace = await loadPreferredFont(candidate.font, hash, releases, signal);
        face = `${italic ? "italic " : ""}${weight} 60px "${fontFace.family}"`;
      }
    } catch {
      incomplete ||= !isBundled;
      return;
    }
    const scores = observed.map(({ text: line, masks }) => {
      const specimen = specimenMask(sample, face, line);
      return specimen ? Math.max(...masks.map((mask) => similarity(mask, specimen))) : 0;
    });
    return { candidate, family, score: scores.reduce((sum, score) => sum + score, 0) / scores.length };
  }
  const ranked: NonNullable<Awaited<ReturnType<typeof score>>>[] = [];
  try {
    for (let start = 0; start < candidates.length; start += 4) {
      const batch = await Promise.allSettled(candidates.slice(start, start + 4).map(score));
      signal.throwIfAborted();
      if (incomplete) throw new Error("Cover font comparison was incomplete");
      for (const result of batch) {
        if (result.status === "rejected") throw result.reason;
        if (result.value) ranked.push(result.value);
      }
    }
  } finally {
    for (const release of releases) release();
  }
  const [best, second] = ranked.sort((a, b) => b.score - a.score);
  if (!best || !second || best.score < 0.46) return;
  const runnerUp = ranked.find(({ family }) => family !== best.family);
  if (!runnerUp || best.score - runnerUp.score < 0.045 || best.score - second.score < 0.02) return;
  return { ...best.candidate, letterCase };
}
