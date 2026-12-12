import { and, eq, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { ReleaseEdition } from "../../shared/typography";
import { readBoundedJson } from "../read-json";
import { typographySourceChecks } from "./schema";
import { typographyProviderRateGate } from "./typography-provider-state";

const searchResult = z.object({
  results: z.array(z.object({
    title: z.string().max(500),
    url: z.url({ protocol: /^https?$/ }).max(2_000),
  })).max(8),
});

export async function checkTypographySources(
  db: PgDatabase<PgQueryResultHKT>, release: ReleaseEdition, key: string, fetcher = fetch,
): Promise<boolean> {
  // Search with catalog metadata only and store links for review. This path never writes typography knowledge.
  const query = `"${release.artist}" "${release.title}" ${release.edition} album title typeface design packaging`;
  const lease = crypto.randomUUID();
  const fingerprint = JSON.stringify([query, release.references]);
  const nextCheckAt = sql`statement_timestamp() + interval '30 seconds'`;
  const [reserved] = await db.insert(typographySourceChecks)
    .values({ editionKey: release.key, fingerprint, lease, nextCheckAt })
    .onConflictDoUpdate({
      target: typographySourceChecks.editionKey,
      set: { fingerprint, lease, nextCheckAt, checkedAt: null, sources: [] },
      setWhere: sql`${typographySourceChecks.nextCheckAt} <= statement_timestamp() or
        ${typographySourceChecks.fingerprint} <> ${fingerprint}`,
    }).returning({ lease: typographySourceChecks.lease });
  if (!reserved) {
    const [current] = await db.select({ lease: typographySourceChecks.lease })
      .from(typographySourceChecks).where(eq(typographySourceChecks.editionKey, release.key));
    return !current?.lease;
  }

  const signal = AbortSignal.timeout(5_000);
  const allowed = await typographyProviderRateGate(db, 900, "month")("tavily", 0, signal);
  let sources: z.infer<typeof searchResult>["results"] | undefined;
  if (allowed) {
    try {
      const response = await fetcher("https://api.tavily.com/search", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query, search_depth: "basic", auto_parameters: false, max_results: 8 }),
        redirect: "error",
        signal,
      });
      if (response.ok) {
        const result = searchResult.safeParse(await readBoundedJson(response, 256 * 1024));
        if (result.success) sources = result.data.results;
      } else {
        await response.body?.cancel();
      }
    } catch {
      // An unavailable search provider must not prevent recognition.
    }
  }
  const [saved] = await db.update(typographySourceChecks).set({
    lease: null,
    checkedAt: sources ? sql`statement_timestamp()` : null,
    nextCheckAt: sql`statement_timestamp() + ${sources ? "30 days" : "1 hour"}::interval`,
    sources: sources ?? [],
  }).where(and(eq(typographySourceChecks.editionKey, release.key), eq(typographySourceChecks.lease, lease)))
    .returning({ lease: typographySourceChecks.lease });
  return Boolean(saved);
}
