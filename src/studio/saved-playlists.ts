import { savedPlaylistsPage, type SavedPlaylist } from "../../shared/playlists";
import { readSessionToken } from "../session-token";

type ReadToken = () => Promise<string | null>;
export type PlaylistChange = SavedPlaylist | { key: string };

async function playlistRequest(getToken: ReadToken, query: URLSearchParams, signal: AbortSignal, options?: RequestInit) {
  const token = await readSessionToken(getToken, signal);
  signal.throwIfAborted();
  if (!token) throw new Error("Sign in again to sync your playlists.");
  const headers = new Headers(options?.headers);
  headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(`/api/playlists/saved?${query}`, { ...options, headers, redirect: "error", signal });
  if (!response.ok) throw new Error("Chromo could not sync your saved playlists.");
  return response;
}

export async function readAccountPlaylists(getToken: ReadToken, signal: AbortSignal) {
  const query = new URLSearchParams();
  const items: SavedPlaylist[] = [];
  for (;;) {
    const response = await playlistRequest(getToken, query, signal);
    const page = savedPlaylistsPage.parse(await response.json());
    items.push(...page.items);
    if (!page.after) return items;
    if (page.after === query.get("after")) throw new Error("Saved playlists returned a repeated page.");
    query.set("after", page.after);
  }
}

export async function changeAccountPlaylist(getToken: ReadToken, change: PlaylistChange, lifetime: AbortSignal) {
  const saving = "playlist" in change;
  await playlistRequest(getToken, new URLSearchParams(saving ? {} : { key: change.key }), AbortSignal.any([lifetime, AbortSignal.timeout(10000)]),
    saving ? { method: "PUT", body: JSON.stringify(change), headers: { "content-type": "application/json" } } : { method: "DELETE" });
}
