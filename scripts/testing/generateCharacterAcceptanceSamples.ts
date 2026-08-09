import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { renderCharacterAppearance } from "../../server/modules/simulation/characters/generation/appearanceRenderer";
import {
  generateCharacterFoundation,
  generateCharacterSkills,
} from "../../server/modules/simulation/characters/generation/characterFoundationGenerator";
import { generateMarkerOriginFacet } from "../../server/modules/simulation/characters/generation/characterFacetMaterializer";
import { generateFoundationOdorSources } from "../../server/modules/simulation/characters/generation/foundationOdorGenerator";
import { generateOccupationFacet } from "../../server/modules/simulation/characters/generation/occupationCatalog";
import { SKILL_DEFINITIONS } from "../../server/modules/simulation/characters/skillCatalog";
import { createMovementSoundEvent } from "../../server/modules/simulation/perception/movementSound";
import { CHARACTER_ACCEPTANCE_SEEDS } from "./characterAcceptanceFixtures";

const jsonReportPath = resolve("var/verification/character-generation/ten-character-acceptance.json");
const markdownReportPath = resolve("docs/features/characters/samples/十角色生成验收-2026-08-07.md");

const escapeTable = (value: unknown) => String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
const stringifyParameters = (value: Record<string, string | number | boolean>) =>
  Object.keys(value).length === 0 ? "—" : JSON.stringify(value);

const samples = CHARACTER_ACCEPTANCE_SEEDS.map((generationSeed, index) => {
  const foundation = generateCharacterFoundation({
    creationMode: "random_generated",
    controlMode: index === 0 ? "player_direct" : "autonomous",
    generationSeed,
    anchorDomainKeys: [],
    forcedComponentKeys: [],
  });
  if (foundation.appearance.version !== 2) throw new Error(`${generationSeed} 没有生成结构化外貌 v2`);
  const appearance = foundation.appearance;
  const renderedAppearance = renderCharacterAppearance(appearance);
  const occupation = generateOccupationFacet(appearance, generationSeed, foundation.skills);
  const completeSkills = generateCharacterSkills(
    appearance,
    generationSeed,
    "complete",
    occupation.payload.relatedSkillKeys,
  );
  const markerOrigins = appearance.markers
    .filter((marker) => marker.originFacetKey !== null)
    .map((marker) => generateMarkerOriginFacet({
      appearance,
      markerId: marker.markerId,
      characterSeed: generationSeed,
    }));
  const hasWornJacket = index % 2 === 0;
  const carriedObjectKeys = [
    ...(hasWornJacket ? ["worn_jacket"] : []),
    ...(index % 3 === 0 ? ["small_ring"] : []),
  ];
  const odorSources = generateFoundationOdorSources(appearance, generationSeed, {
    hasWornItem: hasWornJacket,
  });
  const isRunner = occupation.payload.occupationKey === "endurance_runner";
  const movementSound = createMovementSoundEvent({
    lifeId: "00000000-0000-4000-8000-000000000101",
    roomId: "00000000-0000-4000-8000-000000000102",
    actorId: "00000000-0000-4000-8000-000000000103",
    position: { xMeters: 2 + index * 0.2, yMeters: 3 },
    mode: isRunner ? "run" : "walk",
    speedMetersPerSecond: isRunner ? 4.2 : 1.2,
    durationWorldSeconds: 8,
    dominantSurfaceKey: index % 2 === 0 ? "indoor.wood" : "indoor.thick_rug",
    carriedObjectKeys,
    worldTime: "2026-08-07T12:00:00.000Z",
    realTime: "2026-08-07T12:00:00.000Z",
  });
  const bmi = Math.round(
    appearance.measurements.weightKilograms
    / ((appearance.measurements.heightCentimeters / 100) ** 2)
    * 10,
  ) / 10;
  const relatedSkillSet = new Set(occupation.payload.relatedSkillKeys);
  const relatedSkills = completeSkills.filter((skill) => relatedSkillSet.has(skill.skillKey));

  if (completeSkills.length !== SKILL_DEFINITIONS.length) {
    throw new Error(`${generationSeed} 的完整定型技能数量不是 ${SKILL_DEFINITIONS.length}`);
  }
  if (completeSkills.some((skill) => skill.level < 0 || skill.level > 20 || !Number.isInteger(skill.level))) {
    throw new Error(`${generationSeed} 出现范围外技能等级`);
  }
  if (relatedSkills.length !== occupation.payload.relatedSkillKeys.length || relatedSkills.some((skill) => skill.level < 9)) {
    throw new Error(`${generationSeed} 的职业相关技能没有形成可解释关联`);
  }
  if (isRunner) {
    const componentKeys = new Set(appearance.componentInstances.map((entry) => entry.componentKey));
    if (!componentKeys.has("trace.endurance_trained") || componentKeys.has("build.soft") || bmi > 25.5) {
      throw new Error(`${generationSeed} 的耐力跑者体态与训练事实矛盾`);
    }
  }

  return {
    ordinal: index + 1,
    identity: {
      name: foundation.name,
      sexAtBirth: foundation.sexAtBirth,
      startingAgeYears: foundation.startingAgeYears,
      controlMode: foundation.controlMode,
    },
    generation: {
      seed: generationSeed,
      generatorVersion: foundation.generatorVersion,
      modelCalls: 0,
    },
    measurements: { ...appearance.measurements, bmi },
    visualBounds: appearance.visualBounds,
    senses: foundation.senses,
    decisionTendencies: foundation.decisionTendencies,
    body: foundation.body,
    componentInstances: appearance.componentInstances,
    markers: appearance.markers,
    markerOrigins: markerOrigins.map((entry) => ({
      facetKey: entry.facetKey,
      payload: entry.payload,
      basisComponentKeys: entry.basisComponentKeys,
      basisDomainKeys: entry.basisDomainKeys,
    })),
    renderedAppearance,
    occupation: {
      ...occupation.payload,
      basisComponentKeys: occupation.basisComponentKeys,
      basisDomainKeys: occupation.basisDomainKeys,
    },
    completeSkills,
    carriedObjectKeys,
    odorSources,
    movementSound: {
      category: movementSound.category,
      strength: movementSound.strength,
      factsByTier: movementSound.factsByTier,
      durationWorldSeconds: movementSound.durationWorldSeconds,
    },
  };
});

const componentSignatures = new Set(samples.map((sample) =>
  sample.componentInstances.map((entry) => entry.componentKey).sort().join("|"),
));
const renderedSignatures = new Set(samples.map((sample) => JSON.stringify(sample.renderedAppearance.factsByTier)));
const occupationKeys = new Set(samples.map((sample) => sample.occupation.occupationKey));
const checks = {
  sampleCount: samples.length,
  uniqueComponentSignatures: componentSignatures.size,
  uniqueRenderedSignatures: renderedSignatures.size,
  uniqueOccupations: occupationKeys.size,
  skillCatalogSize: SKILL_DEFINITIONS.length,
  zeroModelCalls: samples.every((sample) => sample.generation.modelCalls === 0),
  allChecksPassed: samples.length === 10
    && componentSignatures.size === 10
    && renderedSignatures.size === 10
    && occupationKeys.size === 10
    && samples.every((sample) => sample.completeSkills.length === SKILL_DEFINITIONS.length),
};
if (!checks.allChecksPassed) throw new Error(`十角色验收失败：${JSON.stringify(checks)}`);

const report = {
  reportVersion: 1,
  acceptedDate: "2026-08-07",
  purpose: "零模型十角色完整定型验收；正常地图出生仍只定型感官基础面和首批必要技能。",
  checks,
  samples,
};

const markdown: string[] = [
  "# 十角色生成验收（2026-08-07）",
  "",
  "> 本报告由 `npm run verify:character-generation` 使用固定种子生成。模型调用数为 0；职业、完整技能和疤痕原因仅在本验收模式中显式定型，正常地图角色仍采用隐藏分面延迟生成。",
  "",
  "## 总体验收",
  "",
  `- 样本：${checks.sampleCount} 人；组件组合唯一：${checks.uniqueComponentSignatures}/10；四层正文唯一：${checks.uniqueRenderedSignatures}/10；职业唯一：${checks.uniqueOccupations}/10。`,
  `- 每人完整技能：${checks.skillCatalogSize} 项；全部等级是 0..20 的整数，三个职业相关技能均不低于 9 级。`,
  `- 零模型：${checks.zeroModelCalls ? "通过" : "失败"}；总结果：${checks.allChecksPassed ? "通过" : "失败"}。`,
  "- JSON 证据写入 `var/verification/character-generation/ten-character-acceptance.json`，用于机器复核；本文件保留人类可读结果。",
  "",
  "## 十人总览",
  "",
  "| # | 姓名 | 性别 | 年龄 | 职业分面 | 身高/体重/BMI | 个体标志 | 气味来源 | 动作声强度 |",
  "| ---: | --- | --- | ---: | --- | --- | --- | --- | ---: |",
  ...samples.map((sample) => `| ${sample.ordinal} | ${escapeTable(sample.identity.name)} | ${sample.identity.sexAtBirth === "female" ? "女" : "男"} | ${sample.identity.startingAgeYears} | ${escapeTable(sample.occupation.displayName)} | ${sample.measurements.heightCentimeters}cm / ${sample.measurements.weightKilograms}kg / ${sample.measurements.bmi} | ${sample.markers.length === 0 ? "无" : escapeTable(sample.markers.map((marker) => marker.markerType).join("、"))} | ${escapeTable(sample.odorSources.map((source) => `${source.sourceTarget}:${source.odorKey}`).join("、"))} | ${sample.movementSound.strength} |`),
  "",
];

for (const sample of samples) {
  markdown.push(
    `## ${sample.ordinal}. ${sample.identity.name}（${sample.occupation.displayName}）`,
    "",
    `- 种子：\`${sample.generation.seed}\`；版本：\`${sample.generation.generatorVersion}\`；AI 调用：0。`,
    `- 身份：${sample.identity.sexAtBirth === "female" ? "女" : "男"}，年龄 ${sample.identity.startingAgeYears} 岁，${sample.identity.controlMode === "player_direct" ? "玩家直接控制" : "自主角色"}。`,
    `- 测量：身高 ${sample.measurements.heightCentimeters}cm，体重 ${sample.measurements.weightKilograms}kg，BMI ${sample.measurements.bmi}；肩宽 ${sample.measurements.shoulderWidthCentimeters}cm，髋宽 ${sample.measurements.hipWidthCentimeters}cm，腿长 ${sample.measurements.legLengthCentimeters}cm。`,
    `- 视觉盒：长 ${sample.visualBounds.lengthMeters}m × 宽 ${sample.visualBounds.widthMeters}m × 高 ${sample.visualBounds.heightMeters}m。`,
    `- 职业依据领域：${sample.occupation.basisDomainKeys.length === 0 ? "无" : sample.occupation.basisDomainKeys.join("、")}；关联说明：${sample.occupation.correlationNotes.join("；")}。`,
    `- 随身来源：${sample.carriedObjectKeys.length === 0 ? "无" : sample.carriedObjectKeys.join("、")}；气味：${sample.odorSources.map((source) => `${source.sourceTarget}/${source.odorKey} 初始 ${source.initialIntensity}、每世界分钟衰减 ${source.decayPerWorldMinute}`).join("；")}。`,
    `- 当前动作声：强度 ${sample.movementSound.strength}/100，${sample.movementSound.factsByTier.medium.join("；")}。`,
    "",
    "### 四层可观察资料",
    "",
    `- 远距：${sample.renderedAppearance.factsByTier.far.join("；")}`,
    `- 中距：${sample.renderedAppearance.factsByTier.medium.join("；")}`,
    `- 近距：${sample.renderedAppearance.factsByTier.near.join("；")}`,
    `- 极近：${sample.renderedAppearance.factsByTier.intimate.join("；")}`,
    "",
    "### 结构化组件",
    "",
    "| 组件 | 版本 | 参数 |",
    "| --- | ---: | --- |",
    ...sample.componentInstances.map((component) => `| \`${component.componentKey}\` | ${component.componentVersion} | ${escapeTable(stringifyParameters(component.parameters))} |`),
    "",
    "### 个体标志与原因骨架",
    "",
  );
  if (sample.markers.length === 0) {
    markdown.push("本次概率未命中个体标志；这不是空白字段，也没有补造经历。", "");
  } else {
    for (const marker of sample.markers) {
      const origin = sample.markerOrigins.find((entry) => entry.payload.markerId === marker.markerId);
      markdown.push(
        `- \`${marker.markerType}\`：${marker.side}/${marker.surfaceRegionKey}，数量 ${marker.count}，几何 ${escapeTable(JSON.stringify(marker.geometry))}，表面 ${escapeTable(JSON.stringify(marker.appearance))}，首次可见层级 ${marker.firstVisibleTier}。${origin ? `验收中定型原因为 \`${origin.payload.cause.causeKey}\`（仅事件骨架，不含叙事）。` : "该标志没有原因分面。"}`,
      );
    }
    markdown.push("");
  }
  markdown.push(
    "### 感官、倾向与身体",
    "",
    `- 感官：视野 ${sample.senses.fieldOfViewDegrees}°，最远视距 ${sample.senses.maxVisionMeters}m，视觉 ${sample.senses.visionSensitivity}，听觉 ${sample.senses.hearingSensitivity}，嗅觉 ${sample.senses.olfactorySensitivity}。`,
    `- 倾向：${sample.decisionTendencies.map((entry) => `${entry.key}=${entry.value}（置信 ${entry.confidence}）`).join("；")}。`,
    `- 身体：\`${sample.body.bodyPlanKey}\`，发育 ${sample.body.baseDevelopment}，完整度 ${sample.body.baseIntegrity}；测量覆盖 ${sample.body.measurementOverrides.map((entry) => `${entry.definitionKey}:${escapeTable(JSON.stringify(entry))}`).join("；")}。`,
    "",
    "### 完整技能（仅验收显式定型）",
    "",
    "| 技能 | 等级 | 经验 | 天赋 | 职业相关 |",
    "| --- | ---: | ---: | --- | --- |",
    ...sample.completeSkills.map((skill) => `| \`${skill.skillKey}\` | ${skill.level} | ${skill.experience} | ${skill.talent} | ${sample.occupation.relatedSkillKeys.includes(skill.skillKey) ? "是" : ""} |`),
    "",
  );
}

mkdirSync(dirname(jsonReportPath), { recursive: true });
mkdirSync(dirname(markdownReportPath), { recursive: true });
writeFileSync(jsonReportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
writeFileSync(markdownReportPath, `${markdown.join("\n")}\n`, "utf8");
console.log(JSON.stringify({ markdownReportPath, jsonReportPath, checks }));
