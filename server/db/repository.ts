import { neon } from "@neondatabase/serverless";
import { and, eq, getTableColumns, gt, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { defaultPreferences, type Preferences, type PreferencesPatch, type UserId } from "../../shared/contracts";
import type { SavedPlaylist } from "../../shared/playlists";
import type { SavedSongOverrides, SongOverridePatch } from "../../shared/song-overrides";
import { emailEvents, preferences, profiles, savedPlaylists, songOverrides, spotifyImportCursors } from "./schema";

export type SavedPreferences = Preferences & { preferencesVersion: number; updatedAt: Date | null };
export type EmailStatus = typeof emailEvents.$inferSelect.status;

export interface Repository {
  ensureProfile(owner: UserId): Promise<Date>;
  getPreferences(owner: UserId): Promise<SavedPreferences>;
  updatePreferences(owner: UserId, patch: PreferencesPatch): Promise<SavedPreferences>;
  listSavedPlaylists(owner: UserId, after?: string): Promise<SavedPlaylist[]>;
  savePlaylist(owner: UserId, item: SavedPlaylist): Promise<void>;
  deleteSavedPlaylist(owner: UserId, key: string): Promise<void>;
  getSongOverrides(owner: UserId): Promise<SavedSongOverrides>;
  saveSongOverrides(owner: UserId, changes: SongOverridePatch, initialize?: true): Promise<SavedSongOverrides>;
  saveSpotifyCursor(keyHash: string, encryptedState: string, expiresAt: Date): Promise<void>;
  consumeSpotifyCursor(keyHash: string): Promise<string | undefined>;
  reserveTestEmail(owner: UserId, key: string): Promise<{ created: boolean; status: EmailStatus }>;
  recordTestEmail(key: string, outcome: { status: "accepted"; messageId: string } | { status: "failed" }): Promise<void>;
}

const { clerkUserId: _ownerColumn, ...preferenceColumns } = getTableColumns(preferences);
const { clerkUserId: _profileOwnerColumn, createdAt } = getTableColumns(profiles);

export function neonRepository(url: string) {
  return createRepository(drizzle(neon(url, { fetchOptions: { redirect: "error" } })));
}

export function createRepository(db: PgDatabase<PgQueryResultHKT>): Repository {
  async function ensureProfile(owner: UserId) {
    const [created] = await db.insert(profiles).values({ clerkUserId: owner }).onConflictDoNothing()
      .returning({ createdAt });
    if (created) return created.createdAt;
    const [existing] = await db.select({ createdAt }).from(profiles).where(eq(profiles.clerkUserId, owner));
    if (!existing) throw new Error("Profile disappeared before it could be read");
    return existing.createdAt;
  }
  async function getSongOverrides(owner: UserId): Promise<SavedSongOverrides> {
    const [saved] = await db.select({ overrides: songOverrides.overrides }).from(songOverrides)
      .where(eq(songOverrides.clerkUserId, owner));
    return { initialized: Boolean(saved), overrides: saved?.overrides ?? {} };
  }
  return {
    ensureProfile,
    getSongOverrides,
    async listSavedPlaylists(owner, after) {
      return db.select({ key: savedPlaylists.key, playlist: savedPlaylists.playlist })
        .from(savedPlaylists).where(and(eq(savedPlaylists.owner, owner), after ? gt(savedPlaylists.key, after) : undefined))
        .orderBy(savedPlaylists.key).limit(11);
    },
    async savePlaylist(owner, item) {
      await ensureProfile(owner);
      await db.insert(savedPlaylists).values({ owner, ...item }).onConflictDoUpdate({
        target: [savedPlaylists.owner, savedPlaylists.key], set: { playlist: item.playlist },
      });
    },
    async deleteSavedPlaylist(owner, key) {
      await db.delete(savedPlaylists).where(and(eq(savedPlaylists.owner, owner), eq(savedPlaylists.key, key)));
    },
    async saveSongOverrides(owner, changes, initialize) {
      await ensureProfile(owner);
      const patch = sql`${JSON.stringify(changes)}::jsonb`;
      const insert = db.insert(songOverrides).values({ clerkUserId: owner, overrides: sql`jsonb_strip_nulls(${patch})` });
      const query = initialize ? insert.onConflictDoNothing({ target: songOverrides.clerkUserId }) : insert.onConflictDoUpdate({
        target: songOverrides.clerkUserId,
        set: { overrides: sql`jsonb_strip_nulls(${songOverrides.overrides} || ${patch})` },
      });
      const [saved] = await query.returning({ overrides: songOverrides.overrides });
      return saved ? { initialized: true, overrides: saved.overrides } : getSongOverrides(owner);
    },
    async getPreferences(owner) {
      const [saved] = await db.select(preferenceColumns).from(preferences)
        .where(eq(preferences.clerkUserId, owner));
      return saved ?? { ...defaultPreferences, preferencesVersion: 0, updatedAt: null };
    },
    async updatePreferences(owner, patch) {
      await ensureProfile(owner);
      const [saved] = await db.insert(preferences).values({ ...patch, clerkUserId: owner })
        .onConflictDoUpdate({
          target: preferences.clerkUserId,
          set: { ...patch, preferencesVersion: sql`${preferences.preferencesVersion} + 1`, updatedAt: sql`now()` },
        }).returning(preferenceColumns);
      if (!saved) throw new Error("Preference update returned no record");
      return saved;
    },
    async saveSpotifyCursor(keyHash, encryptedState, expiresAt) {
      await db.delete(spotifyImportCursors).where(lte(spotifyImportCursors.expiresAt, sql`now()`));
      await db.insert(spotifyImportCursors).values({ keyHash, encryptedState, expiresAt });
    },
    async consumeSpotifyCursor(keyHash) {
      const [record] = await db.delete(spotifyImportCursors)
        .where(and(eq(spotifyImportCursors.keyHash, keyHash), gt(spotifyImportCursors.expiresAt, sql`now()`)))
        .returning({ encryptedState: spotifyImportCursors.encryptedState });
      return record?.encryptedState;
    },
    async reserveTestEmail(owner, key) {
      await ensureProfile(owner);
      const [claimed] = await db.insert(emailEvents).values({
        clerkUserId: owner,
        idempotencyKey: key,
        templateKey: "integration-test",
        status: "pending",
      }).onConflictDoNothing({ target: emailEvents.idempotencyKey }).returning({ status: emailEvents.status });
      if (claimed) return { created: true, status: claimed.status };
      const [existing] = await db.select({ status: emailEvents.status }).from(emailEvents)
        .where(eq(emailEvents.idempotencyKey, key));
      if (!existing) throw new Error("Email reservation disappeared before it could be read");
      return { created: false, status: existing.status };
    },
    async recordTestEmail(key, outcome) {
      await db.update(emailEvents).set({
        status: outcome.status,
        providerMessageId: outcome.status === "accepted" ? outcome.messageId : null,
        updatedAt: sql`now()`,
      }).where(eq(emailEvents.idempotencyKey, key));
    },
  };
}
