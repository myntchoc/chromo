import { describe, expect, it } from "vitest";
import { associateCoverLettering, type CoverLetteringRegion } from "../src/visualizer/cover-lettering";

function line(text: string, top = 20, confidence = 0.97, height = 24): CoverLetteringRegion {
  return { text, confidence, rect: { left: 10, right: 200, top, bottom: top + height } };
}

describe("cover lettering association", () => {
  it("accepts the unique prominent terminal spelling variant and identifies the artist independently", () => {
    const title = line("blond");
    const artist = line("Frank Ocean", 70);
    expect(associateCoverLettering([title, artist], { album: "Blonde", artist: "Frank Ocean" }))
      .toEqual({ album: [title], artist: [artist] });
  });

  it("withholds a weak, visually subordinate, or conflicting spelling variant", () => {
    const expected = { album: "Blonde", artist: "Frank Ocean" };
    for (const regions of [
      [line("blond", 20, 0.91)],
      [line("blond", 20, 0.95, 12), line("Frank Ocean", 70)],
      [line("blond"), line("Blondy", 70)],
    ]) {
      expect(associateCoverLettering(regions, expected).album).toEqual([]);
    }
  });

  it("associates a printed title across nearby aligned lines and preserves separate specimens", () => {
    const first = line("FIELD");
    const title = [first, line("NOTES!", 52)];
    const expected = { album: "Field Notes", artist: "" };
    expect(associateCoverLettering(title, expected).album).toEqual(title);
    expect(associateCoverLettering([first, line("NOTES!", 130)], expected).album).toEqual([]);
    expect(associateCoverLettering([line("FIEL"), line("D NOTES!", 52)], expected).album).toEqual([]);
  });

  it("withholds ambiguous roles and prefers an exact reading over a spelling variant", () => {
    const exact = line("Blonde", 100);
    expect(associateCoverLettering([line("Blond"), exact], { album: "Blonde", artist: "" }).album)
      .toEqual([exact]);
    expect(associateCoverLettering([exact], { album: "Blonde", artist: "Blonde" }))
      .toEqual({ album: [], artist: [] });
    expect(associateCoverLettering([line("Blonde"), exact], { album: "Blonde", artist: "" }).album)
      .toEqual([]);
  });
});
