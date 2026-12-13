import { generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import migrationJournal from "../drizzle/meta/_journal.json";
import { verifyMigrationTarget } from "../scripts/neon-migration-target";
import { handleApi, type ApiServices } from "../server/api";
import { authenticate } from "../server/auth";
import { createRepository } from "../server/db/repository";
import { typographyRepository } from "../server/db/typography";
import { spotifyImportCursors } from "../server/db/schema";
import { resendTestMailer } from "../server/email";
import { type Env, parseAuthEnv, parseDatabaseEnv, protectedPlaylistPreviewOrigin } from "../server/env";
import { savePlaylistCursor } from "../server/playlist-import-cursor";
import { originalPreferencesResponse, readabilityPreferencesResponse, userId } from "../shared/contracts";
import { openAlbumArtworkPayload } from "../shared/open-album-artwork";
import { maxLivePlaylistEntries, type PlaylistContinuation, playlistImportResult, playlistLimitHeader, playlistPublisherAlbumHeader, youtubeReadScope } from "../shared/playlists";
import { accountPreferences, preferenceChanges } from "../src/studio/preferences";
import { accountSongOverrides } from "../src/studio/account-song-overrides";

const origin = "http://localhost:8788";
const clerkHost = "chromo-local.clerk.accounts.dev";
const issuer = `https://${clerkHost}`;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwtKey = publicKey.export({ format: "pem", type: "spki" }).toString();
const host = "ep-development.us-east-2.aws.neon.tech";
const databaseUrl = `postgresql://fixture:fixture@${host}/chromo?sslmode=require`;

const env: Env = {
  APP_ENV: "local",
  APP_URL: origin,
  ALLOWED_ORIGINS: origin,
  CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${clerkHost}$`).toString("base64")}`,
  CLERK_SECRET_KEY: "sk_test_fixture",
  CLERK_JWT_KEY: jwtKey,
  CLERK_ISSUER: issuer,
  DATABASE_URL: databaseUrl,
  NEON_DATABASE_HOST: host,
};

const sendEnv: Env = {
  ...env,
  ENABLE_EMAIL_SENDING: "true",
  EMAIL_TEST_USER_ID: "user_alice",
  EMAIL_TEST_RECIPIENT: "approved@example.test",
  EMAIL_TEST_RUN_ID: "5dffb7d5-2171-4827-a32b-c87e2efadc4c",
  RESEND_API_KEY: "re_fixture",
  RESEND_FROM_EMAIL: "chromo@example.test",
};

function token(subject: string, claims: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "local-key", cat: "cl_B7d4PD111AAA" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    sub: subject, sid: "sess_fixture", iss: issuer, azp: origin, iat: now, nbf: now - 5, exp: now + 60, ...claims,
  })).toString("base64url");
  const input = `${header}.${payload}`;
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")}`;
}

function request(path: string, bearer?: string, options: RequestInit = {}) {
  const headers = new Headers(options.headers);
  if (bearer) headers.set("authorization", `Bearer ${bearer}`);
  return new Request(origin + path, { ...options, headers });
}

const engine = new PGlite();
const db = drizzle(engine);
const repository = createRepository(db);
const send = vi.fn<typeof fetch>(async () => Response.json({
  id: "c83c67ea-5a71-4361-ac26-fbac42a102c6",
}));
const services: ApiServices = {
  authenticate,
  repository: () => repository,
  mailer: (config) => resendTestMailer(config, send),
};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
});
afterAll(async () => engine.close());

describe("Pages API with real Clerk verification and isolated local PostgreSQL", () => {
  it("saves uploaded playlists across sessions and isolates saves and deletes by account", async () => {
    const path = "/api/playlists/saved";
    const item = { key: crypto.randomUUID(), playlist: { title: "Saved export", entries: [
      { source: "youtube", id: "abcdefghijk", title: "Opening track", availability: "listed" },
    ] } };
    const save = (bearer: string) => handleApi(request(path, bearer, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(item),
    }), env, services);
    const remove = (bearer: string) => handleApi(request(`${path}?key=${item.key}`, bearer, { method: "DELETE" }), env, services);
    const list = async (bearer: string) => (await handleApi(request(path, bearer), env, services)).json();
    expect((await handleApi(request(path), env, services)).status).toBe(401);
    expect((await save(token("user_playlistowner"))).status).toBe(204);
    expect((await save(token("user_playlistowner"))).status).toBe(204);
    expect((await remove(token("user_playlistother"))).status).toBe(204);
    expect(await list(token("user_playlistother"))).toEqual({ items: [] });
    expect(await list(token("user_playlistowner", { sid: "sess_other_device" }))).toEqual({ items: [item] });
    expect((await remove(token("user_playlistowner"))).status).toBe(204);
    expect(await list(token("user_playlistowner"))).toEqual({ items: [] });
  });

  it("reapplies the versioned schema without duplicating the migration", async () => {
    await migrate(db, { migrationsFolder: "./drizzle" });
    const result = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(result.rows).toEqual([{ count: migrationJournal.entries.length }]);
  });

  it("adds appearance and source defaults to existing rows while keeping the saved settings", async () => {
    const [foundation, readability, sources] = await Promise.all([
      readFile("./drizzle/0000_foundation.sql", "utf8"),
      readFile("./drizzle/0001_lyric_readability.sql", "utf8"),
      readFile("./drizzle/0002_lyric_source_preferences.sql", "utf8"),
    ]);
    const older = new PGlite();
    try {
      await older.exec(foundation);
      await older.exec(`
        insert into user_profiles (clerk_user_id) values ('user_existing');
        insert into user_preferences (clerk_user_id, preferences_version, reduced_motion, theme_intensity)
          values ('user_existing', 3, true, 'low');
      `);
      await older.exec(readability);
      await older.exec(sources);
      const result = await older.query(`
        select preferences_version, reduced_motion, theme_intensity, high_contrast, prefer_reading_font, disabled_lyric_providers
        from user_preferences
      `);
      expect(result.rows).toEqual([{
        preferences_version: 3, reduced_motion: true, theme_intensity: "low", high_contrast: false, prefer_reading_font: false,
        disabled_lyric_providers: [],
      }]);
    } finally {
      await older.close();
    }
  });

  it("rejects missing and cookie-only credentials, without requiring bindings", async () => {
    const missing = await handleApi(request("/api/me"), {}, services);
    expect(missing.status).toBe(401);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    const cookie = await handleApi(request("/api/me", undefined, {
      headers: { cookie: `__session=${token("user_alice")}` },
    }), env, services);
    expect(cookie.status).toBe(401);
  });

  it.each([
    ["expired", { exp: 100 }],
    ["wrong issuer", { iss: "https://other.clerk.accounts.dev" }],
    ["wrong party", { azp: "https://other.example.test" }],
    ["missing party", { azp: undefined }],
    ["wrong audience", { aud: "other-api" }],
    ["non-session", { sid: undefined }],
    ["pending session", { sts: "pending" }],
  ])("rejects a locally signed %s token", async (_name, claims) => {
    expect((await handleApi(request("/api/me", token("user_alice", claims)), env, services)).status).toBe(401);
  });

  it("rejects an invalid signature and honors a configured audience", async () => {
    const valid = token("user_alice");
    const invalidSignature = `${valid.slice(0, valid.lastIndexOf(".") + 1)}${"A".repeat(342)}`;
    expect((await handleApi(request("/api/me", invalidSignature), env, services)).status).toBe(401);
    const withAudience = { ...env, CLERK_JWT_AUDIENCE: "chromo-api" };
    expect((await handleApi(request("/api/me", valid), withAudience, services)).status).toBe(401);
    expect((await handleApi(request("/api/me", token("user_alice", { aud: "chromo-api" })), withAudience, services)).status).toBe(200);
  });

  it("creates a profile once and persists atomic preferences updates only for the verified subject", async () => {
    const alice = token("user_alice");
    const bob = token("user_bob");
    const profile = await handleApi(request("/api/me", alice), env, services);
    expect(profile.status).toBe(200);
    expect(profile.headers.get("cache-control")).toBe("no-store");
    const identity = await profile.json();
    expect(identity).toMatchObject({ userId: "user_alice", profileCreatedAt: expect.any(String) });
    expect(await (await handleApi(request("/api/me", alice), env, services)).json()).toEqual(identity);
    const patch = (bearer: string, body: unknown) => handleApi(request("/api/preferences", bearer, {
      method: "PATCH",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
    }), env, services);

    const created = await patch(alice, { reducedMotion: true });
    expect(created.status).toBe(200);
    expect(created.headers.get("cache-control")).toBe("no-store");
    expect(await created.json()).toMatchObject({ preferencesVersion: 1, reducedMotion: true });
    const updated = await patch(alice, { manualLyricOffsetMs: -600 });
    expect(await updated.json()).toMatchObject({ preferencesVersion: 2, reducedMotion: true, manualLyricOffsetMs: -600 });
    expect((await patch(bob, { userId: "user_alice", reducedMotion: false })).status).toBe(400);

    const other = await handleApi(request("/api/preferences?userId=user_alice", bob), env, services);
    expect(await other.json()).toMatchObject({ preferencesVersion: 0, reducedMotion: false, manualLyricOffsetMs: 0 });
    const concurrent = await Promise.all([patch(alice, { themeIntensity: "low" }), patch(alice, { preferWordSync: false })]);
    expect(concurrent.map((response) => response.status)).toEqual([200, 200]);
    const saved = await handleApi(request("/api/preferences", alice), env, services);
    expect(saved.headers.get("cache-control")).toBe("no-store");
    expect(await saved.json()).toMatchObject({
      preferencesVersion: 4, reducedMotion: true, manualLyricOffsetMs: -600, themeIntensity: "low", preferWordSync: false,
    });
  });

  it("rejects off-origin and oversized writes", async () => {
    const alice = token("user_alice");
    for (const [requestOrigin, body, status] of [
      ["https://other.example.test", "{}", 403],
      [origin, `{"reducedMotion":true}${" ".repeat(4096)}`, 400],
    ] as const) {
      const response = await handleApi(request("/api/preferences", alice, {
        method: "PATCH", headers: { origin: requestOrigin, "content-type": "application/json" }, body,
      }), env, services);
      expect(response.status).toBe(status);
    }
  });

  it("passes only the validated Neon connection URL to the runtime repository", async () => {
    const connect = vi.fn(() => repository);
    const get = () => request("/api/preferences", token("user_alice"));
    for (const options of ["sslmode=require", "application_name=fixture"]) {
      const response = await handleApi(get(), { ...env, DATABASE_URL: `${databaseUrl}&${options}` },
        { ...services, repository: connect });
      expect(response.status).toBe(503);
    }
    expect(connect).not.toHaveBeenCalled();

    const response = await handleApi(get(), { ...env, DATABASE_URL: `${databaseUrl}&channel_binding=%72equire` },
      { ...services, repository: connect });
    expect(response.status).toBe(200);
    expect(connect).toHaveBeenCalledExactlyOnceWith(`${databaseUrl}&channel_binding=require`);
  });

  it("uses the configured Neon HTTP region and rejects redirects", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ fields: [], rows: [] }));
    vi.stubGlobal("fetch", transport);
    try {
      const response = await handleApi(request("/api/preferences", token("user_alice")), env);
      expect(response.status).toBe(200);
      expect(transport).toHaveBeenCalledTimes(1);
      const [endpoint, options] = transport.mock.calls[0] ?? [];
      expect(String(endpoint)).toBe("https://api.us-east-2.aws.neon.tech/sql");
      expect(options?.redirect).toBe("error");
      const connection = new URL(new Headers(options?.headers).get("Neon-Connection-String") ?? "");
      expect(connection.hostname).toBe(host);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("fails closed for invalid bindings and mismatched provider environments", async () => {
    expect(parseAuthEnv({ ...env, APP_URL: "invalid", ALLOWED_ORIGINS: "invalid" }).success).toBe(false);
    expect(parseAuthEnv({ ...env, ALLOWED_ORIGINS: `${origin},https://hosted.example.test` }).success).toBe(false);
    expect(parseDatabaseEnv({ ...env, DATABASE_URL: "invalid" }).success).toBe(false);
    expect(parseAuthEnv({ ...env, CLERK_PUBLISHABLE_KEY: "pk_live_fixture" }).success).toBe(false);
    expect(parseDatabaseEnv({ ...env, NEON_DATABASE_HOST: "ep-preview.neon.tech" }).success).toBe(false);
    const response = await handleApi(request("/api/me", token("user_alice")), { ...env, DATABASE_URL: undefined }, services);
    expect(response.status).toBe(503);
    const malformed = await handleApi(request("/api/me", token("user_alice")), { ...env, APP_URL: "invalid" }, services);
    expect(malformed.status).toBe(503);
  });
});

describe("Resend HTTP is mocked and sends are tracked in isolated local PostgreSQL", () => {
  it("keeps mail off by default, rejects other users, and sends the fixed payload once across concurrent retries", async () => {
    const mail = (who: string, config: Env) => handleApi(request("/api/email/test", token(who), {
      method: "POST", body: JSON.stringify({ to: "ignored@example.test" }),
    }), config, services);
    expect((await mail("user_alice", env)).status).toBe(404);
    expect((await mail("user_alice", { ...sendEnv, APP_ENV: "preview" })).status).toBe(404);
    expect((await mail("user_bob", sendEnv)).status).toBe(403);
    const responses = await Promise.all([mail("user_alice", sendEnv), mail("user_alice", sendEnv)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 202]);
    expect(await (await mail("user_alice", sendEnv)).json()).toEqual({ status: "accepted" });
    expect(send).toHaveBeenCalledTimes(1);
    const [url, options] = send.mock.calls[0] ?? [];
    expect(url).toBe("https://api.resend.com/emails");
    expect(new Headers(options?.headers).get("idempotency-key")).toBe(`chromo/test/${sendEnv.EMAIL_TEST_RUN_ID}`);
    expect(JSON.parse(String(options?.body))).toEqual({
      from: "chromo@example.test", to: ["approved@example.test"], subject: "Chromo integration test",
      text: "This is a test message from Chromo.",
    });
  });

  it("keeps an ambiguous send pending and does not submit a second provider request", async () => {
    send.mockClear();
    send.mockRejectedValueOnce(new Error("simulated network failure"));
    const mail = () => handleApi(request("/api/email/test", token("user_alice"), { method: "POST" }),
      { ...sendEnv, EMAIL_TEST_RUN_ID: "f2429785-ec5b-49f6-9090-ba32ad5f4341" }, services);
    expect((await mail()).status).toBe(502);
    expect(await (await mail()).json()).toEqual({ status: "pending" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("records a definitive provider rejection without reporting acceptance", async () => {
    send.mockResolvedValueOnce(Response.json({ message: "Invalid sender" }, { status: 422 }));
    const mail = () => handleApi(request("/api/email/test", token("user_alice"), { method: "POST" }),
      { ...sendEnv, EMAIL_TEST_RUN_ID: "76cd74dc-40fc-4db8-8018-9d01bf39dfce" }, services);
    expect((await mail()).status).toBe(502);
    expect(await (await mail()).json()).toEqual({ status: "failed" });
  });
});

describe("migration branch guard with mocked Neon management metadata", () => {
  const migrationEnv = {
    DATABASE_URL: databaseUrl,
    NEON_API_KEY: "fixture",
    NEON_PROJECT_ID: "example-project-12345678",
  };

  it.each([undefined, "../another-project"])("rejects a missing or invalid project ID before network access (%s)", async (projectId) => {
    const metadata = vi.fn<typeof fetch>();
    await expect(verifyMigrationTarget("development", { ...migrationEnv, NEON_PROJECT_ID: projectId }, metadata))
      .rejects.toThrow("NEON_PROJECT_ID");
    expect(metadata).not.toHaveBeenCalled();
  });

  it("checks the selected project and permits only a direct development endpoint", async () => {
    const metadata = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ endpoint: { host, branch_id: "br-dev", type: "read_write" } }))
      .mockResolvedValueOnce(Response.json({ branch: { name: "development", default: false, protected: false } }));
    await expect(verifyMigrationTarget("development", migrationEnv, metadata)).resolves.toBe(databaseUrl);
    expect(metadata.mock.calls.map(([url]) => url)).toEqual([
      "https://console.neon.tech/api/v2/projects/example-project-12345678/endpoints/ep-development",
      "https://console.neon.tech/api/v2/projects/example-project-12345678/branches/br-dev",
    ]);
    const pooledUrl = databaseUrl.replace("ep-development", "ep-development-pooler");
    await expect(verifyMigrationTarget("development", { ...migrationEnv, DATABASE_URL: pooledUrl }, metadata)).rejects.toThrow("direct");
    expect(metadata).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a routing override", "host=blocked.invalid"],
    ["a duplicate SSL mode", "sslmode=require"],
    ["a duplicate channel binding", "channel_binding=require&channel_binding=require"],
    ["an unsupported TLS option", "channel_binding=disable"],
  ])("rejects %s before requesting Neon metadata", async (_description, options) => {
    const metadata = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ endpoint: { host, branch_id: "br-dev", type: "read_write" } }))
      .mockResolvedValueOnce(Response.json({ branch: { name: "development", default: false, protected: false } }));
    const url = `${databaseUrl}&${options}`;
    await expect(verifyMigrationTarget("development", { ...migrationEnv, DATABASE_URL: url }, metadata))
      .rejects.toThrow("Use sslmode=require and optionally channel_binding=require");
    expect(metadata).not.toHaveBeenCalled();
  });

  it("rejects a connection whose compute is absent from the separately configured project", async () => {
    const metadata = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({}, { status: 404 }));
    await expect(verifyMigrationTarget("development", migrationEnv, metadata)).rejects.toThrow("Could not verify Neon branch metadata");
    expect(metadata).toHaveBeenCalledTimes(1);
  });

  it("permits the independently verified preview branch through its own command", async () => {
    const previewHost = "ep-preview.us-east-2.aws.neon.tech";
    const previewUrl = `${databaseUrl.replace(host, previewHost)}&channel_binding=require`;
    const metadata = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ endpoint: { host: previewHost, branch_id: "br-preview", type: "read_write" } }))
      .mockResolvedValueOnce(Response.json({ branch: { name: "preview", default: false, protected: false } }));
    await expect(verifyMigrationTarget("preview", { ...migrationEnv, DATABASE_URL: previewUrl }, metadata)).resolves.toBe(previewUrl);
  });

  it.each([
    { name: "production", default: false, protected: false },
    { name: "preview", default: false, protected: false },
    { name: "development", default: true, protected: false },
    { name: "development", default: false, protected: true },
  ])("rejects ineligible branch metadata %j", async (branch) => {
    const metadata = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ endpoint: { host, branch_id: "br-other", type: "read_write" } }))
      .mockResolvedValueOnce(Response.json({ branch }));
    await expect(verifyMigrationTarget("development", migrationEnv, metadata)).rejects.toThrow("development");
  });
});

describe("playlist import availability", () => {
  it("reports only the import options enabled for the verified user and origin", async () => {
    const canonical = "https://chromo-preview.example.test";
    const alternate = "https://alternate.example.test";
    const path = "/api/playlists/capabilities";
    const claims = { origin: [canonical], exp: Math.floor(Date.now() / 1000) + 120 };
    const jwtPart = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
    const configured: Env = {
      ...env, APP_ENV: "preview", APP_URL: canonical, ALLOWED_ORIGINS: [canonical, alternate].join(","),
      PLAYLIST_IMPORT_USER_ID: "user_alice", SPOTIFY_CLIENT_ID: "b".repeat(32),
      YOUTUBE_DATA_API_KEY: "youtube_test_fixture_credential", ENABLE_PRIVATE_YOUTUBE_IMPORT: "true",
      YOUTUBE_OAUTH_CLIENT_ID: "fixture.apps.googleusercontent.com", YOUTUBE_OAUTH_CLIENT_SECRET: "fixture-secret-long",
      APPLE_MUSIC_DEVELOPER_TOKEN: "test.apple.token", ENABLE_APPLE_MUSIC_LIBRARY_IMPORT: "true",
      APPLE_MUSIC_WEB_DEVELOPER_TOKEN: `${jwtPart({ alg: "ES256" })}.${jwtPart(claims)}.fixture`,
    };
    const external = vi.fn<typeof fetch>();
    const database = vi.fn(() => repository);
    const deps = { ...services, playlistFetch: external, repository: database };
    const call = (subject?: string, at = canonical, bindings = configured, requestOrigin = at) => handleApi(new Request(at + path, {
      headers: { ...(subject ? { authorization: `Bearer ${token(subject, { azp: at })}` } : {}), origin: requestOrigin },
    }), bindings, deps);
    const disabled = { spotify: false, youtubePublic: false, youtubePrivate: false, appleCatalog: false, appleLibrary: false };

    expect((await call()).status).toBe(401);
    expect((await call("user_alice", canonical, configured, alternate)).status).toBe(403);
    for (const response of [await call("user_bob"), await call("user_alice", canonical, { ...configured, PLAYLIST_IMPORT_USER_ID: undefined })]) {
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(disabled);
    }
    const available = await call("user_alice");
    expect(available.headers.get("cache-control")).toBe("no-store");
    expect(await available.json()).toEqual({ spotify: true, youtubePublic: true, youtubePrivate: true, appleCatalog: true, appleLibrary: true });
    expect(await (await call("user_alice", alternate)).json()).toEqual({ ...disabled, youtubePublic: true, appleCatalog: true });
    expect(await (await call("user_alice", canonical, { ...configured,
      YOUTUBE_DATA_API_KEY: undefined, APPLE_MUSIC_WEB_DEVELOPER_TOKEN: configured.APPLE_MUSIC_DEVELOPER_TOKEN })).json())
      .toEqual({ ...disabled, spotify: true, youtubePrivate: true, appleCatalog: true });
    const production: Env = {
      ...configured, APP_ENV: "production",
      CLERK_PUBLISHABLE_KEY: configured.CLERK_PUBLISHABLE_KEY?.replace("pk_test_", "pk_live_"),
      CLERK_SECRET_KEY: "sk_live_fixture",
    };
    expect(await (await call("user_alice", canonical, production)).json()).toEqual(disabled);
    const optedInSpotify: Env = { ...production, ENABLE_SPOTIFY_PLAYLIST_IMPORT: "true" };
    expect(await (await call("user_alice", canonical, optedInSpotify)).json()).toEqual({ ...disabled, spotify: true });
    expect(await (await call("user_bob", canonical, optedInSpotify)).json()).toEqual(disabled);
    expect(await (await call("user_alice", alternate, optedInSpotify)).json()).toEqual(disabled);
    expect(await (await call("user_alice", canonical, { ...optedInSpotify, SPOTIFY_CLIENT_ID: undefined })).json()).toEqual(disabled);
    const publicYouTube: Env = { ...production, ENABLE_PUBLIC_YOUTUBE_IMPORT: "true" };
    expect(await (await call("user_alice", canonical, publicYouTube)).json()).toEqual({ ...disabled, youtubePublic: true });
    expect(await (await call("user_bob", canonical, publicYouTube)).json()).toEqual({ ...disabled, youtubePublic: true });
    expect(await (await call("user_alice", canonical, { ...publicYouTube, YOUTUBE_DATA_API_KEY: undefined })).json())
      .toEqual(disabled);
    expect(external).not.toHaveBeenCalled();
    expect(database).not.toHaveBeenCalled();
  });
});

describe("opt-in YouTube playlist import endpoint", () => {
  const playlistId = "PL0123456789_abcdef";
  const url = `https://music.youtube.com/playlist?list=${playlistId}`;
  const body = JSON.stringify({ url });
  const options = { method: "POST", headers: { "content-type": "application/json" }, body };
  const configured = { ...env, PLAYLIST_IMPORT_USER_ID: "user_alice", YOUTUBE_DATA_API_KEY: "youtube_test_fixture_credential" };

  it("gates access by Clerk identity, exact origin, environment and explicit operator configuration", async () => {
    const playlistFetch = vi.fn<typeof fetch>();
    const dependencies = { ...services, playlistFetch };
    expect((await handleApi(request("/api/playlists/import", undefined, options), configured, dependencies)).status).toBe(401);
    expect((await handleApi(request("/api/playlists/import", token("user_bob"), options), configured, dependencies)).status).toBe(403);
    expect((await handleApi(request("/api/playlists/import", token("user_alice"), {
      ...options, headers: { ...options.headers, origin: "https://untrusted.example" },
    }), configured, dependencies)).status).toBe(403);
    expect((await handleApi(request("/api/playlists/import", token("user_alice"), options), env, dependencies)).status).toBe(503);
    expect(playlistFetch).not.toHaveBeenCalled();
  });

  it("keeps open artwork lookup private and avoids provider requests for missing access or invalid links", async () => {
    const link = "https://example.bandcamp.com/album/open";
    const path = "/api/playlists/open-artwork";
    const enabled = {
      ...configured, TYPOGRAPHY_MUSICBRAINZ_ACCESS: "noncommercial", TYPOGRAPHY_MUSICBRAINZ_CONTACT: "https://chromo.live/",
    };
    const playlistFetch = vi.fn<typeof fetch>();
    const gate = vi.fn(async () => false);
    const deps = { ...services, playlistFetch, openArtworkRateGate: () => gate };
    const call = (subject: string | undefined, config: Env = enabled, input = link) => handleApi(
      request(path, subject && token(subject), { ...options, body: JSON.stringify(input) }), config, deps,
    );
    expect((await call(undefined)).status).toBe(401);
    expect((await call("user_bob")).status).toBe(403);
    expect((await call("user_alice", { ...enabled, TYPOGRAPHY_MUSICBRAINZ_ACCESS: undefined })).status).toBe(503);
    expect((await call("user_alice", enabled, "https://example.bandcamp.com@evil.test/album/open")).status).toBe(400);
    expect(gate).not.toHaveBeenCalled();
    const limited = await call("user_alice");
    expect(await limited.json()).toEqual({ artwork: null });
    expect(limited.headers.get("cache-control")).toBe("no-store");
    expect(gate).toHaveBeenCalledTimes(2);
    expect(playlistFetch).not.toHaveBeenCalled();
  });

  it("lets another signed-in production account import public YouTube and YouTube Music playlists only", async () => {
    const canonical = "https://chromo.example.test";
    const production: Env = {
      ...configured, APP_ENV: "production", APP_URL: canonical, ALLOWED_ORIGINS: canonical,
      CLERK_PUBLISHABLE_KEY: configured.CLERK_PUBLISHABLE_KEY?.replace("pk_test_", "pk_live_"),
      CLERK_SECRET_KEY: "sk_live_fixture", ENABLE_PUBLIC_YOUTUBE_IMPORT: "true",
      ENABLE_SPOTIFY_PLAYLIST_IMPORT: "true", SPOTIFY_CLIENT_ID: "b".repeat(32),
    };
    const provider = vi.fn<typeof fetch>(async (target) => {
      const destination = new URL(String(target));
      if (destination.pathname.endsWith("/playlists")) {
        return Response.json({ items: [{ snippet: { title: "Public playlist" } }] });
      }
      return Response.json({ items: [{ id: "entry-1", snippet: { playlistId, title: "Unavailable video" } }] });
    });
    const importPath = "/api/playlists/import";
    const post = (payload: object, path = importPath, config = production, signedIn = true) => {
      const headers = new Headers(options.headers);
      if (signedIn) headers.set("authorization", `Bearer ${token("user_bob", { azp: canonical })}`);
      return handleApi(new Request(canonical + path, { ...options, body: JSON.stringify(payload), headers }), config,
        { ...services, playlistFetch: provider });
    };
    expect((await post({ url }, importPath, production, false)).status).toBe(401);
    expect((await post({ url }, importPath, { ...production, ENABLE_PUBLIC_YOUTUBE_IMPORT: undefined })).status).toBe(403);
    expect((await post({}, "/api/playlists/youtube/authorize")).status).toBe(403);
    expect((await post({}, "/api/playlists/spotify/authorize")).status).toBe(403);
    expect((await post({ url, youtubeGrant: { code: "private-code" } })).status).toBe(403);
    expect((await post({ url, continuation: { provider: "youtube", cursor: "a".repeat(43) } })).status).toBe(403);
    expect((await post({ url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M" })).status).toBe(403);
    expect(provider).not.toHaveBeenCalled();

    for (const host of ["www.youtube.com", "music.youtube.com"]) {
      const response = await post({ url: `https://${host}/playlist?list=${playlistId}` });
      expect(response.status).toBe(200);
      expect(playlistImportResult.parse(await response.json())).toMatchObject({
        completion: "complete", playlist: { title: "Public playlist", origin: { provider: "youtube", id: playlistId } },
      });
    }
    expect((await post({ url, continuation: { provider: "youtube", pageToken: "public-page" } })).status).toBe(200);
    expect(provider.mock.calls).toHaveLength(6);
    for (const [, init] of provider.mock.calls) {
      expect(new Headers(init?.headers).get("x-goog-api-key")).toBe(configured.YOUTUBE_DATA_API_KEY);
    }
  });

  it("enables signed-in public YouTube metadata only on the opted-in canonical preview", async () => {
    const alternate = "https://another-preview.example.test";
    const canonical = protectedPlaylistPreviewOrigin;
    const preview: Env = {
      ...configured, APP_ENV: "preview", APP_URL: canonical, ALLOWED_ORIGINS: [canonical, alternate].join(","),
      ENABLE_PUBLIC_YOUTUBE_IMPORT: "true",
    };
    const provider = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ items: [{ snippet: { title: "Public playlist" } }] }))
      .mockResolvedValueOnce(Response.json({ items: [{ id: "entry-1", snippet: { title: "Unavailable video" } }] }));
    const path = "/api/playlists/import";
    const call = (target: string, bindings: Env, payload?: object, signedIn = true) => {
      const headers = new Headers({ origin: target });
      if (signedIn) headers.set("authorization", `Bearer ${token("user_bob", { azp: target })}`);
      if (payload) headers.set("content-type", "application/json");
      return handleApi(new Request(target + (payload ? path : "/api/playlists/capabilities"), {
        headers, ...(payload && { method: "POST", body: JSON.stringify(payload) }),
      }), bindings, { ...services, playlistFetch: provider });
    };
    const url = `https://music.youtube.com/playlist?list=${playlistId}`;
    expect((await call(canonical, preview, { url }, false)).status).toBe(401);
    for (const [target, bindings] of [[canonical, { ...preview, ENABLE_PUBLIC_YOUTUBE_IMPORT: undefined }],
      [alternate, preview], [alternate, { ...preview, APP_URL: alternate }]] as const) {
      expect(await (await call(target, bindings)).json()).toMatchObject({ youtubePublic: false });
      expect((await call(target, bindings, { url })).status).toBe(403);
    }
    expect((await call(canonical, preview, { url, youtubeGrant: { code: "private-code" } })).status).toBe(403);
    expect((await call(canonical, preview, { url: "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M" })).status).toBe(403);
    expect(provider).not.toHaveBeenCalled();
    expect(await (await call(canonical, preview)).json()).toEqual({
      spotify: false, youtubePublic: true, youtubePrivate: false, appleCatalog: false, appleLibrary: false,
    });
    expect((await call(canonical, preview, { url })).status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("publishes an official album cover and its verified track IDs to signed-in production listeners", async () => {
    const canonical = "https://chromo.example.test";
    const albumPlaylist = "OLAK5uy_fixtureAlbum01";
    const copiedPlaylist = "PLcopiedAlbum123456";
    const albumId = "MPREfixture01";
    const videoId = "A1b2C3d4E5f";
    const albumArtistId = "UCfixtureArtist";
    const cover = "https://yt3.googleusercontent.com/fixture-art=w544-h544";
    const production: Env = {
      ...configured, APP_ENV: "production", APP_URL: canonical, ALLOWED_ORIGINS: canonical,
      CLERK_PUBLISHABLE_KEY: configured.CLERK_PUBLISHABLE_KEY?.replace("pk_test_", "pk_live_"),
      CLERK_SECRET_KEY: "sk_live_fixture", ENABLE_PUBLIC_YOUTUBE_IMPORT: "true", ENABLE_YOUTUBE_ALBUM_ARTWORK: "true",
    };
    const column = (text: string, browseId?: string) => ({
      musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{
        text, ...(browseId && { navigationEndpoint: { browseEndpoint: { browseId } } }),
      }] } },
    });
    const track = (id: string, title: string, artist = albumArtistId, linkedAlbum = albumId) => ({ musicResponsiveListItemRenderer: {
      playlistItemData: { videoId: id }, flexColumns: [column(title), column("Artist", artist), column("Album", linkedAlbum)],
    } });
    const otherId = "B1b2C3d4E5f";
    const thirdId = "C1b2C3d4E5f";
    const variantId = "D1b2C3d4E5f";
    const artwork = await readFile("tests/browser/fixtures/typography-wordmark.png");
    let linkedPlaylist = albumPlaylist;
    let copied = false;
    let secondCopiedId = otherId;
    let variantArtist = albumArtistId;
    let mixed = false;
    const playlistFetch = vi.fn<typeof fetch>(async (target, init) => {
      if (String(target) === cover) return new Response(new Uint8Array(artwork), { headers: { "content-type": "image/png" } });
      if (String(target).includes("/search?")) {
        expect(JSON.parse(String(init?.body)).query).toBe("Album Artist");
        return Response.json({ contents: { tabbedSearchResultsRenderer: { tabs: [
          { tabRenderer: { content: { sectionListRenderer: { contents: [{ musicShelfRenderer: { contents: [
            { musicResponsiveListItemRenderer: {
              navigationEndpoint: { browseEndpoint: { browseId: albumId } }, flexColumns: [column("Album")],
            } },
          ] } }] } } } },
        ] } } });
      }
      expect(target).toBe("https://music.youtube.com/youtubei/v1/browse?prettyPrint=false");
      const { browseId } = JSON.parse(String(init?.body));
      expect([albumId, `VL${albumPlaylist}`, `VL${copiedPlaylist}`]).toContain(browseId);
      const album = browseId === albumId;
      const rows = [track(videoId, "Track")];
      if (copied && (!mixed || !album)) rows.push(track(album ? otherId : secondCopiedId, "Other"), album
        ? track(thirdId, "Finale")
        : track(variantId, "Artist - Finale", variantArtist, mixed ? "MPREdifferent01" : albumId));
      return Response.json({ contents: { twoColumnBrowseResultsRenderer: {
        tabs: album || copied ? [{ tabRenderer: { content: { sectionListRenderer: { contents: [{
          musicResponsiveHeaderRenderer: {
            title: { runs: [{ text: "Album" }] },
            straplineTextOne: { runs: [{ text: "Artist", navigationEndpoint: { browseEndpoint: { browseId: albumArtistId } } }] },
            buttons: [{ playNavigationEndpoint: { playlistId: linkedPlaylist } }],
            thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: cover, width: 544 }] } } },
          },
        }] } } } }] : [],
        secondaryContents: { sectionListRenderer: { contents: [{
          [album ? "musicShelfRenderer" : "musicPlaylistShelfRenderer"]: { contents: rows },
        }] } },
      } } });
    });
    const typography = typographyRepository(db);
    const post = (config = production, endpoint = canonical, signedIn = true, input: unknown = albumPlaylist) => {
      const headers = new Headers(options.headers);
      if (signedIn) headers.set("authorization", `Bearer ${token("user_bob", { azp: canonical })}`);
      return handleApi(new Request(`${endpoint}/api/playlists/open-artwork`, { ...options, headers, body: JSON.stringify(input) }),
        config, { ...services, playlistFetch, typography: () => typography });
    };

    expect((await post(production, canonical, false)).status).toBe(401);
    expect((await post({ ...production, ENABLE_YOUTUBE_ALBUM_ARTWORK: undefined })).status).toBe(403);
    expect((await post(production, "https://preview-id.example.test")).status).toBe(403);
    expect((await post(production, canonical, true, "not-a-public-playlist")).status).toBe(403);
    expect(playlistFetch).not.toHaveBeenCalled();

    linkedPlaylist = "OLAK5uy_unrelated01";
    expect(await (await post()).json()).toEqual({ artwork: null });
    expect(playlistFetch).toHaveBeenCalledTimes(2);
    linkedPlaylist = albumPlaylist;
    const result = openAlbumArtworkPayload.parse(await (await post()).json());
    expect(result).toMatchObject({ artwork: { title: "Album", url: cover, license: null }, videoIds: [videoId] });
    expect(playlistFetch).toHaveBeenCalledTimes(5);
    if (!result.typography) throw new Error("Missing classifier receipt");
    expect(await typography.profile(result.typography.reference)).toBeNull();
    expect(await typography.profile(result.typography.reference, [], undefined, undefined, true)).toMatchObject({
      edition: { title: "Album", artworkHash: result.typography.sha256 }, recognition: null,
    });

    copied = true;
    const lookupCopy = async () => (await post(production, canonical, true, copiedPlaylist)).json();
    expect(await lookupCopy()).toMatchObject({
      artwork: { reference: { id: albumPlaylist }, url: cover }, videoIds: [videoId, otherId, variantId],
    });
    variantArtist = "UCanotherArtist";
    expect(await lookupCopy()).toMatchObject({ videoIds: [videoId, otherId], artworkOnlyVideoIds: [variantId] });
    secondCopiedId = "E1b2C3d4E5f";
    expect(await lookupCopy()).toEqual({ artwork: null });
    mixed = true;
    const lookupTrack = async (id: string) => (await post(production, canonical, true, {
      playlistId: copiedPlaylist, videoId: id,
    })).json();
    expect(await lookupTrack(videoId)).toMatchObject({ artwork: { url: cover }, videoIds: [videoId, secondCopiedId] });
    expect(await lookupTrack("F1b2C3d4E5f")).toEqual({ artwork: null });
  });

  it("imports metadata through the authenticated route without writing to the database", async () => {
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ items: [{ snippet: { title: "Fixture playlist" } }] }))
      .mockResolvedValueOnce(Response.json({ items: [{ id: "entry-1", snippet: { title: "Unavailable video" } }] }));
    const response = await handleApi(request("/api/playlists/import", token("user_alice"), options), configured, {
      ...services, playlistFetch, repository: () => { throw new Error("Metadata import must not touch the database"); },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ completion: "complete", playlist: { title: "Fixture playlist", origin: { provider: "youtube", id: "PL0123456789_abcdef" }, entries: [
      { source: "youtube", id: "entry-1", title: "Unavailable video", availability: "unavailable" },
    ] } });
  });

  it("includes publisher links only for import clients that accept the extended video metadata", async () => {
    const videoId = "A1b2C3d4E5f";
    const album = "https://example.bandcamp.com/album/open";
    const playlistFetch = vi.fn<typeof fetch>(async (target) => {
      const providerPath = new URL(String(target)).pathname;
      if (providerPath.endsWith("/playlists")) return Response.json({ items: [{ snippet: { title: "Fixture" } }] });
      if (providerPath.endsWith("/playlistItems")) return Response.json({ items: [{
        id: "entry-1", snippet: { title: "Recording", resourceId: { videoId } },
      }] });
      return Response.json({ items: [
        { id: videoId, snippet: { description: `Download this recording: ${album}` }, status: { embeddable: true, privacyStatus: "public" } },
      ] });
    });
    const load = async (extended: boolean) => {
      const response = await handleApi(request("/api/playlists/import", token("user_alice"), {
        ...options, headers: { ...options.headers, ...(extended && { [playlistPublisherAlbumHeader]: "1" }) },
      }), configured, { ...services, playlistFetch });
      return playlistImportResult.parse(await response.json()).playlist.entries[0]?.youtubeVideo;
    };
    await expect(load(false)).resolves.toEqual({ embedAllowed: true });
    await expect(load(true)).resolves.toEqual({ embedAllowed: true, publisherAlbumUrl: album });
  });

  it("continues a playlist beyond 20 pages using only a cursor for the same provider and playlist", async () => {
    const videoId = "A1b2C3d4E5f";
    const playlistFetch = vi.fn<typeof fetch>(async (target) => {
      const destination = new URL(String(target));
      if (destination.pathname.endsWith("/playlists")) {
        return Response.json({ items: [{ snippet: { title: "Long fixture playlist" } }] });
      }
      if (destination.pathname.endsWith("/videos")) {
        return Response.json({ items: [{ id: videoId, contentDetails: { duration: "PT4M" }, status: { embeddable: true } }] });
      }
      const page = Number(destination.searchParams.get("pageToken")?.slice("page-".length) ?? "1");
      return Response.json({
        items: [{
          id: `entry-${page}`,
          snippet: { playlistId, title: `Track ${page}`, resourceId: page === 20 ? undefined : { videoId } },
        }],
        nextPageToken: page < 21 ? `page-${page + 1}` : undefined,
      });
    });
    const dependencies = { ...services, playlistFetch };
    const post = (continuation: PlaylistContinuation, user = "user_alice") => handleApi(
      request("/api/playlists/import", token(user), { ...options, body: JSON.stringify({ url, continuation }) }),
      configured, dependencies,
    );
    const first = await handleApi(request("/api/playlists/import", token("user_alice"), options), configured, dependencies);
    const batch = playlistImportResult.parse(await first.json());
    expect(batch).toMatchObject({ completion: "partial", continuation: { provider: "youtube", pageToken: "page-21" } });
    expect(batch.playlist.entries).toHaveLength(20);
    expect(batch.playlist.entries.at(-1)).toMatchObject({ id: "entry-20", availability: "unavailable" });
    if (!batch.continuation) throw new Error("Expected the next YouTube page token");
    expect((await post({ provider: "apple", offset: 20 })).status).toBe(400);
    expect((await post(batch.continuation, "user_bob")).status).toBe(403);
    expect(playlistFetch).toHaveBeenCalledTimes(22);

    const next = await post(batch.continuation);
    expect(await next.json()).toEqual({
      completion: "complete",
      playlist: { title: "Long fixture playlist", origin: { provider: "youtube", id: playlistId }, entries: [
        { source: "youtube", id: videoId, title: "Track 21", availability: "listed", durationMs: 240_000, youtubeVideo: { embedAllowed: true } },
      ] },
    });
    expect(playlistFetch).toHaveBeenCalledTimes(25);
  });
});

describe("private YouTube playlist authorization", () => {
  const playlistId = "PLprivateFixture1234";
  const url = `https://music.youtube.com/playlist?list=${playlistId}`;
  const authPath = "/api/playlists/youtube/authorize";
  const importPath = "/api/playlists/import";
  const clientId = "test-youtube.apps.googleusercontent.com";
  const secret = "fixture_youtube_secret";
  const accessToken = "fixture-youtube-access";
  const refreshToken = "fixture-youtube-refresh";
  const configured = {
    ...env, PLAYLIST_IMPORT_USER_ID: "user_alice", ENABLE_PRIVATE_YOUTUBE_IMPORT: "true",
    YOUTUBE_OAUTH_CLIENT_ID: clientId, YOUTUBE_OAUTH_CLIENT_SECRET: secret,
  };
  const headers = { "content-type": "application/json", "x-requested-with": "XmlHttpRequest", origin };
  const post = (payload: object) => ({ method: "POST", headers, body: JSON.stringify(payload) });
  const grant = { url, youtubeGrant: { code: "4/fixture-code" } };

  it("checks opt-in, Clerk owner, provider, and popup request origin before exchanging a code", async () => {
    const playlistFetch = vi.fn<typeof fetch>();
    const dependencies = { ...services, playlistFetch };
    const owner = token("user_alice");
    const setup = await handleApi(request(authPath, owner, post({})), configured, dependencies);
    expect(setup.status).toBe(200);
    expect(await setup.json()).toEqual({ clientId });
    expect((await handleApi(request(authPath, owner, post({})), {
      ...configured, ENABLE_PRIVATE_YOUTUBE_IMPORT: "false",
    }, dependencies)).status).toBe(503);
    expect((await handleApi(request(importPath, token("user_bob"), post(grant)), configured, dependencies)).status).toBe(403);
    expect((await handleApi(request(importPath, owner, { ...post(grant), headers: { "content-type": "application/json" } }),
      configured, dependencies)).status).toBe(403);
    expect((await handleApi(request(importPath, owner, post({ ...grant, url: "https://music.apple.com/us/playlist/pl.sample" })),
      configured, dependencies)).status).toBe(400);
    expect(playlistFetch).not.toHaveBeenCalled();
  });

  it("exchanges once and resumes a long playlist with an encrypted, single-use cursor", async () => {
    const playlistFetch = vi.fn<typeof fetch>(async (target, init) => {
      const destination = new URL(String(target));
      const requestHeaders = new Headers(init?.headers);
      expect(init?.redirect).toBe("error");
      expect(destination.href).not.toContain(accessToken);
      if (destination.origin === "https://oauth2.googleapis.com") {
        expect(destination.pathname).toBe("/token");
        expect(init?.method).toBe("POST");
        expect(init?.body).toEqual(new URLSearchParams({
          code: grant.youtubeGrant.code, client_id: clientId, client_secret: secret, redirect_uri: origin,
          grant_type: "authorization_code",
        }));
        return Response.json({ access_token: accessToken, refresh_token: refreshToken, scope: youtubeReadScope,
          expires_in: 3600, token_type: "Bearer" });
      }
      expect(destination.origin).toBe("https://www.googleapis.com");
      expect(requestHeaders.get("authorization")).toBe(`Bearer ${accessToken}`);
      expect(requestHeaders.get("x-goog-api-key")).toBeNull();
      if (destination.pathname.endsWith("/playlists")) return Response.json({ items: [{ snippet: { title: "Private fixture" } }] });
      const page = Number(destination.searchParams.get("pageToken") ?? "1");
      return Response.json({
        items: [{ id: `entry-${page}`, snippet: { title: `Entry ${page}`, playlistId } }],
        nextPageToken: page < 21 ? String(page + 1) : undefined,
      });
    });
    const owner = token("user_alice");
    const dependencies = { ...services, playlistFetch };
    const load = (payload: object) => handleApi(request(importPath, owner, post(payload)), configured, dependencies);
    const first = await load(grant);
    expect(first.status).toBe(200);
    const wire = await first.text();
    expect(wire).not.toContain(accessToken);
    expect(wire).not.toContain(refreshToken);
    const batch = playlistImportResult.parse(JSON.parse(wire));
    expect(batch.playlist.entries).toHaveLength(20);
    expect(batch).toMatchObject({ completion: "partial", continuation: { provider: "youtube", cursor: expect.any(String) } });
    const stored = JSON.stringify(await db.select().from(spotifyImportCursors));
    expect(stored).not.toContain(accessToken);
    expect(stored).not.toContain(refreshToken);
    const continuation = batch.continuation;
    const other = await load({ url: "https://music.youtube.com/playlist?list=PLotherFixture12345", continuation });
    expect(other.status).toBe(422);
    const [left, right] = await Promise.all([load({ url, continuation }), load({ url, continuation })]);
    expect([left.status, right.status].sort()).toEqual([200, 422]);
    const final = left.ok ? left : right;
    expect(await final.json()).toMatchObject({ completion: "complete", playlist: { entries: [{ id: "entry-21" }] } });
    expect(playlistFetch.mock.calls.filter(([target]) => String(target).startsWith("https://oauth2.googleapis.com/"))).toHaveLength(1);
  });

  it("rejects wider Google permissions and distinguishes an expired access token", async () => {
    const good = { access_token: accessToken, scope: youtubeReadScope, token_type: "Bearer", expires_in: 3600 };
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...good, scope: `${youtubeReadScope} https://www.googleapis.com/auth/youtube` }))
      .mockResolvedValueOnce(Response.json(good))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const load = () => handleApi(request(importPath, token("user_alice"), post(grant)), configured, { ...services, playlistFetch });
    for (const calls of [1, 3]) {
      const rejected = await load();
      expect(rejected.status).toBe(422);
      expect(await rejected.json()).toMatchObject({ error: { code: "youtube_reauthorize" } });
      expect(playlistFetch).toHaveBeenCalledTimes(calls);
    }
  });
});

describe("opt-in Apple Music playlist import endpoint", () => {
  const configured = { ...env, PLAYLIST_IMPORT_USER_ID: "user_alice", APPLE_MUSIC_DEVELOPER_TOKEN: "test.apple.token" };
  const options = (url: string, musicUserToken?: string) => ({
    method: "POST",
    headers: { "content-type": "application/json", ...(musicUserToken ? { "music-user-token": musicUserToken } : {}) },
    body: JSON.stringify({ url }),
  });
  const catalog = "https://music.apple.com/jp/playlist/example/pl.fixture";
  const library = "https://music.apple.com/jp/playlist/p.personal";
  const libraryEnabled = { ...configured, ENABLE_APPLE_MUSIC_LIBRARY_IMPORT: "true" };
  const fixtureUserToken = "opaque-music-user-token.fixture/Example==";
  const artwork = { url: "https://is3-ssl.mzstatic.com/image/thumb/Music/fixture/{w}x{h}bb.jpg", width: 1200, height: 1200 };

  it("returns only the dedicated, unexpired web token for the exact app origin", async () => {
    const path = "/api/playlists/apple/authorize";
    const post = { method: "POST", headers: { "content-type": "application/json" }, body: "{}" };
    const now = Math.floor(Date.now() / 1000);
    const webToken = (claims: Record<string, unknown>) =>
      [Buffer.from(JSON.stringify({ alg: "ES256" })).toString("base64url"),
        Buffer.from(JSON.stringify(claims)).toString("base64url"), "fixture-signature"].join(".");
    const valid = webToken({ origin: [origin], exp: now + 120 });
    const bindings = { ...libraryEnabled, APPLE_MUSIC_WEB_DEVELOPER_TOKEN: valid };
    const response = await handleApi(request(path, token("user_alice"), post), bindings, services);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ developerToken: valid });
    expect((await handleApi(request(path, token("user_bob"), post), bindings, services)).status).toBe(403);
    for (const invalid of [
      { ...bindings, ENABLE_APPLE_MUSIC_LIBRARY_IMPORT: "false" },
      { ...bindings, APPLE_MUSIC_DEVELOPER_TOKEN: valid },
      { ...bindings, APPLE_MUSIC_WEB_DEVELOPER_TOKEN: webToken({ exp: now + 120 }) },
      { ...bindings, APPLE_MUSIC_WEB_DEVELOPER_TOKEN: webToken({ origin: [origin, "https://other.example"], exp: now + 120 }) },
      { ...bindings, APPLE_MUSIC_WEB_DEVELOPER_TOKEN: webToken({ origin: [origin], exp: now - 1 }) },
    ]) {
      const rejected = await handleApi(request(path, token("user_alice"), post), invalid, services);
      expect(rejected.status).toBe(503);
      expect(await rejected.json()).toMatchObject({ error: { code: "provider_not_configured" } });
    }
  });

  it("routes catalog metadata through authenticated API with only the Apple credential configured", async () => {
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ id: "pl.fixture", type: "playlists", attributes: { name: "Apple catalog" } }] }))
      .mockResolvedValueOnce(Response.json({ data: [{ id: "song-1", type: "songs", attributes: { name: "Sample", artwork } }] }));
    const response = await handleApi(request("/api/playlists/import", token("user_alice"), options(catalog)), configured, {
      ...services, playlistFetch, repository: () => { throw new Error("Metadata import must not touch the database"); },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      completion: "complete", playlist: { title: "Apple catalog", origin: { provider: "apple", id: "pl.fixture", storefront: "jp" },
        entries: [{ source: "apple", id: "song-1", title: "Sample", availability: "listed" }] },
    });
  });

  it.each([
    [undefined, "unavailable"],
    ["extended", "unsupported"],
  ])("preserves ordered rows for playlist status format %s", async (format, availability) => {
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ id: "pl.fixture", type: "playlists", attributes: { name: "Apple catalog" } }] }))
      .mockResolvedValueOnce(Response.json({ data: [
        { id: "other-1", type: "unknown-resource", attributes: { name: "Other item" } },
        { id: "song-1", type: "songs", attributes: { name: "Sample" } },
      ] }));
    const init = options(catalog);
    const headers = new Headers(init.headers);
    if (format) headers.set("x-chromo-playlist-status", format);
    const response = await handleApi(request("/api/playlists/import", token("user_alice"), { ...init, headers }), configured, {
      ...services, playlistFetch,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ completion: "complete", playlist: { entries: [
      { id: "other-1", title: "Other item", availability },
      { id: "song-1", availability: "listed" },
    ] } });
  });

  it("keeps other users and the personal-library variant away from the developer credential", async () => {
    const playlistFetch = vi.fn<typeof fetch>();
    const dependencies = { ...services, playlistFetch };
    expect((await handleApi(request("/api/playlists/import", token("user_bob"), options(catalog)), configured, dependencies)).status).toBe(403);
    expect((await handleApi(request("/api/playlists/import", token("user_alice"), options(library, fixtureUserToken)), configured, dependencies)).status).toBe(503);
    expect(playlistFetch).not.toHaveBeenCalled();
  });

  it("reads the authorized library playlist at its Apple library ID and preserves ordered metadata", async () => {
    const root = "/v1/me/library/playlists/p.personal";
    const track = { id: "a.fixture", type: "library-songs", attributes: { name: "Personal track", durationInMillis: 100_000, artwork } };
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ data: [{ id: "p.personal", type: "library-playlists", attributes: { name: "Personal library" } }] }))
      .mockResolvedValueOnce(Response.json({ data: [track, { id: "a.missing", type: "library-songs" }], next: `${root}/tracks?offset=2` }))
      .mockResolvedValueOnce(Response.json({ data: [track] }));
    const response = await handleApi(
      request("/api/playlists/import?include=apple-artwork", token("user_alice"), options(library, fixtureUserToken)),
      libraryEnabled, { ...services, playlistFetch, repository: () => { throw new Error("Apple import must not use the database"); } },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.text();
    expect(body).not.toContain(fixtureUserToken);
    expect(body).not.toContain(configured.APPLE_MUSIC_DEVELOPER_TOKEN);
    expect(JSON.parse(body)).toMatchObject({ completion: "complete", playlist: {
      title: "Personal library", origin: { provider: "apple", storefront: "jp", id: "p.personal" },
      entries: [
        { id: "a.fixture", availability: "listed", durationMs: 100_000, appleArtwork: artwork },
        { id: "a.missing", availability: "unavailable" },
        { id: "a.fixture", availability: "listed", appleArtwork: artwork },
      ],
    } });
    expect(playlistFetch.mock.calls.map(([input]) => new URL(String(input)).pathname))
      .toEqual([root, `${root}/tracks`, `${root}/tracks`]);
    const lastPage = new URL(String(playlistFetch.mock.calls.at(-1)?.[0]));
    expect(lastPage.searchParams.get("offset")).toBe("2");
    expect(lastPage.searchParams.get("limit")).toBe("100");
    for (const [input, init] of playlistFetch.mock.calls) {
      const upstream = new URL(String(input));
      expect(upstream.origin).toBe("https://api.music.apple.com");
      expect(upstream.href).not.toContain(fixtureUserToken);
      expect(init?.redirect).toBe("error");
      const headers = new Headers(init?.headers);
      expect(headers.get("music-user-token")).toBe(fixtureUserToken);
      expect(headers.get("authorization")).toBe(`Bearer ${configured.APPLE_MUSIC_DEVELOPER_TOKEN}`);
    }
  });

  it("rejects missing, malformed, and misplaced user tokens before calling Apple", async () => {
    const playlistFetch = vi.fn<typeof fetch>();
    const dependencies = { ...services, playlistFetch };
    for (const [url, user, userToken, status] of [
      [library, "user_alice", undefined, 400],
      [library, "user_alice", "first-token, second-token", 400],
      [catalog, "user_alice", fixtureUserToken, 400],
      [library, "user_bob", fixtureUserToken, 403],
    ] as const) {
      const response = await handleApi(request("/api/playlists/import", token(user), options(url, userToken)), libraryEnabled, dependencies);
      expect(response.status).toBe(status);
    }
    expect(playlistFetch).not.toHaveBeenCalled();
  });

  it("keeps library requests on the canonical origin even with a valid session for another allowed origin", async () => {
    const playlistFetch = vi.fn<typeof fetch>();
    const appleRequest = options(library, fixtureUserToken);
    const alternate = "http://127.0.0.1:8788";
    const response = await handleApi(
      new Request(`${alternate}/api/playlists/import`, {
        ...appleRequest, headers: { ...appleRequest.headers, authorization: `Bearer ${token("user_alice", { azp: alternate })}` },
      }),
      { ...libraryEnabled, ALLOWED_ORIGINS: `${origin},${alternate}` },
      { ...services, playlistFetch },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: "origin_not_allowed" } });
    expect(playlistFetch).not.toHaveBeenCalled();
  });
});

describe("Account demo song overrides", () => {
  const signal = new AbortController().signal;
  const transport: typeof fetch = async (path, options) => handleApi(new Request(origin + path, options), env, services);
  const alice = async () => token("user_songAlice");
  const bob = async () => token("user_songBob");

  it("merges independent writer changes and isolates account settings", async () => {
    expect(await accountSongOverrides(alice, signal, undefined, transport)).toEqual({ initialized: false, overrides: {} });
    await accountSongOverrides(alice, signal, { changes: { "porch-light:pin": "demo-line" }, initialize: true }, transport);
    await Promise.all([
      accountSongOverrides(alice, signal, { changes: { "porch-light:offset:demo-line": -250 } }, transport),
      accountSongOverrides(alice, signal, { changes: { "porch-light:theme": "afterimage" } }, transport),
    ]);
    expect(await accountSongOverrides(alice, signal, undefined, transport)).toEqual({ initialized: true, overrides: {
      "porch-light:pin": "demo-line", "porch-light:offset:demo-line": -250, "porch-light:theme": "afterimage",
    } });
    expect(await accountSongOverrides(bob, signal, undefined, transport)).toEqual({ initialized: false, overrides: {} });
    await accountSongOverrides(alice, signal, { changes: {
      "porch-light:pin": null, "porch-light:offset:demo-line": null, "porch-light:theme": null,
    } }, transport);
    expect(await accountSongOverrides(alice, signal, { changes: { "porch-light:theme": "paper-sun" }, initialize: true }, transport))
      .toEqual({ initialized: true, overrides: {} });
  });

  it("rejects private asset IDs, imported sources, invalid values, and off-origin writes", async () => {
    const authorization = `Bearer ${await bob()}`;
    for (const changes of [
      { "private-recording:theme": "paper-sun" }, { "porch-light:pin": "local-file-fixture" },
      { "porch-light:offset:local-file-fixture": 25 }, { "signal:offset:demo-line": 25 },
      { "postcard:offset:demo-original": 10 }, { "porch-light:offset:demo-line": 30_001 },
      { "porch-light:theme": { owner: "another-account" } },
    ]) {
      const result = await transport("/api/song-overrides", {
        method: "PATCH", headers: { authorization, origin, "content-type": "application/json" }, body: JSON.stringify({ changes }),
      });
      expect(result.status).toBe(400);
    }
    const denied = await transport("/api/song-overrides", {
      method: "PATCH", headers: { authorization, origin: "https://other.example.test", "content-type": "application/json" },
      body: JSON.stringify({ changes: { "porch-light:theme": "paper-sun" } }),
    });
    expect(denied.status).toBe(403);
    expect((await transport("/api/song-overrides")).status).toBe(401);
    expect(await accountSongOverrides(bob, signal, undefined, transport)).toEqual({ initialized: false, overrides: {} });
  });
});

describe("Studio preference client on the existing account API", () => {
  it("releases both account settings requests at the deadline before a delayed token arrives", async () => {
    let deliver: ((token: string) => void) | undefined;
    const tokenResult = new Promise<string>((resolve) => { deliver = resolve; });
    const controller = new AbortController();
    const deadline = new DOMException("Deadline reached", "TimeoutError");
    const transport = vi.fn<typeof fetch>();
    const errors: unknown[] = [];
    const calls = [
      accountPreferences(() => tokenResult, controller.signal, { reducedMotion: true }, transport),
      accountSongOverrides(() => tokenResult, controller.signal, undefined, transport),
    ].map((call) => call.catch((error: unknown) => { errors.push(error); }));
    controller.abort(deadline);
    try {
      await vi.waitFor(() => expect([...errors]).toEqual([deadline, deadline]), { timeout: 200 });
    } finally {
      deliver?.("late-fixture-token");
      await Promise.all(calls);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("reads and saves the user's settings with a field-level PATCH and leaves unrelated fields alone", async () => {
    const getToken = async () => token("user_settingsfixture");
    const transport = vi.fn<typeof fetch>(
      async (path, options) => handleApi(new Request(origin + path, options), env, services),
    );
    const signal = new AbortController().signal;
    const start = await accountPreferences(getToken, signal, undefined, transport);
    const draft = { ...start, reducedMotion: true, manualLyricOffsetMs: -300, providerPriority: ["demo-line"], highContrast: true, preferReadingFont: true };
    const changes = preferenceChanges(start, draft);
    expect(changes).toEqual({ reducedMotion: true, manualLyricOffsetMs: -300, providerPriority: ["demo-line"], highContrast: true, preferReadingFont: true });
    expect(await accountPreferences(getToken, signal, changes, transport)).toEqual(draft);
    expect(await accountPreferences(getToken, signal, undefined, transport)).toEqual(draft);
    expect(transport.mock.calls[1]?.[1]).toMatchObject({ method: "PATCH", credentials: "same-origin", redirect: "error" });
    expect(preferenceChanges(draft, { ...draft, providerPriority: [...draft.providerPriority] })).toEqual({});
    expect(originalPreferencesResponse.parse(await (await transport("/api/preferences", {
      method: "PATCH", headers: { authorization: `Bearer ${await getToken()}`, origin, "content-type": "application/json" },
      body: JSON.stringify({ reducedMotion: false }),
    })).json())).toMatchObject({ reducedMotion: false, manualLyricOffsetMs: -300 });
    expect(await accountPreferences(getToken, signal, undefined, transport)).toEqual({ ...draft, reducedMotion: false });
    expect(await accountPreferences(async () => token("user_otherreadability"), signal, undefined, transport))
      .toMatchObject({ highContrast: false, preferReadingFont: false });
  });

  it("saves source enablement independently and keeps both older response shapes", async () => {
    const getToken = async () => token("user_sourcefixture");
    const transport = vi.fn<typeof fetch>(async (path, options) => handleApi(new Request(origin + path, options), env, services));
    const signal = new AbortController().signal;
    await accountPreferences(getToken, signal, { highContrast: true, providerPriority: ["unison", "lrclib"] }, transport);
    expect(await accountPreferences(getToken, signal, { disabledLyricProviders: ["unison"] }, transport)).toMatchObject({
      disabledLyricProviders: ["unison"], highContrast: true, providerPriority: ["unison", "lrclib"],
    });
    const authorization = `Bearer ${await getToken()}`;
    for (const disabledLyricProviders of [["local-file"], ["unison", "unison"]]) {
      const invalid = await transport("/api/preferences?view=studio", {
        method: "PATCH", headers: { authorization, origin, "content-type": "application/json" },
        body: JSON.stringify({ disabledLyricProviders }),
      });
      expect(invalid.status).toBe(400);
    }
    const original = await transport("/api/preferences", { headers: { authorization } });
    const readability = await transport("/api/preferences?view=readability", { headers: { authorization } });
    expect(originalPreferencesResponse.safeParse(await original.json()).success).toBe(true);
    expect(readabilityPreferencesResponse.parse(await readability.json()).highContrast).toBe(true);
    expect((await accountPreferences(getToken, signal, undefined, transport)).disabledLyricProviders).toEqual(["unison"]);
    expect((await accountPreferences(async () => token("user_othersource"), signal, undefined, transport)).disabledLyricProviders).toEqual([]);
  });

  it("surfaces session expiration before calling the account API", async () => {
    const transport = vi.fn<typeof fetch>();
    await expect(accountPreferences(async () => null, new AbortController().signal, { reducedMotion: true }, transport))
      .rejects.toThrow(/session expired/);
    expect(transport).not.toHaveBeenCalled();
  });
});

describe("opt-in Spotify authorization on the playlist API", () => {
  const spotifyOrigin = "http://127.0.0.1:8788";
  const id = "37i9dQZF1DXcBWIGoYBM5M";
  const url = `https://open.spotify.com/playlist/${id}`;
  const importPath = "/api/playlists/import";
  const spotifyGrant = { code: "fixture", verifier: "v".repeat(43) };
  const accessToken = "fixture-long-spotify-access";
  const refreshToken = "fixture-unused-spotify-refresh";
  const configured = {
    ...env, APP_URL: spotifyOrigin, ALLOWED_ORIGINS: spotifyOrigin,
    PLAYLIST_IMPORT_USER_ID: "user_alice", SPOTIFY_CLIENT_ID: "abcdef0123456789abcdef0123456789",
  };
  function spotifyRequest(path: string, data: object, owner = "user_alice") {
    return new Request(spotifyOrigin + path, {
      method: "POST", body: JSON.stringify(data),
      headers: { "content-type": "application/json", authorization: `Bearer ${token(owner, { azp: spotifyOrigin })}` },
    });
  }

  function spotifyPages() {
    let snapshot = "initial-version";
    let editOffset = -1;
    const itemsPath = `/v1/playlists/${id}/items`;
    const playlistFetch = vi.fn<typeof fetch>(async (input, options) => {
      const destination = new URL(String(input));
      if (destination.origin === "https://accounts.spotify.com") {
        return Response.json({ access_token: accessToken, refresh_token: refreshToken, token_type: "Bearer", expires_in: 3600 });
      }
      expect(options?.headers).toMatchObject({ authorization: `Bearer ${accessToken}` });
      if (destination.pathname !== itemsPath) return Response.json({ id, name: "Long Spotify mix", snapshot_id: snapshot });
      const offset = Number(destination.searchParams.get("offset"));
      if (offset === editOffset) snapshot = "edited-version";
      const item = offset === 19 ? null : { type: "track", id: "duplicate-recording", name: `Track ${offset + 1}` };
      return Response.json({
        offset, items: [{ item }], next: offset < 42 ? `https://api.spotify.com${itemsPath}?offset=${offset + 1}` : null,
      });
    });
    const dependencies = { ...services, playlistFetch };
    return {
      playlistFetch,
      setSnapshot: (next: string) => { snapshot = next; },
      editOnPage: (offset: number) => { editOffset = offset; },
      start: () => handleApi(spotifyRequest(importPath, { url, spotifyGrant }), configured, dependencies),
      resume: (continuation: PlaylistContinuation, resumeUrl = url, owner = "user_alice") => handleApi(
        spotifyRequest(importPath, { url: resumeUrl, continuation }, owner),
        { ...configured, PLAYLIST_IMPORT_USER_ID: owner }, dependencies,
      ),
    };
  }

  it("returns an exact PKCE authorization URL for the approved Clerk identity only", async () => {
    const path = "/api/playlists/spotify/authorize";
    const start = { state: "s".repeat(43), challenge: "c".repeat(43), redirect_uri: "https://untrusted.example" };
    expect((await handleApi(spotifyRequest(path, start), configured, services)).status).toBe(400);
    const payload = { state: start.state, challenge: start.challenge };
    expect((await handleApi(spotifyRequest(path, payload, "user_bob"), configured, services)).status).toBe(403);
    const approved = await handleApi(spotifyRequest(path, payload), configured, services);
    expect(approved.status).toBe(200);
    expect(approved.headers.get("cache-control")).toBe("no-store");
    const data = await approved.json();
    if (!data || typeof data !== "object" || !("url" in data) || typeof data.url !== "string") throw new Error("Expected authorization URL");
    const destination = new URL(data.url);
    expect(destination.origin).toBe("https://accounts.spotify.com");
    expect(destination.searchParams.get("redirect_uri")).toBe(`${spotifyOrigin}/import/spotify`);
  });

  it("routes an authorized Spotify album import to its catalog edition", async () => {
    const albumId = "2lIZef4lzdvZkiiCzvPKj7";
    const albumUrl = `https://open.spotify.com/album/${albumId}`;
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: accessToken, token_type: "Bearer" }))
      .mockResolvedValueOnce(Response.json({
        id: albumId, name: "BRAT",
        tracks: { offset: 0, next: null, items: [{ type: "track", id: "recording", name: "360" }] },
      }));
    const dependencies = { ...services, playlistFetch };
    const continuation = { provider: "spotify", cursor: "a".repeat(43) };
    const rejected = await handleApi(spotifyRequest(importPath, { url: albumUrl, continuation }), configured, dependencies);
    expect(rejected.status).toBe(400);
    expect(playlistFetch).not.toHaveBeenCalled();

    const response = await handleApi(spotifyRequest(importPath, { url: albumUrl, spotifyGrant }), configured, dependencies);
    expect(response.status).toBe(200);
    expect(String(playlistFetch.mock.calls[1]?.[0])).toBe(`https://api.spotify.com/v1/albums/${albumId}`);
    expect(playlistImportResult.parse(await response.json())).toMatchObject({ completion: "complete", playlist: {
      origin: { provider: "spotify", id: albumId, resource: "album" },
      entries: [{ id: "recording", albumReference: { provider: "spotify", id: albumId } }],
    } });
  });

  it("marks an intentional Spotify limit without changing the playlist response body", async () => {
    const offset = maxLivePlaylistEntries - 1;
    const snapshotId = "final-batch";
    const binding = { namespace: "spotify-import-v1", owner: userId.parse("user_alice"), playlistId: id } as const;
    const state = { accessToken, offset, snapshotId, expiresAt: Date.now() + 60_000 };
    const cursor = await savePlaylistCursor(repository, binding, state);
    const metadata = { id, name: "Capped Spotify playlist", snapshot_id: snapshotId };
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(metadata))
      .mockResolvedValueOnce(Response.json({ offset, items: [{ item: null }], next: `https://api.spotify.com/v1/playlists/${id}/items?offset=${maxLivePlaylistEntries}` }))
      .mockResolvedValueOnce(Response.json(metadata));
    const continuation = { provider: "spotify", cursor };
    const response = await handleApi(spotifyRequest(importPath, { url, continuation }), configured, { ...services, playlistFetch });
    expect(response.status).toBe(200);
    expect(response.headers.get(playlistLimitHeader)).toBe("reached");
    expect(playlistImportResult.parse(await response.json())).toMatchObject({ completion: "partial", playlist: { entries: [{ availability: "unavailable" }] } });
  });

  it("does not contact Spotify without a grant, and returns only requested metadata when authorized", async () => {
    const playlistFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ access_token: "fixture-access-token", token_type: "Bearer", refresh_token: "fixture-refresh-token" }))
      .mockResolvedValueOnce(Response.json({ id, name: "Fixture Spotify" }))
      .mockResolvedValueOnce(Response.json({ offset: 0, items: [{ item: null }], next: null }));
    const dependencies = { ...services, playlistFetch };
    expect((await handleApi(spotifyRequest(importPath, { url }), configured, dependencies)).status).toBe(400);
    expect(playlistFetch).not.toHaveBeenCalled();
    const approved = await handleApi(spotifyRequest(importPath, { url, spotifyGrant }), configured, dependencies);
    expect(approved.status).toBe(200);
    const content = await approved.text();
    expect(content).not.toContain("fixture-access-token");
    expect(content).not.toContain("fixture-refresh-token");
    expect(JSON.parse(content)).toMatchObject({ completion: "complete", playlist: { origin: { provider: "spotify", id }, entries: [
      { availability: "unavailable", source: "spotify" },
    ] } });
  });

  it("rotates encrypted cursors across long imports and consumes each cursor once for its owner and playlist", async () => {
    const fixture = spotifyPages();
    const initial = await fixture.start();
    expect(initial.headers.get("cache-control")).toBe("no-store");
    const body = await initial.text();
    const first = playlistImportResult.parse(JSON.parse(body));
    expect(first.playlist.entries).toHaveLength(20);
    expect(first.playlist.entries.at(-1)).toMatchObject({ id: `${id}:19`, availability: "unavailable" });
    if (first.continuation?.provider !== "spotify") throw new Error("Expected a Spotify continuation");
    const records = await db.select().from(spotifyImportCursors);
    expect(records).toHaveLength(1);
    for (const secret of [accessToken, refreshToken]) {
      expect(body).not.toContain(secret);
      expect(JSON.stringify(records)).not.toContain(secret);
    }
    expect(JSON.stringify(records)).not.toContain(first.continuation.cursor);
    expect(JSON.stringify(records)).not.toContain(id);
    const stored = records[0];
    if (!stored) throw new Error("Expected stored encrypted authorization");
    const storedCiphertext = stored.encryptedState;
    expect(body).not.toContain(storedCiphertext);
    expect(stored.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(600_000);
    const beforeInvalid = fixture.playlistFetch.mock.calls.length;
    expect((await fixture.resume(first.continuation, url, "user_bob")).status).toBe(422);
    const otherPlaylist = `https://open.spotify.com/playlist/${"0".repeat(22)}`;
    expect((await fixture.resume(first.continuation, otherPlaylist)).status).toBe(422);
    expect(fixture.playlistFetch).toHaveBeenCalledTimes(beforeInvalid);

    const concurrent = await Promise.all([fixture.resume(first.continuation), fixture.resume(first.continuation)]);
    expect(concurrent.map(({ status }) => status).sort()).toEqual([200, 422]);
    const accepted = concurrent.find(({ ok }) => ok);
    if (!accepted) throw new Error("Expected one successful claim");
    const second = playlistImportResult.parse(await accepted.json());
    expect(second.playlist.entries).toHaveLength(20);
    expect(second.playlist.entries[0]).toMatchObject({ id: "duplicate-recording", title: "Track 21" });
    if (second.continuation?.provider !== "spotify") throw new Error("Expected a rotated Spotify continuation");
    expect(second.continuation.cursor).not.toBe(first.continuation.cursor);
    const last = await fixture.resume(second.continuation);
    expect(playlistImportResult.parse(await last.json())).toMatchObject({
      completion: "complete", playlist: { entries: [
        { id: "duplicate-recording", title: "Track 41" }, { title: "Track 42" }, { title: "Track 43" },
      ] },
    });
    expect(await db.select().from(spotifyImportCursors)).toEqual([]);
    expect(fixture.playlistFetch.mock.calls.filter(([input]) => new URL(String(input)).origin === "https://accounts.spotify.com")).toHaveLength(1);
  });

  it("rejects expired and corrupted cursor records before contacting Spotify and removes expired records on the next continuation", async () => {
    const fixture = spotifyPages();
    const first = playlistImportResult.parse(await (await fixture.start()).json()).continuation;
    if (!first) throw new Error("Expected a Spotify continuation");
    await db.update(spotifyImportCursors).set({ expiresAt: new Date(0) });
    const afterStart = fixture.playlistFetch.mock.calls.length;
    expect((await fixture.resume(first)).status).toBe(422);
    expect(fixture.playlistFetch).toHaveBeenCalledTimes(afterStart);

    const second = playlistImportResult.parse(await (await fixture.start()).json()).continuation;
    if (!second) throw new Error("Expected another Spotify continuation");
    const records = await db.select().from(spotifyImportCursors);
    expect(records).toHaveLength(1);
    const [iv, ciphertext] = records[0]?.encryptedState.split(".") ?? [];
    if (!iv || !ciphertext) throw new Error("Expected well-formed encrypted state");
    const changedByte = ciphertext.startsWith("A") ? "B" : "A";
    await db.update(spotifyImportCursors).set({ encryptedState: `${iv}.${changedByte}${ciphertext.slice(1)}` });
    const afterRestart = fixture.playlistFetch.mock.calls.length;
    expect((await fixture.resume(second)).status).toBe(422);
    expect(fixture.playlistFetch).toHaveBeenCalledTimes(afterRestart);
    expect(await db.select().from(spotifyImportCursors)).toEqual([]);
  });

  it.each(["before", "during"])("rejects a playlist snapshot change %s the resumed batch", async (when) => {
    const fixture = spotifyPages();
    const continuation = playlistImportResult.parse(await (await fixture.start()).json()).continuation;
    if (!continuation) throw new Error("Expected a Spotify continuation");
    const calls = fixture.playlistFetch.mock.calls.length;
    if (when === "before") fixture.setSnapshot("edited-version");
    else fixture.editOnPage(20);
    const response = await fixture.resume(continuation);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "playlist_changed" } });
    expect(fixture.playlistFetch).toHaveBeenCalledTimes(calls + (when === "before" ? 1 : 22));
    expect(await db.select().from(spotifyImportCursors)).toEqual([]);
  });
});

describe("opt-in lyric lookup endpoint", () => {
  it("reports only the verified session's enabled lyric providers without database or catalog access", async () => {
    const path = "/api/lyrics/capabilities";
    const configured: Env = { ...env, LYRIC_LOOKUP_USER_ID: "user_alice", ENABLE_LRCLIB_LOOKUP: "true" };
    const database = vi.fn(() => repository);
    const lookupLyrics = vi.fn<NonNullable<ApiServices["lookupLyrics"]>>();
    const lookupUnison = vi.fn<NonNullable<ApiServices["lookupUnison"]>>();
    const deps = { ...services, repository: database, lookupLyrics, lookupUnison };
    const alice = token("user_alice");
    const call = (bearer: string | undefined, bindings = configured, headers?: HeadersInit) =>
      handleApi(request(path, bearer, { headers }), bindings, deps);

    expect((await call(undefined)).status).toBe(401);
    expect((await call(alice, configured, { origin: "https://unrelated.example.test" })).status).toBe(403);
    const permitted = await call(alice);
    expect(permitted.status).toBe(200);
    expect(permitted.headers.get("cache-control")).toBe("no-store");
    expect(await permitted.json()).toEqual({ lrclib: true, unison: false });
    expect(await (await call(alice, { ...configured, ENABLE_LRCLIB_LOOKUP: undefined, ENABLE_UNISON_LOOKUP: "true" })).json())
      .toEqual({ lrclib: false, unison: true });
    expect(await (await call(token("user_bob"), { ...configured, ENABLE_UNISON_LOOKUP: "true" })).json())
      .toEqual({ lrclib: false, unison: false });
    expect(await (await call(alice, { ...configured, LYRIC_LOOKUP_USER_ID: undefined })).json())
      .toEqual({ lrclib: false, unison: false });

    const liveOrigin = "https://chromo.example.test";
    const live = await handleApi(new Request(liveOrigin + path, {
      headers: { authorization: `Bearer ${token("user_alice", { azp: liveOrigin })}` },
    }), {
      ...configured, APP_ENV: "production", APP_URL: liveOrigin, ALLOWED_ORIGINS: liveOrigin,
      CLERK_PUBLISHABLE_KEY: configured.CLERK_PUBLISHABLE_KEY?.replace("pk_test_", "pk_live_"),
      CLERK_SECRET_KEY: "sk_live_fixture", ENABLE_UNISON_LOOKUP: "true",
    }, deps);
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ lrclib: false, unison: false });
    expect(database).not.toHaveBeenCalled();
    expect(lookupLyrics).not.toHaveBeenCalled();
    expect(lookupUnison).not.toHaveBeenCalled();
  });

  const configured = { ...env, LYRIC_LOOKUP_USER_ID: "user_alice", ENABLE_LRCLIB_LOOKUP: "true" };
  const options = {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Title", artist: "Artist", album: "Album", durationMs: 5000 }),
  };


  it("isolates production YouTube lyric lookup to the opted-in public import owner", async () => {
    const origin = "https://chromo.example.test";
    const bindings: Env = {
      ...configured, APP_ENV: "production", APP_URL: origin, ALLOWED_ORIGINS: origin,
      CLERK_PUBLISHABLE_KEY: configured.CLERK_PUBLISHABLE_KEY?.replace("pk_test_", "pk_live_"),
      CLERK_SECRET_KEY: "sk_live_fixture", PLAYLIST_IMPORT_USER_ID: "user_alice", YOUTUBE_DATA_API_KEY: "A".repeat(39),
      ENABLE_PUBLIC_YOUTUBE_IMPORT: "true", ENABLE_UNISON_LOOKUP: "true",
    };
    const lookupLyrics = vi.fn<NonNullable<ApiServices["lookupLyrics"]>>().mockResolvedValue({ kind: "no_match" });
    const lookupUnison = vi.fn<NonNullable<ApiServices["lookupUnison"]>>();
    const deps = { ...services, lookupLyrics, lookupUnison };
    const recording = { title: "drop dead", artist: "Olivia Rodrigo",
      album: "you seem pretty sad for a girl so in love", durationMs: 225_000 };
    function capability(owner: string, config: Env) {
      return handleApi(new Request(`${origin}/api/lyrics/capabilities?source=youtube`, {
        headers: { authorization: `Bearer ${token(owner, { azp: origin })}` },
      }), config, deps);
    }
    function lookup(path: string, owner: string, config: Env, input: object = recording) {
      return handleApi(new Request(origin + path, {
        method: "POST", headers: { authorization: `Bearer ${token(owner, { azp: origin })}`, "content-type": "application/json" },
        body: JSON.stringify(input),
      }), config, deps);
    }
    const path = "/api/lyrics/lookup?source=youtube";
    const enabled = { ...bindings, ENABLE_PUBLIC_YOUTUBE_LYRIC_SYNC: "true" };
    expect(await (await capability("user_alice", bindings)).json()).toEqual({ lrclib: false, unison: false });
    expect(await (await capability("user_bob", enabled)).json()).toEqual({ lrclib: false, unison: false });
    expect(await (await capability("user_alice", enabled)).json()).toEqual({ lrclib: true, unison: false });
    expect((await lookup(path, "user_alice", enabled, { ...recording, album: undefined })).status).toBe(400);
    expect((await lookup(path, "user_alice", bindings)).status).toBe(503);
    expect((await lookup(path, "user_alice", { ...enabled, ENABLE_PUBLIC_YOUTUBE_IMPORT: undefined })).status).toBe(503);
    expect((await lookup(path, "user_bob", enabled)).status).toBe(403);
    expect((await lookup("/api/lyrics/lookup", "user_alice", enabled)).status).toBe(503);
    expect((await lookup("/api/lyrics/unison?source=youtube", "user_alice", enabled)).status).toBe(503);
    expect(lookupLyrics).not.toHaveBeenCalled();
    expect(lookupUnison).not.toHaveBeenCalled();
    expect((await lookup(path, "user_alice", enabled)).status).toBe(200);
    expect(lookupLyrics).toHaveBeenCalledExactlyOnceWith(recording, expect.any(AbortSignal));
  });

  it("allows only a configured Clerk identity and forwards provider retry status", async () => {
    const lookupLyrics = vi.fn<NonNullable<ApiServices["lookupLyrics"]>>(() =>
      Promise.resolve({ kind: "rate_limited", retryAfterSeconds: 8 }));
    const dependencies = { ...services, lookupLyrics };
    const path = "/api/lyrics/lookup";
    expect((await handleApi(request(path, undefined, options), configured, dependencies)).status).toBe(401);
    expect((await handleApi(request(path, token("user_bob"), options), configured, dependencies)).status).toBe(403);
    expect((await handleApi(request(path, token("user_alice"), options), env, dependencies)).status).toBe(503);
    expect(lookupLyrics).not.toHaveBeenCalled();
    const response = await handleApi(request(path, token("user_alice"), options), configured, dependencies);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ kind: "rate_limited", retryAfterSeconds: 8 });
    lookupLyrics.mockResolvedValueOnce({ kind: "timeout" });
    const timedOut = await handleApi(request(path, token("user_alice"), options), configured, dependencies);
    expect(timedOut.status).toBe(504);
    expect(await timedOut.json()).toEqual({ kind: "timeout" });
  });

  it.each([
    ["/api/lyrics/unison", false],
    ["/api/lyrics/unison?include=untimed-annotations", true],
  ])("preserves the synchronized Unison response for %s", async (path, includesAnnotations) => {
    const configured = { ...env, LYRIC_LOOKUP_USER_ID: "user_alice", ENABLE_UNISON_LOOKUP: "true" };
    const annotation = { id: "note", text: "Quiet bay", language: "en", lane: { id: "en", kind: "translation" } } as const;
    const line = { kind: "line", id: "cue", text: "静かな湾", startMs: 1000, endMs: 3000 } as const;
    const reply = { kind: "match", id: 17, format: "ttml",
      lyrics: { kind: "timed", lines: [line], untimedAnnotations: [annotation] },
      credit: { videoId: "abcdefghijk", displayName: "Fixture contributor", keyId: "fixture" },
    } satisfies Awaited<ReturnType<NonNullable<ApiServices["lookupUnison"]>>>;
    const lookupUnison = vi.fn<NonNullable<ApiServices["lookupUnison"]>>().mockResolvedValue(reply);
    const response = await handleApi(request(path, token("user_alice"), {
      ...options, body: JSON.stringify({ isrc: "USABC2412345", title: "Title", artist: "Artist", durationMs: 5000 }),
    }), configured, { ...services, lookupUnison });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ ...reply,
      lyrics: { kind: "timed", lines: [line], ...(includesAnnotations ? { untimedAnnotations: [annotation] } : {}) },
    });
  });

  it("protects Unison behind a separate opt-in and normalizes only an exact recording request", async () => {
    const path = "/api/lyrics/unison";
    const unison = { ...env, LYRIC_LOOKUP_USER_ID: "user_alice", ENABLE_UNISON_LOOKUP: "true" };
    const lookupUnison = vi.fn<NonNullable<ApiServices["lookupUnison"]>>(() =>
      Promise.resolve({ kind: "pending", retryAfterSeconds: 4 }));
    const dependencies = { ...services, lookupUnison };
    const recording = { isrc: "us-abc-24-12345", title: "Title", artist: "Artist", durationMs: 5000 };
    const send = (value: object, id: string) => request(path, token(id), {
      ...options, body: JSON.stringify(value),
    });
    expect((await handleApi(request(path, undefined, options), unison, dependencies)).status).toBe(401);
    expect((await handleApi(send(recording, "user_bob"), unison, dependencies)).status).toBe(403);
    expect((await handleApi(send(recording, "user_alice"), configured, dependencies)).status).toBe(503);
    expect((await handleApi(send({ ...recording, isrc: "wrong" }, "user_alice"), unison, dependencies)).status).toBe(400);
    expect((await handleApi(send({ ...recording, videoUrl: "https://example.invalid" }, "user_alice"), unison, dependencies)).status).toBe(400);
    expect((await handleApi(send({ ...recording, cache: { etag: "*" } }, "user_alice"), unison, dependencies)).status).toBe(400);
    expect(lookupUnison).not.toHaveBeenCalled();
    const response = await handleApi(send(recording, "user_alice"), unison, dependencies);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("4");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ kind: "pending", retryAfterSeconds: 4 });
    expect(lookupUnison.mock.calls[0]?.[0]).toEqual({ ...recording, isrc: "USABC2412345" });
    lookupUnison.mockResolvedValueOnce({ kind: "unchanged" });
    const conditional = await handleApi(send({ ...recording, cache: { etag: '"fixture"' } }, "user_alice"), unison, dependencies);
    expect(conditional.status).toBe(200);
    expect(conditional.headers.get("cache-control")).toBe("no-store");
    expect(await conditional.json()).toEqual({ kind: "unchanged" });
    expect(lookupUnison.mock.calls[1]?.[0].cache).toEqual({ etag: '"fixture"' });
    lookupUnison.mockResolvedValueOnce({ kind: "timeout" });
    const timedOut = await handleApi(send(recording, "user_alice"), unison, dependencies);
    expect(timedOut.status).toBe(504);
    expect(await timedOut.json()).toEqual({ kind: "timeout" });
  });
});
