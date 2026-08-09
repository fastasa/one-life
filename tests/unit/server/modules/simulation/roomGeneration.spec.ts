import { describe, expect, it } from "vitest";

import {
  areRoomPartsConnected,
  generateRoom,
  roomContainsPoint,
  type GenerateRoomRequest,
  type Point2D,
} from "../../../../../server/modules/simulation";

const firstRoomRequest: GenerateRoomRequest = {
  id: "00000000-0000-4000-8000-000000000010",
  templateKey: "basic_room",
  parameters: {
    sizeLevel: 1,
    regularity: 100,
    complexity: 0,
    luxury: 20,
  },
  seed: "first-room-v1",
};

const polygonSignedArea = (points: readonly Point2D[]) =>
  points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    if (!next) return sum;
    return sum + point.xMeters * next.yMeters - next.xMeters * point.yMeters;
  }, 0) / 2;

describe("房间模板生成", () => {
  it("一级大小、满规整度、零复杂度生成 10×10 正方形", () => {
    const { room, receipt } = generateRoom(firstRoomRequest);

    expect(room.geometry.parts).toEqual([
      {
        id: "main",
        xMeters: 0,
        yMeters: 0,
        widthMeters: 10,
        heightMeters: 10,
      },
    ]);
    expect(room.geometry.areaSquareMeters).toBe(100);
    expect(room.geometry.bounds).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 });
    expect(room.geometry.outline).toEqual([
      { xMeters: 0, yMeters: 0 },
      { xMeters: 0, yMeters: 10 },
      { xMeters: 10, yMeters: 10 },
      { xMeters: 10, yMeters: 0 },
    ]);
    expect(polygonSignedArea(room.geometry.outline)).toBeLessThan(0);
    expect(room.finishTier).toBe("simple");
    expect(receipt.resultHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("相同模板、参数、种子和版本得到完全相同的结果", () => {
    expect(generateRoom(firstRoomRequest)).toEqual(generateRoom(firstRoomRequest));
  });

  it("较低规整度和较高复杂度生成相连复合形状", () => {
    const request: GenerateRoomRequest = {
      ...firstRoomRequest,
      parameters: {
        sizeLevel: 1,
        regularity: 45,
        complexity: 55,
        luxury: 20,
      },
      seed: "irregular-room-example",
    };
    const { room } = generateRoom(request);

    expect(room.geometry.parts.length).toBeGreaterThanOrEqual(3);
    expect(areRoomPartsConnected(room.geometry.parts)).toBe(true);
    expect(room.geometry.areaSquareMeters).toBeGreaterThanOrEqual(70);
    expect(room.geometry.areaSquareMeters).toBeLessThanOrEqual(130);
    expect(room.geometry.outline.length).toBeGreaterThan(4);
    expect(polygonSignedArea(room.geometry.outline)).toBeLessThan(0);

    const outsidePointWithinBounds = (() => {
      for (let x = 0.5; x < room.geometry.bounds.maxX; x += 1) {
        for (let y = 0.5; y < room.geometry.bounds.maxY; y += 1) {
          const point = { xMeters: x, yMeters: y };
          if (!roomContainsPoint(room.geometry, point)) return point;
        }
      }
      return null;
    })();
    expect(outsidePointWithinBounds).not.toBeNull();
  });

  it("允许不同种子生成不同的合规轮廓", () => {
    const base = {
      ...firstRoomRequest,
      parameters: {
        sizeLevel: 1 as const,
        regularity: 45,
        complexity: 55,
        luxury: 20,
      },
    };
    const first = generateRoom({ ...base, seed: "shape-a" });
    const second = generateRoom({ ...base, seed: "shape-b" });

    expect(first.room.geometry).not.toEqual(second.room.geometry);
  });

  it("满规整度覆盖外轮廓复杂度并给出可见警告", () => {
    const { room, receipt } = generateRoom({
      ...firstRoomRequest,
      parameters: { ...firstRoomRequest.parameters, complexity: 100 },
    });

    expect(room.geometry.parts).toHaveLength(1);
    expect(room.geometry.areaSquareMeters).toBe(100);
    expect(receipt.warnings).toEqual(["规整度为 100，第一版外轮廓复杂度不会生效"]);
  });

  it("拒绝未知模板、越界参数和空种子", () => {
    expect(() =>
      generateRoom({ ...firstRoomRequest, templateKey: "invented_room" }),
    ).toThrow();
    expect(() =>
      generateRoom({
        ...firstRoomRequest,
        parameters: { ...firstRoomRequest.parameters, regularity: 101 },
      }),
    ).toThrow();
    expect(() => generateRoom({ ...firstRoomRequest, seed: "" })).toThrow();
  });

  it("跨大小、规整度、复杂度和种子组合保持几何约束", () => {
    const sizeLevels = [1, 2, 3, 4, 5] as const;
    const regularities = [0, 20, 45, 80, 100] as const;
    const complexities = [0, 25, 55, 100] as const;
    const seeds = ["alpha", "beta", "gamma"] as const;

    for (const sizeLevel of sizeLevels) {
      const nominalSide = 5 + sizeLevel * 5;
      const nominalArea = nominalSide ** 2;

      for (const regularity of regularities) {
        for (const complexity of complexities) {
          for (const seed of seeds) {
            const { room } = generateRoom({
              ...firstRoomRequest,
              parameters: { sizeLevel, regularity, complexity, luxury: 50 },
              seed: `${sizeLevel}-${regularity}-${complexity}-${seed}`,
            });

            expect(areRoomPartsConnected(room.geometry.parts)).toBe(true);
            expect(room.geometry.areaSquareMeters).toBeGreaterThanOrEqual(nominalArea * 0.7);
            expect(room.geometry.areaSquareMeters).toBeLessThanOrEqual(nominalArea * 1.3);
            expect(room.geometry.bounds.minX).toBe(0);
            expect(room.geometry.bounds.minY).toBe(0);
            expect(room.geometry.outline.length).toBeGreaterThanOrEqual(4);
            expect(polygonSignedArea(room.geometry.outline)).toBeLessThan(0);

            const main = room.geometry.parts[0];
            expect(main).toBeDefined();
            if (main) {
              expect(
                roomContainsPoint(room.geometry, {
                  xMeters: main.xMeters + main.widthMeters / 2,
                  yMeters: main.yMeters + main.heightMeters / 2,
                }),
              ).toBe(true);
            }
          }
        }
      }
    }
  });
});
