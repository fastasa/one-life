import { describe, expect, it } from "vitest";

import { SceneObjectRuntimeStateSchema } from "../../../../../shared/contracts/scene";
import {
  observableDescriptionLinesForSceneObject,
  observableProfileForSceneObject,
} from "../../../../../server/modules/simulation/perception/observableCatalog";
import {
  assertObservableDescriptionProtocol,
  composeObservationFacts,
  observationPlacementForSceneObject,
} from "../../../../../server/modules/simulation/perception/observableDescription";
import { FIRST_ROOM_SCENE_DEFINITION } from "../../../../../server/modules/simulation/world/firstRoomScene";

const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const PLAYER_ID = "00000000-0000-4000-8000-000000000002";
const NOW = "2026-08-07T00:00:00.000Z";

const runtimeState = (objectKey: string, extra: Record<string, unknown> = {}) => SceneObjectRuntimeStateSchema.parse({
  roomId: ROOM_ID,
  objectKey,
  position: FIRST_ROOM_SCENE_DEFINITION.objects.find((object) => object.key === objectKey)!.position,
  state: {},
  carrierCharacterId: null,
  massKilograms: 0.02,
  gripMode: "one_hand",
  projectionVisibility: "visible",
  supportedActionKeys: [],
  stateVersion: 0,
  updatedAt: NOW,
  ...extra,
});

describe("可观察外貌协议", () => {
  it("拒绝把位置、观察者判断和模糊占位写进本体资料", () => {
    expect(() => assertObservableDescriptionProtocol([
      { kind: "presence", text: "地面上有一个反光点" },
    ], "bad-location")).toThrow(/写死了位置/u);
    expect(() => assertObservableDescriptionProtocol([
      { kind: "presence", text: "一个圆环" },
      { kind: "detail", text: "可以确认这是一枚戒指" },
    ], "bad-observer")).toThrow(/观察者口吻/u);
    expect(() => assertObservableDescriptionProtocol([
      { kind: "presence", text: "一个圆环" },
      { kind: "detail", text: "内圈刻痕清楚可见" },
    ], "bad-vague")).toThrow();
  });

  it("第一房间每个非墙实体都有通过协议的具体资料", () => {
    for (const object of FIRST_ROOM_SCENE_DEFINITION.objects.filter((candidate) => candidate.kind !== "wall")) {
      const profile = observableProfileForSceneObject(object);
      expect(profile, object.key).not.toBeNull();
      const lines = observableDescriptionLinesForSceneObject(object, "intimate", {
        manualAttention: true,
        literacyLevel: 10,
      });
      expect(() => assertObservableDescriptionProtocol(lines, object.key)).not.toThrow();
    }
  });

  it("位置关系随当前状态组合，不污染戒指本体资料", () => {
    const ring = FIRST_ROOM_SCENE_DEFINITION.objects.find((object) => object.key === "small_ring")!;
    const lines = observableDescriptionLinesForSceneObject(ring, "intimate", {
      manualAttention: true,
      literacyLevel: 10,
    });
    expect(lines).toEqual([
      { kind: "presence", text: "一个米粒大小的金色反光点" },
      { kind: "detail", text: "一枚窄细的金属圆环" },
      { kind: "detail", text: "它是一枚金色戒指，环身宽约两毫米" },
      { kind: "detail", text: "外圈刻着三道相互平行的波浪纹，内圈接缝旁刻着字母“R”" },
    ]);

    const groundPlacement = observationPlacementForSceneObject({
      object: ring,
      sceneObjects: FIRST_ROOM_SCENE_DEFINITION.objects,
      runtimeState: runtimeState("small_ring"),
      observerId: PLAYER_ID,
      characterNamesById: new Map(),
    });
    expect(composeObservationFacts(lines, groundPlacement)[0]).toBe("地上有一个米粒大小的金色反光点");

    const carriedPlacement = observationPlacementForSceneObject({
      object: ring,
      sceneObjects: FIRST_ROOM_SCENE_DEFINITION.objects,
      runtimeState: runtimeState("small_ring", {
        carrierCharacterId: PLAYER_ID,
        locationProjection: {
          kind: "in_entity",
          parentCharacterId: PLAYER_ID,
          relation: "held",
          slotKey: "right_hand",
        },
      }),
      observerId: PLAYER_ID,
      characterNamesById: new Map(),
    });
    expect(composeObservationFacts(lines, carriedPlacement)[0]).toBe("自己的右手里拿着一个米粒大小的金色反光点");
    expect(lines.some((line) => /地上|身上/u.test(line.text))).toBe(false);
  });

  it("墙边与容器关系来自当前几何和 Location 投影", () => {
    const mechanism = FIRST_ROOM_SCENE_DEFINITION.objects.find((object) => object.key === "mechanism")!;
    expect(observationPlacementForSceneObject({
      object: mechanism,
      sceneObjects: FIRST_ROOM_SCENE_DEFINITION.objects,
      runtimeState: runtimeState("mechanism"),
      observerId: PLAYER_ID,
      characterNamesById: new Map(),
    })).toMatchObject({ kind: "wall_side_ground", text: "墙边的地上" });

    const note = FIRST_ROOM_SCENE_DEFINITION.objects.find((object) => object.key === "paper_note")!;
    expect(observationPlacementForSceneObject({
      object: note,
      sceneObjects: FIRST_ROOM_SCENE_DEFINITION.objects,
      runtimeState: runtimeState("paper_note", {
        locationProjection: {
          kind: "in_entity",
          parentObjectKey: "cabinet",
          relation: "contained",
          slotKey: "drawer",
        },
      }),
      observerId: PLAYER_ID,
      characterNamesById: new Map(),
    })).toMatchObject({ kind: "contained", text: "带抽屉柜体的抽屉里" });
  });
});
