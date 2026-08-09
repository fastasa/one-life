CREATE TABLE "world_entity_character_bindings" (
  "entity_id" uuid PRIMARY KEY REFERENCES "world_entities"("id") ON DELETE CASCADE,
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "world_entity_character_bindings_character_unique" UNIQUE ("character_id")
);
--> statement-breakpoint
CREATE TABLE "world_entity_migration_audits" (
  "entity_id" uuid NOT NULL REFERENCES "world_entities"("id") ON DELETE CASCADE,
  "migration_key" varchar(120) NOT NULL,
  "source" jsonb NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("entity_id", "migration_key")
);
--> statement-breakpoint
-- v4 只增加正式槽位容量；旧 v3 定义保持只读，已有实例统一提升到 v4。
INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data")
SELECT "definition_key", 4,
  CASE
    WHEN "definition_key" = 'first_room.cabinet' THEN
      jsonb_set("data", '{components,container,slots,0,maxItems}', '16'::jsonb, true)
    ELSE "data"
  END
FROM "world_entity_definitions"
WHERE "definition_version" = 3
  AND "definition_key" IN ('first_room.cabinet', 'first_room.paper_note', 'first_room.movable_box')
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data") VALUES
(
  'core.character_subject',
  1,
  '{"typeKey":"subject.character","displayName":"角色主体","kind":"character","components":{"characterSubject":{"source":"simulation_character","slots":[{"key":"left_hand","relation":"held","maxItems":1,"exposure":"exposed"},{"key":"right_hand","relation":"held","maxItems":1,"exposure":"exposed"},{"key":"left_ring_finger","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"right_ring_finger","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"torso","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"legs","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"back","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"left_pocket","relation":"contained","maxItems":4,"exposure":"concealed"},{"key":"right_pocket","relation":"contained","maxItems":4,"exposure":"concealed"}]}}}'::jsonb
),
(
  'first_room.small_ring',
  4,
  '{"typeKey":"item.jewelry.ring","displayName":"小戒指","kind":"item","components":{"geometry":{"collider":{"shape":"circle","radiusMeters":0.04},"visualBounds":{"lengthMeters":0.08,"widthMeters":0.08,"heightMeters":0.004}},"physical":{"massKilograms":0.02,"movable":true,"gripMode":"one_hand"},"navigation":{"effect":"none","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.item.ring.v1","renderLayer":"objects"},"observable":{"silhouette":"极小的圆环","dominantColors":["金色"],"tags":["ring","valuable","tiny_item","wearable"],"commonSalience":70,"facts":[{"factKey":"small_ring.presence","tier":"far","channel":"vision","contentKey":"small_ring.presence","conditionKeys":[]},{"factKey":"small_ring.metal_ring","tier":"medium","channel":"vision","contentKey":"small_ring.metal_ring","conditionKeys":[]},{"factKey":"small_ring.gold","tier":"near","channel":"vision","contentKey":"small_ring.gold","conditionKeys":[]},{"factKey":"small_ring.engraving","tier":"intimate","channel":"vision","contentKey":"small_ring.engraving","conditionKeys":[]}],"partialFacts":[{"factKey":"small_ring.partial_arc","tier":"far","channel":"vision","contentKey":"small_ring.partial_arc","conditionKeys":[]},{"factKey":"small_ring.partial_metal","tier":"medium","channel":"vision","contentKey":"small_ring.partial_metal","conditionKeys":[]}]},"affordance":{"actionKeys":["pick_up","put_down","equip_item","unequip_item","stow_item","take_out_item"]}}}'::jsonb
)
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
UPDATE "world_entities"
SET "definition_version" = 4, "updated_at" = now()
WHERE "definition_key" IN ('first_room.cabinet', 'first_room.paper_note', 'first_room.movable_box')
  AND "definition_version" < 4;
--> statement-breakpoint
-- 角色主体不保存第二份位置行；WorldEntityRepository 从角色空间真值投影其 Location。
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key", "lifecycle", "revision"
)
SELECT gen_random_uuid(), character."life_id", 'core.character_subject', 1,
  'character_' || replace(character."id"::text, '-', ''), 'active', 0
FROM "simulation_characters" character
WHERE NOT EXISTS (
  SELECT 1 FROM "world_entity_character_bindings" binding
  WHERE binding."character_id" = character."id"
)
ON CONFLICT ("life_id", "instance_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_character_bindings" ("entity_id", "character_id")
SELECT entity."id", character."id"
FROM "simulation_characters" character
JOIN "world_entities" entity
  ON entity."life_id" = character."life_id"
 AND entity."instance_key" = 'character_' || replace(character."id"::text, '-', '')
WHERE entity."definition_key" = 'core.character_subject'
ON CONFLICT ("character_id") DO NOTHING;
--> statement-breakpoint
WITH ring_sources AS (
  SELECT room."life_id", state."room_id", state."position", state."held_by_character_id"
  FROM "simulation_scene_object_states" state
  JOIN "simulation_rooms" room ON room."id" = state."room_id"
  WHERE state."object_key" = 'small_ring'
)
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key", "lifecycle", "revision"
)
SELECT gen_random_uuid(), source."life_id", 'first_room.small_ring', 4, 'small_ring', 'active', 0
FROM ring_sources source
ON CONFLICT ("life_id", "instance_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform", "location_version"
)
SELECT ring."id",
  CASE WHEN source."held_by_character_id" IS NULL THEN 'in_space' ELSE 'in_entity' END,
  CASE WHEN source."held_by_character_id" IS NULL THEN source."room_id" ELSE NULL END,
  CASE WHEN source."held_by_character_id" IS NULL THEN NULL ELSE binding."entity_id" END,
  CASE WHEN source."held_by_character_id" IS NULL THEN NULL ELSE 'held' END,
  CASE WHEN source."held_by_character_id" IS NULL THEN NULL ELSE 'right_hand' END,
  CASE WHEN source."held_by_character_id" IS NULL THEN (source."position"->>'xMeters')::double precision ELSE NULL END,
  CASE WHEN source."held_by_character_id" IS NULL THEN (source."position"->>'yMeters')::double precision ELSE NULL END,
  CASE WHEN source."held_by_character_id" IS NULL THEN 0 ELSE NULL END,
  CASE WHEN source."held_by_character_id" IS NULL THEN 0 ELSE NULL END,
  NULL,
  0
FROM "world_entities" ring
JOIN "simulation_rooms" room ON room."life_id" = ring."life_id"
JOIN "simulation_scene_object_states" source
  ON source."room_id" = room."id" AND source."object_key" = 'small_ring'
LEFT JOIN "world_entity_character_bindings" binding
  ON binding."character_id" = source."held_by_character_id"
WHERE ring."instance_key" = 'small_ring'
  AND (source."held_by_character_id" IS NULL OR binding."entity_id" IS NOT NULL)
ON CONFLICT ("entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_migration_audits" ("entity_id", "migration_key", "source")
SELECT ring."id", 'legacy_held_without_hand_slot_v1', jsonb_build_object(
  'sourceTable', 'simulation_scene_object_states',
  'sourceHeldByCharacterId', source."held_by_character_id",
  'assumedSlotKey', 'right_hand',
  'reason', '旧结构只保存持有人，没有保存左右手；迁移选择右手并保留显式审计'
)
FROM "world_entities" ring
JOIN "simulation_rooms" room ON room."life_id" = ring."life_id"
JOIN "simulation_scene_object_states" source
  ON source."room_id" = room."id" AND source."object_key" = 'small_ring'
WHERE ring."instance_key" = 'small_ring'
  AND source."held_by_character_id" IS NOT NULL
ON CONFLICT ("entity_id", "migration_key") DO NOTHING;
--> statement-breakpoint
-- 只有成功取得世界实体唯一 Location 后才退出旧行；缺少绑定会保留旧行并让后续审计失败。
DELETE FROM "simulation_scene_object_states" legacy
USING "world_entities" ring, "world_entity_locations" location, "simulation_rooms" room
WHERE legacy."object_key" = 'small_ring'
  AND room."id" = legacy."room_id"
  AND ring."life_id" = room."life_id"
  AND ring."instance_key" = 'small_ring'
  AND location."entity_id" = ring."id";
--> statement-breakpoint
ALTER TABLE "simulation_scene_object_states"
  DROP COLUMN "held_by_character_id";
