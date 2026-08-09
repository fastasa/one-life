import {
  ObservableProfileSchema,
  type ObservableDescriptionLine,
  type ObservableProfile,
} from "../../../../shared/contracts/perception";
import type { DevelopmentCharacterSnapshot } from "../../../../shared/contracts/character";
import type { SceneObject } from "../../../../shared/contracts/scene";
import {
  firstRoomWorldEntityDefinitionForObjectKey,
  renderFirstRoomWorldEntityFact,
} from "../entities/firstRoomWorldEntities";
import { assertObservableDescriptionProtocol } from "./observableDescription";
import { renderCharacterAppearance } from "../characters/generation/appearanceRenderer";

const descriptionLinesThroughTier = (
  profileValue: ObservableProfile,
  tier: "far" | "medium" | "near" | "intimate",
): ObservableDescriptionLine[] => {
  const order = ["far", "medium", "near", "intimate"] as const;
  const facts = order.slice(0, order.indexOf(tier) + 1).flatMap((key) => profileValue.factsByTier[key]);
  return facts.map((text, index) => ({ kind: index === 0 ? "presence" : "detail", text }));
};

const profile = (value: Omit<ObservableProfile, "version">): ObservableProfile => {
  const parsed = ObservableProfileSchema.parse({ ...value, version: 1 });
  assertObservableDescriptionProtocol(descriptionLinesThroughTier(parsed, "intimate"), parsed.ownerId);
  const partialLines = (["far", "medium", "near", "intimate"] as const)
    .flatMap((tier) => parsed.partiallyExposedFactsByTier[tier])
    .map((text, index) => ({ kind: index === 0 ? "presence" as const : "detail" as const, text }));
  assertObservableDescriptionProtocol(partialLines, `${parsed.ownerId}:partially_exposed`);
  return parsed;
};

const noPartialFacts = () => ({ far: [], medium: [], near: [], intimate: [] });

const OBJECT_PROFILES: Record<string, ObservableProfile> = {
  cabinet: profile({
    ownerId: "scene_object:cabinet", visualBounds: { lengthMeters: 1.4, widthMeters: 0.6, heightMeters: 1 },
    silhouette: "长方形柜体", dominantColors: ["深棕色"],
    factsByTier: {
      far: ["一具深棕色长方柜体"], medium: ["柜体正面有一只横向抽屉和一枚黄铜拉环"],
      near: ["柜体右下角缺了一块漆面，露出浅棕色木底"], intimate: ["黄铜拉环左侧有三道相互平行的短划痕"],
    }, partiallyExposedFactsByTier: noPartialFacts(), tags: ["furniture", "storage"], commonSalience: 45,
  }),
  movable_box: profile({
    ownerId: "scene_object:movable_box", visualBounds: { lengthMeters: 0.7, widthMeters: 0.7, heightMeters: 0.7 },
    silhouette: "矮方箱", dominantColors: ["棕色"],
    factsByTier: {
      far: ["一个棕色矮方箱"], medium: ["它由六块厚木板拼成，四角包着暗铁护角"],
      near: ["左右侧板各开有一个横向椭圆握孔"], intimate: ["箱盖上有两道交叉划痕，前缘右侧的一枚钉头向外翘起"],
    }, partiallyExposedFactsByTier: noPartialFacts(), tags: ["container", "movable"], commonSalience: 55,
  }),
  mechanism: profile({
    ownerId: "scene_object:mechanism", visualBounds: { lengthMeters: 1.2, widthMeters: 0.6, heightMeters: 0.8 },
    silhouette: "低矮的机械台", dominantColors: ["暗铜色", "深棕色"],
    factsByTier: {
      far: ["一件暗铜色低矮装置"], medium: ["装置顶部竖着一根短杆，右侧连着半圆齿轮"],
      near: ["短杆只能沿前后方向摆动，底座刻着一枚向前箭头"], intimate: ["半圆齿轮缺了最外侧一齿，短杆根部围着一圈黑色油垢"],
    }, partiallyExposedFactsByTier: noPartialFacts(), tags: ["mechanism", "interactive"], commonSalience: 60,
  }),
  paper_note: profile({
    ownerId: "scene_object:paper_note", visualBounds: { lengthMeters: 0.21, widthMeters: 0.15, heightMeters: 0.001 },
    silhouette: "薄而扁的折叠纸片", dominantColors: ["米白色"],
    factsByTier: {
      far: ["一小片米白色薄片"], medium: ["它是一张对折两次的长方形纸条"],
      near: ["纸张中央有一道横向折线，右下角向内卷起约半指宽"], intimate: ["纸面中央写着“第一房间观察测试”，下方标着数字 17"],
    }, partiallyExposedFactsByTier: {
      far: ["一角米白色薄片"], medium: ["露出的薄片边缘压着两道折线"], near: [], intimate: [],
    }, tags: ["paper", "readable", "small_item"], commonSalience: 35,
  }),
  alarm_source: profile({
    ownerId: "scene_object:alarm_source", visualBounds: { lengthMeters: 0.24, widthMeters: 0.08, heightMeters: 0.24 },
    silhouette: "小型方盒警报器", dominantColors: ["暗红色"],
    factsByTier: {
      far: ["一个暗红色小方盒"], medium: ["它是一只警报器，正面排着六个圆形发声孔"],
      near: ["右上角嵌着一枚乳白色状态灯"], intimate: ["外壳下缘有一道约一厘米长的缺口，左侧印着编号 A-17"],
    }, partiallyExposedFactsByTier: noPartialFacts(), tags: ["alarm", "effect_source"], commonSalience: 65,
  }),
};

export const observableProfileForSceneObject = (object: SceneObject): ObservableProfile | null => {
  const entityDefinition = firstRoomWorldEntityDefinitionForObjectKey(object.key);
  if (entityDefinition) {
    if (entityDefinition.data.kind === "character") {
      throw new Error(`场景物件 ${object.key} 错误引用了角色主体定义`);
    }
    const observable = entityDefinition.data.components.observable;
    const geometry = entityDefinition.data.components.geometry;
    if (!observable || !geometry) return null;
    return profile({
      ownerId: `scene_object:${object.key}`,
      visualBounds: geometry.visualBounds,
      silhouette: observable.silhouette,
      dominantColors: observable.dominantColors,
      factsByTier: {
        far: observable.facts.filter((fact) => fact.tier === "far").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
        medium: observable.facts.filter((fact) => fact.tier === "medium").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
        near: observable.facts.filter((fact) => fact.tier === "near").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
        intimate: observable.facts.filter((fact) => fact.tier === "intimate").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
      },
      partiallyExposedFactsByTier: {
        far: observable.partialFacts.filter((fact) => fact.tier === "far").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
        medium: observable.partialFacts.filter((fact) => fact.tier === "medium").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
        near: observable.partialFacts.filter((fact) => fact.tier === "near").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
        intimate: observable.partialFacts.filter((fact) => fact.tier === "intimate").map((fact) => renderFirstRoomWorldEntityFact(fact.contentKey)),
      },
      tags: observable.tags,
      commonSalience: observable.commonSalience,
    });
  }
  const known = OBJECT_PROFILES[object.key];
  if (known) return ObservableProfileSchema.parse({ ...known, visualBounds: object.visualBounds });
  // 缺资料必须显式失败，不能再生成“轮廓可见/颜色未登记”一类假外貌。
  return null;
};

export const observableDescriptionLinesForSceneObject = (
  object: SceneObject,
  tier: "far" | "medium" | "near" | "intimate",
  context: { manualAttention: boolean; literacyLevel: number },
): ObservableDescriptionLine[] => {
  const definition = firstRoomWorldEntityDefinitionForObjectKey(object.key);
  if (!definition) {
    const legacy = observableProfileForSceneObject(object);
    return legacy ? descriptionLinesThroughTier(legacy, tier) : [];
  }
  if (definition.data.kind === "character") {
    throw new Error(`场景物件 ${object.key} 错误引用了角色主体定义`);
  }
  const open = object.state.isOpen === true;
  const allowedTiers = ["far", "medium", "near", "intimate"] as const;
  const maximumTierIndex = allowedTiers.indexOf(tier);
  const observable = definition.data.components.observable;
  if (!observable) return [];
  const lines: ObservableDescriptionLine[] = observable.facts
    .filter((fact) => allowedTiers.indexOf(fact.tier) <= maximumTierIndex)
    .filter((fact) => fact.conditionKeys.every((condition) => {
      if (condition === "state.is_open") return open;
      if (condition === "state.is_closed") return !open;
      if (condition === "perception.manual_attention") return context.manualAttention;
      if (condition === "skill.literacy") return context.literacyLevel > 0;
      return false;
    }))
    .map((fact) => ({
      kind: fact.factKey.endsWith(".presence") ? "presence" as const : "detail" as const,
      text: renderFirstRoomWorldEntityFact(fact.contentKey),
    }));
  assertObservableDescriptionProtocol(lines, `scene_object:${object.key}`);
  return lines;
};

export const observableFactsForSceneObject = (
  object: SceneObject,
  tier: "far" | "medium" | "near" | "intimate",
  context: { manualAttention: boolean; literacyLevel: number },
): string[] => {
  return observableDescriptionLinesForSceneObject(object, tier, context).map((line) => line.text);
};

export const observableProfileForCharacter = (
  character: DevelopmentCharacterSnapshot,
): ObservableProfile | null => {
  if (!character.profile.appearance) return null;
  const appearance = renderCharacterAppearance(character.profile.appearance);
  return profile({
    ownerId: `character:${character.identity.id}`,
    visualBounds: appearance.visualBounds,
    silhouette: appearance.silhouette,
    dominantColors: appearance.dominantColors,
    factsByTier: appearance.factsByTier,
    partiallyExposedFactsByTier: appearance.partiallyExposedFactsByTier,
    tags: ["character", character.control.controlMode],
    commonSalience: 80,
  });
};

export const observableFactsThroughTier = (
  profileValue: ObservableProfile,
  tier: "far" | "medium" | "near" | "intimate",
): string[] => {
  return descriptionLinesThroughTier(profileValue, tier).map((line) => line.text);
};

export const observablePartialDescriptionLinesThroughTier = (
  profileValue: ObservableProfile,
  tier: "far" | "medium" | "near" | "intimate",
): ObservableDescriptionLine[] => {
  const order = ["far", "medium", "near", "intimate"] as const;
  return order.slice(0, order.indexOf(tier) + 1)
    .flatMap((key) => profileValue.partiallyExposedFactsByTier[key])
    .map((text, index) => ({ kind: index === 0 ? "presence" : "detail", text }));
};

export const observableDescriptionLinesThroughTier = descriptionLinesThroughTier;
