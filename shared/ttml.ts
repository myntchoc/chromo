import { SaxesParser, type SaxesTagNS } from "saxes";
import { maxLyricFileBytes } from "./lrc";
import { isSinglePhraseCue, isVocalLine, type LyricLane, type LyricLine, type Lyrics, separateOverlaps, type TextLyricLine, type UntimedLyricAnnotation, type WordCue } from "./lyric-timeline";

const ttml = "http://www.w3.org/ns/ttml";
const metadata = `${ttml}#metadata`;
const xml = "http://www.w3.org/XML/1998/namespace";
const appleNamespaces = new Set([
  "http://itunes.apple.com/lyric-ttml-extensions",
  "http://music.apple.com/lyric-ttml-internal",
  "http://music.apple.com/lyric-ttml-extensions",
]);

type Interval = { start: number; end?: number };
type Part = { text: string; timing?: Interval };
type Frame = {
  name: string; timing: Interval; skip: boolean; word?: Interval;
  agent?: string; kind?: LyricLane["kind"]; language?: string; note?: Caption;
};
type Caption = { timing?: Interval; parts: Part[]; lane?: LyricLane; language?: string; startsWithWord?: boolean };
type Paragraph = Caption & { notes: Caption[] };

function roleKind(value: string | undefined): LyricLane["kind"] | undefined {
  const roles = value?.split(/\s+/) ?? [];
  if (roles.includes("x-translation")) return "translation";
  if (roles.includes("x-romanization") || roles.includes("x-roman")) return "romanization";
  if (roles.includes("x-bg")) return "background";
  return undefined;
}

function cueLane(kind: LyricLane["kind"] | undefined, agent: string | undefined, language: string | undefined): LyricLane | undefined {
  if (!kind && !agent) return undefined;
  const role = kind ?? "vocal";
  return { kind: role, id: role === "vocal" ? `agent:${agent}` : `${agent ?? "default"}:${language ?? "und"}` };
}

function milliseconds(value: string, apple: boolean): number {
  const offset = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(value);
  const clock = /^(\d{2,}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(value);
  const appleClock = apple && /^(?:(\d+):)?([0-5]?\d(?:\.\d+)?)$/.exec(value);
  if (offset) {
    const scale = offset[2] === "ms" ? 1 : offset[2] === "s" ? 1000 : offset[2] === "m" ? 60_000 : 3_600_000;
    return Math.round(Number(offset[1]) * scale);
  }
  if (clock) return Math.round((Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3])) * 1000);
  if (appleClock) return Math.round((Number(appleClock[1] ?? 0) * 60 + Number(appleClock[2])) * 1000);
  throw new Error("This TTML file uses an unsupported time format.");
}

function interval(tag: SaxesTagNS, parent: Interval, apple: boolean): Interval {
  const begin = tag.attributes.begin?.value;
  const end = tag.attributes.end?.value;
  const duration = tag.attributes.dur?.value;
  const origin = apple ? 0 : parent.start;
  const start = begin === undefined ? parent.start : origin + milliseconds(begin, apple);
  const until = end === undefined ? parent.end : origin + milliseconds(end, apple);
  const fromDuration = duration === undefined ? until : start + milliseconds(duration, apple);
  return { start, end: Math.min(parent.end ?? Infinity, until ?? Infinity, fromDuration ?? Infinity) };
}

function wordCues(parts: Part[], line: Interval): [WordCue, ...WordCue[]] | undefined {
  const words: WordCue[] = [];
  let prefix = "";
  for (const part of parts) {
    const text = part.text.replace(/\s+/g, " ");
    const word = part.timing;
    const previous = words.at(-1);
    if (!text.trim() || (!word && /^[\p{P} ]+$/u.test(text))) {
      if (previous) previous.text = (previous.text + text).replace(/ +/g, " ");
      else prefix = (prefix + text).replace(/ +/g, " ").trimStart();
      continue;
    }
    if (!word || word.start < line.start || word.start >= (line.end ?? Infinity) ||
      (previous && (word.start <= previous.startMs || word.start < (previous.endMs ?? 0))) ||
      (word.end !== undefined && (word.end <= word.start || word.end > (line.end ?? Infinity)))) return;
    words.push({ text: prefix + text, startMs: word.start, endMs: word.end });
    prefix = "";
  }
  const [first, ...rest] = words;
  return first && words.every(({ text }) => text.length <= 500) ? [first, ...rest] : undefined;
}

function timingFromWords(parts: Part[], bounds: Interval, durationMs: number): Interval | undefined {
  const words = wordCues(parts, { start: bounds.start, end: Math.min(bounds.end ?? durationMs, durationMs) });
  if (words) return { start: words[0].startMs, end: words.at(-1)?.endMs };
}

export function parseTtml(source: string, durationMs: number): Lyrics {
  if (new TextEncoder().encode(source).byteLength > maxLyricFileBytes) throw new Error("Choose a TTML file under 128 KiB.");
  const parser = new SaxesParser({ xmlns: true });
  const frames: Frame[] = [];
  const paragraphs: Paragraph[] = [];
  let current: Paragraph | undefined;
  let apple = false;
  let lineOnly = false;
  let partCount = 0;
  const clock: Interval = { start: 0 };
  const addText = (text: string) => {
    const frame = frames.at(-1);
    if (!current || !frame || frame.skip) return;
    const parts = (frame.note ?? current).parts;
    const previous = parts.at(-1);
    if (previous && previous.timing === frame.word) previous.text += text;
    else {
      if (++partCount > 20_000) throw new Error("The TTML file contains too many lyric segments.");
      parts.push({ text, timing: frame.word });
    }
  };
  parser.on("doctype", () => { throw new Error("TTML document type declarations are unsupported."); });
  parser.on("opentag", (tag) => {
    const parent = frames.at(-1);
    if (frames.length >= 32) throw new Error("The TTML file is nested too deeply.");
    if (!parent) {
      if (tag.uri !== ttml || tag.local !== "tt") throw new Error("Expected a TTML document.");
      const timebase = Object.values(tag.attributes).find((attr) => attr.local === "timeBase")?.value;
      if (timebase && timebase !== "media") throw new Error("This TTML file does not use media time.");
      apple = Object.values(tag.ns).some((namespace) => appleNamespaces.has(namespace));
      lineOnly = Object.values(tag.attributes).some((attr) => appleNamespaces.has(attr.uri) &&
        attr.local === "timing" && attr.value === "Line");
    }
    const attributes = Object.values(tag.attributes);
    const role = roleKind(attributes.find((attr) => attr.uri === metadata && attr.local === "role")?.value);
    const kind = role ?? parent?.kind;
    const ownAgent = attributes.find((attr) => attr.uri === metadata && attr.local === "agent")?.value.trim().replace(/\s+/g, " ");
    const agent = ownAgent && ownAgent.length <= 100 ? ownAgent : parent?.agent;
    const ownLanguage = attributes.find((attr) => attr.uri === xml && attr.local === "lang")?.value;
    const language = ownLanguage === undefined ? parent?.language
      : /^[A-Za-z][A-Za-z0-9-]{0,34}$/.test(ownLanguage) ? ownLanguage : undefined;
    const skip = parent?.skip === true || tag.uri !== ttml || tag.local === "head";
    if (!skip && tag.attributes.timeContainer?.value === "seq") throw new Error("Sequential TTML containers are unsupported.");
    const timing = skip ? parent?.timing ?? clock : interval(tag, parent?.timing ?? clock, apple);
    const bounded = { start: timing.start, end: Number.isFinite(timing.end) ? timing.end : undefined };
    const newNote = !skip && current && tag.local === "span" && role && kind !== parent?.kind ? {
      timing: tag.attributes.begin || tag.attributes.end || tag.attributes.dur || current.timing ? bounded : undefined,
      parts: [], lane: cueLane(kind, agent, language), language,
      startsWithWord: kind === "background" && !tag.attributes.begin,
    } satisfies Caption : undefined;
    if (newNote) current?.notes.push(newNote);
    const word = newNote ? undefined : !skip && tag.local === "span" && tag.attributes.begin && !lineOnly
      ? { start: bounded.start, end: tag.attributes.end || tag.attributes.dur ? bounded.end : undefined }
      : parent?.word;
    frames.push({ name: tag.local, skip, timing: bounded, word, kind, agent, language, note: newNote ?? parent?.note });
    if (skip) return;
    if (tag.local === "p") {
      if (current || !frames.some((frame) => frame.name === "body")) throw new Error("Unexpected TTML paragraph.");
      current = { timing: tag.attributes.begin ? bounded : undefined, parts: [], lane: cueLane(kind, agent, language), language, notes: [] };
    } else if (tag.local === "br") addText(" ");
  });
  parser.on("text", addText);
  parser.on("cdata", addText);
  parser.on("closetag", (tag) => {
    const frame = frames.pop();
    if (!frame?.skip && frame?.name === "p" && current) {
      if (paragraphs.length >= 1600) throw new Error("The TTML file contains too many lyric lines.");
      if (!current.timing) {
        current.timing = timingFromWords(current.parts, frame.timing, durationMs);
        if (tag.attributes.end || tag.attributes.dur) {
          current.timing = { start: current.timing?.start ?? frame.timing.start, end: frame.timing.end };
        }
        for (const note of current.notes) {
          note.timing ??= timingFromWords(note.parts, frame.timing, durationMs);
          if (!isVocalLine(note)) note.timing ??= current.timing;
        }
      }
      paragraphs.push(current);
      current = undefined;
    }
  });
  parser.write(source).close();

  const plain: TextLyricLine[] = [];
  const timed: LyricLine[] = [];
  const untimedAnnotations: UntimedLyricAnnotation[] = [];
  const captions = paragraphs.flatMap((paragraph) => [paragraph, ...paragraph.notes]);
  if (captions.length > 1600) throw new Error("The TTML file contains too many lyric lines.");
  for (const [index, { timing, parts, lane, language, startsWithWord }] of captions.entries()) {
    const text = parts.map((part) => part.text).join("").replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (text.length > 4000) throw new Error("A TTML lyric line is too long.");
    const cue = { id: `ttml-${index}`, lane, language };
    plain.push({ ...cue, text });
    if (!timing || !Number.isSafeInteger(timing.start) || timing.start >= durationMs ||
      (timing.end !== undefined && (timing.end <= timing.start || timing.end > durationMs))) {
      if (lane?.kind === "translation" || lane?.kind === "romanization") {
        untimedAnnotations.push({ ...cue, text, lane: { id: lane.id, kind: lane.kind } });
      }
      continue;
    }
    const words = wordCues(parts, { start: timing.start, end: timing.end ?? durationMs });
    const startMs = startsWithWord && words ? words[0].startMs : timing.start;
    timed.push(words && !isSinglePhraseCue(words) ? { kind: "words", ...cue, startMs, endMs: timing.end, words }
      : { kind: "line", ...cue, startMs, endMs: timing.end, text });
  }
  const separated = timed.length + untimedAnnotations.length === plain.length && timed.some(isVocalLine)
    ? separateOverlaps(timed) : undefined;
  const [first, ...rest] = separated ?? [];
  if (first) return { kind: "timed", lines: [first, ...rest],
    ...(untimedAnnotations.length ? { untimedAnnotations } : {}),
  };
  if (plain.length) return { kind: "plain", lines: plain };
  throw new Error("The TTML file does not contain any lyrics.");
}
