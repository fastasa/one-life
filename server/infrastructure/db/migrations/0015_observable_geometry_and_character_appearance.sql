ALTER TABLE "simulation_character_profiles"
  ADD COLUMN "appearance" jsonb;

ALTER TABLE "simulation_scene_object_states"
  ADD COLUMN "observation_exposure" varchar(24) NOT NULL DEFAULT 'exposed';

ALTER TABLE "simulation_scene_object_states"
  ADD CONSTRAINT "simulation_scene_object_states_exposure_check"
  CHECK ("observation_exposure" IN ('exposed', 'partially_exposed', 'concealed'));

-- 这是显式数据迁移，不在读取时从碰撞盒猜视觉盒。旧房间的每个已知对象都补成正式三维盒。
UPDATE "simulation_room_scenes" AS scene
SET "definition" = jsonb_set(
  scene."definition",
  '{objects}',
  (
    SELECT jsonb_agg(
      object_value || jsonb_build_object(
        'visualBounds',
        CASE object_value->>'key'
          WHEN 'outer_wall_south' THEN '{"lengthMeters":10,"widthMeters":0.2,"heightMeters":3}'::jsonb
          WHEN 'outer_wall_north' THEN '{"lengthMeters":10,"widthMeters":0.2,"heightMeters":3}'::jsonb
          WHEN 'outer_wall_west' THEN '{"lengthMeters":10,"widthMeters":0.2,"heightMeters":3}'::jsonb
          WHEN 'outer_wall_east' THEN '{"lengthMeters":10,"widthMeters":0.2,"heightMeters":3}'::jsonb
          WHEN 'internal_wall' THEN '{"lengthMeters":6,"widthMeters":0.2,"heightMeters":3}'::jsonb
          WHEN 'cabinet' THEN '{"lengthMeters":1.4,"widthMeters":0.6,"heightMeters":1}'::jsonb
          WHEN 'movable_box' THEN '{"lengthMeters":0.7,"widthMeters":0.7,"heightMeters":0.7}'::jsonb
          WHEN 'mechanism' THEN '{"lengthMeters":1.2,"widthMeters":0.6,"heightMeters":0.8}'::jsonb
          WHEN 'paper_note' THEN '{"lengthMeters":0.21,"widthMeters":0.15,"heightMeters":0.001}'::jsonb
          WHEN 'small_ring' THEN '{"lengthMeters":0.08,"widthMeters":0.08,"heightMeters":0.004}'::jsonb
          WHEN 'alarm_source' THEN '{"lengthMeters":0.24,"widthMeters":0.08,"heightMeters":0.24}'::jsonb
          ELSE NULL
        END
      )
      ORDER BY object_ordinality
    )
    FROM jsonb_array_elements(scene."definition"->'objects') WITH ORDINALITY AS objects(object_value, object_ordinality)
  ),
  false
)
WHERE NOT EXISTS (
  SELECT 1
  FROM jsonb_array_elements(scene."definition"->'objects') AS object_value
  WHERE object_value ? 'visualBounds'
);

INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data") VALUES
('first_room.cabinet', 3, '{"typeKey":"furniture.cabinet.drawer","displayName":"带抽屉柜体","kind":"furniture","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":1.4,"heightMeters":0.6},"visualBounds":{"lengthMeters":1.4,"widthMeters":0.6,"heightMeters":1}},"physical":{"massKilograms":45,"movable":false,"gripMode":"not_movable"},"navigation":{"effect":"blocked","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.furniture.cabinet.v1","renderLayer":"objects"},"observable":{"silhouette":"长方形柜体","dominantColors":["深棕色"],"tags":["furniture","storage"],"commonSalience":45,"facts":[{"factKey":"cabinet.presence","tier":"far","channel":"vision","contentKey":"cabinet.presence","conditionKeys":[]},{"factKey":"cabinet.drawer","tier":"medium","channel":"vision","contentKey":"cabinet.drawer","conditionKeys":[]},{"factKey":"cabinet.drawer_closed","tier":"near","channel":"vision","contentKey":"cabinet.drawer_closed","conditionKeys":["state.is_closed"]},{"factKey":"cabinet.drawer_open","tier":"near","channel":"vision","contentKey":"cabinet.drawer_open","conditionKeys":["state.is_open"]},{"factKey":"cabinet.wear","tier":"near","channel":"vision","contentKey":"cabinet.wear","conditionKeys":[]},{"factKey":"cabinet.handle_scratches","tier":"intimate","channel":"vision","contentKey":"cabinet.handle_scratches","conditionKeys":[]}],"partialFacts":[]},"affordance":{"actionKeys":["open_entity","close_entity","search_container"]},"openable":{"openPartKey":"drawer"},"container":{"slots":[{"key":"drawer","exposureWhenClosed":"concealed","exposureWhenOpen":"partially_exposed"}]}}}'::jsonb),
('first_room.paper_note', 3, '{"typeKey":"item.paper_note.folded","displayName":"折叠纸条","kind":"item","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":0.21,"heightMeters":0.15},"visualBounds":{"lengthMeters":0.21,"widthMeters":0.15,"heightMeters":0.001}},"physical":{"massKilograms":0.01,"movable":true,"gripMode":"one_hand"},"navigation":{"effect":"none","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.item.note.v1","renderLayer":"objects"},"observable":{"silhouette":"薄而扁的米白色纸片","dominantColors":["米白色"],"tags":["paper","readable","small_item"],"commonSalience":35,"facts":[{"factKey":"paper_note.presence","tier":"far","channel":"vision","contentKey":"paper_note.presence","conditionKeys":[]},{"factKey":"paper_note.folded","tier":"medium","channel":"vision","contentKey":"paper_note.folded","conditionKeys":["state.is_closed"]},{"factKey":"paper_note.unfolded","tier":"medium","channel":"vision","contentKey":"paper_note.unfolded","conditionKeys":["state.is_open"]},{"factKey":"paper_note.crease","tier":"near","channel":"vision","contentKey":"paper_note.crease","conditionKeys":[]},{"factKey":"paper_note.writing_present","tier":"intimate","channel":"vision","contentKey":"paper_note.writing_present","conditionKeys":["state.is_open"]},{"factKey":"paper_note.writing_legible","tier":"intimate","channel":"vision","contentKey":"paper_note.writing_legible","conditionKeys":["state.is_open","perception.manual_attention","skill.literacy"]}],"partialFacts":[{"factKey":"paper_note.partial_corner","tier":"far","channel":"vision","contentKey":"paper_note.partial_corner","conditionKeys":[]},{"factKey":"paper_note.partial_fold","tier":"medium","channel":"vision","contentKey":"paper_note.partial_fold","conditionKeys":[]}]},"affordance":{"actionKeys":["open_entity","close_entity"]},"openable":{"openPartKey":"fold"},"discoverability":{"hiddenUntilSearched":true}}}'::jsonb),
('first_room.movable_box', 3, '{"typeKey":"furniture.box.movable","displayName":"可拖动木箱","kind":"furniture","components":{"geometry":{"collider":{"shape":"rectangle","widthMeters":0.7,"heightMeters":0.7},"visualBounds":{"lengthMeters":0.7,"widthMeters":0.7,"heightMeters":0.7}},"physical":{"massKilograms":20,"movable":true,"gripMode":"two_hands"},"navigation":{"effect":"blocked","movementCostMultiplier":1},"presentation":{"assetKey":"first_room.object.box.v1","renderLayer":"objects"},"observable":{"silhouette":"矮方箱","dominantColors":["棕色"],"tags":["container","movable","world_object"],"commonSalience":55,"facts":[{"factKey":"movable_box.presence","tier":"far","channel":"vision","contentKey":"movable_box.presence","conditionKeys":[]},{"factKey":"movable_box.structure","tier":"medium","channel":"vision","contentKey":"movable_box.structure","conditionKeys":[]},{"factKey":"movable_box.grips","tier":"near","channel":"vision","contentKey":"movable_box.grips","conditionKeys":[]},{"factKey":"movable_box.wear","tier":"intimate","channel":"vision","contentKey":"movable_box.wear","conditionKeys":[]}],"partialFacts":[]},"affordance":{"actionKeys":["move_object_to"]}}}'::jsonb)
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;

UPDATE "world_entities"
SET "definition_version" = 3,
    "updated_at" = now()
WHERE "definition_key" IN ('first_room.cabinet', 'first_room.paper_note', 'first_room.movable_box')
  AND "definition_version" < 3;
