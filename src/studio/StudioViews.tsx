import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { defaultPreferences, type Preferences } from "../../shared/contracts";
import { maxLivePlaylistEntries, maxPlaylistExportBytes, type PlaylistCapabilities, type PlaylistContinuation, type PlaylistImportResult, type PlaylistLink, parsePlaylistExport, parsePlaylistLink, playlistCapabilities, playlistEntryUrl, playlistImportResult, playlistLimitHeader, playlistOriginUrl, playlistPublisherAlbumHeader, playlistStatusHeader, type SpotifyGrant } from "../../shared/playlists";
import { youtubePlaybackFor } from "./YouTubePlayer";
import { readSessionToken } from "../session-token";
import { Cover, localAsset, MascotStatus } from "../visualizer/Artwork";
import { albumLabels, demoDuration, demoTracks } from "../visualizer/demo";
import { formatTime } from "../visualizer/media-time";
import type { LocalTrack, PlaybackTrack } from "../visualizer/playback";
import { resolvePlaybackSources } from "../visualizer/playback-sources";
import type { SourceOptions } from "../visualizer/source-options";
import { tierLabels } from "../visualizer/SourcePanel";
import { lyricsTier } from "../../shared/lyric-timeline";
import { type Navigate, StudioLink } from "./navigation";
import { authorizeAppleMusic, type MusicKitInstance, prepareAppleMusic } from "./apple-authorization";
import { prepareYoutubeAuthorization, type RequestYoutubeCode } from "./youtube-authorization";
import { demoPlaylist } from "./playlist-demo";
import { consumePlaylistAfterSignIn, playlistResumePath, playlistSignInPath, rememberPlaylistForSignIn } from "./playlist-sign-in";
import {
  consumeSpotifyImport, discardSpotifyImport, prepareSpotifyImport, rememberSpotifyImport, spotifyRefreshSnapshot, trustedSpotifyAuthorization,
} from "./spotify-authorization";

const services = { spotify: "Spotify", youtube: "YouTube Music", apple: "Apple Music" };
const maxPlaylistImportBatches = 200;
const playlistRequestBudgetMs = 12_000;
const albumSamples = demoTracks.slice(0, 3);
const playerPath = (trackId: string) => `/player?track=${encodeURIComponent(trackId)}`;
const entriesRead = (count: number) => count ? ` ${count} ${count === 1 ? "entry" : "entries"} read` : "";

export function StudioHome({ navigate, resume, collections = [], history = [] }: {
  navigate: Navigate;
  resume?: { path: string; title: string };
  collections?: { key: string; title: string; count: number }[];
  history?: string[];
}) {
  const mascot = localAsset("chromo-hero-460.svg");
  return <main className="studio-page studio-home">
    <section className="studio-intro">
      <h1>Watch lyrics move</h1>
      <p>The album cover sets the colors and type.</p>
      <div className="studio-actions">
        <StudioLink to="/import" navigate={navigate} className="studio-button demo-primary">Import playlist</StudioLink>
        <StudioLink to="/player" navigate={navigate} className="studio-button">Try demo</StudioLink>
      </div>
    </section>
    {mascot && <div className="studio-record" aria-hidden="true">
      <img src={mascot} width={460} height={265} alt="" />
    </div>}
    {resume && <section className="studio-home-shelf" aria-label="Continue listening">
      <h2>Continue listening</h2>
      <StudioLink to={resume.path} navigate={navigate}>{resume.title}</StudioLink>
    </section>}
    {collections.length > 0 && <section className="studio-home-shelf" aria-label="Your playlists">
      <h2>Your playlists</h2>
      <div className="studio-collections">
        {collections.map(({ key, title, count }) => <StudioLink key={key} to={`/library?list=${key}`} navigate={navigate}>
          <span>{title}</span><small>{count} tracks</small>
        </StudioLink>)}
      </div>
    </section>}
    {history.length > 0 && <section className="studio-home-shelf" aria-label="Recently played">
      <h2>Recently played</h2>
      <div className="studio-collections">
        {history.flatMap((id) => {
          const track = demoTracks.find((entry) => entry.id === id);
          return track ? [<StudioLink key={id} to={playerPath(id)} navigate={navigate}>
            <span>{track.title}</span><small>{albumLabels[track.theme]}</small>
          </StudioLink>] : [];
        })}
      </div>
    </section>}
    <section className="studio-albums">
      <h2>Demo albums</h2>
      <ul>
        {albumSamples.map((track) => <li key={track.id}>
          <StudioLink to={playerPath(track.id)} navigate={navigate}>
            <Cover theme={track.theme} />
            <span><strong>{albumLabels[track.theme]}</strong><small>{track.title}</small></span>
          </StudioLink>
        </li>)}
      </ul>
    </section>
  </main>;
}

function providerAccess(link: PlaylistLink) {
  if (link.provider === "spotify") return link.resource === "album"
    ? "Spotify album import needs a configured Spotify connection."
    : "Spotify import needs an authorized account that owns or collaborates on this playlist.";
  if (link.provider === "apple" && link.collection === "library") return "Personal Apple Music import requires a configured MusicKit connection and Apple Music authorization.";
  if (link.provider === "apple") return `Apple Music import needs a configured developer token. This playlist uses the ${link.storefront.toUpperCase()} storefront.`;
  return "Public YouTube imports need a configured API key. Private imports need an enabled Google connection and authorization from an account that can access the playlist.";
}

export type ImportedLibrary = Omit<PlaylistImportResult, "continuation" | "issue"> & {
  via: "service" | "file"; warning?: string; youtubeAuthorized?: true; reachedImportLimit?: true;
};

function importErrorCode(payload: unknown) {
  if (payload && typeof payload === "object" && "error" in payload && payload.error &&
    typeof payload.error === "object" && "code" in payload.error) return payload.error.code;
}

function importError(payload: unknown, link: PlaylistLink) {
  const provider = services[link.provider];
  const store = link.provider === "apple" ? ` in the ${link.storefront.toUpperCase()} storefront` : "";
  const resource = link.provider === "spotify" ? link.resource ?? "playlist" : "playlist";
  const messages = {
    provider_not_configured: providerAccess(link),
    playlist_not_found: `${provider} could not find an accessible ${resource}${store}. Check the original link and availability.`,
    playlist_forbidden: link.provider === "spotify" && resource === "playlist"
      ? "Spotify only allows import of playlists your authorized account owns or collaborates on."
      : `${provider} did not grant access to this ${resource}${store}.`,
    playlist_changed: `${provider} changed the playlist during import. Start again to read the latest order.`,
    spotify_reauthorize: "Spotify authorization expired or was already used. Start the import again.",
    youtube_reauthorize: "YouTube authorization expired or lacked read-only access. Authorize the import again.",
    spotify_redirect_unavailable: "Spotify requires Chromo’s configured HTTPS address or 127.0.0.1 for local authorization.",
    apple_authorization_required: "Authorize Apple Music to import this library playlist.",
    invalid_apple_authorization: "Apple Music authorization could not be used. Try again.",
    provider_credentials_rejected: `${provider} rejected the configured developer credentials. The app operator needs to renew them.`,
    provider_rate_limited: `${provider} temporarily limited playlist imports. Try again later.`,
    forbidden: "Your Chromo account is not enabled for live playlist import.",
    authentication_required: "Your Chromo session expired. Sign in again to import.",
  };
  const error = importErrorCode(payload);
  for (const [code, message] of Object.entries(messages)) {
    if (code === error) return message;
  }
  return "Playlist import is temporarily unavailable.";
}

type ReadToken = (options?: { skipCache: boolean }) => Promise<string | null>;

async function readPlaylistCapabilities(getToken: ReadToken, signal: AbortSignal): Promise<PlaylistCapabilities | undefined> {
  const token = await readSessionToken(getToken, signal);
  if (!token || signal.aborted) return;
  const response = await fetch("/api/playlists/capabilities", {
    headers: { authorization: `Bearer ${token}` },
    credentials: "same-origin",
    redirect: "error",
    signal,
  });
  if (response.ok) return playlistCapabilities.parse(await response.json());
}

function playlistOption(link: PlaylistLink, privateYoutube = false): keyof PlaylistCapabilities {
  if (link.provider === "apple") return link.collection === "library" ? "appleLibrary" : "appleCatalog";
  if (link.provider === "spotify") return "spotify";
  return privateYoutube ? "youtubePrivate" : "youtubePublic";
}

const optionLabels = {
  spotify: "Spotify",
  youtubePublic: "Public YouTube",
  youtubePrivate: "Private YouTube",
  appleCatalog: "Apple Music catalog",
  appleLibrary: "Apple Music library",
} satisfies Record<keyof PlaylistCapabilities, string>;

async function playlistPost(
  path: string, data: object, getToken: ReadToken, signal: AbortSignal, link: PlaylistLink,
  access?: { musicUserToken?: string; youtubeCode?: string },
) {
  const deadline = AbortSignal.timeout(playlistRequestBudgetMs);
  const requestSignal = AbortSignal.any([signal, deadline]);
  async function send(skipCache = false) {
    const token = await readSessionToken(() => getToken(skipCache ? { skipCache: true } : undefined), requestSignal);
    requestSignal.throwIfAborted();
    if (!token) throw new Error("Sign in to Chromo to import this playlist.");
    const response = await fetch(path, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        ...(path.startsWith("/api/playlists/import") && {
          [playlistStatusHeader]: "extended",
          ...(link.provider === "youtube" && { [playlistPublisherAlbumHeader]: "1" }),
        }),
        ...(access?.musicUserToken ? { "music-user-token": access.musicUserToken } : {}),
        ...(access?.youtubeCode ? { "x-requested-with": "XmlHttpRequest" } : {}),
      },
      body: JSON.stringify(data),
      credentials: "same-origin",
      redirect: "error",
      signal: requestSignal,
    });
    const payload: unknown = await response.json().catch(() => undefined);
    requestSignal.throwIfAborted();
    return { response, payload };
  }
  try {
    let { response, payload } = await send();
    // The server returns this before reading the import or consuming a provider grant.
    if (response.status === 401 && importErrorCode(payload) === "authentication_required") {
      ({ response, payload } = await send(true));
    }
    if (!response.ok) throw new Error(importError(payload, link));
    return { payload, reachedImportLimit: response.headers.get(playlistLimitHeader) === "reached" };
  } catch (error) {
    if (!signal.aborted && deadline.aborted) throw new Error("Playlist request timed out. Try again.", { cause: error });
    throw error;
  }
}

export async function importPlaylistUrl(
  url: string, getToken: ReadToken, signal: AbortSignal, link: PlaylistLink,
  access?: { spotifyGrant?: SpotifyGrant; musicUserToken?: string; youtubeCode?: string },
  onProgress?: (entries: number) => void,
): Promise<ImportedLibrary> {
  const origin = playlistOriginUrl(link);
  const seen = new Set<string | number>();
  // Only counts escape before return. Keep one private prefix across batches.
  const entries: PlaylistImportResult["playlist"]["entries"] = [];
  let previous: ImportedLibrary | undefined;
  let continuation: PlaylistContinuation | undefined;
  const path = link.provider === "apple" ? "/api/playlists/import?include=apple-artwork" : "/api/playlists/import";
  do {
    try {
      const { payload, reachedImportLimit } = await playlistPost(path, {
        url, continuation, spotifyGrant: continuation ? undefined : access?.spotifyGrant,
        youtubeGrant: !continuation && access?.youtubeCode ? { code: access.youtubeCode } : undefined,
      }, getToken, signal, link, access);
      signal.throwIfAborted();
      const parsed = playlistImportResult.safeParse(payload);
      if (!parsed.success) throw new Error("Playlist import returned an invalid response.");
      const { playlist, completion, continuation: next, issue } = parsed.data;
      if (!playlist.origin || playlistOriginUrl(playlist.origin) !== origin) throw new Error("The service returned a different playlist.");
      if (issue && (next || completion !== "partial")) throw new Error("The service returned an invalid playlist response.");
      if (next) {
        const position = next.provider === "apple" ? next.offset : "cursor" in next ? next.cursor : next.pageToken;
        if (next.provider !== link.provider || completion !== "partial" || seen.has(position) ||
          (next.provider === "youtube" && ("cursor" in next) !== Boolean(access?.youtubeCode)) ||
          (next.provider === "apple" && continuation?.provider === "apple" && next.offset <= continuation.offset)) {
          throw new Error("The service returned an invalid playlist continuation.");
        }
        seen.add(position);
      }
      if (continuation && !playlist.entries.length) throw new Error("The service returned an empty continuation page.");
      const count = entries.length + playlist.entries.length;
      for (const entry of playlist.entries) {
        if (entries.length === maxLivePlaylistEntries) break;
        entries.push(entry);
      }
      if (completion === "complete" && count <= maxLivePlaylistEntries) {
        return { playlist: { ...playlist, entries }, completion, via: "service" };
      }
      const atEntryLimit = count >= maxLivePlaylistEntries;
      const atBatchLimit = seen.size >= maxPlaylistImportBatches;
      previous = {
        playlist: { ...playlist, entries },
        completion: "partial",
        via: "service",
        warning: issue ? importError({ error: { code: issue } }, link) : undefined,
      };
      onProgress?.(previous.playlist.entries.length);
      if (!issue && (atBatchLimit || (atEntryLimit && (next || completion === "complete" || reachedImportLimit)))) {
        return { ...previous, reachedImportLimit: true, warning: "The playlist reached Chromo’s import limit." };
      }
      continuation = next;
    } catch (error) {
      signal.throwIfAborted();
      if (!previous) throw error;
      const warning = error instanceof Error ? error.message : "Some playlist pages could not be retrieved.";
      return { ...previous, warning };
    }
  } while (continuation);
  return previous;
}

async function authorizeSpotify(link: Extract<PlaylistLink, { provider: "spotify" }>, sessionId: string, getToken: ReadToken, signal: AbortSignal, refresh?: PlaylistImportResult) {
  const { transaction, challenge } = await prepareSpotifyImport(link.id, sessionId, refresh, link.resource);
  const { payload } = await playlistPost("/api/playlists/spotify/authorize",
    { state: transaction.state, challenge, resource: transaction.resource }, getToken, signal, link);
  signal.throwIfAborted();
  const authorization = trustedSpotifyAuthorization(payload, transaction.state, challenge);
  try {
    rememberSpotifyImport(transaction, window.sessionStorage);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    throw new Error("Spotify needs temporary browser storage to authorize this import. Check that site storage is allowed and has space.");
  }
  window.location.assign(authorization.href);
}

async function prepareAppleLibrary(link: PlaylistLink, getToken: ReadToken, signal: AbortSignal) {
  const { payload: result } = await playlistPost("/api/playlists/apple/authorize", {}, getToken, signal, link);
  if (!result || typeof result !== "object" || !("developerToken" in result) || typeof result.developerToken !== "string") {
    throw new Error("Apple Music configuration is unavailable.");
  }
  return prepareAppleMusic(result.developerToken, signal);
}

async function prepareYoutubeLibrary(link: PlaylistLink, getToken: ReadToken, signal: AbortSignal) {
  const { payload: result } = await playlistPost("/api/playlists/youtube/authorize", {}, getToken, signal, link);
  if (!result || typeof result !== "object" || !("clientId" in result) || typeof result.clientId !== "string") {
    throw new Error("Private YouTube playlist authorization is unavailable.");
  }
  return prepareYoutubeAuthorization(result.clientId, signal);
}

const consentMessages = {
  "preparing-apple": "Preparing Apple Music…",
  "authorizing-apple": "Waiting for Apple Music authorization…",
  "preparing-youtube": "Preparing Google authorization…",
  "authorizing-youtube": "Waiting for YouTube authorization…",
};

export function checkRefreshedPlaylist(result: ImportedLibrary, previous: PlaylistImportResult) {
  if (result.completion === "complete") return;
  const wouldLoseCompleteEntries = previous.completion === "complete" && result.playlist.entries.length < previous.playlist.entries.length;
  if (result.reachedImportLimit && !wouldLoseCompleteEntries) return;
  throw new Error(result.warning ?? "The service only returned part of the playlist.");
}

function ImportFeedback({ message, reading, error, id }: {
  message: string; reading?: boolean; error?: boolean; id?: string;
}) {
  return <div id={id} className="studio-import-feedback" data-active={Boolean(message)}>
    <MascotStatus state={reading ? "importing" : error ? "error" : undefined}>{message}</MascotStatus>
    {reading && <progress aria-label="Reading playlist entries" />}
  </div>;
}

export function ImportPlaylist({ navigate, onImport, getToken, signInAvailable, sessionId }: {
  navigate: Navigate;
  onImport: (result: ImportedLibrary) => void;
  getToken?: ReadToken;
  sessionId?: string;
  signInAvailable?: boolean;
}) {
  const [link, setLink] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "invalid" | "access" | "error" | "notice" | "resume"; message: string }>();
  const linkInput = useRef<HTMLInputElement>(null);
  const signInLink = useRef<HTMLAnchorElement>(null);
  const maySignIn = signInAvailable && !getToken;
  const needsSignIn = Boolean(maySignIn && feedback?.kind === "access");
  useEffect(() => {
    if (needsSignIn) signInLink.current?.focus();
  }, [needsSignIn]);
  const [appleMusic, setAppleMusic] = useState<MusicKitInstance>();
  const [requestYoutubeCode, setRequestYoutubeCode] = useState<RequestYoutubeCode>();
  const [capabilities, setCapabilities] = useState<PlaylistCapabilities | "checking" | undefined>(getToken ? "checking" : undefined);
  useEffect(() => {
    if (!getToken) return;
    const lifetime = new AbortController();
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]);
    setCapabilities("checking");
    function finish(result?: PlaylistCapabilities) {
      signal.removeEventListener("abort", noResult);
      if (!lifetime.signal.aborted) setCapabilities(signal.aborted ? undefined : result);
    }
    function noResult() { finish(); }
    signal.addEventListener("abort", noResult, { once: true });
    void readPlaylistCapabilities(getToken, signal).then(finish, noResult);
    return () => lifetime.abort();
  }, [getToken]);
  let selected: PlaylistLink | undefined;
  try {
    selected = link ? parsePlaylistLink(link) : undefined;
  } catch {
    // The form reports malformed links on submission.
  }
  const isSpotify = selected?.provider === "spotify";
  const isYoutube = selected?.provider === "youtube";
  const option = selected && playlistOption(selected);
  const checkingAccess = Boolean(option && capabilities === "checking");
  const options = capabilities === "checking" ? undefined : capabilities;
  const importUnavailable = Boolean(option && options?.[option] === false);
  const privateYoutubeUnavailable = isYoutube && options?.youtubePrivate === false;
  const [phase, setPhase] = useState<"reading" | keyof typeof consentMessages>();
  const reading = phase !== undefined;
  const [readingCount, setReadingCount] = useState(0);
  const [showFormat, setShowFormat] = useState(false);
  const importGeneration = useRef(0);
  const pendingFetch = useRef<AbortController | null>(null);
  useEffect(() => () => {
    importGeneration.current += 1;
    pendingFetch.current?.abort();
  }, []);
  useEffect(() => {
    if (!getToken || window.location.pathname + window.location.search !== playlistResumePath) return;
    const restored = consumePlaylistAfterSignIn();
    if (restored) {
      setLink(restored);
      setFeedback({ kind: "resume", message: "Signed in to Chromo. Continue to import this playlist." });
    }
    navigate("/import", true);
  }, [getToken, navigate]);

  function invalidLink(message: string) {
    setFeedback({ kind: "invalid", message });
    linkInput.current?.focus();
  }

  async function checkLink(authorizeYoutube = false) {
    if (reading) return;
    let parsed: PlaylistLink;
    try {
      parsed = parsePlaylistLink(link);
    } catch (error) {
      invalidLink(error instanceof Error ? error.message : "This playlist link could not be read.");
      return;
    }
    if (!getToken) {
      setFeedback({ kind: "access", message: signInAvailable
        ? "Sign in to Chromo to try importing this playlist." : providerAccess(parsed) });
      return;
    }
    if (capabilities === "checking" || options?.[playlistOption(parsed, authorizeYoutube)] === false) return;
    const generation = ++importGeneration.current;
    const controller = new AbortController();
    pendingFetch.current?.abort();
    pendingFetch.current = controller;
    setPhase("reading");
    setReadingCount(0);
    setFeedback(undefined);
    try {
      if (parsed.provider === "spotify") {
        if (!sessionId) throw new Error("Sign in to Chromo to authorize Spotify.");
        await authorizeSpotify(parsed, sessionId, getToken, controller.signal);
        return;
      }
      let musicUserToken: string | undefined;
      let youtubeCode: string | undefined;
      if (parsed.provider === "youtube" && authorizeYoutube) {
        if (!requestYoutubeCode) {
          setPhase("preparing-youtube");
          const prepared = await prepareYoutubeLibrary(parsed, getToken, controller.signal);
          controller.signal.throwIfAborted();
          if (generation !== importGeneration.current) return;
          setRequestYoutubeCode(() => prepared);
          setFeedback({ kind: "notice", message: "Continue to Google to authorize this read-only YouTube import." });
          return;
        }
        setPhase("authorizing-youtube");
        youtubeCode = await requestYoutubeCode(controller.signal);
      }
      if (parsed.provider === "apple" && parsed.collection === "library") {
        if (!appleMusic) {
          setPhase("preparing-apple");
          const music = await prepareAppleLibrary(parsed, getToken, controller.signal);
          controller.signal.throwIfAborted();
          if (generation !== importGeneration.current) return;
          setAppleMusic(music);
          setFeedback({ kind: "notice", message: "Continue to Apple Music to authorize this read-only import." });
          return;
        }
        setPhase("authorizing-apple");
        musicUserToken = await authorizeAppleMusic(appleMusic, controller.signal);
      }
      setPhase("reading");
      const imported = await importPlaylistUrl(link, getToken, controller.signal, parsed, { musicUserToken, youtubeCode }, setReadingCount);
      if (generation === importGeneration.current) onImport(youtubeCode ? { ...imported, youtubeAuthorized: true } : imported);
    } catch (error) {
      if (!controller.signal.aborted && generation === importGeneration.current) {
        setFeedback({ kind: "error", message: error instanceof Error ? error.message : "Playlist import is temporarily unavailable." });
      }
    } finally {
      if (generation === importGeneration.current) setPhase(undefined);
    }
  }

  async function importExport(file: File) {
    if (signInAvailable === false) return;
    const generation = ++importGeneration.current;
    setPhase("reading");
    setReadingCount(0);
    setFeedback(undefined);
    try {
      if (file.size > maxPlaylistExportBytes) throw new Error("Choose a playlist export under 1 MiB.");
      const imported = parsePlaylistExport(await file.text());
      if (generation === importGeneration.current) onImport({ playlist: imported, completion: "complete", via: "file" });
    } catch (error) {
      if (generation === importGeneration.current) {
        setFeedback({ kind: "error", message: error instanceof Error ? error.message : "This playlist file could not be read." });
      }
    } finally {
      if (generation === importGeneration.current) setPhase(undefined);
    }
  }

  const invalid = feedback?.kind === "invalid";
  const heading = phase === "reading" ? "Reading playlist" : invalid ? "Check the playlist link"
    : feedback?.kind === "access" ? "Playlist access required" : "Import playlist";
  const unavailableOption = importUnavailable ? option : privateYoutubeUnavailable ? "youtubePrivate" : undefined;
  const unavailableLabel = importUnavailable && privateYoutubeUnavailable ? "YouTube"
    : unavailableOption ? optionLabels[unavailableOption] : undefined;
  const availabilityMessage = checkingAccess ? "Checking playlist import access…"
    : unavailableLabel ? `${unavailableLabel} import is unavailable in this session.` : "";
  const message = phase === "reading" ? `Reading playlist…${entriesRead(readingCount)}`
    : phase ? consentMessages[phase] : feedback && feedback.kind !== "resume" ? feedback.message : availabilityMessage || feedback?.message || "";
  const linkIcon = localAsset("chromo-import-link.svg");
  const showLinkAction = Boolean(link.trim()) || invalid;
  const signIn = maySignIn && <a ref={signInLink} className={needsSignIn ? "studio-button demo-primary" : "studio-account-link"}
    href={playlistSignInPath} onClick={(event) => {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) rememberPlaylistForSignIn(link);
  }}>Sign in to Chromo</a>;

  return <main className="studio-page studio-import">
    <h1>{heading}</h1>
    <div className="studio-import-grid">
      <div>
        <div className="studio-card">
          <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void checkLink(); }}>
            <label htmlFor="playlist-link">Playlist URL or Spotify album link</label>
            <div className="studio-import-field">
              {linkIcon && <img src={linkIcon} height={20} width={20} alt="" />}
              <input ref={linkInput} type="url" id="playlist-link" value={link} autoComplete="off" placeholder="https://…"
                aria-invalid={invalid} aria-describedby={invalid || availabilityMessage ? "playlist-import-feedback" : undefined}
                maxLength={2048} readOnly={reading} required onInvalid={(event) => {
                  event.preventDefault();
                  invalidLink("Enter a valid HTTPS playlist URL.");
                }} onChange={(event) => {
                  setLink(event.currentTarget.value);
                  setFeedback(undefined);
                  setAppleMusic(undefined);
                  setRequestYoutubeCode(undefined);
                }} />
            </div>
            <ImportFeedback id="playlist-import-feedback" message={message} reading={phase === "reading"}
              error={invalid || feedback?.kind === "error"} />
            <div className="studio-actions">
              <button type="submit" className="demo-primary" aria-disabled={reading || undefined}
                disabled={checkingAccess || importUnavailable} hidden={!showLinkAction || needsSignIn}>
                {getToken ? (isSpotify ? "Authorize Spotify" : appleMusic ? "Authorize Apple Music" : "Import playlist") : "Check playlist link"}
              </button>
              {isYoutube && getToken && <button type="button" aria-disabled={reading || undefined}
                disabled={checkingAccess || privateYoutubeUnavailable} onClick={() => { void checkLink(true); }}>
                {requestYoutubeCode ? "Authorize YouTube" : "Import a private YouTube playlist"}
              </button>}
              {!showLinkAction && <StudioLink to="/library?list=demo" navigate={navigate}
                className="studio-button demo-primary">Load demo playlist</StudioLink>}
              {needsSignIn && signIn}
              <button type="button" disabled={reading} aria-expanded={showFormat} aria-controls="playlist-export-panel"
                onClick={() => setShowFormat(!showFormat)}>Use export file</button>
            </div>
          </form>
          <div className="studio-export" id="playlist-export-panel" hidden={!showFormat}>
            <label htmlFor="playlist-export">Chromo JSON playlist export</label>
            <input id="playlist-export" type="file" disabled={reading || signInAvailable === false} accept=".json,application/json" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void importExport(file);
            }} />
            <p>{signInAvailable === false ? "Checking your Chromo session…" : "Import track details, then pair listed entries with your own audio files."}</p>
            <a href="/examples/playlist.json" download>Download an example export</a>
          </div>
          {(isSpotify || (maySignIn && !needsSignIn)) && <div className="studio-actions studio-import-links">
            {!needsSignIn && signIn}
            {isSpotify && <StudioLink to="/spotify-privacy" navigate={navigate} className="studio-account-link">Spotify data and privacy</StudioLink>}
          </div>}
        </div>
        <ul className="studio-services" aria-label="Recognized playlist links">
          {Object.values(services).map((service) => <li key={service}>{service}</li>)}
        </ul>
        <div className="studio-actions">
          {showLinkAction && <StudioLink to="/library?list=demo" navigate={navigate} className="studio-account-link">Load demo playlist</StudioLink>}
          <StudioLink to="/local-audio" navigate={navigate} className="studio-account-link">Play local audio</StudioLink>
        </div>
      </div>
      <ImportGuide />
    </div>
  </main>;
}

function ImportGuide() {
  return <aside className="studio-card studio-guide">
    <h2>Import is read-only</h2>
    <p>Chromo preserves the original track order, including duplicates and unavailable entries.</p>
    <hr />
    <h2>Playback varies by recording</h2>
    <p>Playlist access and playback are separate. Some entries may appear in your library without being playable.</p>
  </aside>;
}

const summaryCheck = localAsset("chromo-import-check.svg");
const summaryUnavailable = localAsset("chromo-import-unavailable.svg");

function SpotifyAttribution({ origin, navigate }: { origin: ImportedLibrary["playlist"]["origin"]; navigate: Navigate }) {
  if (origin?.provider !== "spotify") return null;
  return <aside className="studio-spotify-attribution" aria-label="Source attribution">
    <img src="/marks/spotify-white.png" alt="Spotify" />
    <a href={playlistOriginUrl(origin)}>Open Spotify</a>
    <StudioLink to="/spotify-privacy" navigate={navigate}>Spotify data and privacy</StudioLink>
  </aside>;
}

export function ImportSummary({ navigate, imported, syncMessage, retrySync }: {
  navigate: Navigate; imported: ImportedLibrary | null; syncMessage?: string; retrySync?: () => void;
}) {
  if (!imported) return <main className="studio-page">
    <h1>Import summary unavailable</h1>
    <p>Playlist exports are saved in your Chromo account when signed in, or in this browser as a guest. Connected service imports stay in this tab.</p>
    <StudioLink to="/import" navigate={navigate} className="studio-button">Import playlist</StudioLink>
  </main>;

  const { playlist, completion, warning } = imported;
  const recordings = new Set<string>();
  let unavailable = 0;
  let unsupported = 0;
  let repeats = 0;
  for (const entry of playlist.entries) {
    if (entry.availability === "unavailable") {
      unavailable += 1;
    } else if (entry.availability === "unsupported") {
      unsupported += 1;
    } else {
      const key = `${entry.source}:${entry.id}`;
      if (recordings.has(key)) repeats += 1;
      recordings.add(key);
    }
  }
  const total = playlist.entries.length;
  const service = imported.via === "file" ? " from an export file" : playlist.origin ? ` from ${services[playlist.origin.provider]}` : "";
  const listed = total - unavailable - unsupported;
  const unavailablePosition = unavailable === 1 ? playlist.entries.findIndex((entry) => entry.availability === "unavailable") + 1 : 0;

  return <main className="studio-page studio-summary">
    <h1>{completion === "partial" ? "Partial import" : "Import complete"}</h1>
    <div className="studio-import-grid">
      <article className="studio-card studio-import-summary" aria-labelledby="imported-playlist-title">
        <h2 id="imported-playlist-title">{playlist.title}</h2>
        <p>{total} {total === 1 ? "entry" : "entries"}{service}</p>
        {imported.via === "service" && <SpotifyAttribution origin={playlist.origin} navigate={navigate} />}
        <div className="studio-summary-results">
          <div className="studio-summary-result">
            {summaryCheck && <img src={summaryCheck} width={20} height={20} alt="" />}
            <div>
              <strong>{listed} {listed === 1 ? "track" : "tracks"} listed</strong>
              {repeats > 0 && <small>{repeats} {repeats === 1 ? "duplicate" : "duplicates"} kept in the original order</small>}
              {imported.via === "file" && listed > 0 && <small>{listed} {listed === 1 ? "entry needs" : "entries need"} matching local audio.</small>}
            </div>
          </div>
          <div className="studio-summary-result">
            {summaryUnavailable && <img src={summaryUnavailable} width={20} height={20} alt="" />}
            <div>
              <strong>{unavailable} unavailable {unavailable === 1 ? "recording" : "recordings"}</strong>
              {unavailable > 0 && <small>{unavailablePosition ? `Track ${unavailablePosition} stays in the playlist.` : "Unavailable entries stay in the playlist."}</small>}
              {unsupported > 0 && <small>{unsupported} unsupported {unsupported === 1 ? "entry" : "entries"} kept in the playlist.</small>}
            </div>
          </div>
        </div>
        {warning && <p>{warning}</p>}
        {imported.via === "file" && syncMessage && <div className="studio-actions">
          <p role="status">{syncMessage}</p>
          {syncMessage.includes("waiting to sync") && <button type="button" onClick={retrySync}>Retry playlist sync</button>}
        </div>}
        <StudioLink to="/library" navigate={navigate} className="studio-button demo-primary">Open library</StudioLink>
      </article>
      <ImportGuide />
    </div>
  </main>;
}

export function SpotifyReturn({ navigate, sessionId, getToken, onImport, onRestore }: {
  navigate: Navigate;
  sessionId?: string;
  getToken?: ReadToken;
  onImport: (result: ImportedLibrary, refresh: boolean) => void;
  onRestore: (result: ImportedLibrary) => void;
}) {
  const [callback] = useState(() => new URLSearchParams(window.location.search));
  const [{ storage, previous }] = useState(() => {
    if (!sessionId) return {};
    try {
      const storage = window.sessionStorage;
      return { storage, previous: spotifyRefreshSnapshot(callback, sessionId, storage) };
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      return {};
    }
  });
  const [message, setMessage] = useState("");
  const [reading, setReading] = useState(false);
  const [readingCount, setReadingCount] = useState(0);
  const pending = useRef<AbortController | null>(null);
  const feedback = message || (sessionId && getToken && !storage
    ? "Browser storage is blocked. Allow site storage and start the Spotify import again." : "");
  useEffect(() => {
    if (window.location.search) window.history.replaceState(null, "", "/import/spotify");
    return () => pending.current?.abort();
  }, []);
  useEffect(() => {
    if (previous) onRestore({ ...previous, via: "service" });
  }, [onRestore, previous]);

  async function finish() {
    if (!sessionId || !getToken || !storage || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setReading(true);
    try {
      const { url, spotifyGrant } = consumeSpotifyImport(callback, sessionId, storage);
      const result = await importPlaylistUrl(url, getToken, controller.signal, parsePlaylistLink(url), { spotifyGrant }, setReadingCount);
      if (previous) checkRefreshedPlaylist(result, previous);
      if (!controller.signal.aborted) onImport(result, Boolean(previous));
    } catch (error) {
      if (!controller.signal.aborted) {
        const details = error instanceof Error ? error.message : "Spotify import failed.";
        setMessage(previous ? `${details} Your previous import is still in Library.` : details);
      }
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }

  return <main className="studio-page">
    <h1>{previous ? "Refresh Spotify playlist" : "Spotify playlist import"}</h1>
    <p>Spotify playlist access is required for the selected playlist.</p>
    {getToken && sessionId ? storage && <button type="button" className="demo-primary" disabled={reading || Boolean(message)}
      onClick={() => { void finish(); }}>{reading ? "Reading playlist…" : previous ? "Finish playlist refresh" : "Finish playlist import"}</button>
      : <p>Finishing an import requires the Chromo session that started it.</p>}
    <ImportFeedback message={reading ? `Reading playlist…${entriesRead(readingCount)}` : feedback}
      reading={reading} error={Boolean(feedback)} />
    <p>{previous && storage ? <button type="button" onClick={() => {
      discardSpotifyImport(storage);
      navigate("/library");
    }}>Back to library</button> : <StudioLink to="/import" navigate={navigate} className="studio-button">Back to import</StudioLink>}</p>
  </main>;
}

export function SpotifyPrivacy({ navigate }: { navigate: Navigate }) {
  return <main className="studio-page">
    <h1>Spotify data and privacy</h1>
    <p>Chromo reads the name and track details of the Spotify playlist or public album you select. Playlist imports request read-only playlist permissions. Public album imports use Spotify’s public catalog without requesting private playlist access.</p>
    <p>Spotify returns authorization to the same Chromo tab. Chromo exchanges the authorization code on its server. For a long playlist, the server can reuse the encrypted access token for up to 10 minutes while reading the remaining tracks. Chromo clears it when the import finishes. An unused authorization expires and its encrypted record is cleared when Chromo next stores a continuation.</p>
    <p>The playlist normally stays in memory until you clear the import or close or reload the tab. During a refresh, Chromo holds the previous metadata in the same tab’s temporary storage so you can recover it if authorization fails.</p>
    <p>Clear an imported playlist from Library. To revoke permission for future imports, remove Chromo from <a className="studio-account-link" href="https://www.spotify.com/account/apps/">your Spotify Apps page</a>.</p>
    <StudioLink to="/import" navigate={navigate} className="studio-button">Back to import</StudioLink>
  </main>;
}

function LibraryLyricStatus({ track, options = {}, preferences }: {
  track: PlaybackTrack;
  options?: SourceOptions;
  preferences: Preferences;
}) {
  const { automatic, pinned, bundledPinDisabled } = resolvePlaybackSources(track, options, preferences);
  const source = pinned ?? automatic;
  const label = source ? tierLabels[lyricsTier(source.lyrics)] : track.kind === "demo" ? tierLabels.none : "No local lyrics";
  const disabled = bundledPinDisabled || preferences.disabledLyricProviders.some((provider) => options.pin?.startsWith(`${provider}-`));
  const pinLabel = pinned ? "Pinned" : disabled ? "Pinned source disabled" : "Pinned source unavailable";
  return <>
    <small className={source ? "studio-lyric-match" : undefined}>{label}</small>
    {options.pin && <small>{pinLabel}</small>}
  </>;
}

export function PlaylistLibrary({
  navigate, imported, clearImport, localPlayback, attachmentPath, getToken, sessionId, onRefresh,
  preferences = defaultPreferences, youtubePath, songOptions = {}, localRecordings, removeLocalRecording,
  collections, selectedCollection, storageError, syncMessage, retrySync,
}: {
  navigate: Navigate;
  imported: ImportedLibrary | null;
  clearImport: () => void;
  collections?: { key: string; title: string; count: number }[];
  selectedCollection?: string;
  storageError?: boolean;
  syncMessage?: string;
  retrySync?: () => void;
  localPlayback?: Readonly<Record<number, LocalTrack>>;
  localRecordings: readonly LocalTrack[];
  removeLocalRecording: (id: string) => void;
  preferences?: Preferences;
  youtubePath?: (index: number) => string;
  songOptions?: Readonly<Record<string, SourceOptions>>;
  attachmentPath?: (position: number) => string;
  getToken?: ReadToken;
  sessionId?: string;
  onRefresh?: (result: ImportedLibrary) => void;
}) {
  const playlist = imported?.playlist;
  const heading = useRef<HTMLHeadingElement>(null);
  const [trackPage, setTrackPage] = useState(0);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("playlist");
  const [refreshMessage, setRefreshMessage] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [readingCount, setReadingCount] = useState(0);
  const [appleMusic, setAppleMusic] = useState<MusicKitInstance>();
  const [requestYoutubeCode, setRequestYoutubeCode] = useState<RequestYoutubeCode>();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted || !pending.current) return;
      pending.current.abort();
      pending.current = null;
      setRefreshing(false);
    };
    window.addEventListener("pageshow", resume);
    return () => {
      window.removeEventListener("pageshow", resume);
      pending.current?.abort();
    };
  }, []);
  const refreshOrigin = imported?.via === "service" ? playlist?.origin : undefined;
  const isSpotify = playlist?.origin?.provider === "spotify";
  const isAppleLibrary = refreshOrigin?.provider === "apple" && refreshOrigin.id.startsWith("p.");
  const isYoutubeAuthorized = refreshOrigin?.provider === "youtube" && imported?.youtubeAuthorized;
  const paginate = imported?.via === "service";
  const pageSize = 20;
  const from = paginate ? trackPage * pageSize : 0;
  const filter = search.trim().toLocaleLowerCase();
  const ordered = useMemo(() => {
    if (!playlist) return;
    const rows = playlist.entries.map((item, row) => ({ item, row }));
    const matches = filter ? rows.filter(({ item }) =>
      [item.title, item.artist, item.album].some((name) => name?.toLocaleLowerCase().includes(filter))) : rows;
    if (sort === "title") matches.sort((a, b) => a.item.title.localeCompare(b.item.title));
    if (sort === "artist") matches.sort((a, b) => (a.item.artist ?? "").localeCompare(b.item.artist ?? ""));
    return matches;
  }, [playlist, filter, sort]);
  const displayed = paginate ? ordered?.slice(from, from + pageSize) : ordered;
  const unavailable = useMemo(() => playlist
    ? playlist.entries.filter((item) => item.availability === "unavailable").length
    : demoPlaylist.filter((item) => item.kind === "unavailable").length, [playlist]);
  const unsupported = useMemo(() => playlist?.entries.filter((item) => item.availability === "unsupported").length ?? 0, [playlist]);
  const total = playlist?.entries.length ?? demoPlaylist.length;
  const firstLocal = Object.values(localPlayback ?? {})[0];

  async function refresh() {
    if (!refreshOrigin || !imported || !getToken || !onRefresh || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setRefreshing(true);
    setReadingCount(0);
    setRefreshMessage("");
    let openingSpotify = false;
    try {
      const url = playlistOriginUrl(refreshOrigin);
      const link = parsePlaylistLink(url);
      if (link.provider === "spotify") {
        if (!sessionId) throw new Error("Sign in to Chromo to authorize Spotify.");
        await authorizeSpotify(link, sessionId, getToken, controller.signal, { playlist: imported.playlist, completion: imported.completion });
        openingSpotify = true;
        return;
      }
      let musicUserToken: string | undefined;
      let youtubeCode: string | undefined;
      if (link.provider === "youtube" && isYoutubeAuthorized) {
        if (!requestYoutubeCode) {
          setRefreshMessage(consentMessages["preparing-youtube"]);
          const prepared = await prepareYoutubeLibrary(link, getToken, controller.signal);
          controller.signal.throwIfAborted();
          setRequestYoutubeCode(() => prepared);
          setRefreshMessage("Continue to Google to authorize this YouTube refresh.");
          return;
        }
        setRefreshMessage(consentMessages["authorizing-youtube"]);
        youtubeCode = await requestYoutubeCode(controller.signal);
      }
      if (link.provider === "apple" && link.collection === "library") {
        if (!appleMusic) {
          setRefreshMessage("Preparing Apple Music…");
          const music = await prepareAppleLibrary(link, getToken, controller.signal);
          controller.signal.throwIfAborted();
          setAppleMusic(music);
          setRefreshMessage("Continue to Apple Music to authorize this refresh.");
          return;
        }
        setRefreshMessage("Waiting for Apple Music authorization…");
        musicUserToken = await authorizeAppleMusic(appleMusic, controller.signal);
      }
      setRefreshMessage("");
      const result = await importPlaylistUrl(url, getToken, controller.signal, link, { musicUserToken, youtubeCode }, setReadingCount);
      controller.signal.throwIfAborted();
      checkRefreshedPlaylist(result, imported);
      onRefresh(youtubeCode ? { ...result, youtubeAuthorized: true } : result);
      setTrackPage(0);
      setRefreshMessage("Playlist refreshed.");
    } catch (error) {
      if (!controller.signal.aborted) {
        const details = error instanceof Error ? error.message : "Playlist refresh failed.";
        setRefreshMessage(`${details} Your previous import is still in Library.`);
      }
    } finally {
      if (!controller.signal.aborted && !openingSpotify) {
        pending.current = null;
        setRefreshing(false);
      }
    }
  }

  return <main className="studio-page studio-library">
    {Boolean(collections?.length) && <nav aria-label="Your playlists" className="studio-collections">
      <StudioLink to="/library?list=demo" navigate={navigate} aria-current={selectedCollection === "demo" ? "page" : undefined}>Demo</StudioLink>
      {collections?.map(({ key, title, count }) => <StudioLink key={key} to={`/library?list=${key}`} navigate={navigate}
        aria-current={selectedCollection === key ? "page" : undefined}><span>{title}</span><small>{count} tracks</small></StudioLink>)}
    </nav>}
    {syncMessage && <div className="studio-actions"><p role="status">{syncMessage}</p>{(syncMessage.includes("waiting to sync") || syncMessage.includes("could not be loaded")) && <button type="button" onClick={retrySync}>Retry playlist sync</button>}</div>}
    {storageError && <p role="status">Browser storage is unavailable. Newly saved playlists will stay in this tab.</p>}

    <header className="studio-library-heading" data-demo={!playlist || undefined}>
      {!playlist && <Cover theme="blue-hour" />}
      <div><h1 ref={heading} tabIndex={-1}>{playlist?.title ?? "Blue Hour Selects"}</h1><p>{total} entries, {unavailable} unavailable{unsupported > 0 && `, ${unsupported} unsupported`}</p>
        {playlist?.origin && <p>{services[playlist.origin.provider]}
          {playlist.origin.provider === "apple" && ` · ${playlist.origin.storefront.toUpperCase()} storefront`}

        </p>}
      </div>
    </header>
    <SpotifyAttribution origin={playlist?.origin} navigate={navigate} />
    <div className="studio-actions studio-library-actions" data-demo={!playlist || undefined}>
      {firstLocal && <StudioLink to={playerPath(firstLocal.id)} navigate={navigate} className="studio-button demo-primary">Play available</StudioLink>}
      <StudioLink to="/player" navigate={navigate} className={firstLocal ? "studio-button" : "studio-button demo-primary"}>{playlist ? "Try demo" : "Open player"}</StudioLink>
      {refreshOrigin && getToken && onRefresh && <button type="button" aria-disabled={refreshing || undefined}
        onClick={() => { void refresh(); }}>
        {isSpotify ? "Reauthorize Spotify" : isAppleLibrary && appleMusic ? "Authorize Apple Music"
          : isYoutubeAuthorized && requestYoutubeCode ? "Authorize YouTube" : "Refresh"}
      </button>}
      <StudioLink to="/import" navigate={navigate} className="studio-button">Import playlist</StudioLink>
      {playlist && <button type="button" onClick={() => { pending.current?.abort(); clearImport(); }}>Clear imported playlist</button>}
    </div>
    <p className="studio-library-status" role="status">
      {refreshMessage || (refreshing ? `Refreshing playlist…${entriesRead(readingCount)}` : "")}
    </p>
    {imported?.completion === "partial" && <p role="status">Partial import. {total} {total === 1 ? "entry" : "entries"} retrieved. {imported.warning}</p>}
    {localRecordings.length > 0 && <section className="studio-local-recordings" aria-labelledby="local-recordings-heading">
      <header className="studio-actions">
        <h2 id="local-recordings-heading">Local recordings</h2>
        <StudioLink to="/local-audio" navigate={navigate} className="studio-button">Add local audio</StudioLink>
      </header>
      {/* biome-ignore lint/a11y/noRedundantRoles: Safari can omit the list role when CSS hides its markers. */}
      <ul className="studio-playlist" role="list">
        {localRecordings.map((recording) => <li key={recording.id} className="studio-playlist-row">
          <div>
            <StudioLink to={playerPath(recording.id)} navigate={navigate}><strong>{recording.title}</strong></StudioLink>
            {(recording.artist || recording.album) && <small>{[recording.artist, recording.album].filter(Boolean).join(" · ")}</small>}
            <LibraryLyricStatus track={recording} options={songOptions[recording.id]} preferences={preferences} />
          </div>
          <button type="button" aria-label={`Remove ${recording.title} from this tab`} onClick={() => {
            removeLocalRecording(recording.id);
            heading.current?.focus();
          }}>Remove</button>
        </li>)}
      </ul>
    </section>}
    {playlist && <p>{attachmentPath ? "Pair listed entries with local audio files you have permission to use."
      : playlist.origin?.provider === "spotify" ? "Spotify imports bring track details into Chromo. Use Open on Spotify to listen."
      : "Imported metadata. Playback depends on separate recording access."}</p>}
    {playlist && <div className="studio-actions studio-library-filters">
      <label>Search tracks <input type="search" value={search} onChange={(event) => { setSearch(event.currentTarget.value); setTrackPage(0); }} /></label>
      <label>Sort <select value={sort} onChange={(event) => { setSort(event.currentTarget.value); setTrackPage(0); }}>
        <option value="playlist">Playlist order</option><option value="title">Title</option><option value="artist">Artist</option>
      </select></label>
    </div>}
    {filter && !displayed?.length && <p role="status">No matching tracks.</p>}
    {!playlist && <div className="studio-playlist-headings" aria-hidden="true"><span>Track</span><span>Timing</span></div>}
    {/* biome-ignore lint/a11y/noRedundantRoles: Safari can omit the list role when CSS hides its markers. */}
    <ol className="studio-playlist" role="list" data-demo={!playlist || undefined}>
      {displayed ? displayed.map(({ item, row }) => {
        const local = localPlayback?.[row];
        const youtube = imported?.via === "service" && item.source === "youtube" ? item.youtubeVideo : undefined;
        const sourceUrl = imported?.via === "service" ? playlistEntryUrl(item, playlist?.origin) : undefined;
        const sourceAction = `Open on ${item.source === "youtube" ? "YouTube" : services[item.source]}`;
        return (
          // The ordered export has no entry IDs and is immutable. Duplicates have independent positions.
          <li key={row} className="studio-playlist-row">
            <span>{String(row + 1).padStart(2, "0")}</span>
            <span>
              <strong>{item.title}</strong>{item.explicit && <small>Explicit</small>}
              <small>
                {item.artist ? `${item.artist} · ` : ""}{item.channel ? `Channel: ${item.channel} · ` : ""}
                {services[item.source]}{item.durationMs && ` · ${formatTime(item.durationMs / 1000)}`}
              </small>
              {youtube?.broadcast && <small>{youtube.broadcast === "live" ? "Live broadcast" : "Upcoming broadcast"}</small>}
              {youtube && <small>{youtube.embedAllowed === undefined ? "Embedding status unknown"
                : youtube.embedAllowed ? "Embedding allowed" : "Embedding disabled"}</small>}
              {local && <LibraryLyricStatus track={local} options={songOptions[local.id]} preferences={preferences} />}
              {attachmentPath && item.availability === "listed" && !local && <small>Needs matching audio</small>}
            </span>
            {attachmentPath && item.availability === "listed" ? <div className="studio-playlist-local">
              {local && <StudioLink to={playerPath(local.id)} navigate={navigate} aria-label={`Play local audio for ${item.title}, entry ${row + 1}`}>Play local audio</StudioLink>}
              <StudioLink to={attachmentPath(row)} navigate={navigate} aria-label={`${local ? "Change" : "Use"} local audio for ${item.title}, entry ${row + 1}`}>
                {local ? "Change audio" : "Use local audio"}
              </StudioLink>
            </div> : sourceUrl ? <div className="studio-playlist-local studio-playlist-source-link">
              {youtubePath && youtubePlaybackFor(imported, row) &&
                <StudioLink to={youtubePath(row)} navigate={navigate} className="studio-button"
                  aria-label={`Play ${item.title}, entry ${row + 1}`}>Play</StudioLink>}
              <a href={sourceUrl} target="_blank" rel="noreferrer"
                aria-label={`${sourceAction}. ${item.title} (opens in a new tab)`}>{sourceAction} <span aria-hidden="true">↗</span></a>
            </div> : <small>{item.availability === "listed" ? "Metadata only"
              : item.availability === "unsupported" ? "Unsupported media" : "Unavailable"}</small>}
          </li>
        );
      }) : demoPlaylist.map(({ kind, track }, position) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Demo entries are fixed and may repeat the same recording.
        <li key={`${track.id}-${position}`} className="studio-playlist-row" data-available={kind === "available"} data-theme={track.theme}>
          <span>{String(position + 1).padStart(2, "0")}</span>
          <Cover theme={track.theme} />
          {kind === "available"
            ? <StudioLink to={playerPath(track.id)} navigate={navigate}><strong>{track.title}</strong><small>{albumLabels[track.theme]}</small></StudioLink>
            : <span><strong>{track.title}</strong><small>Archive version</small></span>}
          {kind === "available" ? <span className="studio-playlist-lyrics">
            <LibraryLyricStatus track={track} options={songOptions[track.id]} preferences={preferences} />
          </span> : <small className="studio-lyric-unavailable">Unavailable</small>}
          <small className="studio-playlist-duration">{kind === "available" ? formatTime(demoDuration) : "–"}</small>
        </li>
      ))}
    </ol>
    {paginate && (ordered?.length ?? 0) > pageSize && <nav className="studio-actions" aria-label="Playlist pages">
      <button type="button" disabled={!trackPage} onClick={() => setTrackPage((page) => page - 1)}>Previous tracks</button>
      <button type="button" disabled={from + pageSize >= (ordered?.length ?? total)} onClick={() => setTrackPage((page) => page + 1)}>Next tracks</button>
      <span role="status">Tracks {from + 1}–{Math.min(ordered?.length ?? 0, from + pageSize)} of {ordered?.length}</span>
    </nav>}
  </main>;
}
