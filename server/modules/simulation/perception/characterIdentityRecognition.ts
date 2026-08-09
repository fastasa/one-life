import { createHash } from "node:crypto";

import type { DevelopmentCharacterSnapshot } from "../../../../shared/contracts/character";
import {
  ObservedCharacterIdentitySchema,
  type ObservedCharacterIdentity,
} from "../../../../shared/contracts/perception";

export const CHARACTER_IDENTITY_RECOGNITION_RULES_VERSION = 1;

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.max(minimum, Math.min(maximum, value));

const wholeAgeAt = (birthAtValue: string, worldTimeValue: string) => {
  const birthAt = new Date(birthAtValue);
  const worldTime = new Date(worldTimeValue);
  let years = worldTime.getUTCFullYear() - birthAt.getUTCFullYear();
  const beforeBirthday = worldTime.getUTCMonth() < birthAt.getUTCMonth()
    || (worldTime.getUTCMonth() === birthAt.getUTCMonth() && worldTime.getUTCDate() < birthAt.getUTCDate());
  if (beforeBirthday) years -= 1;
  return clamp(years, 0, 150);
};

const appearanceEvidenceKey = (target: DevelopmentCharacterSnapshot) => {
  const appearance = target.profile.appearance;
  if (!appearance) return `character:${target.identity.id}:appearance-unregistered`;
  if (appearance.version === 2) {
    return [
      appearance.generator.seed,
      ...appearance.componentInstances.map((entry) => entry.componentKey).sort(),
      ...appearance.markers.map((entry) => entry.markerType).sort(),
    ].join("|");
  }
  return JSON.stringify({
    silhouette: appearance.silhouette,
    dominantColors: appearance.dominantColors,
    factsByTier: appearance.factsByTier,
  });
};

const ageRangeAround = (apparentAgeYears: number): ObservedCharacterIdentity["apparentAgeRange"] => {
  if (apparentAgeYears <= 2) return { minimumYears: 0, maximumYears: 2 };
  if (apparentAgeYears <= 5) return { minimumYears: 3, maximumYears: 5 };
  if (apparentAgeYears <= 9) return { minimumYears: 6, maximumYears: 9 };
  if (apparentAgeYears <= 12) return { minimumYears: 10, maximumYears: 12 };
  if (apparentAgeYears <= 15) return { minimumYears: 13, maximumYears: 15 };
  if (apparentAgeYears <= 19) return { minimumYears: 16, maximumYears: 19 };
  const minimumYears = Math.floor(apparentAgeYears / 10) * 10;
  return { minimumYears, maximumYears: Math.min(150, minimumYears + 9) };
};

/**
 * 外观年龄以角色当时的年龄为生成背景，但会受稳定的外貌偏差和可见老化线索影响，
 * 最终只形成粗略区间；真实年龄可能位于区间内，也可能位于区间外。
 */
export const recognizeCharacterIdentity = (
  target: DevelopmentCharacterSnapshot,
  worldTime: string,
): ObservedCharacterIdentity => {
  const actualAgeYears = wholeAgeAt(target.identity.birthAt, worldTime);
  const digest = createHash("sha256").update(appearanceEvidenceKey(target)).digest();
  const stableBias = (digest[0]! % 17) - 8;
  const components = target.profile.appearance?.version === 2
    ? new Set(target.profile.appearance.componentInstances.map((entry) => entry.componentKey))
    : new Set<string>();
  const visibleAgeCue = components.has("hair.grey") ? 6 : 0;
  const apparentAgeYears = clamp(actualAgeYears + stableBias + visibleAgeCue, 0, 150);
  return ObservedCharacterIdentitySchema.parse({
    sex: target.identity.sexAtBirth,
    apparentAgeRange: ageRangeAround(apparentAgeYears),
  });
};
