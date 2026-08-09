CREATE TABLE "simulation_scene_object_states" (
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE cascade,
  "object_key" varchar(100) NOT NULL,
  "position" jsonb NOT NULL,
  "state" jsonb NOT NULL,
  "held_by_character_id" uuid REFERENCES "simulation_characters"("id") ON DELETE set null,
  "state_version" integer DEFAULT 0 NOT NULL CHECK ("state_version" >= 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_scene_object_states_pk" PRIMARY KEY ("room_id", "object_key")
);
CREATE INDEX "simulation_scene_object_states_holder_idx" ON "simulation_scene_object_states" ("held_by_character_id");
INSERT INTO "simulation_scene_object_states" (
  "room_id", "object_key", "position", "state", "held_by_character_id", "state_version"
)
SELECT
  scenes."room_id",
  object_value->>'key',
  object_value->'position',
  object_value->'state',
  CASE
    WHEN object_value->'state'->>'carriedByCharacterId' ~ '^[0-9a-fA-F-]{36}$'
      THEN (object_value->'state'->>'carriedByCharacterId')::uuid
    ELSE NULL
  END,
  0
FROM "simulation_room_scenes" AS scenes,
LATERAL jsonb_array_elements(scenes."definition"->'objects') AS object_value;
