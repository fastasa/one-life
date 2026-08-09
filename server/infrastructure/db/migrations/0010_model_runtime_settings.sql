CREATE TABLE "model_provider_presets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"provider_type" varchar(40) NOT NULL,
	"base_url" text,
	"api_key_ciphertext" text,
	"model" varchar(160) NOT NULL,
	"timeout_milliseconds" integer DEFAULT 120000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_provider_presets_provider_check" CHECK ("model_provider_presets"."provider_type" in ('openai-compatible','codex-subscription')),
	CONSTRAINT "model_provider_presets_timeout_check" CHECK ("model_provider_presets"."timeout_milliseconds" between 1000 and 600000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "model_provider_presets_name_unique" ON "model_provider_presets" USING btree ("name");
--> statement-breakpoint
CREATE TABLE "model_usage_settings" (
	"pipeline" varchar(32) PRIMARY KEY NOT NULL,
	"preset_id" uuid,
	"model" varchar(160),
	"reasoning_effort" varchar(24),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_usage_settings_pipeline_check" CHECK ("model_usage_settings"."pipeline" in ('action_translator','character_reply')),
	CONSTRAINT "model_usage_settings_effort_check" CHECK ("model_usage_settings"."reasoning_effort" is null or "model_usage_settings"."reasoning_effort" in ('minimal','low','medium','high','xhigh'))
);
--> statement-breakpoint
ALTER TABLE "model_usage_settings" ADD CONSTRAINT "model_usage_settings_preset_id_model_provider_presets_id_fk" FOREIGN KEY ("preset_id") REFERENCES "public"."model_provider_presets"("id") ON DELETE set null ON UPDATE no action;
