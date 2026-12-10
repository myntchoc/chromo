ALTER TABLE "typography_jobs" ADD COLUMN "role_scope" text[] DEFAULT ARRAY['album-title', 'artist-name']::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "typography_jobs" ADD CONSTRAINT "typography_job_role_scope" CHECK (cardinality("typography_jobs"."role_scope") between 1 and 2
    and "typography_jobs"."role_scope" <@ ARRAY['album-title', 'artist-name']::text[]);