import { z } from "zod";

import { NavigationEffectSchema, SceneColliderSchema, SceneRenderLayerSchema } from "./scene";
import { ObservationExposureSchema, VisualBoundsSchema } from "./observable";
import { Point2DSchema } from "./world";

const StableKeySchema = z.string().regex(/^[a-z][a-z0-9_.-]*$/);

export const WorldEntityActionKeySchema = z.enum([
  "open_entity",
  "close_entity",
  "pick_up",
  "put_down",
  "move_object_to",
  // 只用于读回升级前仍在运行的旧行动；新命令不得再创建 carry_to。
  "carry_to",
  "search_container",
  "manipulate_mechanism",
  "equip_item",
  "unequip_item",
  "stow_item",
  "take_out_item",
]);

export const WorldEntityFactTierSchema = z.enum(["far", "medium", "near", "intimate"]);
export const WorldEntityFactConditionKeySchema = z.enum([
  "state.is_open",
  "state.is_closed",
  "perception.manual_attention",
  "skill.literacy",
]);

export const WorldEntityObservableFactDefinitionSchema = z.strictObject({
  factKey: StableKeySchema,
  tier: WorldEntityFactTierSchema,
  channel: z.literal("vision"),
  contentKey: StableKeySchema,
  conditionKeys: z.array(WorldEntityFactConditionKeySchema).default([]),
});

const WorldEntityContainerSlotDefinitionSchema = z.strictObject({
  key: StableKeySchema,
  maxItems: z.number().int().positive(),
  /** 单件内容物的正式容量边界；省略表示该维度尚未建模，而不是无限容量。 */
  maximumItemMassKilograms: z.number().positive().optional(),
  maximumItemLongestEdgeMeters: z.number().positive().optional(),
  exposureWhenClosed: ObservationExposureSchema,
  exposureWhenOpen: ObservationExposureSchema,
});

const PhysicalWorldEntityDefinitionDataSchema = z.strictObject({
  typeKey: StableKeySchema,
  displayName: z.string().min(1),
  kind: z.enum(["wall", "furniture", "item", "marker", "effect_source", "phenomenon"]),
  components: z.strictObject({
    geometry: z.strictObject({ collider: SceneColliderSchema, visualBounds: VisualBoundsSchema }).optional(),
    physical: z.strictObject({
      massKilograms: z.number().nonnegative(),
      movable: z.boolean(),
      gripMode: z.enum(["one_hand", "two_hands", "not_movable"]),
    }).optional(),
    navigation: z.strictObject({
      effect: NavigationEffectSchema,
      movementCostMultiplier: z.number().min(1),
    }).optional(),
    presentation: z.strictObject({
      assetKey: StableKeySchema,
      renderLayer: SceneRenderLayerSchema,
    }).optional(),
    observable: z.strictObject({
      silhouette: z.string().min(1),
      dominantColors: z.array(z.string().min(1)).min(1),
      tags: z.array(StableKeySchema),
      commonSalience: z.number().min(0).max(100),
      facts: z.array(WorldEntityObservableFactDefinitionSchema),
      partialFacts: z.array(WorldEntityObservableFactDefinitionSchema),
    }).optional(),
    affordance: z.strictObject({ actionKeys: z.array(WorldEntityActionKeySchema) }).optional(),
    wearable: z.strictObject({
      characterSlotKeys: z.array(StableKeySchema).min(1),
    }).optional(),
    openable: z.strictObject({ openPartKey: StableKeySchema }).optional(),
    container: z.strictObject({
      slots: z.array(WorldEntityContainerSlotDefinitionSchema).min(1),
    }).optional(),
    discoverability: z.strictObject({ hiddenUntilSearched: z.boolean() }).optional(),
    mechanism: z.strictObject({}).optional(),
    alarm: z.strictObject({}).optional(),
  }),
});

const CharacterSubjectSlotDefinitionSchema = z.strictObject({
  key: StableKeySchema,
  relation: z.enum(["held", "equipped", "contained"]),
  maxItems: z.number().int().positive(),
  exposure: ObservationExposureSchema,
  // 复合槽通过共享身体资源表达互斥；例如 both_hands 同时占用左右手资源。
  occupiedResourceKeys: z.array(StableKeySchema).min(1).optional(),
});

export type CharacterSubjectSlotDefinition = z.infer<typeof CharacterSubjectSlotDefinitionSchema>;

export const characterSubjectSlotResourceKeys = (
  slot: Pick<CharacterSubjectSlotDefinition, "key" | "occupiedResourceKeys">,
): readonly string[] => slot.occupiedResourceKeys ?? [slot.key];

const CharacterWorldEntityDefinitionDataSchema = z.strictObject({
  typeKey: StableKeySchema,
  displayName: z.string().min(1),
  kind: z.literal("character"),
  components: z.strictObject({
    characterSubject: z.strictObject({
      source: z.literal("simulation_character"),
      slots: z.array(CharacterSubjectSlotDefinitionSchema).min(1),
    }),
  }),
});

export const WorldEntityDefinitionDataSchema = z.union([
  PhysicalWorldEntityDefinitionDataSchema,
  CharacterWorldEntityDefinitionDataSchema,
]);

export const WorldEntityDefinitionSchema = z.strictObject({
  key: StableKeySchema,
  version: z.number().int().positive(),
  data: WorldEntityDefinitionDataSchema,
});

export const WorldEntitySchema = z.strictObject({
  id: z.uuid(),
  lifeId: z.uuid(),
  definitionKey: StableKeySchema,
  definitionVersion: z.number().int().positive(),
  instanceKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  lifecycle: z.enum(["active", "dormant", "destroyed"]),
  revision: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const WorldEntityCharacterBindingSchema = z.strictObject({
  entityId: z.uuid(),
  characterId: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const WorldEntityRelativeTransformSchema = z.strictObject({
  xMeters: z.number().finite(),
  yMeters: z.number().finite(),
  elevationMeters: z.number().finite(),
  rotationDegrees: z.number().min(0).lt(360),
});

export const WorldEntityLocationSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    entityId: z.uuid(),
    kind: z.literal("in_space"),
    spaceId: z.uuid(),
    parentEntityId: z.null(),
    relation: z.null(),
    slotKey: z.null(),
    position: Point2DSchema,
    elevationMeters: z.number().finite(),
    rotationDegrees: z.number().min(0).lt(360),
    relativeTransform: z.null(),
    locationVersion: z.number().int().nonnegative(),
    updatedAt: z.iso.datetime(),
  }),
  z.strictObject({
    entityId: z.uuid(),
    kind: z.literal("in_entity"),
    spaceId: z.null(),
    parentEntityId: z.uuid(),
    relation: z.enum(["contained", "held", "equipped", "supported", "attached"]),
    slotKey: StableKeySchema.nullable(),
    position: z.null(),
    elevationMeters: z.null(),
    rotationDegrees: z.null(),
    relativeTransform: WorldEntityRelativeTransformSchema.nullable(),
    locationVersion: z.number().int().nonnegative(),
    updatedAt: z.iso.datetime(),
  }),
]);

export const OpenableComponentStateSchema = z.strictObject({ isOpen: z.boolean() });
export const ContainerComponentStateSchema = z.strictObject({ searched: z.boolean() });
export const DiscoverabilityComponentStateSchema = z.strictObject({ revealed: z.boolean() });
export const MechanismComponentStateSchema = z.strictObject({ activated: z.boolean() });
export const AlarmComponentStateSchema = z.strictObject({
  active: z.boolean(),
  activeUntilWorldTime: z.iso.datetime().nullable(),
});

export const WorldEntityComponentStateSchema = z.discriminatedUnion("componentKey", [
  z.strictObject({
    entityId: z.uuid(), componentKey: z.literal("openable"), schemaVersion: z.literal(1),
    componentRevision: z.number().int().nonnegative(), data: OpenableComponentStateSchema,
    updatedAt: z.iso.datetime(),
  }),
  z.strictObject({
    entityId: z.uuid(), componentKey: z.literal("container"), schemaVersion: z.literal(1),
    componentRevision: z.number().int().nonnegative(), data: ContainerComponentStateSchema,
    updatedAt: z.iso.datetime(),
  }),
  z.strictObject({
    entityId: z.uuid(), componentKey: z.literal("discoverability"), schemaVersion: z.literal(1),
    componentRevision: z.number().int().nonnegative(), data: DiscoverabilityComponentStateSchema,
    updatedAt: z.iso.datetime(),
  }),
  z.strictObject({
    entityId: z.uuid(), componentKey: z.literal("mechanism"), schemaVersion: z.literal(1),
    componentRevision: z.number().int().nonnegative(), data: MechanismComponentStateSchema,
    updatedAt: z.iso.datetime(),
  }),
  z.strictObject({
    entityId: z.uuid(), componentKey: z.literal("alarm"), schemaVersion: z.literal(1),
    componentRevision: z.number().int().nonnegative(), data: AlarmComponentStateSchema,
    updatedAt: z.iso.datetime(),
  }),
]);

export const WorldEntityAggregateSchema = z.strictObject({
  entity: WorldEntitySchema,
  definition: WorldEntityDefinitionSchema,
  location: WorldEntityLocationSchema,
  componentStates: z.array(WorldEntityComponentStateSchema),
});

/** 在一次人生的完整位置集合上校验父链；数据库外键只能保证存在，不能阻止 A→B→A。 */
export const assertAcyclicWorldEntityLocations = (
  locations: readonly WorldEntityLocation[],
): void => {
  const byEntityId = new Map(locations.map((location) => [location.entityId, location]));
  for (const origin of locations) {
    const visited = new Set<string>([origin.entityId]);
    let current = origin;
    while (current.kind === "in_entity") {
      if (visited.has(current.parentEntityId)) {
        throw new Error(`世界实体位置父链形成环：${origin.entityId}`);
      }
      visited.add(current.parentEntityId);
      const parent = byEntityId.get(current.parentEntityId);
      if (!parent) throw new Error(`世界实体位置缺少父实体：${current.parentEntityId}`);
      current = parent;
    }
  }
};

export type WorldEntityActionKey = z.infer<typeof WorldEntityActionKeySchema>;
export type WorldEntityObservableFactDefinition = z.infer<typeof WorldEntityObservableFactDefinitionSchema>;
export type WorldEntityDefinition = z.infer<typeof WorldEntityDefinitionSchema>;
export type WorldEntity = z.infer<typeof WorldEntitySchema>;
export type WorldEntityCharacterBinding = z.infer<typeof WorldEntityCharacterBindingSchema>;
export type WorldEntityLocation = z.infer<typeof WorldEntityLocationSchema>;
export type WorldEntityComponentState = z.infer<typeof WorldEntityComponentStateSchema>;
export type WorldEntityAggregate = z.infer<typeof WorldEntityAggregateSchema>;
