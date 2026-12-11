import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { z } from "zod";
import { handleApi } from "../server/api";
import { createRepository } from "../server/db/repository";
import { typographyEditions } from "../server/db/schema";
import { typographyRepository } from "../server/db/typography";
import { edition, profileResponse, releaseReference } from "../shared/typography";
import { importRelease } from "./typography";

const [labelsPath, outputPath, ...metadataPaths] = process.argv.slice(2);
if (!labelsPath || !outputPath) {
  throw new Error("Pass an expected labels file and a prediction output path.");
}

const lookupCases = z.array(z.object({
  id: z.string(),
  references: z.array(releaseReference).min(1).max(8),
})).parse(JSON.parse(await readFile(labelsPath, "utf8")));
const metadataOnly = z.object({
  release: z.object({
    key: edition.shape.key,
    title: edition.shape.title,
    artist: edition.shape.artist,
    edition: edition.shape.edition,
    references: edition.shape.references,
    evidence: edition.shape.evidence,
    artworkHash: z.null(),
  }).strict(),
}).strict();

const engine = new PGlite();
try {
  const db = drizzle(engine);
  await migrate(db, { migrationsFolder: "drizzle" });
  for (const filename of [
    "charli-xcx-brat-2024.json",
    "charli-xcx-brat-2024-expanded.json",
    "taylor-swift-the-life-of-a-showgirl-2025.json",
  ]) {
    await importRelease(db, `typography/knowledge/${filename}`);
  }
  if (metadataPaths.length) {
    const editions = await db.select({ key: typographyEditions.key }).from(typographyEditions);
    const keys = new Set(editions.map(({ key }) => key));
    const directory = await mkdtemp(join(tmpdir(), "chromo-metadata-replay-"));
    try {
      const validatedPath = join(directory, "release.json");
      for (const path of metadataPaths) {
        const metadata = metadataOnly.parse(JSON.parse(await readFile(path, "utf8")));
        const { key } = metadata.release;
        if (keys.has(key)) throw new Error(`Metadata replay edition already exists: ${key}`);
        keys.add(key);
        await writeFile(validatedPath, JSON.stringify(metadata));
        await importRelease(db, validatedPath);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  const origin = "http://localhost:8788";
  const env = {
    APP_ENV: "local",
    APP_URL: origin,
    ALLOWED_ORIGINS: origin,
    DATABASE_URL: "postgresql://fixture:fixture@ep-test.neon.tech/chromo?sslmode=require",
    NEON_DATABASE_HOST: "ep-test.neon.tech",
  };
  const services = {
    authenticate: async () => null,
    repository: () => createRepository(db),
    typography: () => typographyRepository(db),
    mailer: () => { throw new Error("Unexpected mail operation"); },
  };

  const observations = [];
  for (const { id, references } of lookupCases) {
    const url = new URL("/api/typography/profile", origin);
    for (const reference of references) {
      url.searchParams.append("provider", reference.provider);
      url.searchParams.append("id", reference.id);
    }
    const response = await handleApi(new Request(url), env, services);
    if (!response.ok) throw new Error(`Lookup ${id} failed with HTTP ${response.status}`);
    observations.push({ id, ...z.object({ profile: profileResponse.nullable() }).parse(await response.json()) });
  }
  await writeFile(outputPath, `${JSON.stringify(observations, null, 2)}\n`);
} finally {
  await engine.close();
}
