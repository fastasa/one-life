import type { CharacterSenseSettings, CharacterSpatialState } from "../../../../shared/contracts/character";
import type {
  AudibilityEvaluation,
  ObservableProfile,
  SoundEvent,
  VisibilityEvaluation,
} from "../../../../shared/contracts/perception";
import type { SceneObject } from "../../../../shared/contracts/scene";
import { audibilityTierFromScore, calculateAudibilityScore } from "../../../../shared/rules/hearing";
import {
  geometryObservationFactor,
  geometryVisualSizeMeters,
  observationDistancesForBounds,
  observationTierForDistance,
} from "../../../../shared/rules/visualObservation";

type Point = { xMeters: number; yMeters: number };
type CharacterSpatial = CharacterSpatialState;

export const normalizeAngle = (degrees: number) => ((degrees % 360) + 360) % 360;

export const signedAngleDifference = (fromDegrees: number, toDegrees: number) => {
  const difference = normalizeAngle(toDegrees) - normalizeAngle(fromDegrees);
  return ((difference + 540) % 360) - 180;
};

const rotate = (point: Point, degrees: number): Point => {
  const radians = degrees * Math.PI / 180;
  return {
    xMeters: point.xMeters * Math.cos(radians) - point.yMeters * Math.sin(radians),
    yMeters: point.xMeters * Math.sin(radians) + point.yMeters * Math.cos(radians),
  };
};

const colliderPolygon = (object: SceneObject): Point[] => {
  const collider = object.collider;
  const local = collider.shape === "rectangle"
    ? [
        { xMeters: -collider.widthMeters / 2, yMeters: -collider.heightMeters / 2 },
        { xMeters: collider.widthMeters / 2, yMeters: -collider.heightMeters / 2 },
        { xMeters: collider.widthMeters / 2, yMeters: collider.heightMeters / 2 },
        { xMeters: -collider.widthMeters / 2, yMeters: collider.heightMeters / 2 },
      ]
    : collider.shape === "polygon"
      ? collider.points
      : Array.from({ length: 12 }, (_, index) => ({
          xMeters: Math.cos(index / 12 * Math.PI * 2) * collider.radiusMeters,
          yMeters: Math.sin(index / 12 * Math.PI * 2) * collider.radiusMeters,
        }));
  return local.map((point) => {
    const rotated = rotate(point, object.rotationDegrees);
    return {
      xMeters: object.position.xMeters + rotated.xMeters,
      yMeters: object.position.yMeters + rotated.yMeters,
    };
  });
};

export const targetSamplePoints = (object: SceneObject): Point[] => [
  object.position,
  ...colliderPolygon(object),
];

const orientation = (first: Point, second: Point, third: Point) =>
  (second.xMeters - first.xMeters) * (third.yMeters - first.yMeters)
  - (second.yMeters - first.yMeters) * (third.xMeters - first.xMeters);

const pointOnSegment = (point: Point, first: Point, second: Point) =>
  Math.abs(orientation(first, second, point)) < 1e-9
  && point.xMeters >= Math.min(first.xMeters, second.xMeters) - 1e-9
  && point.xMeters <= Math.max(first.xMeters, second.xMeters) + 1e-9
  && point.yMeters >= Math.min(first.yMeters, second.yMeters) - 1e-9
  && point.yMeters <= Math.max(first.yMeters, second.yMeters) + 1e-9;

const segmentsIntersect = (a: Point, b: Point, c: Point, d: Point) => {
  const abC = orientation(a, b, c);
  const abD = orientation(a, b, d);
  const cdA = orientation(c, d, a);
  const cdB = orientation(c, d, b);
  if (((abC > 0 && abD < 0) || (abC < 0 && abD > 0))
      && ((cdA > 0 && cdB < 0) || (cdA < 0 && cdB > 0))) return true;
  return pointOnSegment(c, a, b) || pointOnSegment(d, a, b)
    || pointOnSegment(a, c, d) || pointOnSegment(b, c, d);
};

const segmentIntersectsObject = (from: Point, to: Point, object: SceneObject) => {
  const polygon = colliderPolygon(object);
  return polygon.some((point, index) => segmentsIntersect(from, to, point, polygon[(index + 1) % polygon.length]!));
};

export const countWallCrossings = (from: Point, to: Point, objects: SceneObject[]) =>
  objects.filter((object) => object.kind === "wall" && segmentIntersectsObject(from, to, object)).length;

export const evaluateVisibility = (input: {
  observer: CharacterSpatial;
  senses: CharacterSenseSettings;
  visionCapabilityFactor: number;
  targetId: string;
  targetPosition: Point;
  targetSamples: Point[];
  profile: ObservableProfile;
  sceneObjects: SceneObject[];
}): VisibilityEvaluation => {
  const sensitivityFactor = 0.75 + input.senses.visionSensitivity / 200;
  const effectiveRange = input.senses.maxVisionMeters * input.visionCapabilityFactor;
  const samples = input.targetSamples.length > 0 ? input.targetSamples : [input.targetPosition];
  const candidates = samples.map((sample) => {
    const dx = sample.xMeters - input.observer.xMeters;
    const dy = sample.yMeters - input.observer.yMeters;
    const distanceMeters = Math.hypot(dx, dy);
    const bearing = normalizeAngle(Math.atan2(dy, dx) * 180 / Math.PI);
    const insideCone = distanceMeters < 1e-9
      || Math.abs(signedAngleDifference(input.observer.facingDegrees, bearing)) <= input.senses.fieldOfViewDegrees / 2 + 1e-9;
    const inRange = distanceMeters <= effectiveRange + 1e-9;
    const occluded = inRange && insideCone && countWallCrossings(
      { xMeters: input.observer.xMeters, yMeters: input.observer.yMeters },
      sample,
      input.sceneObjects,
    ) > 0;
    return { sample, distanceMeters, insideCone, inRange, occluded };
  });
  const usable = candidates.filter((candidate) => candidate.insideCone && candidate.inRange && !candidate.occluded)
    .sort((first, second) => first.distanceMeters - second.distanceMeters)[0];
  const centerDistance = Math.hypot(
    input.targetPosition.xMeters - input.observer.xMeters,
    input.targetPosition.yMeters - input.observer.yMeters,
  );
  if (!usable) {
    const reasonCodes = [];
    if (candidates.every((candidate) => !candidate.inRange)) reasonCodes.push("out_of_range");
    if (candidates.every((candidate) => !candidate.insideCone)) reasonCodes.push("outside_view_cone");
    if (candidates.some((candidate) => candidate.inRange && candidate.insideCone)
        && candidates.filter((candidate) => candidate.inRange && candidate.insideCone).every((candidate) => candidate.occluded)) {
      reasonCodes.push("wall_occluded");
    }
    return {
      sourceId: input.targetId, visible: false, tier: null,
      distanceMeters: centerDistance,
      geometryVisualSizeMeters: geometryVisualSizeMeters(input.profile.visualBounds),
      geometryFactor: geometryObservationFactor(input.profile.visualBounds),
      tierMaximumDistanceMeters: null,
      reasonCodes: reasonCodes.length > 0 ? reasonCodes : ["not_visible"],
    };
  }
  const observerFactor = sensitivityFactor * input.visionCapabilityFactor;
  const tier = observationTierForDistance(usable.distanceMeters, input.profile.visualBounds, observerFactor);
  const distances = observationDistancesForBounds(input.profile.visualBounds);
  return {
    sourceId: input.targetId,
    visible: tier !== null,
    tier,
    distanceMeters: centerDistance,
    geometryVisualSizeMeters: geometryVisualSizeMeters(input.profile.visualBounds),
    geometryFactor: geometryObservationFactor(input.profile.visualBounds),
    tierMaximumDistanceMeters: tier ? distances[tier] * observerFactor : null,
    reasonCodes: tier ? ["visible"] : ["below_detail_threshold"],
  };
};

export const evaluateAudibility = (input: {
  listener: CharacterSpatial;
  senses: CharacterSenseSettings;
  hearingCapabilityFactor: number;
  sound: SoundEvent;
  soundPosition: Point;
  sceneObjects: SceneObject[];
  ambientNoise: number;
}): AudibilityEvaluation => {
  const distanceMeters = Math.hypot(
    input.soundPosition.xMeters - input.listener.xMeters,
    input.soundPosition.yMeters - input.listener.yMeters,
  );
  const wallCrossings = countWallCrossings(
    { xMeters: input.listener.xMeters, yMeters: input.listener.yMeters },
    input.soundPosition,
    input.sceneObjects,
  );
  const score = calculateAudibilityScore({
    soundStrength: input.sound.strength,
    hearingSensitivity: input.senses.hearingSensitivity,
    hearingCapabilityFactor: input.hearingCapabilityFactor,
    distanceMeters,
    wallCrossings,
    ambientNoise: input.ambientNoise,
  });
  const tier: AudibilityEvaluation["tier"] = audibilityTierFromScore(score);
  const reasonCodes = tier ? ["audible"] : ["below_audibility_threshold"];
  if (wallCrossings > 0) reasonCodes.push("wall_attenuated");
  return {
    soundEventId: input.sound.id,
    audible: tier !== null,
    tier,
    distanceMeters,
    wallCrossings,
    score,
    reasonCodes,
  };
};

export const soundFactsThroughTier = (
  event: SoundEvent,
  tier: "faint" | "medium" | "strong" | "intimate",
) => {
  const order = ["faint", "medium", "strong", "intimate"] as const;
  return order.slice(0, order.indexOf(tier) + 1).flatMap((key) => event.factsByTier[key]);
};
