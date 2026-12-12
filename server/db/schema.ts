import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { defaultPreferences, type Preferences } from "../../shared/contracts";
import type { MusicBrainzLookupEvidence } from "../typography-musicbrainz";
import type { ExportedPlaylist } from "../../shared/playlists";
import type { SongOverrideValues } from "../../shared/song-overrides";
import type { AlbumTypographyProfile, CorrectionRejection, KnowledgeClaim, LetteringAsset, Recognition, ReleaseEdition, TypographyFeedback, TypographyOverride, TypographyRecognitionRole, TypographyRole } from "../../shared/typography";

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

export const savedPlaylists = pgTable("user_saved_playlists", {
  owner: text().notNull().references(() => profiles.clerkUserId, { onDelete: "cascade" }),
  key: uuid().notNull(),
  playlist: jsonb().$type<ExportedPlaylist>().notNull(),
}, (table) => [primaryKey({ columns: [table.owner, table.key] })]);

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

export const typographyCatalog = pgTable("typography_catalog", {
  key: text().primaryKey(),
  entry: jsonb().$type<Record<string, unknown>>().notNull(),
  catalogVersion: text("catalog_version").notNull(),
  renderHash: text("render_hash"),
  noticeHash: text("notice_hash"),
  active: boolean().notNull().default(true),
});

export const typographyAssets = pgTable("typography_assets", {
  hash: text().primaryKey(),
  contentType: text("content_type").notNull(),
  bytesBase64: text("bytes_base64").notNull(),
}, (table) => [check("typography_asset_mime", sql`${table.contentType} in ('font/woff2', 'text/plain', 'image/png', 'image/svg+xml')`)]);

export const typographyEditions = pgTable("typography_editions", {
  key: text().primaryKey(),
  release: jsonb().$type<ReleaseEdition>().notNull(),
  artworkGrant: jsonb("artwork_grant").$type<Record<string, unknown>>(),
  active: boolean().notNull().default(true),
});

export const typographyReferences = pgTable("typography_references", {
  key: text().primaryKey(),
  editionKey: text("edition_key").notNull().references(() => typographyEditions.key, { onDelete: "cascade" }),
}, (table) => [index("typography_references_edition").on(table.editionKey)]);

export const typographyJobs = pgTable("typography_jobs", {
  id: text().primaryKey(),
  editionKey: text("edition_key").notNull().references(() => typographyEditions.key, { onDelete: "cascade" }),
  artworkHash: text("artwork_hash").notNull(),
  roleScope: text("role_scope").array().$type<TypographyRecognitionRole[]>().notNull()
    .default(sql`ARRAY['album-title', 'artist-name']::text[]`),
  modelVersion: text("model_version").notNull(),
  catalogVersion: text("catalog_version").notNull(),
  status: text({ enum: ["pending", "processing", "completed", "failed", "retryable", "unsupported", "restricted", "stale"] }).notNull(),
  attempts: integer().notNull().default(0),
  lease: text(),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  dispatchAfter: timestamp("dispatch_after", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  result: jsonb().$type<Recognition>(),
}, (table) => [
  index("typography_jobs_queue").on(table.status, table.availableAt),
  index("typography_jobs_edition").on(table.editionKey, table.updatedAt),
  check("typography_job_attempts", sql`${table.attempts} between 0 and 3`),
  check("typography_job_role_scope", sql`cardinality(${table.roleScope}) between 1 and 2
    and ${table.roleScope} <@ ARRAY['album-title', 'artist-name']::text[]`),
  check("typography_job_status", sql`${table.status} in ('pending', 'processing', 'completed', 'failed', 'retryable', 'unsupported', 'restricted', 'stale')`),
]);

export const typographyKnowledge = pgTable("typography_knowledge", {
  id: text().primaryKey(),
  editionKey: text("edition_key").notNull().references(() => typographyEditions.key, { onDelete: "cascade" }),
  claim: jsonb().$type<KnowledgeClaim>().notNull(),
  active: boolean().notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("typography_knowledge_edition").on(table.editionKey)]);

export const typographyLettering = pgTable("typography_lettering", {
  id: text().primaryKey(),
  editionKey: text("edition_key").notNull().references(() => typographyEditions.key, { onDelete: "cascade" }),
  hash: text().references(() => typographyAssets.hash),
  lettering: jsonb().$type<LetteringAsset>().notNull(),
  active: boolean().notNull().default(true),
}, (table) => [index("typography_lettering_edition").on(table.editionKey)]);

export const typographyProfiles = pgTable("typography_profiles", {
  id: text().primaryKey(),
  editionKey: text("edition_key").notNull().references(() => typographyEditions.key, { onDelete: "cascade" }),
  profile: jsonb().$type<AlbumTypographyProfile>().notNull(),
  savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("typography_profiles_edition").on(table.editionKey, table.savedAt)]);

export const typographyOverrides = pgTable("typography_overrides", {
  owner: text().notNull().references(() => profiles.clerkUserId, { onDelete: "cascade" }),
  editionKey: text("edition_key").notNull(),
  role: text().$type<TypographyRole>().notNull(),
  version: integer().notNull(),
  value: jsonb().$type<TypographyOverride>(),
  savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.owner, table.editionKey, table.role, table.version] })]);

export const typographyFeedback = pgTable("typography_feedback", {
  id: uuid().primaryKey().defaultRandom(),
  owner: text().notNull().references(() => profiles.clerkUserId, { onDelete: "cascade" }),
  report: jsonb().$type<TypographyFeedback>().notNull(),
  rejection: jsonb().$type<CorrectionRejection>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("typography_feedback_owner").on(table.owner, table.createdAt)]);

export const typographyProviderWindows = pgTable("typography_provider_windows", {
  providerId: text("provider_id").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  lastRequestAt: timestamp("last_request_at", { withTimezone: true }).notNull(),
  requests: integer().notNull(),
});

export const typographyDiscoveryMisses = pgTable("typography_discovery_misses", {
  key: text().primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [index("typography_discovery_misses_expiry").on(table.expiresAt)]);

export const typographySourceChecks = pgTable("typography_source_checks", {
  editionKey: text("edition_key").primaryKey().references(() => typographyEditions.key, { onDelete: "cascade" }),
  fingerprint: text().notNull(),
  lease: uuid(),
  nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  sources: jsonb().$type<{ title: string; url: string }[]>().notNull().default([]),
});

export const typographyMusicBrainzEvidence = pgTable("typography_musicbrainz_evidence", {
  editionKey: text("edition_key").primaryKey().references(() => typographyEditions.key, { onDelete: "cascade" }),
  fingerprint: text().notNull(),
  observation: jsonb().$type<MusicBrainzLookupEvidence>().notNull(),
  savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
});
