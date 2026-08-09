import { describe, expect, it } from "vitest";

import { projectWorldLighting } from "../../../shared/rules/worldLighting";

const atShanghaiTime = (hour: number, minute = 0) => {
  const utcHour = hour - 8;
  const day = utcHour < 0 ? 4 : 5;
  const date = new Date(Date.UTC(2026, 7, day, (utcHour + 24) % 24, minute));
  return date.toISOString();
};

describe("world lighting projection", () => {
  it.each([
    [6, "dawn", 90, { x: -1, y: 0 }],
    [12, "day", 180, { x: 0, y: 1 }],
    [18, "dusk", 270, { x: 1, y: 0 }],
  ] as const)("projects %i:00 sun and shadow direction", (hour, phase, azimuth, shadow) => {
    const projection = projectWorldLighting(atShanghaiTime(hour));
    expect(projection.phase).toBe(phase);
    expect(projection.sunVisible).toBe(true);
    expect(projection.sunAzimuthDegrees).toBeCloseTo(azimuth, 6);
    expect(projection.shadowDirection.x).toBeCloseTo(shadow.x, 6);
    expect(projection.shadowDirection.y).toBeCloseTo(shadow.y, 6);
  });

  it.each([21, 0])("projects %i:00 as readable night without fake sunlight", (hour) => {
    const projection = projectWorldLighting(atShanghaiTime(hour));
    expect(projection.phase).toBe("night");
    expect(projection.sunVisible).toBe(false);
    expect(projection.directionalEnergy).toBe(0);
    expect(projection.shadowLengthMeters).toBe(0);
    expect(projection.ambientColor).not.toBe("#000000");
  });

  it("is deterministic for the same formal world time", () => {
    const worldTime = atShanghaiTime(8, 37);
    expect(projectWorldLighting(worldTime)).toEqual(projectWorldLighting(worldTime));
  });
});
