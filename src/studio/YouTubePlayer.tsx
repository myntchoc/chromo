import { useEffect, useRef, useState } from "react";
import { lrclibLookupResponse, type LyricLookupRequest } from "../../shared/lyric-lookup";
import { activeLineIndex, lineText, lyricDisplayEnd, type Lyrics, vocalLinesByLane } from "../../shared/lyric-timeline";
import { readSessionToken } from "../session-token";
import { useLyricAccess } from "../visualizer/remote-lyrics";

type YouTubeClock = { getCurrentTime(): number; getPlayerState(): number; destroy(): void };
type YouTubeAPI = {
  Player: new (iframe: HTMLIFrameElement, options: {
    events: { onReady: () => void; onError: () => void };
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

export type YouTubePlayback = { id: string; title: string; sourceUrl: string; recording?: LyricLookupRequest };
type TimedLyrics = Extract<Lyrics, { kind: "timed" }>;

export function YouTubePlayer({ playback, getToken, offsetMs }: {
  playback: YouTubePlayback; getToken?: () => Promise<string | null>; offsetMs: number;
}) {
  const { id, title, recording } = playback;
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [lyrics, setLyrics] = useState<TimedLyrics>();
  const [position, setPosition] = useState<number>();
  const [feedback, setFeedback] = useState("");
  const [timingUnavailable, setTimingUnavailable] = useState(false);
  const retryTiming = useRef<() => void>(undefined);
  const request = useRef<AbortController | null>(null);
  const apiEnabled = Boolean(recording && getToken);
  const access = useLyricAccess(recording ? getToken : undefined, "youtube");
  const canLookUp = typeof access === "object" && access.lrclib;

  useEffect(() => {
    const iframe = document.createElement("iframe");
    const url = new URL(`https://www.youtube-nocookie.com/embed/${id}`);
    if (apiEnabled) {
      url.searchParams.set("enablejsapi", "1");
      url.searchParams.set("origin", window.location.origin);
    }
    iframe.title = title;
    iframe.src = url.href;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allowFullscreen = true;
    frame.current = iframe;
    host.current?.appendChild(iframe);
    return () => {
      iframe.remove();
      frame.current = null;
      request.current?.abort();
      request.current = null;
    };
  }, [id, title, apiEnabled]);

  const hasLyrics = Boolean(lyrics);
  useEffect(() => {
    if (!hasLyrics) return;
    const iframe = frame.current;
    if (!iframe) return;
    let disposed = false;
    let clock: YouTubeClock | undefined;
    let ready = false;
    let playerErrored = false;
    let connecting = false;
    let interval: number | undefined;
    let deadline: number | undefined;

    function stopSampling() {
      window.clearTimeout(deadline);
      window.clearInterval(interval);
      connecting = false;
    }

    function failed() {
      if (disposed) return;
      stopSampling();
      setPosition(undefined);
      setTimingUnavailable(true);
      setFeedback("YouTube playback timing is unavailable.");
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

    function connect() {
      if (disposed || connecting) return;
      connecting = true;
      setTimingUnavailable(false);
      setFeedback("Connecting lyrics to playback…");
      deadline = window.setTimeout(failed, 12_000);
      interval = window.setInterval(sample, 100);
      if (clock) {
        sample();
        return;
      }
      void loadPlayerApi().then(({ Player }) => {
        if (disposed || !connecting || !iframe) return;
        clock = new Player(iframe, { events: {
          onReady: () => { ready = true; },
          onError: () => {
            playerErrored = true;
            failed();
          },
        } });
      }).catch(failed);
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

  const elapsed = position === undefined ? undefined : position + offsetMs;
  return <>
    <div ref={host} />
    {canLookUp && !lyrics && <div className="studio-actions">
      <button type="button" onClick={() => { void findLyrics(); }} disabled={feedback === "Looking up lyrics…"}>Look up synced lyrics</button>
      <small>Shares the track title, artist, album, and duration with LRCLIB.</small>
    </div>}
    {feedback && <p role="status">{feedback}</p>}
    {timingUnavailable && <button type="button" onClick={() => retryTiming.current?.()}>Retry lyric sync</button>}
    {lyrics && elapsed !== undefined && recording && <section className="studio-youtube-lyrics" aria-label="Synced lyrics">
      <div className="studio-youtube-current">
        {vocalLinesByLane(lyrics.lines).map((lines) => {
          const line = lines[activeLineIndex(lines, elapsed)];
          return line && elapsed < lyricDisplayEnd(lines, line, recording.durationMs) ?
            <p key={line.id} aria-current="true" dir="auto">{lineText(line)}</p> : null;
        })}
      </div>
      <a href="https://lrclib.net/">Lyrics from LRCLIB</a>
    </section>}
  </>;
}
