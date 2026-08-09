INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data") VALUES
(
  'first_room.small_ring',
  5,
  '{"typeKey":"item.jewelry.ring","displayName":"小戒指","kind":"item","components":{"geometry":{"collider":{"shape":"circle","radiusMeters":0.04},"visualBounds":{"lengthMeters":0.08,"widthMeters":0.08,"heightMeters":0.004}},"physical":{"massKilograms":0.02,"movable":true,"gripMode":"one_hand"},"navigation":{"effect":"none","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.item.ring.v1","renderLayer":"objects"},"observable":{"silhouette":"极小的圆环","dominantColors":["金色"],"tags":["ring","valuable","tiny_item","wearable"],"commonSalience":70,"facts":[{"factKey":"small_ring.presence","tier":"far","channel":"vision","contentKey":"small_ring.presence","conditionKeys":[]},{"factKey":"small_ring.metal_ring","tier":"medium","channel":"vision","contentKey":"small_ring.metal_ring","conditionKeys":[]},{"factKey":"small_ring.gold","tier":"near","channel":"vision","contentKey":"small_ring.gold","conditionKeys":[]},{"factKey":"small_ring.engraving","tier":"intimate","channel":"vision","contentKey":"small_ring.engraving","conditionKeys":[]}],"partialFacts":[{"factKey":"small_ring.partial_arc","tier":"far","channel":"vision","contentKey":"small_ring.partial_arc","conditionKeys":[]},{"factKey":"small_ring.partial_metal","tier":"medium","channel":"vision","contentKey":"small_ring.partial_metal","conditionKeys":[]}]},"affordance":{"actionKeys":["pick_up","put_down","equip_item","unequip_item","stow_item","take_out_item"]},"wearable":{"characterSlotKeys":["left_ring_finger","right_ring_finger"]}}}'::jsonb
),
(
  'core.character_subject',
  2,
  '{"typeKey":"subject.character","displayName":"角色主体","kind":"character","components":{"characterSubject":{"source":"simulation_character","slots":[{"key":"left_hand","relation":"held","maxItems":1,"exposure":"exposed"},{"key":"right_hand","relation":"held","maxItems":1,"exposure":"exposed"},{"key":"left_ring_finger","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"right_ring_finger","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"torso","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"legs","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"back","relation":"equipped","maxItems":1,"exposure":"exposed"}]}}}'::jsonb
),
(
  'first_room.worn_jacket',
  1,
  '{"typeKey":"clothing.jacket.canvas","displayName":"旧帆布外套","kind":"item","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":0.48,"heightMeters":0.08},"visualBounds":{"lengthMeters":0.68,"widthMeters":0.48,"heightMeters":0.08}},"physical":{"massKilograms":0.75,"movable":true,"gripMode":"one_hand"},"navigation":{"effect":"none","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.clothing.jacket.v1","renderLayer":"objects"},"observable":{"silhouette":"一件短款帆布外套","dominantColors":["灰绿色"],"tags":["clothing","jacket","container","wearable"],"commonSalience":50,"facts":[{"factKey":"worn_jacket.presence","tier":"far","channel":"vision","contentKey":"worn_jacket.presence","conditionKeys":[]},{"factKey":"worn_jacket.material","tier":"medium","channel":"vision","contentKey":"worn_jacket.material","conditionKeys":[]},{"factKey":"worn_jacket.pockets","tier":"near","channel":"vision","contentKey":"worn_jacket.pockets","conditionKeys":[]},{"factKey":"worn_jacket.stitching","tier":"intimate","channel":"vision","contentKey":"worn_jacket.stitching","conditionKeys":[]}],"partialFacts":[{"factKey":"worn_jacket.partial_cloth","tier":"far","channel":"vision","contentKey":"worn_jacket.partial_cloth","conditionKeys":[]},{"factKey":"worn_jacket.partial_pocket","tier":"medium","channel":"vision","contentKey":"worn_jacket.partial_pocket","conditionKeys":[]}]},"affordance":{"actionKeys":["pick_up","put_down","equip_item","unequip_item","stow_item","take_out_item"]},"wearable":{"characterSlotKeys":["torso"]},"container":{"slots":[{"key":"left_pocket","maxItems":4,"exposureWhenClosed":"concealed","exposureWhenOpen":"concealed"},{"key":"right_pocket","maxItems":4,"exposureWhenClosed":"concealed","exposureWhenOpen":"concealed"}]}}}'::jsonb
),
(
  'first_room.small_backpack',
  1,
  '{"typeKey":"container.backpack.canvas","displayName":"小帆布背包","kind":"item","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":0.34,"heightMeters":0.16},"visualBounds":{"lengthMeters":0.44,"widthMeters":0.34,"heightMeters":0.16}},"physical":{"massKilograms":0.6,"movable":true,"gripMode":"one_hand"},"navigation":{"effect":"none","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.container.backpack.v1","renderLayer":"objects"},"observable":{"silhouette":"一个小号方形帆布背包","dominantColors":["土黄色"],"tags":["backpack","container","wearable"],"commonSalience":55,"facts":[{"factKey":"small_backpack.presence","tier":"far","channel":"vision","contentKey":"small_backpack.presence","conditionKeys":[]},{"factKey":"small_backpack.shape","tier":"medium","channel":"vision","contentKey":"small_backpack.shape","conditionKeys":[]},{"factKey":"small_backpack.fastening","tier":"near","channel":"vision","contentKey":"small_backpack.fastening","conditionKeys":[]},{"factKey":"small_backpack.wear","tier":"intimate","channel":"vision","contentKey":"small_backpack.wear","conditionKeys":[]}],"partialFacts":[{"factKey":"small_backpack.partial_canvas","tier":"far","channel":"vision","contentKey":"small_backpack.partial_canvas","conditionKeys":[]},{"factKey":"small_backpack.partial_buckle","tier":"medium","channel":"vision","contentKey":"small_backpack.partial_buckle","conditionKeys":[]}]},"affordance":{"actionKeys":["pick_up","put_down","equip_item","unequip_item","open_entity","close_entity","stow_item","take_out_item"]},"wearable":{"characterSlotKeys":["back"]},"openable":{"openPartKey":"flap"},"container":{"slots":[{"key":"main_compartment","maxItems":12,"exposureWhenClosed":"concealed","exposureWhenOpen":"partially_exposed"}]}}}'::jsonb
)
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
UPDATE "world_entities"
SET "definition_version" = 2, "updated_at" = now()
WHERE "definition_key" = 'core.character_subject' AND "definition_version" < 2;
--> statement-breakpoint
UPDATE "world_entities"
SET "definition_version" = 5, "updated_at" = now()
WHERE "definition_key" = 'first_room.small_ring' AND "definition_version" < 5;
--> statement-breakpoint
WITH first_rooms AS (
  SELECT DISTINCT ON ("life_id") "id" AS room_id, "life_id"
  FROM "simulation_rooms"
  WHERE "template_key" = 'basic_room'
  ORDER BY "life_id", "created_at"
)
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key", "lifecycle", "revision"
)
SELECT gen_random_uuid(), first_rooms."life_id", 'first_room.small_backpack', 1, 'small_backpack', 'active', 0
FROM first_rooms
ON CONFLICT ("life_id", "instance_key") DO NOTHING;
--> statement-breakpoint
WITH first_rooms AS (
  SELECT DISTINCT ON ("life_id") "id" AS room_id, "life_id"
  FROM "simulation_rooms"
  WHERE "template_key" = 'basic_room'
  ORDER BY "life_id", "created_at"
)
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform", "location_version"
)
SELECT backpack."id", 'in_space', first_rooms.room_id, NULL, NULL, NULL, 3.75, 3.2, 0, 0, NULL, 0
FROM "world_entities" backpack
JOIN first_rooms ON first_rooms."life_id" = backpack."life_id"
WHERE backpack."instance_key" = 'small_backpack'
ON CONFLICT ("entity_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_component_states" (
  "entity_id", "component_key", "schema_version", "component_revision", "data"
)
SELECT backpack."id", component."key", 1, 0, component."data"
FROM "world_entities" backpack
CROSS JOIN (VALUES
  ('openable', '{"isOpen":false}'::jsonb),
  ('container', '{"searched":true}'::jsonb)
) AS component("key", "data")
WHERE backpack."instance_key" = 'small_backpack'
ON CONFLICT ("entity_id", "component_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key", "lifecycle", "revision"
)
SELECT gen_random_uuid(), control."life_id", 'first_room.worn_jacket', 1, 'worn_jacket', 'active', 0
FROM "simulation_character_controls" control
WHERE control."control_mode" = 'player_direct'
ON CONFLICT ("life_id", "instance_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform", "location_version"
)
SELECT jacket."id", 'in_entity', NULL, binding."entity_id", 'equipped', 'torso', NULL, NULL, NULL, NULL, NULL, 0
FROM "world_entities" jacket
JOIN "simulation_character_controls" control
  ON control."life_id" = jacket."life_id" AND control."control_mode" = 'player_direct'
JOIN "world_entity_character_bindings" binding ON binding."character_id" = control."character_id"
WHERE jacket."instance_key" = 'worn_jacket'
ON CONFLICT ("entity_id") DO NOTHING;
--> statement-breakpoint
UPDATE "simulation_running_actions" action
SET "input" = jsonb_set(action."input", '{targetContainerObjectKey}', '"worn_jacket"'::jsonb, true),
    "updated_at" = now()
WHERE action."action_key" = 'stow_item'
  AND action."status" IN ('planned', 'running')
  AND NOT (action."input" ? 'targetContainerObjectKey')
  AND EXISTS (
    SELECT 1 FROM "world_entities" jacket
    WHERE jacket."life_id" = action."life_id" AND jacket."instance_key" = 'worn_jacket'
  );
--> statement-breakpoint
INSERT INTO "world_entity_migration_audits" ("entity_id", "migration_key", "source")
SELECT item_location."entity_id", 'direct_character_pocket_to_worn_jacket_v1', jsonb_build_object(
  'sourceParentEntityId', item_location."parent_entity_id",
  'sourceSlotKey', item_location."slot_key",
  'targetParentInstanceKey', 'worn_jacket',
  'reason', '口袋由独立衣物实体单写，不再保留角色直属魔法口袋'
)
FROM "world_entity_locations" item_location
JOIN "world_entity_character_bindings" binding ON binding."entity_id" = item_location."parent_entity_id"
JOIN "simulation_character_controls" control
  ON control."character_id" = binding."character_id" AND control."control_mode" = 'player_direct'
WHERE item_location."kind" = 'in_entity'
  AND item_location."relation" = 'contained'
  AND item_location."slot_key" IN ('left_pocket', 'right_pocket')
ON CONFLICT ("entity_id", "migration_key") DO NOTHING;
--> statement-breakpoint
UPDATE "world_entity_locations" item_location
SET "parent_entity_id" = jacket."id",
    "location_version" = item_location."location_version" + 1,
    "updated_at" = now()
FROM "world_entity_character_bindings" binding,
     "simulation_character_controls" control,
     "world_entities" jacket
WHERE binding."entity_id" = item_location."parent_entity_id"
  AND control."character_id" = binding."character_id"
  AND control."control_mode" = 'player_direct'
  AND jacket."life_id" = control."life_id"
  AND jacket."instance_key" = 'worn_jacket'
  AND item_location."kind" = 'in_entity'
  AND item_location."relation" = 'contained'
  AND item_location."slot_key" IN ('left_pocket', 'right_pocket');
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "world_entity_locations" location
    JOIN "world_entity_character_bindings" binding ON binding."entity_id" = location."parent_entity_id"
    WHERE location."kind" = 'in_entity'
      AND location."relation" = 'contained'
      AND location."slot_key" IN ('left_pocket', 'right_pocket')
  ) THEN
    RAISE EXCEPTION '仍有角色直属口袋位置无法迁移到独立衣物实体，拒绝静默保留双轨';
  END IF;
END $$;
--> statement-breakpoint
UPDATE "simulation_room_scenes"
SET "definition" = jsonb_set(
  jsonb_set("definition", '{sceneVersion}', '3'::jsonb, true),
  '{objects}',
  ("definition"->'objects') || '[{"key":"worn_jacket","displayName":"旧帆布外套","kind":"item","position":{"xMeters":1.5,"yMeters":1.5},"rotationDegrees":0,"collider":{"shape":"rectangle","widthMeters":0.48,"heightMeters":0.08},"visualBounds":{"lengthMeters":0.68,"widthMeters":0.48,"heightMeters":0.08},"navigationEffect":"none","movementCostMultiplier":1,"assetKey":"first_room.clothing.jacket.v1","renderLayer":"objects","movable":true,"projectionVisibility":"visible","supportedActionKeys":[],"state":{}}]'::jsonb,
  true
), "updated_at" = now()
WHERE "definition"->>'sceneKey' = 'first_room_handcrafted'
  AND NOT ("definition"->'objects' @> '[{"key":"worn_jacket"}]'::jsonb);
--> statement-breakpoint
UPDATE "simulation_room_scenes"
SET "definition" = jsonb_set(
  jsonb_set("definition", '{sceneVersion}', '3'::jsonb, true),
  '{objects}',
  ("definition"->'objects') || '[{"key":"small_backpack","displayName":"小帆布背包","kind":"item","position":{"xMeters":3.75,"yMeters":3.2},"rotationDegrees":0,"collider":{"shape":"rectangle","widthMeters":0.34,"heightMeters":0.16},"visualBounds":{"lengthMeters":0.44,"widthMeters":0.34,"heightMeters":0.16},"navigationEffect":"none","movementCostMultiplier":1,"assetKey":"first_room.container.backpack.v1","renderLayer":"objects","movable":true,"projectionVisibility":"visible","supportedActionKeys":[],"state":{"opened":false}}]'::jsonb,
  true
), "updated_at" = now()
WHERE "definition"->>'sceneKey' = 'first_room_handcrafted'
  AND NOT ("definition"->'objects' @> '[{"key":"small_backpack"}]'::jsonb);
