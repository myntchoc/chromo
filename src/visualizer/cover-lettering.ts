import { coverTextKey } from "../../shared/typography";

export type CoverLetteringRegion = {
  text: string;
  confidence: number;
  rect: { left: number; top: number; right: number; bottom: number };
};

export type CoverLetteringExpected = { album: string; artist: string };

function followsLine(first: CoverLetteringRegion, second: CoverLetteringRegion) {
  const a = first.rect;
  const b = second.rect;
  const height = a.bottom - a.top;
  const nextHeight = b.bottom - b.top;
  const gap = b.top - a.bottom;
  const overlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  return gap >= -Math.min(height, nextHeight) * 0.15 &&
    gap <= Math.max(height, nextHeight) * 0.9 &&
    nextHeight / height >= 0.65 && nextHeight / height <= 1.5 &&
    overlap >= Math.min(a.right - a.left, b.right - b.left) * 0.6;
}

function associateRole(regions: readonly CoverLetteringRegion[], text: string, other: string) {
  const expected = coverTextKey(text);
  if (expected.length < 3 || expected === other) return [];
  const withKeys = regions.map((region) => ({ key: coverTextKey(region.text), region }));
  const exact = withKeys.filter(({ key }) => key === expected);
  if (exact.length) return exact.length === 1 ? exact.map(({ region }) => region) : [];

  const fragments = withKeys.filter(({ key, region }) =>
    key.length >= 2 && key !== other && expected.includes(key) && region.confidence >= 0.85)
    .sort((a, b) => a.region.rect.top - b.region.rect.top);
  const words = text.normalize("NFKC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
  const wordEnds = new Set<number>();
  let offset = 0;
  for (const word of words) {
    offset += coverTextKey(word).length;
    wordEnds.add(offset);
  }
  const canBreakAt = (position: number) => wordEnds.has(position) ||
    (words.length === 1 && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text));
  const matches: CoverLetteringRegion[][] = [];
  for (const [index, first] of fragments.entries()) {
    if (!expected.startsWith(first.key) || !canBreakAt(first.key.length)) continue;
    for (const [secondIndex, second] of fragments.entries()) {
      if (secondIndex <= index || !followsLine(first.region, second.region)) continue;
      const prefix = first.key + second.key;
      if (prefix === expected) matches.push([first.region, second.region]);
      if (prefix !== expected && expected.startsWith(prefix) && canBreakAt(prefix.length)) {
        for (const third of fragments.slice(secondIndex + 1)) {
          if (prefix + third.key === expected && followsLine(second.region, third.region)) {
            matches.push([first.region, second.region, third.region]);
          }
        }
      }
    }
  }
  if (matches.length) return matches.length === 1 ? matches[0] ?? [] : [];

  const largestHeight = Math.max(0, ...regions.map(({ rect }) => rect.bottom - rect.top));
  const variants = withKeys.filter(({ key, region }) =>
    key.length >= 5 && expected.length >= 5 && key !== other && region.confidence >= 0.92 &&
    region.rect.bottom - region.rect.top >= largestHeight * 0.6 &&
    (key.slice(0, -1) === expected || expected.slice(0, -1) === key ||
     (key.length === expected.length && key.slice(0, -1) === expected.slice(0, -1))));
  return variants.length === 1 ? variants.map(({ region }) => region) : [];
}

export function associateCoverLettering(regions: readonly CoverLetteringRegion[], expected: CoverLetteringExpected) {
  const album = coverTextKey(expected.album);
  const artist = coverTextKey(expected.artist);
  const albumRegions = associateRole(regions, expected.album, artist);
  const artistRegions = associateRole(regions, expected.artist, album);
  if (artistRegions.some((region) => albumRegions.includes(region))) return { album: [], artist: [] };
  return { album: albumRegions, artist: artistRegions };
}
