ALTER TABLE "simulation_characters"
  DROP CONSTRAINT "simulation_characters_creation_mode_check";

ALTER TABLE "simulation_characters"
  ADD CONSTRAINT "simulation_characters_creation_mode_check"
  CHECK ("creation_mode" IN ('developer_defined', 'random_generated', 'random_birth'));
--> statement-breakpoint
CREATE TABLE "simulation_character_facets" (
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "facet_key" varchar(120) NOT NULL,
  "payload" jsonb NOT NULL,
  "generator_version" varchar(80) NOT NULL,
  "sub_seed" varchar(240) NOT NULL,
  "basis_component_keys" jsonb NOT NULL,
  "basis_domain_keys" jsonb NOT NULL,
  "materialized_by" varchar(32) NOT NULL,
  "materialized_at_world_time" timestamptz NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY ("character_id", "facet_key"),
  CONSTRAINT "simulation_character_facets_materialized_by_check"
    CHECK ("materialized_by" IN ('simulation','developer','migration','authored_anchor'))
);
--> statement-breakpoint
CREATE INDEX "simulation_character_facets_character_id_idx"
  ON "simulation_character_facets" ("character_id");
