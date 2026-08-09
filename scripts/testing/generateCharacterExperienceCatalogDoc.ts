import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CORE_CHARACTER_EVENT_ACTIONS,
  CHARACTER_EVENT_SAFE_OUTCOME_PHRASES,
} from "../../server/modules/simulation/characters/events/characterEventActionCatalog";
import {
  CHARACTER_EVENT_ASPECT_PHRASES,
  CHARACTER_EVENT_CIRCUMSTANCE_PHRASES,
  CHARACTER_EVENT_MANNER_DEFINITIONS,
  CHARACTER_EVENT_MOTIVATION_PHRASES,
} from "../../server/modules/simulation/characters/events/characterEventPredicateCatalog";
import { CHARACTER_EXPERIENCE_TIME_PREDICATES } from "../../server/modules/simulation/characters/events/characterExperienceRenderer";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const outputPath = resolve(repositoryRoot, "docs/features/characters/人物经历语义目录.md");

const categoryLabels: Readonly<Record<string, string>> = {
  place: "地点、移动与值守",
  object: "物件操作、制作、信息与所有权",
  work: "生产与生计",
  care: "照护",
  knowledge: "知识与管理",
  art: "艺术",
  survival: "生存",
  movement: "特殊移动",
  social: "社会共同事件",
  conflict: "冲突共同事件",
};

const roleLabels: Readonly<Record<string, string>> = {
  target: "目标物",
  tool: "工具",
  material: "材料",
  container: "容器",
  content: "内容物",
  product: "成品",
  trade_good: "交换物",
  evidence: "资料/证据",
  source: "来源",
  destination: "目的物",
  possession: "所有物",
  garment: "穿戴物",
};

const dimensionLabels: Readonly<Record<string, string>> = {
  pace: "速度与节奏",
  care: "谨慎与精度",
  competence: "熟练程度",
  method: "用力与工具方法",
  social: "社会情境",
  strategy: "执行策略",
  attitude: "行动态度",
};

const formatList = (values: readonly string[], empty = "无") => values.length > 0 ? values.join("、") : empty;

const formatObjectSlot = (objectSlot: typeof CORE_CHARACTER_EVENT_ACTIONS[number]["objectSlots"][number]) => {
  const constraints = [
    `${roleLabels[objectSlot.role] ?? objectSlot.role}${objectSlot.requirement === "optional" ? "（可选）" : ""}`,
    objectSlot.referenceMode === "definition_kind" ? "引用种类" : "引用实例",
    objectSlot.requiredAnySemanticKeys.length > 0 ? `任一语义=${formatList(objectSlot.requiredAnySemanticKeys)}` : null,
    objectSlot.requiredAllSemanticKeys.length > 0 ? `全部语义=${formatList(objectSlot.requiredAllSemanticKeys)}` : null,
    objectSlot.excludedAnySemanticKeys.length > 0 ? `排除语义=${formatList(objectSlot.excludedAnySemanticKeys)}` : null,
    objectSlot.requiredAnyAffordanceKeys.length > 0 ? `任一能力=${formatList(objectSlot.requiredAnyAffordanceKeys)}` : null,
    objectSlot.sameTypeAsRole ? `须与${roleLabels[objectSlot.sameTypeAsRole] ?? objectSlot.sameTypeAsRole}同型` : null,
    objectSlot.containsRole ? `须能容纳${roleLabels[objectSlot.containsRole] ?? objectSlot.containsRole}` : null,
  ].filter((value): value is string => value !== null);
  return constraints.join("；");
};

const lines: string[] = [
  "# 人物经历语义目录",
  "",
  "> 本文档由 `scripts/testing/generateCharacterExperienceCatalogDoc.ts` 从正式代码目录生成。代码是唯一真值，请勿手改本表。",
  "",
  "## 当前规模",
  "",
  `- 通用动作根：${CORE_CHARACTER_EVENT_ACTIONS.length} 个。`,
  `- 方式谓词：${CHARACTER_EVENT_MANNER_DEFINITIONS.length} 个。`,
  `- 时间表达：${CHARACTER_EXPERIENCE_TIME_PREDICATES.length} 档。`,
  `- 过程阶段：${Object.keys(CHARACTER_EVENT_ASPECT_PHRASES).length} 种。`,
  `- 情境谓词：${Object.keys(CHARACTER_EVENT_CIRCUMSTANCE_PHRASES).length} 种。`,
  `- 动机谓词：${Object.keys(CHARACTER_EVENT_MOTIVATION_PHRASES).length} 种。`,
  `- 结果谓词：${Object.keys(CHARACTER_EVENT_SAFE_OUTCOME_PHRASES).length} 种。`,
  "- 地点和物件不复制静态中文清单：地点来自真实房间，物件来自活动世界实体及其组件/能力投影。",
  "- `authored_only` 表示必须由真实共同事件或作者入口提交，随机人物经历不得单边捏造关系。",
  "- 动作包真值：`core.generic@4`；事件骨架 `schemaVersion=2`；自然语言由渲染器重新投影。",
  "",
  "## 通用动作根",
  "",
];

for (const categoryKey of [...new Set(CORE_CHARACTER_EVENT_ACTIONS.map((action) => action.categoryKey))]) {
  lines.push(
    `### ${categoryLabels[categoryKey] ?? categoryKey}`,
    "",
    "| 动作键 / 记录种类 | 自然表达 | 地点与引用约束 | 年龄、技能与领域 | 过程与方式约束 | 情境与动机 | 允许结果 | 生成边界 |",
    "|---|---|---|---|---|---|---|---|",
  );
  for (const action of CORE_CHARACTER_EVENT_ACTIONS.filter((entry) => entry.categoryKey === categoryKey)) {
    const references = action.objectSlots.map(formatObjectSlot);
    if (action.participantRole) references.push(`人物参与者=${action.participantRole}`);
    if (action.requiredAnyPlaceSemanticKeys.length > 0) {
      references.unshift(`地点任一语义=${formatList(action.requiredAnyPlaceSemanticKeys)}`);
    }
    const skillBoundary = [
      `最低年龄=${action.minimumAgeYears}`,
      `技能=${formatList(action.relatedSkillKeys)}`,
      action.domainSignals.length > 0
        ? `领域=${action.domainSignals.map((signal) => `${signal.key}(${signal.weight})`).join("、")}`
        : "领域=无",
    ].join("；");
    const mannerBoundary = [
      `阶段=${formatList(action.aspectKeys)}`,
      `方式档案=${formatList(action.mannerProfiles)}`,
      `方式数=0-${action.maximumMannerCount}`,
      action.allowedMannerKeys.length > 0 ? `方式白名单=${formatList(action.allowedMannerKeys)}` : null,
      action.excludedMannerKeys.length > 0 ? `排除方式=${formatList(action.excludedMannerKeys)}` : null,
    ].filter((value): value is string => value !== null).join("；");
    const predicateBoundary = `情境=${formatList(action.circumstanceKeys)}；动机=${formatList(action.motivationKeys)}`;
    lines.push(`| \`${action.key}\` / ${action.recordKind} | ${action.expressions.join(" / ")} | ${references.join("<br>") || "仅引用地点"} | ${skillBoundary} | ${mannerBoundary} | ${predicateBoundary} | ${action.outcomeKeys.join("、")} | ${action.generationMode}；权重=${action.baseWeight} |`);
  }
  lines.push("");
}

lines.push(
  "## 方式谓词",
  "",
  "| 谓词键 | 维度 | 中文表达变体 | 使用约束 |",
  "|---|---|---|---|",
);
for (const definition of CHARACTER_EVENT_MANNER_DEFINITIONS) {
  const constraints = [
    definition.minimumRelatedSkillLevel === undefined ? null : `相关技能不低于 ${definition.minimumRelatedSkillLevel}`,
    definition.maximumRelatedSkillLevel === undefined ? null : `相关技能不高于 ${definition.maximumRelatedSkillLevel}`,
    definition.requiredObjectRole ? `需要${roleLabels[definition.requiredObjectRole] ?? definition.requiredObjectRole}` : null,
    definition.requiredAnyObjectSemanticKeys ? `物件任一语义=${formatList(definition.requiredAnyObjectSemanticKeys)}` : null,
    definition.requiresParticipant ? "需要真实参与者" : null,
    definition.requiresNoParticipant ? "不得存在参与者" : null,
  ].filter((value): value is string => value !== null);
  lines.push(`| \`${definition.key}\` | ${dimensionLabels[definition.dimension]} | ${definition.phrases.join(" / ")} | ${constraints.join("；") || "由动作档案限制"} |`);
}

lines.push("", "## 时间表达", "", "| 键 | 玩家表达 | 最大距今天数 |", "|---|---|---:|");
for (const predicate of CHARACTER_EXPERIENCE_TIME_PREDICATES) {
  lines.push(`| \`${predicate.key}\` | ${predicate.text} | ${predicate.maximumDays ?? "不限"} |`);
}

const appendPredicateTable = (title: string, entries: Readonly<Record<string, string>>) => {
  lines.push("", `## ${title}`, "", "| 谓词键 | 玩家表达 |", "|---|---|");
  for (const [key, phrase] of Object.entries(entries)) lines.push(`| \`${key}\` | ${phrase || "单次事件，不额外加词"} |`);
};
appendPredicateTable("过程阶段", CHARACTER_EVENT_ASPECT_PHRASES);
appendPredicateTable("情境谓词", CHARACTER_EVENT_CIRCUMSTANCE_PHRASES);
appendPredicateTable("动机谓词", CHARACTER_EVENT_MOTIVATION_PHRASES);
appendPredicateTable(
  "结果谓词",
  Object.fromEntries(Object.entries(CHARACTER_EVENT_SAFE_OUTCOME_PHRASES).map(([key, phrases]) => [key, phrases.join(" / ")])),
);

lines.push(
  "",
  "## 组合硬规则",
  "",
  "1. 一个事件可以没有方式谓词，最多三个；存在多个时不能来自同一维度。遗失、睡眠等事实宁可留空，也不强填假副词。",
  "2. 熟练/生疏表达读取相关技能等级；工具表达必须真的存在工具引用；合力/受指导表达必须真的存在参与者。",
  "3. 多物件动作分别冻结目标、容器、内容物、材料和工具；同型比对等关系在选取阶段验证，正文只消费结构化角色，不从中文反推实体。",
  "4. 结果由每个动作自己的白名单选择；通用安全表达只负责未知世界包的最低可读回退。",
  "5. 跨人物动作全部为 `authored_only`，直到真实共同事件以同一事务提交参与者事实。",
  "6. AI 获得 semanticFrame 与去重 references，只能扩写冻结语义，不能另造地点、物件、参与者或结果。",
  "",
);

const content = `${lines.join("\n")}\n`;
if (process.argv.includes("--check")) {
  const existing = await readFile(outputPath, "utf8").catch(() => "");
  if (existing !== content) throw new Error("人物经历语义目录不是由当前代码生成，请运行 npm run generate:character-experience-catalog-doc");
  console.log(JSON.stringify({ ok: true, outputPath, actionRoots: CORE_CHARACTER_EVENT_ACTIONS.length }));
} else {
  await writeFile(outputPath, content, "utf8");
  console.log(JSON.stringify({ ok: true, outputPath, actionRoots: CORE_CHARACTER_EVENT_ACTIONS.length }));
}
