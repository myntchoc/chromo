import { z } from "zod";
import { assetHash } from "../shared/typography";
import { imageDigest } from "./open-album-image";

const paths = {
  "google-fonts": /^\/google\/fonts\/blob\/[a-f0-9]{40}\/(?:ofl|apache|ufl)\/[a-z0-9]+\/(?:static\/)?[^/]+\.(?:ttf|otf)$/,
  fontsource: /^\/fontsource\/font-files\/blob\/[a-f0-9]{40}\/sources\/[a-z0-9-]+\/files\/[^/]+\.(?:ttf|otf)$/,
  velvetyne: /^\/velvetyne\/[A-Za-z0-9_-]+\/blob\/[a-f0-9]{40}\/(?:[Ff]onts\/)?[^/]+\.(?:ttf|otf)$/,
};

export const sourceFont = z.object({
  adapter: z.enum(["google-fonts", "fontsource", "velvetyne"]),
  source: z.string().max(2048),
  sourceHash: assetHash,
});

export function pinnedFontUrl(entry: z.infer<typeof sourceFont>) {
  const source = URL.parse(entry.source);
  if (source?.origin !== "https://github.com" || source.username || source.password || source.search || source.hash ||
      /%(?:2f|5c)/i.test(source.pathname) || !paths[entry.adapter].test(source.pathname)) return;
  return new URL(source.pathname.replace("/blob/", "/"), "https://raw.githubusercontent.com");
}

const maxBytes = 8 * 1024 * 1024;

export async function fetchSourceFont(entry: z.infer<typeof sourceFont>, fetcher = fetch) {
  const url = pinnedFontUrl(entry);
  if (!url) return;
  try {
    const response = await fetcher(url, { redirect: "error", signal: AbortSignal.timeout(4_500) });
    if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
      await response.body?.cancel();
      return;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maxBytes) return;
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (size < 12 || await imageDigest("SHA-256", bytes.buffer) !== entry.sourceHash) return;
    const magic = new DataView(bytes.buffer).getUint32(0);
    if (magic === 0x00010000) return { contentType: "font/ttf", bytes };
    if (magic === 0x4f54544f) return { contentType: "font/otf", bytes };
  } catch {
    return;
  }
}
