-- 容器容量成为正式物件定义的一部分；人物经历与实际收纳共用同一真值，
-- 不再允许仅凭“container”标签把木箱塞进衣袋之类的组合。
INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data")
SELECT "definition_key", 5,
  jsonb_set(
    "data",
    '{components,container,slots}',
    '[{"key":"drawer","maxItems":16,"maximumItemMassKilograms":8,"maximumItemLongestEdgeMeters":0.55,"exposureWhenClosed":"concealed","exposureWhenOpen":"partially_exposed"}]'::jsonb,
    true
  )
FROM "world_entity_definitions"
WHERE "definition_key" = 'first_room.cabinet' AND "definition_version" = 4
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data")
SELECT "definition_key", 2,
  jsonb_set(
    "data",
    '{components,container,slots}',
    '[{"key":"left_pocket","maxItems":4,"maximumItemMassKilograms":0.25,"maximumItemLongestEdgeMeters":0.22,"exposureWhenClosed":"concealed","exposureWhenOpen":"concealed"},{"key":"right_pocket","maxItems":4,"maximumItemMassKilograms":0.25,"maximumItemLongestEdgeMeters":0.22,"exposureWhenClosed":"concealed","exposureWhenOpen":"concealed"}]'::jsonb,
    true
  )
FROM "world_entity_definitions"
WHERE "definition_key" = 'first_room.worn_jacket' AND "definition_version" = 1
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data")
SELECT "definition_key", 2,
  jsonb_set(
    "data",
    '{components,container,slots}',
    '[{"key":"main_compartment","maxItems":12,"maximumItemMassKilograms":4,"maximumItemLongestEdgeMeters":0.38,"exposureWhenClosed":"concealed","exposureWhenOpen":"partially_exposed"}]'::jsonb,
    true
  )
FROM "world_entity_definitions"
WHERE "definition_key" = 'first_room.small_backpack' AND "definition_version" = 1
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
UPDATE "world_entities"
SET "definition_version" = 5, "updated_at" = now()
WHERE "definition_key" = 'first_room.cabinet' AND "definition_version" < 5;
--> statement-breakpoint
UPDATE "world_entities"
SET "definition_version" = 2, "updated_at" = now()
WHERE "definition_key" IN ('first_room.worn_jacket', 'first_room.small_backpack')
  AND "definition_version" < 2;
