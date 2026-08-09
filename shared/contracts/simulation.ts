import { z } from "zod";
import { CharacterSpatialStateSchema } from "./character";
import { SceneObjectRuntimeStateSchema } from "./scene";

export const TimeScaleSchema = z.union([
  z.literal(0),
  z.literal(0.5),
  z.literal(1),
  z.literal(1.5),
  z.literal(2),
]);

export const WorldClockSkeletonSchema = z.object({
  lifeId: z.uuid(),
  worldTime: z.iso.datetime(),
  selectedTimeScale: TimeScaleSchema,
  autoPauseDuringInteraction: z.boolean(),
  automaticPauseReasons: z.array(z.string().min(1)),
  effectiveTimeScale: TimeScaleSchema,
  fixedStepMilliseconds: z.number().int().positive(),
  rulesVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type TimeScale = z.infer<typeof TimeScaleSchema>;
export type WorldClockSkeleton = z.infer<typeof WorldClockSkeletonSchema>;

export const ActionChannelSchema = z.enum(["locomotion", "hands", "voice", "attention"]);
export const RunningActionStatusSchema = z.enum([
  "planned",
  "running",
  "interrupted",
  "failed",
  "completed",
]);
export const OccupiedChannelsSchema = z
  .partialRecord(ActionChannelSchema, z.number().min(0).max(1))
  .refine((channels) => Object.values(channels).some((value) => value > 0), {
    message: "运行行动必须占用至少一个通道",
  });

export const RunningActionSchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  actorId: z.uuid(),
  actionKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  idempotencyKey: z.string().min(1).max(120),
  status: RunningActionStatusSchema,
  occupiedChannels: OccupiedChannelsSchema,
  progress: z.number().min(0).max(1),
  durationWorldSeconds: z.number().positive(),
  input: z.record(z.string(), z.unknown()),
  pathId: z.uuid().nullable(),
  startedAtWorldTime: z.iso.datetime(),
  lastAdvancedAtWorldTime: z.iso.datetime(),
  endedAtWorldTime: z.iso.datetime().nullable(),
  interruptPolicyKey: z.string().min(1),
  reasonCode: z.string().min(1).nullable(),
  rulesVersion: z.number().int().positive(),
  checkpointVersion: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const SimulationRuntimeSnapshotSchema = z.object({
  clock: WorldClockSkeletonSchema,
  actions: z.array(RunningActionSchema),
  spatialStates: z.array(CharacterSpatialStateSchema),
  movementPaths: z.array(z.lazy(() => MovementPathSchema)),
  objectStates: z.array(SceneObjectRuntimeStateSchema),
  connected: z.boolean(),
});

export const SimulationRuntimeHeartbeatSchema = z.object({
  clock: WorldClockSkeletonSchema,
  connected: z.boolean(),
  projectionVersion: z.number().int().nonnegative(),
  activeActionSetVersion: z.number().int().nonnegative(),
  projection: SimulationRuntimeSnapshotSchema.nullable(),
});

export const MovementModeSchema = z.enum(["walk", "run"]);
export const MovementPathStatusSchema = z.enum(["planned", "active", "completed", "invalidated"]);
export const MovementPathPointSchema = z.object({
  xMeters: z.number().finite(),
  yMeters: z.number().finite(),
  cumulativeSeconds: z.number().nonnegative(),
});
export const MovementGridCellSchema = z.object({
  column: z.number().int().nonnegative(),
  row: z.number().int().nonnegative(),
});
export const MovementPathSchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  actorId: z.uuid(),
  roomId: z.uuid(),
  mode: MovementModeSchema,
  start: z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() }),
  requestedTarget: z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() }),
  resolvedTarget: z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() }),
  points: z.array(MovementPathPointSchema).min(2),
  gridCells: z.array(MovementGridCellSchema).min(1),
  estimatedWorldSeconds: z.number().positive(),
  baseSpeedMetersPerSecond: z.number().positive(),
  status: MovementPathStatusSchema,
  navigationProjectionHash: z.string().regex(/^[a-f0-9]{64}$/),
  rulesVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const StartMovementRequestSchema = z.object({
  actorId: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(120),
  mode: MovementModeSchema,
  effort: z.enum(["minimal", "normal", "focused", "maximum"]),
  target: z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() }),
  waypoints: z.array(z.object({ xMeters: z.number().finite(), yMeters: z.number().finite() })).max(16).default([]),
});

export const SetWorldClockOptionsRequestSchema = z.object({
  selectedTimeScale: TimeScaleSchema.optional(),
  autoPauseDuringInteraction: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, { message: "至少修改一个时钟选项" });

export const SetAutomaticPauseReasonRequestSchema = z.object({
  reason: z.string().trim().min(1).max(80),
  active: z.boolean(),
});

export const StartDevelopmentActionRequestSchema = z.object({
  actorId: z.uuid(),
  idempotencyKey: z.string().trim().min(1).max(120),
  actionKey: z.enum(["wait_for", "development_channel_hold"]),
  occupiedChannels: OccupiedChannelsSchema,
  durationWorldSeconds: z.number().positive().max(3_600),
  input: z.record(z.string(), z.unknown()).default({}),
});

export type ActionChannel = z.infer<typeof ActionChannelSchema>;
export type RunningAction = z.infer<typeof RunningActionSchema>;
export type SimulationRuntimeSnapshot = z.infer<typeof SimulationRuntimeSnapshotSchema>;
export type SimulationRuntimeHeartbeat = z.infer<typeof SimulationRuntimeHeartbeatSchema>;
export type StartDevelopmentActionRequest = z.infer<typeof StartDevelopmentActionRequestSchema>;
export type MovementPath = z.infer<typeof MovementPathSchema>;
export type StartMovementRequest = z.infer<typeof StartMovementRequestSchema>;
