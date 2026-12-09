import { useEffect, useRef, useState } from "react";
import type { CoverTypeface } from "./cover-lettering";
import { artworkProfile } from "./palette";
import type { LocalTrack } from "./playback";

const previewSize = 256;
const sampleSize = 36;
type ScanResult = Awaited<ReturnType<typeof import("./cover-ocr").readCoverLettering>>;
type Scan = { kind: "reading" | "empty" | "unavailable" } | { kind: "found"; result: NonNullable<ScanResult> };
type Artwork = { file: File; embedded: boolean; profile: NonNullable<ReturnType<typeof artworkProfile>>; preview: string; typeface?: CoverTypeface };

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

export function useLocalArtwork(track: LocalTrack | undefined, embeddedCover: File | undefined, readingMetadata: boolean) {
  const file = track?.artwork ?? embeddedCover;
  const [artwork, setArtwork] = useState<Artwork>();
  const [unavailable, setUnavailable] = useState(false);
  const [scan, setScan] = useState<Scan>();
  const request = useRef<AbortController>(null);
  useEffect(() => {
    if (!file || !track) return;
    const controller = new AbortController();
    const read = async () => {
      const { signal } = controller;
      try {
        const sampled = await sampleArtwork(file);
        if (signal.aborted) return;
        if (!sampled) {
          setUnavailable(true);
          return;
        }
        const { profile, canvas, painter } = sampled;
        const cover = { profile, preview: canvas.toDataURL("image/png"), file, embedded: !track.artwork };
        setArtwork(cover);

        const typeface = await import("./cover-lettering")
          .then(({ matchCoverLettering }) => signal.aborted ? undefined
            : matchCoverLettering(painter.getImageData(0, 0, canvas.width, canvas.height), track.album || track.title))
          .catch(() => undefined);
        if (typeface && !signal.aborted) setArtwork({ ...cover, typeface });
      } catch {
        if (!signal.aborted) setUnavailable(true);
      }
    };
    void read();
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
  const reading = file ? !artwork && !unavailable : readingMetadata;
  return { artwork, reading, unavailable, typeface, canReadLettering, readLettering, scan };
}
