import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { albumFonts, recipeFonts } from "../visualizer/album-fonts";
import { Mascot, PlayerNavIcon, preloadDemoCover } from "../visualizer/Artwork";
import { albumLabels, type DemoTrack, demoTracks } from "../visualizer/demo";
import { createEmbeddedMediaReader } from "../visualizer/embedded-media";
import type { LocalTrack } from "../visualizer/playback";
import { Player } from "../visualizer/Player";
import { useLyricAccess } from "../visualizer/remote-lyrics";
import type { SongOptions } from "../visualizer/source-options";
import { createUnisonCache } from "../visualizer/unison-cache";
import { LocalAudio } from "./LocalAudio";
import { StudioLink } from "./navigation";
import { useStudioPreferences } from "./preferences";
import { Settings } from "./Settings";
import { useSongOptions } from "./song-options";
import { type ImportedLibrary, ImportPlaylist, ImportSummary, PlaylistLibrary, SpotifyPrivacy, SpotifyReturn, StudioHome } from "./StudioViews";
import "./studio.css";

const initialOptions: SongOptions = {};
const currentPath = () => window.location.pathname + window.location.search;
const instantTheme = "(prefers-reduced-motion: reduce), (prefers-contrast: more), (forced-colors: active)";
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

function adjacentDemo(track: DemoTrack, amount: number) {
  return demoTracks[(demoTracks.indexOf(track) + amount + demoTracks.length) % demoTracks.length] ?? track;
}

function localRecordingChoice({ id, title, artist, album, file }: LocalTrack, location: string) {
  return { id, title, detail: [location, artist, album, file.name].filter(Boolean).join(" · ") };
}

export function StudioShell({ getToken, signInAvailable, sessionId, accountId }: {
  getToken?: () => Promise<string | null>; signInAvailable?: boolean; sessionId?: string; accountId?: string;
}) {
  const [route, setRoute] = useState(currentPath);
  const [library, setLibrary] = useState<ActiveLibrary | null>(null);
  const restorePlaylist = useCallback((imported: ImportedLibrary) => {
    setLibrary({ ...imported, key: crypto.randomUUID(), files: {} });
  }, []);
  const [localRecordings, setLocalRecordings] = useState<LocalTrack[]>([]);
  const [embeddedMediaReader] = useState(createEmbeddedMediaReader);
  const [lyricCache] = useState(createUnisonCache);
  const settings = useStudioPreferences(getToken);
  const preferences = settings.draft;
  const songs = useSongOptions(accountId, getToken);
  const page = useRef<HTMLDivElement>(null);
  const routeFocus = useRef<"page" | "track" | null>(null);
  const albumTransition = useRef<{ transition: ViewTransition; target: DemoTrack } | null>(null);
  const [pathname = "/", query] = route.split("?", 2);
  const parameters = new URLSearchParams(query);
  const trackId = parameters.get("track");
  const demo = trackId ? demoTracks.find((sample) => sample.id === trackId) : demoTracks[0];
  const paired = Object.values(library?.files ?? {});
  const pairedTrack = paired.find((file) => file.id === trackId);
  const track = localRecordings.find(({ id }) => id === trackId) ?? pairedTrack ?? demo;
  const playerPage = pathname === "/player" && Boolean(track);
  const lyricAccess = useLyricAccess(pathname === "/settings" || (playerPage && track?.kind === "local") ? getToken : undefined);
  const compactNavigation = playerPage || pathname === "/import" || pathname === "/import/summary" || pathname === "/settings";
  const inspecting = playerPage && parameters.get("view") === "album-theme";
  const fileLibrary = library?.via === "file" ? library : undefined;
  const rowParam = parameters.get("entry") ?? "";
  const row = /^(?:0|[1-9][0-9]{0,3})$/.test(rowParam) ? Number(rowParam) : -1;
  const attachmentKey = parameters.get("export");
  const isAttachmentRoute = parameters.has("export") || parameters.has("entry");
  const attachment = fileLibrary && attachmentKey === fileLibrary.key ? fileLibrary.playlist.entries[row] : undefined;
  const selectedEntry = attachment?.availability === "listed" ? attachment : undefined;
  const choosingLocalAudio = pathname === "/local-audio" && (!isAttachmentRoute || Boolean(selectedEntry));
  const pageTitle = pathname === "/player"
    ? track ? (inspecting ? "Album theme" : "Now playing") : "Recording unavailable"
    : pageTitles[pathname] ?? "Studio";

  useEffect(() => { document.title = `${pageTitle} | Chromo`; }, [pageTitle]);
  useEffect(() => embeddedMediaReader.close, [embeddedMediaReader]);
  useEffect(() => {
    if (choosingLocalAudio) embeddedMediaReader.prepare();
  }, [choosingLocalAudio, embeddedMediaReader]);

  function commitRoute(path: string, replace: boolean, focus: "page" | "track", fromLyrics?: string) {
    if (currentPath() === path) return;
    if (replace) window.history.replaceState(null, "", path);
    else window.history.pushState(fromLyrics ? { fromLyrics } : null, "", path);
    routeFocus.current = focus;
    setRoute(path);
  }

  function navigate(path: string, replace = false, fromLyrics?: string) {
    albumTransition.current?.transition.skipTransition();
    albumTransition.current = null;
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

  function stepDemoTrack(from: DemoTrack, amount: number) {
    const pending = albumTransition.current;
    const committedId = new URLSearchParams(window.location.search).get("track");
    const committed = demoTracks.find(({ id }) => id === committedId) ?? from;
    const next = adjacentDemo(pending?.target ?? committed, amount);
    const path = `/player?track=${next.id}`;
    pending?.transition.skipTransition();
    albumTransition.current = null;
    const currentTheme = songs.options[from.id]?.theme ?? from.theme;
    const nextTheme = songs.options[next.id]?.theme ?? next.theme;
    if (currentTheme === nextTheme || preferences.reducedMotion || preferences.highContrast ||
      window.matchMedia(instantTheme).matches || !document.startViewTransition) {
      commitRoute(path, true, "track");
      return;
    }
    const transition = document.startViewTransition(() => {
      if (albumTransition.current?.transition === transition) flushSync(() => commitRoute(path, true, "track"));
    });
    albumTransition.current = { transition, target: next };
    void transition.ready.catch(() => {});
    const clear = () => {
      if (albumTransition.current?.transition === transition) albumTransition.current = null;
    };
    void transition.finished.then(clear, clear);
  }

  useEffect(() => {
    const update = () => {
      albumTransition.current?.transition.skipTransition();
      albumTransition.current = null;
      routeFocus.current = "page";
      setRoute(currentPath());
    };
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("popstate", update);
      albumTransition.current?.transition.skipTransition();
      albumTransition.current = null;
    };
  }, []);

  useEffect(() => {
    const focus = routeFocus.current;
    if (!focus || route !== currentPath()) return;
    routeFocus.current = null;
    const heading = page.current?.querySelector<HTMLElement>("h1");
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    if (focus === "page") window.scrollTo(0, 0);
  }, [route]);

  useEffect(() => {
    if (track?.kind !== "demo") return;
    const neighbors = [adjacentDemo(track, -1), adjacentDemo(track, 1)];
    for (const next of neighbors) {
      const theme = songs.options[next.id]?.theme ?? next.theme;
      const font = preferences.preferReadingFont ? '400 60px "Noto Sans"' : albumFonts[recipeFonts[theme]].face;
      void document.fonts.load(font, next.title).catch(() => {});
      preloadDemoCover(next.theme);
    }
  }, [track, songs.options, preferences.preferReadingFont]);

  function storePlaylist(imported: ImportedLibrary, destination = "/import/summary", replace = false) {
    for (const recording of paired) songs.discard(recording.id);
    restorePlaylist(imported);
    navigate(destination, replace);
  }

  function openLocalRecording(recording: LocalTrack) {
    if (selectedEntry && fileLibrary) {
      const previous = fileLibrary.files[row];
      if (previous) songs.discard(previous.id);
      setLibrary({ ...fileLibrary, files: { ...fileLibrary.files, [row]: recording } });
    } else {
      setLocalRecordings((current) => [recording, ...current]);
    }
    navigate(playerRoute(recording.id));
  }

  return <div className="chromo-demo" data-motion={preferences.reducedMotion ? "reduced" : "system"} data-intensity={preferences.themeIntensity}>
    <header className="demo-header studio-header" data-compact-nav={compactNavigation || undefined}>
      {/* biome-ignore lint/a11y/useValidAnchor: This skip link moves to its fragment without adding a history entry to the Studio router. */}
      <a className="studio-skip-link" href="#studio-content" onClick={(event) => {
        if (!page.current || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        page.current.focus();
      }}>Skip to main content</a>
      <StudioLink to="/" navigate={navigate} className="demo-wordmark"><Mascot />chromo</StudioLink>
      <nav aria-label="Main">
        <StudioLink to="/" navigate={navigate} aria-current={pathname === "/" ? "page" : undefined}>Studio</StudioLink>
        <StudioLink to="/library" navigate={navigate} aria-current={pathname === "/library" ? "page" : undefined}>
          {compactNavigation && <PlayerNavIcon item="library" />}<span>Library</span>
        </StudioLink>
        <StudioLink to="/settings" navigate={navigate} aria-current={pathname === "/settings" ? "page" : undefined}>
          {compactNavigation && <PlayerNavIcon item="settings" />}<span>Settings</span>
        </StudioLink>
      </nav>
      <StudioLink to="/import" navigate={navigate} className="studio-button studio-header-import">Import playlist</StudioLink>
    </header>
    <div ref={page} id="studio-content" tabIndex={-1}>
      {pathname === "/player" ? track ? <Player track={track} options={songs.options[track.id] ?? initialOptions}
        changeOptions={(update) => songs.change(track.id, update)}
        preferences={preferences} getToken={getToken} lyricAccess={lyricAccess} sourceSettingsReady={settings.ready} cache={lyricCache}
        embeddedMediaReader={embeddedMediaReader}
        openSettings={() => navigate("/settings")}
        recordingChoices={{
          recordings: track.kind === "demo" ? demoTracks.map(({ id, title, theme }) => ({ id, title, detail: albumLabels[theme] })) : [
            ...Object.entries(fileLibrary?.files ?? {}).map(([position, recording]) => localRecordingChoice(recording, `Playlist entry ${Number(position) + 1}`)),
            ...localRecordings.map((recording, index) => localRecordingChoice(recording, `Local recording ${index + 1}`)),
          ],
          select: (id) => navigate(playerRoute(id)),
          openLibrary: () => navigate("/library"),
        }}
        themeView={{ open: inspecting, navigate: (open) => navigateTheme(track.id, open) }}
        stepTrack={track.kind === "demo" ? (amount) => stepDemoTrack(track, amount)
          : pairedTrack && paired.length > 1 ? (amount) => {
            const committed = new URLSearchParams(window.location.search).get("track");
            const index = paired.findIndex((file) => file.id === committed);
            const next = paired[(index + amount + paired.length) % paired.length];
            if (next) commitRoute(playerRoute(next.id), true, "track");
          } : undefined}
      /> : <main className="studio-page">
        <h1>Recording unavailable</h1>
        <p>Local audio stays in the tab where it was opened.</p>
        <StudioLink to="/local-audio" navigate={navigate} className="studio-button">Choose local audio</StudioLink>
      </main> : pathname === "/library" ? <PlaylistLibrary key={parameters.get("list") === "demo" ? "demo" : library?.key}
          navigate={navigate} imported={parameters.get("list") === "demo" ? null : library} getToken={getToken} sessionId={sessionId}
          onRefresh={(result) => {
            setLibrary((current) => current && current.key === library?.key ? { ...current, ...result } : current);
          }}
          attachmentPath={fileLibrary && parameters.get("list") !== "demo" ? (position) => `/local-audio?export=${fileLibrary.key}&entry=${position}` : undefined}
          localPlayback={parameters.get("list") === "demo" ? undefined : fileLibrary?.files}
          localRecordings={localRecordings}
          removeLocalRecording={(id) => {
            setLocalRecordings((current) => current.filter((recording) => recording.id !== id));
            songs.discard(id);
          }}
          preferences={preferences} songOptions={songs.options}
          clearImport={() => {
            for (const recording of paired) songs.discard(recording.id);
            setLibrary(null);
          }} />
        : pathname === "/import" ? <ImportPlaylist navigate={navigate} onImport={storePlaylist}
          getToken={getToken} signInAvailable={signInAvailable} sessionId={sessionId} />
          : pathname === "/local-audio" ? isAttachmentRoute && !selectedEntry ? <main className="studio-page">
            <h1>Playlist entry unavailable</h1>
            <p>Open a listed entry from the playlist export in this tab.</p>
            <StudioLink to="/library" navigate={navigate} className="studio-button">Back to library</StudioLink>
          </main> : <LocalAudio key={route} entry={selectedEntry} open={openLocalRecording} embeddedMediaReader={embeddedMediaReader}
            sessionLoading={signInAvailable === false} cancel={selectedEntry ? () => navigate("/library") : undefined} />
          : pathname === "/import/summary" ? <ImportSummary navigate={navigate} imported={library} />
          : pathname === "/import/spotify" ? <SpotifyReturn navigate={navigate} getToken={getToken} sessionId={sessionId}
            onRestore={restorePlaylist} onImport={(imported, refresh) => storePlaylist(imported, refresh ? "/library" : "/import/summary", true)} />
          : pathname === "/spotify-privacy" ? <SpotifyPrivacy navigate={navigate} />
          : pathname === "/settings" ? <Settings controls={settings} signedIn={Boolean(getToken)} sessionLoading={signInAvailable === false}
            hasOverrides={songs.hasOverrides} resetOverrides={songs.reset}
            songSyncFailed={songs.syncFailed} retrySongSync={songs.retrySync} lyricCache={lyricCache} lyricAccess={lyricAccess}
          /> : <StudioHome navigate={navigate} />}
    </div>
  </div>;
}
