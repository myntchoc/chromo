import { describe, expect, it, vi } from "vitest";
import { createLrclibLookup, normalizeLyricsfile } from "../server/lrclib";
import { activeWordIndex, lineText, lyricsTier, soundingLineIndex, vocalLinesByLane } from "../shared/lyric-timeline";
import { atLyricBoundary, playbackLyrics } from "../src/visualizer/sources";

const request = { title: "Paper Moon", artist: "Sample Artist", album: "Night Recording", durationMs: 16_000 };
const wordLyrics = `version: "1.0"
lines:
  - text: "First made-up line"
    start_ms: 1000
    end_ms: 3000
    words:
      - text: "First "
        start_ms: 1000
      - text: "made-up "
        start_ms: 1750
      - text: "line"
        start_ms: 2100
  - text: "Another test phrase"
    start_ms: 3200
    end_ms: 5500
`;
const record = {
  id: 1123, trackName: "Paper Moon", artistName: "Sample Artist", albumName: "Night Recording",
  duration: 16, instrumental: false, lyricsfile: wordLyrics, syncedLyrics: "[00:01]Fallback lyric",
};

describe("LRCLIB recording and transcript normalization", () => {
  it("normalizes full word text and line-only phrases without inventing missing starts", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json(record));
    const result = await createLrclibLookup(transport)(request, AbortSignal.timeout(2000));
    expect(result.kind).toBe("match");
    if (result.kind !== "match" || result.lyrics.kind !== "timed") throw new Error("Expected a timed match");
    expect(lyricsTier(result.lyrics)).toBe("mixed");
    if (result.lyrics.lines[0].kind !== "words") throw new Error("Expected word timing");
    expect(result.lyrics.lines[0].words[0].endMs).toBeUndefined();
    expect(activeWordIndex(result.lyrics.lines[0], 1900)).toBe(1);
    expect(activeWordIndex(result.lyrics.lines[0], 3000)).toBe(-1);
    expect(lineText(result.lyrics.lines[0])).toBe("First made-up line");
    const target = new URL(String(transport.mock.calls[0]?.[0]));
    expect(target.origin).toBe("https://lrclib.net");
    expect(target.searchParams.get("duration")).toBe("16");
    expect(transport.mock.calls[0]?.[1]).toMatchObject({ redirect: "error" });
  });

  it("rejects otherwise plausible matches with a different album, title variant, or duration", async () => {
    for (const wrong of [{ albumName: "Concert Recording" }, { trackName: "Paper Moon (Live)" }, { duration: 19 }]) {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...record, ...wrong }));
      await expect(createLrclibLookup(transport)(request, AbortSignal.timeout(2000))).resolves.toEqual({ kind: "no_match" });
    }
  });

  it("represents incomplete words as line timing and unordered lines as plain text", () => {
    const partial = wordLyrics.replace('"made-up "', '"unmatched "');
    const unordered = wordLyrics.replace("start_ms: 3200", "start_ms: 500");
    const partialLyrics = normalizeLyricsfile(partial, 16000);
    const unorderedLyrics = normalizeLyricsfile(unordered, 16000);
    expect(partialLyrics && lyricsTier(partialLyrics)).toBe("line");
    expect(unorderedLyrics && lyricsTier(unorderedLyrics)).toBe("plain");
  });

  it("keeps LRCLIB attribution and line timing for a whole phrase with one cue", async () => {
    const lyricsfile = `version: "1.0"
lines:
  - text: One timestamp for several words
    start_ms: 1000
    end_ms: 3000
    words:
      - text: One timestamp for several words
        start_ms: 1000
`;
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...record, lyricsfile, syncedLyrics: null }));
    const result = await createLrclibLookup(transport)(request, AbortSignal.timeout(2000));
    expect(result).toMatchObject({ kind: "match", id: record.id, format: "lyricsfile", evidence: "metadata-duration", lyrics: {
      kind: "timed", lines: [{ kind: "line", text: "One timestamp for several words", startMs: 1000, endMs: 3000 }],
    } });
  });

  it("keeps simultaneous Lyricsfile lines and their supplied timing", async () => {
    const lyricsfile = wordLyrics.replace("start_ms: 3200", "start_ms: 1000");
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...record, lyricsfile }));
    const result = await createLrclibLookup(transport)(request, AbortSignal.timeout(2000));
    if (result.kind !== "match" || result.lyrics.kind !== "timed") throw new Error("Expected timed overlapping lyrics");
    const lanes = vocalLinesByLane(result.lyrics.lines);
    expect(lyricsTier(result.lyrics)).toBe("mixed");
    expect(lanes.map((lane) => lane[soundingLineIndex(lane, 2000)]).flatMap((line) => line ? [lineText(line)] : []))
      .toEqual(["First made-up line", "Another test phrase"]);
    expect(lanes.map((lane) => soundingLineIndex(lane, 3600))).toEqual([-1, 0]);
    expect(activeWordIndex(result.lyrics.lines[0], 2000)).toBe(1);
  });

  it("limits unknown line ends for playback and leaves supplied timestamps intact", () => {
    const lyricsfile = wordLyrics.replace("    end_ms: 3000\n", "").replace("start_ms: 3200", "start_ms: 1900") +
      '  - text: "A closing phrase"\n    start_ms: 6000\n';
    const source = normalizeLyricsfile(lyricsfile, 16_000);
    if (source?.kind !== "timed" || source.lines[0].kind !== "words") throw new Error("Expected timed lyrics");
    expect(source.lines[0].endMs).toBeUndefined();
    expect(source.lines[0].words[2]?.endMs).toBeUndefined();
    const playback = playbackLyrics(source, "lyricsfile", 16_000);
    if (playback.kind !== "timed") throw new Error("Expected timed playback");
    const lanes = vocalLinesByLane(playback.lines);
    expect(lanes.map((lane) => soundingLineIndex(lane, 2200))).toEqual([0, 0]);
    expect(lanes.map((lane) => soundingLineIndex(lane, 6100))).toEqual([1, -1]);
    expect(atLyricBoundary(playback, 5800, 6100)).toBe(true);
    expect(source.lines[0].endMs).toBeUndefined();
  });

  it("uses line LRC when malformed Lyricsfile cannot be normalized", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      ...record, lyricsfile: "version: [unclosed",
    }));
    const result = await createLrclibLookup(transport)(request, new AbortController().signal);
    expect(result).toMatchObject({ kind: "match", lyrics: { kind: "timed", lines: [{ kind: "line", text: "Fallback lyric" }] } });
  });

  it("keeps the fuller synchronized lyrics when the structured result omits intervening lines", async () => {
    const syncedLyrics = "[00:01]First made-up line\n[00:02]A bridge that continues with another distinctly longer passage\n[00:03.20]Another test phrase";
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...record, syncedLyrics }));
    const result = await createLrclibLookup(transport)(request, new AbortController().signal);
    expect(result).toMatchObject({
      kind: "match", format: "lrc", evidence: "metadata-duration",
      lyrics: { kind: "timed", lines: [
        { kind: "line", text: "First made-up line", startMs: 1000 },
        { kind: "line", text: "A bridge that continues with another distinctly longer passage", startMs: 2000 },
        { kind: "line", text: "Another test phrase", startMs: 3200 },
      ] },
    });
  });

  it("keeps partial timing and the whole transcript without extending a cue through a missing verse", async () => {
    const plainLyrics = "First made-up line\nA missing verse that still belongs in the full transcript.\nAnother test phrase";
    const syncedLyrics = "[00:01]First made-up line\n[00:11]Another test phrase";
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...record, lyricsfile: null, syncedLyrics, plainLyrics }));
    const result = await createLrclibLookup(transport)(request, new AbortController().signal);
    expect(result).toMatchObject({ kind: "match", format: "lrc", lyrics: {
      kind: "timed", untimedTranscript: plainLyrics.split("\n").map((text) => ({ text })),
    } });
    if (result.kind !== "match") throw new Error("Expected a lyric match");
    expect(lyricsTier(result.lyrics)).toBe("partial");
    const playback = playbackLyrics(result.lyrics, result.format, request.durationMs);
    if (playback.kind !== "timed") throw new Error("Expected timed playback");
    expect(soundingLineIndex(playback.lines, 1400)).toBe(0);
    expect(soundingLineIndex(playback.lines, 8000)).toBe(-1);
    expect(soundingLineIndex(playback.lines, 11_500)).toBe(1);
  });

  it("preserves authored word timing when Lyricsfile includes a longer plain transcript", () => {
    const plain = ["First made-up line", "A missing verse that still belongs in the full transcript.", "Another test phrase"];
    const lyrics = normalizeLyricsfile(`${wordLyrics}plain: |\n${plain.map((line) => `  ${line}`).join("\n")}\n`, request.durationMs);
    if (lyrics?.kind !== "timed") throw new Error("Expected timed lyrics");
    expect(lyricsTier(lyrics)).toBe("partial");
    expect(lyrics.untimedTranscript?.map(({ text }) => text)).toEqual(plain);
    expect(lyrics.lines[0].endMs).toBe(3000);
    expect(activeWordIndex(lyrics.lines[0], 1900)).toBe(1);
  });

  it("keeps provider failures, misses, and explicit instrumental claims distinct", async () => {
    const signal = new AbortController().signal;
    const missing = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
    const broken = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Network unavailable"));
    const instrumental = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ...record, instrumental: true }));
    await expect(createLrclibLookup(missing)(request, signal)).resolves.toEqual({ kind: "no_match" });
    await expect(createLrclibLookup(broken)(request, signal)).resolves.toEqual({ kind: "unavailable" });
    await expect(createLrclibLookup(instrumental)(request, signal)).resolves.toEqual({ kind: "instrumental", id: 1123 });
  });

  it("distinguishes an expired lookup deadline even when the response body cannot be read", async () => {
    const controller = new AbortController();
    const transport = vi.fn<typeof fetch>().mockImplementation(async () => new Response(new ReadableStream({
      start(stream) {
        controller.signal.addEventListener("abort", () => stream.error(new DOMException("Aborted", "AbortError")), { once: true });
      },
      pull() { controller.abort(new DOMException("Deadline expired", "TimeoutError")); },
    }), { headers: { "content-type": "application/json" } }));
    await expect(createLrclibLookup(transport)(request, controller.signal)).resolves.toEqual({ kind: "timeout" });
    expect(transport).toHaveBeenCalledOnce();
  });

  it.each([
    { status: 429, retryAfter: "9" },
    { status: 503, retryAfter: new Date(10_000).toUTCString() },
  ])("honors Retry-After across requests after HTTP $status, then permits explicit retry", async ({ status, retryAfter }) => {
    let now = 1000;
    const transport = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status, headers: { "retry-after": retryAfter } }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const lookup = createLrclibLookup(transport, () => now);
    const signal = new AbortController().signal;
    await expect(lookup(request, signal)).resolves.toEqual({ kind: "rate_limited", retryAfterSeconds: 9 });
    now += 4000;
    await expect(lookup(request, signal)).resolves.toEqual({ kind: "rate_limited", retryAfterSeconds: 5 });
    expect(transport).toHaveBeenCalledTimes(1);
    now += 5000;
    await expect(lookup(request, signal)).resolves.toEqual({ kind: "no_match" });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("waits until the timed phrase changes before switching the automatic source", () => {
    const lyrics = normalizeLyricsfile(wordLyrics, 16_000);
    if (!lyrics) throw new Error("Expected lyrics");
    expect(atLyricBoundary(lyrics, 1100, 2200)).toBe(false);
    expect(atLyricBoundary(lyrics, 3050, 3300)).toBe(true);
    expect(atLyricBoundary(lyrics, 4600, 1250)).toBe(true);
  });

  it("accepts the start of a new phrase but blocks a clock sample well into its first word", () => {
    const lyrics = normalizeLyricsfile(wordLyrics, 16_000);
    if (!lyrics) throw new Error("Expected lyrics");
    expect(atLyricBoundary(lyrics, 990, 1020)).toBe(true);
    expect(atLyricBoundary(lyrics, 990, 1400)).toBe(false);
  });
});
