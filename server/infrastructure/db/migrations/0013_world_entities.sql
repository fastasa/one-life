CREATE TABLE "world_entity_definitions" (
  "definition_key" varchar(120) NOT NULL,
  "definition_version" integer NOT NULL CHECK ("definition_version" > 0),
  "data" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "world_entity_definitions_pk" PRIMARY KEY ("definition_key", "definition_version")
);
--> statement-breakpoint
CREATE TABLE "world_entities" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE cascade,
  "definition_key" varchar(120) NOT NULL,
  "definition_version" integer NOT NULL,
  "instance_key" varchar(100) NOT NULL,
  "lifecycle" varchar(24) DEFAULT 'active' NOT NULL CHECK ("lifecycle" in ('active','removed','destroyed')),
  "revision" integer DEFAULT 0 NOT NULL CHECK ("revision" >= 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "world_entities_definition_fk"
    FOREIGN KEY ("definition_key", "definition_version")
    REFERENCES "world_entity_definitions"("definition_key", "definition_version") ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX "world_entities_life_instance_unique" ON "world_entities" ("life_id", "instance_key");
--> statement-breakpoint
CREATE INDEX "world_entities_life_id_idx" ON "world_entities" ("life_id");
--> statement-breakpoint
CREATE TABLE "world_entity_locations" (
  "entity_id" uuid PRIMARY KEY NOT NULL REFERENCES "world_entities"("id") ON DELETE cascade,
  "kind" varchar(24) NOT NULL CHECK ("kind" in ('in_space','in_entity')),
  "space_id" uuid REFERENCES "simulation_rooms"("id") ON DELETE cascade,
  "parent_entity_id" uuid REFERENCES "world_entities"("id") ON DELETE restrict,
  "relation" varchar(24) CHECK ("relation" is null or "relation" in ('contained','held','equipped','supported','attached')),
  "slot_key" varchar(100),
  "x_meters" double precision,
  "y_meters" double precision,
  "elevation_meters" double precision,
  "rotation_degrees" double precision,
  "relative_transform" jsonb,
  "location_version" integer DEFAULT 0 NOT NULL CHECK ("location_version" >= 0),
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "world_entity_locations_shape_check" CHECK (
    (
      "kind" = 'in_space'
      and "space_id" is not null
      and "parent_entity_id" is null
      and "relation" is null
      and "slot_key" is null
      and "x_meters" is not null
      and "y_meters" is not null
      and "elevation_meters" is not null
      and "rotation_degrees" is not null
      and "relative_transform" is null
    ) or (
      "kind" = 'in_entity'
      and "space_id" is null
      and "parent_entity_id" is not null
      and "relation" is not null
      and "x_meters" is null
      and "y_meters" is null
      and "elevation_meters" is null
      and "rotation_degrees" is null
    )
  )
);
--> statement-breakpoint
CREATE INDEX "world_entity_locations_space_idx" ON "world_entity_locations" ("space_id");
--> statement-breakpoint
CREATE INDEX "world_entity_locations_parent_idx" ON "world_entity_locations" ("parent_entity_id");
--> statement-breakpoint
CREATE TABLE "world_entity_component_states" (
  "entity_id" uuid NOT NULL REFERENCES "world_entities"("id") ON DELETE cascade,
  "component_key" varchar(64) NOT NULL CHECK ("component_key" in ('openable','container','discoverability')),
  "schema_version" integer NOT NULL CHECK ("schema_version" > 0),
  "component_revision" integer DEFAULT 0 NOT NULL CHECK ("component_revision" >= 0),
  "data" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "world_entity_component_states_pk" PRIMARY KEY ("entity_id", "component_key")
);
--> statement-breakpoint
CREATE INDEX "world_entity_component_states_component_idx" ON "world_entity_component_states" ("component_key");
--> statement-breakpoint
INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data") VALUES
(
  'first_room.cabinet',
  1,
  '{"typeKey":"furniture.cabinet.drawer","displayName":"带抽屉柜体","kind":"furniture","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":1.4,"heightMeters":0.6}},"physical":{"massKilograms":45,"movable":false,"gripMode":"not_movable"},"navigation":{"effect":"blocked","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.furniture.cabinet.v1","renderLayer":"objects"},"observable":{"characteristicSizeMeters":1.4,"silhouette":"靠墙的长方形柜体","dominantColors":["深棕色"],"tags":["furniture","storage"],"commonSalience":45,"facts":[{"factKey":"cabinet.presence","tier":"far","channel":"vision","contentKey":"cabinet.presence","conditionKeys":[]},{"factKey":"cabinet.drawer","tier":"medium","channel":"vision","contentKey":"cabinet.drawer","conditionKeys":[]},{"factKey":"cabinet.drawer_closed","tier":"near","channel":"vision","contentKey":"cabinet.drawer_closed","conditionKeys":["state.is_closed"]},{"factKey":"cabinet.drawer_open","tier":"near","channel":"vision","contentKey":"cabinet.drawer_open","conditionKeys":["state.is_open"]},{"factKey":"cabinet.wear","tier":"near","channel":"vision","contentKey":"cabinet.wear","conditionKeys":[]},{"factKey":"cabinet.handle_scratches","tier":"intimate","channel":"vision","contentKey":"cabinet.handle_scratches","conditionKeys":[]}]},"affordance":{"actionKeys":["open_entity","close_entity","search_container"]},"openable":{"openPartKey":"drawer"},"container":{"slotKeys":["drawer"]}}}'::jsonb
),
(
  'first_room.paper_note',
  1,
  '{"typeKey":"item.paper_note.folded","displayName":"折叠纸条","kind":"item","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":0.21,"heightMeters":0.15}},"physical":{"massKilograms":0.01,"movable":true,"gripMode":"one_hand"},"navigation":{"effect":"none","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.item.note.v1","renderLayer":"objects"},"observable":{"characteristicSizeMeters":0.21,"silhouette":"薄而扁的米白色纸片","dominantColors":["米白色"],"tags":["paper","readable","small_item"],"commonSalience":35,"facts":[{"factKey":"paper_note.presence","tier":"far","channel":"vision","contentKey":"paper_note.presence","conditionKeys":[]},{"factKey":"paper_note.folded","tier":"medium","channel":"vision","contentKey":"paper_note.folded","conditionKeys":["state.is_closed"]},{"factKey":"paper_note.unfolded","tier":"medium","channel":"vision","contentKey":"paper_note.unfolded","conditionKeys":["state.is_open"]},{"factKey":"paper_note.crease","tier":"near","channel":"vision","contentKey":"paper_note.crease","conditionKeys":[]},{"factKey":"paper_note.writing_present","tier":"intimate","channel":"vision","contentKey":"paper_note.writing_present","conditionKeys":["state.is_open"]},{"factKey":"paper_note.writing_legible","tier":"intimate","channel":"vision","contentKey":"paper_note.writing_legible","conditionKeys":["state.is_open","perception.manual_attention","skill.literacy"]}]},"affordance":{"actionKeys":["open_entity","close_entity"]},"openable":{"openPartKey":"fold"},"discoverability":{"hiddenUntilSearched":true}}}'::jsonb
)
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
WITH eligible_rooms AS (
  SELECT rooms."id" AS room_id, rooms."life_id"
  FROM "simulation_rooms" rooms
  JOIN "simulation_scene_object_states" cabinet
    ON cabinet."room_id" = rooms."id" AND cabinet."object_key" = 'cabinet'
  JOIN "simulation_scene_object_states" note
    ON note."room_id" = rooms."id" AND note."object_key" = 'paper_note'
  WHERE note."held_by_character_id" IS NULL
    AND abs((note."position"->>'xMeters')::double precision - 8.1) < 0.000001
    AND abs((note."position"->>'yMeters')::double precision - 7.45) < 0.000001
    AND coalesce((note."state"->>'opened')::boolean, false) = false
    AND NOT EXISTS (
      SELECT 1 FROM "simulation_running_actions" action
      WHERE action."life_id" = rooms."life_id"
        AND action."status" IN ('planned', 'running')
        AND action."input"->>'objectKey' IN ('cabinet', 'paper_note')
    )
)
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key", "lifecycle", "revision"
)
SELECT gen_random_uuid(), eligible_rooms.life_id, 'first_room.cabinet', 1, 'cabinet', 'active', 0
FROM eligible_rooms
ON CONFLICT ("life_id", "instance_key") DO NOTHING;
--> statement-breakpoint
WITH eligible_rooms AS (
  SELECT rooms."id" AS room_id, rooms."life_id"
  FROM "simulation_rooms" rooms
  JOIN "simulation_scene_object_states" note
    ON note."room_id" = rooms."id" AND note."object_key" = 'paper_note'
  WHERE note."held_by_character_id" IS NULL
    AND abs((note."position"->>'xMeters')::double precision - 8.1) < 0.000001
    AND abs((note."position"->>'yMeters')::double precision - 7.45) < 0.000001
    AND coalesce((note."state"->>'opened')::boolean, false) = false
    AND EXISTS (
      SELECT 1 FROM "world_entities" cabinet
      WHERE cabinet."life_id" = rooms."life_id" AND cabinet."instance_key" = 'cabinet'
    )
)
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key", "lifecycle", "revision"
)
SELECT gen_random_uuid(), eligible_rooms.life_id, 'first_room.paper_note', 1, 'paper_note', 'active', 0
FROM eligible_rooms
ON CONFLICT ("life_id", "instance_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform", "location_version"
)
SELECT cabinet_entity."id", 'in_space', room."id", NULL, NULL, NULL,
  (cabinet_state."position"->>'xMeters')::double precision,
  (cabinet_state."position"->>'yMeters')::double precision,
  0, 0, NULL, 0
FROM "world_entities" cabinet_entity
JOIN "simulation_rooms" room ON room."life_id" = cabinet_entity."life_id"
JOIN "simulation_scene_object_states" cabinet_state
  ON cabinet_state."room_id" = room."id" AND cabinet_state."object_key" = 'cabinet'
WHERE cabinet_entity."instance_key" = 'cabinet'
ON CONFLICT ("entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform", "location_version"
)
SELECT note_entity."id", 'in_entity', NULL, cabinet_entity."id", 'contained', 'drawer',
  NULL, NULL, NULL, NULL,
  '{"xMeters":-0.3,"yMeters":-0.45,"elevationMeters":0.65,"rotationDegrees":8}'::jsonb,
  0
FROM "world_entities" note_entity
JOIN "world_entities" cabinet_entity
  ON cabinet_entity."life_id" = note_entity."life_id" AND cabinet_entity."instance_key" = 'cabinet'
WHERE note_entity."instance_key" = 'paper_note'
ON CONFLICT ("entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_component_states" (
  "entity_id", "component_key", "schema_version", "component_revision", "data"
)
SELECT cabinet_entity."id", 'openable', 1, 0,
  jsonb_build_object('isOpen', coalesce((cabinet_state."state"->>'drawerOpen')::boolean, false))
FROM "world_entities" cabinet_entity
JOIN "simulation_rooms" room ON room."life_id" = cabinet_entity."life_id"
JOIN "simulation_scene_object_states" cabinet_state
  ON cabinet_state."room_id" = room."id" AND cabinet_state."object_key" = 'cabinet'
WHERE cabinet_entity."instance_key" = 'cabinet'
ON CONFLICT ("entity_id", "component_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_component_states" (
  "entity_id", "component_key", "schema_version", "component_revision", "data"
)
SELECT cabinet_entity."id", 'container', 1, 0,
  jsonb_build_object('searched', coalesce((cabinet_state."state"->>'searched')::boolean, false))
FROM "world_entities" cabinet_entity
JOIN "simulation_rooms" room ON room."life_id" = cabinet_entity."life_id"
JOIN "simulation_scene_object_states" cabinet_state
  ON cabinet_state."room_id" = room."id" AND cabinet_state."object_key" = 'cabinet'
WHERE cabinet_entity."instance_key" = 'cabinet'
ON CONFLICT ("entity_id", "component_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_component_states" (
  "entity_id", "component_key", "schema_version", "component_revision", "data"
)
SELECT note_entity."id", 'openable', 1, 0, '{"isOpen":false}'::jsonb
FROM "world_entities" note_entity
WHERE note_entity."instance_key" = 'paper_note'
ON CONFLICT ("entity_id", "component_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_component_states" (
  "entity_id", "component_key", "schema_version", "component_revision", "data"
)
SELECT note_entity."id", 'discoverability', 1, 0,
  jsonb_build_object('revealed', coalesce((cabinet_state."state"->>'searched')::boolean, false))
FROM "world_entities" note_entity
JOIN "simulation_rooms" room ON room."life_id" = note_entity."life_id"
JOIN "simulation_scene_object_states" cabinet_state
  ON cabinet_state."room_id" = room."id" AND cabinet_state."object_key" = 'cabinet'
WHERE note_entity."instance_key" = 'paper_note'
ON CONFLICT ("entity_id", "component_key") DO NOTHING;
