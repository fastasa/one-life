import { z } from "zod";

export const DecisionTendencyKeySchema = z.enum([
  "trust",
  "riskTolerance",
  "autonomy",
  "compassion",
  "socialApproach",
  "discipline",
]);

export const CharacterDecisionTendencySchema = z.object({
  characterId: z.uuid(),
  key: DecisionTendencyKeySchema,
  value: z.number().min(0).max(100),
  confidence: z.number().min(0).max(100),
  updatedAt: z.iso.datetime(),
  sourceVersion: z.string().min(1),
});

export const NarrativePersonalityFacetPayloadSchema = z.strictObject({
  description: z.string().trim().min(40).max(3_000),
  sourceFacetKeys: z.array(z.string().regex(/^[a-z][a-z0-9_.:-]*$/)).max(32),
  modelCallId: z.uuid(),
  status: z.literal("materialized"),
});

export const DecisionReceiptSchema = z.object({
  id: z.uuid(),
  turnId: z.uuid(),
  actorId: z.uuid(),
  decisionKey: z.string().min(1),
  eligibleOptions: z.array(z.string().min(1)),
  rejectedOptions: z.array(z.object({
    optionKey: z.string().min(1),
    reasonCodes: z.array(z.string().min(1)),
  })),
  tendencyInputs: z.record(DecisionTendencyKeySchema, z.number().min(0).max(100)),
  contextModifiers: z.array(z.object({ key: z.string().min(1), value: z.number() })),
  probabilityOrWeights: z.record(z.string().min(1), z.number().nonnegative()),
  randomSample: z.number().min(0).max(1),
  selectedOptionKey: z.string().min(1).nullable(),
  ruleVersion: z.number().int().positive(),
});

export type DecisionTendencyKey = z.infer<typeof DecisionTendencyKeySchema>;
export type CharacterDecisionTendency = z.infer<typeof CharacterDecisionTendencySchema>;
export type NarrativePersonalityFacetPayload = z.infer<typeof NarrativePersonalityFacetPayloadSchema>;
export type DecisionReceipt = z.infer<typeof DecisionReceiptSchema>;
