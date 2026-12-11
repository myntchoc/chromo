import { z } from "zod";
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
  const regions = lines.flatMap(({ text, confidence, rect }) => {
    const cleaned = text.trim().replace(/\s+/g, " ");
    const { left, top, right, bottom } = rect;
    if (confidence < 0.75 || cleaned.length < 3 || cleaned.length > 100 ||
        left < 0 || top < 0 || right > width || bottom > height || right <= left || bottom - top < 8) return [];
    return [{ text: cleaned, confidence, rect }];
  }).sort((a, b) => b.confidence - a.confidence).slice(0, 12);
  signal.throwIfAborted();
  const first = regions[0];
  return first ? { text: first.text, regions } : undefined;
}
