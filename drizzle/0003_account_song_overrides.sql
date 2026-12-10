CREATE TABLE "user_song_overrides" (
	"clerk_user_id" text PRIMARY KEY NOT NULL,
	"overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "song_overrides_object" CHECK (jsonb_typeof("user_song_overrides"."overrides") = 'object')
);
--> statement-breakpoint
ALTER TABLE "user_song_overrides" ADD CONSTRAINT "user_song_overrides_clerk_user_id_user_profiles_clerk_user_id_fk" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."user_profiles"("clerk_user_id") ON DELETE cascade ON UPDATE no action;