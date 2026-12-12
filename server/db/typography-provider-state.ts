import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { and, eq, gt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { DiscoveryMissStore, ProviderRateLimitGate } from "../typography-knowledge-providers";
import { musicBrainzLookupEvidence, type MusicBrainzEvidenceStore } from "../typography-musicbrainz";
import { typographyDiscoveryMisses, typographyMusicBrainzEvidence, typographyProviderWindows } from "./schema";

type Database = PgDatabase<PgQueryResultHKT>;

export function neonTypographyProviderRateGate(url: string) {
  return typographyProviderRateGate(drizzle(neon(url, { fetchOptions: { redirect: "error" } })), 3_600);
}

export function typographyProviderRateGate(db: Database, limit: number, interval: "hour" | "month" = "hour"): ProviderRateLimitGate {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 2_147_483_647) {
    throw new RangeError("The provider limit must be a positive database integer");
  }
  return async (providerId, minimumIntervalMs, signal) => {
    if (signal.aborted) return false;
    const windowStart = sql`date_trunc(${interval}, statement_timestamp(), 'UTC')`;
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
            or ${typographyProviderWindows.requests} < ${limit})`,
        ),
      }).returning({ id: typographyProviderWindows.providerId });
    return Boolean(reserved) && !signal.aborted;
  };
}

async function fingerprintHash(fingerprint: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fingerprint));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function typographyDiscoveryMissStore(db: Database): DiscoveryMissStore {
  return {
    async has(fingerprint) {
      const [row] = await db.select({ key: typographyDiscoveryMisses.key }).from(typographyDiscoveryMisses)
        .where(and(eq(typographyDiscoveryMisses.key, await fingerprintHash(fingerprint)),
          gt(typographyDiscoveryMisses.expiresAt, sql`statement_timestamp()`)));
      return Boolean(row);
    },
    async save(fingerprint, ttlMs) {
      const key = await fingerprintHash(fingerprint);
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

export async function readLatestMusicBrainzEvidence(db: Database, editionKey: string) {
  const [row] = await db.select({ observation: typographyMusicBrainzEvidence.observation })
    .from(typographyMusicBrainzEvidence).where(eq(typographyMusicBrainzEvidence.editionKey, editionKey));
  return row ? musicBrainzLookupEvidence.parse(row.observation) : null;
}

export function typographyMusicBrainzEvidenceStore(db: Database, editionKey: string): MusicBrainzEvidenceStore {
  return {
    async read(fingerprint) {
      const [saved] = await db.select({ observation: typographyMusicBrainzEvidence.observation })
        .from(typographyMusicBrainzEvidence).where(and(
          eq(typographyMusicBrainzEvidence.editionKey, editionKey),
          eq(typographyMusicBrainzEvidence.fingerprint, await fingerprintHash(fingerprint)),
          gt(typographyMusicBrainzEvidence.savedAt, sql`statement_timestamp() - interval '1 hour'`),
        ));
      return saved ? musicBrainzLookupEvidence.parse(saved.observation) : undefined;
    },
    async save(fingerprint, observation) {
      const value = { fingerprint: await fingerprintHash(fingerprint), observation, savedAt: sql`statement_timestamp()` };
      await db.insert(typographyMusicBrainzEvidence).values({ editionKey, ...value }).onConflictDoUpdate({
        target: typographyMusicBrainzEvidence.editionKey,
        set: value,
      });
    },
  };
}
