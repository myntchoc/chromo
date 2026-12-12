import { z } from "zod";
import { type PlaylistImportResult, type SpotifyGrant, playlistImportRequest, playlistImportResult, playlistOriginUrl, spotifyAuthorizationRequest } from "../../shared/playlists";

const storageKey = "chromo-spotify-import";
const transactionSchema = z.strictObject({
  playlistId: z.string().regex(/^[A-Za-z0-9]{22}$/),
  resource: spotifyAuthorizationRequest.shape.resource,
  sessionId: z.string().min(1).max(180),
  state: spotifyAuthorizationRequest.shape.state,
  verifier: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  issuedAt: z.number().int().nonnegative(),
  refresh: playlistImportResult.optional(),
}).refine(({ playlistId, resource, refresh }) => {
  const origin = refresh?.playlist.origin;
  return !refresh || (origin?.provider === "spotify" && origin.id === playlistId && origin.resource === resource);
});
type Transaction = z.infer<typeof transactionSchema>;
const transactionAgeMs = 10 * 60 * 1000;

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const randomToken = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

export async function prepareSpotifyImport(playlistId: string, sessionId: string, refresh?: PlaylistImportResult, resource?: "album") {
  const verifier = randomToken();
  const state = randomToken();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { transaction: { playlistId, resource, sessionId, state, verifier, issuedAt: Date.now(), refresh }, challenge: base64Url(new Uint8Array(digest)) };
}

export function rememberSpotifyImport(transaction: Transaction, storage: Pick<Storage, "setItem">) {
  storage.setItem(storageKey, JSON.stringify(transactionSchema.parse(transaction)));
}

export function trustedSpotifyAuthorization(value: unknown, state: string, challenge: string): URL {
  const body = z.object({ url: z.string().max(2048) }).safeParse(value);
  const url = body.success ? URL.parse(body.data.url) : null;
  if (url?.origin !== "https://accounts.spotify.com" || url.pathname !== "/authorize" ||
    url.username || url.password || url.hash || url.searchParams.get("state") !== state ||
    url.searchParams.get("code_challenge") !== challenge || url.searchParams.get("code_challenge_method") !== "S256") {
    throw new Error("Spotify authorization could not be verified.");
  }
  return url;
}

function matchingTransaction(raw: string | null, callback: URLSearchParams, sessionId: string, now: number): Transaction {
  let transaction: Transaction;
  try {
    transaction = transactionSchema.parse(JSON.parse(raw ?? "null"));
  } catch {
    throw new Error("This Spotify request is no longer active. Start the import again.");
  }
  const age = now - transaction.issuedAt;
  if (transaction.sessionId !== sessionId || age < 0 || age > transactionAgeMs ||
    callback.getAll("state").length !== 1 || callback.get("state") !== transaction.state) {
    throw new Error("This Spotify authorization does not match the current import. Start again.");
  }
  return transaction;
}

export function spotifyRefreshSnapshot(
  callback: URLSearchParams, sessionId: string, storage: Pick<Storage, "getItem">, now = Date.now(),
): PlaylistImportResult | undefined {
  try {
    return matchingTransaction(storage.getItem(storageKey), callback, sessionId, now).refresh;
  } catch {
    return undefined;
  }
}

export function discardSpotifyImport(storage: Pick<Storage, "removeItem">) {
  storage.removeItem(storageKey);
}

export function consumeSpotifyImport(
  callback: URLSearchParams, sessionId: string, storage: Pick<Storage, "getItem" | "removeItem">, now = Date.now(),
): { url: string; spotifyGrant: SpotifyGrant } {
  const raw = storage.getItem(storageKey);
  discardSpotifyImport(storage);
  const transaction = matchingTransaction(raw, callback, sessionId, now);
  if (callback.has("error")) throw new Error("Spotify authorization was declined or interrupted.");
  const payload = playlistImportRequest.safeParse({
    url: playlistOriginUrl({ provider: "spotify", id: transaction.playlistId, resource: transaction.resource }),
    spotifyGrant: { code: callback.get("code"), verifier: transaction.verifier },
  });
  if (!payload.success || !payload.data.spotifyGrant || callback.getAll("code").length !== 1) {
    throw new Error("Spotify did not return a valid authorization code. Start the import again.");
  }
  return { url: payload.data.url, spotifyGrant: payload.data.spotifyGrant };
}
