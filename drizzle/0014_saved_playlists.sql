CREATE TABLE "user_saved_playlists" (
	"owner" text NOT NULL,
	"key" uuid NOT NULL,
	"playlist" jsonb NOT NULL,
	CONSTRAINT "user_saved_playlists_owner_key_pk" PRIMARY KEY("owner","key")
);
--> statement-breakpoint
ALTER TABLE "user_saved_playlists" ADD CONSTRAINT "user_saved_playlists_owner_user_profiles_clerk_user_id_fk" FOREIGN KEY ("owner") REFERENCES "public"."user_profiles"("clerk_user_id") ON DELETE cascade ON UPDATE no action;