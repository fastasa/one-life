import {
  ObservableDescriptionLineSchema,
  ObservationPlacementSchema,
  type ObservableDescriptionLine,
  type ObservationPlacement,
} from "../../../../shared/contracts/perception";
import type { SceneObject, SceneObjectRuntimeState } from "../../../../shared/contracts/scene";

const POSITION_WORDS = /(?:地面|地上|墙边|墙上|抽屉里|柜内|口袋|身上|手上|手中|脚边|房间[东南西北])/u;
const OBSERVER_META_WORDS = /(?:可以确认|看起来像|似乎|清楚可见|清晰可见|能够看清|可以看清|都能看清|能够辨认|可以辨认|清晰可辨|可见)/u;
const VAGUE_DETAIL_WORDS = /(?:明显|细小|微小|细纹|刻痕)/u;
const WALL_SIDE_MAX_GAP_METERS = 0.65;

/**
 * 外貌协议的代码硬约束：目录只能描述实体本身，不能夹带当前位置、观察者口吻
 * 或没有说明具体形状的模糊占位词。
 */
export const assertObservableDescriptionProtocol = (
  lines: readonly ObservableDescriptionLine[],
  source: string,
  options: { requirePresence?: boolean } = {},
): void => {
  if ((options.requirePresence ?? true) && lines.length > 0 && !lines.some((line) => line.kind === "presence")) {
    throw new Error(`${source} 缺少可与位置组合的 presence 外貌资料`);
  }
  for (const rawLine of lines) {
    const line = ObservableDescriptionLineSchema.parse(rawLine);
    if (POSITION_WORDS.test(line.text)) {
      throw new Error(`${source} 的外貌资料写死了位置：${line.text}`);
    }
    if (OBSERVER_META_WORDS.test(line.text)) {
      throw new Error(`${source} 使用了观察者口吻而非直接事实：${line.text}`);
    }
    if (VAGUE_DETAIL_WORDS.test(line.text)) {
      throw new Error(`${source} 使用了未具体说明的模糊细节：${line.text}`);
    }
  }
};

export const composeObservationFacts = (
  lines: readonly ObservableDescriptionLine[],
  placement: ObservationPlacement | null,
): string[] => lines.map((line) => line.kind === "presence" && placement
  ? `${placement.text}${placement.connector}${line.text}`
  : line.text);

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

const objectBounds = (object: SceneObject): Bounds => {
  const { xMeters, yMeters } = object.position;
  const rotation = object.rotationDegrees * Math.PI / 180;
  if (object.collider.shape === "circle") {
    return {
      minX: xMeters - object.collider.radiusMeters,
      minY: yMeters - object.collider.radiusMeters,
      maxX: xMeters + object.collider.radiusMeters,
      maxY: yMeters + object.collider.radiusMeters,
    };
  }
  const localPoints = object.collider.shape === "rectangle"
    ? [
        { xMeters: -object.collider.widthMeters / 2, yMeters: -object.collider.heightMeters / 2 },
        { xMeters: object.collider.widthMeters / 2, yMeters: -object.collider.heightMeters / 2 },
        { xMeters: object.collider.widthMeters / 2, yMeters: object.collider.heightMeters / 2 },
        { xMeters: -object.collider.widthMeters / 2, yMeters: object.collider.heightMeters / 2 },
      ]
    : object.collider.points;
  const worldPoints = localPoints.map((point) => ({
    xMeters: xMeters + point.xMeters * Math.cos(rotation) - point.yMeters * Math.sin(rotation),
    yMeters: yMeters + point.xMeters * Math.sin(rotation) + point.yMeters * Math.cos(rotation),
  }));
  return {
    minX: Math.min(...worldPoints.map((point) => point.xMeters)),
    minY: Math.min(...worldPoints.map((point) => point.yMeters)),
    maxX: Math.max(...worldPoints.map((point) => point.xMeters)),
    maxY: Math.max(...worldPoints.map((point) => point.yMeters)),
  };
};

const boundsGap = (left: Bounds, right: Bounds) => {
  const xGap = Math.max(right.minX - left.maxX, left.minX - right.maxX, 0);
  const yGap = Math.max(right.minY - left.maxY, left.minY - right.maxY, 0);
  return Math.hypot(xGap, yGap);
};

export const isSceneObjectBesideWall = (
  object: SceneObject,
  sceneObjects: readonly SceneObject[],
): boolean => {
  const targetBounds = objectBounds(object);
  return sceneObjects.some((candidate) => candidate.kind === "wall"
    && boundsGap(targetBounds, objectBounds(candidate)) <= WALL_SIDE_MAX_GAP_METERS);
};

const slotName = (slotKey: string | null) => {
  if (slotKey === "drawer") return "抽屉";
  if (slotKey === "left_hand") return "左手";
  if (slotKey === "right_hand") return "右手";
  if (slotKey === "both_hands") return "双手";
  if (slotKey === "left_ring_finger") return "左手无名指";
  if (slotKey === "right_ring_finger") return "右手无名指";
  if (slotKey === "left_pocket") return "左侧口袋";
  if (slotKey === "right_pocket") return "右侧口袋";
  if (slotKey === "torso") return "上身";
  if (slotKey === "legs") return "腿部";
  if (slotKey === "back") return "背部";
  if (slotKey === "main_compartment") return "主仓";
  return slotKey ? `“${slotKey}”位置` : "内部";
};

export const observationPlacementForSceneObject = (input: {
  object: SceneObject;
  sceneObjects: readonly SceneObject[];
  runtimeState: SceneObjectRuntimeState | null;
  observerId: string;
  characterNamesById: ReadonlyMap<string, string>;
}): ObservationPlacement => {
  const projection = input.runtimeState?.locationProjection;
  if (projection?.kind === "in_entity") {
    if ("parentCharacterId" in projection) {
      const isObserver = projection.parentCharacterId === input.observerId;
      const owner = isObserver
        ? "自己"
        : input.characterNamesById.get(projection.parentCharacterId) ?? "一名角色";
      if (projection.relation === "held") {
        return ObservationPlacementSchema.parse({
          kind: isObserver ? "carried_by_observer" : "carried_by_character",
          text: `${owner}的${slotName(projection.slotKey)}里`,
          connector: "拿着",
        });
      }
      if (projection.relation === "equipped") {
        const connector = projection.slotKey === "back"
          ? "背着"
          : projection.slotKey === "torso" || projection.slotKey === "legs"
            ? "穿着"
            : "戴着";
        return ObservationPlacementSchema.parse({
          kind: "equipped",
          text: `${owner}的${slotName(projection.slotKey)}上`,
          connector,
        });
      }
      return ObservationPlacementSchema.parse({
        kind: "contained",
        text: `${owner}的${slotName(projection.slotKey)}里`,
        connector: "装着",
      });
    }
    const parent = input.sceneObjects.find((object) => object.key === projection.parentObjectKey);
    const parentName = parent?.displayName ?? "另一件物体";
    if (projection.relation === "contained") {
      return ObservationPlacementSchema.parse({
        kind: "contained",
        text: `${parentName}的${slotName(projection.slotKey)}里`,
        connector: "有",
      });
    }
    if (projection.relation === "supported") {
      return ObservationPlacementSchema.parse({ kind: "supported", text: `${parentName}上`, connector: "放着" });
    }
    if (projection.relation === "attached") {
      return ObservationPlacementSchema.parse({ kind: "attached", text: `${parentName}上`, connector: "附着着" });
    }
    return ObservationPlacementSchema.parse({ kind: "equipped", text: `${parentName}上`, connector: "装着" });
  }
  return ObservationPlacementSchema.parse(isSceneObjectBesideWall(input.object, input.sceneObjects)
    ? { kind: "wall_side_ground", text: "墙边的地上", connector: "有" }
    : { kind: "ground", text: "地上", connector: "有" });
};
