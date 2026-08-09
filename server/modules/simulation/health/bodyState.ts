import { randomUUID } from "node:crypto";

import type {
  CharacterBodyCapabilityDtoSchema,
  CharacterBodyConditionDtoSchema,
  CharacterBodyPartDtoSchema,
  DeveloperBodyInputSchema,
} from "../../../../shared/contracts/character";
import type { z } from "zod";

import { BODY_PART_DEFINITIONS, BODY_PART_DEFINITION_BY_KEY } from "./bodyPartCatalog";
import { BodyCapabilityKeySchema, type BodyCapabilityKey } from "./contracts";

type DeveloperBodyInput = z.infer<typeof DeveloperBodyInputSchema>;
export type BodyPartRecord = z.infer<typeof CharacterBodyPartDtoSchema>;
export type BodyConditionRecord = z.infer<typeof CharacterBodyConditionDtoSchema>;
export type BodyCapabilityRecord = z.infer<typeof CharacterBodyCapabilityDtoSchema>;

const CAPABILITY_KEYS = BodyCapabilityKeySchema.options;

export const createStandardBodyState = (input: {
  characterId: string;
  body: DeveloperBodyInput;
  now: string;
}) => {
  const definitions = BODY_PART_DEFINITIONS.filter((definition) =>
    definition.bodyPlanKeys.includes(input.body.bodyPlanKey),
  );
  const overrides = new Map(input.body.measurementOverrides.map((item) => [item.definitionKey, item]));
  for (const key of overrides.keys()) {
    if (!definitions.some((definition) => definition.key === key)) {
      throw new Error(`身体方案 ${input.body.bodyPlanKey} 不包含部位 ${key}`);
    }
  }

  const idByDefinition = new Map(definitions.map((definition) => [definition.key, randomUUID()]));
  const bodyParts: BodyPartRecord[] = definitions.map((definition) => {
    const override = overrides.get(definition.key);
    return {
      id: idByDefinition.get(definition.key)!,
      characterId: input.characterId,
      definitionKey: definition.key,
      parentPartId: definition.parentKey ? idByDefinition.get(definition.parentKey) ?? null : null,
      development: override?.development ?? input.body.baseDevelopment,
      integrity: override?.integrity ?? input.body.baseIntegrity,
      lengthMm: override?.lengthMm ?? null,
      widthMm: override?.widthMm ?? null,
      thicknessMm: override?.thicknessMm ?? null,
      weightGrams: override?.weightGrams ?? null,
      present: override?.present ?? true,
      generatedByVersion: "standard-body-v1",
      updatedAt: input.now,
    };
  });

  const bodyConditions: BodyConditionRecord[] = input.body.conditions.map((condition) => {
    const bodyPartId = idByDefinition.get(condition.definitionKey);
    if (!bodyPartId) {
      throw new Error(`伤情引用了身体方案中不存在的部位 ${condition.definitionKey}`);
    }
    return {
      id: randomUUID(),
      characterId: input.characterId,
      bodyPartId,
      conditionKey: condition.conditionKey,
      affectedTissueKey: condition.affectedTissueKey,
      severity: condition.severity,
      pain: condition.pain,
      bleedingRateMlPerMin: condition.bleedingRateMlPerMin,
      infectionLevel: condition.infectionLevel,
      startedAt: input.now,
      resolvedAt: null,
      sourceEventId: randomUUID(),
    };
  });

  return { bodyParts, bodyConditions };
};

const conditionFactor = (condition: BodyConditionRecord) => {
  if (condition.conditionKey === "amputation") return 0;
  if (condition.conditionKey === "fracture") return Math.max(0.1, 1 - condition.severity / 125);
  if (condition.conditionKey === "sprain") return Math.max(0.35, 1 - condition.severity / 160);
  if (condition.conditionKey === "unconscious") return 0;
  if (condition.conditionKey === "pain") return Math.max(0.5, 1 - condition.severity / 200);
  return Math.max(0.55, 1 - condition.severity / 225);
};

export const projectBodyCapabilities = (
  bodyParts: readonly BodyPartRecord[],
  bodyConditions: readonly BodyConditionRecord[],
): BodyCapabilityRecord[] => {
  const partById = new Map(bodyParts.map((part) => [part.id, part]));
  const factors = new Map<BodyCapabilityKey, number>(CAPABILITY_KEYS.map((key) => [key, 1]));
  const reasons = new Map<BodyCapabilityKey, Set<string>>(CAPABILITY_KEYS.map((key) => [key, new Set()]));
  const sources = new Map<BodyCapabilityKey, Set<string>>(CAPABILITY_KEYS.map((key) => [key, new Set()]));

  for (const part of bodyParts) {
    const definition = BODY_PART_DEFINITION_BY_KEY.get(part.definitionKey);
    if (!definition) continue;
    const partFactor = part.present ? part.integrity / 100 : 0;
    for (const key of definition.capabilityContributionKeys) {
      if (partFactor < (factors.get(key) ?? 1)) factors.set(key, partFactor);
      if (partFactor < 1) {
        reasons.get(key)?.add(part.present ? `integrity:${part.definitionKey}` : `missing:${part.definitionKey}`);
        sources.get(key)?.add(part.id);
      }
    }
  }

  for (const condition of bodyConditions.filter((item) => item.resolvedAt === null)) {
    const part = partById.get(condition.bodyPartId);
    const definition = part ? BODY_PART_DEFINITION_BY_KEY.get(part.definitionKey) : undefined;
    const affected = new Set<BodyCapabilityKey>(definition?.capabilityContributionKeys ?? []);
    if (condition.conditionKey === "unconscious") affected.add("consciousness");
    for (const key of affected) {
      factors.set(key, Math.min(factors.get(key) ?? 1, conditionFactor(condition)));
      reasons.get(key)?.add(`condition:${condition.conditionKey}`);
      sources.get(key)?.add(condition.bodyPartId);
    }
  }

  const consciousness = factors.get("consciousness") ?? 1;
  if (consciousness === 0) {
    for (const key of CAPABILITY_KEYS) {
      if (["circulation", "respiration"].includes(key)) continue;
      factors.set(key, 0);
      reasons.get(key)?.add("dependency:consciousness");
    }
  }

  const leftSupport = factors.get("left_leg_support") ?? 1;
  const rightSupport = factors.get("right_leg_support") ?? 1;
  const balance = factors.get("balance_control") ?? 1;
  const locomotion = Math.min(
    factors.get("locomotion") ?? 1,
    consciousness,
    (leftSupport + rightSupport) / 2,
    balance,
  );
  factors.set("locomotion", locomotion);
  if (locomotion < 1) reasons.get("locomotion")?.add("dependency:leg_support_or_balance");

  return CAPABILITY_KEYS.map((key) => {
    const factor = Math.max(0, Math.min(1, factors.get(key) ?? 1));
    return {
      key,
      status: factor === 0 ? "blocked" : factor < 0.75 ? "impaired" : "available",
      factor,
      reasonCodes: [...(reasons.get(key) ?? [])].sort(),
      sourcePartIds: [...(sources.get(key) ?? [])].sort(),
      ruleVersion: 1,
    };
  });
};
