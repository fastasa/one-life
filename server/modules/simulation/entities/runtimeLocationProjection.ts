import type { ObservationExposure } from "../../../../shared/contracts/observable";
import type { SceneObjectRuntimeState } from "../../../../shared/contracts/scene";

const exposureRank: Record<ObservationExposure, number> = {
  exposed: 0,
  partially_exposed: 1,
  concealed: 2,
};

const combineExposure = (...values: ObservationExposure[]): ObservationExposure =>
  values.reduce((result, value) => exposureRank[value] > exposureRank[result] ? value : result, "exposed");

const containerIsOpen = (state: SceneObjectRuntimeState) =>
  state.state.isOpen === true;

/**
 * 根据每个对象保存的直接 Location 投影，沿完整父链推导承载角色、世界位置和累计遮挡。
 * 这里不猜测缺失槽位：容器包含关系若找不到正式槽定义会直接失败。
 */
export const refreshRuntimeLocationProjection = (
  states: readonly SceneObjectRuntimeState[],
): SceneObjectRuntimeState[] => {
  const byKey = new Map(states.map((state) => [state.objectKey, state]));
  const resolved = new Map<string, SceneObjectRuntimeState>();

  const resolve = (objectKey: string, ancestors: ReadonlySet<string>): SceneObjectRuntimeState => {
    const cached = resolved.get(objectKey);
    if (cached) return cached;
    const source = byKey.get(objectKey);
    if (!source) throw new Error(`Location 投影缺少对象：${objectKey}`);
    if (ancestors.has(objectKey)) throw new Error(`运行时 Location 父链形成环：${objectKey}`);
    const nextAncestors = new Set(ancestors).add(objectKey);
    const projection = source.locationProjection;
    let carrierCharacterId: string | null = source.carrierCharacterId;
    let position = source.position;
    let exposure = source.intrinsicObservationExposure;

    if (projection?.kind === "in_space") {
      carrierCharacterId = null;
    } else if (projection?.kind === "in_entity" && "parentCharacterId" in projection) {
      carrierCharacterId = projection.parentCharacterId;
      const edgeExposure: ObservationExposure = projection.relation === "contained"
        ? "concealed"
        : "exposed";
      exposure = combineExposure(exposure, edgeExposure);
    } else if (projection?.kind === "in_entity") {
      const parent = resolve(projection.parentObjectKey, nextAncestors);
      position = {
        xMeters: parent.position.xMeters + (projection.relativeOffset?.xMeters ?? 0),
        yMeters: parent.position.yMeters + (projection.relativeOffset?.yMeters ?? 0),
      };
      carrierCharacterId = parent.carrierCharacterId;
      let edgeExposure: ObservationExposure = "exposed";
      if (projection.relation === "contained") {
        const slot = parent.containerSlots.find((candidate) => candidate.key === projection.slotKey);
        if (!slot) {
          throw new Error(`父对象 ${parent.objectKey} 没有登记容器槽位：${projection.slotKey ?? "null"}`);
        }
        edgeExposure = containerIsOpen(parent) ? slot.exposureWhenOpen : slot.exposureWhenClosed;
      }
      exposure = combineExposure(exposure, edgeExposure, parent.observationExposure);
    }

    const result: SceneObjectRuntimeState = {
      ...source,
      position,
      carrierCharacterId,
      observationExposure: exposure,
      projectionVisibility: exposure === "concealed" ? "hidden" : "visible",
    };
    resolved.set(objectKey, result);
    return result;
  };

  return states.map((state) => resolve(state.objectKey, new Set()));
};
