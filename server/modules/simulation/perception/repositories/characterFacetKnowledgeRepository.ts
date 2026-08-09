import { and, eq, sql } from "drizzle-orm";

import {
  KnownCharacterFacetSchema,
  type KnownCharacterFacet,
  type KnownCharacterFacetInput,
} from "../../../../../shared/contracts/perception";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationCharacterFacetKnowledge } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();

const parseRow = (
  row: typeof simulationCharacterFacetKnowledge.$inferSelect,
): KnownCharacterFacet => KnownCharacterFacetSchema.parse({
  observerCharacterId: row.observerCharacterId,
  targetCharacterId: row.targetCharacterId,
  facetKey: row.facetKey,
  knowledgeLevel: row.knowledgeLevel,
  observedComponentKeys: row.observedComponentKeys,
  observedFacts: row.observedFacts,
  sourceKinds: row.sourceKinds,
  sourceReferences: row.sourceReferences,
  firstObservedAtWorldTime: toIso(row.firstObservedAtWorldTime),
  lastObservedAtWorldTime: toIso(row.lastObservedAtWorldTime),
  rulesVersion: row.rulesVersion,
});

export class CharacterFacetKnowledgeRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async find(
    observerCharacterId: string,
    targetCharacterId: string,
    facetKey: string,
  ): Promise<KnownCharacterFacet | null> {
    const [row] = await this.database.select().from(simulationCharacterFacetKnowledge).where(and(
      eq(simulationCharacterFacetKnowledge.observerCharacterId, observerCharacterId),
      eq(simulationCharacterFacetKnowledge.targetCharacterId, targetCharacterId),
      eq(simulationCharacterFacetKnowledge.facetKey, facetKey),
    )).limit(1);
    return row ? parseRow(row) : null;
  }

  public async listKnownAbout(
    observerCharacterId: string,
    targetCharacterId: string,
  ): Promise<KnownCharacterFacet[]> {
    const rows = await this.database.select().from(simulationCharacterFacetKnowledge).where(and(
      eq(simulationCharacterFacetKnowledge.observerCharacterId, observerCharacterId),
      eq(simulationCharacterFacetKnowledge.targetCharacterId, targetCharacterId),
    ));
    return rows.map(parseRow).sort((left, right) => left.facetKey.localeCompare(right.facetKey));
  }

  /**
   * 后续接触只能增加已知层级并合并当时真正暴露的事实；目录升级不会自动补充旧观察。
   * 合并在数据库冲突分支完成，避免两个同时发生的接触互相覆盖。
   */
  public async remember(
    input: KnownCharacterFacetInput,
  ): Promise<KnownCharacterFacet> {
    const value = KnownCharacterFacetSchema.parse(input);
    const { experienceContext: _readProjection, ...storedValue } = value;
    const [row] = await this.database.insert(simulationCharacterFacetKnowledge).values(storedValue)
      .onConflictDoUpdate({
        target: [
          simulationCharacterFacetKnowledge.observerCharacterId,
          simulationCharacterFacetKnowledge.targetCharacterId,
          simulationCharacterFacetKnowledge.facetKey,
        ],
        set: {
          knowledgeLevel: sql`greatest(${simulationCharacterFacetKnowledge.knowledgeLevel}, excluded.knowledge_level)`,
          observedComponentKeys: sql`(
            select coalesce(jsonb_agg(item order by first_position), '[]'::jsonb)
            from (
              select item, min(position) as first_position
              from jsonb_array_elements(${simulationCharacterFacetKnowledge.observedComponentKeys} || excluded.observed_component_keys)
                with ordinality entries(item, position)
              group by item
            ) deduplicated
          )`,
          observedFacts: sql`(
            select coalesce(jsonb_agg(item order by first_position), '[]'::jsonb)
            from (
              select item, min(position) as first_position
              from jsonb_array_elements(${simulationCharacterFacetKnowledge.observedFacts} || excluded.observed_facts)
                with ordinality entries(item, position)
              group by item
            ) deduplicated
          )`,
          sourceKinds: sql`(
            select coalesce(jsonb_agg(item order by first_position), '[]'::jsonb)
            from (
              select item, min(position) as first_position
              from jsonb_array_elements(${simulationCharacterFacetKnowledge.sourceKinds} || excluded.source_kinds)
                with ordinality entries(item, position)
              group by item
            ) deduplicated
          )`,
          sourceReferences: sql`(
            select coalesce(jsonb_agg(item order by first_position), '[]'::jsonb)
            from (
              select item, min(position) as first_position
              from jsonb_array_elements(${simulationCharacterFacetKnowledge.sourceReferences} || excluded.source_references)
                with ordinality entries(item, position)
              group by item
            ) deduplicated
          )`,
          firstObservedAtWorldTime: sql`least(${simulationCharacterFacetKnowledge.firstObservedAtWorldTime}, excluded.first_observed_at_world_time)`,
          lastObservedAtWorldTime: sql`greatest(${simulationCharacterFacetKnowledge.lastObservedAtWorldTime}, excluded.last_observed_at_world_time)`,
          rulesVersion: sql`greatest(${simulationCharacterFacetKnowledge.rulesVersion}, excluded.rules_version)`,
          updatedAt: new Date().toISOString(),
        },
      })
      .returning();
    if (!row) throw new Error("人物分面观察记忆提交后没有返回记录");
    return parseRow(row);
  }
}
