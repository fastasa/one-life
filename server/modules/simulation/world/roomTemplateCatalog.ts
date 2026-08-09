import { z } from "zod";

import {
  RoomTemplateDefinitionSchema,
  type RoomTemplateDefinition,
} from "./roomContracts";

export const ROOM_TEMPLATE_DEFINITIONS = [
  RoomTemplateDefinitionSchema.parse({
    key: "basic_room",
    displayName: "基础房间",
    generatorKey: "orthogonal_composite_v1",
    templateVersion: 1,
    defaults: {
      sizeLevel: 1,
      regularity: 100,
      complexity: 0,
      luxury: 20,
    },
    allowedRanges: {
      sizeLevel: [1, 5],
      regularity: [0, 100],
      complexity: [0, 100],
      luxury: [0, 100],
    },
  }),
] as const satisfies readonly RoomTemplateDefinition[];

export type RoomTemplateKey = (typeof ROOM_TEMPLATE_DEFINITIONS)[number]["key"];

const templateByKey = new Map(
  ROOM_TEMPLATE_DEFINITIONS.map((template) => [template.key, template] as const),
);

export const RoomTemplateKeySchema = z
  .string()
  .refine((value): value is RoomTemplateKey => templateByKey.has(value), {
    message: "未知房间模板键",
  })
  .transform((value) => value as RoomTemplateKey);

export const getRoomTemplate = (key: string): RoomTemplateDefinition => {
  const parsedKey = RoomTemplateKeySchema.parse(key);
  const template = templateByKey.get(parsedKey);
  if (!template) {
    throw new Error(`房间模板未登记：${key}`);
  }
  return template;
};
