import {
  CHARACTER_COVERT_ROLE_KEYS,
  CHARACTER_PUBLIC_ROLE_KEYS,
  GENERATION_DOMAIN_KEYS,
  PROGRESSIVE_CHARACTER_FACET_KEYS,
  GenerateCharactersBatchSpecificationSchema,
} from "../../../shared/contracts/characterGeneration";
import type { AppDatabase } from "../../infrastructure/db/client";
import { CharacterBatchGenerationService } from "../../application/simulation/characterBatchGenerationService";
import { AgentToolRegistry } from "./toolRegistry";

const firstFacetKeys = ["appearance.base", ...PROGRESSIVE_CHARACTER_FACET_KEYS];

export const GENERATE_CHARACTERS_BATCH_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "idempotencyKey", "batchSeed", "count", "publicRoleKey", "firstFacetKey",
    "anchorDomainKeys", "ageRange", "specialGroups",
  ],
  properties: {
    idempotencyKey: { type: "string", minLength: 1, maxLength: 120 },
    batchSeed: { type: "string", minLength: 1, maxLength: 240 },
    count: { type: "integer", minimum: 1, maximum: 1000 },
    publicRoleKey: { type: "string", enum: [...CHARACTER_PUBLIC_ROLE_KEYS] },
    firstFacetKey: { type: "string", enum: firstFacetKeys },
    anchorDomainKeys: { type: "array", maxItems: 16, uniqueItems: true, items: { type: "string", enum: [...GENERATION_DOMAIN_KEYS] } },
    ageRange: {
      type: "object", additionalProperties: false,
      required: ["minimumYears", "maximumYears"],
      properties: {
        minimumYears: { type: "integer", minimum: 0, maximum: 150 },
        maximumYears: { type: "integer", minimum: 0, maximum: 150 },
      },
    },
    specialGroups: {
      type: "array", maxItems: 32,
      items: {
        type: "object", additionalProperties: false,
        required: ["count", "covertRoleKey", "anchorDomainKeys"],
        properties: {
          count: { type: "integer", minimum: 1, maximum: 1000 },
          covertRoleKey: { type: "string", enum: [...CHARACTER_COVERT_ROLE_KEYS] },
          publicRoleKey: { type: "string", enum: [...CHARACTER_PUBLIC_ROLE_KEYS] },
          anchorDomainKeys: { type: "array", maxItems: 16, uniqueItems: true, items: { type: "string", enum: [...GENERATION_DOMAIN_KEYS] } },
        },
      },
    },
  },
} satisfies Record<string, unknown>;

export const createWorldAgentToolRegistry = (database: AppDatabase) => {
  const registry = new AgentToolRegistry();
  registry.register({
    name: "generateCharactersBatch",
    brief: "在当前人生中以零模型、原子事务生成 1 至 1000 名最小人物草稿，可指定公开身份、第一面和精确隐藏人物数量。",
    inputSchema: GenerateCharactersBatchSpecificationSchema,
    jsonSchema: GENERATE_CHARACTERS_BATCH_JSON_SCHEMA,
    execute: async (specification, context) => {
      const generated = await new CharacterBatchGenerationService(database).generate(context.lifeId, specification);
      return {
        status: "success",
        content: generated.created
          ? `已原子生成 ${generated.batch.characterIds.length} 名人物草稿。`
          : "该人物批次已经存在，本次返回幂等重放结果。",
        details: {
          batchId: generated.batch.id,
          created: generated.created,
          count: generated.batch.characterIds.length,
          foundationState: "draft",
          firstFacetKey: generated.batch.specification.firstFacetKey,
          publicRoleKey: generated.batch.specification.publicRoleKey,
          specialCounts: generated.specialCounts,
          modelCalls: 0,
          turnId: context.turnId,
        },
      };
    },
  });
  return registry;
};
