import { isSinglePhraseCue, lineText, type LyricLine, type Lyrics, type WordCue } from "./lyric-timeline";

const lineTag = /\[(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?\]/gy;
const wordTag = /<(\d{1,3}):([0-5]\d)(?:\.(\d{1,3}))?>/g;
const metadata = /^\[(?:ar|al|ti|au|by|length|re|ve|offset):.*\]$/i;
export const maxLyricFileBytes = 128 * 1024;

function timestamp(match: RegExpExecArray | RegExpMatchArray) {
  return Number(match[1]) * 60_000 + Number(match[2]) * 1_000 + Number((match[3] ?? "").padEnd(3, "0"));
}

function wordCues(text: string, startMs: number, adjustment: number, durationMs: number): [WordCue, ...WordCue[]] | undefined {
  if (/<\d+:/.test(text.replace(wordTag, ""))) return;
  const matches = [...text.matchAll(wordTag)];
  const first = matches[0];
  if (!first || text.slice(0, first.index).trim()) return;
  const cues: WordCue[] = [];
  for (let index = 0; index < matches.length; index++) {
    const match = matches[index];
    if (!match || match.index === undefined) return;
    const next = matches[index + 1];
    const word = text.slice(match.index + match[0].length, next?.index);
    if (!word.trim()) {
      if (!next && !word) break;
      return;
    }
    const start = timestamp(match) + adjustment;
    const end = next ? timestamp(next) + adjustment : undefined;
    if (start < startMs || start >= durationMs || (end !== undefined && (end <= start || end > durationMs))) return;
    cues.push({ text: word, startMs: start, endMs: end });
  }
  const [head, ...tail] = cues;
  return head ? [head, ...tail] : undefined;
}

export function parseLocalLyrics(source: string, durationMs: number): Lyrics {
  const lines = source.replace(/^\ufeff/, "").split(/\r?\n/);
  const offsetTag = lines.find((line) => /^\[offset:/i.test(line.trim()));
  const parsedOffset = offsetTag?.trim().match(/^\[offset:([+-]?\d{1,5})\]$/i)?.[1];
  const offset = parsedOffset === undefined ? 0 : Number(parsedOffset);
  if (Math.abs(offset) > 30_000 || (offsetTag && parsedOffset === undefined)) {
    throw new Error("The lyric file has an invalid timing offset.");
  }

  const timed: LyricLine[] = [];
  const plain: { id: string; text: string }[] = [];
  for (const [index, row] of lines.entries()) {
    const value = row.trim();
    if (!value || metadata.test(value)) continue;
    lineTag.lastIndex = 0;
    const stamps: number[] = [];
    let textStart = 0;
    for (let match = lineTag.exec(value); match; match = lineTag.exec(value)) {
      stamps.push(timestamp(match));
      textStart = lineTag.lastIndex;
    }
    const raw = value.slice(textStart);
    const text = raw.replace(wordTag, "").trim();
    if (!text) continue;
    if (!stamps.length) {
      if (/^\[\d+[:.]/.test(value) || raw !== text) throw new Error("The lyric file contains an invalid timestamp.");
      plain.push({ id: `import-${index}`, text });
    }
    for (const [stampIndex, stamp] of stamps.entries()) {
      const id = `import-${index}-${stampIndex}`;
      const startMs = stamp - offset;
      if (startMs < 0 || startMs >= durationMs) throw new Error("A lyric timestamp falls outside this recording.");
      const words = stamps.length === 1 ? wordCues(raw, startMs, -offset, durationMs) : undefined;
      timed.push(words && !isSinglePhraseCue(words)
        ? { kind: "words", id, startMs, words }
        : { kind: "line", id, startMs, text, ...(words && { endMs: words[0].endMs }) });
    }
  }
  if (timed.length && plain.length) throw new Error("The lyric file mixes lines with and without timestamps.");
  const grouped: LyricLine[] = [];
  for (const line of timed.sort((a, b) => a.startMs - b.startMs)) {
    const previous = grouped.at(-1);
    if (previous?.startMs !== line.startMs) {
      grouped.push(line);
      continue;
    }
    const endMs = previous.endMs !== undefined && line.endMs !== undefined
      ? Math.max(previous.endMs, line.endMs) : undefined;
    grouped[grouped.length - 1] = {
      kind: "line", id: previous.id, startMs: line.startMs, endMs, text: `${lineText(previous)}\n${lineText(line)}`,
    };
  }
  const [first, ...rest] = grouped;
  if (first) return { kind: "timed", lines: [first, ...rest] };
  if (plain.length) return { kind: "plain", lines: plain };
  throw new Error("The lyric file does not contain any lyrics.");
}
