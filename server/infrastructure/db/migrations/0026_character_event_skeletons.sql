CREATE TABLE "simulation_character_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE CASCADE,
  "subject_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "event_key" varchar(120) NOT NULL,
  "skeleton" jsonb NOT NULL,
  "generator_version" varchar(80) NOT NULL,
  "sub_seed" varchar(240) NOT NULL,
  "signature" varchar(500) NOT NULL,
  "rules_version" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_character_events_rules_check" CHECK ("rules_version" > 0)
);

CREATE UNIQUE INDEX "simulation_character_events_subject_key_unique"
  ON "simulation_character_events" ("subject_character_id", "event_key");
CREATE INDEX "simulation_character_events_life_signature_idx"
  ON "simulation_character_events" ("life_id", "signature");

-- v1 固定成句来源分面不能转换成真实世界事件；测试环境明确允许清除，禁止兼容刷新。
DELETE FROM "simulation_character_facet_knowledge"
WHERE "facet_key" IN ('record.public_trace', 'reputation.public_account', 'private.disclosure_fragment');

DELETE FROM "simulation_character_facets"
WHERE "facet_key" IN ('record.public_trace', 'reputation.public_account', 'private.disclosure_fragment');
