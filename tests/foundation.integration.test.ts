import { generateKeyPairSync, sign } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { verifyMigrationTarget } from "../scripts/neon-migration-target";
import { handleApi, type ApiServices } from "../server/api";
import { authenticate } from "../server/auth";
import { createRepository } from "../server/db/repository";
import { resendTestMailer } from "../server/email";
import { type Env, parseAuthEnv, parseDatabaseEnv } from "../server/env";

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
  it("reapplies the versioned schema without duplicating the migration", async () => {
    await migrate(db, { migrationsFolder: "./drizzle" });
    const result = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from drizzle.__drizzle_migrations`,
    );
    expect(result.rows).toEqual([{ count: 1 }]);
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
    expect(await created.json()).toMatchObject({ preferencesVersion: 1, reducedMotion: true });
    const updated = await patch(alice, { manualLyricOffsetMs: -600 });
    expect(await updated.json()).toMatchObject({ preferencesVersion: 2, reducedMotion: true, manualLyricOffsetMs: -600 });
    expect((await patch(bob, { userId: "user_alice", reducedMotion: false })).status).toBe(400);

    const other = await handleApi(request("/api/preferences?userId=user_alice", bob), env, services);
    expect(await other.json()).toMatchObject({ preferencesVersion: 0, reducedMotion: false, manualLyricOffsetMs: 0 });
    const concurrent = await Promise.all([patch(alice, { themeIntensity: "low" }), patch(alice, { preferWordSync: false })]);
    expect(concurrent.map((response) => response.status)).toEqual([200, 200]);
    const saved = await handleApi(request("/api/preferences", alice), env, services);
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
