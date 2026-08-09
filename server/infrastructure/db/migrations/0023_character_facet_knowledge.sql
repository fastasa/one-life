CREATE TABLE "simulation_character_facet_knowledge" (
  "observer_character_id" uuid NOT NULL,
  "target_character_id" uuid NOT NULL,
  "facet_key" varchar(120) NOT NULL,
  "knowledge_level" integer NOT NULL,
  "observed_component_keys" jsonb NOT NULL,
  "observed_facts" jsonb NOT NULL,
  "source_kinds" jsonb NOT NULL,
  "source_references" jsonb NOT NULL,
  "first_observed_at_world_time" timestamp with time zone NOT NULL,
  "last_observed_at_world_time" timestamp with time zone NOT NULL,
  "rules_version" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_character_facet_knowledge_pkey" PRIMARY KEY("observer_character_id", "target_character_id", "facet_key"),
  CONSTRAINT "simulation_character_facet_knowledge_observer_character_id_simulation_characters_id_fk" FOREIGN KEY ("observer_character_id") REFERENCES "public"."simulation_characters"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "simulation_character_facet_knowledge_target_character_id_simulation_characters_id_fk" FOREIGN KEY ("target_character_id") REFERENCES "public"."simulation_characters"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "simulation_character_facet_knowledge_level_check" CHECK ("knowledge_level" between 1 and 3),
  CONSTRAINT "simulation_character_facet_knowledge_rules_check" CHECK ("rules_version" > 0)
);
--> statement-breakpoint
CREATE INDEX "simulation_character_facet_knowledge_target_idx" ON "simulation_character_facet_knowledge" USING btree ("target_character_id", "facet_key");
