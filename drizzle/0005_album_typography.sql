CREATE TABLE "typography_assets" (
	"hash" text PRIMARY KEY NOT NULL,
	"content_type" text NOT NULL,
	"bytes_base64" text NOT NULL,
	CONSTRAINT "typography_asset_mime" CHECK ("typography_assets"."content_type" in ('font/woff2', 'text/plain', 'image/png', 'image/svg+xml'))
);
--> statement-breakpoint
CREATE TABLE "typography_catalog" (
	"key" text PRIMARY KEY NOT NULL,
	"entry" jsonb NOT NULL,
	"catalog_version" text NOT NULL,
	"render_hash" text,
	"notice_hash" text,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "typography_editions" (
	"key" text PRIMARY KEY NOT NULL,
	"release" jsonb NOT NULL,
	"artwork_grant" jsonb,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "typography_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner" text NOT NULL,
	"report" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "typography_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"edition_key" text NOT NULL,
	"artwork_hash" text NOT NULL,
	"model_version" text NOT NULL,
	"catalog_version" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease" text,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"result" jsonb,
	CONSTRAINT "typography_job_attempts" CHECK ("typography_jobs"."attempts" between 0 and 3),
	CONSTRAINT "typography_job_status" CHECK ("typography_jobs"."status" in ('pending', 'processing', 'completed', 'failed', 'retryable', 'unsupported', 'restricted', 'stale'))
);
--> statement-breakpoint
CREATE TABLE "typography_knowledge" (
	"id" text PRIMARY KEY NOT NULL,
	"edition_key" text NOT NULL,
	"claim" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "typography_lettering" (
	"id" text PRIMARY KEY NOT NULL,
	"edition_key" text NOT NULL,
	"hash" text,
	"lettering" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "typography_overrides" (
	"owner" text NOT NULL,
	"edition_key" text NOT NULL,
	"role" text NOT NULL,
	"version" integer NOT NULL,
	"value" jsonb,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "typography_overrides_owner_edition_key_role_version_pk" PRIMARY KEY("owner","edition_key","role","version")
);
--> statement-breakpoint
CREATE TABLE "typography_profiles" (
	"id" text PRIMARY KEY NOT NULL,
	"edition_key" text NOT NULL,
	"profile" jsonb NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "typography_references" (
	"key" text PRIMARY KEY NOT NULL,
	"edition_key" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "typography_feedback" ADD CONSTRAINT "typography_feedback_owner_user_profiles_clerk_user_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."user_profiles"("clerk_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "typography_jobs" ADD CONSTRAINT "typography_jobs_edition_key_typography_editions_key_fk" FOREIGN KEY ("edition_key") REFERENCES "public"."typography_editions"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "typography_knowledge" ADD CONSTRAINT "typography_knowledge_edition_key_typography_editions_key_fk" FOREIGN KEY ("edition_key") REFERENCES "public"."typography_editions"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "typography_lettering" ADD CONSTRAINT "typography_lettering_edition_key_typography_editions_key_fk" FOREIGN KEY ("edition_key") REFERENCES "public"."typography_editions"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "typography_lettering" ADD CONSTRAINT "typography_lettering_hash_typography_assets_hash_fk" FOREIGN KEY ("hash") REFERENCES "public"."typography_assets"("hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "typography_overrides" ADD CONSTRAINT "typography_overrides_owner_user_profiles_clerk_user_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."user_profiles"("clerk_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "typography_profiles" ADD CONSTRAINT "typography_profiles_edition_key_typography_editions_key_fk" FOREIGN KEY ("edition_key") REFERENCES "public"."typography_editions"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "typography_references" ADD CONSTRAINT "typography_references_edition_key_typography_editions_key_fk" FOREIGN KEY ("edition_key") REFERENCES "public"."typography_editions"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "typography_feedback_owner" ON "typography_feedback" USING btree ("owner","created_at");--> statement-breakpoint
CREATE INDEX "typography_jobs_queue" ON "typography_jobs" USING btree ("status","available_at");--> statement-breakpoint
CREATE INDEX "typography_jobs_edition" ON "typography_jobs" USING btree ("edition_key","updated_at");--> statement-breakpoint
CREATE INDEX "typography_knowledge_edition" ON "typography_knowledge" USING btree ("edition_key");--> statement-breakpoint
CREATE INDEX "typography_lettering_edition" ON "typography_lettering" USING btree ("edition_key");--> statement-breakpoint
CREATE INDEX "typography_profiles_edition" ON "typography_profiles" USING btree ("edition_key","saved_at");--> statement-breakpoint
CREATE INDEX "typography_references_edition" ON "typography_references" USING btree ("edition_key");