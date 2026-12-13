import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { savedPlaylist } from "../../shared/playlists";
import type { ReleaseReference } from "../../shared/typography";
import { albumTitle } from "../visualizer/cover-composition";
import { albumFonts, albumFontSample, preloadReadingFaces, recipeFonts } from "../visualizer/album-fonts";
import { ExpandIcon, Mascot, PlayerNavIcon, preloadDemoCover } from "../visualizer/Artwork";
import { albumLabels, demoTracks } from "../visualizer/demo";
import { createEmbeddedMediaReader } from "../visualizer/embedded-media";
import { createArtworkCache, createPublishedArtworkCache, preloadLocalArtwork, useOpenAlbumArtwork, usePublishedArtwork, useRemoteArtworkPalette } from "../visualizer/local-artwork";
import { usePlayerFullscreen } from "../visualizer/fullscreen";
import { needsReadingFont } from "../visualizer/lyric-layout";
import { resolvePlaybackSources } from "../visualizer/playback-sources";
import type { LocalTrack, PlaybackTrack } from "../visualizer/playback";
import { Player } from "../visualizer/Player";
import { useLyricAccess } from "../visualizer/remote-lyrics";
import type { SongOptions } from "../visualizer/source-options";
import { useTypographyProfile, withReviewedTypography } from "../visualizer/typography";
import { createUnisonCache } from "../visualizer/unison-cache";
import { LocalAudio } from "./LocalAudio";
import { StudioLink } from "./navigation";
import { useStudioPreferences } from "./preferences";
import { YouTubePlayer, youtubePlaybackFor } from "./YouTubePlayer";
import { Settings } from "./Settings";
import { reviewedAlbumPresentation } from "./reviewed-album-presentation";
import { changeAccountPlaylist, type PlaylistChange, readAccountPlaylists } from "./saved-playlists";
import { useSongOptions } from "./song-options";
import { type ImportedLibrary, ImportPlaylist, ImportSummary, PlaylistLibrary, SpotifyPrivacy, SpotifyReturn, StudioHome } from "./StudioViews";
import "./studio.css";
import "../visualizer/listening-theme.css";
import "../visualizer/listening-stage.css";

const initialOptions: SongOptions = {};
const currentPath = () => window.location.pathname + window.location.search;
const playerRoute = (assetId: string) => `/player?track=${encodeURIComponent(assetId)}`;
const pageTitles: Record<string, string> = {
  "/import": "Import playlist",
  "/import/spotify": "Spotify playlist authorization",
  "/import/summary": "Playlist import summary",
  "/library": "Library",
  "/local-audio": "Local audio",
  "/settings": "Settings",
  "/spotify-privacy": "Spotify data and privacy",
};
type ActiveLibrary = ImportedLibrary & { key: string; files: Record<number, LocalTrack> };
const collectionsStorageKey = "chromo-saved-export:";
const recentKey = "chromo-recent-demo";

function loadRecentDemo(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id) => demoTracks.some((item) => item.id === id)).slice(0, 5) : [];
  } catch { return []; }
}

function browserCollections() {
  const result: ActiveLibrary[] = [];
  try {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith(collectionsStorageKey)) continue;
      try {
        const item = savedPlaylist.parse(JSON.parse(localStorage.getItem(key) ?? "null"));
        result.push({ ...item, via: "file", completion: "complete", files: {} });
      } catch { /* One invalid collection must not hide the others. */ }
    }
  } catch { /* The browser can block access to storage. */ }
  return result;
}

function localRecordingChoice({ id, title, artist, album, file }: LocalTrack, location: string) {
  return { id, title, detail: [location, artist, album, file.name].filter(Boolean).join(" · ") };
}

function useYouTubePresentation(retainArtwork: ReturnType<typeof createPublishedArtworkCache>, reference: ReleaseReference | undefined) {
  const profile = useTypographyProfile(reference);
  const artwork = usePublishedArtwork(retainArtwork, profile?.cover?.hash);
  return { profile, artwork };
}

function ListeningClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(interval);
  }, []);
  return <time className="stage-clock" dateTime={now.toISOString()}>
    {now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
  </time>;
}

export function StudioShell({ getToken, signInAvailable, sessionId, accountId }: {
  getToken?: () => Promise<string | null>; signInAvailable?: boolean; sessionId?: string; accountId?: string;
}) {
  const [route, setRoute] = useState(currentPath);
  const [recentDemo, setRecentDemo] = useState(loadRecentDemo);
  const [playingRoute, setPlayingRoute] = useState(() => currentPath().split("?")[0] === "/player" ? currentPath() : undefined);
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const [playbackSnapshot, setPlaybackSnapshot] = useState<ActiveLibrary>();
  const listening = route.split("?")[0] === "/player";
  const playbackRoute = listening ? route : playingRoute;
  const playbackParameters = new URLSearchParams(playbackRoute?.split("?", 2)[1]);
  const [libraries, setLibraries] = useState(() => getToken ? [] : browserCollections());
  const deletedCollections = useRef(new Set<string>());
  const pendingSync = useRef(new Map<string, PlaylistChange>());
  const syncing = useRef(false);
  const syncLifetime = useRef<AbortController>(null);
  useEffect(() => {
    const controller = new AbortController();
    syncLifetime.current = controller;
    return () => controller.abort();
  }, []);
  const [syncMessage, setSyncMessage] = useState("");
  const [loadCollections, setLoadCollections] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry requests a fresh account read.
  useEffect(() => {
    if (!getToken) return;
    const controller = new AbortController();
    readAccountPlaylists(getToken, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])).then((items) => {
      if (controller.signal.aborted) return;
      setLibraries((current) => [...current, ...items.filter(({ key }) =>
        !deletedCollections.current.has(key) && !current.some((library) => library.key === key))
        .map((item): ActiveLibrary => ({ ...item, files: {}, via: "file", completion: "complete" }))]);
    }).catch(() => {
      if (!controller.signal.aborted) setSyncMessage("Your account playlists could not be loaded.");
    });
    return () => controller.abort();
  }, [getToken, loadCollections]);

  const flushPlaylistChanges = useCallback(async () => {
    const lifetime = syncLifetime.current;
    if (!getToken || !lifetime || lifetime.signal.aborted || syncing.current) return;
    syncing.current = true;
    setSyncMessage("Saving playlist changes…");
    try {
      for (const [key, change] of pendingSync.current) {
        await changeAccountPlaylist(getToken, change, lifetime.signal);
        if (pendingSync.current.get(key) === change) pendingSync.current.delete(key);
      }
    } catch {
      if (!lifetime.signal.aborted) setSyncMessage("Playlist changes are waiting to sync. Retry before closing this tab.");
      return;
    } finally {
      syncing.current = false;
    }
    if (pendingSync.current.size) void flushPlaylistChanges();
    else setSyncMessage("Playlist changes saved to your Chromo account.");
  }, [getToken]);
  const [youtubeLyricsLibrary, setYoutubeLyricsLibrary] = useState<string>();
  const [shuffled, setShuffled] = useState<{ key: string; rows: number[] }>();
  const [youtubePositions] = useState(() => new Map<string, number>());
  const [localPositions] = useState(() => new Map<string, number>());
  const [libraryStorageError, setLibraryStorageError] = useState(false);
  useEffect(() => {
    if (getToken) return;
    function refreshCollections(event: StorageEvent) {
      if (event.key === null) {
        setLibraries((current) => current.filter(({ via }) => via === "service"));
        return;
      }
      if (!event.key.startsWith(collectionsStorageKey)) return;
      const removedKey = event.key.slice(collectionsStorageKey.length);
      if (event.newValue === null) {
        setLibraries((current) => current.filter(({ key }) => key !== removedKey));
        return;
      }
      try {
        const item = savedPlaylist.parse(JSON.parse(event.newValue));
        if (item.key !== removedKey) return;
        setLibraries((current) => [{ ...item, via: "file", completion: "complete",
          files: current.find(({ key }) => key === item.key)?.files ?? {} }, ...current.filter(({ key }) => key !== item.key)]);
      } catch { /* Ignore another tab's invalid playlist rather than dropping the loaded collection. */ }
    }
    window.addEventListener("storage", refreshCollections);
    return () => window.removeEventListener("storage", refreshCollections);
  }, [getToken]);

  function retryPlaylistSync() {
    void flushPlaylistChanges();
    setLoadCollections((count) => count + 1);
  }
  const restorePlaylist = useCallback((imported: ImportedLibrary) => {
    const key = crypto.randomUUID();
    if (imported.via === "file") {
      const saved = { key, playlist: imported.playlist };
      if (getToken) {
        pendingSync.current.set(key, saved);
        void flushPlaylistChanges();
      } else {
        try {
          localStorage.setItem(collectionsStorageKey + key, JSON.stringify(saved));
          setLibraryStorageError(false);
        } catch {
          setLibraryStorageError(true);
        }
      }
    }
    setLibraries((current) => {
      const origin = imported.playlist.origin;
      const matching = origin && imported.via === "service" && current.find((entry) => entry.via === "service" &&
        JSON.stringify(entry.playlist.origin) === JSON.stringify(origin));
      if (matching) return [{ ...matching, ...imported }, ...current.filter((entry) => entry !== matching)];
      return [{ ...imported, key, files: {} }, ...current];
    });
  }, [getToken, flushPlaylistChanges]);
  function setLibrary(update: (current: ActiveLibrary) => ActiveLibrary | null, key: string) {
    setLibraries((current) => current.flatMap((entry) => {
      if (entry.key !== key) return [entry];
      const updated = update(entry);
      return updated ? [updated] : [];
    }));
  }
  const [localRecordings, setLocalRecordings] = useState<LocalTrack[]>([]);
  const [embeddedMediaReader] = useState(createEmbeddedMediaReader);
  const [lyricCache] = useState(createUnisonCache);
  const settings = useStudioPreferences(getToken);
  const preferences = settings.draft;
  const songs = useSongOptions(accountId, getToken);
  const page = useRef<HTMLDivElement>(null);
  const routeFocus = useRef<"page" | "track" | null>(null);
  const [artworks] = useState(createArtworkCache);
  const [retainPublishedArtwork] = useState(createPublishedArtworkCache);
  const [pathname = "/", query] = route.split("?", 2);
  const parameters = new URLSearchParams(query);
  const selectedLibrary = libraries.find(({ key }) => key === parameters.get("list")) ?? libraries[0] ?? null;
  const playbackListKey = playbackParameters.get("list");
  const playbackLibrary = playbackSnapshot?.key === playbackListKey ? playbackSnapshot
    : libraries.find(({ key }) => key === playbackListKey) ?? null;
  const trackId = playbackParameters.get("track");
  const youtubeRoute = playbackParameters.has("youtube");
  const youtubeRowParam = playbackParameters.get("youtube") ?? "";
  const youtubeRow = /^(?:0|[1-9][0-9]{0,3})$/.test(youtubeRowParam) ? Number(youtubeRowParam) : -1;
  const youtubePath = (index: number, key = playbackLibrary?.key) => `/player?youtube=${index}&list=${key}`;
  const youtubePlayback = playbackRoute && youtubeRoute && playbackLibrary && playbackParameters.get("list") === playbackLibrary.key
    ? youtubePlaybackFor(playbackLibrary, youtubeRow) : undefined;
  const playableRows = useMemo(() => playbackLibrary?.playlist.entries.flatMap((_, row) =>
    youtubePlaybackFor(playbackLibrary, row) ? [row] : []) ?? [], [playbackLibrary]);
  const shuffledRows = shuffled?.key === playbackLibrary?.key ? shuffled?.rows : undefined;
  const queue = shuffledRows?.includes(youtubeRow) ? shuffledRows : playableRows;
  const queuePosition = youtubePlayback ? queue.indexOf(youtubeRow) : -1;
  const nextRow = queuePosition >= 0 ? queue[queuePosition + 1] : undefined;
  const previousRow = queuePosition >= 0 ? queue[queuePosition - 1] : undefined;
  const nextYoutube = nextRow === undefined ? undefined : youtubePlaybackFor(playbackLibrary, nextRow);
  function toggleShuffle() {
    if (queue === shuffledRows) {
      setShuffled(undefined);
      return;
    }
    const remaining = playableRows.filter((row) => row !== youtubeRow);
    for (let index = remaining.length - 1; index > 0; index -= 1) {
      const pick = Math.floor(Math.random() * (index + 1));
      const row = remaining[index];
      const other = remaining[pick];
      if (row !== undefined && other !== undefined) [remaining[index], remaining[pick]] = [other, row];
    }
    if (playbackLibrary) setShuffled({ key: playbackLibrary.key, rows: [youtubeRow, ...remaining] });
  }
  const reviewedStyle = useMemo(() => reviewedAlbumPresentation(playbackLibrary), [playbackLibrary]);
  const reviewedPalette = useRemoteArtworkPalette(reviewedStyle?.palette);
  const albumPresentation = useYouTubePresentation(retainPublishedArtwork, youtubePlayback?.albumReference);
  const needsVideoProfile = !youtubePlayback?.albumReference || albumPresentation.profile === null;
  const currentVideoReference = needsVideoProfile ? youtubePlayback?.typographyReference : undefined;
  const nextVideoReference = needsVideoProfile ? nextYoutube?.typographyReference : undefined;
  // Keep the next recording's lookup in the same hook when the queue advances.
  const evenRow = queuePosition % 2 === 0;
  const evenPresentation = useYouTubePresentation(retainPublishedArtwork, evenRow ? currentVideoReference : nextVideoReference);
  const oddPresentation = useYouTubePresentation(retainPublishedArtwork, evenRow ? nextVideoReference : currentVideoReference);
  const presentation = albumPresentation.profile ? albumPresentation : evenRow ? evenPresentation : oddPresentation;
  const artworkPlaylist = playbackLibrary?.via === "service" && !playbackLibrary.youtubeAuthorized &&
    playbackLibrary.playlist.origin?.provider === "youtube" ? playbackLibrary.playlist.origin.id : undefined;
  const openArt = useOpenAlbumArtwork(youtubePlayback?.live ? undefined : youtubePlayback,
    nextYoutube?.live ? undefined : nextYoutube?.publisherAlbumUrl, getToken, artworkPlaylist, playbackRevision);
  const [failedOpenCover, setFailedOpenCover] = useState<typeof openArt>();
  const openCover = openArt?.displayReady && openArt !== failedOpenCover ? openArt : undefined;
  const inferred = useTypographyProfile(openArt?.typography?.reference);
  function profileForOpenArtwork(profile: typeof inferred) {
    if (openArt?.typography && openArt.typography.sha256 === profile?.edition.artworkHash &&
        profile.edition.references.some(({ provider, id }) =>
          provider === openArt.album.reference.provider && id === openArt.album.reference.id)) return profile;
  }
  const openProfile = profileForOpenArtwork(inferred);
  const published = presentation.profile;
  const exactPublished = profileForOpenArtwork(published);
  const playerProfile = useMemo(() => exactPublished ? withReviewedTypography(exactPublished, openProfile)
    : openCover ? openProfile : published, [exactPublished, openProfile, openCover, published]);
  const recognition = openArt?.typography ? openProfile : playerProfile;
  const recognitionStatus = recognition?.recognitionPending ? "pending" : recognition?.modelVersion ? "processed" : undefined;
  const demo = youtubeRoute ? undefined : trackId ? demoTracks.find((sample) => sample.id === trackId) : demoTracks[0];
  const trackLibrary = libraries.find(({ files }) => Object.values(files).some(({ id }) => id === trackId));
  const paired = useMemo(() => Object.values(trackLibrary?.files ?? {}), [trackLibrary?.files]);
  const pairedTrack = paired.find((file) => file.id === trackId);
  const localTrack = localRecordings.find(({ id }) => id === trackId);
  const track = localTrack ?? pairedTrack ?? demo;
  const localQueue = pairedTrack ? paired : localRecordings;
  const localQueuePosition = track && track.kind === "local" ? localQueue.findIndex(({ id }) => id === track.id) : -1;
  const nextLocalTrack = localQueuePosition >= 0 ? localQueue[localQueuePosition + 1] : undefined;
  const playerPage = listening && Boolean(track || youtubePlayback);
  const activePlayer = Boolean(playbackRoute && (track || youtubePlayback));
  const lyricAccess = useLyricAccess(pathname === "/settings" || (activePlayer && track?.kind === "local") ? getToken : undefined);
  const compactNavigation = playerPage || pathname === "/import" || pathname === "/import/summary" || pathname === "/settings";
  const inspecting = Boolean(track) && playerPage && parameters.get("view") === "album-theme";
  const playbackStage = useRef<HTMLDivElement>(null);
  const fullscreen = usePlayerFullscreen(playbackStage);
  useLayoutEffect(() => {
    if (fullscreen.active && (!playerPage || inspecting)) void fullscreen.leave();
  }, [fullscreen.active, fullscreen.leave, inspecting, playerPage]);
  const fullscreenLabel = fullscreen.active ? "Exit fullscreen" : "Enter fullscreen";
  const fullscreenControl = <button className="demo-expand" type="button" ref={fullscreen.active ? fullscreen.exit : fullscreen.entry}
    onClick={(event) => fullscreen.active ? void fullscreen.leave() : void fullscreen.enter(event.currentTarget)}
    aria-label={fullscreenLabel} title={fullscreenLabel}>{fullscreen.active ? "×" : <ExpandIcon />}</button>;

  const fileLibrary = selectedLibrary?.via === "file" ? selectedLibrary : undefined;
  const rowParam = parameters.get("entry") ?? "";
  const row = /^(?:0|[1-9][0-9]{0,3})$/.test(rowParam) ? Number(rowParam) : -1;
  const attachmentKey = parameters.get("export");
  const isAttachmentRoute = parameters.has("export") || parameters.has("entry");
  const attachmentLibrary = libraries.find(({ key, via }) => key === attachmentKey && via === "file");
  const attachment = attachmentLibrary?.playlist.entries[row];
  const selectedEntry = attachment?.availability === "listed" ? attachment : undefined;
  const choosingLocalAudio = pathname === "/local-audio" && (!isAttachmentRoute || Boolean(selectedEntry));
  const pageTitle = pathname === "/player"
    ? playerPage ? (inspecting ? "Album theme" : "Now playing") : "Recording unavailable"
    : pageTitles[pathname] ?? "Studio";

  const activeDemo = playerPage && track?.kind === "demo" ? track.id : undefined;
  useEffect(() => {
    if (!activeDemo) return;
    setRecentDemo((recent) => [activeDemo, ...recent.filter((id) => id !== activeDemo)].slice(0, 5));
  }, [activeDemo]);
  useEffect(() => {
    try { localStorage.setItem(recentKey, JSON.stringify(recentDemo)); } catch { /* The page works without storage. */ }
  }, [recentDemo]);
  const latestDemo = demoTracks.find((item) => item.id === recentDemo[0]);
  const nowPlaying = playbackRoute && activePlayer && (youtubePlayback?.title ?? track?.title);
  const resume = nowPlaying && playbackRoute ? { path: playbackRoute.split("&view=album-theme")[0] ?? playbackRoute, title: nowPlaying }
    : latestDemo ? { path: playerRoute(latestDemo.id), title: latestDemo.title } : undefined;
  const collections = libraries.map(({ key, playlist }) => ({ key, title: playlist.title, count: playlist.entries.length }));

  useEffect(() => { document.title = `${pageTitle} | Chromo`; }, [pageTitle]);
  useEffect(() => embeddedMediaReader.close, [embeddedMediaReader]);
  useEffect(() => {
    if (choosingLocalAudio) embeddedMediaReader.prepare();
  }, [choosingLocalAudio, embeddedMediaReader]);

  function commitRoute(path: string, replace: boolean, focus: "page" | "track", fromLyrics?: string) {
    if (path.split("?")[0] === "/player") {
      const key = new URLSearchParams(path.split("?", 2)[1]).get("list");
      if (key && playbackSnapshot?.key !== key) setPlaybackSnapshot(libraries.find((item) => item.key === key));
      setPlayingRoute(path);
      if (!listening && focus === "track") return;
    }
    if (currentPath() === path) return;
    if (!replace && listening && path.split("?")[0] !== "/player") {
      window.history.replaceState({ ...window.history.state, resumePlayback: true }, "", currentPath());
    }
    if (replace) window.history.replaceState(null, "", path);
    else window.history.pushState(fromLyrics ? { fromLyrics } : null, "", path);
    routeFocus.current = focus;
    setRoute(path);
  }

  function navigate(path: string, replace = false, fromLyrics?: string) {
    if (path.startsWith("/player?youtube=")) {
      const key = new URLSearchParams(path.split("?", 2)[1]).get("list");
      const selected = libraries.find((item) => item.key === key);
      if (selected) {
        setPlaybackSnapshot(selected);
        if (playbackSnapshot && playbackSnapshot !== selected) setShuffled(undefined);
      }
      if (!listening) setPlaybackRevision((previous) => previous + 1);
    }
    commitRoute(path, replace, "page", fromLyrics);
  }

  function navigateTheme(assetId: string, open: boolean) {
    const lyrics = playerRoute(assetId);
    if (open) {
      navigate(`${lyrics}&view=album-theme`, false, currentPath());
    } else if (window.history.state?.fromLyrics === lyrics ||
      (assetId === demoTracks[0].id && window.history.state?.fromLyrics === "/player")) {
      window.history.back();
    } else {
      navigate(lyrics, true);
    }
  }

  function stepTrack(from: PlaybackTrack, amount: number) {
    const previousId = new URLSearchParams(window.location.search).get("track") ?? from.id;
    const ordered = from.kind === "demo" ? demoTracks : localQueue;
    const index = ordered.findIndex(({ id }) => id === previousId);
    const next = ordered[(index + amount + ordered.length) % ordered.length];
    if (next) commitRoute(playerRoute(next.id), true, "track");
  }

  useEffect(() => {
    const update = () => {
      routeFocus.current = "page";
      let path = currentPath();
      if (path.split("?")[0] === "/player") {
        if (window.history.state?.resumePlayback && playingRoute) {
          path = playingRoute;
          window.history.replaceState(null, "", path);
        }
        setPlayingRoute(path);
      }
      setRoute(path);
    };
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, [playingRoute]);

  useEffect(() => {
    const focus = routeFocus.current;
    if (!focus || route !== currentPath()) return;
    routeFocus.current = null;
    const heading = page.current?.querySelector<HTMLElement>(listening ? ".studio-playback h1, .studio-page h1" : ".studio-page h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    if (focus === "page") window.scrollTo(0, 0);
  }, [listening, route]);

  useLayoutEffect(() => {
    artworks.activate(activePlayer && track?.kind === "local" ? track : undefined);
  }, [artworks, activePlayer, track]);

  useEffect(() => {
    if (!activePlayer || !track) return;
    const ordered = track.kind === "demo" ? demoTracks : localQueue;
    const index = ordered.findIndex(({ id }) => id === track.id);
    const following = [...ordered.slice(index + 1), ...ordered.slice(0, index)];
    const theme = songs.options[track.id]?.theme;
    const controller = new AbortController();
    const { signal } = controller;
    async function prepareUpcoming(current: PlaybackTrack) {
      const title = current.kind === "local" ? albumTitle(current.album) : "";
      for (const next of following) {
        if (current.kind === "demo" && next.kind === "demo" &&
          songs.options[next.id]?.theme === theme && next.theme === current.theme) continue;
        if (current.kind === "local" && next.kind === "local" && title && title === albumTitle(next.album) &&
          songs.options[next.id]?.theme === theme) {
          const activeCover = artworks.get(current);
          const nextFile = next.artwork ?? next.embeddedMedia?.cover ?? artworks.get(next)?.file;
          if (activeCover && nextFile) {
            await Promise.all([activeCover.coverReady, artworks.prepare(next, nextFile).coverReady]);
            signal.throwIfAborted();
            if (artworks.equivalent(current, next)) continue;
          }
        }

        const options = songs.options[next.id] ?? initialOptions;
        const { automatic, pinned } = resolvePlaybackSources(next, options, preferences);
        const lyrics = (pinned ?? automatic)?.lyrics ?? { kind: "none" };
        const reading = preferences.preferReadingFont || needsReadingFont(lyrics, next.title);
        const sample = albumFontSample(next.title, reading ? { kind: "none" } : lyrics);
        if (reading) void preloadReadingFaces(next.title, lyrics).catch(() => {});
        if (next.kind === "demo") {
          void preloadDemoCover(next.theme);
          await document.fonts.load(albumFonts[recipeFonts[options.theme ?? next.theme]].face, sample);
        } else {
          await preloadLocalArtwork(artworks, next, options.theme, sample, signal);
        }
        return;
      }
    }
    void prepareUpcoming(track).catch(() => {});
    return () => controller.abort();
  }, [artworks, track, activePlayer, localQueue, songs.options, preferences]);

  function discardRecording(recording: LocalTrack) {
    artworks.discard(recording);
    songs.discard(recording.id);
    localPositions.delete(recording.id);
  }

  function storePlaylist(imported: ImportedLibrary, destination = "/import/summary", replace = false) {
    restorePlaylist(imported);
    navigate(destination, replace);
  }

  function openLocalRecording(recording: LocalTrack) {
    if (selectedEntry && attachmentLibrary) {
      const previous = attachmentLibrary.files[row];
      if (previous) discardRecording(previous);
      setLibrary((current) => ({ ...current, files: { ...current.files, [row]: recording } }), attachmentLibrary.key);
    } else {
      setLocalRecordings((current) => [recording, ...current]);
    }
    navigate(playerRoute(recording.id));
  }

  return <div className="chromo-demo" data-listening={activePlayer || undefined} data-browsing={!playerPage || undefined} data-motion={preferences.reducedMotion ? "reduced" : "system"} data-intensity={preferences.themeIntensity}>
    <header className="demo-header studio-header" data-compact-nav={compactNavigation || undefined}>
      {/* biome-ignore lint/a11y/useValidAnchor: This skip link moves to its fragment without adding a history entry to the Studio router. */}
      <a className="studio-skip-link" href="#studio-content" onClick={(event) => {
        if (!page.current || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        page.current.focus();
      }}>Skip to main content</a>
      <div className="studio-brand">
        <StudioLink to="/" navigate={navigate} className="demo-wordmark"><Mascot />chromo</StudioLink>
        {playerPage && <span className="stage-playing-from">
          <small>Playing from</small><strong dir="auto">{youtubePlayback ? playbackLibrary?.playlist.title
            : track?.kind === "demo" ? "Chromo demo" : trackLibrary?.playlist.title ?? "Local audio"}</strong>
        </span>}
      </div>
      <nav aria-label="Main">
        <StudioLink to="/" navigate={navigate} aria-current={pathname === "/" ? "page" : undefined}>Studio</StudioLink>
        <StudioLink to="/library" navigate={navigate} aria-current={pathname === "/library" ? "page" : undefined}>
          {compactNavigation && <PlayerNavIcon item="library" />}<span>Library</span>
        </StudioLink>
        <StudioLink to="/settings" navigate={navigate} aria-current={pathname === "/settings" ? "page" : undefined}>
          {compactNavigation && <PlayerNavIcon item="settings" />}<span>Settings</span>
        </StudioLink>
      </nav>
      {playerPage ? <div className="stage-header-end">
        <ListeningClock />
        <StudioLink to="/library" navigate={navigate} aria-label="Close listening view">×</StudioLink>
      </div> : <StudioLink to="/import" navigate={navigate} className="studio-button studio-header-import">Import playlist</StudioLink>}
    </header>
    <div ref={page} id="studio-content" tabIndex={-1}>
      <div ref={playbackStage} hidden={!activePlayer} className="studio-playback" data-mini={!playerPage || undefined}
        data-stage-fullscreen={playerPage && !inspecting && fullscreen.active ? fullscreen.mode : undefined}>
        {!playerPage && activePlayer && <StudioLink to={playbackRoute ?? "/player"} navigate={(path) => commitRoute(path, false, "page")}
          className="studio-return-to-stage" aria-label="Open now playing">Now playing ↗</StudioLink>}
      {youtubePlayback ? <YouTubePlayer
        key={`${playbackLibrary?.key}:${youtubeRow}:${playbackRevision}`} playback={youtubePlayback}
        profile={playerProfile} artwork={openCover ? undefined : presentation.artwork} openArt={openCover}
        miniature={!playerPage} stageSettings={settings} stageFullscreen={fullscreen.active} fullscreenControl={fullscreenControl}
        sourceName={playbackLibrary?.playlist.title}
        queueItems={queue.flatMap((row) => {
          const item = youtubePlaybackFor(playbackLibrary, row);
          return item ? [{ id: `${playbackLibrary?.key}:${row}:${item.id}`, title: item.title, detail: item.artist,
            select: () => commitRoute(youtubePath(row), true, "track") }] : [];
        })}
        onOpenCoverError={openCover ? () => setFailedOpenCover(openCover) : undefined}
        reviewedStyle={reviewedStyle} reviewedPalette={reviewedPalette}
        recognitionStatus={recognitionStatus} getToken={getToken}
        preferences={preferences} sourceSettingsReady={settings.ready}
        positionKey={`${playbackLibrary?.key}:${youtubeRow}:${youtubePlayback.id}`} positions={youtubePositions}
        lyricsEnabled={youtubeLyricsLibrary === playbackLibrary?.key}
        enableQueueLyrics={() => setYoutubeLyricsLibrary(playbackLibrary?.key)}
        previous={previousRow === undefined ? undefined : () => commitRoute(youtubePath(previousRow), true, "track")}
        next={nextRow === undefined ? undefined : () => commitRoute(youtubePath(nextRow), true, "track")}
        shuffle={playableRows.length > 1 ? { enabled: queue === shuffledRows, toggle: toggleShuffle } : undefined}
        onEnded={nextRow !== undefined && nextYoutube ? () => {
          youtubePositions.delete(`${playbackLibrary?.key}:${nextRow}:${nextYoutube.id}`);
          commitRoute(youtubePath(nextRow), true, "track");
        } : undefined}
      /> : activePlayer && track ? <Player track={track} miniature={!playerPage} stageSettings={settings} stageFullscreen={fullscreen.active} fullscreenControl={fullscreenControl} options={songs.options[track.id] ?? initialOptions}
        changeOptions={(update) => songs.change(track.id, update)}
        preferences={preferences} getToken={getToken} lyricAccess={lyricAccess} sourceSettingsReady={settings.ready} cache={lyricCache}
        embeddedMediaReader={embeddedMediaReader} artworks={artworks} localPositions={localPositions}
        openSettings={() => navigate("/settings")}
        recordingChoices={{
          recordings: track.kind === "demo" ? demoTracks.map(({ id, title, theme }) => ({ id, title, detail: albumLabels[theme] })) : [
            ...(trackLibrary ? Object.entries(trackLibrary.files).map(([position, recording]) =>
              localRecordingChoice(recording, `Playlist entry ${Number(position) + 1}`))
              : localRecordings.map((recording, index) => localRecordingChoice(recording, `Local recording ${index + 1}`))),
          ],
          select: (id) => {
            const next = (track.kind === "demo" ? demoTracks : localQueue).find((option) => option.id === id);
            if (next) commitRoute(playerRoute(next.id), false, "page");
          },
          openLibrary: () => navigate("/library"),
        }}
        themeView={{ open: inspecting, navigate: (open) => navigateTheme(track.id, open) }}
        stepTrack={track.kind === "demo" || localQueue.length > 1
          ? (amount) => stepTrack(track, amount) : undefined}
        nextLocal={nextLocalTrack ? {
          id: nextLocalTrack.id,
          open: () => commitRoute(playerRoute(nextLocalTrack.id), true, "track"),
        } : undefined}
      /> : null}
      </div>
      {pathname === "/player" ? playerPage ? null : <main className="studio-page">
        <h1>Recording unavailable</h1>
        <p>{youtubeRoute ? "Open your playlist in the tab where you imported it, or import it again here." : "Local audio stays in the tab where it was opened."}</p>
        {youtubeRoute ? <>
          <StudioLink to="/import" navigate={navigate} className="studio-button">Import playlist again</StudioLink>
          {libraries.length > 0 && <StudioLink to="/library" navigate={navigate} className="studio-button">Open library</StudioLink>}
        </> : <StudioLink to="/local-audio" navigate={navigate} className="studio-button">Choose local audio</StudioLink>}
      </main> : pathname === "/library" ? <PlaylistLibrary key={parameters.get("list") === "demo" ? "demo" : selectedLibrary?.key}
          navigate={navigate} imported={parameters.get("list") === "demo" ? null : selectedLibrary} getToken={getToken} sessionId={sessionId}
          collections={collections}
          selectedCollection={parameters.get("list") === "demo" ? "demo" : selectedLibrary?.key}
          storageError={libraryStorageError}
          syncMessage={syncMessage} retrySync={retryPlaylistSync}
          onRefresh={(result) => {
            if (selectedLibrary) setLibrary((current) => ({ ...current, ...result }), selectedLibrary.key);
          }}
          attachmentPath={fileLibrary && parameters.get("list") !== "demo" ? (position) => `/local-audio?export=${fileLibrary.key}&entry=${position}` : undefined}
          localPlayback={parameters.get("list") === "demo" ? undefined : fileLibrary?.files}
          localRecordings={localRecordings}
          removeLocalRecording={(id) => {
            const recording = localRecordings.find((entry) => entry.id === id);
            if (recording) discardRecording(recording);
            setLocalRecordings((current) => current.filter((entry) => entry.id !== id));
          }}
          preferences={preferences} youtubePath={selectedLibrary ? (index) => youtubePath(index, selectedLibrary.key) : undefined} songOptions={songs.options}
          clearImport={() => {
            if (!selectedLibrary) return;
            if (selectedLibrary.via === "file") {
              if (getToken) {
                deletedCollections.current.add(selectedLibrary.key);
                pendingSync.current.set(selectedLibrary.key, { key: selectedLibrary.key });
                void flushPlaylistChanges();
              } else {
                try { localStorage.removeItem(collectionsStorageKey + selectedLibrary.key); }
                catch { setLibraryStorageError(true); return; }
              }
            }
            for (const recording of Object.values(selectedLibrary.files)) discardRecording(recording);
            setLibrary(() => null, selectedLibrary.key);
            if (playbackListKey === selectedLibrary.key) {
              setPlayingRoute(undefined);
              setPlaybackSnapshot(undefined);
            }
            navigate("/library", true);
          }} />
        : pathname === "/import" ? <ImportPlaylist navigate={navigate} onImport={storePlaylist}
          getToken={getToken} signInAvailable={signInAvailable} sessionId={sessionId} />
          : pathname === "/local-audio" ? isAttachmentRoute && !selectedEntry ? <main className="studio-page">
            <h1>Playlist entry unavailable</h1>
            <p>Open a listed entry from the playlist export in this tab.</p>
            <StudioLink to="/library" navigate={navigate} className="studio-button">Back to library</StudioLink>
          </main> : <LocalAudio key={route} entry={selectedEntry} open={openLocalRecording} embeddedMediaReader={embeddedMediaReader}
            sessionLoading={signInAvailable === false} cancel={selectedEntry ? () => navigate("/library") : undefined} />
          : pathname === "/import/summary" ? <ImportSummary navigate={navigate} imported={libraries[0] ?? null} syncMessage={syncMessage} retrySync={retryPlaylistSync} />
          : pathname === "/import/spotify" ? <SpotifyReturn navigate={navigate} getToken={getToken} sessionId={sessionId}
            onRestore={restorePlaylist} onImport={(imported, refresh) => storePlaylist(imported, refresh ? "/library" : "/import/summary", true)} />
          : pathname === "/spotify-privacy" ? <SpotifyPrivacy navigate={navigate} />
          : pathname === "/settings" ? <Settings controls={settings} signedIn={Boolean(getToken)} sessionLoading={signInAvailable === false}
            hasOverrides={songs.hasOverrides} resetOverrides={songs.reset}
            songSyncFailed={songs.syncFailed} retrySongSync={songs.retrySync} lyricCache={lyricCache} lyricAccess={lyricAccess}
          /> : <StudioHome navigate={navigate} resume={resume} collections={collections} history={recentDemo} />}
    </div>
  </div>;
}
