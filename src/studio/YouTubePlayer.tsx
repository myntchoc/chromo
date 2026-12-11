import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Preferences } from "../../shared/contracts";
import { lrclibLookupResponse, type LyricLookupRequest } from "../../shared/lyric-lookup";
import { type Lyrics, lyricsTier, lyricsWithDisplayEnds } from "../../shared/lyric-timeline";
import type { ReleaseReference } from "../../shared/typography";
import { readSessionToken } from "../session-token";
import { LyricStage } from "../visualizer/LyricStage";
import { LyricTranscript } from "../visualizer/LyricTranscript";
import { needsReadingFont } from "../visualizer/lyric-layout";
import { useLyricAccess } from "../visualizer/remote-lyrics";
import { tierLabels } from "../visualizer/SourcePanel";
import { TypographyInspector } from "../visualizer/TypographyInspector";
import { TypographyTitle } from "../visualizer/TypographyTitle";
import { typographyPresentation, useLyricRoleFonts, useReadingFonts, useSelectedFont, useTypographyFont, useTypographyPreference, useTypographyProfile } from "../visualizer/typography";
import { atLyricBoundary } from "../visualizer/sources";
import { maxTimingOffsetMs } from "../visualizer/source-options";

type YouTubeClock = { getCurrentTime(): number; getPlayerState(): number; destroy(): void };
type YouTubeAPI = {
  Player: new (iframe: HTMLIFrameElement, options: {
    events: { onReady: () => void; onError: (event: { data: number }) => void };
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
  sourceUrl: string;
  typographyReference: ReleaseReference | undefined;
  recording?: LyricLookupRequest;
};
type TimedLyrics = Extract<Lyrics, { kind: "timed" }>;
const noLyrics: Lyrics = { kind: "none" };

function createFrame(src: string, title: string) {
  const iframe = document.createElement("iframe");
  iframe.title = title;
  iframe.src = src;
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.allowFullscreen = true;
  return iframe;
}

function systemAccessibility() {
  return {
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    highContrast: window.matchMedia("(prefers-contrast: more)").matches,
  };
}

export function YouTubePlayer({ playback, getToken, preferences, sourceSettingsReady }: {
  playback: YouTubePlayback; getToken?: () => Promise<string | null>; preferences: Preferences; sourceSettingsReady: boolean;
}) {
  const { id, title, recording, sourceUrl, typographyReference } = playback;
  const profile = useTypographyProfile(typographyReference);
  const preference = useTypographyPreference(profile?.edition.key, "album-title", getToken);
  const font = useSelectedFont(preference.value?.fontId);
  const album = recording?.album ?? profile?.edition.title ?? "";
  const selected = useMemo(() => typographyPresentation(profile, "album-title", undefined, preference.value, font),
    [font, preference.value, profile]);
  const { family } = useTypographyFont(selected.font, album);
  const [showTypography, setShowTypography] = useState(false);
  const track = useMemo(() => typographyPresentation(profile, "track-title", undefined, null, undefined), [profile]);
  const trackFamily = useTypographyFont(track.font, title).family;
  const [offsetOverride, setOffsetOverride] = useState<number>();
  const offsetMs = offsetOverride ?? preferences.manualLyricOffsetMs;
  const [system, setSystem] = useState(systemAccessibility);
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [lyrics, setLyrics] = useState<TimedLyrics>();
  const [position, setPosition] = useState<number>();
  const [feedback, setFeedback] = useState("");
  const [canRetryTiming, setCanRetryTiming] = useState(false);
  const retryTiming = useRef<() => void>(undefined);
  const request = useRef<AbortController | null>(null);
  const apiEnabled = Boolean(recording && getToken);
  const access = useLyricAccess(recording ? getToken : undefined, "youtube");
  const canLookUp = sourceSettingsReady && !preferences.disabledLyricProviders.includes("lrclib") &&
    typeof access === "object" && access.lrclib;
  const durationMs = recording?.durationMs;
  const timedStage = useMemo(() => lyrics && durationMs !== undefined ? lyricsWithDisplayEnds(lyrics, durationMs) : lyrics,
    [lyrics, durationMs]);
  const readingStyle = useReadingFonts(lyrics ?? noLyrics, title);
  const roleFonts = useLyricRoleFonts(lyrics ?? noLyrics, profile, preferences.preferReadingFont);
  const visual = useMemo(() => ({ selected, family, track, trackFamily, roleFonts }), [selected, family, track, trackFamily, roleFonts]);
  const [shown, setShown] = useState(visual);
  const previousClock = useRef(position);
  useLayoutEffect(() => {
    const previous = previousClock.current;
    previousClock.current = position;
    if (!timedStage || previous === undefined || position === undefined ||
        atLyricBoundary(timedStage, previous + offsetMs, position + offsetMs)) setShown(visual);
  }, [offsetMs, position, timedStage, visual]);
  const readingFont = useMemo(() => preferences.preferReadingFont || needsReadingFont(lyrics ?? noLyrics, title),
    [lyrics, preferences.preferReadingFont, title]);

  useEffect(() => {
    if (canLookUp || !request.current) return;
    request.current.abort();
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
    if (apiEnabled) {
      url.searchParams.set("enablejsapi", "1");
      url.searchParams.set("origin", window.location.origin);
    }
    const iframe = createFrame(url.href, title);
    frame.current = iframe;
    host.current?.appendChild(iframe);
    return () => {
      frame.current?.remove();
      frame.current = null;
      request.current?.abort();
      request.current = null;
    };
  }, [id, title, apiEnabled]);

  const hasLyrics = Boolean(lyrics);
  useEffect(() => {
    if (!hasLyrics) return;
    let disposed = false;
    let clock: YouTubeClock | undefined;
    let ready = false;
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
      setPosition(undefined);
      setCanRetryTiming(!embeddingDenied);
      setFeedback(embeddingDenied
        ? "YouTube does not allow this recording to play here. Choose Open on YouTube to watch it."
        : "YouTube playback timing is unavailable.");
    }

    function sample() {
      if (!clock || !ready) return;
      if (playerErrored && !(clock.getPlayerState() >= 0)) return;
      const seconds = clock.getCurrentTime();
      if (!Number.isFinite(seconds) || seconds < 0) return;
      playerErrored = false;
      if (connecting) {
        window.clearTimeout(deadline);
        connecting = false;
        setFeedback("");
      }
      setPosition(seconds * 1000);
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
      setFeedback("Connecting lyrics to playback…");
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
            if (frame.current === target) ready = true;
          },
          onError: ({ data }) => {
            if (frame.current !== target) return;
            playerErrored = true;
            replaceOnRetry = !ready;
            failed(data === 101 || data === 150);
          },
        } });
      }).catch(() => failed());
    }

    retryTiming.current = connect;
    connect();
    return () => {
      disposed = true;
      retryTiming.current = undefined;
      stopSampling();
      clock?.destroy();
    };
  }, [hasLyrics]);

  async function findLyrics() {
    if (!canLookUp || !recording || !getToken || request.current) return;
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
      if (result.kind === "match" && result.lyrics.kind === "timed") {
        setLyrics(result.lyrics);
      } else if (result.kind === "rate_limited") {
        setFeedback(`LRCLIB is limiting requests. Try again in ${result.retryAfterSeconds} seconds.`);
      } else if (result.kind === "unavailable" || result.kind === "timeout") {
        setFeedback("LRCLIB lookup is temporarily unavailable.");
      } else {
        setFeedback("No timed lyrics were found for this recording.");
      }
    } catch {
      if (!controller.signal.aborted) setFeedback("LRCLIB lookup is temporarily unavailable.");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const synced = timedStage && position !== undefined;
  return <div className="studio-youtube-layout" style={{ ...readingStyle, ...shown.roleFonts }}>
    <div className="studio-youtube-video" ref={host} />
    <div className="studio-youtube-details">
      {(canLookUp || lyrics) && <section className="studio-youtube-lyrics" aria-label={synced ? "Synced lyrics" : "Lyrics"}
        data-theme="blue-hour" data-high-contrast={preferences.highContrast || system.highContrast || undefined}>
        <div className="demo-lyric-column">
          <header className="demo-stage-heading">
            <span dir="auto">{profile && album ?
              <TypographyTitle text={album} direction={shown.selected.direction} face={shown.selected.font} family={shown.family}
                accessible={preferences.highContrast || system.highContrast}
                axes={shown.selected.axes} lettering={shown.selected.lettering} /> : album}</span>
            <span className="demo-badge">{synced ? tierLabels[lyricsTier(timedStage)] : "Lyrics"}</span>
          </header>
          <LyricStage lyrics={synced ? timedStage : noLyrics} positionMs={(position ?? 0) + offsetMs}
            title={title} recordingId={id} fullscreen={false}
            titlePresentation={profile ? <TypographyTitle text={title} direction={shown.track.direction}
              face={shown.track.font} family={shown.trackFamily} axes={shown.track.axes} /> : undefined}
            reducedMotion={preferences.reducedMotion || system.reducedMotion} readingFont={readingFont}
            empty={{ artist: recording?.artist }} />
          <footer>
            {canLookUp && !lyrics && <div className="studio-actions">
              <button type="button" onClick={() => { void findLyrics(); }} disabled={feedback === "Looking up lyrics…"}>Look up synced lyrics</button>
              <small>Shares the track title, artist, album, and duration with LRCLIB.</small>
            </div>}
            {feedback && <p role="status">{feedback}</p>}
            {canRetryTiming && <button type="button" onClick={() => retryTiming.current?.()}>Retry lyric sync</button>}
            {lyrics && <a href="https://lrclib.net/">Lyrics from LRCLIB</a>}
          </footer>
        </div>
      </section>}
      {lyrics && <>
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
      {profile && album && <section aria-label="Album typography">
        <button type="button" aria-expanded={showTypography} onClick={() => setShowTypography((visible) => !visible)}>Album typography</button>
        {showTypography && <TypographyInspector text={album} profile={profile} preference={preference} getToken={getToken} />}
      </section>}
      <div className="studio-actions">
        <a href={sourceUrl} target="_blank" rel="noreferrer">Open on YouTube (new tab)</a>
        <a href="https://www.youtube.com/t/terms" target="_blank" rel="noreferrer">YouTube terms</a>
        <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer">Google privacy policy</a>
      </div>
    </div>
  </div>;
}
