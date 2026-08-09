import { createDatabaseRuntime } from "../../server/infrastructure/db/client";
import { startLocalRuntimeContext } from "../development/localRuntime";

const SOURCE_FACET_KEYS = [
  "record.public_trace",
  "reputation.public_account",
  "private.disclosure_fragment",
] as const;
const auditLegacy = process.argv.includes("--audit-legacy");
const expectClean = process.argv.includes("--expect-clean");

const localRuntime = await startLocalRuntimeContext();
const databaseUrl = localRuntime.environment.DATABASE_URL;
if (!databaseUrl) throw new Error("人物事件验收没有取得本地数据库地址");
const database = createDatabaseRuntime(databaseUrl);

const count = async (query: string, values: unknown[] = []) => {
  const result = await database.pool.query<{ count: number }>(query, values);
  return Number(result.rows[0]?.count ?? -1);
};

try {
  const tableResult = await database.pool.query<{
    legacy_events: string | null;
    world_events: string | null;
    character_links: string | null;
    entity_links: string | null;
    relationship_evidence: string | null;
  }>(`
    select
      to_regclass('public.simulation_character_events')::text as legacy_events,
      to_regclass('public.simulation_world_events')::text as world_events,
      to_regclass('public.simulation_world_event_characters')::text as character_links,
      to_regclass('public.simulation_world_event_entities')::text as entity_links,
      to_regclass('public.simulation_character_relationship_evidence')::text as relationship_evidence
  `);
  const tables = tableResult.rows[0]!;
  const experienceFacets = await count(
    "select count(*)::int as count from simulation_character_facets where facet_key = 'experience.known_events'",
  );
  const experienceKnowledge = await count(
    "select count(*)::int as count from simulation_character_facet_knowledge where facet_key = 'experience.known_events'",
  );

  if (auditLegacy) {
    const legacyEvents = tables.legacy_events
      ? await count("select count(*)::int as count from simulation_character_events")
      : 0;
    console.log(JSON.stringify({
      ok: true,
      phase: "legacy_pre_migration_audit",
      legacyEventTable: tables.legacy_events,
      legacyEvents,
      experienceFacets,
      experienceKnowledge,
      modelCalls: 0,
    }));
  } else {
    if (tables.legacy_events !== null) throw new Error("旧人物私有事件表仍然存在");
    const requiredTables = {
      world_events: tables.world_events,
      character_links: tables.character_links,
      entity_links: tables.entity_links,
      relationship_evidence: tables.relationship_evidence,
    };
    for (const [key, value] of Object.entries(requiredTables)) {
      if (!value) throw new Error(`共享世界事件表缺失：${key}`);
    }

    const [sourceFacets, sourceKnowledge, worldEvents, characterLinks, entityLinks, relationshipEvidence,
      invalidSkeletons, missingSubjectLinks, orphanCharacterLinks, orphanEntityLinks, orphanRelationshipEvidence] = await Promise.all([
      count(
        "select count(*)::int as count from simulation_character_facets where facet_key = any($1::text[])",
        [[...SOURCE_FACET_KEYS]],
      ),
      count(
        "select count(*)::int as count from simulation_character_facet_knowledge where facet_key = any($1::text[])",
        [[...SOURCE_FACET_KEYS]],
      ),
      count("select count(*)::int as count from simulation_world_events"),
      count("select count(*)::int as count from simulation_world_event_characters"),
      count("select count(*)::int as count from simulation_world_event_entities"),
      count("select count(*)::int as count from simulation_character_relationship_evidence"),
      count("select count(*)::int as count from simulation_world_events where skeleton->>'schemaVersion' <> '2' or skeleton ? 'mannerKey' or skeleton ? 'participantCharacterIds'"),
      count(`select count(*)::int as count from simulation_world_events e where not exists (
        select 1 from simulation_world_event_characters c
        where c.event_id = e.id and c.character_id = e.subject_character_id and c.event_role = 'subject'
      )`),
      count(`select count(*)::int as count from simulation_world_event_characters c
        left join simulation_world_events e on e.id = c.event_id where e.id is null`),
      count(`select count(*)::int as count from simulation_world_event_entities x
        left join simulation_world_events e on e.id = x.event_id where e.id is null`),
      count(`select count(*)::int as count from simulation_character_relationship_evidence r
        left join simulation_world_events s on s.id = r.source_event_id
        left join simulation_world_events e on e.id = r.related_event_id
        where s.id is null or e.id is null`),
    ]);
    if (sourceFacets !== 0 || sourceKnowledge !== 0) {
      throw new Error(`已退役来源资料尚未清空：facets=${sourceFacets}, knowledge=${sourceKnowledge}`);
    }
    if ([invalidSkeletons, missingSubjectLinks, orphanCharacterLinks, orphanEntityLinks, orphanRelationshipEvidence]
      .some((value) => value !== 0)) {
      throw new Error(`共享事件不变式失败：invalidSkeletons=${invalidSkeletons}, missingSubjectLinks=${missingSubjectLinks}, orphanCharacterLinks=${orphanCharacterLinks}, orphanEntityLinks=${orphanEntityLinks}, orphanRelationshipEvidence=${orphanRelationshipEvidence}`);
    }
    if (expectClean && [worldEvents, experienceFacets, experienceKnowledge, relationshipEvidence].some((value) => value !== 0)) {
      throw new Error(`旧经历数据没有完全清空：worldEvents=${worldEvents}, facets=${experienceFacets}, knowledge=${experienceKnowledge}, relationshipEvidence=${relationshipEvidence}`);
    }
    console.log(JSON.stringify({
      ok: true,
      phase: expectClean ? "post_migration_clean" : "shared_world_event_foundation",
      tables: requiredTables,
      counts: { worldEvents, characterLinks, entityLinks, relationshipEvidence, experienceFacets, experienceKnowledge },
      invariants: { invalidSkeletons, missingSubjectLinks, orphanCharacterLinks, orphanEntityLinks, orphanRelationshipEvidence },
      retiredSourceFacets: sourceFacets,
      retiredSourceKnowledge: sourceKnowledge,
      modelCalls: 0,
    }));
  }
} finally {
  await database.close();
  await localRuntime.postgres.stop();
}
