import { z } from "zod";

export const GENERATION_DOMAIN_KEYS = [
  "body.pigmentation",
  "body.body_shape",
  "body.age_expression",
  "body.injury_sharp",
  "body.injury_abrasion",
  "body.burn_mark",
  "body.medical_condition",
  "activity.endurance",
  "activity.strength_training",
  "activity.manual_labor",
  "activity.precision_work",
  "activity.care_work",
  "activity.knowledge_work",
  "activity.violence_exposure",
  "environment.sun",
  "environment.smoke",
  "environment.dust",
  "environment.oil_chemical",
  "environment.water_salt",
  "environment.heat_cold",
  "social.formal_work",
  "social.service_work",
  "social.academic",
  "social.military",
  "social.criminal",
  "social.urban",
  "social.rural",
  "event.accident",
  "event.conflict",
  "event.medical_treatment",
  "event.work_incident",
  "event.disaster",
] as const;

export const GenerationDomainKeySchema = z.enum(GENERATION_DOMAIN_KEYS);
export const GenerationDomainWeightSchema = z.union([
  z.literal(0.25),
  z.literal(0.5),
  z.literal(0.75),
  z.literal(1),
]);

export const PROGRESSIVE_CHARACTER_FACET_KEYS = [
  "speech.observable",
  "experience.known_events",
] as const;

export const ProgressiveCharacterFacetKeySchema = z.enum(PROGRESSIVE_CHARACTER_FACET_KEYS);

/**
 * 已定型分面对后续分面输出的软调子。它只参与候选权重，不能冒充事实或诊断。
 */
export const CharacterFacetDomainSignalSchema = z.strictObject({
  key: GenerationDomainKeySchema,
  weight: z.number().positive().max(1),
});

export const CharacterFacetGenerationReceiptSchema = z.strictObject({
  basisFacetKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.:-]*$/)).max(32),
  basisDomainWeights: z.array(CharacterFacetDomainSignalSchema).max(GENERATION_DOMAIN_KEYS.length),
});

export const CHARACTER_PUBLIC_ROLE_KEYS = [
  "general_population",
  "craftsperson",
  "builder",
  "laborer",
  "guard",
  "healer",
  "scholar",
  "merchant",
] as const;

export const CHARACTER_COVERT_ROLE_KEYS = ["assassin", "spy", "saboteur", "thief"] as const;
export const CharacterPublicRoleKeySchema = z.enum(CHARACTER_PUBLIC_ROLE_KEYS);
export const CharacterCovertRoleKeySchema = z.enum(CHARACTER_COVERT_ROLE_KEYS);
export const CharacterBatchFirstFacetKeySchema = z.union([
  z.literal("appearance.base"),
  ProgressiveCharacterFacetKeySchema,
]);

export const CharacterBatchSpecialGroupSchema = z.strictObject({
  count: z.number().int().positive().max(1000),
  covertRoleKey: CharacterCovertRoleKeySchema,
  publicRoleKey: CharacterPublicRoleKeySchema.optional(),
  anchorDomainKeys: z.array(GenerationDomainKeySchema).max(16).default([]),
});

export const GenerateCharactersBatchSpecificationSchema = z.strictObject({
  idempotencyKey: z.string().trim().min(1).max(120),
  batchSeed: z.string().trim().min(1).max(240),
  count: z.number().int().min(1).max(1000),
  publicRoleKey: CharacterPublicRoleKeySchema.default("general_population"),
  firstFacetKey: CharacterBatchFirstFacetKeySchema.default("experience.known_events"),
  anchorDomainKeys: z.array(GenerationDomainKeySchema).max(16).default([]),
  ageRange: z.strictObject({
    minimumYears: z.number().int().min(0).max(150),
    maximumYears: z.number().int().min(0).max(150),
  }).refine((range) => range.minimumYears <= range.maximumYears, {
    message: "批量人物年龄范围下限不能大于上限",
  }).default({ minimumYears: 18, maximumYears: 70 }),
  specialGroups: z.array(CharacterBatchSpecialGroupSchema).max(32).default([]),
}).superRefine((value, context) => {
  const specialCount = value.specialGroups.reduce((sum, group) => sum + group.count, 0);
  if (specialCount > value.count) {
    context.addIssue({
      code: "custom",
      path: ["specialGroups"],
      message: "特殊人物总数不能超过整批人物数量",
    });
  }
});

export const CharacterGenerationAnchorSchema = z.strictObject({
  characterId: z.uuid(),
  speciesKey: z.literal("human"),
  foundationState: z.enum(["draft", "active"]),
  firstFacetKey: CharacterBatchFirstFacetKeySchema,
  commandConstraints: z.strictObject({
    publicRoleKey: CharacterPublicRoleKeySchema,
    anchorDomainKeys: z.array(GenerationDomainKeySchema).max(16),
  }),
  privateTags: z.array(CharacterCovertRoleKeySchema).max(8),
  batchId: z.uuid().nullable(),
  batchIndex: z.number().int().nonnegative().nullable(),
});

export const CharacterGenerationBatchRecordSchema = z.strictObject({
  id: z.uuid(),
  lifeId: z.uuid(),
  idempotencyKey: z.string().min(1),
  batchSeed: z.string().min(1),
  specification: GenerateCharactersBatchSpecificationSchema,
  characterIds: z.array(z.uuid()).min(1).max(1000),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const GenerationMetadataSchema = z.strictObject({
  source: z.enum(["generated", "developer_defined", "migration"]),
  generatorVersion: z.string().trim().min(1).max(80),
  seed: z.string().trim().min(1).max(240),
});

export const CharacterGenerationComponentInstanceSchema = z.strictObject({
  componentKey: z.string().regex(/^[a-z][a-z0-9_.-]*$/),
  componentVersion: z.number().int().positive(),
  parameters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});

export const CharacterMarkerGeometrySchema = z.strictObject({
  shape: z.string().trim().min(1).max(80),
  lengthMm: z.number().positive().optional(),
  widthMm: z.number().positive().optional(),
  areaMm2: z.number().positive().optional(),
  orientationDegrees: z.number().min(0).lt(360).optional(),
  spacingMm: z.number().positive().optional(),
  edge: z.string().trim().min(1).max(80),
});

export const CharacterMarkerInstanceSchema = z.strictObject({
  markerId: z.uuid(),
  markerType: z.string().regex(/^[a-z][a-z0-9_]*$/),
  bodyPartKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  side: z.enum(["left", "right", "center", "none"]),
  surfaceRegionKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  count: z.number().int().positive().max(100),
  geometry: CharacterMarkerGeometrySchema,
  appearance: z.strictObject({
    color: z.string().trim().min(1).max(80),
    relief: z.enum(["flat", "raised", "depressed", "mixed"]),
    texture: z.string().trim().min(1).max(120),
    healingStage: z.enum(["fresh", "healing", "mature"]),
  }),
  firstVisibleTier: z.enum(["far", "medium", "near", "intimate"]),
  domainWeights: z.array(z.strictObject({
    key: GenerationDomainKeySchema,
    weight: GenerationDomainWeightSchema,
  })).min(1),
  originFacetKey: z.string().regex(/^[a-z][a-z0-9_.:-]*$/).nullable(),
});

export const CharacterAppearanceMeasurementsSchema = z.strictObject({
  heightCentimeters: z.number().min(80).max(230),
  weightKilograms: z.number().min(15).max(250),
  shoulderWidthCentimeters: z.number().min(20).max(80),
  hipWidthCentimeters: z.number().min(18).max(80),
  legLengthCentimeters: z.number().min(30).max(140),
});

export const CharacterFacetRecordSchema = z.strictObject({
  characterId: z.uuid(),
  facetKey: z.string().regex(/^[a-z][a-z0-9_.:-]*$/).max(120),
  payload: z.record(z.string(), z.unknown()),
  generatorVersion: z.string().trim().min(1).max(80),
  subSeed: z.string().trim().min(1).max(240),
  basisComponentKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.-]*$/)),
  basisDomainKeys: z.array(GenerationDomainKeySchema),
  materializedBy: z.enum(["simulation", "developer", "migration", "authored_anchor"]),
  materializedAtWorldTime: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const RandomGeneratedCharacterInputSchema = z.strictObject({
  creationMode: z.literal("random_generated"),
  controlMode: z.enum(["player_direct", "autonomous"]),
  generationSeed: z.string().trim().min(1).max(240),
  name: z.string().trim().min(1).max(100).optional(),
  sexAtBirth: z.enum(["female", "male"]).optional(),
  startingAgeYears: z.number().int().min(16).max(90).optional(),
  anchorDomainKeys: z.array(GenerationDomainKeySchema).max(3).default([]),
  forcedComponentKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.-]*$/)).max(3).default([]),
});

export type GenerationDomainKey = z.infer<typeof GenerationDomainKeySchema>;
export type GenerationDomainWeight = z.infer<typeof GenerationDomainWeightSchema>;
export type ProgressiveCharacterFacetKey = z.infer<typeof ProgressiveCharacterFacetKeySchema>;
export type CharacterFacetDomainSignal = z.infer<typeof CharacterFacetDomainSignalSchema>;
export type CharacterFacetGenerationReceipt = z.infer<typeof CharacterFacetGenerationReceiptSchema>;
export type CharacterPublicRoleKey = z.infer<typeof CharacterPublicRoleKeySchema>;
export type CharacterCovertRoleKey = z.infer<typeof CharacterCovertRoleKeySchema>;
export type CharacterBatchFirstFacetKey = z.infer<typeof CharacterBatchFirstFacetKeySchema>;
export type GenerateCharactersBatchSpecification = z.infer<typeof GenerateCharactersBatchSpecificationSchema>;
export type CharacterGenerationAnchor = z.infer<typeof CharacterGenerationAnchorSchema>;
export type CharacterGenerationBatchRecord = z.infer<typeof CharacterGenerationBatchRecordSchema>;
export type GenerationMetadata = z.infer<typeof GenerationMetadataSchema>;
export type CharacterGenerationComponentInstance = z.infer<typeof CharacterGenerationComponentInstanceSchema>;
export type CharacterMarkerInstance = z.infer<typeof CharacterMarkerInstanceSchema>;
export type CharacterAppearanceMeasurements = z.infer<typeof CharacterAppearanceMeasurementsSchema>;
export type CharacterFacetRecord = z.infer<typeof CharacterFacetRecordSchema>;
export type RandomGeneratedCharacterInput = z.infer<typeof RandomGeneratedCharacterInputSchema>;
