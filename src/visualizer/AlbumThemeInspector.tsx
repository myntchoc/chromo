import { type CSSProperties, useRef, useState } from "react";
import { Cover, hasDemoCover, InspectorMascot, localAsset, MascotStatus } from "./Artwork";
import { type AlbumFont, albumFonts, recipeFonts } from "./album-fonts";
import { albumLabels } from "./demo";
import type { useLocalArtwork } from "./local-artwork";
import { isThemeRecipe, mascotPalettes, type ThemeRecipe } from "./palette";
import type { PlaybackTrack } from "./playback";
import type { AlbumTypographyProfile } from "../../shared/typography";
import { LyricTypographyInspectors, TypographyInspector } from "./TypographyInspector";
import type { typographyPresentation, useLyricTypographyPreferences, useTypographyPreference } from "./typography";
import "./album-inspector.css";

const themes = Object.keys(albumLabels).filter(isThemeRecipe);
const closeIcon = localAsset("chromo-inspector-close.svg");
const colorRoles = [
  ["Background", "--inspect-surface"], ["Panel", "--inspect-panel"], ["Text", "--inspect-ink"],
  ["Accent", "--inspect-accent"], ["Active lyric", "--inspect-lyric"], ["Chromo", "--inspect-mascot"],
];

export function AlbumThemeInspector({ track, album, artist, recipe, fontId, local, override, readingFont, preferReadingFont,
  onOverride, onBack, typography, observed, observedArtist, accessible, albumPreference, trackPreference, artistPreference, lyricsTypography, canLookup, onLookup, getToken }: {
  track: PlaybackTrack;
  album: string;
  artist: string;
  recipe: ThemeRecipe;
  fontId: AlbumFont;
  local: ReturnType<typeof useLocalArtwork>;
  override?: ThemeRecipe;
  readingFont: boolean;
  preferReadingFont: boolean;
  onOverride: (theme: ThemeRecipe | undefined) => void;
  onBack: () => void;
  typography?: AlbumTypographyProfile | null;
  observed?: Parameters<typeof typographyPresentation>[5];
  observedArtist?: Parameters<typeof typographyPresentation>[5];
  accessible: boolean;
  albumPreference: ReturnType<typeof useTypographyPreference>;
  trackPreference: ReturnType<typeof useTypographyPreference>;
  artistPreference: ReturnType<typeof useTypographyPreference>;
  lyricsTypography: ReturnType<typeof useLyricTypographyPreferences>;
  canLookup: boolean;
  onLookup: () => void;
  getToken?: () => Promise<string | null>;
}) {
  const [preview, setPreview] = useState<ThemeRecipe>();
  const overrideDialog = useRef<HTMLDialogElement>(null);
  const overrideTrigger = useRef<HTMLButtonElement>(null);
  const demo = track.kind === "demo";
  const theme = preview ?? recipe;
  const coverTheme = preview ?? track.theme;
  const title = preview ? albumLabels[preview] : album;
  const { artwork, reading, unavailable, canReadLettering, retryLettering, scan } = local;
  const palette = !override && artwork?.profile.palette;
  const mascot = palette ? palette.mascot : mascotPalettes[theme];
  const font = albumFonts[preview ? recipeFonts[preview] : fontId];
  const original = demo && hasDemoCover(coverTheme);
  const showCover = demo || Boolean(artwork);
  const originalTheme = !!preview || !override;
  const provenance = !originalTheme ? `Using the ${albumLabels[recipe]} theme for this recording.`
    : demo ? coverTheme === "afterimage" && original ? "The cover’s angles suggest a bold sans."
      : original ? coverTheme === "blue-hour" ? "The cover uses this italic typeface." : "The cover uses this serif typeface."
      : "Display type and palette are assigned to this demo album."
    : artwork ? artwork.embedded ? "The palette comes from the cover embedded in this audio file."
      : "The palette comes from your artwork."
    : unavailable ? "The artwork could not be read. This recording uses the default palette."
    : reading ? "Checking the recording for album artwork…" : "This local recording uses the default palette.";

  const themeStyle: CSSProperties & Record<`--${string}`, string> = {
    "--display": font.family, "--display-style": font.style, "--inspect-mascot": mascot.body,
    ...(palette && {
      "--inspect-surface": palette.surface, "--inspect-panel": `color-mix(in srgb, ${palette.surface} 96%, ${palette.primary})`,
      "--inspect-ink": palette.primary, "--inspect-muted": palette.muted, "--inspect-accent": palette.badge,
      "--inspect-accent-ink": palette.badgeInk, "--inspect-lyric": palette.accent,
      "--inspect-border": palette.border, "--inspect-focus": palette.accent,
    }),
  };

  function chooseOverride(theme: ThemeRecipe | undefined) {
    setPreview(undefined);
    onOverride(theme);
    overrideDialog.current?.close();
  }

  const samples = demo && <fieldset className="album-inspector-samples" aria-label="Preview an album theme">
    {themes.map((choice) => <button type="button" aria-pressed={choice === theme} key={choice}
      onClick={() => setPreview(choice)}>{albumLabels[choice]}</button>)}
  </fieldset>;
  return <section className="album-inspector" aria-labelledby="album-inspector-heading"
    data-theme={theme} data-demo={demo || undefined} style={themeStyle}>
    <div className="album-inspector-layout">
      <header className="album-inspector-heading">
        <h1 id="album-inspector-heading">
          <span className="album-inspector-wide">Album theme inspector</span>
          <span className="album-inspector-narrow">Theme inspector</span>
        </h1>
        <p className="album-inspector-narrow">Palette, type and motion from {title}.</p>
      </header>
      <div className="album-inspector-art">
        {showCover && <figure>
          <Cover theme={coverTheme} preview={artwork?.preview} aspectRatio={artwork?.aspectRatio} />
          <figcaption className="album-inspector-wide">{original ? "Original demo art" : demo ? "Demo art placeholder"
            : artwork?.embedded ? "Embedded cover art" : "Local artwork"}</figcaption>
        </figure>}
        <button className="album-inspector-narrow" type="button" onClick={onBack}>Back to lyrics</button>
      </div>
      <div className="album-inspector-narrow album-inspector-early-samples">{samples}</div>
      <section className="album-inspector-panel album-inspector-type" aria-label="Typography">
        <h2>{title}</h2>
        <MascotStatus state={unavailable ? "error" : reading ? "adapting" : undefined}>
          {provenance}
        </MascotStatus>
        {demo ? <p className="album-font-preview">{font.name}</p> : <>
          <TypographyInspector text={album} getToken={getToken} profile={typography} preference={albumPreference} observed={observed} fallback={fontId} accessible={accessible} provisional={override ? undefined : artwork?.direction} />
          <TypographyInspector text={track.title} titleRole="track-title" profile={typography} preference={trackPreference} observed={observed} fallback={fontId} accessible={accessible}
            provisional={override ? undefined : artwork?.direction} />
          <TypographyInspector text={artist} titleRole="artist-name" profile={typography} preference={artistPreference}
            observed={observedArtist} accessible={accessible} />
          <LyricTypographyInspectors lyricsTypography={lyricsTypography} profile={typography} accessible={accessible} />
          {canLookup && <button type="button" onClick={onLookup}>Check the catalog for this cover</button>}
          {canLookup && <p>Shares a fingerprint of the cover with Chromo.</p>}
          {typography === null && <p>Chromo has no catalog profile for this cover.</p>}
        </>}
        <p>{preferReadingFont ? "Lyrics use your reading font preference."
          : readingFont ? "Lyrics use reading fonts for the scripts in this recording." : "Reading fonts for other scripts"}</p>
        {demo && <div className="album-inspector-direction">
          <p>Timed lines glide upward during playback when motion is enabled. Words fill as they are sung when word timing is available.</p>
        </div>}
        {canReadLettering && !override && <div className="album-inspector-ocr">
          {scan?.kind === "unavailable" && <button type="button" onClick={retryLettering}>Retry cover lettering</button>}
          <p role="status">
            {scan?.kind === "reading" ? "Reading cover lettering on this device…"
              : scan?.kind === "found" ? `Read “${scan.result.text}” on the cover.`
              : scan?.kind === "empty" ? "No clear English lettering found."
              : scan?.kind === "unavailable" ? "Cover lettering could not be read. You can try again."
              : "Cover lettering is analyzed on this device."}
          </p>
          {scan?.kind === "found" && !observed && !typography?.roles["album-title"]?.font && !typography?.roles["album-title"]?.lettering &&
            <p>No reliable album title typeface match was found.</p>}
        </div>}
        <button ref={overrideTrigger} type="button" className="album-inspector-override"
          onClick={() => overrideDialog.current?.showModal()}>Override theme</button>
      </section>
      <section className="album-inspector-panel album-inspector-colors" aria-labelledby="album-inspector-colors">
        <h2 id="album-inspector-colors">Colors</h2>
        <ul className="album-inspector-swatches">
          {colorRoles.map(([label, color]) => <li key={label}>
            <span className="album-inspector-swatch" style={{ backgroundColor: `var(${color})` }} aria-hidden="true" />
            {label}
          </li>)}
        </ul>
        <div className="album-inspector-wide"><InspectorMascot theme={theme} palette={mascot} /></div>
      </section>
      <footer className="album-inspector-wide album-inspector-actions">
        {samples}
        <button type="button" onClick={onBack}>Back to lyrics</button>
      </footer>
    </div>
    <dialog ref={overrideDialog} className="demo-sheet demo-theme-override"
      aria-labelledby="theme-override-title" aria-describedby="theme-override-help"
      onClose={() => overrideTrigger.current?.focus({ preventScroll: true })}>
      <header>
        <h2 id="theme-override-title">Override album theme</h2>
        <button type="button" aria-label="Close theme override" onClick={() => overrideDialog.current?.close()}>
          {closeIcon && <span className="album-inspector-close-icon" style={{ maskImage: `url(${closeIcon})` }} aria-hidden="true" />}
          <span aria-hidden="true">×</span>
        </button>
      </header>
      <p id="theme-override-help">Choose a theme for this recording. The cover artwork stays visible in the player.</p>
      <p className="demo-theme-current">{albumLabels[recipe]} is the current theme{override ? "." : " (automatic)."}</p>
      <div className="demo-theme-choices">
        {themes.filter((choice) => choice !== recipe).map((choice) => <button type="button" key={choice}
          onClick={() => chooseOverride(choice)}>Use {albumLabels[choice]}</button>)}
        {override && <button type="button" onClick={() => chooseOverride(undefined)}>Use automatic theme</button>}
      </div>
    </dialog>
  </section>;
}
