import { z } from "zod";

export const NavigationCellSchema = z.object({
  column: z.number().int().nonnegative(),
  row: z.number().int().nonnegative(),
  walkable: z.boolean(),
  surfaceKey: z.string().min(1),
  baseMovementCost: z.number().min(1),
  elevationMeters: z.number().finite(),
  staticObstacleIds: z.array(z.string()),
  hazardKeys: z.array(z.string()),
});

export const NavigationProjectionSchema = z.object({
  roomId: z.uuid(),
  cellSizeMeters: z.literal(0.1),
  columns: z.number().int().positive(),
  rows: z.number().int().positive(),
  originXMeters: z.number().finite(),
  originYMeters: z.number().finite(),
  sourceGeometryHash: z.string().regex(/^[a-f0-9]{64}$/),
  sourceSceneVersion: z.number().int().positive(),
  rulesVersion: z.number().int().positive(),
  projectionHash: z.string().regex(/^[a-f0-9]{64}$/),
  cells: z.array(NavigationCellSchema),
});

export type NavigationCell = z.infer<typeof NavigationCellSchema>;
export type NavigationProjection = z.infer<typeof NavigationProjectionSchema>;
