import { type LyricCandidate, toLineLyrics } from "./sources";
import { type Lyrics, lyricsTier } from "../../shared/lyric-timeline";

export const demoDuration = 16;

export type DemoTrack = {
  kind: "demo";
  id: string;
  title: string;
  theme: "blue-hour" | "paper-sun" | "afterimage";
  midiRoot: number;
  chorusCueSeconds?: number;
  lyrics: Lyrics;
};

export const demoTracks: readonly [DemoTrack, ...DemoTrack[]] = [
  {
    kind: "demo", id: "porch-light",
    title: "Porch Light",
    theme: "blue-hour",
    midiRoot: 50,
    lyrics: { kind: "timed", lines: [
      { kind: "words", id: "porch-1", startMs: 1_000, words: [
        { text: "Leave ", startMs: 1_000, endMs: 1_600 },
        { text: "the ", startMs: 1_600, endMs: 2_000 },
        { text: "porch ", startMs: 2_000, endMs: 2_700 },
        { text: "light ", startMs: 2_700, endMs: 3_500 },
        { text: "on", startMs: 3_500, endMs: 4_700 },
      ] },
      { kind: "words", id: "porch-2", startMs: 5_000, words: [
        { text: "Blue ", startMs: 5_000, endMs: 5_700 },
        { text: "drifts ", startMs: 5_700, endMs: 6_300 },
        { text: "across ", startMs: 6_300, endMs: 7_000 },
        { text: "the ", startMs: 7_000, endMs: 7_400 },
        { text: "lawn", startMs: 7_400, endMs: 8_800 },
      ] },
      { kind: "words", id: "porch-3", startMs: 9_000, words: [
        { text: "I ", startMs: 9_000, endMs: 9_350 },
        { text: "can ", startMs: 9_350, endMs: 10_000 },
        { text: "find ", startMs: 10_000, endMs: 10_600 },
        { text: "my ", startMs: 10_600, endMs: 11_100 },
        { text: "way ", startMs: 11_100, endMs: 12_000 },
        { text: "back", startMs: 12_000, endMs: 14_200 },
      ] },
    ] },
  },
  {
    kind: "demo", id: "window-open",
    title: "Window Open",
    theme: "paper-sun",
    midiRoot: 55,
    lyrics: { kind: "timed", lines: [
      { kind: "words", id: "window-1", startMs: 1_000, words: [
        { text: "Let ", startMs: 1_000, endMs: 1_700 },
        { text: "the ", startMs: 1_700, endMs: 2_200 },
        { text: "morning ", startMs: 2_200, endMs: 3_300 },
        { text: "in", startMs: 3_300, endMs: 4_600 },
      ] },
      { kind: "line", id: "window-2", text: "Sunlight folds across the floor", startMs: 5_000 },
      { kind: "line", id: "window-3", text: "I leave the window open", startMs: 9_000 },
    ] },
  },
  {
    kind: "demo", id: "signal",
    title: "Signal",
    theme: "afterimage",
    midiRoot: 48,
    chorusCueSeconds: 5,
    lyrics: { kind: "timed", lines: [
      { kind: "line", id: "signal-1", text: "Little lights across the station", startMs: 1_000 },
      { kind: "line", id: "signal-2", text: "A signal blinks above the street", startMs: 5_000 },
      { kind: "line", id: "signal-3", text: "I follow it until the colors meet", startMs: 9_000 },
    ] },
  },
  {
    kind: "demo", id: "postcard",
    title: "Postcard",
    theme: "paper-sun",
    midiRoot: 53,
    lyrics: { kind: "plain", lines: [
      { id: "postcard-1", text: "I wrote the address twice" },
      { id: "postcard-2", text: "Left the postcard by the stairs" },
      { id: "postcard-3", text: "The rest could wait until tomorrow" },
    ] },
  },
  {
    kind: "demo", id: "horizon",
    title: "Horizon",
    theme: "blue-hour",
    midiRoot: 57,
    lyrics: { kind: "none" },
  },
];

export const albumLabels = {
  "blue-hour": "Blue Hour",
  "paper-sun": "Paper Sun",
  afterimage: "Afterimage",
};

export function demoSources(track: DemoTrack): LyricCandidate[] {
  if (track.lyrics.kind === "none") return [];
  const primary: LyricCandidate = {
    id: "demo-original",
    provider: "demo-studio",
    label: "Chromo demo lyrics",
    playbackAssetId: track.id,
    complete: true,
    evidence: "demo",
    lyrics: track.lyrics,
  };
  if (track.lyrics.kind !== "timed" || lyricsTier(track.lyrics) === "line") return [primary];
  return [primary, {
    ...primary,
    id: "demo-line",
    provider: "demo-line",
    label: "Chromo demo line edition",
    lyrics: toLineLyrics(track.lyrics),
  }];
}

// Only bundled pitches can retain a waveform. Each caller owns its Blob and URL.
const waveforms = new Map<number, Blob | undefined>(demoTracks.map(({ midiRoot }) => [midiRoot, undefined]));

export function demoAudio(midiRoot: number): Blob {
  const cached = waveforms.get(midiRoot);
  if (cached) return cached.slice(0, cached.size, cached.type);
  const sampleRate = 16_000;
  const sampleCount = demoDuration * sampleRate;
  const pcmBytes = sampleCount * 2;
  const buffer = new ArrayBuffer(44 + pcmBytes);
  const header = new DataView(buffer);
  const encoder = new TextEncoder();
  const bytes = new Uint8Array(buffer);
  bytes.set(encoder.encode("RIFF"), 0);
  bytes.set(encoder.encode("WAVEfmt "), 8);
  bytes.set(encoder.encode("data"), 36);
  header.setUint32(4, 36 + pcmBytes, true);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(40, pcmBytes, true);

  const melody = [0, 7, 10, 12, 5, 12, 10, 7, 3, 10, 12, 15, 7, 14, 12, 7];
  const frequencies = melody.map((step) => 440 * 2 ** ((midiRoot + step - 69) / 12));
  for (let sample = 0; sample < sampleCount; sample++) {
    const time = sample / sampleRate;
    const beat = time % 0.5;
    const hz = frequencies[Math.floor(time * 2) % frequencies.length] ?? 440;
    const envelope = Math.min(beat * 80, 1) * Math.exp(-beat * 7);
    const fade = Math.min(time * 12, (demoDuration - time) * 2, 1);
    const wave = Math.sin(2 * Math.PI * hz * beat) + 0.24 * Math.sin(4 * Math.PI * hz * beat);
    header.setInt16(44 + sample * 2, Math.round(wave * envelope * fade * 6_000), true);
  }
  const audio = new Blob([buffer], { type: "audio/wav" });
  if (waveforms.has(midiRoot)) waveforms.set(midiRoot, audio.slice(0, audio.size, audio.type));
  return audio;
}
