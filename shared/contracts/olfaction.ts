import { z } from "zod";

export const ODOR_KEYS = [
  "natural_body",
  "stale_sweat",
  "damp_textile",
  "smoke_residue",
  "dust_residue",
  "oil_chemical",
  "saltwater_residue",
  "fragrance",
  "blood",
  "antiseptic",
] as const;

export const OdorKeySchema = z.enum(ODOR_KEYS);
export const OdorSourceKindSchema = z.enum(["entity", "environment"]);

export const OdorSourceStateSchema = z.strictObject({
  id: z.uuid(),
  lifeId: z.uuid(),
  roomId: z.uuid(),
  sourceKind: OdorSourceKindSchema,
  sourceEntityId: z.uuid().nullable(),
  xMeters: z.number().finite().nullable(),
  yMeters: z.number().finite().nullable(),
  odorKey: OdorKeySchema,
  initialIntensity: z.number().min(0).max(100),
  appliedAtWorldTime: z.iso.datetime(),
  decayPerWorldMinute: z.number().positive().max(100),
  transmissionFactor: z.number().min(0).max(1),
  rulesVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const OlfactoryTierSchema = z.enum(["faint", "clear", "strong"]);

export const OdorContributionSchema = z.strictObject({
  odorKey: OdorKeySchema,
  sourceKind: z.enum(["body_surface", "worn_item", "carried_item", "environment"]),
  currentIntensity: z.number().min(0).max(100),
  perceivedIntensity: z.number().min(0).max(100),
  sourceEntityId: z.uuid().nullable(),
});

export const OlfactoryObservationSchema = z.strictObject({
  detected: z.boolean(),
  tier: OlfactoryTierSchema.nullable(),
  facts: z.array(z.string().trim().min(1)),
  contributions: z.array(OdorContributionSchema),
  reasonCodes: z.array(z.string().min(1)),
  rulesVersion: z.number().int().positive(),
});

export type OdorKey = z.infer<typeof OdorKeySchema>;
export type OdorSourceState = z.infer<typeof OdorSourceStateSchema>;
export type OdorContribution = z.infer<typeof OdorContributionSchema>;
export type OlfactoryObservation = z.infer<typeof OlfactoryObservationSchema>;
