import { describe, expect, it } from "vitest";

import type { DevelopmentCharacterSnapshot } from "../../../../../shared/contracts/character";
import { recognizeCharacterIdentity } from "../../../../../server/modules/simulation/perception/characterIdentityRecognition";

const target = (silhouette: string) => ({
  identity: {
    id: "00000000-0000-4000-8000-000000000001",
    sexAtBirth: "female",
    birthAt: "1990-01-01T00:00:00.000Z",
  },
  profile: {
    appearance: {
      version: 1,
      visualBounds: { lengthMeters: 0.48, widthMeters: 0.28, heightMeters: 1.68 },
      silhouette,
      dominantColors: ["黑色"],
      factsByTier: { far: [silhouette], medium: [], near: [], intimate: [] },
      partiallyExposedFactsByTier: { far: [], medium: [], near: [], intimate: [] },
    },
  },
}) as unknown as DevelopmentCharacterSnapshot;

describe("character identity recognition", () => {
  it("产生稳定的外观年龄范围，并允许真实年龄落在范围之外", () => {
    const first = recognizeCharacterIdentity(target("年轻面容"), "2020-01-01T00:00:00.000Z");
    const replay = recognizeCharacterIdentity(target("年轻面容"), "2020-01-01T00:00:00.000Z");

    expect(first).toEqual({
      sex: "female",
      apparentAgeRange: { minimumYears: 20, maximumYears: 29 },
    });
    expect(replay).toEqual(first);
    expect(30).toBeGreaterThan(first.apparentAgeRange.maximumYears);
  });
});
