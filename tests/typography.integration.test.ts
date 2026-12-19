import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { z } from "zod";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { acceptTypographyCorrection, claimTypography, consumeTypography, enqueueTypography, importRelease, listTypographyClaimHistory, listTypographyCorrections, observeReleases, rejectTypographyCorrection, reviseTypographyClaim } from "../scripts/typography";
import { handleApi, type ApiServices } from "../server/api";
import { createRepository } from "../server/db/repository";
import {
  typographyAssets, typographyCatalog, typographyEditions, typographyFeedback, typographyJobs, typographyKnowledge, typographyLettering, typographyProfiles, typographyReferences, typographySourceChecks,
} from "../server/db/schema";
import { typographyRepository } from "../server/db/typography";
import { typographyJobId, typographyModelVersion } from "../server/db/typography-job";
import { readLatestMusicBrainzEvidence, typographyDiscoveryMissStore, typographyMusicBrainzEvidenceStore, typographyProviderRateGate } from "../server/db/typography-provider-state";
import { createTypographyDiscoveryBatch, type TypographyKnowledgeProvider } from "../server/typography-knowledge-providers";
import { lookupMusicBrainzRelease } from "../server/typography-musicbrainz";
import type { Env } from "../server/env";
import { userId } from "../shared/contracts";
import { type AlbumTypographyProfile, type KnowledgeClaim, type ReleaseEdition, coverFontCatalog, neutralDirection, preferredFontHash, profileResponse, renderingFont, typographyRoles } from "../shared/typography";
import { mockFetch } from "./mock-fetch";

const profileBody = z.object({ profile: profileResponse });
const engine = new PGlite();
const db = drizzle(engine);
const repo = typographyRepository(db);
const artwork = "a".repeat(64);
const catalog = "c".repeat(64);
const asset = "d".repeat(64);
const notice = "e".repeat(64);
const withheld = "f".repeat(64);
const origin = "http://localhost:8788";
const env = {
  APP_ENV: "local", APP_URL: origin, ALLOWED_ORIGINS: origin,
  CLERK_PUBLISHABLE_KEY: "pk_test_fixture", CLERK_SECRET_KEY: "sk_test_fixture", CLERK_ISSUER: "https://clerk.example.org",
  DATABASE_URL: "postgresql://fixture:fixture@ep-test.neon.tech/chromo?sslmode=require",
  NEON_DATABASE_HOST: "ep-test.neon.tech",
} satisfies Env;
const services: ApiServices = {
  authenticate: async (request) => userId.safeParse(request.headers.get("authorization")?.replace("Bearer ", "")).data ?? null,
  repository: () => createRepository(db), typography: () => repo,
  mailer: () => { throw new Error("Unrelated mail operation"); },
};
const release = {
  key: "field-notes.first", title: "Field Notes", artist: "Fixture Artist", edition: "Original",
  artworkHash: artwork, references: [{ provider: "spotify", id: "s123" }, { provider: "apple", id: "a123" }],
  evidence: "Synthetic artwork and approved cross-provider mapping",
} satisfies ReleaseEdition;
const request = (path: string, options?: RequestInit) =>
  handleApi(new Request(`${origin}/api/typography/${path}`, options), env, services);
const payload = (owner: string, value: unknown) => ({
  method: "PATCH", headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
  body: JSON.stringify({ release: release.key, role: "album-title", value }),
});

const jobsFor = (key: string) => db.select().from(typographyJobs).where(eq(typographyJobs.editionKey, key));
const readProfile = async (path: string) => profileBody.parse(await (await request(path)).json()).profile;

async function importManifest(path: string, manifest: object) {
  await writeFile(path, JSON.stringify(manifest));
  await importRelease(db, path);
}

async function fixtureDirectory(name: string) {
  const path = await mkdtemp(join(tmpdir(), `chromo-${name}-`));
  onTestFinished(() => rm(path, { recursive: true, force: true }));
  return path;
}

function cleanupEdition(key: string) {
  onTestFinished(async () => { await db.delete(typographyEditions).where(eq(typographyEditions.key, key)); });
}

function cleanupFonts(keys: readonly string[]) {
  onTestFinished(async () => { await db.delete(typographyCatalog).where(inArray(typographyCatalog.key, keys)); });
}

async function fixtureFont() {
  const [open] = await db.select().from(typographyCatalog).where(eq(typographyCatalog.key, "open.regular"));
  if (!open) throw new Error("Fixture font is missing");
  return open;
}

async function fixtureEdition(key: string, title: string, digit: string, evidence: string, publishEvidence?: true) {
  const reference = { provider: "spotify", id: key.replace(".", "-") } as const;
  const artworkHash = digit.repeat(64);
  const scopedRelease = { ...release, key, title, artworkHash, references: [reference], evidence };
  const grant = { sha256: artworkHash, source: "owned", analyze: true, retainDerived: true, publishEvidence };
  cleanupEdition(key);
  await db.insert(typographyEditions).values({ key, release: scopedRelease, artworkGrant: grant });
  await db.insert(typographyReferences).values({ key: `spotify:${reference.id}`, editionKey: key });
  return { reference, artworkHash, scopedRelease, grant, profilePath: `profile?provider=spotify&id=${reference.id}` };
}

function reviewedFace(id: string, editionKey: string, role: "artist-name" | "album-title", fontId: string, source: string, note: string) {
  return db.insert(typographyKnowledge).values({ id, editionKey, claim: {
    role, fontId, source: `https://foundry.example/${source}`, note, citedOn: "2026-12-11", claimVersion: 1,
    status: "reviewed", tier: "official", customModification: false, letteringTreatment: "typeface",
  } });
}

function completedJob(key: string, result: object) {
  return db.execute(sql`insert into typography_jobs (id, edition_key, artwork_hash, catalog_version, model_version, status, result)
    select ${typographyJobId(catalog)}, e.key, e.release->>'artworkHash', ${catalog}, ${typographyModelVersion},
      'completed', ${JSON.stringify(result)}::jsonb from typography_editions e where e.key = ${key}`);
}

const artistResult = (artworkHash: string, model = typographyModelVersion): NonNullable<typeof typographyJobs.$inferSelect.result> => ({
  model, catalogVersion: catalog, artworkHash, regions: [{
    text: "Fixture Artist", ocrConfidence: 0.99, bounds: [0.1, 0.1, 0.8, 0.12], orientation: 0,
    role: "artist-name", classification: "typeface-like", scripts: ["Latn"], match: "open.regular",
    candidates: [{ fontId: "open.regular", familyId: "open.regular", similarity: 0.99, retrievalRank: 1, axes: {} }],
  }],
});

it("lists only active, deliverable display faces approved for cover analysis", async () => {
  const open = await fixtureFont();
  const keys = ["match.approved", "match.web-only", "match.analysis-only", "match.retired", "match.reading", "match.missing-assets"] as const;
  const entry = { ...open.entry, license: { analysis: true, web: true } };
  await db.insert(typographyCatalog).values([
    { ...open, key: keys[0], entry },
    { ...open, key: keys[1], entry: { ...entry, license: { analysis: false, web: true } } },
    { ...open, key: keys[2], entry: { ...entry, license: { analysis: true, web: false } }, renderHash: null },
    { ...open, key: keys[3], entry, active: false },
    { ...open, key: keys[4], entry: { ...entry, classification: "reading" } },
    { ...open, key: keys[5], entry, renderHash: "1".repeat(64) },
  ]);
  cleanupFonts(keys);
  const response = await request("cover-fonts");
  expect(response.status).toBe(200);
  const result = coverFontCatalog.parse(await response.json());
  expect(result.version).toBe(catalog);
  expect(result.fonts.map(({ id }) => id)).toEqual([keys[0]]);
  expect(result.fonts[0]?.hash).toBe(asset);
});

it("searches and fetches pinned licensed fonts on demand without storing their binaries", async () => {
  const bytes = Uint8Array.of(0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const revision = "a".repeat(40);
  const key = "preview.regular";
  const open = await fixtureFont();
  const entry = { ...open.entry, family: "Preview Font", adapter: "google-fonts",
    source: `https://github.com/google/fonts/blob/${revision}/ofl/preview/static/Preview.ttf`,
    sourceHash: hash, remoteHash: hash };
  await db.insert(typographyCatalog).values({ ...open, key, renderHash: null, entry });
  const upstream = vi.fn<typeof fetch>().mockImplementation(async () => new Response(bytes));
  vi.stubGlobal("fetch", upstream);
  try {
    const result = await request("catalog?q=preview%20google%20400");
    expect(await result.json()).toMatchObject({ fonts: [{ id: key, family: entry.family, provider: "google-fonts" }] });
    const font = await request(`font?id=${key}`);
    expect(z.object({ font: renderingFont }).parse(await font.json()).font.hash).toBe(hash);
    expect(upstream).not.toHaveBeenCalled();
    const path = `asset?hash=${hash}`;
    const response = await request(path);
    expect(response.headers.get("content-type")).toBe("font/ttf");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(upstream).toHaveBeenCalledWith(
      new URL(`https://raw.githubusercontent.com/google/fonts/${revision}/ofl/preview/static/Preview.ttf`),
      expect.objectContaining({ redirect: "error" }),
    );
    expect(await db.select().from(typographyAssets).where(eq(typographyAssets.hash, hash))).toEqual([]);
    expect((await request(path, { headers: { "if-none-match": `"${hash}"` } })).status).toBe(304);
    upstream.mockResolvedValueOnce(new Response("wrong bytes"));
    expect((await request(path)).status).toBe(503);
    await db.update(typographyCatalog).set({ active: false }).where(eq(typographyCatalog.key, key));
    expect((await request(path, { headers: { "if-none-match": `"${hash}"` } })).status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
    await db.delete(typographyCatalog).where(eq(typographyCatalog.key, key));
  }
});

it("finds font matches beyond the first catalog page", async () => {
  const open = await fixtureFont();
  const keys = Array.from({ length: 32 }, (_, index) => `pagination.${String(index).padStart(2, "0")}`);
  await db.insert(typographyCatalog).values(keys.map((key) => ({ ...open, key, entry: { ...open.entry, family: "Pagination" } })));
  const page = z.object({ fonts: z.array(z.object({ id: z.string() })), next: z.string().optional() });
  cleanupFonts(keys);
  const first = page.parse(await (await request("catalog?q=pagination")).json());
  expect(first.fonts.map(({ id }) => id)).toEqual(keys.slice(0, 30));
  expect(first.next).toBe(keys[29]);
  const second = page.parse(await (await request(`catalog?q=pagination&after=${first.next}`)).json());
  expect(second.fonts.map(({ id }) => id)).toEqual(keys.slice(30));
  expect(second.next).toBeUndefined();
  expect((await request("catalog?q=pagination&after=%20")).status).toBe(400);
});

it("delivers only covers with matching display and palette-analysis permission", async () => {
  const dir = await fixtureDirectory("cover-test");
  const bytes = await readFile(new URL("./browser/fixtures/typography-wordmark.png", import.meta.url));
  const hash = createHash("sha256").update(bytes).digest("hex");
  const manifest = join(dir, "release.json");
  const edition = { ...release, key: "approved-cover.test", artworkHash: hash, references: [{ provider: "youtube", id: "licensed-cover-fixture" }] };
  const cover = { hash, artworkHash: edition.artworkHash, file: "cover.png", display: true, analyzePalette: true,
    source: "https://example.com/fixture", rightsHolder: "Test creator", license: "Fixture license" };
  const assetPath = `asset?hash=${hash}`;
  const profilePath = "profile?provider=youtube&id=licensed-cover-fixture";
  await writeFile(join(dir, cover.file), bytes);
  await writeFile(manifest, JSON.stringify({ release: edition, cover: { ...cover, analyzePalette: false } }));
  await expect(importRelease(db, manifest)).rejects.toThrow();
  expect((await request(assetPath)).status).toBe(404);
  await importManifest(manifest, { release: edition, cover });
  const profile = await readProfile(profilePath);
  expect(profile.cover).toEqual({ hash, source: cover.source, rightsHolder: cover.rightsHolder, license: cover.license });
  const response = await request(assetPath);
  expect(response.headers.get("content-type")).toBe("image/png");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);

  // Retiring the grant removes access, even when the same bytes remain in storage.
  await importManifest(manifest, { release: edition });
  expect((await request(assetPath)).status).toBe(404);
  expect((await readProfile(profilePath)).cover).toBeUndefined();
});

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "drizzle" });
  const entry = { family: "Fixture Family", variant: "Regular", classification: "display", weight: 400, italic: false,
    scripts: ["Latn"], languages: ["en"], coverage: [[32, 126]], axes: [] };
  await db.insert(typographyCatalog).values([
    { key: "open.regular", entry, catalogVersion: catalog, renderHash: asset, noticeHash: notice },
    { key: "closed.regular", entry, catalogVersion: catalog },
  ]);
  await db.insert(typographyAssets).values([
    { hash: asset, contentType: "font/woff2", bytesBase64: "d09GMg==" },
    { hash: notice, contentType: "text/plain", bytesBase64: "T0ZM" },
    { hash: withheld, contentType: "font/woff2", bytesBase64: "d09GMg==" },
  ]);
  await db.insert(typographyEditions).values([
    { key: release.key, release, artworkGrant: { sha256: artwork, source: "owned", analyze: true, retainDerived: true } },
    { key: "field-notes.alternate", release: { ...release, key: "field-notes.alternate", artworkHash: withheld, references: [] } },
  ]);
  await db.insert(typographyReferences).values([
    { key: "spotify:s123", editionKey: release.key }, { key: "apple:a123", editionKey: release.key },
    { key: `artwork:${artwork}`, editionKey: release.key }, { key: "youtube:alternate", editionKey: "field-notes.alternate" },
  ]);
});
afterAll(() => engine.close());

async function observedAlbum(id: string, folderName: string) {
  const folder = await fixtureDirectory(folderName);
  const observations = join(folder, "observations.json");
  const reference = { provider: "spotify", id } as const;
  const key = `observed.${createHash("sha256").update(`spotify:${id}`).digest("hex")}`;
  const metadata = { reference, title: "Observed album", artist: "Observed artist",
    provenance: "https://example.org/observed-album" };
  const observe = async (value: object) => {
    await writeFile(observations, JSON.stringify([value]));
    return observeReleases(db, observations);
  };
  cleanupEdition(key);
  return { folder, reference, key, metadata, observe };
}

it("attaches a first approved cover to the exact observed edition without restoring a revoked grant", async () => {
  const { folder, reference, key, metadata, observe } = await observedAlbum("artworkobserved", "observed-artwork");
  const manifest = join(folder, "reviewed.json");
  const cover = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQIW2NgAAIAAAoAAZ8XbfsAAAAASUVORK5CYII=", "base64");
  const sha256 = createHash("sha256").update(cover).digest("hex");
  const grant = { source: "owned", analyze: true, retainDerived: true, sha256,
    file: "cover.png", evidence: metadata.provenance };
  await writeFile(join(folder, grant.file), cover);
  await expect(observe(metadata)).resolves.toMatchObject([{ key, status: "enrolled" }]);
  await expect(repo.profile(reference)).resolves.toMatchObject({ edition: { key, artworkHash: null } });

  await expect(observe({ ...metadata, artwork: { ...grant, sha256: withheld } }))
    .rejects.toThrow("Artwork no longer matches its approved hash");
  await expect(observe({ ...metadata, title: "A different album", artwork: grant }))
    .resolves.toMatchObject([{ key, status: "conflict" }]);
  await expect(observe({ ...metadata, reference: { provider: "apple", id: "1234567890" },
    corroborating: [reference], artwork: grant })).resolves.toMatchObject([{ key, status: "conflict" }]);
  await expect(observe({ ...metadata, artwork: grant })).resolves.toMatchObject([{ key, status: "artwork-attached" }]);
  await expect(observe({ ...metadata, artwork: grant })).resolves.toMatchObject([{ key, status: "existing" }]);
  await expect(repo.profile(reference)).resolves.toMatchObject({ edition: { key, artworkHash: sha256 } });
  expect(await jobsFor(key)).toMatchObject([{ artworkHash: sha256, status: "pending" }]);

  await importManifest(manifest, {
    release: { key, title: metadata.title, artist: metadata.artist, edition: "Reviewed edition",
      artworkHash: null, references: [reference], evidence: metadata.provenance },
    knowledge: [], lettering: [],
  });
  await expect(observe({ ...metadata, artwork: grant })).resolves.toMatchObject([{ key, status: "conflict" }]);
  await expect(repo.profile(reference)).resolves.toMatchObject({ edition: { key, artworkHash: null } });
  expect(await jobsFor(key)).toMatchObject([{ status: "restricted", result: null }]);
});

it("uses later barcode observations from the same exact edition without creating aliases", async () => {
  const { key, metadata, observe } = await observedAlbum("barcodeobserved", "observed-barcode");
  const barcode = "4006381333931";
  const candidate = "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30";
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({
    count: 1, releases: [{ id: candidate, barcode, title: metadata.title,
      "artist-credit": [{ name: metadata.artist }] }],
  }));
  const lookup = async () => {
    const [row] = await db.select().from(typographyEditions).where(eq(typographyEditions.key, key));
    if (!row) throw new Error("Observed edition was not stored");
    return lookupMusicBrainzRelease(row.release, {
      access: { mode: "noncommercial", contact: metadata.provenance },
      rateLimitGate: async () => true, missStore: typographyDiscoveryMissStore(db),
      evidenceStore: typographyMusicBrainzEvidenceStore(db, key), fetcher,
    });
  };
  await expect(observe(metadata)).resolves.toMatchObject([{ key, status: "enrolled" }]);
  await expect(lookup()).resolves.toMatchObject({ status: "blocked", reason: "missing-barcode" });
  await expect(observe({ ...metadata, barcodes: [barcode, barcode] }))
    .resolves.toMatchObject([{ key, status: "metadata-updated" }]);
  await expect(observe({ ...metadata, barcodes: [barcode] }))
    .resolves.toMatchObject([{ key, status: "existing" }]);
  await expect(lookup()).resolves.toMatchObject({
    status: "proposed", barcode, verification: "unreviewed", candidates: [{ id: candidate }],
  });
  await expect(repo.profile({ provider: "barcode", id: barcode })).resolves.toBeNull();
  await expect(repo.profile({ provider: "musicbrainz-release", id: candidate })).resolves.toBeNull();

  await expect(observe({ ...metadata, barcodes: ["036000291452"] }))
    .resolves.toMatchObject([{ key, status: "metadata-updated" }]);
  await expect(lookup()).resolves.toMatchObject({ status: "blocked", reason: "ambiguous-barcode" });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("shares discovery budgets and confirmed misses across batches", async () => {
  const discover = vi.fn(async () => ({ status: "none" as const }));
  const adapter: TypographyKnowledgeProvider = {
    id: "shared-budget-fixture", capabilities: ["attribution-discovery", "source-provenance"],
    access: { mode: "approved-api", enabled: true, policyReviewed: true, retention: "metadata-only",
      requestTimeoutMs: 5_000, maxRetries: 0 },
    async health() { return { state: "available", checkedAt: "2026-12-11T00:00:00Z" }; },
    discover,
  };
  const batch = () => createTypographyDiscoveryBatch({
    requestLimit: 4, missTtlMs: 60_000, rateLimitGate: typographyProviderRateGate(db, 1),
    missStore: typographyDiscoveryMissStore(db),
  });
  await expect(batch()(adapter, release)).resolves.toEqual({ status: "none" });
  await expect(batch()(adapter, release)).resolves.toEqual({ status: "none" });
  expect(discover).toHaveBeenCalledTimes(1);
  const other = { ...release, key: "field-notes.other" };
  await expect(batch()(adapter, other)).resolves.toEqual({ status: "blocked", reason: "provider-rate-limit" });
  expect(discover).toHaveBeenCalledTimes(1);

  await db.execute(sql`update typography_provider_windows set window_start = window_start - interval '1 hour'
    where provider_id = ${adapter.id}`);
  await db.execute(sql`update typography_discovery_misses set expires_at = now() - interval '1 second'`);
  expect(await Promise.all([batch()(adapter, release), batch()(adapter, other)])).toEqual(expect.arrayContaining([
    { status: "none" }, { status: "blocked", reason: "provider-rate-limit" },
  ]));
  expect(discover).toHaveBeenCalledTimes(2);
});

it("enforces the provider interval across independent gate instances", async () => {
  const signal = new AbortController().signal;
  const providerId = "shared-interval-fixture";
  const first = typographyProviderRateGate(db, 10);
  const second = typographyProviderRateGate(db, 10);
  expect(await first(providerId, 60_000, signal)).toBe(true);
  expect(await second(providerId, 60_000, signal)).toBe(false);
  const canceled = new AbortController();
  canceled.abort();
  expect(await second(providerId, 0, canceled.signal)).toBe(false);
});

it("reuses persisted MusicBrainz ambiguity without creating reviewed references", async () => {
  const firstId = "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30";
  const otherId = "af390a37-46c8-4c87-903a-acee23a78529";
  const barcode = "4006381333931";
  const input: ReleaseEdition = { ...release, references: [...release.references, { provider: "barcode", id: barcode }] };
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({
    count: 2, releases: [firstId, otherId].map((id) => ({
      id, barcode, title: input.title, "artist-credit": [{ name: input.artist }],
    })),
  }));
  const controls = () => ({
    access: { mode: "noncommercial", contact: "https://example.com/contact" },
    rateLimitGate: typographyProviderRateGate(db, 1),
    missStore: typographyDiscoveryMissStore(db),
    evidenceStore: typographyMusicBrainzEvidenceStore(db, input.key), fetcher,
  });

  const initial = await lookupMusicBrainzRelease(input, controls());
  expect(initial).toMatchObject({
    status: "ambiguous", provider: "musicbrainz", method: "barcode-title-artist", verification: "unreviewed",
    candidates: [{ id: firstId }, { id: otherId }],
  });
  await expect(lookupMusicBrainzRelease(input, controls())).resolves.toEqual(initial);
  await expect(readLatestMusicBrainzEvidence(db, input.key)).resolves.toEqual(initial);
  await expect(lookupMusicBrainzRelease({ ...input, edition: "Remaster" }, controls())).resolves.toEqual({
    status: "blocked", reason: "request-limit",
  });
  await db.execute(sql`update typography_musicbrainz_evidence set saved_at = now() - interval '2 hours'
    where edition_key = ${input.key}`);
  await expect(lookupMusicBrainzRelease(input, controls())).resolves.toEqual({
    status: "blocked", reason: "request-limit",
  });
  expect(fetcher).toHaveBeenCalledOnce();
  await expect(repo.profile({ provider: "musicbrainz-release", id: firstId })).resolves.toBeNull();
});

it("retries MusicBrainz after failed responses but reuses a confirmed empty result", async () => {
  const input: ReleaseEdition = { ...release, key: "musicbrainz.cache-recovery",
    references: [{ provider: "barcode", id: "4006381333931" }] };
  const fetcher = mockFetch(new Response(null, { status: 503 }),
    { count: 1, offset: 1, releases: [] }, { count: 0, offset: 0, releases: [] });
  const lookup = () => lookupMusicBrainzRelease(input, {
    access: { mode: "noncommercial", contact: "https://example.com/contact" },
    rateLimitGate: async () => true,
    missStore: typographyDiscoveryMissStore(db),
    fetcher,
  });
  await expect(lookup()).resolves.toEqual({ status: "failed", reason: "request-failed" });
  await expect(lookup()).resolves.toEqual({ status: "failed", reason: "invalid-response" });
  await expect(lookup()).resolves.toEqual({ status: "none" });
  await expect(lookup()).resolves.toEqual({ status: "none" });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it("preserves completed jobs from before the role-scope migration", async () => {
  const root = await fixtureDirectory("legacy-migrations");
  const legacyEngine = new PGlite();
  const legacyDb = drizzle(legacyEngine);
  try {
    await cp("drizzle", root, { recursive: true });
    const journalPath = join(root, "meta", "_journal.json");
    const journal = z.object({ entries: z.array(z.object({ tag: z.string() }).passthrough()) }).passthrough()
      .parse(JSON.parse(await readFile(journalPath, "utf8")));
    const scopeMigration = journal.entries.findIndex(({ tag }) => tag === "0007_typography_job_role_scopes");
    expect(scopeMigration).toBeGreaterThan(0);
    await writeFile(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, scopeMigration) }));
    await migrate(legacyDb, { migrationsFolder: root });
    await legacyDb.insert(typographyEditions).values({ key: release.key, release });
    const result = { model: "tesseract-glyph-shape-v12", catalogVersion: catalog, artworkHash: artwork, regions: [] };
    await legacyDb.execute(sql`
      insert into typography_jobs (id, edition_key, artwork_hash, catalog_version, model_version, status, result)
      values ('legacy-completed', ${release.key}, ${artwork}, ${catalog}, ${result.model}, 'completed', ${JSON.stringify(result)}::jsonb)
    `);

    await migrate(legacyDb, { migrationsFolder: "drizzle" });
    const [job] = await legacyDb.select().from(typographyJobs).where(eq(typographyJobs.id, "legacy-completed"));
    expect(job).toMatchObject({ status: "completed", result, roleScope: ["album-title", "artist-name"] });
  } finally {
    await legacyEngine.close();
  }
});

it("reuses an explicitly linked edition and keeps alternate artwork separate", async () => {
  const get = async (provider: string, id: string) => {
    const data = await (await request(`profile?provider=${provider}&id=${id}`)).json();
    return profileBody.parse(data).profile;
  };
  const [apple, spotify, alternate] = await Promise.all([
    get("apple", "a123"), get("spotify", "s123"), get("youtube", "alternate"),
  ]);
  expect(apple.id).toBe(spotify.id);
  expect(apple.resolvedAt).toBe(spotify.resolvedAt);
  expect(alternate.id).not.toBe(spotify.id);
  expect(alternate.edition.artworkHash).toBe(withheld);
  expect(await (await request("profile?provider=spotify&id=unknown")).json()).toEqual({ profile: null });
});

it("checks Tavily before dispatch, deduplicates concurrent requests, and stores only unreviewed source leads", async () => {
  const reference = { provider: "youtube", id: "source-check-test" } as const;
  const candidate = { ...release, key: "source-check.test", references: [reference] };
  await db.insert(typographyEditions).values({
    key: candidate.key, release: candidate,
    artworkGrant: {
      sha256: artwork, source: "licensed", analyze: true, retainDerived: true,
      remote: {
        reference: { provider: "musicbrainz-release", id: "ab55ac76-eee5-4f89-ac14-7bb9aa837bc8" },
        title: candidate.title, artist: candidate.artist,
        url: "https://archive.org/download/fixture/front.jpg", source: "https://archive.org/details/fixture",
        license: "CC0-1.0", sha1: "a".repeat(40),
      },
    },
  });
  await db.insert(typographyReferences).values({ key: "youtube:source-check-test", editionKey: candidate.key });

  let finishSearch!: (response: Response) => void;
  const response = new Promise<Response>((resolve) => { finishSearch = resolve; });
  const tasks: Promise<unknown>[] = [];
  const source = { title: "Designer", url: "https://example.com/typeface" };
  const discovery = {
    key: "fixture",
    waitUntil: (task: Promise<unknown>) => { tasks.push(task); },
    fetcher: vi.fn<typeof fetch>(async (_url, init) => {
      expect(init?.redirect).toBe("error");
      expect(JSON.parse(String(init?.body))).toMatchObject({ search_depth: "basic", auto_parameters: false });
      return response;
    }),
  };
  const dispatch = vi.fn(async (_jobId: string) => {});
  expect((await Promise.all([
    repo.profile(reference, [], dispatch, discovery),
    repo.profile(reference, [], dispatch, discovery),
  ])).every((profile) => profile?.recognitionPending)).toBe(true);
  await vi.waitFor(() => expect(discovery.fetcher).toHaveBeenCalledTimes(1));
  expect(dispatch).not.toHaveBeenCalled();
  finishSearch(Response.json({ results: [{ ...source, content: "Unverified font name" }] }));
  await Promise.all(tasks);
  expect(dispatch).toHaveBeenCalledTimes(1);
  const [check] = await db.select().from(typographySourceChecks).where(eq(typographySourceChecks.editionKey, candidate.key));
  expect(check).toMatchObject({ lease: null, sources: [source] });
  expect(await db.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, candidate.key))).toEqual([]);

  await repo.profile(reference, [], dispatch, discovery);
  await Promise.all(tasks);
  expect(discovery.fetcher).toHaveBeenCalledTimes(1);
});

it("falls through when Tavily is unavailable and looks up a known edition without analysis rights", async () => {
  const reference = { provider: "youtube", id: "source-check-textless" } as const;
  const candidate: ReleaseEdition = {
    key: "source-check.textless", title: release.title, artist: release.artist,
    edition: release.edition, artworkHash: null, references: [reference], evidence: release.evidence,
  };
  await db.insert(typographyEditions).values({ key: candidate.key, release: candidate });
  await db.insert(typographyReferences).values({ key: "youtube:source-check-textless", editionKey: candidate.key });
  const tasks: Promise<unknown>[] = [];
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 432 }));
  await expect(repo.profile(reference, [], undefined, {
    key: "fixture", fetcher, waitUntil: (task) => { tasks.push(task); },
  })).resolves.toMatchObject({ edition: { key: candidate.key } });
  await expect(Promise.all(tasks)).resolves.toEqual([true]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [check] = await db.select().from(typographySourceChecks).where(eq(typographySourceChecks.editionKey, candidate.key));
  expect(check).toMatchObject({ lease: null, checkedAt: null, sources: [] });
});

it("resolves corroborating references only when all agree on the active edition", async () => {
  const both = await request("profile?provider=spotify&id=s123&provider=apple&id=a123");
  expect(profileBody.parse(await both.json()).profile.edition.key).toBe(release.key);
  const repeated = await request("profile?provider=spotify&id=s123&provider=spotify&id=s123");
  expect(profileBody.parse(await repeated.json()).profile.edition.key).toBe(release.key);
  const otherEdition = await request("profile?provider=spotify&id=s123&provider=youtube&id=alternate");
  expect(await otherEdition.json()).toEqual({ profile: null });
  const unknown = await request("profile?provider=spotify&id=s123&provider=apple&id=unknown");
  expect(await unknown.json()).toEqual({ profile: null });
  expect(await request("profile?provider=spotify&id=s123&id=unpaired")).toHaveProperty("status", 400);
  expect(await request("profile?provider=spotify&id=s123&provider=barcode&id=4006381333932")).toHaveProperty("status", 400);
});

it("scopes the original BRAT lettering to its cover edition and retires shared Apple aliases", async () => {
  const standardKey = "charli-xcx.brat.2024.standard";
  const expandedKey = "charli-xcx.brat.2024.expanded";
  const standardManifest = "typography/knowledge/charli-xcx-brat-2024.json";
  const originalCover = "ab55ac76-eee5-4f89-ac14-7bb9aa837bc8";
  const folder = await fixtureDirectory("legacy-brat");
  try {
    const previous = JSON.parse(await readFile(standardManifest, "utf8"));
    previous.release.references = [{ provider: "apple", id: "1739079974" }, { provider: "apple", id: "1739079976" }];
    const previousManifest = join(folder, "brat.json");
    await importManifest(previousManifest, previous);
    expect((await readProfile("profile?provider=apple&id=1739079974")).edition.key).toBe(standardKey);

    await importRelease(db, standardManifest);
    await importRelease(db, "typography/knowledge/charli-xcx-brat-2024-expanded.json");
    const standard = await readProfile(`profile?provider=musicbrainz-release&id=${originalCover}`);
    expect(standard.edition.key).toBe(standardKey);
    expect(standard.roles["album-title"]?.identification).toMatchObject({ status: "verified", fontId: "arial.family" });
    for (const reference of ["provider=apple&id=1739079974", "provider=apple&id=1739079976",
      "provider=spotify&id=2lIZef4lzdvZkiiCzvPKj7", "provider=barcode&id=075679666130",
      "provider=musicbrainz-release&id=9551f126-abe9-4cbb-a12e-7e5980015af4"]) {
      expect(await (await request(`profile?${reference}`)).json()).toEqual({ profile: null });
    }

    const expanded = await readProfile("profile?provider=apple&id=1750468119");
    expect(expanded.edition.key).toBe(expandedKey);
    expect(expanded.roles["album-title"]).toMatchObject({ method: "neutral-fallback" });
    expect(expanded.roles["album-title"]?.identification).toBeUndefined();

    const conflicting = await request(`profile?provider=musicbrainz-release&id=${originalCover}&provider=apple&id=1750468119`);
    expect(await conflicting.json()).toEqual({ profile: null });
  } finally {
    await db.delete(typographyEditions).where(inArray(typographyEditions.key, [standardKey, expandedKey]));
  }
});

it("accepts canonical release identifiers at the profile API without guessing an edition", async () => {
  const reference = "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30";
  const response = await request(`profile?provider=musicbrainz-release&id=${reference}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ profile: null });
  expect((await request(`profile?provider=musicbrainz-release&id=${reference.toUpperCase()}`)).status).toBe(200);
  expect((await request("profile?provider=musicbrainz-release&id=not-an-mbid")).status).toBe(400);
  expect((await request("profile?provider=barcode&id=4006381333932")).status).toBe(400);
});

// 2d39e279: the treatment and the base face are independent facts.
it.each([
  { customModification: true }, { customModification: false, letteringTreatment: "modified-typeface" },
  { customModification: true, letteringTreatment: "modified-typeface" },
] as const)("keeps an official typeface attribution verified for treatment %j", async (treatment) => {
  const claim = {
    role: "album-title", fontId: "closed.regular", source: "https://foundry.example/case-study",
    citedOn: "2026-12-11", tier: "official", status: "reviewed", ...treatment,
    claimVersion: 1, note: "The designer confirms the typeface and describes a low-resolution treatment.",
  } satisfies KnowledgeClaim;
  await db.insert(typographyKnowledge).values({ id: "modified-typeface-fixture", editionKey: release.key, claim });
  try {
    const profile = await repo.profile({ provider: "spotify", id: "s123" });
    expect(profile?.roles["album-title"]?.identification).toMatchObject({ status: "verified", fontId: "closed.regular" });
    expect(profile?.roles["album-title"]?.method).toBe("neutral-fallback");
    await db.update(typographyKnowledge).set({ claim: { ...claim, fontId: "open.regular" } })
      .where(eq(typographyKnowledge.id, "modified-typeface-fixture"));
    expect((await repo.profile({ provider: "spotify", id: "s123" }))?.roles["album-title"]).toMatchObject({
      method: "licensed-base-face",
      identification: { status: "verified", fontId: "open.regular", letteringTreatment: "modified-typeface" },
      font: { id: "open.regular" },
    });
  } finally {
    await db.delete(typographyKnowledge).where(eq(typographyKnowledge.id, "modified-typeface-fixture"));
  }
});

// 8c2d7177: conflicts must be independent of claim order and spelling case.
const variants = ["Regular", "Bold", "REGULAR"];
const pairs = variants.flatMap((left) => variants.map((right) => [left, right] as const));
it.each(pairs)("compares reviewed typeface variants %s and %s", async (left, right) => {
  const claim = (variant: string): KnowledgeClaim => ({
    role: "album-title", fontId: "closed.regular", variant,
    source: `https://foundry.example/${variant.toLowerCase()}`, citedOn: "2026-12-11",
    tier: "documented", status: "reviewed", customModification: false, claimVersion: 1,
    note: `The source identifies the ${variant} variant.`,
  });
  await db.insert(typographyKnowledge).values([
    { id: "variant-conflict-first", editionKey: release.key, claim: claim(left) },
    { id: "variant-conflict-second", editionKey: release.key, claim: claim(right) },
  ]);
  try {
    expect((await repo.profile({ provider: "spotify", id: "s123" }))?.roles["album-title"]?.identification?.status).toBe(
      left.toLowerCase() === right.toLowerCase() ? "verified" : "conflicting");
  } finally {
    await db.delete(typographyKnowledge).where(inArray(typographyKnowledge.id,
      ["variant-conflict-first", "variant-conflict-second"]));
  }
});

// e825bb73: paths and reprints do not create independent publications.
it.each(["journal.example", "www.journal.example", "JOURNAL.example"])("requires independent checked publications for %s", async (host) => {
  const key = "independence.fixture";
  const reference = { provider: "spotify", id: "independence-fixture" } as const;
  const original = `https://${host}/cover-credit`;
  const claim = (source: string, originalSource?: string): KnowledgeClaim => ({
    role: "album-title", fontId: "open.regular", source, originalSource, tier: "corroborated",
    status: "reviewed", customModification: false, citedOn: "2026-12-11", reviewedOn: "2026-12-11",
    claimVersion: 1, reviewMechanism: "source-cross-check", note: "Independent publication fixture.",
  });
  await db.insert(typographyEditions).values({ key, release: { ...release, key, artworkHash: null, references: [reference] } });
  cleanupEdition(key);
  await db.insert(typographyReferences).values({ key: `spotify:${reference.id}`, editionKey: key });
  await db.insert(typographyKnowledge).values([
    { id: "independence-original", editionKey: key, claim: claim(original) },
    { id: "independence-same-publication", editionKey: key, claim: claim("https://www.journal.example/cover-credit?utm_source=fixture") },
    { id: "independence-reprint", editionKey: key, claim: claim("https://mirror.example/reprint", original) },
  ]);
  const duplicate = await repo.profile(reference);
  expect(duplicate?.roles["album-title"]?.identification).toMatchObject({ status: "proposed" });
  expect(duplicate?.roles["album-title"]?.font).toBeUndefined();

  await db.insert(typographyKnowledge).values({
    id: "independence-second-publication", editionKey: key, claim: claim("https://another.example/independent-credit"),
  });
  const corroborated = await repo.profile(reference);
  expect(corroborated?.roles["album-title"]?.identification).toMatchObject({ status: "probable", fontId: "open.regular" });
  expect(corroborated?.roles["album-title"]?.font).toBeUndefined();

  await db.update(typographyKnowledge).set({ active: false }).where(eq(typographyKnowledge.id, "independence-second-publication"));
  await db.insert(typographyKnowledge).values([
    { id: "independence-custom", editionKey: key, claim: { ...claim("https://design.example/custom"),
      tier: "official", letteringTreatment: "custom-lettering", fontId: "closed.regular" } },
    { id: "independence-visual", editionKey: key, claim: { ...claim("https://design.example/visual"),
      tier: "visual", fontId: "closed.regular" } },
  ]);
  const excluded = await repo.profile(reference);
  expect(excluded?.roles["album-title"]?.identification).toMatchObject({
    status: "custom", letteringTreatment: "custom-lettering",
  });
  expect(excluded?.roles["album-title"]?.identification?.fontId).toBeUndefined();
  expect(excluded?.roles["album-title"]?.font).toBeUndefined();

  await db.insert(typographyKnowledge).values({
    id: "independence-primary", editionKey: key, claim: { ...claim("https://designer.example/credit"),
      tier: "official", letteringTreatment: "typeface" },
  });
  const verified = await repo.profile(reference);
  expect(verified?.roles["album-title"]).toMatchObject({
    method: "verified-original", identification: { status: "verified", fontId: "open.regular" },
  });
});

it("persists provenance-rich claim revisions without overwriting reviewed history", async () => {
  const root = await fixtureDirectory("claim-history");
  const path = join(root, "edition.json");
  const revisionRelease: ReleaseEdition = {
    key: "claim-history.release", title: "Claim History", artist: "Fixture Artist", edition: "Original",
    artworkHash: null, references: [{ provider: "spotify", id: "claim-history-item" }],
    evidence: "Operator-reviewed fixture release.",
  };
  const manifest = (evidenceSummary: string) => ({
    release: revisionRelease,
    knowledge: [{ id: "designer-credit", claim: {
      role: "album-title", fontId: "closed.regular", source: "https://foundry.example/album",
      sourceType: "foundry-publication", designer: "Fixture Designer", citedOn: "2026-12-11",
      retrievedOn: "2026-12-11", tier: "official", status: "reviewed", customModification: false,
      letteringTreatment: "typeface", evidenceSummary, permissionStatus: "reference-only",
      retentionPolicy: "claim-metadata-only", reviewMechanism: "human-source-review", reviewedOn: "2026-12-11",
      note: evidenceSummary,
    } }],
  });

  await writeFile(path, JSON.stringify(manifest("The foundry names this family for the album title.")));
  await Promise.all([importRelease(db, path), importRelease(db, path)]);
  const first = await db.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, revisionRelease.key));
  expect(first).toHaveLength(1);
  const firstClaim = first[0];
  if (!firstClaim) throw new Error("First reviewed claim was not imported");
  expect(firstClaim.claim.claimVersion).toBe(1);
  expect(firstClaim.active).toBe(true);

  await importRelease(db, path);
  const repeated = await db.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, revisionRelease.key));
  expect(repeated).toHaveLength(1);

  await importManifest(path, manifest("The foundry confirms the family and its modified cover treatment."));
  const revised = await db.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, revisionRelease.key));
  const previous = revised.find(({ id }) => id === firstClaim.id);
  const current = revised.find(({ active }) => active);
  expect(revised).toHaveLength(2);
  if (!current) throw new Error("Current reviewed claim revision was not imported");
  expect(previous?.active).toBe(false);
  expect(current.claim.claimVersion).toBe(2);
  expect(current.claim.supersedesId).toBe(firstClaim.id);
  const profile = await repo.profile({ provider: "spotify", id: "claim-history-item" });
  expect(profile?.roles["album-title"]?.identification).toMatchObject({ status: "verified", fontId: "closed.regular" });
  expect(profile?.roles["album-title"]?.identification?.claims[0]?.evidenceSummary)
    .toBe("The foundry confirms the family and its modified cover treatment.");
  expect(profile?.roles["album-title"]?.method).toBe("neutral-fallback");

  const conflictingImport = manifest("This revision should never be published.");
  await writeFile(path, JSON.stringify({
    ...conflictingImport,
    release: { ...revisionRelease, title: "Rejected edition update", references: [{ provider: "apple", id: "a123" }] },
  }));
  await expect(importRelease(db, path)).rejects.toThrow();
  expect((await repo.profile({ provider: "spotify", id: "claim-history-item" }))?.id).toBe(profile?.id);
  expect((await repo.profile({ provider: "apple", id: "a123" }))?.edition.key).toBe(release.key);
  expect(await listTypographyClaimHistory(db, revisionRelease.key, 25)).toHaveLength(2);

  expect((await request("feedback", {
    method: "POST", headers: { authorization: "Bearer user_rollback", "content-type": "application/json" },
    body: JSON.stringify({
      release: revisionRelease.key, role: "album-title", kind: "factual-correction",
      text: "The revised evidence requires correction.",
    }),
  })).status).toBe(201);
  const [report] = await listTypographyCorrections(db, revisionRelease.key, 25);
  if (!report) throw new Error("Correction was not stored");
  const withdrawal = {
    editionKey: revisionRelease.key, currentRevision: current.id,
    decision: { action: "withdraw", reviewerId: "fixture-reviewer", reviewedOn: "2026-12-11",
      reason: "Withdraw while the evidence is reassessed.", reportId: report.id },
  } as const;
  const attempts = await Promise.allSettled([reviseTypographyClaim(db, withdrawal), reviseTypographyClaim(db, withdrawal)]);
  const winners = attempts.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  expect(winners).toHaveLength(1);
  const [withdrawnId] = winners;
  if (!withdrawnId) throw new Error("Withdrawal revision was not created");
  const withdrawn = await repo.profile({ provider: "spotify", id: "claim-history-item" });
  expect(withdrawn?.roles["album-title"]?.identification).toBeUndefined();

  const restoredId = await reviseTypographyClaim(db, {
    editionKey: revisionRelease.key, currentRevision: withdrawnId,
    decision: { action: "restore", restoredRevision: firstClaim.id, reviewerId: "fixture-reviewer",
      reviewedOn: "2026-12-11", reason: "Restore the original source review." },
  });
  const restored = await repo.profile({ provider: "spotify", id: "claim-history-item" });
  expect(restored?.roles["album-title"]?.identification?.claims[0]).toMatchObject({
    evidenceSummary: firstClaim.claim.evidenceSummary, claimVersion: 4, supersedesId: withdrawnId,
  });
  expect(restored?.roles["album-title"]?.identification?.claims[0]?.decision).toBeUndefined();
  const history = await listTypographyClaimHistory(db, revisionRelease.key, 25);
  expect(history).toHaveLength(4);
  expect(history.filter(({ active }) => active).map(({ id }) => id)).toEqual([restoredId]);
  expect(history.find(({ id }) => id === withdrawnId)?.claim.decision).toEqual(withdrawal.decision);
  expect(history.find(({ id }) => id === restoredId)?.claim.decision).toMatchObject({
    action: "restore", restoredRevision: firstClaim.id,
  });
});

it("publishes community evidence only after matching operator review", async () => {
  const key = "community-review.fixture";
  const reference = { provider: "spotify", id: "community-review-fixture" } as const;
  const root = await fixtureDirectory("community-review");
  const editionManifest = { ...release, key, artworkHash: null, references: [reference] };
  const evidence = "https://foundry.example/reviewed-community-source";
  const profilePath = `profile?provider=spotify&id=${reference.id}`;
  await db.insert(typographyEditions).values({
    key, release: editionManifest,
  });
  cleanupEdition(key);
  await db.insert(typographyReferences).values({ key: `spotify:${reference.id}`, editionKey: key });
  const submitted = await request("feedback", {
    method: "POST", headers: { authorization: "Bearer user_community", "content-type": "application/json" },
    body: JSON.stringify({ release: key, role: "album-title", kind: "factual-correction", text: "The foundry names the typeface.", evidence }),
  });
  expect(submitted.status).toBe(201);
  const { id } = z.object({ id: z.uuid() }).parse(await submitted.json());
  const before = await readProfile(profilePath);
  expect(before.roles["album-title"]?.identification).toBeUndefined();
  const review = {
    editionKey: key, claimId: "submitted-cover-credit",
    decision: { action: "accept", reportId: id, reviewerId: "private-fixture-reviewer",
      reviewedOn: "2026-12-11", reason: "The cited foundry page describes this exact edition." },
    claim: { role: "album-title", fontId: "open.regular", source: evidence, citedOn: "2026-12-11", retrievedOn: "2026-12-11",
      sourceType: "foundry-publication", tier: "documented", customModification: false, letteringTreatment: "typeface",
      evidenceSummary: "The foundry names the face for this exact edition.", permissionStatus: "reference-only",
      retentionPolicy: "claim-metadata-only", note: "Reviewed evidence from a factual correction." },
  } as const;
  await expect(acceptTypographyCorrection(db, {
    ...review, claim: { ...review.claim, role: "artist-name" },
  })).rejects.toThrow(/same edition and role|this edition and role/);
  await expect(acceptTypographyCorrection(db, {
    ...review, claim: { ...review.claim, source: "https://foundry.example/other-edition" },
  })).rejects.toThrow(/reviewed source/);
  expect(await listTypographyClaimHistory(db, key, 25)).toEqual([]);

  expect(await listTypographyCorrections(db, key, 25, "pending")).toMatchObject([{ id, status: "pending" }]);
  const revision = await acceptTypographyCorrection(db, review);
  const after = await readProfile(profilePath);
  expect(after.id).not.toBe(before.id);
  expect(after.roles["album-title"]).toMatchObject({
    method: "verified-original", identification: { status: "verified", fontId: "open.regular" },
  });
  expect(after.roles["album-title"]?.identification?.claims[0]?.decision).toBeUndefined();
  expect(after.roles["album-title"]?.identification?.claims[0]?.reviewerId).toBeUndefined();
  const [accepted] = await listTypographyClaimHistory(db, key, 25);
  expect(accepted).toMatchObject({ id: revision, active: true, claim: { decision: review.decision, claimVersion: 1 } });
  await expect(acceptTypographyCorrection(db, review)).rejects.toThrow(/already has an acceptance decision/);

  await expect(listTypographyCorrections(db, key, 25, "pending")).resolves.toEqual([]);
  expect(await listTypographyCorrections(db, key, 25)).toMatchObject([{ id, status: "accepted" }]);

  const second = await request("feedback", {
    method: "POST", headers: { authorization: "Bearer user_community", "content-type": "application/json" },
    body: JSON.stringify({ release: key, role: "album-title", kind: "factual-correction", text: "Please reconsider this attribution.", evidence }),
  });
  expect(second.status).toBe(201);
  const { id: rejectedId } = z.object({ id: z.uuid() }).parse(await second.json());
  const rejection = {
    action: "reject", reportId: rejectedId, reviewerId: "fixture-reviewer",
    reviewedOn: "2026-12-11", reason: "The report contains no new evidence for this edition.",
  } as const;
  await expect(rejectTypographyCorrection(db, { editionKey: key, decision: rejection })).resolves.toBe(rejectedId);
  await expect(rejectTypographyCorrection(db, { editionKey: key, decision: { ...rejection, reportId: id } }))
    .rejects.toThrow(/already has a decision/);
  await expect(acceptTypographyCorrection(db, {
    ...review, currentRevision: revision, decision: { ...review.decision, reportId: rejectedId },
  })).rejects.toThrow(/rejection decision/);
  await expect(listTypographyCorrections(db, key, 25, "pending")).resolves.toEqual([]);
  expect(await listTypographyCorrections(db, key, 25)).toEqual(expect.arrayContaining([
    expect.objectContaining({ id, status: "accepted", rejection: null }),
    expect.objectContaining({ id: rejectedId, status: "rejected", rejection }),
  ]));
  expect((await readProfile(profilePath)).id).toBe(after.id);

  const path = join(root, "edition.json");
  await importManifest(path, { release: editionManifest });
  expect((await readProfile(profilePath)).id).toBe(after.id);
});

it("reads current profile inputs together before reusing the persisted snapshot", async () => {
  const statements: string[] = [];
  const instrumented = typographyRepository(drizzle(engine, { logger: {
    logQuery(query) { statements.push(query); },
  } }));
  const reference = { provider: "youtube", id: "alternate" } as const;
  const previous = await instrumented.profile(reference);
  statements.length = 0;
  expect(await instrumented.profile(reference)).toEqual(previous);
  expect(statements).toHaveLength(3);

  await db.update(typographyCatalog).set({ catalogVersion: "b".repeat(64) })
    .where(eq(typographyCatalog.key, "closed.regular"));
  try {
    const mixedCatalog = await instrumented.profile(reference);
    expect(mixedCatalog?.catalogVersion).toBeNull();
    expect(mixedCatalog?.id).not.toBe(previous?.id);
  } finally {
    await db.update(typographyCatalog).set({ catalogVersion: catalog })
      .where(eq(typographyCatalog.key, "closed.regular"));
  }
  expect(await instrumented.profile(reference)).toEqual(previous);
});

it("keeps restricted verified identification and font delivery independent", async () => {
  await db.insert(typographyKnowledge).values({
    id: "proof", editionKey: release.key,
    claim: { role: "album-title", fontId: "closed.regular", source: "https://example.org/designer",
      citedOn: "2026-12-10", tier: "official", status: "reviewed", customModification: false,
      claimVersion: 1, note: "Designer credits the face." },
  });
  const profileResponse = await request("profile?provider=apple&id=a123");
  expect(profileResponse.headers.get("cache-control")).toBe("no-store");
  const body = await profileResponse.json();
  const title = profileBody.parse(body).profile.roles["album-title"];
  expect(title?.identification?.status).toBe("verified");
  expect(title?.identification?.fontId).toBe("closed.regular");
  expect(title?.originalDelivery).toBe("no-delivery-asset");
  expect(title?.font).toBeUndefined();
  expect(title?.method).toBe("neutral-fallback");
  expect(await request("font?id=closed.regular")).toHaveProperty("status", 404);
  expect(await request(`asset?hash=${withheld}`)).toHaveProperty("status", 404);
  const response = await request(`asset?hash=${asset}`);
  expect(response.headers.get("content-type")).toBe("font/woff2");
  expect(response.headers.get("cache-control")).toBe("private, no-cache");
  const etag = `"${asset}"`;
  expect(response.headers.get("etag")).toBe(etag);
  expect(await response.text()).toBe("wOF2");
  const conditional = { headers: { "if-none-match": `"unrelated", W/${etag}` } };
  expect(await request(`asset?hash=${asset}`, conditional)).toHaveProperty("status", 304);
  await db.update(typographyCatalog).set({ active: false }).where(eq(typographyCatalog.key, "open.regular"));
  try {
    expect(await request(`asset?hash=${asset}`, conditional)).toHaveProperty("status", 404);
  } finally {
    await db.update(typographyCatalog).set({ active: true }).where(eq(typographyCatalog.key, "open.regular"));
  }
});

it("renders only a covered and authorized reviewed substitute for the attributed edition", async () => {
  const root = await fixtureDirectory("reviewed-substitute");
  const key = "substitute.original";
  const path = join(root, "edition.json");
  const substitute = {
    role: "album-title", originalFontId: "closed.regular", originalFamily: "Fixture Original",
    substituteFontId: "open.regular", reason: "The reviewed face is licensed for delivery and fits the title.",
    reviewedOn: "2026-12-11",
  };
  const reference = { provider: "spotify", id: "substitute-original" } as const;
  try {
    await importManifest(path, {
      release: { ...release, key, artworkHash: null, references: [reference], reviewedSubstitutes: [substitute] },
      knowledge: [{ id: "reviewed-original", claim: {
        role: "album-title", fontId: "closed.regular", source: "https://foundry.example/reviewed-original",
        citedOn: "2026-12-11", retrievedOn: "2026-12-11", tier: "official", status: "reviewed",
        sourceType: "foundry-publication", customModification: false, letteringTreatment: "typeface",
        evidenceSummary: "The foundry attributes the original typeface.", permissionStatus: "reference-only",
        retentionPolicy: "claim-metadata-only", reviewMechanism: "human-source-review",
        reviewedOn: "2026-12-11", note: "Official attribution for this edition.",
      } }],
    });
    await db.update(typographyCatalog).set({ entry: sql`entry || '{"familyId":"fixture-original"}'::jsonb` })
      .where(eq(typographyCatalog.key, "closed.regular"));
    const related = { family: "Fixture Family", variant: "Medium", classification: "display", familyId: "fixture-original",
      weight: 500, italic: false, scripts: ["Latn"], languages: ["en"], coverage: [[32, 126]], axes: [] };
    await db.insert(typographyCatalog).values([
      { key: "related.medium", entry: related, catalogVersion: catalog, renderHash: asset, noticeHash: notice },
      { key: "related.italic", entry: { ...related, weight: 400, italic: true }, catalogVersion: catalog, renderHash: asset, noticeHash: notice },
      { key: "related.uncovered", entry: { ...related, weight: 400, coverage: [[65, 65]] },
        catalogVersion: catalog, renderHash: asset, noticeHash: notice },
    ]);
    expect((await repo.profile(reference))?.roles["album-title"]).toMatchObject({
      method: "same-family-variant", identification: { status: "verified", fontId: "closed.regular" },
      font: { id: "related.medium" }, sameFamilyOriginal: { family: "Fixture Family", variant: "Regular" },
    });
    await db.delete(typographyCatalog).where(inArray(typographyCatalog.key, ["related.medium", "related.italic", "related.uncovered"]));
    const selected = await repo.profile(reference);
    expect(selected?.roles["album-title"]).toMatchObject({
      method: "knowledge-based-substitute", identification: { status: "verified", fontId: "closed.regular" },
      font: { id: "open.regular", hash: asset }, substitute,
    });
    expect(selected?.roles["artist-name"]?.font).toBeUndefined();
    expect((await repo.profile({ provider: "youtube", id: "alternate" }))?.roles["album-title"]?.substitute).toBeUndefined();
    expect(await request("font?id=closed.regular")).toHaveProperty("status", 404);

    await db.update(typographyCatalog).set({ entry: sql`entry || '{"coverage":[[65,65]]}'::jsonb` })
      .where(eq(typographyCatalog.key, "open.regular"));
    expect((await repo.profile(reference))?.roles["album-title"]?.method).toBe("neutral-fallback");
    await db.update(typographyCatalog).set({ entry: sql`entry || '{"coverage":[[32,126]]}'::jsonb`, active: false })
      .where(eq(typographyCatalog.key, "open.regular"));
    const withdrawn = await repo.profile(reference);
    expect(withdrawn?.id).not.toBe(selected?.id);
    expect(withdrawn?.roles["album-title"]).toMatchObject({
      method: "neutral-fallback", identification: { status: "verified", fontId: "closed.regular" },
    });
    expect(await request(`asset?hash=${asset}`)).toHaveProperty("status", 404);

    await db.update(typographyCatalog).set({ active: true }).where(eq(typographyCatalog.key, "open.regular"));
    await db.update(typographyKnowledge).set({ active: false }).where(eq(typographyKnowledge.editionKey, key));
    const noAttribution = await repo.profile(reference);
    expect(noAttribution?.roles["album-title"]?.substitute).toBeUndefined();
    expect(noAttribution?.roles["album-title"]?.identification).toBeUndefined();
  } finally {
    await db.delete(typographyCatalog).where(inArray(typographyCatalog.key, ["related.medium", "related.italic", "related.uncovered"]));
    await db.update(typographyCatalog).set({ entry: sql`entry - 'familyId'` })
      .where(eq(typographyCatalog.key, "closed.regular"));
    await db.update(typographyCatalog).set({ entry: sql`entry || '{"coverage":[[32,126]]}'::jsonb`, active: true })
      .where(eq(typographyCatalog.key, "open.regular"));
    await db.delete(typographyEditions).where(eq(typographyEditions.key, key));
  }
});

it("serves only active font subsets and selects them for covered text", async () => {
  const compact = "2".repeat(64);
  await db.insert(typographyAssets).values({ hash: compact, contentType: "font/woff2", bytesBase64: "d09GMg==" });
  await db.update(typographyCatalog).set({
    entry: sql`entry || ${JSON.stringify({ subset: { sha256: compact, coverage: [[65, 65]] } })}::jsonb`,
  }).where(eq(typographyCatalog.key, "open.regular"));
  try {
    const body = await (await request("font?id=open.regular")).json();
    const { font } = z.object({ font: renderingFont }).parse(body);
    expect(preferredFontHash(font, "A")).toBe(compact);
    expect(preferredFontHash(font, "AB")).toBe(asset);
    expect(preferredFontHash(font, "A\ufe00")).toBe(asset);
    expect(await request(`asset?hash=${compact}`)).toHaveProperty("status", 200);
    await db.update(typographyCatalog).set({ active: false }).where(eq(typographyCatalog.key, "open.regular"));
    expect(await request(`asset?hash=${compact}`)).toHaveProperty("status", 404);
  } finally {
    await db.update(typographyCatalog).set({ active: true, entry: sql`entry - 'subset'` })
      .where(eq(typographyCatalog.key, "open.regular"));
  }
});

it("uses authorized lettering only in its exact edition role and keeps conflicting claims visible", async () => {
  const mark = "1".repeat(64);
  await db.insert(typographyAssets).values({ hash: mark, contentType: "image/png", bytesBase64: "iVBORw0KGgo=" });
  const letter = { id: "mark", hash: mark, role: "artist-name" as const, text: release.artist, classification: "wordmark" as const,
    source: "https://example.org/approved-mark", license: "Fixture grant", version: 1, transformation: "scale-proportionally" as const,
    width: 120, height: 40 };
  await db.insert(typographyLettering).values([
    { id: "approved-mark", editionKey: release.key, hash: mark, lettering: letter },
    { id: "wrong-text", editionKey: release.key, hash: mark, lettering: { ...letter, id: "incorrect", role: "album-title" } },
  ]);
  await db.insert(typographyKnowledge).values({ id: "another-claim", editionKey: release.key,
    claim: { role: "album-title", fontId: "open.regular", tier: "documented", citedOn: "2026-12-10",
      source: "https://example.org/another-designer", customModification: false, status: "reviewed",
      claimVersion: 1, note: "A different attribution." } });
  const [storedEdition] = await db.select({ release: typographyEditions.release }).from(typographyEditions)
    .where(eq(typographyEditions.key, release.key));
  const [storedMark] = await db.select({ lettering: typographyLettering.lettering }).from(typographyLettering)
    .where(eq(typographyLettering.id, "approved-mark"));
  const storedClaims = await db.select({ claim: typographyKnowledge.claim }).from(typographyKnowledge)
    .where(eq(typographyKnowledge.editionKey, release.key))
    .orderBy(sql`${typographyKnowledge.createdAt} desc`, typographyKnowledge.id);
  if (!storedEdition || !storedMark) throw new Error("Stored edition and lettering fixtures are required");
  const roles: AlbumTypographyProfile["roles"] = {};
  for (const role of typographyRoles) {
    if (role === "artist-name") roles[role] = { method: "authorized-lettering", lettering: storedMark.lettering, alternatives: [] };
    else if (role === "album-title") roles[role] = { method: "neutral-fallback",
      identification: { status: "conflicting", claims: storedClaims.map(({ claim }) => claim) }, alternatives: [] };
    else roles[role] = { method: "neutral-fallback", alternatives: [] };
  }
  const snapshot = { schemaVersion: 1, status: "resolved", edition: storedEdition.release, resolverVersion: "typography-1",
    catalogVersion: catalog, modelVersion: null, roles, direction: neutralDirection, recognition: null,
  } satisfies Omit<AlbumTypographyProfile, "id" | "resolvedAt">;
  const id = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  const resolvedAt = "2026-12-10T00:00:00.000Z";
  await db.insert(typographyProfiles).values({ id, editionKey: release.key, profile: { id, resolvedAt, ...snapshot } });
  const { profile } = profileBody.parse(await (await request("profile?provider=apple&id=a123")).json());
  expect(profile.id).toBe(id);
  expect(profile.resolvedAt).toBe(resolvedAt);
  expect(profile.roles["album-title"]?.identification?.status).toBe("conflicting");
  expect(profile.roles["album-title"]?.lettering).toBeUndefined();
  expect(profile.roles["artist-name"]?.lettering?.text).toBe(release.artist);
  expect(profile.roles["artist-name"]?.method).toBe("authorized-lettering");
  expect(profile.roles["track-title"]?.lettering).toBeUndefined();
  await db.delete(typographyKnowledge).where(eq(typographyKnowledge.id, "another-claim"));
});

it("deduplicates jobs, restricts unapproved art, and recovers an expired lease", async () => {
  const queueKey = "queue-recovery.unknown";
  const queueArt = "3".repeat(64);
  const queueRelease: ReleaseEdition = {
    key: queueKey, title: "Queue Recovery", artist: "Fixture Artist", edition: "Original", artworkHash: queueArt,
    references: [], evidence: "Unreviewed queue fixture.",
  };
  cleanupEdition(queueKey);
  await db.insert(typographyEditions).values({ key: queueKey, release: queueRelease,
    artworkGrant: { sha256: queueArt, source: "owned", analyze: true, retainDerived: true } });
  await enqueueTypography(db, catalog);
  await enqueueTypography(db, catalog);
  const jobs = await db.select().from(typographyJobs).where(inArray(typographyJobs.editionKey,
    [queueKey, "field-notes.alternate"]));
  expect(jobs).toHaveLength(2);
  expect(jobs.find(({ editionKey }) => editionKey === queueKey)).toMatchObject({
    status: "pending", roleScope: ["album-title", "artist-name"],
  });
  expect(jobs.find(({ editionKey }) => editionKey === "field-notes.alternate")).toMatchObject({
    status: "restricted", roleScope: ["album-title", "artist-name"],
  });
  await db.update(typographyJobs).set({ availableAt: sql`now() - interval '1 minute'` })
    .where(eq(typographyJobs.editionKey, queueKey));
  await claimTypography(db, catalog, "remote");
  const [local] = await jobsFor(queueKey);
  expect(local).toMatchObject({ status: "pending", attempts: 0, lease: null });
  const working = await claimTypography(db, catalog);
  if (!working) throw new Error("The queue fixture should be claimable");
  expect(working.editionKey).toBe(queueKey);
  expect(working.roleScope).toEqual(["album-title", "artist-name"]);
  expect(working.attempts).toBe(1);
  await db.update(typographyJobs).set({ availableAt: sql`now() - interval '1 second'` }).where(eq(typographyJobs.id, working.id));
  const recovered = await claimTypography(db, catalog);
  expect(recovered?.id).toBe(working?.id);
  expect(recovered?.lease).not.toBe(working?.lease);
  expect(recovered?.attempts).toBe(2);
  await db.update(typographyJobs).set({ attempts: 3, availableAt: new Date(0) }).where(eq(typographyJobs.id, working.id));
  await claimTypography(db, catalog, "remote");
  const [exhausted] = await db.select().from(typographyJobs).where(eq(typographyJobs.id, working.id));
  expect(exhausted).toMatchObject({ status: "processing", attempts: 3, lease: recovered?.lease });
  await claimTypography(db, catalog);
  const [failed] = await db.select().from(typographyJobs).where(eq(typographyJobs.id, working.id));
  expect(failed).toMatchObject({ status: "failed", attempts: 3, lease: null });
});

it("skips title OCR for reviewed editions and still queues unknown editions", async () => {
  const knownKey = "knowledge-first.known";
  const unknownKey = "knowledge-first.unknown";
  const { artworkHash, reference: known } = await fixtureEdition(knownKey, "Known Sleeve", "1", "Reviewed fixture edition.");
  const { reference: unknown } = await fixtureEdition(unknownKey, "Unknown Sleeve", "2", "Unreviewed fixture edition.");
  await reviewedFace("knowledge-first-reviewed-title", knownKey, "album-title", "closed.regular",
    "known-sleeve", "The source names the title typeface.");
  await completedJob(knownKey, artistResult(artworkHash, "fixture-recognition"));

  const knownProfile = await repo.profile(known);
  expect(knownProfile?.roles["album-title"]?.identification).toMatchObject({ status: "verified", fontId: "closed.regular" });
  expect(knownProfile?.roles["artist-name"]?.method).toBe("visual-match");
  expect((await jobsFor(knownKey)).map(({ status }) => status)).toEqual(["completed"]);

  await repo.profile(unknown);
  const unknownJobs = await jobsFor(unknownKey);
  expect(unknownJobs).toHaveLength(1);
  expect(unknownJobs[0]).toMatchObject({ status: "pending", roleScope: ["album-title", "artist-name"] });

  await db.update(typographyJobs).set({ status: "pending" }).where(eq(typographyJobs.editionKey, knownKey));
  await enqueueTypography(db, catalog);
  expect((await jobsFor(knownKey)).map(({ roleScope, status }) => [roleScope, status])).toEqual(expect.arrayContaining([
    [["album-title", "artist-name"], "stale"], [["artist-name"], "pending"],
  ]));
  expect((await jobsFor(unknownKey)).map(({ status }) => status)).toEqual(["pending"]);
});

it("uses a supported licensed substitute when visual recognition favors an unavailable face", async () => {
  const key = "visual-substitution.edition";
  const record: ReleaseEdition = { ...release, key, references: [{ provider: "apple", id: "visual-substitution" }] };
  cleanupEdition(key);
  await db.insert(typographyEditions).values({
    key, release: record, artworkGrant: { sha256: artwork, source: "owned", analyze: true, retainDerived: true },
  });
  await db.insert(typographyReferences).values({ key: "apple:visual-substitution", editionKey: key });
  const result = { model: typographyModelVersion, catalogVersion: catalog, artworkHash: artwork, regions: [{
    text: "FIELD NOTES", ocrConfidence: 0.99, bounds: [0.1, 0.1, 0.8, 0.2], orientation: 0,
    role: "album-title", classification: "typeface-like", scripts: ["Latn"], match: "closed.regular",
    candidates: [
      { fontId: "closed.regular", familyId: "closed", similarity: 0.93, retrievalRank: 1, axes: {} },
      { fontId: "open.regular", familyId: "open", similarity: 0.79, retrievalRank: 2, shape: 0.70, proportions: 0.91, axes: {} },
    ],
  }] };
  await completedJob(key, result);
  const profile = await repo.profile({ provider: "apple", id: "visual-substitution" });
  expect(profile?.roles["album-title"]).toMatchObject({
    method: "visual-substitute", font: { id: "open.regular" }, direction: { letterCase: "uppercase" },
  });
  expect(profile?.roles["album-title"]?.identification).toBeUndefined();

  const [region] = result.regions;
  const letteringOnly = { ...result, regions: [{ ...region, classification: "unresolved-lettering", match: null, candidates: [] }] };
  await db.execute(sql`update typography_jobs set result = ${JSON.stringify(letteringOnly)}::jsonb where edition_key = ${key}`);
  const styled = (await repo.profile({ provider: "apple", id: "visual-substitution" }))?.roles["album-title"];
  expect(styled).toMatchObject({ method: "procedural", observedLetterCase: "uppercase" });
  expect(styled?.font).toBeUndefined();
  expect(styled?.identification).toBeUndefined();

  const uncertain = { ...letteringOnly, regions: [{ ...letteringOnly.regions[0], ocrConfidence: 0.65 }] };
  await db.execute(sql`update typography_jobs set result = ${JSON.stringify(uncertain)}::jsonb where edition_key = ${key}`);
  const fallback = (await repo.profile({ provider: "apple", id: "visual-substitution" }))?.roles["album-title"];
  expect(fallback?.method).toBe("neutral-fallback");
  expect(fallback?.observedLetterCase).toBeUndefined();
});

it("recognizes an unresolved artist role when a reviewed title no longer needs OCR", async () => {
  const key = "role-scope.reviewed-title";
  const { artworkHash, profilePath } = await fixtureEdition(key, "Reviewed Title", "6", "Scoped OCR fixture.");
  await reviewedFace("role-scope-reviewed-title-claim", key, "album-title", "open.regular",
    "reviewed-title", "The source names the album-title typeface.");
  await db.execute(sql`insert into typography_jobs (id, edition_key, artwork_hash, catalog_version,
    model_version, status) select ${typographyJobId(catalog)}, e.key, e.release->>'artworkHash',
    ${catalog}, ${typographyModelVersion}, 'pending' from typography_editions e where e.key = ${key}`);

  const pendingResponse = await request(profilePath);
  expect(pendingResponse.headers.get("cache-control")).toBe("no-store");
  const pendingProfile = profileBody.parse(await pendingResponse.json()).profile;
  expect(pendingProfile).toMatchObject({ status: "resolved", recognitionPending: true });
  expect(pendingProfile?.roles["album-title"]?.method).toBe("verified-original");
  const pendingJobs = await jobsFor(key);
  expect(pendingJobs.map(({ roleScope, status }) => [roleScope, status])).toEqual(expect.arrayContaining([
    [["album-title", "artist-name"], "stale"], [["artist-name"], "pending"],
  ]));
  const job = pendingJobs.find(({ roleScope }) => roleScope.join() === "artist-name");
  if (!job) throw new Error("The artist-only job should have been queued");
  expect(job).toMatchObject({ status: "pending", roleScope: ["artist-name"] });
  await db.update(typographyJobs).set({ status: "completed", result: artistResult(artworkHash) })
    .where(eq(typographyJobs.id, job.id));

  const finishedResponse = await request(profilePath);
  expect(finishedResponse.headers.get("cache-control")).toBe("no-store");
  const profile = profileBody.parse(await finishedResponse.json()).profile;
  expect(profile?.roles["album-title"]?.identification).toMatchObject({ status: "verified", fontId: "open.regular" });
  expect(profile?.roles["artist-name"]?.method).toBe("visual-match");
  expect(profile?.recognition).toBeNull();
  expect(profile?.recognitionPending).toBeUndefined();
  expect((await jobsFor(key)).map(({ roleScope, status }) => [roleScope, status])).toEqual(expect.arrayContaining([
    [["album-title", "artist-name"], "stale"], [["artist-name"], "completed"],
  ]));
});

it("reactivates stale role work when reviewed knowledge is withdrawn", async () => {
  const key = "role-scope.withdrawn-artist-claim";
  const { reference } = await fixtureEdition(key, "Reviewed Title", "9", "Claim withdrawal fixture.");
  const review = (id: string, role: "album-title" | "artist-name") =>
    reviewedFace(id, key, role, "closed.regular", role, `The source identifies the ${role} typeface.`);
  await review("role-scope-withdrawn-title", "album-title");
  await repo.profile(reference);
  const [artistJob] = await jobsFor(key);
  if (!artistJob) throw new Error("Expected profile to enqueue the unresolved artist role");
  expect(artistJob).toMatchObject({ status: "pending", roleScope: ["artist-name"] });

  await review("role-scope-reviewed-artist", "artist-name");
  await repo.profile(reference);
  expect((await db.select().from(typographyJobs).where(eq(typographyJobs.id, artistJob.id)))[0]?.status)
    .toBe("stale");

  await db.delete(typographyKnowledge).where(eq(typographyKnowledge.id, "role-scope-reviewed-artist"));
  await repo.profile(reference);
  const [reactivated] = await jobsFor(key);
  expect(reactivated).toMatchObject({ id: artistJob.id, status: "pending", roleScope: ["artist-name"] });
});

const retryingImage = (status: number, seconds: number) =>
  vi.fn<typeof fetch>(async () => new Response(null, { status, headers: { "retry-after": String(seconds) } }));

function remoteCover(bytes: Buffer, id: string, title: string) {
  return {
    reference: { provider: "musicbrainz-release", id }, title, artist: "Fixture Artist", license: "CC0-1.0",
    url: "https://archive.org/download/fixture-album/cover.png", source: "https://archive.org/details/fixture-album",
    sha1: createHash("sha1").update(bytes).digest("hex"),
  } as const;
}

function stubWorker(path: string) {
  vi.stubEnv("TYPOGRAPHY_PYTHON", path);
  onTestFinished(() => { vi.unstubAllEnvs(); });
}

it("classifies a verified remote front cover once and never stores the image", async () => {
  const root = await fixtureDirectory("remote-worker");
  const worker = join(root, "fake-python");
  const bytes = Buffer.concat([await readFile("tests/browser/fixtures/typography-wordmark.png"), Buffer.from("remote-worker")]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const remote = remoteCover(bytes, "d4743d77-47b2-4c85-b294-f44977d6aa6d", "Remote Edition");
  const image = vi.fn<typeof fetch>(async () =>
    new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png" } }))
    .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "retry-after": "1" } }));
  await writeFile(worker, `#!/usr/bin/env node
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const grant = JSON.parse(readFileSync(process.argv[3], "utf8"));
const digest = createHash("sha256").update(readFileSync(join(dirname(process.argv[3]), grant.file))).digest("hex");
if (digest !== grant.sha256) process.exit(3);
process.stdout.write(JSON.stringify({ model: "${typographyModelVersion}", catalogVersion: "${catalog}",
  artworkHash: digest, regions: [] }));
`, { mode: 0o755 });
  const throttled = retryingImage(429, 60);
  await expect(repo.registerOpenArtwork(remote, AbortSignal.timeout(3_000), throttled)).rejects.toThrow("429");
  expect(throttled).toHaveBeenCalledTimes(1);
  const receipt = await repo.registerOpenArtwork(remote, AbortSignal.timeout(3_000), image);
  expect(receipt?.sha256).toBe(sha256);
  if (!receipt) throw new Error("Missing artwork receipt");
  const editionKey = `open-album-${receipt.reference.id}`;
  cleanupEdition(editionKey);
  expect(await repo.profile(remote.reference)).toBeNull();
  const dispatch = vi.fn(async (_jobId: string) => {});
  const [pending] = await Promise.all([
    repo.profile(receipt.reference, [], dispatch),
    repo.profile(receipt.reference, [], dispatch),
  ]);
  expect(pending).toMatchObject({ edition: { artworkHash: sha256 }, recognitionPending: true });
  expect(await repo.registerOpenArtwork(remote, AbortSignal.timeout(3_000), image)).toEqual(receipt);
  expect(image).toHaveBeenCalledTimes(2);
  const sameEdition = eq(typographyJobs.editionKey, editionKey);
  const queued = db.select().from(typographyJobs).where(sameEdition);
  const [job] = await queued;
  expect(await queued).toHaveLength(1);
  expect(dispatch).toHaveBeenCalledExactlyOnceWith(job?.id);
  const retryNow = () => db.update(typographyJobs).set({ availableAt: new Date(0) }).where(sameEdition);
  const retryAfterSeconds = 1_200;
  const offline = retryingImage(503, retryAfterSeconds);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await retryNow();
    const earliestRetry = Date.now() + retryAfterSeconds * 1_000;
    await consumeTypography(db, root, catalog, join(root, "missing-artwork-mount"), 1, offline);
    const [scheduled] = await queued;
    expect(scheduled?.availableAt.getTime()).toBeGreaterThanOrEqual(earliestRetry);
  }
  expect(await queued).toMatchObject([{ status: "retryable", attempts: 0 }]);
  expect(offline).toHaveBeenCalledTimes(3);
  await consumeTypography(db, root, catalog, join(root, "missing-artwork-mount"), 1, offline);
  expect(offline).toHaveBeenCalledTimes(3);
  await retryNow();
  stubWorker(worker);
  await consumeTypography(db, root, catalog, join(root, "missing-artwork-mount"), 1, image, "remote");
  expect(await queued).toMatchObject([{ status: "completed", attempts: 1 }]);
  expect(image).toHaveBeenCalledTimes(3);
  expect(await repo.profile(receipt.reference)).toMatchObject({
    modelVersion: typographyModelVersion, recognition: { artworkHash: sha256, regions: [] },
  });
  expect(await db.select().from(typographyAssets).where(eq(typographyAssets.hash, sha256))).toEqual([]);
});

it.each([
  { reason: "missing cover", replies: [() => new Response(null, { status: 404 })] },
  { reason: "different bytes", replies: [() => new Response("unexpected bytes", { headers: { "content-type": "image/png" } })] },
  { reason: "unexpected archive redirect", replies: [
    () => Response.redirect("https://ia123.us.archive.org/0/items/fixture-album/cover.png"),
    () => Response.redirect("https://example.org/cover.png"),
  ] },
])("keeps a remote rejection terminal across profile and scheduled requeue ($reason)", async ({ replies }) => {
  const cover = await readFile("tests/browser/fixtures/typography-wordmark.png");
  const artwork = remoteCover(cover, "4201eeb2-d1b2-4a99-8ff4-95cad3349170", "Remote Rejection");
  const receipt = await repo.registerOpenArtwork(artwork, AbortSignal.timeout(3_000), async () =>
    new Response(new Uint8Array(cover), { headers: { "content-type": "image/png" } }));
  if (!receipt) throw new Error("Missing artwork receipt");
  const editionKey = `open-album-${receipt.reference.id}`;
  const sameEdition = eq(typographyJobs.editionKey, editionKey);
  cleanupEdition(editionKey);
  expect(await repo.profile(receipt.reference)).toMatchObject({ recognitionPending: true });
  await db.update(typographyJobs).set({ availableAt: new Date(0) }).where(sameEdition);
  const rejected = vi.fn<typeof fetch>(async () => { throw new Error("Unexpected remote image request"); });
  for (const response of replies) rejected.mockImplementationOnce(async () => response());
  await consumeTypography(db, tmpdir(), catalog, tmpdir(), 1, rejected);
  const terminal = { status: "unsupported", attempts: 1, lease: null, result: null };
  const queued = db.select().from(typographyJobs).where(sameEdition);
  expect(await queued).toMatchObject([terminal]);
  expect((await repo.profile(receipt.reference))?.recognitionPending).toBeUndefined();
  expect(await queued).toMatchObject([terminal]);
  await enqueueTypography(db, catalog);
  expect(await queued).toMatchObject([terminal]);
  expect(rejected).toHaveBeenCalledTimes(replies.length);
  expect(rejected.mock.calls.every(([, init]) => init?.redirect === "manual")).toBe(true);
});

it("passes queued roles and discards OCR when its inputs, reviewed rendering, or grant change", async () => {
  const key = "role-scope.worker-artist";
  const root = await fixtureDirectory("role-worker");
  const artworkRoot = join(root, "artwork");
  const catalogRoot = join(root, "catalog");
  const bytes = Buffer.from("authorized worker fixture image bytes");
  const artworkHash = createHash("sha256").update(bytes).digest("hex");
  const worker = join(root, "fake-python");
  const started = join(root, "worker-started");
  const releaseWorker = join(root, "release-worker");
  let consuming: Promise<void> | undefined;
  const mark = "9".repeat(64);
  try {
    await mkdir(artworkRoot);
    await mkdir(catalogRoot);
    await writeFile(join(artworkRoot, "cover.bin"), bytes);
    await writeFile(join(catalogRoot, "registry.json"), JSON.stringify({ version: catalog }));
    await writeFile(worker, `#!/usr/bin/env node
const { readFileSync, writeFileSync } = require("node:fs");
writeFileSync(${JSON.stringify(started)}, "");
const args = process.argv.slice(3);
const scopeIndex = args.indexOf("--roles");
if (scopeIndex < 0 || args.slice(scopeIndex + 1).join(",") !== "artist-name") process.exit(7);
const grant = JSON.parse(readFileSync(args[0], "utf8"));
const registry = JSON.parse(readFileSync(args[1] + "/registry.json", "utf8"));
process.stdout.write(JSON.stringify({ model: "${typographyModelVersion}", catalogVersion: registry.version,
  artworkHash: grant.sha256, regions: [] }));
`, { mode: 0o755 });
    const release: ReleaseEdition = {
      key, title: "Role Scoped", artist: "Fixture Artist", edition: "Original", artworkHash,
      references: [], evidence: "Authorized worker fixture.",
    };
    await db.insert(typographyEditions).values({ key, release, artworkGrant: {
      source: "owned", analyze: true, retainDerived: true, sha256: artworkHash, file: "cover.bin",
      evidence: "Locally created worker fixture.", languages: "eng",
    } });
    await db.execute(sql`insert into typography_jobs (id, edition_key, artwork_hash, catalog_version,
      model_version, role_scope, status, available_at) select ${typographyJobId(catalog, ["artist-name"])}, e.key,
      e.release->>'artworkHash', ${catalog}, ${typographyModelVersion}, ARRAY['artist-name']::text[],
      'pending', now() - interval '1 minute'
      from typography_editions e where e.key = ${key}`);
    stubWorker(worker);

    await consumeTypography(db, catalogRoot, catalog, artworkRoot, 1);

    const [job] = await jobsFor(key);
    expect(job).toMatchObject({ status: "completed", roleScope: ["artist-name"], attempts: 1,
      result: { model: typographyModelVersion, catalogVersion: catalog, artworkHash, regions: [] },
    });

    await rm(started);
    const revisedRelease = { ...release, artist: "Revised Artist" };
    const reset = () => db.update(typographyJobs).set({ status: "pending", attempts: 0, availableAt: new Date(0), result: null })
      .where(eq(typographyJobs.editionKey, key));
    await reset();
    await db.update(typographyEditions).set({ release: revisedRelease }).where(eq(typographyEditions.key, key));
    await consumeTypography(db, catalogRoot, catalog, artworkRoot, 1);
    expect((await jobsFor(key))[0]).toMatchObject({ status: "stale", result: null, lease: null });
    await db.update(typographyEditions).set({ release }).where(eq(typographyEditions.key, key));

    const attributionId = "role-scope.worker-attribution";
    const reviewArtist = () => reviewedFace(attributionId, key, "artist-name", "open.regular",
      "worker-attribution", "The designer identifies the artist lettering.");
    const removeAttribution = () => db.delete(typographyKnowledge).where(eq(typographyKnowledge.id, attributionId));
    await reviewArtist();
    await reset();
    await consumeTypography(db, catalogRoot, catalog, artworkRoot, 1);
    expect((await jobsFor(key))[0]).toMatchObject({ status: "stale", result: null, lease: null });
    await expect(readFile(started)).rejects.toMatchObject({ code: "ENOENT" });
    await removeAttribution();

    const letteringId = "role-scope.worker-mark";
    await db.insert(typographyAssets).values({ hash: mark, contentType: "image/png", bytesBase64: "iVBORw0KGgo=" });
    const approveArtistMark = () => db.insert(typographyLettering).values({
      id: letteringId, editionKey: key, hash: mark,
      lettering: { id: "artist-mark", hash: mark, role: "artist-name", text: release.artist,
        classification: "wordmark", source: "https://example.org/worker-mark", license: "Fixture grant",
        version: 1, transformation: "scale-proportionally", width: 120, height: 40 },
    });
    const removeMark = () => db.delete(typographyLettering).where(eq(typographyLettering.id, letteringId));
    await approveArtistMark();
    await reset();
    await consumeTypography(db, catalogRoot, catalog, artworkRoot, 1);
    expect((await jobsFor(key))[0]).toMatchObject({ status: "stale", result: null, lease: null });
    await expect(readFile(started)).rejects.toMatchObject({ code: "ENOENT" });
    await enqueueTypography(db, catalog);
    const scheduled = await jobsFor(key);
    const unresolvedAlbum = scheduled.find(({ status }) => status === "pending");
    expect(unresolvedAlbum).toMatchObject({ roleScope: ["album-title"] });
    expect(scheduled.filter(({ status }) => status === "pending")).toHaveLength(1);
    if (!unresolvedAlbum) throw new Error("Expected the unresolved album title to be scheduled");
    await db.delete(typographyJobs).where(eq(typographyJobs.id, unresolvedAlbum.id));
    await removeMark();

    await writeFile(worker, `#!/usr/bin/env node
const { existsSync, writeFileSync } = require("node:fs");
writeFileSync(${JSON.stringify(started)}, "");
const latch = setInterval(() => {
  if (!existsSync(${JSON.stringify(releaseWorker)})) return;
  clearInterval(latch);
  process.stdout.write(${JSON.stringify(JSON.stringify({
    model: typographyModelVersion, catalogVersion: catalog, artworkHash, regions: [],
  }))});
}, 15);
`, { mode: 0o755 });
    for (const [change, status] of [
      [() => db.update(typographyEditions).set({ release: revisedRelease }).where(eq(typographyEditions.key, key)), "stale"],
      [reviewArtist, "stale"],
      [approveArtistMark, "stale"],
      [() => db.update(typographyEditions).set({ artworkGrant: null }).where(eq(typographyEditions.key, key)), "restricted"],
    ] as const) {
      await reset();
      consuming = consumeTypography(db, catalogRoot, catalog, artworkRoot, 1);
      await vi.waitFor(() => readFile(started), { timeout: 3_000 });
      await change();
      await writeFile(releaseWorker, "");
      await consuming;
      const [updated] = await jobsFor(key);
      expect(updated).toMatchObject({ status, result: null, lease: null });
      await db.update(typographyEditions).set({ release }).where(eq(typographyEditions.key, key));
      await removeAttribution();
      await removeMark();
      await rm(started);
      await rm(releaseWorker);
    }
  } finally {
    if (consuming) {
      await writeFile(releaseWorker, "");
      await consuming;
    }
    await db.delete(typographyEditions).where(eq(typographyEditions.key, key));
    await db.delete(typographyAssets).where(eq(typographyAssets.hash, mark));
  }
});

it("merges scoped results and supersedes a cached inference without losing its evidence", async () => {
  const key = "role-scope.partial-results";
  const { scopedRelease, artworkHash, profilePath, reference } =
    await fixtureEdition(key, "Partial Results", "7", "Partial role fixture.");
  cleanupFonts(["fixture-reviewed-title.regular"]);
  for (const [role, text] of [["album-title", scopedRelease.title], ["artist-name", scopedRelease.artist]] as const) {
    const result = {
      model: typographyModelVersion, catalogVersion: catalog, artworkHash, regions: [{
        text, ocrConfidence: 0.7, bounds: [0.1, 0.3, 0.8, 0.42], orientation: 0, role,
        classification: "typeface-like", scripts: ["Latn"], match: null,
        candidates: [{ fontId: "open.regular", familyId: "open.regular", similarity: 0.7,
          retrievalRank: 1, axes: { wght: 300 } }],
      }, {
        text, ocrConfidence: 0.99, bounds: [0.1, 0.1, 0.8, 0.12], orientation: 0, role,
        classification: "typeface-like", scripts: ["Latn"], match: "open.regular",
        candidates: [{ fontId: "open.regular", familyId: "open.regular", similarity: 0.99,
          retrievalRank: 1, axes: { wght: 650 } }],
      }],
    };
    await db.execute(sql`insert into typography_jobs (id, edition_key, artwork_hash, catalog_version,
      model_version, role_scope, status, result) select ${typographyJobId(catalog, [role])}, e.key,
      e.release->>'artworkHash', ${catalog}, ${typographyModelVersion}, ARRAY[${role}]::text[],
      'completed', ${JSON.stringify(result)}::jsonb from typography_editions e where e.key = ${key}`);
  }

  const profile = await readProfile(profilePath);
  expect(profile?.roles["album-title"]).toMatchObject({ method: "visual-match", axes: { wght: 650 } });
  expect(profile?.roles["artist-name"]).toMatchObject({ method: "visual-match", axes: { wght: 650 } });
  expect((await jobsFor(key)).map(({ roleScope }) => roleScope)).toEqual([["album-title"], ["artist-name"]]);
  const licensed = await fixtureFont();
  // 41a91212: a missing glyph disqualifies only the roles that need it.
  const labels = { "album-title": scopedRelease.title, "artist-name": scopedRelease.artist };
  const missing = new Set(scopedRelease.title + scopedRelease.artist);
  try {
    for (const char of [...missing, undefined]) {
      const code = char?.charCodeAt(0);
      const coverage = code === undefined ? [[65, 90]] : [[0, code - 1], [code + 1, 126]];
      await db.update(typographyCatalog).set({ entry: { ...licensed.entry, coverage } })
        .where(eq(typographyCatalog.key, licensed.key));
      const { roles } = await readProfile(profilePath);
      for (const role of ["album-title", "artist-name"] as const) {
        if (char === undefined || labels[role].includes(char)) {
          expect(roles[role]).toMatchObject({ method: "neutral-fallback", alternatives: [] });
          expect(roles[role]?.font).toBeUndefined();
        } else {
          expect(roles[role]).toMatchObject({ method: "visual-match", font: { id: licensed.key } });
        }
      }
    }
  } finally {
    await db.update(typographyCatalog).set({ entry: licensed.entry }).where(eq(typographyCatalog.key, licensed.key));
  }
  const reviewedFontId = "fixture-reviewed-title.regular";
  await db.insert(typographyCatalog).values({ ...licensed, key: reviewedFontId,
    entry: { ...licensed.entry, family: "Reviewed Fixture" } });
  await reviewedFace("fixture-reviewed-title", key, "album-title", reviewedFontId,
    "fixture-reviewed-title", "Primary attribution for the exact edition.");
  const upgraded = await readProfile(profilePath);
  expect(upgraded.id).not.toBe(profile.id);
  expect(upgraded.roles["album-title"]).toMatchObject({
    method: "verified-original", font: { id: reviewedFontId },
    identification: { status: "verified", fontId: reviewedFontId },
  });
  expect(upgraded.roles["artist-name"]?.method).toBe("visual-match");
  const fetcher = vi.fn<typeof fetch>();
  const strict = await repo.profile(reference, [], undefined, {
    key: "fixture", fetcher, waitUntil: () => {},
  });
  expect(strict?.roles["album-title"]).toMatchObject({ method: "verified-original", font: { id: reviewedFontId } });
  expect(strict?.roles["artist-name"]?.method).toBe("neutral-fallback");
  expect(fetcher).not.toHaveBeenCalled();
  const [historical] = await db.select().from(typographyProfiles).where(eq(typographyProfiles.id, profile.id));
  expect(historical?.profile.roles["album-title"]).toMatchObject({ method: "visual-match", font: { id: "open.regular" } });
  const jobs = await jobsFor(key);
  expect(jobs).toHaveLength(2);
  expect(jobs.find(({ roleScope }) => roleScope.includes("album-title"))).toMatchObject({
    status: "completed", result: { regions: [expect.objectContaining({ match: null }), expect.objectContaining({ match: "open.regular" })] },
  });
});

it("purges OCR jobs and derived profile snapshots when artwork permission is withdrawn", async () => {
  const root = await fixtureDirectory("grant-withdrawal");
  const key = "role-scope.withdrawn-artwork";
  const { reference, artworkHash, scopedRelease, grant, profilePath } =
    await fixtureEdition(key, "Withdrawn Artwork", "8", "Permission fixture.", true);
  const result = { model: typographyModelVersion, catalogVersion: catalog, artworkHash, regions: [] };
  await completedJob(key, result);
  const response = await request(profilePath);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { profile: original } = profileBody.parse(await response.json());
  expect(original?.recognition).toEqual(result);
  if (!original) throw new Error("Expected a persisted recognition profile");

  const expectPurged = async () => {
    expect(await db.select().from(typographyProfiles).where(eq(typographyProfiles.id, original.id))).toEqual([]);
  };
  const restore = async (release?: ReleaseEdition) => {
    await db.update(typographyEditions).set({ ...(release && { release }), artworkGrant: grant }).where(eq(typographyEditions.key, key));
    await db.update(typographyJobs).set({ status: "completed", result }).where(eq(typographyJobs.editionKey, key));
  };

  await db.update(typographyEditions).set({ artworkGrant: null }).where(eq(typographyEditions.key, key));
  await enqueueTypography(db, catalog);
  const [scheduledJob] = await jobsFor(key);
  expect(scheduledJob).toMatchObject({ status: "restricted", result: null });
  await expectPurged();

  await restore();
  expect((await repo.profile(reference))?.id).toBe(original.id);

  await db.update(typographyEditions).set({
    release: { ...scopedRelease, artworkHash: null }, artworkGrant: null,
  }).where(eq(typographyEditions.key, key));
  const withoutArtwork = await repo.profile(reference);
  expect(withoutArtwork?.recognition).toBeNull();
  expect(withoutArtwork?.roles["artist-name"]?.method).toBe("neutral-fallback");
  const [jobWithoutArtwork] = await jobsFor(key);
  expect(jobWithoutArtwork).toMatchObject({ status: "restricted", result: null, lease: null });
  const remaining = await db.select().from(typographyProfiles).where(eq(typographyProfiles.editionKey, key));
  expect(remaining.map(({ id }) => id)).toEqual([withoutArtwork?.id]);

  await restore(scopedRelease);
  expect((await repo.profile(reference))?.id).toBe(original.id);
  const withdrawalManifest = join(root, "edition.json");
  await importManifest(withdrawalManifest, { release: scopedRelease });
  await expectPurged();
  const [withdrawn] = await jobsFor(key);
  expect(withdrawn).toMatchObject({ status: "restricted", result: null, lease: null });

  await restore();
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const pauseBeforeSnapshot = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(async (algorithm, data) => {
    await importRelease(db, withdrawalManifest);
    return digest(algorithm, data);
  });
  try {
    expect((await repo.profile(reference))?.recognition ?? null).toBeNull();
    await expectPurged();
  } finally {
    pauseBeforeSnapshot.mockRestore();
  }

  for (const cached of [true, false]) {
    await restore();
    if (cached) expect((await repo.profile(reference))?.recognition).toEqual(result);
    else await db.delete(typographyProfiles).where(eq(typographyProfiles.id, original.id));
    const withdrawPublication = vi.spyOn(crypto.subtle, "digest").mockImplementationOnce(async (algorithm, data) => {
      await db.update(typographyEditions).set({ artworkGrant: { ...grant, publishEvidence: false } })
        .where(eq(typographyEditions.key, key));
      return digest(algorithm, data);
    });
    try {
      expect((await repo.profile(reference))?.recognition ?? null).toBeNull();
    } finally {
      withdrawPublication.mockRestore();
    }
    expect(await repo.profile(reference)).toMatchObject({ modelVersion: typographyModelVersion, recognition: null });
    if (!cached) await expectPurged();
    const [retained] = await jobsFor(key);
    expect(retained).toMatchObject({ status: "completed", result });
  }
});

it("persists personal overrides and reset without exposing writes to other accounts", async () => {
  const fetchOverride = (owner: string) => request(`override?release=${release.key}&role=album-title`, {
    headers: { authorization: `Bearer ${owner}` },
  });
  const choice = { fontId: "open.regular", material: "ink", tracking: .02, texture: .4 };
  expect(await request("override", payload("user_alice", { fontId: "closed.regular" }))).toHaveProperty("status", 400);
  expect(await request("override", { ...payload("user_alice", choice), headers: {} })).toHaveProperty("status", 401);
  expect(await (await request("override", payload("user_alice", choice))).json()).toEqual({ version: 1, value: choice });
  expect(await (await request("override", payload("user_alice", choice))).json()).toEqual({ version: 1, value: choice });
  expect(await (await fetchOverride("user_bob")).json()).toEqual({ version: 0, value: null });
  expect(await (await request("override", payload("user_alice", null))).json()).toEqual({ version: 2, value: null });
  expect(await (await fetchOverride("user_alice")).json()).toEqual({ version: 2, value: null });
});

it("reads the latest scoped and existing edition overrides for the signed-in account", async () => {
  const owner = "user_scopedA";
  const other = "user_scopedB";
  const keyFor = (key: string) => createHash("sha256").update(key).digest("hex");
  const scope = keyFor("scope");
  const reset = keyFor("reset");
  const missing = keyFor("missing");
  const save = (user: string, release: string, value: unknown, role = "album-title") => request("override", {
    ...payload(user, value),
    body: JSON.stringify({ release, role, value }),
  });
  const fetchBatch = (releases: string[], user?: string) => {
    const query = new URLSearchParams({ role: "album-title" });
    for (const release of releases) query.append("release", release);
    return request(`override?${query}`, user ? { headers: { authorization: `Bearer ${user}` } } : {});
  };
  const keys = [scope, release.key, missing, reset];
  const choice = { fontId: "open.regular", tracking: .02 };
  expect(await save(owner, release.key, choice)).toHaveProperty("status", 200);
  expect(await save(owner, scope, { tracking: .03 })).toHaveProperty("status", 200);
  expect(await save(owner, scope, choice)).toHaveProperty("status", 200);
  expect(await save(owner, reset, choice)).toHaveProperty("status", 200);
  expect(await save(owner, reset, null)).toHaveProperty("status", 200);
  expect(await save(owner, missing, choice, "artist-name")).toHaveProperty("status", 200);
  expect(await save(other, scope, { tracking: .04 })).toHaveProperty("status", 200);

  expect(await fetchBatch(keys)).toHaveProperty("status", 401);
  const response = await fetchBatch(keys, owner);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ overrides: [
    { release: scope, version: 2, value: choice },
    { release: release.key, version: 1, value: choice },
    { release: missing, version: 0, value: null },
    { release: reset, version: 2, value: null },
  ] });
  expect(await (await fetchBatch([scope, release.key], other)).json()).toEqual({ overrides: [
    { release: scope, version: 1, value: { tracking: .04 } },
    { release: release.key, version: 0, value: null },
  ] });
  for (const invalid of [[], [scope, scope], [scope, "invalid release"], [...keys, "extra"]]) {
    expect(await fetchBatch(invalid, owner)).toHaveProperty("status", 400);
  }
});

it("keeps factual reports separate from reviewed knowledge", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    expect((await request("feedback", {
      method: "POST", headers: { authorization: "Bearer user_alice", "content-type": "application/json" },
      body: JSON.stringify({ release: release.key, role: "album-title", kind: "factual-correction", text: "Designer confirmed a different typeface.", evidence: "https://foundry.example/correction" }),
    })).status).toBe(201);
    const corrections = await listTypographyCorrections(db, release.key, 25);
    expect(corrections).toHaveLength(1);
    expect(corrections[0]?.report).toMatchObject({
      kind: "factual-correction", role: "album-title", evidence: "https://foundry.example/correction",
    });
    expect(corrections[0]).not.toHaveProperty("owner");
    await expect(listTypographyCorrections(db, "unrelated.release", 25)).resolves.toEqual([]);
    const profile = await readProfile("profile?provider=apple&id=a123");
    expect(profile.roles["album-title"]?.identification?.fontId).toBe("closed.regular");
  } finally { warn.mockRestore(); }
});

it("enforces a rolling hourly feedback quota per account", async () => {
  const submit = (owner: string) => request("feedback", {
    method: "POST", headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
    body: JSON.stringify({ release: release.key, role: "album-title", kind: "rendering-quality", text: "Title spacing is uneven." }),
  });
  const account = "user_feedbackquota";
  const responses = await Promise.all(Array.from({ length: 12 }, () => submit(account)));
  expect(responses.map(({ status }) => status).sort()).toEqual([...Array<number>(10).fill(201), 429, 429]);
  expect((await submit("user_feedbackother")).status).toBe(201);
  const [first] = await db.select({ id: typographyFeedback.id }).from(typographyFeedback)
    .where(eq(typographyFeedback.owner, account)).orderBy(typographyFeedback.createdAt).limit(1);
  if (!first) throw new Error("Feedback was not saved");
  await db.update(typographyFeedback).set({ createdAt: sql`now() - interval '61 minutes'` })
    .where(eq(typographyFeedback.id, first.id));
  expect((await submit(account)).status).toBe(201);
  expect((await submit(account)).status).toBe(429);
});
