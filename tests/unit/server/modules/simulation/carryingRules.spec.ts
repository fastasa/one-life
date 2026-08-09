import { describe, expect, it } from "vitest";

import type { SceneObjectRuntimeState } from "../../../../../shared/contracts/scene";
import {
  carryingCapacityKilograms,
  carryingLoadForActor,
  draggingLoadFactor,
  maximumDraggableMassKilograms,
} from "../../../../../server/modules/simulation/actions/carryingRules";

const state = (
  objectKey: string,
  carrierCharacterId: string | null,
  massKilograms: number | null,
): SceneObjectRuntimeState => ({
  roomId: "00000000-0000-4000-8000-000000000001",
  objectKey,
  position: { xMeters: 0, yMeters: 0 },
  state: {},
  carrierCharacterId,
  intrinsicObservationExposure: "exposed",
  observationExposure: "exposed",
  containerSlots: [],
  wearableSlotKeys: [],
  massKilograms,
  gripMode: massKilograms === null ? null : "one_hand",
  supportedActionKeys: ["pick_up", "put_down"],
  projectionVisibility: "visible",
  stateVersion: 1,
  updatedAt: "2026-08-07T00:00:00.000Z",
});

describe("随身负重与拖动规则", () => {
  it("只累计角色随身物品，并让负重连续降低普通移动速度", () => {
    const actorId = "00000000-0000-4000-8000-000000000002";
    const load = carryingLoadForActor([
      state("ring", actorId, 0.02),
      state("note", actorId, 0.01),
      state("other", "00000000-0000-4000-8000-000000000003", 9),
    ], actorId, 5);
    expect(load).toMatchObject({
      objectKeys: ["note", "ring"],
      totalMassKilograms: 0.03,
      capacityKilograms: 15,
      missingPhysicalObjectKeys: [],
    });
    expect(load.loadFactor).toBeLessThan(1);
    expect(load.loadFactor).toBeGreaterThanOrEqual(0.5);
  });

  it("把缺物理资料的随身物品显式列出，不用零质量掩盖错误", () => {
    const actorId = "00000000-0000-4000-8000-000000000002";
    expect(carryingLoadForActor([state("unknown", actorId, null)], actorId, 0))
      .toMatchObject({ missingPhysicalObjectKeys: ["unknown"] });
  });

  it("拖动上限高于随身负重，但拖动始终比同负重下的普通移动更慢", () => {
    const capacity = carryingCapacityKilograms(10);
    expect(maximumDraggableMassKilograms(capacity)).toBe(capacity * 3);
    expect(draggingLoadFactor(2, 40, capacity)).toBeLessThan(0.85);
    expect(draggingLoadFactor(2, 40, capacity)).toBeGreaterThanOrEqual(0.25);
  });
});
