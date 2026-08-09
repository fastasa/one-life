import type { AgentToolRegistry } from "./toolRegistry";

export const WORLD_AGENT_SKILL_CATALOG = {
  "world.generate-character-batches": {
    id: "world.generate-character-batches",
    title: "批量生成人物",
    description: "把自然语言人口需求编译为受控、零模型、原子人物批次。",
    bodySource: "skill/generate-character-batches/SKILL.md",
  },
} as const;

export type WorldAgentSkillId = keyof typeof WORLD_AGENT_SKILL_CATALOG;

export const WORLD_AGENT_SUPPLY_MANIFEST = {
  profileId: "world.general",
  version: "v1",
  responsibility: "理解自然语言世界任务，按需读取专业 skill，并只通过正式注册工具修改权威世界状态。",
  residentCore: {
    source: "server/modules/agent-runtime/worldAgentSupply.ts",
    rules: [
      "自然语言只编译为结构化意图，不能直接成为世界事实。",
      "代码掌握合法键、约束、数值、权限、事务与存档。",
      "skill 不是权限；真实工具注册表是执行权限上限。",
    ],
  },
  skillGrants: [{
    skillId: "world.generate-character-batches" as WorldAgentSkillId,
    loadMode: "on_demand" as const,
    activation: ["model_tool"] as const,
    failurePolicy: "required" as const,
  }],
  toolPolicy: {
    registrySource: "server/modules/agent-runtime/worldAgentToolRegistry.ts",
    commonTools: ["generateCharactersBatch"] as const,
    deferredDiscovery: true,
  },
} as const;

export const resolveWorldAgentToolSupply = (registry: AgentToolRegistry) => {
  const registered = new Set(registry.list().map((tool) => tool.name));
  const commonTools = [...WORLD_AGENT_SUPPLY_MANIFEST.toolPolicy.commonTools];
  const activeTools = commonTools.filter((name) => registered.has(name));
  return {
    profileId: WORLD_AGENT_SUPPLY_MANIFEST.profileId,
    activeTools,
    deferredDiscovery: WORLD_AGENT_SUPPLY_MANIFEST.toolPolicy.deferredDiscovery,
    diagnostics: commonTools
      .filter((name) => !registered.has(name))
      .map((toolName) => ({
        kind: "manifest_common_tool_not_registered" as const,
        toolName,
        registrySource: WORLD_AGENT_SUPPLY_MANIFEST.toolPolicy.registrySource,
      })),
  };
};
