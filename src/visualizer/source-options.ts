import { maxTimingOffsetMs } from "../../shared/song-overrides";
import type { ThemeRecipe } from "./palette";
import type { LyricCandidate } from "./sources";

export { maxTimingOffsetMs };

export type SourceOptions = {
  pin?: string;
  offsets?: Readonly<Record<string, number>>;
  imported?: LyricCandidate;
  embedded?: LyricCandidate;
};
export type SongOptions = SourceOptions & { theme?: ThemeRecipe };
export type SourceUpdate = (previous: SongOptions) => SongOptions;
export type ChangeSourceOptions = (update: SourceUpdate) => void;

export function sourceOffset(options: SourceOptions, sourceId?: string): number | undefined {
  const value = sourceId ? options.offsets?.[sourceId] : undefined;
  return typeof value === "number" ? value : undefined;
}

export function changeSourceOffset(options: SongOptions, sourceId: string, offset?: number): SongOptions {
  if (offset !== undefined && !Number.isFinite(offset)) return options;
  const offsets = { ...options.offsets };
  if (offset === undefined) delete offsets[sourceId];
  else offsets[sourceId] = Math.min(maxTimingOffsetMs, Math.max(-maxTimingOffsetMs, Math.round(offset)));
  return { ...options, offsets };
}

export function removeImportedLyrics(options: SongOptions): SongOptions {
  if (!options.imported) return options;
  const id = options.imported.id;
  return {
    ...changeSourceOffset(options, id), imported: undefined,
    pin: options.pin === id ? undefined : options.pin,
  };
}
