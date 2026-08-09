import { describe, expect, it } from "vitest";

import { observableFactsForSceneObject } from "../../../../server/modules/simulation/perception/observableCatalog";
import { applyFirstRoomEntityActionEffect } from "../../../../server/modules/simulation/entities/firstRoomEntityActionEffects";
import { refreshRuntimeLocationProjection } from "../../../../server/modules/simulation/entities/runtimeLocationProjection";
import { FIRST_ROOM_SCENE_DEFINITION } from "../../../../server/modules/simulation/world/firstRoomScene";
import { applyRuntimeObjectStates } from "../../../../server/modules/simulation/world/runtimeScene";
import { SceneObjectRuntimeStateSchema, type SceneObjectRuntimeState } from "../../../../shared/contracts/scene";
import { RunningActionSchema, type RunningAction } from "../../../../shared/contracts/simulation";
import {
  WorldEntityComponentStateSchema,
  WorldEntityDefinitionSchema,
  WorldEntityLocationSchema,
  assertAcyclicWorldEntityLocations,
} from "../../../../shared/contracts/worldEntity";

const LIFE_ID = "00000000-0000-4000-8000-000000000101";
const ROOM_ID = "00000000-0000-4000-8000-000000000102";
const ACTOR_ID = "00000000-0000-4000-8000-000000000103";
const CABINET_ENTITY_ID = "00000000-0000-4000-8000-000000000104";
const NOTE_ENTITY_ID = "00000000-0000-4000-8000-000000000105";
const NOW = "2026-08-07T00:00:00.000Z";

const action = (actionKey: string, objectKey: string): RunningAction => RunningActionSchema.parse({
  id: crypto.randomUUID(),
  lifeId: LIFE_ID,
  actorId: ACTOR_ID,
  actionKey,
  idempotencyKey: `${actionKey}-${objectKey}`,
  status: "completed",
  occupiedChannels: { hands: 1, attention: 0.5 },
  progress: 1,
  durationWorldSeconds: 1,
  input: { objectKey },
  pathId: null,
  startedAtWorldTime: NOW,
  lastAdvancedAtWorldTime: NOW,
  endedAtWorldTime: NOW,
  interruptPolicyKey: "manual_object_interaction",
  reasonCode: null,
  rulesVersion: 1,
  checkpointVersion: 1,
  createdAt: NOW,
  updatedAt: NOW,
});

const entityStates = (): SceneObjectRuntimeState[] => [
  SceneObjectRuntimeStateSchema.parse({
    roomId: ROOM_ID,
    objectKey: "cabinet",
    position: { xMeters: 8.5, yMeters: 8.3 },
    state: { isOpen: false, searched: false },
    carrierCharacterId: null,
    locationProjection: { kind: "in_space" },
    containerSlots: [{ key: "drawer", maxItems: 16, exposureWhenClosed: "concealed", exposureWhenOpen: "partially_exposed" }],
    projectionVisibility: "visible",
    supportedActionKeys: ["open_entity", "close_entity", "search_container"],
    stateVersion: 0,
    updatedAt: NOW,
  }),
  SceneObjectRuntimeStateSchema.parse({
    roomId: ROOM_ID,
    objectKey: "paper_note",
    position: { xMeters: 8.2, yMeters: 7.85 },
    state: { isOpen: false, revealed: false },
    carrierCharacterId: null,
    intrinsicObservationExposure: "concealed",
    locationProjection: { kind: "in_entity", parentObjectKey: "cabinet", relation: "contained", slotKey: "drawer" },
    projectionVisibility: "hidden",
    supportedActionKeys: ["open_entity", "close_entity"],
    stateVersion: 0,
    updatedAt: NOW,
  }),
];

describe("权威世界实体第一条纵向切片", () => {
  it("运行态整体替换旧场景动态 state，不把废弃别名重新混入正式投影", () => {
    const oldScene = {
      roomId: ROOM_ID,
      ...FIRST_ROOM_SCENE_DEFINITION,
      objects: FIRST_ROOM_SCENE_DEFINITION.objects.map((object) => object.key === "cabinet"
        ? { ...object, state: { drawerOpen: false, searched: false } }
        : object),
    };
    const projected = applyRuntimeObjectStates(oldScene, entityStates(), { includeProjectionHidden: true });
    const cabinet = projected.objects.find((object) => object.key === "cabinet")!;
    expect(cabinet.state).toMatchObject({ isOpen: false, searched: false, carrierCharacterId: null, stateVersion: 0 });
    expect(cabinet.state).not.toHaveProperty("drawerOpen");
  });

  it("用位置判别联合保证空间位置和容器位置互斥", () => {
    const cabinetLocation = WorldEntityLocationSchema.parse({
      entityId: CABINET_ENTITY_ID,
      kind: "in_space",
      spaceId: ROOM_ID,
      parentEntityId: null,
      relation: null,
      slotKey: null,
      position: { xMeters: 8.5, yMeters: 8.3 },
      elevationMeters: 0,
      rotationDegrees: 0,
      relativeTransform: null,
      locationVersion: 0,
      updatedAt: NOW,
    });
    expect(cabinetLocation.kind).toBe("in_space");

    expect(WorldEntityLocationSchema.safeParse({
      entityId: NOTE_ENTITY_ID,
      kind: "in_entity",
      spaceId: ROOM_ID,
      parentEntityId: CABINET_ENTITY_ID,
      relation: "contained",
      slotKey: "drawer",
      position: null,
      elevationMeters: null,
      rotationDegrees: null,
      relativeTransform: { xMeters: -0.3, yMeters: -0.45, elevationMeters: 0.65, rotationDegrees: 8 },
      locationVersion: 0,
      updatedAt: NOW,
    }).success).toBe(false);
  });

  it("拒绝位置父链成环、未知组件版本与未知事实门槛", () => {
    const first = WorldEntityLocationSchema.parse({
      entityId: CABINET_ENTITY_ID,
      kind: "in_entity",
      spaceId: null,
      parentEntityId: NOTE_ENTITY_ID,
      relation: "contained",
      slotKey: "drawer",
      position: null,
      elevationMeters: null,
      rotationDegrees: null,
      relativeTransform: null,
      locationVersion: 0,
      updatedAt: NOW,
    });
    const second = WorldEntityLocationSchema.parse({
      entityId: NOTE_ENTITY_ID,
      kind: "in_entity",
      spaceId: null,
      parentEntityId: CABINET_ENTITY_ID,
      relation: "contained",
      slotKey: "drawer",
      position: null,
      elevationMeters: null,
      rotationDegrees: null,
      relativeTransform: null,
      locationVersion: 0,
      updatedAt: NOW,
    });
    expect(() => assertAcyclicWorldEntityLocations([first, second])).toThrow(/形成环/);

    expect(WorldEntityComponentStateSchema.safeParse({
      entityId: CABINET_ENTITY_ID,
      componentKey: "openable",
      schemaVersion: 2,
      componentRevision: 0,
      data: { isOpen: false },
      updatedAt: NOW,
    }).success).toBe(false);

    const invalidDefinition = structuredClone(FIRST_ROOM_SCENE_DEFINITION.objects[0]);
    expect(WorldEntityDefinitionSchema.safeParse({
      key: "test.invalid_gate",
      version: 1,
      data: {
        typeKey: "test.invalid_gate",
        displayName: "非法门槛测试",
        kind: "item",
        components: {
          geometry: { collider: invalidDefinition!.collider, visualBounds: invalidDefinition!.visualBounds },
          physical: { massKilograms: 1, movable: true, gripMode: "one_hand" },
          navigation: { effect: "none", movementCostMultiplier: 1 },
          presentation: { assetKey: "test.invalid_gate", renderLayer: "objects" },
          observable: {
            silhouette: "测试轮廓",
            dominantColors: ["测试色"],
            tags: ["test"],
            commonSalience: 1,
            facts: [{
              factKey: "test.fact",
              tier: "far",
              channel: "vision",
              contentKey: "test.fact",
              conditionKeys: ["unknown.gate"],
            }],
            partialFacts: [],
          },
          affordance: { actionKeys: [] },
        },
      },
    }).success).toBe(false);
  });

  it("允许非场景实体按职责组合组件，不要求用空物理参数伪装现象或标记", () => {
    const phenomenon = WorldEntityDefinitionSchema.parse({
      key: "test.echo_memory",
      version: 1,
      data: {
        typeKey: "phenomenon.echo_memory",
        displayName: "回声残留",
        kind: "phenomenon",
        components: {
          observable: {
            silhouette: "没有固定轮廓的声学残留",
            dominantColors: ["无"],
            tags: ["phenomenon"],
            commonSalience: 10,
            facts: [],
            partialFacts: [],
          },
        },
      },
    });
    expect(phenomenon.data.kind).toBe("phenomenon");
    if (phenomenon.data.kind !== "character") {
      expect(phenomenon.data.components.physical).toBeUndefined();
      expect(phenomenon.data.components.geometry).toBeUndefined();
      expect(phenomenon.data.components.affordance).toBeUndefined();
    }
  });

  it("把开柜、搜索、遮蔽、重开与展开纸条作为同一条状态链", () => {
    let states = entityStates();
    const apply = (actionValue: ReturnType<typeof action>) => {
      states = refreshRuntimeLocationProjection(applyFirstRoomEntityActionEffect(states, actionValue, NOW).states);
    };

    apply(action("open_entity", "cabinet"));
    expect(states.find((state) => state.objectKey === "cabinet")?.state).toMatchObject({ isOpen: true, searched: false });
    expect(states.find((state) => state.objectKey === "paper_note")?.projectionVisibility).toBe("hidden");

    apply(action("search_container", "cabinet"));
    expect(states.find((state) => state.objectKey === "cabinet")?.state).toMatchObject({ isOpen: true, searched: true });
    expect(states.find((state) => state.objectKey === "paper_note")).toMatchObject({
      projectionVisibility: "visible",
      state: { isOpen: false, revealed: true },
    });

    apply(action("close_entity", "cabinet"));
    expect(states.find((state) => state.objectKey === "paper_note")?.projectionVisibility).toBe("hidden");

    apply(action("open_entity", "cabinet"));
    expect(states.find((state) => state.objectKey === "paper_note")?.projectionVisibility).toBe("visible");

    apply(action("open_entity", "paper_note"));
    expect(states.find((state) => state.objectKey === "paper_note")?.state).toMatchObject({ isOpen: true, revealed: true });
  });

  it("极近资料仍分别受展开、主动观察和识字能力门槛约束", () => {
    const stableNote = FIRST_ROOM_SCENE_DEFINITION.objects.find((object) => object.key === "paper_note");
    expect(stableNote).toBeDefined();
    const note = {
      ...stableNote!,
      supportedActionKeys: ["open_entity", "close_entity"],
      projectionVisibility: "visible" as const,
      state: { isOpen: true, revealed: true },
    };

    expect(observableFactsForSceneObject(note, "intimate", { manualAttention: false, literacyLevel: 10 }))
      .not.toContain("两行字写着“第一房间观察测试”，下方标着数字 17");
    expect(observableFactsForSceneObject(note, "intimate", { manualAttention: true, literacyLevel: 0 }))
      .not.toContain("两行字写着“第一房间观察测试”，下方标着数字 17");
    expect(observableFactsForSceneObject(note, "intimate", { manualAttention: true, literacyLevel: 10 }))
      .toEqual(expect.arrayContaining([
        "展开的纸面中央排着两行约三毫米高的墨蓝色字",
        "两行字写着“第一房间观察测试”，下方标着数字 17",
      ]));
    expect(observableFactsForSceneObject({ ...note, state: { isOpen: false, revealed: true } }, "intimate", {
      manualAttention: true,
      literacyLevel: 10,
    })).not.toContain("展开的纸面中央排着两行约三毫米高的墨蓝色字");
  });

  it("沿角色、背包与衣物的完整父链累计承载关系和遮挡", () => {
    const backpack = SceneObjectRuntimeStateSchema.parse({
      roomId: ROOM_ID,
      objectKey: "small_backpack",
      position: { xMeters: 1, yMeters: 1 },
      state: { isOpen: false },
      carrierCharacterId: null,
      locationProjection: { kind: "in_entity", parentCharacterId: ACTOR_ID, relation: "equipped", slotKey: "back" },
      containerSlots: [{
        key: "main_compartment", maxItems: 12,
        exposureWhenClosed: "concealed", exposureWhenOpen: "partially_exposed",
      }],
      stateVersion: 0,
      updatedAt: NOW,
    });
    const ring = SceneObjectRuntimeStateSchema.parse({
      roomId: ROOM_ID,
      objectKey: "small_ring",
      position: { xMeters: 9, yMeters: 9 },
      state: {},
      carrierCharacterId: null,
      locationProjection: {
        kind: "in_entity", parentObjectKey: "small_backpack", relation: "contained", slotKey: "main_compartment",
      },
      stateVersion: 0,
      updatedAt: NOW,
    });
    let result = refreshRuntimeLocationProjection([ring, backpack]);
    expect(result.find((state) => state.objectKey === "small_ring")).toMatchObject({
      carrierCharacterId: ACTOR_ID,
      position: { xMeters: 1, yMeters: 1 },
      observationExposure: "concealed",
      projectionVisibility: "hidden",
    });
    result = refreshRuntimeLocationProjection([
      ring,
      { ...backpack, state: { isOpen: true } },
    ]);
    expect(result.find((state) => state.objectKey === "small_ring")).toMatchObject({
      carrierCharacterId: ACTOR_ID,
      observationExposure: "partially_exposed",
      projectionVisibility: "visible",
    });
  });

  it("运行时父链缺槽和成环时明确失败，不用默认曝光掩盖错误", () => {
    const first = SceneObjectRuntimeStateSchema.parse({
      roomId: ROOM_ID, objectKey: "first", position: { xMeters: 0, yMeters: 0 }, state: {}, carrierCharacterId: null,
      locationProjection: { kind: "in_entity", parentObjectKey: "second", relation: "contained", slotKey: "inside" },
      containerSlots: [{ key: "inside", maxItems: 1, exposureWhenClosed: "concealed", exposureWhenOpen: "concealed" }],
      stateVersion: 0, updatedAt: NOW,
    });
    const second = SceneObjectRuntimeStateSchema.parse({
      roomId: ROOM_ID, objectKey: "second", position: { xMeters: 0, yMeters: 0 }, state: {}, carrierCharacterId: null,
      locationProjection: { kind: "in_entity", parentObjectKey: "first", relation: "contained", slotKey: "inside" },
      containerSlots: [{ key: "inside", maxItems: 1, exposureWhenClosed: "concealed", exposureWhenOpen: "concealed" }],
      stateVersion: 0, updatedAt: NOW,
    });
    expect(() => refreshRuntimeLocationProjection([first, second])).toThrow(/父链形成环/);
    expect(() => refreshRuntimeLocationProjection([{
      ...first,
      locationProjection: { kind: "in_entity", parentObjectKey: "second", relation: "contained", slotKey: "missing" },
    }, { ...second, locationProjection: { kind: "in_space" } }])).toThrow(/没有登记容器槽位/);
  });
});
