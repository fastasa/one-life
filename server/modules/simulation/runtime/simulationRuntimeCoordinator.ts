import { randomUUID } from "node:crypto";

import {
  RunningActionSchema,
  SimulationRuntimeHeartbeatSchema,
  SimulationRuntimeSnapshotSchema,
  TimeScaleSchema,
  type RunningAction,
  type MovementPath,
  type SimulationRuntimeSnapshot,
  type SimulationRuntimeHeartbeat,
  type StartDevelopmentActionRequest,
  type TimeScale,
  type WorldClockSkeleton,
} from "../../../../shared/contracts/simulation";
import type { AppDatabase, DatabaseSession } from "../../../infrastructure/db/client";
import type { SoundEvent } from "../../../../shared/contracts/perception";
import type { SceneObjectRuntimeState } from "../../../../shared/contracts/scene";
import { applyFirstRoomEntityActionEffect } from "../entities/firstRoomEntityActionEffects";
import { refreshRuntimeLocationProjection } from "../entities/runtimeLocationProjection";
import { RunningActionRepository } from "../actions/repositories/runningActionRepository";
import { ActionChannelConflictError, advanceRunningActions, assertChannelsAvailable } from "../actions/runningActionRules";
import { CharacterRepository } from "../characters/repositories/characterRepository";
import { CharacterSpatialRepository, type CharacterSpatialState } from "../characters/repositories/characterSpatialRepository";
import { MovementPathRepository } from "../navigation/repositories/movementPathRepository";
import { SoundEventRepository } from "../perception/repositories/soundEventRepository";
import { normalizeFacingDegrees } from "../characters/spatialRules";
import { WorldClockRepository } from "../time/repositories/worldClockRepository";
import { RoomRepository } from "../world/repositories/roomRepository";
import { WorldEntityProjectionRepository } from "../world/repositories/worldEntityProjectionRepository";
import { WorldEventCommandService } from "../../../application/simulation/worldEventCommandService";

type RuntimeEntry = {
  clock: WorldClockSkeleton;
  actions: RunningAction[];
  spatialStates: CharacterSpatialState[];
  movementPaths: MovementPath[];
  objectStates: SceneObjectRuntimeState[];
  actionIndexes: Map<string, number>;
  movementPathIndexes: Map<string, number>;
  activeActionIds: Set<string>;
  projectionVersion: number;
  activeActionSetVersion: number;
  connected: boolean;
  lastRealMilliseconds: number;
  lastHeartbeatMilliseconds: number;
  lastCheckpointMilliseconds: number;
  residualWorldMilliseconds: number;
  dirty: boolean;
  persistedSignatures: {
    clock: string;
    actions: Map<string, string>;
    movementPaths: Map<string, string>;
    spatialStates: Map<string, string>;
    objectStates: Map<string, string>;
  };
};

const clockPersistenceSignature = (clock: WorldClockSkeleton) => JSON.stringify({
  worldTime: clock.worldTime,
  selectedTimeScale: clock.selectedTimeScale,
  autoPauseDuringInteraction: clock.autoPauseDuringInteraction,
  automaticPauseReasons: clock.automaticPauseReasons,
});

const actionPersistenceSignature = (action: RunningAction) => JSON.stringify({
  status: action.status,
  progress: action.progress,
  lastAdvancedAtWorldTime: action.lastAdvancedAtWorldTime,
  endedAtWorldTime: action.endedAtWorldTime,
  reasonCode: action.reasonCode,
});

const movementPathPersistenceSignature = (path: MovementPath) => path.status;
const spatialPersistenceSignature = (state: CharacterSpatialState) => JSON.stringify({
  roomId: state.roomId,
  xMeters: state.xMeters,
  yMeters: state.yMeters,
  facingDegrees: state.facingDegrees,
  occupancyRadiusMeters: state.occupancyRadiusMeters,
});
const objectPersistenceSignature = (state: SceneObjectRuntimeState) => JSON.stringify({
  position: state.position,
  state: state.state,
  carrierCharacterId: state.carrierCharacterId,
  intrinsicObservationExposure: state.intrinsicObservationExposure,
  observationExposure: state.observationExposure,
  locationProjection: state.locationProjection,
  projectionVisibility: state.projectionVisibility,
  stateVersion: state.stateVersion,
  updatedAt: state.updatedAt,
});

const itemActionKeysForLocation = (relation: "held" | "equipped" | "contained" | null) => relation === "contained"
  ? ["take_out_item"]
  : relation === "equipped"
    ? ["unequip_item", "put_down", "stow_item"]
    : relation === "held"
      ? ["put_down", "equip_item", "stow_item"]
      : ["pick_up"];
const itemActionKeysForState = (
  state: SceneObjectRuntimeState,
  relation: "held" | "equipped" | "contained" | null,
) => [...new Set([
  ...itemActionKeysForLocation(relation),
  ...state.supportedActionKeys.filter((key) =>
    ["open_entity", "close_entity", "search_container"].includes(key)),
])];
const objectPersistenceKey = (state: SceneObjectRuntimeState) => `${state.roomId}:${state.objectKey}`;
const isActiveAction = (action: RunningAction) => action.status === "planned" || action.status === "running";

export class SimulationRuntimeError extends Error {
  public constructor(
    public readonly kind: "not_found" | "conflict",
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "SimulationRuntimeError";
  }
}

export type SimulationRuntimeOptions = {
  nowMilliseconds?: () => number;
  heartbeatTimeoutMilliseconds?: number;
  checkpointIntervalMilliseconds?: number;
  schedulerIntervalMilliseconds?: number;
  maxStepsPerTick?: number;
};

export class SimulationRuntimeCoordinator {
  private readonly entries = new Map<string, RuntimeEntry>();
  private readonly nowMilliseconds: () => number;
  private readonly heartbeatTimeoutMilliseconds: number;
  private readonly checkpointIntervalMilliseconds: number;
  private readonly schedulerIntervalMilliseconds: number;
  private readonly maxStepsPerTick: number;
  private scheduler: NodeJS.Timeout | null = null;
  private ticking = false;

  public constructor(private readonly database: AppDatabase, options: SimulationRuntimeOptions = {}) {
    this.nowMilliseconds = options.nowMilliseconds ?? Date.now;
    this.heartbeatTimeoutMilliseconds = options.heartbeatTimeoutMilliseconds ?? 5_000;
    this.checkpointIntervalMilliseconds = options.checkpointIntervalMilliseconds ?? 1_000;
    this.schedulerIntervalMilliseconds = options.schedulerIntervalMilliseconds ?? 50;
    this.maxStepsPerTick = options.maxStepsPerTick ?? 100;
  }

  public start(): void {
    if (this.scheduler) return;
    this.scheduler = setInterval(() => {
      void this.tick().catch((error: unknown) => console.error("模拟时钟推进失败", error));
    }, this.schedulerIntervalMilliseconds);
    this.scheduler.unref();
  }

  public async stop(): Promise<void> {
    if (this.scheduler) clearInterval(this.scheduler);
    this.scheduler = null;
    for (const lifeId of this.entries.keys()) await this.disconnect(lifeId);
  }

  private async load(lifeId: string): Promise<RuntimeEntry> {
    const existing = this.entries.get(lifeId);
    if (existing) return existing;
    const clock = await new WorldClockRepository(this.database).findByLifeId(lifeId);
    if (!clock) throw new SimulationRuntimeError("not_found", "没有找到这个人生的世界时钟");
    const actions = await new RunningActionRepository(this.database).findAllInLife(lifeId);
    const characters = await new CharacterRepository(this.database).findAllInLife(lifeId);
    const spatialStates = await new CharacterSpatialRepository(this.database)
      .findByCharacterIds(characters.map((character) => character.id));
    const movementPaths = await new MovementPathRepository(this.database).findAllInLife(lifeId);
    const room = await new RoomRepository(this.database).findFirstInLife(lifeId);
    let objectStates = room
      ? await new WorldEntityProjectionRepository(this.database).findByRoomId(room.id)
      : [];
    const activeObjectMovements = new Map(actions.flatMap((action) => {
      const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
      const attachAt = typeof action.input.attachAtWorldSeconds === "number" ? action.input.attachAtWorldSeconds : null;
      if (action.actionKey !== "move_object_to" || !isActiveAction(action) || !objectKey || attachAt === null) return [];
      return action.progress * action.durationWorldSeconds + 1e-9 >= attachAt
        ? [[objectKey, action.actorId] as const]
        : [];
    }));
    objectStates = objectStates.map((state) => {
      const movingByCharacterId = activeObjectMovements.get(state.objectKey);
      if (movingByCharacterId === undefined && !("movingByCharacterId" in state.state)) return state;
      return {
        ...state,
        state: { ...state.state, movingByCharacterId: movingByCharacterId ?? null },
      };
    });
    const now = this.nowMilliseconds();
    const entry: RuntimeEntry = {
      clock,
      actions,
      spatialStates,
      movementPaths,
      objectStates,
      actionIndexes: new Map(actions.map((action, index) => [action.id, index])),
      movementPathIndexes: new Map(movementPaths.map((path, index) => [path.id, index])),
      activeActionIds: new Set(actions
        .filter((action) => action.status === "planned" || action.status === "running")
        .map((action) => action.id)),
      projectionVersion: 1,
      activeActionSetVersion: 1,
      connected: false,
      lastRealMilliseconds: now,
      lastHeartbeatMilliseconds: now,
      lastCheckpointMilliseconds: now,
      residualWorldMilliseconds: 0,
      dirty: false,
      persistedSignatures: {
        clock: clockPersistenceSignature(clock),
        actions: new Map(actions.map((action) => [action.id, actionPersistenceSignature(action)])),
        movementPaths: new Map(movementPaths.map((path) => [path.id, movementPathPersistenceSignature(path)])),
        spatialStates: new Map(spatialStates.map((state) => [state.characterId, spatialPersistenceSignature(state)])),
        objectStates: new Map(objectStates.map((state) => [objectPersistenceKey(state), objectPersistenceSignature(state)])),
      },
    };
    this.entries.set(lifeId, entry);
    return entry;
  }

  private snapshot(entry: RuntimeEntry): SimulationRuntimeSnapshot {
    return SimulationRuntimeSnapshotSchema.parse({
      clock: entry.clock,
      actions: entry.actions,
      spatialStates: entry.spatialStates,
      movementPaths: entry.movementPaths,
      objectStates: entry.objectStates,
      connected: entry.connected,
    });
  }

  private activeSnapshot(entry: RuntimeEntry): SimulationRuntimeSnapshot {
    const actions = [...entry.activeActionIds].flatMap((actionId) => {
      const index = entry.actionIndexes.get(actionId);
      const action = index === undefined ? undefined : entry.actions[index];
      return action ? [action] : [];
    });
    const movementPaths = actions.flatMap((action) => {
      if (!action.pathId) return [];
      const index = entry.movementPathIndexes.get(action.pathId);
      const path = index === undefined ? undefined : entry.movementPaths[index];
      return path ? [path] : [];
    });
    return SimulationRuntimeSnapshotSchema.parse({
      clock: entry.clock,
      actions,
      spatialStates: entry.spatialStates,
      movementPaths,
      objectStates: entry.objectStates,
      connected: entry.connected,
    });
  }

  private appendAction(entry: RuntimeEntry, action: RunningAction) {
    entry.actionIndexes.set(action.id, entry.actions.length);
    entry.actions.push(action);
    if (action.status === "planned" || action.status === "running") {
      entry.activeActionIds.add(action.id);
      entry.activeActionSetVersion += 1;
    }
    entry.projectionVersion += 1;
  }

  private appendMovementPath(entry: RuntimeEntry, path: MovementPath) {
    entry.movementPathIndexes.set(path.id, entry.movementPaths.length);
    entry.movementPaths.push(path);
  }

  private reconcileActiveActions(entry: RuntimeEntry): boolean {
    let changed = false;
    for (const actionId of [...entry.activeActionIds]) {
      const index = entry.actionIndexes.get(actionId);
      const action = index === undefined ? undefined : entry.actions[index];
      if (!action || !["planned", "running"].includes(action.status)) {
        entry.activeActionIds.delete(actionId);
        changed = true;
      }
    }
    if (changed) entry.activeActionSetVersion += 1;
    return changed;
  }

  public async connect(lifeId: string): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    const now = this.nowMilliseconds();
    entry.connected = true;
    entry.lastRealMilliseconds = now;
    entry.lastHeartbeatMilliseconds = now;
    return this.snapshot(entry);
  }

  public async heartbeat(lifeId: string): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    if (!entry.connected) return this.connect(lifeId);
    const now = this.nowMilliseconds();
    if (await this.expireConnectionIfNeeded(entry, now)) {
      // 当前心跳重新建立在线状态，但超时区间不能补算为世界时间。
      entry.connected = true;
      entry.lastRealMilliseconds = now;
      entry.lastHeartbeatMilliseconds = now;
      return this.snapshot(entry);
    }
    await this.advanceEntry(entry, now);
    entry.lastHeartbeatMilliseconds = now;
    return this.snapshot(entry);
  }

  public async heartbeatProjection(
    lifeId: string,
    knownProjectionVersion: number,
  ): Promise<SimulationRuntimeHeartbeat> {
    const entry = await this.load(lifeId);
    if (!entry.connected) await this.connect(lifeId);
    else {
      const now = this.nowMilliseconds();
      if (await this.expireConnectionIfNeeded(entry, now)) {
        entry.connected = true;
        entry.lastRealMilliseconds = now;
      } else {
        await this.advanceEntry(entry, now);
      }
      entry.lastHeartbeatMilliseconds = now;
    }
    return SimulationRuntimeHeartbeatSchema.parse({
      clock: entry.clock,
      connected: entry.connected,
      projectionVersion: entry.projectionVersion,
      activeActionSetVersion: entry.activeActionSetVersion,
      projection: knownProjectionVersion === entry.projectionVersion ? null : this.activeSnapshot(entry),
    });
  }

  public async getSnapshot(lifeId: string): Promise<SimulationRuntimeSnapshot> {
    return this.snapshot(await this.load(lifeId));
  }

  /** 面向实时投影的有界视图；完整历史仍由 getSnapshot 与 PostgreSQL 提供。 */
  public async getActiveSnapshot(lifeId: string): Promise<SimulationRuntimeSnapshot> {
    return this.activeSnapshot(await this.load(lifeId));
  }

  /**
   * 运行中由正式领域事务新增角色后，把已经落库的空间真值登记进热运行态。
   * 这里不写数据库，也不生成角色；它只避免长期运行的人生继续持有创建前的旧人物集合。
   */
  public async registerPersistedCharacterSpatialState(
    lifeId: string,
    state: CharacterSpatialState,
  ): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    const nextSignature = spatialPersistenceSignature(state);
    const existingIndex = entry.spatialStates.findIndex((candidate) => candidate.characterId === state.characterId);
    if (existingIndex >= 0) {
      if (spatialPersistenceSignature(entry.spatialStates[existingIndex]!) === nextSignature) {
        return this.activeSnapshot(entry);
      }
      entry.spatialStates[existingIndex] = state;
    } else {
      entry.spatialStates.push(state);
    }
    entry.persistedSignatures.spatialStates.set(state.characterId, nextSignature);
    entry.projectionVersion += 1;
    return this.activeSnapshot(entry);
  }

  /** 数据库已经正式删除人物后，从热运行态移除其空间投影。 */
  public async unregisterDeletedCharacter(lifeId: string, characterId: string): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    const previousLength = entry.spatialStates.length;
    entry.spatialStates = entry.spatialStates.filter((state) => state.characterId !== characterId);
    entry.persistedSignatures.spatialStates.delete(characterId);
    if (entry.spatialStates.length !== previousLength) entry.projectionVersion += 1;
    return this.activeSnapshot(entry);
  }

  public async disconnect(lifeId: string): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    const now = this.nowMilliseconds();
    if (entry.connected && !(await this.expireConnectionIfNeeded(entry, now))) {
      await this.advanceEntry(entry, now);
    }
    entry.connected = false;
    entry.residualWorldMilliseconds = 0;
    await this.checkpoint(entry);
    return this.snapshot(entry);
  }

  public async setClockOptions(
    lifeId: string,
    input: { selectedTimeScale?: TimeScale | undefined; autoPauseDuringInteraction?: boolean | undefined },
  ): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    const now = this.nowMilliseconds();
    if (entry.connected && !(await this.expireConnectionIfNeeded(entry, now))) {
      await this.advanceEntry(entry, now);
    }
    if (input.selectedTimeScale !== undefined) {
      entry.clock.selectedTimeScale = TimeScaleSchema.parse(input.selectedTimeScale);
    }
    if (input.autoPauseDuringInteraction !== undefined) {
      entry.clock.autoPauseDuringInteraction = input.autoPauseDuringInteraction;
    }
    this.refreshEffectiveScale(entry);
    entry.residualWorldMilliseconds = 0;
    entry.dirty = true;
    await this.checkpoint(entry);
    return this.snapshot(entry);
  }

  /**
   * 开发期全局时间跳转。世界时间只能前进，并且运行中行动存在时拒绝，
   * 防止跨越行动中间态却没有逐步执行正式规则。
   */
  public async setDeveloperTimeOfDay(
    lifeId: string,
    timeOfDayMinutes: number,
    solarTimeZoneOffsetMinutes = 480,
  ): Promise<SimulationRuntimeSnapshot> {
    if (!Number.isInteger(timeOfDayMinutes) || timeOfDayMinutes < 0 || timeOfDayMinutes >= 24 * 60) {
      throw new SimulationRuntimeError("conflict", "目标时间必须是 00:00 到 23:59 之间的整分钟");
    }
    const entry = await this.load(lifeId);
    const now = this.nowMilliseconds();
    if (entry.connected && !(await this.expireConnectionIfNeeded(entry, now))) {
      await this.advanceEntry(entry, now);
    }
    if (entry.activeActionIds.size > 0) {
      throw new SimulationRuntimeError("conflict", "仍有运行中行动；请先停止或等待行动完成再调整全局时间");
    }
    const offsetMilliseconds = solarTimeZoneOffsetMinutes * 60_000;
    const currentWorldMilliseconds = new Date(entry.clock.worldTime).getTime();
    const currentLocal = new Date(currentWorldMilliseconds + offsetMilliseconds);
    const localDayStart = Date.UTC(
      currentLocal.getUTCFullYear(),
      currentLocal.getUTCMonth(),
      currentLocal.getUTCDate(),
    );
    let targetLocalMilliseconds = localDayStart + timeOfDayMinutes * 60_000;
    if (targetLocalMilliseconds <= currentWorldMilliseconds + offsetMilliseconds) {
      targetLocalMilliseconds += 24 * 60 * 60 * 1_000;
    }
    entry.clock.worldTime = new Date(targetLocalMilliseconds - offsetMilliseconds).toISOString();
    entry.clock.selectedTimeScale = 0;
    this.refreshEffectiveScale(entry);
    entry.residualWorldMilliseconds = 0;
    entry.projectionVersion += 1;
    entry.dirty = true;
    await this.checkpoint(entry);
    return this.snapshot(entry);
  }

  public async setAutomaticPauseReason(
    lifeId: string,
    reason: string,
    active: boolean,
  ): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    const now = this.nowMilliseconds();
    if (entry.connected && !(await this.expireConnectionIfNeeded(entry, now))) {
      await this.advanceEntry(entry, now);
    }
    const reasons = new Set(entry.clock.automaticPauseReasons);
    if (active) reasons.add(reason);
    else reasons.delete(reason);
    entry.clock.automaticPauseReasons = [...reasons].sort();
    this.refreshEffectiveScale(entry);
    entry.residualWorldMilliseconds = 0;
    entry.dirty = true;
    await this.checkpoint(entry);
    return this.snapshot(entry);
  }

  public async startDevelopmentAction(
    lifeId: string,
    input: StartDevelopmentActionRequest,
  ): Promise<RunningAction> {
    const entry = await this.load(lifeId);
    const repository = new RunningActionRepository(this.database);
    const previous = entry.actions.find((action) => action.idempotencyKey === input.idempotencyKey)
      ?? await repository.findByIdempotencyKey(lifeId, input.idempotencyKey);
    if (previous) return previous;
    const actor = await new CharacterRepository(this.database).findByIdInLife(input.actorId, lifeId);
    if (!actor) throw new SimulationRuntimeError("not_found", "行动角色不属于这个人生");
    try {
      assertChannelsAvailable(
        entry.actions.filter((action) => action.actorId === input.actorId),
        input.occupiedChannels,
      );
    } catch (error) {
      if (error instanceof ActionChannelConflictError) {
        throw new SimulationRuntimeError("conflict", error.message, { channel: error.channel });
      }
      throw error;
    }
    const now = entry.clock.worldTime;
    const action = RunningActionSchema.parse({
      id: randomUUID(),
      lifeId,
      actorId: input.actorId,
      actionKey: input.actionKey,
      idempotencyKey: input.idempotencyKey,
      status: "running",
      occupiedChannels: input.occupiedChannels,
      progress: 0,
      durationWorldSeconds: input.durationWorldSeconds,
      input: input.input,
      pathId: null,
      startedAtWorldTime: now,
      lastAdvancedAtWorldTime: now,
      endedAtWorldTime: null,
      interruptPolicyKey: "player_or_objective_failure_v1",
      reasonCode: null,
      rulesVersion: 1,
      checkpointVersion: 0,
      createdAt: new Date(this.nowMilliseconds()).toISOString(),
      updatedAt: new Date(this.nowMilliseconds()).toISOString(),
    });
    const persisted = await repository.create(action);
    this.appendAction(entry, persisted);
    return persisted;
  }

  public async findActionByIdempotencyKey(lifeId: string, idempotencyKey: string) {
    const entry = await this.load(lifeId);
    return entry.actions.find((action) => action.idempotencyKey === idempotencyKey)
      ?? new RunningActionRepository(this.database).findByIdempotencyKey(lifeId, idempotencyKey);
  }

  private prepareMovementReplacement(entry: RuntimeEntry, actorId: string) {
    const worldNow = entry.clock.worldTime;
    const realNow = new Date(this.nowMilliseconds()).toISOString();
    const supersededActions = entry.actions
      .filter((action) => action.actorId === actorId && action.pathId && isActiveAction(action))
      .map((action) => RunningActionSchema.parse({
        ...action,
        status: "interrupted",
        endedAtWorldTime: worldNow,
        lastAdvancedAtWorldTime: worldNow,
        reasonCode: "superseded_by_new_movement",
        checkpointVersion: action.checkpointVersion + 1,
        updatedAt: realNow,
      }));
    const supersededPathIds = new Set(supersededActions.flatMap((action) => action.pathId ? [action.pathId] : []));
    const supersededPaths = entry.movementPaths
      .filter((path) => supersededPathIds.has(path.id))
      .map((path) => ({ ...path, status: "invalidated" as const, updatedAt: realNow }));
    const releasedObjectStates = entry.objectStates
      .filter((state) => state.state.movingByCharacterId === actorId)
      .map((state) => ({
        ...state,
        carrierCharacterId: null,
        state: { ...state.state, movingByCharacterId: null },
        stateVersion: state.stateVersion + 1,
        updatedAt: realNow,
      }));
    return { supersededActions, supersededPaths, releasedObjectStates };
  }

  private async persistMovementStart(
    entry: RuntimeEntry,
    path: MovementPath,
    action: RunningAction,
    soundEvent?: SoundEvent,
  ): Promise<RunningAction> {
    const replacement = this.prepareMovementReplacement(entry, path.actorId);
    const replacedActionIds = new Set(replacement.supersededActions.map((item) => item.id));
    try {
      assertChannelsAvailable(
        entry.actions.filter((item) => item.actorId === path.actorId && !replacedActionIds.has(item.id)),
        action.occupiedChannels,
      );
    } catch (error) {
      if (error instanceof ActionChannelConflictError) {
        throw new SimulationRuntimeError("conflict", error.message, { channel: error.channel });
      }
      throw error;
    }
    let persistedPath: MovementPath;
    let persistedAction: RunningAction;
    await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      if (replacement.supersededActions.length > 0) {
        await new RunningActionRepository(session).saveMany(replacement.supersededActions);
      }
      if (replacement.supersededPaths.length > 0) {
        await new MovementPathRepository(session).saveMany(replacement.supersededPaths);
      }
      if (replacement.releasedObjectStates.length > 0) {
        await new WorldEntityProjectionRepository(session).saveMany(replacement.releasedObjectStates);
      }
      persistedPath = await new MovementPathRepository(session).create({ ...path, status: "active" });
      persistedAction = await new RunningActionRepository(session).create(action);
      if (soundEvent) await new SoundEventRepository(session).create(soundEvent);
    });
    const replacementActions = new Map(replacement.supersededActions.map((item) => [item.id, item]));
    const replacementPaths = new Map(replacement.supersededPaths.map((item) => [item.id, item]));
    const replacementObjects = new Map(replacement.releasedObjectStates.map((item) => [objectPersistenceKey(item), item]));
    entry.actions = entry.actions.map((item) => replacementActions.get(item.id) ?? item);
    entry.movementPaths = entry.movementPaths.map((item) => replacementPaths.get(item.id) ?? item);
    entry.objectStates = entry.objectStates.map((item) => replacementObjects.get(objectPersistenceKey(item)) ?? item);
    for (const item of replacement.supersededActions) {
      entry.activeActionIds.delete(item.id);
      entry.persistedSignatures.actions.set(item.id, actionPersistenceSignature(item));
    }
    for (const item of replacement.supersededPaths) {
      entry.persistedSignatures.movementPaths.set(item.id, movementPathPersistenceSignature(item));
    }
    for (const item of replacement.releasedObjectStates) {
      entry.persistedSignatures.objectStates.set(objectPersistenceKey(item), objectPersistenceSignature(item));
    }
    if (replacement.supersededActions.length > 0) entry.activeActionSetVersion += 1;
    this.appendMovementPath(entry, persistedPath!);
    this.appendAction(entry, persistedAction!);
    entry.persistedSignatures.movementPaths.set(persistedPath!.id, movementPathPersistenceSignature(persistedPath!));
    entry.persistedSignatures.actions.set(persistedAction!.id, actionPersistenceSignature(persistedAction!));
    if (replacement.releasedObjectStates.length > 0) {
      this.invalidateActiveRoutes(entry, path.roomId, persistedAction!.id);
      this.reconcileActiveActions(entry);
      entry.dirty = true;
    }
    return persistedAction!;
  }

  public async startMovement(
    path: MovementPath,
    idempotencyKey: string,
    options: { actionInput?: Record<string, unknown>; soundEvent?: SoundEvent } = {},
  ): Promise<RunningAction> {
    const entry = await this.load(path.lifeId);
    const previous = await this.findActionByIdempotencyKey(path.lifeId, idempotencyKey);
    if (previous) return previous;
    const now = entry.clock.worldTime;
    const realNow = new Date(this.nowMilliseconds()).toISOString();
    const action = RunningActionSchema.parse({
      id: randomUUID(), lifeId: path.lifeId, actorId: path.actorId,
      actionKey: path.mode === "walk" ? "walk_to" : "run_to",
      idempotencyKey, status: "running",
      occupiedChannels: { locomotion: 1, attention: 0.2 },
      progress: 0, durationWorldSeconds: path.estimatedWorldSeconds,
      input: {
        requestedTarget: path.requestedTarget,
        resolvedTarget: path.resolvedTarget,
        mode: path.mode,
        ...(options.actionInput ?? {}),
        ...(options.soundEvent ? { soundEventId: options.soundEvent.id } : {}),
      },
      pathId: path.id,
      startedAtWorldTime: now, lastAdvancedAtWorldTime: now, endedAtWorldTime: null,
      interruptPolicyKey: "player_or_route_invalid_v1", reasonCode: null,
      rulesVersion: 1, checkpointVersion: 0,
      createdAt: realNow,
      updatedAt: realNow,
    });
    return this.persistMovementStart(entry, path, action, options.soundEvent);
  }

  public async startLookAt(input: {
    lifeId: string;
    actorId: string;
    idempotencyKey: string;
    targetPosition: { xMeters: number; yMeters: number };
    targetRef: Record<string, unknown>;
  }): Promise<RunningAction> {
    return this.startFacingAction(input, "look_at", 0.6);
  }

  public async startFaceTo(input: {
    lifeId: string;
    actorId: string;
    idempotencyKey: string;
    targetPosition: { xMeters: number; yMeters: number };
    targetRef: Record<string, unknown>;
  }): Promise<RunningAction> {
    return this.startFacingAction(input, "face_to", 0.2);
  }

  private async startFacingAction(input: {
    lifeId: string;
    actorId: string;
    idempotencyKey: string;
    targetPosition: { xMeters: number; yMeters: number };
    targetRef: Record<string, unknown>;
  }, actionKey: "look_at" | "face_to", attention: number): Promise<RunningAction> {
    const entry = await this.load(input.lifeId);
    const previous = await this.findActionByIdempotencyKey(input.lifeId, input.idempotencyKey);
    if (previous) return previous;
    const actor = await new CharacterRepository(this.database).findByIdInLife(input.actorId, input.lifeId);
    if (!actor) throw new SimulationRuntimeError("not_found", "观察者不属于这个人生");
    try {
      assertChannelsAvailable(
        entry.actions.filter((action) => action.actorId === input.actorId),
        { attention },
      );
    } catch (error) {
      if (error instanceof ActionChannelConflictError) {
        throw new SimulationRuntimeError("conflict", error.message, { channel: error.channel });
      }
      throw error;
    }
    const spatialIndex = entry.spatialStates.findIndex((state) => state.characterId === input.actorId);
    const spatial = entry.spatialStates[spatialIndex];
    if (!spatial) throw new SimulationRuntimeError("not_found", "观察者缺少空间状态");
    const facingDegrees = normalizeFacingDegrees(Math.atan2(
      input.targetPosition.yMeters - spatial.yMeters,
      input.targetPosition.xMeters - spatial.xMeters,
    ) * 180 / Math.PI);
    const updatedSpatial = { ...spatial, facingDegrees };
    const now = entry.clock.worldTime;
    const realNow = new Date(this.nowMilliseconds()).toISOString();
    const action = RunningActionSchema.parse({
      id: randomUUID(), lifeId: input.lifeId, actorId: input.actorId,
      actionKey, idempotencyKey: input.idempotencyKey,
      status: "running", occupiedChannels: { attention },
      progress: 0, durationWorldSeconds: actionKey === "look_at" ? 0.3 : 0.1,
      input: { ...input.targetRef, targetPosition: input.targetPosition }, pathId: null,
      startedAtWorldTime: now, lastAdvancedAtWorldTime: now, endedAtWorldTime: null,
      interruptPolicyKey: "player_or_attention_conflict_v1", reasonCode: null,
      rulesVersion: 1, checkpointVersion: 0, createdAt: realNow, updatedAt: realNow,
    });
    let persisted: RunningAction;
    await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      persisted = await new RunningActionRepository(session).create(action);
      await new CharacterSpatialRepository(session).saveMany([updatedSpatial]);
    });
    this.appendAction(entry, persisted!);
    entry.spatialStates[spatialIndex] = updatedSpatial;
    return persisted!;
  }

  public async startSpeech(
    sound: SoundEvent,
    idempotencyKey: string,
  ): Promise<{ action: RunningAction; soundEvent: SoundEvent }> {
    const entry = await this.load(sound.lifeId);
    const previous = await this.findActionByIdempotencyKey(sound.lifeId, idempotencyKey);
    if (previous) {
      const soundEventId = typeof previous.input.soundEventId === "string" ? previous.input.soundEventId : null;
      const previousSound = soundEventId ? await new SoundEventRepository(this.database).findById(soundEventId) : null;
      if (!previousSound) throw new SimulationRuntimeError("conflict", "幂等说话行动缺少对应声音事件");
      return { action: previous, soundEvent: previousSound };
    }
    const actor = await new CharacterRepository(this.database).findByIdInLife(sound.sourceCharacterId ?? "", sound.lifeId);
    if (!actor) throw new SimulationRuntimeError("not_found", "说话者不属于这个人生");
    try {
      assertChannelsAvailable(
        entry.actions.filter((action) => action.actorId === actor.id),
        { voice: 1, attention: 0.15 },
      );
    } catch (error) {
      if (error instanceof ActionChannelConflictError) {
        throw new SimulationRuntimeError("conflict", error.message, { channel: error.channel });
      }
      throw error;
    }
    const now = entry.clock.worldTime;
    const realNow = new Date(this.nowMilliseconds()).toISOString();
    const action = RunningActionSchema.parse({
      id: randomUUID(), lifeId: sound.lifeId, actorId: actor.id,
      actionKey: "speak", idempotencyKey, status: "running",
      occupiedChannels: { voice: 1, attention: 0.15 },
      progress: 0, durationWorldSeconds: sound.durationWorldSeconds,
      input: { soundEventId: sound.id, volumeStrength: sound.strength }, pathId: null,
      startedAtWorldTime: now, lastAdvancedAtWorldTime: now, endedAtWorldTime: null,
      interruptPolicyKey: "player_or_speech_failure_v1", reasonCode: null,
      rulesVersion: 1, checkpointVersion: 0, createdAt: realNow, updatedAt: realNow,
    });
    let persistedAction: RunningAction;
    let persistedSound: SoundEvent;
    await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      persistedSound = await new SoundEventRepository(session).create(sound);
      persistedAction = await new RunningActionRepository(session).create(action);
    });
    this.appendAction(entry, persistedAction!);
    return { action: persistedAction!, soundEvent: persistedSound! };
  }

  public async startObjectAction(input: {
    lifeId: string;
    actorId: string;
    idempotencyKey: string;
    actionKey: "pick_up" | "put_down" | "search_container" | "manipulate_mechanism" | "open_entity" | "close_entity"
      | "equip_item" | "unequip_item" | "stow_item" | "take_out_item";
    occupiedChannels: RunningAction["occupiedChannels"];
    durationWorldSeconds: number;
    actionInput: Record<string, unknown>;
  }): Promise<RunningAction> {
    const entry = await this.load(input.lifeId);
    const previous = await this.findActionByIdempotencyKey(input.lifeId, input.idempotencyKey);
    if (previous) return previous;
    const actor = await new CharacterRepository(this.database).findByIdInLife(input.actorId, input.lifeId);
    if (!actor) throw new SimulationRuntimeError("not_found", "物件行动角色不属于这个人生");
    try {
      assertChannelsAvailable(
        entry.actions.filter((action) => action.actorId === input.actorId),
        input.occupiedChannels,
      );
    } catch (error) {
      if (error instanceof ActionChannelConflictError) {
        throw new SimulationRuntimeError("conflict", error.message, { channel: error.channel });
      }
      throw error;
    }
    const now = entry.clock.worldTime;
    const realNow = new Date(this.nowMilliseconds()).toISOString();
    const action = RunningActionSchema.parse({
      id: randomUUID(), lifeId: input.lifeId, actorId: input.actorId,
      actionKey: input.actionKey, idempotencyKey: input.idempotencyKey,
      status: "running", occupiedChannels: input.occupiedChannels,
      progress: 0, durationWorldSeconds: input.durationWorldSeconds,
      input: input.actionInput, pathId: null,
      startedAtWorldTime: now, lastAdvancedAtWorldTime: now, endedAtWorldTime: null,
      interruptPolicyKey: "player_or_objective_failure_v1", reasonCode: null,
      rulesVersion: 1, checkpointVersion: 0, createdAt: realNow, updatedAt: realNow,
    });
    const persisted = await new RunningActionRepository(this.database).create(action);
    this.appendAction(entry, persisted);
    return persisted;
  }

  public async startObjectMovement(
    path: MovementPath,
    idempotencyKey: string,
    objectKey: string,
    options: {
      attachAtWorldSeconds: number;
      objectOffset: { xMeters: number; yMeters: number };
      requestedObjectTarget: { xMeters: number; yMeters: number };
      actionInput?: Record<string, unknown>;
    },
  ): Promise<RunningAction> {
    const entry = await this.load(path.lifeId);
    const previous = await this.findActionByIdempotencyKey(path.lifeId, idempotencyKey);
    if (previous) return previous;
    const objectState = entry.objectStates.find((state) =>
      state.roomId === path.roomId && state.objectKey === objectKey,
    );
    if (!objectState) throw new SimulationRuntimeError("not_found", "没有找到要拖动的物件状态");
    if (objectState.carrierCharacterId) throw new SimulationRuntimeError("conflict", "随身物品不能作为拖动对象");
    const now = entry.clock.worldTime;
    const realNow = new Date(this.nowMilliseconds()).toISOString();
    const action = RunningActionSchema.parse({
      id: randomUUID(), lifeId: path.lifeId, actorId: path.actorId,
      actionKey: "move_object_to", idempotencyKey, status: "running",
      occupiedChannels: { locomotion: 1, hands: 1, attention: 0.4 },
      progress: 0, durationWorldSeconds: path.estimatedWorldSeconds,
      input: {
        objectKey,
        requestedObjectTarget: options.requestedObjectTarget,
        resolvedActorTarget: path.resolvedTarget,
        attachAtWorldSeconds: options.attachAtWorldSeconds,
        objectOffset: options.objectOffset,
        ...(options.actionInput ?? {}),
      },
      pathId: path.id,
      startedAtWorldTime: now, lastAdvancedAtWorldTime: now, endedAtWorldTime: null,
      interruptPolicyKey: "player_or_route_invalid_v1", reasonCode: null,
      rulesVersion: 1, checkpointVersion: 0, createdAt: realNow, updatedAt: realNow,
    });
    return this.persistMovementStart(entry, path, action);
  }

  public async updateObjectState(input: {
    lifeId: string;
    roomId: string;
    objectKey: string;
    position?: { xMeters: number; yMeters: number };
    statePatch?: Record<string, unknown>;
    carrierCharacterId?: string | null;
    observationExposure?: SceneObjectRuntimeState["observationExposure"];
  }): Promise<SceneObjectRuntimeState> {
    const entry = await this.load(input.lifeId);
    const index = entry.objectStates.findIndex((state) =>
      state.roomId === input.roomId && state.objectKey === input.objectKey,
    );
    const current = entry.objectStates[index];
    if (!current) throw new SimulationRuntimeError("not_found", "没有找到物件运行状态");
    const updated: SceneObjectRuntimeState = {
      ...current,
      position: input.position ?? current.position,
      state: { ...current.state, ...(input.statePatch ?? {}) },
      carrierCharacterId: input.carrierCharacterId === undefined
        ? current.carrierCharacterId
        : input.carrierCharacterId,
      observationExposure: input.observationExposure ?? current.observationExposure,
      stateVersion: current.stateVersion + 1,
      updatedAt: new Date(this.nowMilliseconds()).toISOString(),
    };
    entry.objectStates[index] = updated;
    entry.projectionVersion += 1;
    await new WorldEntityProjectionRepository(this.database).saveMany([updated]);
    return updated;
  }

  public async stopAction(lifeId: string, actionId: string): Promise<RunningAction> {
    const entry = await this.load(lifeId);
    const index = entry.actions.findIndex((action) => action.id === actionId);
    const action = entry.actions[index];
    if (!action) throw new SimulationRuntimeError("not_found", "没有找到这个运行行动");
    if (!["planned", "running"].includes(action.status)) return action;
    const stopped = await this.interruptActiveAction(entry, index, "player_stop");
    await this.checkpoint(entry);
    return stopped;
  }

  public async stopActionsForActor(
    lifeId: string,
    actorId: string,
    reasonCode = "player_stop",
  ): Promise<RunningAction[]> {
    const entry = await this.load(lifeId);
    const actor = await new CharacterRepository(this.database).findByIdInLife(actorId, lifeId);
    if (!actor) throw new SimulationRuntimeError("not_found", "停止行动的角色不属于这个人生");
    const indexes = entry.actions
      .map((action, index) => ({ action, index }))
      .filter(({ action }) => action.actorId === actorId && ["planned", "running"].includes(action.status))
      .map(({ index }) => index);
    if (indexes.length === 0) throw new SimulationRuntimeError("conflict", "当前角色没有可停止的行动");
    const stopped: RunningAction[] = [];
    for (const index of indexes) stopped.push(await this.interruptActiveAction(entry, index, reasonCode));
    await this.checkpoint(entry);
    return stopped;
  }

  public async recoverCharacterPlacement(lifeId: string, input: {
    actorId: string;
    expectedPosition: { xMeters: number; yMeters: number };
    targetPosition: { xMeters: number; yMeters: number };
  }): Promise<CharacterSpatialState> {
    const entry = await this.load(lifeId);
    const actor = await new CharacterRepository(this.database).findByIdInLife(input.actorId, lifeId);
    if (!actor) throw new SimulationRuntimeError("not_found", "脱离卡点的角色不属于这个人生");
    const spatialIndex = entry.spatialStates.findIndex((state) => state.characterId === input.actorId);
    const spatial = entry.spatialStates[spatialIndex];
    if (!spatial) throw new SimulationRuntimeError("not_found", "角色缺少实时空间状态");
    if (Math.hypot(
      spatial.xMeters - input.expectedPosition.xMeters,
      spatial.yMeters - input.expectedPosition.yMeters,
    ) > 1e-6) {
      throw new SimulationRuntimeError("conflict", "角色位置已经变化，请重新尝试脱离卡点");
    }
    const activeIndexes = entry.actions
      .map((action, index) => ({ action, index }))
      .filter(({ action }) => action.actorId === input.actorId && ["planned", "running"].includes(action.status))
      .map(({ index }) => index);
    for (const index of activeIndexes) await this.interruptActiveAction(entry, index, "position_recovery");
    const recovered: CharacterSpatialState = {
      ...spatial,
      xMeters: input.targetPosition.xMeters,
      yMeters: input.targetPosition.yMeters,
    };
    entry.spatialStates[spatialIndex] = recovered;
    this.followHeldObjects(entry, recovered.characterId, recovered.roomId, input.targetPosition);
    entry.projectionVersion += 1;
    entry.dirty = true;
    await this.checkpoint(entry);
    return recovered;
  }

  private async interruptActiveAction(
    entry: RuntimeEntry,
    index: number,
    reasonCode: string,
  ): Promise<RunningAction> {
    const action = entry.actions[index];
    if (!action) throw new SimulationRuntimeError("not_found", "没有找到这个运行行动");
    if (!["planned", "running"].includes(action.status)) return action;
    const stopped = RunningActionSchema.parse({
      ...action,
      status: "interrupted",
      endedAtWorldTime: entry.clock.worldTime,
      lastAdvancedAtWorldTime: entry.clock.worldTime,
      reasonCode,
      checkpointVersion: action.checkpointVersion + 1,
      updatedAt: new Date(this.nowMilliseconds()).toISOString(),
    });
    entry.actions[index] = stopped;
    if (entry.activeActionIds.delete(stopped.id)) entry.activeActionSetVersion += 1;
    entry.projectionVersion += 1;
    if (stopped.pathId) {
      entry.movementPaths = entry.movementPaths.map((path) =>
        path.id === stopped.pathId ? { ...path, status: "invalidated", updatedAt: stopped.updatedAt } : path,
      );
    }
    if (stopped.actionKey === "move_object_to") {
      entry.objectStates = entry.objectStates.map((state) =>
        state.state.movingByCharacterId === stopped.actorId
          ? {
              ...state,
              carrierCharacterId: null,
              state: { ...state.state, movingByCharacterId: null },
              stateVersion: state.stateVersion + 1,
              updatedAt: stopped.updatedAt,
            }
          : state,
      );
    }
    if (stopped.actionKey === "speak" && typeof stopped.input.soundEventId === "string") {
      const elapsedSeconds = Math.max(0.001,
        (new Date(entry.clock.worldTime).getTime() - new Date(stopped.startedAtWorldTime).getTime()) / 1_000,
      );
      await new SoundEventRepository(this.database).truncateDuration(stopped.input.soundEventId, elapsedSeconds);
    }
    entry.dirty = true;
    return stopped;
  }

  public async advanceForTest(lifeId: string, elapsedRealMilliseconds: number): Promise<SimulationRuntimeSnapshot> {
    const entry = await this.load(lifeId);
    entry.connected = true;
    await this.advanceByElapsed(entry, elapsedRealMilliseconds);
    await this.checkpoint(entry);
    return this.snapshot(entry);
  }

  public async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.nowMilliseconds();
      for (const entry of this.entries.values()) {
        if (!entry.connected) continue;
        if (await this.expireConnectionIfNeeded(entry, now)) continue;
        await this.advanceEntry(entry, now);
        if (now - entry.lastCheckpointMilliseconds >= this.checkpointIntervalMilliseconds) {
          await this.checkpoint(entry);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private refreshEffectiveScale(entry: RuntimeEntry) {
    entry.clock.effectiveTimeScale =
      entry.clock.autoPauseDuringInteraction && entry.clock.automaticPauseReasons.length > 0
        ? 0
        : entry.clock.selectedTimeScale;
  }

  private async expireConnectionIfNeeded(entry: RuntimeEntry, now: number) {
    if (!entry.connected || now - entry.lastHeartbeatMilliseconds <= this.heartbeatTimeoutMilliseconds) {
      return false;
    }
    entry.connected = false;
    entry.lastRealMilliseconds = now;
    entry.residualWorldMilliseconds = 0;
    await this.checkpoint(entry);
    return true;
  }

  private async advanceEntry(entry: RuntimeEntry, now: number) {
    const elapsed = Math.max(0, now - entry.lastRealMilliseconds);
    entry.lastRealMilliseconds = now;
    await this.advanceByElapsed(entry, elapsed);
  }

  private async advanceByElapsed(entry: RuntimeEntry, elapsedRealMilliseconds: number) {
    this.refreshEffectiveScale(entry);
    if (entry.clock.effectiveTimeScale === 0 || elapsedRealMilliseconds <= 0) return;
    entry.residualWorldMilliseconds += elapsedRealMilliseconds * entry.clock.effectiveTimeScale;
    const step = entry.clock.fixedStepMilliseconds;
    const availableSteps = Math.floor(entry.residualWorldMilliseconds / step);
    const steps = Math.min(availableSteps, this.maxStepsPerTick);
    if (steps === 0) return;
    entry.residualWorldMilliseconds -= steps * step;
    const hadActiveProjection = entry.activeActionIds.size > 0;
    let timedObjectStateChanged = false;
    for (let index = 0; index < steps; index += 1) {
      const worldTime = new Date(new Date(entry.clock.worldTime).getTime() + step).toISOString();
      entry.clock.worldTime = worldTime;
      const previousActions = [...entry.activeActionIds].flatMap((actionId) => {
        const actionIndex = entry.actionIndexes.get(actionId);
        const action = actionIndex === undefined ? undefined : entry.actions[actionIndex];
        return action ? [action] : [];
      });
      const advancedActions = advanceRunningActions(previousActions, step / 1_000, worldTime);
      for (const action of advancedActions) {
        const actionIndex = entry.actionIndexes.get(action.id);
        if (actionIndex !== undefined) entry.actions[actionIndex] = action;
      }
      this.advanceMovementStates(entry);
      this.applyInProgressObjectMovementAttachments(entry);
      this.applyCompletedObjectEffects(entry, previousActions);
      this.releaseOrphanedObjectMovements(entry);
      timedObjectStateChanged = this.expireTimedObjectStates(entry) || timedObjectStateChanged;
    }
    const activeSetChanged = this.reconcileActiveActions(entry);
    if (hadActiveProjection || entry.activeActionIds.size > 0 || activeSetChanged || timedObjectStateChanged) {
      entry.projectionVersion += 1;
    }
    entry.dirty = true;
  }

  private async checkpoint(entry: RuntimeEntry) {
    if (!entry.dirty) return;
    const changedActionIds = new Set(entry.actions
      .filter((action) => entry.persistedSignatures.actions.get(action.id) !== actionPersistenceSignature(action))
      .map((action) => action.id));
    const checkpointTime = new Date(this.nowMilliseconds()).toISOString();
    entry.actions = entry.actions.map((action) => changedActionIds.has(action.id) ? {
      ...action,
      checkpointVersion: action.checkpointVersion + 1,
      updatedAt: checkpointTime,
    } : action);
    const changedActions = entry.actions.filter((action) => changedActionIds.has(action.id));
    const changedPaths = entry.movementPaths.filter((path) =>
      entry.persistedSignatures.movementPaths.get(path.id) !== movementPathPersistenceSignature(path));
    const changedSpatialStates = entry.spatialStates.filter((state) =>
      entry.persistedSignatures.spatialStates.get(state.characterId) !== spatialPersistenceSignature(state));
    const changedObjectStates = entry.objectStates.filter((state) =>
      entry.persistedSignatures.objectStates.get(objectPersistenceKey(state)) !== objectPersistenceSignature(state));
    const clockChanged = entry.persistedSignatures.clock !== clockPersistenceSignature(entry.clock);
    await this.database.transaction(async (transaction) => {
      const session = transaction as unknown as DatabaseSession;
      if (clockChanged) entry.clock = await new WorldClockRepository(session).save(entry.clock);
      if (changedActions.length > 0) await new RunningActionRepository(session).saveMany(changedActions);
      if (changedSpatialStates.length > 0) await new CharacterSpatialRepository(session).saveMany(changedSpatialStates);
      if (changedPaths.length > 0) await new MovementPathRepository(session).saveMany(changedPaths);
      if (changedObjectStates.length > 0) await new WorldEntityProjectionRepository(session).saveMany(changedObjectStates);
      for (const action of changedActions.filter((candidate) => candidate.status === "completed")) {
        const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
        const objectState = objectKey
          ? entry.objectStates.find((candidate) => candidate.objectKey === objectKey)
          : null;
        if (!objectState) continue;
        await new WorldEventCommandService(session).recordRuntimeAction({
          lifeId: entry.clock.lifeId,
          action,
          objectState,
        });
      }
    });
    entry.persistedSignatures.clock = clockPersistenceSignature(entry.clock);
    for (const action of changedActions) {
      entry.persistedSignatures.actions.set(action.id, actionPersistenceSignature(action));
    }
    for (const path of changedPaths) {
      entry.persistedSignatures.movementPaths.set(path.id, movementPathPersistenceSignature(path));
    }
    for (const state of changedSpatialStates) {
      entry.persistedSignatures.spatialStates.set(state.characterId, spatialPersistenceSignature(state));
    }
    for (const state of changedObjectStates) {
      entry.persistedSignatures.objectStates.set(objectPersistenceKey(state), objectPersistenceSignature(state));
    }
    entry.lastCheckpointMilliseconds = this.nowMilliseconds();
    entry.dirty = false;
  }

  private advanceMovementStates(entry: RuntimeEntry) {
    for (const actionId of entry.activeActionIds) {
      const actionIndex = entry.actionIndexes.get(actionId);
      if (actionIndex === undefined) continue;
      const action = entry.actions[actionIndex]!;
      if (!action.pathId) continue;
      const pathIndex = entry.movementPaths.findIndex((path) => path.id === action.pathId);
      const path = entry.movementPaths[pathIndex];
      const spatialIndex = entry.spatialStates.findIndex((state) => state.characterId === action.actorId);
      const spatial = entry.spatialStates[spatialIndex];
      if (!path || !spatial || action.status === "interrupted" || action.status === "failed") continue;
      // 完成瞬间仍需落到路线终点；路径已经完成后不得在每个固定步重复投影和分配对象。
      if (action.status === "completed" && path.status === "completed") continue;
      const elapsed = action.progress * path.estimatedWorldSeconds;
      let segmentIndex = path.points.findIndex((point) => point.cumulativeSeconds >= elapsed);
      if (segmentIndex <= 0) segmentIndex = 1;
      if (segmentIndex >= path.points.length) segmentIndex = path.points.length - 1;
      const start = path.points[segmentIndex - 1]!;
      const end = path.points[segmentIndex]!;
      const duration = end.cumulativeSeconds - start.cumulativeSeconds;
      const ratio = duration <= 0 ? 1 : Math.max(0, Math.min(1, (elapsed - start.cumulativeSeconds) / duration));
      const xMeters = start.xMeters + (end.xMeters - start.xMeters) * ratio;
      const yMeters = start.yMeters + (end.yMeters - start.yMeters) * ratio;
      const facingDegrees = normalizeFacingDegrees(Math.atan2(end.yMeters - start.yMeters, end.xMeters - start.xMeters) * 180 / Math.PI);
      const collidesWithCharacter = entry.spatialStates.some((other) =>
        other.characterId !== spatial.characterId
        && other.roomId === spatial.roomId
        && Math.hypot(xMeters - other.xMeters, yMeters - other.yMeters)
          < spatial.occupancyRadiusMeters + other.occupancyRadiusMeters,
      );
      if (collidesWithCharacter) {
        const failedAt = entry.clock.worldTime;
        entry.actions[actionIndex] = {
          ...action,
          status: "failed",
          endedAtWorldTime: failedAt,
          lastAdvancedAtWorldTime: failedAt,
          reasonCode: "dynamic_character_blocked",
        };
        entry.movementPaths[pathIndex] = { ...path, status: "invalidated", updatedAt: action.updatedAt };
        continue;
      }
      entry.spatialStates[spatialIndex] = { ...spatial, xMeters, yMeters, facingDegrees };
      this.followHeldObjects(entry, spatial.characterId, spatial.roomId, { xMeters, yMeters });
      this.followMovedObject(entry, action, spatial.roomId, { xMeters, yMeters });
      entry.movementPaths[pathIndex] = {
        ...path,
        status: action.status === "completed" ? "completed" : "active",
        updatedAt: action.updatedAt,
      };
    }
  }

  private followMovedObject(
    entry: RuntimeEntry,
    action: RunningAction,
    roomId: string,
    actorPosition: { xMeters: number; yMeters: number },
  ) {
    if (action.actionKey !== "move_object_to") return;
    const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
    const offset = action.input.objectOffset as { xMeters?: unknown; yMeters?: unknown } | undefined;
    if (!objectKey || typeof offset?.xMeters !== "number" || typeof offset.yMeters !== "number") return;
    const objectIndex = entry.objectStates.findIndex((state) =>
      state.roomId === roomId
      && state.objectKey === objectKey
      && state.state.movingByCharacterId === action.actorId,
    );
    const objectState = entry.objectStates[objectIndex];
    if (!objectState) return;
    entry.objectStates[objectIndex] = {
      ...objectState,
      position: {
        xMeters: actorPosition.xMeters + offset.xMeters,
        yMeters: actorPosition.yMeters + offset.yMeters,
      },
      stateVersion: objectState.stateVersion + 1,
      updatedAt: new Date(this.nowMilliseconds()).toISOString(),
    };
  }

  private followHeldObjects(
    entry: RuntimeEntry,
    actorId: string,
    roomId: string,
    position: { xMeters: number; yMeters: number },
  ) {
    entry.objectStates = entry.objectStates.map((state) =>
      state.roomId === roomId && state.carrierCharacterId === actorId
        ? {
            ...state,
            position,
            stateVersion: state.stateVersion + 1,
            updatedAt: new Date(this.nowMilliseconds()).toISOString(),
          }
        : state,
    );
  }

  private applyInProgressObjectMovementAttachments(entry: RuntimeEntry) {
    for (const actionId of entry.activeActionIds) {
      const actionIndex = entry.actionIndexes.get(actionId);
      if (actionIndex === undefined) continue;
      const action = entry.actions[actionIndex]!;
      if (action.actionKey === "move_object_to" && ["running", "completed"].includes(action.status)) {
        const attachAtWorldSeconds = action.input.attachAtWorldSeconds;
        if (typeof attachAtWorldSeconds !== "number"
          || action.progress * action.durationWorldSeconds + 1e-9 < attachAtWorldSeconds) continue;
        const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
        const objectIndex = objectKey
          ? entry.objectStates.findIndex((state) => state.objectKey === objectKey)
          : -1;
        const objectState = entry.objectStates[objectIndex];
        const actorSpatial = entry.spatialStates.find((state) => state.characterId === action.actorId);
        if (!objectState || !actorSpatial || objectState.roomId !== actorSpatial.roomId) {
          entry.actions[actionIndex] = {
            ...action,
            status: "failed",
            endedAtWorldTime: entry.clock.worldTime,
            reasonCode: "object_or_actor_state_missing",
          };
          continue;
        }
        if (objectState.state.movingByCharacterId === action.actorId) continue;
        if (objectState.carrierCharacterId || typeof objectState.state.movingByCharacterId === "string") {
          entry.actions[actionIndex] = {
            ...action,
            status: "failed",
            endedAtWorldTime: entry.clock.worldTime,
            reasonCode: "object_unavailable_for_movement",
          };
          if (action.pathId) {
            entry.movementPaths = entry.movementPaths.map((path) => path.id === action.pathId
              ? { ...path, status: "invalidated", updatedAt: new Date(this.nowMilliseconds()).toISOString() }
              : path);
          }
          continue;
        }
        const updatedAt = new Date(this.nowMilliseconds()).toISOString();
        entry.objectStates[objectIndex] = {
          ...objectState,
          carrierCharacterId: null,
          state: { ...objectState.state, movingByCharacterId: action.actorId },
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
        this.invalidateActiveRoutes(entry, objectState.roomId, action.id);
        continue;
      }
      // 仅保留旧运行中 carry_to 的读取兼容；新命令不会再创建这类行动。
      if (action.actionKey !== "carry_to" || !["running", "completed"].includes(action.status)) continue;
      const pickupAtWorldSeconds = action.input.pickupAtWorldSeconds;
      if (typeof pickupAtWorldSeconds !== "number"
        || action.progress * action.durationWorldSeconds + 1e-9 < pickupAtWorldSeconds) continue;
      const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
      const objectIndex = objectKey
        ? entry.objectStates.findIndex((state) => state.objectKey === objectKey)
        : -1;
      const objectState = entry.objectStates[objectIndex];
      const actorSpatial = entry.spatialStates.find((state) => state.characterId === action.actorId);
      if (!objectState || !actorSpatial || objectState.roomId !== actorSpatial.roomId) {
        entry.actions[actionIndex] = {
          ...action,
          status: "failed",
          endedAtWorldTime: entry.clock.worldTime,
          reasonCode: "object_or_actor_state_missing",
        };
        continue;
      }
      if (objectState.carrierCharacterId === action.actorId) continue;
      if (objectState.carrierCharacterId) {
        entry.actions[actionIndex] = {
          ...action,
          status: "failed",
          endedAtWorldTime: entry.clock.worldTime,
          reasonCode: "object_already_held",
        };
        if (action.pathId) {
          entry.movementPaths = entry.movementPaths.map((path) => path.id === action.pathId
            ? { ...path, status: "invalidated", updatedAt: new Date(this.nowMilliseconds()).toISOString() }
            : path);
        }
        continue;
      }
      const updatedAt = new Date(this.nowMilliseconds()).toISOString();
      entry.objectStates[objectIndex] = {
        ...objectState,
        position: { xMeters: actorSpatial.xMeters, yMeters: actorSpatial.yMeters },
        carrierCharacterId: action.actorId,
        observationExposure: "exposed",
        state: objectState.state,
        stateVersion: objectState.stateVersion + 1,
        updatedAt,
      };
      this.invalidateActiveRoutes(entry, objectState.roomId, action.id);
    }
  }

  private applyCompletedObjectEffects(entry: RuntimeEntry, previousActions: RunningAction[]) {
    const previouslyActive = new Set(previousActions
      .filter((action) => action.status === "planned" || action.status === "running")
      .map((action) => action.id));
    for (let actionIndex = 0; actionIndex < entry.actions.length; actionIndex += 1) {
      const action = entry.actions[actionIndex]!;
      if (action.status !== "completed" || !previouslyActive.has(action.id)) continue;
      if (!["pick_up", "put_down", "search_container", "manipulate_mechanism", "move_object_to", "carry_to", "open_entity", "close_entity", "equip_item", "unequip_item", "stow_item", "take_out_item"].includes(action.actionKey)) continue;
      const objectKey = typeof action.input.objectKey === "string" ? action.input.objectKey : null;
      const objectIndex = objectKey
        ? entry.objectStates.findIndex((state) => state.objectKey === objectKey)
        : -1;
      const objectState = entry.objectStates[objectIndex];
      const actorSpatial = entry.spatialStates.find((state) => state.characterId === action.actorId);
      if (!objectState || !actorSpatial || objectState.roomId !== actorSpatial.roomId) {
        entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "object_or_actor_state_missing" };
        continue;
      }
      const updatedAt = new Date(this.nowMilliseconds()).toISOString();
      const entityEffect = applyFirstRoomEntityActionEffect(entry.objectStates, action, updatedAt);
      if (entityEffect.handled) {
        if (entityEffect.reasonCode) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: entityEffect.reasonCode };
        } else {
          entry.objectStates = refreshRuntimeLocationProjection(entityEffect.states);
        }
        continue;
      }
      if (action.actionKey === "pick_up") {
        if (objectState.carrierCharacterId && objectState.carrierCharacterId !== action.actorId) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "object_already_held" };
          continue;
        }
        entry.objectStates[objectIndex] = {
          ...objectState,
          position: { xMeters: actorSpatial.xMeters, yMeters: actorSpatial.yMeters },
          carrierCharacterId: action.actorId,
          observationExposure: "exposed",
          locationProjection: {
            kind: "in_entity",
            parentCharacterId: action.actorId,
            relation: "held",
            slotKey: typeof action.input.targetSlotKey === "string" ? action.input.targetSlotKey : "right_hand",
          },
          projectionVisibility: "visible",
          supportedActionKeys: itemActionKeysForState(objectState, "held"),
          state: objectState.state,
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
        this.invalidateActiveRoutes(entry, objectState.roomId, action.id);
      } else if (action.actionKey === "put_down") {
        if (objectState.carrierCharacterId !== action.actorId) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "object_not_held_by_actor" };
          continue;
        }
        const target = action.input.targetPosition as { xMeters: number; yMeters: number };
        entry.objectStates[objectIndex] = {
          ...objectState,
          position: target,
          carrierCharacterId: null,
          observationExposure: "exposed",
          locationProjection: { kind: "in_space" },
          projectionVisibility: "visible",
          supportedActionKeys: itemActionKeysForState(objectState, null),
          state: objectState.state,
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
        this.invalidateActiveRoutes(entry, objectState.roomId, action.id);
      } else if (action.actionKey === "move_object_to") {
        if (objectState.state.movingByCharacterId !== action.actorId) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "object_not_attached_for_movement" };
          continue;
        }
        entry.objectStates[objectIndex] = {
          ...objectState,
          carrierCharacterId: null,
          state: { ...objectState.state, movingByCharacterId: null },
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
        this.invalidateActiveRoutes(entry, objectState.roomId, action.id);
      } else if (action.actionKey === "carry_to") {
        if (objectState.carrierCharacterId !== action.actorId) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "object_not_held_by_actor" };
          continue;
        }
        entry.objectStates[objectIndex] = {
          ...objectState,
          position: { xMeters: actorSpatial.xMeters, yMeters: actorSpatial.yMeters },
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
      } else if (action.actionKey === "equip_item") {
        const location = objectState.locationProjection;
        if (location?.kind !== "in_entity" || !("parentCharacterId" in location)
          || location.parentCharacterId !== action.actorId || location.relation !== "held") {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "item_not_held_for_equip" };
          continue;
        }
        entry.objectStates[objectIndex] = {
          ...objectState,
          locationProjection: {
            kind: "in_entity",
            parentCharacterId: action.actorId,
            relation: "equipped",
            slotKey: typeof action.input.targetSlotKey === "string" ? action.input.targetSlotKey : "right_ring_finger",
          },
          observationExposure: "exposed",
          projectionVisibility: "visible",
          supportedActionKeys: itemActionKeysForState(objectState, "equipped"),
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
      } else if (action.actionKey === "unequip_item") {
        const location = objectState.locationProjection;
        if (location?.kind !== "in_entity" || !("parentCharacterId" in location)
          || location.parentCharacterId !== action.actorId || location.relation !== "equipped") {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "item_not_equipped_by_actor" };
          continue;
        }
        entry.objectStates[objectIndex] = {
          ...objectState,
          locationProjection: {
            kind: "in_entity",
            parentCharacterId: action.actorId,
            relation: "held",
            slotKey: typeof action.input.targetSlotKey === "string" ? action.input.targetSlotKey : "right_hand",
          },
          observationExposure: "exposed",
          projectionVisibility: "visible",
          supportedActionKeys: itemActionKeysForState(objectState, "held"),
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
      } else if (action.actionKey === "stow_item") {
        const location = objectState.locationProjection;
        if (location?.kind !== "in_entity" || !("parentCharacterId" in location)
          || location.parentCharacterId !== action.actorId || !["held", "equipped"].includes(location.relation)) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "item_not_available_for_stow" };
          continue;
        }
        const targetContainerObjectKey = typeof action.input.targetContainerObjectKey === "string"
          ? action.input.targetContainerObjectKey
          : null;
        if (!targetContainerObjectKey) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "stow_container_missing" };
          continue;
        }
        entry.objectStates[objectIndex] = {
          ...objectState,
          locationProjection: {
            kind: "in_entity",
            parentObjectKey: targetContainerObjectKey,
            relation: "contained",
            slotKey: typeof action.input.targetSlotKey === "string" ? action.input.targetSlotKey : null,
          },
          supportedActionKeys: itemActionKeysForState(objectState, "contained"),
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
      } else if (action.actionKey === "take_out_item") {
        const location = objectState.locationProjection;
        if (location?.kind !== "in_entity" || location.relation !== "contained"
          || ("parentCharacterId" in location && location.parentCharacterId !== action.actorId)
          || objectState.carrierCharacterId && objectState.carrierCharacterId !== action.actorId) {
          entry.actions[actionIndex] = { ...action, status: "failed", reasonCode: "item_not_contained_by_actor" };
          continue;
        }
        entry.objectStates[objectIndex] = {
          ...objectState,
          locationProjection: {
            kind: "in_entity",
            parentCharacterId: action.actorId,
            relation: "held",
            slotKey: typeof action.input.targetSlotKey === "string" ? action.input.targetSlotKey : "right_hand",
          },
          observationExposure: "exposed",
          projectionVisibility: "visible",
          supportedActionKeys: itemActionKeysForState(objectState, "held"),
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
      } else if (action.actionKey === "manipulate_mechanism") {
        entry.objectStates[objectIndex] = {
          ...objectState,
          state: { ...objectState.state, activated: true },
          stateVersion: objectState.stateVersion + 1,
          updatedAt,
        };
      }
      entry.objectStates = refreshRuntimeLocationProjection(entry.objectStates);
    }
  }

  private releaseOrphanedObjectMovements(entry: RuntimeEntry) {
    const activeRelations = new Set(entry.actions
      .filter((action) => action.actionKey === "move_object_to" && isActiveAction(action))
      .flatMap((action) => typeof action.input.objectKey === "string"
        ? [`${action.actorId}:${action.input.objectKey}`]
        : []));
    const updatedAt = new Date(this.nowMilliseconds()).toISOString();
    entry.objectStates = entry.objectStates.map((state) => {
      const actorId = typeof state.state.movingByCharacterId === "string"
        ? state.state.movingByCharacterId
        : null;
      if (!actorId || activeRelations.has(`${actorId}:${state.objectKey}`)) return state;
      return {
        ...state,
        carrierCharacterId: null,
        state: { ...state.state, movingByCharacterId: null },
        stateVersion: state.stateVersion + 1,
        updatedAt,
      };
    });
  }

  private invalidateActiveRoutes(entry: RuntimeEntry, roomId: string, exceptActionId: string) {
    const now = entry.clock.worldTime;
    for (const actionId of entry.activeActionIds) {
      const index = entry.actionIndexes.get(actionId);
      if (index === undefined) continue;
      const action = entry.actions[index]!;
      if (action.id === exceptActionId || action.status !== "running" || !action.pathId) continue;
      const pathIndex = entry.movementPaths.findIndex((path) => path.id === action.pathId && path.roomId === roomId);
      if (pathIndex < 0) continue;
      const path = entry.movementPaths[pathIndex]!;
      entry.actions[index] = {
        ...action,
        status: "failed",
        endedAtWorldTime: now,
        lastAdvancedAtWorldTime: now,
        reasonCode: "scene_navigation_changed",
      };
      entry.movementPaths[pathIndex] = { ...path, status: "invalidated", updatedAt: new Date(this.nowMilliseconds()).toISOString() };
    }
  }

  private expireTimedObjectStates(entry: RuntimeEntry): boolean {
    const worldMilliseconds = new Date(entry.clock.worldTime).getTime();
    let changed = false;
    entry.objectStates = entry.objectStates.map((state) => {
      const activeUntil = typeof state.state.activeUntilWorldTime === "string"
        ? new Date(state.state.activeUntilWorldTime).getTime()
        : Number.POSITIVE_INFINITY;
      if (state.state.active !== true || worldMilliseconds < activeUntil) return state;
      changed = true;
      return {
        ...state,
        state: { ...state.state, active: false, activeUntilWorldTime: null },
        stateVersion: state.stateVersion + 1,
        updatedAt: new Date(this.nowMilliseconds()).toISOString(),
      };
    });
    return changed;
  }
}
