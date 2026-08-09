UPDATE "simulation_room_scenes"
SET
  "definition" = jsonb_set(
    jsonb_set(
      "definition",
      '{objects}',
      (
        SELECT jsonb_agg(
          CASE
            WHEN object_definition ->> 'key' = 'mechanism' THEN
              jsonb_set(
                object_definition,
                '{collider}',
                '{"shape":"rectangle","widthMeters":0.6,"heightMeters":1.2}'::jsonb,
                false
              )
            ELSE object_definition
          END
          ORDER BY object_ordinality
        )
        FROM jsonb_array_elements("definition" -> 'objects')
          WITH ORDINALITY AS scene_objects(object_definition, object_ordinality)
      ),
      false
    ),
    '{sceneVersion}',
    '2'::jsonb,
    false
  ),
  "updated_at" = now()
WHERE "definition" ->> 'sceneKey' = 'first_room_handcrafted'
  AND "definition" ->> 'sceneVersion' = '1'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements("definition" -> 'objects') AS scene_objects(object_definition)
    WHERE object_definition ->> 'key' = 'mechanism'
  );
