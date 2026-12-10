import { createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { z } from "zod";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { claimTypography, enqueueTypography } from "../scripts/typography";
import { handleApi, type ApiServices } from "../server/api";
import { createRepository } from "../server/db/repository";
import {
  typographyAssets, typographyCatalog, typographyEditions, typographyJobs, typographyKnowledge, typographyLettering, typographyProfiles, typographyReferences,
} from "../server/db/schema";
import { typographyRepository } from "../server/db/typography";
import type { Env } from "../server/env";
import { userId } from "../shared/contracts";
import { type AlbumTypographyProfile, type ReleaseEdition, neutralDirection, preferredFontHash, profileResponse, renderingFont, typographyRoles } from "../shared/typography";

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
      citedOn: "2026-12-10", tier: "official", status: "reviewed", customModification: false, note: "Designer credits the face." },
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
      source: "https://example.org/another-designer", customModification: false, status: "reviewed", note: "A different attribution." } });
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
  await enqueueTypography(db, catalog);
  await enqueueTypography(db, catalog);
  expect((await db.select().from(typographyJobs)).map(({ status }) => status).sort()).toEqual(["pending", "restricted"]);
  const [one, two] = await Promise.all([claimTypography(db, catalog), claimTypography(db, catalog)]);
  const working = one ?? two;
  expect([one, two].filter(Boolean)).toHaveLength(1);
  expect(working?.attempts).toBe(1);
  await db.update(typographyJobs).set({ availableAt: sql`now() - interval '1 second'` }).where(eq(typographyJobs.status, "processing"));
  const recovered = await claimTypography(db, catalog);
  expect(recovered?.id).toBe(working?.id);
  expect(recovered?.lease).not.toBe(working?.lease);
  expect(recovered?.attempts).toBe(2);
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
