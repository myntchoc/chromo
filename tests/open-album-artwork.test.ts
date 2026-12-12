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
});
