INSERT INTO "world_entity_definitions" ("definition_key", "definition_version", "data") VALUES
(
  'core.character_subject',
  3,
  '{"typeKey":"subject.character","displayName":"角色主体","kind":"character","components":{"characterSubject":{"source":"simulation_character","slots":[{"key":"left_hand","relation":"held","maxItems":1,"exposure":"exposed","occupiedResourceKeys":["left_hand"]},{"key":"right_hand","relation":"held","maxItems":1,"exposure":"exposed","occupiedResourceKeys":["right_hand"]},{"key":"both_hands","relation":"held","maxItems":1,"exposure":"exposed","occupiedResourceKeys":["left_hand","right_hand"]},{"key":"left_ring_finger","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"right_ring_finger","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"torso","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"legs","relation":"equipped","maxItems":1,"exposure":"exposed"},{"key":"back","relation":"equipped","maxItems":1,"exposure":"exposed"}]}}}'::jsonb
)
ON CONFLICT ("definition_key", "definition_version") DO NOTHING;
--> statement-breakpoint
UPDATE "world_entities"
SET "definition_version" = 3, "updated_at" = now()
WHERE "definition_key" = 'core.character_subject' AND "definition_version" < 3;
