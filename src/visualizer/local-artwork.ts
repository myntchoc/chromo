import { useEffect, useRef, useState } from "react";
import { albumFonts, recipeFonts } from "./album-fonts";
import type { CoverTypeface } from "./cover-lettering";
import { artworkProfile, type ThemeRecipe } from "./palette";
import type { LocalTrack } from "./playback";

const previewSize = 256;
const sampleSize = 36;
type ScanResult = Awaited<ReturnType<typeof import("./cover-ocr").readCoverLettering>>;
type Scan = { kind: "reading" | "empty" | "unavailable" } | { kind: "found"; result: NonNullable<ScanResult> };
type Artwork = { file: File; embedded: boolean; profile: NonNullable<ReturnType<typeof artworkProfile>>; preview: string; typeface?: CoverTypeface };
type ArtworkLoad = { file: File; snapshot?: Artwork | null; palette: Promise<void>; ready: Promise<void> };
const artworkCache = new WeakMap<LocalTrack, ArtworkLoad>();

async function sampleArtwork(file: File, size = previewSize) {
  const canvas = document.createElement("canvas");
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const painter = canvas.getContext("2d", { willReadFrequently: true });
  if (!painter) return;
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const x = (bitmap.width - side) / 2;
    const y = (bitmap.height - side) / 2;
    painter.drawImage(bitmap, x, y, side, side, 0, 0, sampleSize, sampleSize);
    const profile = artworkProfile(painter.getImageData(0, 0, sampleSize, sampleSize).data);
    if (!profile) return;
    const scale = size / Math.max(bitmap.width, bitmap.height);
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    painter.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { profile, canvas, painter };
  } finally {
    bitmap.close();
  }
}

function prepareArtwork(track: LocalTrack, file: File): ArtworkLoad {
  const cached = artworkCache.get(track);
  if (cached?.file === file) return cached;
  const sampled = sampleArtwork(file).catch(() => undefined);
  const palette = sampled.then((result) => {
    const preview = result?.canvas.toDataURL("image/png");
    load.snapshot = result && preview ? { file, embedded: !track.artwork, profile: result.profile, preview } : null;
  }).catch(() => { load.snapshot = null; });
  const ready = palette.then(async () => {
    const result = await sampled;
    const cover = load.snapshot;
    if (!result || !cover) return;
    const { canvas, painter } = result;
    const { matchCoverLettering } = await import("./cover-lettering");
    const typeface = await matchCoverLettering(painter.getImageData(0, 0, canvas.width, canvas.height), track.album || track.title);
    if (typeface) load.snapshot = { ...cover, typeface };
  }).catch(() => {});
  const load: ArtworkLoad = { file, palette, ready };
  artworkCache.set(track, load);
  return load;
}

export function preparedLocalArtwork(track: LocalTrack) {
  return artworkCache.get(track)?.snapshot;
}

export async function preloadLocalArtwork(track: LocalTrack, theme?: ThemeRecipe) {
  const cached = artworkCache.get(track);
  const file = track.artwork ?? cached?.file ?? track.embeddedMedia?.cover;
  if (file) await prepareArtwork(track, file).ready;
  const artwork = preparedLocalArtwork(track);
  const font = theme ? recipeFonts[theme] : artwork?.typeface?.font ?? recipeFonts[artwork?.profile.recipe ?? track.theme];
  const image = artwork ? new Image() : undefined;
  if (image && artwork) image.src = artwork.preview;
  await Promise.all([image?.decode().catch(() => {}), document.fonts.load(albumFonts[font].face, track.title).catch(() => {})]);
  return Boolean(file || theme || track.embeddedMedia !== undefined);
}

export function useLocalArtwork(track: LocalTrack | undefined, embeddedCover: File | undefined, readingMetadata: boolean) {
  const cached = track ? artworkCache.get(track) : undefined;
  const file = track?.artwork ?? cached?.file ?? embeddedCover;
  const [artwork, setArtwork] = useState(() => cached?.snapshot);
  const [scan, setScan] = useState<Scan>();
  const request = useRef<AbortController>(null);
  useEffect(() => {
    if (!file || !track) return;
    const controller = new AbortController();
    const load = prepareArtwork(track, file);
    const update = () => { if (!controller.signal.aborted) setArtwork(load.snapshot); };
    void load.palette.then(update);
    void load.ready.then(update);
    return () => {
      controller.abort();
      request.current?.abort();
      request.current = null;
    };
  }, [file, track]);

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
  const recognized = scan?.kind === "found" ? scan.result.typeface : undefined;
  const typeface = recognized?.kind === "match" ? recognized : artwork?.typeface ?? recognized;
  const unavailable = artwork === null;
  const reading = file ? !artwork && !unavailable : readingMetadata;
  return { artwork: artwork ?? undefined, reading, unavailable, typeface, canReadLettering, readLettering, scan };
}
