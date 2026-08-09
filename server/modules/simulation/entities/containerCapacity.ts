import type { WorldEntityDefinition } from "../../../../shared/contracts/worldEntity";

export type WorldEntityContainerCapacity = {
  key: string;
  maximumItemMassKilograms?: number | undefined;
  maximumItemLongestEdgeMeters?: number | undefined;
};

/**
 * 收纳行动和历史事件候选共用同一判断。缺少物理尺寸或容量数据代表“尚不能证明能装下”，
 * 必须返回 false，不能把未知静默解释成无限容量。
 */
export const worldEntityDefinitionFitsContainerSlot = (
  contentDefinition: WorldEntityDefinition,
  slot: WorldEntityContainerCapacity,
): boolean => {
  const data = contentDefinition.data;
  if (data.kind === "character"
    || slot.maximumItemMassKilograms === undefined
    || slot.maximumItemLongestEdgeMeters === undefined) return false;
  const physical = data.components.physical;
  const bounds = data.components.geometry?.visualBounds;
  if (!physical || !bounds) return false;
  const longestEdgeMeters = Math.max(bounds.lengthMeters, bounds.widthMeters, bounds.heightMeters);
  return physical.massKilograms <= slot.maximumItemMassKilograms
    && longestEdgeMeters <= slot.maximumItemLongestEdgeMeters;
};
