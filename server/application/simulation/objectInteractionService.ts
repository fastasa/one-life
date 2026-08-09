import { randomUUID } from "node:crypto";

import {
  FaceToRequestSchema,
  ObjectActionResponseSchema,
  StartObjectMovementRequestSchema,
  StartObjectActionRequestSchema,
  type FaceToRequest,
  type StartObjectMovementRequest,
  type StartObjectActionRequest,
} from "../../../shared/contracts/interaction";
import { MovementPathSchema, type RunningAction } from "../../../shared/contracts/simulation";
import type { DevelopmentCharacterSnapshot } from "../../../shared/contracts/character";
import type { RoomScene, SceneObject, SceneObjectRuntimeState } from "../../../shared/contracts/scene";
import {
  characterSubjectSlotResourceKeys,
  type CharacterSubjectSlotDefinition,
} from "../../../shared/contracts/worldEntity";
import type { AppDatabase } from "../../infrastructure/db/client";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../modules/simulation/characters/repositories/characterStateRepository";
import { SkillFacetMaterializer } from "../../modules/simulation/characters/generation/skillFacetMaterializer";
import {
  carryingLoadForActor,
  draggingLoadFactor,
  maximumDraggableMassKilograms,
} from "../../modules/simulation/actions/carryingRules";
import {
  findLowestTimePath,
  navigationFootprintIsClear,
  PathfindingError,
} from "../../modules/simulation/navigation/pathfinding";
import { SimulationRuntimeCoordinator, SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";
import { projectNavigation } from "../../modules/simulation/world/navigationProjection";
import { applyRuntimeObjectStates } from "../../modules/simulation/world/runtimeScene";
import { RoomRepository } from "../../modules/simulation/world/repositories/roomRepository";
import { RoomSceneRepository } from "../../modules/simulation/world/repositories/roomSceneRepository";
import { WorldEntityRepository } from "../../modules/simulation/entities/repositories/worldEntityRepository";

const EFFORT_FACTORS = { minimal: 0.4, normal: 0.6, focused: 0.8, maximum: 1 } as const;

const colliderRadius = (object: SceneObject) => object.collider.shape === "circle"
  ? object.collider.radiusMeters
  : object.collider.shape === "rectangle"
    ? Math.hypot(object.collider.widthMeters, object.collider.heightMeters) / 2
    : Math.max(...object.collider.points.map((point) => Math.hypot(point.xMeters, point.yMeters)));

const capability = (character: DevelopmentCharacterSnapshot, key: string) =>
  character.bodyCapabilities.find((item) => item.key === key)?.factor ?? 0;

const characterLocation = (state: SceneObjectRuntimeState) => {
  const projection = state.locationProjection;
  return projection?.kind === "in_entity" && "parentCharacterId" in projection
    ? projection
    : null;
};

const objectParentLocation = (state: SceneObjectRuntimeState) => {
  const projection = state.locationProjection;
  return projection?.kind === "in_entity" && "parentObjectKey" in projection
    ? projection
    : null;
};

const containerIsOpen = (state: SceneObjectRuntimeState) =>
  state.state.isOpen === true;

const containerRequiresOpening = (state: SceneObjectRuntimeState) =>
  state.supportedActionKeys.includes("open_entity")
  || state.supportedActionKeys.includes("close_entity")
  || "isOpen" in state.state;

const objectHasAncestor = (
  states: readonly SceneObjectRuntimeState[],
  objectKey: string,
  ancestorObjectKey: string,
) => {
  const byKey = new Map(states.map((state) => [state.objectKey, state]));
  const visited = new Set<string>();
  let current = byKey.get(objectKey);
  while (current) {
    if (visited.has(current.objectKey)) throw new SimulationRuntimeError("conflict", "物件位置父链已经形成环");
    visited.add(current.objectKey);
    const parent = objectParentLocation(current);
    if (!parent) return false;
    if (parent.parentObjectKey === ancestorObjectKey) return true;
    current = byKey.get(parent.parentObjectKey);
  }
  return false;
};

const slotResourceKeys = (slots: readonly CharacterSubjectSlotDefinition[], slotKey: string): readonly string[] => {
  const slot = slots.find((candidate) => candidate.key === slotKey);
  return slot ? characterSubjectSlotResourceKeys(slot) : [slotKey];
};

const slotOccupied = (
  states: readonly SceneObjectRuntimeState[],
  slots: readonly CharacterSubjectSlotDefinition[],
  characterId: string,
  slotKey: string,
) => {
  const desiredResources = new Set(slotResourceKeys(slots, slotKey));
  return states.some((state) => {
    const location = characterLocation(state);
    return location?.parentCharacterId === characterId
      && location.slotKey !== null
      && slotResourceKeys(slots, location.slotKey).some((resourceKey) => desiredResources.has(resourceKey));
  });
};

const resolveFreeHandSlot = (
  states: readonly SceneObjectRuntimeState[],
  slots: readonly CharacterSubjectSlotDefinition[],
  characterId: string,
  requested?: string,
) => {
  if (requested) {
    if (!["left_hand", "right_hand"].includes(requested)) {
      throw new SimulationRuntimeError("conflict", "目标手部槽位无效");
    }
    if (slotOccupied(states, slots, characterId, requested)) throw new SimulationRuntimeError("conflict", "目标手已经被占用");
    return requested;
  }
  for (const slot of ["right_hand", "left_hand"]) {
    if (!slotOccupied(states, slots, characterId, slot)) return slot;
  }
  throw new SimulationRuntimeError("conflict", "角色双手都已被占用");
};

const resolveGripSlot = (
  states: readonly SceneObjectRuntimeState[],
  slots: readonly CharacterSubjectSlotDefinition[],
  characterId: string,
  gripMode: SceneObjectRuntimeState["gripMode"],
  requested?: string,
) => {
  if (gripMode === null || gripMode === "not_movable") {
    throw new SimulationRuntimeError("conflict", "物件缺少可用的正式抓握方式");
  }
  if (gripMode === "one_hand") return resolveFreeHandSlot(states, slots, characterId, requested);
  if (requested && requested !== "both_hands") {
    throw new SimulationRuntimeError("conflict", "双手物件必须使用双手槽位");
  }
  if (slotOccupied(states, slots, characterId, "both_hands")) {
    throw new SimulationRuntimeError("conflict", "双手抓握需要左右手同时空闲");
  }
  return "both_hands";
};

type Context = {
  character: DevelopmentCharacterSnapshot;
  scene: RoomScene;
  room: Awaited<ReturnType<RoomRepository["findFirstInLife"]>> & {};
  objectStates: SceneObjectRuntimeState[];
  runtime: Awaited<ReturnType<SimulationRuntimeCoordinator["getSnapshot"]>>;
  characterSubjectSlots: CharacterSubjectSlotDefinition[];
};

export class ObjectInteractionService {
  public constructor(
    private readonly database: AppDatabase,
    private readonly runtimeCoordinator: SimulationRuntimeCoordinator,
  ) {}

  private async context(lifeId: string, actorId: string): Promise<Context> {
    const identity = await new CharacterRepository(this.database).findByIdInLife(actorId, lifeId);
    if (!identity) throw new SimulationRuntimeError("not_found", "行动角色不属于这个人生");
    const state = (await new CharacterStateRepository(this.database).findByCharacterIds([actorId])).get(actorId);
    if (!state) throw new SimulationRuntimeError("not_found", "行动角色缺少正式状态");
    const runtime = await this.runtimeCoordinator.getActiveSnapshot(lifeId);
    const characterSubjectSlots = await new WorldEntityRepository(this.database).findCharacterSubjectSlots(actorId);
    if (characterSubjectSlots.length === 0) {
      throw new SimulationRuntimeError("conflict", "行动角色缺少世界实体槽位定义");
    }
    const runtimeSpatial = runtime.spatialStates.find((item) => item.characterId === actorId);
    if (runtimeSpatial) state.spatial = runtimeSpatial;
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    const storedScene = room ? await new RoomSceneRepository(this.database).findByRoomId(room.id) : null;
    if (!room || !storedScene || state.spatial.roomId !== room.id) {
      throw new SimulationRuntimeError("not_found", "行动角色当前房间不存在");
    }
    // 自己的口袋/背包内容即使不参与世界绘制，仍必须能通过正式库存动作取出。
    const scene = applyRuntimeObjectStates(storedScene, runtime.objectStates, { includeProjectionHidden: true });
    return { character: { identity, ...state }, scene, room, objectStates: runtime.objectStates, runtime, characterSubjectSlots };
  }

  private objectOf(context: Context, objectKey: string) {
    const object = context.scene.objects.find((item) => item.key === objectKey);
    const objectState = context.objectStates.find((item) => item.roomId === context.room.id && item.objectKey === objectKey);
    if (!object || !objectState) throw new SimulationRuntimeError("not_found", "没有找到这个房间物件");
    return { object, objectState };
  }

  private ensureConscious(character: DevelopmentCharacterSnapshot) {
    if (capability(character, "consciousness") < 0.2) {
      throw new SimulationRuntimeError("conflict", "角色当前没有足够意识执行物件行动");
    }
  }

  private ensureReach(character: DevelopmentCharacterSnapshot, object: SceneObject) {
    const distance = Math.hypot(
      character.spatial.xMeters - object.position.xMeters,
      character.spatial.yMeters - object.position.yMeters,
    );
    const maximum = character.spatial.occupancyRadiusMeters + colliderRadius(object) + 0.65;
    if (distance > maximum) {
      throw new SimulationRuntimeError("conflict", "角色距离物件太远，必须先走到可触及范围", { distanceMeters: distance, maximumMeters: maximum });
    }
  }

  private async skillLevel(lifeId: string, context: Context, skillKey: string): Promise<number> {
    const existing = context.character.skills.find((skill) => skill.skillKey === skillKey);
    if (existing) return existing.level;
    if (context.character.identity.creationMode !== "random_generated") {
      throw new SimulationRuntimeError("conflict", `角色缺少 ${skillKey} 技能记录`);
    }
    const materialized = await new SkillFacetMaterializer(this.database).materialize({
      lifeId,
      characterId: context.character.identity.id,
      skillKey,
      worldTime: context.runtime.clock.worldTime,
      materializedBy: "simulation",
    });
    context.character.skills.push(materialized.skill);
    return materialized.skill.level;
  }

  private resolvePutDownTarget(context: Context, actorId: string, object: SceneObject, requested?: { xMeters: number; yMeters: number }) {
    const objectRadius = colliderRadius(object);
    const minimum = context.character.spatial.occupancyRadiusMeters + objectRadius + 0.05;
    const projection = projectNavigation(context.room, context.scene);
    const otherCharacters = context.runtime.spatialStates
      .filter((state) => state.characterId !== actorId && state.roomId === context.room.id)
      .map((state) => ({ xMeters: state.xMeters, yMeters: state.yMeters, radiusMeters: state.occupancyRadiusMeters }));
    const isLegal = (target: { xMeters: number; yMeters: number }) => {
      const distance = Math.hypot(
        target.xMeters - context.character.spatial.xMeters,
        target.yMeters - context.character.spatial.yMeters,
      );
      return distance >= minimum
        && distance <= 1.3
        && navigationFootprintIsClear({ projection, center: target, radiusMeters: objectRadius, dynamicObstacles: otherCharacters });
    };
    if (requested) {
      if (!isLegal(requested)) {
        throw new SimulationRuntimeError("conflict", "放置点必须位于可触及范围内，并且有足够净空", {
          minimumMeters: minimum,
          maximumMeters: 1.3,
        });
      }
      return requested;
    }
    const facingRadians = context.character.spatial.facingDegrees * Math.PI / 180;
    const firstDistance = Math.ceil(minimum * 10) / 10;
    for (let distance = firstDistance; distance <= 1.300_001; distance += 0.1) {
      for (let index = 0; index < 16; index += 1) {
        const angle = facingRadians + (index * Math.PI * 2) / 16;
        const candidate = {
          xMeters: context.character.spatial.xMeters + Math.cos(angle) * distance,
          yMeters: context.character.spatial.yMeters + Math.sin(angle) * distance,
        };
        if (isLegal(candidate)) return candidate;
      }
    }
    throw new SimulationRuntimeError("conflict", "角色附近没有可安全放下物件的位置");
  }

  public async faceTo(lifeId: string, request: FaceToRequest): Promise<RunningAction> {
    const input = FaceToRequestSchema.parse(request);
    const previous = await this.runtimeCoordinator.findActionByIdempotencyKey(lifeId, input.idempotencyKey);
    if (previous) return previous;
    const context = await this.context(lifeId, input.actorId);
    this.ensureConscious(context.character);
    let position: { xMeters: number; yMeters: number };
    let targetRef: Record<string, unknown>;
    if (input.target.kind === "scene_object") {
      const { object } = this.objectOf(context, input.target.key);
      position = object.position;
      targetRef = { targetKind: "scene_object", targetObjectKey: object.key };
    } else {
      const targetCharacterId = input.target.characterId;
      if (targetCharacterId === input.actorId) throw new SimulationRuntimeError("conflict", "不能把自己作为转向目标");
      const target = context.runtime.spatialStates.find((item) => item.characterId === targetCharacterId);
      if (!target) throw new SimulationRuntimeError("not_found", "没有找到转向目标人物");
      position = { xMeters: target.xMeters, yMeters: target.yMeters };
      targetRef = { targetKind: "character", targetCharacterId: target.characterId };
    }
    return this.runtimeCoordinator.startFaceTo({
      lifeId, actorId: input.actorId, idempotencyKey: input.idempotencyKey,
      targetPosition: position, targetRef,
    });
  }

  public async startObjectAction(lifeId: string, request: StartObjectActionRequest) {
    const input = StartObjectActionRequestSchema.parse(request);
    const context = await this.context(lifeId, input.actorId);
    const { object, objectState } = this.objectOf(context, input.objectKey);
    const previous = await this.runtimeCoordinator.findActionByIdempotencyKey(lifeId, input.idempotencyKey);
    if (previous) return ObjectActionResponseSchema.parse({ action: previous, objectState });
    this.ensureConscious(context.character);
    if (!object.supportedActionKeys.includes(input.actionKey)) {
      throw new SimulationRuntimeError("conflict", "物件没有登记这个动作");
    }
    let durationWorldSeconds: number;
    let occupiedChannels: RunningAction["occupiedChannels"];
    let targetSlotKey: string | undefined;

    if (input.actionKey === "pick_up") {
      if (!object.movable) throw new SimulationRuntimeError("conflict", "这个物件不可拿起");
      if (objectState.carrierCharacterId) throw new SimulationRuntimeError("conflict", "这个物件已经被拿着");
      this.ensureReach(context.character, object);
      const twoHanded = objectState.gripMode === "two_hands";
      const grip = twoHanded
        ? capability(context.character, "bimanual_control")
        : Math.max(capability(context.character, "left_grip"), capability(context.character, "right_grip"));
      if (grip < 0.5) throw new SimulationRuntimeError("conflict", "角色抓握功能不足，无法拿起物件");
      const liftingLevel = await this.skillLevel(lifeId, context, "lifting");
      const load = carryingLoadForActor(context.objectStates, input.actorId, liftingLevel);
      if (load.missingPhysicalObjectKeys.length > 0 || objectState.massKilograms === null || objectState.gripMode === null) {
        throw new SimulationRuntimeError("conflict", "随身物品缺少正式质量或抓握资料");
      }
      if (load.totalMassKilograms + objectState.massKilograms > load.capacityKilograms + 1e-9) {
        throw new SimulationRuntimeError("conflict", "这个物件会让角色超过负重上限，不能收入身上", {
          carriedMassKilograms: load.totalMassKilograms,
          objectMassKilograms: objectState.massKilograms,
          carryingCapacityKilograms: load.capacityKilograms,
        });
      }
      targetSlotKey = resolveGripSlot(context.objectStates, context.characterSubjectSlots, input.actorId, objectState.gripMode, input.targetSlotKey);
      durationWorldSeconds = (twoHanded ? 1.5 : 0.8) / Math.max(grip, 0.25);
      occupiedChannels = { hands: 1, attention: 0.4 };
    } else if (input.actionKey === "put_down") {
      if (characterLocation(objectState)?.parentCharacterId !== input.actorId) {
        throw new SimulationRuntimeError("conflict", "这个物件不在角色身上");
      }
      const target = this.resolvePutDownTarget(context, input.actorId, object, input.targetPosition);
      input.targetPosition = target;
      durationWorldSeconds = 0.8;
      occupiedChannels = { hands: 1, attention: 0.35 };
    } else if (input.actionKey === "search_container") {
      this.ensureReach(context.character, object);
      if (containerRequiresOpening(objectState) && !containerIsOpen(objectState)) {
        throw new SimulationRuntimeError("conflict", "必须先打开容器才能搜索内部");
      }
      if (capability(context.character, "left_grip") < 0.2 && capability(context.character, "right_grip") < 0.2) {
        throw new SimulationRuntimeError("conflict", "角色无法操作柜体");
      }
      const level = await this.skillLevel(lifeId, context, "searching");
      // 这里模拟的是角色翻看一个小抽屉，不是程序查询耗时；首房间保持短而可感知。
      durationWorldSeconds = 2 / (1 + level / 20);
      occupiedChannels = { hands: 0.5, attention: 0.8 };
    } else if (input.actionKey === "open_entity" || input.actionKey === "close_entity") {
      if (!("isOpen" in object.state)) {
        throw new SimulationRuntimeError("conflict", "目标没有登记可开合部位");
      }
      if (objectState.carrierCharacterId && objectState.carrierCharacterId !== input.actorId) {
        throw new SimulationRuntimeError("conflict", "目标正由其他角色携带");
      }
      if (objectState.carrierCharacterId !== input.actorId) this.ensureReach(context.character, object);
      if (capability(context.character, "left_grip") < 0.2 && capability(context.character, "right_grip") < 0.2) {
        throw new SimulationRuntimeError("conflict", "角色当前无法操作这个物件");
      }
      const currentlyOpen = object.state.isOpen === true;
      if (input.actionKey === "open_entity" && currentlyOpen) {
        throw new SimulationRuntimeError("conflict", "目标已经处于打开状态");
      }
      if (input.actionKey === "close_entity" && !currentlyOpen) {
        throw new SimulationRuntimeError("conflict", "目标已经处于关闭状态");
      }
      durationWorldSeconds = 0.4;
      occupiedChannels = { hands: 0.5, attention: 0.35 };
    } else if (input.actionKey === "equip_item") {
      const location = characterLocation(objectState);
      if (location?.parentCharacterId !== input.actorId || location.relation !== "held") {
        throw new SimulationRuntimeError("conflict", "必须先把物件拿在手里才能穿戴");
      }
      targetSlotKey = input.targetSlotKey ?? objectState.wearableSlotKeys[0];
      if (!targetSlotKey || !objectState.wearableSlotKeys.includes(targetSlotKey)) {
        throw new SimulationRuntimeError("conflict", "这件物品没有登记目标穿戴槽");
      }
      if (slotOccupied(context.objectStates, context.characterSubjectSlots, input.actorId, targetSlotKey)) {
        throw new SimulationRuntimeError("conflict", "目标穿戴槽已经被占用");
      }
      durationWorldSeconds = 0.4;
      occupiedChannels = { hands: 0.5, attention: 0.35 };
    } else if (input.actionKey === "unequip_item") {
      const location = characterLocation(objectState);
      if (location?.parentCharacterId !== input.actorId || location.relation !== "equipped") {
        throw new SimulationRuntimeError("conflict", "角色没有穿戴这件物品");
      }
      targetSlotKey = resolveGripSlot(context.objectStates, context.characterSubjectSlots, input.actorId, objectState.gripMode, input.targetSlotKey);
      durationWorldSeconds = 0.4;
      occupiedChannels = { hands: 0.5, attention: 0.35 };
    } else if (input.actionKey === "stow_item") {
      const location = characterLocation(objectState);
      if (location?.parentCharacterId !== input.actorId || !["held", "equipped"].includes(location.relation)) {
        throw new SimulationRuntimeError("conflict", "物件必须在角色手上或已穿戴，才能收进容器");
      }
      if (input.targetContainerObjectKey) {
        if (input.targetContainerObjectKey === input.objectKey) {
          throw new SimulationRuntimeError("conflict", "物件不能装进自己");
        }
        if (objectHasAncestor(context.objectStates, input.targetContainerObjectKey, input.objectKey)) {
          throw new SimulationRuntimeError("conflict", "不能把容器装进自己的后代物件");
        }
        const { object: containerObject, objectState: containerState } = this.objectOf(context, input.targetContainerObjectKey);
        if (containerState.containerSlots.length === 0) throw new SimulationRuntimeError("conflict", "目标物件不是容器");
        if (containerState.carrierCharacterId && containerState.carrierCharacterId !== input.actorId) {
          throw new SimulationRuntimeError("conflict", "目标容器正由其他角色携带");
        }
        if (containerState.carrierCharacterId !== input.actorId) this.ensureReach(context.character, containerObject);
        if (containerRequiresOpening(containerState) && !containerIsOpen(containerState)) {
          throw new SimulationRuntimeError("conflict", "必须先打开目标容器");
        }
        const slot = input.targetSlotKey
          ? containerState.containerSlots.find((candidate) => candidate.key === input.targetSlotKey)
          : containerState.containerSlots[0];
        if (!slot) throw new SimulationRuntimeError("conflict", "目标容器没有这个槽位");
        if (slot.maximumItemMassKilograms === undefined || slot.maximumItemLongestEdgeMeters === undefined) {
          throw new SimulationRuntimeError("conflict", "目标容器槽位尚未登记单件容量边界");
        }
        if (objectState.massKilograms === null) {
          throw new SimulationRuntimeError("conflict", "物件没有质量资料，无法判断是否能收进目标容器");
        }
        const longestEdgeMeters = Math.max(
          object.visualBounds.lengthMeters,
          object.visualBounds.widthMeters,
          object.visualBounds.heightMeters,
        );
        if (objectState.massKilograms > slot.maximumItemMassKilograms
          || longestEdgeMeters > slot.maximumItemLongestEdgeMeters) {
          throw new SimulationRuntimeError("conflict", "物件超出目标容器槽位的单件容量");
        }
        targetSlotKey = slot.key;
        const occupiedCount = context.objectStates.filter((candidate) => {
          const candidateLocation = objectParentLocation(candidate);
          return candidateLocation?.parentObjectKey === input.targetContainerObjectKey
            && candidateLocation?.slotKey === targetSlotKey;
        }).length;
        if (occupiedCount >= slot.maxItems) throw new SimulationRuntimeError("conflict", "目标容器槽位已经装满");
      } else {
        throw new SimulationRuntimeError("conflict", "必须选择一件登记了容器槽的衣物、背包或普通容器");
      }
      durationWorldSeconds = 0.5;
      occupiedChannels = { hands: 0.5, attention: 0.3 };
    } else if (input.actionKey === "take_out_item") {
      const location = characterLocation(objectState);
      const objectParent = objectParentLocation(objectState);
      const containedByActor = location?.parentCharacterId === input.actorId && location.relation === "contained";
      if (!containedByActor && objectParent?.relation !== "contained") {
        throw new SimulationRuntimeError("conflict", "物件不在角色可取出的随身容器里");
      }
      if (objectParent) {
        const { object: containerObject, objectState: containerState } = this.objectOf(context, objectParent.parentObjectKey);
        if (containerState.carrierCharacterId && containerState.carrierCharacterId !== input.actorId) {
          throw new SimulationRuntimeError("conflict", "目标容器正由其他角色携带");
        }
        if (containerState.carrierCharacterId !== input.actorId) this.ensureReach(context.character, containerObject);
        if (containerRequiresOpening(containerState) && !containerIsOpen(containerState)) {
          throw new SimulationRuntimeError("conflict", "必须先打开目标容器");
        }
      }
      targetSlotKey = resolveGripSlot(context.objectStates, context.characterSubjectSlots, input.actorId, objectState.gripMode, input.targetSlotKey);
      durationWorldSeconds = 0.5;
      occupiedChannels = { hands: 0.5, attention: 0.3 };
    } else {
      this.ensureReach(context.character, object);
      if (capability(context.character, "bimanual_control") < 0.4) {
        throw new SimulationRuntimeError("conflict", "角色双手控制不足，无法操作机构");
      }
      const level = await this.skillLevel(lifeId, context, "fine_handling");
      durationWorldSeconds = 4 / (0.5 + level / 20);
      occupiedChannels = { hands: 1, attention: 0.7 };
    }

    const action = await this.runtimeCoordinator.startObjectAction({
      lifeId,
      actorId: input.actorId,
      idempotencyKey: input.idempotencyKey,
      actionKey: input.actionKey,
      occupiedChannels,
      durationWorldSeconds,
      actionInput: {
        objectKey: object.key,
        ...(input.targetPosition ? { targetPosition: input.targetPosition } : {}),
        ...(targetSlotKey ? { targetSlotKey } : {}),
        ...(input.targetContainerObjectKey ? { targetContainerObjectKey: input.targetContainerObjectKey } : {}),
      },
    });
    return ObjectActionResponseSchema.parse({ action, objectState });
  }

  public async moveObjectTo(lifeId: string, request: StartObjectMovementRequest) {
    return this.planObjectMovement(lifeId, request, false);
  }

  /** 角色请求使用的连续拖动任务：若尚未触及物件，先接近，再占用手部拖动物件。 */
  public async moveObjectTaskTo(lifeId: string, request: StartObjectMovementRequest) {
    return this.planObjectMovement(lifeId, request, true);
  }

  private async planObjectMovement(lifeId: string, request: StartObjectMovementRequest, allowApproach: boolean) {
    const input = StartObjectMovementRequestSchema.parse(request);
    const context = await this.context(lifeId, input.actorId);
    const { object, objectState } = this.objectOf(context, input.objectKey);
    const previous = await this.runtimeCoordinator.findActionByIdempotencyKey(lifeId, input.idempotencyKey);
    if (previous) return ObjectActionResponseSchema.parse({ action: previous, objectState });
    this.ensureConscious(context.character);
    if (objectState.carrierCharacterId) throw new SimulationRuntimeError("conflict", "随身物品不能作为拖动对象");
    if (typeof objectState.state.movingByCharacterId === "string") {
      throw new SimulationRuntimeError("conflict", "物件正在被其他行动拖动");
    }
    const locomotion = capability(context.character, "locomotion");
    if (locomotion < 0.2) throw new SimulationRuntimeError("conflict", "角色当前移动功能不足，无法拖动物件");
    const walkingLevel = await this.skillLevel(lifeId, context, "walking");
    const liftingLevel = await this.skillLevel(lifeId, context, "lifting");
    if (!object.supportedActionKeys.includes("move_object_to")) {
      throw new SimulationRuntimeError("conflict", "物件没有登记拖动动作");
    }
    if (!object.movable || objectState.massKilograms === null || objectState.gripMode === null || objectState.gripMode === "not_movable") {
      throw new SimulationRuntimeError("conflict", "这个物件缺少可拖动的正式物理资料");
    }
    const handSlotKey = resolveGripSlot(context.objectStates, context.characterSubjectSlots, input.actorId, objectState.gripMode);
    const grip = objectState.gripMode === "two_hands"
      ? capability(context.character, "bimanual_control")
      : Math.max(capability(context.character, "left_grip"), capability(context.character, "right_grip"));
    if (grip < 0.5) throw new SimulationRuntimeError("conflict", "角色抓握功能不足，无法拖动物件");
    const personalLoad = carryingLoadForActor(context.objectStates, input.actorId, liftingLevel);
    if (personalLoad.missingPhysicalObjectKeys.length > 0 || personalLoad.totalMassKilograms > personalLoad.capacityKilograms + 1e-9) {
      throw new SimulationRuntimeError("conflict", "角色当前随身负重资料无效，不能开始拖动");
    }
    const maximumMass = maximumDraggableMassKilograms(personalLoad.capacityKilograms);
    if (objectState.massKilograms > maximumMass + 1e-9) {
      throw new SimulationRuntimeError("conflict", "这个物件超过角色能够拖动的质量上限", {
        objectMassKilograms: objectState.massKilograms,
        maximumDraggableMassKilograms: maximumMass,
      });
    }
    const unladenSpeed = (2.2 + walkingLevel * 0.05) * EFFORT_FACTORS[input.effort] * locomotion * personalLoad.loadFactor;
    const loadedSpeed = unladenSpeed * draggingLoadFactor(
      personalLoad.totalMassKilograms,
      objectState.massKilograms,
      personalLoad.capacityKilograms,
    );
    const initialProjection = projectNavigation(context.room, context.scene);
    const draggedScene: RoomScene = {
      ...context.scene,
      objects: context.scene.objects.map((item) => item.key === object.key
        ? { ...item, state: { ...item.state, movingByCharacterId: input.actorId } }
        : item),
    };
    const dragProjection = projectNavigation(context.room, draggedScene);
    const dynamicObstacles = context.runtime.spatialStates
      .filter((state) => state.characterId !== input.actorId && state.roomId === context.room.id)
      .map((state) => ({ xMeters: state.xMeters, yMeters: state.yMeters, radiusMeters: state.occupancyRadiusMeters }));
    try {
      let segmentStart = { xMeters: context.character.spatial.xMeters, yMeters: context.character.spatial.yMeters };
      let totalSeconds = 0;
      const gridCells: Array<{ column: number; row: number }> = [];
      const points: Array<{ xMeters: number; yMeters: number; cumulativeSeconds: number }> = [];
      let resolvedTarget = segmentStart;
      const maximumReach = context.character.spatial.occupancyRadiusMeters + colliderRadius(object) + 0.65;
      const currentDistance = Math.hypot(segmentStart.xMeters - object.position.xMeters, segmentStart.yMeters - object.position.yMeters);
      // 物件结束/中断拖动后会重新成为静态导航障碍。人物与物件的几何圆即使刚好不重叠，
      // 也可能因 10cm 格采样相位互相覆盖；保留一格对角线余量，确保任意平移后都能稳定释放。
      const stableReleaseDistance = context.character.spatial.occupancyRadiusMeters
        + colliderRadius(object)
        + initialProjection.cellSizeMeters * Math.SQRT2;
      if (currentDistance > maximumReach || currentDistance < stableReleaseDistance) {
        // 旧 HTTP 入口仍要求角色先进入可触及范围；但“已经触及、只是站得过近”必须由同一条
        // 拖动规划自动后退到稳定抓握位，否则修复前留下的近距离站位永远无法安全开始拖动。
        if (currentDistance > maximumReach && !allowApproach) {
          throw new SimulationRuntimeError("conflict", "角色距离物件太远，必须先走到可触及范围");
        }
        const approach = findLowestTimePath({
          projection: initialProjection,
          start: segmentStart,
          target: object.position,
          actorRadiusMeters: context.character.spatial.occupancyRadiusMeters,
          speedMetersPerSecond: unladenSpeed,
          dynamicObstacles,
          targetPositionIsAllowed: (position) => {
            const distance = Math.hypot(
              position.xMeters - object.position.xMeters,
              position.yMeters - object.position.yMeters,
            );
            return distance >= stableReleaseDistance - 1e-9 && distance <= maximumReach + 1e-9;
          },
        });
        const reachDistance = Math.hypot(approach.resolvedTarget.xMeters - object.position.xMeters, approach.resolvedTarget.yMeters - object.position.yMeters);
        if (reachDistance > maximumReach) throw new SimulationRuntimeError("conflict", "物件附近没有可触及的站立位置");
        gridCells.push(...approach.gridCells);
        points.push(...approach.points);
        totalSeconds = approach.estimatedWorldSeconds;
        segmentStart = approach.resolvedTarget;
      }
      const setupDurationWorldSeconds = (objectState.gripMode === "two_hands" ? 1.2 : 0.6) / Math.max(grip, 0.25);
      const attachAtWorldSeconds = totalSeconds + setupDurationWorldSeconds;
      totalSeconds = attachAtWorldSeconds;
      points.push({ ...segmentStart, cumulativeSeconds: totalSeconds });
      const objectOffset = {
        xMeters: object.position.xMeters - segmentStart.xMeters,
        yMeters: object.position.yMeters - segmentStart.yMeters,
      };
      for (const destination of [...input.waypoints, input.target]) {
        const actorDestination = {
          xMeters: destination.xMeters - objectOffset.xMeters,
          yMeters: destination.yMeters - objectOffset.yMeters,
        };
        const segment = findLowestTimePath({
          projection: dragProjection, start: segmentStart, target: actorDestination,
          actorRadiusMeters: context.character.spatial.occupancyRadiusMeters,
          additionalFootprints: [{
            offsetXMeters: objectOffset.xMeters,
            offsetYMeters: objectOffset.yMeters,
            radiusMeters: colliderRadius(object),
          }],
          speedMetersPerSecond: loadedSpeed, dynamicObstacles,
        });
        gridCells.push(...segment.gridCells.filter((_cell, index) => index > 0 || gridCells.length === 0));
        points.push(...segment.points.filter((_point, index) => index > 0 || points.length === 0)
          .map((point) => ({ ...point, cumulativeSeconds: point.cumulativeSeconds + totalSeconds })));
        totalSeconds += segment.estimatedWorldSeconds;
        segmentStart = segment.resolvedTarget;
        resolvedTarget = segment.resolvedTarget;
      }
      const now = new Date().toISOString();
      const path = MovementPathSchema.parse({
        id: randomUUID(), lifeId, actorId: input.actorId, roomId: context.room.id,
        mode: "walk", start: { xMeters: context.character.spatial.xMeters, yMeters: context.character.spatial.yMeters },
        requestedTarget: {
          xMeters: input.target.xMeters - objectOffset.xMeters,
          yMeters: input.target.yMeters - objectOffset.yMeters,
        },
        resolvedTarget, points, gridCells,
        estimatedWorldSeconds: totalSeconds, baseSpeedMetersPerSecond: loadedSpeed,
        status: "planned", navigationProjectionHash: initialProjection.projectionHash,
        rulesVersion: 1, createdAt: now, updatedAt: now,
      });
      const action = await this.runtimeCoordinator.startObjectMovement(path, input.idempotencyKey, object.key, {
        attachAtWorldSeconds,
        objectOffset,
        requestedObjectTarget: input.target,
        actionInput: {
          gripMode: objectState.gripMode,
          handSlotKey,
          objectMassKilograms: objectState.massKilograms,
          personalMassKilograms: personalLoad.totalMassKilograms,
          carryingCapacityKilograms: personalLoad.capacityKilograms,
          dragSpeedFactor: loadedSpeed / Math.max(unladenSpeed, 1e-9),
        },
      });
      return ObjectActionResponseSchema.parse({ action, objectState });
    } catch (error) {
      if (error instanceof PathfindingError) {
        throw new SimulationRuntimeError("conflict", error.message, { reason: error.reason });
      }
      throw error;
    }
  }
}
