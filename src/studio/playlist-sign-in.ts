import { parsePlaylistLink, playlistOriginUrl } from "../../shared/playlists";

export const playlistSignInPath = "/account?from=playlist-import";
export const playlistResumePath = "/import?resume=1";
const key = "chromo-playlist-sign-in";
const maxAge = 10 * 60 * 1000;

export function rememberPlaylistForSignIn(input: string) {
  try {
    sessionStorage.removeItem(key);
    const url = playlistOriginUrl(parsePlaylistLink(input));
    sessionStorage.setItem(key, JSON.stringify({ url, issuedAt: Date.now() }));
  } catch {
    // Sign-in still works if the link is invalid or this browser blocks storage.
  }
}

export function consumePlaylistAfterSignIn(): string | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    if (!raw) return;
    const draft: unknown = JSON.parse(raw);
    if (!draft || typeof draft !== "object" || !("url" in draft) || !("issuedAt" in draft) ||
      typeof draft.url !== "string" || typeof draft.issuedAt !== "number" || !Number.isInteger(draft.issuedAt)) return;
    const age = Date.now() - draft.issuedAt;
    if (age < 0 || age > maxAge) return;
    return playlistOriginUrl(parsePlaylistLink(draft.url));
  } catch {
    return undefined;
  }
}
