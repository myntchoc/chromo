import { useEffect, useMemo, useRef, useState } from "react";
import { type AlbumFont, albumFonts, recipeFonts } from "./album-fonts";
import type { CoverTypeface } from "./cover-typeface";
import { albumTitle, coverComposition, coverSignature, coverTreatment, sameCover } from "./cover-composition";
import { artworkProfile, type ThemeRecipe } from "./palette";
import { matchesOpenAlbumRecording } from "./open-album-recording";
import type { LocalTrack } from "./playback";
import { artworkDirection, hashBytes, typographyAsset, typographyJson } from "./typography";
import { maxOpenAlbumArtworkBytes, openAlbumArtworkPayload, youtubeArtworkPlaylist } from "../../shared/open-album-artwork";
import { readSessionToken } from "../session-token";
import { coverFontCatalog, type CoverFontCatalog, maxPublishedCoverBytes } from "../../shared/typography";

const previewSize = 256;
const sampleSize = 36;
type ScanResult = Awaited<ReturnType<typeof import("./cover-ocr").readCoverLettering>>;
type Scan = { kind: "reading" | "empty" | "unavailable" } | {
  kind: "found";
  result: NonNullable<ScanResult>;
  album?: CoverTypeface;
  artist?: CoverTypeface;
};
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

async function sampleArtwork(file: Blob, size = previewSize, known = () => true, didDecode?: () => void) {
  const bitmap = await createImageBitmap(file);
  try {
    if (!known()) return;
    didDecode?.();
    const canvas = document.createElement("canvas");
    canvas.width = sampleSize;
    canvas.height = sampleSize;
    const painter = canvas.getContext("2d", { willReadFrequently: true });
    if (!painter) return;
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

async function loadPublishedArtwork(hash: string, signal: AbortSignal) {
  const response = await fetch(typographyAsset(hash), { signal, redirect: "error", cache: "no-cache" });
  if (!response.ok || response.headers.get("content-type") !== "image/png") return;
  const data = await response.arrayBuffer();
  if (data.byteLength > maxPublishedCoverBytes || await hashBytes(data) !== hash || signal.aborted) return;
  const file = new Blob([data], { type: "image/png" });
  const sample = await sampleArtwork(file, previewSize, () => !signal.aborted);
  if (!sample || signal.aborted) return;
  return { hash, file, preview: sample.canvas.toDataURL("image/png"), aspectRatio: sample.aspectRatio, profile: sample.profile };
}

async function fetchOpenAlbumCover(link: string | { playlistId?: string; videoId: string }, getToken: () => Promise<string | null>, signal: AbortSignal) {
  const token = await readSessionToken(getToken, signal);
  if (!token) return;
  const response = await fetch("/api/playlists/open-artwork", {
    method: "POST", signal, redirect: "error",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(link),
  });
  if (!response.ok) return;
  const payload = openAlbumArtworkPayload.safeParse(await response.json()).data;
  const album = payload?.artwork;
  if (!album) return;
  const { program, typography, videoIds, artworkOnlyVideoIds } = payload;
  let cover: Response;
  try {
    cover = await fetch(album.url, { credentials: "omit", referrerPolicy: "no-referrer", signal });
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof TypeError)) throw error;
    // An eligible image can display in an img even when its host blocks browser pixel access.
    return { album, program, videoIds, artworkOnlyVideoIds, file: undefined, typography: album.license === null ? undefined : typography };
  }
  const remote = await readRemoteArtwork(cover, album.sha1, signal);
  if (!remote) return;
  const verifiedTypography = typography && await hashBytes(remote.bytes) === typography.sha256 ? typography : undefined;
  return { album, program, videoIds, artworkOnlyVideoIds, file: remote.file, typography: verifiedTypography };
}

async function readRemoteArtwork(cover: Response, sha1: string, signal: AbortSignal) {
  const mime = cover.headers.get("content-type")?.split(";")[0];
  if (!cover.ok || !cover.body || !mime || !["image/jpeg", "image/png", "image/webp"].includes(mime)) {
    await cover.body?.cancel();
    return;
  }
  const reader = cover.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxOpenAlbumArtworkBytes) {
      await reader.cancel();
      return;
    }
    chunks.push(new Uint8Array(value));
  }
  const file = new Blob(chunks, { type: mime });
  const bytes = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-1", bytes);
  if (Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("") !== sha1 || signal.aborted) return;
  return { file, bytes };
}

export function useRemoteArtworkPalette(source: { url: string; sha1: string } | undefined) {
  const [loaded, setLoaded] = useState<{ source: NonNullable<typeof source>; profile: NonNullable<ReturnType<typeof artworkProfile>> }>();
  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void (async () => {
      const response = await fetch(source.url, { credentials: "omit", referrerPolicy: "no-referrer", signal });
      const remote = await readRemoteArtwork(response, source.sha1, signal);
      if (!remote) return;
      const sample = await sampleArtwork(remote.file, previewSize, () => !signal.aborted);
      if (sample && !signal.aborted) setLoaded({ source, profile: sample.profile });
    })().catch(() => {});
    return () => controller.abort();
  }, [source]);
  return loaded?.source === source ? loaded?.profile : undefined;
}

async function canDecodeRemoteCover(src: string, signal: AbortSignal) {
  if (signal.aborted) return false;
  const image = new Image();
  const cancel = () => image.removeAttribute("src");
  signal.addEventListener("abort", cancel, { once: true });
  try {
    image.src = src;
    await image.decode();
    return !signal.aborted && image.naturalWidth > 0;
  } catch {
    return false;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

type OpenAlbumPresentation = {
  displayReady: boolean;
  file?: Blob;
  album: NonNullable<Awaited<ReturnType<typeof fetchOpenAlbumCover>>>["album"];
  program: NonNullable<Awaited<ReturnType<typeof fetchOpenAlbumCover>>>["program"];
  videoIds?: readonly string[];
  artworkOnlyVideoIds?: readonly string[];
  artworkOnly?: boolean;
  palette?: NonNullable<ReturnType<typeof artworkProfile>>;
  aspectRatio?: number;
  direction?: ReturnType<typeof artworkDirection>;
  typography?: NonNullable<Awaited<ReturnType<typeof fetchOpenAlbumCover>>>["typography"];
};

type ArtworkRecording = { id: string; publisherAlbumUrl?: string; title: string; durationMs?: number };

function artworkForRecording(presentation: OpenAlbumPresentation | undefined, recording: ArtworkRecording | undefined) {
  if (!presentation || !recording) return;
  if (presentation.album.license === null) {
    if (presentation.videoIds?.includes(recording.id)) return presentation;
    if (presentation.artworkOnlyVideoIds?.includes(recording.id)) {
      return { ...presentation, artworkOnly: true, file: undefined, direction: undefined, typography: undefined };
    }
    return;
  }
  if (presentation.program && matchesOpenAlbumRecording(presentation.album, presentation.program, recording)) {
    return presentation;
  }
}

export function useOpenAlbumArtwork(
  recording: ArtworkRecording | undefined,
  nextLink: string | undefined,
  getToken?: () => Promise<string | null>,
  playlistId?: string,
  playbackRevision = 0,
) {
  const fallback = recording ? youtubeArtworkPlaylist.safeParse(playlistId).data : undefined;
  const { id, title, durationMs, publisherAlbumUrl } = recording ?? {};
  const link = publisherAlbumUrl ?? fallback;
  const trackKey = playlistId && id ? `youtube-track:${id}` : undefined;
  const revision = useRef(playbackRevision);
  const requests = useRef(new Map<string, { controller: AbortController; ready: Promise<OpenAlbumPresentation | undefined>; prefetched: boolean }>());
  const [loaded, setLoaded] = useState(() => new Map<string, OpenAlbumPresentation>());
  useEffect(() => {
    const active = requests.current;
    if (revision.current !== playbackRevision) {
      revision.current = playbackRevision;
      for (const request of active.values()) request.controller.abort();
      active.clear();
      setLoaded(new Map());
    }
    const wanted = new Set(getToken ? [link, fallback, nextLink, trackKey] : []);
    for (const [url, request] of active) {
      if (wanted.has(url)) continue;
      request.controller.abort();
      active.delete(url);
    }
    setLoaded((previous) => new Map([...previous].filter(([url]) => wanted.has(url))));
    const token = getToken;
    if (!token) return;

    const start = (url: string, prefetched = false, track?: { playlistId?: string; videoId: string }) => {
      const existing = active.get(url);
      if (existing) return existing.ready;
      const controller = new AbortController();
      const { signal } = controller;
      const lookup = AbortSignal.any([signal, AbortSignal.timeout(24_000)]);
      const publish = (presentation: OpenAlbumPresentation) => {
        if (!signal.aborted) setLoaded((previous) => new Map(previous).set(url, presentation));
        return presentation;
      };
      const ready = fetchOpenAlbumCover(track ?? url, token, lookup).catch(() => undefined).then(async (cover) => {
        if (!cover || lookup.aborted) {
          if (active.get(url)?.controller === controller) active.delete(url);
          return;
        }
        const presentation = {
          album: cover.album, program: cover.program, videoIds: cover.videoIds,
          artworkOnlyVideoIds: cover.artworkOnlyVideoIds, typography: cover.typography,
          file: cover.file, displayReady: false,
        };
        publish(presentation);
        if (!cover.file) {
          if (await canDecodeRemoteCover(cover.album.url, lookup)) return publish({ ...presentation, displayReady: true });
          return;
        }
        let decoded = false;
        const sample = await sampleArtwork(cover.file, previewSize, () => !lookup.aborted, () => { decoded = true; })
          .catch(() => undefined);
        if (decoded && !lookup.aborted) return publish({
          ...presentation, displayReady: true,
          ...(sample && { palette: sample.profile, aspectRatio: sample.aspectRatio, direction: artworkDirection(sample.composition) }),
        });
      }).catch(() => undefined);
      active.set(url, { controller, ready, prefetched });
      return ready;
    };

    const promoted = link && active.get(link)?.prefetched;
    const selected = link ? start(link) : Promise.resolve(undefined);
    let current = true;
    void selected.then(async (result) => {
      if (!current) return;
      if (link && promoted && !active.has(link)) result = await start(link);
      if (current && id && title) {
        const recording = { id, title, durationMs };
        if (fallback && fallback !== link && !artworkForRecording(result, recording)?.displayReady) {
          result = await start(fallback);
        }
        if (current && trackKey && !artworkForRecording(result, recording)?.displayReady) {
          await start(trackKey, false, { playlistId: fallback, videoId: id });
        }
      }
      // Give the selected release priority over the next track's provider requests.
      if (current && nextLink && nextLink !== link) void start(nextLink, true);
    });
    return () => { current = false; };
  }, [link, fallback, trackKey, nextLink, getToken, id, title, durationMs, playbackRevision]);
  useEffect(() => {
    const active = requests.current;
    return () => {
      for (const request of active.values()) request.controller.abort();
      active.clear();
    };
  }, []);
  return useMemo(() => {
    if (!getToken || !id || !title) return;
    const selected = { id, title, durationMs };
    const primary = artworkForRecording(link ? loaded.get(link) : undefined, selected);
    const alternative = artworkForRecording(fallback ? loaded.get(fallback) : undefined, selected);
    const track = artworkForRecording(trackKey ? loaded.get(trackKey) : undefined, selected);
    return primary?.displayReady ? primary : alternative?.displayReady ? alternative : track ?? alternative ?? primary;
  }, [getToken, id, title, durationMs, link, fallback, trackKey, loaded]);
}

async function scanCoverLettering(
  cover: Blob, album: string, artist: string, catalog: CoverFontCatalog | undefined, signal: AbortSignal,
): Promise<Scan> {
  try {
    const { associateCoverLettering, readCoverLettering } = await import("./cover-ocr");
    signal.throwIfAborted();
    const bitmap = await createImageBitmap(cover);
    const canvas = document.createElement("canvas");
    try {
      signal.throwIfAborted();
      const scale = Math.min(1, 768 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const painter = canvas.getContext("2d", { willReadFrequently: true });
      if (!painter) return { kind: "unavailable" };
      painter.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const result = await readCoverLettering(painter, signal, { album, artist });
      if (!result) return { kind: "empty" };
      const { classifyCoverTypeface } = await import("./cover-typeface");
      const associated = associateCoverLettering(result.regions, { album, artist });
      const fonts = catalog?.fonts ?? [];
      const albumStyle = await classifyCoverTypeface(painter, associated.album, album, fonts, signal);
      const artistStyle = await classifyCoverTypeface(painter, associated.artist, artist, fonts, signal);
      return { kind: "found", result, album: albumStyle, artist: artistStyle };
    } finally {
      bitmap.close();
    }
  } catch {
    return { kind: "unavailable" };
  }
}

type PublishedArtwork = Awaited<ReturnType<typeof loadPublishedArtwork>>;

export function createPublishedArtworkCache() {
  const active = new Map<string, {
    users: number;
    controller: AbortController;
    result: Promise<PublishedArtwork>;
  }>();

  return (hash: string) => {
    let load = active.get(hash);
    if (!load) {
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(7_000)]);
      load = { users: 0, controller, result: loadPublishedArtwork(hash, signal).catch(() => undefined) };
      active.set(hash, load);
    }
    const entry = load;
    entry.users += 1;
    return {
      result: entry.result,
      release() {
        entry.users -= 1;
        if (entry.users === 0) {
          entry.controller.abort();
          active.delete(hash);
        }
      },
    };
  };
}

export function usePublishedArtwork(retain: ReturnType<typeof createPublishedArtworkCache>, hash: string | undefined) {
  const [loaded, setLoaded] = useState<PublishedArtwork>();
  useEffect(() => {
    if (!hash) {
      setLoaded(undefined);
      return;
    }
    const load = retain(hash);
    let current = true;
    setLoaded(undefined);
    void load.result.then((artwork) => { if (current) setLoaded(artwork); });
    return () => {
      current = false;
      load.release();
    };
  }, [retain, hash]);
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

export function useLocalArtwork(cache: ArtworkCache, track: LocalTrack | undefined, embeddedCover: File | undefined, readingMetadata: boolean, coverHash?: string) {
  const cached = track ? cache.get(track) : undefined;
  const file = track?.artwork ?? embeddedCover ?? cached?.file;
  const [loaded, setLoaded] = useState(cached);
  useEffect(() => {
    if (!file || !track) return;
    const controller = new AbortController();
    const load = cache.prepare(track, file);
    void load.coverReady.then(() => {
      if (!controller.signal.aborted) setLoaded({ ...load });
    });
    return () => controller.abort();
  }, [cache, file, track]);

  const current = loaded?.file === file ? loaded?.snapshot : undefined;
  const lettering = useCoverTypography(current?.file, track?.album || track?.title, track?.artist, coverHash);
  const unavailable = current === null;
  const reading = file ? !current && !unavailable : readingMetadata;
  return { artwork: current ?? undefined, reading, unavailable, ...lettering };
}


const coverScans = new Map<string, Scan>();
const coverClassifierVersion = 2;

export function useCoverTypography(cover: Blob | undefined, album = "", artist = "", hash?: string) {
  const identity = JSON.stringify([coverClassifierVersion, hash, album, artist]);
  const [retry, setRetry] = useState(0);
  const lastRetry = useRef(0);
  const [loaded, setLoaded] = useState<{ cover: Blob; identity: string; retry: number; scan: Scan }>();
  const canReadLettering = Boolean(cover) && typeof Worker === "function" &&
    typeof WebAssembly === "object" && typeof DecompressionStream === "function";

  useEffect(() => {
    if (!cover || !canReadLettering) return;
    const ignoreCache = lastRetry.current !== retry;
    lastRetry.current = retry;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    setLoaded({ cover, identity, retry, scan: { kind: "reading" } });
    void (async () => {
      const catalogSignal = AbortSignal.any([signal, AbortSignal.timeout(2_500)]);
      const catalog = await typographyJson("cover-fonts", catalogSignal)
        .then((value) => coverFontCatalog.parse(value)).catch(() => undefined);
      if (controller.signal.aborted) return;
      const key = hash && catalog?.version && JSON.stringify([
        identity, catalog.version, catalog.fonts.map(({ id, hash }) => [id, hash]),
      ]);
      const cached = !ignoreCache && key && coverScans.get(key);
      const scan = cached || await scanCoverLettering(cover, album, artist, catalog, signal);
      if (controller.signal.aborted) return;
      if (key && !cached && scan.kind !== "unavailable") {
        if (coverScans.size >= 32) {
          const oldest = coverScans.keys().next().value;
          if (oldest) coverScans.delete(oldest);
        }
        coverScans.set(key, scan);
      }
      setLoaded({ cover, identity, retry, scan });
    })();
    return () => controller.abort();
  }, [album, artist, canReadLettering, cover, hash, identity, retry]);

  const scan = loaded?.cover === cover && loaded?.identity === identity && loaded?.retry === retry ? loaded?.scan : undefined;
  return { canReadLettering, scan, retryLettering: () => setRetry((previous) => previous + 1) };
}
