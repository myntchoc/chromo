CREATE TABLE "typography_discovery_misses" (
	"key" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "typography_provider_windows" (
	"provider_id" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"last_request_at" timestamp with time zone NOT NULL,
	"requests" integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX "typography_discovery_misses_expiry" ON "typography_discovery_misses" USING btree ("expires_at");