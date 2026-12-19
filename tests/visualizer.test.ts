import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultPreferences } from "../shared/contracts";
import { demoAudio, demoDuration, demoSources, demoTracks } from "../src/visualizer/demo";
import { embeddedLyricCandidate } from "../src/visualizer/embedded-lyrics";
import { parseLocalLyrics } from "../shared/lrc";
import { parseLyricJson } from "../shared/lyric-json";
import { demoSongSources } from "../shared/song-overrides";
import { applySongOverrideValues, songOverrideChanges } from "../src/studio/account-song-overrides";
import { lyricDensity, needsReadingFont, renderedCueKind } from "../src/visualizer/lyric-layout";
import { resolvePlaybackSources } from "../src/visualizer/playback-sources";
import { type LyricCandidate, playbackLyrics, selectLyrics } from "../src/visualizer/sources";
import { changeSourceOffset, sourceOffset } from "../src/visualizer/source-options";
import { readStoredSongOptions, saveStoredSongOptions, songOptionsPrefix } from "../src/studio/song-options";
import { activeLineIndex, activeWordIndex, lineStart, lineText, lyricsTier, type LyricLine, type Lyrics, soundingLineIndex, vocalLinesByLane } from "../shared/lyric-timeline";

describe("embedded lyric timing", () => {
  it("preserves authored word timestamps and attributes the source to the selected playback asset", () => {
    expect(embeddedLyricCandidate([
      { kind: "text", text: "Early daylight" },
      { kind: "text", text: "[00:01.00]<00:01.00>Early <00:01.70>daylight<00:02.90>" },
    ], 5000, "local-recording")).toMatchObject({
      evidence: "embedded-file", playbackAssetId: "local-recording", format: "lrc",
      lyrics: { kind: "timed", lines: [{ kind: "words", words: [
        { text: "Early ", startMs: 1000, endMs: 1700 }, { text: "daylight", startMs: 1700, endMs: 2900 },
      ] }] },
    });
  });

  it("uses the first stamped syllable of each ID3 word and keeps line timing for a single phrase timestamp", () => {
    const segments = [
      { text: "Ear", timestamp: 100 }, { text: "ly", timestamp: 200 }, { text: " light\n", timestamp: 300 },
      { text: "on the floor", timestamp: 1300 },
    ];
    const result = embeddedLyricCandidate([{ kind: "sylt", milliseconds: true, segments }], 5000, "local");
    expect(result?.lyrics).toMatchObject({ kind: "timed", lines: [
      { kind: "words", startMs: 100, words: [{ text: "Early", startMs: 100 }, { text: " light", startMs: 300 }] },
      { kind: "line", startMs: 1300, text: "on the floor" },
    ] });
    expect(embeddedLyricCandidate([{ kind: "sylt", milliseconds: false, segments }], 5000, "local")?.lyrics)
      .toMatchObject({ kind: "plain", lines: [{ text: "Early light" }, { text: "on the floor" }] });
    const ambiguous = [{ text: "Early light\non the floor", timestamp: 100 }];
    expect(embeddedLyricCandidate([{ kind: "sylt", milliseconds: true, segments: ambiguous }], 5000, "local")?.lyrics)
      .toMatchObject({ kind: "plain", lines: [{ text: "Early light" }, { text: "on the floor" }] });
  });

  it("keeps separators and punctuation, and treats words with equal timestamps as a line", () => {
    const segments = [
      { text: "Early, ", timestamp: 100 }, { text: "light\r\n", timestamp: 300 },
      { text: "On", timestamp: 900 }, { text: " the", timestamp: 900 }, { text: " floor.", timestamp: 1100 },
    ];
    const candidate = embeddedLyricCandidate([{ kind: "sylt", milliseconds: true, segments }], 5000, "local");
    expect(candidate?.lyrics).toEqual({ kind: "timed", lines: [
      { kind: "words", id: "embedded-0", startMs: 100, words: [{ text: "Early, ", startMs: 100 }, { text: "light", startMs: 300 }] },
      { kind: "line", id: "embedded-1", startMs: 900, text: "On the floor." },
    ] });
  });

  it("keeps the full transcript readable when embedded timestamps exceed the audio duration", () => {
    const result = embeddedLyricCandidate([{ kind: "text", text: "[00:02.00]Early light\n[00:15.00]on the floor" }], 5000, "local");
    expect(result?.lyrics).toMatchObject({ kind: "plain", lines: [{ text: "Early light" }, { text: "on the floor" }] });
  });
});

describe("demo cue playback", () => {
  it("keeps all five lyric availability states distinct", () => {
    expect(demoTracks.map(({ lyrics }) => lyricsTier(lyrics))).toEqual(["word", "mixed", "line", "plain", "none"]);
  });

  it("rebuilds the correct phrase and word after forward and backward seeks and leaves timing gaps unhighlighted", () => {
    const { lyrics } = demoTracks[0];
    if (lyrics.kind !== "timed") throw new Error("Expected timed fixture");
    expect(activeLineIndex(lyrics.lines, 999)).toBe(-1);
    expect(activeLineIndex(lyrics.lines, 9_350)).toBe(2);
    expect(activeWordIndex(lyrics.lines[2] ?? lyrics.lines[0], 9_350)).toBe(1);
    expect(activeLineIndex(lyrics.lines, 3_510)).toBe(0);
    expect(activeWordIndex(lyrics.lines[0], 3_510)).toBe(4);
    expect(activeWordIndex(lyrics.lines[0], 4_700)).toBe(-1);
    expect(lineText(lyrics.lines[0])).toBe("Leave the porch light on");
  });

  it("preserves a line-only cue inside a mixed timeline", () => {
    const track = demoTracks.find(({ id }) => id === "window-open");
    if (track?.lyrics.kind !== "timed") throw new Error("Expected timed fixture");
    const active = track.lyrics.lines[activeLineIndex(track.lyrics.lines, 6_000)];
    expect(active?.kind).toBe("line");
    if (active) expect(activeWordIndex(active, 6_000)).toBe(-1);
  });

  it("keeps authored cues in playback order and within the media duration", () => {
    for (const { lyrics } of demoTracks) {
      if (lyrics.kind !== "timed") continue;
      const starts = lyrics.lines.map(lineStart);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      for (const line of lyrics.lines) {
        expect(lineStart(line)).toBeLessThan(demoDuration * 1000);
        if (line.kind !== "words") continue;
        let lastEnd = 0;
        for (const word of line.words) {
          expect(word.startMs).toBeGreaterThanOrEqual(lastEnd);
          if (word.endMs === undefined) throw new Error("Demo word fixtures provide end times");
          expect(word.endMs).toBeGreaterThan(word.startMs);
          expect(word.endMs).toBeLessThanOrEqual(demoDuration * 1000);
          lastEnd = word.endMs;
        }
      }
    }
  });

  it.each(demoTracks)("generates independent, repeatable PCM with a self-consistent WAV header for $id", async ({ midiRoot }) => {
    const audio = demoAudio(midiRoot);
    const buffer = await audio.arrayBuffer();
    const wav = new DataView(buffer);
    expect(audio.type).toBe("audio/wav");
    expect(new TextDecoder().decode(buffer.slice(8, 12))).toBe("WAVE");
    expect(wav.getUint32(40, true)).toBe(buffer.byteLength - 44);
    expect(wav.getUint32(40, true) / wav.getUint32(28, true)).toBe(demoDuration);
    expect(wav.getInt16(44 + 1024 * 2, true)).not.toBe(0);
    const replay = demoAudio(midiRoot);
    expect(replay).not.toBe(audio);
    expect(replay.type).toBe(audio.type);
    expect(Buffer.from(await replay.arrayBuffer()).equals(Buffer.from(buffer))).toBe(true);
  });
});

describe("automatic and pinned lyrics", () => {
  const track = demoTracks[0];
  const [word, line] = demoSources(track);
  if (!word || !line) throw new Error("Expected word and line sources");
  const input = { candidates: [line, word], playbackAssetId: track.id, preferences: {
    ...defaultPreferences, providerPriority: [line.provider, word.provider],
  } };

  it("chooses eligible word timing ahead of a higher-priority line provider", () => {
    expect(selectLyrics(input)).toBe(word);
    expect(selectLyrics({ ...input, preferences: { ...input.preferences, preferWordSync: false } })).toBe(line);
  });

  it("respects an eligible explicit pin", () => {
    expect(selectLyrics({ ...input, pin: line.id })).toBe(line);
  });

  it("uses imported lyrics in Automatic when the demo has no bundled source", () => {
    const instrumental = demoTracks.find(({ id }) => id === "horizon");
    if (!instrumental) throw new Error("Expected a demo without lyrics");
    const imported: LyricCandidate = { ...word, id: "fixture-import", provider: "local-file", label: "Imported lyrics",
      playbackAssetId: instrumental.id, lyrics: parseLocalLyrics("[00:01]A verse supplied for this demo", 16000), evidence: "user-file" };
    expect(resolvePlaybackSources(instrumental, { imported }, defaultPreferences).automatic).toBe(imported);
    expect(resolvePlaybackSources(track, { imported }, defaultPreferences).candidates).not.toContain(imported);
  });

  it("makes a disabled source ineligible even when pinned, while preserving imported lyrics", () => {
    const imported = { ...word, id: "fixture-import", provider: "local-file" };
    const preferences = { ...input.preferences, disabledLyricProviders: ["demo-studio" as const] };
    expect(selectLyrics({ ...input, pin: word.id, preferences })).toBe(line);
    expect(selectLyrics({
      ...input, candidates: [word, line, imported], pin: word.id,
      preferences: { ...preferences, disabledLyricProviders: ["demo-studio", "demo-line"] },
    })).toBe(imported);
    expect(selectLyrics({ ...input, pin: word.id })).toBe(word);
  });

  it("skips an incomplete result and a word transcript for the wrong recording", () => {
    expect(selectLyrics({ ...input, candidates: [line, { ...word, complete: false }] })).toBe(line);
    expect(selectLyrics({ ...input, candidates: [line, { ...word, playbackAssetId: "different-recording" }], pin: word.id })).toBe(line);
  });

  it("uses provider preference when timing tiers match", () => {
    const alternative = { ...line, id: "alternative-line", provider: word.provider };
    expect(selectLyrics({ ...input, candidates: [alternative, line] })).toBe(line);
  });

  it("prefers stronger verified recording evidence within a timing tier and keeps manual pins", () => {
    const lrclib: LyricCandidate = { ...line, provider: "lrclib", evidence: "metadata-duration" };
    const unison: LyricCandidate = { ...line, id: "unison-match", provider: "unison", evidence: "isrc-duration" };
    const ranking = { ...input, candidates: [lrclib, unison],
      preferences: { ...input.preferences, providerPriority: ["lrclib", "unison"] } };
    expect(selectLyrics(ranking)).toBe(unison);
    expect(selectLyrics({ ...ranking, pin: lrclib.id })).toBe(lrclib);
    expect(selectLyrics({ ...ranking, candidates: [{ ...unison, evidence: "isrc" }, lrclib] })).toBe(lrclib);
  });

  it("prefers more word-timed phrases between equally matched mixed results", () => {
    if (word.lyrics.kind !== "timed") throw new Error("Expected timed demo lyrics");
    const [first, ...lines] = word.lyrics.lines;
    const mixed = (wordLines: number): Lyrics => ({
      kind: "timed",
      lines: [first, ...lines.map((line, index): LyricLine => index + 1 < wordLines ? line : {
        kind: "line", id: line.id, text: lineText(line), startMs: line.startMs, endMs: line.endMs,
      })],
    });
    const fewer = { ...line, lyrics: mixed(1) };
    const more = { ...word, lyrics: mixed(2) };
    const ranking = { ...input, candidates: [fewer, more] };
    expect(lyricsTier(fewer.lyrics)).toBe("mixed");
    expect(lyricsTier(more.lyrics)).toBe("mixed");
    expect(selectLyrics(ranking)).toBe(more);
    expect(selectLyrics({ ...ranking, preferences: { ...ranking.preferences, preferWordSync: false } })).toBe(fewer);
  });
});

describe("local lyric file normalization", () => {
  it("orders repeated LRC lines and applies the file offset", () => {
    const lyrics = parseLocalLyrics("[ar:Demo]\n[offset:+100]\n[00:05.5][00:01.200]Again\n[00:03.05]Between", 16_000);
    if (lyrics.kind !== "timed") throw new Error("Expected timed file");
    expect(lyrics.lines.map((line) => [lineStart(line), lineText(line)])).toEqual([
      [1100, "Again"], [2950, "Between"], [5400, "Again"],
    ]);
  });

  it("displays both LRC lines that start together", () => {
    const lyrics = parseLocalLyrics("[00:01]First line\n[00:01]Second line\n[00:05]Next line", 7000);
    if (lyrics.kind !== "timed") throw new Error("Expected timed file");
    const active = lyrics.lines[activeLineIndex(lyrics.lines, 2500)];
    expect(active && lineText(active)).toBe("First line\nSecond line");
  });

  it("groups unsorted simultaneous LRC cues in source order without inventing word timing", () => {
    const lyrics = parseLocalLyrics([
      "[00:08]<00:08.1>real <00:09>words<00:10>",
      "[00:01][00:03][00:03]again",
      "[00:03]<00:03.1>lead <00:04>voice<00:05>",
      "[00:03]echo",
    ].join("\n"), 12_000);
    if (lyrics.kind !== "timed") throw new Error("Expected timed file");
    expect(lyrics.lines.map(lineStart)).toEqual([1000, 3000, 8000]);
    expect(lyrics.lines.map(lineText)).toEqual(["again", "again\nagain\nlead voice\necho", "real words"]);
    expect(activeLineIndex(lyrics.lines, 7999)).toBe(1);
    expect(lyrics.lines[1]?.kind).toBe("line");
    expect(activeWordIndex(lyrics.lines[1] ?? lyrics.lines[0], 4000)).toBe(-1);
    const authored = lyrics.lines[2];
    expect(authored?.kind === "words" && authored.words.at(-1)?.endMs).toBe(10_000);
  });

  it("preserves exact enhanced cues and falls back to line sync when a line is partially timed", () => {
    const lyrics = parseLocalLyrics("[00:01]<00:01.2>One <00:02.0>word<00:03>\n[00:05]Some <00:05.7>text", 16_000);
    if (lyrics.kind !== "timed") throw new Error("Expected mixed file");
    expect(lyricsTier(lyrics)).toBe("mixed");
    expect(activeWordIndex(lyrics.lines[0], 1100)).toBe(-1);
    expect(activeWordIndex(lyrics.lines[0], 2500)).toBe(1);
    expect(activeWordIndex(lyrics.lines[0], 3000)).toBe(-1);
    expect(lineText(lyrics.lines[1] ?? lyrics.lines[0])).toBe("Some text");
  });

  it("uses line timing for enhanced LRC phrases that share one word cue", () => {
    const lyrics = parseLocalLyrics("[00:01]<00:01>Every word shares one cue<00:03>\n[00:05]<00:05>‘mañana’ …\n[00:08]<00:08>静かな<00:09>湾", 16_000);
    expect(lyrics).toMatchObject({ kind: "timed", lines: [
      { kind: "line", text: "Every word shares one cue", startMs: 1000, endMs: 3000 },
      { kind: "words", words: [{ text: "‘mañana’ …", startMs: 5000 }] },
      { kind: "words", words: [{ text: "静かな", startMs: 8000 }, { text: "湾", startMs: 9000 }] },
    ] });
  });

  it("keeps untimed section labels and rejects invalid or different-length timelines", () => {
    expect(lyricsTier(parseLocalLyrics("[Verse]\nOther words", 16_000))).toBe("plain");
    expect(() => parseLocalLyrics("[00:25]Too late", 16_000)).toThrow(/outside/);
    expect(() => parseLocalLyrics("[00:61]Invalid", 16_000)).toThrow(/timestamp/);
  });

  it("leaves the final word's end unknown when the file supplies no end marker", () => {
    const lyrics = parseLocalLyrics("[00:01]<00:01>One <00:02>word", 16_000);
    if (lyrics.kind !== "timed" || lyrics.lines[0].kind !== "words") throw new Error("Expected word timing");
    expect(lyrics.lines[0].words[1]?.endMs).toBeUndefined();
    expect(activeWordIndex(lyrics.lines[0], 3000)).toBe(1);
  });
});

describe("normalized JSON lyric import", () => {
  it("keeps a lead cue active when a backing voice starts", () => {
    const lyrics = parseLyricJson(JSON.stringify({ kind: "timed", lines: [
      { id: "lead", kind: "line", text: "Lead", startMs: 1000, lane: { kind: "vocal", id: "lead" } },
      { id: "backing", kind: "line", text: "Backing", startMs: 2000, endMs: 4000, lane: { kind: "background", id: "backing" } },
      { id: "next", kind: "line", text: "Next", startMs: 5000, lane: { kind: "vocal", id: "lead" } },
    ] }), 7000);
    const display = playbackLyrics(lyrics, "json", 7000);
    if (display.kind !== "timed") throw new Error("Expected timed file");
    const activeIds = (at: number) => vocalLinesByLane(display.lines).flatMap((lane) => lane[soundingLineIndex(lane, at)]?.id ?? []);
    expect(activeIds(2500)).toEqual(["lead", "backing"]);
    expect(activeIds(5000)).toEqual(["next"]);
    expect(activeIds(7000)).toEqual([]);
  });

  it("plays the original demo fixture with exact word and line timing", () => {
    const sample = readFileSync("public/examples/lyrics.json", "utf8");
    const lyrics = parseLyricJson(sample, 16_000);
    if (lyrics.kind !== "timed") throw new Error("Expected timed lyrics");
    expect(lyricsTier(lyrics)).toBe("mixed");
    expect(lineText(lyrics.lines[0])).toBe("Leave the porch light on");
    expect(activeWordIndex(lyrics.lines[0], 2_999)).toBe(3);
    expect(activeWordIndex(lyrics.lines[0], 4_700)).toBe(-1);
    expect(activeLineIndex(lyrics.lines, 5_000)).toBe(1);
  });

  it("preserves untimed text and missing end times", () => {
    const plain = { kind: "plain", lines: [{ id: "one", text: "Hello مرحبا <sky>" }] };
    expect(parseLyricJson(`\ufeff${JSON.stringify(plain)}`, 16_000)).toEqual(plain);
    const track = { kind: "timed", lines: [{
      kind: "words", id: "one", startMs: 3_610_000, words: [{ text: "Later", startMs: 3_610_000 }],
    }] };
    expect(parseLyricJson(JSON.stringify(track), 3_620_000)).toEqual(track);
  });

  it("keeps the text and authored bounds when an imported JSON cue groups several words", () => {
    const lane = { id: "harmony", kind: "background" };
    const bounds = { id: "echo", lane, language: "ar", startMs: 2000, endMs: 4000 };
    const lead = { id: "lead", kind: "words", startMs: 1000, words: [{ text: "Light ", startMs: 1000 }, { text: "returns", startMs: 3000 }] };
    const track = { kind: "timed", lines: [lead, { ...bounds, kind: "words", words: [{ text: "نور في الليل", startMs: 2200 }] }] };
    expect(parseLyricJson(JSON.stringify(track), 16_000)).toMatchObject({
      kind: "timed", lines: [lead, { ...bounds, kind: "line", text: "نور في الليل" }],
    });
  });

  const line = { id: "one", kind: "line", text: "Open the window", startMs: 1000 };
  const wordLine = { id: "words", kind: "words", startMs: 2000 };
  it("accepts simultaneous cues on separate voices and preserves language and timing", () => {
    const duet = { kind: "timed", lines: [
      { ...line, endMs: 5000, lane: { id: "one", kind: "vocal" } },
      { ...wordLine, words: [{ text: "Coro", startMs: 2000, endMs: 5200 }], language: "es", lane: { id: "two", kind: "vocal" } },
      { ...line, id: "translated", lane: { id: "guide", kind: "translation" }, startMs: 2000, endMs: 5000 },
    ] };
    expect(parseLyricJson(JSON.stringify(duet), 16_000)).toEqual(duet);
  });
  it("keeps the stage font when a different script appears only in a timed translation", () => {
    const lyrics: Lyrics = { kind: "timed", lines: [
      { id: "lead", kind: "line", text: "Porch light", startMs: 1000 },
      { id: "translation", kind: "line", text: "门廊灯", startMs: 1000, lane: { id: "zh", kind: "translation" } },
    ] };
    expect(needsReadingFont(lyrics, "Porch Light")).toBe(false);
  });
  it.each([
    [[line, { ...line, startMs: 2000 }], /unique ID/],
    [[line, { ...line, id: "earlier", startMs: 999 }], /increasing/],
    [[{ ...line, startMs: 16_000 }], /invalid or overlapping times/],
    [[{ ...line, endMs: 3000 }, { ...line, id: "overlapping", startMs: 2000 }], /overlapping/],
    [[{ ...line, startMs: "1000" }], /normalized JSON/],
    [[{ ...line, text: "   " }], /needs text/],
    [[{ ...wordLine, words: [{ text: "Before", startMs: 1900 }] }], /word cue has invalid/],
    [[{ ...wordLine, words: [{ text: "One ", startMs: 2100, endMs: 4000 }, { text: "two", startMs: 3000 }] }], /word cue has invalid/],
  ])("rejects unusable normalized timelines without inventing timings", (lines, error) => {
    expect(() => parseLyricJson(JSON.stringify({ kind: "timed", lines }), 16_000)).toThrow(error);
  });

  it("rejects oversized, malformed, empty, and unrelated JSON files", () => {
    expect(() => parseLyricJson("x".repeat(128 * 1024 + 1), 16_000)).toThrow(/128 KiB/);
    expect(() => parseLyricJson("{ invalid", 16_000)).toThrow(/invalid JSON/);
    expect(() => parseLyricJson('{"kind":"plain","lines":[]}', 16_000)).toThrow(/any lyrics/);
    expect(() => parseLyricJson('{"title":"Example playlist","entries":[]}', 16_000)).toThrow(/normalized JSON/);
  });
});

describe("song timing preferences in browser storage", () => {
  function testStorage() {
    const entries = new Map<string, string>();
    return {
      entries,
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => { entries.set(key, value); },
      removeItem: (key: string) => { entries.delete(key); },
    };
  }

  const [track] = demoTracks;
  const [word, line] = demoSources(track);
  if (!word || !line) throw new Error("Expected both bundled lyric editions");

  it("keeps the account allowlist aligned with the bundled demo results", () => {
    expect(Object.fromEntries(demoTracks.map((track) => [track.id, demoSources(track).map(({ id }) => id)])))
      .toEqual(demoSongSources);
  });

  it("syncs bundled settings without serializing a local file or its pin", () => {
    const imported = { ...word, id: "local-file-fixture" };
    const before = { pin: word.id };
    const after = { pin: imported.id, imported, offsets: { [imported.id]: 75 } };
    expect(songOverrideChanges(track.id, before, after)).toEqual({});
    expect(songOverrideChanges(track.id, after, {})).toEqual({});
    expect(songOverrideChanges("local-audio-fixture", {}, { theme: "paper-sun" })).toEqual({});
    const projected = applySongOverrideValues({ [track.id]: after }, { [`${track.id}:pin`]: line.id }, {
      [`${track.id}:offset:${line.id}`]: 250,
    });
    expect(projected[track.id]).toEqual({ ...after, theme: undefined, offsets: { [imported.id]: 75, [line.id]: 250 } });
  });

  it("isolates recordings, browser guests, and signed-in accounts", () => {
    const storage = testStorage();
    const guest = songOptionsPrefix();
    const account = songOptionsPrefix("user_fixture");
    saveStoredSongOptions(storage, guest, track.id, {}, { pin: line.id, offsets: { [line.id]: 0 } });
    saveStoredSongOptions(storage, account, track.id, {}, { offsets: { [word.id]: 140 } });
    expect(readStoredSongOptions(storage, guest, track.id)).toEqual({ pin: line.id, offsets: { [line.id]: 0 } });
    expect(readStoredSongOptions(storage, account, track.id)).toEqual({ pin: undefined, offsets: { [word.id]: 140 } });
    expect(readStoredSongOptions(storage, guest, "window-open").pin).toBeUndefined();
    expect(storage.entries.size).toBe(3);
  });

  it("merges independent edits from stale tabs and clears the intended result only", () => {
    const storage = testStorage();
    const scope = songOptionsPrefix();
    saveStoredSongOptions(storage, scope, track.id, {}, { pin: line.id, offsets: { [line.id]: 100 } });
    saveStoredSongOptions(storage, scope, track.id, {}, { offsets: { [word.id]: -300 } });
    const saved = readStoredSongOptions(storage, scope, track.id);
    expect(saved).toEqual({ pin: line.id, offsets: { [line.id]: 100, [word.id]: -300 } });
    expect(sourceOffset(saved, word.id)).toBe(-300);
    saveStoredSongOptions(storage, scope, track.id, saved, changeSourceOffset(saved, line.id));
    expect(readStoredSongOptions(storage, scope, track.id)).toEqual({ pin: line.id, offsets: { [word.id]: -300 } });
  });

  it("persists a theme independently from timing and restores automatic without deleting a source pin", () => {
    const storage = testStorage();
    const scope = songOptionsPrefix();
    saveStoredSongOptions(storage, scope, track.id, {}, { theme: "afterimage" });
    saveStoredSongOptions(storage, scope, track.id, {}, { pin: line.id, offsets: { [line.id]: 120 } });
    const saved = readStoredSongOptions(storage, scope, track.id);
    expect(saved).toEqual({ pin: line.id, offsets: { [line.id]: 120 }, theme: "afterimage" });
    expect(readStoredSongOptions(storage, songOptionsPrefix("user_fixture"), track.id).theme).toBeUndefined();
    saveStoredSongOptions(storage, scope, track.id, saved, { ...saved, theme: undefined });
    expect(readStoredSongOptions(storage, scope, track.id)).toEqual({ pin: line.id, offsets: { [line.id]: 120 } });
  });

  it("keeps imported and embedded lyrics out of persistent overrides", () => {
    const storage = testStorage();
    const scope = songOptionsPrefix();
    const importedLyricId = "local-file-fixture";
    saveStoredSongOptions(storage, scope, track.id, {}, {
      pin: importedLyricId, offsets: { [importedLyricId]: 90 },
      imported: { ...line, id: importedLyricId, label: "Private file" },
    });
    const embedded = embeddedLyricCandidate([{ kind: "text", text: "Local words" }], 5000, "transient-id");
    expect(embedded).toBeDefined();
    const local = { embedded, pin: embedded?.id, offsets: { "embedded-lyrics": 250 }, theme: "paper-sun" } as const;
    saveStoredSongOptions(storage, scope, "transient-id", {}, local);
    expect(storage.entries.size).toBe(0);
    expect(songOverrideChanges("transient-id", {}, local)).toEqual({});
  });

  it("ignores invalid browser state and clamps timing adjustments", () => {
    const storage = testStorage();
    const scope = songOptionsPrefix();
    const key = scope + track.id;
    storage.setItem(`${key}:pin`, "__proto__");
    storage.setItem(`${key}:offset:${word.id}`, "30001");
    storage.setItem(`${key}:offset:${line.id}`, "   ");
    storage.setItem(`${key}:theme`, "__proto__");
    expect(readStoredSongOptions(storage, scope, track.id)).toEqual({ pin: undefined, offsets: {} });
    expect(sourceOffset(changeSourceOffset({}, word.id, -31_250), word.id)).toBe(-30_000);
    expect(sourceOffset(changeSourceOffset({}, word.id, NaN), word.id)).toBeUndefined();
  });
});

describe("lyric typography and clock-driven motion", () => {
  it("keeps character-level timing for standalone Chinese graphemes", () => {
    // d82caf09: a dictionary word may span multiple independently timed characters.
    for (const text of ["清晨", "音乐", "城市", "中国", "天空"]) for (const delay of [1, 300, 1000]) {
      expect(renderedCueKind({ id: "han", kind: "words", startMs: 0, language: "zh-Hans",
        words: [{ text: text.slice(0, 1), startMs: 0 }, { text: text.slice(1), startMs: delay }],
      })).toBe("words");
    }
  });
  it("counts displayed graphemes instead of code units", () => {
    expect(lyricDensity("👩‍👩‍👧‍👦".repeat(16))).toBe("display");
    expect(lyricDensity("a\u0301".repeat(35))).toBe("dense");
    expect(lyricDensity("静".repeat(113))).toBe("reading");
  });

  it("selects the reading family for the whole recording when a lyric needs a different script", () => {
    const latin = { kind: "plain", lines: [{ id: "one", text: "Mañana volverá la luz." }] } satisfies Lyrics;
    expect(needsReadingFont(latin, "Night train")).toBe(false);
    expect(needsReadingFont({ ...latin, lines: [...latin.lines, { id: "two", text: "Η ήρεμη αυγή" }] }, "Night train")).toBe(true);
    expect(needsReadingFont({ kind: "none" }, "静かな夜")).toBe(true);
  });
});
