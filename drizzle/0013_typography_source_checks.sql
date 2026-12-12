CREATE TABLE "typography_source_checks" (
	"edition_key" text PRIMARY KEY NOT NULL,
	"fingerprint" text NOT NULL,
	"lease" uuid,
	"next_check_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "typography_source_checks" ADD CONSTRAINT "typography_source_checks_edition_key_typography_editions_key_fk" FOREIGN KEY ("edition_key") REFERENCES "public"."typography_editions"("key") ON DELETE cascade ON UPDATE no action;