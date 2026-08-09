import { randomUUID } from "node:crypto";

import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  AlarmComponentStateSchema,
  ContainerComponentStateSchema,
  DiscoverabilityComponentStateSchema,
  MechanismComponentStateSchema,
  OpenableComponentStateSchema,
  WorldEntityAggregateSchema,
  WorldEntityComponentStateSchema,
  WorldEntityDefinitionSchema,
  WorldEntityCharacterBindingSchema,
  WorldEntityLocationSchema,
  WorldEntitySchema,
  assertAcyclicWorldEntityLocations,
  characterSubjectSlotResourceKeys,
  type WorldEntityAggregate,
  type WorldEntity,
  type WorldEntityDefinition,
  type WorldEntityComponentState,
  type WorldEntityCharacterBinding,
  type CharacterSubjectSlotDefinition,
} from "../../../../../shared/contracts/worldEntity";
import { SceneObjectRuntimeStateSchema, type SceneObjectRuntimeState } from "../../../../../shared/contracts/scene";
import type { DatabaseSession } from "../../../../infrastructure/db/client";
import {
  simulationRooms,
  simulationCharacters,
  simulationCharacterSpatialStates,
  worldEntities,
  worldEntityCharacterBindings,
  worldEntityComponentStates,
  worldEntityDefinitions,
  worldEntityLocations,
} from "../../../../infrastructure/db/schema";
import {
  FIRST_ROOM_ALARM_SOURCE_DEFINITION,
  FIRST_ROOM_CABINET_DEFINITION,
  CHARACTER_WORLD_ENTITY_DEFINITION,
  FIRST_ROOM_MECHANISM_DEFINITION,
  FIRST_ROOM_MOVABLE_BOX_DEFINITION,
  FIRST_ROOM_PAPER_NOTE_DEFINITION,
  FIRST_ROOM_SMALL_RING_DEFINITION,
  FIRST_ROOM_SMALL_BACKPACK_DEFINITION,
  FIRST_ROOM_WORN_JACKET_DEFINITION,
  FIRST_ROOM_WORLD_ENTITY_DEFINITIONS,
} from "../firstRoomWorldEntities";
import { refreshRuntimeLocationProjection } from "../runtimeLocationProjection";
import { worldEntityDefinitionFitsContainerSlot } from "../containerCapacity";

const iso = (value: string | Date) => new Date(value).toISOString();

const componentState = (
  row: typeof worldEntityComponentStates.$inferSelect,
): WorldEntityComponentState => WorldEntityComponentStateSchema.parse({
  entityId: row.entityId,
  componentKey: row.componentKey,
  schemaVersion: row.schemaVersion,
  componentRevision: row.componentRevision,
  data: row.data,
  updatedAt: iso(row.updatedAt),
});

const stateOf = <T extends WorldEntityComponentState["componentKey"]>(
  aggregate: WorldEntityAggregate,
  key: T,
) => aggregate.componentStates.find((state): state is Extract<WorldEntityComponentState, { componentKey: T }> =>
  state.componentKey === key);

const newestIso = (values: string[]) => values.sort().at(-1)!;

const physicalDefinitionData = (aggregate: WorldEntityAggregate) => {
  if (aggregate.definition.data.kind === "character") {
    throw new Error(`角色主体 ${aggregate.entity.id} 不能作为静态物件定义读取`);
  }
  return aggregate.definition.data;
};

const physicalComponent = (aggregate: WorldEntityAggregate) => {
  const component = physicalDefinitionData(aggregate).components.physical;
  if (!component) throw new Error(`世界实体 ${aggregate.entity.instanceKey} 没有物理组件，不能执行物理搬运`);
  return component;
};

const assertHeldSlotMatchesGrip = (aggregate: WorldEntityAggregate, slotKey: string | null): void => {
  const gripMode = physicalComponent(aggregate).gripMode;
  const valid = gripMode === "one_hand"
    ? slotKey === "left_hand" || slotKey === "right_hand"
    : gripMode === "two_hands" && slotKey === "both_hands";
  if (!valid) {
    throw new Error(`物件 ${aggregate.entity.instanceKey} 的抓握方式 ${gripMode} 与手部槽位 ${slotKey ?? "null"} 不匹配`);
  }
};

const assertContainerSlotAccepts = (
  aggregate: WorldEntityAggregate,
  slot: {
    key: string;
    maximumItemMassKilograms?: number | undefined;
    maximumItemLongestEdgeMeters?: number | undefined;
  },
): void => {
  if (slot.maximumItemMassKilograms === undefined || slot.maximumItemLongestEdgeMeters === undefined) {
    throw new Error(`目标容器槽位 ${slot.key} 尚未登记单件容量边界`);
  }
  if (!worldEntityDefinitionFitsContainerSlot(aggregate.definition, slot)) {
    throw new Error(`物件 ${aggregate.entity.instanceKey} 超出目标容器槽位 ${slot.key} 的单件容量`);
  }
};

export class WorldEntityRepository {
  public constructor(private readonly database: DatabaseSession) {}

  public async findDefinition(definitionKey: string, definitionVersion: number): Promise<WorldEntityDefinition | null> {
    const [row] = await this.database.select().from(worldEntityDefinitions).where(and(
      eq(worldEntityDefinitions.definitionKey, definitionKey),
      eq(worldEntityDefinitions.definitionVersion, definitionVersion),
    )).limit(1);
    return row ? WorldEntityDefinitionSchema.parse({
      key: row.definitionKey,
      version: row.definitionVersion,
      data: row.data,
    }) : null;
  }

  public async findCharacterSubjectSlots(characterId: string): Promise<CharacterSubjectSlotDefinition[]> {
    const [binding] = await this.database.select({ entityId: worldEntityCharacterBindings.entityId })
      .from(worldEntityCharacterBindings)
      .where(eq(worldEntityCharacterBindings.characterId, characterId)).limit(1);
    if (!binding) return [];
    const [entity] = await this.database.select({
      definitionKey: worldEntities.definitionKey,
      definitionVersion: worldEntities.definitionVersion,
      lifecycle: worldEntities.lifecycle,
    }).from(worldEntities).where(eq(worldEntities.id, binding.entityId)).limit(1);
    if (!entity || entity.lifecycle !== "active") return [];
    const [definitionRow] = await this.database.select().from(worldEntityDefinitions).where(and(
      eq(worldEntityDefinitions.definitionKey, entity.definitionKey),
      eq(worldEntityDefinitions.definitionVersion, entity.definitionVersion),
    )).limit(1);
    if (!definitionRow) throw new Error(`角色主体 ${binding.entityId} 缺少定义`);
    const definition = WorldEntityDefinitionSchema.parse({
      key: definitionRow.definitionKey,
      version: definitionRow.definitionVersion,
      data: definitionRow.data,
    });
    if (definition.data.kind !== "character") throw new Error(`角色 ${characterId} 绑定了非角色世界实体`);
    return [...definition.data.components.characterSubject.slots];
  }

  /**
   * 生命周期是实体聚合的正式状态：dormant 可恢复，destroyed 为终态。
   * 离开活动态时对子树级联，避免出现“活动子物件挂在休眠父物件下”的断链。
   */
  public async transitionLifecycle(
    lifeId: string,
    entityId: string,
    expectedRevision: number,
    nextLifecycle: WorldEntity["lifecycle"],
  ): Promise<WorldEntity> {
    const [current] = await this.database.select().from(worldEntities).where(and(
      eq(worldEntities.id, entityId),
      eq(worldEntities.lifeId, lifeId),
    )).limit(1);
    if (!current) throw new Error(`没有找到世界实体：${entityId}`);
    const currentEntity = WorldEntitySchema.parse({
      id: current.id,
      lifeId: current.lifeId,
      definitionKey: current.definitionKey,
      definitionVersion: current.definitionVersion,
      instanceKey: current.instanceKey,
      lifecycle: current.lifecycle,
      revision: current.revision,
      createdAt: iso(current.createdAt),
      updatedAt: iso(current.updatedAt),
    });
    if (currentEntity.revision !== expectedRevision) throw new Error(`世界实体 ${entityId} 生命周期版本已过期`);
    if (currentEntity.lifecycle === "destroyed") throw new Error(`世界实体 ${entityId} 已销毁，不能再次迁移生命周期`);
    if (nextLifecycle === currentEntity.lifecycle) return currentEntity;
    if (nextLifecycle === "active") {
      if (currentEntity.lifecycle !== "dormant") throw new Error("只有 dormant 实体可以恢复为 active");
      const [location] = await this.database.select({ parentEntityId: worldEntityLocations.parentEntityId })
        .from(worldEntityLocations).where(eq(worldEntityLocations.entityId, entityId)).limit(1);
      if (location?.parentEntityId) {
        const [parent] = await this.database.select({ lifecycle: worldEntities.lifecycle })
          .from(worldEntities).where(and(
            eq(worldEntities.id, location.parentEntityId),
            eq(worldEntities.lifeId, lifeId),
          )).limit(1);
        if (parent?.lifecycle !== "active") throw new Error("父实体未激活，不能恢复子实体");
      }
    } else if (nextLifecycle !== "dormant" && nextLifecycle !== "destroyed") {
      throw new Error(`不支持的世界实体生命周期：${nextLifecycle}`);
    }

    const now = new Date().toISOString();
    const [updated] = await this.database.update(worldEntities).set({
      lifecycle: nextLifecycle,
      revision: sql`${worldEntities.revision} + 1`,
      updatedAt: now,
    }).where(and(
      eq(worldEntities.id, entityId),
      eq(worldEntities.lifeId, lifeId),
      eq(worldEntities.revision, expectedRevision),
      eq(worldEntities.lifecycle, currentEntity.lifecycle),
    )).returning();
    if (!updated) throw new Error(`世界实体 ${entityId} 生命周期已被并发修改`);

    if (nextLifecycle !== "active") {
      const descendants = new Set<string>();
      let frontier = [entityId];
      while (frontier.length > 0) {
        const rows = await this.database.select({ entityId: worldEntityLocations.entityId })
          .from(worldEntityLocations).where(inArray(worldEntityLocations.parentEntityId, frontier));
        frontier = rows.map((row) => row.entityId).filter((id) => !descendants.has(id));
        for (const id of frontier) descendants.add(id);
      }
      if (descendants.size > 0) {
        await this.database.update(worldEntities).set({
          lifecycle: nextLifecycle,
          revision: sql`${worldEntities.revision} + 1`,
          updatedAt: now,
        }).where(and(
          eq(worldEntities.lifeId, lifeId),
          inArray(worldEntities.id, [...descendants]),
          inArray(worldEntities.lifecycle, nextLifecycle === "destroyed" ? ["active", "dormant"] : ["active"]),
        ));
      }
    }
    return WorldEntitySchema.parse({
      id: updated.id,
      lifeId: updated.lifeId,
      definitionKey: updated.definitionKey,
      definitionVersion: updated.definitionVersion,
      instanceKey: updated.instanceKey,
      lifecycle: updated.lifecycle,
      revision: updated.revision,
      createdAt: iso(updated.createdAt),
      updatedAt: iso(updated.updatedAt),
    });
  }

  public async createFirstRoomVerticalSlice(lifeId: string, roomId: string): Promise<void> {
    for (const definition of FIRST_ROOM_WORLD_ENTITY_DEFINITIONS) {
      await this.database.insert(worldEntityDefinitions).values({
        definitionKey: definition.key,
        definitionVersion: definition.version,
        data: definition.data,
      }).onConflictDoNothing();
      const [registered] = await this.database.select({ data: worldEntityDefinitions.data })
        .from(worldEntityDefinitions)
        .where(and(
          eq(worldEntityDefinitions.definitionKey, definition.key),
          eq(worldEntityDefinitions.definitionVersion, definition.version),
        )).limit(1);
      if (!registered || !isDeepStrictEqual(registered.data, definition.data)) {
        throw new Error(`世界实体定义 ${definition.key}@${definition.version} 已存在不同内容，必须提升定义版本`);
      }
    }

    const existing = await this.database.select().from(worldEntities).where(and(
      eq(worldEntities.lifeId, lifeId),
      inArray(worldEntities.instanceKey, ["cabinet", "paper_note", "movable_box", "mechanism", "alarm_source", "small_backpack"]),
    ));
    const byKey = new Map(existing.map((row) => [row.instanceKey, row]));
    for (const [instanceKey, definition] of [
      ["cabinet", FIRST_ROOM_CABINET_DEFINITION],
      ["paper_note", FIRST_ROOM_PAPER_NOTE_DEFINITION],
      ["movable_box", FIRST_ROOM_MOVABLE_BOX_DEFINITION],
      ["mechanism", FIRST_ROOM_MECHANISM_DEFINITION],
      ["alarm_source", FIRST_ROOM_ALARM_SOURCE_DEFINITION],
      ["small_backpack", FIRST_ROOM_SMALL_BACKPACK_DEFINITION],
    ] as const) {
      if (byKey.has(instanceKey)) continue;
      const [created] = await this.database.insert(worldEntities).values({
        id: randomUUID(),
        lifeId,
        definitionKey: definition.key,
        definitionVersion: definition.version,
        instanceKey,
        lifecycle: "active",
        revision: 0,
      }).onConflictDoNothing().returning();
      if (created) byKey.set(instanceKey, created);
    }
    if (!byKey.has("cabinet") || !byKey.has("paper_note") || !byKey.has("movable_box")
      || !byKey.has("mechanism") || !byKey.has("alarm_source") || !byKey.has("small_backpack")) {
      const refreshed = await this.database.select().from(worldEntities).where(and(
        eq(worldEntities.lifeId, lifeId),
        inArray(worldEntities.instanceKey, ["cabinet", "paper_note", "movable_box", "mechanism", "alarm_source", "small_backpack"]),
      ));
      for (const row of refreshed) byKey.set(row.instanceKey, row);
    }
    const cabinet = byKey.get("cabinet");
    const note = byKey.get("paper_note");
    const box = byKey.get("movable_box");
    const mechanism = byKey.get("mechanism");
    const alarmSource = byKey.get("alarm_source");
    const backpack = byKey.get("small_backpack");
    if (!cabinet || !note || !box || !mechanism || !alarmSource || !backpack) {
      throw new Error("创建第一房间世界实体后缺少柜体、纸条、木箱、机构、警报源或背包");
    }

    await this.database.insert(worldEntityLocations).values({
      entityId: cabinet.id,
      kind: "in_space",
      spaceId: roomId,
      parentEntityId: null,
      relation: null,
      slotKey: null,
      xMeters: 8.5,
      yMeters: 8.3,
      elevationMeters: 0,
      rotationDegrees: 0,
      relativeTransform: null,
      locationVersion: 0,
    }).onConflictDoNothing();
    await this.database.insert(worldEntityLocations).values({
      entityId: note.id,
      kind: "in_entity",
      spaceId: null,
      parentEntityId: cabinet.id,
      relation: "contained",
      slotKey: "drawer",
      xMeters: null,
      yMeters: null,
      elevationMeters: null,
      rotationDegrees: null,
      relativeTransform: { xMeters: -0.3, yMeters: -0.45, elevationMeters: 0.65, rotationDegrees: 8 },
      locationVersion: 0,
    }).onConflictDoNothing();
    await this.database.insert(worldEntityLocations).values({
      entityId: box.id,
      kind: "in_space",
      spaceId: roomId,
      parentEntityId: null,
      relation: null,
      slotKey: null,
      xMeters: 7.4,
      yMeters: 2.2,
      elevationMeters: 0,
      rotationDegrees: 0,
      relativeTransform: null,
      locationVersion: 0,
    }).onConflictDoNothing();
    await this.database.insert(worldEntityLocations).values({
      entityId: mechanism.id,
      kind: "in_space",
      spaceId: roomId,
      parentEntityId: null,
      relation: null,
      slotKey: null,
      xMeters: 1.3,
      yMeters: 8.8,
      elevationMeters: 0,
      rotationDegrees: 0,
      relativeTransform: null,
      locationVersion: 0,
    }).onConflictDoNothing();
    await this.database.insert(worldEntityLocations).values({
      entityId: alarmSource.id,
      kind: "in_space",
      spaceId: roomId,
      parentEntityId: null,
      relation: null,
      slotKey: null,
      xMeters: 0.35,
      yMeters: 8.8,
      elevationMeters: 0,
      rotationDegrees: 0,
      relativeTransform: null,
      locationVersion: 0,
    }).onConflictDoNothing();
    await this.database.insert(worldEntityLocations).values({
      entityId: backpack.id,
      kind: "in_space",
      spaceId: roomId,
      parentEntityId: null,
      relation: null,
      slotKey: null,
      xMeters: 3.75,
      yMeters: 3.2,
      elevationMeters: 0,
      rotationDegrees: 0,
      relativeTransform: null,
      locationVersion: 0,
    }).onConflictDoNothing();

    await this.database.insert(worldEntityComponentStates).values([
      { entityId: cabinet.id, componentKey: "openable", schemaVersion: 1, componentRevision: 0, data: { isOpen: false } },
      { entityId: cabinet.id, componentKey: "container", schemaVersion: 1, componentRevision: 0, data: { searched: false } },
      { entityId: note.id, componentKey: "openable", schemaVersion: 1, componentRevision: 0, data: { isOpen: false } },
      { entityId: note.id, componentKey: "discoverability", schemaVersion: 1, componentRevision: 0, data: { revealed: false } },
      { entityId: mechanism.id, componentKey: "mechanism", schemaVersion: 1, componentRevision: 0, data: { activated: false } },
      { entityId: alarmSource.id, componentKey: "alarm", schemaVersion: 1, componentRevision: 0, data: { active: false, activeUntilWorldTime: null } },
      { entityId: backpack.id, componentKey: "openable", schemaVersion: 1, componentRevision: 0, data: { isOpen: false } },
      { entityId: backpack.id, componentKey: "container", schemaVersion: 1, componentRevision: 0, data: { searched: true } },
    ]).onConflictDoNothing();
  }

  public async findCharacterSubjectEntityId(characterId: string): Promise<string | null> {
    const [row] = await this.database.select({ entityId: worldEntityCharacterBindings.entityId })
      .from(worldEntityCharacterBindings)
      .where(eq(worldEntityCharacterBindings.characterId, characterId))
      .limit(1);
    return row?.entityId ?? null;
  }

  public async findEntityIdByInstanceKey(lifeId: string, instanceKey: string): Promise<string | null> {
    const [row] = await this.database.select({ id: worldEntities.id })
      .from(worldEntities)
      .where(and(eq(worldEntities.lifeId, lifeId), eq(worldEntities.instanceKey, instanceKey)))
      .limit(1);
    return row?.id ?? null;
  }

  /**
   * 角色实体只承担跨实体关系父主体；角色空间继续由角色模块单写，读取聚合时再投影为 Location。
   */
  public async createCharacterSubjects(
    lifeId: string,
    characterIds: readonly string[],
  ): Promise<void> {
    await this.database.insert(worldEntityDefinitions).values({
      definitionKey: CHARACTER_WORLD_ENTITY_DEFINITION.key,
      definitionVersion: CHARACTER_WORLD_ENTITY_DEFINITION.version,
      data: CHARACTER_WORLD_ENTITY_DEFINITION.data,
    }).onConflictDoNothing();

    const existingBindings = characterIds.length === 0 ? [] : await this.database
      .select().from(worldEntityCharacterBindings)
      .where(inArray(worldEntityCharacterBindings.characterId, [...characterIds]));
    const boundCharacters = new Set(existingBindings.map((binding) => binding.characterId));
    for (const characterId of characterIds) {
      if (boundCharacters.has(characterId)) continue;
      const entityId = randomUUID();
      await this.database.insert(worldEntities).values({
        id: entityId,
        lifeId,
        definitionKey: CHARACTER_WORLD_ENTITY_DEFINITION.key,
        definitionVersion: CHARACTER_WORLD_ENTITY_DEFINITION.version,
        instanceKey: `character_${characterId.replaceAll("-", "")}`,
        lifecycle: "active",
        revision: 0,
      });
      await this.database.insert(worldEntityCharacterBindings).values({ entityId, characterId });
    }
  }

  /**
   * 第一房间建档除角色主体外还建立初始小物件；运行中新增角色只调用 createCharacterSubjects，
   * 不能借生成角色的动作重复分配首房间物品。
   * 戒指在同一事务中切换到世界实体唯一位置，随后删除旧场景对象位置行。
   */
  public async createCharacterSubjectsAndSmallItems(
    lifeId: string,
    roomId: string,
    characterIds: readonly string[],
  ): Promise<void> {
    const definitions = [
      FIRST_ROOM_SMALL_RING_DEFINITION,
      FIRST_ROOM_WORN_JACKET_DEFINITION,
    ];
    for (const definition of definitions) {
      await this.database.insert(worldEntityDefinitions).values({
        definitionKey: definition.key,
        definitionVersion: definition.version,
        data: definition.data,
      }).onConflictDoNothing();
    }
    await this.createCharacterSubjects(lifeId, characterIds);

    let [ring] = await this.database.select().from(worldEntities).where(and(
      eq(worldEntities.lifeId, lifeId),
      eq(worldEntities.instanceKey, "small_ring"),
    )).limit(1);
    if (!ring) {
      [ring] = await this.database.insert(worldEntities).values({
        id: randomUUID(),
        lifeId,
        definitionKey: FIRST_ROOM_SMALL_RING_DEFINITION.key,
        definitionVersion: FIRST_ROOM_SMALL_RING_DEFINITION.version,
        instanceKey: "small_ring",
        lifecycle: "active",
        revision: 0,
      }).returning();
    }
    if (!ring) throw new Error("创建小戒指世界实体失败");

    const [existingLocation] = await this.database.select().from(worldEntityLocations)
      .where(eq(worldEntityLocations.entityId, ring.id)).limit(1);
    if (!existingLocation) {
      await this.database.insert(worldEntityLocations).values({
        entityId: ring.id,
        kind: "in_space",
        spaceId: roomId,
        parentEntityId: null,
        relation: null,
        slotKey: null,
        xMeters: 3.3,
        yMeters: 3.2,
        elevationMeters: 0,
        rotationDegrees: 0,
        relativeTransform: null,
        locationVersion: 0,
      });
    }

    const playerCharacterId = characterIds[0];
    if (!playerCharacterId) return;
    const [playerBinding] = await this.database.select().from(worldEntityCharacterBindings)
      .where(eq(worldEntityCharacterBindings.characterId, playerCharacterId)).limit(1);
    if (!playerBinding) throw new Error("创建角色衣物时缺少玩家角色主体绑定");
    let [jacket] = await this.database.select().from(worldEntities).where(and(
      eq(worldEntities.lifeId, lifeId),
      eq(worldEntities.instanceKey, "worn_jacket"),
    )).limit(1);
    if (!jacket) {
      [jacket] = await this.database.insert(worldEntities).values({
        id: randomUUID(),
        lifeId,
        definitionKey: FIRST_ROOM_WORN_JACKET_DEFINITION.key,
        definitionVersion: FIRST_ROOM_WORN_JACKET_DEFINITION.version,
        instanceKey: "worn_jacket",
        lifecycle: "active",
        revision: 0,
      }).returning();
    }
    if (!jacket) throw new Error("创建角色外套世界实体失败");
    const [jacketLocation] = await this.database.select().from(worldEntityLocations)
      .where(eq(worldEntityLocations.entityId, jacket.id)).limit(1);
    if (!jacketLocation) {
      await this.database.insert(worldEntityLocations).values({
        entityId: jacket.id,
        kind: "in_entity",
        spaceId: null,
        parentEntityId: playerBinding.entityId,
        relation: "equipped",
        slotKey: "torso",
        xMeters: null,
        yMeters: null,
        elevationMeters: null,
        rotationDegrees: null,
        relativeTransform: null,
        locationVersion: 0,
      });
    }
  }

  private async findActiveAggregates(
    lifeId: string,
    onlyEntityIds?: readonly string[],
  ): Promise<WorldEntityAggregate[]> {
    if (onlyEntityIds?.length === 0) return [];
    const entityRows = await this.database.select().from(worldEntities)
      .where(and(
        eq(worldEntities.lifeId, lifeId),
        eq(worldEntities.lifecycle, "active"),
        ...(onlyEntityIds ? [inArray(worldEntities.id, [...onlyEntityIds])] : []),
      ));
    if (entityRows.length === 0) return [];
    const entityIds = entityRows.map((row) => row.id);
    const referencedDefinitionKeys = new Set(entityRows.map((row) => `${row.definitionKey}:${row.definitionVersion}`));
    const definitionRows = await this.database.select().from(worldEntityDefinitions).where(inArray(
      worldEntityDefinitions.definitionKey,
      [...new Set(entityRows.map((row) => row.definitionKey))],
    ));
    const locationRows = await this.database.select().from(worldEntityLocations)
      .where(inArray(worldEntityLocations.entityId, entityIds));
    const componentRows = await this.database.select().from(worldEntityComponentStates)
      .where(inArray(worldEntityComponentStates.entityId, entityIds));
    const bindingRows = await this.database.select().from(worldEntityCharacterBindings)
      .where(inArray(worldEntityCharacterBindings.entityId, entityIds));
    const characterIds = bindingRows.map((binding) => binding.characterId);
    const characterRows = characterIds.length === 0 ? [] : await this.database
      .select({ id: simulationCharacters.id, lifeId: simulationCharacters.lifeId })
      .from(simulationCharacters).where(inArray(simulationCharacters.id, characterIds));
    const characterSpatialRows = characterIds.length === 0 ? [] : await this.database
      .select().from(simulationCharacterSpatialStates)
      .where(inArray(simulationCharacterSpatialStates.characterId, characterIds));
    const bindings = new Map<string, WorldEntityCharacterBinding>(bindingRows.map((row) => [
      row.entityId,
      WorldEntityCharacterBindingSchema.parse({
        entityId: row.entityId,
        characterId: row.characterId,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
      }),
    ]));
    const charactersById = new Map(characterRows.map((row) => [row.id, row]));
    const spatialByCharacterId = new Map(characterSpatialRows.map((row) => [row.characterId, row]));
    const definitions = new Map(definitionRows.filter((row) => referencedDefinitionKeys.has(
      `${row.definitionKey}:${row.definitionVersion}`,
    )).map((row) => [
      `${row.definitionKey}:${row.definitionVersion}`,
      WorldEntityDefinitionSchema.parse({ key: row.definitionKey, version: row.definitionVersion, data: row.data }),
    ]));
    const locations = new Map(locationRows.map((row) => [row.entityId, WorldEntityLocationSchema.parse(
      row.kind === "in_space" ? {
        entityId: row.entityId,
        kind: "in_space",
        spaceId: row.spaceId,
        parentEntityId: null,
        relation: null,
        slotKey: null,
        position: { xMeters: row.xMeters, yMeters: row.yMeters },
        elevationMeters: row.elevationMeters,
        rotationDegrees: row.rotationDegrees,
        relativeTransform: null,
        locationVersion: row.locationVersion,
        updatedAt: iso(row.updatedAt),
      } : {
        entityId: row.entityId,
        kind: "in_entity",
        spaceId: null,
        parentEntityId: row.parentEntityId,
        relation: row.relation,
        slotKey: row.slotKey,
        position: null,
        elevationMeters: null,
        rotationDegrees: null,
        relativeTransform: row.relativeTransform,
        locationVersion: row.locationVersion,
        updatedAt: iso(row.updatedAt),
      },
    )]));
    const components = new Map<string, WorldEntityComponentState[]>();
    for (const row of componentRows) {
      const values = components.get(row.entityId) ?? [];
      values.push(componentState(row));
      components.set(row.entityId, values);
    }
    const aggregates = entityRows.map((row) => {
      const definition = definitions.get(`${row.definitionKey}:${row.definitionVersion}`);
      if (!definition) throw new Error(`世界实体 ${row.id} 缺少定义`);
      const binding = bindings.get(row.id);
      let location = locations.get(row.id);
      if (binding) {
        if (definition.data.kind !== "character") throw new Error(`非角色实体 ${row.id} 错误绑定了角色`);
        const character = charactersById.get(binding.characterId);
        const spatial = spatialByCharacterId.get(binding.characterId);
        if (!character || character.lifeId !== lifeId || !spatial) {
          throw new Error(`角色主体 ${row.id} 缺少同人生角色空间真值`);
        }
        if (location) throw new Error(`角色主体 ${row.id} 不得持久化第二份 world_entity_locations 空间位置`);
        location = WorldEntityLocationSchema.parse({
          entityId: row.id,
          kind: "in_space",
          spaceId: spatial.roomId,
          parentEntityId: null,
          relation: null,
          slotKey: null,
          position: { xMeters: spatial.xMeters, yMeters: spatial.yMeters },
          elevationMeters: 0,
          rotationDegrees: spatial.facingDegrees,
          relativeTransform: null,
          locationVersion: 0,
          updatedAt: iso(spatial.updatedAt),
        });
      } else if (definition.data.kind === "character") {
        throw new Error(`角色主体 ${row.id} 缺少角色绑定`);
      }
      if (!location) throw new Error(`世界实体 ${row.id} 缺少唯一位置`);
      return WorldEntityAggregateSchema.parse({
        entity: WorldEntitySchema.parse({
          id: row.id,
          lifeId: row.lifeId,
          definitionKey: row.definitionKey,
          definitionVersion: row.definitionVersion,
          instanceKey: row.instanceKey,
          lifecycle: row.lifecycle,
          revision: row.revision,
          createdAt: iso(row.createdAt),
          updatedAt: iso(row.updatedAt),
        }),
        definition,
        location,
        componentStates: components.get(row.id) ?? [],
      });
    }).sort((first, second) => first.entity.instanceKey.localeCompare(second.entity.instanceKey));
    assertAcyclicWorldEntityLocations(aggregates.map((aggregate) => aggregate.location));
    return aggregates;
  }

  public async findByLifeId(lifeId: string): Promise<WorldEntityAggregate[]> {
    return this.findActiveAggregates(lifeId);
  }

  /** 只装载该房间的空间根、房内角色主体以及沿 Location 父链归属于它们的后代。 */
  private async findRoomAggregates(
    roomId: string,
  ): Promise<{ lifeId: string; aggregates: WorldEntityAggregate[] } | null> {
    const [room] = await this.database.select({ lifeId: simulationRooms.lifeId }).from(simulationRooms)
      .where(eq(simulationRooms.id, roomId)).limit(1);
    if (!room) return null;

    const rootLocations = await this.database.select({ entityId: worldEntityLocations.entityId })
      .from(worldEntityLocations)
      .where(and(eq(worldEntityLocations.kind, "in_space"), eq(worldEntityLocations.spaceId, roomId)));
    const characterSpatialRows = await this.database
      .select({ characterId: simulationCharacterSpatialStates.characterId })
      .from(simulationCharacterSpatialStates)
      .where(eq(simulationCharacterSpatialStates.roomId, roomId));
    const characterBindings = characterSpatialRows.length === 0 ? [] : await this.database
      .select({ entityId: worldEntityCharacterBindings.entityId })
      .from(worldEntityCharacterBindings)
      .where(inArray(
        worldEntityCharacterBindings.characterId,
        characterSpatialRows.map((row) => row.characterId),
      ));

    const selected = new Set([
      ...rootLocations.map((row) => row.entityId),
      ...characterBindings.map((row) => row.entityId),
    ]);
    let frontier = [...selected];
    while (frontier.length > 0) {
      const children = await this.database.select({ entityId: worldEntityLocations.entityId })
        .from(worldEntityLocations)
        .where(inArray(worldEntityLocations.parentEntityId, frontier));
      frontier = children.map((row) => row.entityId).filter((id) => !selected.has(id));
      for (const id of frontier) selected.add(id);
    }
    return { lifeId: room.lifeId, aggregates: await this.findActiveAggregates(room.lifeId, [...selected]) };
  }

  public async findRoomProjectedStates(roomId: string): Promise<SceneObjectRuntimeState[]> {
    const room = await this.findRoomAggregates(roomId);
    if (!room) return [];
    const aggregates = room.aggregates;
    const byId = new Map(aggregates.map((aggregate) => [aggregate.entity.id, aggregate]));
    const characterEntityIds = aggregates
      .filter((aggregate) => aggregate.definition.data.kind === "character")
      .map((aggregate) => aggregate.entity.id);
    const bindingRows = characterEntityIds.length === 0 ? [] : await this.database.select()
      .from(worldEntityCharacterBindings)
      .where(inArray(worldEntityCharacterBindings.entityId, characterEntityIds));
    const characterIdByEntityId = new Map(bindingRows.map((binding) => [binding.entityId, binding.characterId]));

    const rootOf = (aggregate: WorldEntityAggregate): WorldEntityAggregate => {
      const visited = new Set<string>();
      let current = aggregate;
      while (current.location.kind === "in_entity") {
        if (visited.has(current.entity.id)) throw new Error(`世界实体位置父链形成环：${aggregate.entity.id}`);
        visited.add(current.entity.id);
        const parent = byId.get(current.location.parentEntityId);
        if (!parent) throw new Error(`世界实体位置缺少父实体：${current.location.parentEntityId}`);
        current = parent;
      }
      return current;
    };

    const projected = aggregates.flatMap((aggregate): SceneObjectRuntimeState[] => {
      if (aggregate.definition.data.kind === "character") return [];
      const root = rootOf(aggregate);
      if (root.location.kind !== "in_space" || root.location.spaceId !== roomId) return [];
      const data = physicalDefinitionData(aggregate);
      const openState = stateOf(aggregate, "openable");
      const isOpen = openState ? OpenableComponentStateSchema.parse(openState.data).isOpen : false;
      const containerState = stateOf(aggregate, "container");
      const discoverabilityState = stateOf(aggregate, "discoverability");
      const mechanismState = stateOf(aggregate, "mechanism");
      const alarmState = stateOf(aggregate, "alarm");
      const revealed = discoverabilityState
        ? DiscoverabilityComponentStateSchema.parse(discoverabilityState.data).revealed
        : true;
      const state: Record<string, unknown> = {
        ...(openState ? { isOpen } : {}),
        ...(containerState ? { searched: ContainerComponentStateSchema.parse(containerState.data).searched } : {}),
        ...(discoverabilityState ? { revealed } : {}),
        ...(mechanismState ? { activated: MechanismComponentStateSchema.parse(mechanismState.data).activated } : {}),
        ...(alarmState ? AlarmComponentStateSchema.parse(alarmState.data) : {}),
      };
      let locationProjection: NonNullable<SceneObjectRuntimeState["locationProjection"]>;
      let position = root.location.position;
      if (aggregate.location.kind === "in_space") {
        locationProjection = { kind: "in_space" };
        position = aggregate.location.position;
      } else {
        const parent = byId.get(aggregate.location.parentEntityId);
        if (!parent) throw new Error(`世界实体 ${aggregate.entity.instanceKey} 缺少父实体`);
        if (parent.definition.data.kind === "character") {
          const characterId = characterIdByEntityId.get(parent.entity.id);
          if (!characterId) throw new Error(`角色主体 ${parent.entity.id} 缺少身份绑定`);
          const slot = parent.definition.data.components.characterSubject.slots
            .find((candidate) => candidate.key === aggregate.location.slotKey);
          if (!slot || slot.relation !== aggregate.location.relation) {
            throw new Error(`角色槽位与关系不匹配：${aggregate.location.slotKey ?? "null"}`);
          }
          position = parent.location.kind === "in_space" ? parent.location.position : position;
          locationProjection = {
            kind: "in_entity",
            parentCharacterId: characterId,
            relation: aggregate.location.relation as "contained" | "held" | "equipped",
            slotKey: aggregate.location.slotKey,
          };
        } else {
          locationProjection = {
            kind: "in_entity",
            parentObjectKey: parent.entity.instanceKey,
            relation: aggregate.location.relation,
            slotKey: aggregate.location.slotKey,
            ...(aggregate.location.relativeTransform ? {
              relativeOffset: {
                xMeters: aggregate.location.relativeTransform.xMeters,
                yMeters: aggregate.location.relativeTransform.yMeters,
              },
            } : {}),
          };
        }
      }
      const relation = aggregate.location.kind === "in_entity" ? aggregate.location.relation : null;
      const baseActionKeys = data.components.affordance?.actionKeys ?? [];
      const itemLocationActions = relation === "contained"
        ? ["take_out_item"]
        : relation === "equipped"
          ? ["unequip_item", "put_down", "stow_item"]
          : relation === "held"
            ? ["put_down", "equip_item", "stow_item"]
            : ["pick_up"];
      const structuralActions = baseActionKeys.filter((key) =>
        ["open_entity", "close_entity", "search_container", "move_object_to", "manipulate_mechanism"].includes(key));
      const dynamicOpenActions = structuralActions.filter((key) =>
        key !== "open_entity" && key !== "close_entity"
          ? true
          : isOpen ? key === "close_entity" : key === "open_entity");
      const supportedActionKeys = [...new Set([
        ...itemLocationActions.filter((key) => baseActionKeys.includes(key as never)),
        ...dynamicOpenActions,
      ])];
      return [SceneObjectRuntimeStateSchema.parse({
        roomId,
        objectKey: aggregate.entity.instanceKey,
        position,
        state,
        carrierCharacterId: null,
        intrinsicObservationExposure: revealed ? "exposed" : "concealed",
        observationExposure: "exposed",
        locationProjection,
        containerSlots: data.components.container?.slots ?? [],
        wearableSlotKeys: data.components.wearable?.characterSlotKeys ?? [],
        massKilograms: data.components.physical?.massKilograms ?? null,
        gripMode: data.components.physical?.gripMode ?? null,
        projectionVisibility: "visible",
        supportedActionKeys,
        stateVersion: aggregate.entity.revision,
        updatedAt: newestIso([
          aggregate.entity.updatedAt,
          aggregate.location.updatedAt,
          ...aggregate.componentStates.map((component) => component.updatedAt),
        ]),
      })];
    });
    return refreshRuntimeLocationProjection(projected);
  }

  public async saveProjectedStates(states: SceneObjectRuntimeState[]): Promise<void> {
    if (states.length === 0) return;
    const roomId = states[0]!.roomId;
    if (states.some((state) => state.roomId !== roomId)) throw new Error("一次实体保存只能属于同一房间");
    const room = await this.findRoomAggregates(roomId);
    if (!room) throw new Error("保存世界实体时没有找到所属房间");
    const aggregates = room.aggregates;
    const byKey = new Map(aggregates.map((aggregate) => [aggregate.entity.instanceKey, aggregate]));
    const characterEntityIds = aggregates.filter((aggregate) => aggregate.definition.data.kind === "character")
      .map((aggregate) => aggregate.entity.id);
    const bindingRows = characterEntityIds.length === 0 ? [] : await this.database.select()
      .from(worldEntityCharacterBindings)
      .where(inArray(worldEntityCharacterBindings.entityId, characterEntityIds));
    const characterBindingByCharacterId = new Map(bindingRows.map((binding) => [binding.characterId, binding]));
    const locationsByEntityId = new Map(aggregates.map((aggregate) => [aggregate.entity.id, aggregate.location]));
    const preflightLocations = new Map(locationsByEntityId);
    for (const state of states) {
      const aggregate = byKey.get(state.objectKey);
      if (!aggregate) throw new Error(`世界实体 ${state.objectKey} 不属于房间 ${roomId} 的活动实体图`);
      if (state.stateVersion < aggregate.entity.revision) {
        throw new Error(`世界实体 ${state.objectKey} 状态版本已过期：${state.stateVersion} < ${aggregate.entity.revision}`);
      }
      const projection = state.locationProjection;
      if (!projection) throw new Error(`世界实体 ${state.objectKey} 运行态缺少统一位置投影`);
      const current = preflightLocations.get(aggregate.entity.id)!;
      if (projection.kind === "in_space") {
        if (current.kind === "in_entity" && !physicalComponent(aggregate).movable) {
          throw new Error(`不可移动实体 ${state.objectKey} 不能离开父位置`);
        }
        preflightLocations.set(aggregate.entity.id, WorldEntityLocationSchema.parse({
          entityId: aggregate.entity.id, kind: "in_space", spaceId: state.roomId,
          parentEntityId: null, relation: null, slotKey: null, position: state.position,
          elevationMeters: 0, rotationDegrees: 0, relativeTransform: null,
          locationVersion: current.locationVersion + 1, updatedAt: state.updatedAt,
        }));
        continue;
      }
      let parentAggregate: WorldEntityAggregate | undefined;
      let parentEntityId: string;
      if ("parentCharacterId" in projection) {
        const binding = characterBindingByCharacterId.get(projection.parentCharacterId);
        parentAggregate = binding ? aggregates.find((candidate) => candidate.entity.id === binding.entityId) : undefined;
        if (!binding || !parentAggregate || parentAggregate.definition.data.kind !== "character") {
          throw new Error(`目标角色 ${projection.parentCharacterId} 不属于当前人生`);
        }
        const slot = parentAggregate.definition.data.components.characterSubject.slots
          .find((candidate) => candidate.key === projection.slotKey);
        if (!slot || slot.relation !== projection.relation) {
          throw new Error(`角色目标槽位与关系不匹配：${projection.slotKey ?? "null"}`);
        }
        if (projection.relation === "held") assertHeldSlotMatchesGrip(aggregate, projection.slotKey);
        if (projection.relation === "equipped") {
          const wearableSlots = physicalDefinitionData(aggregate).components.wearable?.characterSlotKeys ?? [];
          if (!projection.slotKey || !wearableSlots.includes(projection.slotKey)) {
            throw new Error(`物件 ${state.objectKey} 不能穿戴在槽位 ${projection.slotKey ?? "null"}`);
          }
        }
        parentEntityId = binding.entityId;
      } else {
        parentAggregate = byKey.get(projection.parentObjectKey);
        if (!parentAggregate || parentAggregate.definition.data.kind === "character") {
          throw new Error(`目标父物件 ${projection.parentObjectKey} 不属于当前人生`);
        }
        if (projection.relation !== "contained") {
          throw new Error(`物件父位置当前只接受 contained 关系：${projection.relation}`);
        }
        const slot = physicalDefinitionData(parentAggregate).components.container?.slots
          .find((candidate) => candidate.key === projection.slotKey);
        if (!slot) throw new Error(`目标父物件没有容器槽位：${projection.slotKey ?? "null"}`);
        parentEntityId = parentAggregate.entity.id;
      }
      if (parentEntityId === aggregate.entity.id) throw new Error("世界实体不能把自己作为父位置");
      preflightLocations.set(aggregate.entity.id, WorldEntityLocationSchema.parse({
        entityId: aggregate.entity.id, kind: "in_entity", spaceId: null,
        parentEntityId, relation: projection.relation, slotKey: projection.slotKey,
        position: null, elevationMeters: null, rotationDegrees: null,
        relativeTransform: "parentObjectKey" in projection && projection.relativeOffset
          ? { ...projection.relativeOffset, elevationMeters: 0, rotationDegrees: 0 }
          : null,
        locationVersion: current.locationVersion + 1, updatedAt: state.updatedAt,
      }));
    }
    assertAcyclicWorldEntityLocations([...preflightLocations.values()]);
    for (const parent of aggregates) {
      if (parent.definition.data.kind === "character") {
        const slotsByKey = new Map(parent.definition.data.components.characterSubject.slots
          .map((slot) => [slot.key, slot] as const));
        const children = [...preflightLocations.values()].filter((location) =>
          location.kind === "in_entity" && location.parentEntityId === parent.entity.id && location.slotKey !== null);
        for (let firstIndex = 0; firstIndex < children.length; firstIndex += 1) {
          const first = children[firstIndex]!;
          const firstSlot = slotsByKey.get(first.slotKey!);
          if (!firstSlot) continue;
          const firstResources = new Set(characterSubjectSlotResourceKeys(firstSlot));
          for (let secondIndex = firstIndex + 1; secondIndex < children.length; secondIndex += 1) {
            const second = children[secondIndex]!;
            if (first.slotKey === second.slotKey) continue;
            const secondSlot = slotsByKey.get(second.slotKey!);
            if (!secondSlot) continue;
            const conflict = characterSubjectSlotResourceKeys(secondSlot)
              .some((resourceKey) => firstResources.has(resourceKey));
            if (conflict) {
              throw new Error(`角色身体资源冲突：${first.slotKey} 与 ${second.slotKey}`);
            }
          }
        }
      }
      const capacities = parent.definition.data.kind === "character"
        ? parent.definition.data.components.characterSubject.slots.map((slot) => ({ key: slot.key, maxItems: slot.maxItems }))
        : (parent.definition.data.components.container?.slots ?? []).map((slot) => ({ key: slot.key, maxItems: slot.maxItems }));
      for (const capacity of capacities) {
        const children = [...preflightLocations.values()].filter((location) => location.kind === "in_entity"
          && location.parentEntityId === parent.entity.id && location.slotKey === capacity.key);
        if (children.length > capacity.maxItems) throw new Error(`目标槽位已满：${capacity.key}`);
        if (parent.definition.data.kind !== "character") {
          const containerSlot = parent.definition.data.components.container?.slots
            .find((slot) => slot.key === capacity.key);
          if (!containerSlot) throw new Error(`目标父物件没有容器槽位：${capacity.key}`);
          for (const childLocation of children) {
            const child = aggregates.find((candidate) => candidate.entity.id === childLocation.entityId);
            if (!child) throw new Error(`容器子物件 ${childLocation.entityId} 不属于当前活动实体图`);
            assertContainerSlotAccepts(child, containerSlot);
          }
        }
      }
    }
    for (const state of states) {
      const aggregate = byKey.get(state.objectKey);
      if (!aggregate) throw new Error(`世界实体 ${state.objectKey} 不属于房间 ${roomId} 的活动实体图`);
      const projection = state.locationProjection;
      if (!projection) throw new Error(`世界实体 ${state.objectKey} 运行态缺少统一位置投影`);
      const currentLocation = locationsByEntityId.get(aggregate.entity.id)!;
      if (projection.kind === "in_space") {
        if (currentLocation.kind === "in_entity" && !physicalComponent(aggregate).movable) {
          throw new Error(`不可移动实体 ${state.objectKey} 不能离开父位置`);
        }
        const changed = currentLocation.kind !== "in_space"
          || currentLocation.spaceId !== state.roomId
          || currentLocation.position.xMeters !== state.position.xMeters
          || currentLocation.position.yMeters !== state.position.yMeters;
        if (changed) {
          const nextLocation = WorldEntityLocationSchema.parse({
            entityId: aggregate.entity.id,
            kind: "in_space",
            spaceId: state.roomId,
            parentEntityId: null,
            relation: null,
            slotKey: null,
            position: state.position,
            elevationMeters: 0,
            rotationDegrees: 0,
            relativeTransform: null,
            locationVersion: currentLocation.locationVersion + 1,
            updatedAt: state.updatedAt,
          });
          const candidateLocations = [...locationsByEntityId.values()]
            .map((location) => location.entityId === aggregate.entity.id ? nextLocation : location);
          assertAcyclicWorldEntityLocations(candidateLocations);
          const updatedLocations = await this.database.update(worldEntityLocations).set({
            kind: "in_space", spaceId: state.roomId, parentEntityId: null, relation: null, slotKey: null,
            xMeters: state.position.xMeters, yMeters: state.position.yMeters,
            elevationMeters: 0, rotationDegrees: 0, relativeTransform: null,
            locationVersion: sql`${worldEntityLocations.locationVersion} + 1`, updatedAt: state.updatedAt,
          }).where(and(
            eq(worldEntityLocations.entityId, aggregate.entity.id),
            eq(worldEntityLocations.locationVersion, currentLocation.locationVersion),
          )).returning({ entityId: worldEntityLocations.entityId });
          if (updatedLocations.length !== 1) {
            throw new Error(`世界实体 ${state.objectKey} 位置已被并发修改`);
          }
          locationsByEntityId.set(aggregate.entity.id, nextLocation);
        }
      } else {
        let parentAggregate: WorldEntityAggregate;
        let parentEntityId: string;
        let maximumItems: number;
        if ("parentCharacterId" in projection) {
          const binding = characterBindingByCharacterId.get(projection.parentCharacterId);
          parentAggregate = binding ? aggregates.find((candidate) => candidate.entity.id === binding.entityId)! : undefined!;
          if (!binding || !parentAggregate || parentAggregate.definition.data.kind !== "character") {
            throw new Error(`目标角色 ${projection.parentCharacterId} 不属于当前人生`);
          }
          const slot = parentAggregate.definition.data.components.characterSubject.slots
            .find((candidate) => candidate.key === projection.slotKey);
          if (!slot || slot.relation !== projection.relation) {
            throw new Error(`角色目标槽位与关系不匹配：${projection.slotKey ?? "null"}`);
          }
          if (projection.relation === "held") assertHeldSlotMatchesGrip(aggregate, projection.slotKey);
          if (projection.relation === "equipped") {
            const wearableSlots = physicalDefinitionData(aggregate).components.wearable?.characterSlotKeys ?? [];
            if (!projection.slotKey || !wearableSlots.includes(projection.slotKey)) {
              throw new Error(`物件 ${state.objectKey} 不能穿戴在槽位 ${projection.slotKey ?? "null"}`);
            }
          }
          parentEntityId = binding.entityId;
          maximumItems = slot.maxItems;
        } else {
          parentAggregate = byKey.get(projection.parentObjectKey)!;
          if (!parentAggregate || parentAggregate.definition.data.kind === "character") {
            throw new Error(`目标父物件 ${projection.parentObjectKey} 不属于当前人生`);
          }
          if (projection.relation !== "contained") {
            throw new Error(`物件父位置当前只接受 contained 关系：${projection.relation}`);
          }
          const slot = physicalDefinitionData(parentAggregate).components.container?.slots
            .find((candidate) => candidate.key === projection.slotKey);
          if (!slot) throw new Error(`目标父物件没有容器槽位：${projection.slotKey ?? "null"}`);
          assertContainerSlotAccepts(aggregate, slot);
          parentEntityId = parentAggregate.entity.id;
          maximumItems = slot.maxItems;
        }
        if (parentEntityId === aggregate.entity.id) throw new Error("世界实体不能把自己作为父位置");
        const occupied = [...locationsByEntityId.values()].filter((location) =>
          location.entityId !== aggregate.entity.id
          && location.kind === "in_entity"
          && location.parentEntityId === parentEntityId
          && location.slotKey === projection.slotKey).length;
        if (occupied >= maximumItems) throw new Error(`目标槽位已满：${projection.slotKey ?? "null"}`);
        const changed = currentLocation.kind !== "in_entity"
          || currentLocation.parentEntityId !== parentEntityId
          || currentLocation.relation !== projection.relation
          || currentLocation.slotKey !== projection.slotKey;
        if (changed) {
          const relativeTransform = "parentObjectKey" in projection && projection.relativeOffset
            ? { ...projection.relativeOffset, elevationMeters: 0, rotationDegrees: 0 }
            : null;
          const nextLocation = WorldEntityLocationSchema.parse({
            entityId: aggregate.entity.id,
            kind: "in_entity",
            spaceId: null,
            parentEntityId,
            relation: projection.relation,
            slotKey: projection.slotKey,
            position: null,
            elevationMeters: null,
            rotationDegrees: null,
            relativeTransform,
            locationVersion: currentLocation.locationVersion + 1,
            updatedAt: state.updatedAt,
          });
          const candidateLocations = [...locationsByEntityId.values()]
            .map((location) => location.entityId === aggregate.entity.id ? nextLocation : location);
          assertAcyclicWorldEntityLocations(candidateLocations);
          const updatedLocations = await this.database.update(worldEntityLocations).set({
            kind: "in_entity", spaceId: null, parentEntityId, relation: projection.relation,
            slotKey: projection.slotKey, xMeters: null, yMeters: null,
            elevationMeters: null, rotationDegrees: null, relativeTransform,
            locationVersion: sql`${worldEntityLocations.locationVersion} + 1`, updatedAt: state.updatedAt,
          }).where(and(
            eq(worldEntityLocations.entityId, aggregate.entity.id),
            eq(worldEntityLocations.locationVersion, currentLocation.locationVersion),
          )).returning({ entityId: worldEntityLocations.entityId });
          if (updatedLocations.length !== 1) {
            throw new Error(`世界实体 ${state.objectKey} 位置已被并发修改`);
          }
          locationsByEntityId.set(aggregate.entity.id, nextLocation);
        }
      }
      const componentValues: Array<{
        componentKey: "openable" | "container" | "discoverability" | "mechanism" | "alarm";
        data: Record<string, unknown>;
      }> = [];
      if (stateOf(aggregate, "openable")) componentValues.push({
        componentKey: "openable",
        data: OpenableComponentStateSchema.parse({ isOpen: state.state.isOpen }),
      });
      if (stateOf(aggregate, "container")) componentValues.push({
        componentKey: "container",
        data: ContainerComponentStateSchema.parse({ searched: state.state.searched }),
      });
      if (stateOf(aggregate, "discoverability")) componentValues.push({
        componentKey: "discoverability",
        data: DiscoverabilityComponentStateSchema.parse({ revealed: state.state.revealed }),
      });
      if (stateOf(aggregate, "mechanism")) componentValues.push({
        componentKey: "mechanism",
        data: MechanismComponentStateSchema.parse({ activated: state.state.activated }),
      });
      if (stateOf(aggregate, "alarm")) componentValues.push({
        componentKey: "alarm",
        data: AlarmComponentStateSchema.parse({
          active: state.state.active,
          activeUntilWorldTime: state.state.activeUntilWorldTime ?? null,
        }),
      });
      for (const value of componentValues) {
        const current = stateOf(aggregate, value.componentKey);
        if (!current) throw new Error(`世界实体 ${state.objectKey} 缺少 ${value.componentKey} 组件状态`);
        if (JSON.stringify(current.data) === JSON.stringify(value.data)) continue;
        const updatedComponents = await this.database.update(worldEntityComponentStates).set({
          data: value.data,
          componentRevision: sql`${worldEntityComponentStates.componentRevision} + 1`,
          updatedAt: state.updatedAt,
        }).where(and(
          eq(worldEntityComponentStates.entityId, aggregate.entity.id),
          eq(worldEntityComponentStates.componentKey, value.componentKey),
          eq(worldEntityComponentStates.componentRevision, current.componentRevision),
        )).returning({ entityId: worldEntityComponentStates.entityId });
        if (updatedComponents.length !== 1) {
          throw new Error(`世界实体 ${state.objectKey} 的 ${value.componentKey} 状态已被并发修改`);
        }
      }
      const updatedEntities = await this.database.update(worldEntities).set({
        revision: state.stateVersion,
        updatedAt: state.updatedAt,
      }).where(and(
        eq(worldEntities.id, aggregate.entity.id),
        eq(worldEntities.revision, aggregate.entity.revision),
      )).returning({ id: worldEntities.id });
      if (updatedEntities.length !== 1) throw new Error(`世界实体 ${state.objectKey} 已被并发修改`);
    }
  }
}
