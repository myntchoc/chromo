import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { matchesOpenAlbumRecording } from "../src/visualizer/open-album-recording";
import { resolveOpenAlbumArtwork } from "../server/open-album-artwork";

const id = "d4743d77-47b2-4c85-b294-f44977d6aa6d";
const publisher = "https://example.bandcamp.com/album/digital-edition";
const archive = "https://archive.org/details/public-edition";
const index = `mbid-${id}`;
const hash = "2".repeat(40);
const options = {
  contact: "https://chromo.live/",
  rateLimitGate: async () => true,
  signal: new AbortController().signal,
};

describe("open album front artwork", () => {
  it.each(["CC BY", "CC0", "restricted", "uncredited", "different bytes"] as const)(
    "checks the license and bytes of a file matching an exact release front: %s", async (result) => {
      const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
      const sha1 = createHash("sha1").update(bytes).digest("hex");
      const url = "https://upload.wikimedia.org/wikipedia/commons/f/f0/Edition_cover.png";
      const source = "https://commons.wikimedia.org/wiki/File:Edition_cover.png";
      const wrap = (value: string) => ({ value });
      const original = `${index}-62.png`;
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (request, init) => {
        const target = new URL(String(request));
        if (target.pathname === "/ws/2/url") {
          return Response.json({ resource: publisher, relations: [{ type: "purchase for download", release: { id } }] });
        }
        if (target.pathname === `/ws/2/release/${id}`) {
          return Response.json({ id, title: "Digital Edition", "artist-credit": [{ name: "Artist" }], relations: [
            { type: "purchase for download", url: { resource: publisher } },
          ] });
        }
        if (target.hostname === "coverartarchive.org") {
          return Response.json({ images: [{ front: true, approved: true, image: `https://coverartarchive.org/release/${id}/62.png` }] });
        }
        if (target.pathname === `/metadata/${index}`) {
          return Response.json({ files: [{ name: original, format: "PNG", sha1, source: "original" }] });
        }
        if (target.searchParams.get("aisha1") === sha1) {
          return Response.json({ query: { allimages: [{ url, descriptionurl: source, size: bytes.length, sha1, extmetadata: {
            License: wrap(result === "CC0" ? "cc0" : "cc-by-4.0"),
            LicenseUrl: wrap(result === "CC0" ? "https://creativecommons.org/publicdomain/zero/1.0/" :
              "https://creativecommons.org/licenses/by/4.0/deed.en"),
            Restrictions: wrap(result === "restricted" ? "Other restrictions" : ""),
            Artist: result === "uncredited" ? undefined : wrap("Artist"),
            Attribution: result === "uncredited" ? undefined : wrap("Cover photographer"),
          } }] } });
        }
        if (target.href === url || target.pathname === `/download/${index}/${original}`) {
          if (target.href === url && !/^Chromo\/.+ \(https:\/\/chromo\.live\)$/.test(new Headers(init?.headers).get("user-agent") ?? "")) {
            return new Response("Please identify your user agent.", { status: 403 });
          }
          const otherFile = target.href === url && result === "different bytes";
          return new Response(otherFile ? bytes.slice(0, 4) : bytes, { headers: { "content-type": "image/png" } });
        }
        return new Response(null, { status: 404 });
      });
      const artwork = (await resolveOpenAlbumArtwork(publisher, { ...options, fetcher }))?.artwork;
      if (result === "CC BY") {
        expect(artwork).toMatchObject({ url, source, sha1, license: "CC-BY-4.0", attribution: "Cover photographer" });
      } else if (result === "CC0") {
        expect(artwork).toMatchObject({ url, source, sha1, license: "CC0-1.0" });
      } else {
        expect(artwork).toBeUndefined();
      }
    },
  );

  it.each(["match", "incomplete track list", "alternate edition", "different front", "unlicensed"] as const)(
    "resolves a publisher-linked CC0 archive front only when the evidence matches: %s", async (result) => {
      let attempts = 0;
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (request) => {
        const url = new URL(String(request));
        if (url.pathname === "/ws/2/url") {
          if (result === "match" && attempts++ === 0) {
            return new Response(null, { status: 503, headers: { "retry-after": "1" } });
          }
          return Response.json({ resource: publisher, relations: [{ type: "purchase for download", release: { id } }] });
        }
        if (url.pathname === `/ws/2/release/${id}`) {
          expect(url.searchParams.get("inc")?.split(" ")).toContain("recordings");
          return Response.json({ id, title: "Digital edition", "artist-credit": [{ name: "Artist" }], relations: [
            { type: "purchase for download", url: { resource: publisher } },
            { type: "download for free", url: { resource: archive } },
          ], media: [
            { "track-count": result === "incomplete track list" ? 3 : 2, tracks: [
              { title: "Opening", length: 180000 }, { title: "Closing", length: null },
            ] },
          ] });
        }
        if (url.hostname === "coverartarchive.org") {
          return new Response(null, { status: 307, headers: { location: `https://archive.org/download/${index}/index.json` } });
        }
        if (url.pathname === `/download/${index}/index.json`) {
          return new Response(null, { status: 302, headers: { location: `https://dn710706.ca.archive.org/0/items/${index}/index.json` } });
        }
        if (url.hostname === "dn710706.ca.archive.org") {
          return Response.json({ images: [
            { front: false, approved: true, image: `http://coverartarchive.org/release/${id}/61.jpg` },
            { front: true, approved: true, image: `http://coverartarchive.org/release/${id}/62.jpg` },
          ] });
        }
        if (url.pathname === `/metadata/${index}`) {
          return Response.json({ files: [{ name: `${index}-62.jpg`, format: "JPEG", sha1: hash, source: "original" }] });
        }
        if (url.pathname === "/metadata/public-edition") {
          return Response.json({
            metadata: {
              identifier: "public-edition",
              "external-identifier": result === "alternate edition" ? [] : [`urn:mb_release_id:${id}`],
              licenseurl: result === "unlicensed" ? null : "https://creativecommons.org/publicdomain/zero/1.0/",
            },
            files: [{ name: "cover.jpg", format: "Item Image", sha1: result === "different front" ? "1".repeat(40) : hash,
              size: "50000", source: "original" }],
          });
        }
        return new Response(null, { status: 404 });
      });

      const actual = await resolveOpenAlbumArtwork(publisher, { ...options, fetcher });
      if (result === "match" || result === "incomplete track list") {
        expect(actual?.artwork).toEqual({
          title: "Digital edition", artist: "Artist", reference: { provider: "musicbrainz-release", id },
          url: "https://archive.org/download/public-edition/cover.jpg", source: archive, license: "CC0-1.0", sha1: hash,
        });
        expect(actual?.program).toEqual(result === "match" ? [
          { title: "Opening", durationMs: 180000 }, { title: "Closing", durationMs: undefined },
        ] : undefined);
      } else expect(actual).toBeUndefined();
    },
  );

  it.each(["match", "exact front available", "unreviewed", "alternate cover", "back cover", "different publisher", "restricted"] as const)(
    "uses a credited CC BY front only when Commons corroborates the exact release: %s", async (result) => {
      const wrap = (value: string) => ({ value });
      const attribution = "Album Artist";
      const url = "https://upload.wikimedia.org/wikipedia/commons/f/f0/Edition_cover.jpg";
      const source = "https://commons.wikimedia.org/wiki/File:Edition_cover.jpg";
      const fetcher = vi.fn<typeof fetch>().mockImplementation(async (request) => {
        const requestUrl = new URL(String(request));
        if (requestUrl.pathname === "/ws/2/url") {
          return Response.json({ resource: publisher, relations: [{ type: "purchase for download", release: { id } }] });
        }
        if (requestUrl.pathname === `/ws/2/release/${id}`) {
          return Response.json({
            id, title: "Digital Edition", "artist-credit": [{ name: "Artist" }],
            relations: [{ type: "purchase for download", url: { resource: publisher } },
              ...(result === "exact front available" ? [{ type: "download for free", url: { resource: archive } }] : [])],
          });
        }
        if (result === "exact front available" && requestUrl.hostname === "coverartarchive.org") {
          return Response.json({ images: [{ front: true, approved: true, image: `https://coverartarchive.org/release/${id}/62.jpg` }] });
        }
        if (result === "exact front available" && requestUrl.pathname === `/metadata/${index}`) {
          return Response.json({ files: [{ name: `${index}-62.jpg`, format: "JPEG", sha1: hash, source: "original" }] });
        }
        if (result === "exact front available" && requestUrl.pathname === "/metadata/public-edition") {
          return Response.json({ metadata: { identifier: "public-edition", "external-identifier": [`urn:mb_release_id:${id}`],
            licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" },
          files: [{ name: "cover.jpg", format: "Item Image", sha1: hash, size: "50000", source: "original" }] });
        }
        if (requestUrl.searchParams.get("generator") === "exturlusage") {
          expect(requestUrl.searchParams.get("geuquery")).toBe(publisher.slice("https://".length));
          return Response.json({ query: { pages: [{ imageinfo: [{
            url, descriptionurl: source, size: 15000, sha1: hash, extmetadata: {
              License: wrap("cc-by-4.0"), LicenseUrl: wrap("https://creativecommons.org/licenses/by/4.0"),
              Restrictions: wrap(result === "restricted" ? "Other restrictions" : ""),
              Categories: wrap(result === "unreviewed" ? "Covers of music albums" :
                "Covers of music albums|Files from external sources with reviewed licenses"),
              Credit: wrap(`<a href="${result === "different publisher" ? `${publisher}-deluxe` : publisher}">Publisher</a>`),
              Artist: wrap(attribution), ObjectName: wrap(result === "alternate cover" ? "Digital Edition Deluxe Cover" : "Digital Edition Cover"),
              ImageDescription: wrap(result === "back cover" ? "Back cover for Digital Edition" : "Album cover for Digital Edition, by Album Artist"),
            },
          }] }] } });
        }
        return new Response(null, { status: 404 });
      });
      const artwork = (await resolveOpenAlbumArtwork(publisher, { ...options, fetcher }))?.artwork;
      if (result === "match") expect(artwork).toEqual({
        reference: { provider: "musicbrainz-release", id }, title: "Digital Edition", artist: "Artist",
        url, source, sha1: hash, attribution, license: "CC-BY-4.0",
      });
      else if (result === "exact front available") expect(artwork).toMatchObject({
        reference: { provider: "musicbrainz-release", id }, url: "https://archive.org/download/public-edition/cover.jpg",
        source: archive, sha1: hash, license: "CC0-1.0",
      });
      else expect(artwork).toBeUndefined();
    },
  );
});

describe("open album playback association", () => {
  const pianist = "Kimiko Ishizaka";
  const clavier = { title: "The Well‐Tempered Clavier, Book I (BWV 846–893)", artist: pianist };
  const clavierMovements = [
    { title: "The Well‐Tempered Clavier, Book I: Fugue XXIV in B minor, BWV 869", durationMs: 482000 },
    { title: "The Well‐Tempered Clavier, Book I: Prelude XXIV in B minor, BWV 869", durationMs: 148000 },
  ];
  const goldberg = { title: "J.S. Bach: “Open” Goldberg Variations, BWV 988 (Piano)", artist: pianist };
  const variations = [
    { title: "Goldberg Variations, BWV 988: Variatio 18 a 1 Clav. Canone alla Sexta", durationMs: 109000 },
    { title: "Goldberg Variations, BWV 988: Variatio 27 a 2 Clav. Canone alla Nona / Variatio 28 a 2 Clav.", durationMs: 257000 },
    { title: "Goldberg Variations, BWV 988: Variatio 30 a 1 Clav. Quodlibet", durationMs: 121000 },
  ];

  it.each([
    ["J.S. Bach, The Well-Tempered Clavier, Book I, Fugue No 24 in B Minor, BWV 869", 483000, true],
    ["J.S. Bach, The Well-Tempered Clavier, Book I, Fugue No 24 in B Minor, BWV 869", 700000, false],
    ["J.S. Bach, The Well-Tempered Clavier, Book I, Prelude No 24 in B Minor, BWV 869", 483000, false],
    ["Kimiko Ishizaka at the Arizona Bach Festival (2014), J.S. Bach, Well-Tempered Clavier, BWV 856-860", 1249000, false],
    ["Well-Tempered Clavier (J.S. Bach), Book 1, Kimiko Ishizaka, piano", 629000, true],
    ["Well-Tempered Clavier (J.S. Bach), Book 1, BWV 846-893", 629000, true],
    ["Well-Tempered Clavier (J.S. Bach), Book 1, BWV 846-860", 629000, false],
    ["Well-Tempered Clavier (J.S. Bach), Book 2, Kimiko Ishizaka, piano", 629000, false],
  ] as const)("compares named movement or complete program and runtime: %s", (title, durationMs, expected) => {
    expect(matchesOpenAlbumRecording(clavier, clavierMovements, { title, durationMs })).toBe(expected);
  });

  it.each([
    ["18 Goldberg Variations (J.S. Bach) complete with score. Kimiko Ishizaka, piano.", 110000, true],
    ["27 28 Goldberg Variations (J.S. Bach) complete with score. Kimiko Ishizaka, piano.", 258000, true],
    ["30 Quodlibet, Goldberg Variations (J.S. Bach) complete with score. Kimiko Ishizaka, piano.", 122000, true],
    ["30 Sonata, Goldberg Variations (J.S. Bach) complete with score. Kimiko Ishizaka, piano.", 122000, false],
    ["27 Goldberg Variations (J.S. Bach) complete with score. Kimiko Ishizaka, piano.", 258000, false],
    ["Bach's Goldberg Variations: Vario 18, shown on a keyboard (BWV 988)", 109000, true],
    ["Bach's Goldberg Variations: Vario 18, shown on a keyboard (BWV 987)", 109000, false],
    ["Cute Puppy plays Goldberg Variations on a Bösendorfer piano", 250000, false],
    ["100 Goldberg Variations", 203000, false],
  ] as const)("does not assign a variation from release link or duration alone: %s", (title, durationMs, expected) => {
    expect(matchesOpenAlbumRecording(goldberg, variations, { title, durationMs })).toBe(expected);
  });

  it.each([
    ["Goldberg Variations Complete (J.S. Bach BWV 988), with score, Kimiko Ishizaka piano", true],
    ["Goldberg Variations Complete (J.S. Bach BWV 987), with score, Kimiko Ishizaka piano", false],
    ["Goldberg Variations Complete (J.S. Bach BWV 988–990), with score, Kimiko Ishizaka piano", false],
  ] as const)("rejects a conflicting catalog number for a complete program: %s", (title, expected) => {
    expect(matchesOpenAlbumRecording(goldberg, variations, { title, durationMs: 487000 })).toBe(expected);
    expect(matchesOpenAlbumRecording({ ...goldberg, title: "Goldberg Variations" }, variations,
      { title, durationMs: 487000 })).toBe(expected);
  });

  it("abstains for missing duration or more than one plausible track", () => {
    const title = "Opening";
    const durationMs = 180000;
    const known = { title, durationMs };
    const unknown = { title };
    expect(matchesOpenAlbumRecording(clavier, [known], unknown)).toBe(false);
    expect(matchesOpenAlbumRecording(clavier, [unknown], known)).toBe(false);
    expect(matchesOpenAlbumRecording(clavier, [known, unknown], known)).toBe(false);
    expect(matchesOpenAlbumRecording(clavier, [known, { title, durationMs: 184000 }], known)).toBe(false);
    expect(matchesOpenAlbumRecording(clavier, [known, { title, durationMs: 240000 }], known)).toBe(true);
  });
});
