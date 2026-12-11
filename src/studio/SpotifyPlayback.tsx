import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { type PlaylistLink, playlistOriginUrl, spotifyGrant } from "../../shared/playlists";
import { readSessionToken } from "../session-token";
import { prepareSpotifyImport, trustedSpotifyAuthorization } from "./spotify-authorization";

type ReadToken = () => Promise<string | null>;
type SpotifyOrigin = Extract<PlaylistLink, { provider: "spotify" }>;
const storageKey = "chromo-spotify-playback";
const playbackStatePrefix = "P_";
const transactionSchema = z.object({
  playlistId: z.string().regex(/^[A-Za-z0-9]{22}$/),
  resource: z.literal("album").optional(),
  sessionId: z.string(),
  state: z.string(),
  verifier: spotifyGrant.shape.verifier,
  issuedAt: z.number(),
});

async function spotifyPost(path: string, body: object, getToken: ReadToken, signal: AbortSignal) {
  const token = await readSessionToken(getToken, signal);
  if (!token) throw new Error("Sign in to Chromo before connecting Spotify.");
  const response = await fetch(path, {
    method: "POST", credentials: "same-origin", redirect: "error", signal,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Spotify playback authorization was unavailable. Open the library and try again.");
  return response.json() as Promise<unknown>;
}

export async function startSpotifyPlayback(origin: SpotifyOrigin, sessionId: string, getToken: ReadToken) {
  const { transaction, challenge } = await prepareSpotifyImport(origin.id, sessionId, undefined, origin.resource);
  const state = playbackStatePrefix + transaction.state.slice(playbackStatePrefix.length);
  const response = await spotifyPost("/api/playlists/spotify/authorize",
    { state, challenge, resource: "playback" }, getToken, AbortSignal.timeout(8000));
  const url = trustedSpotifyAuthorization(response, state, challenge);
  sessionStorage.setItem(storageKey, JSON.stringify({ ...transaction, state }));
  window.location.assign(url);
}

export function isSpotifyPlaybackReturn(parameters: URLSearchParams) {
  try {
    const state = parameters.get("state");
    const transaction = transactionSchema.safeParse(JSON.parse(sessionStorage.getItem(storageKey) ?? "null"));
    return transaction.success && Boolean(state?.startsWith(playbackStatePrefix)) && transaction.data.state === state;
  } catch {
    return false;
  }
}

type TrackState = {
  uri: string;
  name: string;
  artists: { name: string }[];
  album: { name: string; uri: string; images: { url: string }[] };
};
type PlaybackState = { paused: boolean; track_window: { current_track: TrackState } };
type PlayerEvents = {
  ready: { device_id: string };
  not_ready: { device_id: string };
  player_state_changed: PlaybackState | null;
  account_error: { message: string };
  authentication_error: { message: string };
  initialization_error: { message: string };
  playback_error: { message: string };
  autoplay_failed: undefined;
};
type SpotifyPlayer = {
  addListener<K extends keyof PlayerEvents>(event: K, listener: (payload: PlayerEvents[K]) => void): boolean;
  connect(): Promise<boolean>;
  disconnect(): void;
  activateElement(): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
};
type SpotifySDK = { Player: new (options: {
  name: string;
  getOAuthToken: (accept: (token: string) => void) => void;
}) => SpotifyPlayer };
const browser = globalThis as unknown as Window & {
  Spotify?: SpotifySDK;
  onSpotifyWebPlaybackSDKReady?: () => void;
};
let sdkRequest: Promise<SpotifySDK> | undefined;

function loadSDK() {
  if (browser.Spotify?.Player) return Promise.resolve(browser.Spotify);
  sdkRequest ??= new Promise<SpotifySDK>((resolve, reject) => {
    const script = document.createElement("script");
    const failed = () => {
      window.clearTimeout(timeout);
      delete browser.onSpotifyWebPlaybackSDKReady;
      script.remove();
      reject(new Error("Spotify's player could not load."));
    };
    const timeout = window.setTimeout(failed, 15_000);
    browser.onSpotifyWebPlaybackSDKReady = () => {
      const sdk = browser.Spotify;
      if (!sdk?.Player) return failed();
      window.clearTimeout(timeout);
      delete browser.onSpotifyWebPlaybackSDKReady;
      resolve(sdk);
    };
    script.src = "https://sdk.scdn.co/spotify-player.js";
    script.async = true;
    script.onerror = failed;
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    sdkRequest = undefined;
    throw error;
  });
  return sdkRequest;
}

function spotifyTrackLink(uri: string) {
  const id = /^spotify:track:([A-Za-z0-9]{22})$/.exec(uri)?.[1];
  return id ? `https://open.spotify.com/track/${id}` : undefined;
}

function SpotifyPlayerView({ accessToken, origin }: { accessToken: string; origin: SpotifyOrigin }) {
  const player = useRef<SpotifyPlayer>(null);
  const pending = useRef(false);
  const started = useRef(false);
  const [deviceId, setDeviceId] = useState("");
  const [state, setState] = useState<PlaybackState | null>(null);
  const [feedback, setFeedback] = useState("Connecting to Spotify…");
  useEffect(() => {
    let disposed = false;
    let connection: SpotifyPlayer | undefined;
    const report = (message: string) => { if (!disposed) setFeedback(message); };
    void loadSDK().then(async ({ Player }) => {
      if (disposed) return;
      const sdk = new Player({ name: "Chromo preview", getOAuthToken: (accept) => accept(accessToken) });
      connection = sdk;
      player.current = sdk;
      sdk.addListener("ready", ({ device_id }) => {
        if (disposed) return;
        setDeviceId(device_id);
        report("Ready to play.");
      });
      sdk.addListener("not_ready", () => {
        if (disposed) return;
        setDeviceId("");
        report("Spotify disconnected.");
      });
      sdk.addListener("player_state_changed", (next) => {
        if (!disposed) setState(next);
      });
      sdk.addListener("account_error", () => report("Spotify Premium is required for playback."));
      sdk.addListener("authentication_error", () => report("Spotify playback authorization expired or was rejected."));
      sdk.addListener("initialization_error", () => report("This browser could not initialize Spotify playback."));
      sdk.addListener("playback_error", () => report("Spotify could not play this recording."));
      sdk.addListener("autoplay_failed", () => report("The browser blocked playback. Press Play again."));
      if (!await sdk.connect()) report("Spotify could not connect.");
    }).catch(() => report("Spotify's player could not load."));
    return () => {
      disposed = true;
      connection?.disconnect();
      player.current = null;
    };
  }, [accessToken]);

  async function play() {
    const sdk = player.current;
    if (!sdk || !deviceId || pending.current) return;
    pending.current = true;
    try {
      if (started.current && state) {
        if (state.paused) {
          await sdk.activateElement();
          await sdk.resume();
        } else {
          await sdk.pause();
        }
        return;
      }
      await sdk.activateElement();
      setFeedback("Starting Spotify playback…");
      const url = new URL("https://api.spotify.com/v1/me/player/play");
      url.searchParams.set("device_id", deviceId);
      const response = await fetch(url, {
        method: "PUT", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
        body: JSON.stringify({ context_uri: `spotify:${origin.resource ?? "playlist"}:${origin.id}`, offset: { position: 0 } }),
      });
      if (!response.ok) {
        setFeedback(`Spotify could not start playback (HTTP ${response.status}).`);
      } else {
        started.current = true;
        setFeedback("");
      }
    } catch {
      setFeedback("Spotify could not start playback. Try again.");
    } finally {
      pending.current = false;
    }
  }

  const track = state?.track_window.current_track;
  const cover = track?.album.images.find(({ url }) => URL.parse(url)?.origin === "https://i.scdn.co")?.url;
  const albumId = /^spotify:album:([A-Za-z0-9]{22})$/.exec(track?.album.uri ?? "")?.[1];
  return <section aria-label="Spotify playback">
    {cover && albumId && <a href={`https://open.spotify.com/album/${albumId}`}>
      <img src={cover} width="280" height="280" alt={`${track?.album.name} cover`} />
    </a>}
    {track && <>
      <h2>{track.name}</h2>
      <p>{track.artists.map(({ name }) => name).join(", ")} · {track.album.name}</p>
    </>}
    <div className="studio-actions">
      <button type="button" className="demo-primary" disabled={!deviceId} onClick={() => { void play(); }}>
        {state && !state.paused ? "Pause" : "Play"}
      </button>
      <a href={spotifyTrackLink(track?.uri ?? "") ?? playlistOriginUrl(origin)}>
        <img src="/marks/spotify-white.png" width="70" alt="Open on Spotify" />
      </a>
    </div>
    <p role="status">{feedback}</p>
  </section>;
}

export function SpotifyPlaybackReturn({ sessionId, getToken }: { sessionId?: string; getToken?: ReadToken }) {
  const [callback] = useState(() => new URLSearchParams(window.location.search));
  const [playback, setPlayback] = useState<{ accessToken: string; origin: SpotifyOrigin }>();
  const [feedback, setFeedback] = useState("");
  const [connecting, setConnecting] = useState(false);
  const pending = useRef<AbortController>(null);
  useEffect(() => {
    window.history.replaceState(null, "", "/import/spotify");
    return () => pending.current?.abort();
  }, []);

  async function finish() {
    if (!sessionId || !getToken || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setConnecting(true);
    try {
      const stored = sessionStorage.getItem(storageKey);
      sessionStorage.removeItem(storageKey);
      const transaction = transactionSchema.parse(JSON.parse(stored ?? "null"));
      const age = Date.now() - transaction.issuedAt;
      if (transaction.sessionId !== sessionId || age < 0 || age > 600_000 ||
          callback.getAll("code").length !== 1 || callback.getAll("state").length !== 1 || callback.get("state") !== transaction.state || callback.has("error")) {
        throw new Error("Spotify consent was cancelled or expired. Reopen the playlist to try again.");
      }
      const grant = spotifyGrant.parse({ code: callback.get("code"), verifier: transaction.verifier });
      const token = z.object({ accessToken: z.string() }).parse(await spotifyPost(
        "/api/playlists/spotify/playback-token", grant, getToken,
        AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
      ));
      if (!controller.signal.aborted) {
        setPlayback({ ...token, origin: { provider: "spotify", id: transaction.playlistId, resource: transaction.resource } });
      }
    } catch (error) {
      if (!controller.signal.aborted) setFeedback(error instanceof Error ? error.message : "Spotify authorization failed.");
    } finally {
      if (!controller.signal.aborted) setConnecting(false);
    }
  }

  return <main className="studio-page">
    <h1>Spotify playback</h1>
    {playback ? <SpotifyPlayerView {...playback} /> : <>
      <button type="button" className="demo-primary" disabled={!getToken || connecting || Boolean(feedback)}
        onClick={() => { void finish(); }}>{connecting ? "Connecting…" : "Finish connecting Spotify"}</button>
      <p role="status">{feedback}</p>
    </>}
  </main>;
}
