import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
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
      const artwork = await resolveOpenAlbumArtwork(publisher, { ...options, fetcher });
      if (result === "CC BY") {
        expect(artwork).toMatchObject({ url, source, sha1, license: "CC-BY-4.0", attribution: "Cover photographer" });
      } else if (result === "CC0") {
        expect(artwork).toMatchObject({ url, source, sha1, license: "CC0-1.0" });
      } else {
        expect(artwork).toBeUndefined();
      }
    },
  );

  it.each(["match", "alternate edition", "different front", "unlicensed"] as const)(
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
          return Response.json({ id, title: "Digital edition", "artist-credit": [{ name: "Artist" }], relations: [
            { type: "purchase for download", url: { resource: publisher } },
            { type: "download for free", url: { resource: archive } },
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
      if (result === "match") expect(actual).toEqual({
        title: "Digital edition", artist: "Artist", reference: { provider: "musicbrainz-release", id },
        url: "https://archive.org/download/public-edition/cover.jpg", source: archive, license: "CC0-1.0", sha1: hash,
      });
      else expect(actual).toBeUndefined();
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
      const artwork = await resolveOpenAlbumArtwork(publisher, { ...options, fetcher });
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
