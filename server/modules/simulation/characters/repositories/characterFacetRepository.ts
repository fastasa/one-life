import { and, asc, eq, inArray } from "drizzle-orm";

import {
  CharacterFacetRecordSchema,
  type CharacterFacetRecord,
} from "../../../../../shared/contracts/characterGeneration";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import { simulationCharacterFacets } from "../../../../infrastructure/db/schema";

const toIso = (value: string) => new Date(value).toISOString();

const parseRow = (row: typeof simulationCharacterFacets.$inferSelect): CharacterFacetRecord =>
  CharacterFacetRecordSchema.parse({
    ...row,
    materializedAtWorldTime: toIso(row.materializedAtWorldTime),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });

export type MaterializeCharacterFacetInput = Omit<
  CharacterFacetRecord,
  "createdAt" | "updatedAt"
>;

export class CharacterFacetRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async find(characterId: string, facetKey: string): Promise<CharacterFacetRecord | null> {
    const [row] = await this.database
      .select()
      .from(simulationCharacterFacets)
      .where(and(
        eq(simulationCharacterFacets.characterId, characterId),
        eq(simulationCharacterFacets.facetKey, facetKey),
      ))
      .limit(1);
    return row ? parseRow(row) : null;
  }

  public async findByCharacterIds(characterIds: string[]): Promise<CharacterFacetRecord[]> {
    if (characterIds.length === 0) return [];
    const rows = await this.database
      .select()
      .from(simulationCharacterFacets)
      .where(inArray(simulationCharacterFacets.characterId, characterIds))
      .orderBy(asc(simulationCharacterFacets.characterId), asc(simulationCharacterFacets.facetKey));
    return rows.map(parseRow);
  }

  /**
   * 数据库唯一键保证同一分面只会第一次提交成功；并发冲突方读取胜出的正式事实，
   * 不把第二次随机结果当作兜底。
   */
  public async materialize(input: MaterializeCharacterFacetInput): Promise<{
    record: CharacterFacetRecord;
    created: boolean;
  }> {
    const [inserted] = await this.database
      .insert(simulationCharacterFacets)
      .values(input)
      .onConflictDoNothing({
        target: [simulationCharacterFacets.characterId, simulationCharacterFacets.facetKey],
      })
      .returning();
    if (inserted) return { record: parseRow(inserted), created: true };

    const existing = await this.find(input.characterId, input.facetKey);
    if (!existing) throw new Error(`分面 ${input.facetKey} 并发提交后无法读回`);
    return { record: existing, created: false };
  }
}
