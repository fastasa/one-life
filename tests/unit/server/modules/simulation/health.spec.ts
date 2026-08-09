import { describe, expect, it } from "vitest";

import {
  BODY_PART_DEFINITIONS,
  BODY_PART_DEFINITION_BY_KEY,
  BodyPartDefinitionSchema,
  createStandardBodyState,
  projectBodyCapabilities,
} from "../../../../../server/modules/simulation";

const characterId = "00000000-0000-4000-8000-000000000001";
const now = "2026-08-02T08:00:00.000Z";

const bodyInput = (conditions: Array<Record<string, unknown>> = []) => ({
  bodyPlanKey: "female_standard" as const,
  baseDevelopment: 100,
  baseIntegrity: 100,
  measurementOverrides: [],
  conditions: conditions as never[],
});

describe("身体部位字典", () => {
  it("部位键唯一、结构合法且父节点存在", () => {
    const keys = BODY_PART_DEFINITIONS.map((definition) => definition.key);
    expect(new Set(keys).size).toBe(keys.length);

    for (const definition of BODY_PART_DEFINITIONS) {
      expect(() => BodyPartDefinitionSchema.parse(definition)).not.toThrow();
      if (definition.parentKey) {
        expect(BODY_PART_DEFINITION_BY_KEY.has(definition.parentKey)).toBe(true);
      }
    }
  });

  it("明确区分左右腿、脚趾和睾丸", () => {
    expect(BODY_PART_DEFINITION_BY_KEY.get("left_thigh")?.displayName).toBe("左大腿");
    expect(BODY_PART_DEFINITION_BY_KEY.get("right_foot")?.displayName).toBe("右脚");
    expect(BODY_PART_DEFINITION_BY_KEY.get("left_toe_1")?.ordinal).toBe(1);
    expect(BODY_PART_DEFINITION_BY_KEY.get("right_toe_5")?.ordinal).toBe(5);
    expect(BODY_PART_DEFINITION_BY_KEY.get("left_testicle")?.bodyPlanKeys).toEqual([
      "male_standard",
    ]);
    expect(BODY_PART_DEFINITION_BY_KEY.get("right_testicle")?.bodyPlanKeys).toEqual([
      "male_standard",
    ]);
  });

  it("标准身体方案确定性建立适用部位，但不伪造未测量尺寸", () => {
    const state = createStandardBodyState({ characterId, body: bodyInput(), now });
    const keys = state.bodyParts.map((part) => part.definitionKey);
    expect(keys).toContain("uterus");
    expect(keys).not.toContain("left_testicle");
    expect(state.bodyParts.every((part) => part.lengthMm === null && part.integrity === 100)).toBe(true);
  });

  it("左小腿骨折降低腿部支撑与移动，而昏迷阻断自主行动相关能力", () => {
    const fractured = createStandardBodyState({
      characterId,
      now,
      body: bodyInput([{ definitionKey: "left_lower_leg", conditionKey: "fracture", affectedTissueKey: "bone", severity: 60, pain: 65, bleedingRateMlPerMin: 0, infectionLevel: 0 }]),
    });
    const fractureProjection = projectBodyCapabilities(fractured.bodyParts, fractured.bodyConditions);
    expect(fractureProjection.find((item) => item.key === "left_leg_support")).toMatchObject({ status: "impaired" });
    expect(fractureProjection.find((item) => item.key === "locomotion")?.factor).toBeLessThan(1);

    const unconscious = createStandardBodyState({
      characterId,
      now,
      body: bodyInput([{ definitionKey: "brain", conditionKey: "unconscious", affectedTissueKey: "nervous", severity: 100, pain: 0, bleedingRateMlPerMin: 0, infectionLevel: 0 }]),
    });
    const unconsciousProjection = projectBodyCapabilities(unconscious.bodyParts, unconscious.bodyConditions);
    expect(unconsciousProjection.find((item) => item.key === "consciousness")).toMatchObject({ status: "blocked", factor: 0 });
    expect(unconsciousProjection.find((item) => item.key === "locomotion")).toMatchObject({ status: "blocked", factor: 0 });
  });
});
