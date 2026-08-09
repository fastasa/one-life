import { z } from "zod";

import type { CharacterObservableAppearanceV2 } from "../../../../../shared/contracts/observable";
import {
  GenerationDomainKeySchema,
  type CharacterPublicRoleKey,
  type GenerationDomainKey,
} from "../../../../../shared/contracts/characterGeneration";
import { CHARACTER_GENERATION_COMPONENT_BY_KEY } from "./componentCatalog";
import { scoreGenerationDomains, selectBasisDomains } from "./domainSelection";
import { SeededRandom } from "./seededRandom";
import type { SkillKey } from "../skillCatalog";

export const OCCUPATION_GENERATOR_VERSION = "occupation-facet-v1.1";

export const OccupationFacetPayloadSchema = z.strictObject({
  occupationKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  relatedSkillKeys: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).min(1),
  activityDomainKeys: z.array(GenerationDomainKeySchema).min(1),
  correlationNotes: z.array(z.string().min(1)).min(1),
  status: z.literal("materialized"),
});

export type OccupationDefinition = {
  key: string;
  displayName: string;
  domainKeys: GenerationDomainKey[];
  relatedSkillKeys: SkillKey[];
  componentKeys: string[];
  baseWeight: number;
  correlationNotes: string[];
};

export const OCCUPATION_DEFINITIONS: readonly OccupationDefinition[] = [
  { key: "endurance_runner", displayName: "耐力跑步运动员", domainKeys: ["activity.endurance"], relatedSkillKeys: ["running", "balance", "first_aid"], componentKeys: ["trace.endurance_trained", "gait.light", "proportion.long_legs"], baseWeight: 6, correlationNotes: ["耐力活动提高跑步技能候选", "长期下肢训练影响步态与腿部轮廓，但不唯一决定职业"] },
  { key: "construction_worker", displayName: "建筑施工人员", domainKeys: ["activity.manual_labor", "activity.strength_training", "event.work_incident"], relatedSkillKeys: ["construction", "lifting", "repair"], componentKeys: ["trace.manual_hand_wear", "trace.upper_body_strength"], baseWeight: 9, correlationNotes: ["手部磨损和负重训练与施工活动重合", "伤疤并不自动证明工作事故"] },
  { key: "precision_repairer", displayName: "精密器物维修师", domainKeys: ["activity.precision_work", "activity.knowledge_work"], relatedSkillKeys: ["fine_handling", "mechanisms", "repair"], componentKeys: ["trace.precision_finger_wear"], baseWeight: 8, correlationNotes: ["指腹集中压痕与精细操作重合", "职业只在分面定型后成立"] },
  { key: "office_administrator", displayName: "行政文员", domainKeys: ["social.formal_work", "activity.knowledge_work"], relatedSkillKeys: ["administration", "literacy", "numeracy"], componentKeys: ["trace.formal_presentation"], baseWeight: 11, correlationNotes: ["正式整理痕迹只提供社会工作候选", "体型和肤色不参与行政职业判断"] },
  { key: "field_researcher", displayName: "野外调查员", domainKeys: ["activity.knowledge_work", "environment.sun", "environment.dust"], relatedSkillKeys: ["observation", "research", "navigation"], componentKeys: ["exposure.outdoor_sun", "exposure.dust"], baseWeight: 7, correlationNotes: ["户外暴露与调查技能共同支持候选", "单独晒黑不能证明职业"] },
  { key: "care_worker", displayName: "照护工作者", domainKeys: ["activity.care_work", "social.service_work"], relatedSkillKeys: ["caregiving", "first_aid", "persuasion"], componentKeys: ["trace.care_hand_hygiene"], baseWeight: 8, correlationNotes: ["反复清洁形成的手部状态与照护活动重合", "外貌只提供弱线索，职业仍由分面提交后成立"] },
  { key: "cook", displayName: "职业厨师", domainKeys: ["activity.manual_labor", "social.service_work", "environment.heat_cold"], relatedSkillKeys: ["cooking", "food_preservation", "fine_handling"], componentKeys: ["trace.manual_hand_wear"], baseWeight: 10, correlationNotes: ["重复手工劳动与热环境构成候选", "手茧本身不能区分厨房和其他劳动"] },
  { key: "performing_musician", displayName: "现场乐手", domainKeys: ["activity.precision_work", "social.service_work"], relatedSkillKeys: ["music", "fine_handling", "acting"], componentKeys: ["trace.precision_finger_wear", "trace.formal_presentation"], baseWeight: 6, correlationNotes: ["精细手指使用与正式呈现重合", "需由职业分面提交后才成为身份事实"] },
  { key: "dock_worker", displayName: "码头装卸工", domainKeys: ["activity.manual_labor", "activity.strength_training", "environment.water_salt"], relatedSkillKeys: ["lifting", "balance", "navigation"], componentKeys: ["trace.manual_hand_wear", "trace.upper_body_strength"], baseWeight: 6, correlationNotes: ["负重、手部磨损和水盐环境共同支持候选", "缺少水盐来源时权重降低"] },
  { key: "security_guard", displayName: "安保人员", domainKeys: ["activity.strength_training", "social.formal_work", "activity.violence_exposure"], relatedSkillKeys: ["observation", "guarding", "intimidation"], componentKeys: ["trace.upper_body_strength", "posture.stable_open"], baseWeight: 7, correlationNotes: ["稳定站姿与力量训练只提供活动重合", "疤痕不会直接把角色判为安保或罪犯"] },
] as const;

const PUBLIC_ROLE_OCCUPATION_DEFINITIONS: Readonly<Partial<Record<CharacterPublicRoleKey, OccupationDefinition>>> = {
  craftsperson: {
    key: "public_role_craftsperson", displayName: "匠人",
    domainKeys: ["activity.manual_labor", "activity.precision_work"],
    relatedSkillKeys: ["construction", "carpentry", "metalworking", "repair", "fine_handling"],
    componentKeys: [], baseWeight: 1,
    correlationNotes: ["匠人身份来自创建命令的明确约束", "身份只说明技能相关，不保证技能水平高"],
  },
  builder: {
    key: "public_role_builder", displayName: "建造人员",
    domainKeys: ["activity.manual_labor", "activity.strength_training", "activity.endurance"],
    relatedSkillKeys: ["construction", "lifting", "repair"], componentKeys: [], baseWeight: 1,
    correlationNotes: ["建造身份来自创建命令的明确约束", "具体工种与熟练度仍按需定型"],
  },
  laborer: {
    key: "public_role_laborer", displayName: "体力劳动者",
    domainKeys: ["activity.manual_labor", "activity.endurance"],
    relatedSkillKeys: ["lifting", "balance", "repair"], componentKeys: [], baseWeight: 1,
    correlationNotes: ["劳动身份来自创建命令的明确约束", "身份不等于高体力或高技能"],
  },
  guard: {
    key: "public_role_guard", displayName: "守卫",
    domainKeys: ["social.military", "activity.violence_exposure", "activity.endurance"],
    relatedSkillKeys: ["guarding", "observation", "intimidation"], componentKeys: [], baseWeight: 1,
    correlationNotes: ["守卫身份来自创建命令的明确约束", "实战能力仍按需定型"],
  },
  healer: {
    key: "public_role_healer", displayName: "医治者",
    domainKeys: ["activity.care_work", "event.medical_treatment", "activity.knowledge_work"],
    relatedSkillKeys: ["medicine", "first_aid", "caregiving"], componentKeys: [], baseWeight: 1,
    correlationNotes: ["医治者身份来自创建命令的明确约束", "身份不替代具体医疗技能检定"],
  },
  scholar: {
    key: "public_role_scholar", displayName: "学者",
    domainKeys: ["activity.knowledge_work", "social.academic", "social.formal_work"],
    relatedSkillKeys: ["research", "literacy", "administration"], componentKeys: [], baseWeight: 1,
    correlationNotes: ["学者身份来自创建命令的明确约束", "研究方向与能力仍按需定型"],
  },
  merchant: {
    key: "public_role_merchant", displayName: "商人",
    domainKeys: ["social.service_work", "social.urban", "social.formal_work"],
    relatedSkillKeys: ["negotiation", "persuasion", "numeracy"], componentKeys: [], baseWeight: 1,
    correlationNotes: ["商人身份来自创建命令的明确约束", "经营能力与信用不由身份自动保证"],
  },
};

export const publicRoleSkillKeys = (roleKey: CharacterPublicRoleKey): readonly SkillKey[] =>
  PUBLIC_ROLE_OCCUPATION_DEFINITIONS[roleKey]?.relatedSkillKeys ?? [];

export const generatePublicRoleOccupationFacet = (
  roleKey: CharacterPublicRoleKey,
  anchorDomainKeys: readonly GenerationDomainKey[],
) => {
  const definition = PUBLIC_ROLE_OCCUPATION_DEFINITIONS[roleKey];
  if (!definition) return null;
  return {
    payload: OccupationFacetPayloadSchema.parse({
      occupationKey: definition.key,
      displayName: definition.displayName,
      relatedSkillKeys: definition.relatedSkillKeys,
      activityDomainKeys: definition.domainKeys,
      correlationNotes: definition.correlationNotes,
      status: "materialized",
    }),
    basisDomainKeys: [...new Set([...definition.domainKeys, ...anchorDomainKeys])],
    basisComponentKeys: [] as string[],
  };
};

const allowedOccupationDomains = new Set<GenerationDomainKey>([
  "activity.endurance", "activity.strength_training", "activity.manual_labor", "activity.precision_work",
  "activity.care_work", "activity.knowledge_work", "activity.violence_exposure", "environment.sun",
  "environment.dust", "environment.water_salt", "environment.heat_cold", "social.formal_work", "social.service_work",
]);

export const generateOccupationFacet = (
  appearance: CharacterObservableAppearanceV2,
  seed: string,
  materializedSkills: readonly { skillKey: string; level: number }[] = [],
) => {
  const components = appearance.componentInstances.flatMap((instance) => {
    const definition = CHARACTER_GENERATION_COMPONENT_BY_KEY.get(instance.componentKey);
    return definition ? [definition] : [];
  });
  const random = new SeededRandom(`${OCCUPATION_GENERATOR_VERSION}|${seed}`);
  const basisDomainKeys = selectBasisDomains(components, random.derive("domains"), {
    allowedDomains: allowedOccupationDomains,
    maximumCandidates: 5,
  });
  const domainScores = new Map(scoreGenerationDomains(components, allowedOccupationDomains).map((entry) => [entry.key, entry.score]));
  const componentKeys = new Set(appearance.componentInstances.map((entry) => entry.componentKey));
  const skillsByKey = new Map(materializedSkills.map((entry) => [entry.skillKey, entry.level]));
  const occupationCandidates = OCCUPATION_DEFINITIONS.map((definition) => {
    const domainEvidence = definition.domainKeys.reduce((sum, key) => sum + (domainScores.get(key) ?? 0), 0);
    const componentEvidence = definition.componentKeys.filter((key) => componentKeys.has(key)).length;
    const skillEvidence = definition.relatedSkillKeys.reduce(
      (sum, key) => sum + Math.max(0, (skillsByKey.get(key) ?? 0) - 8),
      0,
    );
    return {
      value: definition,
      evidence: domainEvidence + skillEvidence,
      weight: definition.baseWeight + domainEvidence * 18 + componentEvidence * 28 + skillEvidence * 4,
    };
  });
  const supportedCandidates = occupationCandidates.filter((entry) => entry.evidence > 0);
  const occupation = random.derive("occupation").weightedPick(
    (supportedCandidates.length > 0 ? supportedCandidates : occupationCandidates)
      .map(({ value, weight }) => ({ value, weight })),
  );
  return {
    payload: OccupationFacetPayloadSchema.parse({
      occupationKey: occupation.key,
      displayName: occupation.displayName,
      relatedSkillKeys: occupation.relatedSkillKeys,
      activityDomainKeys: occupation.domainKeys,
      correlationNotes: occupation.correlationNotes,
      status: "materialized",
    }),
    basisDomainKeys,
    basisComponentKeys: appearance.componentInstances.map((entry) => entry.componentKey),
  };
};
