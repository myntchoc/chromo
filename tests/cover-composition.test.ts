import { describe, expect, it } from "vitest";
import { albumTitle, coverComposition, coverSignature, coverTreatment, sameCover } from "../src/visualizer/cover-composition";

const size = 36;
function cover(paint: (x: number, y: number) => number) {
  const result = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const light = paint(x, y);
      result.set([light, light, light, 255], (y * size + x) * 4);
    }
  }
  return result;
}

describe("artwork composition", () => {
  const focal = cover((x, y) => x < 12 && y < 12 ? 210 : 20);
  const distributed = cover((x, y) => x % 3 === 0 && y % 3 === 0 ? 210 : 20);

  it("gives equal colors and equal contrast different visual treatment when their composition differs", () => {
    const open = coverComposition(focal, size);
    const busy = coverComposition(distributed, size);
    expect(open.contrast).toBe(busy.contrast);
    expect(open.focusX).toBeLessThan(busy.focusX);
    expect(open.density).toBeLessThan(busy.density);
    expect(coverTreatment(open).coverWidth).toBeGreaterThan(coverTreatment(busy).coverWidth);
    expect(coverTreatment(open).lightX).toBeLessThan(coverTreatment(busy).lightX);
    expect(coverTreatment(open).cueMotion).toBeGreaterThan(coverTreatment(busy).cueMotion);
  });

  it("uses horizontal balance and small saturated regions as separate signals", () => {
    const open = coverComposition(focal, size);
    const centered = coverTreatment({ ...open, focusX: .5 });
    const directional = coverTreatment({ ...open, focusX: .65, accentLight: "rgb(220 110 75)" });
    expect(centered.font).toBe("serif");
    expect(directional.font).toBe("sans");
    expect(directional.alignment).toBe("end");
    expect(directional.lightStrength).toBeGreaterThan(centered.lightStrength);
  });

  it("recognizes minor image changes while rejecting a redistribution of the same colors", () => {
    const recompressed = cover((x, y) => x < 12 && y < 12 ? 212 : 21);
    expect(sameCover(coverSignature(focal, size), coverSignature(recompressed, size))).toBe(true);
    expect(sameCover(coverSignature(focal, size), coverSignature(distributed, size))).toBe(false);
    expect(albumTitle("  Bêta   RECORD ")).toBe(albumTitle("Bêta Record"));
  });

  it("uses restrained framing for an unstructured cover", () => {
    const blank = coverComposition(cover(() => 42), size);
    expect(coverTreatment(blank)).toMatchObject({ coverWidth: 228, lightX: 50, lightY: 50, font: undefined });
  });
});
