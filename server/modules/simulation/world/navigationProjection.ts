import { createHash } from "node:crypto";

import {
  NavigationProjectionSchema,
  type NavigationCell,
  type NavigationProjection,
} from "../../../../shared/contracts/navigation";
import type {
  RoomScene,
  SceneObject,
  SurfaceRegion,
} from "../../../../shared/contracts/scene";
import type { Point2D, RoomInstance } from "../../../../shared/contracts/world";
import { roomContainsPoint } from "./roomGeometry";

const CELL_SIZE_METERS = 0.1 as const;
const MAX_PROJECTION_CACHE_ENTRIES = 32;
const projectionCache = new Map<string, NavigationProjection>();

const hashJson = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const pointInPolygon = (point: Point2D, polygon: readonly Point2D[]) => {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current++) {
    const left = polygon[current];
    const right = polygon[previous];
    if (!left || !right) continue;

    const crosses =
      left.yMeters > point.yMeters !== right.yMeters > point.yMeters &&
      point.xMeters <
        ((right.xMeters - left.xMeters) * (point.yMeters - left.yMeters)) /
          (right.yMeters - left.yMeters) +
          left.xMeters;
    if (crosses) inside = !inside;
  }
  return inside;
};

const rotateIntoObjectSpace = (point: Point2D, object: SceneObject): Point2D => {
  const radians = (-object.rotationDegrees * Math.PI) / 180;
  const x = point.xMeters - object.position.xMeters;
  const y = point.yMeters - object.position.yMeters;
  return {
    xMeters: x * Math.cos(radians) - y * Math.sin(radians),
    yMeters: x * Math.sin(radians) + y * Math.cos(radians),
  };
};

const objectContainsPoint = (object: SceneObject, point: Point2D) => {
  const local = rotateIntoObjectSpace(point, object);
  const collider = object.collider;
  if (collider.shape === "circle") {
    return Math.hypot(local.xMeters, local.yMeters) <= collider.radiusMeters;
  }
  if (collider.shape === "rectangle") {
    return (
      Math.abs(local.xMeters) <= collider.widthMeters / 2 &&
      Math.abs(local.yMeters) <= collider.heightMeters / 2
    );
  }
  return pointInPolygon(local, collider.points);
};

const resolveSurface = (
  surfaces: readonly SurfaceRegion[],
  point: Point2D,
): SurfaceRegion | undefined => {
  let selected: SurfaceRegion | undefined;
  for (const surface of surfaces) {
    if (pointInPolygon(point, surface.polygon)) selected = surface;
  }
  return selected;
};

export const projectNavigation = (
  room: RoomInstance,
  scene: RoomScene,
): NavigationProjection => {
  if (scene.roomId !== room.id) throw new Error("场景与房间 ID 不一致");

  // 房间几何、场景版本、物件位置/持有状态相同就必然得到同一投影。
  // 该缓存避免每次玩家点击都重新构建并校验 10,000 个导航单元格。
  const cacheKey = hashJson({ room, scene });
  const cached = projectionCache.get(cacheKey);
  if (cached) {
    projectionCache.delete(cacheKey);
    projectionCache.set(cacheKey, cached);
    return cached;
  }

  const { bounds } = room.geometry;
  const columns = Math.ceil((bounds.maxX - bounds.minX) / CELL_SIZE_METERS);
  const rows = Math.ceil((bounds.maxY - bounds.minY) / CELL_SIZE_METERS);
  const cells: NavigationCell[] = [];
  const navigableObjects = scene.objects.filter(
    (object) => object.navigationEffect !== "none"
      && typeof object.state.carrierCharacterId !== "string"
      && typeof object.state.movingByCharacterId !== "string",
  );

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const point = {
        xMeters: bounds.minX + (column + 0.5) * CELL_SIZE_METERS,
        yMeters: bounds.minY + (row + 0.5) * CELL_SIZE_METERS,
      };
      const insideRoom = roomContainsPoint(room.geometry, point);
      const surface = resolveSurface(scene.surfaces, point);
      const affectingObjects = navigableObjects.filter((object) => objectContainsPoint(object, point));
      const blocked = affectingObjects.some((object) => object.navigationEffect === "blocked");
      const objectCost = affectingObjects
        .filter((object) => object.navigationEffect === "cost")
        .reduce((cost, object) => cost * object.movementCostMultiplier, 1);

      cells.push({
        column,
        row,
        walkable: insideRoom && Boolean(surface) && !blocked,
        surfaceKey: surface?.surfaceKey ?? "outside",
        baseMovementCost: (surface?.baseMovementCost ?? 1) * objectCost,
        elevationMeters: surface?.elevationMeters ?? 0,
        staticObstacleIds: affectingObjects.map((object) => object.key).sort(),
        hazardKeys: [...(surface?.hazardKeys ?? [])].sort(),
      });
    }
  }

  const sourceGeometryHash = hashJson(room.geometry);
  const projectionBase = {
    roomId: room.id,
    cellSizeMeters: CELL_SIZE_METERS,
    columns,
    rows,
    originXMeters: bounds.minX,
    originYMeters: bounds.minY,
    sourceGeometryHash,
    sourceSceneVersion: scene.sceneVersion,
    rulesVersion: scene.navigationRulesVersion,
    cells,
  };

  const projection = NavigationProjectionSchema.parse({
    ...projectionBase,
    projectionHash: hashJson(projectionBase),
  });
  projectionCache.set(cacheKey, projection);
  if (projectionCache.size > MAX_PROJECTION_CACHE_ENTRIES) {
    const oldestKey = projectionCache.keys().next().value;
    if (oldestKey) projectionCache.delete(oldestKey);
  }
  return projection;
};
