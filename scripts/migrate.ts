import { Client } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import { verifyMigrationTarget } from "./neon-migration-target";

const target = process.argv[2];
if (target !== "development" && target !== "preview") {
  console.error("Choose the development or preview migration command.");
  process.exit(1);
}

let connectionString: string;
try {
  connectionString = await verifyMigrationTarget(target, process.env);
} catch (error) {
  const message = error instanceof Error && [
    "Set NEON_PROJECT_ID", "Use a direct Neon hostname", "Could not verify Neon",
    "Unsupported or repeated Neon migration URL option", "Connection hostname is not", "Only the non-default",
  ].some((prefix) => error.message.startsWith(prefix)) ? error.message : "Could not verify Neon branch metadata.";
  console.error(message);
  process.exit(1);
}

const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
try {
  await client.connect();
  const lock = await client.query<{ locked: boolean }>("select pg_try_advisory_lock(923051280) as locked");
  if (!lock.rows[0]?.locked) {
    console.error(`A Chromo migration is already running on the ${target} branch.`);
    process.exitCode = 1;
  } else {
    await migrate(drizzle({ client }), { migrationsFolder: "./drizzle" });
    const journal = await client.query<{ count: string }>(
      "select count(*) from drizzle.__drizzle_migrations",
    );
    console.log(`Neon ${target} branch migrated. Applied migrations: ${journal.rows[0]?.count}.`);
  }
} catch {
  console.error("Non-production migration failed. Check connection, permissions and the migration journal.");
  process.exitCode = 1;
} finally {
  await client.end();
}
