import { z } from "zod";

import {
  CharacterAppearanceMeasurementsSchema,
  CharacterGenerationComponentInstanceSchema,
  CharacterMarkerInstanceSchema,
  GenerationMetadataSchema,
} from "./characterGeneration";

export const ObservationDetailTierSchema = z.enum(["far", "medium", "near", "intimate"]);

/** 物体本身的最小包围盒；轴名只表达三条边，不等同于当前相机方向。 */
export const VisualBoundsSchema = z.strictObject({
  lengthMeters: z.number().positive(),
  widthMeters: z.number().positive(),
  heightMeters: z.number().positive(),
});

export const ObservableFactsByTierSchema = z.strictObject({
  far: z.array(z.string().trim().min(1)),
  medium: z.array(z.string().trim().min(1)),
  near: z.array(z.string().trim().min(1)),
  intimate: z.array(z.string().trim().min(1)),
});

/** 遮挡是有世界关系来源的语义事实，不用猜测出来的百分比代替。 */
export const ObservationExposureSchema = z.enum([
  "exposed",
  "partially_exposed",
  "concealed",
]);

export const CharacterObservableAppearanceV1Schema = z.strictObject({
  visualBounds: VisualBoundsSchema,
  silhouette: z.string().trim().min(1).max(240),
  dominantColors: z.array(z.string().trim().min(1).max(80)).min(1).max(8),
  factsByTier: ObservableFactsByTierSchema,
  partiallyExposedFactsByTier: ObservableFactsByTierSchema,
  version: z.literal(1),
});

/**
 * v2 只保存结构化客观事实。四层可读正文由服务端受控渲染器派生，
 * 避免组件实例与自由文本成为两份会漂移的外貌真值。
 */
export const CharacterObservableAppearanceV2Schema = z.strictObject({
  version: z.literal(2),
  generator: GenerationMetadataSchema,
  visualBounds: VisualBoundsSchema,
  measurements: CharacterAppearanceMeasurementsSchema,
  componentInstances: z.array(CharacterGenerationComponentInstanceSchema).min(8).max(64),
  markers: z.array(CharacterMarkerInstanceSchema).max(12),
});

/** 旧名继续只代表人工 v1 输入与四层查询投影。 */
export const CharacterObservableAppearanceSchema = CharacterObservableAppearanceV1Schema;
export const CharacterStoredAppearanceSchema = z.union([
  CharacterObservableAppearanceV1Schema,
  CharacterObservableAppearanceV2Schema,
]);

export type VisualBounds = z.infer<typeof VisualBoundsSchema>;
export type ObservableFactsByTier = z.infer<typeof ObservableFactsByTierSchema>;
export type ObservationExposure = z.infer<typeof ObservationExposureSchema>;
export type CharacterObservableAppearance = z.infer<typeof CharacterObservableAppearanceSchema>;
export type CharacterObservableAppearanceV1 = z.infer<typeof CharacterObservableAppearanceV1Schema>;
export type CharacterObservableAppearanceV2 = z.infer<typeof CharacterObservableAppearanceV2Schema>;
export type CharacterStoredAppearance = z.infer<typeof CharacterStoredAppearanceSchema>;
