import type { SceneObjectRuntimeState } from "../../../../shared/contracts/scene";

export type CarryingLoad = {
  objectKeys: string[];
  totalMassKilograms: number;
  capacityKilograms: number;
  loadFactor: number;
  missingPhysicalObjectKeys: string[];
};

export const carryingCapacityKilograms = (liftingSkillLevel: number) =>
  5 + Math.max(0, Math.min(20, liftingSkillLevel)) * 2;

export const carryingLoadFactor = (massKilograms: number, capacityKilograms: number) => {
  if (massKilograms <= 0) return 1;
  if (capacityKilograms <= 0) return 0;
  const ratio = massKilograms / capacityKilograms;
  return Math.max(0.5, 1 - ratio * 0.5);
};

export const carryingLoadForActor = (
  states: readonly SceneObjectRuntimeState[],
  actorId: string,
  liftingSkillLevel: number,
): CarryingLoad => {
  const held = states.filter((state) => state.carrierCharacterId === actorId);
  const missingPhysicalObjectKeys = held
    .filter((state) => state.massKilograms === null || state.gripMode === null)
    .map((state) => state.objectKey)
    .sort();
  const totalMassKilograms = held.reduce((total, state) => total + (state.massKilograms ?? 0), 0);
  const capacityKilograms = carryingCapacityKilograms(liftingSkillLevel);
  return {
    objectKeys: held.map((state) => state.objectKey).sort(),
    totalMassKilograms,
    capacityKilograms,
    loadFactor: carryingLoadFactor(totalMassKilograms, capacityKilograms),
    missingPhysicalObjectKeys,
  };
};

/** 拖动比随身携带允许更高质量，但仍有明确的人体与技能上限。 */
export const maximumDraggableMassKilograms = (capacityKilograms: number) => capacityKilograms * 3;

export const draggingLoadFactor = (
  personalMassKilograms: number,
  objectMassKilograms: number,
  capacityKilograms: number,
) => Math.max(0.25, Math.min(
  0.85,
  capacityKilograms / Math.max(capacityKilograms, personalMassKilograms + objectMassKilograms),
));
