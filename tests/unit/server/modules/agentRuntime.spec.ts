import { describe, expect, it } from "vitest";
import { z } from "zod";

import { AgentToolRegistry } from "../../../../server/modules/agent-runtime/toolRegistry";
import { loadWorldAgentSkill, WorldAgentSkillLoaderError } from "../../../../server/modules/agent-runtime/worldAgentSkillLoader";
import { resolveWorldAgentToolSupply, WORLD_AGENT_SUPPLY_MANIFEST } from "../../../../server/modules/agent-runtime/worldAgentSupply";

describe("世界 Agent 供给与权限边界", () => {
  it("按显式注册表装载批量人物 skill，不接受任意路径或未知 skill", async () => {
    const loaded = await loadWorldAgentSkill("world.generate-character-batches");
    expect(loaded.bodySource).toBe("skill/generate-character-batches/SKILL.md");
    expect(loaded.body).toContain("generateCharactersBatch");
    expect(loaded.body).not.toContain("TODO");
    await expect(loadWorldAgentSkill("../../secrets"))
      .rejects.toBeInstanceOf(WorldAgentSkillLoaderError);
  });

  it("manifest 的工具名只和真实 registry 求交集，不能凭声明获得权限", () => {
    const registry = new AgentToolRegistry();
    expect(resolveWorldAgentToolSupply(registry)).toMatchObject({
      activeTools: [],
      diagnostics: [{ kind: "manifest_common_tool_not_registered", toolName: "generateCharactersBatch" }],
    });
    registry.register({
      name: "generateCharactersBatch",
      brief: "测试注册工具",
      inputSchema: z.object({}),
      jsonSchema: { type: "object", properties: {} },
      execute: async () => ({ status: "success", content: "ok", details: {} }),
    });
    expect(resolveWorldAgentToolSupply(registry)).toMatchObject({
      profileId: "world.general",
      activeTools: ["generateCharactersBatch"],
      diagnostics: [],
    });
    expect(WORLD_AGENT_SUPPLY_MANIFEST.skillGrants).toEqual([expect.objectContaining({
      skillId: "world.generate-character-batches",
      loadMode: "on_demand",
    })]);
  });

  it("工具执行前由 Zod 参数协议统一拒绝越界数量", async () => {
    const registry = new AgentToolRegistry();
    registry.register({
      name: "bounded",
      brief: "边界测试",
      inputSchema: z.object({ count: z.number().int().max(1000) }),
      jsonSchema: { type: "object" },
      execute: async (args) => ({ status: "success", content: String(args.count), details: {} }),
    });
    await expect(registry.execute("bounded", { count: 1001 }, {
      lifeId: "00000000-0000-4000-8000-000000000001",
      turnId: "test-turn",
    })).rejects.toBeInstanceOf(z.ZodError);
  });
});
