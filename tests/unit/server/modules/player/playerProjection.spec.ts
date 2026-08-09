import { describe, expect, it } from "vitest";

import { SimulationRuntimeSnapshotSchema } from "../../../../../shared/contracts/simulation";
import { SceneObjectSchema } from "../../../../../shared/contracts/scene";
import {
  projectPlayerRuntime,
  projectPlayerSceneObjectDelta,
} from "../../../../../server/application/player/playerProjection";

const LIFE_ID = "00000000-0000-4000-8000-000000000001";
const ROOM_ID = "00000000-0000-4000-8000-000000000002";
const ACTOR_ID = "00000000-0000-4000-8000-000000000003";
const ACTIVE_ACTION_ID = "00000000-0000-4000-8000-000000000004";
const COMPLETED_ACTION_ID = "00000000-0000-4000-8000-000000000005";
const ACTIVE_PATH_ID = "00000000-0000-4000-8000-000000000006";
const COMPLETED_PATH_ID = "00000000-0000-4000-8000-000000000007";
const NOW = "2026-08-06T00:00:00.000Z";

const sceneObject = (key: string) => SceneObjectSchema.parse({
  key,
  displayName: key,
  kind: "item",
  position: { xMeters: 1, yMeters: 1 },
  rotationDegrees: 0,
  collider: { shape: "circle", radiusMeters: 0.1 },
  visualBounds: { lengthMeters: 0.2, widthMeters: 0.2, heightMeters: 0.2 },
  navigationEffect: "none",
  movementCostMultiplier: 1,
  assetKey: `test.${key}`,
  renderLayer: "objects",
  movable: true,
  state: {},
});

const action = (id: string, pathId: string, status: "running" | "completed") => ({
  id,
  lifeId: LIFE_ID,
  actorId: ACTOR_ID,
  actionKey: "walk_to",
  idempotencyKey: id,
  status,
  occupiedChannels: { locomotion: 1, attention: 0.2 },
  progress: status === "completed" ? 1 : 0.25,
  durationWorldSeconds: 4,
  input: {},
  pathId,
  startedAtWorldTime: NOW,
  lastAdvancedAtWorldTime: NOW,
  endedAtWorldTime: status === "completed" ? NOW : null,
  interruptPolicyKey: "test",
  reasonCode: status === "completed" ? "duration_completed" : null,
  rulesVersion: 1,
  checkpointVersion: 0,
  createdAt: NOW,
  updatedAt: NOW,
});

const path = (id: string, status: "active" | "completed") => ({
  id,
  lifeId: LIFE_ID,
  actorId: ACTOR_ID,
  roomId: ROOM_ID,
  mode: "walk" as const,
  start: { xMeters: 1, yMeters: 1 },
  requestedTarget: { xMeters: 2, yMeters: 1 },
  resolvedTarget: { xMeters: 2, yMeters: 1 },
  points: [
    { xMeters: 1, yMeters: 1, cumulativeSeconds: 0 },
    { xMeters: 2, yMeters: 1, cumulativeSeconds: 4 },
  ],
  gridCells: Array.from({ length: 100 }, (_, column) => ({ column, row: 1 })),
  estimatedWorldSeconds: 4,
  baseSpeedMetersPerSecond: 0.25,
  status,
  navigationProjectionHash: "a".repeat(64),
  rulesVersion: 1,
  createdAt: NOW,
  updatedAt: NOW,
});

describe("player runtime projection", () => {
  it("只发送活动行动和折线路线，不把历史与导航格回执放进高频事件", () => {
    const runtime = SimulationRuntimeSnapshotSchema.parse({
      clock: {
        lifeId: LIFE_ID,
        worldTime: NOW,
        selectedTimeScale: 1,
        autoPauseDuringInteraction: false,
        automaticPauseReasons: [],
        effectiveTimeScale: 1,
        fixedStepMilliseconds: 100,
        rulesVersion: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
      actions: [
        action(ACTIVE_ACTION_ID, ACTIVE_PATH_ID, "running"),
        action(COMPLETED_ACTION_ID, COMPLETED_PATH_ID, "completed"),
      ],
      spatialStates: [{
        characterId: ACTOR_ID,
        roomId: ROOM_ID,
        xMeters: 1.25,
        yMeters: 1,
        facingDegrees: 0,
        occupancyRadiusMeters: 0.3,
      }],
      movementPaths: [path(ACTIVE_PATH_ID, "active"), path(COMPLETED_PATH_ID, "completed")],
      objectStates: [],
      connected: true,
    });

    const projection = projectPlayerRuntime(runtime, ACTOR_ID);

    expect(projection.actions.map((item) => item.id)).toEqual([ACTIVE_ACTION_ID]);
    expect(projection.movementPaths.map((item) => item.id)).toEqual([ACTIVE_PATH_ID]);
    expect(projection.movementPaths[0]).not.toHaveProperty("gridCells");
    expect(JSON.stringify(projection).length).toBeLessThan(JSON.stringify(runtime).length / 2);
  });

  it("过滤被遮挡的未知对象，但保留主角实际携带的隐藏对象并标明来源", () => {
    const runtime = SimulationRuntimeSnapshotSchema.parse({
      clock: {
        lifeId: LIFE_ID,
        worldTime: NOW,
        selectedTimeScale: 1,
        autoPauseDuringInteraction: false,
        automaticPauseReasons: [],
        effectiveTimeScale: 1,
        fixedStepMilliseconds: 100,
        rulesVersion: 1,
        createdAt: NOW,
        updatedAt: NOW,
      },
      actions: [],
      spatialStates: [],
      movementPaths: [],
      objectStates: [
        { roomId: ROOM_ID, objectKey: "visible_box", position: { xMeters: 1, yMeters: 1 }, state: {}, carrierCharacterId: null, projectionVisibility: "visible", stateVersion: 0, updatedAt: NOW },
        { roomId: ROOM_ID, objectKey: "hidden_note", position: { xMeters: 1, yMeters: 1 }, state: {}, carrierCharacterId: null, projectionVisibility: "hidden", stateVersion: 0, updatedAt: NOW },
        { roomId: ROOM_ID, objectKey: "carried_ring", position: { xMeters: 1, yMeters: 1 }, state: {}, carrierCharacterId: ACTOR_ID, projectionVisibility: "hidden", stateVersion: 0, updatedAt: NOW },
        { roomId: ROOM_ID, objectKey: "npc_secret", position: { xMeters: 1, yMeters: 1 }, state: {}, carrierCharacterId: "00000000-0000-4000-8000-000000000099", projectionVisibility: "hidden", stateVersion: 0, updatedAt: NOW },
      ],
      connected: true,
    });

    const projection = projectPlayerRuntime(runtime, ACTOR_ID);

    expect(projection.objectStates.map((state) => [state.objectKey, state.playerProjectionSource])).toEqual([
      ["visible_box", "scene_projection"],
      ["carried_ring", "physical_possession"],
    ]);

    const definitions = ["visible_box", "hidden_note", "carried_ring", "npc_secret"].map(sceneObject);
    expect(projectPlayerSceneObjectDelta(definitions, projection.objectStates, new Set()).upserts
      .map((object) => object.key)).toEqual(["visible_box", "carried_ring"]);

    const revealedProjection = {
      ...projection,
      objectStates: [
        ...projection.objectStates,
        {
          ...runtime.objectStates.find((state) => state.objectKey === "hidden_note")!,
          projectionVisibility: "visible" as const,
          playerProjectionSource: "scene_projection" as const,
        },
      ],
    };
    const revealDelta = projectPlayerSceneObjectDelta(
      definitions,
      revealedProjection.objectStates,
      new Set(["visible_box", "carried_ring"]),
    );
    expect(revealDelta.upserts.map((object) => object.key)).toEqual(["hidden_note"]);
    expect(revealDelta.removals).toEqual([]);

    const concealDelta = projectPlayerSceneObjectDelta(
      definitions,
      projection.objectStates,
      new Set(["visible_box", "carried_ring", "hidden_note"]),
    );
    expect(concealDelta.upserts).toEqual([]);
    expect(concealDelta.removals).toEqual(["hidden_note"]);
  });
});
