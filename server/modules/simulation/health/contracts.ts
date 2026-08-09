import { z } from "zod";

export const BodySideSchema = z.enum(["left", "right", "center", "none"]);
export const BodyPlanKeySchema = z.enum(["female_standard", "male_standard"]);
export const BodyMeasurementKeySchema = z.enum([
  "lengthMm",
  "widthMm",
  "thicknessMm",
  "weightGrams",
]);

export const BodyCapabilityKeySchema = z.enum([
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

export type BodyCapabilityKey = z.infer<typeof BodyCapabilityKeySchema>;

export const BodyPartDefinitionSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  parentKey: z.string().regex(/^[a-z][a-z0-9_]*$/).nullable(),
  side: BodySideSchema,
  ordinal: z.number().int().positive().nullable(),
  tissueTags: z.array(z.string().min(1)),
  capabilityContributionKeys: z.array(BodyCapabilityKeySchema),
  measurementSchema: z.array(BodyMeasurementKeySchema),
  bodyPlanKeys: z.array(BodyPlanKeySchema).min(1),
  catalogVersion: z.number().int().positive(),
});

export type BodyPartDefinition = z.infer<typeof BodyPartDefinitionSchema>;

export const BodyConditionKeySchema = z.enum([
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

export const BodyConditionSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  bodyPartId: z.uuid(),
  conditionKey: BodyConditionKeySchema,
  affectedTissueKey: z.string().min(1).nullable(),
  severity: z.number().min(0).max(100),
  pain: z.number().min(0).max(100),
  bleedingRateMlPerMin: z.number().nonnegative(),
  infectionLevel: z.number().min(0).max(100),
  startedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  sourceEventId: z.uuid(),
});

export const BodyCapabilitySchema = z.object({
  key: BodyCapabilityKeySchema,
  status: z.enum(["available", "impaired", "blocked"]),
  factor: z.number().min(0).max(1),
  reasonCodes: z.array(z.string().min(1)),
  sourcePartIds: z.array(z.uuid()),
  ruleVersion: z.number().int().positive(),
});

export type BodyCondition = z.infer<typeof BodyConditionSchema>;
export type BodyCapability = z.infer<typeof BodyCapabilitySchema>;
