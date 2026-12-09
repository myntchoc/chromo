import { z } from "zod";
import { youtubeReadScope } from "../shared/playlists";
import type { PlaylistImport, PlaylistImportError } from "./playlist-import";
import { importYoutubePlaylist } from "./youtube-playlists";

const accessToken = z.string().regex(/^[A-Za-z0-9._~+/=-]{1,4096}$/);
const tokenResponse = z.object({
  access_token: accessToken,
  expires_in: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  scope: z.literal(youtubeReadScope),
  token_type: z.literal("Bearer"),
});
export const youtubeImportState = z.strictObject({
  accessToken,
  expiresAt: z.number().int().positive(),
  pageToken: z.string().min(1).max(1024).optional(),
});
type YoutubeImportState = z.infer<typeof youtubeImportState>;
type CodeResult = { state: YoutubeImportState } | { code: PlaylistImportError };

export async function exchangeYoutubeCode(
  code: string, origin: string, oauth: { clientId: string; secret: string },
  fetcher = fetch, signal = AbortSignal.timeout(8000),
): Promise<CodeResult> {
  const started = Date.now();
  try {
    const response = await fetcher(new URL("https://oauth2.googleapis.com/token"), {
      method: "POST", redirect: "error", signal,
      headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: oauth.clientId, client_secret: oauth.secret, redirect_uri: origin, grant_type: "authorization_code",
      }),
    });
    if (response.status === 429) return { code: "provider_rate_limited" };
    if (response.status === 400 || response.status === 401) {
      const error: unknown = await response.json().catch(() => null);
      return { code: error && typeof error === "object" && "error" in error && error.error === "invalid_grant"
        ? "youtube_reauthorize" : "provider_credentials_rejected" };
    }
    if (!response.ok) return { code: "provider_unavailable" };
    const decoded = tokenResponse.safeParse(await response.json());
    if (!decoded.success) return { code: "youtube_reauthorize" };
    return { state: { accessToken: decoded.data.access_token, expiresAt: started + Math.min(600, decoded.data.expires_in) * 1000 } };
  } catch {
    return { code: "provider_unavailable" };
  }
}

export async function readAuthorizedYoutubePlaylist(
  id: string, state: YoutubeImportState, fetcher: typeof fetch | undefined, signal: AbortSignal,
  saveCursor?: (state: YoutubeImportState) => Promise<string>,
): Promise<PlaylistImport> {
  if (state.expiresAt <= Date.now()) return { kind: "error", code: "youtube_reauthorize" };
  const result = await importYoutubePlaylist(id, { accessToken: state.accessToken }, fetcher, signal, state.pageToken);
  if (result.kind !== "imported" || result.continuation?.provider !== "youtube" || !("pageToken" in result.continuation)) return result;
  const pageToken = result.continuation.pageToken;
  if (state.expiresAt <= Date.now()) return { ...result, continuation: undefined, issue: "youtube_reauthorize" };
  try {
    signal.throwIfAborted();
    if (saveCursor) {
      const cursor = await saveCursor({ ...state, pageToken });
      return { ...result, continuation: { provider: "youtube", cursor } };
    }
  } catch {
    // The metadata already read can still be shown if the continuation could not be stored.
  }
  return { ...result, continuation: undefined, issue: "provider_unavailable" };
}
