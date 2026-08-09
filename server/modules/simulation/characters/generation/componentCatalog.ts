import {
  GenerationDomainKeySchema,
  GenerationDomainWeightSchema,
  type GenerationDomainKey,
  type GenerationDomainWeight,
} from "../../../../../shared/contracts/characterGeneration";

export type CharacterGenerationComponentDefinition = {
  key: string;
  displayName: string;
  version: number;
  family: string;
  status: "trial" | "active" | "retired";
  rarityWeight: number;
  domains: Array<{ key: GenerationDomainKey; weight: GenerationDomainWeight }>;
  requires: string[];
  conflicts: string[];
  allowedFacetKeys: string[];
  consumerKeys: string[];
};

const COMPONENT_DISPLAY_NAMES: Record<string, string> = {
  "height.short": "身高偏矮",
  "height.average": "中等身高",
  "height.tall": "身材高挑",
  "frame.narrow": "骨架纤细",
  "frame.average": "骨架中等",
  "frame.broad": "骨架宽阔",
  "build.lean": "清瘦体型",
  "build.average": "匀称体型",
  "build.soft": "柔软体型",
  "build.muscular": "肌肉型体格",
  "proportion.long_legs": "腿部比例偏长",
  "proportion.balanced": "上下身比例均衡",
  "proportion.long_torso": "躯干比例偏长",
  "posture.relaxed_upright": "放松而挺直的姿态",
  "posture.slight_forward": "身体略向前倾",
  "posture.shoulders_in": "肩部略内收",
  "posture.stable_open": "舒展稳定的站姿",
  "gait.light": "轻快步态",
  "gait.steady": "稳定步态",
  "gait.heavy": "沉重步态",
  "gait.cautious": "谨慎步态",
  "skin.porcelain": "瓷白肤色",
  "skin.fair": "白皙肤色",
  "skin.light_beige": "浅米色肤色",
  "skin.warm_beige": "暖米色肤色",
  "skin.olive": "橄榄色肤调",
  "skin.brown": "棕色肤色",
  "skin.deep_brown": "深棕色肤色",
  "hair.black": "黑色头发",
  "hair.dark_brown": "深棕色头发",
  "hair.brown": "棕色头发",
  "hair.light_brown": "浅棕色头发",
  "hair.grey": "灰色头发",
  "hair.white_blond": "近白金色头发",
  "hair_texture.straight": "直发",
  "hair_texture.wavy": "波浪发",
  "hair_texture.curly": "卷发",
  "hair_length.cropped": "贴头短发",
  "hair_length.short": "短发",
  "hair_length.medium": "中长发",
  "hair_length.long": "长发",
  "brow.fine": "纤细眉毛",
  "brow.straight": "平直眉形",
  "brow.arched": "弧形眉",
  "brow.dense": "浓密眉毛",
  "iris.dark_brown": "深棕色虹膜",
  "iris.brown": "棕色虹膜",
  "iris.hazel": "榛色虹膜",
  "iris.grey": "灰色虹膜",
  "iris.blue_grey": "蓝灰色虹膜",
  "trace.endurance_trained": "耐力训练痕迹",
  "trace.lower_body_power": "下肢力量痕迹",
  "trace.upper_body_strength": "上肢力量痕迹",
  "trace.manual_hand_wear": "体力劳动手部磨损",
  "trace.precision_finger_wear": "精细作业指部痕迹",
  "trace.formal_presentation": "正式职业仪表痕迹",
  "trace.care_hand_hygiene": "照护工作手部习惯",
  "exposure.outdoor_sun": "户外日晒痕迹",
  "exposure.smoke": "烟尘附着痕迹",
  "exposure.dust": "粉尘暴露痕迹",
  "exposure.oil_chemical": "油污或化学品暴露痕迹",
  "exposure.water_salt": "水汽与盐分暴露痕迹",
  "exposure.heat_cold": "冷热环境暴露痕迹",
  "bundle.low_pigmentation": "低色素关联特征",
  "marker.freckles": "雀斑",
  "marker.mole": "痣",
  "marker.callus": "胼胝",
  "marker.scar_linear_narrow": "狭长线性疤痕",
  "marker.scar_irregular_abrasion": "不规则擦伤疤痕",
  "marker.scar_puncture_cluster": "簇状穿刺疤痕",
  "marker.scar_burn_patch": "片状烧伤疤痕",
};

const component = (
  key: string,
  family: string,
  domains: CharacterGenerationComponentDefinition["domains"],
  options: Partial<Omit<CharacterGenerationComponentDefinition, "key" | "family" | "domains">> = {},
): CharacterGenerationComponentDefinition => ({
  key,
  displayName: COMPONENT_DISPLAY_NAMES[key] ?? key,
  version: options.version ?? 1,
  family,
  status: options.status ?? "trial",
  rarityWeight: options.rarityWeight ?? 100,
  domains,
  requires: options.requires ?? [],
  conflicts: options.conflicts ?? [],
  allowedFacetKeys: options.allowedFacetKeys ?? ["appearance.base"],
  consumerKeys: options.consumerKeys ?? ["appearance.generator", "appearance.renderer"],
});

const bodyShape = (key: string, family: string) => component(key, family, [{ key: "body.body_shape", weight: 1 }]);
const pigmentation = (key: string, family: string) => component(key, family, [{ key: "body.pigmentation", weight: 1 }]);

export const CHARACTER_GENERATION_COMPONENTS = [
  bodyShape("height.short", "height"),
  bodyShape("height.average", "height"),
  bodyShape("height.tall", "height"),
  bodyShape("frame.narrow", "frame"),
  bodyShape("frame.average", "frame"),
  bodyShape("frame.broad", "frame"),
  bodyShape("build.lean", "build"),
  bodyShape("build.average", "build"),
  bodyShape("build.soft", "build"),
  component("build.muscular", "build", [
    { key: "body.body_shape", weight: 1 },
    { key: "activity.strength_training", weight: 0.5 },
  ]),
  bodyShape("proportion.long_legs", "proportion"),
  bodyShape("proportion.balanced", "proportion"),
  bodyShape("proportion.long_torso", "proportion"),
  bodyShape("posture.relaxed_upright", "posture"),
  bodyShape("posture.slight_forward", "posture"),
  bodyShape("posture.shoulders_in", "posture"),
  bodyShape("posture.stable_open", "posture"),
  component("gait.light", "gait", [{ key: "activity.endurance", weight: 0.5 }]),
  bodyShape("gait.steady", "gait"),
  bodyShape("gait.heavy", "gait"),
  bodyShape("gait.cautious", "gait"),
  pigmentation("skin.porcelain", "skin"),
  pigmentation("skin.fair", "skin"),
  pigmentation("skin.light_beige", "skin"),
  pigmentation("skin.warm_beige", "skin"),
  pigmentation("skin.olive", "skin"),
  pigmentation("skin.brown", "skin"),
  pigmentation("skin.deep_brown", "skin"),
  pigmentation("hair.black", "hair_pigment"),
  pigmentation("hair.dark_brown", "hair_pigment"),
  pigmentation("hair.brown", "hair_pigment"),
  pigmentation("hair.light_brown", "hair_pigment"),
  pigmentation("hair.grey", "hair_pigment"),
  pigmentation("hair.white_blond", "hair_pigment"),
  bodyShape("hair_texture.straight", "hair_texture"),
  bodyShape("hair_texture.wavy", "hair_texture"),
  bodyShape("hair_texture.curly", "hair_texture"),
  bodyShape("hair_length.cropped", "hair_length"),
  bodyShape("hair_length.short", "hair_length"),
  bodyShape("hair_length.medium", "hair_length"),
  bodyShape("hair_length.long", "hair_length"),
  pigmentation("brow.fine", "brow"),
  pigmentation("brow.straight", "brow"),
  pigmentation("brow.arched", "brow"),
  pigmentation("brow.dense", "brow"),
  pigmentation("iris.dark_brown", "iris"),
  pigmentation("iris.brown", "iris"),
  pigmentation("iris.hazel", "iris"),
  pigmentation("iris.grey", "iris"),
  pigmentation("iris.blue_grey", "iris"),
  component("trace.endurance_trained", "activity_trace", [
    { key: "activity.endurance", weight: 1 },
    { key: "body.body_shape", weight: 0.5 },
  ]),
  component("trace.lower_body_power", "activity_trace", [
    { key: "activity.strength_training", weight: 0.75 },
    { key: "body.body_shape", weight: 0.5 },
  ]),
  component("trace.upper_body_strength", "activity_trace", [
    { key: "activity.strength_training", weight: 1 },
    { key: "body.body_shape", weight: 0.5 },
  ]),
  component("trace.manual_hand_wear", "activity_trace", [
    { key: "activity.manual_labor", weight: 1 },
    { key: "body.injury_abrasion", weight: 0.25 },
  ]),
  component("trace.precision_finger_wear", "activity_trace", [
    { key: "activity.precision_work", weight: 1 },
  ]),
  component("trace.formal_presentation", "activity_trace", [
    { key: "social.formal_work", weight: 0.75 },
    { key: "activity.knowledge_work", weight: 0.25 },
  ]),
  component("trace.care_hand_hygiene", "activity_trace", [
    { key: "activity.care_work", weight: 0.75 },
    { key: "social.service_work", weight: 0.5 },
  ]),
  component("exposure.outdoor_sun", "environment_trace", [
    { key: "environment.sun", weight: 1 },
  ], { rarityWeight: 25 }),
  component("exposure.smoke", "environment_trace", [
    { key: "environment.smoke", weight: 1 },
  ], { rarityWeight: 5 }),
  component("exposure.dust", "environment_trace", [
    { key: "environment.dust", weight: 1 },
  ], { rarityWeight: 25 }),
  component("exposure.oil_chemical", "environment_trace", [
    { key: "environment.oil_chemical", weight: 1 },
  ], { rarityWeight: 5 }),
  component("exposure.water_salt", "environment_trace", [
    { key: "environment.water_salt", weight: 1 },
  ], { rarityWeight: 10 }),
  component("exposure.heat_cold", "environment_trace", [
    { key: "environment.heat_cold", weight: 1 },
  ], { rarityWeight: 10 }),
  component("bundle.low_pigmentation", "correlated_bundle", [
    { key: "body.pigmentation", weight: 1 },
    { key: "body.medical_condition", weight: 0.5 },
  ], {
    rarityWeight: 1,
    conflicts: ["skin.deep_brown", "hair.black", "hair.dark_brown", "iris.dark_brown"],
    consumerKeys: ["appearance.generator", "appearance.renderer", "pigmentation_cause.materializer"],
  }),
  component("marker.freckles", "marker", [
    { key: "body.pigmentation", weight: 0.75 },
    { key: "environment.sun", weight: 0.25 },
  ], { rarityWeight: 25 }),
  component("marker.mole", "marker", [{ key: "body.pigmentation", weight: 0.75 }], { rarityWeight: 25 }),
  component("marker.callus", "marker", [
    { key: "body.injury_abrasion", weight: 0.5 },
    { key: "activity.manual_labor", weight: 0.5 },
  ], { rarityWeight: 25 }),
  component("marker.scar_linear_narrow", "marker", [
    { key: "body.injury_sharp", weight: 1 },
  ], { rarityWeight: 5, consumerKeys: ["appearance.renderer", "marker_origin.materializer"] }),
  component("marker.scar_irregular_abrasion", "marker", [
    { key: "body.injury_abrasion", weight: 1 },
  ], { rarityWeight: 5, consumerKeys: ["appearance.renderer", "marker_origin.materializer"] }),
  component("marker.scar_puncture_cluster", "marker", [
    { key: "body.injury_sharp", weight: 0.75 },
  ], { rarityWeight: 5, consumerKeys: ["appearance.renderer", "marker_origin.materializer"] }),
  component("marker.scar_burn_patch", "marker", [
    { key: "body.burn_mark", weight: 1 },
  ], { rarityWeight: 5, consumerKeys: ["appearance.renderer", "marker_origin.materializer"] }),
] as const satisfies readonly CharacterGenerationComponentDefinition[];

export const CHARACTER_GENERATION_COMPONENT_BY_KEY = new Map(
  CHARACTER_GENERATION_COMPONENTS.map((entry) => [entry.key, entry] as const),
);

export const componentsInFamily = (family: string) =>
  CHARACTER_GENERATION_COMPONENTS.filter((entry) => entry.family === family && entry.status !== "retired");

export const validateCharacterGenerationComponentCatalog = () => {
  const keys = new Set<string>();
  for (const entry of CHARACTER_GENERATION_COMPONENTS) {
    if (keys.has(entry.key)) throw new Error(`重复角色生成组件键：${entry.key}`);
    keys.add(entry.key);
    if (!/^[a-z][a-z0-9_.-]*$/.test(entry.key)) throw new Error(`非法角色生成组件键：${entry.key}`);
    if (entry.displayName === entry.key) throw new Error(`角色生成组件 ${entry.key} 缺少玩家可读名称`);
    if (!Number.isFinite(entry.rarityWeight) || entry.rarityWeight <= 0) {
      throw new Error(`组件 ${entry.key} 缺少正稀有度权重`);
    }
    if (entry.allowedFacetKeys.length === 0 || entry.consumerKeys.length === 0) {
      throw new Error(`组件 ${entry.key} 缺少正式分面或消费者`);
    }
    for (const domain of entry.domains) {
      GenerationDomainKeySchema.parse(domain.key);
      GenerationDomainWeightSchema.parse(domain.weight);
    }
    for (const required of entry.requires) {
      if (entry.conflicts.includes(required)) throw new Error(`组件 ${entry.key} 同时要求并冲突 ${required}`);
    }
  }
  return true;
};

validateCharacterGenerationComponentCatalog();
