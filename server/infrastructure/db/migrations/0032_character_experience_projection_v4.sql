-- 测试期自动人物经历改用 v4 选择性玩家投影与更严格的参与者/物件约束。
-- 迁移前必须由 backup:current-character-recreation 建立冷备份；人生、人物、地图、对话、
-- authored/runtime_action 世界事件均保留，只清除旧自动经历及其派生资料。

CREATE TEMP TABLE "_experience_v4_affected_lives" ON COMMIT DROP AS
SELECT DISTINCT "life_id"
FROM "simulation_world_events"
WHERE "source_kind" = 'generated_history';

DELETE FROM "simulation_character_facet_knowledge"
WHERE "facet_key" = 'experience.known_events';

DELETE FROM "simulation_character_facets"
WHERE "facet_key" = 'experience.known_events';

-- 先移除由旧自动事件开始的持有期，再恢复被旧自动事件结束的既有持有期。
-- 顺序不能颠倒，否则同一实体可能短暂出现两个活动持有期并触发唯一约束。
DELETE FROM "simulation_entity_ownership_periods"
WHERE "acquired_event_id" IN (
  SELECT "id" FROM "simulation_world_events" WHERE "source_kind" = 'generated_history'
);

UPDATE "simulation_entity_ownership_periods"
SET
  "ended_at_world_time" = NULL,
  "relinquished_event_id" = NULL,
  "updated_at" = now()
WHERE "relinquished_event_id" IN (
  SELECT "id" FROM "simulation_world_events" WHERE "source_kind" = 'generated_history'
);

DELETE FROM "simulation_world_events"
WHERE "source_kind" = 'generated_history';

-- 关系证据随事件级联删除；聚合表没有事件外键，必须从剩余证据重新建立。
DELETE FROM "simulation_character_relationships"
WHERE "life_id" IN (SELECT "life_id" FROM "_experience_v4_affected_lives");

INSERT INTO "simulation_character_relationships" (
  "life_id",
  "left_character_id",
  "right_character_id",
  "status",
  "strength",
  "familiarity",
  "evidence_kinds",
  "evidence_count",
  "created_at",
  "updated_at"
)
SELECT
  "life_id",
  "left_character_id",
  "right_character_id",
  CASE WHEN bool_or("certainty" = 'established') THEN 'established' ELSE 'possible' END,
  LEAST(100, SUM("strength"))::integer,
  LEAST(100, ROUND(SUM(CASE WHEN "certainty" = 'established' THEN "strength" * 0.8 ELSE "strength" * 0.3 END)))::integer,
  to_jsonb(array_agg(DISTINCT "evidence_kind" ORDER BY "evidence_kind")),
  COUNT(*)::integer,
  MIN("created_at"),
  now()
FROM "simulation_character_relationship_evidence"
WHERE "life_id" IN (SELECT "life_id" FROM "_experience_v4_affected_lives")
GROUP BY "life_id", "left_character_id", "right_character_id";
