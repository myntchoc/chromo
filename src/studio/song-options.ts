import { useEffect, useRef, useState } from "react";
import { demoSongSources, type SongOverridePatch, songOverrideFields, type SavedSongOverrides } from "../../shared/song-overrides";
import { demoSources, demoTracks } from "../visualizer/demo";
import { isThemeRecipe } from "../visualizer/palette";
import { maxTimingOffsetMs, type SongOptions, sourceOffset, type SourceUpdate } from "../visualizer/source-options";
import { accountSongOverrides, applySongOverrideValues, cachedSongOverrideValues, readPendingSongOverrides, type ReadSongToken,
  songOverrideChanges, type SongOptionsByTrack } from "./account-song-overrides";

const bundledSources = new Map(demoTracks.map((track) => [track.id, demoSources(track).map(({ id }) => id)]));
type SongStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function songOptionsPrefix(accountId?: string): string {
  const scope = accountId ? `account:${encodeURIComponent(accountId)}` : "guest";
  return `chromo:song:v1:${scope}:`;
}

function getLocalStorage(): Storage | undefined {
  try { return window.localStorage; } catch { return undefined; }
}

export function readStoredSongOptions(storage: SongStorage, prefix: string, assetId: string): SongOptions {
  const sources = bundledSources.get(assetId);
  if (!sources) return {};
  const key = `${prefix}${assetId}:`;
  const offsets: Record<string, number> = {};
  try {
    const savedPin = storage.getItem(`${key}pin`);
    const theme = storage.getItem(`${key}theme`);
    for (const sourceId of sources) {
      const value = storage.getItem(`${key}offset:${sourceId}`);
      const offset = Number(value);
      if (value === String(offset) && Number.isInteger(offset) && Math.abs(offset) <= maxTimingOffsetMs) {
        offsets[sourceId] = offset;
      }
    }
    return { pin: savedPin && sources.includes(savedPin) ? savedPin : undefined, offsets, ...(isThemeRecipe(theme) && { theme }) };
  } catch {
    return {};
  }
}

export function saveStoredSongOptions(storage: SongStorage, prefix: string, assetId: string, before: SongOptions, after: SongOptions) {
  const sources = bundledSources.get(assetId);
  if (!sources) return;
  const key = `${prefix}${assetId}:`;
  function write(suffix: string, value?: string) {
    try {
      if (value === undefined) storage.removeItem(`${key}${suffix}`);
      else storage.setItem(`${key}${suffix}`, value);
    } catch {
      // Playback still uses the in-memory settings when browser storage is unavailable.
    }
  }
  if (before.pin !== after.pin) write("pin", after.pin && sources.includes(after.pin) ? after.pin : undefined);
  if (before.theme !== after.theme) write("theme", after.theme);
  for (const sourceId of sources) {
    const value = sourceOffset(after, sourceId);
    if (sourceOffset(before, sourceId) !== value) write(`offset:${sourceId}`, value?.toString());
  }
}

export function useSongOptions(accountId?: string, getToken?: ReadSongToken) {
  const prefix = songOptionsPrefix(accountId);
  const pendingPrefix = `${prefix}pending:`;
  const [storage] = useState(getLocalStorage);
  const [initialPending] = useState(() => readPendingSongOverrides(storage, pendingPrefix, songOverrideFields));
  const [initialOptions] = useState<SongOptionsByTrack>(() => storage
    ? Object.fromEntries(demoTracks.map(({ id }) => [id, readStoredSongOptions(storage, prefix, id)])) : {});
  const synced = useRef(cachedSongOverrideValues(initialOptions));
  const [options, setOptions] = useState(() => accountId && getToken
    ? applySongOverrideValues(initialOptions, synced.current, initialPending) : initialOptions);
  const live = useRef(options);
  const pending = useRef(initialPending);
  const send = useRef<(refresh?: boolean) => void>(null);
  const [syncFailed, setSyncFailed] = useState(false);

  useEffect(() => {
    if (!getToken || !accountId) return;
    const readToken = getToken;
    const controller = new AbortController();
    let saved: SavedSongOverrides | undefined;
    let refresh = true;
    let busy = false;
    let timer = 0;
    const requestSignal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);

    async function run() {
      if (refresh || !saved) {
        refresh = false;
        saved = await accountSongOverrides(readToken, requestSignal());
        if (!saved.initialized && !controller.signal.aborted) {
          const legacy = synced.current;
          if (Object.keys(legacy).length) {
            saved = await accountSongOverrides(readToken, requestSignal(), { changes: legacy, initialize: true });
          }
        }
      }
      while (!controller.signal.aborted && Object.keys(pending.current).length) {
        const changes = { ...pending.current };
        saved = await accountSongOverrides(readToken, requestSignal(), { changes });
        if (controller.signal.aborted) return;
        for (const [field, value] of Object.entries(changes)) {
          if (pending.current[field] !== value) continue;
          delete pending.current[field];
          try {
            if (storage?.getItem(pendingPrefix + field) === JSON.stringify(value)) storage.removeItem(pendingPrefix + field);
          } catch { /* The acknowledged change is already saved to the account. */ }
        }
      }
      if (controller.signal.aborted) return;
      synced.current = saved.overrides;
      const next = applySongOverrideValues(live.current, saved.overrides, pending.current);
      live.current = next;
      setOptions(next);
      setSyncFailed(false);
      if (storage) {
        const cached = applySongOverrideValues({}, saved.overrides, pending.current);
        for (const [asset, options] of Object.entries(cached)) {
          saveStoredSongOptions(storage, prefix, asset, readStoredSongOptions(storage, prefix, asset), options);
        }
      }
    }

    function start() {
      if (busy || controller.signal.aborted) return;
      busy = true;
      let failed = false;
      void run().catch(() => {
        failed = true;
        if (!controller.signal.aborted) setSyncFailed(true);
      }).finally(() => {
        busy = false;
        if (!failed && (refresh || Object.keys(pending.current).length)) start();
      });
    }

    function refreshAccount() {
      refresh = true;
      start();
    }
    send.current = (withRead) => {
      window.clearTimeout(timer);
      if (withRead) refreshAccount();
      else timer = window.setTimeout(start, 120);
    };
    window.addEventListener("online", refreshAccount);
    window.addEventListener("focus", refreshAccount);
    start();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("online", refreshAccount);
      window.removeEventListener("focus", refreshAccount);
      send.current = null;
    };
  }, [accountId, getToken, pendingPrefix, prefix, storage]);

  useEffect(() => {
    if (!storage) return;
    function sync(event: StorageEvent) {
      if (event.storageArea !== storage || (event.key !== null && !event.key.startsWith(prefix))) return;
      if (accountId && getToken) {
        if (event.key === null || !event.key.startsWith(pendingPrefix)) send.current?.(true);
        return;
      }
      const next = { ...live.current };
      for (const { id } of demoTracks) {
        if (event.key !== null && !event.key.startsWith(`${prefix}${id}:`)) continue;
        const remembered = next[id];
        const saved = readStoredSongOptions(storage, prefix, id);
        const importedId = remembered?.imported?.id;
        const importedOffset = sourceOffset(remembered ?? {}, importedId);
        next[id] = {
          ...saved,
          imported: remembered?.imported,
          pin: importedId && remembered?.pin === importedId ? importedId : saved.pin,
          offsets: { ...saved.offsets, ...(importedId && importedOffset !== undefined ? { [importedId]: importedOffset } : {}) },
        };
      }
      live.current = next;
      setOptions(next);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [accountId, getToken, pendingPrefix, prefix, storage]);

  function queue(changes: SongOverridePatch) {
    if (!accountId || !getToken || !Object.keys(changes).length) return;
    Object.assign(pending.current, changes);
    for (const [field, value] of Object.entries(changes)) {
      try { storage?.setItem(pendingPrefix + field, JSON.stringify(value)); }
      catch { /* The current tab can still retry. */ }
    }
    send.current?.();
  }

  function change(assetId: string, update: SourceUpdate) {
    const before = live.current[assetId] ?? {};
    const after = update(before);
    const account = Boolean(accountId && getToken);
    if (storage && !account) saveStoredSongOptions(storage, prefix, assetId, before, after);
    let effective = after;
    if (account && before.imported && before.pin === before.imported.id && !after.imported && !after.pin) {
      const field = `${assetId}:pin`;
      const pinned = Object.hasOwn(pending.current, field) ? pending.current[field] : synced.current[field];
      if (typeof pinned === "string") effective = { ...after, pin: pinned };
    }
    const next = { ...live.current, [assetId]: effective };
    live.current = next;
    setOptions(next);
    if (Object.hasOwn(demoSongSources, assetId)) queue(songOverrideChanges(assetId, before, after));
  }

  function reset() {
    const next: Record<string, SongOptions> = {};
    for (const [assetId, before] of Object.entries(live.current)) {
      if (storage && !(accountId && getToken)) saveStoredSongOptions(storage, prefix, assetId, before, {});
      if (before.imported || before.embedded) next[assetId] = { imported: before.imported, embedded: before.embedded };
    }
    live.current = next;
    setOptions(next);
    queue(Object.fromEntries(songOverrideFields.map((key) => [key, null])));
  }

  function discard(assetId: string) {
    if (!Object.hasOwn(live.current, assetId) || Object.hasOwn(demoSongSources, assetId)) return;
    const next = { ...live.current };
    delete next[assetId];
    live.current = next;
    setOptions(next);
  }

  const hasOverrides = Object.values(options).some(({ pin, offsets, theme }) => pin !== undefined || theme !== undefined || Object.keys(offsets ?? {}).length > 0);
  return { options, change, reset, discard, hasOverrides, syncFailed, retrySync: () => send.current?.(true) };
}
