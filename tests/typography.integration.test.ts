import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { z } from "zod";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { claimTypography, enqueueTypography, importRelease } from "../scripts/typography";
import { handleApi, type ApiServices } from "../server/api";
import { createRepository } from "../server/db/repository";
import {
  typographyAssets, typographyCatalog, typographyEditions, typographyJobs, typographyKnowledge, typographyLettering, typographyProfiles, typographyReferences,
} from "../server/db/schema";
import { typographyRepository } from "../server/db/typography";
import { typographyJobId, typographyModelVersion } from "../server/db/typography-job";
import type { Env } from "../server/env";
import { userId } from "../shared/contracts";
import { type AlbumTypographyProfile, type KnowledgeClaim, type ReleaseEdition, neutralDirection, preferredFontHash, profileResponse, renderingFont, typographyRoles } from "../shared/typography";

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

it("accepts canonical release identifiers at the profile API without guessing an edition", async () => {
  const reference = "0e1a7c1b-d13b-4f31-b2b2-bd3b7ba27c30";
  const response = await request(`profile?provider=musicbrainz-release&id=${reference}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ profile: null });
  expect((await request(`profile?provider=musicbrainz-release&id=${reference.toUpperCase()}`)).status).toBe(200);
  expect((await request("profile?provider=musicbrainz-release&id=not-an-mbid")).status).toBe(400);
  expect((await request("profile?provider=barcode&id=4006381333932")).status).toBe(400);
});

it("keeps an official typeface attribution verified when the artwork treatment is modified", async () => {
  const claim = {
    role: "album-title", fontId: "closed.regular", source: "https://foundry.example/case-study",
    citedOn: "2026-12-11", tier: "official", status: "reviewed", customModification: true,
    claimVersion: 1, note: "The designer confirms the typeface and describes a low-resolution treatment.",
  } satisfies KnowledgeClaim;
  await db.insert(typographyKnowledge).values({ id: "modified-typeface-fixture", editionKey: release.key, claim });
  try {
    const profile = await repo.profile({ provider: "spotify", id: "s123" });
    expect(profile?.roles["album-title"]?.identification).toMatchObject({ status: "verified", fontId: "closed.regular" });
    expect(profile?.roles["album-title"]?.method).toBe("neutral-fallback");
  } finally {
    await db.delete(typographyKnowledge).where(eq(typographyKnowledge.id, "modified-typeface-fixture"));
  }
});

it("abstains when reviewed sources disagree on the typeface variant", async () => {
  const claim = (variant: string): KnowledgeClaim => ({
    role: "album-title", fontId: "closed.regular", variant,
    source: `https://foundry.example/${variant.toLowerCase()}`, citedOn: "2026-12-11",
    tier: "documented", status: "reviewed", customModification: false, claimVersion: 1,
    note: `The source identifies the ${variant} variant.`,
  });
  await db.insert(typographyKnowledge).values([
    { id: "variant-conflict-regular", editionKey: release.key, claim: claim("Regular") },
    { id: "variant-conflict-bold", editionKey: release.key, claim: claim("Bold") },
  ]);
  try {
    const profile = await repo.profile({ provider: "spotify", id: "s123" });
    expect(profile?.roles["album-title"]?.identification?.status).toBe("conflicting");
  } finally {
    await db.delete(typographyKnowledge).where(inArray(typographyKnowledge.id,
      ["variant-conflict-regular", "variant-conflict-bold"]));
  }
});

it("persists provenance-rich claim revisions without overwriting reviewed history", async () => {
  const root = await mkdtemp(join(tmpdir(), "chromo-claim-history-"));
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

  try {
    await writeFile(path, JSON.stringify(manifest("The foundry names this family for the album title.")));
    await importRelease(db, path);
    const first = await db.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, revisionRelease.key));
    expect(first).toHaveLength(1);
    const firstClaim = first[0];
    if (!firstClaim) throw new Error("First reviewed claim was not imported");
    expect(firstClaim.claim.claimVersion).toBe(1);
    expect(firstClaim.active).toBe(true);

    await importRelease(db, path);
    const repeated = await db.select().from(typographyKnowledge).where(eq(typographyKnowledge.editionKey, revisionRelease.key));
    expect(repeated).toHaveLength(1);

    await writeFile(path, JSON.stringify(manifest("The foundry confirms the family and its modified cover treatment.")));
    await importRelease(db, path);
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
    const latestEvidence = profile?.roles["album-title"]?.identification?.claims[0]?.evidenceSummary;
    expect(latestEvidence)
      .toBe("The foundry confirms the family and its modified cover treatment.");
    expect(profile?.roles["album-title"]?.method).toBe("neutral-fallback");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
  expect(statements).toHaveLength(2);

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
  const body = await (await request("profile?provider=apple&id=a123")).json();
  const title = profileBody.parse(body).profile.roles["album-title"];
  expect(title?.identification?.status).toBe("verified");
  expect(title?.identification?.fontId).toBe("closed.regular");
  expect(title?.font).toBeUndefined();
  expect(title?.method).toBe("neutral-fallback");
  expect(await request("font?id=closed.regular")).toHaveProperty("status", 404);
  expect(await request(`asset?hash=${withheld}`)).toHaveProperty("status", 404);
  const response = await request(`asset?hash=${asset}`);
  expect(response.headers.get("content-type")).toBe("font/woff2");
  expect(await response.text()).toBe("wOF2");
  await db.update(typographyCatalog).set({ active: false }).where(eq(typographyCatalog.key, "open.regular"));
  expect(await request(`asset?hash=${asset}`)).toHaveProperty("status", 404);
  await db.update(typographyCatalog).set({ active: true }).where(eq(typographyCatalog.key, "open.regular"));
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
  try {
    await db.insert(typographyEditions).values({ key: queueKey, release: queueRelease,
      artworkGrant: { sha256: queueArt, source: "owned", analyze: true, retainDerived: true } });
    await enqueueTypography(db, catalog);
    await enqueueTypography(db, catalog);
    const jobs = await db.select().from(typographyJobs).where(inArray(typographyJobs.editionKey,
      [queueKey, "field-notes.alternate"]));
    expect(jobs.map(({ status }) => status).sort()).toEqual(["pending", "restricted"]);
    const [one, two] = await Promise.all([claimTypography(db, catalog), claimTypography(db, catalog)]);
    const working = one ?? two;
    expect([one, two].filter(Boolean)).toHaveLength(1);
    if (!working) throw new Error("The queue fixture should be claimable");
    expect(working.editionKey).toBe(queueKey);
    expect(working.attempts).toBe(1);
    await db.update(typographyJobs).set({ availableAt: sql`now() - interval '1 second'` }).where(eq(typographyJobs.id, working.id));
    const recovered = await claimTypography(db, catalog);
    expect(recovered?.id).toBe(working?.id);
    expect(recovered?.lease).not.toBe(working?.lease);
    expect(recovered?.attempts).toBe(2);
  } finally {
    await db.delete(typographyEditions).where(eq(typographyEditions.key, queueKey));
  }
});

it("skips title OCR for reviewed editions and still queues unknown editions", async () => {
  const knownKey = "knowledge-first.known";
  const unknownKey = "knowledge-first.unknown";
  const knownArt = "1".repeat(64);
  const unknownArt = "2".repeat(64);
  const [knownEdition, unknownEdition]: [ReleaseEdition, ReleaseEdition] = [
    { key: knownKey, title: "Known Sleeve", artist: "Fixture Artist", edition: "Original", artworkHash: knownArt,
      references: [{ provider: "spotify", id: "knowledge-first-known" }], evidence: "Reviewed fixture edition." },
    { key: unknownKey, title: "Unknown Sleeve", artist: "Fixture Artist", edition: "Original", artworkHash: unknownArt,
      references: [{ provider: "spotify", id: "knowledge-first-unknown" }], evidence: "Unreviewed fixture edition." },
  ];
  const grantFor = (sha256: string) => ({ sha256, source: "owned", analyze: true, retainDerived: true });
  try {
    await db.insert(typographyEditions).values([
      { key: knownKey, release: knownEdition, artworkGrant: grantFor(knownArt) },
      { key: unknownKey, release: unknownEdition, artworkGrant: grantFor(unknownArt) },
    ]);
    await db.insert(typographyReferences).values([
      { key: "spotify:knowledge-first-known", editionKey: knownKey },
      { key: "spotify:knowledge-first-unknown", editionKey: unknownKey },
    ]);
    await db.insert(typographyKnowledge).values({ id: "knowledge-first-reviewed-title", editionKey: knownKey, claim: {
      role: "album-title", fontId: "closed.regular", source: "https://foundry.example/known-sleeve",
      citedOn: "2026-12-11", tier: "official", status: "reviewed", customModification: false,
      letteringTreatment: "typeface", claimVersion: 1, note: "The source names the title typeface.",
    } });
    const existingRecognition = { model: "fixture-recognition", catalogVersion: catalog, artworkHash: knownArt, regions: [{
      text: "Fixture Artist", ocrConfidence: 0.99, bounds: [0.1, 0.1, 0.8, 0.12], orientation: 0,
      role: "artist-name", classification: "typeface-like", scripts: ["Latn"], match: "open.regular",
      candidates: [{ fontId: "open.regular", familyId: "open.regular", similarity: 0.99, retrievalRank: 1, axes: {} }],
    }] };
    await db.execute(sql`insert into typography_jobs (id, edition_key, artwork_hash, catalog_version, model_version, status, result)
      select ${typographyJobId(catalog)}, e.key, e.release->>'artworkHash', ${catalog}, ${typographyModelVersion},
        'completed', ${JSON.stringify(existingRecognition)}::jsonb
      from typography_editions e where e.key = ${knownKey}`);

    const knownProfile = await repo.profile({ provider: "spotify", id: "knowledge-first-known" });
    expect(knownProfile?.roles["album-title"]?.identification).toMatchObject({ status: "verified", fontId: "closed.regular" });
    expect(knownProfile?.roles["artist-name"]?.method).toBe("visual-match");
    expect((await db.select().from(typographyJobs).where(eq(typographyJobs.editionKey, knownKey)))
      .map(({ status }) => status)).toEqual(["completed"]);

    await repo.profile({ provider: "spotify", id: "knowledge-first-unknown" });
    expect((await db.select().from(typographyJobs).where(eq(typographyJobs.editionKey, unknownKey)))
      .map(({ status }) => status)).toEqual(["pending"]);

    await db.update(typographyJobs).set({ status: "pending" }).where(eq(typographyJobs.editionKey, knownKey));
    await enqueueTypography(db, catalog);
    expect((await db.select().from(typographyJobs).where(eq(typographyJobs.editionKey, knownKey)))
      .map(({ status }) => status)).toEqual(["stale"]);
    expect((await db.select().from(typographyJobs).where(eq(typographyJobs.editionKey, unknownKey)))
      .map(({ status }) => status)).toEqual(["pending"]);
  } finally {
    await db.delete(typographyEditions).where(inArray(typographyEditions.key, [knownKey, unknownKey]));
  }
});

it("persists personal overrides and reset without exposing writes to other accounts", async () => {
  const fetchOverride = (owner: string) => request(`override?release=${release.key}&role=album-title`, {
    headers: { authorization: `Bearer ${owner}` },
  });
  const choice = { fontId: "open.regular", material: "ink" };
  expect(await request("override", payload("user_alice", { fontId: "closed.regular" }))).toHaveProperty("status", 400);
  expect(await request("override", { ...payload("user_alice", choice), headers: {} })).toHaveProperty("status", 401);
  expect(await (await request("override", payload("user_alice", choice))).json()).toEqual({ version: 1, value: choice });
  expect(await (await fetchOverride("user_bob")).json()).toEqual({ version: 0, value: null });
  expect(await (await request("override", payload("user_alice", null))).json()).toEqual({ version: 2, value: null });
  expect(await (await fetchOverride("user_alice")).json()).toEqual({ version: 2, value: null });
});

it("keeps factual reports separate from reviewed knowledge", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const response = await request("feedback", {
      method: "POST", headers: { authorization: "Bearer user_alice", "content-type": "application/json" },
      body: JSON.stringify({ release: release.key, role: "album-title", kind: "factual-correction", text: "Designer confirmed a different typeface." }),
    });
    expect(response.status).toBe(201);
    const profile = profileBody.parse(await (await request("profile?provider=apple&id=a123")).json()).profile;
    expect(profile.roles["album-title"]?.identification?.fontId).toBe("closed.regular");
  } finally { warn.mockRestore(); }
});
