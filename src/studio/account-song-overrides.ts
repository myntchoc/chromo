import { demoSongSources, savedSongOverrides, type SongOverridePatch, songOverridePatch, type SongOverrideValues, songThemes } from "../../shared/song-overrides";
import { readSessionToken } from "../session-token";
import type { SongOptions } from "../visualizer/source-options";

export type SongOptionsByTrack = Record<string, SongOptions>;
export type ReadSongToken = () => Promise<string | null>;

export async function accountSongOverrides(getToken: ReadSongToken, signal: AbortSignal, body?: {
  changes: SongOverridePatch; initialize?: true;
}, transport = fetch) {
  const token = await readSessionToken(getToken, signal);
  if (!token) throw new Error("The Chromo session expired.");
  signal.throwIfAborted();
  const response = await transport("/api/song-overrides", {
    method: body ? "PATCH" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(body && { "content-type": "application/json" }) },
    body: body && JSON.stringify(body), credentials: "same-origin", redirect: "error", signal,
  });
  if (!response.ok) throw new Error("Account song overrides are unavailable.");
  const payload: unknown = await response.json();
  signal.throwIfAborted();
  return savedSongOverrides.parse(payload);
}

export function songOverrideChanges(assetId: string, before: SongOptions, after: SongOptions): SongOverridePatch {
  if (!Object.hasOwn(demoSongSources, assetId)) return {};
  const sources = demoSongSources[assetId] ?? [];
  const fields: SongOverridePatch = {};
  if (before.theme !== after.theme) fields[`${assetId}:theme`] = after.theme ?? null;
  if (sources.length && before.pin !== after.pin && (!after.pin || sources.includes(after.pin)) &&
      !(before.pin === before.imported?.id && before.imported && !after.imported && !after.pin)) {
    fields[`${assetId}:pin`] = after.pin ?? null;
  }
  for (const source of sources) {
    if (assetId === "postcard") continue;
    const offset = after.offsets?.[source];
    if (before.offsets?.[source] !== offset) fields[`${assetId}:offset:${source}`] = offset ?? null;
  }
  return fields;
}

export function cachedSongOverrideValues(options: SongOptionsByTrack): SongOverrideValues {
  const result: SongOverrideValues = {};
  for (const [asset, song] of Object.entries(options)) {
    for (const [key, value] of Object.entries(songOverrideChanges(asset, {}, song))) {
      if (value !== null) result[key] = value;
    }
  }
  return result;
}

export function applySongOverrideValues(current: SongOptionsByTrack, values: SongOverrideValues, pending: SongOverridePatch): SongOptionsByTrack {
  const fields = { ...values, ...pending };
  const next = { ...current };
  for (const [asset, sources] of Object.entries(demoSongSources)) {
    const remembered = current[asset];
    const imported = remembered?.imported;
    const theme = songThemes.safeParse(fields[`${asset}:theme`]);
    const pin = fields[`${asset}:pin`];
    const offsets: Record<string, number> = {};
    for (const source of sources) {
      const offset = fields[`${asset}:offset:${source}`];
      if (typeof offset === "number") offsets[source] = offset;
    }
    const importedOffset = imported && remembered?.offsets?.[imported.id];
    if (imported && importedOffset !== undefined) offsets[imported.id] = importedOffset;
    next[asset] = { imported, offsets, theme: theme.success ? theme.data : undefined,
      pin: imported && remembered?.pin === imported.id ? imported.id : typeof pin === "string" ? pin : undefined };
  }
  return next;
}

export function readPendingSongOverrides(storage: Storage | undefined, prefix: string, fields: readonly string[]): SongOverridePatch {
  if (!storage) return {};
  const pending: SongOverridePatch = {};
  for (const field of fields) {
    try {
      const saved = storage.getItem(prefix + field);
      if (saved === null) continue;
      const entry: unknown = JSON.parse(saved);
      const patch = songOverridePatch.safeParse({ [field]: entry });
      if (patch.success) Object.assign(pending, patch.data);
    } catch { /* An invalid or inaccessible entry can be skipped. */ }
  }
  return pending;
}
