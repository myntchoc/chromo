import { AlbumBackdrop, StageControlOptions, StageQueue, type StageSettings, useStageChrome, useStageView } from "./ListeningStage";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "@fontsource-variable/dm-sans/wght.css";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/archivo-black/400.css";
import "@fontsource/noto-sans/400.css";
import "@fontsource/noto-sans-arabic/400.css";
import type { Preferences } from "../../shared/contracts";
import { Cover, FullscreenMotif, mascotDesktop, PlaybackMascot } from "./Artwork";
import { AlbumThemeInspector } from "./AlbumThemeInspector";
import { type AlbumFont, albumFonts, recipeFonts, albumFontSample } from "./album-fonts";
import { audioMeter, restingBands } from "./audio-bands";
import { albumLabels, demoAudio, demoDuration } from "./demo";
import { embeddedLyricCandidate } from "./embedded-lyrics";
import { type EmbeddedMediaReader, useEmbeddedMedia } from "./embedded-media";
import { type RecordingChoices, SourcePanel, type SourceView, tierLabels } from "./SourcePanel";
import { type ChangeSourceOptions, type SongOptions, sourceOffset } from "./source-options";
import { usePlayerFullscreen } from "./fullscreen";
import { LyricStage } from "./LyricStage";
import { LyricTranscript } from "./LyricTranscript";
import { needsReadingFont, needsReadingFontForText } from "./lyric-layout";
import { type ArtworkCache, artworkFont, useLocalArtwork } from "./local-artwork";
import { listeningColors, sleeveColors, type ThemeRecipe } from "./palette";
import { TypographyTitle } from "./TypographyTitle";
import { typographyLabels, typographyPresentation, useLocalTypographyRecording, useLocalTypographyRelease, useLyricRoleFonts, useLyricTypographyPreferences,
  useReadingFonts, useSelectedFont, useTypographyFont, useTypographyScopeIds, useTypographyPreference, useTypographyProfile } from "./typography";
import "./typography.css";
import { formatTime } from "./media-time";
import type { PlaybackTrack } from "./playback";
import { resolvePlaybackSources } from "./playback-sources";
import { type LyricAccess, useRemoteLyrics } from "./remote-lyrics";
import { atLyricBoundary, type LyricCandidate, playbackLyrics } from "./sources";
import type { UnisonCache } from "./unison-cache";
import { type Lyrics, lyricsTier } from "../../shared/lyric-timeline";
import "./player.css";
import "./fullscreen.css";

const noLyrics: Lyrics = { kind: "none" };
const demoLight: Record<ThemeRecipe, string> = { "blue-hour": "#455474", "paper-sun": "#ac7862", afterimage: "#9a6290" };

type AlbumLayout = {
  font: AlbumFont;
  recipe: ThemeRecipe;
  override?: ThemeRecipe;
  roleFonts?: ReturnType<typeof useLyricRoleFonts>;
  display?: { album: TitlePresentation; track: TitlePresentation; artist: TitlePresentation };
  artwork?: Blob;
  edition?: string;
  treatment?: NonNullable<ReturnType<typeof useLocalArtwork>["artwork"]>["treatment"];
};

type TitlePresentation = ReturnType<typeof typographyPresentation> & { family?: string };

function useAlbumLayout(layout: AlbumLayout, lyrics: Lyrics, position: number, sample: string, playing: boolean) {
  const face = albumFonts[layout.font].face;
  const probe = useMemo(() => ({ face, sample, loaded: document.fonts.check(face, sample) }), [face, sample]);
  const [loadedProbe, setLoadedProbe] = useState(probe.loaded ? probe : undefined);
  const ready = probe.loaded || loadedProbe === probe;
  useEffect(() => {
    if (probe.loaded) return;
    let current = true;
    void document.fonts.load(probe.face, probe.sample).then(
      () => { if (current) setLoadedProbe(probe); },
      () => {},
    );
    return () => { current = false; };
  }, [probe]);
  const [previousLayout, setShown] = useState<AlbumLayout>(() => ready ? layout : { recipe: layout.recipe, font: "sans" });
  const sourceChanged = (previousLayout.artwork && previousLayout.artwork !== layout.artwork) ||
    (previousLayout.edition && previousLayout.edition !== layout.edition);
  const shown = sourceChanged ? layout : previousLayout;
  const previousPosition = useRef(position);
  useLayoutEffect(() => {
    const previous = previousPosition.current;
    previousPosition.current = position;
    const automaticUpdateDuringPlayback = playing && shown.override === layout.override && lyrics.kind === "timed";
    if (!ready || previousLayout === layout ||
        (!sourceChanged && automaticUpdateDuringPlayback && !atLyricBoundary(lyrics, previous, position))) return;
    setShown(layout);
  }, [layout, lyrics, playing, position, previousLayout, ready, shown, sourceChanged]);
  return shown;
}


export function ListeningPage({ inspecting, children }: { inspecting?: boolean; children: ReactNode }) {
  return <main className={inspecting ? "demo-main demo-main-inspector" : "demo-main"}>{children}</main>;
}

export function useListeningTheme(player: RefObject<HTMLElement | null>,
  { colors, lighting, family, style, contrast, reducedMotion, angular, accent }: {
    colors: ReturnType<typeof listeningColors>; lighting: string; family: string; style: string;
    contrast: boolean; reducedMotion: boolean; angular: boolean; accent: boolean;
  }) {
  useLayoutEffect(() => {
    const shell = player.current?.closest<HTMLElement>(".chromo-demo");
    if (!shell) return;
    shell.toggleAttribute("data-instant-album", reducedMotion || contrast);
    shell.toggleAttribute("data-listening-contrast", contrast);
    shell.toggleAttribute("data-listening-local-accent", accent);
    shell.toggleAttribute("data-listening-angular", angular);
    for (const [role, value] of Object.entries(colors)) shell.style.setProperty(`--listen-${role}`, value);
    shell.style.setProperty("--listen-title", family);
    shell.style.setProperty("--listen-title-style", style);
    shell.style.setProperty("--album-light", lighting);
  }, [accent, angular, colors, contrast, family, lighting, player, reducedMotion, style]);
}

export function NowPlayingHeader({ title, artist, cover, mascot, detail }: {
  title: ReactNode; artist: ReactNode; cover?: ReactNode; mascot?: ReactNode; detail?: ReactNode;
}) {
  return <header className="demo-now-playing">
    {cover}
    <div><h1 id="track-title" dir="auto">{title}</h1><p dir="auto">{artist}</p>{detail}</div>
    {mascot}
  </header>;
}

export function PlaybackTimeline({ position, duration, status, seek }: {
  position: number;
  duration: number;
  status: string;
  seek?: (seconds: number) => void;
}) {
  const time = Math.min(position, duration);
  const progress: CSSProperties & { "--played": string } = {
    "--played": `${duration > 0 ? time / duration * 100 : 0}%`,
  };
  return <div className="demo-timeline">
    <span aria-hidden="true">{formatTime(time)}</span>
    <input type="range" aria-label="Playback position"
      aria-valuetext={`${formatTime(time)} of ${formatTime(duration)}`}
      min={0} max={duration} step={0.05} value={time} style={progress} disabled={!seek}
      onChange={(event) => seek?.(event.currentTarget.valueAsNumber)} />
    <span className="demo-timeline-status" role="status">{status}</span>
    <span aria-hidden="true">{formatTime(duration)}</span>
  </div>;
}

export function Player({ track, options, changeOptions, preferences, stepTrack, nextLocal, localPositions, getToken, lyricAccess, sourceSettingsReady = true, cache, themeView, openSettings, recordingChoices, embeddedMediaReader, artworks, miniature, stageSettings, stageFullscreen, fullscreenControl }: {
  miniature?: boolean;
  stageSettings?: StageSettings;
  stageFullscreen: boolean; fullscreenControl: ReactNode;
  track: PlaybackTrack;
  options: SongOptions;
  changeOptions: ChangeSourceOptions;
  preferences: Preferences;
  stepTrack?: (amount: number) => void;
  nextLocal?: { id: string; open: () => void };
  localPositions: Map<string, number>;
  getToken?: () => Promise<string | null>;
  lyricAccess: LyricAccess;
  sourceSettingsReady?: boolean;
  cache?: UnisonCache;
  themeView?: { open: boolean; navigate: (open: boolean) => void };
  openSettings?: () => void;
  recordingChoices: RecordingChoices;
  embeddedMediaReader: EmbeddedMediaReader;
  artworks: ArtworkCache;
}) {
  const [inspecting, setInspecting] = useState(false);
  const open = themeView?.open ?? inspecting;
  const audioRef = useRef<HTMLAudioElement>(null);
  const meter = useRef<ReturnType<typeof audioMeter>>(null);
  const continueAt = useRef<string | undefined>(undefined);
  const autoplay = continueAt.current === track.id;
  useLayoutEffect(() => {
    const current = audioMeter();
    meter.current = current;
    return () => {
      meter.current = null;
      current.close();
    };
  }, []);
  useLayoutEffect(() => {
    if (continueAt.current === track.id) continueAt.current = undefined;
  }, [track.id]);
  return <ListeningPage inspecting={open}>
    {/* biome-ignore lint/a11y/useMediaCaption: The visualizer provides the selected lyric transcript below. */}
    <audio preload="metadata" ref={audioRef} />
    <TrackPlayer key={track.id} track={track} options={options} changeOptions={changeOptions}
      preferences={preferences} stepTrack={stepTrack} getToken={getToken} lyricAccess={lyricAccess} sourceSettingsReady={sourceSettingsReady}
      embeddedMediaReader={embeddedMediaReader} artworks={artworks} miniature={miniature} stageSettings={stageSettings} stageFullscreen={stageFullscreen} fullscreenControl={fullscreenControl}
      cache={cache} inspecting={open} setInspecting={themeView?.navigate ?? setInspecting} openSettings={openSettings}
      recordingChoices={recordingChoices} audioRef={audioRef} meter={meter} autoplay={autoplay} localPositions={localPositions}
      onEnded={nextLocal ? () => {
        continueAt.current = nextLocal.id;
        nextLocal.open();
      } : undefined} />
  </ListeningPage>;
}

function TrackPlayer({ miniature, stageSettings, stageFullscreen, fullscreenControl, track, options, changeOptions, preferences, stepTrack, getToken, lyricAccess, sourceSettingsReady, cache, inspecting, setInspecting, openSettings, recordingChoices, embeddedMediaReader, artworks, audioRef, meter, autoplay, onEnded, localPositions }: {
  miniature?: boolean;
  stageSettings?: StageSettings;
  stageFullscreen: boolean; fullscreenControl: ReactNode;
  track: PlaybackTrack;
  options: SongOptions;
  changeOptions: ChangeSourceOptions;
  preferences: Preferences;
  stepTrack?: (amount: number) => void;
  getToken?: () => Promise<string | null>;
  lyricAccess: LyricAccess;
  sourceSettingsReady: boolean;
  cache?: UnisonCache;
  inspecting: boolean;
  setInspecting: (open: boolean) => void;
  openSettings?: () => void;
  recordingChoices: RecordingChoices;
  embeddedMediaReader: EmbeddedMediaReader;
  artworks: ArtworkCache;
  audioRef: RefObject<HTMLAudioElement | null>;
  meter: RefObject<ReturnType<typeof audioMeter> | null>;
  autoplay: boolean;
  onEnded?: () => void;
  localPositions: Map<string, number>;
}) {
  const [autoStart] = useState(autoplay);
  const playerRef = useRef<HTMLElement>(null);
  const fullscreen = usePlayerFullscreen(playerRef);
  useLayoutEffect(() => {
    if (fullscreen.active && (miniature || inspecting)) void fullscreen.leave();
  }, [fullscreen.active, fullscreen.leave, inspecting, miniature]);
  const [fullscreenReduced, setFullscreenReduced] = useState(false);
  const [systemReduced, setSystemReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [systemContrast, setSystemContrast] = useState(() => window.matchMedia("(prefers-contrast: more)").matches);
  const configuredReduction = systemReduced || preferences.reducedMotion;
  const reducedMotion = configuredReduction || (fullscreen.active && fullscreenReduced);
  const endAction = useRef(onEnded);
  useLayoutEffect(() => { endAction.current = onEnded; }, [onEnded]);
  const audioMotion = useRef(false);
  const [bands, setBands] = useState(restingBands);
  const sourceDialog = useRef<HTMLDialogElement>(null);
  const [sourceView, setSourceView] = useState<SourceView>("sources");
  const sourceTrigger = useRef<HTMLButtonElement>(null);
  const sourceOpener = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(track.kind === "demo" ? demoDuration : 0);
  // Leave room for media-clock rounding when seeking near EOF in WebKit.
  const lastSeekablePosition = Math.max(duration * 0.99, duration - 0.05);
  const seekedToEnd = useRef(false);
  const pausedAt = useRef<number>(undefined);
  const timelinePosition = seekedToEnd.current || (duration > 0 && position >= duration) ? duration : position;
  const [seekCount, setSeekCount] = useState(0);
  const [playbackState, setPlaybackState] = useState<"paused" | "starting" | "buffering" | "playing">("paused");
  const playing = playbackState !== "paused";
  const playbackStatus = playbackState === "buffering" ? "Buffering audio…" : "";
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const localTrack = track.kind === "local" ? track : undefined;
  const embedded = useEmbeddedMedia(embeddedMediaReader, localTrack?.file, localTrack?.embeddedMedia, Boolean(localTrack?.artwork));
  const embeddedTags = embedded.media?.lyrics;
  useEffect(() => {
    if (!embeddedTags?.length || options.embedded) return;
    const candidate = embeddedLyricCandidate(embeddedTags, Math.round(duration * 1000), track.id);
    if (candidate) changeOptions((before) => ({ ...before, embedded: candidate }));
  }, [changeOptions, duration, embeddedTags, options.embedded, track.id]);
  const disabledProviders = preferences.disabledLyricProviders;
  const remote = useRemoteLyrics(track, duration, lyricAccess, getToken, disabledProviders, sourceSettingsReady, cache);
  const { candidates, automatic: bestAuto, pinned, bundledPinDisabled } = useMemo(
    () => resolvePlaybackSources(track, options, preferences, remote.candidates),
    [track, options, preferences, remote.candidates],
  );
  const pinDisabled = bundledPinDisabled ||
    remote.lookups.some(({ id, enabled }) => !enabled && options.pin?.startsWith(`${id}-`));
  const preferred = pinned ?? bestAuto;
  const [selection, setSelection] = useState<{ source?: LyricCandidate; pin?: string }>({});
  const samePin = selection.pin === options.pin;
  const held = samePin && candidates.some(({ id }) => id === selection.source?.id) ? selection.source : undefined;
  const selected = held ?? preferred;
  const lyrics = selected?.lyrics ?? noLyrics;
  const lyricFormat = selected?.format;
  const durationMs = Math.round(duration * 1000);
  const displayLyrics = useMemo(() => playbackLyrics(lyrics, lyricFormat, durationMs), [lyrics, lyricFormat, durationMs]);
  const incomingLyrics = useMemo(() => playbackLyrics(preferred?.lyrics ?? noLyrics, preferred?.format, durationMs), [preferred, durationMs]);
  const selectedOffset = sourceOffset(options, selected?.id) ?? preferences.manualLyricOffsetMs;
  const incomingOffset = sourceOffset(options, preferred?.id) ?? preferences.manualLyricOffsetMs;
  const mediaMs = position * 1000;
  const positionMs = mediaMs + selectedOffset;
  const timing = useRef({ mediaMs, seekCount, sourceId: selected?.id });

  useEffect(() => {
    const before = timing.current;
    timing.current = { mediaMs, seekCount, sourceId: selected?.id };
    if (samePin && selection.source === preferred) return;
    const immediate = !held || !preferred || !playing || before.seekCount !== seekCount || before.sourceId !== selected?.id;
    if (immediate || (mediaMs >= before.mediaMs && atLyricBoundary(displayLyrics, before.mediaMs + selectedOffset, positionMs) &&
      atLyricBoundary(incomingLyrics, before.mediaMs + incomingOffset, mediaMs + incomingOffset))) {
      setSelection({ source: preferred, pin: options.pin });
    }
  }, [displayLyrics, held, incomingLyrics, incomingOffset, mediaMs, options.pin, playing, positionMs, preferred, samePin,
    seekCount, selected?.id, selectedOffset, selection.source]);

  const automatic = pinned && selected?.id === pinned.id ? bestAuto : selected;
  const readingStyle = useReadingFonts(lyrics, track.title);
  const scriptFallback = useMemo(() => needsReadingFont(lyrics, track.title), [lyrics, track.title]);
  const readingFont = preferences.preferReadingFont || scriptFallback;
  const tier = lyricsTier(lyrics);
  const album = track.kind === "local" ? track.album || "Local recording" : albumLabels[track.theme];
  const artist = track.kind === "local" ? track.artist || "Local audio" : "Original demo instrumental";
  const instrumental = remote.lookups.find(({ feedback }) => feedback === "instrumental");
  const availableLookups = remote.lookups.filter(({ availability }) => availability === "ready");
  const noMatch = availableLookups.length > 0 && availableLookups.every(({ feedback }) => feedback === "missing");
  const emptyMessage = remote.lookups.some(({ busy }) => busy) ? "Looking for matching lyrics…"
    : instrumental?.message ?? (noMatch
      ? "No matching lyrics found. Search again or import lyrics for this recording."
      : availableLookups.length > 0
      ? "Search online or import lyrics for this recording." : undefined);
  const empty = tier === "none" ? {
    artist: track.kind === "local" ? track.artist : artist,
    heading: instrumental || track.kind === "demo" ? "Instrumental" : "Lyrics unavailable",
    message: !fullscreen.active || fullscreen.controls ? emptyMessage : undefined,
  } : undefined;

  const localCover = localTrack?.artwork ?? embedded.media?.cover;
  const localRelease = useLocalTypographyRelease(localCover, localTrack?.artist ?? "", localTrack?.album ?? "", track.title);
  const local = useLocalArtwork(artworks, localTrack, embedded.media?.cover, embedded.reading, localRelease.hash);
  const { artwork } = local;
  const automaticRecipe = artwork?.profile.recipe ?? track.theme;
  const recipe = options.theme ?? automaticRecipe;
  const fontId = track.kind === "demo" ? recipeFonts[recipe] : artworkFont(recipe, options.theme);
  const coverMatch = local.scan?.kind === "found" ? local.scan : undefined;
  const observedAlbum = options.theme ? undefined : coverMatch?.album;
  const observedArtist = options.theme ? undefined : coverMatch?.artist;
  const [approvedCoverHash, setApprovedCoverHash] = useState<string>();
  const artworkLookup = approvedCoverHash === localRelease.hash ? approvedCoverHash : undefined;
  const artworkTypography = useTypographyProfile(artworkLookup ? { provider: "artwork", id: artworkLookup } : undefined);
  const sourceTypography = useTypographyProfile(localTrack?.providerTypography);
  // Corroborate the known release in the browser. A separate artwork lookup still needs consent.
  const sourceMatchesCover = Boolean(localRelease.hash && sourceTypography?.edition.artworkHash === localRelease.hash);
  const sourceWithoutCover = !localCover && !embedded.reading;
  const typography = artworkTypography ?? (sourceMatchesCover || sourceWithoutCover ? sourceTypography : undefined);
  const providerEdition = sourceWithoutCover ? sourceTypography?.edition.key : undefined;
  const typographyKey = localTrack ? providerEdition ?? localRelease.key : undefined;
  const recording = useLocalTypographyRecording(localTrack?.file);
  const scopes = useTypographyScopeIds(typographyKey, localTrack?.artist, recording);
  const albumPreference = useTypographyPreference(typographyKey, "album-title", getToken, scopes);
  const trackPreference = useTypographyPreference(typographyKey, "track-title", getToken, scopes);
  const artistPreference = useTypographyPreference(typographyKey, "artist-name", getToken, scopes);
  const lyricsTypography = useLyricTypographyPreferences(typographyKey, lyrics, getToken, scopes);
  const chosenArtist = useSelectedFont(artistPreference.value?.fontId);
  const chosenAlbum = useSelectedFont(albumPreference.value?.fontId);
  const chosenTrack = useSelectedFont(trackPreference.value?.fontId);
  const provisional = options.theme ? undefined : artwork?.direction;
  const roleFonts = useLyricRoleFonts(lyrics, typography, preferences.preferReadingFont, lyricsTypography.preferences);
  const albumDirection = useMemo(() => typographyPresentation(typography, "album-title", provisional, albumPreference.value, chosenAlbum, observedAlbum, album),
    [album, observedAlbum, albumPreference.value, chosenAlbum, provisional, typography]);
  const trackDirection = useMemo(() => typographyPresentation(typography, "track-title", provisional, trackPreference.value, chosenTrack, observedAlbum, track.title),
    [observedAlbum, track.title, chosenTrack, provisional, trackPreference.value, typography]);
  const contrast = preferences.highContrast || systemContrast;
  const albumFace = useTypographyFont(albumDirection.font, album, contrast ? undefined : albumDirection.direction.letterCase);
  const trackFace = useTypographyFont(trackDirection.font, track.title, contrast ? undefined : trackDirection.direction.letterCase);
  const artistDirection = useMemo(() => typographyPresentation(typography, "artist-name", undefined, artistPreference.value, chosenArtist, observedArtist, artist),
    [artist, artistPreference.value, chosenArtist, observedArtist, typography]);
  const artistFace = useTypographyFont(artistDirection.font, artist, contrast ? undefined : artistDirection.direction.letterCase);
  const sample = useMemo(() => albumFontSample(track.title, noLyrics), [track.title]);
  const layout = useMemo<AlbumLayout>(() => ({
    font: fontId, recipe, override: options.theme, artwork: localCover, edition: typography?.edition.key, treatment: artwork?.treatment, roleFonts,
    display: localTrack ? {
      album: { ...albumDirection, family: albumFace.family },
      track: { ...trackDirection, family: trackFace.family },
      artist: { ...artistDirection, family: artistFace.family },
    } : undefined,
  }), [albumDirection, albumFace.family, artistDirection, artistFace.family, artwork?.treatment, fontId, localCover, localTrack, options.theme, recipe, roleFonts, trackDirection, trackFace.family, typography?.edition.key]);
  const activeLayout = useAlbumLayout(layout, displayLyrics, positionMs, sample, playing);
  const display = activeLayout.display;
  const font = albumFonts[activeLayout.font];
  const treatment = activeLayout.treatment;
  const light = artwork?.treatment;
  const palette = options.theme ? undefined : artwork?.profile.palette;
  const profile = options.theme ? undefined : artwork?.profile;
  const lighting = profile?.accentLight ?? profile?.dominant ?? demoLight[recipe];
  const colors = useMemo(() => listeningColors(recipe, palette, lighting, profile?.dominant), [recipe, palette, lighting, profile?.dominant]);
  const angular = recipe === "afterimage" || (!options.theme && Boolean(treatment?.accentLight) && treatment?.alignment === "end");
  const titleFont = needsReadingFontForText(track.title) ? albumFonts.sans : font;
  const artistPresentation = display?.artist && (display.artist.family || display.artist.lettering || display.artist.bundledFont ||
    display.artist.label === typographyLabels.manual) ?
    <TypographyTitle text={artist} accessible={contrast} direction={display.artist.direction} family={display.artist.family}
      face={display.artist.font} bundledFont={display.artist.bundledFont} axes={display.artist.axes} lettering={display.artist.lettering} /> : artist;
  const title = display?.track ? <TypographyTitle text={track.title} accessible={contrast} direction={display.track.direction} family={display.track.family}
    face={display.track.font} bundledFont={display.track.bundledFont} axes={display.track.axes} lettering={display.track.lettering} /> : track.title;
  useListeningTheme(playerRef, { colors, lighting, contrast, reducedMotion, angular,
    accent: Boolean(profile?.accentLight), family: titleFont.family, style: titleFont.style });

  const stageStyle: CSSProperties & Record<`--${string}`, string> = {
    "--display": font.family, "--display-style": font.style,

    ...sleeveColors(palette),
    ...(treatment && {
      "--cover-width": `${treatment.coverWidth}px`, "--cover-rail": `${treatment.railShare}%`,
      "--cover-portrait": `${treatment.portraitWidth}px`, "--cover-cue-motion": String(options.theme ? 1 : treatment.cueMotion),
    }),
    ...(light && {
      "--cover-focus-x": `${light.lightX}%`, "--cover-focus-y": `${light.lightY}%`,
      "--cover-light-strength": `${light.lightStrength}%`,
    }),
  };
  const chorusCue = track.kind === "demo" ? track.chorusCueSeconds : undefined;
  const cover = (artwork || track.kind === "demo") &&
    <Cover theme={track.theme} preview={artwork?.preview} aspectRatio={treatment && artwork?.aspectRatio} />;
  const stageCover = cover || <span className="demo-cover demo-cover-placeholder" aria-hidden="true" />;
  const transcript = lyrics.kind === "timed" && <LyricTranscript lyrics={lyrics} readingFont={preferences.preferReadingFont}
    partLabel={lyricFormat === "lyricsfile" ? "Part" : "Voice"} />;
  const unisonCredit = selected?.credit;
  const credit = unisonCredit ? <>
    <a href={`https://unison.betterlyrics.org/song/${unisonCredit.videoId}`}>Lyrics from Unison</a>
    {" · submitted by "}
    <a href={`https://unison.betterlyrics.org/curator/${unisonCredit.keyId}`}>{unisonCredit.displayName}</a>
  </> : selected?.provider === "lrclib" && <a href="https://lrclib.net/">Lyrics from LRCLIB</a>;

  useEffect(() => {
    const contrast = window.matchMedia("(prefers-contrast: more)");
    const applyContrast = () => setSystemContrast(contrast.matches);
    contrast.addEventListener("change", applyContrast);
    applyContrast();
    return () => contrast.removeEventListener("change", applyContrast);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const source = URL.createObjectURL(track.kind === "demo" ? demoAudio(track.midiRoot) : track.file);
    const deviceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const applyDeviceMotion = () => setSystemReduced(deviceMotion.matches);
    applyDeviceMotion();
    deviceMotion.addEventListener("change", applyDeviceMotion);
    const analyser = meter.current;
    let frame: number | undefined;
    const savedPosition = track.kind === "local" && !autoStart ? localPositions.get(track.id) : undefined;
    function sync(media: HTMLAudioElement) {
      setPosition(media.currentTime);
    }
    function stopClock() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      setBands(restingBands);
    }
    function tick(media: HTMLAudioElement) {
      sync(media);
      if (document.hidden) return;
      if (analyser && audioMotion.current) setBands(analyser.read());
      if (!media.paused && !media.ended) frame = requestAnimationFrame(() => tick(media));
    }
    const start = () => {
      if (audio.paused || audio.ended) return;
      stopClock();
      setPlaybackState("playing");
      tick(audio);
    };
    const stop = () => {
      stopClock();
      setPlaybackState("paused");
      sync(audio);
    };
    const ended = () => {
      stop();
      if (audio.ended) endAction.current?.();
    };
    const starting = () => {
      pausedAt.current = undefined;
      if (!audio.paused && !audio.ended) setPlaybackState("starting");
    };
    const waiting = () => {
      if (audio.paused || audio.ended) return;
      stopClock();
      sync(audio);
      setPlaybackState("buffering");
    };
    const restoreClock = () => {
      if (document.hidden) stopClock();
      else if (audio.paused || audio.ended) stop();
      else if (audio.seeking || audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) waiting();
      else start();
    };
    const update = () => {
      // The first pause can reset WebKit's media clock when a Web Audio source is attached.
      if (audio.paused && !audio.seeking && audio.currentTime === 0 && pausedAt.current !== undefined) {
        const held = pausedAt.current;
        pausedAt.current = undefined;
        audio.currentTime = held;
      }
      sync(audio);
    };
    const seeking = () => {
      pausedAt.current = undefined;
      sync(audio);
      setSeekCount((previous) => previous + 1);
    };
    const loaded = () => {
      const seconds = audio.duration;
      if (!Number.isFinite(seconds) || seconds <= 0) {
        setError(true);
        setReady(false);
        return;
      }
      if (savedPosition && savedPosition < seconds) audio.currentTime = savedPosition;
      setDuration(seconds);
      setReady(true);
    };
    const fail = () => {
      stop();
      setReady(false);
      setError(true);
    };
    audio.addEventListener("play", starting);
    audio.addEventListener("playing", start);
    audio.addEventListener("pause", stop);
    audio.addEventListener("ended", ended);
    audio.addEventListener("waiting", waiting);
    audio.addEventListener("timeupdate", update);
    audio.addEventListener("seeking", seeking);
    audio.addEventListener("seeked", update);
    audio.addEventListener("loadedmetadata", loaded);
    audio.addEventListener("error", fail);
    document.addEventListener("visibilitychange", restoreClock);
    pausedAt.current = undefined;
    audio.playbackRate = 1;
    audio.src = source;
    let active = true;
    if (autoStart) void audio.play().catch(() => {
      if (active) setPlaybackState("paused");
    });
    return () => {
      active = false;
      if (track.kind === "local") {
        if (audio.ended) localPositions.delete(track.id);
        else if (Number.isFinite(audio.currentTime) && audio.currentTime > 0) localPositions.set(track.id, audio.currentTime);
      }
      stopClock();
      deviceMotion.removeEventListener("change", applyDeviceMotion);
      audio.removeEventListener("play", starting);
      audio.removeEventListener("playing", start);
      audio.removeEventListener("pause", stop);
      audio.removeEventListener("ended", ended);
      audio.removeEventListener("waiting", waiting);
      audio.removeEventListener("timeupdate", update);
      audio.removeEventListener("seeking", seeking);
      audio.removeEventListener("seeked", update);
      audio.removeEventListener("loadedmetadata", loaded);
      audio.removeEventListener("error", fail);
      document.removeEventListener("visibilitychange", restoreClock);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(source);
    };
  }, [audioRef, autoStart, localPositions, meter, track]);

  useEffect(() => {
    const desktop = window.matchMedia(mascotDesktop);
    function update() {
      audioMotion.current = desktop.matches && !reducedMotion && !fullscreen.active && !inspecting;
      const audio = audioRef.current;
      if (!audioMotion.current) setBands(restingBands);
      else if (audio && !audio.paused) void meter.current?.start(audio);
    }
    update();
    desktop.addEventListener("change", update);
    return () => desktop.removeEventListener("change", update);
  }, [audioRef, meter, reducedMotion, fullscreen.active, inspecting]);

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      pausedAt.current = audio.currentTime > 0 ? audio.currentTime : undefined;
      audio.pause();
      return;
    }
    await play(audio);
  }

  async function play(audio: HTMLAudioElement) {
    setError(false);
    if (audioMotion.current) void meter.current?.start(audio);
    try {
      if (audio.ended || seekedToEnd.current) seek(0);
      await audio.play();
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) {
        if (audio.paused) setPlaybackState("paused");
        setError(true);
      }
    }
  }

  function seek(seconds: number) {
    const audio = audioRef.current;
    if (!audio) return;
    const atEnd = duration > 0 && seconds >= duration;
    seekedToEnd.current = atEnd;
    pausedAt.current = undefined;
    audio.currentTime = Math.min(seconds, lastSeekablePosition);
    setPosition(atEnd ? duration : audio.currentTime);
  }

  function playChorus(seconds: number) {
    const audio = audioRef.current;
    if (!audio || !ready) return;
    seek(seconds);
    if (audio.paused) void play(audio);
  }

  function openSources(trigger: HTMLButtonElement, importLyrics = false) {
    sourceOpener.current = trigger;
    setSourceView(importLyrics ? "import" : "sources");
    sourceDialog.current?.showModal();
  }

  function restoreSourceFocus() {
    setSourceView("sources");
    const opener = sourceOpener.current;
    (opener?.isConnected ? opener : fullscreen.active ? fullscreen.exit.current : sourceTrigger.current)?.focus({ preventScroll: true });
  }

  const stage = useStageView(stageSettings);
  useStageChrome(playerRef, playbackState === "playing" && !miniature && !inspecting && !fullscreen.active && !reducedMotion);
  return (<>
    {inspecting && <AlbumThemeInspector track={track} album={album} artist={artist} recipe={recipe} fontId={fontId} local={local}
      observed={observedAlbum} observedArtist={observedArtist} accessible={contrast} override={options.theme} readingFont={readingFont} preferReadingFont={preferences.preferReadingFont}
      onOverride={(theme) => changeOptions((before) => ({ ...before, theme }))}
      typography={typography} getToken={getToken} albumPreference={albumPreference} trackPreference={trackPreference}
      artistPreference={artistPreference} lyricsTypography={lyricsTypography}
      canLookup={Boolean(localRelease.hash) && !artworkLookup && !sourceMatchesCover}
      onLookup={() => setApprovedCoverHash(localRelease.hash)}
      onBack={() => setInspecting(false)} />}
    <section ref={playerRef} className="demo-player chromo-stage" data-stage-view={stage.view} data-lyric-size={stage.size}
      style={{ ...readingStyle, ...activeLayout.roleFonts }} aria-labelledby="track-title" hidden={inspecting}
      data-fullscreen={fullscreen.active && !miniature && !inspecting ? fullscreen.mode : undefined}
      data-reduce-motion={reducedMotion}
      data-high-contrast={contrast || undefined}>
      <div className="demo-sleeve" data-theme={recipe} data-artwork-palette={palette ? true : undefined}
        data-local-album={localTrack ? true : undefined} data-cover-layout={treatment?.alignment} style={stageStyle}
        data-typography-motion={display?.track.direction.motion} {...stage.touchHandlers}>
        {!miniature && !contrast && !fullscreen.active && <AlbumBackdrop chrome={colors} recipe={recipe} profile={profile} artwork={Boolean(profile)} main={profile?.dominant ?? lighting}
          accent={profile?.accentLight ?? colors.accent} moving={playbackState === "playing" && !reducedMotion} reducedMotion={reducedMotion} />}
        {fullscreen.active && !artwork && <FullscreenMotif theme={recipe} />}
        <div className="demo-lyric-column" data-lyrics={tier} data-lyric-theme={activeLayout.recipe}>
          <header className="demo-stage-heading">
            <span dir="auto">{display?.album ? <TypographyTitle text={album} direction={display.album.direction} family={display.album.family}
              accessible={contrast} face={display.album.font} bundledFont={display.album.bundledFont} axes={display.album.axes} lettering={display.album.lettering} /> : album}</span>
            {tier !== "none" && <span className="demo-badge">{tierLabels[tier]}</span>}
          </header>
          <LyricStage lyrics={displayLyrics} positionMs={positionMs} title={track.title} recordingId={track.id} playing={playing} seekCount={seekCount}
            fullscreen={fullscreen.active} reducedMotion={reducedMotion} readingFont={readingFont} titlePresentation={title} typographyMotion={display?.track.direction.motion}
            empty={empty} />
          <footer>
            {tier === "none" ? <button className="demo-import-from-stage" type="button" disabled={duration <= 0}
              onClick={(event) => openSources(event.currentTarget, true)}>Import lyrics</button> : credit || selected?.label}
          </footer>
        </div>
        <NowPlayingHeader title={title} artist={artistPresentation} cover={stageCover}
          mascot={<PlaybackMascot theme={recipe} palette={palette?.mascot} bands={reducedMotion ? restingBands : bands} />} />
        {stage.view === "queue" && <StageQueue current={track.id} items={recordingChoices.recordings.map((item) => ({
          ...item, select: () => recordingChoices.select(item.id),
        }))} />}
        {fullscreen.active && <div className="demo-fullscreen-footer">
          {fullscreen.controls ? <>
            <div className="demo-fullscreen-actions">
              <button type="button" ref={fullscreen.exit} onClick={fullscreen.leave}>Exit fullscreen</button>
              <button type="button" aria-pressed={reducedMotion} disabled={configuredReduction}
                onClick={() => setFullscreenReduced((previous) => !previous)}>Reduce motion</button>
              {tier === "none" && <button type="button" disabled={duration <= 0}
                onClick={(event) => openSources(event.currentTarget, true)}>Import lyrics</button>}
              {chorusCue !== undefined && <button type="button" disabled={!ready} onClick={() => playChorus(chorusCue)}>Play chorus cue</button>}
            </div>
            <div className="demo-fullscreen-context">
              <p>{track.title} · {artist}</p>
              <div>
                <button type="button" onClick={togglePlayback} disabled={!ready}>{playing ? "Pause" : "Play"}</button>
                <button type="button" onClick={() => fullscreen.setControls(false)}>Hide controls</button>
              </div>
            </div>
            {transcript}
          </> : <button type="button" ref={fullscreen.reveal} className="demo-fullscreen-reveal"
            onClick={() => fullscreen.setControls(true)}>Show controls</button>}
          {credit && <p className="demo-fullscreen-credit">{credit}</p>}
          <p role="status" className="demo-fullscreen-status">{error ? "Audio could not play." : playbackStatus}</p>
        </div>}
      </div>
      <div className="demo-controls">
        <div className="demo-transport-track">
          {cover}
          <div><strong>{track.title}</strong><small>{track.kind === "demo" ? "Chromo demo" : "Local audio"}</small></div>
        </div>
        <div className="demo-transport-buttons">
          {stepTrack && <button type="button" aria-label={track.kind === "demo" ? "Previous demo track" : "Previous playlist track"} onClick={() => stepTrack(-1)}>‹</button>}
          <button type="button" className="demo-primary" data-playing={playing || undefined} aria-label={playing ? "Pause" : "Play"}
            onClick={togglePlayback} disabled={!ready}>{playing ? "Ⅱ" : "▶"}</button>
          {stepTrack && <button type="button" aria-label={track.kind === "demo" ? "Next demo track" : "Next playlist track"} onClick={() => stepTrack(1)}>›</button>}
        </div>
        <PlaybackTimeline position={timelinePosition} duration={duration} status={playbackStatus}
          seek={ready ? seek : undefined} />
        <StageControlOptions compact={stageFullscreen} fullscreenControl={fullscreenControl} visualOptions={<>
          <button type="button" ref={sourceTrigger} onClick={(event) => openSources(event.currentTarget)}>Lyrics source</button>
          <button type="button" onClick={() => setInspecting(true)}>Album theme</button>
        </>}>
          {stage.controls}
          <label className="stage-volume">
            <span>Volume</span><input type="range" min="0" max="1" step=".05" defaultValue={audioRef.current?.volume ?? 1}
              onChange={(event) => {
                if (audioRef.current) audioRef.current.volume = event.currentTarget.valueAsNumber;
              }} />
          </label>
          <label className="demo-speed">
            <span className="demo-speed-label">Speed</span>
            <select defaultValue="1" onChange={(event) => {
              if (audioRef.current) audioRef.current.playbackRate = Number(event.currentTarget.value);
            }}>
              <option value="0.75">0.75×</option>
              <option value="1">1×</option>
              <option value="1.5">1.5×</option>
              <option value="2">2×</option>
            </select>
          </label>
          <button type="button" className="demo-lyrics-expand" onClick={(event) => void fullscreen.enter(event.currentTarget)}>Fullscreen lyrics</button>
        </StageControlOptions>
      </div>
      <SourcePanel dialog={sourceDialog} view={sourceView} setView={setSourceView} onClose={restoreSourceFocus}
        openSettings={openSettings} recordingChoices={recordingChoices}
        candidates={candidates} automatic={automatic} selected={selected} credit={credit}
        options={options} change={changeOptions}
        playbackAssetId={track.id} recordingTitle={track.title} durationMs={duration * 1000} defaultOffsetMs={preferences.manualLyricOffsetMs}
        lookups={remote.lookups} pinDisabled={pinDisabled} />
      {!fullscreen.active && error && <p role="status" className="demo-error">Audio could not play. Choose another recording or reload to retry.</p>}
      {!fullscreen.active && transcript}
    </section>
  </>);
}
