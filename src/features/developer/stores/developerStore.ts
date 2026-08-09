import { defineStore } from "pinia";

import {
  CharacterCatalogsSchema,
  type CharacterCatalogs,
} from "../../../../shared/contracts/character";
import {
  DevelopmentIdentitySchema,
  DevelopmentLifeSnapshotSchema,
  LifeSummaryListSchema,
  type BootstrapDevelopmentLifeRequest,
  type DevelopmentIdentity,
  type DevelopmentLifeSnapshot,
  type LifeSummary,
} from "../../../../shared/contracts/life";
import { ReadinessResponseSchema } from "../../../../shared/contracts/http";
import {
  RunningActionSchema,
  SimulationRuntimeHeartbeatSchema,
  SimulationRuntimeSnapshotSchema,
  type RunningAction,
  type SimulationRuntimeSnapshot,
  type TimeScale,
  type StartMovementRequest,
} from "../../../../shared/contracts/simulation";
import {
  NavigationProjectionSchema,
  type NavigationProjection,
} from "../../../../shared/contracts/navigation";
import { requestJson } from "../../../shared/http/apiClient";
import { mergeRuntimeHeartbeat } from "../runtimeHeartbeat";
import {
  LookAtResponseSchema,
  SpeechResponseSchema,
  type LookAtRequest,
  type PerceptionCaptureResult,
  type SpeechResponse,
  type StartSpeechRequest,
} from "../../../../shared/contracts/perception";
import {
  ObjectActionResponseSchema,
  WorldAlertResponseSchema,
  type FaceToRequest,
  type ObjectActionResponse,
  type StartObjectMovementRequest,
  type StartObjectActionRequest,
  type WorldAlertResponse,
} from "../../../../shared/contracts/interaction";
import {
  CancelConversationModelResponseSchema,
  ConversationSnapshotSchema,
  SubmitConversationEntryResponseSchema,
  type ConversationSnapshot,
  type SubmitConversationEntryRequest,
} from "../../../../shared/contracts/conversation";

export const RECENT_LIFE_STORAGE_KEY = "one-life.developer.last-loaded-life-id";

const readRecentLifeId = () => {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(RECENT_LIFE_STORAGE_KEY)?.trim() || null;
  } catch {
    return null;
  }
};

const rememberRecentLifeId = (lifeId: string) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RECENT_LIFE_STORAGE_KEY, lifeId);
  } catch {
    // 浏览器偏好不可写时不影响 PostgreSQL 存档本身。
  }
};

const forgetRecentLifeId = () => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(RECENT_LIFE_STORAGE_KEY);
  } catch {
    // 浏览器偏好不可写时不影响 PostgreSQL 存档本身。
  }
};

type DeveloperState = {
  databaseReady: boolean;
  identity: DevelopmentIdentity | null;
  snapshot: DevelopmentLifeSnapshot | null;
  lives: LifeSummary[];
  navigation: NavigationProjection | null;
  catalogs: CharacterCatalogs | null;
  runtime: SimulationRuntimeSnapshot | null;
  runtimeProjectionVersion: number;
  runtimeActiveActionSetVersion: number;
  runtimeHeartbeatInFlight: boolean;
  latestPerception: PerceptionCaptureResult | null;
  latestSpeech: SpeechResponse | null;
  latestObjectAction: ObjectActionResponse | null;
  latestAlert: WorldAlertResponse | null;
  conversation: ConversationSnapshot | null;
  busy: boolean;
  error: string | null;
};

export const useDeveloperStore = defineStore("developer", {
  state: (): DeveloperState => ({
    databaseReady: false,
    identity: null,
    snapshot: null,
    lives: [],
    navigation: null,
    catalogs: null,
    runtime: null,
    runtimeProjectionVersion: 0,
    runtimeActiveActionSetVersion: 0,
    runtimeHeartbeatInFlight: false,
    latestPerception: null,
    latestSpeech: null,
    latestObjectAction: null,
    latestAlert: null,
    conversation: null,
    busy: false,
    error: null,
  }),
  actions: {
    async initialize() {
      this.busy = true;
      this.error = null;
      try {
        await requestJson("/api/ready", ReadinessResponseSchema);
        this.databaseReady = true;
        this.identity = await requestJson("/api/developer/session", DevelopmentIdentitySchema);
        this.catalogs = await requestJson("/api/developer/catalogs/characters", CharacterCatalogsSchema);
        this.lives = await requestJson("/api/developer/lives", LifeSummaryListSchema);
        const recentLifeId = readRecentLifeId();
        if (recentLifeId) {
          if (this.lives.some((life) => life.id === recentLifeId)) {
            await this.loadLife(recentLifeId);
          } else {
            forgetRecentLifeId();
            this.error = "上次载入的存档已不存在，请重新选择存档";
          }
        }
      } catch (error) {
        this.databaseReady = false;
        this.error = error instanceof Error ? error.message : "初始化失败";
      } finally {
        this.busy = false;
      }
    },
    async bootstrapLife(request: BootstrapDevelopmentLifeRequest) {
      this.busy = true;
      this.error = null;
      try {
        this.snapshot = await requestJson(
          "/api/developer/lives",
          DevelopmentLifeSnapshotSchema,
          { method: "POST", body: JSON.stringify(request) },
        );
        this.navigation = await requestJson(
          `/api/lives/${this.snapshot.life.id}/rooms/${this.snapshot.room.id}/navigation`,
          NavigationProjectionSchema,
        );
        this.lives = await requestJson("/api/developer/lives", LifeSummaryListSchema);
        await this.connectRuntime();
        rememberRecentLifeId(this.snapshot.life.id);
      } catch (error) {
        this.error = error instanceof Error ? error.message : "创建人生失败";
      } finally {
        this.busy = false;
      }
    },
    async loadLife(lifeId: string) {
      this.busy = true;
      this.error = null;
      try {
        this.snapshot = await requestJson(`/api/lives/${lifeId}`, DevelopmentLifeSnapshotSchema);
        this.navigation = await requestJson(
          `/api/lives/${this.snapshot.life.id}/rooms/${this.snapshot.room.id}/navigation`,
          NavigationProjectionSchema,
        );
        await this.connectRuntime();
        rememberRecentLifeId(this.snapshot.life.id);
        return this.snapshot;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "载入人生存档失败";
        return null;
      } finally {
        this.busy = false;
      }
    },
    async connectRuntime() {
      if (!this.snapshot) return;
      this.runtime = await requestJson(
        `/api/lives/${this.snapshot.life.id}/runtime/connect`,
        SimulationRuntimeSnapshotSchema,
        { method: "POST" },
      );
      this.runtimeProjectionVersion = 0;
      this.runtimeActiveActionSetVersion = 0;
      this.applyRuntimeSnapshot();
      await this.loadConversation();
      startHeartbeat(this);
    },
    async heartbeatRuntime() {
      if (!this.snapshot || this.runtimeHeartbeatInFlight) return;
      this.runtimeHeartbeatInFlight = true;
      const lifeId = this.snapshot.life.id;
      try {
        const heartbeat = await requestJson(
          `/api/lives/${lifeId}/runtime/heartbeat?projectionVersion=${this.runtimeProjectionVersion}`,
          SimulationRuntimeHeartbeatSchema,
          { method: "POST" },
        );
        if (!this.snapshot || this.snapshot.life.id !== lifeId) return;
        const previousNavigationSignature = heartbeat.projection
          ? navigationObjectSignature(this)
          : null;
        const activeActionSetChanged = heartbeat.activeActionSetVersion !== this.runtimeActiveActionSetVersion;
        this.runtimeProjectionVersion = heartbeat.projectionVersion;
        this.runtimeActiveActionSetVersion = heartbeat.activeActionSetVersion;
        this.runtime = mergeRuntimeHeartbeat(this.runtime, heartbeat);
        this.applyRuntimeSnapshot();
        if (previousNavigationSignature !== null && previousNavigationSignature !== navigationObjectSignature(this)) {
          this.navigation = await requestJson(
            `/api/lives/${this.snapshot.life.id}/rooms/${this.snapshot.room.id}/navigation`,
            NavigationProjectionSchema,
          );
        }
        if (activeActionSetChanged) {
          await this.loadConversation();
        }
      } finally {
        this.runtimeHeartbeatInFlight = false;
      }
    },
    async loadConversation() {
      if (!this.snapshot) return;
      this.conversation = await requestJson(
        `/api/lives/${this.snapshot.life.id}/conversation`,
        ConversationSnapshotSchema,
      );
    },
    async submitConversationEntry(input: SubmitConversationEntryRequest) {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const response = await requestJson(
          `/api/lives/${this.snapshot.life.id}/conversation/entries`,
          SubmitConversationEntryResponseSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        this.conversation = response.snapshot;
        await this.heartbeatRuntime();
        return response;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法提交地图交互";
        return null;
      }
    },
    async retryConversationTurn(turnId: string) {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        this.conversation = await requestJson(
          `/api/lives/${this.snapshot.life.id}/conversation/turns/${turnId}/retry-model`,
          ConversationSnapshotSchema,
          { method: "POST", body: JSON.stringify({ idempotencyKey: crypto.randomUUID() }) },
        );
        await this.heartbeatRuntime();
        return this.conversation;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "模型阶段重试失败";
        return null;
      }
    },
    async cancelConversationModel(turnIdempotencyKey: string) {
      if (!this.snapshot) return null;
      try {
        return await requestJson(
          `/api/lives/${this.snapshot.life.id}/conversation/cancel-model`,
          CancelConversationModelResponseSchema,
          { method: "POST", body: JSON.stringify({ turnIdempotencyKey }) },
        );
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法停止模型生成";
        return null;
      }
    },
    async setTimeScale(selectedTimeScale: TimeScale) {
      if (!this.snapshot) return;
      this.runtime = await requestJson(
        `/api/lives/${this.snapshot.life.id}/clock`,
        SimulationRuntimeSnapshotSchema,
        { method: "PATCH", body: JSON.stringify({ selectedTimeScale }) },
      );
      this.applyRuntimeSnapshot();
    },
    async setAutoPauseDuringInteraction(autoPauseDuringInteraction: boolean) {
      if (!this.snapshot) return;
      this.runtime = await requestJson(
        `/api/lives/${this.snapshot.life.id}/clock`,
        SimulationRuntimeSnapshotSchema,
        { method: "PATCH", body: JSON.stringify({ autoPauseDuringInteraction }) },
      );
      this.applyRuntimeSnapshot();
    },
    async setAutomaticPauseReason(reason: "player_input", active: boolean) {
      if (!this.snapshot || !this.runtime) return;
      this.runtime = await requestJson(
        `/api/lives/${this.snapshot.life.id}/clock/automatic-pause`,
        SimulationRuntimeSnapshotSchema,
        { method: "PUT", body: JSON.stringify({ reason, active }) },
      );
      this.applyRuntimeSnapshot();
    },
    async startChannelTest(input: {
      actorId: string;
      occupiedChannels: Record<string, number>;
      durationWorldSeconds: number;
    }): Promise<RunningAction | null> {
      if (!this.snapshot) return null;
      const action = await requestJson(
        `/api/lives/${this.snapshot.life.id}/actions`,
        RunningActionSchema,
        {
          method: "POST",
          body: JSON.stringify({
            ...input,
            actionKey: "development_channel_hold",
            idempotencyKey: crypto.randomUUID(),
            input: {},
          }),
        },
      );
      await this.heartbeatRuntime();
      return action;
    },
    async startWait(actorId: string, durationWorldSeconds = 5) {
      if (!this.snapshot) return null;
      const action = await requestJson(
        `/api/lives/${this.snapshot.life.id}/actions`,
        RunningActionSchema,
        {
          method: "POST",
          body: JSON.stringify({
            actorId,
            idempotencyKey: crypto.randomUUID(),
            actionKey: "wait_for",
            occupiedChannels: { attention: 0.1 },
            durationWorldSeconds,
            input: {},
          }),
        },
      );
      await this.heartbeatRuntime();
      return action;
    },
    async stopAction(actionId: string) {
      if (!this.snapshot) return;
      await requestJson(
        `/api/lives/${this.snapshot.life.id}/actions/${actionId}/stop`,
        RunningActionSchema,
        { method: "POST" },
      );
      await this.heartbeatRuntime();
    },
    applyRuntimeSnapshot() {
      if (!this.snapshot || !this.runtime) return;
      this.snapshot.clock = this.runtime.clock;
      for (const spatial of this.runtime.spatialStates) {
        const character = this.snapshot.characters.find((item) => item.identity.id === spatial.characterId);
        if (character) character.spatial = spatial;
      }
      for (const objectState of this.runtime.objectStates) {
        const object = this.snapshot.scene.objects.find((item) => item.key === objectState.objectKey);
        if (!object || this.snapshot.room.id !== objectState.roomId) continue;
        object.position = objectState.position;
        object.projectionVisibility = objectState.projectionVisibility;
        object.supportedActionKeys = objectState.supportedActionKeys;
        object.state = {
          ...objectState.state,
          carrierCharacterId: objectState.carrierCharacterId,
          stateVersion: objectState.stateVersion,
        };
      }
    },
    async moveCharacter(input: StartMovementRequest): Promise<RunningAction | null> {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const response = await this.submitConversationEntry({
          entryType: "map_click",
          actorId: input.actorId,
          idempotencyKey: input.idempotencyKey,
          mode: input.mode,
          effort: input.effort,
          target: input.target,
          waypoints: input.waypoints,
        });
        if (!response?.turn.actionId) return null;
        return this.runtime?.actions.find((action) => action.id === response.turn.actionId) ?? null;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法规划移动路线";
        return null;
      }
    },
    async lookAt(input: LookAtRequest) {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const response = await requestJson(
          `/api/lives/${this.snapshot.life.id}/perception/look-at`,
          LookAtResponseSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        this.latestPerception = response.perception;
        await this.heartbeatRuntime();
        return response;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法完成观察";
        return null;
      }
    },
    async speak(input: StartSpeechRequest) {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const response = await requestJson(
          `/api/lives/${this.snapshot.life.id}/speech`,
          SpeechResponseSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        this.latestSpeech = response;
        const heardPerception = response.recipients.find((recipient) => recipient.perception)?.perception ?? null;
        if (heardPerception) this.latestPerception = heardPerception;
        await this.heartbeatRuntime();
        return response;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法发出说话声音";
        return null;
      }
    },
    async faceTo(input: FaceToRequest) {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const action = await requestJson(
          `/api/lives/${this.snapshot.life.id}/facing`,
          RunningActionSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        await this.heartbeatRuntime();
        return action;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法完成转向";
        return null;
      }
    },
    async startObjectAction(input: StartObjectActionRequest) {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const result = await requestJson(
          `/api/lives/${this.snapshot.life.id}/object-actions`,
          ObjectActionResponseSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        this.latestObjectAction = result;
        await this.heartbeatRuntime();
        return result;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法开始物件行动";
        return null;
      }
    },
    async moveObjectTo(input: StartObjectMovementRequest) {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const result = await requestJson(
          `/api/lives/${this.snapshot.life.id}/object-movements`,
          ObjectActionResponseSchema,
          { method: "POST", body: JSON.stringify(input) },
        );
        this.latestObjectAction = result;
        await this.heartbeatRuntime();
        return result;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法开始搬运";
        return null;
      }
    },
    async triggerFirstRoomAlarm() {
      if (!this.snapshot) return null;
      this.error = null;
      try {
        const result = await requestJson(
          `/api/lives/${this.snapshot.life.id}/world-events/first-room-alarm`,
          WorldAlertResponseSchema,
          { method: "POST", body: JSON.stringify({ eventId: crypto.randomUUID() }) },
        );
        this.latestAlert = result;
        await this.heartbeatRuntime();
        return result;
      } catch (error) {
        this.error = error instanceof Error ? error.message : "无法触发房间警报";
        return null;
      }
    },
  },
});

let heartbeatHandle: number | null = null;
const startHeartbeat = (store: ReturnType<typeof useDeveloperStore>) => {
  if (heartbeatHandle !== null) window.clearInterval(heartbeatHandle);
  heartbeatHandle = window.setInterval(() => {
    void store.heartbeatRuntime().catch((error: unknown) => {
      store.error = error instanceof Error ? error.message : "世界时钟心跳失败";
    });
  }, 1_000);
};

const navigationObjectSignature = (store: ReturnType<typeof useDeveloperStore>) => {
  if (!store.snapshot || !store.runtime) return "";
  const navigationKeys = new Set(store.snapshot.scene.objects
    .filter((object) => object.navigationEffect !== "none")
    .map((object) => object.key));
  return store.runtime.objectStates
    .filter((state) => navigationKeys.has(state.objectKey))
    .map((state) => state.carrierCharacterId
      ? `${state.objectKey}:held`
      : `${state.objectKey}:${state.position.xMeters.toFixed(3)},${state.position.yMeters.toFixed(3)}`)
    .sort()
    .join("|");
};
