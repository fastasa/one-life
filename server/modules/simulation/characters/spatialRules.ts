import type { NavigationProjection } from "../../../../shared/contracts/navigation";

export type CharacterPlacementInput = {
  characterId: string;
  xMeters: number;
  yMeters: number;
  occupancyRadiusMeters: number;
};

export const normalizeFacingDegrees = (degrees: number) => {
  if (!Number.isFinite(degrees)) throw new Error("朝向必须是有限数值");
  return ((degrees % 360) + 360) % 360;
};

const cellAt = (projection: NavigationProjection, xMeters: number, yMeters: number) => {
  const column = Math.floor((xMeters - projection.originXMeters) / projection.cellSizeMeters);
  const row = Math.floor((yMeters - projection.originYMeters) / projection.cellSizeMeters);
  if (column < 0 || row < 0 || column >= projection.columns || row >= projection.rows) return null;
  return projection.cells[row * projection.columns + column] ?? null;
};

export const validateCharacterPlacements = (
  projection: NavigationProjection,
  placements: readonly CharacterPlacementInput[],
) => {
  for (const placement of placements) {
    const sampleAngles = Array.from({ length: 16 }, (_, index) => (index * Math.PI * 2) / 16);
    const samples = [
      { x: placement.xMeters, y: placement.yMeters },
      ...sampleAngles.map((angle) => ({
        x: placement.xMeters + Math.cos(angle) * placement.occupancyRadiusMeters,
        y: placement.yMeters + Math.sin(angle) * placement.occupancyRadiusMeters,
      })),
    ];
    if (samples.some((sample) => !cellAt(projection, sample.x, sample.y)?.walkable)) {
      throw new Error(`角色 ${placement.characterId} 的占位圆与墙体或房间边界重叠`);
    }
  }

  for (let firstIndex = 0; firstIndex < placements.length; firstIndex += 1) {
    const first = placements[firstIndex];
    if (!first) continue;
    for (let secondIndex = firstIndex + 1; secondIndex < placements.length; secondIndex += 1) {
      const second = placements[secondIndex];
      if (!second) continue;
      const distance = Math.hypot(first.xMeters - second.xMeters, first.yMeters - second.yMeters);
      if (distance < first.occupancyRadiusMeters + second.occupancyRadiusMeters) {
        throw new Error(`角色 ${first.characterId} 与 ${second.characterId} 的占位圆重叠`);
      }
    }
  }
};
