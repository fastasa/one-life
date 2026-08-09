import type { VisualBounds } from "../contracts/observable";
import type { PerceptionDetailTier } from "../contracts/perception";

export const REFERENCE_VISUAL_SIZE_METERS = 1;
export const MIN_GEOMETRY_FACTOR = 0.2;
export const MAX_GEOMETRY_FACTOR = 2.5;

export const DEFAULT_OBSERVATION_DISTANCE_METERS = {
  far: 10,
  medium: 5,
  near: 1.5,
  intimate: 0.35,
} as const satisfies Record<PerceptionDetailTier, number>;

export const visualFaceAreasSquareMeters = (bounds: VisualBounds) => ({
  lengthWidth: bounds.lengthMeters * bounds.widthMeters,
  lengthHeight: bounds.lengthMeters * bounds.heightMeters,
  widthHeight: bounds.widthMeters * bounds.heightMeters,
});

/** 盒子六个面两两相同，所以只平均三个不同面的面积，再开平方还原为长度量纲。 */
export const geometryVisualSizeMeters = (bounds: VisualBounds): number => {
  const areas = visualFaceAreasSquareMeters(bounds);
  return Math.sqrt((areas.lengthWidth + areas.lengthHeight + areas.widthHeight) / 3);
};

export const geometryObservationFactor = (bounds: VisualBounds): number => Math.min(
  MAX_GEOMETRY_FACTOR,
  Math.max(MIN_GEOMETRY_FACTOR, geometryVisualSizeMeters(bounds) / REFERENCE_VISUAL_SIZE_METERS),
);

export const observationDistancesForBounds = (bounds: VisualBounds) => {
  const geometryFactor = geometryObservationFactor(bounds);
  return {
    far: DEFAULT_OBSERVATION_DISTANCE_METERS.far * geometryFactor,
    medium: DEFAULT_OBSERVATION_DISTANCE_METERS.medium * geometryFactor,
    near: DEFAULT_OBSERVATION_DISTANCE_METERS.near * geometryFactor,
    intimate: DEFAULT_OBSERVATION_DISTANCE_METERS.intimate * geometryFactor,
  };
};

export const observationTierForDistance = (
  distanceMeters: number,
  bounds: VisualBounds,
  observerFactor: number,
): PerceptionDetailTier | null => {
  const distances = observationDistancesForBounds(bounds);
  if (distanceMeters <= distances.intimate * observerFactor) return "intimate";
  if (distanceMeters <= distances.near * observerFactor) return "near";
  if (distanceMeters <= distances.medium * observerFactor) return "medium";
  if (distanceMeters <= distances.far * observerFactor) return "far";
  return null;
};
