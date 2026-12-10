import type { PlaylistImportError, PlaylistImportResult } from "../shared/playlists";

export const maxPlaylistPagesPerRequest = 20;
// Yield before the API deadline so the browser can request the next batch.
export const playlistBatchBudgetMs = 4000;

export type { PlaylistImportError };

export type PlaylistImport =
  | ({ kind: "imported"; reachedImportLimit?: true } & PlaylistImportResult)
  | { kind: "error"; code: PlaylistImportError };
