import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { Client } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { assetHash } from "../shared/typography";
import { parseDatabaseEnv } from "../server/env";
import { consumeTypography } from "./typography";

const token = process.env.TYPOGRAPHY_WORKER_TOKEN;
const catalogVersion = assetHash.parse(process.env.TYPOGRAPHY_WORKER_CATALOG_VERSION);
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
const artwork = process.env.TYPOGRAPHY_WORKER_ARTWORK ?? "/artwork";
const connectionString = database.data.DATABASE_URL;
let processing = false;

const server = createServer(async (request, response) => {
  const respond = (status: number) => response.writeHead(status, { "cache-control": "no-store" }).end();
  if (request.method !== "POST" || request.url !== "/process") return respond(404);
  if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expectedAuthorization)) return respond(401);
  if (request.headers["transfer-encoding"] || Number(request.headers["content-length"] ?? 0) !== 0) {
    return respond(400);
  }
  if (processing) return respond(429);

  processing = true;
  const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
  try {
    await client.connect();
    await consumeTypography(drizzle({ client }), catalog, catalogVersion, artwork, 1);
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
