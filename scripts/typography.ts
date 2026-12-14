import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, realpath, stat, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { Client } from "@neondatabase/serverless";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { drizzle as neonDrizzle } from "drizzle-orm/neon-serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as pgliteDrizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { z } from "zod";
import { publishedCover, maxPublishedCoverBytes, assetHash, claimAcceptanceDecision, claimRevisionDecision, compareFontVariants, correctionRejection, edition, fontCovers, fontId, fontSubset, fontVariantOrigin, hasReviewedOriginalTypeface, importedKnowledgeClaim, knowledgeClaim, knowledgeClaimId, letteringAsset, matchingCoverLettering, observedTitleStyle, recognition, recognitionFontIds, releaseBarcode, releaseReference, renderingFont, reviewedTypefaceClaims, sourceBackedKnowledgeClaim, typographyRecognitionRoles, visualSubstituteCandidate, type KnowledgeClaim, type LetteringAsset, type ReleaseEdition } from "../shared/typography";
import { typographyAssets, typographyCatalog, typographyEditions, typographyFeedback, typographyJobs, typographyKnowledge, typographyLettering, typographyReferences, typographySourceChecks } from "../server/db/schema";
import { typographyRepository } from "../server/db/typography";
import { openAlbumArtwork } from "../shared/open-album-artwork";
import { OpenArtworkSourceUnavailable, readOpenAlbumImage } from "../server/open-album-image";
import { purgeUnauthorizedTypography, retainsArtworkRecognition, typographyJobId, typographyModelVersion as modelVersion } from "../server/db/typography-job";
import { readLatestMusicBrainzEvidence, typographyDiscoveryMissStore, typographyMusicBrainzEvidenceStore, typographyProviderRateGate } from "../server/db/typography-provider-state";
import { lookupMusicBrainzRelease } from "../server/typography-musicbrainz";
import { parseDatabaseEnv } from "../server/env";

import { pinnedFontUrl, sourceFont } from "../server/typography-source-font";

type Db = PgDatabase<PgQueryResultHKT>;
const exec = promisify(execFile);
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const log = (data: object) => process.stdout.write(`${JSON.stringify(data)}\n`);
const deliveryLicenses = new Set(["OFL-1.1", "Apache-2.0", "LicenseRef-ChromoReviewedWeb"]);
const recognitionLeaseSeconds = 90;
const recognitionSaveReserveMs = 15_000;

const grant = z.object({
  source: z.enum(["owned", "licensed"]), analyze: z.literal(true), retainDerived: z.literal(true),
  publishEvidence: z.boolean().default(false), sha256: assetHash,
  file: z.string().min(1).max(300), evidence: z.string().min(1).max(1000),
  languages: z.string().regex(/^[a-z0-9_]+(?:\+[a-z0-9_]+){0,3}$/).default("eng"),
});
const workerGrant = z.union([grant.omit({ file: true }).extend({
  source: z.enum(["owned", "licensed", "youtube-music"]), remote: openAlbumArtwork,
}).refine(({ source, remote, publishEvidence }) =>
  source === "youtube-music" ? remote.license === null && !publishEvidence : remote.license !== null), grant]);
const operatorRelease = z.object({
  release: edition, artwork: grant.optional(),
  cover: publishedCover.extend({
    file: z.string().min(1).max(300), artworkHash: assetHash,
    display: z.literal(true), analyzePalette: z.literal(true),
  }).strict().optional(),
  knowledge: z.array(z.object({ id: knowledgeClaimId, claim: sourceBackedKnowledgeClaim.omit({ claimVersion: true, supersedesId: true, decision: true }) })).max(100).default([]),
  lettering: z.array(z.object({
    asset: letteringAsset.omit({ width: true, height: true }), file: z.string().min(1).max(300),
    rendition: assetHash, web: z.literal(true),
  })).max(25).default([]),
});
const fontRendition = z.object({
  sha256: assetHash, file: z.string().regex(/^[a-f0-9]{64}\.woff2$/), bytes: z.int().min(4).max(8 * 1024 * 1024),
});
const registry = z.object({
  schema: z.literal(1), version: assetHash,
  fonts: z.record(fontId, z.looseObject({
    family: z.string().min(1).max(150), variant: z.string().min(1).max(150),
    source: z.url({ protocol: /^https$/ }),
    license: z.object({
      id: z.string(), web: z.boolean(), conversion: z.boolean(), analysis: z.boolean(),
      notice: z.string().regex(/^[a-f0-9]{64}\.txt$/).optional(),
    }),
    delivery: fontRendition.nullable(),
    subset: fontSubset.extend({ ...fontRendition.shape, family: z.string().regex(/^Chromo [A-Za-z0-9 ]{2,32}$/) }).optional(),
  })),
});

async function localPath(root: string, name: string) {
  const file = await realpath(resolve(root, name));
  const fromRoot = relative(await realpath(root), file);
  if (!fromRoot || fromRoot === ".." || fromRoot.startsWith("../") || isAbsolute(fromRoot)) throw new Error("File outside approved root");
  return file;
}

async function readLocal(root: string, name: string, max: number) {
  const file = await localPath(root, name);
  const { size } = await stat(file);
  if (size < 1 || size > max) throw new Error("Input file exceeds its byte limit");
  const bytes = await readFile(file);
  if (bytes.length > max) throw new Error("Input file exceeds its byte limit");
  return bytes;
}

async function storeAsset(db: Db, hash: string, contentType: string, bytes: Buffer) {
  if (digest(bytes) !== hash) throw new Error("Asset hash does not match approved bytes");
  await db.insert(typographyAssets).values({ hash, contentType, bytesBase64: bytes.toString("base64") })
    .onConflictDoNothing();
}

async function storeFontRendition(db: Db, root: string, rendition: z.infer<typeof fontRendition>) {
  const asset = await readLocal(root, rendition.file, 8 * 1024 * 1024);
  if (asset.subarray(0, 4).toString() !== "wOF2" || asset.length !== rendition.bytes) {
    throw new Error("Invalid WOFF2 payload");
  }
  await storeAsset(db, rendition.sha256, "font/woff2", asset);
}

async function readCatalog(folder: string) {
  return registry.parse(JSON.parse((await readLocal(folder, "registry.json", 48 * 1024 * 1024)).toString()));
}

export async function readTypographyCatalogVersion(folder: string) {
  return (await readCatalog(folder)).version;
}

async function publishCatalog(db: Db, folder: string) {
  const catalog = await readCatalog(folder);
  const rows = [];
  const storedNotices = new Set<string>();
  for (const [id, entry] of Object.entries(catalog.fonts)) {
    let renderHash: string | null = null;
    let noticeHash: string | null = null;
    if (entry.subset && (!entry.delivery || entry.license.id !== "OFL-1.1" || entry.subset.bytes >= entry.delivery.bytes)) {
      throw new Error("Subset publication requires a smaller rendition of a reviewed OFL web font");
    }
    if (entry.delivery) {
      if (!entry.license.web || !entry.license.conversion || !deliveryLicenses.has(entry.license.id) || !entry.license.notice) {
        throw new Error("Delivery requires a reviewed web grant and a notice");
      }
      renderHash = entry.delivery.sha256;
      noticeHash = entry.license.notice.slice(0, 64);
      const face = renderingFont.parse({ ...entry, id, hash: renderHash, notice: noticeHash });
      if (face.subset?.coverage.some(([start, end]) => start > end ||
          !face.coverage.some(([first, last]) => first <= start && end <= last))) {
        throw new Error("Subset declares glyphs outside the reviewed full face");
      }
      const root = join(folder, "delivery");
      await storeFontRendition(db, root, entry.delivery);
      if (entry.subset) await storeFontRendition(db, root, entry.subset);
    }
    const source = sourceFont.safeParse(entry);
    const remoteHash = !entry.delivery && source.success && pinnedFontUrl(source.data) &&
      entry.license.web && entry.license.conversion && deliveryLicenses.has(entry.license.id) &&
      entry.license.notice ? source.data.sourceHash : undefined;
    if (remoteHash && entry.license.notice) {
      noticeHash = entry.license.notice.slice(0, 64);
      renderingFont.parse({ ...entry, id, hash: remoteHash, notice: noticeHash });
    }
    if (noticeHash && entry.license.notice && !storedNotices.has(noticeHash)) {
      const notice = await readLocal(join(folder, "delivery"), entry.license.notice, 96 * 1024);
      new TextDecoder("utf-8", { fatal: true }).decode(notice);
      await storeAsset(db, noticeHash, "text/plain", notice);
      storedNotices.add(noticeHash);
    }
    rows.push({
      key: id, entry: { ...entry, remoteHash }, render_hash: renderHash, notice_hash: noticeHash,
    });
  }
  await db.execute(sql`
    with incoming as (
      select * from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
        as x(key text, entry jsonb, render_hash text, notice_hash text)
    ), retired as (
      update typography_catalog set active = false where active and key not in (select key from incoming)
    )
    insert into typography_catalog (key, entry, render_hash, notice_hash, catalog_version, active)
    select key, entry, render_hash, notice_hash, ${catalog.version}, true from incoming
    on conflict (key) do update set entry = excluded.entry,
      render_hash = case when typography_catalog.catalog_version = excluded.catalog_version
        then coalesce(excluded.render_hash, typography_catalog.render_hash) else excluded.render_hash end,
      notice_hash = case when typography_catalog.catalog_version = excluded.catalog_version
        then coalesce(excluded.notice_hash, typography_catalog.notice_hash) else excluded.notice_hash end,
      catalog_version = excluded.catalog_version, active = true
  `);
  log({ event: "typography_catalog_published", version: catalog.version, fonts: rows.length });
  return catalog.version;
}

type CatalogFace = typeof typographyCatalog.$inferSelect;

function deliveryCoverage(row: CatalogFace) {
  if (!(row.renderHash && row.noticeHash)) {
    const license = registry.shape.fonts.valueType.shape.license.safeParse(row.entry.license).data;
    if (!license?.web || !license.conversion || !license.notice || !deliveryLicenses.has(license.id)) return;
  }
  return renderingFont.shape.coverage.safeParse(row.entry.coverage).data;
}

async function prepareFontRenditions(db: Db, folder: string, release: ReleaseEdition, analysis: z.infer<typeof recognition>) {
  const candidates = [...new Set(recognitionFontIds(analysis.regions))];
  if (!candidates.length) return [];
  const catalog = await db.select().from(typographyCatalog).where(and(
    inArray(typographyCatalog.key, candidates), eq(typographyCatalog.catalogVersion, analysis.catalogVersion),
    eq(typographyCatalog.active, true),
  ));
  const available = new Map(catalog.flatMap((row) => {
    const coverage = deliveryCoverage(row);
    return coverage ? [[row.key, { coverage }] as const] : [];
  }));
  const ids = new Set(typographyRecognitionRoles.flatMap((role) => {
    const regions = analysis.regions.filter((region) => region.role === role);
    const matches = [...new Set(regions.flatMap((region) => region.match ? [region.match] : []))];
    const [match] = matches;
    const text = (role === "album-title" ? release.title : release.artist).normalize("NFC");
    const eligible = (id: string) => {
      const face = available.get(id);
      return face !== undefined && fontCovers(face, text);
    };
    if (matches.length === 1 && match && eligible(match)) return [match];
    const selected = visualSubstituteCandidate(regions, text, eligible);
    if (selected) return [selected.fontId];
    const style = role === "album-title" && !release.direction ? observedTitleStyle(regions, text) : undefined;
    return style && eligible(style.fontId) ? [style.fontId] : [];
  }));
  const entries = catalog.filter(({ key, renderHash, entry }) => ids.has(key) && !(renderHash ?? entry.remoteHash));
  return materializeFontRenditions(folder, analysis.catalogVersion, entries);
}

async function materializeFontRenditions(folder: string, catalogVersion: string, entries: CatalogFace[]) {
  if (!entries.length) return [];
  const { stdout } = await runPython("catalog.py", ["--materialize-delivery", folder, catalogVersion,
    ...entries.map(({ key }) => key)]);
  const renditions = z.record(fontId, fontRendition).parse(JSON.parse(stdout));
  const root = join(folder, "delivery");
  return Promise.all(entries.flatMap(({ key, entry }) => {
    const rendition = renditions[key];
    const license = registry.shape.fonts.valueType.shape.license.parse(entry.license);
    if (!rendition || !license.notice || !license.web || !license.conversion) return [];
    const noticeHash = license.notice.slice(0, 64);
    renderingFont.parse({ ...entry, id: key, hash: rendition.sha256, notice: noticeHash });
    return [readLocal(root, license.notice, 96 * 1024).then((notice) => ({ key, root, rendition, noticeHash, notice }))];
  }));
}

async function publishFontRenditions(db: Db, catalogVersion: string,
  renditions: Awaited<ReturnType<typeof materializeFontRenditions>>) {
  for (const { key, root, rendition, noticeHash, notice } of renditions) {
    await storeFontRendition(db, root, rendition);
    await storeAsset(db, noticeHash, "text/plain", notice);
    await db.update(typographyCatalog).set({ renderHash: rendition.sha256, noticeHash })
      .where(and(eq(typographyCatalog.key, key), eq(typographyCatalog.active, true),
        eq(typographyCatalog.catalogVersion, catalogVersion), sql`${typographyCatalog.renderHash} is null`));
  }
}

async function deliverReviewedFonts(db: Db, folder: string, catalogVersion: string, limit: number,
  editions: readonly ReleaseEdition[], claimsByEdition: ReadonlyMap<string, readonly KnowledgeClaim[]>) {
  const selections = editions.flatMap((release) => typographyRecognitionRoles.flatMap((role) => {
    const claims = claimsByEdition.get(release.key) ?? [];
    if (!hasReviewedOriginalTypeface(claims, role)) return [];
    const [original] = reviewedTypefaceClaims(claims, role);
    if (!original) return [];
    const substitute = release.reviewedSubstitutes?.find((candidate) =>
      candidate.role === role && candidate.originalFontId === original.fontId);
    return [{ original: original.fontId, substitute: substitute?.substituteFontId,
      text: (role === "album-title" ? release.title : release.artist).normalize("NFC") }];
  }));
  const ids = [...new Set(selections.flatMap(({ original, substitute }) => substitute ? [original, substitute] : [original]))];
  if (!ids.length) return;
  const familyId = sql<string>`${typographyCatalog.entry}->>'familyId'`;
  const originalFamilies = db.select({ familyId }).from(typographyCatalog).where(and(
    inArray(typographyCatalog.key, [...new Set(selections.map(({ original }) => original))]),
    eq(typographyCatalog.catalogVersion, catalogVersion), eq(typographyCatalog.active, true),
  ));
  const catalog = await db.select().from(typographyCatalog).where(and(
    or(inArray(typographyCatalog.key, ids), inArray(familyId, originalFamilies)),
    eq(typographyCatalog.catalogVersion, catalogVersion), eq(typographyCatalog.active, true),
  ));
  const byId = new Map(catalog.map((row) => [row.key, row]));
  const familyVariants = new Map<string, Array<{ row: CatalogFace; id: string; weight: number; italic: boolean }>>();
  for (const row of catalog) {
    const variant = fontVariantOrigin.safeParse(row.entry).data;
    if (!variant) continue;
    const family = familyVariants.get(variant.familyId) ?? [];
    family.push({ row, id: row.key, weight: variant.weight, italic: variant.italic });
    familyVariants.set(variant.familyId, family);
  }
  const selected = new Map<string, CatalogFace>();
  for (const { original, substitute, text } of selections) {
    const originalRow = byId.get(original);
    const mapped = substitute ? byId.get(substitute) : undefined;
    const origin = fontVariantOrigin.safeParse(originalRow?.entry).data;
    const eligible = (row: CatalogFace | undefined): row is CatalogFace => {
      const coverage = row && deliveryCoverage(row);
      return !!coverage && fontCovers({ coverage }, text);
    };
    const sibling = origin && familyVariants.get(origin.familyId)
      ?.filter(({ row, id }) => id !== original && eligible(row))
      .sort((first, second) => compareFontVariants(origin, first, second))[0]?.row;
    const choice = eligible(originalRow) ? originalRow : sibling ?? (eligible(mapped) ? mapped : undefined);
    if (choice && !(choice.renderHash ?? choice.entry.remoteHash)) selected.set(choice.key, choice);
  }
  const pending = [...selected.values()].sort((left, right) => left.key.localeCompare(right.key));
  for (const row of pending.slice(0, limit)) {
    try {
      const assets = await materializeFontRenditions(folder, catalogVersion, [row]);
      await db.transaction((tx) => publishFontRenditions(tx, catalogVersion, assets));
    } catch {
      log({ event: "typography_reviewed_font_delivery_retryable", font: row.key });
    }
  }
}

async function runPython(command: string, args: string[], timeout = 50_000) {
  return exec(process.env.TYPOGRAPHY_PYTHON ?? "python3", [resolve("typography", command), ...args],
    { timeout, maxBuffer: 512 * 1024 });
}

function claimLineage(id: string) {
  return id.slice(0, id.lastIndexOf("/") + 1);
}

function lockTypographyEdition(db: Db, editionKey: string) {
  return db.execute(sql`select pg_advisory_xact_lock(hashtext('chromo.typography.edition'), hashtext(${editionKey}))`);
}

const stagedArtwork = grant.extend({
  acquisition: z.strictObject({
    url: z.url({ protocol: /^https$/ }).max(1000),
    license: z.enum(["CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0"]),
  }).optional(),
});
type StagedArtwork = z.infer<typeof stagedArtwork>;

async function verifyOcrLanguages(artwork: z.infer<typeof grant>) {
  const languages = artwork.languages.split("+");
  if (new Set(languages).size !== languages.length) throw new Error("OCR languages must be distinct");
  const lock = z.object({ files: z.record(z.string(), z.unknown()) }).parse(
    JSON.parse(await readFile(new URL("../typography/ocr-models.json", import.meta.url), "utf8")),
  );
  const unsupported = languages.find((language) => !Object.hasOwn(lock.files, `${language}.traineddata`));
  if (unsupported) throw new Error(`Unsupported OCR language pack: ${unsupported}`);
}

async function verifyObservedArtwork(folder: string, artwork: StagedArtwork) {
  await verifyOcrLanguages(artwork);
  const limit = 16 * 1024 * 1024;
  let bytes: Uint8Array;
  try {
    bytes = await readLocal(folder, artwork.file, limit);
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT") || !artwork.acquisition) throw error;
    const source = new URL(artwork.acquisition.url);
    if (artwork.source !== "licensed" || source.origin !== "https://upload.wikimedia.org" ||
      !source.pathname.startsWith("/wikipedia/commons/") || source.username || source.password ||
      source.search || source.hash || !/^[a-z0-9][a-z0-9._-]{0,120}\.(jpg|png|webp)$/i.test(artwork.file)) {
      throw new Error("Artwork must use the approved public media origin and a local pack filename");
    }
    const response = await fetch(source, {
      redirect: "error", signal: AbortSignal.timeout(15_000),
      headers: { "user-agent": "Chromo/0.1 (https://github.com/myntchoc/chromo)" },
    });
    if (!response.ok || !response.body || !/^image\/(jpeg|png|webp)(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      throw new Error("Artwork source did not return an approved image");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) throw new Error("Artwork exceeds its byte limit");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    bytes = Buffer.concat(chunks);
    if (digest(bytes) !== artwork.sha256) throw new Error("Downloaded artwork does not match its approved hash");
    try {
      await writeFile(join(folder, artwork.file), bytes, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST")) throw error;
      bytes = await readLocal(folder, artwork.file, limit);
    }
  }
  if (digest(bytes) !== artwork.sha256) throw new Error("Artwork no longer matches its approved hash");
}

const observedReleaseReference = releaseReference.refine((reference) =>
  ["spotify", "apple", "artwork", "musicbrainz-release", "discogs-release"].includes(reference.provider));

const releaseObservation = z.strictObject({
  reference: observedReleaseReference,
  corroborating: z.array(observedReleaseReference).max(12).default([]),
  barcodes: z.array(releaseBarcode).max(10).default([]),
  title: z.string().trim().min(1).max(180),
  artist: z.string().trim().min(1).max(180),
  provenance: z.url({ protocol: /^https$/ }).max(800),
  artwork: stagedArtwork.optional(),
});

const awaitingObservedArtwork = { state: "awaiting-approved-artwork" };

export async function observeReleases(db: Db, path: string) {
  const folder = dirname(resolve(path));
  const observations = z.array(releaseObservation).min(1).max(100).parse(
    JSON.parse((await readLocal(folder, path.split("/").at(-1) ?? "", 512 * 1024)).toString()),
  );
  const results = [];
  for (const observation of observations) {
    const { reference, title, artist, artwork, provenance } = observation;
    const aliases = new Map([reference, ...observation.corroborating].map((ref) => [`${ref.provider}:${ref.id}`, ref]));
    const canonical = `${reference.provider}:${reference.id}`;
    const references = [...aliases.values()];
    if (references.some((ref) => ref.provider === "artwork" && ref.id !== artwork?.sha256)) {
      throw new Error("An exact release reference and a matching grant for every artwork alias are required");
    }
    if (artwork) await verifyObservedArtwork(folder, artwork);

    const key = `observed.${digest(canonical)}`;
    const referenceEvidence = references.map((ref) => ({ reference: ref, source: provenance }));
    const release = edition.parse({
      key, title, artist, edition: reference.provider === "artwork" ? "Artwork edition" : "Source edition",
      artworkHash: artwork?.sha256 ?? null, references, referenceEvidence, evidence: provenance,
      observedBarcodes: observation.barcodes.length ? [...new Set(observation.barcodes)] : undefined,
    });
    const result = await db.transaction(async (tx) => {
      for (const alias of [...aliases.keys()].sort()) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('chromo.typography.reference'), hashtext(${alias}))`);
      }
      const known = await tx.select({ alias: typographyReferences.key, key: typographyReferences.editionKey })
        .from(typographyReferences).where(inArray(typographyReferences.key, [...aliases.keys()]));
      const editionKeys = [...new Set(known.map((record) => record.key))];
      if (editionKeys.length > 1) return { status: "conflict" as const, editions: editionKeys.sort() };

      const existingKey = editionKeys[0];
      if (existingKey) {
        await lockTypographyEdition(tx, existingKey);
        const [existing] = await tx.select().from(typographyEditions).where(eq(typographyEditions.key, existingKey));
        const normalize = (value: string) => value.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
        const knownAliases = new Set(known.map(({ alias }) => alias));
        const exactPrimaryKnown = reference.provider !== "artwork" && knownAliases.has(canonical);
        const firstArtwork = existing?.artworkGrant?.state === awaitingObservedArtwork.state &&
          existing.release.artworkHash === null && exactPrimaryKnown
          ? artwork : undefined;
        if (!existing?.active || normalize(existing.release.title) !== normalize(title) ||
          normalize(existing.release.artist) !== normalize(artist) ||
          (artwork && !firstArtwork && artwork.sha256 !== existing.release.artworkHash)) {
          return { key: existingKey, status: "conflict" as const };
        }

        const fresh = [...aliases].filter(([alias]) => !knownAliases.has(alias));
        const previousBarcodes = existing.release.observedBarcodes ?? [];
        const barcodes = [...new Set([...previousBarcodes, ...(exactPrimaryKnown ? observation.barcodes : [])])];
        const addedBarcodes = barcodes.some((barcode) => !previousBarcodes.includes(barcode));
        if (!fresh.length && !firstArtwork && !addedBarcodes) return { key: existingKey, status: "existing" as const };
        if (barcodes.length > 10) return { key: existingKey, status: "conflict" as const };
        // Artwork hashes and barcodes can be shared across separate editions.
        const exactKnown = known.some(({ alias }) => !alias.startsWith("artwork:"));
        if (!exactKnown) return { key: existingKey, status: "conflict" as const };

        if (fresh.length) {
          const inserted = await tx.insert(typographyReferences).values(fresh.map(([alias]) => ({
            key: alias, editionKey: existingKey,
          }))).onConflictDoNothing().returning({ key: typographyReferences.key });
          if (inserted.length !== fresh.length) throw new Error("Release reference changed during enrollment");
        }
        const merged = edition.parse({
          ...existing.release,
          artworkHash: firstArtwork?.sha256 ?? existing.release.artworkHash,
          observedBarcodes: addedBarcodes ? barcodes : existing.release.observedBarcodes,
          references: [...existing.release.references, ...fresh.map(([, ref]) => ref)],
          referenceEvidence: [...existing.release.referenceEvidence ?? [], ...fresh.map(([, ref]) => ({
            reference: ref, source: provenance,
          }))],
        });
        await tx.update(typographyEditions).set({
          release: merged,
          ...(firstArtwork ? { artworkGrant: firstArtwork } : {}),
        }).where(eq(typographyEditions.key, existingKey));
        const status = firstArtwork ? "artwork-attached" : fresh.length ? "linked" : "metadata-updated";
        return { key: existingKey, status };
      }

      await tx.insert(typographyEditions).values({ key, release, artworkGrant: artwork ?? awaitingObservedArtwork });
      const inserted = await tx.insert(typographyReferences).values([...aliases.keys()].map((alias) => ({
        key: alias, editionKey: key,
      }))).onConflictDoNothing().returning({ key: typographyReferences.key });
      if (inserted.length !== aliases.size) throw new Error("Release reference changed during enrollment");
      return { key, status: "enrolled" as const };
    });
    results.push({ ...result, reference });
  }
  return results;
}

const licensedCreditExport = z.strictObject({
  dataset: fontId,
  permission: z.strictObject({
    source: z.url({ protocol: /^https$/ }).max(1000),
    reviewedBy: z.string().trim().min(1).max(120),
    retention: z.literal("claim-metadata-only"),
  }),
  records: z.array(z.strictObject({
    reference: releaseReference,
    claim: sourceBackedKnowledgeClaim.omit({
      status: true, claimVersion: true, supersedesId: true, decision: true,
      reviewedOn: true, reviewerId: true, reviewMechanism: true, datasetPermission: true,
    }).extend({ permissionStatus: z.literal("license-verified"), retentionPolicy: z.literal("licensed-dataset") }),
  })).min(1).max(200),
});

export async function ingestLicensedCredits(db: Db, path: string) {
  const folder = dirname(resolve(path));
  const input = licensedCreditExport.parse(JSON.parse(
    (await readLocal(folder, path.split("/").at(-1) ?? "", 1024 * 1024)).toString(),
  ));
  let inserted = 0;
  let existing = 0;
  let unmatched = 0;
  for (const { reference, claim: candidate } of input.records) {
    const alias = `${reference.provider}:${reference.id}`;
    const outcome = await db.transaction(async (tx) => {
      const [edition] = await tx.select({ key: typographyReferences.editionKey }).from(typographyReferences)
        .innerJoin(typographyEditions, eq(typographyReferences.editionKey, typographyEditions.key))
        .where(and(eq(typographyReferences.key, alias), eq(typographyEditions.active, true)));
      if (!edition) return "unmatched" as const;
      await lockTypographyEdition(tx, edition.key);
      const claim = importedKnowledgeClaim.parse({
        ...candidate, status: "proposed",
        datasetPermission: { dataset: input.dataset, source: input.permission.source, reviewedBy: input.permission.reviewedBy },
      });
      const fingerprint = digest(JSON.stringify(claim));
      // Snapshot rows from an authorized export never reconcile or displace reviewed claims.
      const [saved] = await tx.insert(typographyKnowledge).values({
        id: `${edition.key}/licensed-export/${fingerprint}`, editionKey: edition.key, claim,
      }).onConflictDoNothing().returning({ id: typographyKnowledge.id });
      return saved ? "inserted" as const : "existing" as const;
    });
    if (outcome === "inserted") inserted += 1;
    else if (outcome === "existing") existing += 1;
    else unmatched += 1;
  }
  return { dataset: input.dataset, permission: input.permission.source, inserted, existing, unmatched };
}

export async function importRelease(db: Db, path: string) {
  const folder = dirname(resolve(path));
  const config = operatorRelease.parse(JSON.parse((await readLocal(folder, path.split("/").at(-1) ?? "", 256 * 1024)).toString()));
  const { release, artwork, cover } = config;
  const coverGrant = cover ? { ...publishedCover.parse(cover), artworkHash: cover.artworkHash,
    display: cover.display, analyzePalette: cover.analyzePalette } : undefined;
  if (cover && release.artworkHash !== cover.artworkHash) throw new Error("Published cover must match the release artwork");
  const coverBytes = cover && await readLocal(folder, cover.file, maxPublishedCoverBytes);
  if (coverBytes && (coverBytes.length < 33 || coverBytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
      coverBytes.readUInt32BE(8) !== 13 || coverBytes.toString("ascii", 12, 16) !== "IHDR" ||
      [coverBytes.readUInt32BE(16), coverBytes.readUInt32BE(20)].some((size) => size < 1 || size > 2048))) {
    throw new Error("Published covers must be PNG images up to 2048 pixels per side");
  }
  const artworkGrant = coverGrant ? { ...artwork, webCover: coverGrant } : artwork;
  if (artwork && release.artworkHash !== artwork.sha256) throw new Error("Grant must match the release edition");
  if (artwork) {
    await verifyOcrLanguages(artwork);
    await localPath(folder, artwork.file);
  }
  const keys = [...new Set(release.references.map(({ provider, id }) => {
    if (provider === "artwork" && id !== release.artworkHash) throw new Error("Artwork alias must match the edition");
    return `${provider}:${id}`;
  }))];
  if (release.artworkHash) keys.push(`artwork:${release.artworkHash}`);
  const claimIds = config.knowledge.map(({ id }) => id);
  if (new Set(claimIds).size !== claimIds.length) throw new Error("Knowledge claim manifest IDs must be unique");
  const imported: { id: string; hash: string; lettering: z.infer<typeof letteringAsset> }[] = [];
  for (const { asset, file, rendition } of config.lettering) {
    const source = await localPath(folder, file);
    const temporary = await mkdtemp(join(tmpdir(), "chromo-lettering-"));
    try {
      const target = join(temporary, "asset.png");
      const { stdout } = await runPython("lettering.py", [source, rendition, target]);
      const bytes = await readLocal(temporary, "asset.png", 4 * 1024 * 1024);
      const hash = digest(bytes);
      const renditionMetadata = z.object({
        width: z.int(), height: z.int(), contentType: z.enum(["image/png", "image/svg+xml"]),
      }).parse(JSON.parse(stdout));
      const data = letteringAsset.parse({ ...asset, width: renditionMetadata.width, height: renditionMetadata.height, hash });
      if (asset.hash !== hash) throw new Error("Normalized lettering hash differs from the approved rendition");
      await storeAsset(db, hash, renditionMetadata.contentType, bytes);
      const id = `${release.key}/${asset.id}/${asset.version}`;
      imported.push({ id, hash, lettering: data });
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }
  await db.transaction(async (tx) => {
    await lockTypographyEdition(tx, release.key);
    if (coverBytes && cover) await storeAsset(tx, cover.hash, "image/png", coverBytes);
    const history = await tx.select({ id: typographyKnowledge.id, claim: typographyKnowledge.claim,
      active: typographyKnowledge.active, createdAt: typographyKnowledge.createdAt })
      .from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, release.key));
    const claims = config.knowledge.map(({ id, claim: incoming }) => {
      const prefix = `${release.key}/${id}/`;
      const versions = history.filter((row) => claimLineage(row.id) === prefix).sort((left, right) => {
        const versionDelta = knowledgeClaim.parse(right.claim).claimVersion - knowledgeClaim.parse(left.claim).claimVersion;
        return versionDelta || right.createdAt.getTime() - left.createdAt.getTime();
      });
      const matchesCurrent = versions.find((row) => row.active && isDeepStrictEqual(
        claimEvidence(row.claim), claimEvidence(incoming),
      ));
      if (matchesCurrent) return { id: matchesCurrent.id, claim: knowledgeClaim.parse(matchesCurrent.claim) };
      const previous = versions.find((row) => row.active) ?? versions[0];
      const nextVersion = previous
        ? Math.max(...versions.map((row) => knowledgeClaim.parse(row.claim).claimVersion)) + 1
        : 1;
      const parsed = importedKnowledgeClaim.parse(previous ? {
        ...incoming, claimVersion: nextVersion, supersedesId: previous.id,
      } : incoming);
      return { id: `${release.key}/${id}/${digest(JSON.stringify(parsed))}`, claim: parsed };
    });

    const incomingIds = new Set(claims.map(({ id }) => id));
    const incomingLineages = new Set(claims.map(({ id }) => claimLineage(id)));
    const retiredIds = history.filter(({ id, claim, active }) =>
      active && !incomingIds.has(id) && (!claim.decision || incomingLineages.has(claimLineage(id))),
    ).map(({ id }) => id);

    await tx.execute(sql`
    with keys as (select distinct jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb) as key),
    incoming_claims as (
      select * from jsonb_to_recordset(${JSON.stringify(claims)}::jsonb) as x(id text, claim jsonb)
    ), incoming_marks as (
      select * from jsonb_to_recordset(${JSON.stringify(imported)}::jsonb) as x(id text, hash text, lettering jsonb)
    ), saved as (
      insert into typography_editions (key, release, artwork_grant, active)
      values (${release.key}, ${JSON.stringify(release)}::jsonb, ${artworkGrant ? JSON.stringify(artworkGrant) : null}::jsonb, true)
      on conflict (key) do update set release = excluded.release, artwork_grant = excluded.artwork_grant, active = true
      returning key
    ), retired_aliases as (
      delete from typography_references where edition_key = ${release.key} and key not in (select key from keys)
    ), saved_aliases as (
      insert into typography_references (key, edition_key)
      select keys.key, saved.key from keys cross join saved
      on conflict (key) do update set edition_key = case
        when typography_references.edition_key = excluded.edition_key then excluded.edition_key
        else null end
    ), retired_claims as (
      update typography_knowledge set active = false where edition_key = ${release.key}
      and id in (select jsonb_array_elements_text(${JSON.stringify(retiredIds)}::jsonb)) and active
    ), saved_claims as (
      insert into typography_knowledge (id, edition_key, claim, active)
      select incoming_claims.id, saved.key, incoming_claims.claim, true from incoming_claims cross join saved
      on conflict (id) do update set active = true
    ), retired_lettering as (
      update typography_lettering set active = false where edition_key = ${release.key}
      and id not in (select id from incoming_marks) and active
    )
    insert into typography_lettering (id, edition_key, hash, lettering, active)
    select incoming_marks.id, saved.key, incoming_marks.hash, incoming_marks.lettering, true from incoming_marks cross join saved
    on conflict (id) do update set hash = excluded.hash, lettering = excluded.lettering, active = true
    `);
    await tx.execute(purgeUnauthorizedTypography(release.key));
  });
  log({ event: "typography_release_imported", release: release.key, references: new Set(keys).size });
}

function claimEvidence(value: unknown) {
  const { claimVersion: _version, supersedesId: _supersedesId, ...evidence } = knowledgeClaim.parse(value);
  return evidence;
}

const activeDeliverableLettering = and(eq(typographyLettering.active, true),
  sql`${typographyLettering.hash} = ${typographyLettering.lettering}->>'hash'`);

export async function enqueueTypography(db: Db, catalogVersion: string, delivery?: { folder: string; limit: number }) {
  const claimRows = await db.select({ editionKey: typographyKnowledge.editionKey, claim: typographyKnowledge.claim })
    .from(typographyKnowledge).innerJoin(typographyEditions, eq(typographyEditions.key, typographyKnowledge.editionKey))
    .where(and(eq(typographyKnowledge.active, true), eq(typographyEditions.active, true)));
  const claimsByEdition = new Map<string, KnowledgeClaim[]>();
  for (const row of claimRows) {
    const claims = claimsByEdition.get(row.editionKey) ?? [];
    claims.push(knowledgeClaim.parse(row.claim));
    claimsByEdition.set(row.editionKey, claims);
  }
  const currentScopes = [typographyRecognitionRoles, ...typographyRecognitionRoles.map((role) => [role] as const)];
  const currentIds = currentScopes.map((scope) => typographyJobId(catalogVersion, scope));
  const currentIdsSql = sql.join(currentIds, sql`, `);
  await db.execute(purgeUnauthorizedTypography());
  await db.execute(sql`
    update typography_jobs j set status = 'stale', lease = null, updated_at = now()
    from typography_editions e where j.edition_key = e.key and j.status in ('pending', 'processing', 'retryable')
      and (not e.active or j.artwork_hash is distinct from e.release->>'artworkHash'
        or j.catalog_version <> ${catalogVersion} or j.model_version <> ${modelVersion}
        or j.id not in (${currentIdsSql}) or e.artwork_grant is null)
  `);
  const editions = await db.select({ key: typographyEditions.key, release: typographyEditions.release })
    .from(typographyEditions).where(eq(typographyEditions.active, true));
  if (delivery) {
    await deliverReviewedFonts(db, delivery.folder, catalogVersion, delivery.limit,
      editions.map(({ release }) => release), claimsByEdition);
  }
  const letteringRows = await db.select({ editionKey: typographyLettering.editionKey, lettering: typographyLettering.lettering })
    .from(typographyLettering).innerJoin(typographyEditions, eq(typographyEditions.key, typographyLettering.editionKey))
    .where(and(activeDeliverableLettering, eq(typographyEditions.active, true)));
  const letteringByEdition = new Map<string, LetteringAsset[]>();
  for (const row of letteringRows) {
    const assets = letteringByEdition.get(row.editionKey) ?? [];
    assets.push(letteringAsset.parse(row.lettering));
    letteringByEdition.set(row.editionKey, assets);
  }
  const resolvedEditionsByRole = new Map(typographyRecognitionRoles.map((role) => [role, new Set(
    editions.filter(({ key, release }) =>
      hasReviewedOriginalTypeface(claimsByEdition.get(key) ?? [], role)
      || matchingCoverLettering(letteringByEdition.get(key) ?? [], release, role))
      .map(({ key }) => key),
  )]));
  for (const role of typographyRecognitionRoles) {
    const resolvedEditions = resolvedEditionsByRole.get(role) ?? [];
    await db.execute(sql`
      update typography_jobs j set status = 'stale', lease = null, updated_at = now()
      where j.status in ('pending', 'processing', 'retryable')
        and j.role_scope @> ARRAY[${role}]::text[]
        and j.edition_key in (select jsonb_array_elements_text(${JSON.stringify([...resolvedEditions])}::jsonb))
    `);
  }

  const currentJobsResult = await db.execute(sql`
    select j.edition_key, j.role_scope from typography_jobs j
    inner join typography_editions e on e.key = j.edition_key
    where e.active and j.catalog_version = ${catalogVersion} and j.model_version = ${modelVersion}
      and j.status in ('pending', 'processing', 'retryable', 'completed')
      and j.artwork_hash = e.release->>'artworkHash'
      and j.id in (${currentIdsSql})
  `);
  const currentJobsRows = z.union([z.object({ rows: z.array(z.unknown()) }).transform(({ rows }) => rows),
    z.array(z.unknown())]).parse(currentJobsResult);
  const currentJobs = z.array(z.object({ edition_key: z.string(),
    role_scope: z.array(z.enum(typographyRecognitionRoles)), })).parse(currentJobsRows);
  const coveredRoles = new Map<string, Set<string>>();
  for (const job of currentJobs) {
    const covered = coveredRoles.get(job.edition_key) ?? new Set<string>();
    for (const role of job.role_scope) covered.add(role);
    coveredRoles.set(job.edition_key, covered);
  }
  const jobsByScope = new Map<string, { roles: (typeof typographyRecognitionRoles)[number][]; editions: string[] }>();
  for (const { key, release } of editions) {
    if (!release.artworkHash) continue;
    const unresolved = typographyRecognitionRoles.filter((role) => !resolvedEditionsByRole.get(role)?.has(key));
    const alreadyCovered = coveredRoles.get(key) ?? new Set<string>();
    const missing = unresolved.filter((role) => !alreadyCovered.has(role));
    if (!missing.length) continue;
    const scopeKey = missing.join("|");
    const group = jobsByScope.get(scopeKey) ?? { roles: missing, editions: [] };
    group.editions.push(key);
    jobsByScope.set(scopeKey, group);
  }
  for (const { roles, editions: editionKeys } of jobsByScope.values()) {
    const scopeSql = sql`ARRAY[${sql.join(roles.map((role) => sql`${role}`), sql`, `)}]::text[]`;
    await db.execute(sql`
      insert into typography_jobs (id, edition_key, artwork_hash, catalog_version, model_version, role_scope, status)
      select ${typographyJobId(catalogVersion, roles)}, e.key, e.release->>'artworkHash', ${catalogVersion},
        ${modelVersion}, ${scopeSql},
        case when ${retainsArtworkRecognition(sql`e.release->>'artworkHash'`)} then 'pending' else 'restricted' end
      from typography_editions e where e.active and e.release->>'artworkHash' is not null
        and e.key in (select jsonb_array_elements_text(${JSON.stringify(editionKeys)}::jsonb))
      on conflict (id) do update set status = excluded.status, attempts = 0, result = null, lease = null,
        updated_at = now(), available_at = now()
      where (typography_jobs.status in ('restricted', 'stale') and excluded.status = 'pending')
        or (typography_jobs.status <> 'restricted' and excluded.status = 'restricted')
    `);
  }
}

type ArtworkSelection = "all" | "remote";

export async function claimTypography(db: Db, catalogVersion: string, selection: ArtworkSelection = "all", jobId?: string) {
  const eligibleArtwork = selection === "all" ? sql`true` : sql`exists (
    select 1 from typography_editions
    where typography_editions.key = typography_jobs.edition_key
      and jsonb_typeof(typography_editions.artwork_grant->'remote') = 'object'
  )`;
  const requestedJob = jobId ? sql`and id = ${jobId}` : sql``;
  await db.execute(sql`update typography_jobs set status = 'failed', lease = null, updated_at = now()
    where status = 'processing' and available_at <= now() and attempts >= 3 and ${eligibleArtwork} ${requestedJob}`);
  const token = crypto.randomUUID();
  await db.execute(sql`
    with candidate as (
      select id from typography_jobs where status in ('pending', 'retryable', 'processing')
        and available_at <= now() and attempts < 3 and catalog_version = ${catalogVersion} and model_version = ${modelVersion}
        and ${eligibleArtwork} ${requestedJob}
      order by available_at, id for update skip locked limit 1
    )
    update typography_jobs set status = 'processing', attempts = attempts + 1, lease = ${token},
      available_at = now() + ${recognitionLeaseSeconds}::int * interval '1 second', updated_at = now()
    where id in (select id from candidate)
  `);
  const [job] = await db.select().from(typographyJobs).where(eq(typographyJobs.lease, token));
  return job;
}

async function hasResolvedRecognitionRole(db: Db, job: typeof typographyJobs.$inferSelect, release: ReleaseEdition) {
  const rows = await db.select({ claim: typographyKnowledge.claim }).from(typographyKnowledge)
    .where(and(eq(typographyKnowledge.editionKey, job.editionKey), eq(typographyKnowledge.active, true)));
  const claims = rows.map(({ claim }) => knowledgeClaim.parse(claim));
  if (job.roleScope.some((role) => hasReviewedOriginalTypeface(claims, role))) return true;
  const marks = await db.select({ lettering: typographyLettering.lettering }).from(typographyLettering)
    .where(and(eq(typographyLettering.editionKey, job.editionKey), activeDeliverableLettering));
  const assets = marks.map(({ lettering }) => letteringAsset.parse(lettering));
  return job.roleScope.some((role) => matchingCoverLettering(assets, release, role));
}

export async function consumeTypography(
  db: Db, catalog: string, catalogVersion: string, artworkRoot: string, limit: number, fetcher = fetch,
  selection: ArtworkSelection = "all", jobId?: string,
) {
  for (let count = 0; count < limit; count += 1) {
    const start = performance.now();
    const job = await claimTypography(db, catalogVersion, selection, jobId);
    if (!job?.lease) return;
    const lease = and(eq(typographyJobs.id, job.id), eq(typographyJobs.lease, job.lease));
    const currentJob = sql`${typographyJobId(job.catalogVersion, job.roleScope)} = ${job.id}`;
    const currentGrant = retainsArtworkRecognition(sql`${job.artworkHash}`);
    let temporary: string | undefined;
    let stage: "artwork" | "recognition" | "publication" = "artwork";
    try {
      const rows = await db.execute(sql`
        select release, artwork_grant, ${currentJob} as current_job from typography_editions e
        where e.key = ${job.editionKey} and ${currentGrant}
      `);
      const resultRows = z.union([z.object({ rows: z.array(z.unknown()) }).transform((result) => result.rows),
        z.array(z.unknown())]).parse(rows);
      const input = z.object({ release: edition, artwork_grant: workerGrant, current_job: z.boolean() }).safeParse(resultRows[0]);
      if (!input.success) {
        await db.update(typographyJobs).set({ status: "restricted", lease: null, updatedAt: new Date() }).where(lease);
        continue;
      }
      if (!input.data.current_job || await hasResolvedRecognitionRole(db, job, input.data.release)) {
        await db.update(typographyJobs).set({ status: "stale", lease: null, updatedAt: new Date() }).where(lease);
        continue;
      }
      const { release, artwork_grant: artwork } = input.data;
      const remote = "remote" in artwork;
      const bytes = remote
        ? await readOpenAlbumImage(artwork.remote, AbortSignal.timeout(8_000), fetcher)
          .then((image) => image && new Uint8Array(image.bytes))
        : await readLocal(artworkRoot, artwork.file, 16 * 1024 * 1024);
      if (!bytes || digest(bytes) !== job.artworkHash) {
        // A remote file that fails validation cannot be used for this verified artwork identity.
        const status = remote ? "unsupported" : "restricted";
        await db.update(typographyJobs).set({ status, lease: null, updatedAt: new Date() }).where(lease);
        continue;
      }
      temporary = await mkdtemp(join(tmpdir(), "chromo-analysis-"));
      await writeFile(join(temporary, "source"), bytes);
      const manifest = join(temporary, "grant.json");
      await writeFile(manifest, JSON.stringify({ ...artwork, file: "source" }));
      stage = "recognition";
      const recognitionTimeout = Math.floor(recognitionLeaseSeconds * 1000 - recognitionSaveReserveMs - (performance.now() - start));
      if (recognitionTimeout <= 0) throw new Error("Recognition lease has insufficient time remaining");
      const lettering = "remote" in artwork ? artwork.remote.lettering : undefined;
      const { stdout } = await runPython("recognize.py", [manifest, catalog, "--title", lettering?.title ?? release.title,
        "--artist", lettering?.artist ?? release.artist, "--languages", [...new Set(artwork.languages.split("+"))].join("+"),
        "--roles", ...job.roleScope], recognitionTimeout);
      const result = recognition.parse(JSON.parse(stdout));
      if (result.artworkHash !== job.artworkHash || result.catalogVersion !== job.catalogVersion || result.model !== modelVersion) {
        throw new Error("Analysis returned a different input version");
      }
      stage = "publication";
      const renditions = await prepareFontRenditions(db, catalog, release, result);
      const updated = await db.transaction(async (tx) => {
        await lockTypographyEdition(tx, job.editionKey);
        const resolved = await hasResolvedRecognitionRole(tx, job, release);
        const disposition = sql`coalesce((
          select case when not ${currentGrant} then 'restricted'
            when ${currentJob} and not ${resolved} then 'completed' else 'stale' end
          from typography_editions e where e.key = ${job.editionKey}
        ), 'restricted')`;
        const [saved] = await tx.update(typographyJobs).set({
          status: disposition,
          result: sql`case when ${disposition} = 'completed' then ${JSON.stringify(result)}::jsonb else null end`,
          lease: null, updatedAt: new Date(),
        }).where(lease).returning({ status: typographyJobs.status });
        if (saved?.status === "completed") await publishFontRenditions(tx, job.catalogVersion, renditions);
        return saved;
      });
      if (updated?.status === "completed") log({ event: "typography_analysis_completed", job: job.id,
        regions: result.regions.length, rejected: result.regions.filter((region) => !region.match).length,
        durationMs: Math.round(performance.now() - start) });
    } catch (error) {
      const sourceUnavailable = stage === "artwork" && error instanceof OpenArtworkSourceUnavailable;
      const cooledDown = sourceUnavailable && job.attempts >= 3;
      const status = job.attempts < 3 || sourceUnavailable ? "retryable" : "failed";
      const timedOut = stage === "recognition" && error instanceof Error &&
        "killed" in error && error.killed === true && "signal" in error && error.signal === "SIGTERM" &&
        "code" in error && error.code === null;
      const workerDelay = cooledDown ? 15 * 60_000 : 60_000 * 2 ** (job.attempts - 1);
      const retryDelay = sourceUnavailable ? Math.max(workerDelay, error.retryAfter * 1_000) : workerDelay;
      await db.update(typographyJobs).set({ status, lease: null, updatedAt: new Date(),
        ...(cooledDown && { attempts: 0 }), availableAt: new Date(Date.now() + retryDelay) }).where(lease);
      log({ event: "typography_analysis_error", job: job.id, status, attempt: job.attempts, stage,
        reason: timedOut ? "recognition-timeout" : undefined, durationMs: Math.round(performance.now() - start) });
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
    }
  }
}

const correctionQueueView = z.enum(["all", "pending"]);
const correctionStatus = z.enum(["pending", "accepted", "rejected"]);

function hasAcceptedCorrection(editionKey: string) {
  return sql`exists (
    select 1 from typography_knowledge
    where edition_key = ${editionKey} and claim->'decision'->>'action' = 'accept'
      and claim->'decision'->>'reportId' = ${typographyFeedback.id}::text
  )`;
}

export async function listTypographyCorrections(db: Db, releaseKey: string, limit: number,
  view: z.infer<typeof correctionQueueView> = "all") {
  const accepted = hasAcceptedCorrection(releaseKey);
  return db.select({
    id: typographyFeedback.id, report: typographyFeedback.report, createdAt: typographyFeedback.createdAt,
    rejection: typographyFeedback.rejection,
    status: sql`case when ${typographyFeedback.rejection} is not null then 'rejected'
      when ${accepted} then 'accepted' else 'pending' end`.mapWith((value) => correctionStatus.parse(value)),
  }).from(typographyFeedback).where(and(
    sql`${typographyFeedback.report}->>'release' = ${releaseKey}
      and ${typographyFeedback.report}->>'kind' = 'factual-correction'`,
    view === "pending" ? sql`${typographyFeedback.rejection} is null and not ${accepted}` : undefined,
  )).orderBy(desc(typographyFeedback.createdAt), desc(typographyFeedback.id)).limit(limit);
}

export function listTypographyClaimHistory(db: Db, editionKey: string, limit: number) {
  return db.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, editionKey))
    .orderBy(desc(typographyKnowledge.createdAt), desc(typographyKnowledge.id)).limit(limit);
}

const claimRevisionRequest = z.object({
  editionKey: fontId, currentRevision: knowledgeClaimId, decision: claimRevisionDecision,
}).strict();

export async function reviseTypographyClaim(db: Db, request: z.input<typeof claimRevisionRequest>) {
  const { editionKey, currentRevision, decision } = claimRevisionRequest.parse(request);
  const sourceId = decision.action === "restore" ? decision.restoredRevision : currentRevision;
  const lineage = claimLineage(currentRevision);
  if (!lineage.startsWith(`${editionKey}/`) || claimLineage(sourceId) !== lineage) {
    throw new Error("Claim revisions must belong to one imported edition and claim lineage");
  }

  return db.transaction(async (tx) => {
    await lockTypographyEdition(tx, editionKey);
    const rows = await tx.select().from(typographyKnowledge).where(and(
      eq(typographyKnowledge.editionKey, editionKey), inArray(typographyKnowledge.id, [currentRevision, sourceId]),
    ));
    const current = rows.find(({ id, active }) => active && id === currentRevision);
    const source = rows.find(({ id }) => id === sourceId);
    if (!current || !source || source.claim.role !== current.claim.role ||
        (decision.action === "restore" && (source.active || source.claim.status !== "reviewed")) ||
        (decision.action === "withdraw" && current.claim.status !== "reviewed")) {
      throw new Error("Claim decision requires a current revision and a valid source revision");
    }

    const claim = importedKnowledgeClaim.parse({
      ...source.claim, status: decision.action === "restore" ? "reviewed" : "withdrawn",
      claimVersion: current.claim.claimVersion + 1, supersedesId: current.id, decision,
    });
    const id = `${lineage}${digest(JSON.stringify(claim))}`;
    const saved = await tx.execute(sql`
      with retired as (
        update typography_knowledge set active = false
        where id = ${currentRevision} and edition_key = ${editionKey} and active
          and (${decision.reportId ?? null}::uuid is null or exists (
            select 1 from typography_feedback
            where id = ${decision.reportId ?? null}::uuid
              and report->>'release' = ${editionKey}
              and report->>'role' = ${claim.role}
              and report->>'kind' = 'factual-correction'
          ))
        returning edition_key
      )
      insert into typography_knowledge (id, edition_key, claim, active)
      select ${id}, edition_key, ${JSON.stringify(claim)}::jsonb, true from retired
      returning id
    `);
    const result = z.union([z.object({ rows: z.array(z.unknown()) }).transform(({ rows }) => rows),
      z.array(z.unknown())]).parse(saved);
    if (!result.length) throw new Error("Claim revision changed or the correction does not match");
    return id;
  });
}

const correctionAcceptance = z.object({
  editionKey: fontId, claimId: knowledgeClaimId, currentRevision: knowledgeClaimId.optional(),
  decision: claimAcceptanceDecision,
  claim: sourceBackedKnowledgeClaim.omit({
    claimVersion: true, status: true, supersedesId: true, decision: true, reviewerId: true, reviewedOn: true, reviewMechanism: true,
  }),
}).strict();

export async function acceptTypographyCorrection(db: Db, input: z.input<typeof correctionAcceptance>) {
  const { editionKey, claimId, currentRevision, decision, claim: reviewedEvidence } = correctionAcceptance.parse(input);
  return db.transaction(async (tx) => {
    await lockTypographyEdition(tx, editionKey);
    const [correction] = await tx.select({ report: typographyFeedback.report, rejection: typographyFeedback.rejection }).from(typographyFeedback)
      .innerJoin(typographyEditions, eq(typographyEditions.key, editionKey))
      .where(and(eq(typographyFeedback.id, decision.reportId), eq(typographyEditions.active, true)));
    if (correction?.report.kind !== "factual-correction" || correction.report.release !== editionKey ||
        correction.report.role !== reviewedEvidence.role || correction.report.evidence !== reviewedEvidence.source) {
      throw new Error("A correction must supply the reviewed source for this edition and role");
    }
    if (correction.rejection) throw new Error("This correction has a rejection decision");
    const history = await tx.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, editionKey));
    if (history.some(({ claim }) => claim.decision?.action === "accept" && claim.decision.reportId === decision.reportId)) {
      throw new Error("This correction already has an acceptance decision");
    }
    const lineage = `${editionKey}/${claimId}/`;
    const revisions = history.filter(({ id }) => claimLineage(id) === lineage);
    const current = revisions.find(({ active }) => active);
    if (current?.id !== currentRevision || revisions.some(({ claim }) => claim.role !== reviewedEvidence.role)) {
      throw new Error("The current claim revision or role does not match");
    }
    const previous = current ?? [...revisions].sort((first, second) => second.claim.claimVersion - first.claim.claimVersion)[0];
    const claim = importedKnowledgeClaim.parse({
      ...reviewedEvidence,
      status: "reviewed", reviewMechanism: "adjudicated-submission",
      reviewedOn: decision.reviewedOn,
      claimVersion: Math.max(0, ...revisions.map(({ claim }) => claim.claimVersion)) + 1,
      supersedesId: previous?.id, decision,
    });
    const id = `${lineage}${digest(JSON.stringify(claim))}`;
    if (current) await tx.update(typographyKnowledge).set({ active: false }).where(eq(typographyKnowledge.id, current.id));
    await tx.insert(typographyKnowledge).values({ id, editionKey, claim });
    return id;
  });
}

const correctionRejectionRequest = z.object({
  editionKey: fontId, decision: correctionRejection,
}).strict();

export async function rejectTypographyCorrection(db: Db, input: z.input<typeof correctionRejectionRequest>) {
  const { editionKey, decision } = correctionRejectionRequest.parse(input);
  return db.transaction(async (tx) => {
    await lockTypographyEdition(tx, editionKey);
    const [saved] = await tx.update(typographyFeedback).set({ rejection: decision }).where(and(
      eq(typographyFeedback.id, decision.reportId),
      sql`${typographyFeedback.report}->>'release' = ${editionKey}
        and ${typographyFeedback.report}->>'kind' = 'factual-correction'
        and ${typographyFeedback.rejection} is null and not ${hasAcceptedCorrection(editionKey)}`,
    )).returning({ id: typographyFeedback.id });
    if (!saved) throw new Error("The correction is missing or already has a decision");
    return saved.id;
  });
}

async function main() {
  const [workspace, action, source, extra, budget] = process.argv.slice(2);
  if (!workspace || !action || !source) throw new Error("Use: typography.ts local:<database-dir>|neon import|observe|ingest-licensed-credits|publish|process|inspect|corrections|claim-history|revise-claim|accept-correction|reject-correction|lookup-musicbrainz|musicbrainz-evidence|source-check <source> [extra] [job-limit]");
  if (action === "process" && !process.env.TYPOGRAPHY_TESSDATA_DIR) {
    throw new Error("Set TYPOGRAPHY_TESSDATA_DIR to the installed pinned OCR packs before processing");
  }
  const local = workspace.startsWith("local:") ? new PGlite(resolve(workspace.slice(6))) : undefined;
  let hosted: Client | undefined;
  try {
    let db: Db;
    if (local) {
      db = pgliteDrizzle(local);
    } else {
      if (workspace !== "neon") throw new Error("Choose local:<database-dir> or neon");
      const env = parseDatabaseEnv({ DATABASE_URL: process.env.TYPOGRAPHY_DATABASE_URL,
        NEON_DATABASE_HOST: process.env.TYPOGRAPHY_NEON_DATABASE_HOST });
      if (!env.success) throw new Error("Typography database target is invalid");
      hosted = new Client({ connectionString: env.data.DATABASE_URL, connectionTimeoutMillis: 10_000 });
      await hosted.connect();
      db = neonDrizzle({ client: hosted });
    }
    if (local) await migrate(pgliteDrizzle(local), { migrationsFolder: "drizzle" });
    if (action === "publish") await publishCatalog(db, resolve(source));
    else if (action === "import") await importRelease(db, resolve(source));
    else if (action === "observe") log({ observations: await observeReleases(db, resolve(source)) });
    else if (action === "ingest-licensed-credits") log(await ingestLicensedCredits(db, resolve(source)));
    else if (action === "reject-correction") {
      const input = JSON.parse((await readLocal(dirname(resolve(source)), source.split("/").at(-1) ?? "", 16 * 1024)).toString());
      log({ correction: await rejectTypographyCorrection(db, correctionRejectionRequest.parse(input)), status: "rejected" });
    }
    else if (action === "accept-correction") {
      const input = JSON.parse((await readLocal(dirname(resolve(source)), source.split("/").at(-1) ?? "", 16 * 1024)).toString());
      log({ revision: await acceptTypographyCorrection(db, correctionAcceptance.parse(input)) });
    }
    else if (action === "revise-claim") {
      const input = JSON.parse((await readLocal(dirname(resolve(source)), source.split("/").at(-1) ?? "", 16 * 1024)).toString());
      log({ revision: await reviseTypographyClaim(db, claimRevisionRequest.parse(input)) });
    }
    else if (action === "source-check") {
      const editionKey = fontId.parse(source);
      const [check] = await db.select({
        checkedAt: typographySourceChecks.checkedAt,
        sources: typographySourceChecks.sources,
      }).from(typographySourceChecks).where(eq(typographySourceChecks.editionKey, editionKey));
      log({ editionKey, sourceCheck: check ?? null });
    }
    else if (action === "musicbrainz-evidence") {
      const editionKey = fontId.parse(source);
      log({ editionKey, evidence: await readLatestMusicBrainzEvidence(db, editionKey) });
    }
    else if (action === "lookup-musicbrainz") {
      const key = fontId.parse(source);
      const [record] = await db.select({ release: typographyEditions.release }).from(typographyEditions)
        .where(and(eq(typographyEditions.key, key), eq(typographyEditions.active, true)));
      if (!record) throw new Error("Active edition was not found");
      const hourlyLimit = z.coerce.number().int().min(1).max(3_600).parse(process.env.TYPOGRAPHY_MUSICBRAINZ_HOURLY_LIMIT ?? 60);
      const result = await lookupMusicBrainzRelease(record.release, {
        access: { mode: process.env.TYPOGRAPHY_MUSICBRAINZ_ACCESS, contact: process.env.TYPOGRAPHY_MUSICBRAINZ_CONTACT },
        rateLimitGate: typographyProviderRateGate(db, hourlyLimit),
        missStore: typographyDiscoveryMissStore(db),
        evidenceStore: typographyMusicBrainzEvidenceStore(db, key),
      });
      log({ provider: "musicbrainz", editionKey: key, result });
    }
    else if (action === "claim-history") {
      const editionKey = fontId.parse(source);
      const limit = z.int().min(1).max(100).parse(extra === undefined ? 25 : Number(extra));
      log({ revisions: await listTypographyClaimHistory(db, editionKey, limit) });
    }
    else if (action === "corrections") {
      const releaseKey = fontId.parse(source);
      const limit = z.int().min(1).max(100).parse(extra === undefined ? 25 : Number(extra));
      const view = correctionQueueView.parse(budget ?? "all");
      log({ corrections: await listTypographyCorrections(db, releaseKey, limit, view) });
    }
    else if (action === "inspect" && extra) {
      const reference = releaseReference.parse({ provider: source, id: extra });
      const corroborating = process.argv.slice(6);
      if (corroborating.length % 2 !== 0 || corroborating.length > 14) {
        throw new Error("Inspect accepts up to eight provider and ID pairs");
      }
      const references = [reference];
      for (let index = 0; index < corroborating.length; index += 2) {
        references.push(releaseReference.parse({ provider: corroborating[index], id: corroborating[index + 1] }));
      }
      const repository = typographyRepository(db);
      const profile = await repository.profile(reference, references.slice(1));
      if (references.length === 1 || profile) log({ profile });
      else {
        const keys = references.map(({ provider, id }) => `${provider}:${id}`);
        const mappings = await db.select({ key: typographyReferences.key, editionKey: typographyReferences.editionKey })
          .from(typographyReferences).innerJoin(typographyEditions, eq(typographyReferences.editionKey, typographyEditions.key))
          .where(and(eq(typographyEditions.active, true), inArray(typographyReferences.key, keys)));
        const editionKeys = new Map(mappings.map(({ key, editionKey }) => [key, editionKey]));
        log({ profile, editionLookup: references.map((item) => ({ ...item, editionKey: editionKeys.get(`${item.provider}:${item.id}`) ?? null })) });
      }
    }
    else if (action === "process" && extra) {
      const limit = z.int().min(1).max(100).parse(budget === undefined ? 10 : Number(budget));
      const catalogVersion = await readTypographyCatalogVersion(resolve(source));
      const result = await db.execute(sql`select 1 from typography_catalog where active and catalog_version = ${catalogVersion} limit 1`);
      const rows = z.union([z.object({ rows: z.array(z.unknown()) }).transform((value) => value.rows), z.array(z.unknown())]).parse(result);
      if (!rows.length) throw new Error("Publish the matching catalog before processing");
      await enqueueTypography(db, catalogVersion, { folder: resolve(source), limit });
      await consumeTypography(db, resolve(source), catalogVersion, resolve(extra), limit);
    } else throw new Error("Unknown typography command or missing artwork root");
  } finally {
    await hosted?.end();
    await local?.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve("scripts/typography.ts")) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof z.ZodError ? "Invalid typography input" :
      error instanceof Error && !("code" in error) ? error.message : "Typography command failed"}\n`);
    process.exitCode = 1;
  });
}
