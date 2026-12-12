import type { z } from "zod";
import type { openAlbumArtwork, openAlbumProgram } from "../../shared/open-album-artwork";

const words = (title: string) => title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const phrase = (text: string, name: string) => Boolean(name && ` ${text} `.includes(` ${name} `));

function ordinal(value: string): number {
  if (/^\d+$/.test(value)) return Number(value);
  const numerals: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  const values = Array.from(value, (letter) => numerals[letter] ?? 0);
  return values.reduce((total, value, index) => total + (value < (values[index + 1] ?? 0) ? -value : value), 0);
}

const workName = (title: string) => words(title
  .replace(/\([^()]*\)/g, " ")
  .replace(/,\s*BWV\s+\d[\d\s–—-]*$/i, ""))
  .replace(/^the /, "").replace(/\b(book|volume) ([ivxlc]+)\b/g, (_, type, number) => `${type} ${ordinal(number)}`);
const inContext = (title: string, name: string, artist: string) =>
  title === name || (Boolean(artist) && (title === `${artist} ${name}` || title === `${name} ${artist}`));

function workAndMovement(title: string) {
  const separator = title.indexOf(": ");
  if (separator < 0) return;
  const work = title.slice(0, separator);
  return { name: workName(work), movement: words(title.slice(separator + 2)) };
}

function variationNumbers(title: string, work: string, movement?: string) {
  const named = Array.from(title.matchAll(/\b(?:vario|variatio|variation) (\d+)\b/g), (match) => Number(match[1]));
  if (named.length > 0) return named.join(",");
  const workStart = title.indexOf(` ${work}`);
  if (workStart < 0) return;
  const prefix = title.slice(0, workStart);
  const numbers = prefix.match(/(?:^| )\d+(?: \d+)?$/)?.[0];
  if (numbers) return numbers.trim().split(" ").map(Number).join(",");
  const namedPrefix = prefix.match(/\b(\d+) (\p{L}{4,})$/u);
  if (namedPrefix?.[2] && movement && phrase(movement, namedPrefix[2])) return String(Number(namedPrefix[1]));
}

function bwvNumbers(title: string) {
  return Array.from(title.matchAll(/\bbwv\s+(\d+)\b(?:\s*(?:[-–—]|\bto\b)\s*(\d+)\b)?/gi),
    ([, first, last]) => last ? `${first}-${last}` : first);
}

function matchesCatalogMovement(recording: string, supplied: ReturnType<typeof bwvNumbers>, title: string) {
  const track = workAndMovement(title);
  if (!track) return false;
  const [catalogBwv] = bwvNumbers(title);
  if (catalogBwv && supplied.length > 0 && (supplied.length !== 1 || supplied[0] !== catalogBwv)) return false;
  const movements = Array.from(recording.matchAll(/\b(prelude|fugue)(?: (?:no )?([ivxlc]+|\d+)\b)?/g));
  const scoredMovement = track.movement.match(/^(prelude|fugue) ([ivxlc]+|\d+)\b/);
  if (scoredMovement && catalogBwv && supplied[0] === catalogBwv && movements.length === 1) {
    const [ , kind, number ] = movements[0] ?? [];
    return kind === scoredMovement[1] && (!number || ordinal(number) === ordinal(scoredMovement[2] ?? ""));
  }
  if (!phrase(recording, track.name)) return false;
  const variation = variationNumbers(track.movement, track.name);
  if (variation) return variation === variationNumbers(recording, track.name, track.movement);
  const aria = track.movement.match(/^aria(?: da capo)?\b/)?.[0];
  return Boolean(aria && aria === recording.match(/\baria(?: da capo)?\b/)?.[0]);
}

export function matchesOpenAlbumRecording(
  album: Pick<z.infer<typeof openAlbumArtwork>, "title" | "artist">,
  program: z.infer<typeof openAlbumProgram>,
  recording: { title: string; durationMs?: number },
) {
  const { durationMs } = recording;
  if (!durationMs || durationMs <= 0) return false;
  const title = words(recording.title);
  if (!title) return false;

  const artist = words(album.artist);
  const supplied = bwvNumbers(recording.title);
  const durationAndTitleMatches = program.filter((track) =>
    (track.durationMs === undefined || Math.abs(durationMs - track.durationMs) <= 8_000) &&
    (inContext(title, words(track.title), artist) || matchesCatalogMovement(title, supplied, track.title)));
  if (durationAndTitleMatches.length === 1 && durationAndTitleMatches[0]?.durationMs !== undefined) return true;

  if (program.length < 2 || !program.every((track) => track.durationMs !== undefined)) return false;
  const total = program.reduce((sum, track) => sum + (track.durationMs ?? 0), 0);
  // An album video can include a few seconds of credits and transitions between movements.
  if (Math.abs(durationMs - total) > Math.max(5_000, Math.min(45_000, total * 0.01))) return false;
  if (supplied.length > 0) {
    const declared = bwvNumbers(album.title);
    const editionNumbers = declared.length > 0 ? declared : bwvNumbers(program[0]?.title ?? "").filter((number) =>
      program.every((track) => bwvNumbers(track.title).includes(number)));
    if (editionNumbers.length > 0 && supplied.some((number) => !editionNumbers.includes(number))) return false;
  }
  if (inContext(title, words(album.title), artist)) return true;
  const work = workAndMovement(program[0]?.title ?? "")?.name;
  return Boolean(work && phrase(workName(album.title), work) && phrase(workName(recording.title), work) &&
    program.every((track) => workAndMovement(track.title)?.name === work));
}
