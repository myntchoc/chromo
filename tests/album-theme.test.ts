import { describe, expect, it } from "vitest";
import { extractBands, restingBands, stripeHeight, stripeLimits } from "../src/visualizer/audio-bands";
import { artworkLighting, artworkProfile, backdropTones, generatedPalette, listeningColors, ratio, type Rgb, type ThemeRecipe } from "../src/visualizer/palette";

function rgb(color: string): Rgb {
  const byte = (start: number) => Number.parseInt(color.slice(start, start + 2), 16);
  return [byte(1), byte(3), byte(5)];
}

function assertListeningContrast(colors: ReturnType<typeof listeningColors>) {
  for (const surface of [colors.page, colors.header, colors.transport, colors.menu]) {
    expect(ratio(rgb(colors.ink), rgb(surface))).toBeGreaterThanOrEqual(7);
    expect(ratio(rgb(colors.muted), rgb(surface))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(colors.border), rgb(surface))).toBeGreaterThanOrEqual(3);
    expect(ratio(rgb(colors.accent), rgb(surface))).toBeGreaterThanOrEqual(3);
  }
  expect(ratio(rgb(colors["accent-ink"]), rgb(colors.accent))).toBeGreaterThanOrEqual(4.5);
}

describe("artwork themes", () => {
  it.each([
    { base: [45, 66, 106, 255], accent: [179, 198, 237, 255], recipe: "blue-hour" },
    { base: [239, 212, 174, 255], accent: [164, 106, 75, 255], recipe: "paper-sun" },
    { base: [232, 32, 149, 255], accent: [82, 59, 88, 255], recipe: "afterimage" },
  ])("keeps $recipe lyrics, labels and mascot features readable", ({ base, accent, recipe }) => {
    const image = new Uint8ClampedArray([...base, ...base, ...base, ...accent, 0, 0, 0, 0]);
    const result = artworkProfile(image);
    expect(result?.recipe).toBe(recipe);
    if (!result) throw new Error("Expected an artwork palette");
    const { primary, muted, surface, badgeInk, badge, mascot, accent: lyricAccent } = result.palette;
    expect(ratio(rgb(primary), rgb(surface))).toBeGreaterThanOrEqual(7);
    expect(ratio(rgb(muted), rgb(surface))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(lyricAccent), rgb(surface))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(badgeInk), rgb(badge))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(mascot.body), rgb(surface))).toBeGreaterThanOrEqual(3);
    expect(ratio(rgb(mascot.eye), rgb(mascot.face))).toBeGreaterThanOrEqual(3);
    expect(ratio(rgb(mascot.outline), rgb(mascot.eye))).toBeGreaterThanOrEqual(4.5);
    for (const tint of Object.values(artworkLighting(result))) {
      for (const text of [primary, muted, lyricAccent]) {
        expect(ratio(rgb(text), rgb(tint))).toBeGreaterThanOrEqual(4.5);
      }
    }
    assertListeningContrast(listeningColors(result.recipe, result.palette, "rgb(118 145 87)"));
  });

  it.each<ThemeRecipe>(["blue-hour", "paper-sun", "afterimage"])("keeps authored %s controls readable", (recipe) => {
    assertListeningContrast(listeningColors(recipe, undefined, "#978570"));
  });

  it("keeps a black cover neutral and retains a small chromatic accent", () => {
    const pixels = new Uint8ClampedArray(2000 * 4);
    for (let pixel = 0; pixel < pixels.length; pixel += 4) pixels[pixel + 3] = 255;
    pixels.set([255, 50, 0, 255, 255, 50, 0, 255], 0);
    const result = artworkProfile(pixels);
    expect(result?.dominant).toBe("#000000");
    expect(result?.accentLight).toBe("#ff3200");
    expect(result?.palette.accent).toMatch(/^#([a-f0-9]{2})\1\1$/);
    if (!result?.accentLight) throw new Error("Expected a cover accent");
    const colors = listeningColors(result.recipe, result.palette, result.accentLight, result.dominant);
    expect(colors.page).toMatch(/^#([a-f0-9]{2})\1\1$/);
    expect(colors.accent).not.toMatch(/^#([a-f0-9]{2})\1\1$/);
    assertListeningContrast(colors);
  });

  it("keeps common cover hues in the moving background and rejects tiny accent lettering", () => {
    const blue = [28, 61, 127, 255];
    const ochre = [186, 154, 37, 255];
    const profile = artworkProfile(new Uint8ClampedArray([...Array(70).fill(blue), ...Array(29).fill(ochre), [244, 0, 190, 255]].flat()));
    expect(profile?.backdrop).toEqual(["#1c3d7f", "#ba9a25"]);
    if (!profile) throw new Error("Expected cover profile");
    const { colors, readable } = backdropTones(profile.recipe, profile, profile.dominant, profile.accentLight ?? profile.dominant);
    expect(colors.every(readable)).toBe(true);
    expect(readable("#ffffff")).toBe(false);
    expect(rgb(colors[1])[2]).toBeGreaterThan(rgb(colors[1])[0]);
    expect(rgb(colors[2])[1]).toBeGreaterThan(rgb(colors[2])[2]);
  });

  it("preserves readable labels where light complementary cover colors overlap", () => {
    const source = [[243, 66, 34, 255], [196, 253, 247, 255], [29, 169, 66, 255], [14, 222, 76, 255]];
    const profile = artworkProfile(new Uint8ClampedArray([60, 47, 34, 21].flatMap((count, i) => Array(count).fill(source[i]).flat())));
    if (!profile) throw new Error("Expected cover profile");
    const { colors } = backdropTones(profile.recipe, profile, profile.dominant, profile.accentLight ?? profile.dominant);
    const [base, lead, edge] = colors.map(rgb);
    if (!base || !lead || !edge) throw new Error("Expected backdrop colors");
    for (let first = 0; first <= 10; first++) {
      for (let second = 0; second <= 10 - first; second++) {
        const blended = (i: 0 | 1 | 2) => (lead[i] * first + edge[i] * second + base[i] * (10 - first - second)) / 10;
        expect(ratio([blended(0), blended(1), blended(2)], rgb(profile.palette.muted))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps prominent cool and warm colors on artwork with a neutral dark mode", () => {
    const pixels = new Uint8ClampedArray([
      ...Array.from({ length: 43 }, () => [30, 30, 30, 255]).flat(),
      ...Array.from({ length: 28 }, () => [11, 112, 190, 255]).flat(),
      ...Array.from({ length: 15 }, () => [218, 65, 45, 255]).flat(),
      ...Array.from({ length: 14 }, () => [110, 75, 60, 255]).flat(),
    ]);
    const result = artworkProfile(pixels);
    expect(result?.dominant).toBe("#0b70be");
    expect(result?.accentLight).toBe("#da412d");
    if (!result?.accentLight) throw new Error("Expected an artwork palette");
    const wash = artworkLighting(result);
    expect(wash["--cover-light-base"]).not.toBe(wash["--cover-light-accent"]);
    const [r, , b] = rgb(result.palette.surface);
    expect(b).toBeGreaterThan(r);
    assertListeningContrast(listeningColors(result.recipe, result.palette, result.accentLight, result.dominant));
  });

  it("keeps bright cover accents from washing out a dark listening view", () => {
    const pixels = new Uint8ClampedArray([
      ...Array.from({ length: 60 }, () => [0, 0, 0, 255]).flat(),
      ...Array.from({ length: 40 }, () => [0, 255, 0, 255]).flat(),
    ]);
    const result = artworkProfile(pixels);
    expect(result?.dominant).toBe("#000000");
    expect(result?.accentLight).toBe("#00ff00");
    if (!result?.accentLight) throw new Error("Expected an artwork palette");
    assertListeningContrast(listeningColors(result.recipe, result.palette, result.accentLight, result.dominant));
  });

  it("falls back when the artwork is fully transparent", () => {
    expect(artworkProfile(new Uint8ClampedArray([255, 255, 255, 0]))).toBeUndefined();
  });
});

it("keeps generated album theme text and controls readable across the listening view", () => {
  const { recipe, palette, dominant, accentLight } = generatedPalette(["album", "record 62", "artist 19"]);
  assertListeningContrast(listeningColors(recipe, palette, accentLight ?? dominant, dominant));
});

describe("mascot stripes", () => {
  it("keeps quiet or unavailable frequency bins at rest and isolates each band", () => {
    const spectrum = new Float32Array(2048).fill(-Infinity);
    expect(extractBands(spectrum, 48_000, 4096)).toEqual(restingBands);
    for (const [band, frequency] of [90, 900, 5000].entries()) {
      const bin = Math.round(frequency * 4096 / 48_000);
      spectrum[bin] = -12;
      expect(extractBands(spectrum, 48_000, 4096)).toEqual(restingBands.map((_, index) => Number(index === band)));
      spectrum[bin] = -Infinity;
    }
  });

  it.each(stripeLimits)("keeps $name between the approved rest and peak heights", ({ rest, peak }) => {
    expect(stripeHeight(rest, peak, -0.2)).toBe(rest);
    expect(stripeHeight(rest, peak, NaN)).toBe(rest);
    expect(stripeHeight(rest, peak, 0.5)).toBe((rest + peak) / 2);
    expect(stripeHeight(rest, peak, 1.2)).toBe(peak);
  });
});
