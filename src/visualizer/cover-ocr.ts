import { z } from "zod";
import { coverTextKey } from "../../shared/typography";
import { associateCoverLettering, type CoverLetteringExpected, type CoverLetteringRegion } from "./cover-lettering";
import CoverWorker from "./cover-ocr.worker?worker";

export { associateCoverLettering };
export type { CoverLetteringRegion };

const recognizedLines = z.array(z.object({
  text: z.string(),
  confidence: z.number().min(0).max(1),
  rect: z.object({ left: z.int(), top: z.int(), right: z.int(), bottom: z.int() }),
}));

async function recognize(worker: Worker, image: ImageData, signal: AbortSignal) {
  signal.throwIfAborted();
  const listeners = new AbortController();
  try {
    return await new Promise<z.infer<typeof recognizedLines>>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { signal: listeners.signal });
      worker.addEventListener("error", reject, { once: true, signal: listeners.signal });
      worker.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
        const result = recognizedLines.safeParse(data);
        if (result.success) resolve(result.data);
        else reject(new Error("Cover recognition failed"));
      }, { once: true, signal: listeners.signal });
      worker.postMessage(image, [image.data.buffer]);
    });
  } finally {
    listeners.abort();
  }
}

function coverRegions(lines: readonly CoverLetteringRegion[], width: number, height: number, origin = 0, scale = 1) {
  return lines.flatMap(({ text, confidence, rect }) => {
    const cleaned = text.trim().replace(/\s+/g, " ");
    const { left, top, right, bottom } = rect;
    if (confidence < 0.75 || cleaned.length < 3 || cleaned.length > 100 ||
        left < 0 || top < 0 || right > width || bottom > height || right <= left || bottom - top < 8) return [];
    return [{ text: cleaned, confidence, rect: {
      left: Math.floor(left / scale),
      top: origin + Math.floor(top / scale),
      right: Math.ceil(right / scale),
      bottom: origin + Math.ceil(bottom / scale),
    } }];
  }).sort((a, b) => b.confidence - a.confidence).slice(0, 12);
}

function sameReading(first: CoverLetteringRegion, second: CoverLetteringRegion) {
  if (coverTextKey(first.text) !== coverTextKey(second.text)) return false;
  const a = first.rect;
  const b = second.rect;
  const width = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const height = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return width * height >= 0.6 * Math.min((a.right - a.left) * (a.bottom - a.top), (b.right - b.left) * (b.bottom - b.top));
}

function needsRecovery(regions: readonly CoverLetteringRegion[], expected: CoverLetteringExpected) {
  const { album, artist } = associateCoverLettering(regions, expected);
  const albumKey = coverTextKey(expected.album);
  const artistKey = coverTextKey(expected.artist);
  if (albumKey === artistKey) return false;
  return (albumKey.length >= 3 && !album.length) || (artistKey.length >= 3 && !artist.length);
}

export async function readCoverLettering(
  painter: CanvasRenderingContext2D, signal: AbortSignal, expected?: CoverLetteringExpected,
) {
  signal.throwIfAborted();
  const { width, height } = painter.canvas;
  const worker = new CoverWorker();
  try {
    const image = painter.getImageData(0, 0, width, height);
    const lines = await recognize(worker, image, signal);
    const regions = coverRegions(lines, width, height);
    if (expected && needsRecovery(regions, expected)) {
      const crop = document.createElement("canvas");
      const cropPainter = crop.getContext("2d", { willReadFrequently: true });
      if (cropPainter) {
        const stripHeight = Math.ceil(height / 4);
        const scale = 2;
        crop.width = width * scale;
        crop.height = stripHeight * scale;
        for (const top of [0, height - stripHeight]) {
          cropPainter.clearRect(0, 0, crop.width, crop.height);
          cropPainter.drawImage(painter.canvas, 0, top, width, stripHeight, 0, 0, crop.width, crop.height);
          const cropImage = cropPainter.getImageData(0, 0, crop.width, crop.height);
          const cropLines = await recognize(worker, cropImage, signal);
          for (const region of coverRegions(cropLines, crop.width, crop.height, top, scale)) {
            if (!regions.some((previous) => sameReading(previous, region))) regions.push(region);
          }
          if (!needsRecovery(regions, expected)) break;
        }
      }
    }
    signal.throwIfAborted();
    const first = regions[0];
    return first ? { text: first.text, regions } : undefined;
  } finally {
    worker.terminate();
  }
}
