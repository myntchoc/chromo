import { useEffect, useRef, useState } from "react";
import { type AlbumFont, albumFonts, recipeFonts } from "./album-fonts";
import { albumTitle, coverComposition, coverSignature, coverTreatment, sameCover } from "./cover-composition";
import { artworkProfile, type ThemeRecipe } from "./palette";
import type { LocalTrack } from "./playback";
import { artworkDirection, hashBytes, typographyAsset } from "./typography";
import { maxPublishedCoverBytes } from "../../shared/typography";

const previewSize = 256;
const sampleSize = 36;
type ScanResult = Awaited<ReturnType<typeof import("./cover-ocr").readCoverLettering>>;
type Scan = { kind: "reading" | "empty" | "unavailable" } | { kind: "found"; result: NonNullable<ScanResult> };
type Artwork = {
  file: File;
  embedded: boolean;
  profile: NonNullable<ReturnType<typeof artworkProfile>>;
  treatment: ReturnType<typeof coverTreatment>;
  signature: Uint8Array;
  aspectRatio: number;
  preview: string;
  direction: ReturnType<typeof artworkDirection>;
};
type ArtworkLoad = { file: File; snapshot?: Artwork | null; coverReady: Promise<void> };

export function artworkFont(recipe: ThemeRecipe, override?: ThemeRecipe): AlbumFont {
  return override ? recipeFonts[recipe] : "sans";
}

const sameArtwork = (first: Artwork, second: Artwork) =>
  first.profile.accentLight === second.profile.accentLight &&
  Math.abs(Math.log(first.aspectRatio / second.aspectRatio)) <= .025 && sameCover(first.signature, second.signature);

async function sampleArtwork(file: Blob, size = previewSize, known = () => true) {
  const canvas = document.createElement("canvas");
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const painter = canvas.getContext("2d", { willReadFrequently: true });
  if (!painter) return;
  const bitmap = await createImageBitmap(file);
  try {
    if (!known()) return;
    painter.drawImage(bitmap, 0, 0, sampleSize, sampleSize);
    const pixels = painter.getImageData(0, 0, sampleSize, sampleSize).data;
    const composition = coverComposition(pixels, sampleSize);
    const signature = coverSignature(pixels, sampleSize);
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    painter.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const profile = artworkProfile(painter.getImageData(0, 0, canvas.width, canvas.height).data);
    if (!profile) return;
    return { profile, composition, signature, aspectRatio: bitmap.width / bitmap.height, canvas, painter };
  } finally {
    bitmap.close();
  }
}

export function usePublishedArtwork(hash: string | undefined) {
  const [loaded, setLoaded] = useState<{
    hash: string; preview: string; aspectRatio: number;
    profile: Artwork["profile"];
  }>();
  useEffect(() => {
    if (!hash) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)]);
    void (async () => {
      const response = await fetch(typographyAsset(hash), { signal, redirect: "error", cache: "no-cache" });
      if (!response.ok || response.headers.get("content-type") !== "image/png") return;
      const data = await response.arrayBuffer();
      if (data.byteLength > maxPublishedCoverBytes || await hashBytes(data) !== hash) return;
      const sample = await sampleArtwork(new Blob([data], { type: "image/png" }));
      if (!sample || signal.aborted) return;
      setLoaded({ hash, preview: sample.canvas.toDataURL("image/png"), aspectRatio: sample.aspectRatio,
        profile: sample.profile });
    })().catch(() => {});
    return () => controller.abort();
  }, [hash]);
  return hash && loaded?.hash === hash ? loaded : undefined;
}

export function createArtworkCache() {
  const entries = new Map<LocalTrack, ArtworkLoad>();
  let active: LocalTrack | undefined;

  function prepare(track: LocalTrack, file: File): ArtworkLoad {
    const cached = entries.get(track);
    if (cached?.file === file) {
      entries.delete(track);
      entries.set(track, cached);
      return cached;
    }
    const sampled = sampleArtwork(file, previewSize, () => entries.get(track) === load).catch(() => undefined);
    const coverReady = sampled.then(async (result) => {
      if (!result) { load.snapshot = null; return; }
      const preview = result.canvas.toDataURL("image/png");
      const image = new Image();
      image.src = preview;
      await image.decode();
      const snapshot: Artwork = {
        file, embedded: !track.artwork, profile: result.profile, preview,
        treatment: coverTreatment(result.composition),
        signature: result.signature, aspectRatio: result.aspectRatio,
        direction: artworkDirection(result.composition),
      };
      const title = albumTitle(track.album);
      const artist = albumTitle(track.artist);
      const match = title && [...entries].find(([other, value]) =>
        other !== track && title === albumTitle(other.album) && artist === albumTitle(other.artist) &&
        value.snapshot && sameArtwork(snapshot, value.snapshot));
      const shared = match ? match[1].snapshot : undefined;
      load.snapshot = shared ? {
        ...snapshot, profile: shared.profile, treatment: shared.treatment, direction: shared.direction,
      } : snapshot;
    }).catch(() => { load.snapshot = null; });
    const load: ArtworkLoad = { file, coverReady };
    entries.set(track, load);
    for (const oldest of entries.keys()) {
      if (entries.size <= 3) break;
      if (oldest !== active) entries.delete(oldest);
    }
    return load;
  }

  function equivalent(first: LocalTrack, second: LocalTrack) {
    const title = albumTitle(first.album);
    const artist = albumTitle(first.artist);
    if (!title || title !== albumTitle(second.album) || artist !== albumTitle(second.artist)) return false;
    const a = entries.get(first)?.snapshot;
    const b = entries.get(second)?.snapshot;
    return Boolean(a && b && sameArtwork(a, b));
  }

  return {
    prepare, equivalent,
    get: (track: LocalTrack) => entries.get(track),
    discard: (track: LocalTrack) => entries.delete(track),
    activate: (track: LocalTrack | undefined) => { active = track; },
  };
}

export type ArtworkCache = ReturnType<typeof createArtworkCache>;

export async function preloadLocalArtwork(cache: ArtworkCache, track: LocalTrack, theme: ThemeRecipe | undefined, sample: string, signal: AbortSignal) {
  const file = track.artwork ?? track.embeddedMedia?.cover ?? cache.get(track)?.file;
  if (file) await cache.prepare(track, file).coverReady;
  signal.throwIfAborted();
  const artwork = cache.get(track)?.snapshot ?? undefined;
  const recipe = theme ?? artwork?.profile.recipe ?? track.theme;
  await document.fonts.load(albumFonts[artworkFont(recipe, theme)].face, sample);
}

export function useLocalArtwork(cache: ArtworkCache, track: LocalTrack | undefined, embeddedCover: File | undefined, readingMetadata: boolean) {
  const cached = track ? cache.get(track) : undefined;
  const file = track?.artwork ?? embeddedCover ?? cached?.file;
  const [artwork, setArtwork] = useState(() => cached?.snapshot);
  const [scan, setScan] = useState<Scan>();
  const request = useRef<AbortController>(null);
  useEffect(() => {
    if (!file || !track) return;
    const controller = new AbortController();
    const load = cache.prepare(track, file);
    const update = () => { if (!controller.signal.aborted) setArtwork(load.snapshot); };
    void load.coverReady.then(update);
    return () => {
      controller.abort();
      request.current?.abort();
      request.current = null;
    };
  }, [cache, file, track]);

  const canReadLettering = !!artwork && typeof Worker === "function" &&
    typeof WebAssembly === "object" && typeof DecompressionStream === "function";
  async function readLettering() {
    const cover = artwork?.file;
    if (!cover || !canReadLettering || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    setScan({ kind: "reading" });
    try {
      const [{ readCoverLettering }, sampled] = await Promise.all([import("./cover-ocr"), sampleArtwork(cover, 768)]);
      if (!sampled) throw new Error("Cover artwork could not be read");
      const result = await readCoverLettering(sampled.painter, signal);
      if (!controller.signal.aborted) setScan(result ? { kind: "found", result } : { kind: "empty" });
    } catch {
      if (!controller.signal.aborted) setScan({ kind: "unavailable" });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  const unavailable = artwork === null;
  const reading = file ? !artwork && !unavailable : readingMetadata;
  return { artwork: artwork ?? undefined, reading, unavailable, canReadLettering, readLettering, scan };
}
