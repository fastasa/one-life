import {
  RandomGeneratedCharacterInputSchema,
  type RandomGeneratedCharacterInput,
} from "../../../../../shared/contracts/characterGeneration";
import type {
  CharacterObservableAppearanceV2,
  CharacterStoredAppearance,
} from "../../../../../shared/contracts/observable";
import type { DeveloperCharacterInput } from "../../../../../shared/contracts/character";
import { SKILL_DEFINITIONS } from "../skillCatalog";
import { generateCharacterAppearance, CHARACTER_APPEARANCE_GENERATOR_VERSION } from "./appearanceGenerator";
import { SeededRandom } from "./seededRandom";

export const CHARACTER_FOUNDATION_GENERATOR_VERSION = "character-foundation-v1.2";

const surnames = ["陈", "林", "沈", "许", "周", "顾", "苏", "叶", "陆", "白", "唐", "夏", "江", "宋", "季", "韩"] as const;
const givenNames = ["星依", "清和", "宁川", "知遥", "予安", "言秋", "望舒", "景澄", "若岚", "时雨", "弦月", "嘉树", "南絮", "昭临", "砚青", "冬青"] as const;

export const generateCharacterIdentityAnchors = (input: {
  random: SeededRandom;
  sexAtBirth?: "female" | "male";
  startingAgeYears?: number;
  ageRange?: { minimumYears: number; maximumYears: number };
  name?: string;
}) => {
  const sexAtBirth = input.sexAtBirth ?? (input.random.chance(0.5) ? "female" : "male");
  const startingAgeYears = input.startingAgeYears
    ?? (input.ageRange
      ? input.random.integer(input.ageRange.minimumYears, input.ageRange.maximumYears)
      : Math.round(clamp(input.random.normal(38, 15), 18, 82)));
  const name = input.name ?? `${input.random.pick(surnames)}${input.random.pick(givenNames)}`;
  return { name, sexAtBirth, startingAgeYears };
};

type GeneratedSkill = DeveloperCharacterInput["skills"][number];
type GeneratedTendency = DeveloperCharacterInput["decisionTendencies"][number];

const clamp = (value: number, minimum: number, maximum: number) => Math.max(minimum, Math.min(maximum, value));

const talentFor = (random: SeededRandom): GeneratedSkill["talent"] => {
  const sample = random.next();
  if (sample < 0.03) return "exceptional";
  if (sample < 0.2) return "gifted";
  return "ordinary";
};

const componentKeys = (appearance: CharacterStoredAppearance) =>
  appearance.version === 2 ? new Set(appearance.componentInstances.map((entry) => entry.componentKey)) : new Set<string>();

export const generateCharacterSkills = (
  appearance: CharacterStoredAppearance | null,
  seed: string,
  mode: "foundation" | "complete",
  occupationRelatedSkillKeys: readonly string[] = [],
): GeneratedSkill[] => {
  const random = new SeededRandom(`${CHARACTER_FOUNDATION_GENERATOR_VERSION}|${seed}|skills|${mode}`);
  const components = appearance ? componentKeys(appearance) : new Set<string>();
  const foundationKeys = new Set(["walking", "running", "lifting", "searching", "fine_handling", "literacy"]);
  return SKILL_DEFINITIONS
    .filter((definition) => mode === "complete" || foundationKeys.has(definition.key))
    .map((definition) => {
      let level = random.integer(0, 8);
      if (definition.key === "walking") level = random.integer(4, 11);
      if (definition.key === "running" && components.has("trace.endurance_trained")) level = random.integer(9, 15);
      if (definition.key === "running" && !components.has("trace.endurance_trained")) level = random.integer(1, 8);
      if (definition.key === "lifting" && (components.has("trace.upper_body_strength") || components.has("trace.lower_body_power"))) level = random.integer(8, 14);
      if (["construction", "carpentry", "metalworking", "repair", "mechanisms"].includes(definition.key) && components.has("trace.manual_hand_wear")) level = random.integer(7, 14);
      if (["fine_handling", "tailoring", "visual_art", "music"].includes(definition.key) && components.has("trace.precision_finger_wear")) level = random.integer(7, 14);
      if (["literacy", "research", "administration"].includes(definition.key) && components.has("trace.formal_presentation")) level = random.integer(7, 14);
      if (["caregiving", "first_aid"].includes(definition.key) && components.has("trace.care_hand_hygiene")) level = random.integer(7, 14);
      if (occupationRelatedSkillKeys.includes(definition.key)) {
        const proficiencyRoll = random.derive(`occupation-proficiency:${definition.key}`).next();
        level = proficiencyRoll < 0.1
          ? random.integer(13, 18)
          : proficiencyRoll < 0.4
            ? random.integer(7, 12)
            : random.integer(1, 6);
      }
      return {
        skillKey: definition.key,
        level: clamp(level, 0, 20),
        experience: Math.round(random.range(0, 95) * 10) / 10,
        talent: talentFor(random.derive(definition.key)),
      };
    });
};

const generateTendencies = (random: SeededRandom): GeneratedTendency[] => [
  "trust",
  "riskTolerance",
  "autonomy",
  "compassion",
  "socialApproach",
  "discipline",
].map((key) => ({
  key: key as GeneratedTendency["key"],
  value: Math.round(clamp(random.normal(50, 16), 10, 90)),
  confidence: Math.round(random.range(45, 85)),
}));

export type GeneratedCharacterFoundation = {
  creationMode: "random_generated";
  controlMode: "player_direct" | "autonomous";
  name: string;
  sexAtBirth: "female" | "male";
  startingAgeYears: number;
  expressionNotes: string;
  appearance: CharacterObservableAppearanceV2;
  occupancyRadiusMeters: number;
  senses: DeveloperCharacterInput["senses"];
  skills: DeveloperCharacterInput["skills"];
  decisionTendencies: DeveloperCharacterInput["decisionTendencies"];
  body: DeveloperCharacterInput["body"];
  generatorVersion: string;
  generationSeed: string;
};

export const generateCharacterFoundation = (
  rawInput: RandomGeneratedCharacterInput,
): GeneratedCharacterFoundation => {
  const input = RandomGeneratedCharacterInputSchema.parse(rawInput);
  const random = new SeededRandom(`${CHARACTER_FOUNDATION_GENERATOR_VERSION}|${input.generationSeed}`);
  const { name, sexAtBirth, startingAgeYears } = generateCharacterIdentityAnchors({
    random,
    ...(input.sexAtBirth ? { sexAtBirth: input.sexAtBirth } : {}),
    ...(input.startingAgeYears !== undefined ? { startingAgeYears: input.startingAgeYears } : {}),
    ...(input.name ? { name: input.name } : {}),
  });
  const appearance = generateCharacterAppearance({
    seed: `${input.generationSeed}|appearance`,
    sexAtBirth,
    ageYears: startingAgeYears,
    anchorDomainKeys: input.anchorDomainKeys,
    forcedComponentKeys: input.forcedComponentKeys,
  });
  const bodyMeasurements = appearance.measurements;
  const legSegmentLength = Math.round(bodyMeasurements.legLengthCentimeters * 10 * 0.48);
  const bodyDevelopment = startingAgeYears >= 18 ? 100 : 92 + (startingAgeYears - 16) * 4;
  const body = {
    bodyPlanKey: sexAtBirth === "female" ? "female_standard" as const : "male_standard" as const,
    baseDevelopment: bodyDevelopment,
    baseIntegrity: 100,
    measurementOverrides: [
      {
        definitionKey: "body",
        lengthMm: bodyMeasurements.heightCentimeters * 10,
        widthMm: bodyMeasurements.shoulderWidthCentimeters * 10,
        thicknessMm: appearance.visualBounds.widthMeters * 1_000,
        weightGrams: bodyMeasurements.weightKilograms * 1_000,
      },
      { definitionKey: "left_thigh", lengthMm: legSegmentLength },
      { definitionKey: "right_thigh", lengthMm: legSegmentLength },
      { definitionKey: "left_lower_leg", lengthMm: Math.round(bodyMeasurements.legLengthCentimeters * 10 * 0.44) },
      { definitionKey: "right_lower_leg", lengthMm: Math.round(bodyMeasurements.legLengthCentimeters * 10 * 0.44) },
    ],
    conditions: [],
  };

  return {
    creationMode: "random_generated",
    controlMode: input.controlMode,
    name,
    sexAtBirth,
    startingAgeYears,
    expressionNotes: "",
    appearance,
    occupancyRadiusMeters: Math.round(clamp(appearance.measurements.shoulderWidthCentimeters / 150, 0.22, 0.38) * 100) / 100,
    senses: {
      fieldOfViewDegrees: Math.round(random.range(105, 145)),
      maxVisionMeters: Math.round(random.range(9, 16) * 10) / 10,
      visionSensitivity: Math.round(random.range(42, 72)),
      hearingSensitivity: Math.round(random.range(40, 75)),
      olfactorySensitivity: Math.round(random.range(38, 78)),
    },
    skills: generateCharacterSkills(appearance, input.generationSeed, "foundation"),
    decisionTendencies: generateTendencies(random.derive("tendencies")),
    body,
    generatorVersion: `${CHARACTER_FOUNDATION_GENERATOR_VERSION}+${CHARACTER_APPEARANCE_GENERATOR_VERSION}`,
    generationSeed: input.generationSeed,
  };
};
