import { and, eq, gt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { DiscoveryMissStore, ProviderRateLimitGate } from "../typography-knowledge-providers";
import { typographyDiscoveryMisses, typographyProviderWindows } from "./schema";

type Database = PgDatabase<PgQueryResultHKT>;

export function typographyProviderRateGate(db: Database, hourlyLimit: number): ProviderRateLimitGate {
  if (!Number.isSafeInteger(hourlyLimit) || hourlyLimit < 1 || hourlyLimit > 2_147_483_647) {
    throw new RangeError("The provider hourly limit must be a positive database integer");
  }
  return async (providerId, minimumIntervalMs, signal) => {
    if (signal.aborted) return false;
    const windowStart = sql`date_trunc('hour', statement_timestamp(), 'UTC')`;
    const [reserved] = await db.insert(typographyProviderWindows)
      .values({ providerId, windowStart, lastRequestAt: sql`statement_timestamp()`, requests: 1 })
      .onConflictDoUpdate({
        target: typographyProviderWindows.providerId,
        set: {
          windowStart,
          lastRequestAt: sql`statement_timestamp()`,
          requests: sql`case when ${typographyProviderWindows.windowStart} < ${windowStart}
            then 1 else ${typographyProviderWindows.requests} + 1 end`,
        },
        setWhere: and(
          sql`${typographyProviderWindows.lastRequestAt} + ${minimumIntervalMs} * interval '1 millisecond' <= statement_timestamp()`,
          sql`(${typographyProviderWindows.windowStart} < ${windowStart}
            or ${typographyProviderWindows.requests} < ${hourlyLimit})`,
        ),
      }).returning({ id: typographyProviderWindows.providerId });
    return Boolean(reserved) && !signal.aborted;
  };
}

async function missKey(fingerprint: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function typographyDiscoveryMissStore(db: Database): DiscoveryMissStore {
  return {
    async has(fingerprint) {
      const [row] = await db.select({ key: typographyDiscoveryMisses.key }).from(typographyDiscoveryMisses)
        .where(and(eq(typographyDiscoveryMisses.key, await missKey(fingerprint)),
          gt(typographyDiscoveryMisses.expiresAt, sql`statement_timestamp()`)));
      return Boolean(row);
    },
    async save(fingerprint, ttlMs) {
      const key = await missKey(fingerprint);
      const expiresAt = sql`statement_timestamp() + ${ttlMs}::double precision * interval '1 millisecond'`;
      await db.insert(typographyDiscoveryMisses).values({ key, expiresAt }).onConflictDoUpdate({
        target: typographyDiscoveryMisses.key,
        set: { expiresAt: sql`greatest(${typographyDiscoveryMisses.expiresAt}, ${expiresAt})` },
      });
      await db.execute(sql`
        delete from typography_discovery_misses where key in (
          select key from typography_discovery_misses where expires_at <= statement_timestamp()
          order by expires_at limit 128
        )
      `);
    },
  };
}
