CREATE TABLE "email_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clerk_user_id" text,
	"template_key" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"provider_message_id" text,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_events_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "email_events_provider_message_id_unique" UNIQUE("provider_message_id"),
	CONSTRAINT "email_status" CHECK ("email_events"."status" in ('pending', 'accepted', 'delivered', 'bounced', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"clerk_user_id" text PRIMARY KEY NOT NULL,
	"preferences_version" integer DEFAULT 1 NOT NULL,
	"prefer_word_sync" boolean DEFAULT true NOT NULL,
	"provider_priority" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"manual_lyric_offset_ms" integer DEFAULT 0 NOT NULL,
	"reduced_motion" boolean DEFAULT false NOT NULL,
	"theme_intensity" text DEFAULT 'auto' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "preference_offset_range" CHECK ("user_preferences"."manual_lyric_offset_ms" between -30000 and 30000),
	CONSTRAINT "preference_theme_intensity" CHECK ("user_preferences"."theme_intensity" in ('auto', 'low', 'high')),
	CONSTRAINT "preference_provider_priority_type" CHECK (jsonb_typeof("user_preferences"."provider_priority") = 'array')
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"clerk_user_id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"outcome" text NOT NULL,
	CONSTRAINT "webhook_events_provider_provider_event_id_unique" UNIQUE("provider","provider_event_id"),
	CONSTRAINT "webhook_provider" CHECK ("webhook_events"."provider" in ('clerk', 'resend')),
	CONSTRAINT "webhook_outcome" CHECK ("webhook_events"."outcome" in ('received', 'processed', 'ignored', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_clerk_user_id_user_profiles_clerk_user_id_fk" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."user_profiles"("clerk_user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_clerk_user_id_user_profiles_clerk_user_id_fk" FOREIGN KEY ("clerk_user_id") REFERENCES "public"."user_profiles"("clerk_user_id") ON DELETE cascade ON UPDATE no action;