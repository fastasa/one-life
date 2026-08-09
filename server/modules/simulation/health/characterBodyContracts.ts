import { z } from "zod";

import { BodyPartKeySchema } from "./bodyPartCatalog";

export const CharacterBodyPartSchema = z.object({
  id: z.uuid(),
  characterId: z.uuid(),
  definitionKey: BodyPartKeySchema,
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

export type CharacterBodyPart = z.infer<typeof CharacterBodyPartSchema>;
