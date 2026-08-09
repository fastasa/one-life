CREATE TABLE "simulation_character_observation_memories" (
  "observer_character_id" uuid NOT NULL,
  "target_character_id" uuid NOT NULL,
  "observed_sex" varchar(16) NOT NULL,
  "apparent_age_minimum_years" integer NOT NULL,
  "apparent_age_maximum_years" integer NOT NULL,
  "recognized_at_world_time" timestamp with time zone NOT NULL,
  "rules_version" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_character_observation_memories_pkey" PRIMARY KEY("observer_character_id", "target_character_id"),
  CONSTRAINT "simulation_character_observation_memories_observer_character_id_simulation_characters_id_fk" FOREIGN KEY ("observer_character_id") REFERENCES "public"."simulation_characters"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "simulation_character_observation_memories_target_character_id_simulation_characters_id_fk" FOREIGN KEY ("target_character_id") REFERENCES "public"."simulation_characters"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "simulation_character_observation_memories_sex_check" CHECK ("observed_sex" in ('female', 'male')),
  CONSTRAINT "simulation_character_observation_memories_age_min_check" CHECK ("apparent_age_minimum_years" between 0 and 150),
  CONSTRAINT "simulation_character_observation_memories_age_max_check" CHECK ("apparent_age_maximum_years" between 0 and 150),
  CONSTRAINT "simulation_character_observation_memories_age_order_check" CHECK ("apparent_age_minimum_years" <= "apparent_age_maximum_years"),
  CONSTRAINT "simulation_character_observation_memories_rules_check" CHECK ("rules_version" > 0)
);
--> statement-breakpoint
CREATE INDEX "simulation_character_observation_memories_target_idx" ON "simulation_character_observation_memories" USING btree ("target_character_id");
