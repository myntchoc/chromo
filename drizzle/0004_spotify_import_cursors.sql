CREATE TABLE "spotify_import_cursors" (
	"key_hash" text PRIMARY KEY NOT NULL,
	"encrypted_state" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "spotify_import_cursors_expiry" ON "spotify_import_cursors" USING btree ("expires_at");