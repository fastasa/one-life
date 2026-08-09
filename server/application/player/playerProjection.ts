import { ConversationSnapshotSchema, type ConversationSnapshot } from "../../../shared/contracts/conversation";
import {
  PlayerRuntimeSnapshotSchema,
  type PlayerRuntimeSnapshot,
} from "../../../shared/contracts/player";
import type { SimulationRuntimeSnapshot } from "../../../shared/contracts/simulation";
import type { DevelopmentLifeSnapshot } from "../../../shared/contracts/life";
import type { SceneObject } from "../../../shared/contracts/scene";
import {
  PlayerDevelopmentLifeProjectionSchema,
  type PlayerLifeSnapshot,
} from "../../../shared/contracts/player";

const ACTIVE_ACTION_STATUSES = new Set(["planned", "running"]);
const ACTIVE_TURN_STATUSES = new Set(["processing", "awaiting_character_reply"]);
const ACTIVE_MODEL_STATUSES = new Set(["pending"]);
const RECENT_CONVERSATION_ITEMS = 30;

/**
 * 玩家动态投影只保留仍会改变画面的行动与路线，并删除路线内部的 10cm 网格回执。
 * 完整历史继续保存在服务端/PostgreSQL，不通过高频玩家事件重复发送。
 */
export const projectPlayerRuntime = (
  runtime: SimulationRuntimeSnapshot,
  protagonistCharacterId: string,
): PlayerRuntimeSnapshot => {
  const actions = runtime.actions.filter((action) => ACTIVE_ACTION_STATUSES.has(action.status));
  const activePathIds = new Set(actions.flatMap((action) => action.pathId ? [action.pathId] : []));
  const movementPaths = runtime.movementPaths
    .filter((path) => activePathIds.has(path.id))
    .map(({ gridCells: _gridCells, ...path }) => path);
  const objectStates: PlayerRuntimeSnapshot["objectStates"] = [];
  for (const state of runtime.objectStates) {
    if (state.projectionVisibility !== "hidden") {
      objectStates.push({ ...state, playerProjectionSource: "scene_projection" });
    } else if (state.carrierCharacterId === protagonistCharacterId) {
      objectStates.push({ ...state, playerProjectionSource: "physical_possession" });
    }
  }
  return PlayerRuntimeSnapshotSchema.parse({
    clock: runtime.clock,
    actions,
    spatialStates: runtime.spatialStates,
    movementPaths,
    objectStates,
    connected: runtime.connected,
  });
};

/**
 * 静态场景定义按连接端已经持有的键做增量公开。对象只有进入当前玩家运行态投影后
 * 才能 upsert；退出投影时显式 removal，避免客户端用旧定义把它重新画出来。
 */
export const projectPlayerSceneObjectDelta = (
  sceneObjects: readonly SceneObject[],
  playerObjectStates: PlayerRuntimeSnapshot["objectStates"],
  knownObjectKeys: ReadonlySet<string>,
) => {
  const projectedKeys = new Set(playerObjectStates.map((state) => state.objectKey));
  return {
    upserts: sceneObjects.filter((object) => projectedKeys.has(object.key) && !knownObjectKeys.has(object.key)),
    removals: [...knownObjectKeys].filter((objectKey) => !projectedKeys.has(objectKey)),
  };
};

const recentWithActive = <T extends { id: string }>(
  values: readonly T[],
  active: (value: T) => boolean,
): T[] => {
  const selected = new Map<string, T>();
  for (const value of values.slice(-RECENT_CONVERSATION_ITEMS)) selected.set(value.id, value);
  for (const value of values) if (active(value)) selected.set(value.id, value);
  return values.filter((value) => selected.has(value.id));
};

/** 玩家 HUD 只消费近期消息与仍在处理的会话状态，完整审计历史留在服务端后台。 */
export const projectPlayerConversation = (snapshot: ConversationSnapshot): ConversationSnapshot =>
  ConversationSnapshotSchema.parse({
    ...snapshot,
    messages: snapshot.messages.slice(-RECENT_CONVERSATION_ITEMS),
    turns: recentWithActive(snapshot.turns, (turn) => ACTIVE_TURN_STATUSES.has(turn.status)),
    modelCalls: recentWithActive(snapshot.modelCalls, (call) => ACTIVE_MODEL_STATUSES.has(call.status)),
    decisions: snapshot.decisions.slice(-RECENT_CONVERSATION_ITEMS),
  });

export const projectPlayerLife = (
  snapshot: DevelopmentLifeSnapshot,
  playerObjectStates: PlayerRuntimeSnapshot["objectStates"],
): PlayerLifeSnapshot["life"] => PlayerDevelopmentLifeProjectionSchema.parse({
  ...snapshot,
  scene: {
    ...snapshot.scene,
    objects: snapshot.scene.objects.filter((object) =>
      playerObjectStates.some((state) => state.objectKey === object.key)),
  },
  characters: snapshot.characters.map((character) => {
    const isProtagonist = character.identity.id === snapshot.life.protagonistCharacterId;
    const identity = {
      ...character.identity,
      // 他人的真实出生身份不能提前进入玩家快照；中距离辨认和后续记忆由感知系统投影。
      sexAtBirth: isProtagonist ? character.identity.sexAtBirth : null,
      birthAt: isProtagonist ? character.identity.birthAt : null,
      // 生成种子与内部生成器版本只用于服务端重放，不能下发给普通玩家反推隐藏分面。
      generatorVersion: null,
      generationSeed: null,
    };
    if (isProtagonist) return {
      ...character,
      identity,
      detailAccess: "full",
      detailStates: {
        appearance: character.profile.appearance ? "known" : "not_materialized",
        senses: "known",
        skills: "known",
        decisionTendencies: "known",
        body: "known",
        facets: "known",
      },
    };
    return {
      ...character,
      identity,
      profile: { characterId: character.identity.id, expressionNotes: "", appearance: null },
      senses: null,
      skills: [],
      decisionTendencies: [],
      bodyParts: [],
      bodyConditions: [],
      bodyCapabilities: [],
      facets: [],
      detailAccess: "observable_only",
      detailStates: {
        appearance: "observe_current",
        senses: "unknown",
        skills: "unknown",
        decisionTendencies: "unknown",
        body: "unknown",
        facets: "unknown",
      },
    };
  }),
});
