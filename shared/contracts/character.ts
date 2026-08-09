import { z } from "zod";
import {
  CharacterObservableAppearanceSchema,
  CharacterStoredAppearanceSchema,
} from "./observable";
import {
  CharacterFacetRecordSchema,
  RandomGeneratedCharacterInputSchema,
} from "./characterGeneration";

export const CharacterSenseSettingsSchema = z.object({
  characterId: z.uuid(),
  fieldOfViewDegrees: z.number().min(10).max(360),
  maxVisionMeters: z.number().positive().max(100),
  visionSensitivity: z.number().min(0).max(100),
  hearingSensitivity: z.number().min(0).max(100),
  olfactorySensitivity: z.number().min(0).max(100).default(50),
  rulesVersion: z.number().int().positive(),
});

export const DeveloperSenseSettingsInputSchema = CharacterSenseSettingsSchema.omit({
  characterId: true,
  rulesVersion: true,
});

export const CharacterControlModeSchema = z.enum(["player_direct", "autonomous"]);
export const CharacterSexAtBirthDtoSchema = z.enum(["female", "male"]);
export const DEVELOPER_CHARACTER_MAX_STARTING_AGE_YEARS = 150;
export const TalentTierDtoSchema = z.enum(["ordinary", "gifted", "exceptional"]);
export const BodyPlanKeyDtoSchema = z.enum(["female_standard", "male_standard"]);
export const DecisionTendencyKeyDtoSchema = z.enum([
  "trust",
  "riskTolerance",
  "autonomy",
  "compassion",
  "socialApproach",
  "discipline",
]);
export const BodyConditionKeyDtoSchema = z.enum([
  "bruise",
  "laceration",
  "fracture",
  "sprain",
  "burn",
  "infection",
  "amputation",
  "pain",
  "unconscious",
  "fatigue",
]);
export const BodyCapabilityKeyDtoSchema = z.enum([
  "consciousness",
  "vision",
  "hearing",
  "speech",
  "respiration",
  "circulation",
  "spinal_control",
  "left_grip",
  "right_grip",
  "bimanual_control",
  "left_leg_support",
  "right_leg_support",
  "balance_control",
  "locomotion",
]);

export const DeveloperSkillInputSchema = z.object({
  skillKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  level: z.number().int().min(0).max(20),
  experience: z.number().nonnegative(),
  talent: TalentTierDtoSchema,
});

export const DeveloperDecisionTendencyInputSchema = z.object({
  key: DecisionTendencyKeyDtoSchema,
  value: z.number().min(0).max(100),
  confidence: z.number().min(0).max(100),
});

export const DeveloperBodyMeasurementOverrideSchema = z.object({
  definitionKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  development: z.number().min(0).max(100).optional(),
  integrity: z.number().min(0).max(100).optional(),
  lengthMm: z.number().positive().nullable().optional(),
  widthMm: z.number().positive().nullable().optional(),
  thicknessMm: z.number().positive().nullable().optional(),
  weightGrams: z.number().positive().nullable().optional(),
  present: z.boolean().optional(),
});

export const DeveloperBodyConditionInputSchema = z.object({
  definitionKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  conditionKey: BodyConditionKeyDtoSchema,
  affectedTissueKey: z.string().min(1).nullable().default(null),
  severity: z.number().min(0).max(100),
  pain: z.number().min(0).max(100).default(0),
  bleedingRateMlPerMin: z.number().nonnegative().default(0),
  infectionLevel: z.number().min(0).max(100).default(0),
});

export const DeveloperBodyInputSchema = z.object({
  bodyPlanKey: BodyPlanKeyDtoSchema,
  baseDevelopment: z.number().min(0).max(100),
  baseIntegrity: z.number().min(0).max(100),
  measurementOverrides: z.array(DeveloperBodyMeasurementOverrideSchema),
  conditions: z.array(DeveloperBodyConditionInputSchema),
});

const DeveloperCharacterBaseInputSchema = z.object({
  creationMode: z.literal("developer_defined").default("developer_defined"),
  name: z.string().trim().min(1).max(100),
  sexAtBirth: CharacterSexAtBirthDtoSchema,
  startingAgeYears: z.number().int().min(0).max(DEVELOPER_CHARACTER_MAX_STARTING_AGE_YEARS),
  expressionNotes: z.string().trim().max(4_000),
  appearance: CharacterObservableAppearanceSchema.omit({ version: true }),
  occupancyRadiusMeters: z.number().min(0.15).max(0.6),
  senses: DeveloperSenseSettingsInputSchema,
  skills: z.array(DeveloperSkillInputSchema),
  decisionTendencies: z.array(DeveloperDecisionTendencyInputSchema),
  body: DeveloperBodyInputSchema,
});

export const PlayerDeveloperCharacterInputSchema = DeveloperCharacterBaseInputSchema.extend({
  controlMode: z.literal("player_direct"),
});

export const AutonomousDeveloperCharacterInputSchema = DeveloperCharacterBaseInputSchema.extend({
  controlMode: z.literal("autonomous"),
});

export const PlayerRandomGeneratedCharacterInputSchema = RandomGeneratedCharacterInputSchema.extend({
  controlMode: z.literal("player_direct"),
});

export const AutonomousRandomGeneratedCharacterInputSchema = RandomGeneratedCharacterInputSchema.extend({
  controlMode: z.literal("autonomous"),
});

export const PlayerCharacterCreationInputSchema = z.union([
  PlayerDeveloperCharacterInputSchema,
  PlayerRandomGeneratedCharacterInputSchema,
]);

export const AutonomousCharacterCreationInputSchema = z.union([
  AutonomousDeveloperCharacterInputSchema,
  AutonomousRandomGeneratedCharacterInputSchema,
]);

export const CharacterCreationModeDtoSchema = z.enum([
  "developer_defined",
  "random_generated",
  "random_birth",
]);

export const CharacterSkeletonSchema = z.object({
  id: z.uuid(),
  lifeId: z.uuid(),
  name: z.string().min(1).max(100),
  sexAtBirth: CharacterSexAtBirthDtoSchema,
  birthAt: z.iso.datetime(),
  deathAt: z.iso.datetime().nullable(),
  creationMode: CharacterCreationModeDtoSchema,
  generatorVersion: z.string().min(1).nullable(),
  generationSeed: z.string().min(1).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const CharacterControlSchema = z.object({
  characterId: z.uuid(),
  lifeId: z.uuid(),
  controlMode: CharacterControlModeSchema,
});

export const CharacterProfileSchema = z.object({
  characterId: z.uuid(),
  expressionNotes: z.string().max(4_000),
  /** null 只代表升级前的旧角色尚未补录；不能替换成虚构的通用外貌。 */
  appearance: CharacterStoredAppearanceSchema.nullable(),
});

export const UpdateCharacterAppearanceRequestSchema = z.object({
  appearance: CharacterObservableAppearanceSchema.omit({ version: true }),
});

export const CharacterSpatialStateSchema = z.object({
  characterId: z.uuid(),
  roomId: z.uuid(),
  xMeters: z.number().finite(),
  yMeters: z.number().finite(),
  facingDegrees: z.number().min(0).lt(360),
  occupancyRadiusMeters: z.number().positive(),
});

export const CharacterSkillDtoSchema = DeveloperSkillInputSchema.extend({
  characterId: z.uuid(),
});

export const CharacterDecisionTendencyDtoSchema = DeveloperDecisionTendencyInputSchema.extend({
  characterId: z.uuid(),
  updatedAt: z.iso.datetime(),
  sourceVersion: z.string().min(1),
});

export const CharacterBodyPartDtoSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  definitionKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  parentPartId: z.uuid().nullable(),
  development: z.number().min(0).max(100),
  integrity: z.number().min(0).max(100),
  lengthMm: z.number().positive().nullable(),
  widthMm: z.number().positive().nullable(),
  thicknessMm: z.number().positive().nullable(),
  weightGrams: z.number().positive().nullable(),
  present: z.boolean(),
  generatedByVersion: z.string().min(1),
  updatedAt: z.iso.datetime(),
});

export const CharacterBodyConditionDtoSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  bodyPartId: z.uuid(),
  conditionKey: BodyConditionKeyDtoSchema,
  affectedTissueKey: z.string().min(1).nullable(),
  severity: z.number().min(0).max(100),
  pain: z.number().min(0).max(100),
  bleedingRateMlPerMin: z.number().nonnegative(),
  infectionLevel: z.number().min(0).max(100),
  startedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  sourceEventId: z.uuid(),
});

export const CharacterBodyCapabilityDtoSchema = z.object({
  key: BodyCapabilityKeyDtoSchema,
  status: z.enum(["available", "impaired", "blocked"]),
  factor: z.number().min(0).max(1),
  reasonCodes: z.array(z.string().min(1)),
  sourcePartIds: z.array(z.uuid()),
  ruleVersion: z.number().int().positive(),
});

export const DevelopmentCharacterSnapshotSchema = z.object({
  identity: CharacterSkeletonSchema,
  control: CharacterControlSchema,
  profile: CharacterProfileSchema,
  spatial: CharacterSpatialStateSchema,
  senses: CharacterSenseSettingsSchema,
  skills: z.array(CharacterSkillDtoSchema),
  decisionTendencies: z.array(CharacterDecisionTendencyDtoSchema),
  bodyParts: z.array(CharacterBodyPartDtoSchema),
  bodyConditions: z.array(CharacterBodyConditionDtoSchema),
  bodyCapabilities: z.array(CharacterBodyCapabilityDtoSchema),
  facets: z.array(CharacterFacetRecordSchema).default([]),
});

export const SkillCatalogEntrySchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  domain: z.enum(["movement", "combat", "production", "livelihood", "care", "social", "arts"]),
  description: z.string().min(1),
  practiceActionKeys: z.array(z.string().min(1)).min(1),
  catalogVersion: z.number().int().positive(),
});

export const BodyPartCatalogEntrySchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  parentKey: z.string().regex(/^[a-z][a-z0-9_]*$/).nullable(),
  side: z.enum(["left", "right", "center", "none"]),
  ordinal: z.number().int().positive().nullable(),
  tissueTags: z.array(z.string().min(1)),
  capabilityContributionKeys: z.array(BodyCapabilityKeyDtoSchema),
  measurementSchema: z.array(z.enum(["lengthMm", "widthMm", "thicknessMm", "weightGrams"])),
  bodyPlanKeys: z.array(BodyPlanKeyDtoSchema).min(1),
  catalogVersion: z.number().int().positive(),
});

export const AppearanceComponentCatalogEntrySchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
  displayName: z.string().min(1),
  family: z.string().regex(/^[a-z][a-z0-9_]*$/),
  version: z.number().int().positive(),
  status: z.enum(["trial", "active", "retired"]),
});

export const CharacterCatalogsSchema = z.object({
  skills: z.array(SkillCatalogEntrySchema),
  bodyParts: z.array(BodyPartCatalogEntrySchema),
  appearanceComponents: z.array(AppearanceComponentCatalogEntrySchema),
  decisionTendencyKeys: z.array(DecisionTendencyKeyDtoSchema),
});

export type CharacterControlMode = z.infer<typeof CharacterControlModeSchema>;
export type CharacterSkeleton = z.infer<typeof CharacterSkeletonSchema>;
export type CharacterSenseSettings = z.infer<typeof CharacterSenseSettingsSchema>;
export type DeveloperSenseSettingsInput = z.infer<typeof DeveloperSenseSettingsInputSchema>;
export type CharacterSpatialState = z.infer<typeof CharacterSpatialStateSchema>;
export type DevelopmentCharacterSnapshot = z.infer<typeof DevelopmentCharacterSnapshotSchema>;
export type DeveloperCharacterInput = z.infer<typeof DeveloperCharacterBaseInputSchema> & {
  controlMode: CharacterControlMode;
};
export type PlayerCharacterCreationInput = z.infer<typeof PlayerCharacterCreationInputSchema>;
export type AutonomousCharacterCreationInput = z.infer<typeof AutonomousCharacterCreationInputSchema>;
export type CharacterCreationInput = PlayerCharacterCreationInput | AutonomousCharacterCreationInput;
export type CharacterCatalogs = z.infer<typeof CharacterCatalogsSchema>;
export type UpdateCharacterAppearanceRequest = z.infer<typeof UpdateCharacterAppearanceRequestSchema>;
