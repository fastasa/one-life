import { isDeepStrictEqual } from "node:util";

import {
  CharacterGenerationBatchRecordSchema,
  GenerateCharactersBatchSpecificationSchema,
  type CharacterGenerationBatchRecord,
  type GenerateCharactersBatchSpecification,
} from "../../../shared/contracts/characterGeneration";
import type { AppDatabase, DatabaseSession } from "../../infrastructure/db/client";
import {
  simulationCharacterFacets,
  simulationCharacterGenerationAnchors,
  simulationCharacterGenerationBatches,
  simulationCharacterProfiles,
  simulationCharacters,
} from "../../infrastructure/db/schema";
import {
  CHARACTER_DRAFT_GENERATOR_VERSION,
  generateCharacterBatchDrafts,
} from "../../modules/simulation/characters/generation/characterBatchGenerator";
import { stableUuidFromSeed } from "../../modules/simulation/characters/generation/seededRandom";
import { CharacterGenerationRepository } from "../../modules/simulation/characters/repositories/characterGenerationRepository";
import { WorldClockRepository } from "../../modules/simulation/time/repositories/worldClockRepository";
import { SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";

export type CharacterBatchGenerationResult = {
  batch: CharacterGenerationBatchRecord;
  created: boolean;
  specialCounts: Record<string, number>;
};

const specialCountsFor = (specification: GenerateCharactersBatchSpecification) =>
  specification.specialGroups.reduce<Record<string, number>>((counts, group) => {
    counts[group.covertRoleKey] = (counts[group.covertRoleKey] ?? 0) + group.count;
    return counts;
  }, {});

/**
 * 一次调用生成整批人口池草稿。没有逐人物模型、并行任务或部分成功：任一写入失败会回滚整批。
 */
export class CharacterBatchGenerationService {
  public constructor(private readonly database: AppDatabase) {}

  public async generate(
    lifeId: string,
    rawSpecification: GenerateCharactersBatchSpecification,
  ): Promise<CharacterBatchGenerationResult> {
    const specification = GenerateCharactersBatchSpecificationSchema.parse(rawSpecification);
    const clock = await new WorldClockRepository(this.database).findByLifeId(lifeId);
    if (!clock) throw new SimulationRuntimeError("not_found", "没有找到要生成角色的人生世界");
    const batchId = stableUuidFromSeed(`${lifeId}|character-batch|${specification.idempotencyKey}`);
    const drafts = generateCharacterBatchDrafts({ lifeId, worldTime: clock.worldTime, specification });
    const result = await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      const [insertedBatch] = await session.insert(simulationCharacterGenerationBatches).values({
        id: batchId,
        lifeId,
        idempotencyKey: specification.idempotencyKey,
        batchSeed: specification.batchSeed,
        specification,
        characterIds: drafts.map((draft) => draft.id),
      }).onConflictDoNothing({
        target: [
          simulationCharacterGenerationBatches.lifeId,
          simulationCharacterGenerationBatches.idempotencyKey,
        ],
      }).returning();
      if (!insertedBatch) {
        const existing = await new CharacterGenerationRepository(session)
          .findBatch(lifeId, specification.idempotencyKey);
        if (!existing) throw new Error("批量角色幂等冲突后无法读回正式批次");
        if (!isDeepStrictEqual(existing.specification, specification)) {
          throw new SimulationRuntimeError("conflict", "同一个批量幂等键不能提交不同的人物规格");
        }
        return { batch: existing, created: false };
      }

      await session.insert(simulationCharacters).values(drafts.map((draft) => ({
        id: draft.id,
        lifeId,
        name: draft.name,
        sexAtBirth: draft.sexAtBirth,
        birthAt: draft.birthAt,
        deathAt: null,
        creationMode: "random_generated" as const,
        generatorVersion: CHARACTER_DRAFT_GENERATOR_VERSION,
        generationSeed: draft.generationSeed,
      })));
      await session.insert(simulationCharacterGenerationAnchors).values(drafts.map((draft, batchIndex) => ({
        characterId: draft.id,
        speciesKey: "human",
        foundationState: "draft",
        firstFacetKey: draft.firstFacetKey,
        commandConstraints: {
          publicRoleKey: draft.publicRoleKey,
          anchorDomainKeys: draft.anchorDomainKeys,
        },
        privateTags: draft.privateTags,
        batchId,
        batchIndex,
      })));
      const facetedDrafts = drafts.filter((draft): draft is typeof draft & { facet: NonNullable<typeof draft.facet> } =>
        draft.facet !== null);
      if (facetedDrafts.length > 0) {
        await session.insert(simulationCharacterFacets).values(facetedDrafts.map((draft) => ({
          characterId: draft.id,
          facetKey: draft.firstFacetKey,
          payload: draft.facet.payload,
          generatorVersion: draft.facet.generatorVersion,
          subSeed: draft.facet.subSeed,
          basisComponentKeys: draft.facet.basisComponentKeys,
          basisDomainKeys: draft.facet.basisDomainKeys,
          materializedBy: "simulation",
          materializedAtWorldTime: clock.worldTime,
        })));
      }
      const appearances = drafts.filter((draft) => draft.appearance !== null);
      if (appearances.length > 0) {
        await session.insert(simulationCharacterProfiles).values(appearances.map((draft) => ({
          characterId: draft.id,
          expressionNotes: "",
          appearance: draft.appearance,
        })));
      }
      return {
        batch: CharacterGenerationBatchRecordSchema.parse({
          ...insertedBatch,
          createdAt: new Date(insertedBatch.createdAt).toISOString(),
          updatedAt: new Date(insertedBatch.updatedAt).toISOString(),
        }),
        created: true,
      };
    });
    return { ...result, specialCounts: specialCountsFor(specification) };
  }
}
