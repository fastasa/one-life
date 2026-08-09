import { describe, expect, it } from "vitest";

import type { CharacterSenseSettings, CharacterSpatialState } from "../../../../../shared/contracts/character";
import { ObservableProfileSchema, SoundEventSchema } from "../../../../../shared/contracts/perception";
import { referenceHearingRadii } from "../../../../../shared/rules/hearing";
import {
  geometryObservationFactor,
  geometryVisualSizeMeters,
  observationDistancesForBounds,
  visualFaceAreasSquareMeters,
} from "../../../../../shared/rules/visualObservation";
import { FIRST_ROOM_SCENE_DEFINITION } from "../../../../../server/modules/simulation/world/firstRoomScene";
import {
  evaluateAudibility,
  evaluateVisibility,
  normalizeAngle,
  signedAngleDifference,
} from "../../../../../server/modules/simulation/perception/spatialPerception";

const observer: CharacterSpatialState = {
  characterId: "00000000-0000-4000-8000-000000000011",
  roomId: "00000000-0000-4000-8000-000000000012",
  xMeters: 1,
  yMeters: 1,
  facingDegrees: 0,
  occupancyRadiusMeters: 0.28,
};

const senses: CharacterSenseSettings = {
  characterId: observer.characterId,
  fieldOfViewDegrees: 120,
  maxVisionMeters: 12,
      visionSensitivity: 50,
      hearingSensitivity: 50,
      olfactorySensitivity: 50,
      rulesVersion: 1,
};

const profile = (ownerId: string, visualBounds: { lengthMeters: number; widthMeters: number; heightMeters: number }) => ObservableProfileSchema.parse({
  ownerId,
  visualBounds,
  silhouette: "测试轮廓",
  dominantColors: ["测试颜色"],
  factsByTier: { far: ["远"], medium: ["中"], near: ["近"], intimate: ["极近"] },
  partiallyExposedFactsByTier: { far: [], medium: [], near: [], intimate: [] },
  tags: ["test"],
  commonSalience: 50,
  version: 1,
});

const sound = (strength: number) => SoundEventSchema.parse({
  id: "00000000-0000-4000-8000-000000000021",
  lifeId: "00000000-0000-4000-8000-000000000022",
  roomId: observer.roomId,
  sourceCharacterId: null,
  position: { xMeters: 3, yMeters: 1 },
  strength,
  category: "speech",
  factsByTier: { faint: ["模糊声"], medium: ["正文"], strong: ["语气"], intimate: ["呼吸"] },
  spokenContent: "测试",
  startedAtWorldTime: "2026-08-02T00:00:00.000Z",
  durationWorldSeconds: 2,
  alertLevel: 0,
  rulesVersion: 1,
  createdAt: "2026-08-02T00:00:00.000Z",
  updatedAt: "2026-08-02T00:00:00.000Z",
});

describe("spatial perception rules", () => {
  it("keeps continuous facing correct across zero degrees", () => {
    expect(normalizeAngle(-5)).toBe(355);
    expect(signedAngleDifference(350, 10)).toBe(20);
    expect(signedAngleDifference(10, 350)).toBe(-20);
  });

  it("gives a person more detail than a ring at the same distance", () => {
    const base = {
      observer,
      senses,
      visionCapabilityFactor: 1,
      targetPosition: { xMeters: 3, yMeters: 1 },
      targetSamples: [{ xMeters: 3, yMeters: 1 }],
      sceneObjects: [],
    };
    const person = evaluateVisibility({ ...base, targetId: "person", profile: profile("person", { lengthMeters: 0.48, widthMeters: 0.28, heightMeters: 1.7 }) });
    const ringBounds = { lengthMeters: 0.08, widthMeters: 0.08, heightMeters: 0.004 };
    const ring = evaluateVisibility({ ...base, targetId: "ring", profile: profile("ring", ringBounds) });
    expect(person).toMatchObject({ visible: true, tier: "medium" });
    expect(ring).toMatchObject({ visible: true, tier: "far" });
    const closeRing = evaluateVisibility({
      ...base,
      targetId: "ring",
      targetPosition: { xMeters: 1.06, yMeters: 1 },
      targetSamples: [{ xMeters: 1.06, yMeters: 1 }],
      profile: profile("ring", ringBounds),
    });
    expect(closeRing.tier).toBe("intimate");
  });

  it("rejects targets outside the cone and targets fully hidden by the internal wall", () => {
    const behind = evaluateVisibility({
      observer,
      senses,
      visionCapabilityFactor: 1,
      targetId: "behind",
      targetPosition: { xMeters: 0, yMeters: 1 },
      targetSamples: [{ xMeters: 0, yMeters: 1 }],
      profile: profile("behind", { lengthMeters: 1, widthMeters: 1, heightMeters: 1 }),
      sceneObjects: [],
    });
    expect(behind).toMatchObject({ visible: false, reasonCodes: ["outside_view_cone"] });

    const blockedObserver = { ...observer, xMeters: 4, yMeters: 5, facingDegrees: 0 };
    const blocked = evaluateVisibility({
      observer: blockedObserver,
      senses,
      visionCapabilityFactor: 1,
      targetId: "blocked",
      targetPosition: { xMeters: 6, yMeters: 5 },
      targetSamples: [{ xMeters: 6, yMeters: 5 }],
      profile: profile("blocked", { lengthMeters: 1, widthMeters: 1, heightMeters: 1 }),
      sceneObjects: FIRST_ROOM_SCENE_DEFINITION.objects,
    });
    expect(blocked).toMatchObject({ visible: false, reasonCodes: ["wall_occluded"] });
  });

  it("derives visual size from the three unique box faces and scales all four default distances", () => {
    const bounds = { lengthMeters: 2, widthMeters: 1, heightMeters: 0.5 };
    expect(visualFaceAreasSquareMeters(bounds)).toEqual({ lengthWidth: 2, lengthHeight: 1, widthHeight: 0.5 });
    expect(geometryVisualSizeMeters(bounds)).toBeCloseTo(Math.sqrt(3.5 / 3), 8);
    expect(geometryObservationFactor(bounds)).toBeCloseTo(Math.sqrt(3.5 / 3), 8);
    const distances = observationDistancesForBounds(bounds);
    expect(distances.far).toBeCloseTo(10 * Math.sqrt(3.5 / 3), 8);
    expect(distances.medium).toBeCloseTo(5 * Math.sqrt(3.5 / 3), 8);
    expect(distances.near).toBeCloseTo(1.5 * Math.sqrt(3.5 / 3), 8);
    expect(distances.intimate).toBeCloseTo(0.35 * Math.sqrt(3.5 / 3), 8);
  });

  it("maps distance, walls and hearing to deterministic clarity tiers", () => {
    const clear = evaluateAudibility({
      listener: observer,
      senses,
      hearingCapabilityFactor: 1,
      sound: sound(35),
      soundPosition: { xMeters: 3, yMeters: 1 },
      sceneObjects: [],
      ambientNoise: 0,
    });
    expect(clear).toMatchObject({ audible: true, tier: "faint", wallCrossings: 0 });

    const blockedListener = { ...observer, xMeters: 4, yMeters: 5 };
    const blocked = evaluateAudibility({
      listener: blockedListener,
      senses,
      hearingCapabilityFactor: 1,
      sound: sound(35),
      soundPosition: { xMeters: 6, yMeters: 5 },
      sceneObjects: FIRST_ROOM_SCENE_DEFINITION.objects,
      ambientNoise: 0,
    });
    expect(blocked.audible).toBe(false);
    expect(blocked.wallCrossings).toBe(1);
    expect(blocked.reasonCodes).toContain("wall_attenuated");

    const closeLoud = evaluateAudibility({
      listener: observer,
      senses,
      hearingCapabilityFactor: 1,
      sound: sound(100),
      soundPosition: { xMeters: 1.1, yMeters: 1 },
      sceneObjects: [],
      ambientNoise: 0,
    });
    expect(closeLoud.tier).toBe("intimate");
  });

  it("derives the four hearing overlay radii from the same scoring thresholds", () => {
    const radii = referenceHearingRadii({ hearingSensitivity: 50, hearingCapabilityFactor: 1 });
    expect(radii.faint).toBeCloseTo(14.17, 2);
    expect(radii.medium).toBeCloseTo(10.83, 2);
    expect(radii.strong).toBeCloseTo(6.67, 2);
    expect(radii.intimate).toBeCloseTo(2.5, 2);
  });
});
