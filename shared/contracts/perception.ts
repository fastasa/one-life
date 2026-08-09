import { z } from "zod";

import { CharacterExperienceContextSchema } from "./characterEvent";

import { Point2DSchema } from "./world";
import { OlfactoryObservationSchema } from "./olfaction";
import { RunningActionSchema } from "./simulation";
import {
  ObservableFactsByTierSchema,
  ObservationExposureSchema,
  ObservationDetailTierSchema,
  VisualBoundsSchema,
} from "./observable";

export const PerceptionDetailTierSchema = ObservationDetailTierSchema;
export const AudibilityTierSchema = z.enum(["faint", "medium", "strong", "intimate"]);
export const SPEECH_CONTENT_MAX_LENGTH = 2_000;

/**
 * 可观察外貌只登记实体自身。presence 是可与当前位置组合的主体名词短语，
 * detail 是不依赖当前位置的具体外观事实。
 */
export const ObservableDescriptionLineSchema = z.strictObject({
  kind: z.enum(["presence", "detail"]),
  text: z.string().trim().min(1),
});

/** 位置片段由当前世界关系投影，不能写回实体的静态外貌目录。 */
export const ObservationPlacementSchema = z.strictObject({
  kind: z.enum([
    "ground",
    "wall_side_ground",
    "carried_by_observer",
    "carried_by_character",
    "contained",
    "supported",
    "attached",
    "equipped",
  ]),
  text: z.string().trim().min(1),
  connector: z.string().max(4),
});

export const ObservableDescriptionSchema = z.strictObject({
  placement: ObservationPlacementSchema.nullable(),
  lines: z.array(ObservableDescriptionLineSchema),
});

export const ObservableProfileSchema = z.object({
  ownerId: z.string().min(1),
  visualBounds: VisualBoundsSchema,
  silhouette: z.string().min(1),
  dominantColors: z.array(z.string().min(1)),
  factsByTier: ObservableFactsByTierSchema,
  partiallyExposedFactsByTier: ObservableFactsByTierSchema,
  tags: z.array(z.string().min(1)),
  commonSalience: z.number().min(0).max(100),
  version: z.number().int().positive(),
});

export const SoundFactsByTierSchema = z.object({
  faint: z.array(z.string().min(1)),
  medium: z.array(z.string().min(1)),
  strong: z.array(z.string().min(1)),
  intimate: z.array(z.string().min(1)),
});

export const SoundEventSchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  roomId: z.uuid(),
  sourceCharacterId: z.uuid().nullable(),
  position: Point2DSchema,
  strength: z.number().min(0).max(100),
  category: z.string().regex(/^[a-z][a-z0-9_]*$/),
  factsByTier: SoundFactsByTierSchema,
  spokenContent: z.string().max(SPEECH_CONTENT_MAX_LENGTH).nullable(),
  startedAtWorldTime: z.iso.datetime(),
  durationWorldSeconds: z.number().positive().max(300),
  alertLevel: z.number().int().min(0).max(3),
  rulesVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const VisiblePerceptionFactSchema = z.object({
  sourceId: z.string().min(1),
  sourceKind: z.enum(["scene_object", "character"]),
  displayName: z.string().min(1),
  tier: PerceptionDetailTierSchema,
  distanceMeters: z.number().nonnegative(),
  facts: z.array(z.string().min(1)),
});

export const AudiblePerceptionFactSchema = z.object({
  sourceId: z.uuid(),
  sourceCharacterId: z.uuid().nullable(),
  category: z.string().min(1),
  tier: AudibilityTierSchema,
  distanceMeters: z.number().nonnegative(),
  facts: z.array(z.string().min(1)),
});

export const PerceptionTriggerSchema = z.object({
  kind: z.enum(["manual_look", "sound", "world_alert", "salient_change"]),
  sourceId: z.string().nullable(),
  reasonCodes: z.array(z.string().min(1)),
});

export const PerceptionSnapshotSchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  actorId: z.uuid(),
  roomId: z.uuid(),
  worldTime: z.iso.datetime(),
  trigger: PerceptionTriggerSchema,
  visibleFacts: z.array(VisiblePerceptionFactSchema),
  audibleFacts: z.array(AudiblePerceptionFactSchema),
  permittedIntentKeys: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)),
  deduplicationHash: z.string().regex(/^[a-f0-9]{64}$/),
  rulesVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
});

export const PerceptionTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("scene_object"), key: z.string().regex(/^[a-z][a-z0-9_]*$/) }),
  z.object({ kind: z.literal("character"), characterId: z.uuid() }),
]);

export const LookAtRequestSchema = z.object({
  actorId: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(120),
  target: PerceptionTargetSchema,
});

/**
 * 玩家选中目标时执行的只读感知查询。选中表示把注意力指向目标，
 * 但不会创建持续行动、修改朝向或保存新的世界事实。
 */
export const InspectPerceptionTargetRequestSchema = z.object({
  actorId: z.uuid(),
  target: PerceptionTargetSchema,
});

/**
 * 人物性别与外观年龄是观察者已经辨认出的外在印象，不是目标的完整身份资料。
 * 外观年龄只承诺一个粗略范围，允许真实年龄落在范围之外。
 */
export const ObservedCharacterIdentitySchema = z.strictObject({
  sex: z.enum(["female", "male"]),
  apparentAgeRange: z.strictObject({
    minimumYears: z.number().int().min(0).max(150),
    maximumYears: z.number().int().min(0).max(150),
  }).refine(
    (range) => range.minimumYears <= range.maximumYears,
    { message: "外观年龄范围下限不能大于上限" },
  ),
});

export const CharacterFacetObservationSourceKindSchema = z.enum([
  "direct_speech",
  "public_record",
  "third_party_account",
  "personal_disclosure",
  "developer_probe",
]);

/**
 * 人物分面是真值，观察记忆只是某个观察者实际获得的冻结片段。
 * observedFacts 保存当时看见或听见的正文，不能因目录升级自动扩展。
 */
export const KnownCharacterFacetSchema = z.strictObject({
  observerCharacterId: z.uuid(),
  targetCharacterId: z.uuid(),
  facetKey: z.string().regex(/^[a-z][a-z0-9_.:-]*$/),
  knowledgeLevel: z.number().int().min(1).max(3),
  observedComponentKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.-]*$/)).max(32),
  observedFacts: z.array(z.string().trim().min(1).max(500)).max(32),
  sourceKinds: z.array(CharacterFacetObservationSourceKindSchema).min(1).max(4),
  sourceReferences: z.array(z.string().trim().min(1).max(240)).max(16),
  firstObservedAtWorldTime: z.iso.datetime(),
  lastObservedAtWorldTime: z.iso.datetime(),
  rulesVersion: z.number().int().positive(),
  /** 经历分面才有；这是读时投影，不复制进观察记忆表。 */
  experienceContext: CharacterExperienceContextSchema.nullable().default(null),
});

const TargetObservationCoreSchema = z.object({
  target: PerceptionTargetSchema,
  sourceId: z.string().min(1),
  displayName: z.string().min(1),
  visible: z.boolean(),
  exposure: ObservationExposureSchema,
  tier: PerceptionDetailTierSchema.nullable(),
  distanceMeters: z.number().nonnegative(),
  description: ObservableDescriptionSchema,
  /** 面向旧消费方的派生纯文本；正式结构是 description。 */
  facts: z.array(z.string().min(1)),
  reasonCodes: z.array(z.string().min(1)),
  worldTime: z.iso.datetime(),
});

export const RelatedTargetObservationSchema = TargetObservationCoreSchema;
export const TargetObservationSchema = TargetObservationCoreSchema.extend({
  observedCharacterIdentity: ObservedCharacterIdentitySchema.nullable().default(null),
  knownCharacterFacets: z.array(KnownCharacterFacetSchema).default([]),
  relatedObservations: z.array(RelatedTargetObservationSchema).default([]),
  olfactory: OlfactoryObservationSchema.nullable().default(null),
  audibleFromTarget: z.array(AudiblePerceptionFactSchema).default([]),
});

export const StartSpeechRequestSchema = z.object({
  actorId: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(SPEECH_CONTENT_MAX_LENGTH),
  volume: z.enum(["quiet", "normal", "loud"]),
});

export const VisibilityEvaluationSchema = z.object({
  sourceId: z.string().min(1),
  visible: z.boolean(),
  tier: PerceptionDetailTierSchema.nullable(),
  distanceMeters: z.number().nonnegative(),
  geometryVisualSizeMeters: z.number().positive(),
  geometryFactor: z.number().positive(),
  tierMaximumDistanceMeters: z.number().positive().nullable(),
  reasonCodes: z.array(z.string().min(1)),
});

export const AudibilityEvaluationSchema = z.object({
  soundEventId: z.uuid(),
  audible: z.boolean(),
  tier: AudibilityTierSchema.nullable(),
  distanceMeters: z.number().nonnegative(),
  wallCrossings: z.number().int().nonnegative(),
  score: z.number().finite(),
  reasonCodes: z.array(z.string().min(1)),
});

export const PerceptionCaptureResultSchema = z.object({
  snapshot: PerceptionSnapshotSchema,
  created: z.boolean(),
  targetEvaluation: VisibilityEvaluationSchema.nullable(),
});

export const LookAtResponseSchema = z.object({
  action: RunningActionSchema,
  perception: PerceptionCaptureResultSchema,
});

export const SpeechRecipientResultSchema = z.object({
  characterId: z.uuid(),
  heard: z.boolean(),
  understoodSpeech: z.boolean(),
  evaluation: AudibilityEvaluationSchema,
  perception: PerceptionCaptureResultSchema.nullable(),
});

export const SpeechResponseSchema = z.object({
  action: RunningActionSchema,
  soundEvent: SoundEventSchema,
  recipients: z.array(SpeechRecipientResultSchema),
});

export type ObservableProfile = z.infer<typeof ObservableProfileSchema>;
export type PerceptionDetailTier = z.infer<typeof PerceptionDetailTierSchema>;
export type ObservableDescriptionLine = z.infer<typeof ObservableDescriptionLineSchema>;
export type ObservationPlacement = z.infer<typeof ObservationPlacementSchema>;
export type SoundEvent = z.infer<typeof SoundEventSchema>;
export type PerceptionSnapshot = z.infer<typeof PerceptionSnapshotSchema>;
export type PerceptionTarget = z.infer<typeof PerceptionTargetSchema>;
export type LookAtRequest = z.infer<typeof LookAtRequestSchema>;
export type InspectPerceptionTargetRequest = z.infer<typeof InspectPerceptionTargetRequestSchema>;
export type ObservedCharacterIdentity = z.infer<typeof ObservedCharacterIdentitySchema>;
export type CharacterFacetObservationSourceKind = z.infer<typeof CharacterFacetObservationSourceKindSchema>;
export type KnownCharacterFacet = z.infer<typeof KnownCharacterFacetSchema>;
export type KnownCharacterFacetInput = z.input<typeof KnownCharacterFacetSchema>;
export type TargetObservation = z.infer<typeof TargetObservationSchema>;
export type StartSpeechRequest = z.infer<typeof StartSpeechRequestSchema>;
export type VisibilityEvaluation = z.infer<typeof VisibilityEvaluationSchema>;
export type AudibilityEvaluation = z.infer<typeof AudibilityEvaluationSchema>;
export type PerceptionCaptureResult = z.infer<typeof PerceptionCaptureResultSchema>;
export type SpeechResponse = z.infer<typeof SpeechResponseSchema>;
export type LookAtResponse = z.infer<typeof LookAtResponseSchema>;
