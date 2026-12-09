import type { UserId } from "../shared/contracts";
import type { Repository } from "./db/repository";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (character) => character.charCodeAt(0));

export type CursorBinding = {
  namespace: "spotify-import-v1" | "youtube-import-v1";
  owner: UserId;
  playlistId: string;
};

async function cursorHash({ namespace, owner, playlistId }: CursorBinding, cursor: string) {
  const binding = JSON.stringify([namespace, owner, playlistId, cursor]);
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(binding));
  return encode(new Uint8Array(digest));
}

export async function savePlaylistCursor(repository: Repository, binding: CursorBinding, state: { expiresAt: number }) {
  // A database copy alone cannot decrypt the authorization, and a cursor alone contains no provider token.
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const cursor = encode(secret);
  const hash = await cursorHash(binding, cursor);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey("raw", secret, "AES-GCM", false, ["encrypt"]);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(hash) },
    key, encoder.encode(JSON.stringify(state)));
  await repository.saveSpotifyCursor(hash, `${encode(iv)}.${encode(new Uint8Array(ciphertext))}`, new Date(state.expiresAt));
  return cursor;
}

export async function consumePlaylistCursor<T extends { expiresAt: number }>(
  repository: Repository, binding: CursorBinding, cursor: string, schema: { parse: (input: unknown) => T },
) {
  const hash = await cursorHash(binding, cursor);
  const stored = await repository.consumeSpotifyCursor(hash);
  if (!stored) return undefined;
  try {
    const [iv, ciphertext, extra] = stored.split(".");
    if (!iv || !ciphertext || extra !== undefined) return undefined;
    const key = await crypto.subtle.importKey("raw", decode(cursor), "AES-GCM", false, ["decrypt"]);
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(iv), additionalData: encoder.encode(hash) },
      key, decode(ciphertext));
    const state = schema.parse(JSON.parse(decoder.decode(plaintext)));
    return state.expiresAt > Date.now() ? state : undefined;
  } catch {
    return undefined;
  }
}
