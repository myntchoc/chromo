import { albumFonts, type AlbumFont } from "./album-fonts";
import type { readCoverLettering } from "./cover-ocr";

type Region = NonNullable<Awaited<ReturnType<typeof readCoverLettering>>>["regions"][number];
const candidates = Object.keys(albumFonts) as AlbumFont[];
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
  return { bits, aspect: w / h };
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
  return best * Math.exp(-Math.abs(Math.log(a.aspect / b.aspect)) * 0.55);
}

const normalized = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export type CoverTypeface = { font: AlbumFont; letterCase?: "uppercase" | "lowercase" };

export async function classifyCoverTypeface(
  painter: CanvasRenderingContext2D, regions: readonly Region[], expected: string, signal: AbortSignal,
): Promise<CoverTypeface | undefined> {
  const key = normalized(expected);
  if (key.length < 4 || !/^[a-z0-9]+$/.test(key)) return;
  const region = regions.find(({ text }) => normalized(text) === key);
  if (!region) return;
  const { left, top, right, bottom } = region.rect;
  const pixels = painter.getImageData(left, top, right - left, bottom - top);
  const masks = [80, 128, 176].flatMap((threshold) =>
    [inkMask(pixels, threshold, true), inkMask(pixels, threshold, false)].filter((mask): mask is Mask => !!mask));
  if (!masks.length) return;

  const sample = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!sample) return;
  const ranked = (await Promise.all(candidates.map(async (font) => {
    const candidate = albumFonts[font];
    const loaded = await document.fonts.load(candidate.face, region.text).catch(() => []);
    if (!loaded.length) return { font, score: 0 };
    signal.throwIfAborted();
    sample.font = candidate.face;
    const metrics = sample.measureText(region.text);
    sample.canvas.width = Math.ceil(metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight) + 8;
    sample.canvas.height = Math.ceil(metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent) + 8;
    sample.font = candidate.face;
    sample.fillText(region.text, metrics.actualBoundingBoxLeft + 4, metrics.actualBoundingBoxAscent + 4);
    const mask = inkMask(sample.getImageData(0, 0, sample.canvas.width, sample.canvas.height), 128, false);
    return { font, score: mask ? Math.max(...masks.map((observed) => similarity(observed, mask))) : 0 };
  }))).sort((a, b) => b.score - a.score);
  const [best, runnerUp] = ranked;
  if (!best || !runnerUp || best.score < 0.46 || best.score - runnerUp.score < 0.045) return;
  const text = region.text;
  const letterCase = text === text.toUpperCase() && text !== text.toLowerCase() ? "uppercase"
    : text === text.toLowerCase() && text !== text.toUpperCase() ? "lowercase" : undefined;
  return { font: best.font, letterCase };
}
