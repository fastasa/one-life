import type { NavigationProjection } from "../../../../shared/contracts/navigation";

export type GridPosition = { column: number; row: number };
export type DynamicObstacle = { xMeters: number; yMeters: number; radiusMeters: number };
export type PathfindingResult = {
  gridCells: GridPosition[];
  resolvedTarget: { xMeters: number; yMeters: number };
  points: Array<{ xMeters: number; yMeters: number; cumulativeSeconds: number }>;
  estimatedWorldSeconds: number;
};

export class PathfindingError extends Error {
  public constructor(
    public readonly reason: "outside_navigation" | "invalid_start" | "unreachable" | "already_there",
    message: string,
  ) {
    super(message);
    this.name = "PathfindingError";
  }
}

type NodeRecord = GridPosition & { g: number; h: number; f: number; sequence: number };

class MinHeap {
  private values: NodeRecord[] = [];
  public get size() { return this.values.length; }
  private earlier(first: NodeRecord, second: NodeRecord) {
    return first.f !== second.f ? first.f < second.f
      : first.h !== second.h ? first.h < second.h
        : first.row !== second.row ? first.row < second.row
          : first.column !== second.column ? first.column < second.column
            : first.sequence < second.sequence;
  }
  public push(value: NodeRecord) {
    this.values.push(value);
    let index = this.values.length - 1;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!this.earlier(this.values[index]!, this.values[parent]!)) break;
      [this.values[index], this.values[parent]] = [this.values[parent]!, this.values[index]!];
      index = parent;
    }
  }
  public pop(): NodeRecord | undefined {
    const root = this.values[0];
    const last = this.values.pop();
    if (!root || !last || this.values.length === 0) return root;
    this.values[0] = last;
    let index = 0;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      let smallest = index;
      if (left < this.values.length && this.earlier(this.values[left]!, this.values[smallest]!)) smallest = left;
      if (right < this.values.length && this.earlier(this.values[right]!, this.values[smallest]!)) smallest = right;
      if (smallest === index) break;
      [this.values[index], this.values[smallest]] = [this.values[smallest]!, this.values[index]!];
      index = smallest;
    }
    return root;
  }
}

const keyOf = ({ column, row }: GridPosition) => `${column},${row}`;

export const navigationFootprintIsClear = (input: {
  projection: NavigationProjection;
  center: { xMeters: number; yMeters: number };
  radiusMeters: number;
  dynamicObstacles?: DynamicObstacle[];
}) => {
  const { projection } = input;
  const cellAtPoint = (point: { xMeters: number; yMeters: number }) => {
    const column = Math.floor((point.xMeters - projection.originXMeters) / projection.cellSizeMeters);
    const row = Math.floor((point.yMeters - projection.originYMeters) / projection.cellSizeMeters);
    return column >= 0 && row >= 0 && column < projection.columns && row < projection.rows
      ? projection.cells[row * projection.columns + column]
      : null;
  };
  const staticClear = [
    input.center,
    ...Array.from({ length: 16 }, (_, index) => {
      const angle = index * Math.PI * 2 / 16;
      return {
        xMeters: input.center.xMeters + Math.cos(angle) * input.radiusMeters,
        yMeters: input.center.yMeters + Math.sin(angle) * input.radiusMeters,
      };
    }),
  ].every((point) => cellAtPoint(point)?.walkable === true);
  return staticClear && !(input.dynamicObstacles ?? []).some((obstacle) =>
    Math.hypot(input.center.xMeters - obstacle.xMeters, input.center.yMeters - obstacle.yMeters)
      < input.radiusMeters + obstacle.radiusMeters,
  );
};

/**
 * 只用于显式“脱离卡点”：从非法当前位置附近寻找最近的完整合法占位。
 * 正常寻路不得调用它跳过起点校验，返回距离也被严格限制，避免变成传送能力。
 */
export const findNearestClearPosition = (input: {
  projection: NavigationProjection;
  start: { xMeters: number; yMeters: number };
  actorRadiusMeters: number;
  dynamicObstacles?: DynamicObstacle[];
  maxDistanceMeters: number;
}) => {
  const { projection } = input;
  const candidates = projection.cells
    .filter((cell) => cell.walkable)
    .map((cell) => ({
      column: cell.column,
      row: cell.row,
      xMeters: projection.originXMeters + (cell.column + 0.5) * projection.cellSizeMeters,
      yMeters: projection.originYMeters + (cell.row + 0.5) * projection.cellSizeMeters,
    }))
    .map((candidate) => ({
      ...candidate,
      distanceMeters: Math.hypot(
        candidate.xMeters - input.start.xMeters,
        candidate.yMeters - input.start.yMeters,
      ),
    }))
    .filter((candidate) => candidate.distanceMeters <= input.maxDistanceMeters + 1e-9)
    .sort((first, second) => first.distanceMeters - second.distanceMeters
      || first.row - second.row
      || first.column - second.column);
  for (const candidate of candidates) {
    if (navigationFootprintIsClear({
      projection,
      center: candidate,
      radiusMeters: input.actorRadiusMeters,
      ...(input.dynamicObstacles ? { dynamicObstacles: input.dynamicObstacles } : {}),
    })) {
      return {
        xMeters: candidate.xMeters,
        yMeters: candidate.yMeters,
        distanceMeters: candidate.distanceMeters,
      };
    }
  }
  throw new PathfindingError("unreachable", "当前位置两米内没有可用于脱离卡点的站立位置");
};

export const findLowestTimePath = (input: {
  projection: NavigationProjection;
  start: { xMeters: number; yMeters: number };
  target: { xMeters: number; yMeters: number };
  actorRadiusMeters: number;
  speedMetersPerSecond: number;
  dynamicObstacles?: DynamicObstacle[];
  additionalFootprints?: Array<{
    offsetXMeters: number;
    offsetYMeters: number;
    radiusMeters: number;
  }>;
  targetPositionIsAllowed?: (position: { xMeters: number; yMeters: number }) => boolean;
}): PathfindingResult => {
  const { projection } = input;
  if (input.speedMetersPerSecond <= 0) throw new PathfindingError("unreachable", "角色当前速度必须大于零");
  const gridAt = (point: { xMeters: number; yMeters: number }): GridPosition | null => {
    const column = Math.floor((point.xMeters - projection.originXMeters) / projection.cellSizeMeters);
    const row = Math.floor((point.yMeters - projection.originYMeters) / projection.cellSizeMeters);
    return column >= 0 && row >= 0 && column < projection.columns && row < projection.rows
      ? { column, row }
      : null;
  };
  const cellAt = (position: GridPosition) => projection.cells[position.row * projection.columns + position.column];
  const centerOf = (position: GridPosition) => ({
    xMeters: projection.originXMeters + (position.column + 0.5) * projection.cellSizeMeters,
    yMeters: projection.originYMeters + (position.row + 0.5) * projection.cellSizeMeters,
  });
  const pointStaticWalkable = (point: { xMeters: number; yMeters: number }) => {
    const position = gridAt(point);
    return Boolean(position && cellAt(position)?.walkable);
  };
  const footprintsAt = (center: { xMeters: number; yMeters: number }) => [
    { center, radiusMeters: input.actorRadiusMeters },
    ...(input.additionalFootprints ?? []).map((footprint) => ({
      center: {
        xMeters: center.xMeters + footprint.offsetXMeters,
        yMeters: center.yMeters + footprint.offsetYMeters,
      },
      radiusMeters: footprint.radiusMeters,
    })),
  ];
  const dynamicallyClear = (center: { xMeters: number; yMeters: number }) =>
    footprintsAt(center).every((footprint) => !(input.dynamicObstacles ?? []).some((obstacle) =>
      Math.hypot(footprint.center.xMeters - obstacle.xMeters, footprint.center.yMeters - obstacle.yMeters)
        < footprint.radiusMeters + obstacle.radiusMeters,
    ));
  const footprintStaticClear = (center: { xMeters: number; yMeters: number }) =>
    footprintsAt(center).every((footprint) => [
      footprint.center,
      ...Array.from({ length: 16 }, (_, index) => {
        const angle = (index * Math.PI * 2) / 16;
        return {
          xMeters: footprint.center.xMeters + Math.cos(angle) * footprint.radiusMeters,
          yMeters: footprint.center.yMeters + Math.sin(angle) * footprint.radiusMeters,
        };
      }),
    ].every(pointStaticWalkable));
  const clearanceCache = new Map<string, boolean>();
  const cellClear = (position: GridPosition) => {
    const cacheKey = keyOf(position);
    const cached = clearanceCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const center = centerOf(position);
    const clear = footprintStaticClear(center) && dynamicallyClear(center);
    clearanceCache.set(cacheKey, clear);
    return clear;
  };

  const startCell = gridAt(input.start);
  const requestedTargetCell = gridAt(input.target);
  if (!startCell || !requestedTargetCell) {
    throw new PathfindingError("outside_navigation", "起点或目标点超出导航投影范围");
  }
  if (!cellClear(startCell)) throw new PathfindingError("invalid_start", "角色当前站位不在可通行区域");
  if (Math.hypot(input.start.xMeters - input.target.xMeters, input.start.yMeters - input.target.yMeters) < 0.01) {
    throw new PathfindingError("already_there", "角色已经位于目标位置");
  }

  const resolveTargetCell = () => {
    const allowed = (position: GridPosition) => cellClear(position)
      && (input.targetPositionIsAllowed?.(centerOf(position)) ?? true);
    if (allowed(requestedTargetCell)) return requestedTargetCell;
    const queue: GridPosition[] = [requestedTargetCell];
    const visited = new Set([keyOf(requestedTargetCell)]);
    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index]!;
      const neighbors = [
        { column: current.column + 1, row: current.row },
        { column: current.column, row: current.row + 1 },
        { column: current.column - 1, row: current.row },
        { column: current.column, row: current.row - 1 },
        { column: current.column + 1, row: current.row + 1 },
        { column: current.column - 1, row: current.row + 1 },
        { column: current.column - 1, row: current.row - 1 },
        { column: current.column + 1, row: current.row - 1 },
      ].filter((position) => position.column >= 0 && position.row >= 0 && position.column < projection.columns && position.row < projection.rows);
      for (const neighbor of neighbors) {
        const key = keyOf(neighbor);
        if (visited.has(key)) continue;
        visited.add(key);
        if (allowed(neighbor)) return neighbor;
        queue.push(neighbor);
      }
    }
    throw new PathfindingError("unreachable", "目标附近没有可站立位置");
  };
  const targetCell = resolveTargetCell();

  const minimumSurfaceCost = Math.min(...projection.cells.filter((cell) => cell.walkable).map((cell) => cell.baseMovementCost));
  const heuristic = (position: GridPosition) => {
    const dx = Math.abs(position.column - targetCell.column);
    const dy = Math.abs(position.row - targetCell.row);
    const diagonal = Math.min(dx, dy);
    const straight = Math.max(dx, dy) - diagonal;
    return (diagonal * Math.SQRT2 + straight) * projection.cellSizeMeters * minimumSurfaceCost / input.speedMetersPerSecond;
  };
  const open = new MinHeap();
  const gScore = new Map<string, number>([[keyOf(startCell), 0]]);
  const cameFrom = new Map<string, GridPosition>();
  let sequence = 0;
  const startH = heuristic(startCell);
  open.push({ ...startCell, g: 0, h: startH, f: startH, sequence: sequence++ });
  const directions = [-1, 0, 1].flatMap((row) => [-1, 0, 1]
    .filter((column) => column !== 0 || row !== 0)
    .map((column) => ({ column, row })));
  let found = false;
  while (open.size > 0) {
    const current = open.pop()!;
    const currentKey = keyOf(current);
    if (current.g > (gScore.get(currentKey) ?? Number.POSITIVE_INFINITY) + 1e-12) continue;
    if (current.column === targetCell.column && current.row === targetCell.row) {
      found = true;
      break;
    }
    for (const direction of directions) {
      const neighbor = { column: current.column + direction.column, row: current.row + direction.row };
      if (neighbor.column < 0 || neighbor.row < 0 || neighbor.column >= projection.columns || neighbor.row >= projection.rows || !cellClear(neighbor)) continue;
      if (direction.column !== 0 && direction.row !== 0) {
        if (!cellClear({ column: current.column + direction.column, row: current.row })
          || !cellClear({ column: current.column, row: current.row + direction.row })) continue;
      }
      const stepDistance = projection.cellSizeMeters * (direction.column !== 0 && direction.row !== 0 ? Math.SQRT2 : 1);
      const destination = cellAt(neighbor)!;
      const tentative = current.g + stepDistance * destination.baseMovementCost / input.speedMetersPerSecond;
      const neighborKey = keyOf(neighbor);
      if (tentative + 1e-12 >= (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) continue;
      cameFrom.set(neighborKey, { column: current.column, row: current.row });
      gScore.set(neighborKey, tentative);
      const h = heuristic(neighbor);
      open.push({ ...neighbor, g: tentative, h, f: tentative + h, sequence: sequence++ });
    }
  }
  if (!found) throw new PathfindingError("unreachable", "起点与目标之间不存在可通行路线");

  const gridCells: GridPosition[] = [targetCell];
  while (keyOf(gridCells[0]!) !== keyOf(startCell)) {
    const previous = cameFrom.get(keyOf(gridCells[0]!));
    if (!previous) throw new PathfindingError("unreachable", "路线回溯失败");
    gridCells.unshift(previous);
  }
  const resolvedTarget = cellClear(requestedTargetCell)
    && footprintStaticClear(input.target)
    && dynamicallyClear(input.target)
    && (input.targetPositionIsAllowed?.(input.target) ?? true)
    ? input.target
    : centerOf(targetCell);

  const raw = [input.start, ...gridCells.slice(1).map(centerOf), resolvedTarget];
  const points: PathfindingResult["points"] = [{ ...raw[0]!, cumulativeSeconds: 0 }];
  let cumulativeSeconds = 0;
  let previousDirection = "";
  let previousCost = -1;
  for (let index = 1; index < raw.length; index += 1) {
    const previous = raw[index - 1]!;
    const current = raw[index]!;
    const cell = cellAt(gridCells[Math.min(index, gridCells.length - 1)]!)!;
    const dx = current.xMeters - previous.xMeters;
    const dy = current.yMeters - previous.yMeters;
    cumulativeSeconds += Math.hypot(dx, dy) * cell.baseMovementCost / input.speedMetersPerSecond;
    const direction = `${Math.sign(dx)},${Math.sign(dy)}`;
    const isLast = index === raw.length - 1;
    if (isLast || (previousDirection && (direction !== previousDirection || cell.baseMovementCost !== previousCost))) {
      points.push({ ...previous, cumulativeSeconds: cumulativeSeconds - Math.hypot(dx, dy) * cell.baseMovementCost / input.speedMetersPerSecond });
    }
    if (isLast) points.push({ ...current, cumulativeSeconds });
    previousDirection = direction;
    previousCost = cell.baseMovementCost;
  }
  const uniquePoints = points.filter((point, index) => index === 0 || point.xMeters !== points[index - 1]!.xMeters || point.yMeters !== points[index - 1]!.yMeters);
  if (uniquePoints.length < 2 || cumulativeSeconds <= 0) throw new PathfindingError("already_there", "路线没有产生有效位移");
  return { gridCells, resolvedTarget, points: uniquePoints, estimatedWorldSeconds: cumulativeSeconds };
};
