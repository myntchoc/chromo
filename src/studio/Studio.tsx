import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReleaseReference } from "../../shared/typography";
import { albumTitle } from "../visualizer/cover-composition";
import { albumFonts, albumFontSample, preloadReadingFaces, recipeFonts } from "../visualizer/album-fonts";
import { Mascot, PlayerNavIcon, preloadDemoCover } from "../visualizer/Artwork";
import { albumLabels, demoTracks } from "../visualizer/demo";
import { createEmbeddedMediaReader } from "../visualizer/embedded-media";
import { createArtworkCache, createPublishedArtworkCache, preloadLocalArtwork, useOpenAlbumArtwork, usePublishedArtwork, useRemoteArtworkPalette } from "../visualizer/local-artwork";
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
import { useSongOptions } from "./song-options";
import { type ImportedLibrary, ImportPlaylist, ImportSummary, PlaylistLibrary, SpotifyPrivacy, SpotifyReturn, StudioHome } from "./StudioViews";
import "./studio.css";
import "../visualizer/listening-theme.css";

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

function localRecordingChoice({ id, title, artist, album, file }: LocalTrack, location: string) {
  return { id, title, detail: [location, artist, album, file.name].filter(Boolean).join(" · ") };
}

function useYouTubePresentation(retainArtwork: ReturnType<typeof createPublishedArtworkCache>, reference: ReleaseReference | undefined) {
  const profile = useTypographyProfile(reference);
  const artwork = usePublishedArtwork(retainArtwork, profile?.cover?.hash);
  return { profile, artwork };
}

export function StudioShell({ getToken, signInAvailable, sessionId, accountId }: {
  getToken?: () => Promise<string | null>; signInAvailable?: boolean; sessionId?: string; accountId?: string;
}) {
  const [route, setRoute] = useState(currentPath);
  const [library, setLibrary] = useState<ActiveLibrary | null>(null);
  const [youtubeLyricsLibrary, setYoutubeLyricsLibrary] = useState<string>();
  const [shuffledRows, setShuffledRows] = useState<number[]>();
  const [youtubePositions] = useState(() => new Map<string, number>());
  const [localPositions] = useState(() => new Map<string, number>());
  const restorePlaylist = useCallback((imported: ImportedLibrary) => {
    youtubePositions.clear();
    setShuffledRows(undefined);
    setLibrary({ ...imported, key: crypto.randomUUID(), files: {} });
  }, [youtubePositions]);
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
  const trackId = parameters.get("track");
  const youtubeRoute = parameters.has("youtube");
  const youtubeRowParam = parameters.get("youtube") ?? "";
  const youtubeRow = /^(?:0|[1-9][0-9]{0,3})$/.test(youtubeRowParam) ? Number(youtubeRowParam) : -1;
  const youtubePath = (index: number) => `/player?youtube=${index}&list=${library?.key}`;
  const youtubePlayback = pathname === "/player" && youtubeRoute && library && parameters.get("list") === library.key
    ? youtubePlaybackFor(library, youtubeRow) : undefined;
  const playableRows = useMemo(() => library?.playlist.entries.flatMap((_, row) =>
    youtubePlaybackFor(library, row) ? [row] : []) ?? [], [library]);
  const queue = shuffledRows?.includes(youtubeRow) ? shuffledRows : playableRows;
  const queuePosition = youtubePlayback ? queue.indexOf(youtubeRow) : -1;
  const nextRow = queuePosition >= 0 ? queue[queuePosition + 1] : undefined;
  const previousRow = queuePosition >= 0 ? queue[queuePosition - 1] : undefined;
  const nextYoutube = nextRow === undefined ? undefined : youtubePlaybackFor(library, nextRow);
  function toggleShuffle() {
    if (queue === shuffledRows) {
      setShuffledRows(undefined);
      return;
    }
    const remaining = playableRows.filter((row) => row !== youtubeRow);
    for (let index = remaining.length - 1; index > 0; index -= 1) {
      const pick = Math.floor(Math.random() * (index + 1));
      const row = remaining[index];
      const other = remaining[pick];
      if (row !== undefined && other !== undefined) [remaining[index], remaining[pick]] = [other, row];
    }
    setShuffledRows([youtubeRow, ...remaining]);
  }
  const reviewedStyle = useMemo(() => reviewedAlbumPresentation(library), [library]);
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
  const openArt = useOpenAlbumArtwork(youtubePlayback?.live ? undefined : youtubePlayback,
    nextYoutube?.live ? undefined : nextYoutube?.publisherAlbumUrl, getToken);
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
  const paired = useMemo(() => Object.values(library?.files ?? {}), [library?.files]);
  const pairedTrack = paired.find((file) => file.id === trackId);
  const localTrack = localRecordings.find(({ id }) => id === trackId);
  const pairedEntry = Object.entries(library?.files ?? {}).find(([, file]) => file.id === pairedTrack?.id);
  const nextLocalTrack = pairedEntry ? library?.files[Number(pairedEntry[0]) + 1]
    : localTrack ? localRecordings[localRecordings.indexOf(localTrack) + 1] : undefined;
  const track = localTrack ?? pairedTrack ?? demo;
  const playerPage = pathname === "/player" && Boolean(track || youtubePlayback);
  const lyricAccess = useLyricAccess(pathname === "/settings" || (playerPage && track?.kind === "local") ? getToken : undefined);
  const compactNavigation = playerPage || pathname === "/import" || pathname === "/import/summary" || pathname === "/settings";
  const inspecting = Boolean(track) && playerPage && parameters.get("view") === "album-theme";
  const fileLibrary = library?.via === "file" ? library : undefined;
  const rowParam = parameters.get("entry") ?? "";
  const row = /^(?:0|[1-9][0-9]{0,3})$/.test(rowParam) ? Number(rowParam) : -1;
  const attachmentKey = parameters.get("export");
  const isAttachmentRoute = parameters.has("export") || parameters.has("entry");
  const attachment = fileLibrary && attachmentKey === fileLibrary.key ? fileLibrary.playlist.entries[row] : undefined;
  const selectedEntry = attachment?.availability === "listed" ? attachment : undefined;
  const choosingLocalAudio = pathname === "/local-audio" && (!isAttachmentRoute || Boolean(selectedEntry));
  const pageTitle = pathname === "/player"
    ? playerPage ? (inspecting ? "Album theme" : "Now playing") : "Recording unavailable"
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
    const ordered = from.kind === "demo" ? demoTracks : paired.includes(from) ? paired : localRecordings;
    const index = ordered.findIndex(({ id }) => id === previousId);
    const next = ordered[(index + amount + ordered.length) % ordered.length];
    if (next) commitRoute(playerRoute(next.id), true, "track");
  }

  useEffect(() => {
    const update = () => {
      routeFocus.current = "page";
      setRoute(currentPath());
    };
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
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

  useLayoutEffect(() => {
    artworks.activate(playerPage && track?.kind === "local" ? track : undefined);
  }, [artworks, playerPage, track]);

  useEffect(() => {
    if (!playerPage || !track) return;
    const ordered = track.kind === "demo" ? demoTracks : pairedTrack ? paired : [];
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
  }, [artworks, track, playerPage, pairedTrack, paired, songs.options, preferences]);

  function discardRecording(recording: LocalTrack) {
    artworks.discard(recording);
    songs.discard(recording.id);
    localPositions.delete(recording.id);
  }

  function storePlaylist(imported: ImportedLibrary, destination = "/import/summary", replace = false) {
    for (const recording of paired) discardRecording(recording);
    restorePlaylist(imported);
    navigate(destination, replace);
  }

  function openLocalRecording(recording: LocalTrack) {
    if (selectedEntry && fileLibrary) {
      const previous = fileLibrary.files[row];
      if (previous) discardRecording(previous);
      setLibrary({ ...fileLibrary, files: { ...fileLibrary.files, [row]: recording } });
    } else {
      setLocalRecordings((current) => [recording, ...current]);
    }
    navigate(playerRoute(recording.id));
  }

  return <div className="chromo-demo" data-listening={playerPage || undefined} data-motion={preferences.reducedMotion ? "reduced" : "system"} data-intensity={preferences.themeIntensity}>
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
      {pathname === "/player" ? youtubePlayback ? <YouTubePlayer
        key={`${library?.key}:${youtubeRow}`} playback={youtubePlayback}
        profile={playerProfile} artwork={openCover ? undefined : presentation.artwork} openArt={openCover}
        onOpenCoverError={openCover ? () => setFailedOpenCover(openCover) : undefined}
        reviewedStyle={reviewedStyle} reviewedPalette={reviewedPalette}
        recognitionStatus={recognitionStatus} getToken={getToken}
        preferences={preferences} sourceSettingsReady={settings.ready}
        positionKey={`${library?.key}:${youtubeRow}:${youtubePlayback.id}`} positions={youtubePositions}
        lyricsEnabled={youtubeLyricsLibrary === library?.key}
        enableQueueLyrics={() => setYoutubeLyricsLibrary(library?.key)}
        previous={previousRow === undefined ? undefined : () => navigate(youtubePath(previousRow))}
        next={nextRow === undefined ? undefined : () => navigate(youtubePath(nextRow))}
        shuffle={playableRows.length > 1 ? { enabled: queue === shuffledRows, toggle: toggleShuffle } : undefined}
        onEnded={nextRow !== undefined && nextYoutube ? () => {
          youtubePositions.delete(`${library?.key}:${nextRow}:${nextYoutube.id}`);
          commitRoute(youtubePath(nextRow), true, "track");
        } : undefined}
      /> : track ? <Player track={track} options={songs.options[track.id] ?? initialOptions}
        changeOptions={(update) => songs.change(track.id, update)}
        preferences={preferences} getToken={getToken} lyricAccess={lyricAccess} sourceSettingsReady={settings.ready} cache={lyricCache}
        embeddedMediaReader={embeddedMediaReader} artworks={artworks} localPositions={localPositions}
        openSettings={() => navigate("/settings")}
        recordingChoices={{
          recordings: track.kind === "demo" ? demoTracks.map(({ id, title, theme }) => ({ id, title, detail: albumLabels[theme] })) : [
            ...Object.entries(fileLibrary?.files ?? {}).map(([position, recording]) => localRecordingChoice(recording, `Playlist entry ${Number(position) + 1}`)),
            ...localRecordings.map((recording, index) => localRecordingChoice(recording, `Local recording ${index + 1}`)),
          ],
          select: (id) => {
            const next = (track.kind === "demo" ? demoTracks : [...paired, ...localRecordings]).find((option) => option.id === id);
            if (next) commitRoute(playerRoute(next.id), false, "page");
          },
          openLibrary: () => navigate("/library"),
        }}
        themeView={{ open: inspecting, navigate: (open) => navigateTheme(track.id, open) }}
        stepTrack={track.kind === "demo" || (pairedTrack ? paired.length > 1 : localRecordings.length > 1)
          ? (amount) => stepTrack(track, amount) : undefined}
        nextLocal={nextLocalTrack ? {
          id: nextLocalTrack.id,
          open: () => commitRoute(playerRoute(nextLocalTrack.id), true, "track"),
        } : undefined}
      /> : <main className="studio-page">
        <h1>Recording unavailable</h1>
        <p>{youtubeRoute ? "Open your playlist in the tab where you imported it, or import it again here." : "Local audio stays in the tab where it was opened."}</p>
        {youtubeRoute ? <>
          <StudioLink to="/import" navigate={navigate} className="studio-button">Import playlist again</StudioLink>
          {library && <StudioLink to="/library" navigate={navigate} className="studio-button">Open library</StudioLink>}
        </> : <StudioLink to="/local-audio" navigate={navigate} className="studio-button">Choose local audio</StudioLink>}
      </main> : pathname === "/library" ? <PlaylistLibrary key={parameters.get("list") === "demo" ? "demo" : library?.key}
          navigate={navigate} imported={parameters.get("list") === "demo" ? null : library} getToken={getToken} sessionId={sessionId}
          onRefresh={(result) => {
            setLibrary((current) => current && current.key === library?.key ? { ...current, ...result } : current);
          }}
          attachmentPath={fileLibrary && parameters.get("list") !== "demo" ? (position) => `/local-audio?export=${fileLibrary.key}&entry=${position}` : undefined}
          localPlayback={parameters.get("list") === "demo" ? undefined : fileLibrary?.files}
          localRecordings={localRecordings}
          removeLocalRecording={(id) => {
            const recording = localRecordings.find((entry) => entry.id === id);
            if (recording) discardRecording(recording);
            setLocalRecordings((current) => current.filter((entry) => entry.id !== id));
          }}
          preferences={preferences} youtubePath={youtubePath} songOptions={songs.options}
          clearImport={() => {
            youtubePositions.clear();
            for (const recording of paired) discardRecording(recording);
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
