INSERT INTO "simulation_character_generation_anchors" (
  "character_id",
  "species_key",
  "foundation_state",
  "first_facet_key",
  "command_constraints",
  "private_tags",
  "batch_id",
  "batch_index"
)
SELECT
  "id",
  'human',
  'active',
  'appearance.base',
  '{"publicRoleKey":"general_population","anchorDomainKeys":[]}'::jsonb,
  '[]'::jsonb,
  NULL,
  NULL
FROM "simulation_characters"
WHERE "creation_mode" = 'random_generated'
ON CONFLICT ("character_id") DO NOTHING;
