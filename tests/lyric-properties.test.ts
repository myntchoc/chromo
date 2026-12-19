import { expect, test } from "vitest";
import { parseLyricJson } from "../shared/lyric-json";
import { activeLineIndex, activeWordIndex, type LyricLine, lyricsTier, lyricsWithDisplayEnds, separateOverlaps } from "../shared/lyric-timeline";
import { parseTtml } from "../shared/ttml";
import { needsReadingFont, renderedCueKind } from "../src/visualizer/lyric-layout";
import { atLyricBoundary } from "../src/visualizer/sources";

test("f7a1243d: timed backing vocals retain their own range inside an implicit paragraph", () => {
  for (const base of [0, 500, 2000]) for (const delay of [10, 500, 1000]) {
    const check = (span: string, expected: object) => {
      const result = parseTtml(`<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="http://www.w3.org/ns/ttml#metadata">
        <body><div begin="${base}ms"><p><span begin="1s" end="2s">Lead</span>
        ${span}</p></div></body></tt>`, 10000);
      expect(result).toMatchObject({ kind: "timed", lines: expect.arrayContaining([expect.objectContaining(expected)]) });
    };
    check(`<span m:role="x-bg" dur="${delay}ms">Soft echo</span>`, { startMs: base, endMs: base + delay, text: "Soft echo" });
    check(`<span m:role="x-bg"><span begin="${delay}ms" end="${delay + 600}ms">Hush</span></span>`,
      { startMs: base + delay, endMs: base + delay + 600, lane: expect.objectContaining({ kind: "background" }) });
  }
});

test("simultaneous cues reuse free lanes in order before opening new lanes", () => {
  for (const step of [0, 1]) for (let mask = 0; mask < 64; mask++) {
    const first = Array.from({ length: 6 }, (_, i): LyricLine => ({
      id: String(i), kind: "line", text: "first", startMs: 0, endMs: mask & (1 << i) ? 10 : 11 + 5 * step,
    }));
    const second = first.map((line, i) => ({ ...line, id: `next${line.id}`, startMs: 10 + i * step, endMs: 20 }));
    const free = first.flatMap((line, i) => line.endMs === 10 ? [i] : []);
    const slots = second.map((_, i) => free[i] ?? first.length + i - free.length);
    expect(separateOverlaps([...second, ...first])?.slice(first.length).map(line => line.lane?.id))
      .toEqual(slots.map(slot => slot ? `parallel::${slot}` : undefined));
  }
});

test("3cfdbfea: source timing follows the next cue even across voices", () => {
  for (const startMs of [0, 1, 100]) for (const gap of [1, 250, 1000]) {
    const lead: LyricLine = { kind: "line", id: "l", text: "Lead", startMs };
    const echo: LyricLine = { ...lead, id: "e", startMs: startMs + gap, lane: { kind: "background", id: "b" } };
    const track = { kind: "timed", lines: [lead, echo] } as const;
    expect(lyricsWithDisplayEnds(track, 5000, "source")).toMatchObject({ lines: [{ endMs: echo.startMs }, { endMs: 5000 }] });
    expect(lyricsWithDisplayEnds(track, 5000, "voice")).toMatchObject({ lines: [{ endMs: 5000 }, { endMs: 5000 }] });
  }
});

test("e09d8a75: shaping-sensitive text stays intact with a reading font", () => {
  for (const text of ["العربية", "हिन्दी", "বাংলা", "ไทย", "မင်္ဂလာပါ", "ខ្មែរ"]) for (let i = 1; i < text.length; i++) {
    const line: LyricLine = { id: "v", kind: "words", startMs: 0,
      words: [{ text: text.slice(0, i), startMs: 0 }, { text: text.slice(i), startMs: 200 }] };
    expect(renderedCueKind(line)).toBe("line");
    expect(needsReadingFont({ kind: "timed", lines: [line] }, "Latin")).toBe(true);
    expect(needsReadingFont({ kind: "none" }, `Latin ${text}`)).toBe(true);
  }
});

test("timing classification ignores annotation order and prioritizes incomplete transcripts", () => {
  const line: LyricLine = { id: "l", startMs: 0, text: "Lead", kind: "line" };
  const word: LyricLine = { id: "w", startMs: 0, words: [{ text: "Word", startMs: 0 }], kind: "words" };
  for (const kind of ["translation", "romanization", "background", "vocal"] as const) {
    for (const cue of [word, line]) for (const other of [line, word]) {
      const extra = { ...other, lane: { id: "extra", kind } };
      const mixed = cue !== other && (kind === "background" || kind === "vocal");
      for (const lines of [[cue, extra], [extra, cue]] as const) {
        expect(lyricsTier({ kind: "timed", lines })).toBe(mixed ? "mixed" : cue === word ? "word" : "line");
        expect(lyricsTier({ kind: "timed", lines, untimedTranscript: [line] })).toBe("partial");
      }
    }
  }
});

test("38016066: a single phrase cue preserves its enclosing line's timing and text", () => {
  for (const phrase of ["mañana llega", "نور في الليل", "静かな 湾", "a  b", "one\ttwo"]) {
    for (const startMs of [0, 1, 999, 1000, 2001]) for (const delay of [0, 1, 500]) {
      const bounds = { id: "p", startMs, endMs: startMs + 1000 };
      const words = [{ startMs: startMs + delay, text: phrase }];
      const source = JSON.stringify({ kind: "timed", lines: [{ ...bounds, kind: "words", words }] });
      expect(parseLyricJson(source, 5000)).toMatchObject({ lines: [{ ...bounds, kind: "line", text: phrase }] });
    }
  }
});

test("98b22d83: a word cue permits a handoff before its first word, even during a long lead-in", () => {
  for (const startMs of [0, 1, 1000]) for (const gap of [1, 150, 151, 500]) {
    const first = startMs + gap;
    const words = [{ text: "One ", startMs: first }, { text: "two", startMs: first + 100 }];
    const lyrics = parseLyricJson(JSON.stringify({ kind: "timed", lines: [{ id: "w", kind: "words", startMs, words }] }), 3000);
    for (const offset of [-1, 0, 99, 100, 151]) expect(atLyricBoundary(lyrics, startMs, first + offset)).toBe(offset < 100);
  }
});

test("seeking across cue boundaries selects the last started line and excludes word ends", () => {
  for (const count of [1, 2, 3, 16, 31, 128]) {
    const lines = Array.from({ length: count }, (_, i): LyricLine => ({
      id: String(i), kind: "words", startMs: i * 100, endMs: i * 100 + 90,
      words: [{ startMs: i * 100, text: "a" }, { startMs: i * 100 + 40, text: "b" }],
    }));
    for (const line of [...lines].reverse()) {
      for (const delta of [100, 90, 89, 40, 39, 0, -1]) {
        const t = line.startMs + delta;
        expect(activeLineIndex(lines, t)).toBe(lines.filter((cue) => cue.startMs <= t).length - 1);
        expect(activeWordIndex(line, t)).toBe(delta < 0 || delta >= 90 ? -1 : delta < 40 ? 0 : 1);
      }
    }
  }
});
