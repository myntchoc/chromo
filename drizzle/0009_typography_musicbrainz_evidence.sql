CREATE TABLE "typography_musicbrainz_evidence" (
	"edition_key" text PRIMARY KEY NOT NULL,
	"fingerprint" text NOT NULL,
	"observation" jsonb NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "typography_musicbrainz_evidence" ADD CONSTRAINT "typography_musicbrainz_evidence_edition_key_typography_editions_key_fk" FOREIGN KEY ("edition_key") REFERENCES "public"."typography_editions"("key") ON DELETE cascade ON UPDATE no action;