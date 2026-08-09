-- 测试期人物经历语义升级采用干净重建：旧事件、经历分面和观察知识不迁移。
-- 人生、人物、房间、世界实体、对话和其他分面不在清理范围内。
DELETE FROM "simulation_character_facet_knowledge"
WHERE "facet_key" = 'experience.known_events';

DELETE FROM "simulation_character_facets"
WHERE "facet_key" = 'experience.known_events';

DROP TABLE "simulation_character_events";

CREATE TABLE "simulation_world_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE CASCADE,
  "subject_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "event_key" varchar(120) NOT NULL,
  "skeleton" jsonb NOT NULL,
  "generator_version" varchar(80) NOT NULL,
  "sub_seed" varchar(240) NOT NULL,
  "signature" varchar(500) NOT NULL,
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE RESTRICT,
  "started_at_world_time" timestamp with time zone NOT NULL,
  "ended_at_world_time" timestamp with time zone NOT NULL,
  "rules_version" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_world_events_time_check" CHECK ("started_at_world_time" <= "ended_at_world_time"),
  CONSTRAINT "simulation_world_events_rules_check" CHECK ("rules_version" > 0)
);

CREATE UNIQUE INDEX "simulation_world_events_subject_key_unique"
  ON "simulation_world_events" ("subject_character_id", "event_key");
CREATE INDEX "simulation_world_events_life_signature_idx"
  ON "simulation_world_events" ("life_id", "signature");
CREATE INDEX "simulation_world_events_room_time_idx"
  ON "simulation_world_events" ("room_id", "started_at_world_time", "ended_at_world_time");

CREATE TABLE "simulation_world_event_characters" (
  "event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "event_role" varchar(40) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("event_id", "character_id")
);
CREATE INDEX "simulation_world_event_characters_character_idx"
  ON "simulation_world_event_characters" ("character_id", "event_id");

CREATE TABLE "simulation_world_event_entities" (
  "event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "entity_id" uuid NOT NULL REFERENCES "world_entities"("id") ON DELETE RESTRICT,
  "event_role" varchar(40) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("event_id", "entity_id", "event_role")
);
CREATE INDEX "simulation_world_event_entities_entity_idx"
  ON "simulation_world_event_entities" ("entity_id", "event_id");

CREATE TABLE "simulation_character_relationship_evidence" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE CASCADE,
  "left_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "right_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "evidence_kind" varchar(48) NOT NULL,
  "certainty" varchar(24) NOT NULL,
  "strength" integer NOT NULL,
  "source_event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "related_event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_character_relationship_evidence_pair_check" CHECK ("left_character_id" < "right_character_id"),
  CONSTRAINT "simulation_character_relationship_evidence_certainty_check" CHECK ("certainty" IN ('possible', 'established')),
  CONSTRAINT "simulation_character_relationship_evidence_strength_check" CHECK ("strength" BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX "simulation_character_relationship_evidence_unique"
  ON "simulation_character_relationship_evidence" (
    "left_character_id",
    "right_character_id",
    "evidence_kind",
    "source_event_id",
    "related_event_id"
  );
CREATE INDEX "simulation_character_relationship_evidence_pair_idx"
  ON "simulation_character_relationship_evidence" ("left_character_id", "right_character_id");
