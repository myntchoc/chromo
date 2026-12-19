import { AlbumBackdrop, type QueueItem, StageControlOptions, StageQueue, type StageSettings, useStageChrome, useStageView } from "../visualizer/ListeningStage";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Preferences } from "../../shared/contracts";
import { lrcRedLookupResponse, lyricLookupRequest, lrclibLookupResponse, type LyricLookupRequest } from "../../shared/lyric-lookup";
import { type Lyrics, lyricsTier, lyricsWithDisplayEnds } from "../../shared/lyric-timeline";
import { playlistEntryUrl } from "../../shared/playlists";
import { playlistTypographyReference, youtubeAlbumTypographyReference } from "../../shared/playlist-typography";
import type { ImportedLibrary } from "./StudioViews";
import { ListeningPage, NowPlayingHeader, PlaybackTimeline, useListeningTheme } from "../visualizer/Player";
import type { AlbumTypographyProfile, ReleaseReference } from "../../shared/typography";
import { readSessionToken } from "../session-token";
import { Cover, PlaybackMascot } from "../visualizer/Artwork";
import { albumFonts } from "../visualizer/album-fonts";
import { useCoverTypography, type useOpenAlbumArtwork, type usePublishedArtwork } from "../visualizer/local-artwork";
import { restingBands } from "../visualizer/audio-bands";
import { artworkLighting, generatedPalette, listeningColors, sleeveColors, type ArtworkProfile } from "../visualizer/palette";
import type { reviewedAlbumPresentation } from "./reviewed-album-presentation";
import "@fontsource/oxanium/latin-400.css";
import { LyricStage } from "../visualizer/LyricStage";
import { LyricTranscript } from "../visualizer/LyricTranscript";
import { needsReadingFont } from "../visualizer/lyric-layout";
import { useLyricAccess } from "../visualizer/remote-lyrics";
import { tierLabels } from "../visualizer/SourcePanel";
import { LyricTypographyInspectors, TypographyInspector } from "../visualizer/TypographyInspector";
import { TypographyTitle } from "../visualizer/TypographyTitle";
import { typographyDisplayCaption, typographyLabels, typographyPresentation, useLyricRoleFonts, useLyricTypographyPreferences,
  useReadingFonts, useSelectedFont, useTypographyFont, useTypographyPreference, useTypographyScopeIds } from "../visualizer/typography";
import { atLyricBoundary, selectLyrics, type LyricCandidate } from "../visualizer/sources";
import { maxTimingOffsetMs } from "../visualizer/source-options";

type YouTubeClock = { getCurrentTime(): number; getDuration(): number; getPlayerState(): number; seekTo(seconds: number, allowSeekAhead: boolean): void; playVideo(): void; pauseVideo(): void; destroy(): void };
type YouTubeAPI = {
  Player: new (iframe: HTMLIFrameElement, options: {
    events: {
      onReady: () => void;
      onError: (event: { data: number }) => void;
      onStateChange: (event: { data: number }) => void;
      onAutoplayBlocked: () => void;
    };
  }) => YouTubeClock;
};

declare global {
  interface Window {
    YT?: YouTubeAPI;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiRequest: Promise<YouTubeAPI> | undefined;

function loadPlayerApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  apiRequest ??= new Promise<YouTubeAPI>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    const fail = () => {
      window.clearTimeout(timeout);
      window.onYouTubeIframeAPIReady = undefined;
      script.remove();
      reject(new Error("YouTube player API unavailable"));
    };
    const timeout = window.setTimeout(fail, 8_000);
    script.onerror = fail;
    window.onYouTubeIframeAPIReady = () => {
      if (!window.YT?.Player) return fail();
      window.clearTimeout(timeout);
      window.onYouTubeIframeAPIReady = undefined;
      resolve(window.YT);
    };
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    apiRequest = undefined;
    throw error;
  });
  return apiRequest;
}

export type YouTubePlayback = {
  id: string;
  title: string;
  artist?: string;
  sourceUrl: string;
  publisherAlbumUrl?: string;
  durationMs?: number;
  typographyReference: ReleaseReference | undefined;
  albumReference?: ReleaseReference;
  album?: string;
  recording?: LyricLookupRequest;
  publicRecording?: boolean;
  live: boolean;
};
export function youtubePlaybackFor(imported: ImportedLibrary | null, index: number): YouTubePlayback | undefined {
  if (imported?.via !== "service") return;
  const { entries, origin, title } = imported.playlist;
  const item = entries[index];
  if (item?.source !== "youtube" || item.youtubeVideo?.embedAllowed !== true ||
      item.youtubeVideo.broadcast === "upcoming" || item.availability !== "listed") return;
  const sourceUrl = playlistEntryUrl(item, origin);
  if (!sourceUrl) return;
  const artist = item.artist ?? item.channel?.match(/^(.+) - Topic$/)?.[1];
  const albumReference = youtubeAlbumTypographyReference(origin);
  const album = item.album ?? (albumReference && artist ? title.replace(/^Album - /, "") : undefined);
  const publicRecording = origin?.provider === "youtube" && !imported.youtubeAuthorized && !item.youtubeVideo.broadcast;
  const recording = publicRecording
    ? lyricLookupRequest.safeParse({ title: item.title, artist, album, durationMs: item.durationMs }).data
    : undefined;
  return { id: item.id, title: item.title, artist, album, albumReference, sourceUrl, live: item.youtubeVideo.broadcast === "live",
    publisherAlbumUrl: item.youtubeVideo.publisherAlbumUrl, durationMs: item.durationMs, typographyReference: playlistTypographyReference(item), recording, publicRecording };
}

const noLyrics: Lyrics = { kind: "none" };

function normalizeAlbumMetadata(value: string | undefined) {
  return value?.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() ?? "";
}

function createFrame(src: string, title: string) {
  const iframe = document.createElement("iframe");
  iframe.title = title;
  iframe.src = src;
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.allowFullscreen = true;
  iframe.allow = "autoplay; encrypted-media";
  return iframe;
}

function systemAccessibility() {
  return {
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    highContrast: window.matchMedia("(prefers-contrast: more)").matches,
  };
}

export function YouTubePlayer({ playback, profile: publishedProfile, artwork, openArt, reviewedStyle, reviewedPalette, recognitionStatus, onOpenCoverError, getToken, preferences, sourceSettingsReady, previous, next, onEnded, shuffle, positionKey, positions, queueItems, sourceName, miniature, stageSettings, stageFullscreen, fullscreenControl }: {
  playback: YouTubePlayback; profile?: AlbumTypographyProfile | null;
  artwork?: ReturnType<typeof usePublishedArtwork>; openArt?: ReturnType<typeof useOpenAlbumArtwork>; recognitionStatus?: "pending" | "processed"; getToken?: () => Promise<string | null>; preferences: Preferences; sourceSettingsReady: boolean;
  reviewedStyle?: ReturnType<typeof reviewedAlbumPresentation>; reviewedPalette?: ArtworkProfile;
  previous?: () => void; next?: () => void; onEnded?: () => void;
  shuffle?: { enabled: boolean; toggle: () => void };
  onOpenCoverError?: () => void;
  miniature?: boolean;
  stageSettings?: StageSettings;
  stageFullscreen: boolean; fullscreenControl: React.ReactNode;
  queueItems: QueueItem[]; sourceName?: string;
  positionKey: string; positions: Map<string, number>;
}) {
  const { id, title, sourceUrl, live } = playback;
  const openCover = artwork ? undefined : openArt;
  const verifiedAlbum = openArt?.album.license === null && !openArt.artworkOnly ? openArt.album : undefined;
  const recording = useMemo(() => {
    if (playback.recording || !playback.publicRecording || !verifiedAlbum) return playback.recording;
    const prefix = `${verifiedAlbum.artist} - `;
    const trackTitle = title.toLowerCase().startsWith(prefix.toLowerCase()) ? title.slice(prefix.length) : title;
    return lyricLookupRequest.safeParse({
      title: trackTitle, artist: verifiedAlbum.artist, album: verifiedAlbum.title, durationMs: playback.durationMs,
    }).data;
  }, [playback.recording, playback.publicRecording, playback.durationMs, title, verifiedAlbum]);
  const reference = openCover?.album.reference;
  const profile = !reference || publishedProfile?.edition.references.some((candidate) =>
    candidate.provider === reference.provider && candidate.id === reference.id) ? publishedProfile : null;
  const useReviewedPalette = reviewedPalette && !artwork?.profile && !openCover?.palette;
  const artworkPalette = artwork?.profile ?? openCover?.palette ?? reviewedPalette;
  const cover = artwork?.preview ?? openCover?.album.url;
  const player = useRef<HTMLElement>(null);
  const edition = profile?.edition.key;
  const scopes = useTypographyScopeIds(edition, playback.artist ?? openCover?.album.artist ?? profile?.edition.artist, `youtube:${id}`);
  const albumPreference = useTypographyPreference(edition, "album-title", getToken, scopes);
  const trackPreference = useTypographyPreference(edition, "track-title", getToken, scopes);
  const artistPreference = useTypographyPreference(edition, "artist-name", getToken, scopes);
  const font = useSelectedFont(albumPreference.value?.fontId);
  const chosenTrack = useSelectedFont(trackPreference.value?.fontId);
  const chosenArtist = useSelectedFont(artistPreference.value?.fontId);
  const album = openCover?.album.title ?? profile?.edition.title ?? playback.album ?? reviewedStyle?.title ?? "";
  const [showTypography, setShowTypography] = useState(false);
  const artist = playback.artist ?? openCover?.album.artist ?? profile?.edition.artist ?? "YouTube Music";
  const albumName = normalizeAlbumMetadata(playback.album ?? openCover?.album.title ?? profile?.edition.title);
  const albumArtist = normalizeAlbumMetadata(playback.artist ?? openCover?.album.artist ?? profile?.edition.artist);
  const albumId = playback.albumReference?.id;
  const { appearance, source: themeSource } = useMemo(() => {
    if (artworkPalette) return { appearance: artworkPalette, source: "artwork" } as const;
    const albumIdentity = albumId ? ["youtube-album", albumId]
      : albumName && albumArtist ? ["album", albumName, albumArtist] : undefined;
    return {
      appearance: generatedPalette(albumIdentity ?? ["youtube", id]),
      source: albumIdentity ? "generated-album" : "generated-recording",
    } as const;
  }, [albumArtist, albumId, albumName, artworkPalette, id]);
  const { recipe, dominant, accentLight, palette } = appearance;
  const coverLighting = useMemo(() => artworkPalette && artworkLighting(artworkPalette), [artworkPalette]);
  const lighting = accentLight ?? dominant;
  const colors = useMemo(() => listeningColors(recipe, palette, lighting, dominant), [recipe, palette, lighting, dominant]);
  const generatedLabel = themeSource === "generated-album" ? "Generated album theme" : "Generated recording theme";
  const [system, setSystem] = useState(systemAccessibility);
  const contrast = preferences.highContrast || system.highContrast;
  const reducedMotion = preferences.reducedMotion || system.reducedMotion;
  const coverFile = artwork?.file ?? openCover?.file;
  const { scan, retryLettering } = useCoverTypography(coverFile, album, artist, artwork?.hash ?? openCover?.album.sha1);
  const coverMatch = scan?.kind === "found" ? scan : undefined;
  const hasReviewedTypeface = Boolean(reviewedStyle &&
    (!profile?.roles["album-title"] || profile.roles["album-title"].method === "neutral-fallback"));
  const observedAlbum = hasReviewedTypeface ? undefined : coverMatch?.album;
  const observedArtist = coverMatch?.artist;
  const selected = useMemo(() => typographyPresentation(profile, "album-title", openCover?.direction, albumPreference.value, font, observedAlbum, album),
    [album, observedAlbum, font, openCover?.direction, albumPreference.value, profile]);
  const { family } = useTypographyFont(selected.font, album, contrast ? undefined : selected.direction.letterCase);
  const track = useMemo(() => typographyPresentation(profile, "track-title", openCover?.direction, trackPreference.value, chosenTrack, observedAlbum, title),
    [chosenTrack, observedAlbum, profile, openCover?.direction, title, trackPreference.value]);
  const artistStyle = useMemo(() => typographyPresentation(profile, "artist-name", undefined, artistPreference.value, chosenArtist, observedArtist, artist),
    [artist, artistPreference.value, chosenArtist, observedArtist, profile]);
  const artistFamily = useTypographyFont(artistStyle.font, artist, contrast ? undefined : artistStyle.direction.letterCase).family;
  const trackFamily = useTypographyFont(track.font, title, contrast ? undefined : track.direction.letterCase).family;
  const [offsetOverride, setOffsetOverride] = useState<number>();
  const offsetMs = offsetOverride ?? preferences.manualLyricOffsetMs;
  const reviewedTypeface = reviewedStyle && !selected.font && !selected.lettering && !albumPreference.value &&
    (!profile?.roles["album-title"] || profile.roles["album-title"].method === "neutral-fallback") ? reviewedStyle.typography : undefined;
  const reviewedTitle = reviewedTypeface && { ...reviewedTypeface, fontFamily: `${reviewedTypeface.family}, "DM Sans", sans-serif` };
  const reviewedTrackTitle = !profile?.roles["track-title"]?.font && !profile?.roles["track-title"]?.lettering
    ? reviewedTitle : undefined;
  const titleFont = reviewedTitle ? { family: reviewedTitle.fontFamily, style: "normal" } : albumFonts.sans;
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [lrclibLyrics, setLyrics] = useState<Exclude<Lyrics, { kind: "none" }>>();
  const [redLyrics, setRedLyrics] = useState<Exclude<Lyrics, { kind: "none" }>>();
  const [position, setPosition] = useState<number>();
  const [seekPreview, setSeekPreview] = useState<number>();
  const pendingSeek = useRef<{ target: number; tolerance: number; timeout: number }>(undefined);
  const unconfirmedSeekTargets = useRef<Set<number>>(undefined);
  const [seekFeedback, setSeekFeedback] = useState("");
  const clearSeekPreview = useCallback(() => {
    const seek = pendingSeek.current;
    if (!seek) return;
    window.clearTimeout(seek.timeout);
    pendingSeek.current = undefined;
    setSeekPreview(undefined);
  }, []);
  const [duration, setDuration] = useState(0);
  const [state, setState] = useState(-1);
  const [seekCount, setSeekCount] = useState(0);
  const transport = useRef<YouTubeClock>(undefined);
  const playing = state === 1;
  const buffering = state === 3;
  const [feedback, setFeedback] = useState("");
  const [instrumental, setInstrumental] = useState(false);
  const [canRetryTiming, setCanRetryTiming] = useState(false);
  const retryTiming = useRef<() => void>(undefined);
  const request = useRef<AbortController | null>(null);
  const attemptedLyrics = useRef(false);
  const [playbackFeedback, setPlaybackFeedback] = useState("");
  const [embeddingDenied, setEmbeddingDenied] = useState(false);
  const endAction = useRef(onEnded);
  useLayoutEffect(() => { endAction.current = onEnded; }, [onEnded]);
  const access = useLyricAccess(recording ? getToken : undefined, "youtube");
  const canLookUp = sourceSettingsReady && !preferences.disabledLyricProviders.includes("lrclib") &&
    typeof access === "object" && access.lrclib;
  const canLookUpLrcRed = sourceSettingsReady && !preferences.disabledLyricProviders.includes("lrc-red") &&
    typeof access === "object" && access["lrc-red"] === true;
  const chosenLyrics = useMemo(() => {
    const candidates: LyricCandidate[] = [];
    if (lrclibLyrics) candidates.push({ id: "lrclib", provider: "lrclib", label: "LRCLIB",
      lyrics: lrclibLyrics, playbackAssetId: id, complete: true, evidence: "metadata-duration" });
    if (redLyrics) candidates.push({ id: "lrc-red", provider: "lrc-red", label: "lrc.red",
      lyrics: redLyrics, playbackAssetId: id, complete: true, evidence: "metadata-duration" });
    return selectLyrics({ candidates, playbackAssetId: id, preferences });
  }, [id, lrclibLyrics, redLyrics, preferences]);
  const lyrics = chosenLyrics?.lyrics;
  const durationMs = recording?.durationMs;
  const timedStage = useMemo(() => {
    if (lyrics?.kind !== "timed") return undefined;
    return durationMs === undefined ? lyrics : lyricsWithDisplayEnds(lyrics, durationMs, "source");
  }, [lyrics, durationMs]);
  const readingStyle = useReadingFonts(lyrics ?? noLyrics, title);
  const lyricsTypography = useLyricTypographyPreferences(edition, lyrics ?? noLyrics, getToken, scopes);
  const roleFonts = useLyricRoleFonts(lyrics ?? noLyrics, profile, preferences.preferReadingFont, lyricsTypography.preferences);
  const visual = useMemo(() => ({ selected, family, track, trackFamily, roleFonts, coverFile, edition }),
    [selected, family, track, trackFamily, roleFonts, coverFile, edition]);
  const [previousVisual, setShown] = useState(visual);
  const sourceChanged = (previousVisual.coverFile && previousVisual.coverFile !== coverFile) ||
    (previousVisual.edition && previousVisual.edition !== edition);
  const shown = sourceChanged ? visual : previousVisual;
  const trackBaseFont = reviewedTrackTitle && shown.track.label !== typographyLabels.manual ? titleFont : albumFonts.sans;
  useListeningTheme(player, { colors, lighting, contrast, reducedMotion, angular: recipe === "afterimage",
    accent: Boolean(accentLight), family: trackBaseFont.family, style: trackBaseFont.style });
  const previousClock = useRef(position);
  useLayoutEffect(() => {
    const previous = previousClock.current;
    previousClock.current = position;
    if (sourceChanged || !playing || !timedStage || previous === undefined || position === undefined ||
        atLyricBoundary(timedStage, previous + offsetMs, position + offsetMs)) setShown(visual);
  }, [offsetMs, playing, position, timedStage, visual, sourceChanged]);
  const readingFont = useMemo(() => preferences.preferReadingFont || needsReadingFont(lyrics ?? noLyrics, title),
    [lyrics, preferences.preferReadingFont, title]);

  useEffect(() => {
    if (canLookUp || !request.current) return;
    request.current.abort();
    request.current = null;
    attemptedLyrics.current = false;
    setFeedback("");
  }, [canLookUp]);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const contrast = window.matchMedia("(prefers-contrast: more)");
    const update = () => setSystem(systemAccessibility());
    motion.addEventListener("change", update);
    contrast.addEventListener("change", update);
    return () => {
      motion.removeEventListener("change", update);
      contrast.removeEventListener("change", update);
    };
  }, []);

  useEffect(() => {
    const url = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
    url.searchParams.set("enablejsapi", "1");
    url.searchParams.set("origin", window.location.origin);
    url.searchParams.set("playsinline", "1");
    const iframe = createFrame(url.href, title);
    frame.current = iframe;
    host.current?.appendChild(iframe);
    return () => {
      frame.current?.remove();
      frame.current = null;
      request.current?.abort();
      request.current = null;
    };
  }, [id, title]);

  useEffect(() => {
    let disposed = false;
    let clock: YouTubeClock | undefined;
    let ready = false;
    let played = false;
    let ended = false;
    let lastPosition = 0;
    let resumeAt = positions.get(positionKey);
    let attempted = false;
    let visibility: IntersectionObserver | undefined;
    let playerErrored = false;
    let connecting = false;
    let replaceOnRetry = false;
    let animation: number | undefined;
    let deadline: number | undefined;

    function stopSampling() {
      window.clearTimeout(deadline);
      window.cancelAnimationFrame(animation ?? 0);
      connecting = false;
    }

    function failed(embeddingDenied = false) {
      if (disposed) return;
      stopSampling();
      played = false;
      transport.current = undefined;
      clearSeekPreview();
      unconfirmedSeekTargets.current = undefined;
      setSeekFeedback("");
      setPosition(undefined);
      setState(-1);
      visibility?.disconnect();
      setCanRetryTiming(!embeddingDenied);
      if (embeddingDenied) {
        frame.current?.remove();
        frame.current = null;
        setEmbeddingDenied(true);
      }
      setPlaybackFeedback(embeddingDenied
        ? "YouTube does not allow this recording to play here. Choose Open on YouTube to watch it."
        : "YouTube playback timing is unavailable.");
    }

    function sample() {
      if (!clock || !ready) return;
      const currentState = clock.getPlayerState();
      if (playerErrored && !(currentState >= 0)) return;
      const seconds = clock.getCurrentTime();
      if (!Number.isFinite(seconds) || seconds < 0) return;
      playerErrored = false;
      transport.current = clock;
      setState(currentState);
      const length = live ? 0 : clock.getDuration();
      if (Number.isFinite(length) && length > 0) setDuration(length);
      if (connecting) {
        window.clearTimeout(deadline);
        connecting = false;
        setPlaybackFeedback("");
      }
      lastPosition = seconds;
      setPosition(seconds * 1000);
      const request = pendingSeek.current;
      if (!request) return;
      const remainingDistance = Math.abs(request.target - seconds);
      if (remainingDistance === 0 || remainingDistance < request.tolerance) {
        clearSeekPreview();
        unconfirmedSeekTargets.current = undefined;
        setSeekCount((count) => count + 1);
      }
    }

    function tick() {
      sample();
      animation = window.requestAnimationFrame(tick);
    }

    function connect() {
      if (disposed || connecting) return;
      let iframe = frame.current;
      if (!iframe) return;
      if (replaceOnRetry) {
        const nextFrame = createFrame(iframe.src, iframe.title);
        frame.current = nextFrame;
        clock?.destroy();
        iframe.remove();
        host.current?.appendChild(nextFrame);
        iframe = nextFrame;
        clock = undefined;
        ready = false;
        playerErrored = false;
        replaceOnRetry = false;
      }
      const target = iframe;
      connecting = true;
      setCanRetryTiming(false);
      setPlaybackFeedback("");
      deadline = window.setTimeout(() => {
        replaceOnRetry = Boolean(clock);
        failed();
      }, 12_000);
      animation = window.requestAnimationFrame(tick);
      if (clock) {
        sample();
        return;
      }
      void loadPlayerApi().then(({ Player }) => {
        if (disposed || !connecting || frame.current !== target) return;
        clock = new Player(target, { events: {
          onReady: () => {
            if (disposed || frame.current !== target) return;
            ready = true;
            visibility?.disconnect();
            visibility = new IntersectionObserver(([entry]) => {
              if (disposed || attempted || document.hidden || !entry || entry.intersectionRatio <= 0.5) return;
              attempted = true;
              visibility?.disconnect();
              clock?.playVideo();
            }, { threshold: [0.51] });
            if (!attempted) visibility.observe(target);
          },
          onStateChange: ({ data }) => {
            if (disposed || frame.current !== target) return;
            setState(data);
            if (data === 1) {
              attempted = true;
              visibility?.disconnect();
              played = true;
              ended = false;
              if (resumeAt !== undefined) {
                const seconds = resumeAt;
                resumeAt = undefined;
                if (!live) {
                  setSeekCount((count) => count + 1);
                  clock?.seekTo(seconds, true);
                }
              }
              setPlaybackFeedback("");
            } else if (data === 0 && played) {
              played = false;
              ended = true;
              endAction.current?.();
            }
          },
          onAutoplayBlocked: () => {
            if (disposed || frame.current !== target) return;
            setPlaybackFeedback("Press Play in the YouTube player to start.");
          },
          onError: ({ data }) => {
            if (disposed || frame.current !== target) return;
            playerErrored = true;
            replaceOnRetry = !ready;
            failed(data === 101 || data === 150);
            if (data === 153) setPlaybackFeedback("YouTube could not verify this embed. Choose Open on YouTube to watch it.");
          },
        } });
      }).catch(() => failed());
    }

    retryTiming.current = connect;
    connect();
    const pauseWhenHidden = () => {
      if (ready && document.hidden) clock?.pauseVideo();
    };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => {
      disposed = true;
      transport.current = undefined;
      clearSeekPreview();
      unconfirmedSeekTargets.current = undefined;
      if (ended) positions.delete(positionKey);
      else if (!live && lastPosition > 0) positions.set(positionKey, lastPosition);
      visibility?.disconnect();
      document.removeEventListener("visibilitychange", pauseWhenHidden);
      retryTiming.current = undefined;
      stopSampling();
      clock?.destroy();
    };
  }, [clearSeekPreview, live, positionKey, positions]);

  const findLyrics = useCallback(async () => {
    if (!canLookUp || !recording || !getToken || request.current) return;
    attemptedLyrics.current = true;
    const controller = new AbortController();
    request.current = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]);
    setFeedback("Looking up lyrics…");
    try {
      const token = await readSessionToken(getToken, signal);
      signal.throwIfAborted();
      if (!token) {
        setFeedback("Sign in to look up synced lyrics.");
        return;
      }
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await fetch("/api/lyrics/lookup?source=youtube", {
          method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(recording), credentials: "same-origin", redirect: "error", signal,
        });
        if (response.status === 401 || response.status === 403 || response.status === 503) {
          setFeedback("Synced lyric lookup is unavailable for this session.");
          return;
        }
        const result = lrclibLookupResponse.parse(await response.json());
        signal.throwIfAborted();
        if (result.kind === "rate_limited" && result.retryAfterSeconds === 1 && attempt === 0) {
          await new Promise<void>((resume) => window.setTimeout(resume, 1000));
          signal.throwIfAborted();
          continue;
        }
        setInstrumental(result.kind === "instrumental");
        if (result.kind === "match") {
          setLyrics(result.lyrics);
          setFeedback("");
        } else if (result.kind === "rate_limited") {
          setFeedback(`LRCLIB is limiting requests. Try again in ${result.retryAfterSeconds} seconds.`);
        } else if (result.kind === "unavailable" || result.kind === "timeout") {
          setFeedback("LRCLIB lookup is temporarily unavailable.");
        } else if (result.kind === "instrumental") {
          setFeedback("LRCLIB marks this recording as instrumental.");
        } else {
          setFeedback("No lyrics were found for this recording.");
        }
        return;
      }
    } catch {
      if (!controller.signal.aborted) setFeedback("LRCLIB lookup is temporarily unavailable.");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [canLookUp, getToken, recording]);

  useEffect(() => {
    if (canLookUp && !attemptedLyrics.current) void findLyrics();
  }, [canLookUp, findLyrics]);

  useEffect(() => {
    if (!canLookUpLrcRed || !recording || !getToken) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]);
    void (async () => {
      const token = await readSessionToken(getToken, signal);
      if (!token || signal.aborted) return;
      const response = await fetch("/api/lyrics/lookup?source=youtube&provider=lrc-red", {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(recording), credentials: "same-origin", redirect: "error", signal,
      });
      if (!response.ok) return;
      const result = lrcRedLookupResponse.safeParse(await response.json()).data;
      if (!signal.aborted && result?.kind === "match") setRedLyrics(result.lyrics);
    })().catch(() => {});
    return () => controller.abort();
  }, [canLookUpLrcRed, getToken, recording]);

  const synced = timedStage && position !== undefined;
  const stageLyrics = synced ? timedStage : lyrics?.kind === "plain" ? lyrics : noLyrics;
  const tier = useMemo(() => lyricsTier(stageLyrics), [stageLyrics]);
  const hasTrackTypography = Boolean(profile || openCover?.direction || shown.track.bundledFont || shown.track.font);
  const heading = hasTrackTypography ? <TypographyTitle text={title} direction={shown.track.direction}
    face={shown.track.font} bundledFont={shown.track.bundledFont} family={shown.trackFamily} axes={shown.track.axes} accessible={contrast} /> : title;
  const artistHeading = artistFamily || artistStyle.bundledFont || artistStyle.lettering || artistStyle.label === typographyLabels.manual ? <TypographyTitle text={artist} direction={artistStyle.direction}
    face={artistStyle.font} bundledFont={artistStyle.bundledFont} family={artistFamily} axes={artistStyle.axes} lettering={artistStyle.lettering} accessible={contrast} /> : artist;
  const stage = useStageView(stageSettings);
  const [videoExpanded, setVideoExpanded] = useState(false);
  useStageChrome(player, playing && !miniature && !reducedMotion);
  return <ListeningPage>
    <section ref={player} className="demo-player studio-youtube-layout chromo-stage" data-stage-view={stage.view} data-video-expanded={videoExpanded || undefined} data-lyric-size={stage.size} aria-labelledby="track-title"
      data-high-contrast={contrast || undefined} data-album-theme={themeSource}
      data-cover-motion={playing && !reducedMotion && !contrast && Boolean(artworkPalette) || undefined}
      data-album-recognition={recognitionStatus}
      style={{ ...readingStyle, ...shown.roleFonts }}>
      <div className="demo-sleeve" data-theme={recipe} data-artwork-palette={Boolean(artworkPalette) || undefined}
        style={{ ...sleeveColors(palette), ...coverLighting, "--display": titleFont.family, "--display-style": titleFont.style } as CSSProperties} {...stage.touchHandlers}>
        {!miniature && !contrast && <AlbumBackdrop chrome={colors} recipe={recipe} profile={appearance} artwork={Boolean(artworkPalette)} main={dominant} accent={accentLight ?? dominant}
          moving={playing && !reducedMotion} reducedMotion={reducedMotion} />}
        <NowPlayingHeader title={heading} artist={artistHeading}
          detail={openCover ? <small className="studio-artwork-credit">
            {openCover.album.license === null ? <a href={openCover.album.source}>Cover from YouTube Music</a>
              : openCover.album.license === "CC-BY-4.0" ? <>
              <a href={openCover.album.source}>Cover by {openCover.album.attribution}</a> ·{" "}
              <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
            </> : <a href={openCover.album.source}>Cover from {
              openCover.album.source.startsWith("https://commons.wikimedia.org/") ? "Wikimedia Commons" : "Internet Archive"
            } (CC0)</a>}. {artworkPalette ? "Theme by Chromo." : generatedLabel}
          </small> : !artworkPalette ? <small className="studio-artwork-credit">{generatedLabel}</small> : undefined}
          cover={cover && <Cover theme={recipe} preview={cover} aspectRatio={artwork?.aspectRatio ?? openCover?.aspectRatio}
            onError={openCover ? onOpenCoverError : undefined} />}
          mascot={artworkPalette && <PlaybackMascot theme={recipe} palette={palette.mascot} bands={restingBands} />} />
        <div className="studio-youtube-video" ref={host} hidden={embeddingDenied} />
        {stage.view === "queue" && <StageQueue items={queueItems} current={positionKey} />}
        <section className="demo-lyric-column" data-lyrics={tier} aria-label={synced ? "Synced lyrics" : "Lyrics"}>
          <header className="demo-stage-heading">
            <span dir="auto" style={reviewedTitle ? { fontFamily: titleFont.family } : undefined}>{album && (profile || shown.selected.bundledFont || shown.selected.font || openCover?.direction) ?
              <TypographyTitle text={album} direction={shown.selected.direction} face={shown.selected.font} bundledFont={shown.selected.bundledFont} family={shown.family}
                accessible={contrast}
                axes={shown.selected.axes} lettering={shown.selected.lettering} /> : album}</span>
            {stageLyrics.kind !== "none" && <span className="demo-badge">{tierLabels[tier]}</span>}
          </header>
          <LyricStage lyrics={stageLyrics} positionMs={(position ?? 0) + offsetMs}
            title={title} recordingId={id} fullscreen={false} playing={playing} seekCount={seekCount}
            titlePresentation={hasTrackTypography ? heading : undefined} typographyMotion={shown.track.direction.motion}
            reducedMotion={reducedMotion} readingFont={readingFont}
            empty={{ heading: instrumental ? "Instrumental" : !synced && timedStage ? "Waiting for playback" : "Lyrics unavailable" }} />
          <footer>
            {canLookUp && !lyrics && !instrumental && feedback && feedback !== "Looking up lyrics…" &&
              <button type="button" onClick={() => void findLyrics()}>Retry synced lyric lookup</button>}
            {feedback && !lyrics && <p role="status">{feedback}</p>}
            {chosenLyrics?.provider === "lrclib" && <a href="https://lrclib.net/">Lyrics from LRCLIB</a>}
            {chosenLyrics?.provider === "lrc-red" && <a href="https://lrc.red/">Lyrics from lrc.red</a>}
          </footer>
        </section>
      </div>
      <div className="demo-controls">
        <div className="demo-transport-track"><div><strong>{heading}</strong><small>{sourceName || "YouTube Music"}</small></div></div>
        <div className="demo-transport-buttons">
          {previous && <button type="button" aria-label="Previous playlist track" onClick={previous}>‹</button>}
          <button type="button" className="demo-primary" data-playing={playing || undefined}
            aria-label={playing || buffering ? "Pause" : "Play"} disabled={position === undefined}
            onClick={() => {
              if (playing || buffering) transport.current?.pauseVideo();
              else transport.current?.playVideo();
            }}>{playing || buffering ? "Ⅱ" : "▶"}</button>
          {next && <button type="button" aria-label="Next playlist track" onClick={next}>›</button>}
        </div>
        {live ? <p role="status">{playbackFeedback || "Live on YouTube"}</p> : <PlaybackTimeline
          position={seekPreview ?? (position ?? 0) / 1000} duration={duration}
          status={playbackFeedback || seekFeedback || (buffering ? "Buffering…" : "")}
          seek={position !== undefined && duration > 0 && (playing || state === 2) ? (seconds) => {
            const clock = transport.current;
            if (!clock) return;
            // The native range must keep the user's value while the iframe catches up.
            window.clearTimeout(pendingSeek.current?.timeout);
            const currentTime = clock.getCurrentTime();
            const before = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : position / 1000;
            let tolerance = Math.min(0.5, Math.abs(seconds - before) / 2);
            // The iframe reports time without identifying which seek produced it.
            unconfirmedSeekTargets.current ??= new Set<number>();
            const unconfirmedTargets = unconfirmedSeekTargets.current;
            for (const earlierTarget of unconfirmedTargets) {
              if (earlierTarget !== seconds) tolerance = Math.min(tolerance, Math.abs(seconds - earlierTarget) / 2);
            }
            unconfirmedTargets.add(seconds);
            const timeout = window.setTimeout(() => {
              clearSeekPreview();
              setSeekFeedback("YouTube did not confirm the seek.");
            }, 4000);
            pendingSeek.current = { target: seconds, tolerance, timeout };
            setSeekFeedback("");
            setSeekPreview(seconds);
            clock.seekTo(seconds, true);
          } : undefined} />}
        <StageControlOptions compact={stageFullscreen} fullscreenControl={fullscreenControl}>
          {shuffle && <button type="button" aria-pressed={shuffle.enabled} onClick={shuffle.toggle}>Shuffle</button>}
          {stage.controls}
          {!embeddingDenied && <button className="stage-video-toggle" type="button" aria-pressed={videoExpanded}
            onClick={() => setVideoExpanded((expanded) => !expanded)}>Video</button>}
        </StageControlOptions>
        {canRetryTiming && <button type="button" onClick={() => retryTiming.current?.()}>Retry player connection</button>}
      </div>
      {lyrics?.kind === "timed" && <>
        <div className="studio-youtube-offset">
          <label htmlFor="youtube-lyric-offset">Track timing offset</label>
          <output htmlFor="youtube-lyric-offset">{offsetMs > 0 ? "+" : ""}{offsetMs} ms</output>
          <input id="youtube-lyric-offset" type="range" min={-maxTimingOffsetMs} max={maxTimingOffsetMs}
            step={1} value={offsetMs} aria-valuetext={`${offsetMs} milliseconds`} aria-describedby="youtube-lyric-offset-help"
            onChange={(event) => setOffsetOverride(event.currentTarget.valueAsNumber)} />
          <small id="youtube-lyric-offset-help">Positive values show lyrics earlier. Applies while this player is open.</small>
          <button type="button" disabled={offsetOverride === undefined} onClick={() => setOffsetOverride(undefined)}>Reset offset</button>
        </div>
        <LyricTranscript lyrics={lyrics} readingFont={preferences.preferReadingFont} />
      </>}
      <section aria-label="Album typography">
        <button type="button" aria-expanded={showTypography} onClick={() => setShowTypography((visible) => !visible)}>Album typography</button>
        {showTypography && <>
          <p>{themeSource === "artwork" ? "Palette derived from the cover artwork."
            : themeSource === "generated-album" ? albumId ? "Palette generated from the YouTube album link."
              : "Palette generated from album metadata."
            : "Palette generated from recording identity."}</p>
          {!edition && <p>{reviewedTrackTitle && !shown.track.font && !shown.track.bundledFont
            ? `Reviewed display typeface for the track title · ${reviewedTrackTitle.family}`
            : typographyDisplayCaption(shown.track, shown.trackFamily, { accessible: contrast, suffix: " for the track title" })}</p>}
          {scan?.kind === "reading" && <p role="status">Reading cover lettering on this device…</p>}
          {coverMatch && !observedAlbum && !reviewedTitle && !shown.selected.font && !shown.selected.lettering &&
            <p>Cover lettering was read. No reliable album title typeface match was found.</p>}
          {scan?.kind === "empty" && <p>No clear cover lettering was found.</p>}
          {scan?.kind === "unavailable" && <>
            <p>Cover typography could not be checked.</p>
            <button type="button" onClick={retryLettering}>Retry cover lettering</button>
          </>}
          {!coverFile && !profile && !reviewedTitle && <p>No cover pixels are available for type matching.</p>}
          {recognitionStatus && <p role="status">{recognitionStatus === "pending"
            ? "Cover lettering analysis in progress" : "Cover lettering analyzed"}</p>}
          {album && <TypographyInspector text={album} profile={profile}
            observed={observedAlbum} accessible={contrast} provisional={openCover?.direction} reviewedTitle={reviewedTitle} preference={albumPreference} getToken={getToken} />}
          {trackPreference.available.length > 0 && <>
            <TypographyInspector text={title} titleRole="track-title" profile={profile} preference={trackPreference}
              observed={observedAlbum} provisional={openCover?.direction} accessible={contrast} reviewedTitle={reviewedTrackTitle} />
            <TypographyInspector text={artist} titleRole="artist-name" profile={profile} preference={artistPreference}
              observed={observedArtist} accessible={contrast} />
          </>}
          <LyricTypographyInspectors lyricsTypography={lyricsTypography} profile={profile} accessible={contrast} />
        </>}
      </section>
      <div className="studio-actions">
        {useReviewedPalette && reviewedStyle &&
          <a href={reviewedStyle.palette.source}>Palette from {reviewedStyle.palette.credit}</a>}
        {artwork && profile?.cover && <a href={profile.cover.source}>Cover art by {profile.cover.rightsHolder}</a>}
        <a href={sourceUrl} target="_blank" rel="noreferrer">Open on YouTube (new tab)</a>
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube terms</a>
        <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google privacy policy</a>
      </div>
    </section>
  </ListeningPage>;
}
