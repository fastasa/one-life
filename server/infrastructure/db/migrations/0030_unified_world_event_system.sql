-- 测试期共享经历表仍只有人物生成写入口，本次按产品要求干净替换。
-- 冷备份由迁移前的 backup:current-character-recreation 产物提供；人生、人物、地图和对话不清理。
DELETE FROM "simulation_character_facet_knowledge"
WHERE "facet_key" = 'experience.known_events';

DELETE FROM "simulation_character_facets"
WHERE "facet_key" = 'experience.known_events';

DROP TABLE "simulation_character_relationship_evidence";
DROP TABLE "simulation_world_event_entities";
DROP TABLE "simulation_world_event_characters";
DROP TABLE "simulation_world_events";

CREATE TABLE "simulation_world_events" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE CASCADE,
  "source_kind" varchar(32) NOT NULL,
  "source_key" varchar(240) NOT NULL,
  "status" varchar(24) DEFAULT 'active' NOT NULL,
  "revision" integer DEFAULT 1 NOT NULL,
  "supersedes_event_id" uuid REFERENCES "simulation_world_events"("id") ON DELETE RESTRICT,
  "actor_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "action_key" varchar(160) NOT NULL,
  "summary" varchar(500) NOT NULL,
  "fact" jsonb NOT NULL,
  "started_at_world_time" timestamp with time zone NOT NULL,
  "ended_at_world_time" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_world_events_source_check" CHECK ("source_kind" IN ('generated_history','runtime_action','authored')),
  CONSTRAINT "simulation_world_events_status_check" CHECK ("status" IN ('active','superseded','retracted')),
  CONSTRAINT "simulation_world_events_time_check" CHECK ("started_at_world_time" <= "ended_at_world_time"),
  CONSTRAINT "simulation_world_events_revision_check" CHECK ("revision" > 0)
);
CREATE UNIQUE INDEX "simulation_world_events_life_source_unique"
  ON "simulation_world_events" ("life_id", "source_kind", "source_key");
CREATE INDEX "simulation_world_events_life_time_idx"
  ON "simulation_world_events" ("life_id", "started_at_world_time", "ended_at_world_time");
CREATE INDEX "simulation_world_events_actor_time_idx"
  ON "simulation_world_events" ("actor_character_id", "started_at_world_time");

CREATE TABLE "simulation_world_event_revisions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "revision" integer NOT NULL,
  "operation" varchar(24) NOT NULL,
  "fact" jsonb,
  "reason" varchar(500) NOT NULL,
  "performed_by" varchar(32) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_world_event_revisions_revision_check" CHECK ("revision" > 0),
  CONSTRAINT "simulation_world_event_revisions_operation_check" CHECK ("operation" IN ('created','corrected','retracted')),
  CONSTRAINT "simulation_world_event_revisions_performer_check" CHECK ("performed_by" IN ('simulation','developer','migration','authored_anchor'))
);
CREATE UNIQUE INDEX "simulation_world_event_revisions_event_revision_unique"
  ON "simulation_world_event_revisions" ("event_id", "revision");

CREATE TABLE "simulation_world_event_characters" (
  "event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "event_role" varchar(40) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("event_id", "character_id", "event_role")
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

CREATE TABLE "simulation_world_event_places" (
  "event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "room_id" uuid NOT NULL REFERENCES "simulation_rooms"("id") ON DELETE RESTRICT,
  "event_role" varchar(40) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("event_id", "room_id", "event_role")
);
CREATE INDEX "simulation_world_event_places_room_idx"
  ON "simulation_world_event_places" ("room_id", "event_id");

CREATE TABLE "simulation_entity_ownership_periods" (
  "id" uuid PRIMARY KEY NOT NULL,
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE CASCADE,
  "entity_id" uuid NOT NULL REFERENCES "world_entities"("id") ON DELETE RESTRICT,
  "owner_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "ownership_kind" varchar(24) NOT NULL,
  "started_at_world_time" timestamp with time zone NOT NULL,
  "ended_at_world_time" timestamp with time zone,
  "acquired_event_id" uuid NOT NULL REFERENCES "simulation_world_events"("id") ON DELETE CASCADE,
  "relinquished_event_id" uuid REFERENCES "simulation_world_events"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "simulation_entity_ownership_periods_kind_check" CHECK ("ownership_kind" IN ('owned','borrowed')),
  CONSTRAINT "simulation_entity_ownership_periods_time_check" CHECK ("ended_at_world_time" IS NULL OR "started_at_world_time" <= "ended_at_world_time")
);
CREATE INDEX "simulation_entity_ownership_periods_entity_time_idx"
  ON "simulation_entity_ownership_periods" ("entity_id", "started_at_world_time");
CREATE UNIQUE INDEX "simulation_entity_ownership_periods_active_unique"
  ON "simulation_entity_ownership_periods" ("entity_id") WHERE "ended_at_world_time" IS NULL;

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
  CONSTRAINT "simulation_character_relationship_evidence_certainty_check" CHECK ("certainty" IN ('possible','established')),
  CONSTRAINT "simulation_character_relationship_evidence_strength_check" CHECK ("strength" BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX "simulation_character_relationship_evidence_unique"
  ON "simulation_character_relationship_evidence" ("left_character_id", "right_character_id", "evidence_kind", "source_event_id", "related_event_id");
CREATE INDEX "simulation_character_relationship_evidence_pair_idx"
  ON "simulation_character_relationship_evidence" ("left_character_id", "right_character_id");

CREATE TABLE "simulation_character_relationships" (
  "life_id" uuid NOT NULL REFERENCES "life_instances"("id") ON DELETE CASCADE,
  "left_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "right_character_id" uuid NOT NULL REFERENCES "simulation_characters"("id") ON DELETE CASCADE,
  "status" varchar(24) NOT NULL,
  "strength" integer NOT NULL,
  "familiarity" integer NOT NULL,
  "evidence_kinds" jsonb NOT NULL,
  "evidence_count" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("left_character_id", "right_character_id"),
  CONSTRAINT "simulation_character_relationships_pair_check" CHECK ("left_character_id" < "right_character_id"),
  CONSTRAINT "simulation_character_relationships_status_check" CHECK ("status" IN ('possible','established')),
  CONSTRAINT "simulation_character_relationships_strength_check" CHECK ("strength" BETWEEN 0 AND 100),
  CONSTRAINT "simulation_character_relationships_familiarity_check" CHECK ("familiarity" BETWEEN 0 AND 100),
  CONSTRAINT "simulation_character_relationships_evidence_count_check" CHECK ("evidence_count" > 0)
);
CREATE INDEX "simulation_character_relationships_life_idx"
  ON "simulation_character_relationships" ("life_id");
