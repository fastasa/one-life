CREATE TABLE "simulation_world_clocks" (
  "life_id" uuid PRIMARY KEY NOT NULL,
  "world_time" timestamptz NOT NULL,
  "selected_rate_permille" integer DEFAULT 1000 NOT NULL,
  "auto_pause_during_interaction" boolean DEFAULT false NOT NULL,
  "fixed_step_milliseconds" integer DEFAULT 100 NOT NULL,
  "rules_version" integer DEFAULT 1 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_world_clocks_rate_check" CHECK ("selected_rate_permille" in (0, 500, 1000, 1500, 2000)),
  CONSTRAINT "simulation_world_clocks_step_check" CHECK ("fixed_step_milliseconds" > 0),
  CONSTRAINT "simulation_world_clocks_rules_version_check" CHECK ("rules_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "simulation_world_clocks" ADD CONSTRAINT "simulation_world_clocks_life_id_life_instances_id_fk" FOREIGN KEY ("life_id") REFERENCES "life_instances"("id") ON DELETE cascade;
--> statement-breakpoint
INSERT INTO "simulation_world_clocks" ("life_id", "world_time")
SELECT "id", "created_at" FROM "life_instances"
ON CONFLICT ("life_id") DO NOTHING;
