import { z } from "zod";

import {
  BootstrapDevelopmentLifeRequestSchema,
  DevelopmentLifeSnapshotSchema,
  LifeSummaryListSchema,
  LifeSummarySchema,
} from "./life";
import {
  CharacterCatalogsSchema,
  CharacterSkeletonSchema,
  CharacterSenseSettingsSchema,
  DevelopmentCharacterSnapshotSchema,
  CharacterProfileSchema,
  UpdateCharacterAppearanceRequestSchema,
} from "./character";
import {
  CharacterBatchFirstFacetKeySchema,
  CharacterFacetRecordSchema,
  CharacterPublicRoleKeySchema,
  GenerateCharactersBatchSpecificationSchema,
  ProgressiveCharacterFacetKeySchema,
} from "./characterGeneration";
import { CharacterEventRecordSchema } from "./characterEvent";
import { WorldHistorySchema, WorldHistoryTargetSchema } from "./worldEvent";
import { ConversationSnapshotSchema, SubmitConversationEntryRequestSchema } from "./conversation";
import { FaceToRequestSchema, ObjectActionKeySchema, StartObjectMovementRequestSchema } from "./interaction";
import { NavigationProjectionSchema } from "./navigation";
import {
  InspectPerceptionTargetRequestSchema,
  LookAtRequestSchema,
  TargetObservationSchema,
  KnownCharacterFacetSchema,
} from "./perception";
import {
  MovementPathSchema,
  SimulationRuntimeSnapshotSchema,
  StartMovementRequestSchema,
  TimeScaleSchema,
} from "./simulation";
import { WorldLightingProjectionSchema } from "../rules/worldLighting";
import { Point2DSchema } from "./world";
import { SceneObjectRuntimeStateSchema, SceneObjectSchema } from "./scene";

export const PLAYER_PROTOCOL_VERSION = 14;

/**
 * 玩家只需要用于画面投影的路线折线；10cm 导航格路径属于服务端执行证据，
 * 不能跟随每次动态刷新重复传输到客户端。
 */
export const PlayerMovementPathSchema = MovementPathSchema.omit({ gridCells: true });

export const PlayerRuntimeObjectStateSchema = SceneObjectRuntimeStateSchema.extend({
  /**
   * 玩家为什么能收到这个对象。这里只表达当前场景投影或物理携带，不等同于感知、
   * 知识或所有权；角色真正观察到什么仍以感知快照为真值。
   */
  playerProjectionSource: z.enum(["scene_projection", "physical_possession"]),
});

export const PlayerRuntimeSnapshotSchema = SimulationRuntimeSnapshotSchema.extend({
  movementPaths: z.array(PlayerMovementPathSchema),
  objectStates: z.array(PlayerRuntimeObjectStateSchema),
});

/** 玩家只需要确认正式导航版本；10cm 单元格由服务端寻路消费。 */
export const PlayerNavigationProjectionSchema = NavigationProjectionSchema.omit({ cells: true });

export const PlayerCharacterDetailStateSchema = z.enum([
  "known",
  "observe_current",
  "unknown",
  "not_materialized",
]);

export const PlayerCharacterProjectionSchema = DevelopmentCharacterSnapshotSchema.extend({
  identity: CharacterSkeletonSchema.extend({
    /** 他人的真实出生性别与出生日期只留在服务端；观察结果由人物观察回执提供。 */
    sexAtBirth: CharacterSkeletonSchema.shape.sexAtBirth.nullable(),
    birthAt: CharacterSkeletonSchema.shape.birthAt.nullable(),
    generatorVersion: z.null(),
    generationSeed: z.null(),
  }),
  senses: CharacterSenseSettingsSchema.nullable(),
  detailAccess: z.enum(["full", "observable_only"]),
  detailStates: z.object({
    appearance: PlayerCharacterDetailStateSchema,
    senses: PlayerCharacterDetailStateSchema,
    skills: PlayerCharacterDetailStateSchema,
    decisionTendencies: PlayerCharacterDetailStateSchema,
    body: PlayerCharacterDetailStateSchema,
    facets: PlayerCharacterDetailStateSchema,
  }),
});

export const PlayerDevelopmentLifeProjectionSchema = DevelopmentLifeSnapshotSchema.extend({
  characters: z.array(PlayerCharacterProjectionSchema).min(1),
});

/** 导航格只在开发者显式打开覆盖层时按需读取，不进入高频玩家快照。 */
export const PlayerNavigationDebugResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  navigation: NavigationProjectionSchema,
});

/** 开发构建只允许跳到同一天稍后的时间，或下一天的同一时刻。 */
export const PlayerDeveloperTimeRequestSchema = z.object({
  timeOfDayMinutes: z.number().int().min(0).max(24 * 60 - 1),
});

export const PlayerDeveloperTimeResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  clock: SimulationRuntimeSnapshotSchema.shape.clock,
});

export const PlayerDeveloperGenerateCharacterRequestSchema = z.object({
  generation: z.discriminatedUnion("mode", [
    z.object({ mode: z.literal("random") }),
    z.object({ mode: z.literal("seeded"), seed: z.string().trim().min(1).max(240) }),
  ]),
  position: Point2DSchema,
});

export const PlayerDeveloperMaterializeMarkerOriginRequestSchema = z.object({
  markerId: z.uuid(),
});

export const PlayerDeveloperMaterializeMarkerOriginResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  facet: CharacterFacetRecordSchema,
  created: z.boolean(),
});

export const PlayerDeveloperMaterializeOccupationResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  facet: CharacterFacetRecordSchema,
  created: z.boolean(),
});

export const PlayerDeveloperMaterializeProgressiveFacetRequestSchema = z.object({
  facetKey: ProgressiveCharacterFacetKeySchema,
});

export const PlayerDeveloperMaterializeProgressiveFacetResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  facet: CharacterFacetRecordSchema,
  created: z.boolean(),
});

export const PlayerLocalSessionResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  accessToken: z.string().min(32),
});

export const PlayerLifeSnapshotSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  serverTime: z.iso.datetime(),
  life: PlayerDevelopmentLifeProjectionSchema,
  runtime: PlayerRuntimeSnapshotSchema,
  navigation: PlayerNavigationProjectionSchema,
  conversation: ConversationSnapshotSchema,
  lighting: WorldLightingProjectionSchema,
});

export const PlayerDeveloperGenerateCharacterResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  character: CharacterSkeletonSchema,
  snapshot: PlayerLifeSnapshotSchema,
});

export const PlayerDeveloperCharacterListItemSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(100),
  foundationState: z.enum(["draft", "active"]),
  publicRoleKey: CharacterPublicRoleKeySchema,
  firstFacetKey: CharacterBatchFirstFacetKeySchema,
  batchId: z.uuid().nullable(),
  batchIndex: z.number().int().nonnegative().nullable(),
  canDelete: z.boolean(),
});

export const PlayerDeveloperCharacterListResponseSchema = z.strictObject({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  limit: z.number().int().min(1).max(100),
  characters: z.array(PlayerDeveloperCharacterListItemSchema).max(100),
});

export const PlayerDeveloperGenerateCharacterBatchRequestSchema = GenerateCharactersBatchSpecificationSchema;
export const PlayerDeveloperGenerateCharacterBatchResponseSchema = z.strictObject({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  batchId: z.uuid(),
  created: z.boolean(),
  characterCount: z.number().int().min(1).max(1000),
  specialCounts: z.record(z.string(), z.number().int().nonnegative()),
});

export const PlayerDeveloperActivateCharacterRequestSchema = z.strictObject({
  position: Point2DSchema,
  facingDegrees: z.number().min(0).lt(360).default(180),
});
export const PlayerDeveloperActivateCharacterResponseSchema = z.strictObject({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  character: CharacterSkeletonSchema,
  created: z.boolean(),
  snapshot: PlayerLifeSnapshotSchema,
});

export const PlayerDeveloperDeleteCharacterResponseSchema = z.strictObject({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  characterId: z.uuid(),
  deleted: z.literal(true),
  snapshot: PlayerLifeSnapshotSchema,
});

export const PlayerDeveloperBatchDeleteCharactersRequestSchema = z.strictObject({
  characterIds: z.array(z.uuid()).min(1).max(100).refine(
    (ids) => new Set(ids).size === ids.length,
    { message: "characterIds 不能重复" },
  ),
});
export const PlayerDeveloperBatchDeleteCharactersResponseSchema = z.strictObject({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  characterIds: z.array(z.uuid()).min(1).max(100),
  deleted: z.literal(true),
  snapshot: PlayerLifeSnapshotSchema,
});

export const PlayerDeveloperDiscoverCharacterFacetRequestSchema = z.strictObject({
  facetKey: z.literal("experience.known_events"),
});
export const PlayerDeveloperDiscoverCharacterFacetResponseSchema = z.strictObject({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  facet: CharacterFacetRecordSchema,
  facetCreated: z.boolean(),
  knowledge: KnownCharacterFacetSchema,
  events: z.array(CharacterEventRecordSchema).min(3).max(5),
});

const PlayerCommandBaseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  commandId: z.uuid(),
});

export const PlayerCommandTypeSchema = z.enum([
  "connect",
  "heartbeat",
  "disconnect",
  "set_time_scale",
  "move",
  "stop_action",
  "stop_character_actions",
  "recover_character",
  "inspect_target",
  "search_world_history",
  "look_at",
  "face_to",
  "object_action",
  "move_object",
  "conversation_submit",
  "conversation_cancel",
]);

export const PlayerCommandSchema = z.discriminatedUnion("type", [
  PlayerCommandBaseSchema.extend({ type: z.literal("connect") }),
  PlayerCommandBaseSchema.extend({ type: z.literal("heartbeat") }),
  PlayerCommandBaseSchema.extend({ type: z.literal("disconnect") }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("set_time_scale"),
    selectedTimeScale: TimeScaleSchema,
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("move"),
    request: StartMovementRequestSchema.omit({ idempotencyKey: true }),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("stop_action"),
    actionId: z.uuid(),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("stop_character_actions"),
    actorId: z.uuid(),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("recover_character"),
    actorId: z.uuid(),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("inspect_target"),
    request: InspectPerceptionTargetRequestSchema,
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("search_world_history"),
    target: WorldHistoryTargetSchema,
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("look_at"),
    request: LookAtRequestSchema.omit({ idempotencyKey: true }),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("face_to"),
    request: FaceToRequestSchema.omit({ idempotencyKey: true }),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("object_action"),
    request: z.object({
      actorId: z.uuid(),
      actionKey: ObjectActionKeySchema,
      objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
      targetPosition: Point2DSchema.optional(),
      targetSlotKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/).optional(),
      targetContainerObjectKey: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
    }),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("move_object"),
    request: StartObjectMovementRequestSchema.omit({ idempotencyKey: true }),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("conversation_submit"),
    request: SubmitConversationEntryRequestSchema.options[0].omit({ idempotencyKey: true }).or(
      SubmitConversationEntryRequestSchema.options[1].omit({ idempotencyKey: true }),
    ).or(
      SubmitConversationEntryRequestSchema.options[2].omit({ idempotencyKey: true }),
    ).or(
      SubmitConversationEntryRequestSchema.options[3].omit({ idempotencyKey: true }),
    ),
  }),
  PlayerCommandBaseSchema.extend({
    type: z.literal("conversation_cancel"),
    turnIdempotencyKey: z.string().min(1).max(160),
  }),
]);

const PlayerCommandResponseBaseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  commandId: z.uuid(),
});

export const PlayerCommandResponseSchema = z.discriminatedUnion("commandType", [
  PlayerCommandResponseBaseSchema.extend({
    commandType: z.literal("inspect_target"),
    observation: TargetObservationSchema,
  }),
  PlayerCommandResponseBaseSchema.extend({
    commandType: z.literal("search_world_history"),
    history: WorldHistorySchema,
  }),
  PlayerCommandResponseBaseSchema.extend({
    commandType: PlayerCommandTypeSchema.exclude(["inspect_target", "search_world_history"]),
  }),
]);

export const PlayerStateUpdateSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  serverTime: z.iso.datetime(),
  runtime: PlayerRuntimeSnapshotSchema,
  lighting: WorldLightingProjectionSchema,
  /**
   * 高频状态帧只在对象进入或退出当前玩家投影时携带静态定义增量；
   * 隐藏对象不会因场景定义常驻客户端而提前泄漏。
   */
  sceneObjectDelta: z.strictObject({
    upserts: z.array(SceneObjectSchema),
    removals: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)),
  }),
});

export const PlayerConversationUpdateSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  conversation: ConversationSnapshotSchema,
});

export const PlayerLifeListResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  lives: LifeSummaryListSchema,
});

/**
 * 玩家创建与开发者创建复用同一份完整角色输入和领域校验；
 * 原生端不能用隐藏默认值建立第二套简化存档协议。
 */
export const PlayerCreateLifeRequestSchema = BootstrapDevelopmentLifeRequestSchema;

export const PlayerCreateLifeResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  life: LifeSummarySchema,
});

export const PlayerCharacterCatalogsResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  catalogs: CharacterCatalogsSchema,
});

export const PlayerCharacterAppearanceUpdateRequestSchema = UpdateCharacterAppearanceRequestSchema;
export const PlayerCharacterAppearanceUpdateResponseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  profile: CharacterProfileSchema,
});

export const PlayerWebSocketClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("subscribe"), protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION), lifeId: z.uuid(), lastEventSequence: z.number().int().nonnegative().nullable().default(null) }),
  z.object({ type: z.literal("command"), lifeId: z.uuid(), command: PlayerCommandSchema }),
  z.object({ type: z.literal("ping"), clientTime: z.string().min(1) }),
]);

const PlayerServerEventBaseSchema = z.object({
  protocolVersion: z.literal(PLAYER_PROTOCOL_VERSION),
  eventSequence: z.number().int().positive(),
});

export const PlayerWebSocketServerMessageSchema = z.discriminatedUnion("type", [
  PlayerServerEventBaseSchema.extend({ type: z.literal("snapshot"), resumeAccepted: z.boolean(), snapshot: PlayerLifeSnapshotSchema }),
  PlayerServerEventBaseSchema.extend({ type: z.literal("state_update"), state: PlayerStateUpdateSchema }),
  PlayerServerEventBaseSchema.extend({ type: z.literal("conversation_update"), update: PlayerConversationUpdateSchema }),
  PlayerServerEventBaseSchema.extend({ type: z.literal("command_result"), response: PlayerCommandResponseSchema }),
  PlayerServerEventBaseSchema.extend({ type: z.literal("conversation_progress"), commandId: z.uuid(), phase: z.enum(["accepted", "perceiving", "generating", "committing"]), turnId: z.uuid(), characterId: z.uuid().nullable() }),
  PlayerServerEventBaseSchema.extend({ type: z.literal("conversation_reply_preview"), commandId: z.uuid(), turnId: z.uuid(), characterId: z.uuid(), content: z.string().max(2_000) }),
  PlayerServerEventBaseSchema.extend({ type: z.literal("error"), code: z.string().min(1), message: z.string().min(1), commandId: z.uuid().nullable() }),
  PlayerServerEventBaseSchema.extend({ type: z.literal("pong"), clientTime: z.string().min(1), serverTime: z.iso.datetime() }),
]);

export type PlayerLifeSnapshot = z.infer<typeof PlayerLifeSnapshotSchema>;
export type PlayerRuntimeSnapshot = z.infer<typeof PlayerRuntimeSnapshotSchema>;
export type PlayerStateUpdate = z.infer<typeof PlayerStateUpdateSchema>;
export type PlayerConversationUpdate = z.infer<typeof PlayerConversationUpdateSchema>;
export type PlayerLocalSessionResponse = z.infer<typeof PlayerLocalSessionResponseSchema>;
export type PlayerNavigationDebugResponse = z.infer<typeof PlayerNavigationDebugResponseSchema>;
export type PlayerDeveloperTimeRequest = z.infer<typeof PlayerDeveloperTimeRequestSchema>;
export type PlayerDeveloperTimeResponse = z.infer<typeof PlayerDeveloperTimeResponseSchema>;
export type PlayerDeveloperGenerateCharacterRequest = z.infer<typeof PlayerDeveloperGenerateCharacterRequestSchema>;
export type PlayerDeveloperGenerateCharacterResponse = z.infer<typeof PlayerDeveloperGenerateCharacterResponseSchema>;
export type PlayerDeveloperCharacterListResponse = z.infer<typeof PlayerDeveloperCharacterListResponseSchema>;
export type PlayerDeveloperGenerateCharacterBatchRequest = z.infer<typeof PlayerDeveloperGenerateCharacterBatchRequestSchema>;
export type PlayerDeveloperGenerateCharacterBatchResponse = z.infer<typeof PlayerDeveloperGenerateCharacterBatchResponseSchema>;
export type PlayerDeveloperActivateCharacterRequest = z.infer<typeof PlayerDeveloperActivateCharacterRequestSchema>;
export type PlayerDeveloperActivateCharacterResponse = z.infer<typeof PlayerDeveloperActivateCharacterResponseSchema>;
export type PlayerDeveloperDeleteCharacterResponse = z.infer<typeof PlayerDeveloperDeleteCharacterResponseSchema>;
export type PlayerDeveloperBatchDeleteCharactersRequest = z.infer<typeof PlayerDeveloperBatchDeleteCharactersRequestSchema>;
export type PlayerDeveloperBatchDeleteCharactersResponse = z.infer<typeof PlayerDeveloperBatchDeleteCharactersResponseSchema>;
export type PlayerDeveloperDiscoverCharacterFacetRequest = z.infer<typeof PlayerDeveloperDiscoverCharacterFacetRequestSchema>;
export type PlayerDeveloperDiscoverCharacterFacetResponse = z.infer<typeof PlayerDeveloperDiscoverCharacterFacetResponseSchema>;
export type PlayerDeveloperMaterializeMarkerOriginRequest = z.infer<typeof PlayerDeveloperMaterializeMarkerOriginRequestSchema>;
export type PlayerDeveloperMaterializeMarkerOriginResponse = z.infer<typeof PlayerDeveloperMaterializeMarkerOriginResponseSchema>;
export type PlayerDeveloperMaterializeOccupationResponse = z.infer<typeof PlayerDeveloperMaterializeOccupationResponseSchema>;
export type PlayerDeveloperMaterializeProgressiveFacetRequest = z.infer<typeof PlayerDeveloperMaterializeProgressiveFacetRequestSchema>;
export type PlayerDeveloperMaterializeProgressiveFacetResponse = z.infer<typeof PlayerDeveloperMaterializeProgressiveFacetResponseSchema>;
export type PlayerCreateLifeRequest = z.infer<typeof PlayerCreateLifeRequestSchema>;
export type PlayerCreateLifeResponse = z.infer<typeof PlayerCreateLifeResponseSchema>;
export type PlayerCharacterCatalogsResponse = z.infer<typeof PlayerCharacterCatalogsResponseSchema>;
export type PlayerCharacterAppearanceUpdateRequest = z.infer<typeof PlayerCharacterAppearanceUpdateRequestSchema>;
export type PlayerCharacterAppearanceUpdateResponse = z.infer<typeof PlayerCharacterAppearanceUpdateResponseSchema>;
export type PlayerCommand = z.infer<typeof PlayerCommandSchema>;
export type PlayerCommandResponse = z.infer<typeof PlayerCommandResponseSchema>;
export type PlayerWebSocketClientMessage = z.infer<typeof PlayerWebSocketClientMessageSchema>;
export type PlayerWebSocketServerMessage = z.infer<typeof PlayerWebSocketServerMessageSchema>;
