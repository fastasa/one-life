ALTER TABLE "simulation_world_clocks" ADD COLUMN "automatic_pause_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE "simulation_running_actions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "actor_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE cascade,
  "action_key" varchar(64) NOT NULL,
  "idempotency_key" varchar(120) NOT NULL,
  "status" varchar(24) NOT NULL CHECK ("status" IN ('planned','running','interrupted','failed','completed')),
  "occupied_channels" jsonb NOT NULL,
  "progress" double precision DEFAULT 0 NOT NULL CHECK ("progress" BETWEEN 0 AND 1),
  "duration_world_seconds" double precision NOT NULL CHECK ("duration_world_seconds" > 0),
  "input" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "started_at_world_time" timestamptz NOT NULL,
  "last_advanced_at_world_time" timestamptz NOT NULL,
  "ended_at_world_time" timestamptz,
  "interrupt_policy_key" varchar(64) NOT NULL,
  "reason_code" varchar(100),
  "rules_version" integer NOT NULL CHECK ("rules_version" > 0),
  "checkpoint_version" integer DEFAULT 0 NOT NULL CHECK ("checkpoint_version" >= 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX "simulation_running_actions_life_id_idx" ON "simulation_running_actions" ("life_id");
CREATE INDEX "simulation_running_actions_actor_id_idx" ON "simulation_running_actions" ("actor_id");
CREATE UNIQUE INDEX "simulation_running_actions_life_idempotency_idx" ON "simulation_running_actions" ("life_id", "idempotency_key");
