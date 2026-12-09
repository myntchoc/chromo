import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { defaultPreferences, type Preferences } from "../../shared/contracts";
import type { SongOverrideValues } from "../../shared/song-overrides";

export const profiles = pgTable("user_profiles", {
  clerkUserId: text("clerk_user_id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const preferences = pgTable("user_preferences", {
  clerkUserId: text("clerk_user_id").primaryKey().references(() => profiles.clerkUserId, { onDelete: "cascade" }),
  preferencesVersion: integer("preferences_version").notNull().default(1),
  preferWordSync: boolean("prefer_word_sync").notNull().default(defaultPreferences.preferWordSync),
  providerPriority: jsonb("provider_priority").$type<string[]>().notNull().default(defaultPreferences.providerPriority),
  manualLyricOffsetMs: integer("manual_lyric_offset_ms").notNull().default(defaultPreferences.manualLyricOffsetMs),
  reducedMotion: boolean("reduced_motion").notNull().default(defaultPreferences.reducedMotion),
  themeIntensity: text("theme_intensity").$type<Preferences["themeIntensity"]>().notNull().default(defaultPreferences.themeIntensity),
  highContrast: boolean("high_contrast").notNull().default(defaultPreferences.highContrast),
  preferReadingFont: boolean("prefer_reading_font").notNull().default(defaultPreferences.preferReadingFont),
  disabledLyricProviders: jsonb("disabled_lyric_providers").$type<Preferences["disabledLyricProviders"]>()
    .notNull().default(defaultPreferences.disabledLyricProviders),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("preference_offset_range", sql`${table.manualLyricOffsetMs} between -30000 and 30000`),
  check("preference_theme_intensity", sql`${table.themeIntensity} in ('auto', 'low', 'high')`),
  check("preference_provider_priority_type", sql`jsonb_typeof(${table.providerPriority}) = 'array'`),
  check("preference_disabled_lyric_providers_type", sql`jsonb_typeof(${table.disabledLyricProviders}) = 'array'`),
]);

export const songOverrides = pgTable("user_song_overrides", {
  clerkUserId: text("clerk_user_id").primaryKey().references(() => profiles.clerkUserId, { onDelete: "cascade" }),
  overrides: jsonb().$type<SongOverrideValues>().notNull().default({}),
}, (table) => [check("song_overrides_object", sql`jsonb_typeof(${table.overrides}) = 'object'`)]);

export const spotifyImportCursors = pgTable("spotify_import_cursors", {
  keyHash: text("key_hash").primaryKey(),
  encryptedState: text("encrypted_state").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [index("spotify_import_cursors_expiry").on(table.expiresAt)]);

export const webhookEvents = pgTable("webhook_events", {
  id: uuid().primaryKey().defaultRandom(),
  provider: text().notNull(),
  providerEventId: text("provider_event_id").notNull(),
  eventType: text("event_type").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  outcome: text().notNull(),
}, (table) => [
  unique().on(table.provider, table.providerEventId),
  check("webhook_provider", sql`${table.provider} in ('clerk', 'resend')`),
  check("webhook_outcome", sql`${table.outcome} in ('received', 'processed', 'ignored', 'failed')`),
]);

export const emailEvents = pgTable("email_events", {
  id: uuid().primaryKey().defaultRandom(),
  clerkUserId: text("clerk_user_id").references(() => profiles.clerkUserId, { onDelete: "set null" }),
  templateKey: text("template_key").notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  providerMessageId: text("provider_message_id").unique(),
  status: text({ enum: ["pending", "accepted", "delivered", "bounced", "failed"] }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("email_status", sql`${table.status} in ('pending', 'accepted', 'delivered', 'bounced', 'failed')`),
]);
