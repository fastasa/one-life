import { randomUUID } from "node:crypto";

import {
  MovementPathSchema,
  StartMovementRequestSchema,
  type RunningAction,
  type StartMovementRequest,
} from "../../../shared/contracts/simulation";
import type { AppDatabase } from "../../infrastructure/db/client";
import { CharacterRepository } from "../../modules/simulation/characters/repositories/characterRepository";
import { CharacterStateRepository } from "../../modules/simulation/characters/repositories/characterStateRepository";
import { SkillFacetMaterializer } from "../../modules/simulation/characters/generation/skillFacetMaterializer";
import { carryingLoadForActor } from "../../modules/simulation/actions/carryingRules";
import {
  findLowestTimePath,
  findNearestClearPosition,
  navigationFootprintIsClear,
  PathfindingError,
} from "../../modules/simulation/navigation/pathfinding";
import { createMovementSoundEvent } from "../../modules/simulation/perception/movementSound";
import { SimulationRuntimeCoordinator, SimulationRuntimeError } from "../../modules/simulation/runtime/simulationRuntimeCoordinator";
import { projectNavigation } from "../../modules/simulation/world/navigationProjection";
import { RoomRepository } from "../../modules/simulation/world/repositories/roomRepository";
import { RoomSceneRepository } from "../../modules/simulation/world/repositories/roomSceneRepository";
import { applyRuntimeObjectStates } from "../../modules/simulation/world/runtimeScene";
import type { SceneObject } from "../../../shared/contracts/scene";

const EFFORT_FACTORS = { minimal: 0.4, normal: 0.6, focused: 0.8, maximum: 1 } as const;

const colliderRadius = (object: SceneObject) => object.collider.shape === "circle"
  ? object.collider.radiusMeters
  : object.collider.shape === "rectangle"
    ? Math.hypot(object.collider.widthMeters, object.collider.heightMeters) / 2
    : Math.max(...object.collider.points.map((point) => Math.hypot(point.xMeters, point.yMeters)));

export class MovementService {
  public constructor(
    private readonly database: AppDatabase,
    private readonly runtime: SimulationRuntimeCoordinator,
  ) {}

  public async start(
    lifeId: string,
    request: StartMovementRequest,
    options: { playerFeedback?: "normal" | "silent" } = {},
  ): Promise<RunningAction> {
    const input = StartMovementRequestSchema.parse(request);
    const previous = await this.runtime.findActionByIdempotencyKey(lifeId, input.idempotencyKey);
    if (previous) return previous;
    const character = await new CharacterRepository(this.database).findByIdInLife(input.actorId, lifeId);
    if (!character) throw new SimulationRuntimeError("not_found", "移动角色不属于这个人生");
    const state = (await new CharacterStateRepository(this.database).findByCharacterIds([input.actorId])).get(input.actorId);
    if (!state) throw new SimulationRuntimeError("not_found", "角色缺少正式身体或空间状态");
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    if (!room) throw new SimulationRuntimeError("not_found", "角色当前房间不存在");
    const persistedScene = await new RoomSceneRepository(this.database).findByRoomId(room.id);
    if (!persistedScene) throw new SimulationRuntimeError("not_found", "角色当前房间缺少场景定义");
    // 数据库与静态目录先读完，再取当前内存位置；新路线尽量贴近命令到达时的正式状态。
    const runtimeSnapshot = await this.runtime.getActiveSnapshot(lifeId);
    const actorSpatial = runtimeSnapshot.spatialStates.find((item) => item.characterId === input.actorId);
    if (!actorSpatial) throw new SimulationRuntimeError("not_found", "角色缺少实时空间状态");
    if (room.id !== actorSpatial.roomId) {
      throw new SimulationRuntimeError("not_found", "角色当前房间不存在");
    }
    const currentScene = applyRuntimeObjectStates(persistedScene, runtimeSnapshot.objectStates);
    // 普通移动会先放开该角色正在拖动的物件；新路线必须按“物件留在原地”规划，
    // 不能继续把它当成随角色消失的动态关系。
    const releasedScene: typeof currentScene = {
      ...currentScene,
      objects: currentScene.objects.map((object) => object.state.movingByCharacterId === input.actorId
        ? { ...object, state: { ...object.state, movingByCharacterId: null } }
        : object),
    };
    const projection = projectNavigation(room, releasedScene);
    const skillKey = input.mode === "walk" ? "walking" : "running";
    const resolveSkillLevel = async (requestedSkillKey: string) => {
      const existingLevel = state.skills.find((skill) => skill.skillKey === requestedSkillKey)?.level;
      if (existingLevel !== undefined) return existingLevel;
      if (character.creationMode !== "random_generated") {
        throw new SimulationRuntimeError("conflict", `角色缺少 ${requestedSkillKey} 技能记录`);
      }
      const result = await new SkillFacetMaterializer(this.database).materialize({
        lifeId,
        characterId: character.id,
        skillKey: requestedSkillKey,
        worldTime: runtimeSnapshot.clock.worldTime,
        materializedBy: "simulation",
      });
      state.skills.push(result.skill);
      return result.skill.level;
    };
    const skillLevel = await resolveSkillLevel(skillKey);
    const liftingLevel = await resolveSkillLevel("lifting");
    const load = carryingLoadForActor(runtimeSnapshot.objectStates, input.actorId, liftingLevel);
    if (load.missingPhysicalObjectKeys.length > 0) {
      throw new SimulationRuntimeError("conflict", "随身物品缺少正式质量或抓握资料", {
        objectKeys: load.missingPhysicalObjectKeys,
      });
    }
    if (load.totalMassKilograms > load.capacityKilograms + 1e-9) {
      throw new SimulationRuntimeError("conflict", "当前随身物品超过角色负重上限；请先放下物品", {
        carriedMassKilograms: load.totalMassKilograms,
        carryingCapacityKilograms: load.capacityKilograms,
      });
    }
    const capability = (key: string) => state.bodyCapabilities.find((item) => item.key === key)?.factor ?? 0;
    const locomotion = capability("locomotion");
    const leftSupport = capability("left_leg_support");
    const rightSupport = capability("right_leg_support");
    if (locomotion < 0.2) {
      throw new SimulationRuntimeError("conflict", "身体移动功能不足，不能开始移动", { capability: "locomotion", factor: locomotion });
    }
    if (input.mode === "run" && (locomotion < 0.75 || leftSupport < 0.75 || rightSupport < 0.75)) {
      throw new SimulationRuntimeError("conflict", "双腿支撑或移动功能不足，不能跑步", { locomotion, leftSupport, rightSupport });
    }
    const maximumSpeed = input.mode === "walk" ? 2.2 + skillLevel * 0.05 : 4 + skillLevel * 0.15;
    const speed = maximumSpeed * EFFORT_FACTORS[input.effort] * locomotion * load.loadFactor;
    const heldKeys = new Set(load.objectKeys);
    const movementRadiusMeters = currentScene.objects
      .filter((object) => heldKeys.has(object.key))
      .reduce((radius, object) => Math.max(radius, colliderRadius(object)), actorSpatial.occupancyRadiusMeters);
    try {
      const dynamicObstacles = runtimeSnapshot.spatialStates
        .filter((item) => item.characterId !== input.actorId && item.roomId === actorSpatial.roomId)
        .map((item) => ({ xMeters: item.xMeters, yMeters: item.yMeters, radiusMeters: item.occupancyRadiusMeters }));
      let segmentStart = { xMeters: actorSpatial.xMeters, yMeters: actorSpatial.yMeters };
      let totalSeconds = 0;
      const gridCells: Array<{ column: number; row: number }> = [];
      const points: Array<{ xMeters: number; yMeters: number; cumulativeSeconds: number }> = [];
      let resolvedTarget = segmentStart;
      for (const destination of [...input.waypoints, input.target]) {
        const segment = findLowestTimePath({
          projection,
          start: segmentStart,
          target: destination,
          actorRadiusMeters: movementRadiusMeters,
          speedMetersPerSecond: speed,
          dynamicObstacles,
        });
        gridCells.push(...segment.gridCells.filter((_cell, index) => index > 0 || gridCells.length === 0));
        points.push(...segment.points
          .filter((_point, index) => index > 0 || points.length === 0)
          .map((point) => ({ ...point, cumulativeSeconds: point.cumulativeSeconds + totalSeconds })));
        totalSeconds += segment.estimatedWorldSeconds;
        segmentStart = segment.resolvedTarget;
        resolvedTarget = segment.resolvedTarget;
      }
      const now = new Date().toISOString();
      const path = MovementPathSchema.parse({
        id: randomUUID(), lifeId, actorId: input.actorId, roomId: room.id,
        mode: input.mode,
        start: { xMeters: actorSpatial.xMeters, yMeters: actorSpatial.yMeters },
        requestedTarget: input.target,
        resolvedTarget,
        points,
        gridCells,
        estimatedWorldSeconds: totalSeconds,
        baseSpeedMetersPerSecond: speed,
        status: "planned",
        navigationProjectionHash: projection.projectionHash,
        rulesVersion: 1,
        createdAt: now,
        updatedAt: now,
      });
      const surfaceCounts = new Map<string, number>();
      for (const cellRef of gridCells) {
        const cell = projection.cells.find((candidate) =>
          candidate.column === cellRef.column && candidate.row === cellRef.row);
        if (!cell) continue;
        surfaceCounts.set(cell.surfaceKey, (surfaceCounts.get(cell.surfaceKey) ?? 0) + 1);
      }
      const dominantSurfaceKey = [...surfaceCounts.entries()]
        .sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0]))[0]?.[0]
        ?? "unknown";
      const soundEvent = createMovementSoundEvent({
        lifeId,
        roomId: room.id,
        actorId: input.actorId,
        position: { xMeters: actorSpatial.xMeters, yMeters: actorSpatial.yMeters },
        mode: input.mode,
        speedMetersPerSecond: speed,
        durationWorldSeconds: totalSeconds,
        dominantSurfaceKey,
        carriedObjectKeys: load.objectKeys,
        worldTime: runtimeSnapshot.clock.worldTime,
        realTime: now,
      });
      return await this.runtime.startMovement(path, input.idempotencyKey, {
        actionInput: {
          carriedObjectKeys: load.objectKeys,
          carriedMassKilograms: load.totalMassKilograms,
          carryingCapacityKilograms: load.capacityKilograms,
          loadFactor: load.loadFactor,
          playerFeedback: options.playerFeedback ?? "normal",
        },
        soundEvent,
      });
    } catch (error) {
      if (error instanceof PathfindingError) {
        throw new SimulationRuntimeError("conflict", error.message, { reason: error.reason });
      }
      throw error;
    }
  }

  public async recoverPosition(lifeId: string, actorId: string) {
    const character = await new CharacterRepository(this.database).findByIdInLife(actorId, lifeId);
    if (!character) throw new SimulationRuntimeError("not_found", "脱离卡点的角色不属于这个人生");
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    if (!room) throw new SimulationRuntimeError("not_found", "角色当前房间不存在");
    const persistedScene = await new RoomSceneRepository(this.database).findByRoomId(room.id);
    if (!persistedScene) throw new SimulationRuntimeError("not_found", "角色当前房间缺少场景定义");
    const runtimeSnapshot = await this.runtime.getActiveSnapshot(lifeId);
    const actorSpatial = runtimeSnapshot.spatialStates.find((item) => item.characterId === actorId);
    if (!actorSpatial || actorSpatial.roomId !== room.id) {
      throw new SimulationRuntimeError("not_found", "角色缺少当前房间的实时空间状态");
    }
    const currentScene = applyRuntimeObjectStates(persistedScene, runtimeSnapshot.objectStates);
    const releasedScene: typeof currentScene = {
      ...currentScene,
      objects: currentScene.objects.map((object) => object.state.movingByCharacterId === actorId
        ? { ...object, state: { ...object.state, movingByCharacterId: null } }
        : object),
    };
    const projection = projectNavigation(room, releasedScene);
    const dynamicObstacles = runtimeSnapshot.spatialStates
      .filter((item) => item.characterId !== actorId && item.roomId === actorSpatial.roomId)
      .map((item) => ({ xMeters: item.xMeters, yMeters: item.yMeters, radiusMeters: item.occupancyRadiusMeters }));
    const currentPosition = { xMeters: actorSpatial.xMeters, yMeters: actorSpatial.yMeters };
    if (navigationFootprintIsClear({
      projection,
      center: currentPosition,
      radiusMeters: actorSpatial.occupancyRadiusMeters,
      dynamicObstacles,
    })) {
      throw new SimulationRuntimeError("conflict", "角色当前站位仍在可通行区域，不需要脱离卡点");
    }
    const recovered = findNearestClearPosition({
      projection,
      start: currentPosition,
      actorRadiusMeters: actorSpatial.occupancyRadiusMeters,
      dynamicObstacles,
      maxDistanceMeters: 2,
    });
    return this.runtime.recoverCharacterPlacement(lifeId, {
      actorId,
      expectedPosition: currentPosition,
      targetPosition: { xMeters: recovered.xMeters, yMeters: recovered.yMeters },
    });
  }
}
