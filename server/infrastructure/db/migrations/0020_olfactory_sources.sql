ALTER TABLE "simulation_character_senses"
  ADD COLUMN "olfactory_sensitivity" double precision NOT NULL DEFAULT 50;
--> statement-breakpoint
ALTER TABLE "simulation_character_senses"
  ADD CONSTRAINT "simulation_character_senses_olfactory_sensitivity_check"
  CHECK ("olfactory_sensitivity" BETWEEN 0 AND 100);
--> statement-breakpoint
CREATE TABLE "simulation_odor_sources" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE cascade,
  "source_kind" varchar(24) NOT NULL,
  "source_entity_id" uuid REFERENCES "world_entities"("id") ON DELETE cascade,
  "x_meters" double precision,
  "y_meters" double precision,
  "odor_key" varchar(48) NOT NULL,
  "initial_intensity" double precision NOT NULL,
  "applied_at_world_time" timestamptz NOT NULL,
  "decay_per_world_minute" double precision NOT NULL,
  "transmission_factor" double precision DEFAULT 1 NOT NULL,
  "rules_version" integer NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_odor_sources_kind_check" CHECK ("source_kind" IN ('entity','environment')),
  CONSTRAINT "simulation_odor_sources_intensity_check" CHECK ("initial_intensity" BETWEEN 0 AND 100),
  CONSTRAINT "simulation_odor_sources_decay_check" CHECK ("decay_per_world_minute" > 0 AND "decay_per_world_minute" <= 100),
  CONSTRAINT "simulation_odor_sources_transmission_check" CHECK ("transmission_factor" BETWEEN 0 AND 1),
  CONSTRAINT "simulation_odor_sources_rules_check" CHECK ("rules_version" > 0),
  CONSTRAINT "simulation_odor_sources_shape_check" CHECK (
    ("source_kind" = 'entity' AND "source_entity_id" IS NOT NULL AND "x_meters" IS NULL AND "y_meters" IS NULL)
    OR ("source_kind" = 'environment' AND "source_entity_id" IS NULL AND "x_meters" IS NOT NULL AND "y_meters" IS NOT NULL)
  )
);
--> statement-breakpoint
CREATE INDEX "simulation_odor_sources_life_room_idx" ON "simulation_odor_sources" ("life_id", "room_id");
--> statement-breakpoint
CREATE INDEX "simulation_odor_sources_entity_idx" ON "simulation_odor_sources" ("source_entity_id");
