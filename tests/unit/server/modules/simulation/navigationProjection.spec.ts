import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { FIRST_ROOM_SCENE_DEFINITION } from "../../../../../server/modules/simulation/world/firstRoomScene";
import { generateRoom } from "../../../../../server/modules/simulation/world/generateRoom";
import { projectNavigation } from "../../../../../server/modules/simulation/world/navigationProjection";
import { normalizeFacingDegrees, validateCharacterPlacements } from "../../../../../server/modules/simulation/characters/spatialRules";

const createFixture = () => {
  const room = generateRoom({
    id: randomUUID(),
    templateKey: "basic_room",
    parameters: { sizeLevel: 1, regularity: 100, complexity: 0, luxury: 20 },
    seed: "first-room-v1",
  }).room;
  const scene = { roomId: room.id, ...FIRST_ROOM_SCENE_DEFINITION };
  return { room, scene };
};

const cellAt = (
  projection: ReturnType<typeof projectNavigation>,
  column: number,
  row: number,
) => projection.cells[row * projection.columns + column];

describe("第一房间导航投影", () => {
  it("生成 100×100 个 10cm 格并记录来源版本", () => {
    const { room, scene } = createFixture();
    const projection = projectNavigation(room, scene);

    expect(projection.cellSizeMeters).toBe(0.1);
    expect(projection.columns).toBe(100);
    expect(projection.rows).toBe(100);
    expect(projection.cells).toHaveLength(10_000);
    expect(projection.sourceSceneVersion).toBe(scene.sceneVersion);
    expect(projection.rulesVersion).toBe(scene.navigationRulesVersion);
  });

  it("把外墙、内部墙和家具投影为不可通行", () => {
    const { room, scene } = createFixture();
    const projection = projectNavigation(room, scene);

    expect(cellAt(projection, 0, 50)).toMatchObject({
      walkable: false,
      staticObstacleIds: ["outer_wall_west"],
    });
    expect(cellAt(projection, 50, 50)).toMatchObject({
      walkable: false,
      staticObstacleIds: ["internal_wall"],
    });
    expect(cellAt(projection, 74, 22)).toMatchObject({
      walkable: false,
      staticObstacleIds: ["movable_box"],
    });
  });

  it("按竖向机构的正式几何投影阻挡，而不是沿用横向宽高", () => {
    const { room, scene } = createFixture();
    const mechanism = scene.objects.find((object) => object.key === "mechanism");
    const projection = projectNavigation(room, scene);

    expect(mechanism?.collider).toEqual({
      shape: "rectangle",
      widthMeters: 0.6,
      heightMeters: 1.2,
    });
    expect(cellAt(projection, 13, 82)).toMatchObject({
      walkable: false,
      staticObstacleIds: ["mechanism"],
    });
    expect(cellAt(projection, 8, 88)).toMatchObject({
      walkable: true,
      staticObstacleIds: [],
    });
  });

  it("保存地表基础代价而不是角色绝对耗时", () => {
    const { room, scene } = createFixture();
    const projection = projectNavigation(room, scene);

    expect(cellAt(projection, 20, 70)).toMatchObject({
      walkable: true,
      surfaceKey: "indoor.thick_rug",
      baseMovementCost: 1.6,
    });
    expect(cellAt(projection, 60, 60)).toMatchObject({
      walkable: true,
      surfaceKey: "indoor.wood",
      baseMovementCost: 1,
    });
  });

  it("同一几何、场景和规则得到完全相同的投影哈希", () => {
    const { room, scene } = createFixture();

    const first = projectNavigation(room, scene);
    const second = projectNavigation(room, scene);
    expect(second).toEqual(first);
  });

  it("场景与房间不匹配时明确失败", () => {
    const { room, scene } = createFixture();
    expect(() => projectNavigation(room, { ...scene, roomId: randomUUID() })).toThrow(
      "场景与房间 ID 不一致",
    );
  });
});

describe("角色连续空间规则", () => {
  it("正确跨越 0/360 度边界", () => {
    expect(normalizeFacingDegrees(360)).toBe(0);
    expect(normalizeFacingDegrees(725)).toBe(5);
    expect(normalizeFacingDegrees(-15)).toBe(345);
  });

  it("接受两个出生点，并拒绝墙体占位与人物重叠", () => {
    const { room, scene } = createFixture();
    const projection = projectNavigation(room, scene);
    const valid = [
      { characterId: "player", xMeters: 1.5, yMeters: 1.5, occupancyRadiusMeters: 0.28 },
      { characterId: "autonomous", xMeters: 8.2, yMeters: 6.8, occupancyRadiusMeters: 0.28 },
    ];
    expect(() => validateCharacterPlacements(projection, valid)).not.toThrow();
    expect(() => validateCharacterPlacements(projection, [{ ...valid[0]!, xMeters: 5, yMeters: 5 }])).toThrow(/墙体/);
    expect(() => validateCharacterPlacements(projection, [valid[0]!, { ...valid[1]!, xMeters: 1.7, yMeters: 1.5 }])).toThrow(/重叠/);
  });
});
