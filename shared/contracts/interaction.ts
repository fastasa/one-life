import { z } from "zod";

import { PerceptionCaptureResultSchema, PerceptionTargetSchema, SoundEventSchema } from "./perception";
import { SceneObjectRuntimeStateSchema } from "./scene";
import { RunningActionSchema } from "./simulation";
import { Point2DSchema } from "./world";
import { WorldEntityActionKeySchema } from "./worldEntity";

export const FaceToRequestSchema = z.object({
  actorId: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(120),
  target: PerceptionTargetSchema,
});

export const ObjectActionKeySchema = WorldEntityActionKeySchema.exclude(["move_object_to", "carry_to"]);

export const StartObjectActionRequestSchema = z.object({
  actorId: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(120),
  actionKey: ObjectActionKeySchema,
  objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  targetPosition: Point2DSchema.optional(),
  targetSlotKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/).optional(),
  targetContainerObjectKey: z.string().regex(/^[a-z][a-z0-9_]*$/).optional(),
});

export const StartObjectMovementRequestSchema = z.object({
  actorId: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(120),
  objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  effort: z.enum(["minimal", "normal", "focused", "maximum"]),
  target: Point2DSchema,
  waypoints: z.array(Point2DSchema).max(16).default([]),
});

export const ObjectActionResponseSchema = z.object({
  action: RunningActionSchema,
  objectState: SceneObjectRuntimeStateSchema,
});

export const TriggerFirstRoomAlarmRequestSchema = z.object({
  eventId: z.uuid(),
});

export const WorldAlertResponseSchema = z.object({
  soundEvent: SoundEventSchema,
  created: z.boolean(),
  perceptions: z.array(z.object({
    actorId: z.uuid(),
    perception: PerceptionCaptureResultSchema,
  })),
});

export type FaceToRequest = z.infer<typeof FaceToRequestSchema>;
export type StartObjectActionRequest = z.infer<typeof StartObjectActionRequestSchema>;
export type StartObjectMovementRequest = z.infer<typeof StartObjectMovementRequestSchema>;
export type ObjectActionResponse = z.infer<typeof ObjectActionResponseSchema>;
export type WorldAlertResponse = z.infer<typeof WorldAlertResponseSchema>;
