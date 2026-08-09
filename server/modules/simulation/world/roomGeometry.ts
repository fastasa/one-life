import {
  RoomGeometrySchema,
  type AxisAlignedRectangle,
  type Point2D,
  type RoomGeometry,
} from "./roomContracts";

type GridCell = { x: number; y: number };
type DirectedEdge = { from: Point2D; to: Point2D };

const pointKey = (point: Point2D) => `${point.xMeters},${point.yMeters}`;
const cellKey = (cell: GridCell) => `${cell.x},${cell.y}`;

const parseCellKey = (key: string): GridCell => {
  const [xText, yText] = key.split(",");
  const x = Number(xText);
  const y = Number(yText);
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    throw new Error(`非法网格坐标：${key}`);
  }
  return { x, y };
};

export const rasterizeRectangles = (parts: readonly AxisAlignedRectangle[]): Set<string> => {
  const cells = new Set<string>();
  for (const part of parts) {
    for (let x = part.xMeters; x < part.xMeters + part.widthMeters; x += 1) {
      for (let y = part.yMeters; y < part.yMeters + part.heightMeters; y += 1) {
        cells.add(cellKey({ x, y }));
      }
    }
  }
  return cells;
};

const rectanglesAreConnected = (left: AxisAlignedRectangle, right: AxisAlignedRectangle) => {
  const horizontalOverlap =
    Math.min(left.xMeters + left.widthMeters, right.xMeters + right.widthMeters) -
    Math.max(left.xMeters, right.xMeters);
  const verticalOverlap =
    Math.min(left.yMeters + left.heightMeters, right.yMeters + right.heightMeters) -
    Math.max(left.yMeters, right.yMeters);

  return (
    (horizontalOverlap > 0 && verticalOverlap >= 0) ||
    (verticalOverlap > 0 && horizontalOverlap >= 0)
  );
};

export const areRoomPartsConnected = (parts: readonly AxisAlignedRectangle[]) => {
  if (parts.length === 0) return false;

  const visited = new Set<number>([0]);
  const queue = [0];

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const currentPart = parts[current];
    if (!currentPart) continue;

    for (let index = 0; index < parts.length; index += 1) {
      if (visited.has(index)) continue;
      const candidate = parts[index];
      if (candidate && rectanglesAreConnected(currentPart, candidate)) {
        visited.add(index);
        queue.push(index);
      }
    }
  }

  return visited.size === parts.length;
};

const boundaryEdgesForCell = (cell: GridCell, cells: ReadonlySet<string>): DirectedEdge[] => {
  const { x, y } = cell;
  const edges: DirectedEdge[] = [];

  if (!cells.has(cellKey({ x, y: y - 1 }))) {
    edges.push({
      from: { xMeters: x + 1, yMeters: y },
      to: { xMeters: x, yMeters: y },
    });
  }
  if (!cells.has(cellKey({ x: x - 1, y }))) {
    edges.push({
      from: { xMeters: x, yMeters: y },
      to: { xMeters: x, yMeters: y + 1 },
    });
  }
  if (!cells.has(cellKey({ x, y: y + 1 }))) {
    edges.push({
      from: { xMeters: x, yMeters: y + 1 },
      to: { xMeters: x + 1, yMeters: y + 1 },
    });
  }
  if (!cells.has(cellKey({ x: x + 1, y }))) {
    edges.push({
      from: { xMeters: x + 1, yMeters: y + 1 },
      to: { xMeters: x + 1, yMeters: y },
    });
  }

  return edges;
};

const isCollinear = (previous: Point2D, current: Point2D, next: Point2D) =>
  (previous.xMeters === current.xMeters && current.xMeters === next.xMeters) ||
  (previous.yMeters === current.yMeters && current.yMeters === next.yMeters);

const simplifyOutline = (points: Point2D[]): Point2D[] => {
  if (points.length <= 4) return points;
  return points.filter((point, index) => {
    const previous = points[(index - 1 + points.length) % points.length];
    const next = points[(index + 1) % points.length];
    return !previous || !next || !isCollinear(previous, point, next);
  });
};

export const extractClockwiseOutline = (cells: ReadonlySet<string>): Point2D[] => {
  const edges = [...cells]
    .map(parseCellKey)
    .flatMap((cell) => boundaryEdgesForCell(cell, cells));

  if (edges.length === 0) {
    throw new Error("房间没有可提取的边界");
  }

  const outgoing = new Map<string, DirectedEdge[]>();
  for (const edge of edges) {
    const key = pointKey(edge.from);
    const current = outgoing.get(key) ?? [];
    current.push(edge);
    outgoing.set(key, current);
  }

  const start = edges
    .map((edge) => edge.from)
    .sort((left, right) =>
      left.xMeters === right.xMeters
        ? left.yMeters - right.yMeters
        : left.xMeters - right.xMeters,
    )[0];

  if (!start) throw new Error("房间边界缺少起点");

  const startKey = pointKey(start);
  const outline: Point2D[] = [start];
  const usedEdges = new Set<DirectedEdge>();
  let currentKey = startKey;

  while (true) {
    const candidates = outgoing.get(currentKey)?.filter((edge) => !usedEdges.has(edge)) ?? [];
    const edge = candidates[0];
    if (!edge) {
      throw new Error("房间外轮廓不是连续闭环");
    }

    usedEdges.add(edge);
    const nextKey = pointKey(edge.to);
    if (nextKey === startKey) break;

    outline.push(edge.to);
    currentKey = nextKey;

    if (outline.length > edges.length) {
      throw new Error("房间外轮廓追踪超出边界数量");
    }
  }

  if (usedEdges.size !== edges.length) {
    throw new Error("房间包含多个边界环或未连接区域");
  }

  return simplifyOutline(outline);
};

export const normalizeRoomParts = (
  parts: readonly AxisAlignedRectangle[],
): AxisAlignedRectangle[] => {
  const minX = Math.min(...parts.map((part) => part.xMeters));
  const minY = Math.min(...parts.map((part) => part.yMeters));
  return parts.map((part) => ({
    ...part,
    xMeters: part.xMeters - minX,
    yMeters: part.yMeters - minY,
  }));
};

export const buildRoomGeometry = (rawParts: readonly AxisAlignedRectangle[]): RoomGeometry => {
  if (rawParts.length === 0) throw new Error("房间至少需要一个矩形部件");
  const parts = normalizeRoomParts(rawParts);
  if (!areRoomPartsConnected(parts)) throw new Error("房间矩形部件必须连通");

  const cells = rasterizeRectangles(parts);
  const coordinates = [...cells].map(parseCellKey);
  const minX = Math.min(...coordinates.map((cell) => cell.x));
  const minY = Math.min(...coordinates.map((cell) => cell.y));
  const maxX = Math.max(...coordinates.map((cell) => cell.x + 1));
  const maxY = Math.max(...coordinates.map((cell) => cell.y + 1));

  return RoomGeometrySchema.parse({
    parts,
    outline: extractClockwiseOutline(cells),
    bounds: { minX, minY, maxX, maxY },
    areaSquareMeters: cells.size,
  });
};

export const roomContainsPoint = (
  geometry: RoomGeometry,
  point: Point2D,
): boolean =>
  geometry.parts.some(
    (part) =>
      point.xMeters >= part.xMeters &&
      point.xMeters <= part.xMeters + part.widthMeters &&
      point.yMeters >= part.yMeters &&
      point.yMeters <= part.yMeters + part.heightMeters,
  );
