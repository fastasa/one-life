import { describe, expect, it } from "vitest";

import {
  CharacterDecisionTendencySchema,
  DecisionTendencyKeySchema,
} from "../../../../../server/modules/simulation";
import { decideCharacterRequest } from "../../../../../server/modules/simulation/personality/decisionRules";

const characterId = "00000000-0000-4000-8000-000000000001";

describe("决策倾向协议", () => {
  it("只登记六项代码决策倾向", () => {
    expect(DecisionTendencyKeySchema.options).toEqual([
      "trust",
      "riskTolerance",
      "autonomy",
      "compassion",
      "socialApproach",
      "discipline",
    ]);
  });

  it("倾向值和证据充分度限制在 0 到 100", () => {
    expect(
      CharacterDecisionTendencySchema.parse({
        characterId,
        key: "discipline",
        value: 80,
        confidence: 20,
        updatedAt: "2026-08-02T10:00:00.000Z",
        sourceVersion: "developer_defined_v1",
      }),
    ).toMatchObject({ value: 80, confidence: 20 });

    expect(() =>
      CharacterDecisionTendencySchema.parse({
        characterId,
        key: "discipline",
        value: 101,
        confidence: 20,
        updatedAt: "2026-08-02T10:00:00.000Z",
        sourceVersion: "developer_defined_v1",
      }),
    ).toThrow();
  });

  it("开发强制模式只跳过意愿判断并留下明确回执", () => {
    const decision = decideCharacterRequest({
      lifeId: "00000000-0000-4000-8000-000000000002",
      turnId: "00000000-0000-4000-8000-000000000003",
      actorId: characterId,
      requestContent: "把箱子搬到 7,4",
      tendencies: DecisionTendencyKeySchema.options.map((key) => ({ key, value: 0 })),
      mode: "developer_forced",
    });

    expect(decision.accepted).toBe(true);
    expect(decision.receipts[0]).toMatchObject({
      decisionKey: "accept_character_request",
      probabilityOrWeights: { accept: 1, reject: 0 },
      selectedOptionKey: "accept",
      contextModifiers: expect.arrayContaining([{ key: "developer_forced", value: 1 }]),
    });
  });
});
