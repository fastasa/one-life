CREATE TABLE "simulation_movement_paths" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "actor_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE cascade,
  "mode" varchar(16) NOT NULL CHECK ("mode" IN ('walk','run')),
  "start" jsonb NOT NULL,
  "requested_target" jsonb NOT NULL,
  "resolved_target" jsonb NOT NULL,
  "points" jsonb NOT NULL,
  "grid_cells" jsonb NOT NULL,
  "estimated_world_seconds" double precision NOT NULL CHECK ("estimated_world_seconds" > 0),
  "base_speed_meters_per_second" double precision NOT NULL CHECK ("base_speed_meters_per_second" > 0),
  "status" varchar(24) NOT NULL CHECK ("status" IN ('planned','active','completed','invalidated')),
  "navigation_projection_hash" varchar(64) NOT NULL,
  "rules_version" integer NOT NULL CHECK ("rules_version" > 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX "simulation_movement_paths_life_id_idx" ON "simulation_movement_paths" ("life_id");
CREATE INDEX "simulation_movement_paths_actor_id_idx" ON "simulation_movement_paths" ("actor_id");
--> statement-breakpoint
ALTER TABLE "simulation_running_actions" ADD COLUMN "path_id" uuid;
ALTER TABLE "simulation_running_actions" ADD CONSTRAINT "simulation_running_actions_path_id_simulation_movement_paths_id_fk" FOREIGN KEY ("path_id") REFERENCES "simulation_movement_paths"("id") ON DELETE restrict;
