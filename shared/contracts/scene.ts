import { z } from "zod";

import { Point2DSchema } from "./world";
import { ObservationExposureSchema, VisualBoundsSchema } from "./observable";

export const SceneRenderLayerSchema = z.enum([
  "ground",
  "structure",
  "objects",
  "characters",
  "effects",
  "debug",
]);

export const NavigationEffectSchema = z.enum(["blocked", "cost", "none"]);

export const RectangleColliderSchema = z.object({
  shape: z.literal("rectangle"),
  widthMeters: z.number().positive(),
  heightMeters: z.number().positive(),
});

export const CircleColliderSchema = z.object({
  shape: z.literal("circle"),
  radiusMeters: z.number().positive(),
});

export const PolygonColliderSchema = z.object({
  shape: z.literal("polygon"),
  points: z.array(Point2DSchema).min(3),
});

export const SceneColliderSchema = z.discriminatedUnion("shape", [
  RectangleColliderSchema,
  CircleColliderSchema,
  PolygonColliderSchema,
]);

export const SurfaceRegionSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  polygon: z.array(Point2DSchema).min(3),
  surfaceKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
  baseMovementCost: z.number().min(1),
  elevationMeters: z.number().finite(),
  hazardKeys: z.array(z.string()),
  assetKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
});

export const SceneObjectSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  kind: z.enum(["wall", "furniture", "item", "marker", "effect_source"]),
  position: Point2DSchema,
  rotationDegrees: z.number().min(0).lt(360),
  collider: SceneColliderSchema,
  visualBounds: VisualBoundsSchema,
  navigationEffect: NavigationEffectSchema,
  movementCostMultiplier: z.number().min(1),
  assetKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
  renderLayer: SceneRenderLayerSchema,
  movable: z.boolean(),
  projectionVisibility: z.enum(["visible", "hidden"]).default("visible"),
  supportedActionKeys: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).default([]),
  state: z.record(z.string(), z.unknown()),
});

export const SpawnPointSchema = z.object({
  key: z.enum(["player", "autonomous_character"]),
  position: Point2DSchema,
  facingDegrees: z.number().min(0).lt(360),
});

export const RoomSceneDefinitionSchema = z.object({
  sceneKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  sceneVersion: z.number().int().positive(),
  sourceGeometryVersion: z.number().int().positive(),
  navigationRulesVersion: z.number().int().positive(),
  assetManifestVersion: z.number().int().positive(),
  surfaces: z.array(SurfaceRegionSchema).min(1),
  objects: z.array(SceneObjectSchema),
  spawnPoints: z.array(SpawnPointSchema).length(2),
});

export const RoomSceneSchema = RoomSceneDefinitionSchema.extend({ roomId: z.uuid() });

export const SceneObjectRuntimeStateSchema = z.object({
  roomId: z.uuid(),
  objectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  position: Point2DSchema,
  state: z.record(z.string(), z.unknown()),
  /** 沿 Location 父链推导的承载角色；不表示具体是手持、穿戴还是装在容器中。 */
  carrierCharacterId: z.uuid().nullable(),
  /** 实体自身的可见门槛，不包含父容器和角色槽位造成的遮挡。 */
  intrinsicObservationExposure: ObservationExposureSchema.default("exposed"),
  /** 沿完整 Location 父链累计后的正式视觉门槛。 */
  observationExposure: ObservationExposureSchema.default("exposed"),
  /** 世界实体唯一 Location 的只读运行时投影；旧对象迁移前可以省略。 */
  locationProjection: z.union([
    z.strictObject({ kind: z.literal("in_space") }),
    z.strictObject({
      kind: z.literal("in_entity"),
      parentObjectKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
      relation: z.enum(["contained", "held", "supported", "attached", "equipped"]),
      slotKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/).nullable(),
      relativeOffset: Point2DSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal("in_entity"),
      parentCharacterId: z.uuid(),
      relation: z.enum(["contained", "held", "equipped"]),
      slotKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/).nullable(),
    }),
  ]).optional(),
  /** 物件容器槽的运行时只读投影；容量与开合曝光仍以世界实体定义为真值。 */
  containerSlots: z.array(z.strictObject({
    key: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
    maxItems: z.number().int().positive(),
    maximumItemMassKilograms: z.number().positive().optional(),
    maximumItemLongestEdgeMeters: z.number().positive().optional(),
    exposureWhenClosed: ObservationExposureSchema,
    exposureWhenOpen: ObservationExposureSchema,
  })).default([]),
  wearableSlotKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.-]*$/)).default([]),
  massKilograms: z.number().nonnegative().nullable().default(null),
  gripMode: z.enum(["one_hand", "two_hands", "not_movable"]).nullable().default(null),
  projectionVisibility: z.enum(["visible", "hidden"]).default("visible"),
  supportedActionKeys: z.array(z.string().regex(/^[a-z][a-z0-9_]*$/)).default([]),
  stateVersion: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime(),
});

export type SceneRenderLayer = z.infer<typeof SceneRenderLayerSchema>;
export type NavigationEffect = z.infer<typeof NavigationEffectSchema>;
export type SceneCollider = z.infer<typeof SceneColliderSchema>;
export type SurfaceRegion = z.infer<typeof SurfaceRegionSchema>;
export type SceneObject = z.infer<typeof SceneObjectSchema>;
export type SpawnPoint = z.infer<typeof SpawnPointSchema>;
export type RoomSceneDefinition = z.infer<typeof RoomSceneDefinitionSchema>;
export type RoomScene = z.infer<typeof RoomSceneSchema>;
export type SceneObjectRuntimeState = z.infer<typeof SceneObjectRuntimeStateSchema>;
