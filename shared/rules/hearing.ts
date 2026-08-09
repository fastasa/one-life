export type HearingTier = "faint" | "medium" | "strong" | "intimate";

export const HEARING_TIER_THRESHOLDS: Record<HearingTier, number> = {
  faint: 15,
  medium: 35,
  strong: 60,
  intimate: 85,
};

export const MAX_REFERENCE_SOUND_STRENGTH = 100;

export const calculateAudibilityScore = (input: {
  soundStrength: number;
  hearingSensitivity: number;
  hearingCapabilityFactor: number;
  distanceMeters: number;
  wallCrossings: number;
  ambientNoise: number;
}) => input.soundStrength
  + (input.hearingSensitivity - 50) * 0.4
  + (input.hearingCapabilityFactor - 1) * 40
  - input.distanceMeters * 6
  - input.wallCrossings * 28
  - input.ambientNoise;

export const audibilityTierFromScore = (score: number): HearingTier | null => {
  if (score >= HEARING_TIER_THRESHOLDS.intimate) return "intimate";
  if (score >= HEARING_TIER_THRESHOLDS.strong) return "strong";
  if (score >= HEARING_TIER_THRESHOLDS.medium) return "medium";
  if (score >= HEARING_TIER_THRESHOLDS.faint) return "faint";
  return null;
};

/**
 * 地图调试层使用最大标准声源、无墙体与无环境噪声的参考半径。
 * 实际声音仍由正式评分函数按音量、墙体与环境逐次计算。
 */
export const referenceHearingRadii = (input: {
  hearingSensitivity: number;
  hearingCapabilityFactor: number;
  soundStrength?: number;
}): Record<HearingTier, number> => {
  const baseScore = calculateAudibilityScore({
    soundStrength: input.soundStrength ?? MAX_REFERENCE_SOUND_STRENGTH,
    hearingSensitivity: input.hearingSensitivity,
    hearingCapabilityFactor: input.hearingCapabilityFactor,
    distanceMeters: 0,
    wallCrossings: 0,
    ambientNoise: 0,
  });
  return {
    faint: Math.max(0, (baseScore - HEARING_TIER_THRESHOLDS.faint) / 6),
    medium: Math.max(0, (baseScore - HEARING_TIER_THRESHOLDS.medium) / 6),
    strong: Math.max(0, (baseScore - HEARING_TIER_THRESHOLDS.strong) / 6),
    intimate: Math.max(0, (baseScore - HEARING_TIER_THRESHOLDS.intimate) / 6),
  };
};
