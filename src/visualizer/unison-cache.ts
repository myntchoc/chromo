import type { UnisonLookupRequest, UnisonLookupResult } from "../../shared/lyric-lookup";

type CachedMatch = Extract<UnisonLookupResult, { kind: "match" }> & { etag: string };
const retentionMs = 15 * 60 * 1000;
const capacity = 8;

export function unisonCacheKey(assetId: string, recording: UnisonLookupRequest): string {
  return JSON.stringify([assetId, recording.isrc, recording.title, recording.artist, recording.durationMs]);
}

export function createUnisonCache(now = Date.now) {
  const entries = new Map<string, { match: CachedMatch; expires: number }>();
  let generation = 0;

  function prune() {
    for (const [key, value] of entries) {
      if (value.expires <= now()) entries.delete(key);
    }
  }

  return {
    get generation() { return generation; },
    get size() { prune(); return entries.size; },
    read(key: string) { prune(); return entries.get(key)?.match; },
    write(key: string, match: CachedMatch, requestedGeneration: number) {
      if (requestedGeneration !== generation) return;
      prune();
      entries.delete(key);
      entries.set(key, { match, expires: now() + retentionMs });
      const oldest = entries.keys().next().value;
      if (entries.size > capacity && oldest !== undefined) entries.delete(oldest);
    },
    remove(key: string) { entries.delete(key); },
    clear() { entries.clear(); generation += 1; },
  };
}

export type UnisonCache = ReturnType<typeof createUnisonCache>;
