import { z } from "zod";

import { CharacterEventSkeletonSchema } from "./characterEvent";

const StableKeySchema = z.string().regex(/^[a-z][a-z0-9_.:-]*$/).max(160);

export const WorldEventStatusSchema = z.enum(["active", "superseded", "retracted"]);
export const WorldEventSourceKindSchema = z.enum([
  "generated_history",
  "runtime_action",
  "authored",
]);

export const WorldEventCharacterLinkSchema = z.strictObject({
  characterId: z.uuid(),
  role: StableKeySchema,
});

export const WorldEventEntityLinkSchema = z.strictObject({
  entityId: z.uuid(),
  role: StableKeySchema,
});

export const WorldEventPlaceLinkSchema = z.strictObject({
  roomId: z.uuid(),
  role: StableKeySchema,
});

export const WorldEventEffectSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("entity_state"),
    entityId: z.uuid(),
    objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
    stateVersion: z.number().int().nonnegative(),
    state: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    kind: z.literal("entity_location"),
    entityId: z.uuid(),
    objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
    roomId: z.uuid(),
    projection: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    kind: z.literal("ownership_transfer"),
    entityId: z.uuid(),
    previousOwnerCharacterId: z.uuid().nullable(),
    nextOwnerCharacterId: z.uuid().nullable(),
    ownershipKind: z.enum(["owned", "borrowed"]),
  }),
]);

export const GeneratedWorldEventPayloadSchema = z.strictObject({
  kind: z.literal("generated_character_experience"),
  skeleton: CharacterEventSkeletonSchema,
  generatorVersion: z.string().trim().min(1).max(80),
  subSeed: z.string().trim().min(1).max(240),
  signature: z.string().trim().min(1).max(500),
  rulesVersion: z.number().int().positive(),
});

export const RuntimeWorldEventPayloadSchema = z.strictObject({
  kind: z.literal("runtime_action"),
  runtimeActionId: z.uuid(),
  runtimeActionKey: z.string().regex(/^[a-z][a-z0-9_]*$/).max(64),
  objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  reasonCode: z.string().max(100).nullable(),
  rulesVersion: z.number().int().positive(),
});

export const AuthoredWorldEventPayloadSchema = z.strictObject({
  kind: z.literal("authored"),
  details: z.record(z.string(), z.unknown()),
  rulesVersion: z.number().int().positive(),
});

export const WorldEventFactSchema = z.strictObject({
  schemaVersion: z.literal(1),
  actionKey: StableKeySchema,
  summary: z.string().trim().min(1).max(500),
  actorCharacterId: z.uuid(),
  occurredAtWorldTime: z.iso.datetime(),
  outcomeKey: StableKeySchema,
  characters: z.array(WorldEventCharacterLinkSchema).min(1).max(32),
  entities: z.array(WorldEventEntityLinkSchema).max(32),
  places: z.array(WorldEventPlaceLinkSchema).min(1).max(16),
  effects: z.array(WorldEventEffectSchema).max(32),
  provenance: z.strictObject({
    sourceKind: WorldEventSourceKindSchema,
    sourceReference: z.string().trim().min(1).max(240),
    submittedBy: z.enum(["simulation", "developer", "migration", "authored_anchor"]),
  }),
  payload: z.discriminatedUnion("kind", [
    GeneratedWorldEventPayloadSchema,
    RuntimeWorldEventPayloadSchema,
    AuthoredWorldEventPayloadSchema,
  ]),
}).superRefine((value, context) => {
  if (!value.characters.some((link) => link.characterId === value.actorCharacterId && link.role === "actor")) {
    context.addIssue({ code: "custom", path: ["characters"], message: "世界事件必须把主要行动者登记为 actor" });
  }
  for (const [path, values] of [
    ["characters", value.characters.map((link) => `${link.characterId}|${link.role}`)],
    ["entities", value.entities.map((link) => `${link.entityId}|${link.role}`)],
    ["places", value.places.map((link) => `${link.roomId}|${link.role}`)],
  ] as const) {
    if (new Set(values).size !== values.length) {
      context.addIssue({ code: "custom", path: [path], message: "同一世界事件不能重复登记同一引用角色" });
    }
  }
  const characterIds = new Set(value.characters.map((link) => link.characterId));
  const entityIds = new Set(value.entities.map((link) => link.entityId));
  const roomIds = new Set(value.places.map((link) => link.roomId));
  for (const [index, effect] of value.effects.entries()) {
    if (!entityIds.has(effect.entityId)) {
      context.addIssue({ code: "custom", path: ["effects", index, "entityId"], message: "事件效果引用的物件必须同时登记为事件物件" });
    }
    if (effect.kind === "entity_location" && !roomIds.has(effect.roomId)) {
      context.addIssue({ code: "custom", path: ["effects", index, "roomId"], message: "位置效果引用的地点必须同时登记为事件地点" });
    }
    if (effect.kind !== "ownership_transfer") continue;
    for (const [key, characterId] of [
      ["previousOwnerCharacterId", effect.previousOwnerCharacterId],
      ["nextOwnerCharacterId", effect.nextOwnerCharacterId],
    ] as const) {
      if (characterId && !characterIds.has(characterId)) {
        context.addIssue({ code: "custom", path: ["effects", index, key], message: "所有权效果引用的人物必须同时登记为事件人物" });
      }
    }
  }
});

export const WorldEventRecordSchema = z.strictObject({
  id: z.uuid(),
  lifeId: z.uuid(),
  sourceKind: WorldEventSourceKindSchema,
  sourceKey: z.string().trim().min(1).max(240),
  status: WorldEventStatusSchema,
  revision: z.number().int().positive(),
  supersedesEventId: z.uuid().nullable(),
  fact: WorldEventFactSchema,
  startedAtWorldTime: z.iso.datetime(),
  endedAtWorldTime: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const WorldEventRevisionSchema = z.strictObject({
  id: z.uuid(),
  eventId: z.uuid(),
  revision: z.number().int().positive(),
  operation: z.enum(["created", "corrected", "retracted"]),
  fact: WorldEventFactSchema.nullable(),
  reason: z.string().trim().min(1).max(500),
  performedBy: z.enum(["simulation", "developer", "migration", "authored_anchor"]),
  createdAt: z.iso.datetime(),
});

export const WorldHistoryTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("object"), objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/) }),
  z.strictObject({ kind: z.literal("character"), characterId: z.uuid() }),
  z.strictObject({ kind: z.literal("place"), roomId: z.uuid() }),
]);

export const WorldHistoryAccessSchema = z.strictObject({
  mode: z.literal("basic"),
  granted: z.literal(true),
  requirements: z.array(z.strictObject({
    kind: z.enum(["skill", "tool", "knowledge"]),
    key: StableKeySchema,
    satisfied: z.boolean(),
  })).max(16),
});

export const WorldHistoryEntrySchema = z.strictObject({
  eventId: z.uuid(),
  actionKey: StableKeySchema,
  occurredAtWorldTime: z.iso.datetime(),
  actorCharacterId: z.uuid(),
  actorDisplayName: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(500),
  sourceKind: WorldEventSourceKindSchema,
  status: z.literal("active"),
});

export const CharacterRelationshipSummarySchema = z.strictObject({
  otherCharacterId: z.uuid(),
  otherDisplayName: z.string().trim().min(1).max(120),
  status: z.enum(["possible", "established"]),
  strength: z.number().int().min(0).max(100),
  familiarity: z.number().int().min(0).max(100),
  evidenceKinds: z.array(StableKeySchema).max(16),
});

export const EntityOwnershipSummarySchema = z.strictObject({
  ownerCharacterId: z.uuid(),
  ownerDisplayName: z.string().trim().min(1).max(120),
  ownershipKind: z.enum(["owned", "borrowed"]),
  startedAtWorldTime: z.iso.datetime(),
  endedAtWorldTime: z.iso.datetime().nullable(),
});

export const WorldHistorySchema = z.strictObject({
  target: WorldHistoryTargetSchema,
  displayName: z.string().trim().min(1).max(120),
  access: WorldHistoryAccessSchema,
  events: z.array(WorldHistoryEntrySchema).max(200),
  relationships: z.array(CharacterRelationshipSummarySchema).max(200),
  ownership: z.array(EntityOwnershipSummarySchema).max(200),
});

export const AuthoredWorldEventRequestSchema = z.strictObject({
  sourceKey: StableKeySchema,
  actionKey: StableKeySchema,
  summary: z.string().trim().min(1).max(500),
  actorCharacterId: z.uuid(),
  characterLinks: z.array(WorldEventCharacterLinkSchema).max(31).default([]),
  entityLinks: z.array(WorldEventEntityLinkSchema).max(32).default([]),
  placeLinks: z.array(WorldEventPlaceLinkSchema).min(1).max(16),
  occurredAtWorldTime: z.iso.datetime(),
  outcomeKey: StableKeySchema,
  effects: z.array(WorldEventEffectSchema).max(32).default([]),
  details: z.record(z.string(), z.unknown()).default({}),
});

export const CorrectWorldEventRequestSchema = z.strictObject({
  replacement: AuthoredWorldEventRequestSchema,
  reason: z.string().trim().min(1).max(500),
});

export const RetractWorldEventRequestSchema = z.strictObject({
  reason: z.string().trim().min(1).max(500),
});

export const WorldEventMutationResponseSchema = z.strictObject({
  event: WorldEventRecordSchema,
  created: z.boolean(),
});

export type WorldEventFact = z.infer<typeof WorldEventFactSchema>;
export type WorldEventRecord = z.infer<typeof WorldEventRecordSchema>;
export type WorldEventRevision = z.infer<typeof WorldEventRevisionSchema>;
export type WorldHistoryTarget = z.infer<typeof WorldHistoryTargetSchema>;
export type WorldHistory = z.infer<typeof WorldHistorySchema>;
export type AuthoredWorldEventRequest = z.infer<typeof AuthoredWorldEventRequestSchema>;
export type CorrectWorldEventRequest = z.infer<typeof CorrectWorldEventRequestSchema>;
export type RetractWorldEventRequest = z.infer<typeof RetractWorldEventRequestSchema>;
