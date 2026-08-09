import { z } from "zod";

import { GenerationDomainKeySchema } from "./characterGeneration";

const StableSemanticKeySchema = z.string().regex(/^[a-z][a-z0-9_.-]*$/).max(120);

/**
 * 人物、地点、物件和动作共同使用的稀疏语义信号。
 * key 保持开放命名空间，避免每增加一个世界观就修改全局枚举。
 */
export const CharacterEventSemanticSignalSchema = z.strictObject({
  key: StableSemanticKeySchema,
  weight: z.number().positive().max(1),
});

export const CharacterExperienceFacetKeySchema = z.literal("experience.known_events");

export const CharacterEventMannerKeySchema = z.enum([
  "routine",
  "careful",
  "forceful",
  "hurried",
  "patient",
  "discreet",
  "improvised",
  "slowly",
  "swiftly",
  "steadily",
  "intermittently",
  "repeatedly",
  "step_by_step",
  "cautious",
  "gently",
  "meticulously",
  "methodically",
  "after_checking",
  "skilled",
  "practiced",
  "awkward",
  "inexperienced",
  "by_memory",
  "trial_and_error",
  "bare_handed",
  "with_tool",
  "with_leverage",
  "with_both_hands",
  "conserving_strength",
  "straining",
  "alone",
  "together",
  "under_guidance",
  "for_someone",
  "openly",
  "without_notice",
  "observing_first",
  "easiest_part_first",
  "around_obstacle",
  "during_break",
  "keeping_distance",
  "taking_risk",
  "quietly",
  "precisely",
  "decisively",
  "reluctantly",
  "persistently",
  "calmly",
]);

export const CharacterEventOutcomeKeySchema = z.enum([
  "completed",
  "partially_completed",
  "improved",
  "restored",
  "stabilized",
  "cleaned",
  "organized",
  "opened",
  "closed",
  "stored",
  "retrieved",
  "recovered",
  "moved",
  "delivered",
  "acquired",
  "returned",
  "damaged",
  "prevented_loss",
  "learned",
  "verified",
  "discovered",
  "exchanged",
  "concealed",
  "protected",
  "rescued",
  "lost",
  "failed",
  "abandoned",
  "interrupted",
  "refused",
  "escaped",
]);

export const CharacterEventAspectKeySchema = z.enum([
  "single_episode",
  "first_attempt",
  "repeated_attempts",
  "extended_period",
  "resumed_after_pause",
  "interrupted",
  "nearly_completed",
  "habitual_period",
  "occasional_period",
  "final_attempt",
  "gradual_process",
  "urgent_response",
]);

export const CharacterEventCircumstanceKeySchema = z.enum([
  "during_work",
  "while_traveling",
  "before_departure",
  "after_arrival",
  "under_time_pressure",
  "with_limited_tools",
  "after_setback",
  "during_shortage",
  "by_request",
  "unexpectedly",
  "in_private",
  "in_public",
]);

export const CharacterEventMotivationKeySchema = z.enum([
  "finish_duty",
  "avoid_loss",
  "learn_more",
  "help_someone",
  "prepare_travel",
  "protect_property",
  "earn_living",
  "keep_order",
  "save_time",
  "stay_hidden",
  "follow_request",
  "recover_item",
  "maintain_equipment",
  "verify_doubt",
  "seek_shelter",
  "prevent_harm",
  "complete_exchange",
  "practice_skill",
]);

export const CharacterEventLifeStageKeySchema = z.enum([
  "childhood",
  "adolescence",
  "early_adulthood",
  "adulthood",
  "later_adulthood",
]);

export const CharacterEventPredicateSetSchema = z.strictObject({
  lifeStageKey: CharacterEventLifeStageKeySchema,
  aspectKey: CharacterEventAspectKeySchema,
  // 并非每个事实都有可观察的“做法”：遗失、睡眠等事件宁可不写方式，
  // 也不能为了填槽位而组合出“有条理地遗失”一类假语义。
  mannerKeys: z.array(CharacterEventMannerKeySchema).max(3),
  circumstanceKeys: z.array(CharacterEventCircumstanceKeySchema).max(2),
  motivationKey: CharacterEventMotivationKeySchema.nullable(),
}).superRefine((value, context) => {
  if (new Set(value.mannerKeys).size !== value.mannerKeys.length) {
    context.addIssue({ code: "custom", path: ["mannerKeys"], message: "同一事件不能重复使用同一方式谓词" });
  }
  if (new Set(value.circumstanceKeys).size !== value.circumstanceKeys.length) {
    context.addIssue({ code: "custom", path: ["circumstanceKeys"], message: "同一事件不能重复使用同一情境谓词" });
  }
});

export const CharacterEventPlaceReferenceSchema = z.strictObject({
  roomId: z.uuid(),
  templateKey: StableSemanticKeySchema,
  templateVersion: z.number().int().positive(),
  displayName: z.string().trim().min(1).max(120),
  semanticSignals: z.array(CharacterEventSemanticSignalSchema).max(32),
});

export const CharacterEventObjectRoleSchema = z.enum([
  "target",
  "tool",
  "material",
  "container",
  "content",
  "product",
  "trade_good",
  "evidence",
  "source",
  "destination",
  "possession",
  "garment",
]);

export const CharacterEventObjectReferenceSchema = z.strictObject({
  /**
   * entity_instance 表示事件确实涉及这个唯一实例；definition_kind 只借用当前世界已有种类，
   * 例如“打造过一枚同类戒指”，不能反向声称地图上这一枚就是当年的成品。
   */
  referenceMode: z.enum(["entity_instance", "definition_kind"]),
  basisEntityId: z.uuid(),
  entityId: z.uuid().nullable(),
  definitionKey: StableSemanticKeySchema,
  definitionVersion: z.number().int().positive(),
  typeKey: StableSemanticKeySchema,
  displayName: z.string().trim().min(1).max(120),
  kind: z.enum(["wall", "furniture", "item", "marker", "effect_source", "phenomenon"]),
  eventRole: CharacterEventObjectRoleSchema,
  semanticSignals: z.array(CharacterEventSemanticSignalSchema).max(32),
}).superRefine((value, context) => {
  if (value.referenceMode === "entity_instance" && value.entityId !== value.basisEntityId) {
    context.addIssue({ code: "custom", path: ["entityId"], message: "实例事件必须引用作为生成依据的同一实体" });
  }
  if (value.referenceMode === "definition_kind" && value.entityId !== null) {
    context.addIssue({ code: "custom", path: ["entityId"], message: "种类事件不能冒充唯一实体经历" });
  }
});

export const CharacterEventNarrativeExpansionContractSchema = z.strictObject({
  status: z.literal("not_requested"),
  contractVersion: z.literal(1),
  /** 后续 AI 只能扩写这些已锁定字段，不得改写或另造实体。 */
  lockedFactPaths: z.array(z.string().min(1).max(120)).min(1).max(32),
});

export const CharacterEventParticipantRoleSchema = z.enum([
  "counterparty",
  "helper",
  "witness",
  "instructor",
  "learner",
  "companion",
  "recipient",
  "owner",
  "opponent",
  "protected_person",
  "rescued_person",
]);

export const CharacterEventParticipantReferenceSchema = z.strictObject({
  characterId: z.uuid(),
  displayName: z.string().trim().min(1).max(120),
  role: CharacterEventParticipantRoleSchema,
});

export const CharacterEventSkeletonSchema = z.strictObject({
  schemaVersion: z.literal(2),
  subjectCharacterId: z.uuid(),
  actionPackKey: StableSemanticKeySchema,
  actionPackVersion: z.number().int().positive(),
  actionRootKey: StableSemanticKeySchema,
  /** 与事件一同冻结，防止动作目录升级后悄悄改写旧经历。 */
  actionLexeme: z.strictObject({
    beforeObject: z.string().trim().min(1).max(80),
    afterObject: z.string().max(80),
    recordKind: z.string().trim().min(1).max(80),
  }),
  place: CharacterEventPlaceReferenceSchema,
  object: CharacterEventObjectReferenceSchema.nullable(),
  /** 其余工具、材料、容器、内容物等结构化引用。 */
  relatedObjects: z.array(CharacterEventObjectReferenceSchema).max(5),
  participantReferences: z.array(CharacterEventParticipantReferenceSchema).max(8),
  occurredAtWorldTime: z.iso.datetime(),
  predicateSet: CharacterEventPredicateSetSchema,
  outcomeKey: CharacterEventOutcomeKeySchema,
  truthStatus: z.literal("established_event"),
  semanticSignals: z.array(CharacterEventSemanticSignalSchema).min(1).max(48),
  characterBasis: z.strictObject({
    facetKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.:-]*$/)).max(32),
    domainWeights: z.array(z.strictObject({
      key: GenerationDomainKeySchema,
      weight: z.number().positive().max(1),
    })).max(32),
    skillLevels: z.array(z.strictObject({
      skillKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
      level: z.number().int().min(0).max(20),
    })).max(64),
  }),
  worldBasis: z.strictObject({
    roomId: z.uuid(),
    entityIds: z.array(z.uuid()).max(16),
    definitionKeys: z.array(StableSemanticKeySchema).max(16),
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  narrativeExpansion: CharacterEventNarrativeExpansionContractSchema,
});

export const CharacterEventRecordSchema = z.strictObject({
  id: z.uuid(),
  lifeId: z.uuid(),
  subjectCharacterId: z.uuid(),
  eventKey: StableSemanticKeySchema,
  skeleton: CharacterEventSkeletonSchema,
  generatorVersion: z.string().trim().min(1).max(80),
  subSeed: z.string().trim().min(1).max(240),
  signature: z.string().trim().min(1).max(500),
  startedAtWorldTime: z.iso.datetime(),
  endedAtWorldTime: z.iso.datetime(),
  rulesVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const CharacterExperienceReferenceSchema = z.strictObject({
  referenceKey: z.string().trim().min(1).max(240),
  kind: z.enum(["place", "object", "character"]),
  displayName: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().min(1).max(160),
  facts: z.array(z.string().trim().min(1).max(500)).max(32),
  objectKey: z.string().trim().min(1).max(120).nullable(),
  referenceMode: z.enum(["entity_instance", "definition_kind"]).nullable(),
});

export const CharacterExperienceSegmentSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("text"), text: z.string().min(1).max(500) }),
  z.strictObject({
    kind: z.literal("reference"),
    text: z.string().min(1).max(120),
    referenceKey: z.string().trim().min(1).max(240),
  }),
]);

export const CharacterExperienceContextFactSchema = z.strictObject({
  eventId: z.uuid(),
  text: z.string().trim().min(1).max(500),
  segments: z.array(CharacterExperienceSegmentSchema).min(1).max(16),
  referenceKeys: z.array(z.string().trim().min(1).max(240)).max(16),
  /** 模型优先消费这一帧；text 只是玩家可读投影，不能反向解析为事实。 */
  semanticFrame: z.strictObject({
    actionRootKey: StableSemanticKeySchema,
    occurredAtWorldTime: z.iso.datetime(),
    predicateSet: CharacterEventPredicateSetSchema,
    outcomeKey: CharacterEventOutcomeKeySchema,
    objectRoles: z.array(z.strictObject({
      referenceKey: z.string().trim().min(1).max(240),
      role: CharacterEventObjectRoleSchema,
    })).max(6),
    participantRoles: z.array(z.strictObject({
      referenceKey: z.string().trim().min(1).max(240),
      role: CharacterEventParticipantRoleSchema,
    })).max(8),
  }),
});

/**
 * 经历正文按事件逐条保存引用；资料表按 referenceKey 去重。
 * UI 与模型都消费这一份结构，不能再从中文句子反向猜地点或物件。
 */
export const CharacterExperienceContextSchema = z.strictObject({
  rendererVersion: z.string().trim().min(1).max(80),
  facts: z.array(CharacterExperienceContextFactSchema).min(1).max(5),
  references: z.array(CharacterExperienceReferenceSchema).max(48),
});

export const CharacterExperienceFacetPayloadSchema = z.strictObject({
  status: z.literal("materialized"),
  eventIds: z.array(z.uuid()).min(3).max(5),
  semanticSignals: z.array(CharacterEventSemanticSignalSchema).min(1).max(48),
  domainWeights: z.array(z.strictObject({
    key: GenerationDomainKeySchema,
    weight: z.number().positive().max(1),
  })).max(32),
  generationReceipt: z.strictObject({
    basisFacetKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.:-]*$/)).max(32),
    basisDomainWeights: z.array(z.strictObject({
      key: GenerationDomainKeySchema,
      weight: z.number().positive().max(1),
    })).max(32),
    worldSnapshotHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(5),
  }),
  summaryFacts: z.array(z.string().trim().min(1).max(500)).min(3).max(5),
  narrativeExpansion: z.strictObject({
    status: z.literal("not_requested"),
    contractVersion: z.literal(1),
    /** 后续 AI 只能逐条扩写这些冻结事件，不能另造人物经历或世界实体。 */
    sourceEventIds: z.array(z.uuid()).min(3).max(5),
  }),
}).superRefine((value, context) => {
  if (new Set(value.eventIds).size !== value.eventIds.length) {
    context.addIssue({ code: "custom", path: ["eventIds"], message: "人物经历不能重复引用同一事件" });
  }
  if (value.summaryFacts.length !== value.eventIds.length) {
    context.addIssue({ code: "custom", path: ["summaryFacts"], message: "每条人物经历都必须有且仅有一条玩家可读摘要" });
  }
  if (value.narrativeExpansion.sourceEventIds.join("|") !== value.eventIds.join("|")) {
    context.addIssue({ code: "custom", path: ["narrativeExpansion", "sourceEventIds"], message: "AI 扩写来源必须与冻结事件完全一致" });
  }
});

export type CharacterEventSemanticSignal = z.infer<typeof CharacterEventSemanticSignalSchema>;
export type CharacterExperienceFacetKey = z.infer<typeof CharacterExperienceFacetKeySchema>;
export type CharacterEventMannerKey = z.infer<typeof CharacterEventMannerKeySchema>;
export type CharacterEventOutcomeKey = z.infer<typeof CharacterEventOutcomeKeySchema>;
export type CharacterEventAspectKey = z.infer<typeof CharacterEventAspectKeySchema>;
export type CharacterEventCircumstanceKey = z.infer<typeof CharacterEventCircumstanceKeySchema>;
export type CharacterEventMotivationKey = z.infer<typeof CharacterEventMotivationKeySchema>;
export type CharacterEventLifeStageKey = z.infer<typeof CharacterEventLifeStageKeySchema>;
export type CharacterEventPredicateSet = z.infer<typeof CharacterEventPredicateSetSchema>;
export type CharacterEventObjectReference = z.infer<typeof CharacterEventObjectReferenceSchema>;
export type CharacterEventParticipantReference = z.infer<typeof CharacterEventParticipantReferenceSchema>;
export type CharacterEventSkeleton = z.infer<typeof CharacterEventSkeletonSchema>;
export type CharacterEventRecord = z.infer<typeof CharacterEventRecordSchema>;
export type CharacterExperienceFacetPayload = z.infer<typeof CharacterExperienceFacetPayloadSchema>;
export type CharacterExperienceReference = z.infer<typeof CharacterExperienceReferenceSchema>;
export type CharacterExperienceSegment = z.infer<typeof CharacterExperienceSegmentSchema>;
export type CharacterExperienceContextFact = z.infer<typeof CharacterExperienceContextFactSchema>;
export type CharacterExperienceContext = z.infer<typeof CharacterExperienceContextSchema>;

export const characterEventObjectReferences = (
  skeleton: CharacterEventSkeleton,
): CharacterEventObjectReference[] => [
  ...(skeleton.object ? [skeleton.object] : []),
  ...skeleton.relatedObjects,
];

export const characterEventMannerKeys = (
  skeleton: CharacterEventSkeleton,
): CharacterEventMannerKey[] => skeleton.predicateSet.mannerKeys;
