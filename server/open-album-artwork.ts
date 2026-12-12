import { z } from "zod";
import { commonsArtworkUrl, maxOpenAlbumArtworkBytes, openAlbumArtwork, openAlbumProgram, openAlbumTrack, publisherAlbumUrl as albumLink } from "../shared/open-album-artwork";
import { releaseReference } from "../shared/typography";
import { jpegWithoutHarmlessExif } from "./jpeg-image-identity";
import { imageDigest, readCoverBytes } from "./open-album-image";
import { readBoundedJson } from "./read-json";
import type { ProviderRateLimitGate } from "./typography-knowledge-providers";

const releaseLinks = z.object({
  resource: z.string(),
  relations: z.array(z.object({
    type: z.string(),
    release: z.object({ id: z.string() }).optional(),
  })).max(100),
});
const releaseInfo = z.object({
  id: z.string(),
  media: z.unknown().optional(),
  title: z.string().min(1).max(500),
  "artist-credit": z.array(z.object({ name: z.string(), joinphrase: z.string().default("") })).min(1).max(30),
  relations: z.array(z.object({ type: z.string(), url: z.object({ resource: z.string() }).optional() })).max(100),
});
const catalogMedia = z.array(z.object({
  "track-count": z.number().int().nonnegative(),
  tracks: z.array(z.object({ title: openAlbumTrack.shape.title, length: openAlbumTrack.shape.durationMs.nullish() })).max(256),
})).min(1).max(32);

function releaseProgram(value: unknown) {
  const media = catalogMedia.safeParse(value).data;
  if (!media?.every((disc) => disc.tracks.length === disc["track-count"])) return;
  return openAlbumProgram.safeParse(media.flatMap(({ tracks }) =>
    tracks.map(({ title, length }) => ({ title, durationMs: length ?? undefined })))).data;
}

type ArtworkResolution = {
  artwork: z.infer<typeof openAlbumArtwork>;
  program: z.infer<typeof openAlbumProgram> | undefined;
};

const coverIndex = z.object({
  images: z.array(z.object({ front: z.boolean(), approved: z.boolean(), image: z.string() })).max(100),
});
const sha1 = z.string().regex(/^[a-f0-9]{40}$/);
const file = z.object({
  name: z.string(),
  format: z.string(),
  sha1: sha1.nullish(),
  source: z.string().optional(),
  size: z.string().regex(/^\d{1,10}$/).transform(Number).optional(),
  licenseurl: z.string().nullish(),
  rights: z.string().nullish(),
});
const archiveFiles = z.object({ files: z.array(file).max(2000) });
const publicRelease = archiveFiles.extend({
  metadata: z.object({
    identifier: z.string(),
    licenseurl: z.string().nullish(),
    rights: z.string().nullish(),
    "external-identifier": z.union([z.string(), z.array(z.string())]).optional(),
  }),
});

const metadataValue = z.object({ value: z.string() });
const commonsUsageMetadata = z.object({
  License: metadataValue, LicenseUrl: metadataValue, Restrictions: metadataValue,
  Artist: metadataValue.optional(), Attribution: metadataValue.optional(),
});
const commonsMatches = z.object({
  continue: z.unknown().optional(),
  query: z.object({ allimages: z.array(z.object({
    url: z.url(), descriptionurl: z.url(), sha1, size: z.number().int().positive().max(maxOpenAlbumArtworkBytes),
    extmetadata: commonsUsageMetadata.extend({ ImageDescription: metadataValue.optional() }),
  })).max(4) }),
});
const commonsPublisherFiles = z.object({
  continue: z.unknown().optional(),
  query: z.object({ pages: z.array(z.object({
    imageinfo: z.array(z.object({
      url: z.url(), descriptionurl: z.url(), sha1, size: z.number().int().positive().max(maxOpenAlbumArtworkBytes),
      extmetadata: commonsUsageMetadata.extend({
        Credit: metadataValue, Categories: metadataValue, ObjectName: metadataValue, ImageDescription: metadataValue,
      }),
    })).max(1).optional(),
  })).max(5) }),
});

const archiveReleaseUrl = /^https?:\/\/archive\.org\/details\/([A-Za-z0-9_.-]{1,180})\/?$/;
function observedLabel(value: string | undefined, catalogText: string) {
  const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const label = value?.trim();
  if (!label || label.length > 180 || /[<>&]/.test(label)) return;
  const match = normalize(label);
  if (match.length >= 6 && ` ${normalize(catalogText)} `.includes(` ${match} `)) return label;
}

const identical = (items: string[]) => new Set(items).size === 1 ? items[0] : undefined;
const cc0 = /^https?:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/?$/;
const publicDomainMark = /^https?:\/\/creativecommons\.org\/publicdomain\/mark\/1\.0\/?$/;
const cc0Statement = /^(released under )?cc0 1\.0 universal\.?$/i;

function commonsUsage(metadata: z.infer<typeof commonsUsageMetadata>) {
  if (metadata.Restrictions.value.trim()) return;
  const licenseUrl = metadata.LicenseUrl.value;
  if (metadata.License.value === "cc0" &&
      /^https?:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0(?:\/deed(?:\.[a-z-]+)?)?\/?$/.test(licenseUrl)) {
    return { license: "CC0-1.0" } as const;
  }
  const attribution = (metadata.Attribution?.value || metadata.Artist?.value)?.trim();
  if (metadata.License.value === "cc-by-4.0" &&
      /^https?:\/\/creativecommons\.org\/licenses\/by\/4\.0(?:\/deed(?:\.[a-z-]+)?)?\/?$/.test(licenseUrl) &&
      attribution && attribution.length <= 240 && !/[<>&\p{C}]/u.test(attribution)) {
    return { license: "CC-BY-4.0", attribution } as const;
  }
}

function permitsOpenUse(license?: string | null, rights?: string | null) {
  return Boolean(
    (license && cc0.test(license) && (!rights || cc0Statement.test(rights.trim()))) ||
    (license && publicDomainMark.test(license) && rights && cc0Statement.test(rights.trim())),
  );
}

function archiveCoverName(url: string, releaseId: string) {
  const cover = URL.parse(url);
  if (!cover || !["http:", "https:"].includes(cover.protocol) || cover.host !== "coverartarchive.org" ||
      cover.username || cover.password || cover.search || cover.hash) return;
  const match = /^\/release\/([a-f0-9-]+)\/(\d+\.(?:jpg|jpeg|png|webp))$/i.exec(cover.pathname);
  if (match?.[1] === releaseId) return `mbid-${releaseId}-${match[2]}`;
}

export async function resolveOpenAlbumArtwork(publisherAlbumUrl: string, options: {
  contact: string;
  rateLimitGate: ProviderRateLimitGate;
  signal: AbortSignal;
  fetcher?: typeof fetch;
}) {
  const publisher = albumLink.safeParse(publisherAlbumUrl).data;
  if (!publisher) return;
  const contact = URL.parse(options.contact);
  if (contact?.protocol !== "https:" || contact.href.length > 200 ||
      contact.username || contact.password) return;

  const { signal, rateLimitGate, fetcher = fetch } = options;
  const headers = { accept: "application/json", "user-agent": `Chromo/0.1 (${contact.href})` };
  const reserveMusicBrainz = () => rateLimitGate("musicbrainz", 1_000, signal);
  const delay = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds));
  const request = async <T>(url: URL, schema: z.ZodType<T>, archiveIndex?: string, requestSignal = signal) => {
    requestSignal.throwIfAborted();
    const musicBrainz = url.hostname === "musicbrainz.org";
    if (musicBrainz && !await reserveMusicBrainz()) {
      await delay(1_000);
      if (!await reserveMusicBrainz()) return;
    }
    const init = { signal: requestSignal, redirect: archiveIndex ? "manual" : "error", headers } as const;
    let response = await fetcher(url, init);
    if (musicBrainz && (response.status === 429 || response.status === 503)) {
      const seconds = response.headers.get("retry-after");
      await response.body?.cancel();
      if (!seconds || !/^[0-2]$/.test(seconds)) return;
      await delay(Math.max(1_000, Number(seconds) * 1_000));
      if (!await reserveMusicBrainz()) return;
      response = await fetcher(url, init);
    }
    if (archiveIndex && response.status >= 300 && response.status < 400) {
      const location = URL.parse(response.headers.get("location") ?? "");
      await response.body?.cancel();
      if (location?.href !== `https://archive.org/download/${archiveIndex}/index.json`) return;
      response = await fetcher(location, { signal, redirect: "manual", headers });
      if (response.status >= 300 && response.status < 400) {
        const storage = URL.parse(response.headers.get("location") ?? "");
        await response.body?.cancel();
        if (storage?.protocol !== "https:" || storage.port || storage.username || storage.password ||
            !/^[a-z0-9]+\.[a-z0-9]+\.archive\.org$/.test(storage.hostname) || storage.search || storage.hash ||
            !new RegExp(`^/\\d+/items/${archiveIndex}/index\\.json$`).test(storage.pathname)) return;
        response = await fetcher(storage, { signal, redirect: "error", headers });
      }
    }
    if (!response.ok) {
      await response.body?.cancel();
      return;
    }
    return schema.safeParse(await readBoundedJson(response, 512 * 1024)).data;
  };

  const commonsCover = async (hash: string) => {
    const target = new URL("https://commons.wikimedia.org/w/api.php");
    target.search = new URLSearchParams({
      action: "query", list: "allimages", aisha1: hash, ailimit: "4", format: "json", formatversion: "2",
      aiprop: "sha1|url|size|extmetadata",
    }).toString();
    const matches = await request(target, commonsMatches);
    if (matches?.continue) return;
    const imports = matches?.query.allimages.flatMap((image) => {
      const usage = image.sha1 === hash ? commonsUsage(image.extmetadata) : undefined;
      const url = new URL(image.url);
      url.search = "";
      if (!usage || !commonsArtworkUrl.safeParse(url.href).success) return [];
      return [{
        url: url.href, source: image.descriptionurl, sha1: hash, usage,
        imageTitle: image.extmetadata.ImageDescription?.value, imageArtist: image.extmetadata.Artist?.value,
      }];
    });
    return imports?.length === 1 ? imports[0] : undefined;
  };

  let reviewedCover: Promise<ArtworkResolution | undefined> | undefined;
  try {
    const lookup = new URL("https://musicbrainz.org/ws/2/url");
    lookup.search = new URLSearchParams({ resource: publisher, inc: "release-rels", fmt: "json" }).toString();
    const links = await request(lookup, releaseLinks);
    if (links?.resource !== publisher) return;
    const releaseId = identical(links.relations.flatMap(({ release }) => release ? [release.id] : []));
    const reference = releaseReference.safeParse({ provider: "musicbrainz-release", id: releaseId }).data;
    if (!reference) return;

    const details = new URL(`https://musicbrainz.org/ws/2/release/${reference.id}`);
    details.searchParams.set("inc", "url-rels artist-credits recordings");
    details.searchParams.set("fmt", "json");
    const release = await request(details, releaseInfo);
    if (release?.id !== reference.id ||
        !release.relations.some(({ url }) => url?.resource === publisher)) return;
    const artist = release["artist-credit"].map(({ name, joinphrase }) => name + joinphrase).join("");

    const program = releaseProgram(release.media);
    const resolved = (artwork: z.infer<typeof openAlbumArtwork> | undefined): ArtworkResolution | undefined =>
      artwork ? { artwork, program } : undefined;

    // Commons can identify a reviewed front directly from its credited publisher,
    // even when another catalog has a different encoding of the same cover.
    const publisherFiles = new URL("https://commons.wikimedia.org/w/api.php");
    publisherFiles.search = new URLSearchParams({
      action: "query", generator: "exturlusage", geuprotocol: "https",
      geuquery: publisher.slice("https://".length), geunamespace: "6", geulimit: "5",
      prop: "imageinfo", iiprop: "sha1|url|size|extmetadata", format: "json", formatversion: "2",
    }).toString();
    const commonsDeadline = AbortSignal.any([signal, AbortSignal.timeout(2_000)]);
    reviewedCover = request(publisherFiles, commonsPublisherFiles, undefined, commonsDeadline).then((files) => {
      if (!files || files.continue) return;
      const identity = (value: string) => value.normalize("NFC").trim().toLowerCase();
      const title = identity(release.title);
      const coverDescription = `album cover for ${title}`;
      const fronts = files.query.pages.flatMap(({ imageinfo }) => imageinfo ?? []).filter(({ extmetadata }) => {
        const categories = extmetadata.Categories.value.split("|");
        const name = extmetadata.ObjectName.value.replace(/ (?:album )?cover$/i, "");
        const description = identity(extmetadata.ImageDescription.value);
        const source = identical([...extmetadata.Credit.value.matchAll(/<a\b[^<>]*?\shref="([^"<>]+)"[^<>]*>/gi)]
          .flatMap((link) => link[1] ? [link[1]] : []));
        return categories.includes("Covers of music albums") &&
          categories.includes("Files from external sources with reviewed licenses") &&
          identity(name) === title &&
          (description === coverDescription || description.startsWith(`${coverDescription}, by `)) &&
          !/\b(?:alternative|alternate|back|variant) (?:album )?(?:cover|art|sleeve)\b/.test(description) &&
          source === publisher;
      });
      const front = fronts.length === 1 ? fronts[0] : undefined;
      if (front) {
        const usage = commonsUsage(front.extmetadata);
        if (usage) {
          const url = new URL(front.url);
          url.search = "";
          const reviewed = commonsArtworkUrl.safeParse(url.href).success && openAlbumArtwork.safeParse({
            reference, title: release.title, artist, ...usage,
            url: url.href, source: front.descriptionurl, sha1: front.sha1,
          }).data;
          if (reviewed) return resolved(reviewed);
        }
      }
    }).catch(() => undefined);
    const identifier = identical(release.relations.flatMap(({ type, url }) => {
      const match = type === "download for free" && url ? archiveReleaseUrl.exec(url.resource) : null;
      return match?.[1] ? [match[1]] : [];
    }));
    const archiveItem = identifier && identifier !== "." && identifier !== ".." && !identifier.startsWith("mbid-")
      ? request(new URL(`https://archive.org/metadata/${identifier}`), publicRelease) : undefined;
    const [item, front, editionFiles] = await Promise.all([
      archiveItem,
      request(new URL(`https://coverartarchive.org/release/${reference.id}`), coverIndex, `mbid-${reference.id}`),
      request(new URL(`https://archive.org/metadata/mbid-${reference.id}`), archiveFiles),
    ]);
    const fronts = front?.images.filter((image) => image.front && image.approved);
    if (fronts?.length !== 1 || !fronts[0]) return reviewedCover;
    const exactName = archiveCoverName(fronts[0].image, reference.id);
    if (!exactName) return reviewedCover;
    const frontFile = editionFiles?.files.find((entry) => entry.name === exactName && entry.source === "original");
    if (!frontFile?.sha1) return reviewedCover;
    const cover = (evidence: { url: string; source: string; sha1: string }) => openAlbumArtwork.safeParse({
      reference, title: release.title, artist, license: "CC0-1.0", ...evidence,
    }).data;

    const externalIds = [item?.metadata["external-identifier"] ?? []].flat();
    if (item && item.metadata.identifier === identifier && externalIds.includes(`urn:mb_release_id:${reference.id}`) &&
        permitsOpenUse(item.metadata.licenseurl, item.metadata.rights)) {
      const image = item.files.find((entry) => entry.sha1 === frontFile.sha1 && entry.source === "original" &&
        entry.format === "Item Image" && /^[a-z0-9][a-z0-9_. -]{0,180}\.(?:jpe?g|png|webp)$/i.test(entry.name) &&
        entry.size !== undefined && entry.size > 0 && entry.size <= maxOpenAlbumArtworkBytes);
      if (image?.sha1 && (!(image.licenseurl || image.rights) || permitsOpenUse(image.licenseurl, image.rights))) {
        return resolved(cover({
          url: `https://archive.org/download/${identifier}/${encodeURIComponent(image.name)}`,
          source: `https://archive.org/details/${identifier}`,
          sha1: image.sha1,
        })) ?? reviewedCover;
      }
    }

    const originalUrl = `https://archive.org/download/mbid-${reference.id}/${exactName}`;
    const jpeg = /\.jpe?g$/i.test(exactName);
    const [direct, jpegOriginal] = await Promise.all([
      commonsCover(frontFile.sha1),
      jpeg ? readCoverBytes(originalUrl, signal, fetcher) : undefined,
    ]);
    const original = jpeg ? jpegOriginal : direct && await readCoverBytes(originalUrl, signal, fetcher);
    if (!original || await imageDigest("SHA-1", original) !== frontFile.sha1) return reviewedCover;
    const normalized = direct ? original : jpegWithoutHarmlessExif(original);
    if (!normalized) return reviewedCover;
    const licensed = direct ?? await commonsCover(await imageDigest("SHA-1", normalized));
    if (!licensed) return reviewedCover;
    const licensedBytes = await readCoverBytes(licensed.url, signal, fetcher);
    if (!licensedBytes || await imageDigest("SHA-256", normalized) !== await imageDigest("SHA-256", licensedBytes)) return reviewedCover;
    const letteringTitle = observedLabel(licensed.imageTitle, release.title);
    const letteringArtist = observedLabel(licensed.imageArtist, artist);
    return resolved(openAlbumArtwork.safeParse({
      reference, title: release.title, artist, ...licensed.usage,
      url: licensed.url, source: licensed.source, sha1: licensed.sha1,
      ...((letteringTitle || letteringArtist) && { lettering: { title: letteringTitle, artist: letteringArtist } }),
    }).data) ?? reviewedCover;
  } catch {
    return reviewedCover;
  }
}
