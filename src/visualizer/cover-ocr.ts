import { z } from "zod";
import { matchCoverLettering } from "./cover-lettering";
import CoverWorker from "./cover-ocr.worker?worker";

const recognizedLines = z.array(z.object({
  text: z.string(),
  confidence: z.number().min(0).max(1),
  rect: z.object({ left: z.int(), top: z.int(), right: z.int(), bottom: z.int() }),
}));

async function recognize(image: ImageData, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = new CoverWorker();
  const listeners = new AbortController();
  try {
    return await new Promise<z.infer<typeof recognizedLines>>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { signal: listeners.signal });
      worker.addEventListener("error", reject, { once: true });
      worker.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
        const result = recognizedLines.safeParse(data);
        if (result.success) resolve(result.data);
        else reject(new Error("Cover recognition failed"));
      }, { once: true });
      worker.postMessage(image);
    });
  } finally {
    listeners.abort();
    worker.terminate();
  }
}

export async function readCoverLettering(painter: CanvasRenderingContext2D, signal: AbortSignal) {
  const { width, height } = painter.canvas;
  const lines = await recognize(painter.getImageData(0, 0, width, height), signal);
  const candidates = lines.flatMap(({ text, confidence, rect }) => {
    const label = text.trim().replace(/\s+/g, " ");
    const { left, top, right, bottom } = rect;
    const lineWidth = right - left;
    const lineHeight = bottom - top;
    if (confidence < 0.75 || !/^[A-Za-z][A-Za-z0-9 '&.-]{3,35}$/.test(label) ||
        left < 0 || top < 0 || right > width || bottom > height || lineWidth <= lineHeight || lineHeight < 8) return [];
    return [{ label, rect, area: lineWidth * lineHeight }];
  }).sort((a, b) => b.area - a.area);

  const first = candidates[0];
  if (!first) return;
  // shortcut: Match the largest readable English line; use more models when other scripts are supported.
  const { left, top, right, bottom } = first.rect;
  const padding = Math.ceil((bottom - top) * 0.75);
  const x = Math.max(0, left - padding);
  const y = Math.max(0, top - padding);
  const crop = painter.getImageData(x, y, Math.min(width, right + padding) - x, Math.min(height, bottom + padding) - y);
  const typeface = await matchCoverLettering(crop, first.label, true);
  signal.throwIfAborted();
  return { text: first.label, typeface };
}
