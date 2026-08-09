import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  WORLD_AGENT_SKILL_CATALOG,
  type WorldAgentSkillId,
} from "./worldAgentSupply";

export class WorldAgentSkillLoaderError extends Error {
  public constructor(public readonly kind: "skill_not_registered" | "skill_body_unavailable", message: string) {
    super(message);
    this.name = "WorldAgentSkillLoaderError";
  }
}

const loaders: Record<WorldAgentSkillId, () => Promise<string>> = {
  "world.generate-character-batches": async () => {
    const source = WORLD_AGENT_SKILL_CATALOG["world.generate-character-batches"].bodySource;
    return readFile(resolve(process.cwd(), source), "utf8");
  },
};

export const loadWorldAgentSkill = async (skillId: string) => {
  const loader = loaders[skillId as WorldAgentSkillId];
  if (!loader) {
    throw new WorldAgentSkillLoaderError("skill_not_registered", `世界 Agent skill ${skillId} 没有注册 loader`);
  }
  try {
    const body = (await loader()).trim();
    if (!body) throw new Error("skill 正文为空");
    return {
      skillId: skillId as WorldAgentSkillId,
      body,
      bodySource: WORLD_AGENT_SKILL_CATALOG[skillId as WorldAgentSkillId].bodySource,
    };
  } catch (error) {
    throw new WorldAgentSkillLoaderError(
      "skill_body_unavailable",
      `世界 Agent skill ${skillId} 无法装载：${error instanceof Error ? error.message : "未知错误"}`,
    );
  }
};
