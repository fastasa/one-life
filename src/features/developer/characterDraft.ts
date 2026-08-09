import type {
  CharacterCatalogs,
  CharacterControlMode,
  DeveloperCharacterInput,
} from "../../../shared/contracts/character";

export const TENDENCY_LABELS: Record<string, string> = {
  trust: "信任",
  riskTolerance: "风险容忍",
  autonomy: "自主倾向",
  compassion: "关怀",
  socialApproach: "社交接近",
  discipline: "自律",
};

export const DOMAIN_LABELS: Record<string, string> = {
  movement: "运动",
  combat: "战斗",
  production: "生产",
  livelihood: "生计",
  care: "照护与观察",
  social: "社会与认知",
  arts: "艺术",
};

export const createCharacterDraft = <TControlMode extends CharacterControlMode>(
  catalogs: CharacterCatalogs,
  controlMode: TControlMode,
): DeveloperCharacterInput & { controlMode: TControlMode } => {
  const sexAtBirth = controlMode === "player_direct" ? "female" : "male";
  return {
    creationMode: "developer_defined",
    controlMode,
    name: controlMode === "player_direct" ? "玩家角色" : "自主角色",
    sexAtBirth,
    startingAgeYears: 18,
    expressionNotes: controlMode === "autonomous" ? "表达自然、具体；表达方式交给回复模型，不由数值人格决定。" : "",
    appearance: {
      visualBounds: { lengthMeters: 0.48, widthMeters: 0.28, heightMeters: 1.68 },
      silhouette: "身形匀称的人",
      dominantColors: controlMode === "player_direct" ? ["深棕色", "米白色"] : ["墨绿色", "灰色"],
      factsByTier: {
        far: ["一个身形匀称的人"],
        medium: ["头发齐到耳后，上身衣摆落在腰线附近"],
        near: ["眉毛平直，鼻梁较窄，衣领边缘缝着一圈细线"],
        intimate: ["右眼下方有一颗浅褐色小痣，衣领左侧缝线末端打着一个线结"],
      },
      partiallyExposedFactsByTier: { far: [], medium: [], near: [], intimate: [] },
    },
    occupancyRadiusMeters: 0.28,
    senses: {
      fieldOfViewDegrees: 120,
      maxVisionMeters: 12,
      visionSensitivity: 50,
      hearingSensitivity: 50,
      olfactorySensitivity: 50,
    },
    skills: catalogs.skills.map((skill) => ({
      skillKey: skill.key,
      level: 0,
      experience: 0,
      talent: "ordinary",
    })),
    decisionTendencies: catalogs.decisionTendencyKeys.map((key) => ({
      key,
      value: 50,
      confidence: 50,
    })),
    body: {
      bodyPlanKey: sexAtBirth === "female" ? "female_standard" : "male_standard",
      baseDevelopment: 100,
      baseIntegrity: 100,
      measurementOverrides: [],
      conditions: [],
    },
  } as DeveloperCharacterInput & { controlMode: TControlMode };
};

export const synchronizeBodyPlan = (draft: DeveloperCharacterInput) => {
  draft.body.bodyPlanKey = draft.sexAtBirth === "female" ? "female_standard" : "male_standard";
  draft.body.measurementOverrides = draft.body.measurementOverrides.filter((override) => override.definitionKey !== "left_testicle" && override.definitionKey !== "right_testicle");
  draft.body.conditions = draft.body.conditions.filter((condition) => {
    if (draft.sexAtBirth === "female") return !condition.definitionKey.includes("testicle");
    return !["uterus", "vagina", "vulva", "left_ovary", "right_ovary"].includes(condition.definitionKey);
  });
};
