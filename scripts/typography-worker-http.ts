import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { Client } from "@neondatabase/serverless";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-serverless";
import { typographyEditions, typographyJobs } from "../server/db/schema";
import { typographyModelVersion } from "../server/db/typography-job";
import { parseDatabaseEnv } from "../server/env";
import { consumeTypography, readTypographyCatalogVersion } from "./typography";

const token = process.env.TYPOGRAPHY_WORKER_TOKEN;
const database = parseDatabaseEnv({
  DATABASE_URL: process.env.TYPOGRAPHY_DATABASE_URL,
  NEON_DATABASE_HOST: process.env.TYPOGRAPHY_NEON_DATABASE_HOST,
});
if (!token || !/^[A-Za-z0-9_-]{43,128}$/.test(token) || !database.success) {
  throw new Error("Invalid typography worker configuration");
}

const digest = (value: string) => createHash("sha256").update(value).digest();
const expectedAuthorization = digest(`Bearer ${token}`);
const catalog = process.env.TYPOGRAPHY_WORKER_CATALOG ?? "/catalog";
const catalogVersion = await readTypographyCatalogVersion(catalog);
const artwork = process.env.TYPOGRAPHY_WORKER_ARTWORK ?? "/artwork";
const connectionString = database.data.DATABASE_URL;
let processing = false;

const server = createServer(async (request, response) => {
  const respond = (status: number) => response.writeHead(status, { "cache-control": "no-store" }).end();
  const route = request.url?.match(/^\/process(?:\/([a-f0-9]{64}))?$/);
  if (request.method !== "POST" || !route) return respond(404);
  const jobId = route[1];
  if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expectedAuthorization)) return respond(401);
  if (request.headers["transfer-encoding"] || Number(request.headers["content-length"] ?? 0) !== 0) {
    return respond(400);
  }
  if (processing) return respond(429);

  processing = true;
  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    const db = drizzle({ client });
    await consumeTypography(db, catalog, catalogVersion, artwork, 1, fetch, "remote", jobId);
    if (jobId) {
      const [pending] = await db.select({
        availableAt: typographyJobs.availableAt,
        catalog: typographyJobs.catalogVersion,
        model: typographyJobs.modelVersion,
      }).from(typographyJobs)
        .innerJoin(typographyEditions, eq(typographyEditions.key, typographyJobs.editionKey))
        .where(and(
          eq(typographyJobs.id, jobId),
          sql`${typographyJobs.status} in ('pending', 'retryable', 'processing')`,
          sql`jsonb_typeof(${typographyEditions.artworkGrant}->'remote') = 'object'`,
        ));
      if (pending) {
        if (pending.catalog !== catalogVersion || pending.model !== typographyModelVersion) return respond(503);
        response.setHeader("retry-after", Math.max(1, Math.ceil((pending.availableAt.getTime() - Date.now()) / 1_000)));
        return respond(409);
      }
    }
    return respond(204);
  } catch {
    console.error(JSON.stringify({ event: "typography_worker_invocation_failed" }));
    return respond(503);
  } finally {
    await client.end().catch(() => {});
    processing = false;
  }
});
server.listen(Number(process.env.PORT ?? 80), "0.0.0.0");
