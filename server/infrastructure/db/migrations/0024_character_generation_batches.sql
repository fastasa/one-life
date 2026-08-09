CREATE TABLE "simulation_character_generation_batches" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL,
  "idempotency_key" varchar(120) NOT NULL,
  "batch_seed" varchar(240) NOT NULL,
  "specification" jsonb NOT NULL,
  "character_ids" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_character_generation_batches_life_id_life_instances_id_fk" FOREIGN KEY ("life_id") REFERENCES "public"."life_instances"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "simulation_character_generation_batches_life_key_unique" ON "simulation_character_generation_batches" USING btree ("life_id", "idempotency_key");
--> statement-breakpoint
CREATE TABLE "simulation_character_generation_anchors" (
  "character_id" uuid PRIMARY KEY NOT NULL,
  "species_key" varchar(40) NOT NULL,
  "foundation_state" varchar(24) NOT NULL,
  "first_facet_key" varchar(120) NOT NULL,
  "command_constraints" jsonb NOT NULL,
  "private_tags" jsonb NOT NULL,
  "batch_id" uuid,
  "batch_index" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_character_generation_anchors_character_id_simulation_characters_id_fk" FOREIGN KEY ("character_id") REFERENCES "public"."simulation_characters"("id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "simulation_character_generation_anchors_batch_id_simulation_character_generation_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."simulation_character_generation_batches"("id") ON DELETE set null ON UPDATE no action,
  CONSTRAINT "simulation_character_generation_anchors_species_check" CHECK ("species_key" = 'human'),
  CONSTRAINT "simulation_character_generation_anchors_state_check" CHECK ("foundation_state" in ('draft','active')),
  CONSTRAINT "simulation_character_generation_anchors_batch_index_check" CHECK ("batch_index" is null or "batch_index" >= 0)
);
--> statement-breakpoint
CREATE INDEX "simulation_character_generation_anchors_batch_idx" ON "simulation_character_generation_anchors" USING btree ("batch_id", "batch_index");
