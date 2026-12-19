import type { PlaylistImportError, PlaylistImportResult } from "../shared/playlists";

export const maxPlaylistPagesPerRequest = 20;
// Yield before the API deadline so the browser can request the next batch.
export const playlistBatchBudgetMs = 4000;

export type { PlaylistImportError };

export type PlaylistImport =
  | ({ kind: "imported"; reachedImportLimit?: true } & PlaylistImportResult)
  | { kind: "error"; code: PlaylistImportError };

type PlaylistReply = { kind: "ok"; payload: unknown } | { kind: "error"; code: PlaylistImportError };

export async function playlistRequest(
  target: URL, options: RequestInit, fetcher: typeof fetch,
  errors: { unauthorized: PlaylistImportError; badRequest?: PlaylistImportError; forbidden?: (response: Response) => Promise<PlaylistImportError> },
): Promise<PlaylistReply> {
  try {
    const response = await fetcher(target, { ...options, redirect: "error" });
    if (response.ok) return { kind: "ok", payload: await response.json() };
    switch (response.status) {
      case 400: return { kind: "error", code: errors.badRequest ?? "provider_unavailable" };
      case 401: return { kind: "error", code: errors.unauthorized };
      case 403: return { kind: "error", code: errors.forbidden ? await errors.forbidden(response) : "playlist_forbidden" };
      case 404: return { kind: "error", code: "playlist_not_found" };
      case 429: return { kind: "error", code: "provider_rate_limited" };
    }
  } catch {
    // Transport failures and invalid JSON both mean the provider is unavailable.
  }
  return { kind: "error", code: "provider_unavailable" };
}
