CREATE TABLE "simulation_character_senses" (
  "character_id" uuid PRIMARY KEY NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "field_of_view_degrees" double precision NOT NULL CHECK ("field_of_view_degrees" BETWEEN 10 AND 360),
  "max_vision_meters" double precision NOT NULL CHECK ("max_vision_meters" > 0),
  "vision_sensitivity" double precision NOT NULL CHECK ("vision_sensitivity" BETWEEN 0 AND 100),
  "hearing_sensitivity" double precision NOT NULL CHECK ("hearing_sensitivity" BETWEEN 0 AND 100),
  "rules_version" integer NOT NULL CHECK ("rules_version" > 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
INSERT INTO "simulation_character_senses" (
  "character_id", "field_of_view_degrees", "max_vision_meters",
  "vision_sensitivity", "hearing_sensitivity", "rules_version"
)
SELECT "id", 120, 12, 50, 50, 1 FROM "simulation_characters";
--> statement-breakpoint
CREATE TABLE "simulation_sound_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE cascade,
  "source_character_id" uuid REFERENCES "simulation_characters"("id") ON DELETE set null,
  "position" jsonb NOT NULL,
  "strength" double precision NOT NULL CHECK ("strength" BETWEEN 0 AND 100),
  "category" varchar(64) NOT NULL,
  "facts_by_tier" jsonb NOT NULL,
  "spoken_content" text,
  "started_at_world_time" timestamptz NOT NULL,
  "duration_world_seconds" double precision NOT NULL CHECK ("duration_world_seconds" > 0),
  "alert_level" integer NOT NULL CHECK ("alert_level" BETWEEN 0 AND 3),
  "rules_version" integer NOT NULL CHECK ("rules_version" > 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX "simulation_sound_events_life_room_time_idx" ON "simulation_sound_events" ("life_id", "room_id", "started_at_world_time");
--> statement-breakpoint
CREATE TABLE "simulation_perception_snapshots" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "actor_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE cascade,
  "world_time" timestamptz NOT NULL,
  "trigger" jsonb NOT NULL,
  "visible_facts" jsonb NOT NULL,
  "audible_facts" jsonb NOT NULL,
  "permitted_intent_keys" jsonb NOT NULL,
  "deduplication_hash" varchar(64) NOT NULL,
  "rules_version" integer NOT NULL CHECK ("rules_version" > 0),
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX "simulation_perception_snapshots_actor_time_idx" ON "simulation_perception_snapshots" ("actor_id", "world_time");
CREATE INDEX "simulation_perception_snapshots_dedup_idx" ON "simulation_perception_snapshots" ("actor_id", "deduplication_hash");
