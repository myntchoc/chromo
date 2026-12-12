import { useEffect, useState } from "react";
import { recordingIsrc } from "../../shared/lyric-lookup";
import { validArtwork } from "./artwork-file";
import type { EmbeddedLyricTag } from "./embedded-lyrics";
import EmbeddedMediaWorker from "./embedded-media.worker?worker";

export type RecordingFields = Partial<Record<"title" | "artist" | "album", string>>;
export type EmbeddedMedia = { cover?: File; details: RecordingFields; lyrics: EmbeddedLyricTag[]; isrcs?: string[] };

async function readEmbeddedMedia(worker: Worker, file: File, skipCover: boolean, signal: AbortSignal) {
  signal.throwIfAborted();
  const listeners = new AbortController();
  try {
    return await new Promise<EmbeddedMedia | undefined>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { signal: listeners.signal });
      worker.addEventListener("error", () => resolve(undefined), { once: true, signal: listeners.signal });
      worker.addEventListener("message", ({ data }: MessageEvent<EmbeddedMedia | null>) => {
        if (!data) return resolve(undefined);
        const cover = data.cover;
        const isrcs = data.isrcs?.flatMap((value) => {
          const result = recordingIsrc.safeParse(value);
          return result.success ? [result.data] : [];
        });
        resolve({ ...data, isrcs: isrcs && [...new Set(isrcs)],
          cover: cover instanceof File && validArtwork(cover.type, cover.size) ? cover : undefined });
      }, { once: true, signal: listeners.signal });
      worker.postMessage({ file, skipCover });
    });
  } finally {
    listeners.abort();
  }
}

export function createEmbeddedMediaReader() {
  let worker: Worker | undefined;
  let active: AbortController | undefined;
  let tail = Promise.resolve();
  let latest: { file: File; skipCover: boolean; result: Promise<EmbeddedMedia | undefined> } | undefined;

  function stop(instance: Worker) {
    if (instance !== worker) return;
    worker = undefined;
    instance.terminate();
  }

  function prepare() {
    if (worker || typeof Worker !== "function") return worker;
    try {
      const instance = new EmbeddedMediaWorker();
      instance.addEventListener("error", () => stop(instance), { once: true });
      worker = instance;
    } catch {
      return undefined;
    }
    return worker;
  }

  function read(file: File, skipCover: boolean) {
    if (latest?.file === file && (!latest.skipCover || skipCover)) return latest.result;
    const deadline = AbortSignal.timeout(5000);
    // A recording can move from the form to the player while the same read is still pending.
    const result = tail.then(async () => {
      if (latest?.result !== result || deadline.aborted) return;
      const instance = prepare();
      if (!instance) return;
      const controller = new AbortController();
      active = controller;
      const signal = AbortSignal.any([controller.signal, deadline]);
      try {
        return await readEmbeddedMedia(instance, file, skipCover, signal);
      } catch {
        stop(instance);
        return undefined;
      } finally {
        active = undefined;
      }
    });
    latest = { file, skipCover, result };
    tail = result.then(() => { if (latest?.result === result) latest = undefined; });
    return result;
  }

  function close() {
    latest = undefined;
    active?.abort();
    if (worker) stop(worker);
  }

  return { prepare, read, close };
}

export type EmbeddedMediaReader = ReturnType<typeof createEmbeddedMediaReader>;

export function useEmbeddedMedia(reader: EmbeddedMediaReader, file: File | undefined, cached?: EmbeddedMedia | null, skipCover = false) {
  const [completed, setCompleted] = useState<{ file: File; media: EmbeddedMedia | null }>();
  useEffect(() => {
    if (!file || cached !== undefined) return;
    let current = true;
    void reader.read(file, skipCover).then((result) => {
      if (current) setCompleted({ file, media: result ?? null });
    });
    return () => { current = false; };
  }, [cached, file, reader, skipCover]);
  const media = cached !== undefined ? cached : completed?.file === file ? completed?.media : undefined;
  return { media, reading: Boolean(file) && media === undefined };
}
