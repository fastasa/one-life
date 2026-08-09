-- removed 的语义不清楚：统一为可恢复的 dormant；destroyed 继续保持终态。
UPDATE "world_entities"
SET "lifecycle" = 'dormant', "updated_at" = now()
WHERE "lifecycle" = 'removed';

ALTER TABLE "world_entities" DROP CONSTRAINT IF EXISTS "world_entities_lifecycle_check";
ALTER TABLE "world_entities" ADD CONSTRAINT "world_entities_lifecycle_check"
  CHECK ("lifecycle" in ('active', 'dormant', 'destroyed'));

-- 这些对象已经由 world_entities 独占写入；清掉 0017 创建场景时遗留的旧状态副本。
DELETE FROM "simulation_scene_object_states" AS legacy
USING "simulation_rooms" AS room, "world_entities" AS entity
WHERE legacy."room_id" = room."id"
  AND entity."life_id" = room."life_id"
  AND entity."instance_key" = legacy."object_key"
  AND legacy."object_key" IN (
    'cabinet', 'paper_note', 'movable_box', 'small_ring', 'worn_jacket', 'small_backpack'
  );
