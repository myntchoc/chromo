import type { z } from "zod";
import { version } from "../package.json";
import { archiveArtworkUrl, commonsArtworkUrl, maxOpenAlbumArtworkBytes, type openAlbumArtwork, youtubeAlbumArtworkUrl } from "../shared/open-album-artwork";
import { retryAfterSeconds } from "./retry-after";

export async function imageDigest(algorithm: "SHA-1" | "SHA-256", bytes: ArrayBuffer) {
  const digest = new Uint8Array(await crypto.subtle.digest(algorithm, bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class OpenArtworkSourceUnavailable extends Error {
  constructor(message: string, options?: ErrorOptions, readonly retryAfter = 1) {
    super(message, options);
  }
}

export async function readCoverBytes(url: string, signal: AbortSignal, fetcher = fetch) {
  const archive = archiveArtworkUrl.safeParse(url).success;
  const youtube = youtubeAlbumArtworkUrl.safeParse(url).success;
  if (!archive && !youtube && !commonsArtworkUrl.safeParse(url).success) return;
  const source = new URL(url);
  const path = source.pathname.slice("/download/".length);
  if (archive && source.href !== `https://archive.org/download/${path}`) return;
  const init = {
    signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: youtube ? "error" : "manual",
    headers: archive || youtube ? undefined : { "user-agent": `Chromo/${version} (https://chromo.live)` },
  } as const;
  const load = (target: URL) => fetcher(target, init)
    .catch((cause: unknown) => { throw new OpenArtworkSourceUnavailable("Artwork connection failed", { cause }); });
  let response = await load(source);
  if (archive && response.status >= 300 && response.status < 400) {
    const target = URL.parse(response.headers.get("location") ?? "", source);
    await response.body?.cancel();
    if (target?.protocol !== "https:" || target.port || target.username || target.password ||
        target.search || target.hash || !/^[a-z0-9]+\.[a-z0-9]+\.archive\.org$/.test(target.hostname) ||
        !/^\/\d+\/items\//.test(target.pathname) || target.pathname.replace(/^\/\d+\/items\//, "") !== path) return;
    response = await load(target);
  }
  if (response.status === 408 || response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    const retry = retryAfterSeconds(response.headers.get("retry-after"), Date.now()) ?? (response.status === 429 ? 60 : 1);
    throw new OpenArtworkSourceUnavailable(`Artwork source responded with ${response.status}`, undefined, retry);
  }
  const mime = response.headers.get("content-type")?.split(";")[0];
  if (!response.ok || !response.body || !mime || !["image/jpeg", "image/png", "image/webp"].includes(mime)) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body.getReader();
  const buffer = new Uint8Array(maxOpenAlbumArtworkBytes);
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size + value.length > buffer.length) return;
      buffer.set(value, size);
      size += value.length;
    }
  } catch (cause) {
    throw new OpenArtworkSourceUnavailable("Artwork connection ended before download", { cause });
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (size === 0) return;
  return buffer.buffer.slice(0, size);
}

export async function readOpenAlbumImage(artwork: z.infer<typeof openAlbumArtwork>, signal: AbortSignal, fetcher = fetch) {
  const bytes = await readCoverBytes(artwork.url, signal, fetcher);
  if (!bytes || await imageDigest("SHA-1", bytes) !== artwork.sha1) return;
  return { bytes, sha256: await imageDigest("SHA-256", bytes) };
}
