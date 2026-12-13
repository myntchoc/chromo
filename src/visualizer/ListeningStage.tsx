import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import type { PreferencesPatch } from "../../shared/contracts";
import type { useStudioPreferences } from "../studio/preferences";
import { type ArtworkProfile, backdropTones, type listeningColors, type ThemeRecipe } from "./palette";

export function useStageChrome(player: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const shell = player.current?.closest(".chromo-demo");
    if (!shell || !active || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let timeout = 0;
    function reveal() {
      shell?.removeAttribute("data-idle-chrome");
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        if (!shell?.querySelector(":is(.studio-header, .demo-controls):is(:hover, :focus-within), dialog[open]")) {
          shell?.setAttribute("data-idle-chrome", "");
        }
      }, 4000);
    }
    window.addEventListener("pointermove", reveal);
    window.addEventListener("keydown", reveal);
    window.addEventListener("focusin", reveal);
    reveal();
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("pointermove", reveal);
      window.removeEventListener("keydown", reveal);
      window.removeEventListener("focusin", reveal);
      shell.removeAttribute("data-idle-chrome");
    };
  }, [active, player]);
}

type StageView = "cover" | "lyrics" | "queue";
export type QueueItem = { id: string; title: string; detail?: string; select: () => void };

export type StageSettings = ReturnType<typeof useStudioPreferences>;

export function useStageView(settings?: StageSettings) {
  const [view, setView] = useState<StageView>("lyrics");
  const [size, setSize] = useState(() => {
    try { return localStorage.getItem("chromo-lyric-size") === "large" ? "large" : "standard"; }
    catch { return "standard"; }
  });
  function updateSetting(patch: PreferencesPatch) {
    settings?.update(patch);
  }
  const touch = useRef<{ x: number; y: number }>(null);
  const views: StageView[] = ["cover", "lyrics", "queue"];
  return {
    view,
    size,
    controls: <fieldset className="stage-view-buttons" aria-label="Listening view">
      {views.map((item) => <button key={item} type="button" aria-pressed={view === item}
        onClick={() => setView(item)}>{item === "cover" ? "Artwork" : item === "lyrics" ? "Lyrics" : "Queue"}</button>)}
      {settings && <details className="stage-display-settings">
        <summary aria-label="Lyric and background options">Aa</summary>
        <div className="stage-settings-fields">
          <label>Lyric size <select value={size} onChange={(event) => {
            const value = event.currentTarget.value === "large" ? "large" : "standard";
            setSize(value);
            try { localStorage.setItem("chromo-lyric-size", value); } catch { /* Storage may be unavailable. */ }
          }}><option value="standard">Standard</option><option value="large">Large</option></select></label>
          <label><input type="checkbox" checked={!settings.draft.preferReadingFont}
            onChange={(event) => updateSetting({ preferReadingFont: !event.currentTarget.checked })} /> Album typography</label>
          <label><input type="checkbox" checked={settings.draft.preferWordSync}
            onChange={(event) => updateSetting({ preferWordSync: event.currentTarget.checked })} /> Prefer word-synced lyrics</label>
          <label><input type="checkbox" checked={!settings.draft.reducedMotion}
            onChange={(event) => updateSetting({ reducedMotion: !event.currentTarget.checked })} /> Background motion</label>
          <label>Background intensity <select value={settings.draft.themeIntensity}
            onChange={(event) => {
              const value = event.currentTarget.value;
              if (value === "low" || value === "auto" || value === "high") updateSetting({ themeIntensity: value });
            }}>
            <option value="low">Low</option><option value="auto">Automatic</option><option value="high">High</option>
          </select></label>
          <button type="button" disabled={!settings.ready || !settings.changed || settings.saving}
            onClick={() => void settings.save()}>Save preferences</button>
          {settings.message && <small role="status">{settings.message}</small>}
        </div>
      </details>}
    </fieldset>,
    touchHandlers: {
      onTouchStart: (event: React.TouchEvent) => {
        const point = event.touches.length === 1 ? event.touches[0] : undefined;
        touch.current = point ? { x: point.clientX, y: point.clientY } : null;
      },
      onTouchEnd: (event: React.TouchEvent) => {
        const point = event.changedTouches[0];
        const start = touch.current;
        touch.current = null;
        if (!start || !point || !window.matchMedia("(max-width: 52rem)").matches) return;
        const dx = point.clientX - start.x;
        if (Math.abs(dx) < 65 || Math.abs(point.clientY - start.y) > Math.abs(dx) * .55) return;
        setView((current) => views[views.indexOf(current) + (dx < 0 ? 1 : -1)] ?? current);
      },
    },
  };
}

export function StageControlOptions({ compact, fullscreenControl, visualOptions, children }: {
  compact: boolean; fullscreenControl: ReactNode; visualOptions?: ReactNode; children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const panel = useId();
  useEffect(() => {
    if (!compact) setExpanded(false);
  }, [compact]);
  return <>
    {compact && <button type="button" className="stage-control-toggle" aria-expanded={expanded}
      aria-controls={panel} onClick={() => setExpanded((open) => !open)}>Options</button>}
    <div id={panel} className="stage-control-fields" hidden={compact && !expanded}>
      {visualOptions && <div className="demo-visual-options">{visualOptions}</div>}
      <div className="stage-extra-controls">
        {children}
        {!compact && fullscreenControl}
      </div>
    </div>
    {compact && fullscreenControl}
  </>;
}

export function StageQueue({ items, current, context }: {
  items: QueueItem[]; current: string; context?: ReactNode;
}) {
  return <section className="stage-queue" aria-label="Queue">
    <h2>Queue</h2>
    {context}
    <ol>{items.map((item) => <li key={item.id}>
      <button type="button" aria-current={item.id === current ? "true" : undefined} onClick={item.select}>
        <strong dir="auto">{item.title}</strong>
        {item.detail && <small dir="auto">{item.detail}</small>}
      </button>
    </li>)}</ol>
  </section>;
}

type FieldColors = readonly [string, string, string];
type FieldState = { colors?: FieldColors; phase: number; artwork?: boolean; fading?: boolean; lastCanvas?: HTMLCanvasElement };
const backdropState = new WeakMap<Element, FieldState>();

function paintField(context: CanvasRenderingContext2D, colors: FieldColors, time: number) {
  const { width, height } = context.canvas;
  context.fillStyle = colors[0];
  context.fillRect(0, 0, width, height);
  context.save();
  context.scale(width, height);
  const fields = [
    [colors[1], .12 + .16 * Math.sin(time), .3 + .24 * Math.cos(time * .82), .78, .46, -.36],
    [colors[2], .82 + .24 * Math.cos(time * .72), .25 + .2 * Math.sin(time * .9), .68, .4, -.41],
    [colors[1], .56 + .2 * Math.sin(time * .6), 1.17 + .14 * Math.cos(time * 1.1), .86, .44, .33],
    [colors[2], .22 + .18 * Math.cos(time * .62), -.24 + .12 * Math.sin(time), .68, .4, .27],
  ] as const;
  for (const [color, x, y, wide, tall, tilt] of fields) {
    context.save();
    context.translate(x, y);
    context.rotate(tilt + .17 * Math.sin(time));
    context.scale(wide * (colors[1] === colors[2] ? 1 : .88), tall);
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, color);
    gradient.addColorStop(.36, color);
    gradient.addColorStop(1, `${color}00`);
    context.fillStyle = gradient;
    context.fillRect(-1, -1, 2, 2);
    context.restore();
  }
  context.restore();
}

export function AlbumBackdrop({ recipe, profile, artwork, main, accent, chrome, moving, reducedMotion }: {
  recipe: ThemeRecipe; profile?: ArtworkProfile; artwork: boolean; main: string; accent: string;
  chrome: Pick<ReturnType<typeof listeningColors>, "ink" | "muted">;
  moving: boolean; reducedMotion: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context || window.matchMedia("(forced-colors: active)").matches) return;
    const { colors: next, readable } = backdropTones(recipe, profile, main, accent, chrome);
    const owner = element.closest(".studio-playback") ?? element;
    const state = backdropState.get(owner) ?? { phase: 0 };
    backdropState.set(owner, state);
    const changed = state.colors?.some((color, index) => color !== next[index]);
    const previous = changed && !reducedMotion && !state.fading && artwork === state.artwork && state.colors?.every(readable)
      ? document.createElement("canvas") : undefined;
    if (previous && state.lastCanvas) {
      previous.width = element.width;
      previous.height = element.height;
      previous.getContext("2d")?.drawImage(state.lastCanvas, 0, 0);
    }
    state.colors = next;
    state.artwork = artwork;
    state.lastCanvas = element;
    let frame = 0;
    let last = performance.now();
    const start = last;
    function draw(now: number) {
      if (!context || !element) return;
      if (moving) state.phase += Math.min(now - last, 50) / 5600;
      last = now;
      paintField(context, next, state.phase);
      const fade = previous ? Math.max(0, 1 - (now - start) / 1500) : 0;
      state.fading = Boolean(fade);
      if (fade && previous) {
        context.globalAlpha = fade;
        context.drawImage(previous, 0, 0);
        context.globalAlpha = 1;
      }
      if (moving || fade) frame = requestAnimationFrame(draw);
    }
    draw(start);
    return () => cancelAnimationFrame(frame);
  }, [accent, artwork, chrome, main, moving, profile, recipe, reducedMotion]);

  return <div className="album-backdrop-layer" aria-hidden="true"><canvas ref={canvas} className="album-backdrop" width={320} height={200} /></div>;
}
