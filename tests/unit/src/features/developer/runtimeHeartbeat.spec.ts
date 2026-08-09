import { describe, expect, it } from "vitest";

import {
  SimulationRuntimeHeartbeatSchema,
  SimulationRuntimeSnapshotSchema,
} from "../../../../../shared/contracts/simulation";
import { mergeRuntimeHeartbeat } from "../../../../../src/features/developer/runtimeHeartbeat";

const clock = (worldTime: string) => ({
  lifeId: "00000000-0000-4000-8000-000000000001",
  worldTime,
  selectedTimeScale: 1 as const,
  autoPauseDuringInteraction: false,
  automaticPauseReasons: [],
  effectiveTimeScale: 1 as const,
  fixedStepMilliseconds: 100,
  rulesVersion: 1,
  createdAt: "2026-08-06T00:00:00.000Z",
  updatedAt: worldTime,
});

const runtime = SimulationRuntimeSnapshotSchema.parse({
  clock: clock("2026-08-06T00:00:00.000Z"),
  actions: [],
  spatialStates: [],
  movementPaths: [],
  objectStates: [],
  connected: true,
});

describe("development runtime heartbeat", () => {
  it("updates only the clock when the projection version is unchanged", () => {
    const heartbeat = SimulationRuntimeHeartbeatSchema.parse({
      clock: clock("2026-08-06T00:00:01.000Z"),
      connected: true,
      projectionVersion: 1,
      activeActionSetVersion: 1,
      projection: null,
    });
    const merged = mergeRuntimeHeartbeat(runtime, heartbeat)!;
    expect(merged.clock.worldTime).toBe("2026-08-06T00:00:01.000Z");
    expect(merged.actions).toBe(runtime.actions);
    expect(merged.objectStates).toBe(runtime.objectStates);
  });

  it("replaces the runtime only when the server sends a changed active projection", () => {
    const projection = SimulationRuntimeSnapshotSchema.parse({
      ...runtime,
      clock: clock("2026-08-06T00:00:02.000Z"),
      connected: false,
    });
    const heartbeat = SimulationRuntimeHeartbeatSchema.parse({
      clock: projection.clock,
      connected: false,
      projectionVersion: 2,
      activeActionSetVersion: 2,
      projection,
    });
    expect(mergeRuntimeHeartbeat(runtime, heartbeat)).toBe(heartbeat.projection);
  });
});
