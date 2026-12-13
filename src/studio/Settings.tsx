import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { localAsset } from "../visualizer/Artwork";
import { onlineLyricProviders, unconfiguredLyricProviders } from "../visualizer/lyric-providers";
import type { LyricAccess } from "../visualizer/remote-lyrics";
import type { UnisonCache } from "../visualizer/unison-cache";
import { defaultPreferences, lyricProviderId, type LyricProviderId, themeIntensity } from "../../shared/contracts";
import type { useStudioPreferences } from "./preferences";

const providerLabels: Record<LyricProviderId, string> = {
  "demo-studio": "Chromo demo lyrics",
  "demo-line": "Chromo demo line edition",
  ...onlineLyricProviders,
  "lrc-red": "lrc.red",
};

const switchOn = localAsset("chromo-setting-switch-on.svg");
const switchOff = localAsset("chromo-setting-switch-off.svg");
const switchStyle: (CSSProperties & Record<`--settings-switch-${string}`, string>) | undefined = switchOn && switchOff ? {
  "--settings-switch-on": `url("${switchOn}")`,
  "--settings-switch-off": `url("${switchOff}")`,
  "--settings-switch-outline": "transparent",
} : undefined;

export function Settings({ controls, signedIn, sessionLoading, hasOverrides, resetOverrides, songSyncFailed, retrySongSync, lyricCache, lyricAccess }: {
  controls: ReturnType<typeof useStudioPreferences>;
  signedIn: boolean;
  sessionLoading: boolean;
  hasOverrides: boolean;
  resetOverrides: () => void;
  songSyncFailed: boolean;
  retrySongSync: () => void;
  lyricCache: UnisonCache;
  lyricAccess: LyricAccess;
}) {
  const { draft, update, ready: preferencesReady, saving, changed, message, save, retry } = controls;
  const ready = !sessionLoading && preferencesReady;
  const ordered = [...draft.providerPriority, ...lyricProviderId.options.filter((id) => !draft.providerPriority.includes(id))];
  const showLrcRed = typeof lyricAccess === "object" && lyricAccess["lrc-red"] === true;
  const visibleOrder = ordered.filter((id): id is LyricProviderId =>
    Object.hasOwn(providerLabels, id) && (id !== "lrc-red" || showLrcRed));
  const enabledOrder = visibleOrder.filter((id) => !draft.disabledLyricProviders.includes(id));
  const [cacheMessage, setCacheMessage] = useState("");
  const [sourceOrderMessage, setSourceOrderMessage] = useState("");
  const reorderFocus = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    reorderFocus.current?.focus({ preventScroll: true });
    reorderFocus.current = null;
  });

  return <main className="studio-page studio-settings" style={switchStyle}>
    <h1>Settings</h1>
    <form onSubmit={(event) => { event.preventDefault(); if (ready) void save(); }}>
      <div className="studio-settings-grid">
        <fieldset className="studio-card studio-settings-card" disabled={!ready || saving}>
          <legend>Lyrics</legend>
          <label className="studio-toggle">
            <span>Prefer word-by-word timing<small>Provider order breaks ties within each timing tier.</small></span>
            <input type="checkbox" checked={draft.preferWordSync} onChange={(event) => update({ preferWordSync: event.currentTarget.checked })} />
          </label>
          <hr />
          <h2 id="studio-provider-order-heading">Lyric sources in order</h2>
          <ol className="studio-provider-order" aria-labelledby="studio-provider-order-heading">
            {visibleOrder.map((id) => {
              const name = providerLabels[id];
              const enabled = !draft.disabledLyricProviders.includes(id);
              const position = enabledOrder.indexOf(id);
              const lookupStatus = id === "lrclib" || id === "unison" || id === "lrc-red"
                ? !signedIn ? sessionLoading ? "" : "Sign in to check lookup access."
                  : lyricAccess === "checking" ? "Checking lookup access…"
                  : lyricAccess === "unknown" ? "Lookup access could not be checked."
                  : lyricAccess[id] ? "Lookup available for your account." : "Lookup unavailable for this session."
                : "";
              return <li key={id}>
                <label className="studio-toggle"><span>
                  <span id={`studio-source-${id}`}>{name}</span>
                  {lookupStatus && <small id={`studio-source-${id}-access`}>{lookupStatus}</small>}
                </span>
                  <input type="checkbox" checked={enabled} aria-labelledby={`studio-source-${id}`}
                    aria-describedby={lookupStatus ? `studio-source-${id}-access` : undefined} onChange={(event) => update({
                    disabledLyricProviders: event.currentTarget.checked
                      ? draft.disabledLyricProviders.filter((provider) => provider !== id)
                      : [...draft.disabledLyricProviders, id],
                  })} />
                </label>
                <div className="studio-provider-move">
                  {[-1, 1].map((direction) => {
                    const target = enabled ? enabledOrder[position + direction] : undefined;
                    const label = `Move ${name} ${direction < 0 ? "up" : "down"}`;
                    return <button key={direction} type="button" aria-label={label} title={label} aria-disabled={!target}
                      onClick={(event) => {
                        if (!target) return;
                        reorderFocus.current = event.currentTarget;
                        const priority = visibleOrder.map((provider) => provider === id ? target : provider === target ? id : provider);
                        update({ providerPriority: [...priority, ...ordered.filter((provider) => !Object.hasOwn(providerLabels, provider))].slice(0, 20) });
                        setSourceOrderMessage(`${name} moved to position ${position + direction + 1} among enabled sources.`);
                      }}>{direction < 0 ? "↑" : "↓"}</button>;
                  })}
                </div>
              </li>;
            })}
          </ol>
          <p role="status" className="studio-source-order-status">{sourceOrderMessage}</p>
          <details>
            <summary>Other lyric sources</summary>
            <ul>{unconfiguredLyricProviders.map((label) => <li key={label}>{label} · Not configured</li>)}</ul>
          </details>
          <label htmlFor="studio-default-offset">Default timing offset</label>
          <input id="studio-default-offset" type="range" min={-30_000} max={30_000} step={1}
            aria-valuetext={`${draft.manualLyricOffsetMs} milliseconds`} value={draft.manualLyricOffsetMs}
            onChange={(event) => update({ manualLyricOffsetMs: event.currentTarget.valueAsNumber })} />
          <output htmlFor="studio-default-offset">{draft.manualLyricOffsetMs} ms</output>
        </fieldset>
        <fieldset className="studio-card studio-settings-card" disabled={!ready || saving}>
          <legend>Appearance and data</legend>
          <label className="studio-toggle">
            <span>Reduce motion<small>Keep lyrics still while timing highlights update.</small></span>
            <input type="checkbox" checked={draft.reducedMotion} onChange={(event) => update({ reducedMotion: event.currentTarget.checked })} />
          </label>
          <hr />
          <label className="studio-toggle">
            <span>High contrast<small>Darken the background behind lyrics. Your device’s high contrast setting also applies.</small></span>
            <input type="checkbox" checked={draft.highContrast} onChange={(event) => update({ highContrast: event.currentTarget.checked })} />
          </label>
          <details className="studio-font-settings">
            <summary>Font fallback</summary>
            <label className="studio-toggle">
              <span>Use a reading font for all lyrics<small>Use Noto Sans and fallback fonts for wider script coverage.</small></span>
              <input type="checkbox" checked={draft.preferReadingFont} onChange={(event) => update({ preferReadingFont: event.currentTarget.checked })} />
            </label>
          </details>
          <hr />
          <label htmlFor="studio-intensity">Album background intensity</label>
          <select id="studio-intensity" value={draft.themeIntensity} onChange={(event) => {
            const value = themeIntensity.safeParse(event.currentTarget.value);
            if (value.success) update({ themeIntensity: value.data });
          }}>
            <option value="auto">Automatic</option>
            <option value="low">Low</option>
            <option value="high">High</option>
          </select>
          <hr />
          <h2>Cache and attribution</h2>
          <p>Chromo can reuse recent Unison lyrics in this tab after checking for updates. Source credits appear alongside the lyrics.</p>
          <div className="studio-actions">
            <button type="button" onClick={() => {
              const hadLyrics = lyricCache.size > 0;
              lyricCache.clear();
              setCacheMessage(hadLyrics ? "Lyric cache cleared." : "The lyric cache is empty.");
            }}>Clear cache</button>
            <button type="button" disabled={!hasOverrides} onClick={resetOverrides}>Reset song overrides</button>
            <button type="button" onClick={() => update(defaultPreferences)}>Restore defaults</button>
          </div>
          <p role="status" className="studio-cache-status">{cacheMessage}</p>
        </fieldset>
      </div>
      <div className="studio-settings-footer">
        {!sessionLoading && <p>{signedIn ? "Save changes to your Chromo account." : "Save changes in this browser or sign in to sync settings."}</p>}
        <button type="submit" className="demo-primary" disabled={!ready}
          aria-disabled={!changed || saving}>{saving ? "Saving…" : "Save settings"}</button>
        {!ready && message && <button type="button" onClick={retry}>Retry</button>}
        {songSyncFailed && <>
          <p role="status">Song overrides couldn’t sync to your Chromo account.</p>
          <button type="button" onClick={retrySongSync}>Retry song sync</button>
        </>}
        <a href="/account">Account</a>
        <p role="status">{sessionLoading ? "Checking your Chromo account…" : message || (!ready ? "Loading account settings…" : "")}</p>
      </div>
    </form>
  </main>;
}
