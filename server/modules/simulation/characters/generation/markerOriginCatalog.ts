import { z } from "zod";

import { GenerationDomainKeySchema, type GenerationDomainKey } from "../../../../../shared/contracts/characterGeneration";

export const MarkerOriginEventSkeletonSchema = z.strictObject({
  causeKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  eventDomainKeys: z.array(GenerationDomainKeySchema).min(1),
  mechanismKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  bodyPartKey: z.string().regex(/^[a-z][a-z0-9_]*$/),
  markerId: z.uuid(),
  intentional: z.boolean(),
  narrativeStatus: z.literal("event_skeleton_only"),
});

export const MarkerOriginFacetPayloadSchema = z.strictObject({
  markerId: z.uuid(),
  markerType: z.string().regex(/^[a-z][a-z0-9_]*$/),
  cause: MarkerOriginEventSkeletonSchema,
});

export type MarkerOriginCauseDefinition = {
  key: string;
  compatibleMarkerTypes: string[];
  eventDomainKeys: GenerationDomainKey[];
  mechanismKey: string;
  baseWeight: number;
  intentional: boolean;
};

export const MARKER_ORIGIN_CAUSES: readonly MarkerOriginCauseDefinition[] = [
  { key: "fall_against_sharp_edge", compatibleMarkerTypes: ["scar_linear_narrow", "scar_irregular_abrasion"], eventDomainKeys: ["event.accident"], mechanismKey: "fall_and_edge_contact", baseWeight: 34, intentional: false },
  { key: "broken_glass_accident", compatibleMarkerTypes: ["scar_linear_narrow", "scar_puncture_cluster"], eventDomainKeys: ["event.accident"], mechanismKey: "broken_glass_contact", baseWeight: 13, intentional: false },
  { key: "tool_accident", compatibleMarkerTypes: ["scar_linear_narrow", "scar_puncture_cluster", "scar_irregular_abrasion"], eventDomainKeys: ["event.work_incident"], mechanismKey: "tool_contact", baseWeight: 13, intentional: false },
  { key: "cycling_or_traffic_fall", compatibleMarkerTypes: ["scar_irregular_abrasion"], eventDomainKeys: ["event.accident"], mechanismKey: "moving_fall_and_surface_friction", baseWeight: 18, intentional: false },
  { key: "animal_scratch_or_bite", compatibleMarkerTypes: ["scar_irregular_abrasion", "scar_puncture_cluster"], eventDomainKeys: ["event.accident"], mechanismKey: "animal_claw_or_bite", baseWeight: 9, intentional: false },
  { key: "intentional_blade_conflict", compatibleMarkerTypes: ["scar_linear_narrow", "scar_puncture_cluster"], eventDomainKeys: ["event.conflict"], mechanismKey: "intentional_sharp_force", baseWeight: 3, intentional: true },
  { key: "medical_incision_or_puncture", compatibleMarkerTypes: ["scar_linear_narrow", "scar_puncture_cluster"], eventDomainKeys: ["event.medical_treatment"], mechanismKey: "medical_incision_or_puncture", baseWeight: 12, intentional: false },
  { key: "thermal_or_chemical_burn", compatibleMarkerTypes: ["scar_burn_patch"], eventDomainKeys: ["event.work_incident", "event.disaster"], mechanismKey: "thermal_or_chemical_contact", baseWeight: 30, intentional: false },
] as const;

if (new Set(MARKER_ORIGIN_CAUSES.map((entry) => entry.key)).size !== MARKER_ORIGIN_CAUSES.length) {
  throw new Error("个体标志原因目录存在重复键");
}

export type MarkerOriginFacetPayload = z.infer<typeof MarkerOriginFacetPayloadSchema>;
