import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { NavigationProjection } from "../../../../../shared/contracts/navigation";
import { FIRST_ROOM_SCENE_DEFINITION } from "../../../../../server/modules/simulation/world/firstRoomScene";
import { generateRoom } from "../../../../../server/modules/simulation/world/generateRoom";
import { projectNavigation } from "../../../../../server/modules/simulation/world/navigationProjection";
import {
  findLowestTimePath,
  findNearestClearPosition,
  PathfindingError,
} from "../../../../../server/modules/simulation/navigation/pathfinding";

const manualProjection = (
  columns: number,
  rows: number,
  configure: (column: number, row: number) => { walkable?: boolean; cost?: number } = () => ({}),
): NavigationProjection => ({
  roomId: randomUUID(), cellSizeMeters: 0.1, columns, rows,
  originXMeters: 0, originYMeters: 0,
  sourceGeometryHash: "a".repeat(64), sourceSceneVersion: 1, rulesVersion: 1,
  projectionHash: "b".repeat(64),
  cells: Array.from({ length: columns * rows }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const setting = configure(column, row);
    return {
      column, row, walkable: setting.walkable ?? true,
      surfaceKey: setting.cost && setting.cost > 1 ? "high_cost" : "plain",
      baseMovementCost: setting.cost ?? 1, elevationMeters: 0,
      staticObstacleIds: setting.walkable === false ? ["wall"] : [], hazardKeys: [],
    };
  }),
});

describe("八方向最低预计耗时 A*", () => {
  it("同一输入得到稳定路线，并绕开第一房间墙体与家具", () => {
    const room = generateRoom({ id: randomUUID(), templateKey: "basic_room", parameters: { sizeLevel: 1, regularity: 100, complexity: 0, luxury: 20 }, seed: "first-room-v1" }).room;
    const projection = projectNavigation(room, { roomId: room.id, ...FIRST_ROOM_SCENE_DEFINITION });
    const input = { projection, start: { xMeters: 1.5, yMeters: 1.5 }, target: { xMeters: 8.8, yMeters: 8.8 }, actorRadiusMeters: 0.28, speedMetersPerSecond: 1.4 };
    const first = findLowestTimePath(input);
    const second = findLowestTimePath(input);
    expect(second).toEqual(first);
    expect(first.gridCells.length).toBeGreaterThan(50);
    expect(first.points.length).toBeLessThan(first.gridCells.length);
    expect(first.gridCells.every((position) => projection.cells[position.row * projection.columns + position.column]?.walkable)).toBe(true);
    expect(first.estimatedWorldSeconds).toBeGreaterThan(0);
  });

  it("按预计耗时绕开高代价捷径，而不是只求几何最短", () => {
    const projection = manualProjection(7, 3, (column, row) => ({ cost: row === 1 && column > 0 && column < 6 ? 10 : 1 }));
    const path = findLowestTimePath({
      projection,
      start: { xMeters: 0.05, yMeters: 0.15 },
      target: { xMeters: 0.65, yMeters: 0.15 },
      actorRadiusMeters: 0.01,
      speedMetersPerSecond: 1,
    });
    expect(path.gridCells.some((cell) => cell.row !== 1)).toBe(true);
    expect(path.gridCells.filter((cell) => cell.row === 1 && cell.column > 0 && cell.column < 6).length).toBeLessThan(5);
  });

  it("禁止从两堵正交墙之间斜穿墙角", () => {
    const projection = manualProjection(3, 3, (column, row) => ({ walkable: !((column === 1 && row === 0) || (column === 0 && row === 1)) }));
    expect(() => findLowestTimePath({
      projection,
      start: { xMeters: 0.05, yMeters: 0.05 },
      target: { xMeters: 0.15, yMeters: 0.15 },
      actorRadiusMeters: 0.01,
      speedMetersPerSecond: 1,
    })).toThrow(PathfindingError);
  });

  it("目标被占用时用洪水搜索解析到最近可站格，并拒绝房间外目标", () => {
    const projection = manualProjection(5, 5, (column, row) => ({ walkable: !(column === 3 && row === 3) }));
    const path = findLowestTimePath({
      projection, start: { xMeters: 0.05, yMeters: 0.05 },
      target: { xMeters: 0.35, yMeters: 0.35 }, actorRadiusMeters: 0.01, speedMetersPerSecond: 1,
    });
    expect(path.resolvedTarget).not.toEqual({ xMeters: 0.35, yMeters: 0.35 });
    expect(() => findLowestTimePath({
      projection, start: { xMeters: 0.05, yMeters: 0.05 },
      target: { xMeters: 2, yMeters: 2 }, actorRadiusMeters: 0.01, speedMetersPerSecond: 1,
    })).toThrow(/超出/);
  });

  it("把非法起点与普通不可达分开，并只允许显式脱离卡点寻找最近合法占位", () => {
    const projection = manualProjection(9, 9, (column, row) => ({ walkable: column !== 4 || row !== 4 }));
    try {
      findLowestTimePath({
        projection,
        start: { xMeters: 0.45, yMeters: 0.45 },
        target: { xMeters: 0.75, yMeters: 0.75 },
        actorRadiusMeters: 0.01,
        speedMetersPerSecond: 1,
      });
      throw new Error("非法起点没有被拒绝");
    } catch (error) {
      expect(error).toBeInstanceOf(PathfindingError);
      expect((error as PathfindingError).reason).toBe("invalid_start");
    }
    const recovered = findNearestClearPosition({
      projection,
      start: { xMeters: 0.45, yMeters: 0.45 },
      actorRadiusMeters: 0.01,
      maxDistanceMeters: 0.2,
    });
    expect(recovered.xMeters).toBeCloseTo(0.45, 8);
    expect(recovered.yMeters).toBeCloseTo(0.35, 8);
    expect(recovered.distanceMeters).toBeCloseTo(0.1, 8);
  });

  it("目标约束只改变落点，不把有效起点误判为阻挡", () => {
    const projection = manualProjection(8, 5);
    const path = findLowestTimePath({
      projection,
      start: { xMeters: 0.05, yMeters: 0.25 },
      target: { xMeters: 0.35, yMeters: 0.25 },
      actorRadiusMeters: 0.01,
      speedMetersPerSecond: 1,
      targetPositionIsAllowed: (position) => position.xMeters >= 0.55,
    });
    expect(path.resolvedTarget.xMeters).toBeCloseTo(0.55, 8);
  });
});
