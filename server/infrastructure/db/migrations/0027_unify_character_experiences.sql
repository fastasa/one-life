-- 旧的三种来源分面把同一件事件重复展示，并可能伪造叙述者关系。
-- 测试期直接清除这些派生数据与 v1 单事件骨架；人物基础资料保留，首次探查时按 v2 重建 3～5 条经历。
DELETE FROM "simulation_character_facet_knowledge"
WHERE "facet_key" IN (
  'record.public_trace',
  'reputation.public_account',
  'private.disclosure_fragment',
  'experience.known_events'
);

DELETE FROM "simulation_character_facets"
WHERE "facet_key" IN (
  'record.public_trace',
  'reputation.public_account',
  'private.disclosure_fragment',
  'experience.known_events'
);

DELETE FROM "simulation_character_events";
