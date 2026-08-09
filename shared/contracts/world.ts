import { z } from "zod";

export const RoomSizeLevelSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);

export const RoomGenerationParametersSchema = z.object({
  sizeLevel: RoomSizeLevelSchema,
  regularity: z.number().int().min(0).max(100),
  complexity: z.number().int().min(0).max(100),
  luxury: z.number().int().min(0).max(100),
});

export const GenerateRoomRequestSchema = z.object({
  id: z.uuid(),
  templateKey: z.string().min(1),
  parameters: RoomGenerationParametersSchema,
  seed: z.string().trim().min(1).max(200),
});

export const AxisAlignedRectangleSchema = z.object({
  id: z.string().min(1),
  xMeters: z.number().int(),
  yMeters: z.number().int(),
  widthMeters: z.number().int().positive(),
  heightMeters: z.number().int().positive(),
});

export const Point2DSchema = z.object({
  xMeters: z.number().finite(),
  yMeters: z.number().finite(),
});

export const RoomBoundsSchema = z.object({
  minX: z.number().finite(),
  minY: z.number().finite(),
  maxX: z.number().finite(),
  maxY: z.number().finite(),
});

export const RoomGeometrySchema = z.object({
  parts: z.array(AxisAlignedRectangleSchema).min(1),
  outline: z.array(Point2DSchema).min(4),
  bounds: RoomBoundsSchema,
  areaSquareMeters: z.number().positive(),
});

export const RoomGeneratorKeySchema = z.literal("orthogonal_composite_v1");

export const RoomTemplateDefinitionSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  generatorKey: RoomGeneratorKeySchema,
  templateVersion: z.number().int().positive(),
  defaults: RoomGenerationParametersSchema,
  allowedRanges: z.object({
    sizeLevel: z.tuple([RoomSizeLevelSchema, RoomSizeLevelSchema]),
    regularity: z.tuple([z.number().int(), z.number().int()]),
    complexity: z.tuple([z.number().int(), z.number().int()]),
    luxury: z.tuple([z.number().int(), z.number().int()]),
  }),
});

export const RoomFinishTierSchema = z.enum([
  "bare",
  "simple",
  "comfortable",
  "luxurious",
  "opulent",
]);

export const RoomInstanceSchema = z.object({
  id: z.uuid(),
  templateKey: z.string().min(1),
  templateVersion: z.number().int().positive(),
  generatorKey: RoomGeneratorKeySchema,
  generatorVersion: z.number().int().positive(),
  parameters: RoomGenerationParametersSchema,
  seed: z.string().min(1),
  geometry: RoomGeometrySchema,
  finishTier: RoomFinishTierSchema,
});

export const RoomGenerationReceiptSchema = z.object({
  roomId: z.uuid(),
  templateKey: z.string().min(1),
  templateVersion: z.number().int().positive(),
  generatorKey: RoomGeneratorKeySchema,
  generatorVersion: z.number().int().positive(),
  parameters: RoomGenerationParametersSchema,
  seed: z.string().min(1),
  resultHash: z.string().regex(/^[a-f0-9]{64}$/),
  warnings: z.array(z.string()),
});

export type RoomSizeLevel = z.infer<typeof RoomSizeLevelSchema>;
export type RoomGenerationParameters = z.infer<typeof RoomGenerationParametersSchema>;
export type GenerateRoomRequest = z.infer<typeof GenerateRoomRequestSchema>;
export type AxisAlignedRectangle = z.infer<typeof AxisAlignedRectangleSchema>;
export type Point2D = z.infer<typeof Point2DSchema>;
export type RoomGeometry = z.infer<typeof RoomGeometrySchema>;
export type RoomTemplateDefinition = z.infer<typeof RoomTemplateDefinitionSchema>;
export type RoomFinishTier = z.infer<typeof RoomFinishTierSchema>;
export type RoomInstance = z.infer<typeof RoomInstanceSchema>;
export type RoomGenerationReceipt = z.infer<typeof RoomGenerationReceiptSchema>;
