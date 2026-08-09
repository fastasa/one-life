import { z } from "zod";

import {
  CharacterFacetDomainSignalSchema,
  CharacterFacetGenerationReceiptSchema,
  GenerationDomainKeySchema,
  GenerationDomainWeightSchema,
  type GenerationDomainKey,
  type GenerationDomainWeight,
} from "../../../../../shared/contracts/characterGeneration";
export { CharacterExperienceFacetPayloadSchema } from "../../../../../shared/contracts/characterEvent";

export const PROGRESSIVE_FACET_CATALOG_VERSION = "speech-observable-catalog-v2.0";

export type ProgressiveFacetComponentDefinition = {
  key: string;
  facetKey: "speech.observable";
  family: "voice" | "pace" | "register" | "articulation";
  displayName: string;
  description: string;
  baseWeight: number;
  domains: Array<{ key: GenerationDomainKey; weight: GenerationDomainWeight }>;
};

const component = (
  key: string,
  family: ProgressiveFacetComponentDefinition["family"],
  displayName: string,
  description: string,
  domains: ProgressiveFacetComponentDefinition["domains"],
  baseWeight = 10,
): ProgressiveFacetComponentDefinition => ({
  key,
  facetKey: "speech.observable",
  family,
  displayName,
  description,
  baseWeight,
  domains,
});

/** 只有言谈可观察资料继续使用组件目录；人物经历由当前世界的事件骨架生成。 */
export const PROGRESSIVE_FACET_COMPONENTS: readonly ProgressiveFacetComponentDefinition[] = [
  component("speech.voice.clear_even", "voice", "清晰平稳的声线", "声线清晰平稳，音量变化不大。", [
    { key: "social.formal_work", weight: 0.75 }, { key: "activity.knowledge_work", weight: 0.5 },
  ], 12),
  component("speech.voice.warm_soft", "voice", "温和柔缓的声线", "声音柔和，句尾通常收得较轻。", [
    { key: "activity.care_work", weight: 1 }, { key: "social.service_work", weight: 0.75 },
  ]),
  component("speech.voice.rough_low", "voice", "略低而粗粝的声线", "声线略低，带一点长期劳作或环境留下的粗粝感。", [
    { key: "activity.manual_labor", weight: 0.75 }, { key: "environment.smoke", weight: 1 },
  ], 8),
  component("speech.voice.clipped", "voice", "短促利落的声线", "发声短促利落，很少拖长尾音。", [
    { key: "social.military", weight: 1 }, { key: "activity.violence_exposure", weight: 0.75 },
  ], 7),
  component("speech.voice.bright_lively", "voice", "明快有起伏的声线", "声音明快，重音和起伏比较明显。", [
    { key: "social.urban", weight: 0.5 }, { key: "social.service_work", weight: 0.5 },
  ], 9),
  component("speech.pace.measured", "pace", "从容分段", "说话会自然分段，通常先把一句话组织完整再开口。", [
    { key: "activity.precision_work", weight: 0.75 }, { key: "social.formal_work", weight: 0.75 },
  ], 11),
  component("speech.pace.brisk", "pace", "节奏明快", "语速偏快，但句子边界仍然清楚。", [
    { key: "activity.endurance", weight: 0.5 }, { key: "social.service_work", weight: 0.5 },
  ]),
  component("speech.pace.unhurried", "pace", "不紧不慢", "说话不紧不慢，给对方留出接话的空隙。", [
    { key: "activity.care_work", weight: 0.75 }, { key: "social.rural", weight: 0.5 },
  ], 11),
  component("speech.pace.pauseful", "pace", "停顿较多", "开口前和句子中间会有短暂停顿。", [
    { key: "activity.violence_exposure", weight: 0.5 }, { key: "activity.knowledge_work", weight: 0.5 },
  ], 7),
  component("speech.register.formal_precise", "register", "正式准确", "措辞较正式，倾向把对象和条件说清楚。", [
    { key: "social.formal_work", weight: 1 }, { key: "social.academic", weight: 0.75 },
    { key: "activity.knowledge_work", weight: 0.5 },
  ], 9),
  component("speech.register.plain_direct", "register", "朴素直接", "措辞朴素直接，很少绕远或堆叠修饰。", [
    { key: "activity.manual_labor", weight: 0.75 }, { key: "social.rural", weight: 0.75 },
  ], 12),
  component("speech.register.warm_patient", "register", "解释细致", "说法通常较完整，必要时会换一种方式说明。", [
    { key: "activity.care_work", weight: 1 }, { key: "social.service_work", weight: 0.75 },
  ], 9),
  component("speech.register.guarded_concise", "register", "简短克制", "句子通常较短，很少主动扩展话题。", [
    { key: "activity.violence_exposure", weight: 0.75 }, { key: "social.military", weight: 0.75 },
    { key: "social.criminal", weight: 0.5 },
  ], 8),
  component("speech.register.casual_animated", "register", "口语生动", "措辞偏口语，容易使用生活化的比喻。", [
    { key: "social.urban", weight: 0.5 }, { key: "social.service_work", weight: 0.5 },
  ]),
  component("speech.articulation.crisp", "articulation", "咬字清楚", "咬字清楚，词语边界容易分辨。", [
    { key: "social.formal_work", weight: 0.5 }, { key: "activity.knowledge_work", weight: 0.5 },
  ], 12),
  component("speech.articulation.relaxed", "articulation", "咬字松弛", "咬字比较松弛，少数字音会自然连在一起。", [
    { key: "social.rural", weight: 0.5 }, { key: "activity.manual_labor", weight: 0.25 },
  ]),
  component("speech.articulation.breathy", "articulation", "气声稍重", "发声时气声稍重，近处更容易听清细节。", [
    { key: "environment.smoke", weight: 0.5 }, { key: "environment.dust", weight: 0.5 },
  ], 7),
] as const;

export const PROGRESSIVE_FACET_COMPONENT_BY_KEY = new Map(
  PROGRESSIVE_FACET_COMPONENTS.map((entry) => [entry.key, entry]),
);

const CommonSpeechFacetPayloadSchema = z.strictObject({
  componentKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.-]*$/)).length(4),
  domainWeights: z.array(CharacterFacetDomainSignalSchema).max(32),
  generationReceipt: CharacterFacetGenerationReceiptSchema,
  status: z.literal("materialized"),
});

const SelectedFacetComponentSchema = z.strictObject({
  componentKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
  displayName: z.string().min(1),
});

export const SpeechObservableFacetPayloadSchema = CommonSpeechFacetPayloadSchema.extend({
  voice: SelectedFacetComponentSchema,
  pace: SelectedFacetComponentSchema,
  register: SelectedFacetComponentSchema,
  articulation: SelectedFacetComponentSchema,
  summaryFacts: z.array(z.string().min(1)).length(4),
});

const speechFamilies: readonly ProgressiveFacetComponentDefinition["family"][] = [
  "voice", "pace", "register", "articulation",
];

export const validateProgressiveFacetCatalog = (): true => {
  for (const family of speechFamilies) {
    if (!PROGRESSIVE_FACET_COMPONENTS.some((entry) => entry.family === family)) {
      throw new Error(`言谈组件目录缺少 ${family}`);
    }
  }
  if (new Set(PROGRESSIVE_FACET_COMPONENTS.map((entry) => entry.key)).size !== PROGRESSIVE_FACET_COMPONENTS.length) {
    throw new Error("言谈组件目录存在重复键");
  }
  for (const definition of PROGRESSIVE_FACET_COMPONENTS) {
    if (definition.baseWeight <= 0) throw new Error(`言谈组件 ${definition.key} 的基础权重非法`);
    definition.domains.forEach((domain) => {
      GenerationDomainKeySchema.parse(domain.key);
      GenerationDomainWeightSchema.parse(domain.weight);
    });
  }
  return true;
};

validateProgressiveFacetCatalog();

export type SpeechObservableFacetPayload = z.infer<typeof SpeechObservableFacetPayloadSchema>;
