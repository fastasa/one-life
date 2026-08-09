CREATE TABLE "simulation_character_controls" (
  "character_id" uuid PRIMARY KEY NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "control_mode" varchar(24) NOT NULL CHECK ("control_mode" IN ('player_direct', 'autonomous')),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX "simulation_character_controls_life_id_idx" ON "simulation_character_controls" ("life_id");
--> statement-breakpoint
CREATE TABLE "simulation_character_profiles" (
  "character_id" uuid PRIMARY KEY NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "expression_notes" text DEFAULT '' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "simulation_character_spatial_states" (
  "character_id" uuid PRIMARY KEY NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE cascade,
  "x_meters" double precision NOT NULL,
  "y_meters" double precision NOT NULL,
  "facing_degrees" double precision NOT NULL CHECK ("facing_degrees" >= 0 AND "facing_degrees" < 360),
  "occupancy_radius_meters" double precision NOT NULL CHECK ("occupancy_radius_meters" > 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX "simulation_character_spatial_states_room_id_idx" ON "simulation_character_spatial_states" ("room_id");
--> statement-breakpoint
CREATE TABLE "simulation_character_skills" (
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "skill_key" varchar(64) NOT NULL,
  "level" integer NOT NULL CHECK ("level" BETWEEN 0 AND 20),
  "experience" double precision DEFAULT 0 NOT NULL CHECK ("experience" >= 0),
  "talent" varchar(24) NOT NULL CHECK ("talent" IN ('ordinary', 'gifted', 'exceptional')),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("character_id", "skill_key")
);
--> statement-breakpoint
CREATE TABLE "simulation_character_decision_tendencies" (
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "tendency_key" varchar(32) NOT NULL,
  "value" double precision NOT NULL CHECK ("value" BETWEEN 0 AND 100),
  "confidence" double precision NOT NULL CHECK ("confidence" BETWEEN 0 AND 100),
  "source_version" varchar(64) NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("character_id", "tendency_key"),
  CHECK ("tendency_key" IN ('trust','riskTolerance','autonomy','compassion','socialApproach','discipline'))
);
--> statement-breakpoint
CREATE TABLE "simulation_character_body_parts" (
  "id" uuid PRIMARY KEY NOT NULL,
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "definition_key" varchar(64) NOT NULL,
  "parent_part_id" uuid,
  "development" double precision NOT NULL CHECK ("development" BETWEEN 0 AND 100),
  "integrity" double precision NOT NULL CHECK ("integrity" BETWEEN 0 AND 100),
  "length_mm" double precision,
  "width_mm" double precision,
  "thickness_mm" double precision,
  "weight_grams" double precision,
  "present" boolean DEFAULT true NOT NULL,
  "generated_by_version" varchar(64) NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  UNIQUE ("character_id", "definition_key")
);
CREATE INDEX "simulation_character_body_parts_character_id_idx" ON "simulation_character_body_parts" ("character_id");
ALTER TABLE "simulation_character_body_parts" ADD CONSTRAINT "simulation_character_body_parts_parent_part_id_fk" FOREIGN KEY ("parent_part_id") REFERENCES "simulation_character_body_parts"("id") ON DELETE restrict;
--> statement-breakpoint
CREATE TABLE "simulation_character_body_conditions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "body_part_id" uuid NOT NULL REFERENCES "simulation_character_body_parts"("id") ON DELETE cascade,
  "condition_key" varchar(32) NOT NULL CHECK ("condition_key" IN ('bruise','laceration','fracture','sprain','burn','infection','amputation','pain','unconscious','fatigue')),
  "affected_tissue_key" varchar(64),
  "severity" double precision NOT NULL CHECK ("severity" BETWEEN 0 AND 100),
  "pain" double precision NOT NULL CHECK ("pain" BETWEEN 0 AND 100),
  "bleeding_rate_ml_per_min" double precision NOT NULL CHECK ("bleeding_rate_ml_per_min" >= 0),
  "infection_level" double precision NOT NULL CHECK ("infection_level" BETWEEN 0 AND 100),
  "started_at" timestamptz NOT NULL,
  "resolved_at" timestamptz,
  "source_event_id" uuid NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX "simulation_character_body_conditions_character_id_idx" ON "simulation_character_body_conditions" ("character_id");
--> statement-breakpoint
INSERT INTO "simulation_character_controls" ("character_id", "life_id", "control_mode")
SELECT c."id", c."life_id", CASE WHEN l."protagonist_character_id" = c."id" THEN 'player_direct' ELSE 'autonomous' END
FROM "simulation_characters" c JOIN "life_instances" l ON l."id" = c."life_id"
ON CONFLICT ("character_id") DO NOTHING;
INSERT INTO "simulation_character_profiles" ("character_id", "expression_notes")
SELECT "id", '' FROM "simulation_characters" ON CONFLICT ("character_id") DO NOTHING;
INSERT INTO "simulation_character_spatial_states" ("character_id", "room_id", "x_meters", "y_meters", "facing_degrees", "occupancy_radius_meters")
SELECT c."id", r."id",
  CASE WHEN l."protagonist_character_id" = c."id" THEN 1.5 ELSE 8.2 END,
  CASE WHEN l."protagonist_character_id" = c."id" THEN 1.5 ELSE 6.8 END,
  CASE WHEN l."protagonist_character_id" = c."id" THEN 45 ELSE 225 END,
  0.28
FROM "simulation_characters" c
JOIN "life_instances" l ON l."id" = c."life_id"
JOIN LATERAL (SELECT "id" FROM "simulation_rooms" WHERE "life_id" = c."life_id" ORDER BY "created_at", "id" LIMIT 1) r ON true
ON CONFLICT ("character_id") DO NOTHING;
