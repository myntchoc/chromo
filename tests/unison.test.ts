import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createUnisonLookup } from "../server/unison";
import { parseTtml } from "../shared/ttml";
import { activeWordIndex, lineText, lyricsTier, soundingLineIndex, vocalLinesByLane } from "../shared/lyric-timeline";
import { atLyricBoundary } from "../src/visualizer/sources";
import { createUnisonCache, unisonCacheKey } from "../src/visualizer/unison-cache";

const open = '<tt xmlns="http://www.w3.org/ns/ttml"><body><div>';
const close = "</div></body></tt>";
const timed = `${open}<p begin="2s" end="4s"><span begin="0s" end="1s">Quiet</span> <span begin="1s">bay</span></p>
<p begin="5s" end="6s">A distant light</p>${close}`;

describe("TTML lyric normalization", () => {
  it("uses authored word times when a paragraph has no explicit start", () => {
    const lyrics = parseTtml(`<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata">
      <body><div begin="2s"><p><span begin="1s" end="2s">Quiet</span> <span begin="2s" end="3s">bay</span>
      <span m:role="x-bg"><span begin="500ms" end="1500ms">Hush</span></span>
      <span m:role="x-translation" xml:lang="es">Bahía tranquila</span></p></div></body></tt>`, 12_000);
    expect(lyrics).toMatchObject({ kind: "timed", lines: [
      { kind: "words", startMs: 2500, endMs: 3500, lane: { kind: "background" } },
      { kind: "words", startMs: 3000, endMs: 5000, words: [{ startMs: 3000, endMs: 4000 }, { startMs: 4000, endMs: 5000 }] },
      { kind: "line", startMs: 3000, endMs: 5000, language: "es", lane: { kind: "translation" } },
    ] });
    expect(parseTtml(`${open}<p>Unmarked <span begin="1s">word</span></p>${close}`, 12_000)).toMatchObject({
      kind: "plain", lines: [{ text: "Unmarked word" }],
    });
    const sharedBounds = parseTtml(`<tt xmlns="http://www.w3.org/ns/ttml"><body end="12s"><div>
      <p><span begin="1s">First</span></p><p end="6s"><span begin="4s">Second</span></p></div></body></tt>`, 12_000);
    expect(sharedBounds).toMatchObject({ kind: "timed", lines: [
      { startMs: 1000, endMs: undefined, lane: undefined }, { startMs: 4000, endMs: 6000, lane: undefined },
    ] });
  });

  it("uses the inherited start for line cues with an explicit duration or end", () => {
    const lyrics = parseTtml(`<tt xmlns="http://www.w3.org/ns/ttml"><body begin="1s">
      <div begin="1s"><p dur="1s">Quiet bay</p></div>
      <div begin="4s"><p end="2s">A distant light</p></div>
      </body></tt>`, 12_000);
    expect(lyrics).toMatchObject({ kind: "timed", lines: [
      { kind: "line", startMs: 2000, endMs: 3000, text: "Quiet bay" },
      { kind: "line", startMs: 5000, endMs: 7000, text: "A distant light" },
    ] });
  });

  it("uses the ancestor’s time origin for standard TTML and keeps unknown word ends", () => {
    const lyrics = parseTtml(timed, 12_000);
    expect(lyricsTier(lyrics)).toBe("mixed");
    if (lyrics.kind !== "timed" || lyrics.lines[0].kind !== "words") throw Error("Expected timed words");
    expect(lineText(lyrics.lines[0])).toBe("Quiet bay");
    expect(lyrics.lines[0].words).toEqual([
      { text: "Quiet ", startMs: 2000, endMs: 3000 }, { text: "bay", startMs: 3000, endMs: undefined },
    ]);
    expect(activeWordIndex(lyrics.lines[0], 3500)).toBe(1);
    expect(activeWordIndex(lyrics.lines[0], 4000)).toBe(-1);
    expect(lyrics.lines[1]).toMatchObject({ kind: "line", startMs: 5000 });
    const unknown = parseTtml(`${open}<p begin="2s"><span begin="0s">Light</span></p>${close}`, 12_000);
    if (unknown.kind !== "timed" || unknown.lines[0].kind !== "words") throw Error("Expected a known start");
    expect(unknown.lines[0].words[0]?.endMs).toBeUndefined();
  });

  it("understands Apple absolute times and retains translated text separately", () => {
    const lyrics = parseTtml(`<tt xmlns="http://www.w3.org/ns/ttml"
      xmlns:itunes="http://itunes.apple.com/lyric-ttml-extensions" xmlns:m="http://www.w3.org/ns/ttml#metadata">
      <head><metadata><m:title>Ignored title</m:title></metadata></head><body dur="00:12.000"><div begin="00:02.000">
      <p begin="00:03.000"><span begin="00:03.000" end="00:03.400">明</span><span begin="00:03.400">灯</span>
      <span m:role="x-translation" xml:lang="en">Bright lamp</span>
      <span m:role="x-roman" xml:lang="zh-Latn">Míng dēng</span></p></div></body></tt>`, 12_000);
    if (lyrics.kind !== "timed" || lyrics.lines[0].kind !== "words") throw Error("Expected timed words");
    expect(lyrics.lines[0].startMs).toBe(3000);
    expect(lineText(lyrics.lines[0]).trim()).toBe("明灯");
    expect(lyrics.lines[1]).toMatchObject({ kind: "line", startMs: 3000, text: "Bright lamp", language: "en", lane: { kind: "translation" } });
    expect(lyrics.lines[2]).toMatchObject({ kind: "line", startMs: 3000, text: "Míng dēng", language: "zh-Latn", lane: { kind: "romanization" } });
    expect(lyricsTier(lyrics)).toBe("word");
  });

  it("keeps standalone punctuation without discarding authored word times", () => {
    const lyrics = parseTtml(`${open}<p begin="1s" end="4s">“<span begin="0s">Quiet</span>, <span begin="1s">bay</span>!”</p>${close}`, 12_000);
    expect(lyrics).toMatchObject({ kind: "timed", lines: [{ kind: "words", words: [
      { text: "“Quiet, ", startMs: 1000 },
      { text: "bay!”", startMs: 2000 },
    ] }] });
  });

  it("keeps unlabelled parallel paragraphs and downgrades incomplete word timing", () => {
    expect(lyricsTier(parseTtml(`${open}<p begin="1s">Only <span begin="1s">part</span></p>${close}`, 12_000))).toBe("line");
    const overlap = parseTtml(`${open}<p begin="1s" end="4s">First</p><p begin="2s">Second</p>${close}`, 12_000);
    expect(overlap).toMatchObject({ kind: "timed", lines: [
      { text: "First", startMs: 1000, endMs: 4000 },
      { text: "Second", startMs: 2000, lane: { kind: "vocal" } },
    ] });
    expect(lyricsTier(parseTtml(`${open}<p begin="12s">Out of range</p>${close}`, 12_000))).toBe("plain");
  });

  it("follows each duet and backing-vocal clock and waits for all active phrases before a source change", () => {
    const source = readFileSync("public/examples/duet.ttml", "utf8");
    const lyrics = parseTtml(source, 16_000);
    if (lyrics.kind !== "timed") throw new Error("Expected duet timing");
    const groups = vocalLinesByLane(lyrics.lines);
    const sounding = (position: number) => groups.flatMap((lane) => {
      const line = lane[soundingLineIndex(lane, position)];
      return line ? [{ line, word: activeWordIndex(line, position) }] : [];
    });
    expect(sounding(4_100).map(({ line, word }) => [lineText(line).trim(), word])).toEqual([
      ["Porch light", 1], ["Through the rain", 1], ["Soft glow", 1],
    ]);
    expect(sounding(6_100).map(({ line }) => lineText(line).trim())).toEqual(["Through the rain"]);
    expect(sounding(7_100)).toEqual([]);
    expect(sounding(2_100).map(({ line, word }) => [lineText(line).trim(), word])).toEqual([["Porch light", 0]]);
    expect(atLyricBoundary(lyrics, 4_100, 5_100)).toBe(false);
    expect(atLyricBoundary(lyrics, 6_100, 7_100)).toBe(true);
  });

  it("falls back to plain text for conflicting times assigned to the same named voice", () => {
    const source = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata"><body>
      <p begin="1s" end="5s" m:agent="voice">First line</p><p begin="2s" end="6s" m:agent="voice">Second line</p></body></tt>`;
    expect(parseTtml(source, 16_000)).toMatchObject({ kind: "plain", lines: [{ text: "First line" }, { text: "Second line" }] });
  });

  it("rejects doctypes, user-defined entities, nested paragraphs and unsupported time bases", () => {
    expect(() => parseTtml(`<!DOCTYPE tt [<!ENTITY blocked "text">]>${open}<p>&blocked;</p>${close}`, 12_000)).toThrow();
    expect(() => parseTtml(`${open}<p><p>Nested</p></p>${close}`, 12_000)).toThrow();
    expect(() => parseTtml(`${open}<p begin="8f">A frame expression</p>${close}`, 12_000)).toThrow();
  });
});

describe("Unison recording lookup", () => {
  const query = { title: "Paper Moon", artist: "Fixture Artist", durationMs: 12_000, isrc: "USABC2412345" };

  it("reports a gateway timeout separately from a temporary outage", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 504 }));
    await expect(createUnisonLookup(fetcher)(query, new AbortController().signal)).resolves.toEqual({ kind: "timeout" });
  });

  const result = {
    id: 17, videoId: "Fixture1234", isrc: query.isrc, matchedBy: "isrc",
    song: query.title, artist: query.artist, duration: 12, format: "ttml", lyrics: timed,
    submitter: { displayName: "Fixture Curator", keyId: "test-curator" },
  };

  it("sends only the ISRC and returns attributed normalized lyrics", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true, data: result }));
    const lookup = createUnisonLookup(fetcher);
    const reply = await lookup(query, new AbortController().signal);
    expect(fetcher.mock.calls[0]?.[0]?.toString()).toBe("https://unison.betterlyrics.org/lyrics?isrc=USABC2412345");
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: "error", headers: { accept: "application/json" } });
    expect(reply).toMatchObject({ kind: "match", format: "ttml", evidence: "isrc-duration", credit: { ...result.submitter, videoId: result.videoId } });
    if (reply.kind !== "match") throw Error("Expected a matching response");
    expect(lyricsTier(reply.lyrics)).toBe("mixed");
  });

  it("retains Unison credit when one TTML span times a whole phrase", async () => {
    const lyrics = `${open}<p><span begin="2s" end="3s">Light through the window</span></p>${close}`;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true, data: { ...result, lyrics } }));
    const reply = await createUnisonLookup(fetcher)(query, new AbortController().signal);
    expect(reply).toMatchObject({ kind: "match", format: "ttml", credit: { ...result.submitter, videoId: result.videoId }, lyrics: {
      kind: "timed", lines: [{ kind: "line", text: "Light through the window", startMs: 2000, endMs: 3000 }],
    } });
  });

  it("returns a timed match with untimed translations and romanization in the transcript", async () => {
    const lyrics = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata"><body>
      <p begin="1s" end="3s"><span begin="0s">静かな</span><span begin="1s">湾</span></p>
      <p m:role="x-translation" xml:lang="en">Quiet bay</p>
      <p m:role="x-roman" xml:lang="ja-Latn">Shizuka na wan</p>
      </body></tt>`;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true, data: { ...result, lyrics } }));
    const reply = await createUnisonLookup(fetcher)(query, new AbortController().signal);
    expect(reply).toMatchObject({ kind: "match", lyrics: { kind: "timed",
      lines: [{ kind: "words", startMs: 1000, endMs: 3000 }],
      untimedAnnotations: [
        { text: "Quiet bay", language: "en", lane: { kind: "translation" } },
        { text: "Shizuka na wan", language: "ja-Latn", lane: { kind: "romanization" } },
      ],
    } });
  });

  it("reports ISRC evidence without implying a duration check when Unison omits it", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true, data: { ...result, duration: null } }));
    await expect(createUnisonLookup(fetcher)(query, new AbortController().signal))
      .resolves.toMatchObject({ kind: "match", evidence: "isrc" });
  });

  it.each([{ matchedBy: "linked_video" }, { isrc: "USABC2412346" }, { artist: "Other Artist" }, { duration: 26 }])
  ("rejects recording mismatches in %o", async (patch) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ success: true, data: { ...result, ...patch } }));
    await expect(createUnisonLookup(fetcher)(query, new AbortController().signal)).resolves.toEqual({ kind: "no_match" });
  });

  it("honors pending and rate-limit responses independently with no implicit retries", async () => {
    let now = 0;
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ code: "LOOKUP_PENDING" }, { status: 503, headers: { "retry-after": "5" } }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "retry-after": new Date(23_000).toUTCString() } }));
    const lookup = createUnisonLookup(fetcher, () => now);
    const signal = new AbortController().signal;
    expect(await lookup(query, signal)).toEqual({ kind: "pending", retryAfterSeconds: 5 });
    expect(await lookup(query, signal)).toEqual({ kind: "rate_limited", retryAfterSeconds: 5 });
    now = 6000;
    expect(await lookup(query, signal)).toEqual({ kind: "rate_limited", retryAfterSeconds: 17 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("requires complete attribution before returning a result", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      success: true, data: { ...result, submitter: { keyId: "../unsafe", displayName: "Fixture Curator" } },
    }));
    await expect(createUnisonLookup(fetcher)(query, new AbortController().signal)).resolves.toEqual({ kind: "unavailable" });
  });

  it("does not return an empty transcript as a plain lyric match", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      success: true, data: { ...result, format: "plain", lyrics: "\n  \n" },
    }));
    await expect(createUnisonLookup(fetcher)(query, new AbortController().signal)).resolves.toEqual({ kind: "unavailable" });
  });

  it("negotiates live revalidation only when the requesting client opts in", async () => {
    let now = 0;
    const signal = new AbortController().signal;
    const etag = 'W/"fixture-1"';
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ success: true, data: result }, { headers: { etag } }))
      .mockResolvedValueOnce(Response.json({ success: true, data: result }, { headers: { etag } }))
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { etag } }))
      .mockResolvedValueOnce(new Response(null, { status: 410 }));
    const lookup = createUnisonLookup(fetcher, () => now);
    expect(await lookup(query, signal)).not.toHaveProperty("etag");
    now += 500;
    expect(await lookup({ ...query, cache: {} }, signal)).toMatchObject({ kind: "match", etag });
    now += 500;
    expect(await lookup({ ...query, cache: { etag } }, signal)).toEqual({ kind: "unchanged" });
    expect(new Headers(fetcher.mock.calls[2]?.[1]?.headers).get("if-none-match")).toBe(etag);
    expect(fetcher.mock.calls[2]?.[0]?.toString()).toBe("https://unison.betterlyrics.org/lyrics?isrc=USABC2412345");
    now += 500;
    expect(await lookup({ ...query, cache: { etag } }, signal)).toEqual({ kind: "no_match" });
  });

  it.each([
    [new Headers({ etag: '"fixture-2"' }), "unavailable"],
    [new Headers({ etag: 'W/"fixture-1"' }), "unchanged"],
    [new Headers({ etag: '"fixture-1"', "cache-control": "no-store" }), "unavailable"],
  ])("reuses cached lyrics only when the returned revision agrees and permits caching", async (headers, kind) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 304, headers }));
    await expect(createUnisonLookup(fetcher)({ ...query, cache: { etag: '"fixture-1"' } }, new AbortController().signal))
      .resolves.toEqual({ kind });
  });

  it("omits the cache validator when the provider disallows storage or sends an invalid tag", async () => {
    const signal = new AbortController().signal;
    const payload = { success: true, data: result };
    for (const headers of [new Headers({ etag: '"fixture"', "cache-control": "private, no-store" }), new Headers({ etag: "unquoted" })]) {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload, { headers }));
      const response = await createUnisonLookup(fetcher)({ ...query, cache: {} }, signal);
      expect(response).toMatchObject({ kind: "match" });
      expect(response).not.toHaveProperty("etag");
    }
    const notModified = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 304 }));
    expect(await createUnisonLookup(notModified)(query, signal)).toEqual({ kind: "unavailable" });
  });

  it("limits the cache to exact inputs, discards expired rows, and prevents repopulation after clear", () => {
    let now = 0;
    const cache = createUnisonCache(() => now);
    const key = unisonCacheKey("asset-one", query);
    const candidate: Parameters<typeof cache.write>[1] = {
      kind: "match", id: 17, etag: '"fixture"', lyrics: { kind: "plain", lines: [{ id: "one", text: "Fixture" }] },
      credit: { ...result.submitter, videoId: result.videoId },
    };
    const before = cache.generation;
    cache.write(key, candidate, before);
    expect(cache.read(key)).toEqual(candidate);
    expect(cache.read(unisonCacheKey("asset-two", query))).toBeUndefined();
    expect(cache.read(unisonCacheKey("asset-one", { ...query, durationMs: 13000 }))).toBeUndefined();
    for (let index = 0; index < 8; index++) cache.write(`fixture-${index}`, candidate, before);
    expect(cache.size).toBe(8);
    expect(cache.read(key)).toBeUndefined();
    now = 15 * 60 * 1000;
    expect(cache.size).toBe(0);
    cache.clear();
    cache.write(key, candidate, before);
    expect(cache.read(key)).toBeUndefined();
  });
});
