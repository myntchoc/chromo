import { createOCREngine } from "tesseract-wasm";
import modelUrl from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import wasmUrl from "../../node_modules/tesseract-wasm/dist/tesseract-core-fallback.wasm?url";

async function recognize(image: ImageData) {
  const [wasm, model] = await Promise.all([fetch(wasmUrl), fetch(modelUrl)]);
  if (!wasm.ok || !model.ok) throw new Error("Cover OCR assets could not load");
  const [wasmBinary, modelBuffer] = await Promise.all([wasm.arrayBuffer(), model.arrayBuffer()]);
  const modelBytes = new Uint8Array(modelBuffer);
  // Some static servers deliver the model with HTTP gzip encoding, which fetch already removes.
  const trainingData = modelBytes[0] === 0x1f && modelBytes[1] === 0x8b
    ? await new Response(new Blob([modelBuffer]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
    : modelBuffer;
  const engine = await createOCREngine({ wasmBinary });
  try {
    engine.loadModel(trainingData);
    engine.loadImage(image);
    return engine.getTextBoxes("line");
  } finally {
    engine.destroy();
  }
}

self.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
  if (!(data instanceof ImageData)) return;
  void recognize(data).then(
    (lines) => self.postMessage(lines),
    () => self.postMessage(null),
  );
}, { once: true });
