INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data") VALUES
(
  'first_room.movable_box',
  1,
  '{"typeKey":"furniture.box.movable","displayName":"可拖动木箱","kind":"furniture","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":0.7,"heightMeters":0.7}},"physical":{"massKilograms":20,"movable":true,"gripMode":"two_hands"},"navigation":{"effect":"blocked","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.object.box.v1","renderLayer":"objects"},"observable":{"characteristicSizeMeters":0.7,"silhouette":"矮方箱","dominantColors":["棕色"],"tags":["container","movable","world_object"],"commonSalience":55,"facts":[{"factKey":"movable_box.presence","tier":"far","channel":"vision","contentKey":"movable_box.presence","conditionKeys":[]},{"factKey":"movable_box.structure","tier":"medium","channel":"vision","contentKey":"movable_box.structure","conditionKeys":[]},{"factKey":"movable_box.grips","tier":"near","channel":"vision","contentKey":"movable_box.grips","conditionKeys":[]},{"factKey":"movable_box.wear","tier":"intimate","channel":"vision","contentKey":"movable_box.wear","conditionKeys":[]}]},"affordance":{"actionKeys":["move_object_to"]}}}'::jsonb
)
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
WITH eligible_boxes AS (
  SELECT room."id" AS room_id, room."life_id", box."position"
  FROM "simulation_rooms" room
  JOIN "simulation_scene_object_states" box
    ON box."room_id" = room."id" AND box."object_key" = 'movable_box'
  WHERE box."held_by_character_id" IS NULL
    AND abs((box."position"->>'xMeters')::double precision - 7.4) < 0.000001
    AND abs((box."position"->>'yMeters')::double precision - 2.2) < 0.000001
    AND NOT EXISTS (
      SELECT 1 FROM "simulation_running_actions" action
      WHERE action."life_id" = room."life_id"
        AND action."status" IN ('planned', 'running')
        AND action."input"->>'objectKey' = 'movable_box'
    )
)
INSERT INTO "world_entities" (
  "id", "life_id", "definition_key", "definition_version", "instance_key", "lifecycle", "revision"
)
SELECT gen_random_uuid(), eligible_boxes.life_id, 'first_room.movable_box', 1, 'movable_box', 'active', 0
FROM eligible_boxes
ON CONFLICT ("life_id", "instance_key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "world_entity_locations" (
  "entity_id", "kind", "space_id", "parent_entity_id", "relation", "slot_key",
  "x_meters", "y_meters", "elevation_meters", "rotation_degrees", "relative_transform", "location_version"
)
SELECT box_entity."id", 'in_space', room."id", NULL, NULL, NULL,
  (box_state."position"->>'xMeters')::double precision,
  (box_state."position"->>'yMeters')::double precision,
  0, 0, NULL, 0
FROM "world_entities" box_entity
JOIN "simulation_rooms" room ON room."life_id" = box_entity."life_id"
JOIN "simulation_scene_object_states" box_state
  ON box_state."room_id" = room."id" AND box_state."object_key" = 'movable_box'
WHERE box_entity."instance_key" = 'movable_box'
ON CONFLICT ("entity_id") DO NOTHING;
