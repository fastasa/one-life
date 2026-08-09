import { z } from "zod";

import { DecisionReceiptSchema } from "./personality";
import { SPEECH_CONTENT_MAX_LENGTH } from "./perception";

export const ConversationMessageTypeSchema = z.enum(["player", "character", "world", "action"]);
export const ConversationEntryTypeSchema = z.enum([
  "map_click",
  "direct_command",
  "map_speech",
  "character_request",
  "world_perception",
]);
export const ConversationTurnStatusSchema = z.enum([
  "processing",
  "action_started",
  "awaiting_character_reply",
  "completed",
  "rejected",
  "model_failed",
]);
export const ModelPipelineSchema = z.enum(["action_translator", "character_reply"]);
export const ModelCallStatusSchema = z.enum(["pending", "succeeded", "failed", "blocked"]);

export const ConversationThreadSchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  nextSequence: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const ConversationMessageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  turnId: z.uuid().nullable(),
  type: ConversationMessageTypeSchema,
  content: z.string().min(1).max(8_000),
  sourceRefId: z.uuid().nullable(),
  visibleToCharacterIds: z.array(z.uuid()),
  sequence: z.number().int().positive(),
  worldTime: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

export const ConversationTurnSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  lifeId: z.uuid(),
  idempotencyKey: z.string().min(1).max(160),
  entryType: ConversationEntryTypeSchema,
  actorId: z.uuid().nullable(),
  targetCharacterId: z.uuid().nullable(),
  requestContent: z.string().max(8_000),
  requestPayload: z.record(z.string(), z.unknown()),
  status: ConversationTurnStatusSchema,
  actionId: z.uuid().nullable(),
  perceptionSnapshotId: z.uuid().nullable(),
  modelCallId: z.uuid().nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

export const ModelUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cacheReadTokens: z.number().int().nonnegative(),
  cacheCreationTokens: z.number().int().nonnegative(),
  evidence: z.enum(["provider_reported", "provider_usage_missing", "not_called"]),
});

export const ConversationModelCallSchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  conversationId: z.uuid(),
  turnId: z.uuid(),
  characterId: z.uuid().nullable(),
  pipeline: ModelPipelineSchema,
  provider: z.string().min(1),
  model: z.string().min(1),
  status: ModelCallStatusSchema,
  idempotencyKey: z.string().min(1),
  continuityKey: z.string().min(1),
  systemHash: z.string().length(64),
  messagePrefixHash: z.string().length(64),
  requestEnvelopeHash: z.string().length(64),
  firstDiffSource: z.string().nullable(),
  responseContent: z.string().nullable(),
  responseIntentKey: z.string().nullable(),
  usage: ModelUsageSchema,
  errorCode: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

const EntryBaseSchema = z.object({
  idempotencyKey: z.string().min(1).max(160),
  actorId: z.uuid(),
});

export const SubmitConversationEntryRequestSchema = z.discriminatedUnion("entryType", [
  EntryBaseSchema.extend({
    entryType: z.literal("map_click"),
    mode: z.enum(["walk", "run"]),
    effort: z.enum(["minimal", "normal", "focused", "maximum"]),
    target: z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() }),
    waypoints: z.array(z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() })).max(16).default([]),
  }),
  EntryBaseSchema.extend({
    entryType: z.literal("direct_command"),
    content: z.string().trim().min(1).max(2_000),
  }),
  EntryBaseSchema.extend({
    entryType: z.literal("map_speech"),
    content: z.string().trim().min(1).max(SPEECH_CONTENT_MAX_LENGTH),
    volume: z.enum(["quiet", "normal", "loud"]),
    targetCharacterId: z.uuid().nullable().default(null),
  }),
  EntryBaseSchema.extend({
    entryType: z.literal("character_request"),
    content: z.string().trim().min(1).max(SPEECH_CONTENT_MAX_LENGTH),
    volume: z.enum(["quiet", "normal", "loud"]),
    targetCharacterId: z.uuid(),
    decisionMode: z.enum(["character_autonomous", "developer_forced"]).default("character_autonomous"),
  }),
]);

export const ConversationSnapshotSchema = z.object({
  conversation: ConversationThreadSchema,
  messages: z.array(ConversationMessageSchema),
  turns: z.array(ConversationTurnSchema),
  modelCalls: z.array(ConversationModelCallSchema),
  decisions: z.array(DecisionReceiptSchema),
  modelRuntime: z.object({
    available: z.boolean(),
    provider: z.string(),
    model: z.string(),
  }),
});

export const SubmitConversationEntryResponseSchema = z.object({
  turn: ConversationTurnSchema,
  snapshot: ConversationSnapshotSchema,
});

export const ConversationStreamPhaseSchema = z.enum([
  "accepted",
  "perceiving",
  "generating",
  "committing",
]);

export const ConversationStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("progress"),
    phase: ConversationStreamPhaseSchema,
    turnId: z.uuid(),
    characterId: z.uuid().nullable(),
  }),
  z.object({
    type: z.literal("reply_preview"),
    turnId: z.uuid(),
    characterId: z.uuid(),
    content: z.string().max(SPEECH_CONTENT_MAX_LENGTH),
  }),
  z.object({
    type: z.literal("complete"),
    response: SubmitConversationEntryResponseSchema,
  }),
  z.object({
    type: z.literal("error"),
    code: z.string().min(1),
    message: z.string().min(1),
  }),
]);

export const RetryConversationTurnRequestSchema = z.object({
  idempotencyKey: z.string().min(1).max(160),
});

export const CancelConversationModelRequestSchema = z.object({
  turnIdempotencyKey: z.string().min(1).max(160),
});

export const CancelConversationModelResponseSchema = z.object({
  cancelled: z.boolean(),
  turnId: z.uuid().nullable(),
});

export const ConversationActionCandidateSchema = z.discriminatedUnion("actionKey", [
  z.object({ actionKey: z.enum(["walk_to", "run_to"]), arguments: z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() }) }),
  z.object({ actionKey: z.enum(["face_to", "look_at", "pick_up", "open_entity", "close_entity", "search_container", "manipulate_mechanism"]), arguments: z.object({ objectKey: z.string().min(1).max(100) }) }),
  z.object({ actionKey: z.enum(["put_down", "move_object_to"]), arguments: z.object({ objectKey: z.string().min(1).max(100), xMeters: z.number().finite(), yMeters: z.number().finite() }) }),
  z.object({ actionKey: z.literal("wait_for"), arguments: z.object({ durationWorldSeconds: z.number().positive().max(300) }) }),
  z.object({ actionKey: z.literal("stop_action"), arguments: z.object({ actionId: z.uuid() }) }),
]);

export type ConversationMessageType = z.infer<typeof ConversationMessageTypeSchema>;
export type ConversationEntryType = z.infer<typeof ConversationEntryTypeSchema>;
export type ConversationTurnStatus = z.infer<typeof ConversationTurnStatusSchema>;
export type ModelPipeline = z.infer<typeof ModelPipelineSchema>;
export type ModelCallStatus = z.infer<typeof ModelCallStatusSchema>;
export type ConversationThread = z.infer<typeof ConversationThreadSchema>;
export type ConversationMessage = z.infer<typeof ConversationMessageSchema>;
export type ConversationTurn = z.infer<typeof ConversationTurnSchema>;
export type ModelUsage = z.infer<typeof ModelUsageSchema>;
export type ConversationModelCall = z.infer<typeof ConversationModelCallSchema>;
export type SubmitConversationEntryRequest = z.infer<typeof SubmitConversationEntryRequestSchema>;
export type ConversationSnapshot = z.infer<typeof ConversationSnapshotSchema>;
export type ConversationActionCandidate = z.infer<typeof ConversationActionCandidateSchema>;
export type SubmitConversationEntryResponse = z.infer<typeof SubmitConversationEntryResponseSchema>;
export type ConversationStreamPhase = z.infer<typeof ConversationStreamPhaseSchema>;
export type ConversationStreamEvent = z.infer<typeof ConversationStreamEventSchema>;
