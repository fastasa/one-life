-- “简单机构”是旧场景物件表中最后一个运行态物件。
-- 先把定义、位置、组件状态完整迁入世界实体，再删除旧表，收口为单一状态真值。
ALTER TABLE "world_entity_component_states"
  DROP CONSTRAINT "world_entity_component_states_component_key_check";

ALTER TABLE "world_entity_component_states"
  ADD CONSTRAINT "world_entity_component_states_key_check"
  CHECK ("component_key" IN ('openable','container','discoverability','mechanism','alarm'));

INSERT INTO "world_entity_definitions" (
  "definition_key", "definition_version", "data"
) VALUES (
  'first_room.mechanism',
  1,
  '{"typeKey":"furniture.mechanism.simple","displayName":"简单机构","kind":"furniture","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":0.6,"heightMeters":1.2},"visualBounds":{"lengthMeters":1.2,"widthMeters":0.6,"heightMeters":0.8}},"physical":{"massKilograms":18,"movable":false,"gripMode":"not_movable"},"navigation":{"effect":"blocked","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.furniture.mechanism.v1","renderLayer":"objects"},"observable":{"silhouette":"低矮的机械台","dominantColors":["暗铜色","深棕色"],"tags":["mechanism","interactive"],"commonSalience":60,"facts":[{"factKey":"mechanism.presence","tier":"far","channel":"vision","contentKey":"mechanism.presence","conditionKeys":[]},{"factKey":"mechanism.structure","tier":"medium","channel":"vision","contentKey":"mechanism.structure","conditionKeys":[]},{"factKey":"mechanism.motion","tier":"near","channel":"vision","contentKey":"mechanism.motion","conditionKeys":[]},{"factKey":"mechanism.wear","tier":"intimate","channel":"vision","contentKey":"mechanism.wear","conditionKeys":[]}],"partialFacts":[]},"affordance":{"actionKeys":["manipulate_mechanism"]},"mechanism":{}}}'::jsonb
), (
  'first_room.alarm_source',
  1,
  '{"typeKey":"effect_source.alarm.wall_unit","displayName":"警报源","kind":"effect_source","components":{"geometry":{"collider":{"shape":"circle","radiusMeters":0.12},"visualBounds":{"lengthMeters":0.24,"widthMeters":0.08,"heightMeters":0.24}},"physical":{"massKilograms":0.8,"movable":false,"gripMode":"not_movable"},"navigation":{"effect":"none","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.effect.alarm.v1","renderLayer":"effects"},"observable":{"silhouette":"小型方盒警报器","dominantColors":["暗红色"],"tags":["alarm","effect_source"],"commonSalience":65,"facts":[{"factKey":"alarm_source.presence","tier":"far","channel":"vision","contentKey":"alarm_source.presence","conditionKeys":[]},{"factKey":"alarm_source.speaker","tier":"medium","channel":"vision","contentKey":"alarm_source.speaker","conditionKeys":[]},{"factKey":"alarm_source.indicator","tier":"near","channel":"vision","contentKey":"alarm_source.indicator","conditionKeys":[]},{"factKey":"alarm_source.marking","tier":"intimate","channel":"vision","contentKey":"alarm_source.marking","conditionKeys":[]}],"partialFacts":[]},"alarm":{}}}'::jsonb
)
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "simulation_scene_object_states"
    WHERE "object_key" NOT IN (
      'mechanism', 'alarm_source',
      'outer_wall_south', 'outer_wall_north', 'outer_wall_west', 'outer_wall_east', 'internal_wall'
    )
  ) THEN
    RAISE EXCEPTION '旧场景物件表仍有未迁移对象，拒绝删除';
  END IF;
END $$;

WITH mechanism_sources AS (
  SELECT DISTINCT ON (room."life_id")
    room."life_id",
    room."id" AS "room_id",
    state."position",
    state."state",
    state."state_version",
    state."updated_at"
  FROM "simulation_scene_object_states" state
  JOIN "simulation_rooms" room ON room."id" = state."room_id"
  WHERE state."object_key" = 'mechanism'
  ORDER BY room."life_id", room."created_at", room."id"
)
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key",
  "lifecycle", "revision", "created_at", "updated_at"
)
SELECT
  gen_random_uuid(), source."life_id", 'first_room.mechanism', 1, 'mechanism',
  'active', source."state_version", now(), source."updated_at"
FROM mechanism_sources source
ON CONFLICT ("life_id", "instance_key") DO NOTHING;

WITH alarm_sources AS (
  SELECT DISTINCT ON (room."life_id")
    room."life_id", state."state_version", state."updated_at"
  FROM "simulation_scene_object_states" state
  JOIN "simulation_rooms" room ON room."id" = state."room_id"
  WHERE state."object_key" = 'alarm_source'
  ORDER BY room."life_id", room."created_at", room."id"
)
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key",
  "lifecycle", "revision", "created_at", "updated_at"
)
SELECT
  gen_random_uuid(), source."life_id", 'first_room.alarm_source', 1, 'alarm_source',
  'active', source."state_version", now(), source."updated_at"
FROM alarm_sources source
ON CONFLICT ("life_id", "instance_key") DO NOTHING;

WITH mechanism_sources AS (
  SELECT DISTINCT ON (room."life_id")
    room."life_id",
    room."id" AS "room_id",
    state."position",
    state."state",
    state."state_version",
    state."updated_at"
  FROM "simulation_scene_object_states" state
  JOIN "simulation_rooms" room ON room."id" = state."room_id"
  WHERE state."object_key" = 'mechanism'
  ORDER BY room."life_id", room."created_at", room."id"
)
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform",
  "location_version", "created_at", "updated_at"
)
SELECT
  entity."id", 'in_space', source."room_id", NULL, NULL, NULL,
  (source."position"->>'xMeters')::double precision,
  (source."position"->>'yMeters')::double precision,
  0, 0, NULL, source."state_version", now(), source."updated_at"
FROM mechanism_sources source
JOIN "world_entities" entity
  ON entity."life_id" = source."life_id" AND entity."instance_key" = 'mechanism'
ON CONFLICT ("entity_id") DO NOTHING;

WITH alarm_sources AS (
  SELECT DISTINCT ON (room."life_id")
    room."life_id", room."id" AS "room_id", state."position", state."state_version", state."updated_at"
  FROM "simulation_scene_object_states" state
  JOIN "simulation_rooms" room ON room."id" = state."room_id"
  WHERE state."object_key" = 'alarm_source'
  ORDER BY room."life_id", room."created_at", room."id"
)
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform",
  "location_version", "created_at", "updated_at"
)
SELECT
  entity."id", 'in_space', source."room_id", NULL, NULL, NULL,
  (source."position"->>'xMeters')::double precision,
  (source."position"->>'yMeters')::double precision,
  0, 0, NULL, source."state_version", now(), source."updated_at"
FROM alarm_sources source
JOIN "world_entities" entity
  ON entity."life_id" = source."life_id" AND entity."instance_key" = 'alarm_source'
ON CONFLICT ("entity_id") DO NOTHING;

WITH mechanism_sources AS (
  SELECT DISTINCT ON (room."life_id")
    room."life_id",
    state."state",
    state."state_version",
    state."updated_at"
  FROM "simulation_scene_object_states" state
  JOIN "simulation_rooms" room ON room."id" = state."room_id"
  WHERE state."object_key" = 'mechanism'
  ORDER BY room."life_id", room."created_at", room."id"
)
INSERT INTO "world_entity_component_states" (
  "entity_id", "component_key", "schema_version", "component_revision", "data",
  "created_at", "updated_at"
)
SELECT
  entity."id", 'mechanism', 1, source."state_version",
  jsonb_build_object('activated', coalesce((source."state"->>'activated')::boolean, false)),
  now(), source."updated_at"
FROM mechanism_sources source
JOIN "world_entities" entity
  ON entity."life_id" = source."life_id" AND entity."instance_key" = 'mechanism'
ON CONFLICT ("entity_id", "component_key") DO NOTHING;

WITH alarm_sources AS (
  SELECT DISTINCT ON (room."life_id")
    room."life_id", state."state", state."state_version", state."updated_at"
  FROM "simulation_scene_object_states" state
  JOIN "simulation_rooms" room ON room."id" = state."room_id"
  WHERE state."object_key" = 'alarm_source'
  ORDER BY room."life_id", room."created_at", room."id"
)
INSERT INTO "world_entity_component_states" (
  "entity_id", "component_key", "schema_version", "component_revision", "data",
  "created_at", "updated_at"
)
SELECT
  entity."id", 'alarm', 1, source."state_version",
  jsonb_build_object(
    'active', coalesce((source."state"->>'active')::boolean, false),
    'activeUntilWorldTime', source."state"->>'activeUntilWorldTime'
  ),
  now(), source."updated_at"
FROM alarm_sources source
JOIN "world_entities" entity
  ON entity."life_id" = source."life_id" AND entity."instance_key" = 'alarm_source'
ON CONFLICT ("entity_id", "component_key") DO NOTHING;

DROP TABLE "simulation_scene_object_states";
