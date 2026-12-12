import { type ReactNode, useState } from "react";
import { type AudioBands, restingBands, stripeLimits } from "./audio-bands";
import { MascotRig } from "./MascotRig";
import { type MascotPalette, mascotPalettes, type ThemeRecipe } from "./palette";

// Private design exports are served only by Vite's local development server.
const localDesign: readonly string[] = import.meta.env.CHROMO_LOCAL_DESIGN ?? [];

export function localAsset(name: string): string | undefined {
  return localDesign.includes(name) ? `/local-design/${name}` : undefined;
}

export function hasDemoCover(theme: ThemeRecipe) {
  return Boolean(localAsset(`cover-${theme}.png`));
}

export function preloadDemoCover(theme: ThemeRecipe) {
  const source = localAsset(`cover-${theme}.png`);
  if (!source) return;
  const image = new Image();
  image.src = source;
  return image.decode().catch(() => {});
}

export function Cover({ theme, preview, aspectRatio, onError }: {
  theme: string; preview?: string; aspectRatio?: number; onError?: () => void;
}) {
  const src = preview ?? localAsset(`cover-${theme}.png`);
  return <span className="demo-cover" data-cover={theme} data-local-cover={Boolean(preview) || undefined}
    aria-hidden="true" style={aspectRatio ? { aspectRatio } : undefined}>
    {src && <img key={src} src={src} alt="" width="228" height="228" onError={onError} />}
  </span>;
}

export function Mascot() {
  const icon = localAsset("chromo-icon-40.svg");
  return icon ? <img src={icon} width="40" height="23" alt="" /> : null;
}

export function PlayerNavIcon({ item }: { item: "library" | "settings" }) {
  const icon = localAsset(`chromo-nav-${item}.svg`);
  return icon ? <img className="studio-player-nav-icon" src={icon} width={20} height={20} alt="" /> : null;
}

const compact = localAsset("chromo-compact-96.svg");
const docked = localAsset("chromo-docked-54.svg");
export const mascotDesktop = "(min-width: 961px)";

export function PlaybackMascot({ theme, palette = mascotPalettes[theme], bands }: {
  theme: ThemeRecipe;
  palette?: MascotPalette;
  bands: AudioBands;
}) {
  const compactFallback = localAsset(`chromo-compact-96-${theme}.svg`);
  const dockedFallback = localAsset(`chromo-docked-54-${theme}.svg`);
  if (!compact && !docked && !compactFallback && !dockedFallback) {
    return <span className="demo-audio-levels" aria-hidden="true">
      {stripeLimits.map(({ name }, index) => <span key={name} data-band={name}
        style={{ transform: `scaleY(${0.25 + (bands[index] ?? 0) * 0.75})` }} />)}
    </span>;
  }
  return <div className="demo-mascot" aria-hidden="true">
    <div className="demo-mascot-compact">
      <MascotRig source={compact} fallback={compactFallback} width={96} height={55} palette={palette} bands={bands} />
    </div>
    <div className="demo-mascot-docked">
      <MascotRig source={docked} fallback={dockedFallback} width={54} height={31} palette={palette} bands={restingBands} />
    </div>
  </div>;
}

export function InspectorMascot({ theme, palette }: { theme: ThemeRecipe; palette: MascotPalette }) {
  const fallback = localAsset(`chromo-docked-54-${theme}.svg`);
  return (docked || fallback) ? <div className="album-inspector-mascot">
    <MascotRig source={docked} fallback={fallback} width={54} height={31} palette={palette} bands={restingBands} />
    <p>Chromo takes the album colors. Its eye and outline stay readable.</p>
  </div> : null;
}

export type MascotState = "searching" | "adapting" | "importing" | "word-found" | "line-found" | "missing" | "error";

export function MascotStatus({ id, state, children }: { id?: string; state?: MascotState; children: ReactNode }) {
  const src = state && localAsset(`chromo-${state}.svg`);
  return <div className={src ? "mascot-status" : undefined}>
    {src && <img src={src} width={150} height={102} alt="" data-mascot-state={state} />}
    <p id={id} role="status">{children}</p>
  </div>;
}

export function FullscreenMotif({ theme }: { theme: ThemeRecipe }) {
  const src = localAsset(`cover-fullscreen-${theme}.svg`);
  const [failed, setFailed] = useState<string>();
  if (!src || src === failed) return null;
  return <img className="demo-fullscreen-motif" src={src} width={505} height={640} alt="" onError={() => setFailed(src)} />;
}

export function ExpandIcon() {
  const src = localAsset("chromo-expand-20.svg");
  return src ? <span className="demo-asset-icon" aria-hidden="true"
    style={{ maskImage: `url("${src}")` }} /> : <span aria-hidden="true">⛶</span>;
}
