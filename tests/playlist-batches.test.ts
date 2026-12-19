import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { applePlaylistAlbumReference, maxLivePlaylistEntries, parsePlaylistLink, playlistOriginUrl } from "../shared/playlists";
import { readSessionToken } from "../src/session-token";
import { spotifyRefreshSnapshot } from "../src/studio/spotify-authorization";
import { importPlaylistUrl, SpotifyReturn } from "../src/studio/StudioViews";

const url = "https://music.apple.com/us/playlist/pl.pages";
const link = parsePlaylistLink(url);
const origin = { provider: "apple", id: "pl.pages", storefront: "us" };
const run = (progress?: (count: number) => void) =>
  importPlaylistUrl(url, async () => "fixture", new AbortController().signal, link, undefined, progress);

afterEach(() => { vi.unstubAllGlobals(); });

test("d4d57854: older Apple links recover album identity only for the linked song and storefront", () => {
  for (const storefront of ["us", "jp", "gb"]) for (const id of ["123", "9999999999"]) {
    for (const slug of ["", "album-name/"]) {
      const base = `https://music.apple.com/${storefront}/album/${slug}${id}`;
      const valid = `${base}?i=456`;
      expect(applePlaylistAlbumReference(valid, "456")).toEqual({ provider: "apple", id, storefront });
      expect(applePlaylistAlbumReference(valid, "456", "ca")).toBeUndefined();
      for (const bad of [base, `${base}?i=123`, `${valid}&i=456`]) {
        expect(applePlaylistAlbumReference(bad, "456")).toBeUndefined();
      }
    }
  }
});

test("Spotify album and playlist identities round trip independently", () => {
  for (const id of ["a".repeat(22), "0".repeat(22)]) for (const resource of [undefined, "album"] as const) {
    const origin = { provider: "spotify", id, resource } as const;
    expect(parsePlaylistLink(playlistOriginUrl(origin))).toEqual(origin);
  }
});

test("05e9bb33: Spotify handles blocked storage at both window access and snapshot read", () => {
  for (const reason of ["SecurityError", "InvalidStateError", "QuotaExceededError"]) {
    const blocked = () => { throw new DOMException("blocked", reason); };
    expect(spotifyRefreshSnapshot(new URLSearchParams("state=fixture"), "session", { getItem: blocked })).toBeUndefined();
    vi.stubGlobal("window", { location: { search: "?state=fixture" }, get sessionStorage() { return blocked(); } });
    const html = renderToStaticMarkup(createElement(SpotifyReturn, {
      sessionId: "session", navigate: vi.fn(), getToken: vi.fn(), onImport: vi.fn(), onRestore: vi.fn(),
    }));
    expect(html).toContain("Browser storage is blocked");
    expect(html).not.toContain("Finish playlist import");
  }
});

test("session cancellation dominates both pending and unstarted token reads", async () => {
  for (const early of [true, false]) for (const reason of ["TimeoutError", "AbortError"]) {
    const controller = new AbortController();
    const error = new DOMException("cancelled", reason);
    const token = vi.fn(() => new Promise<string>(() => {}));
    if (early) controller.abort(error);
    const pending = readSessionToken(token, controller.signal);
    if (!early) controller.abort(error);
    await expect(pending).rejects.toBe(error);
    expect(token).toHaveBeenCalledTimes(early ? 0 : 1);
  }
});

test("a1bd277c: page partitions preserve order, duplicates, the exact cap and overflow", async () => {
  const input = Array.from({ length: maxLivePlaylistEntries + 1 }, (_, i) => ({
    id: String(i % 5), source: "apple", title: String(i), availability: i % 2 ? "listed" : "unavailable",
  }));
  for (const sizes of [[1, 2, 3], [5000, 4999], [9999, 1], [1, 9999], [9000, 1001], [10000, 1], Array<number>(200).fill(1)]) {
    let offset = 0;
    const progress: number[] = [];
    let page = 0;
    const fetch = vi.fn(async () => {
      const start = offset;
      const size = sizes[page++];
      if (!size) throw new Error("Unexpected extra request");
      offset += size;
      const last = page === sizes.length;
      return Response.json({ playlist: { title: "Live", origin, entries: input.slice(start, offset) },
        completion: last ? "complete" : "partial", continuation: last ? undefined : { provider: "apple", offset } });
    });
    vi.stubGlobal("fetch", fetch);
    const result = await run((count) => progress.push(count));
    const total = sizes.reduce((a, b) => a + b, 0);
    const expected = input.slice(0, Math.min(total, maxLivePlaylistEntries));
    expect(result.playlist.entries.map((item) => item.title)).toEqual(expected.map((item) => item.title));
    expect(result.playlist.entries.map((item) => item.id)).toEqual(expected.map((item) => item.id));
    expect(result.completion).toBe(total > maxLivePlaylistEntries ? "partial" : "complete");
    expect(Boolean(result.reachedImportLimit)).toBe(total > maxLivePlaylistEntries);
    const prefixSizes = sizes.slice(0, page).map((_, i) => sizes.slice(0, i + 1).reduce((a, b) => a + b));
    if (total <= maxLivePlaylistEntries) prefixSizes.pop();
    expect(progress).toEqual(prefixSizes.map((count) => Math.min(count, maxLivePlaylistEntries)));
  }
});

test("an invalid continuation cannot leak new rows into the last accepted prefix", async () => {
  for (const size of [1, 20, 5000]) for (const invalid of ["origin", "offset", "network", "empty"]) {
    const first = { id: "1", source: "apple", title: "First", availability: "listed" };
    const playlist = { title: "Library", origin, entries: Array(size).fill(first) };
    const continuation = { provider: "apple", offset: size };
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ playlist, completion: "partial", continuation }));
    if (invalid === "network") fetch.mockRejectedValueOnce(new Error("offline"));
    else fetch.mockResolvedValueOnce(Response.json({
      playlist: { ...playlist, origin: invalid === "origin" ? { ...origin, id: "pl.other" } : origin,
        entries: invalid === "empty" ? [] : [{ ...first, title: "Unaccepted" }] },
      completion: "partial", continuation: invalid === "offset" ? continuation : { ...continuation, offset: size + 1 },
    }));
    vi.stubGlobal("fetch", fetch);
    const result = await run();
    expect(result.playlist).toEqual(playlist);
    expect(result.completion).toBe("partial");
    expect(result.warning).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(2);
  }
});

test("dc302c8e: renew once for an explicit session rejection, never on other errors", async () => {
  for (const status of [401, 403, 429]) for (const code of ["authentication_required", "playlist_forbidden"]) {
    const tokens: boolean[] = [];
    const fetch = vi.fn(async () => Response.json({ error: { code } }, { status }));
    vi.stubGlobal("fetch", fetch);
    await expect(importPlaylistUrl(url, async (options) => {
      tokens.push(Boolean(options?.skipCache));
      return "fixture";
    }, new AbortController().signal, link)).rejects.toThrow();
    expect(tokens).toEqual(status === 401 && code === "authentication_required" ? [false, true] : [false]);
    expect(fetch).toHaveBeenCalledTimes(tokens.length);
  }
});
