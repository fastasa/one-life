import { describe, expect, it } from "vitest";

import {
  CharacterSkillSchema,
  SKILL_DEFINITIONS,
  SkillDefinitionSchema,
} from "../../../../../server/modules/simulation";

const characterId = "00000000-0000-4000-8000-000000000001";

describe("受控技能字典", () => {
  it("包含 58 个唯一且结构合法的技能", () => {
    const keys = SKILL_DEFINITIONS.map((definition) => definition.key);

    expect(SKILL_DEFINITIONS).toHaveLength(58);
    expect(new Set(keys).size).toBe(58);
    for (const definition of SKILL_DEFINITIONS) {
      expect(() => SkillDefinitionSchema.parse(definition)).not.toThrow();
      expect(definition.practiceActionKeys.length).toBeGreaterThan(0);
    }
  });

  it("接受 0 到 20 级和三档天赋", () => {
    for (const level of [0, 20]) {
      for (const talent of ["ordinary", "gifted", "exceptional"] as const) {
        expect(
          CharacterSkillSchema.parse({
            characterId,
            skillKey: "medicine",
            level,
            experience: 0,
            talent,
          }),
        ).toMatchObject({ level, talent });
      }
    }
  });

  it("拒绝未知技能和越界等级", () => {
    expect(() =>
      CharacterSkillSchema.parse({
        characterId,
        skillKey: "invented_by_model",
        level: 1,
        experience: 0,
        talent: "ordinary",
      }),
    ).toThrow();

    for (const level of [-1, 21]) {
      expect(() =>
        CharacterSkillSchema.parse({
          characterId,
          skillKey: "walking",
          level,
          experience: 0,
          talent: "ordinary",
        }),
      ).toThrow();
    }
  });
});
